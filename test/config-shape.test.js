const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { normalizeConfig } = require('../frontend-src/config-shape');

// Умолчание reptyr — false, хотя в бою в config.yaml стоит true (вердикт —
// см. архив скилла claude-wt). Это не рассинхрон: без конфига пикер не знает,
// установлен ли reptyr на той стороне, и обещать перенос процесса вслепую
// нельзя — незнание должно вести к перехвату с подтверждением, а не к команде,
// которой на хосте нет.
test('пустой конфиг даёт рабочие значения по умолчанию', () => {
  const c = normalizeConfig(null);
  // Умолчания у хоста нет и быть не может: любое значение здесь — либо чужое
  // имя машины, либо ложь. Пустой хост при выключенном localSource даёт
  // пустой список источников, а пустой список источников пикер показывает
  // как ненастроенный конфиг (sources_from в src-tauri/src/state_source.rs,
  // проверка в poller.rs).
  assert.strictEqual(c.sshHost, '');
  assert.strictEqual(c.hotkey, 'Cmd+Shift+C');
  assert.strictEqual(c.caps.reptyr, false);
  assert.strictEqual(c.caps.takeover, false);
  assert.strictEqual(c.onlyLive, true);
  assert.strictEqual(c.hideOnBlur, true);
  assert.strictEqual(c.searchDesktop, true);
  // Группировка активных по типу проекта выключена: без галки список ровно прежний.
  assert.strictEqual(c.groupSessions, 'machine');
  assert.deepStrictEqual(c.terminal, { file: '/opt/homebrew/bin/kitty', args: ['--single-instance'] });
  // Пустое имя машины — фокуса не бывает. Умолчания у него нет по той же
  // причине, что и у sshHost: любое значение было бы чужим именем машины.
  assert.strictEqual(c.windowHost, '');
  // Умолчания у маппинга нет по той же причине: примонтировано у всех
  // по-своему, а угаданный корень увёл бы действия открытия не туда молча.
  assert.deepStrictEqual(c.pathMap, { remote: '', local: '' });
  assert.deepStrictEqual(c.actions, []);
});

// Корни сетевых дисков Windows пишутся формой UNC, а не буквой диска: буква
// вместе с разделителем — шаблон из no-private-data.test.js.
test('маппинг годен только целиком', () => {
  const map = raw => normalizeConfig({ pathMap: raw }).pathMap;
  assert.deepStrictEqual(map({ remote: '/home/user', local: '\\\\nas\\home' }), {
    remote: '/home/user', local: '\\\\nas\\home',
  });
  // Половина пары ведёт в никуда — маппинга нет.
  assert.deepStrictEqual(map({ remote: '/home/user' }), { remote: '', local: '' });
  assert.deepStrictEqual(map({ local: '\\\\nas\\home' }), { remote: '', local: '' });
  assert.deepStrictEqual(map({ remote: '  ', local: '\\\\nas\\home' }), { remote: '', local: '' });
  assert.deepStrictEqual(map('мусор'), { remote: '', local: '' });
});

test('действие без id или без argv выбрасывается, а не роняет конфиг', () => {
  const c = normalizeConfig({
    actions: [
      { label: 'без id', argv: ['x'] },
      { id: 'без argv' },
      { id: 'пустой argv', argv: [] },
      // Не-строка в argv: молча выброшенный аргумент собрал бы не ту команду.
      { id: 'кривой argv', argv: ['x', 42] },
      'вообще не объект',
      { id: 'годное', argv: ['x'] },
    ],
  });
  assert.deepStrictEqual(c.actions.map(a => a.id), ['годное']);
});

test('подпись действия по умолчанию — его id', () => {
  const [a] = normalizeConfig({ actions: [{ id: 'explorer', argv: ['x'] }] }).actions;
  assert.strictEqual(a.label, 'explorer');
});

test('неразобранная комбинация обнуляется, но действие остаётся', () => {
  // Опечатка в хоткее не повод прятать пункт, до которого человек и так дойдёт
  // через ^K.
  const [a] = normalizeConfig({ actions: [{ id: 'x', hotkey: 'Хрен+E', argv: ['x'] }] }).actions;
  assert.strictEqual(a.hotkey, '');
  assert.strictEqual(a.parsedHotkey, null);
  assert.strictEqual(a.id, 'x');
});

test('встроенная клавиша окна выигрывает у настроенной', () => {
  // ^I занят информацией о сессии: настроенное действие остаётся, но без
  // клавиши, иначе подпись в меню обещала бы то, чего не происходит.
  const [a] = normalizeConfig({ actions: [{ id: 'x', hotkey: 'Ctrl+I', argv: ['x'] }] }).actions;
  assert.strictEqual(a.hotkey, '');
  // Та же буква с добавленным модификатором свободна.
  const [b] = normalizeConfig({ actions: [{ id: 'x', hotkey: 'Ctrl+Shift+I', argv: ['x'] }] }).actions;
  assert.strictEqual(b.hotkey, 'Ctrl+Shift+I');
});

test('Ctrl+R занят входом в режим ответов и настроенному действию не достаётся', () => {
  // Отдай его действию — и встроенная ветка съедала бы событие первой.
  const [a] = normalizeConfig({ actions: [{ id: 'x', hotkey: 'Ctrl+R', argv: ['x'] }] }).actions;
  assert.strictEqual(a.hotkey, '');
  assert.strictEqual(a.parsedHotkey, null);
});

test('Ctrl+G у настроенного действия отклоняется — клавиша занята pin', () => {
  const [a] = normalizeConfig({ actions: [{ id: 'x', hotkey: 'Ctrl+G', argv: ['x'] }] }).actions;
  assert.strictEqual(a.hotkey, '');
  assert.strictEqual(a.parsedHotkey, null);
});

