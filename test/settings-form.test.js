const { test } = require('node:test');
const assert = require('node:assert');
const { normalizeConfig } = require('../frontend-src/config-shape');
const { PAGES, configToFields, fieldsToPatch, validate } = require('../frontend-src/settings-form');
const { modelProblem } = require('../frontend-src/open-strategy');

// Обе высоты присутствуют явно и нейтральны (0 — Default): без этого
// `configToFields` подставила бы отсутствующим ключам 65 (см. тесты про
// высоту ниже), и раунд-трип `configToFields → fieldsToPatch` без единой
// правки человека давал бы непустой патч на pickerSize — тесты ниже проверяют
// совсем другое и не должны спотыкаться об этот побочный эффект.
const NO_PICKER_SIZE = { pickerSize: { narrow: { height: 0 }, wide: { height: 0 } } };

test('страницы перечисляют поля без повторов', () => {
  // Одно поле на двух страницах означало бы два источника правды для одного
  // ключа: сохранив одну страницу, человек молча откатил бы вторую.
  const ids = PAGES.flatMap(p => p.fields.map(f => f.id));
  assert.deepStrictEqual([...new Set(ids)], ids);
  assert.deepStrictEqual(PAGES.map(p => p.id),
    ['general', 'stale', 'context', 'autocompact', 'statusline', 'window', 'columns', 'panels', 'hotkeys', 'answers', 'ask', 'view', 'taskStatus', 'stepTypes', 'paths', 'log']);
});

test('windowHost живёт на General, pathMap — на своей вкладке', () => {
  const ids = (page) => PAGES.find(p => p.id === page).fields.map(f => f.id);
  assert.ok(ids('general').includes('windowHost'));
  assert.ok(ids('paths').some(id => id.startsWith('pathMap.')));
  assert.ok(!PAGES.some(p => p.id === 'integrations'));
  assert.ok(!PAGES.some(p => p.id === 'ui'));
});

test('конфиг раскладывается по полям формы', () => {
  const fields = configToFields({
    sshHost: 'host',
    terminal: { file: '/usr/bin/wt', args: ['-w', '0'] },
    onlyLive: false,
    contextLevels: { warn: 30 },
  });
  assert.strictEqual(fields.sshHost, 'host');
  assert.strictEqual(fields['terminal.file'], '/usr/bin/wt');
  // Аргументы редактируются строкой по одному на строку: массив в поле ввода
  // не положить, а запятая встречается в самих аргументах.
  assert.strictEqual(fields['terminal.args'], '-w\n0');
  assert.strictEqual(fields.onlyLive, false);
  assert.strictEqual(fields['contextLevels.warn'], 30);
});

test('галка без ключа в конфиге показывает своё умолчание, а не false', () => {
  // onlyLive, hideOnBlur и backgroundRefresh при отсутствии ключа считаются
  // включёнными — так их читают и DEFAULTS в config-shape.js, и Rust через
  // unwrap_or(true). Пустая галка показывала бы выключенным то, что работает
  // включённым, и проверить это можно было бы только по поведению пикера.
  const fields = configToFields({ sshHost: 'host' });
  for (const id of ['onlyLive', 'hideOnBlur', 'backgroundRefresh', 'searchDesktop']) {
    assert.strictEqual(fields[id], true, id);
  }
  // А те, у кого умолчание false, остаются пустыми: незнание про ту сторону
  // ведёт к resume, а не к перехвату чужого процесса под сигналом.
  assert.strictEqual(fields['caps.reptyr'], false);
  assert.strictEqual(fields['caps.takeover'], false);
});

test('умолчание галки не уезжает в патч само по себе', () => {
  // Иначе первое же сохранение вписало бы человеку в config.yaml три ключа,
  // которых он не трогал, — а файл этот ведёт окно и комментарии в нём при
  // перезаписи теряются. Снятая галка при этом обязана дойти.
  const original = { sshHost: 'host', ...NO_PICKER_SIZE };
  const fields = configToFields(original);
  assert.deepStrictEqual(fieldsToPatch(fields, original), {});
  assert.deepStrictEqual(
    fieldsToPatch({ ...fields, hideOnBlur: false }, original),
    { hideOnBlur: false },
  );
});

test('в патч уходит только изменённое', () => {
  const original = { sshHost: 'host', onlyLive: true, ...NO_PICKER_SIZE };
  const fields = configToFields(original);
  assert.deepStrictEqual(fieldsToPatch(fields, original), {});
  assert.deepStrictEqual(
    fieldsToPatch({ ...fields, sshHost: 'other' }, original),
    { sshHost: 'other' },
  );
});

test('строка аргументов возвращается массивом', () => {
  const original = { terminal: { file: '/usr/bin/wt', args: [] }, ...NO_PICKER_SIZE };
  const patch = fieldsToPatch({ ...configToFields(original), 'terminal.args': '-w\n0' }, original);
  assert.deepStrictEqual(patch, { terminal: { args: ['-w', '0'] } });
});

test('стёртое числовое поле не превращается в 0', () => {
  // `Number('')` в JS даёт 0 — но стёртое поле значит «не трогали», а не
  // «ноль»: сохранить его молча значило бы вписать в конфиг число, которого
  // человек не набирал.
  const original = { contextLevels: { warn: 30 }, ...NO_PICKER_SIZE };
  const fields = configToFields(original);
  assert.strictEqual(fields['contextLevels.warn'], 30);
  const patch = fieldsToPatch({ ...fields, 'contextLevels.warn': '  ' }, original);
  assert.deepStrictEqual(patch, {});
});

test('число, отданное строкой из DOM, не считается изменением', () => {
  // Настоящий <input type="number"> всегда отдаёт value строкой. Сравнение
  // должно идти по приведённым значениям, иначе "30" от DOM и сохранённое
  // число 30 считались бы разными — и нетронутое поле попадало бы в патч при
  // каждом сохранении.
  const original = { contextLevels: { warn: 30 }, ...NO_PICKER_SIZE };
  const fields = configToFields(original);
  const patch = fieldsToPatch({ ...fields, 'contextLevels.warn': '30' }, original);
  assert.deepStrictEqual(patch, {});
});

test('пустой хост — отказ, а не пустой список', () => {
  // Без sshHost или localSource список брать неоткуда, и сохранить такое молча значит отдать
  // человеку пикер, который не работает и не говорит почему. Местный источник
  // гасится явно: с умолчанием он включён, и без этого источник был бы.
  const problems = validate({ ...configToFields({ localSource: false }), sshHost: '  ' });
  assert.ok(problems.some(p => p.includes('source')), problems.join('; '));
});

test('пустой sshHost при включённом localSource — не ошибка', () => {
  // Источник есть, просто он один. Проверка ненастроенности теперь одна на
  // всё — пустой список источников, — и второе правило про то же самое
  // молчало бы, разойдясь с первым.
  const fields = { ...configToFields({ localSource: true }), ...NO_PICKER_SIZE, sshHost: '' };
  assert.deepStrictEqual(validate(fields), []);
});

test('ни sshHost, ни localSource — спрашивать некого', () => {
  const fields = { ...configToFields({ localSource: false }), ...NO_PICKER_SIZE, sshHost: '' };
  const problems = validate(fields);
  assert.ok(problems.some(p => p.includes('source')), problems.join('; '));
});

test('пустой sshHost без ключа localSource — источник всё-таки есть', () => {
  // Умолчание включено, и форма обязана считать его так же, как пикер: иначе
  // свежая установка на маке отказывалась бы сохраниться, показывая беду там,
  // где её нет.
  const fields = { ...configToFields({}), ...NO_PICKER_SIZE, sshHost: '' };
  assert.deepStrictEqual(validate(fields), []);
});

test('комбинация, занятая самим окном пикера, не проходит', () => {
  // Ctrl+K — меню сессии внутри окна. Настроенный на неё глобальный хоткей
  // молча не сработал бы: окно забирает нажатие себе.
  const problems = validate({ ...configToFields({ sshHost: 'h' }), hotkey: 'Ctrl+K' });
  assert.ok(problems.some(p => p.includes('Ctrl+K')), problems.join('; '));
});

// ── глобальные хоткеи в форме ──────────────────────────────────────────────
test('все глобальные хоткеи правятся на одной странице', () => {
  const page = PAGES.find(p => p.id === 'hotkeys');
  // По типу поля, а не по всей вкладке: рядом с клавишами на ней стоят
  // выпадашки действий мыши, и список, по которому validate ходит проверкой
  // на занятую комбинацию, обязан их не видеть.
  const ids = page.fields.filter(f => f.type === 'hotkey').map(f => f.id);
  // `annotateKey` и `closeSessionKey` не глобальные, но совпади они с глобальной
  // или между собой — одна бы молчала, поэтому проверки идут и по ним.
  assert.deepStrictEqual(ids, [
    'hotkey', 'projectsHotkey', 'tileHotkey', 'groupTileHotkey', 'historyHotkey',
    'answersHotkey', 'annotateKey', 'closeSessionKey',
  ]);
});

test('действие мыши не проверяется как хоткей', () => {
  // Мина настоящая: GLOBAL_HOTKEYS считался как «все поля вкладки», и
  // выпадашка действия попала бы в проверку на дубли — два жеста, ведущие в
  // одно действие, форма объявила бы столкновением клавиш. Сообщение при этом
  // говорило бы про хоткеи, которых человек не трогал.
  const problems = validate({
    ...configToFields({ sshHost: 'host' }),
    trayClickAction: 'tile', trayMiddleClickAction: 'tile',
  });
  assert.deepStrictEqual(problems, []);
});

test('форма не даёт повесить два хоткея на одну комбинацию', () => {
  // Система отдаёт сочетание одному слушателю, и второй регистрируется
  // отказом: молча не сработал бы именно он.
  const problems = validate({
    sshHost: 'host', hotkey: 'Cmd+Shift+C', projectsHotkey: 'cmd+shift+c',
  });
  assert.strictEqual(problems.length, 1, problems);
  assert.match(problems[0], /two hotkeys/);
});

test('третий хоткей проверяется теми же двумя правилами, что и первые два', () => {
  // Проверка идёт одним проходом по GLOBAL_HOTKEYS, и этот тест — сторож
  // того, что новое поле в неё попало: копия проверки, забытая для одной
  // клавиши, молчала бы ровно про неё.
  const clash = validate({
    sshHost: 'host', hotkey: 'Cmd+Shift+C', tileHotkey: 'cmd+shift+c',
  });
  assert.strictEqual(clash.length, 1, clash);
  assert.match(clash[0], /two hotkeys/);

  // `Ctrl+F` окно пикера забирает себе (RESERVED_CODES), и такая комбинация
  // внутри него не отзовётся.
  const reserved = validate({ sshHost: 'host', tileHotkey: 'Ctrl+F' });
  assert.strictEqual(reserved.length, 1, reserved);
  assert.match(reserved[0], /taken by the picker window itself/);
});

test('none выключает клавишу и не считается ни занятой, ни дублем', () => {
  // `none` — не комбинация: разбирать её как клавишу N значило бы ругаться
  // на клавишу, которой человек не задавал, а два `none` — не две клавиши.
  assert.deepStrictEqual(
    validate({ sshHost: 'host', tileHotkey: 'none', groupTileHotkey: ' NONE ' }),
    [],
  );
});

test('клавиша группы попала в ту же проверку на дубли', () => {
  const clash = validate({ sshHost: 'host', tileHotkey: 'Ctrl+Win+F9', groupTileHotkey: 'ctrl+win+f9' });
  assert.strictEqual(clash.length, 1, clash);
  assert.match(clash[0], /two hotkeys/);
});

test('кнопки Off нет ни у одного поля: выключает Clear, у всех', () => {
  const page = PAGES.find(p => p.id === 'hotkeys');
  assert.deepStrictEqual(page.fields.filter(f => f.allowOff).map(f => f.id), []);
});

// Встроенные — как их отдаёт `hotkey_defaults` на Windows.
const DEFAULTS_WIN = {
  hotkey: 'Super+Shift+C', projectsHotkey: 'Super+Shift+F10', tileHotkey: null,
  groupTileHotkey: 'Control+Super+F10', historyHotkey: 'Control+Super+Shift+F10',
  answersHotkey: 'Alt+Super+F10', annotateKey: 'Alt+Q', closeSessionKey: 'Control+W',
};

test('effectiveHotkey: пусто — встроенная, none — нет клавиши', () => {
  const { effectiveHotkey } = require('../frontend-src/settings-form');
  assert.strictEqual(effectiveHotkey('projectsHotkey', { projectsHotkey: '' }, DEFAULTS_WIN), 'Super+Shift+F10');
  assert.strictEqual(effectiveHotkey('projectsHotkey', { projectsHotkey: ' none ' }, DEFAULTS_WIN), null);
  assert.strictEqual(effectiveHotkey('tileHotkey', { tileHotkey: '' }, DEFAULTS_WIN), null);
  assert.strictEqual(effectiveHotkey('hotkey', { hotkey: 'Ctrl+K' }, DEFAULTS_WIN), 'Ctrl+K');
});

test('findHotkeyConflict ловит пустое поле со встроенной', () => {
  // Ровно случай перестановки projects ↔ answers: оба поля пустые.
  const { findHotkeyConflict } = require('../frontend-src/settings-form');
  const fields = { projectsHotkey: '', answersHotkey: '' };
  assert.strictEqual(findHotkeyConflict('answersHotkey', 'Shift+Win+F10', fields, DEFAULTS_WIN), 'projectsHotkey');
  assert.strictEqual(findHotkeyConflict('projectsHotkey', 'Alt+Win+F10', fields, DEFAULTS_WIN), 'answersHotkey');
  assert.strictEqual(findHotkeyConflict('hotkey', 'Alt+Super+Q', {}, DEFAULTS_WIN), null);
  assert.strictEqual(findHotkeyConflict('hotkey', 'Alt+Q', {}, DEFAULTS_WIN), 'annotateKey');
  assert.strictEqual(findHotkeyConflict('hotkey', 'Ctrl+W', {}, DEFAULTS_WIN), 'closeSessionKey');
  assert.strictEqual(findHotkeyConflict('closeSessionKey', 'Alt+Q', {}, DEFAULTS_WIN), 'annotateKey');
});

test('findHotkeyConflict не видит поле none и само поле', () => {
  const { findHotkeyConflict } = require('../frontend-src/settings-form');
  assert.strictEqual(
    findHotkeyConflict('answersHotkey', 'Super+Shift+F10', { projectsHotkey: 'none' }, DEFAULTS_WIN), null);
  assert.strictEqual(
    findHotkeyConflict('projectsHotkey', 'Shift+Super+F10', { projectsHotkey: '' }, DEFAULTS_WIN), null);
});

test('validate видит повтор встроенной клавиши', () => {
  const problems = validate({ sshHost: 'host', projectsHotkey: '', answersHotkey: 'Shift+Win+F10' }, DEFAULTS_WIN);
  assert.ok(problems.some(p => /two hotkeys/.test(p)), problems);
});

test('хоткей истории попал в ту же проверку на дубли', () => {
  // Тот же сторож, что у третьего: поле, забытое в GLOBAL_HOTKEYS, молчало бы
  // ровно про себя.
  const clash = validate({
    sshHost: 'host', projectsHotkey: 'Ctrl+Super+Shift+F10', historyHotkey: 'ctrl+super+shift+f10',
  });
  assert.strictEqual(clash.length, 1, clash);
  assert.match(clash[0], /two hotkeys/);
});

test('разные комбинации возражений не вызывают', () => {
  assert.deepStrictEqual(
    validate({
      sshHost: 'host',
      hotkey: 'Cmd+Shift+C',
      projectsHotkey: 'Alt+Cmd+Shift+C',
      tileHotkey: 'Ctrl+Alt+Cmd+C',
      historyHotkey: 'Ctrl+Alt+Shift+C',
    }),
    [],
  );
});

test('пустые второй и третий хоткеи возражений не вызывают', () => {
  // Пусто значит «взять встроенное», а не «сломанная комбинация».
  assert.deepStrictEqual(validate({ sshHost: 'host', hotkey: 'Cmd+Shift+C' }), []);
});

// ── Выбор терминала: помощник, а не поле конфига ───────────────────────────

test('пресет терминала не уезжает в конфиг отдельным ключом', () => {
  // Своего ключа у него нет намеренно: второй источник правды разошёлся бы с
  // полями, которые человек правит руками. Попади он в FIELDS — патч унёс бы
  // в config.yaml выдуманный ключ `terminalPreset`.
  const patch = fieldsToPatch({ ...configToFields({}), terminalPreset: 'iterm2' }, {});
  assert.ok(!('terminalPreset' in patch), JSON.stringify(patch));
});

test('поля терминала пресет не отменяет, а заполняет', () => {
  // Путь у всех разный — один homebrew на arm и на intel даёт два разных
  // префикса, — поэтому оба поля остаются на месте и правятся руками.
  const ids = PAGES.find(p => p.id === 'general').fields.map(f => f.id);
  assert.ok(ids.includes('terminal.file'), ids.join(' '));
  assert.ok(ids.includes('terminal.args'), ids.join(' '));
  // И помощник стоит перед ними: сначала выбирают терминал, потом правят путь.
  assert.ok(ids.indexOf('terminalPreset') < ids.indexOf('terminal.file'));
});

test('подпись пресета говорит, что на Windows терминал выбирает менеджер', () => {
  // Пикер больше не шлёт своё имя терминала в claude-session-open, и на
  // машине с windows11-manager пресет для сессий claude-wt не действует. Без
  // подписи это выглядит проигнорированной настройкой: выбран WezTerm, а
  // открывается wt. Значение из менеджера не показываем — хватит подписи.
  const preset = PAGES.find(p => p.id === 'general').fields.find(f => f.id === 'terminalPreset');
  assert.match(preset.hint, /windows11-manager/);
  assert.match(preset.hint, /claudeWt\.terminal/);
});

// Выпадашка размера — первый тип поля, у которого значение не строка и не
// булево, и круг «конфиг → поле → патч» на нём проверяется отдельно: строка из
// DOM (`<select>` отдаёт её всегда) обязана сравняться с числом из конфига,
// иначе нетронутое поле попадало бы в патч на каждом сохранении.
test('размер окна ходит по кругу числом, а не строкой', () => {
  const config = { pickerSize: { narrow: { width: 0, height: 80 }, wide: { width: 0, height: 0 } } };
  const fields = configToFields(config);
  assert.strictEqual(fields['pickerSize.narrow.height'], 80);
  // Ключа нет вовсе — показывается 65%, а не встроенный размер (см. тест
  // ниже); тут ключ height есть и равен явному числу, случай другой.

  // Нетронутая форма патча не даёт, хотя из DOM всё пришло бы строками.
  const fromDom = { ...fields, 'pickerSize.narrow.height': '80' };
  assert.deepStrictEqual(fieldsToPatch(fromDom, config), {});

  // Тронутая — даёт число, а не строку: yaml иначе получил бы `'95'`.
  const patch = fieldsToPatch({ ...fields, 'pickerSize.wide.width': '95' }, config);
  assert.deepStrictEqual(patch, { pickerSize: { wide: { width: 95 } } });
});

// Границы ширины ответов — те же поля `size`, что и стороны, рядом с шириной.
test('Answers min/max width — поля размера рядом с шириной, подсказка называет 1080', () => {
  const fields = PAGES.find(p => p.id === 'answers').fields;
  const ids = fields.map(f => f.id);
  const at = ids.indexOf('pickerSize.answers.width');
  assert.strictEqual(ids[at + 1], 'pickerSize.answers.minWidth');
  assert.strictEqual(ids[at + 2], 'pickerSize.answers.maxWidth');
  const byId = id => fields.find(f => f.id === id);
  assert.strictEqual(byId('pickerSize.answers.minWidth').label, 'Answers min width');
  assert.strictEqual(byId('pickerSize.answers.maxWidth').label, 'Answers max width');
  for (const id of ['minWidth', 'maxWidth']) assert.strictEqual(byId(`pickerSize.answers.${id}`).type, 'size');
  assert.match(byId('pickerSize.answers.maxWidth').hint, /1080 px/);
  // Прежняя подсказка «Default keeps the size…» для ширины стала неверной.
  assert.doesNotMatch(byId('pickerSize.answers.width').hint, /Default keeps/);
});

// Размер рамы ответов — на вкладке Answers первыми полями (решение Стаса
// 11.12), а на Window popup его больше нет: второй id сломал бы форму.
test('pickerSize.answers.* — первые четыре поля вкладки Answers и ни одного на Window popup', () => {
  const ids = id => PAGES.find(p => p.id === id).fields.map(f => f.id);
  assert.deepStrictEqual(ids('answers').slice(0, 4), [
    'pickerSize.answers.width', 'pickerSize.answers.minWidth',
    'pickerSize.answers.maxWidth', 'pickerSize.answers.height']);
  assert.deepStrictEqual(ids('window').filter(i => i.startsWith('pickerSize.answers.')), []);
  const all = PAGES.flatMap(p => p.fields.map(f => f.id));
  assert.strictEqual(new Set(all).size, all.length, 'id полей не повторяются');
});