test('из двух действий на одной комбинации клавишу получает первое', () => {
  const c = normalizeConfig({
    actions: [
      { id: 'first', hotkey: 'Ctrl+Shift+E', argv: ['x'] },
      // Та же комбинация, записанная в другом порядке: сверяются разобранные
      // клавиши, а не строки из файла.
      { id: 'second', hotkey: 'Shift+Ctrl+E', argv: ['x'] },
    ],
  });
  assert.deepStrictEqual(c.actions.map(a => a.hotkey), ['Ctrl+Shift+E', '']);
});

test('повтор id выбрасывается: два пункта с одним именем не различить', () => {
  const c = normalizeConfig({
    actions: [
      { id: 'x', label: 'первое', argv: ['a'] },
      { id: 'x', label: 'второе', argv: ['b'] },
    ],
  });
  assert.deepStrictEqual(c.actions.map(a => a.label), ['первое']);
});

test('имя машины чистится от пробелов, мусор выключает фокус', () => {
  // Пробел вокруг имени — самая частая опечатка в yaml, и она сделала бы поле
  // непустым, но несовпадающим: фокус молча не работал бы, а причина не видна.
  assert.strictEqual(normalizeConfig({ windowHost: '  desktop-box ' }).windowHost, 'desktop-box');
  for (const windowHost of [42, {}, null, ['desktop-box']]) {
    assert.strictEqual(normalizeConfig({ windowHost }).windowHost, '', String(windowHost));
  }
});

test('заданные значения перекрывают умолчания', () => {
  const c = normalizeConfig({ sshHost: 'other', caps: { reptyr: true, takeover: true } });
  assert.strictEqual(c.sshHost, 'other');
  assert.strictEqual(c.caps.reptyr, true);
  assert.strictEqual(c.caps.takeover, true);
});

// Единственное поле с умолчанием true, поэтому его выключение проверяется
// отдельно: `false` не должен потеряться на проверке «значение задано».
test('поля с умолчанием true выключаются только явным false', () => {
  for (const key of ['onlyLive', 'hideOnBlur', 'searchDesktop']) {
    assert.strictEqual(normalizeConfig({ [key]: false })[key], false, key);
    assert.strictEqual(normalizeConfig({ [key]: 'нет' })[key], true, key);
    assert.strictEqual(normalizeConfig({})[key], true, key);
  }
});

// Ключ уехал в windows11-manager: единственный источник хоткеев — его
// claudeWt.projects, а сюда список приезжает ответом агрегатора. Оставшийся в
// файле человека ключ читать нельзя — два списка снова разошлись бы.
test('projects из конфига не читается вовсе', () => {
  const cfg = normalizeConfig({
    sshHost: 'host', projects: [{ path: '/p/one', hotkey: 'Ctrl+F11' }],
  });
  assert.equal(cfg.projects, undefined);
});

test('backgroundRefresh по умолчанию включён', () => {
  // Умолчание true, а не false: фоновый опрос кормит панель openHASP, и
  // выключенным по умолчанию он молча лишал бы её обновлений.
  assert.strictEqual(normalizeConfig({}).backgroundRefresh, true);
  assert.strictEqual(normalizeConfig(null).backgroundRefresh, true);
  assert.strictEqual(normalizeConfig({ backgroundRefresh: false }).backgroundRefresh, false);
  // Нелогическое значение — умолчание, как у соседних ключей.
  assert.strictEqual(normalizeConfig({ backgroundRefresh: 'нет' }).backgroundRefresh, true);
});

// Иконку действия берут из отдельного ключа, а не из argv[0], потому что у
// самого частого действия argv[0] — это `cmd`: проводник открывается через
// `cmd /c start` (правило в CLAUDE.md), и иконка вышла бы от командной строки.
test('icon у действия доезжает до нормализованного конфига', () => {
  const c = normalizeConfig({
    actions: [{
      id: 'explorer',
      label: 'Open in Explorer',
      argv: ['cmd', '/c', 'start', '', '{localPathSlash}'],
      icon: '%SystemRoot%\\explorer.exe',
    }],
  });
  assert.strictEqual(c.actions[0].icon, '%SystemRoot%\\explorer.exe');
});

// То же правило, что у hotkey: испорченный ключ обнуляется, но действие
// остаётся в меню. Спрятать пункт из-за опечатки в иконке — потерять доступ к
// нему вовсе, а иконка тут украшение.
test('мусорный icon обнуляется, а действие остаётся в списке', () => {
  const c = normalizeConfig({ actions: [{ id: 'cursor', argv: ['cursor', '{localPath}'], icon: 42 }] });
  assert.strictEqual(c.actions.length, 1, 'опечатка в иконке не повод прятать пункт');
  assert.strictEqual(c.actions[0].icon, '');
});

test('menuKey у действия приводится к одной букве, мусор выбрасывается', () => {
  // Приводится здесь, а не при показе меню: разбирать одно и то же дважды —
  // тот самый второй список, за который в этом проекте уже платили.
  const cfg = normalizeConfig({
    actions: [
      { id: 'cursor', label: 'Cursor', argv: ['cursor', '{localPath}'], menuKey: ' O ' },
      { id: 'plain', label: 'Plain', argv: ['echo'] },
    ],
  });
  assert.strictEqual(cfg.actions[0].menuKey, 'o');
  assert.strictEqual(cfg.actions[1].menuKey, '');
});

// ── второй глобальный хоткей ────────────────────────────────────────────────
test('умолчание второго хоткея пустое, а не комбинация', () => {
  // Умолчаний у него два, по одному на систему, и живут они в Rust, где видно
  // систему. Запиши сюда одно из двух — и окно настроек, сохранившись на
  // другой системе, увезло бы в конфиг чужую клавишу.
  assert.strictEqual(normalizeConfig(null).projectsHotkey, '');
});

test('заданный второй хоткей проходит как написан', () => {
  assert.strictEqual(
    normalizeConfig({ projectsHotkey: 'Ctrl+Alt+P' }).projectsHotkey,
    'Ctrl+Alt+P',
  );
});