// Открытие настроек без этих ключей не должно давать лишний патч, а набранное
// ложится числом и только в свой ключ.
test('границы ширины ответов: нет ключей — нет патча, правка — патч числом', () => {
  // Высоты узкого и широкого режима без ключей показываются 65 — это не про границы.
  const config = NO_PICKER_SIZE;
  const fields = configToFields(config);
  assert.strictEqual(fields['pickerSize.answers.minWidth'], 0);
  assert.strictEqual(fields['pickerSize.answers.maxWidth'], 0);
  assert.deepStrictEqual(fieldsToPatch({ ...fields, 'pickerSize.answers.minWidth': '0' }, config), {});
  assert.deepStrictEqual(
    fieldsToPatch({ ...fields, 'pickerSize.answers.minWidth': '1', 'pickerSize.answers.maxWidth': '1400' }, config),
    { pickerSize: { answers: { minWidth: 1, maxWidth: 1400 } } });
  assert.deepStrictEqual(validate({ ...fields, 'pickerSize.answers.maxWidth': 100.5 }, {}).length, 1);
});

// Нижнюю границу из окна настроек снимает радиокнопка `No limit`: поле px
// чисел 1-100 не принимает, и без неё снять её было бы нечем. У верхней
// границы Default и есть «нет», кнопки нет, а 100% — обычная доля.
test('No limit только у min ответов (патч 1), у max Default — без границы, 100% — доля', () => {
  const fields = PAGES.find(p => p.id === 'answers').fields;
  const byId = id => fields.find(f => f.id === id);
  const noLimit = id => byId(id).options.filter(o => o.label === 'No limit');
  assert.deepStrictEqual(noLimit('pickerSize.answers.minWidth'), [{ value: 1, label: 'No limit' }]);
  assert.deepStrictEqual(noLimit('pickerSize.answers.maxWidth'), [], 'у max своей кнопки нет');
  // Сразу после Default; у max список обычный, `100%` на месте.
  assert.deepStrictEqual(byId('pickerSize.answers.minWidth').options.slice(0, 2).map(o => o.value), [0, 1]);
  assert.deepStrictEqual(byId('pickerSize.answers.maxWidth').options, byId('pickerSize.answers.width').options);
  assert.ok(byId('pickerSize.answers.maxWidth').options.some(o => o.label === '100%'));
  assert.match(byId('pickerSize.answers.maxWidth').hint, /no limit/);
  assert.ok(byId('pickerSize.answers.minWidth').options.some(o => o.label === '100%'));
  assert.ok(!byId('pickerSize.answers.width').options.some(o => o.label === 'No limit'));
  assert.ok(!byId('pickerSize.answers.height').options.some(o => o.label === 'No limit'));

  const config = NO_PICKER_SIZE;
  const base = configToFields(config);
  const patch = fieldsToPatch(
    { ...base, 'pickerSize.answers.minWidth': '1', 'pickerSize.answers.maxWidth': '100' }, config);
  assert.deepStrictEqual(patch, { pickerSize: { answers: { minWidth: 1, maxWidth: 100 } } });

  // Перечитали конфиг с записанным — отмечена именно эта кнопка; max 100 — просто `100%`.
  const saved = { ...config, pickerSize: { ...config.pickerSize, answers: { minWidth: 1, maxWidth: 100 } } };
  const again = configToFields(saved);
  const checked = id => byId(id).options.find(o => o.value === again[id]).label;
  assert.strictEqual(checked('pickerSize.answers.minWidth'), 'No limit');
  assert.strictEqual(checked('pickerSize.answers.maxWidth'), '100%');
  assert.deepStrictEqual(fieldsToPatch(again, saved), {}, 'перечитанная форма патча не даёт');
});

test('SIZE_CHOICES содержит 100', () => {
  const field = PAGES.flatMap(p => p.fields).find(f => f.id === 'pickerSize.narrow.height');
  assert.strictEqual(field.type, 'size');
  assert.ok(field.options.some(o => o.value === 100));
});

// Подложка позади пикера — две галки на странице Window popup, после полей
// размера: решение «затемнять ли» относится к тому же выбору «каким видеть
// окно», что и сам размер, и на отдельную страницу его заводить незачем.
test('scrim.narrow и scrim.wide — булевы поля на странице Window popup, после размеров', () => {
  const ids = PAGES.find(p => p.id === 'window').fields.map(f => f.id);
  assert.ok(ids.includes('scrim.narrow'));
  assert.ok(ids.includes('scrim.wide'));
  assert.ok(ids.indexOf('pickerSize.wide.height') < ids.indexOf('scrim.narrow'));
  const byId = id => PAGES.find(p => p.id === 'window').fields.find(f => f.id === id);
  assert.strictEqual(byId('scrim.narrow').type, 'bool');
  assert.strictEqual(byId('scrim.wide').type, 'bool');
  assert.strictEqual(byId('scrim.narrow').label, 'Dim the desktop behind the list');
  assert.strictEqual(byId('scrim.wide').label, 'Dim the desktop behind the wide view');
});

// Выбор монитора — там же и после подложки: вопрос «каким видеть окно» тот же,
// а «где именно оно появится» — его продолжение.
test('showOnActiveDisplay — булево поле на странице Window popup, после подложки', () => {
  const page = PAGES.find(p => p.id === 'window');
  const ids = page.fields.map(f => f.id);
  assert.ok(ids.includes('showOnActiveDisplay'));
  assert.ok(ids.indexOf('scrim.wide') < ids.indexOf('showOnActiveDisplay'));
  const field = page.fields.find(f => f.id === 'showOnActiveDisplay');
  assert.strictEqual(field.type, 'bool');
  assert.strictEqual(field.label, 'Show on active display');
});

// Порядок галок повторяет порядок вопросов: сперва где появится сам список,
// потом где появится окно сессии. Соседство тут и есть подсказка о том, что
// это две разные галки, а не одна.
test('openOnActiveDisplay — булево поле там же, сразу за галкой про пикер', () => {
  const page = PAGES.find(p => p.id === 'window');
  const ids = page.fields.map(f => f.id);
  assert.ok(ids.includes('openOnActiveDisplay'));
  assert.strictEqual(ids.indexOf('openOnActiveDisplay'), ids.indexOf('showOnActiveDisplay') + 1);
  const field = page.fields.find(f => f.id === 'openOnActiveDisplay');
  assert.strictEqual(field.type, 'bool');
  assert.strictEqual(field.label, 'Open sessions on active display');
});

test('scrim без ключа в конфиге показывает выключенным, а патч несёт включённый флаг', () => {
  const original = { sshHost: 'host', ...NO_PICKER_SIZE };
  const fields = configToFields(original);
  assert.strictEqual(fields['scrim.narrow'], false);
  assert.strictEqual(fields['scrim.wide'], false);
  const patch = fieldsToPatch({ ...fields, 'scrim.wide': true }, original);
  assert.deepStrictEqual(patch, { scrim: { wide: true } });
});

// Отсутствующая высота показывается формой как 65%, а не как Default, — но
// это рекомендация, а не факт: при отсутствующем ключе `wanted_size` в
// main.rs берёт встроенный размер, а не долю экрана. «Default» тут выглядело
// бы честно, но выделило бы единственный пункт списка без значения; 65 же
// доедет до config.yaml вместе с первым настоящим autosave или Save. Явный
// ноль в файле — это Default, записанный кем-то намеренно (в том числе самой
// формой при возврате человеком к встроенному размеру), и превращать его
// обратно в 65 нельзя.
test('отсутствующая высота в форме — 65, явный ноль — Default', () => {
  assert.strictEqual(configToFields({})['pickerSize.narrow.height'], 65);
  assert.strictEqual(configToFields({})['pickerSize.wide.height'], 65);
  // Ширины отсутствие ключа не трогает — путать «сколько сессий влезет» с
  // «насколько окно широкое» нечем.
  assert.strictEqual(configToFields({})['pickerSize.narrow.width'], 0);
  assert.strictEqual(configToFields({})['pickerSize.wide.width'], 0);
  assert.strictEqual(configToFields({
    pickerSize: { narrow: { width: 0, height: 0 }, wide: { width: 0, height: 0 } },
  })['pickerSize.narrow.height'], 0);
  assert.strictEqual(configToFields({
    pickerSize: { narrow: { width: 0, height: 0 }, wide: { width: 0, height: 0 } },
  })['pickerSize.wide.height'], 0);
});

// Показанная человеку подмена (65 вместо 0) и база, с которой сверяется
// патч, обязаны быть разными функциями: сверься патч с тем же `configToFields`,
// что рисует форму, обе стороны читали бы 65 одинаково, патч выходил бы
// пустым, и высота никогда не долетела бы до config.yaml — то есть подмена
// делала бы ровно противоположное задуманному, молча.
test('подмена 65 не топит патч: отсутствующий ключ патчится, явный ноль — нет', () => {
  const missing = configToFields({});
  const patchFromMissing = fieldsToPatch(missing, {});
  assert.ok('pickerSize' in patchFromMissing, 'патч не увидел отсутствующую высоту');
  assert.strictEqual(patchFromMissing.pickerSize.narrow.height, 65);

  const zeroed = {
    pickerSize: { narrow: { width: 0, height: 0 }, wide: { width: 0, height: 0 } },
  };
  const fieldsFromZeroed = configToFields(zeroed);
  const patchFromZeroed = fieldsToPatch(fieldsFromZeroed, zeroed);
  assert.deepStrictEqual(patchFromZeroed, {}, 'явный ноль не должен снова стать патчем на 65');
});

// Пиксели — вписанные вручную (или подобранные раньше) — форма обязана
// довести до конфига как есть: fromField у size — тот же путь, что у choice,
// и границу 101 он не проверяет вовсе, её сторожит validate.
test('пиксели ≥ 101 доходят до патча числом', () => {
  const patch = fieldsToPatch(
    { ...configToFields({}), 'pickerSize.narrow.width': 1400 }, {},
  );
  assert.strictEqual(patch.pickerSize.narrow.width, 1400);
});

test('validate размера принимает 0, доли 1-100 и пиксели ≥ 101', () => {
  const base = configToFields({});
  const ok = (width) => validate({ ...base, sshHost: 'host', 'pickerSize.narrow.width': width });
  assert.deepStrictEqual(ok(0), []);
  assert.deepStrictEqual(ok(50), []);
  assert.deepStrictEqual(ok(100), []);
  assert.deepStrictEqual(ok(1400), []);
  assert.notDeepStrictEqual(ok(0.5), []);
  assert.notDeepStrictEqual(ok(-10), []);
  // Зазор между долей и пикселями: не дотягивает ни до 100% (доля кончается
  // на 100), ни до 101 пикселя. Тот же зазор отвергает `scale_axis` в Rust —
  // разойдись они, форма пропустила бы то, что окно потом откатит молча.
  assert.notDeepStrictEqual(ok(100.5), []);
});

// Ревью Task 8: этот путь не про поле пикселей (то само не даёт написать
// 1–100 и не пишет пиксели меньше 101 вовсе) — он про config.yaml, правленный
// руками мимо формы. `toField`/`baselineFields` там ничего не отсекают
// (числа пропускаются как есть), и единственный сторож на этом пути —
// `validate` в момент сохранения: полный проход raw-конфиг → configToFields →
// validate, а не собранный вручную `fields`, — чтобы не остаться голословным
// про «где-то ловится».
test('испорченное вручную значение в config.yaml ловит validate, а не только форма', () => {
  const config = {
    sshHost: 'host',
    pickerSize: { narrow: { width: -5000, height: 0.3 }, wide: { width: 0, height: 0 } },
  };
  const fields = configToFields(config);
  // Значения дошли до формы как есть — обрезать их тут некому.
  assert.strictEqual(fields['pickerSize.narrow.width'], -5000);
  assert.strictEqual(fields['pickerSize.narrow.height'], 0.3);
  const problems = validate(fields);
  assert.ok(problems.some(p => p.includes('pickerSize.narrow.width')), problems.join('; '));
  assert.ok(problems.some(p => p.includes('pickerSize.narrow.height')), problems.join('; '));
});

// Ноль — не «пусто», а полноценный выбор: он значит «встроенный размер».
// Пропусти его патч, как пропускает пустую строку, и вернуться с 80% на
// Default стало бы нечем — удалять ключи merge_patch не умеет.
test('возврат к встроенному размеру записывается, а не пропускается', () => {
  // wide.height задан явно (0), а не пропущен: иначе отсутствие подставило бы
  // 65 и добавило бы в патч лишний `pickerSize.wide.height`, замутив
  // проверку про narrow.
  const config = { pickerSize: { narrow: { height: 80 }, wide: { height: 0 } } };
  const fields = configToFields(config);
  const patch = fieldsToPatch({ ...fields, 'pickerSize.narrow.height': '0' }, config);
  assert.deepStrictEqual(patch, { pickerSize: { narrow: { height: 0 } } });
});

// ── Затемнение старых строк ────────────────────────────────────────────────

test('stale-настройки находятся только на отдельной вкладке', () => {
  const general = PAGES.find(page => page.id === 'general');
  const stale = PAGES.find(page => page.id === 'stale');
  assert.strictEqual(stale.title, 'Dim stale sessions');
  assert.deepStrictEqual(stale.fields.map(field => field.id), [
    'stale.enabled',
    'stale.sessionHours',
    'stale.compactMinutes',
    'stale.projectHours',
    'stale.opacity',
  ]);
  assert.ok(!general.fields.some(field => field.id.startsWith('stale.')));

  const opacity = stale.fields.find(field => field.id === 'stale.opacity');
  assert.deepStrictEqual(
    { type: opacity.type, min: opacity.min, max: opacity.max, step: opacity.step },
    { type: 'range', min: 0.1, max: 1, step: 0.1 },
  );
});

test('stale-настройки показывают defaults', () => {
  const fields = configToFields(NO_PICKER_SIZE);
  assert.strictEqual(fields['stale.enabled'], false);
  assert.strictEqual(fields['stale.sessionHours'], 2);
  assert.strictEqual(fields['stale.compactMinutes'], 10);
  assert.strictEqual(fields['stale.projectHours'], 24);
  assert.strictEqual(fields['stale.opacity'], 0.5);
  assert.deepStrictEqual(fieldsToPatch(fields, NO_PICKER_SIZE), {});
});

test('stale-умолчания и границы opacity не расходятся между config-shape и формой', () => {
  // Умолчания и граница 0.1..1 продублированы намеренно, в трёх местах:
  // DEFAULTS/normalizeConfig в config-shape.js, поле stale.opacity в PAGES и
  // validNumber в validate() — оба в settings-form.js. Второй источник правды
  // тут неизбежен (форма не может звать normalizeConfig ради одной цифры на
  // каждый рендер), а вот молчаливый он быть не должен: как у
  // defaultCollapsedFor в picker-panels.js и у диапазона pickerSize, эта
  // дублированная правда сверяется тестом, который гоняет настоящие функции с
  // обеих сторон, — иначе правка одного DEFAULTS оставила бы форму показывать
  // старое число, и заметить это можно было бы только диффом двух файлов.
  const normalized = normalizeConfig({}).stale;
  const fields = configToFields({});
  for (const key of ['enabled', 'sessionHours', 'compactMinutes', 'projectHours', 'opacity']) {
    assert.strictEqual(fields[`stale.${key}`], normalized[key], key);
  }

  const opacityField = PAGES.flatMap(p => p.fields).find(f => f.id === 'stale.opacity');
  assert.strictEqual(opacityField.type, 'range');

  for (const bound of [opacityField.min, opacityField.max]) {
    // Границы слайдера обязаны быть значениями, которые normalizeConfig
    // пропускает без изменений, — иначе ползунок предлагал бы человеку
    // значение, которое рантайм тут же откатит на умолчание, — и которые
    // validate принимает без единой жалобы.
    assert.strictEqual(
      normalizeConfig({ stale: { opacity: bound } }).stale.opacity,
      bound,
      `граница ${bound} не пережила normalizeConfig`,
    );
    // sshHost задан отдельно от stale-полей: пустой хост сам по себе проблема
    // (см. validate), а тут проверяется только граница opacity.
    const problems = validate({ ...fields, sshHost: 'host', 'stale.opacity': bound });
    assert.deepStrictEqual(problems, [], `граница ${bound}: ${JSON.stringify(problems)}`);
  }
});

test('stale-настройка уезжает точечным числовым патчем', () => {
  const original = {
    stale: { enabled: true, sessionHours: 2, projectHours: 24, opacity: 0.5 },
    ...NO_PICKER_SIZE,
  };
  const fields = configToFields(original);
  assert.deepStrictEqual(
    fieldsToPatch({ ...fields, 'stale.opacity': '0.7' }, original),
    { stale: { opacity: 0.7 } },
  );
  assert.deepStrictEqual(
    fieldsToPatch({ ...fields, 'stale.projectHours': '36' }, original),
    { stale: { projectHours: 36 } },
  );
  assert.deepStrictEqual(
    fieldsToPatch({ ...fields, 'stale.compactMinutes': '15' }, original),
    { stale: { compactMinutes: 15 } },
  );
});

test('старый ключ stale.projectDays формой не читается и не пишется', () => {
  // Task 1 перевела рантайм на stale.projectHours; форма не должна знать
  // про старое имя ключа вовсе — ни при чтении, ни при записи патча.
  // NO_PICKER_SIZE держит высоту явным нулём по обеим раскладкам — иначе
  // отсутствующий ключ подставил бы в форму рекомендованные 65%, и патч
  // принёс бы лишний pickerSize вместо ожидаемого пустого объекта.
  const original = { stale: { projectDays: 30 }, ...NO_PICKER_SIZE };
  const fields = configToFields(original);
  assert.strictEqual(fields['stale.projectHours'], 24);
  assert.ok(!('stale.projectDays' in fields), Object.keys(fields).join(' '));

  const patch = fieldsToPatch({ ...fields, 'stale.projectDays': '99' }, original);
  assert.deepStrictEqual(patch, {}, JSON.stringify(patch));
});

test('stale.enabled одинаково строго читается runtime и формой', () => {
  for (const enabled of ['yes', 1, [], {}]) {
    const config = { stale: { enabled } };
    assert.strictEqual(normalizeConfig(config).stale.enabled, false, String(enabled));
    assert.strictEqual(configToFields(config)['stale.enabled'], false, String(enabled));
  }

  for (const enabled of [true, false]) {
    assert.strictEqual(configToFields({ stale: { enabled } })['stale.enabled'], enabled);
  }
  assert.strictEqual(configToFields({ onlyLive: 'yes' }).onlyLive, true);
});

test('форма отвергает плохие stale-пороги и opacity', () => {
  const valid = { ...configToFields({}), sshHost: 'host' };
  assert.deepStrictEqual(validate(valid), []);

  assert.deepStrictEqual(validate({
    ...valid,
    'stale.sessionHours': '3.5',
    'stale.projectHours': '36',
    'stale.opacity': '0.7',
  }), []);

  for (const [id, value] of [
    ['stale.sessionHours', ''],
    ['stale.sessionHours', 0],
    ['stale.compactMinutes', 0],
    ['stale.compactMinutes', ''],
    ['stale.projectHours', -1],
    ['stale.opacity', 0.09],
    ['stale.opacity', 1.01],
    ['stale.opacity', 'none'],
  ]) {
    const problems = validate({ ...valid, [id]: value });
    assert.ok(problems.some(problem => problem.includes(id)), `${id}=${value}: ${problems}`);
  }
});

test('валидация stale-чисел отвергает значения других типов до Number coercion', () => {
  const valid = { ...configToFields({}), sshHost: 'host' };
  for (const [id, validValue] of [
    ['stale.sessionHours', 3.5],
    ['stale.compactMinutes', 15],
    ['stale.projectHours', 36],
    ['stale.opacity', 0.7],
  ]) {
    for (const malformed of [true, [validValue], { valueOf: () => validValue }]) {
      const problems = validate({ ...valid, [id]: malformed });
      assert.ok(
        problems.some(problem => problem.includes(id)),
        `${id} принял ${Object.prototype.toString.call(malformed)}: ${problems}`,
      );
    }
  }
});

test('выпадашка редакторов знает те же редакторы и в том же порядке, что editor.rs', () => {
  // Порядок — это приоритет автовыбора, и показывать его иначе, чем ищет
  // Rust, значило бы обещать человеку не тот редактор под «Auto».
  const { EDITORS } = require('../frontend-src/settings-form');
  const fs = require('node:fs');
  const path = require('node:path');
  const rust = fs.readFileSync(path.join(__dirname, '..', 'src-tauri', 'src', 'editor.rs'), 'utf8');
  const known = rust.slice(rust.indexOf('pub const KNOWN'));
  const ids = [...known.matchAll(/\bid: "([a-z]+)"/g)].map(m => m[1]);
  assert.ok(ids.length >= 3, 'KNOWN не найден в editor.rs — тест сторожит не то');
  assert.deepStrictEqual(EDITORS.map(e => e.value), ids);
});