test('пустая строка второго хоткея остаётся пустой', () => {
  // Пусто значит «взять встроенное», и подменять её умолчанием тут нечем.
  assert.strictEqual(normalizeConfig({ projectsHotkey: '' }).projectsHotkey, '');
  assert.strictEqual(normalizeConfig({ projectsHotkey: 42 }).projectsHotkey, '');
});

// ── хоткей истории ─────────────────────────────────────────────────────────
test('хоткей истории: пусто по умолчанию, заданный проходит как написан', () => {
  // Умолчание своё на каждой системе и живёт в Rust — как у второго и третьего.
  assert.strictEqual(normalizeConfig(null).historyHotkey, '');
  assert.strictEqual(
    normalizeConfig({ historyHotkey: 'Ctrl+Alt+H' }).historyHotkey,
    'Ctrl+Alt+H',
  );
  assert.strictEqual(normalizeConfig({ historyHotkey: '' }).historyHotkey, '');
  assert.strictEqual(normalizeConfig({ historyHotkey: 42 }).historyHotkey, '');
});

// ── хоткей режима ответов ──────────────────────────────────────────────────
test('хоткей ответов: умолчание живёт только в Rust, здесь пустая строка', () => {
  // `Alt+Super+F10` и развилка «только Windows» — в `answers_hotkey` (main.rs).
  assert.strictEqual(normalizeConfig(null).answersHotkey, '');
  assert.strictEqual(normalizeConfig({ answersHotkey: 'Ctrl+Alt+F9' }).answersHotkey, 'Ctrl+Alt+F9');
  assert.strictEqual(normalizeConfig({ answersHotkey: 'none' }).answersHotkey, 'none');
  assert.strictEqual(normalizeConfig({ answersHotkey: 42 }).answersHotkey, '');
});

test('answersAfterSend: одно из трёх, незнакомое — next', () => {
  // Что делать после отправленного ответа (решение Стаса 05.12 — выбор в окне
  // настроек): следующая ждущая, закрыть пикер, остаться на сессии.
  assert.strictEqual(normalizeConfig(null).answersAfterSend, 'next');
  assert.strictEqual(normalizeConfig({ answersAfterSend: 'bogus' }).answersAfterSend, 'next');
  assert.strictEqual(normalizeConfig({ answersAfterSend: 42 }).answersAfterSend, 'next');
  for (const v of ['next', 'close', 'stay']) {
    assert.strictEqual(normalizeConfig({ answersAfterSend: v }).answersAfterSend, v);
  }
});

test('answersIncludeSeen: по умолчанию true, выключается только булевым false', () => {
  assert.strictEqual(normalizeConfig(null).answersIncludeSeen, true);
  assert.strictEqual(normalizeConfig({ answersIncludeSeen: false }).answersIncludeSeen, false);
  assert.strictEqual(normalizeConfig({ answersIncludeSeen: true }).answersIncludeSeen, true);
  for (const junk of ['false', 0, null]) {
    assert.strictEqual(normalizeConfig({ answersIncludeSeen: junk }).answersIncludeSeen, true);
  }
});

test('answersDimAnswered: по умолчанию true, выключается только булевым false', () => {
  assert.strictEqual(normalizeConfig(null).answersDimAnswered, true);
  assert.strictEqual(normalizeConfig({ answersDimAnswered: false }).answersDimAnswered, false);
  for (const junk of ['false', 0, null]) {
    assert.strictEqual(normalizeConfig({ answersDimAnswered: junk }).answersDimAnswered, true);
  }
});

// ── Размер окна долями экрана ──────────────────────────────────────────────

test('без ключа размер окна встроенный, а не нулевой процент', () => {
  // Ключа `pickerSize` у большинства нет вовсе, и его отсутствие обязано
  // читаться как «как было». Ноль здесь и значит «встроенный размер» — не
  // «схлопнуть окно».
  const size = normalizeConfig({}).pickerSize;
  assert.deepStrictEqual(size, {
    narrow: { width: 0, height: 0 },
    wide: { width: 0, height: 0 },
    answers: { width: 0, height: 0, minWidth: 0, maxWidth: 0 },
    ask: { width: 0, minWidth: 0, maxWidth: 0 },
    view: { width: 0, height: 0 },
  });
});

test('границы ширины ответов: тот же формат, что у сторон, и Default остаётся нулём', () => {
  // 1080 подставляет Rust (`picker_scale`); здесь ноль форма показывает Default.
  const read = (minWidth, maxWidth) =>
    normalizeConfig({ pickerSize: { answers: { minWidth, maxWidth } } }).pickerSize.answers;
  assert.deepStrictEqual(read(undefined, undefined), { width: 0, height: 0, minWidth: 0, maxWidth: 0 });
  assert.deepStrictEqual(read(1, 100), { width: 0, height: 0, minWidth: 1, maxWidth: 100 });
  assert.deepStrictEqual(read(900, 1400), { width: 0, height: 0, minWidth: 900, maxWidth: 1400 });
  for (const junk of ['x', -5, 100.5, 0.5, null, NaN]) {
    assert.deepStrictEqual(read(junk, junk), { width: 0, height: 0, minWidth: 0, maxWidth: 0 }, String(junk));
  }
});

test('доли экрана читаются по стороне и по раскладке', () => {
  const size = normalizeConfig({
    pickerSize: { narrow: { height: 80 }, wide: { width: 95 }, answers: { width: 60, height: 1400 } },
  }).pickerSize;
  assert.deepStrictEqual(size, {
    narrow: { width: 0, height: 80 },
    wide: { width: 95, height: 0 },
    answers: { width: 60, height: 1400, minWidth: 0, maxWidth: 0 },
    ask: { width: 0, minWidth: 0, maxWidth: 0 },
    view: { width: 0, height: 0 },
  });
});