test('editorSshRemote — булево поле на странице Paths, сразу за редактором', () => {
  // Рядом с редактором: галка меняет, чем он открывает удалённую папку, и
  // работает только с Zed — подсказка обязана это сказать.
  const page = PAGES.find(p => p.id === 'paths');
  const ids = page.fields.map(f => f.id);
  assert.strictEqual(ids.indexOf('editorSshRemote'), ids.indexOf('editor') + 1);
  const field = page.fields.find(f => f.id === 'editorSshRemote');
  assert.strictEqual(field.type, 'bool');
  assert.strictEqual(field.label, 'Use SSH Remote');
  assert.match(field.hint, /Zed only/);
});

test('выбор редактора считается по значению editor', () => {
  const { matchEditor } = require('../frontend-src/settings-form');
  assert.strictEqual(matchEditor(''), 'auto');
  assert.strictEqual(matchEditor(undefined), 'auto');
  assert.strictEqual(matchEditor(' Zed '), 'zed');
  assert.strictEqual(matchEditor('code'), 'vscode');
  assert.strictEqual(matchEditor('cursor'), 'cursor');
  assert.strictEqual(matchEditor('Sublime Text'), 'other');
  assert.strictEqual(matchEditor('X:\\Tools\\Cursor.exe'), 'other');
});

test('выпадашка редакторов в патч не попадает — ключа у неё нет', () => {
  const patch = fieldsToPatch({ ...configToFields({}), editor: 'zed' }, {});
  assert.ok(!('editorPreset' in patch), 'выдуманный ключ уехал бы в config.yaml');
  assert.strictEqual(patch.editor, 'zed');
});

test('пороги контекста: умолчания формы совпадают с config-shape и session-glyph', () => {
  // Три места знают одни и те же числа: форма (умолчание поля), нормализация
  // конфига и отрисовка без конфига. Разойдись они — пустой config.yaml
  // красил бы не так, как обещает открытая вкладка настроек.
  const { CONTEXT_LEVELS, CONTEXT_TOKEN_LEVELS } = require('../frontend-src/session-glyph.js');
  const fields = configToFields({});
  const config = normalizeConfig({});
  assert.deepStrictEqual(config.contextLevels, { bright: 15, warn: 20, hot: 30 });
  assert.deepStrictEqual(config.contextTokenLevels, { bright: 150, warn: 200, hot: 300 });
  assert.strictEqual(config.contextUnit, 'tokens');
  assert.deepStrictEqual({ ...CONTEXT_LEVELS }, config.contextLevels);
  assert.deepStrictEqual({ ...CONTEXT_TOKEN_LEVELS }, config.contextTokenLevels);
  for (const key of Object.keys(config.contextLevels)) {
    assert.strictEqual(fields[`contextLevels.${key}`], config.contextLevels[key], key);
    assert.strictEqual(fields[`contextTokenLevels.${key}`], config.contextTokenLevels[key], key);
  }
  assert.strictEqual(fields.contextUnit, 'tokens');
});

test('contextUnit и contextTokenLevels: мусор откатывается на умолчание по одному', () => {
  const config = normalizeConfig({
    contextUnit: 'bytes', contextTokenLevels: { bright: 'x', warn: 250, hot: -5 },
  });
  assert.strictEqual(config.contextUnit, 'tokens');
  assert.deepStrictEqual(config.contextTokenLevels, { bright: 150, warn: 250, hot: 300 });
  assert.strictEqual(normalizeConfig({ contextUnit: ' Percent ' }).contextUnit, 'percent');
});

test('пороги контекста уезжают точечным патчем', () => {
  const original = { contextLevels: { bright: 15, warn: 20, hot: 30 }, ...NO_PICKER_SIZE };
  const fields = configToFields(original);
  assert.deepStrictEqual(
    fieldsToPatch({ ...fields, 'contextLevels.bright': '20' }, original),
    { contextLevels: { bright: 20 } },
  );
});

test('пороги контекста в токенах уезжают патчем, проверка ступеней действует на оба набора', () => {
  const original = { contextTokenLevels: { bright: 150, warn: 200, hot: 300 }, ...NO_PICKER_SIZE };
  const fields = configToFields(original);
  assert.deepStrictEqual(
    fieldsToPatch({ ...fields, 'contextTokenLevels.warn': '250', contextUnit: 'percent' }, original),
    { contextTokenLevels: { warn: 250 }, contextUnit: 'percent' },
  );
  const base = { ...configToFields({}), sshHost: 'host' };
  const has = (patch, word) => validate({ ...base, ...patch }).some(p => p.includes(word));
  assert.ok(!validate(base).some(p => p.startsWith('contextTokenLevels')));
  assert.ok(has({ 'contextTokenLevels.warn': '100' }, 'contextTokenLevels.warn must be higher'));
  assert.ok(has({ 'contextTokenLevels.hot': '-1' }, 'contextTokenLevels.hot must be between'));
  assert.ok(!validate({ ...base, 'contextTokenLevels.bright': '0' })
    .some(p => p.startsWith('contextTokenLevels')));
});

test('пороги контекста: вне 0–100 и не по возрастанию — отказ, ноль выключает', () => {
  const base = { ...configToFields({}), sshHost: 'host' };
  const has = (patch, word) => validate({ ...base, ...patch }).some(p => p.includes(word));
  assert.ok(!validate(base).some(p => p.startsWith('contextLevels')));
  assert.ok(has({ 'contextLevels.hot': '120' }, 'contextLevels.hot must be between'));
  assert.ok(has({ 'contextLevels.bright': '-1' }, 'contextLevels.bright must be between'));
  assert.ok(has({ 'contextLevels.warn': '10' }, 'contextLevels.warn must be higher'));
  assert.ok(has({ 'contextLevels.hot': '20' }, 'contextLevels.hot must be higher'));
  // Выключенная ступень в сравнении не участвует: 0 у светлой — не «ниже нуля».
  assert.ok(!validate({ ...base, 'contextLevels.bright': '0' })
    .some(p => p.startsWith('contextLevels')));
  assert.ok(!validate({ ...base, 'contextLevels.warn': '0', 'contextLevels.bright': '25' })
    .some(p => p.startsWith('contextLevels')));
});

test('пороги prompts: умолчания формы совпадают с config-shape и session-glyph', () => {
  const { PROMPT_LEVELS } = require('../frontend-src/session-glyph.js');
  const fields = configToFields({});
  const config = normalizeConfig({});
  assert.deepStrictEqual(config.prompts, { showFrom: 10, warn: 30, hot: 50 });
  assert.deepStrictEqual({ ...PROMPT_LEVELS }, config.prompts);
  for (const key of Object.keys(config.prompts)) {
    assert.strictEqual(fields[`prompts.${key}`], config.prompts[key], key);
  }
  const colFields = PAGES.find(p => p.id === 'columns').fields;
  assert.deepStrictEqual(
    colFields.slice(4).map(f => f.id),
    ['prompts.showFrom', 'prompts.warn', 'prompts.hot'],
  );
});

test('пороги prompts: точечный патч и валидация', () => {
  const original = { prompts: { showFrom: 10, warn: 30, hot: 50 }, ...NO_PICKER_SIZE };
  const fields = configToFields(original);
  assert.deepStrictEqual(
    fieldsToPatch({ ...fields, 'prompts.showFrom': '5' }, original),
    { prompts: { showFrom: 5 } },
  );
  const base = { ...configToFields({}), sshHost: 'host' };
  const problems = (patch) => validate({ ...base, ...patch }).filter(p => p.startsWith('prompts.'));
  assert.deepStrictEqual(problems({}), []);
  assert.deepStrictEqual(problems({ 'prompts.showFrom': '0' }), []);
  // showFrom >= warn разрешено: показывать только уже жёлтые/красные.
  assert.deepStrictEqual(problems({ 'prompts.showFrom': '30', 'prompts.warn': '30', 'prompts.hot': '50' }), []);
  // Выключение одной или обеих ступеней подсветки разрешено.
  assert.deepStrictEqual(problems({ 'prompts.warn': '0', 'prompts.hot': '50' }), []);
  assert.deepStrictEqual(problems({ 'prompts.warn': '30', 'prompts.hot': '0' }), []);
  assert.deepStrictEqual(problems({ 'prompts.warn': '0', 'prompts.hot': '0' }), []);
  assert.ok(problems({ 'prompts.showFrom': '-1' }).some(p => p.includes('prompts.showFrom must be from 0 to 100000')));
  assert.ok(problems({ 'prompts.hot': '100001' }).some(p => p.includes('prompts.hot must be from 0 to 100000')));
  assert.ok(problems({ 'prompts.warn': '10.5' }).some(p => p.includes('prompts.warn must be a whole number')));
  assert.ok(problems({ 'prompts.warn': '50', 'prompts.hot': '50' }).some(p => p.includes('prompts.hot must be higher than prompts.warn')));
  assert.ok(problems({ 'prompts.warn': '60', 'prompts.hot': '50' }).some(p => p.includes('prompts.hot must be higher than prompts.warn')));
});

test('cacheWarnMinutes: поле во вкладке context, умолчание совпадает с config-shape', () => {
  const page = PAGES.find(p => p.id === 'context');
  assert.ok(page.fields.some(f => f.id === 'cacheWarnMinutes'), 'поля cacheWarnMinutes нет во вкладке context');
  assert.strictEqual(configToFields({}).cacheWarnMinutes, normalizeConfig({}).cacheWarnMinutes);
});

test('cacheWarnMinutes: 0 и 59 проходят, 60, -1 и дробь — отказ', () => {
  const base = { ...configToFields({}), sshHost: 'host' };
  const bad = v => validate({ ...base, cacheWarnMinutes: v }).some(p => p.startsWith('cacheWarnMinutes'));
  assert.ok(!bad('0'));
  assert.ok(!bad('59'));
  assert.ok(bad('60'));
  assert.ok(bad('-1'));
  assert.ok(bad('2.5'));
});

test('hideDimmedFromTaskbar больше не поле формы', () => {
  // Её заменила галка hide dimmed windows в ui.json (решение Стаса 25.11, 2a):
  // два выключателя одного действия расходились бы. Ключ из config.yaml
  // читается только ради миграции (toggleDefaults в sessions.html), окно
  // настроек его больше не пишет.
  for (const page of PAGES) {
    assert.ok(!page.fields.some(f => f.id === 'hideDimmedFromTaskbar'),
      `поле hideDimmedFromTaskbar осталось на вкладке ${page.id}`);
  }
  const config = { hideDimmedFromTaskbar: true };
  assert.ok(!('hideDimmedFromTaskbar' in fieldsToPatch(configToFields(config), config)),
    'окно настроек всё ещё пишет hideDimmedFromTaskbar в config.yaml');
});