test('испорченная доля выбрасывается, а не роняет конфиг', () => {
  const height = raw => normalizeConfig({ pickerSize: { narrow: { height: raw } } })
    .pickerSize.narrow.height;
  // 300 из этого списка ушёл: с приходом пикселей это больше не мусор, а
  // валидный размер, — см. отдельные проверки ниже.
  for (const bad of ['восемьдесят', null, undefined, {}, [], NaN, -10, Infinity]) {
    assert.strictEqual(height(bad), 0, `${JSON.stringify(bad)} должно читаться как встроенный размер`);
  }
  // Дробное меньше единицы — не доля и не пиксели, отсекается тем же нулём.
  assert.strictEqual(height(0.5), 0);
  assert.strictEqual(height(0), 0);
  // Границы диапазона — рабочие значения, а не отказ. Число строкой тоже
  // годится: yaml отдаёт `height: "80"` строкой, а значит это то же самое.
  assert.strictEqual(height(1), 1);
  assert.strictEqual(height(100), 100);
  assert.strictEqual(height('80'), 80);
});

// ≥101 — пиксели, а не доля экрана: тот же счётчик без верхней границы.
// Здесь только JS-сторона (Task 8); Rust читает то же число своим
// scale_axis/wanted_size в Task 9.
test('пиксели ≥ 101 проходят нормализацию', () => {
  assert.strictEqual(
    normalizeConfig({ pickerSize: { narrow: { width: 1400, height: 65 } } }).pickerSize.narrow.width,
    1400,
  );
  assert.strictEqual(
    normalizeConfig({ pickerSize: { wide: { width: 101 } } }).pickerSize.wide.width,
    101,
  );
  assert.strictEqual(
    normalizeConfig({ pickerSize: { wide: { width: 80 } } }).pickerSize.wide.width,
    80,
  );
  assert.strictEqual(
    normalizeConfig({ pickerSize: { wide: { width: 0 } } }).pickerSize.wide.width,
    0,
  );
});

// Проверок две — размер ставит Rust (`scale_axis` в main.rs), а показывает
// выбор страница, — и разойтись им нельзя: показанное «80%» при отвергнутом
// Rust'ом значении читалось бы как сломанное окно. Этот сторож — только
// первая линия: он сверяет, что нужные ветки вообще есть в тексте Rust,
// потому что выполнить сам Rust отсюда нечем. Поведение на конкретных числах
// сверяет следующий тест, боевой список.
test('границы доли те же, по которым судит Rust', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src-tauri', 'src', 'main.rs'), 'utf8');
  const fn = src.match(/fn scale_axis\([\s\S]*?\n\}\n/);
  assert.ok(fn, 'scale_axis не найдена в main.rs — тест сторожит не то');
  assert.ok(fn[0].includes('(1.0..=100.0)'), 'диапазон долей в Rust разошёлся с диапазоном здесь');
  assert.ok(
    fn[0].includes('101.0') || fn[0].includes('>= 101'),
    'ветка пикселей (≥101) в Rust разошлась с диапазоном здесь',
  );
});

// Список — источник истины для JS; тот же список по смыслу живёт в Rust
// (`scale_axis_boundary_table_matches_js` в main.rs) и обязан давать те же
// ответы на каждое число. Текстовый сторож выше ловит пропавшую ветку в
// исходнике, а не разошедшееся поведение — 300 когда-то читался Rust'ом как
// мусор, а этот список поймал бы именно такое расхождение, прогнав оба конца
// по одним числам, а не по упоминанию диапазона в тексте.
const SIZE_BOUNDARY_TABLE = [
  [0, 0], // встроенный размер
  [0.5, 0], // дробное меньше единицы — не доля и не пиксели
  [1, 1], // нижняя граница доли
  [100, 100], // верхняя граница доли
  [100.5, 0], // зазор между долей и пикселями — свой мусор
  [101, 101], // нижняя граница пикселей
  [1400, 1400], // рабочий размер в пикселях
  [-10, 0], // отрицательное
  [Infinity, 0], // не конечное — `Number.isFinite`/`f64::is_finite` отсекают
  [NaN, 0], // не число
];

test('таблица граничных значений размера совпадает с Rust', () => {
  for (const [raw, expected] of SIZE_BOUNDARY_TABLE) {
    const got = normalizeConfig({ pickerSize: { narrow: { width: raw } } }).pickerSize.narrow.width;
    assert.strictEqual(got, expected, `width=${raw}: ожидали ${expected}, получили ${got}`);
  }
});

// ── Затемнение старых строк ────────────────────────────────────────────────

test('stale по умолчанию выключен и несёт часовые пороги с opacity', () => {
  assert.deepStrictEqual(normalizeConfig({}).stale, {
    enabled: false,
    sessionHours: 2,
    compactMinutes: 10,
    projectHours: 24,
    opacity: 0.5,
  });
});

test('корректные stale-настройки проходят числами', () => {
  assert.deepStrictEqual(normalizeConfig({
    stale: { enabled: true, sessionHours: '3.5', compactMinutes: '15', projectHours: '36', opacity: '0.7' },
  }).stale, {
    enabled: true,
    sessionHours: 3.5,
    compactMinutes: 15,
    projectHours: 36,
    opacity: 0.7,
  });
});

test('старый projectDays полностью игнорируется', () => {
  const stale = normalizeConfig({ stale: { projectDays: 30 } }).stale;
  assert.strictEqual(stale.projectHours, 24);
  assert.ok(!Object.hasOwn(stale, 'projectDays'));
});

test('stale-числа не принимают значения других типов через Number coercion', () => {
  for (const [id, validValue, fallback] of [
    ['sessionHours', 3.5, 2],
    ['compactMinutes', 15, 10],
    ['projectHours', 36, 24],
    ['opacity', 0.7, 0.5],
  ]) {
    for (const malformed of [true, [validValue], { valueOf: () => validValue }]) {
      const actual = normalizeConfig({ stale: { [id]: malformed } }).stale[id];
      assert.strictEqual(actual, fallback, `${id} принял ${Object.prototype.toString.call(malformed)}`);
    }
  }
});

test('испорченное stale-поле сбрасывает только себя', () => {
  assert.deepStrictEqual(normalizeConfig({
    stale: { enabled: 'yes', sessionHours: 0, compactMinutes: -5, projectHours: 10, opacity: 2 },
  }).stale, {
    enabled: false,
    sessionHours: 2,
    compactMinutes: 10,
    projectHours: 10,
    opacity: 0.5,
  });
  assert.deepStrictEqual(normalizeConfig({ stale: null }).stale, {
    enabled: false,
    sessionHours: 2,
    compactMinutes: 10,
    projectHours: 24,
    opacity: 0.5,
  });
});

// ── Подложка позади пикера ─────────────────────────────────────────────────

test('scrim по умолчанию выключен в обеих раскладках', () => {
  assert.deepStrictEqual(normalizeConfig({}).scrim, { narrow: false, wide: false });
  assert.deepStrictEqual(normalizeConfig({ scrim: null }).scrim, { narrow: false, wide: false });
});

test('scrim принимает один флаг, не трогая соседний', () => {
  assert.deepStrictEqual(normalizeConfig({ scrim: { wide: true } }).scrim,
    { narrow: false, wide: true });
  assert.deepStrictEqual(normalizeConfig({ scrim: { narrow: true } }).scrim,
    { narrow: true, wide: false });
});

// ── На каком мониторе открывать пикер ──────────────────────────────────────

// Умолчание — главный монитор: место окна должно быть одним и тем же от
// открытия к открытию, чтобы рука вела глаз туда, где список появится.
// Правило то же, по которому судит Rust (`show_on_active_display` в main.rs):
// разойдись они, окно вставало бы не там, где обещает галка.
test('showOnActiveDisplay по умолчанию выключен', () => {
  assert.strictEqual(normalizeConfig({}).showOnActiveDisplay, false);
  assert.strictEqual(normalizeConfig({ showOnActiveDisplay: null }).showOnActiveDisplay, false);
  assert.strictEqual(normalizeConfig({ showOnActiveDisplay: 'yes' }).showOnActiveDisplay, false);
});

test('showOnActiveDisplay принимает булево как есть', () => {
  assert.strictEqual(normalizeConfig({ showOnActiveDisplay: true }).showOnActiveDisplay, true);
  assert.strictEqual(normalizeConfig({ showOnActiveDisplay: false }).showOnActiveDisplay, false);
});

// Галка соседняя, но не половинка предыдущей: та про окно списка, эта про окно
// терминала. Независимость проверяется прямо — связав их когда-нибудь, ошибку
// увидели бы только глазами, на второй машине.
test('openOnActiveDisplay по умолчанию выключен и не связан с соседкой', () => {
  assert.strictEqual(normalizeConfig({}).openOnActiveDisplay, false);
  assert.strictEqual(normalizeConfig({ openOnActiveDisplay: null }).openOnActiveDisplay, false);
  assert.strictEqual(normalizeConfig({ openOnActiveDisplay: 'yes' }).openOnActiveDisplay, false);
  assert.strictEqual(normalizeConfig({ showOnActiveDisplay: true }).openOnActiveDisplay, false);
  assert.strictEqual(normalizeConfig({ openOnActiveDisplay: true }).showOnActiveDisplay, false);
});

test('openOnActiveDisplay принимает булево как есть', () => {
  assert.strictEqual(normalizeConfig({ openOnActiveDisplay: true }).openOnActiveDisplay, true);
  assert.strictEqual(normalizeConfig({ openOnActiveDisplay: false }).openOnActiveDisplay, false);
});

test('editor: умолчание пустое — редактор выбирает Rust', () => {
  // Пусто значит «первый установленный из Zed, VS Code, Cursor» (editor.rs):
  // какой из них стоит, знает только машина, и прежнее умолчание `cursor`
  // звало программу, которой там могло не быть.
  assert.strictEqual(normalizeConfig({}).editor, '');
  assert.strictEqual(normalizeConfig({ editor: '   ' }).editor, '');
  assert.strictEqual(normalizeConfig({ editor: 42 }).editor, '');
});

test('editor: названный редактор доезжает подрезанным', () => {
  assert.strictEqual(normalizeConfig({ editor: '  code  ' }).editor, 'code');
});

test('editorSshRemote: выключен по умолчанию, включает только булево true', () => {
  // Включённый он меняет, куда ведёт `^O`, — угадывать «да» из строки нельзя.
  assert.strictEqual(normalizeConfig({}).editorSshRemote, false);
  assert.strictEqual(normalizeConfig({ editorSshRemote: 'yes' }).editorSshRemote, false);
  assert.strictEqual(normalizeConfig({ editorSshRemote: true }).editorSshRemote, true);
  assert.strictEqual(normalizeConfig({ editorSshRemote: false }).editorSshRemote, false);
});

test('localSource — булев флаг с умолчанием true', () => {
  // Умолчание включено: свои сессии человек ждёт в списке, ничего не
  // настраивая, а забытая галка выглядит пропажей сессий, а не настройкой.
  // Выключается только явным false — на Windows, где местного ccfzf нет.
  assert.strictEqual(normalizeConfig({}).localSource, true);
  assert.strictEqual(normalizeConfig({ localSource: false }).localSource, false);
  // Не булево — то же, что отсутствие ключа, то есть умолчание.
  assert.strictEqual(normalizeConfig({ localSource: 'да' }).localSource, true);
});

test('cacheWarnMinutes: умолчание 10', () => {
  assert.strictEqual(normalizeConfig({}).cacheWarnMinutes, 10);
});