test('autoCompact: своя вкладка, умолчания совпадают с config-shape', () => {
  const page = PAGES.find(p => p.id === 'autocompact');
  assert.ok(page, 'вкладки autocompact нет');
  assert.deepStrictEqual(page.fields.map(f => f.id),
    ['autoCompact.enabled', 'autoCompact.threshold', 'autoCompact.after',
      'autoCompact.extend', 'autoCompact.extendParents', 'autoCompact.extendAll', 'autoCompact.extendAfter',
      'autoCompact.extendThreshold', 'autoCompact.beforeRun']);
  const fields = configToFields({});
  const shape = normalizeConfig({}).autoCompact;
  assert.strictEqual(fields['autoCompact.enabled'], shape.enabled);
  assert.strictEqual(fields['autoCompact.threshold'], shape.threshold);
  assert.strictEqual(fields['autoCompact.after'], shape.after);
  assert.strictEqual(fields['autoCompact.extend'], shape.extend);
  assert.strictEqual(fields['autoCompact.extendParents'], shape.extendParents);
  assert.strictEqual(fields['autoCompact.extendAfter'], shape.extendAfter);
  assert.strictEqual(fields['autoCompact.extendThreshold'], shape.extendThreshold);
  assert.strictEqual(fields['autoCompact.beforeRun'], shape.beforeRun);
});

test('autoCompact: compact перед выполнением - целые токены, 0 выключает', () => {
  const base = { ...configToFields({}), sshHost: 'host' };
  const bad = v => validate({ ...base, 'autoCompact.beforeRun': v }).some(p => p.startsWith('autoCompact.beforeRun'));
  assert.ok(!bad('0'));
  assert.ok(!bad('250000'));
  assert.ok(bad('-1'));
  assert.ok(bad('1000.5'));
});

test('autoCompact: порог 1…100 и минуты 1…59, только целые', () => {
  const base = { ...configToFields({}), sshHost: 'host' };
  const bad = (id, v) => validate({ ...base, [id]: v }).some(p => p.startsWith(id));
  assert.ok(!bad('autoCompact.threshold', '1'));
  assert.ok(!bad('autoCompact.threshold', '100'));
  assert.ok(bad('autoCompact.threshold', '0'));
  assert.ok(bad('autoCompact.threshold', '101'));
  assert.ok(bad('autoCompact.threshold', '16.5'));
  assert.ok(!bad('autoCompact.after', '59'));
  assert.ok(bad('autoCompact.after', '60'));
  assert.ok(bad('autoCompact.after', '0'));
  assert.ok(bad('autoCompact.after', '58.5'));
});

test('autoCompact: минуты продления 1…55, только целые', () => {
  const base = { ...configToFields({}), sshHost: 'host' };
  const bad = v => validate({ ...base, 'autoCompact.extendAfter': v })
    .some(p => p.startsWith('autoCompact.extendAfter'));
  assert.ok(!bad('1'));
  assert.ok(!bad('55'));
  assert.ok(bad('0'));
  assert.ok(bad('56'));
  assert.ok(bad('52.5'));
});

test('autoCompact: порог продления 1…100, только целые', () => {
  const base = { ...configToFields({}), sshHost: 'host' };
  const bad = v => validate({ ...base, 'autoCompact.extendThreshold': v })
    .some(p => p.startsWith('autoCompact.extendThreshold'));
  assert.ok(!bad('1'));
  assert.ok(!bad('100'));
  assert.ok(bad('0'));
  assert.ok(bad('101'));
  assert.ok(bad('10.5'));
});

test('autoCompact: галка продления уходит в патч одним ключом', () => {
  const fields = { ...configToFields(NO_PICKER_SIZE), 'autoCompact.extend': true };
  assert.deepStrictEqual(fieldsToPatch(fields, NO_PICKER_SIZE), { autoCompact: { extend: true } });
});

test('autoCompact: галка прогрева родителей уходит в патч одним ключом', () => {
  const fields = { ...configToFields(NO_PICKER_SIZE), 'autoCompact.extendParents': true };
  assert.deepStrictEqual(fieldsToPatch(fields, NO_PICKER_SIZE), { autoCompact: { extendParents: true } });
});

test('autoCompact: включение уходит в патч одним ключом', () => {
  const fields = { ...configToFields(NO_PICKER_SIZE), 'autoCompact.enabled': true };
  assert.deepStrictEqual(fieldsToPatch(fields, NO_PICKER_SIZE), { autoCompact: { enabled: true } });
});

// Вкладка Statusline: два выключателя блоков слева и адрес usage. Своя
// вкладка, а не поля на Window popup: все три — про одну строку внизу окна.
// Хранятся в config.yaml, а не в ui.json, — см. тест про statusline в
// config-shape.test.js.
test('вкладка Statusline: два выключателя и адрес usage', () => {
  const page = PAGES.find(p => p.id === 'statusline');
  assert.ok(page, 'вкладки statusline нет');
  assert.strictEqual(page.title, 'Statusline');
  const byId = id => page.fields.find(f => f.id === id);
  assert.deepStrictEqual(page.fields.map(f => f.id),
    ['statusline.sortControl', 'statusline.menuHint', 'claudeUsageUrl']);
  assert.strictEqual(byId('statusline.sortControl').type, 'bool');
  assert.strictEqual(byId('statusline.sortControl').default, true);
  assert.strictEqual(byId('statusline.menuHint').type, 'bool');
  assert.strictEqual(byId('statusline.menuHint').default, true);
  assert.strictEqual(byId('claudeUsageUrl').type, 'text');
});

test('выключатели статуслайна без ключа показаны включёнными, и в патч сами не едут', () => {
  const original = { sshHost: 'host', ...NO_PICKER_SIZE };
  const fields = configToFields(original);
  assert.strictEqual(fields['statusline.sortControl'], true);
  assert.strictEqual(fields['statusline.menuHint'], true);
  assert.strictEqual(fields.claudeUsageUrl, '');
  assert.deepStrictEqual(fieldsToPatch(fields, original), {});
  assert.deepStrictEqual(fieldsToPatch({ ...fields, 'statusline.menuHint': false }, original),
    { statusline: { menuHint: false } });
});

test('поведение после ответа выбирается из трёх, умолчание next', () => {
  const page = PAGES.find(p => p.id === 'answers');
  const field = page.fields.find(f => f.id === 'answersAfterSend');
  assert.ok(field, 'поля answersAfterSend нет на вкладке Answers');
  assert.strictEqual(field.type, 'choice');
  assert.strictEqual(field.default, 'next');
  assert.deepStrictEqual(field.options.map(o => o.value), ['next', 'close', 'stay']);
});

test('вкладка Answers: настройки режима ответов, в Hotkeys их нет', () => {
  const ids = id => PAGES.find(p => p.id === id).fields.map(f => f.id);
  const moved = ['answersAfterSend', 'answersPersistent', 'answersReopen', 'answersZoneOpen', 'answersZone', 'answersIncludeSeen', 'answersDimAnswered',
    'answersTaskSummary', 'answersAllowCommands', 'answersLineHeight', 'answersParagraphSpacing'];
  // Четыре поля рамы идут первыми (11.12), за ними — настройки поведения.
  assert.deepStrictEqual(ids('answers').slice(4), moved);
  assert.deepStrictEqual(ids('hotkeys').filter(id => moved.includes(id)), []);
  // Клавиши режима остаются там, где все клавиши.
  assert.ok(ids('hotkeys').includes('answersHotkey'));
  assert.ok(ids('hotkeys').includes('annotateKey'));
});

test('answersAllowCommands: галка, умолчание выключено, включает только true', () => {
  const { normalizeConfig } = require('../frontend-src/config-shape');
  const field = PAGES.find(p => p.id === 'answers').fields.find(f => f.id === 'answersAllowCommands');
  assert.strictEqual(field.type, 'bool');
  assert.strictEqual(field.default, false);
  assert.strictEqual(normalizeConfig(null).answersAllowCommands, false);
  assert.strictEqual(normalizeConfig({ answersAllowCommands: true }).answersAllowCommands, true);
  for (const junk of ['true', 1, {}, null]) {
    assert.strictEqual(normalizeConfig({ answersAllowCommands: junk }).answersAllowCommands, false, String(junk));
  }
});

test('просмотренные с вопросом: галка, умолчание включено', () => {
  const page = PAGES.find(p => p.id === 'answers');
  const field = page.fields.find(f => f.id === 'answersIncludeSeen');
  assert.strictEqual(field.type, 'bool');
  assert.strictEqual(field.default, true);
});

test('answersIncludeSeen без ключа показан включённым, а выключенный сохраняется', () => {
  const original = { sshHost: 'host', ...NO_PICKER_SIZE };
  const fields = configToFields(original);
  assert.strictEqual(fields.answersIncludeSeen, true);
  assert.deepStrictEqual(fieldsToPatch(fields, original), {});
  assert.deepStrictEqual(fieldsToPatch({ ...fields, answersIncludeSeen: false }, original),
    { answersIncludeSeen: false });
});

test('answersDimAnswered: галка, без ключа включена, выключенная сохраняется', () => {
  const field = PAGES.find(p => p.id === 'answers').fields.find(f => f.id === 'answersDimAnswered');
  assert.strictEqual(field.type, 'bool');
  assert.strictEqual(field.default, true);
  const original = { sshHost: 'host', ...NO_PICKER_SIZE };
  const fields = configToFields(original);
  assert.strictEqual(fields.answersDimAnswered, true);
  assert.deepStrictEqual(fieldsToPatch({ ...fields, answersDimAnswered: false }, original),
    { answersDimAnswered: false });
});

test('форма называет клавишу комментария, которую окно не услышит', () => {
  const { validate } = require('../frontend-src/settings-form');
  const problems = key => validate({ sshHost: 'h', annotateKey: key }).filter(p => p.includes('comment key'));
  assert.strictEqual(problems('Alt+F2').length, 1);
  assert.deepStrictEqual([...problems('Alt+Q'), ...problems('')], []);
});

test('пустая клавиша комментария не запрещает сохранить глобальный Alt+Q', () => {
  // Отказ validate останавливает всё сохранение: после обновления человек с
  // такой клавишей не смог бы поменять в настройках ничего.
  const { validate } = require('../frontend-src/settings-form');
  assert.deepStrictEqual(validate({ sshHost: 'h', hotkey: 'Alt+Q', annotateKey: '' }), []);
});

test('annotateKey none не останавливает сохранение', () => {
  // Clear у клавиши комментария и Replace, отнявший у неё Alt+Q, пишут
  // `none`; validate, назвавший это ошибкой, запер бы все сохранения формы.
  const problems = validate({ sshHost: 'host', annotateKey: 'none' });
  assert.deepStrictEqual(problems.filter(p => /comment key/.test(p)), []);
});