test('cacheWarnMinutes: 0 сохраняется — это «выключено»', () => {
  // positive() у stale превратил бы ноль в умолчание, и выключить мигание
  // стало бы нечем.
  assert.strictEqual(normalizeConfig({ cacheWarnMinutes: 0 }).cacheWarnMinutes, 0);
  assert.strictEqual(normalizeConfig({ cacheWarnMinutes: '0' }).cacheWarnMinutes, 0);
  assert.strictEqual(normalizeConfig({ cacheWarnMinutes: 59 }).cacheWarnMinutes, 59);
});

test('cacheWarnMinutes: вне 0…59 и не целое — умолчание', () => {
  for (const bad of [60, -1, 'x', 2.5, null, true]) {
    assert.strictEqual(normalizeConfig({ cacheWarnMinutes: bad }).cacheWarnMinutes, 10, String(bad));
  }
});


test('hideDimmedFromTaskbar: умолчание false, только строгое true', () => {
  // Ключ остался только ради миграции в галку hide dimmed windows, и включать
  // её он вправе лишь явным true: окно без кнопки ищут через Alt+Tab.
  assert.strictEqual(normalizeConfig({}).hideDimmedFromTaskbar, false);
  assert.strictEqual(normalizeConfig({ hideDimmedFromTaskbar: 'yes' }).hideDimmedFromTaskbar, false);
  assert.strictEqual(normalizeConfig({ hideDimmedFromTaskbar: true }).hideDimmedFromTaskbar, true);
});

// Автокомпакт: те же правила, что `settings_from` в src-tauri/src/auto_compact.rs
// — таймер живёт по Rust, форма показывает по этому файлу, и разойтись им
// значило бы показывать человеку не то, по чему шлётся `/compact`.
test('autoCompact: умолчание — выключен, 16% и 58 минут; перед планом от 250K', () => {
  assert.deepStrictEqual(normalizeConfig({}).autoCompact,
    { enabled: false, threshold: 16, after: 58, extend: false, extendParents: false, extendAll: false, extendAfter: 52, extendThreshold: 10, beforeRun: 250000 });
});

test('autoCompact: правильные значения проходят как есть', () => {
  assert.deepStrictEqual(
    normalizeConfig({ autoCompact: { enabled: true, threshold: 30, after: '50', extend: true, extendParents: true, extendAll: true, extendAfter: '40', extendThreshold: '12', beforeRun: '1000' } }).autoCompact,
    { enabled: true, threshold: 30, after: 50, extend: true, extendParents: true, extendAll: true, extendAfter: 40, extendThreshold: 12, beforeRun: 1000 },
  );
});

test('autoCompact: образец конфига называет все ключи с их умолчаниями', () => {
  // Шапка config.yaml, которую пишет окно настроек, отсылает за ключами в образец.
  const example = fs.readFileSync(path.join(__dirname, '..', 'config.example.yml'), 'utf8');
  const block = example.match(/^autoCompact:\n((?: {2}.*\n)+)/m)[1];
  for (const [key, value] of Object.entries(normalizeConfig({}).autoCompact)) {
    assert.ok(block.includes(`  ${key}: ${value}\n`), `в образце нет autoCompact.${key}: ${value}`);
  }
});

test('autoCompact: мусор берёт умолчания, включает только true', () => {
  for (const bad of [0, 101, 'x', 16.5]) {
    assert.strictEqual(normalizeConfig({ autoCompact: { threshold: bad } }).autoCompact.threshold, 16, String(bad));
  }
  for (const bad of [0, 60, 58.5]) {
    assert.strictEqual(normalizeConfig({ autoCompact: { after: bad } }).autoCompact.after, 58, String(bad));
  }
  assert.strictEqual(normalizeConfig({ autoCompact: { enabled: 'yes' } }).autoCompact.enabled, false);
  assert.strictEqual(normalizeConfig({ autoCompact: { beforeRun: 0 } }).autoCompact.beforeRun, 0);
  for (const bad of [-1, 'x', 1000.5]) {
    assert.strictEqual(normalizeConfig({ autoCompact: { beforeRun: bad } }).autoCompact.beforeRun, 250000, String(bad));
  }
  // На 56-й минуте Claude Code сжимает сам — позже 55-й точку не шлют.
  for (const bad of [0, 56, 52.5, 'x']) {
    assert.strictEqual(normalizeConfig({ autoCompact: { extendAfter: bad } }).autoCompact.extendAfter, 52, String(bad));
  }
  assert.strictEqual(normalizeConfig({ autoCompact: { extend: 'yes' } }).autoCompact.extend, false);
  assert.strictEqual(normalizeConfig({ autoCompact: { extendParents: 'yes' } }).autoCompact.extendParents, false);
  for (const bad of [0, 101, 'x', 10.5]) {
    assert.strictEqual(normalizeConfig({ autoCompact: { extendThreshold: bad } }).autoCompact.extendThreshold, 10, String(bad));
  }
});

// Выключатели блоков статуслайна живут в config.yaml, а не в ui.json, — и это
// выбор, а не недосмотр (coord co-autocompact, 27.11.2026, вариант 1a).
// `toggles` в ui.json — поколоночные галки с двумя осями, а не показ блоков, и
// девятое поле верхнего уровня тронуло бы дословно сторожимую арность
// `uiStateToSave`. Меняются они на месте по `config-changed`. Ключа нет —
// блок показан: так статуслайн выглядел до появления выключателей.
test('statusline: без ключа оба блока показаны', () => {
  assert.deepStrictEqual(normalizeConfig({}).statusline, { sortControl: true, menuHint: true });
  assert.deepStrictEqual(normalizeConfig(null).statusline, { sortControl: true, menuHint: true });
});