test('closeSessionKey: валидация, none и столкновения с другими хоткеями', () => {
  const problems = key => validate({ sshHost: 'h', closeSessionKey: key })
    .filter(p => p.includes('close session key'));
  assert.strictEqual(problems('Alt+F2').length, 1);
  assert.strictEqual(problems('Shift+W').length, 1);
  assert.deepStrictEqual([...problems('Control+W'), ...problems('Alt+W'), ...problems(''), ...problems('none')], []);
  // Занятая окном комбинация ловится общей проверкой isReserved без дубля жалобы.
  const reserved = validate({ sshHost: 'h', closeSessionKey: 'Ctrl+K' });
  assert.strictEqual(reserved.length, 1, reserved.join('; '));
  assert.match(reserved[0], /taken by the picker window itself/);
  // Конфликт с глобальным хоткеем и с annotateKey.
  const clashGlobal = validate({ sshHost: 'h', hotkey: 'Ctrl+W', closeSessionKey: '' }, DEFAULTS_WIN);
  assert.ok(clashGlobal.some(p => /two hotkeys/.test(p)), clashGlobal.join('; '));
  const clashAnnotate = validate({ sshHost: 'h', annotateKey: '', closeSessionKey: 'Alt+Q' }, DEFAULTS_WIN);
  assert.ok(clashAnnotate.some(p => /two hotkeys/.test(p)), clashAnnotate.join('; '));
});

test('межстрочный интервал: текстовое поле', () => {
  const page = PAGES.find(p => p.id === 'answers');
  const field = page.fields.find(f => f.id === 'answersLineHeight');
  assert.strictEqual(field.label, 'Review text line height');
  // Не `number`: числовой input браузера отдаёт пустоту на «1,4».
  assert.strictEqual(field.type, 'text');
  assert.strictEqual(field.decimal, true);
  assert.strictEqual(field.default, require('../frontend-src/config-shape').DEFAULTS.answersLineHeight);
});

test('межстрочный интервал ложится в конфиг числом, запятая — точкой', () => {
  const original = { sshHost: 'host', ...NO_PICKER_SIZE };
  const fields = configToFields(original);
  assert.strictEqual(fields.answersLineHeight, 1.5);
  assert.deepStrictEqual(fieldsToPatch(fields, original), {});
  for (const typed of ['1,4', '1.4']) {
    assert.deepStrictEqual(fieldsToPatch({ ...fields, answersLineHeight: typed }, original),
      { answersLineHeight: 1.4 });
  }
});

test('форма называет межстрочный интервал вне 0.8…3', () => {
  const { validate } = require('../frontend-src/settings-form');
  const problems = answersLineHeight => validate({ sshHost: 'h', answersLineHeight });
  for (const good of [0.8, 3, '1,4', '1.5']) assert.deepStrictEqual(problems(good), [], String(good));
  for (const bad of [0.5, 4, 'abc', '', '1,4,5']) {
    assert.deepStrictEqual(problems(bad), ['answersLineHeight must be between 0.8 and 3'], String(bad));
  }
});

test('отступ абзацев: текстовое поле с дробью, умолчание 1.2', () => {
  const field = PAGES.find(p => p.id === 'answers').fields.find(f => f.id === 'answersParagraphSpacing');
  assert.strictEqual(field.label, 'Paragraph spacing');
  assert.strictEqual(field.type, 'text');
  assert.strictEqual(field.decimal, true);
  assert.strictEqual(field.default, require('../frontend-src/config-shape').DEFAULTS.answersParagraphSpacing);
  const original = { sshHost: 'host', ...NO_PICKER_SIZE };
  const fields = configToFields(original);
  assert.strictEqual(fields.answersParagraphSpacing, 1.2);
  assert.deepStrictEqual(fieldsToPatch(fields, original), {});
  assert.deepStrictEqual(fieldsToPatch({ ...fields, answersParagraphSpacing: '0,5' }, original),
    { answersParagraphSpacing: 0.5 });
  assert.deepStrictEqual(fieldsToPatch({ ...fields, answersParagraphSpacing: '0' }, original),
    { answersParagraphSpacing: 0 });
});

test('форма называет отступ абзацев вне 0…4', () => {
  const problems = answersParagraphSpacing => validate({ sshHost: 'h', answersParagraphSpacing });
  for (const good of [0, 4, '0,5', '1.2']) assert.deepStrictEqual(problems(good), [], String(good));
  for (const bad of [5, -1, 'abc', '']) {
    assert.deepStrictEqual(problems(bad), ['answersParagraphSpacing must be between 0 and 4'], String(bad));
  }
});

// ── модель пары с Shift (`projectHotkeyShiftModel`) ────────────────────────
test('модель пары с Shift стоит сразу после действия проектной клавиши, текстом', () => {
  const page = PAGES.find(p => p.id === 'hotkeys');
  const ids = page.fields.map(f => f.id);
  const at = ids.indexOf('projectHotkeyAction');
  assert.ok(at >= 0);
  assert.strictEqual(ids[at + 1], 'projectHotkeyShiftModel');
  const field = page.fields[at + 1];
  assert.strictEqual(field.type, 'text');
  assert.strictEqual(field.label, 'Model for Shift + per-project hotkey');
  // Не `hotkey`: по типу `GLOBAL_HOTKEYS` отбирает комбинации для проверок.
  assert.ok(!page.fields.filter(f => f.type === 'hotkey').some(f => f.id === 'projectHotkeyShiftModel'));
});

test('модель пары с Shift: нет ключа — нет патча, правка — патч строкой', () => {
  const original = { ...NO_PICKER_SIZE };
  const same = configToFields(original);
  assert.strictEqual('projectHotkeyShiftModel' in fieldsToPatch(same, original), false);
  const patch = fieldsToPatch({ ...same, projectHotkeyShiftModel: 'sonnet' }, original);
  assert.strictEqual(patch.projectHotkeyShiftModel, 'sonnet');
});

test('модель пары с Shift: стёртое поле уезжает пустой строкой и снимает пары', () => {
  const original = { ...NO_PICKER_SIZE, projectHotkeyShiftModel: 'sonnet' };
  // Страница кормит форму сырым `load_config`, а не `normalizeConfig`: записи
  // в config-shape.js полю не нужно, пикер сам его не читает.
  const fields = configToFields(original);
  assert.strictEqual(fields.projectHotkeyShiftModel, 'sonnet');
  const patch = fieldsToPatch({ ...fields, projectHotkeyShiftModel: '' }, original);
  // `shift_model` в Rust на пустой строке отдаёт пусто — пар нет.
  assert.deepStrictEqual(patch, { projectHotkeyShiftModel: '' });
});

test('модель пары с Shift: негодное имя — отказ сохранения, годное и пустое проходят', () => {
  const problems = model => validate({ sshHost: 'h', projectHotkeyShiftModel: model });
  for (const good of ['', '  ', 'sonnet', ' sonnet ', 'claude-sonnet-5-5', 'opus-4.1_x']) {
    assert.deepStrictEqual(problems(good), [], JSON.stringify(good));
  }
  for (const bad of ['sonnet; rm', '$(x)', "a'b", '--resume', 'a b', 'sonnet[1m]', '-x', '.x']) {
    assert.deepStrictEqual(problems(bad), [`projectHotkeyShiftModel is not a model name: ${bad.trim()}`], bad);
  }
});

test('образец имени модели в форме совпадает с open-strategy', () => {
  // Окно настроек open-strategy.js не грузит, и образец в форме — копия:
  // разойдись они, форма пускала бы то, что команда пикера потом отвергнет.
  for (const m of ['sonnet', 'claude-sonnet-5-5', 'a.b_c', '', ' ', 'sonnet; rm', '$(x)', "a'b", '--resume', 'a b', 'sonnet[1m]', '-x', '.x', '_x', 'ёж']) {
    const form = validate({ sshHost: 'h', projectHotkeyShiftModel: m }).length === 0;
    assert.strictEqual(form, modelProblem(m) === '', JSON.stringify(m));
  }
});

// Разойдись выпадашка с разбором конфига — окно ответило бы «saved», а строка
// не изменилась бы.
test('вид метки вендора: поле на вкладке окна, слова и умолчание — как в разборе конфига', () => {
  const { DEFAULTS, VENDOR_MARKS } = require('../frontend-src/config-shape');
  const { PAGES } = require('../frontend-src/settings-form');
  const field = PAGES.find(p => p.id === 'window').fields.find(f => f.id === 'vendorMark');
  assert.ok(field, 'поля vendorMark нет на вкладке Window popup');
  assert.strictEqual(field.type, 'choice');
  assert.strictEqual(field.default, DEFAULTS.vendorMark);
  assert.deepStrictEqual(field.options.map(o => o.value), VENDOR_MARKS);
});

test('подписи метки вендора собраны из таблицы и читаются как прежде', () => {
  const field = PAGES.flatMap(p => p.fields).find(f => f.id === 'vendorMark');
  assert.strictEqual(field.label, 'Mark Codex and Antigravity sessions with');
  assert.deepStrictEqual(field.options.map(o => o.label), ['Vendor icon', 'Word (codex, agy)']);
});

test('запасная модель: поле сразу после модели пары, тот же образец имени', () => {
  const page = PAGES.find(p => p.id === 'hotkeys');
  const ids = page.fields.map(f => f.id);
  const field = page.fields[ids.indexOf('projectHotkeyShiftModel') + 1];
  assert.deepStrictEqual([field.id, field.type, field.label], ['projectHotkeyBackupModel', 'text', 'Backup model']);
  const original = { ...NO_PICKER_SIZE };
  const patch = fieldsToPatch({ ...configToFields(original), projectHotkeyBackupModel: 'sonnet' }, original);
  assert.strictEqual(patch.projectHotkeyBackupModel, 'sonnet');
  assert.deepStrictEqual(validate({ sshHost: 'h', projectHotkeyBackupModel: ' sonnet ' }), []);
  assert.deepStrictEqual(validate({ sshHost: 'h', projectHotkeyBackupModel: 'a b' }),
    ['projectHotkeyBackupModel is not a model name: a b']);
});

test('вкладка Task status: в config.yaml только показ, вид в списке и автовызов', () => {
  const page = PAGES.find(p => p.id === 'taskStatus');
  assert.strictEqual(page.title, 'Task status');
  assert.deepStrictEqual(page.fields.map(f => [f.id, f.label, f.default]), [
    ['taskStatusShow', 'Show the task status in Answer', true],
    ['taskStatusList', 'Status in the session list', 'name'],
    ['taskStatusAuto', 'Detect when a message opens', false],
  ]);
  assert.deepStrictEqual(page.fields[1].options.map(o => [o.value, o.label]),
    [['name', 'Label after the name'], ['answer', 'After the project name'], ['bar', 'Colour bar only']]);
  // Ключ едет только командой `task_jev_key`: полем формы он лёг бы в config.yaml.
  assert.ok(!page.fields.some(f => f.type === 'password'));
});

test('вкладка Step types: в config.yaml только галка цвета', () => {
  const page = PAGES.find(p => p.id === 'stepTypes');
  assert.strictEqual(page.title, 'Step types');
  assert.deepStrictEqual(page.fields.map(f => [f.id, f.type, f.label, f.default]),
    [['stepTypeColors', 'bool', 'Colour steps by type', true]]);
});

test('вкладка View: чем открывать и рама окна', () => {
  const page = PAGES.find(p => p.id === 'view');
  assert.strictEqual(page.title, 'View');
  assert.deepStrictEqual(page.fields.map(f => [f.id, f.type]), [
    ['view.images', 'choice'], ['view.markdown', 'choice'], ['view.keepMinutes', 'number'],
    ['pickerSize.view.width', 'size'], ['pickerSize.view.height', 'size'],
  ]);
  for (const field of page.fields.slice(0, 2)) {
    assert.deepStrictEqual(field.options.map(o => [o.value, o.label]),
      [['view', 'View window'], ['peek', 'PowerToys Peek']]);
    assert.strictEqual(field.default, 'view');
  }
  // Без ключа — своё окно; мусор читается так же, что и в Rust (`wants_view`).
  assert.strictEqual(configToFields(NO_PICKER_SIZE)['view.images'], 'view');
  assert.strictEqual(normalizeConfig({ view: { images: 'xx', markdown: 'peek' } }).view.images, 'view');
  assert.strictEqual(normalizeConfig({ view: { markdown: 'peek' } }).view.markdown, 'peek');
  // Сколько скрытое окно View живёт до уничтожения: минуты, не число или ноль — 10.
  assert.strictEqual(configToFields(NO_PICKER_SIZE)['view.keepMinutes'], 10);
  assert.strictEqual(normalizeConfig({ view: { keepMinutes: '2' } }).view.keepMinutes, 2);
  assert.strictEqual(normalizeConfig({ view: { keepMinutes: 0 } }).view.keepMinutes, 10);
  assert.strictEqual(configToFields(NO_PICKER_SIZE)['pickerSize.view.width'], 0);
});

test('правка вкладки View не теряет раму ответов', () => {
  const config = { pickerSize: { narrow: { height: 0 }, wide: { height: 0 }, answers: { width: 1200 }, view: { width: 0, height: 0 } } };
  const fields = configToFields(config);
  const patch = fieldsToPatch({ ...fields, 'pickerSize.view.width': '80', 'view.images': 'peek' }, config);
  assert.deepStrictEqual(patch, { pickerSize: { view: { width: 80 } }, view: { images: 'peek' } });
  assert.strictEqual(normalizeConfig({ pickerSize: { view: { width: 80, height: 0.5 } } }).pickerSize.view.width, 80);
  assert.strictEqual(normalizeConfig({ pickerSize: { view: { width: 80, height: 0.5 } } }).pickerSize.view.height, 0);
});

test('Group active sessions: прежняя галка показана выбором, а By machine доезжает в патч', () => {
  const field = PAGES.flatMap(p => p.fields).find(f => f.id === 'groupSessions');
  assert.deepStrictEqual(field.options.map(o => [o.value, o.label]),
    [['machine', 'By machine'], ['projectType', 'By project type'], ['status', 'By status']]);
  assert.match(field.hint, /drag/i);
  assert.match(field.hint, /claudeWt\.projects/);
  // Высоты в файле — иначе форма дописала бы в патч свои 65.
  const original = { groupByProjectType: true, pickerSize: { narrow: { height: 0 }, wide: { height: 0 } } };
  const fields = configToFields(original);
  assert.strictEqual(fields.groupSessions, 'projectType');
  assert.deepStrictEqual(fieldsToPatch(fields, original), {});
  const patch = fieldsToPatch({ ...fields, groupSessions: 'machine' }, original);
  assert.deepStrictEqual(patch, { groupSessions: 'machine' });
  assert.strictEqual(configToFields({ ...original, ...patch }).groupSessions, 'machine');
});

test('срок переписки вне 1–1440 форма не сохраняет молча', () => {
  for (const value of ['0', '5000', 'abc', '']) {
    const problems = validate({ ...configToFields({ sshHost: 'h' }), 'letters.keepMinutes': value });
    assert.ok(problems.some(p => p.startsWith('letters.keepMinutes')), JSON.stringify(value));
  }
  for (const value of ['1', '1440', '1,5']) {
    assert.deepStrictEqual(validate({ ...configToFields({ sshHost: 'h' }), 'letters.keepMinutes': value }), [], value);
  }
});

// ── вкладка Task window: ask.background и ask.presets ────────────────────────

const { DEFAULT_PRESETS } = require('../frontend-src/picker-ask');

/** Строки таблицы, какими их держит страница после первой правки: копия списка. */
const presetRows = () => DEFAULT_PRESETS.map(p => ({ ...p }));

test('вкладка Task window: галка скрытого старта и таблица пресетов', () => {
  const page = PAGES.find(p => p.id === 'ask');
  assert.strictEqual(page.title, 'Task window');
  assert.deepStrictEqual(page.fields.map(f => [f.id, f.type]),
    [['ask.background', 'bool'], ['ask.presets', 'presets']]);
});

test('без ключа пресеты — null (встроенные), скрытый старт включён, патч пуст', () => {
  const config = { sshHost: 'host', ...NO_PICKER_SIZE };
  const fields = configToFields(config);
  assert.strictEqual(fields['ask.presets'], null);
  assert.strictEqual(fields['ask.background'], true);
  assert.deepStrictEqual(fieldsToPatch(fields, config), {});
});

test('список из файла без правок в патч не попадает', () => {
  const config = {
    sshHost: 'host',
    ...NO_PICKER_SIZE,
    // Ключи по алфавиту — так их отдаёт Rust.
    ask: { presets: [{ key: 'Ctrl+O', name: 'quick', toggles: ['autoclose', 'answer'] }] },
  };
  assert.deepStrictEqual(fieldsToPatch(configToFields(config), config), {});
});

test('снятая галка скрытого старта пишет false', () => {
  const config = { sshHost: 'host', ...NO_PICKER_SIZE };
  const fields = { ...configToFields(config), 'ask.background': false };
  assert.deepStrictEqual(fieldsToPatch(fields, config), { ask: { background: false } });
});

test('правка одной ячейки пишет весь список без пустых ключей, соседей по ask не трогает', () => {
  const config = {
    sshHost: 'host',
    ...NO_PICKER_SIZE,
    ask: { strongModel: 'fable', modifiers: [{ name: 'answer', answer: true }] },
  };
  const rows = presetRows();
  rows[1].model = ' sonnet ';
  const patch = fieldsToPatch({ ...configToFields(config), 'ask.presets': rows }, config);
  assert.deepStrictEqual(patch, {
    ask: {
      presets: [
        { name: 'quick', key: 'Ctrl+O', toggles: ['autoclose', 'answer'] },
        { name: 'router', key: 'Ctrl+R', toggles: ['answer'], prompt: '/router-sessions <text>', model: 'sonnet', effort: 'low' },
        {
          name: 'new-task', key: 'Ctrl+N', toggles: ['create-task', 'autoclose'],
          model: 'sonnet', effort: 'medium', projects: ['home', 'ExpertizeMe'],
        },
        { name: 'full', key: 'Ctrl+F', toggles: ['create-task', 'brainstorming', 'autopilot', 'autoclose'] },
        { name: 'default', key: 'Ctrl+D', toggles: 'default' },
      ],
    },
  });
});

test('набранное в Toggles и Projects через запятую ложится списком, default — словом', () => {
  const config = { sshHost: 'host', ...NO_PICKER_SIZE };
  const rows = [
    { name: 'mine', key: '', toggles: ' autoclose, answer, ', prompt: '', projects: 'home , /srv/x' },
    { name: 'plain', toggles: ' default ', projects: '' },
  ];
  const patch = fieldsToPatch({ ...configToFields(config), 'ask.presets': rows }, config);
  assert.deepStrictEqual(patch.ask.presets, [
    { name: 'mine', toggles: ['autoclose', 'answer'], projects: ['home', '/srv/x'] },
    { name: 'plain', toggles: 'default' },
  ]);
});

test('Reset to built-in пишет presets: null', () => {
  const config = {
    sshHost: 'host',
    ...NO_PICKER_SIZE,
    ask: { presets: [{ name: 'quick', toggles: ['answer'] }] },
  };
  const patch = fieldsToPatch({ ...configToFields(config), 'ask.presets': null }, config);
  assert.deepStrictEqual(patch, { ask: { presets: null } });
});

test('validate называет пресет с негодным effort, промптом без <text> и негодной моделью', () => {
  const config = { sshHost: 'host' };
  const check = (change) => {
    const rows = presetRows();
    Object.assign(rows[1], change);
    return validate({ ...configToFields(config), 'ask.presets': rows });
  };
  assert.deepStrictEqual(check({}), []);
  assert.match(check({ effort: 'lowest' }).join(';'), /ask\.presets router: effort must be one of/);
  assert.match(check({ prompt: '/router-sessions' }).join(';'), /ask\.presets router: prompt must contain <text>/);
  assert.match(check({ model: 'opus 4' }).join(';'), /ask\.presets router: opus 4 is not a model name/);
  assert.match(check({ key: 'Ctrl+' }).join(';'), /ask\.presets router: key Ctrl\+ must be/);
});

test('validate не жалуется на набранное через запятую и на встроенный список', () => {
  const config = { sshHost: 'host' };
  const rows = [{ name: 'mine', toggles: 'autoclose, answer', projects: 'home' }];
  assert.deepStrictEqual(validate({ ...configToFields(config), 'ask.presets': rows }), []);
  assert.deepStrictEqual(validate(configToFields(config)), []);
});

test('пустая новая строка не даёт сохранить и названа номером', () => {
  const rows = [...presetRows(), {}];
  const problems = validate({ ...configToFields({ sshHost: 'host' }), 'ask.presets': rows });
  assert.deepStrictEqual(problems, ['ask.presets #6: needs a name']);
});

test('Global Auto extend: по умолчанию выключен, сохраняется в обе стороны', () => {
  const key = 'autoCompact.extendAll';
  for (const value of [undefined, false, true]) {
    const config = { ...NO_PICKER_SIZE, autoCompact: { extendAll: value } };
    const fields = configToFields(config);
    assert.equal(fields[key], value === true);
    assert.deepEqual(fieldsToPatch({ ...fields, [key]: !value }, config), { autoCompact: { extendAll: !value } });
  }
});