test('statusline: каждый выключатель сам по себе, мусор — умолчание', () => {
  assert.deepStrictEqual(normalizeConfig({ statusline: { menuHint: false } }).statusline,
    { sortControl: true, menuHint: false });
  assert.deepStrictEqual(normalizeConfig({ statusline: { sortControl: false, menuHint: 'no' } }).statusline,
    { sortControl: false, menuHint: true });
  assert.deepStrictEqual(normalizeConfig({ statusline: 'off' }).statusline,
    { sortControl: true, menuHint: true });
});

test('claudeUsageUrl: пусто по умолчанию, строка обрезается, не-строка — пусто', () => {
  assert.strictEqual(normalizeConfig({}).claudeUsageUrl, '');
  assert.strictEqual(normalizeConfig({ claudeUsageUrl: '  https://example.com/u.json  ' }).claudeUsageUrl,
    'https://example.com/u.json');
  assert.strictEqual(normalizeConfig({ claudeUsageUrl: 42 }).claudeUsageUrl, '');
});

test('annotateKey: непригодная клавиша — это Alt+Q', () => {
  const { normalizeConfig } = require('../frontend-src/config-shape');
  assert.strictEqual(normalizeConfig({}).annotateKey, 'Alt+Q');
  assert.strictEqual(normalizeConfig({ annotateKey: 'Alt+W' }).annotateKey, 'Alt+W');
  assert.strictEqual(normalizeConfig({ annotateKey: 'Alt+F2' }).annotateKey, 'Alt+Q');
});

test('annotateKey none — клавиши комментария нет', () => {
  // Clear в окне настроек пишет `none` любому полю хоткея; откат к Alt+Q
  // молча вернул бы клавишу, которую человек снял.
  assert.strictEqual(normalizeConfig({ annotateKey: 'none' }).annotateKey, '');
  assert.strictEqual(normalizeConfig({ annotateKey: ' NONE ' }).annotateKey, '');
  assert.strictEqual(normalizeConfig({ annotateKey: 'мусор' }).annotateKey, 'Alt+Q');
});

test('closeSessionKey: умолчание Control+W, своё значение, none и мусор', () => {
  assert.strictEqual(normalizeConfig({}).closeSessionKey, 'Control+W');
  assert.strictEqual(normalizeConfig({ closeSessionKey: ' Alt+W ' }).closeSessionKey, 'Alt+W');
  assert.strictEqual(normalizeConfig({ closeSessionKey: 'none' }).closeSessionKey, '');
  assert.strictEqual(normalizeConfig({ closeSessionKey: ' NONE ' }).closeSessionKey, '');
  for (const bad of ['', '   ', 'Shift+W', 'Alt+F2', 'Ctrl+K', 'мусор', 42]) {
    assert.strictEqual(normalizeConfig({ closeSessionKey: bad }).closeSessionKey, 'Control+W', String(bad));
  }
});

test('answersLineHeight: число от 0.8 до 3, запятая читается точкой', () => {
  const read = answersLineHeight => normalizeConfig({ answersLineHeight }).answersLineHeight;
  assert.strictEqual(read(1.4), 1.4);
  assert.strictEqual(read('1,4'), 1.4);
  assert.strictEqual(read('1.4'), 1.4);
  assert.strictEqual(read(0.8), 0.8);
  assert.strictEqual(read(3), 3);
});

test('answersLineHeight: всё иное — умолчание 1.5', () => {
  assert.strictEqual(normalizeConfig(null).answersLineHeight, 1.5);
  for (const junk of [0.5, 4, 'abc', '', '  ', null, true, '1,4,5', Infinity, {}]) {
    assert.strictEqual(normalizeConfig({ answersLineHeight: junk }).answersLineHeight, 1.5, String(junk));
  }
});

test('answersParagraphSpacing: число от 0 до 4, запятая читается точкой', () => {
  const read = answersParagraphSpacing => normalizeConfig({ answersParagraphSpacing }).answersParagraphSpacing;
  assert.strictEqual(read('0,5'), 0.5);
  assert.strictEqual(read(0), 0);
  assert.strictEqual(read('0'), 0);
  assert.strictEqual(read(4), 4);
});

test('answersParagraphSpacing: всё иное — умолчание 1.2', () => {
  assert.strictEqual(normalizeConfig(null).answersParagraphSpacing, 1.2);
  // Пустое — не ноль: ноль здесь законное значение, и `Number('')` его бы дал.
  for (const junk of [5, -1, 'abc', '', '  ', null, true]) {
    assert.strictEqual(normalizeConfig({ answersParagraphSpacing: junk }).answersParagraphSpacing, 1.2, String(junk));
  }
});

// Вид метки codex/agy в строке списка. Читает его только страница.
test('vendorMark: по умолчанию значок, text — слово, мусор — умолчание', () => {
  assert.strictEqual(normalizeConfig({}).vendorMark, 'icon');
  assert.strictEqual(normalizeConfig({ vendorMark: 'text' }).vendorMark, 'text');
  assert.strictEqual(normalizeConfig({ vendorMark: ' Text ' }).vendorMark, 'text');
  assert.strictEqual(normalizeConfig({ vendorMark: 'word' }).vendorMark, 'icon');
  assert.strictEqual(normalizeConfig({ vendorMark: true }).vendorMark, 'icon');
});

test('projectHotkeyShiftModel и projectHotkeyBackupModel: обрезанное имя модели, всё прочее — пусто', () => {
  const { normalizeConfig } = require('../frontend-src/config-shape');
  for (const key of ['projectHotkeyShiftModel', 'projectHotkeyBackupModel']) {
    const model = v => normalizeConfig({ [key]: v })[key];
    assert.strictEqual(model(' opus '), 'opus', key);
    for (const bad of [undefined, 7, '', '  ', 'opus; rm', '--resume']) {
      assert.strictEqual(model(bad), '', `${key} ${bad}`);
    }
  }
});

test('ask.strongModel: годное имя обрезано, негодное — пусто и в problems, нет ключа — молча пусто', () => {
  const { normalizeConfig } = require('../frontend-src/config-shape');
  const ask = strongModel => normalizeConfig({ ask: { strongModel } }).ask;
  assert.deepStrictEqual([ask(' fable ').strongModel, ask(' fable ').problems], ['fable', []]);
  for (const raw of [{}, null, { ask: {} }, { ask: { strongModel: '' } }]) {
    assert.deepStrictEqual([normalizeConfig(raw).ask.strongModel, normalizeConfig(raw).ask.problems], ['', []], JSON.stringify(raw));
  }
  for (const bad of [7, 'fable; rm', '--resume']) {
    assert.deepStrictEqual([ask(bad).strongModel, ask(bad).problems], ['', [`ask.strongModel ${bad} is not a model name, ignored`]], `${bad}`);
  }
});

test('taskStatus*: умолчания, мусор и образец конфига', () => {
  const keys = { taskStatusShow: true, taskStatusAuto: false, taskStatusList: 'name' };
  const pick = c => Object.fromEntries(Object.keys(keys).map(k => [k, c[k]]));
  assert.deepStrictEqual(pick(normalizeConfig(null)), keys);
  assert.deepStrictEqual(pick(normalizeConfig({ taskStatusShow: 'no', taskStatusAuto: 'yes', taskStatusList: 'column' })), keys);
  assert.deepStrictEqual(pick(normalizeConfig({ taskStatusShow: false, taskStatusAuto: true, taskStatusList: 'bar' })),
    { taskStatusShow: false, taskStatusAuto: true, taskStatusList: 'bar' });
  assert.strictEqual(normalizeConfig({ taskStatusList: 'answer' }).taskStatusList, 'answer');
  // Переехали в `settings` машины сессий: в config.yaml их не читают.
  for (const gone of ['taskStatusSkipQuestions', 'taskStatusAutoWrite', 'taskStatusMinConfidence']) {
    assert.ok(!(gone in normalizeConfig({ [gone]: true })), gone);
  }
  const example = fs.readFileSync(path.join(__dirname, '..', 'config.example.yml'), 'utf8');
  for (const [key, value] of Object.entries(keys)) assert.ok(example.includes(`\n${key}: ${value}\n`), `в образце нет ${key}: ${value}`);
});

test('groupSessions: три значения, прежний groupByProjectType читается, новый ключ главнее', () => {
  const of = src => normalizeConfig(src).groupSessions;
  assert.strictEqual(of({}), 'machine');
  assert.strictEqual(of({ groupByProjectType: true }), 'projectType');
  assert.strictEqual(of({ groupByProjectType: 'yes' }), 'machine');
  assert.strictEqual(of({ groupSessions: 'status' }), 'status');
  // Без старого ключа: с ним умолчание прятало, что заглавную `T` не узнают.
  assert.strictEqual(of({ groupSessions: 'projectType' }), 'projectType');
  assert.strictEqual(of({ groupSessions: ' ProjectType ' }), 'projectType');
  assert.strictEqual(of({ groupSessions: 'machine' }), 'machine');
  assert.strictEqual(of({ groupSessions: 'machine', groupByProjectType: true }), 'machine');
  assert.strictEqual(of({ groupSessions: 'мусор', groupByProjectType: true }), 'projectType');
});

test('letters.keepMinutes: 60 по умолчанию, от 1 до 1440, строка из формы читается', () => {
  const keep = value => normalizeConfig({ letters: { keepMinutes: value } }).letters.keepMinutes;
  assert.strictEqual(normalizeConfig({}).letters.keepMinutes, 60);
  assert.deepStrictEqual([keep(1), keep(1440), keep('15')], [1, 1440, 15]);
  for (const bad of [0, 1441, -5, 'x', null]) assert.strictEqual(keep(bad), 60, String(bad));
});

test('stepTypeColors: включён, выключается только false, есть в образце', () => {
  assert.strictEqual(normalizeConfig(null).stepTypeColors, true);
  assert.strictEqual(normalizeConfig({ stepTypeColors: 'no' }).stepTypeColors, true);
  assert.strictEqual(normalizeConfig({ stepTypeColors: false }).stepTypeColors, false);
  const example = fs.readFileSync(path.join(__dirname, '..', 'config.example.yml'), 'utf8');
  assert.ok(example.includes('\nstepTypeColors: true\n'));
});

test('prompts: умолчания showFrom=10, warn=30, hot=50', () => {
  assert.deepStrictEqual(normalizeConfig({}).prompts, { showFrom: 10, warn: 30, hot: 50 });
  assert.deepStrictEqual(normalizeConfig(null).prompts, { showFrom: 10, warn: 30, hot: 50 });
});

test('prompts: целые числа и строки с числами проходят, ноль допустим', () => {
  assert.deepStrictEqual(
    normalizeConfig({ prompts: { showFrom: '0', warn: 25, hot: '40' } }).prompts,
    { showFrom: 0, warn: 25, hot: 40 },
  );
  assert.deepStrictEqual(
    normalizeConfig({ prompts: { showFrom: 100000, warn: 0, hot: 100000 } }).prompts,
    { showFrom: 100000, warn: 0, hot: 100000 },
  );
});

test('prompts: негодное значение одного поля откатывает только его', () => {
  assert.deepStrictEqual(
    normalizeConfig({ prompts: { showFrom: 10.5, warn: -1, hot: 60 } }).prompts,
    { showFrom: 10, warn: 30, hot: 60 },
  );
  assert.deepStrictEqual(
    normalizeConfig({ prompts: { showFrom: 'abc', warn: 100001, hot: 5 } }).prompts,
    { showFrom: 10, warn: 30, hot: 5 },
  );
  for (const bad of [null, 'bad', 42, []]) {
    assert.deepStrictEqual(
      normalizeConfig({ prompts: bad }).prompts,
      { showFrom: 10, warn: 30, hot: 50 },
      String(bad),
    );
  }
});
