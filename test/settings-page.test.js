const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const UiState = require('../frontend-src/ui-state');

// ── persist() из settings.html не затирает то, что писал пикер ──────────────
//
// Ревью нашло: окно настроек читает ui.json один раз при загрузке, а
// `open_settings` переиспользует уже созданное окно и страницу не
// перезагружает. Пикер тем временем пишет тот же файл своим saveUi() и
// настройкам об этом не сообщает — событие `ui-changed` идёт только в одну
// сторону. Сохранение снимком откатывало бы чужую правку, да ещё и рассылало
// пикеру приказ перечитать этот откат.
//
// persist() живёт прямо в странице, требовать его через require неоткуда —
// поэтому он вычитывается из settings.html и выполняется в vm, тем же приёмом,
// что renderProjects и saveUi в row-contract.test.js. Копия сохранения в тесте
// разошлась бы с настоящим молча. Save зовёт его же — кнопка и автосохранение
// делят один обработчик (task 6).
const SETTINGS_HTML = fs.readFileSync(path.join(__dirname, '..', 'settings.html'), 'utf8');

function sourceOf(re, what) {
  const found = SETTINGS_HTML.match(re);
  assert.ok(found, `${what} не найден в settings.html — тест сторожит не то`);
  return found[0];
}

/**
 * Общий кусок settings.html, нужный любому вызову persist(): guard-обвязка
 * (persisting/persistPending), оба оверлея dirty-состояния и сама persistOnce.
 *
 * Одна функция на все три вкладки — иначе набор извлекаемых кусков
 * разошёлся бы между хелперами теста молча, как только persistOnce попросит
 * что-то ещё.
 */
function persistCoreSrc() {
  // Таблица отчёта о хоткеях тоже вычитывается со страницы, а не подставляется
  // заглушкой: persistOnce ходит по ней, и заглушка молча разошлась бы с
  // настоящей — тест зеленел бы на списке, которого в окне нет.
  return sourceOf(/\n {2}const HOTKEY_REPORTS = \[[\s\S]*?\n {2}\];\n/, 'HOTKEY_REPORTS')
    + sourceOf(/\n {2}let persisting = false;\n {2}let persistPending = false;\n/, 'persisting/persistPending')
    + sourceOf(/\n {2}function overlayDirtyPanels\(fresh\) \{[\s\S]*?\n {2}\}\n/, 'overlayDirtyPanels')
    + sourceOf(/\n {2}function overlayDirtyToggles\(fresh\) \{[\s\S]*?\n {2}\}\n/, 'overlayDirtyToggles')
    + sourceOf(/\n {2}async function saveUiFresh\(fresh\) \{[\s\S]*?\n {2}\}\n/, 'saveUiFresh')
    + sourceOf(/\n {2}async function persist\(\) \{[\s\S]*?\n {2}\}\n/, 'persist')
    + sourceOf(/\n {2}async function persistOnce\(\) \{[\s\S]*?\n {2}\}\n/, 'persistOnce')
    // applyTheme зовётся из persistOnce на вкладке General: тема обязана
    // примениться сразу, не дожидаясь переоткрытия окна. Вычитывается, а не
    // заглушается, по тому же правилу, что и всё остальное здесь — заглушка
    // разошлась бы с настоящей молча.
    + sourceOf(/\n {2}function applyTheme\(\) \{[\s\S]*?\n {2}\}\n/, 'applyTheme');
}

/**
 * Прогнать настоящий persist() на вкладке UI.
 *
 * `onDisk` — то, что лежит в ui.json к моменту нажатия «Сохранить» (обычно уже
 * с правками пикера). `snapshot` — что окно прочитало при загрузке. `dirty` —
 * ключи и оси, которые правили в самом окне.
 */
async function saveUiTab({ onDisk, snapshot, dirty }) {
  const defaultsSrc = sourceOf(/\n {2}const UI_DEFAULTS = \{[\s\S]*?\n {2}\};\n/, 'UI_DEFAULTS');
  const saveSrc = persistCoreSrc();

  const calls = [];
  const dirtyAxes = new Map();
  for (const [key, axes] of Object.entries(dirty || {})) dirtyAxes.set(key, new Set(axes));
  const status = { className: '', textContent: '' };
  const ctx = {
    window: { UiState },
    document: { getElementById: () => status, documentElement: { dataset: {} } },
    invoke: (cmd, args) => {
      calls.push({ cmd, args });
      return Promise.resolve(cmd === 'load_ui' ? onDisk : undefined);
    },
    current: 'columns',
    ui: snapshot,
    dirtyAxes,
    dirtyFields: new Set(),
    config: {}, fields: require('../frontend-src/settings-form').configToFields({}),
    configToFields: require('../frontend-src/settings-form').configToFields,
    PAGES: require('../frontend-src/settings-form').PAGES,
    renderPage: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(`${defaultsSrc}\n${saveSrc}\nvar done = persist();`, ctx, { filename: 'settings.html' });
  await ctx.done;
  const saved = calls.find(c => c.cmd === 'save_ui');
  assert.ok(saved, 'save_ui не позван');
  // То, что окажется в файле: Rust сливает присланное с ним (`merge_ui`).
  return { saved: { ...onDisk, ...saved.args.ui }, status, ui: ctx.ui, dirtyAxes };
}

// Снимок «как было при загрузке окна»: умолчания страницы, прочитанные из неё
// же, чтобы тест не заводил третьей копии таблицы галок.
function defaults() {
  return UiState.normalizeUiState({}, defaultsFromPage());
}

function defaultsFromPage() {
  const src = sourceOf(/\n {2}const UI_DEFAULTS = \{[\s\S]*?\n {2}\};\n/, 'UI_DEFAULTS');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(`${src}\nvar out = UI_DEFAULTS;`, ctx, { filename: 'settings.html' });
  return ctx.out;
}

// ── значок колонки в настройках и знак в строке — один и тот же ────────────

// Ключи вроде `showPrompts` стоят на странице в нескольких таблицах сразу
// (имя класса, умолчания осей, подсказка), поэтому значок берётся из
// COLUMN_ICONS целиком, а не первым совпадением по ключу.
function columnIcon(key) {
  const table = sourceOf(/\n {2}const COLUMN_ICONS = \{[\s\S]*?\n {2}\};\n/, 'COLUMN_ICONS');
  const found = table.match(new RegExp(`${key}: '([^']+)'`));
  assert.ok(found, `${key} нет в COLUMN_ICONS — тест сторожит не то`);
  return found[1];
}

test('счёт сообщений подписан в настройках тем же знаком, каким рисует строка', () => {
  // Два места об одном факте: подпись галки на вкладке UI и сама колонка
  // списка. Разойдись они — окно настроек обещало бы человеку не тот значок,
  // который он ищет глазами в строке, и заметить это можно было бы только
  // сверив две страницы. Поведением не поймать вовсе: обе половинки по
  // отдельности рисуются верно.
  const { promptsHtml } = require('../frontend-src/session-glyph');
  const inRow = promptsHtml({ promptCount: 7 }, true, { showFrom: 0 }).replace(/^.*"prompts">/, '').replace(/7<\/div>$/, '');
  assert.strictEqual(columnIcon('showPrompts'), inRow);
});

test('карандаш остался за комментарием и счётом сообщений не занят', () => {
  // Прежде `✎` подписывал обе колонки сразу — «человек оставил заметку» и
  // «сколько раз он писал агенту», — то есть не различал ничего.
  assert.strictEqual(columnIcon('showComment'), '✎');
  assert.notStrictEqual(columnIcon('showPrompts'), columnIcon('showComment'));
});

test('у галки задачи свой знак, ни с кем не общий', () => {
  // Таблица значков — единственное, чем галки различаются на вкладке глазом.
  const table = sourceOf(/\n {2}const COLUMN_ICONS = \{[\s\S]*?\n {2}\};\n/, 'COLUMN_ICONS');
  const icons = [...table.matchAll(/^\s+(\w+): '([^']+)'/gm)];
  const mine = columnIcon('showTask');
  const same = icons.filter(([, key, icon]) => key !== 'showTask' && icon === mine).map(([, key]) => key);
  assert.deepStrictEqual(same, []);
});

test('task title: своя строка таблицы сразу после task, свой знак, выключена по умолчанию', () => {
  const table = sourceOf(/\n {2}const COLUMN_ICONS = \{[\s\S]*?\n {2}\};\n/, 'COLUMN_ICONS');
  const icons = [...table.matchAll(/^\s+(\w+): '([^']+)'/gm)];
  const mine = columnIcon('showTaskTitle');
  assert.deepStrictEqual(icons.filter(([, key, icon]) => key !== 'showTaskTitle' && icon === mine), []);
  const html = axesHtml();
  assert.ok(html.indexOf('data-key="showTask"') < html.indexOf('data-key="showTaskTitle"'));
  assert.match(SETTINGS_HTML, /showTaskTitle: \{ list: false, statusline: false \}/);
});

// ── таблица осей объясняет себя и отделена от таблицы колонок ───────────────
//
// Тем же приёмом, что и save(): настоящий axesTableHtml вычитывается из
// страницы и выполняется в vm — копия разметки в тесте разошлась бы молча.
// `os` — система окна настроек: галка hide dimmed windows показывается в
// таблице только на Windows, как и в статуслайне пикера.
function axesHtml(os = 'Win32') {
  const src = ['TOGGLE_LABELS', 'FILTER_LABELS', 'AXIS_HINTS', 'COLUMN_ICONS', 'COLUMN_HINTS']
    .map(name => sourceOf(new RegExp(`\\n {2}const ${name} = \\{[\\s\\S]*?\\n?(?: {2})?\\};\\n`), name))
    .join('\n')
    // RECOMMENDED_KEYS — не объектный литерал, а выражение над TOGGLE_LABELS,
    // поэтому вычитывается своим шаблоном, до первого `;\n` на отступе в два
    // пробела, а не фигурными скобками, как остальные константы выше.
    + sourceOf(/\n {2}const RECOMMENDED_KEYS = [\s\S]*?;\n/, 'RECOMMENDED_KEYS')
    // axesTableHtml зовёт recommendedListState для checked заголовка
    // Recommended — без неё вызов упал бы ReferenceError, а не молча дал
    // неверную разметку.
    + sourceOf(/\n {2}function recommendedListState\(toggles\) \{[\s\S]*?\n {2}\}\n/, 'recommendedListState')
    + sourceOf(/\n {2}function axesTableHtml\(\) \{[\s\S]*?\n {2}\}\n/, 'axesTableHtml');
  const ctx = {
    esc: s => String(s).replace(/[&<>"]/g, c => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])),
    ui: defaults(),
    window: { TerminalPresets: require('../frontend-src/terminal-presets') },
    platform: () => os,
    // Строка autopilot берёт поле у формы.
    PAGES: require('../frontend-src/settings-form').PAGES,
    fields: { autopilotMark: 'always' },
  };
  vm.createContext(ctx);
  vm.runInContext(`${src}\nvar out = axesTableHtml();`, ctx, { filename: 'settings.html' });
  return ctx.out;
}

// ── чекбокс recommended-all: тройное состояние и эффект клика ───────────────
//
// axesHtml() выше проверяет только разметку — что чекбокс на месте и что он
// красится каким-то title'ом. Контракт задачи («включён, когда все Recommended
// list=true; выключен, когда ни один; неопределён на смеси; клик решает по
// текущему состоянию, а не по input.checked; трогает только list; метит
// dirtyAxes») живёт в двух чистых функциях, recommendedListState и
// applyRecommendedToggle, и вычитывается тем же приёмом, что и markToggleId в
// row-contract.test.js — извлечённая ссылка на функцию зовётся прямо из
// теста, минуя DOM и renderPage целиком.
function recommendedLogic() {
  const src = sourceOf(/\n {2}const TOGGLE_LABELS = \{[\s\S]*?\n {2}\};\n/, 'TOGGLE_LABELS')
    + sourceOf(/\n {2}const RECOMMENDED_KEYS = [\s\S]*?;\n/, 'RECOMMENDED_KEYS')
    + sourceOf(/\n {2}function recommendedListState\(toggles\) \{[\s\S]*?\n {2}\}\n/, 'recommendedListState')
    + sourceOf(
      /\n {2}function applyRecommendedToggle\(toggles, dirtyAxes\) \{[\s\S]*?\n {2}\}\n/,
      'applyRecommendedToggle',
    );
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(
    `${src}\nvar state = recommendedListState;\nvar apply = applyRecommendedToggle;`
    + `\nvar keys = RECOMMENDED_KEYS;`,
    ctx, { filename: 'settings.html' },
  );
  return {
    recommendedListState: ctx.state,
    applyRecommendedToggle: ctx.apply,
    RECOMMENDED_KEYS: Array.from(ctx.keys),
  };
}

// Полный набор осей на все ключи TOGGLE_LABELS — умолчания страницы, чтобы не
// заводить третью копию таблицы галок прямо в тесте.
function allToggles() {
  return { ...defaults().toggles };
}

test('recommended-all отмечен, когда у всех Recommended list=true', () => {
  const { recommendedListState, RECOMMENDED_KEYS } = recommendedLogic();
  const toggles = allToggles();
  for (const key of RECOMMENDED_KEYS) toggles[key] = { ...toggles[key], list: true };
  const state = recommendedListState(toggles);
  assert.strictEqual(state.checked, true);
  assert.strictEqual(state.indeterminate, false);
});

test('recommended-all снят, когда ни у одного Recommended list не включён', () => {
  const { recommendedListState, RECOMMENDED_KEYS } = recommendedLogic();
  const toggles = allToggles();
  for (const key of RECOMMENDED_KEYS) toggles[key] = { ...toggles[key], list: false };
  const state = recommendedListState(toggles);
  assert.strictEqual(state.checked, false);
  assert.strictEqual(state.indeterminate, false);
});

test('recommended-all в неопределённом состоянии на смеси', () => {
  const { recommendedListState, RECOMMENDED_KEYS } = recommendedLogic();
  const toggles = allToggles();
  RECOMMENDED_KEYS.forEach((key, i) => { toggles[key] = { ...toggles[key], list: i === 0 }; });
  const state = recommendedListState(toggles);
  assert.strictEqual(state.checked, false);
  assert.strictEqual(state.indeterminate, true);
});

test('клик на смеси включает list у всех Recommended и метит их dirty', () => {
  const { applyRecommendedToggle, RECOMMENDED_KEYS } = recommendedLogic();
  const toggles = allToggles();
  // Смешанное состояние по list, вперемешку с включённой statusline — она
  // не должна дрогнуть.
  RECOMMENDED_KEYS.forEach((key, i) => {
    toggles[key] = { ...toggles[key], list: i === 0, statusline: true };
  });
  const before = JSON.parse(JSON.stringify(toggles));
  const dirtyAxes = new Map();
  const next = applyRecommendedToggle(toggles, dirtyAxes);
  for (const key of RECOMMENDED_KEYS) {
    assert.strictEqual(next[key].list, true, `${key}.list`);
    assert.strictEqual(next[key].statusline, before[key].statusline, `${key}.statusline`);
    assert.ok(dirtyAxes.has(key), `${key} не помечен dirty`);
    assert.deepStrictEqual([...dirtyAxes.get(key)], ['list'], `${key} помечен не только по list`);
  }
  // Other-строки (showEvent, showCost, showTerminalIcon) клик не касается
  // вовсе — ни по значению, ни по dirty-отметке.
  for (const key of Object.keys(toggles)) {
    if (RECOMMENDED_KEYS.includes(key)) continue;
    assert.deepStrictEqual(next[key], before[key], key);
    assert.ok(!dirtyAxes.has(key), `${key} помечен dirty, а это не Recommended`);
  }
});

test('клик, когда все Recommended включены, выключает их все и тоже метит dirty', () => {
  const { applyRecommendedToggle, RECOMMENDED_KEYS } = recommendedLogic();
  const toggles = allToggles();
  RECOMMENDED_KEYS.forEach((key) => {
    toggles[key] = { ...toggles[key], list: true, statusline: true };
  });
  const before = JSON.parse(JSON.stringify(toggles));
  const dirtyAxes = new Map();
  const next = applyRecommendedToggle(toggles, dirtyAxes);
  for (const key of RECOMMENDED_KEYS) {
    assert.strictEqual(next[key].list, false, `${key}.list`);
    assert.strictEqual(next[key].statusline, before[key].statusline, `${key}.statusline`);
    assert.ok(dirtyAxes.get(key).has('list'), `${key} не помечен dirty`);
  }
  for (const key of Object.keys(toggles)) {
    if (RECOMMENDED_KEYS.includes(key)) continue;
    assert.deepStrictEqual(next[key], before[key], key);
    assert.ok(!dirtyAxes.has(key), `${key} помечен dirty, а это не Recommended`);
  }
});

test('у каждой галки осей есть подсказка', () => {
  const html = axesHtml();
  const boxes = html.match(/<input type="checkbox"[^>]*>/g) || [];
  assert.ok(boxes.length > 0, 'галок не нашлось — тест сторожит не то');
  for (const box of boxes) {
    assert.match(box, /title="[^"]+"/, `галка без подсказки: ${box}`);
  }
});

test('фильтр hide dimmed объясняет, что прячет, и стоит среди фильтров', () => {
  // Подпись не говорит, что считается тусклым и что без dim stale прятать
  // нечего, — это говорит подсказка. Строки фильтров иконок не несут, поэтому
  // подсказка здесь единственное объяснение.
  const html = axesHtml();
  const filters = html.split('<label>Filters</label>')[1];
  assert.ok(filters, 'таблицы фильтров нет — тест сторожит не то');
  const row = filters.split('<tr>').find(chunk => chunk.includes('data-key="hideStale"'));
  assert.ok(row, 'hide dimmed нет в таблице фильтров');
  assert.match(row, /<span title="Hides what &quot;dim stale&quot; dims[^"]*">hide dimmed rows<\/span>/, row);
});

// Ревью финальной волны: `showTerminalIcon` — ось про глиф в колонке окна
// (`side: 'glyph'` в sessions.html), и `renderChecks` там безусловно выкидывает
// такие ключи из статуслайна (`side !== 'glyph'`). Чекбокс statusline у этой
// строки писал бы в ui.json и не рисовал бы ничего внизу списка никогда —
// мёртвый чекбокс, ровно то правило CLAUDE.md.
test('у terminal icon нет чекбокса statusline — это мёртвая ось', () => {
  const html = axesHtml();
  const rowStart = html.split('<tr>').find(chunk => chunk.includes('data-key="showTerminalIcon"'));
  assert.ok(rowStart, 'строка terminal icon не найдена');
  const row = `<tr>${rowStart.split('</tr>')[0]}</tr>`;
  assert.doesNotMatch(row, /data-axis="statusline" data-key="showTerminalIcon"/,
    `чекбокс statusline не должен существовать — renderChecks выкидывает glyph-ключи безусловно: ${row}`);
  assert.match(row, /<\/td><td><\/td><\/tr>$/,
    `ячейка statusline обязана остаться пустой, но присутствовать: ${row}`);
});

// Подсказка перечисляет буквы терминалов, а таблица этих букв живёт в
// session-glyph.js — то есть список здесь второй по счёту. Второму источнику
// правды в этом проекте полагается сторож: разойдись они, настройки обещали бы
// человеку букву, которой список не рисует, и заметить это можно было бы
// только глазами на живом окне с открытым терминалом.
test('подсказка terminal icon называет каждый терминал из таблицы глифов', () => {
  const { TERMINAL_GLYPHS } = require('../frontend-src/session-glyph');
  const src = sourceOf(/\n {2}const COLUMN_HINTS = \{[\s\S]*?\n {2}\};\n/, 'COLUMN_HINTS');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(`${src}\nvar out = COLUMN_HINTS;`, ctx, { filename: 'settings.html' });
  const hint = ctx.out.showTerminalIcon;
  assert.ok(hint, 'у terminal icon нет подсказки');
  for (const terminal of TERMINAL_GLYPHS) {
    assert.ok(hint.includes(`${terminal.glyph} ${terminal.name}`),
      `подсказка не называет ${terminal.glyph} ${terminal.name}: ${hint}`);
  }
});

test('второй столбец фильтров объяснён иначе, чем у колонок', () => {
  // Поле под ним то же самое (`list`), а значит разное: у колонки — «показывать
  // колонку», у фильтра — «фильтр включён». Одинаковая подсказка врала бы.
  const html = axesHtml();
  const [columns, filters] = html.split('Filters');
  const hintOf = part => (part.match(/data-axis="list"[^>]*title="([^"]+)"/) || [])[1];
  assert.ok(hintOf(columns), 'подсказка у колонок не найдена');
  assert.ok(hintOf(filters), 'подсказка у фильтров не найдена');
  assert.notStrictEqual(hintOf(filters), hintOf(columns));
});

test('блок фильтров отбит от таблицы колонок', () => {
  // Без отступа шапка второй таблицы читалась последней строкой первой — то
  // есть колонкой `window`.
  // Именно у фильтров: тем же классом отбиты и обе таблицы колонок.
  assert.match(axesHtml(), /<div class="field axes-group"><label>Filters<\/label>/);
});

test('оси колонок идут list затем statusline', () => {
  const html = axesHtml();
  const head = html.split('Filters')[0];
  assert.ok(head.indexOf('>list<') < head.indexOf('>statusline<'));
});

test('Recommended и Other — отдельные таблицы', () => {
  const html = axesHtml();
  assert.match(html, /Recommended/);
  assert.match(html, /Other/);
  assert.match(html, /data-axis="list" data-key="recommended-all"/);
});

test('подпись paths стала project', () => {
  assert.match(axesHtml(), />project</);
  assert.doesNotMatch(axesHtml().split('Filters')[0], />paths</);
});

test('правка пикера переживает сохранение настроек', async () => {
  const snapshot = defaults();
  // Пикер, пока окно настроек было открыто: снял showId со статуслайна и
  // перекрутил сортировку.
  const onDisk = defaults();
  onDisk.toggles.showId = { list: false, statusline: false };
  onDisk.sort = 'name';
  // В самом окне тронули другую ось у другого ключа.
  snapshot.toggles.showCost = { list: true, statusline: false };

  const { saved } = await saveUiTab({ onDisk, snapshot, dirty: { showCost: ['list'] } });

  assert.strictEqual(saved.toggles.showId.statusline, false, 'галка пикера не воскресает');
  assert.strictEqual(saved.toggles.showCost.list, true, 'правка окна записана');
  assert.strictEqual(saved.sort, 'name', 'сортировкой распоряжается пикер, не настройки');
});

test('режим окна переживает сохранение настроек', async () => {
  // То же правило, что и у сортировки: широким режимом распоряжается пикер
  // (`^F`), окно настроек про него не знает вовсе и обязано вернуть в файл
  // прочитанное. Не верни — и первое же сохранение вкладки UI забыло бы режим,
  // а пикер получил бы по `ui-changed` узкую раскладку внутри широкой рамы.
  const onDisk = defaults();
  onDisk.fullscreen = true;
  const { saved } = await saveUiTab({ onDisk, snapshot: defaults(), dirty: {} });
  assert.strictEqual(saved.fullscreen, true);
});

test('нетронутая ось берётся из файла, а не из снимка загрузки', async () => {
  const snapshot = defaults();
  const onDisk = defaults();
  // Пикер включил колонку showEvent, окно настроек об этом не знает.
  onDisk.toggles.showEvent = { list: true, statusline: true };
  // В окне правили только вторую ось того же ключа.
  snapshot.toggles.showEvent = { list: false, statusline: true };

  const { saved } = await saveUiTab({ onDisk, snapshot, dirty: { showEvent: ['statusline'] } });

  assert.strictEqual(saved.toggles.showEvent.list, true, 'ось, которую не трогали, из файла');
  assert.strictEqual(saved.toggles.showEvent.statusline, true, 'тронутая ось — из окна');
});

test('сохранение без правок ничего не меняет', async () => {
  const onDisk = defaults();
  onDisk.toggles.showPaths = { list: false, statusline: false };
  onDisk.sort = 'cost';
  const { saved, ui, dirtyAxes } = await saveUiTab({ onDisk, snapshot: defaults(), dirty: {} });

  assert.deepStrictEqual(saved, onDisk);
  // Записанное становится новым снимком, а счёт правок начинается заново:
  // иначе следующее сохранение снова наложило бы уже применённое.
  assert.deepStrictEqual(ui, onDisk);
  assert.strictEqual(dirtyAxes.size, 0);
});

test('окно настроек пишет ui.json только через saveUiFresh, из свежего целиком', () => {
  // Список полей здесь не перечисляется нигде: забыть поле нечем. Сторожит,
  // что вторая дорога с перечислением не вернулась.
  const source = fs.readFileSync(path.join(__dirname, '..', 'settings.html'), 'utf8');
  assert.strictEqual((source.match(/invoke\('save_ui'/g) || []).length, 1);
  assert.strictEqual((source.match(/await saveUiFresh\(fresh\);/g) || []).length, 2);
  assert.match(source, /uiStateToSave\(fresh\)/);
});

test('пикер отдаёт в uiStateToSave все поля ui.json', () => {
  // Страница пикера пишет ui.json чаще всех, и забытое поле стиралось бы при
  // каждой смене сортировки.
  const source = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');
  const call = source.match(/uiStateToSave\(\{([^}]*)\}\)/);
  assert.ok(call, 'вызов uiStateToSave не найден в sessions.html — тест сторожит не то');
  const keys = call[1].split(',').map(s => s.split(':')[0].trim()).filter(Boolean);
  assert.deepStrictEqual(keys.sort(), Object.keys(UiState.normalizeUiState({}, {})).sort());
});

// ── вкладка Panels ─────────────────────────────────────────────────────────
//
// Та же мина, что и у вкладки UI: ui.json пишут двое, окно читает его один раз
// при загрузке, а пикер тем временем правит тот же файл перетаскиванием
// заголовков. Сохранение снимком откатывало бы чужую правку.

const PickerPanels = require('../frontend-src/picker-panels');

/** Прогнать настоящий persist() на вкладке Panels. */
async function savePanelsTab({ onDisk, snapshot, dirty }) {
  const defaultsSrc = sourceOf(/\n {2}const UI_DEFAULTS = \{[\s\S]*?\n {2}\};\n/, 'UI_DEFAULTS');
  const saveSrc = persistCoreSrc();
  const calls = [];
  const status = { className: '', textContent: '' };
  const ctx = {
    window: { UiState, PickerPanels },
    document: { getElementById: () => status, documentElement: { dataset: {} } },
    invoke: (cmd, args) => {
      calls.push({ cmd, args });
      return Promise.resolve(cmd === 'load_ui' ? onDisk : undefined);
    },
    current: 'panels',
    ui: snapshot,
    dirtyPanels: new Set(dirty || []),
    dirtyAxes: new Map(),
    renderPage: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(`${defaultsSrc}\n${saveSrc}\nvar done = persist();`, ctx, { filename: 'settings.html' });
  await ctx.done;
  const saved = calls.find(c => c.cmd === 'save_ui');
  assert.ok(saved, 'save_ui не позван');
  return { saved: { ...onDisk, ...saved.args.ui }, ui: ctx.ui, dirtyPanels: ctx.dirtyPanels };
}

/** Настоящая разметка вкладки Panels — тем же приёмом, что и axesHtml. */
function panelsHtml(ui) {
  const src = sourceOf(/\n {2}function panelTableHtml\([\s\S]*?\n {2}\}\n/, 'panelTableHtml')
    + sourceOf(/\n {2}function panelsTableHtml\(\) \{[\s\S]*?\n {2}\}\n/, 'panelsTableHtml');
  const ctx = {
    esc: s => String(s).replace(/[&<>"]/g, c => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])),
    window: { PickerPanels },
    ui: ui || defaults(),
  };
  vm.createContext(ctx);
  vm.runInContext(`${src}\nvar out = panelsTableHtml();`, ctx, { filename: 'settings.html' });
  return ctx.out;
}

test('вкладка Panels показывает обе раскладки', () => {
  const html = panelsHtml();
  assert.match(html, /Panels in the wide view/);
  assert.match(html, /Panels in the narrow view/);
  assert.ok(html.includes('data-layout="narrow"'), 'узких галок нет');
  assert.ok(html.includes('data-layout="wide"'), 'широких галок нет');
});

test('у узкой таблицы нет выбора колонки', () => {
  // Колонок в узком списке нет вовсе, и показанный выбор был бы выбором без
  // последствий — хуже, чем его отсутствие.
  const narrow = panelsHtml().split('Panels in the narrow view')[1];
  assert.ok(narrow, 'узкая таблица не нашлась');
  assert.ok(!narrow.includes('<select'), `в узкой таблице есть выпадашка: ${narrow}`);
  assert.ok(!narrow.includes('>column<'), 'в узкой таблице есть столбец колонки');
  // А в широкой — есть, и её не задело.
  const wide = panelsHtml().split('Panels in the narrow view')[0];
  assert.ok(wide.includes('data-prop="column"'), 'широкая потеряла выбор колонки');
});

test('у каждой галки панелей названа раскладка', () => {
  // Без неё правка узкой панели ушла бы в широкую половинку — туда, где
  // человек её не делал.
  const boxes = panelsHtml().match(/<input type="checkbox"[^>]*>/g) || [];
  assert.ok(boxes.length >= 11, `галок мало: ${boxes.length}`);
  for (const box of boxes) {
    assert.match(box, /data-layout="(narrow|wide)"/, `галка без раскладки: ${box}`);
  }
});

test('перетаскивание пикера переживает сохранение вкладки Panels', async () => {
  // Пикер, пока окно настроек было открыто, перетащил снимки в первую колонку.
  const onDisk = defaults();
  onDisk.order = { narrow: [], wide: [['snapshots'], [], []] };
  // В окне тронули другую панель — спрятали историю.
  const snapshot = defaults();
  snapshot.hidden = { narrow: {}, wide: { past: true } };

  const { saved } = await savePanelsTab({ onDisk, snapshot, dirty: ['wide:past'] });

  assert.strictEqual(saved.hidden.wide.past, true, 'правка окна записана');
  assert.deepStrictEqual(saved.order.wide[0], ['snapshots'],
    'перетаскивание пикера не откатилось');
});

test('нетронутая панель из файла, а не из снимка загрузки', async () => {
  const onDisk = defaults();
  onDisk.hidden = { narrow: {}, wide: { snapshots: true } };
  const snapshot = defaults();
  // Снимок про snapshots ничего не знает: окно загрузилось раньше.
  snapshot.collapsed = { narrow: {}, wide: { past: true } };

  const { saved } = await savePanelsTab({ onDisk, snapshot, dirty: ['wide:past'] });

  assert.strictEqual(saved.hidden.wide.snapshots, true, 'чужая правка пережила');
  assert.strictEqual(saved.collapsed.wide.past, true, 'своя правка записана');
});

test('узкая правка ложится в узкую половинку и не задевает широкую', async () => {
  // Половинки у панели свои: спрятанная в узком списке история ничего не
  // говорит про широкий, где у неё своя колонка и мешать некому.
  const onDisk = defaults();
  const snapshot = defaults();
  snapshot.hidden = { narrow: { past: true }, wide: {} };

  const { saved } = await savePanelsTab({ onDisk, snapshot, dirty: ['narrow:past'] });

  assert.strictEqual(saved.hidden.narrow.past, true);
  assert.strictEqual(saved.hidden.wide.past, undefined, 'широкая половинка не тронута');
});

test('ключ с двоеточием переживает пометку раскладкой', async () => {
  // Пометка — «раскладка:ключ», а в ключе своё двоеточие бывает
  // (`remote:<host>`, `past:2`). Режь его по первому разделителю — и настройка
  // ушла бы панели с именем `<host>`, которой не существует.
  const snapshot = defaults();
  snapshot.hidden = { narrow: { 'remote:alpha-host': true }, wide: {} };

  const { saved } = await savePanelsTab(
    { onDisk: defaults(), snapshot, dirty: ['narrow:remote:alpha-host'] });

  assert.strictEqual(saved.hidden.narrow['remote:alpha-host'], true);
});

test('узкая правка не заводит панели порядка: колонок там нет', async () => {
  // Порядком узкого списка распоряжается перетаскивание в пикере, и запись
  // отсюда откатывала бы его.
  const onDisk = defaults();
  onDisk.order = { narrow: ['snapshots', 'live'], wide: [[], [], []] };
  const snapshot = defaults();
  snapshot.collapsed = { narrow: { live: true }, wide: {} };

  const { saved } = await savePanelsTab({ onDisk, snapshot, dirty: ['narrow:live'] });

  assert.deepStrictEqual(saved.order.narrow, ['snapshots', 'live']);
});

test('сохранение вкладки Panels не трогает сортировку и режим окна', async () => {
  // Ими распоряжается пикер — то же правило, что и на вкладке UI.
  const onDisk = defaults();
  onDisk.sort = 'name';
  onDisk.fullscreen = true;
  const { saved } = await savePanelsTab({ onDisk, snapshot: defaults(), dirty: [] });
  assert.strictEqual(saved.sort, 'name');
  assert.strictEqual(saved.fullscreen, true);
});

test('счёт правок вкладки Panels начинается заново после сохранения', async () => {
  // Иначе следующее сохранение снова наложило бы уже применённое.
  const snapshot = defaults();
  snapshot.hidden = { narrow: {}, wide: { past: true } };
  const { dirtyPanels } = await savePanelsTab(
    { onDisk: defaults(), snapshot, dirty: ['wide:past'] });
  assert.strictEqual(dirtyPanels.size, 0);
});

test('переключатель ширины колонок рисуется между широкой и узкой таблицами', () => {
  const ui = defaults();
  ui.wideSplit = 'twoThirds';
  const html = panelsHtml(ui);
  const at = html.indexOf('data-wide-split');
  assert.ok(at !== -1, 'переключателя ширины нет');
  assert.ok(at > html.indexOf('Panels in the wide view') && at < html.indexOf('Panels in the narrow view'),
    'переключатель не между таблицами');
  const select = html.slice(html.lastIndexOf('<select', at), html.indexOf('</select>', at));
  for (const value of UiState.WIDE_SPLITS) {
    assert.ok(select.includes(`value="${value}"`), `нет значения ${value}`);
  }
  assert.match(select, /value="twoThirds" selected/, 'выбрано не значение из ui.json');
  assert.ok(!/value="equal" selected/.test(select), 'выбрано два значения');
});

test('правка ширины колонок записывается, перетаскивание пикера цело', async () => {
  const onDisk = defaults();
  onDisk.order = { narrow: [], wide: [['snapshots'], [], []] };
  const snapshot = defaults();
  snapshot.wideSplit = 'twoThirds';

  const { saved } = await savePanelsTab({ onDisk, snapshot, dirty: ['wideSplit'] });

  assert.strictEqual(saved.wideSplit, 'twoThirds', 'правка окна записана');
  assert.deepStrictEqual(saved.order.wide[0], ['snapshots'], 'перетаскивание пикера не откатилось');
  // Пометка ширины — не панель: в половинки она не просочилась.
  assert.strictEqual(saved.hidden.wide.wideSplit, undefined);
  assert.strictEqual(saved.collapsed.wide.wideSplit, undefined);
});

test('нетронутая ширина колонок берётся из файла, а не из снимка загрузки', async () => {
  const onDisk = defaults();
  onDisk.wideSplit = 'twoThirds';
  const snapshot = defaults();
  snapshot.hidden = { narrow: {}, wide: { past: true } };

  const { saved } = await savePanelsTab({ onDisk, snapshot, dirty: ['wide:past'] });

  assert.strictEqual(saved.wideSplit, 'twoThirds');
});

// ── Новый тип поля не должен молча приезжать текстовым ──────────────────────
//
// `fieldHtml` кончается общей веткой `<input>`: тип, для которого ветки нет,
// рисуется полем ввода — и выглядит это работающим. Выпадашка размера,
// забытая здесь, дала бы текстовое поле, в которое человек вписывал бы
// проценты руками, а неверное число доехало бы до config.yaml.
//
// Сторож текстовый, потому что поймать это можно только глазами: разметка
// собирается верной, просто не той. Список типов спрашивается у PAGES, а не
// переписывается сюда вторым перечислением.
test('у каждого типа поля есть своя ветка отрисовки', () => {
  const { PAGES } = require('../frontend-src/settings-form');
  const src = sourceOf(/\n {2}function fieldHtml\(field\) \{[\s\S]*?\n {2}\}\n/, 'fieldHtml');
  const types = new Set(PAGES.flatMap(p => p.fields.map(f => f.type)));
  assert.ok(types.size > 3, 'типов вышло слишком мало — тест сторожит не то');
  for (const type of types) {
    // `text` и есть общая ветка — своей у него нет и не нужно.
    if (type === 'text') continue;
    assert.ok(
      src.includes(`field.type === '${type}'`),
      `тип ${type} рисуется общей веткой — приедет текстовым полем`,
    );
  }
});

// Пять долей — фиксированный список радиокнопок ("Четыре доли, а не десять" —
// список, по которому надо водить глазами, хуже короткого; сам список теперь
// из пяти, но принцип тот же). Значение вне этого списка — пиксели, вписанные
// руками или подобранные раньше, — не теряется молча, а видно в соседнем
// числовом поле, а не как «совпавшая» радиокнопка, которой для него нет.
/** Разметка поля хоткея через настоящий fieldHtml со встроенными, как на Windows. */
function hotkeyFieldHtml(id, value, defaults = { groupTileHotkey: 'Control+Super+F10', tileHotkey: null }) {
  const form = require('../frontend-src/settings-form');
  const src = sourceOf(/\n {2}function fieldHtml\(field\) \{[\s\S]*?\n {2}\}\n/, 'fieldHtml');
  const field = form.PAGES.flatMap(p => p.fields).find(f => f.id === id);
  const ctx = {
    fields: { [id]: value }, esc: (s) => String(s), hotkeyDefaults: defaults,
    effectiveHotkey: form.effectiveHotkey, window: {},
  };
  vm.createContext(ctx);
  return vm.runInContext(`${src}\nfieldHtml(${JSON.stringify(field)});`, ctx, { filename: 'settings.html' });
}

test('поле хоткея показывает действующую клавишу, а не Built-in', () => {
  assert.match(hotkeyFieldHtml('groupTileHotkey', ''), />Control\+Super\+F10</);
  assert.doesNotMatch(hotkeyFieldHtml('groupTileHotkey', ''), /Built-in/);
  assert.match(hotkeyFieldHtml('groupTileHotkey', 'none'), />None</);
  assert.match(hotkeyFieldHtml('tileHotkey', ''), />None</);
});

test('у всех полей хоткея есть Clear и Reset, Off нет', () => {
  const { HOTKEY_FIELDS } = require('../frontend-src/settings-form');
  for (const id of HOTKEY_FIELDS) {
    const html = hotkeyFieldHtml(id, 'Ctrl+K');
    assert.match(html, new RegExp(`data-hotkey-clear="${id}"`), id);
    assert.match(html, new RegExp(`data-hotkey-reset="${id}"`), id);
    assert.doesNotMatch(html, /data-hotkey-off|>Off</, id);
  }
});

test('подсказка поля хоткея кончается Default', () => {
  assert.match(hotkeyFieldHtml('groupTileHotkey', ''), /Default: Control\+Super\+F10<\/div>/);
  assert.match(hotkeyFieldHtml('tileHotkey', ''), /Default: none<\/div>/);
});

test('closeSessionKey в settings.html получает умолчание Control+W и рендерится с Default', () => {
  const { DEFAULT_CLOSE_SESSION_KEY } = require('../frontend-src/action-hotkey');
  assert.match(SETTINGS_HTML, /closeSessionKey:\s*window\.ActionHotkey\.DEFAULT_CLOSE_SESSION_KEY/);
  const defaults = { closeSessionKey: DEFAULT_CLOSE_SESSION_KEY };
  assert.match(hotkeyFieldHtml('closeSessionKey', '', defaults), />Control\+W</);
  assert.match(hotkeyFieldHtml('closeSessionKey', '', defaults), /Default: Control\+W<\/div>/);
  assert.match(hotkeyFieldHtml('closeSessionKey', 'none', defaults), />None</);
});

test('Clear пишет none, Reset — пустую строку', () => {
  const src = sourceOf(/\n {4}for \(const button of page\.querySelectorAll\('\[data-hotkey-clear\]'\)\)[\s\S]*?data-hotkey-reset[\s\S]*?\n {4}\}\n/, 'кнопки Clear/Reset');
  assert.match(src, /setHotkey\(button\.dataset\.hotkeyClear, 'none'\)/);
  assert.match(src, /setHotkey\(button\.dataset\.hotkeyReset, ''\)/);
});

test('запись снимает глобальные хоткеи и возвращает их на любом конце', () => {
  // Без снятия RegisterHotKey забирает нажатие: хоткей срабатывает, а форма
  // комбинацию не видит. Возврат — в stop(), через который идут Esc, blur,
  // повторный клик и записанная клавиша.
  const src = sourceOf(/\n {2}function wireHotkeyCapture\(button\) \{[\s\S]*?\n {2}\}\n/, 'wireHotkeyCapture');
  assert.match(src, /invoke\('suspend_hotkeys'\)/);
  const stop = src.match(/const stop = \(\) => \{[\s\S]*?\n {4}\};/);
  assert.ok(stop, 'stop не найден');
  assert.match(stop[0], /invoke\('resume_hotkeys'\)/);
});

test('занятая клавиша спрашивает Replace или Cancel, Replace выключает другое поле', () => {
  const src = sourceOf(/\n {2}function wireHotkeyCapture\(button\) \{[\s\S]*?\n {2}\}\n/, 'wireHotkeyCapture');
  assert.match(src, /findHotkeyConflict\(/);
  assert.match(src, /is used by/);
  assert.match(src, />Replace</);
  assert.match(src, />Cancel</);
  assert.match(src, /setHotkey\(other, 'none'\)/);
});

test('пиксельный размер виден в числовом поле, а не как радиокнопка', () => {
  const { PAGES } = require('../frontend-src/settings-form');
  const src = sourceOf(/\n {2}function fieldHtml\(field\) \{[\s\S]*?\n {2}\}\n/, 'fieldHtml');
  const field = PAGES.flatMap(p => p.fields).find(f => f.type === 'size');
  assert.ok(field, 'поля-радио в PAGES нет — тест сторожит не то');

  const html = (value) => {
    const ctx = {
      fields: { [field.id]: value },
      esc: (s) => String(s),
      window: {},
    };
    vm.createContext(ctx);
    return vm.runInContext(`${src}\nfieldHtml(${JSON.stringify(field)});`, ctx,
      { filename: 'settings.html' });
  };

  const known = html(80);
  assert.match(known, /<input type="radio"[^>]*value="80"[^>]* checked>/);
  assert.strictEqual((known.match(/type="radio"/g) || []).length, field.options.length,
    'радиокнопок должно быть ровно по числу вариантов SIZE_CHOICES');
  // Известное значение в поле пикселей не утекает.
  assert.doesNotMatch(known, /data-px="[^"]*"[^>]*value="80"/);

  const handmade = html(1400);
  assert.doesNotMatch(handmade, /checked/, 'пиксели не должны совпасть ни с одной радиокнопкой');
  assert.match(handmade, /data-px="[^"]+"[^>]*value="1400"/);
});

// ── маршрутизация вкладок после переименования 'ui'/'integrations' ──────────
//
// Task 2 переименовал id страниц в PAGES (ui → columns, integrations исчезла,
// её поля ушли в другие вкладки), а settings.html намеренно оставили нетронутым
// — эти тесты сторожат, что маршрутизация в renderPage/save её догнала.

test('вкладки называются по спеке и Integrations нет', () => {
  const { PAGES } = require('../frontend-src/settings-form');
  // 'Dim stale sessions' сразу после General — восьмая вкладка, пришедшая из
  // #13 параллельно с этой перестройкой (см. docs/superpowers/specs/
  // 2026-08-17-stale-settings-tab-design.md); список из семи здесь был верен
  // только до слияния с той веткой.
  // 'Context highlight' — вслед за ней, тот же вид: три порога в config.yaml.
  // 'Auto-compact' — следом за порогами контекста: тот же вопрос про кэш и
  // контекст, три поля в config.yaml.
  // 'Statusline' — за ней: выключатели блоков статуслайна и адрес usage.
  // 'Log' — последняя: она не правит конфиг вовсе, а показывает
  // буфер строк лога, и потому стоит за всеми, кто правит.
  assert.deepStrictEqual(PAGES.map(p => p.title), [
    'General', 'Dim stale sessions', 'Context highlight', 'Auto-compact', 'Statusline', 'Window popup',
    'Columns', 'Layout panels',
    'Hotkeys', 'Answers', 'Task window', 'View', 'Task status', 'Step types', 'Paths', 'Log',
  ]);
});

test('вкладка Log спрашивает буфер и гасит опрос при уходе', () => {
  // Вкладка Log — единственный способ увидеть лог у пикера, запущенного из
  // ярлыка: stderr оттуда уходит в никуда. Пропади маршрут — страница осталась
  // бы пустой, а команда `read_log` живой и никем не зовущейся.
  const src = fs.readFileSync(path.join(__dirname, '..', 'settings.html'), 'utf8');
  // Именно маршрут, а не просто упоминание `current === 'log'`: та же строка
  // стоит и у таймера ниже, и проверка по ней оставалась бы зелёной с
  // разорванным маршрутом — вкладка при этом открывалась бы пустой.
  assert.match(src, /current === 'log' \? logBodyHtml\(\)/);
  assert.match(src, /invoke\('read_log'\)/);
  // `renderPage` сносит узлы прошлой страницы; таймер, её переживший, дёргал
  // бы `<pre>`, которого уже нет, — раз в секунду и до закрытия окна.
  assert.match(src, /clearInterval\(logTimer\)/);
});

test('вкладка Log показывает состояние сигнала трекера и обновляет его каждую секунду', () => {
  // Путь и формат сигнала живут в трёх репозиториях, а текстовым сторожем
  // через репозитории не дотянуться: разъедутся — сигнал молча перестанет
  // приходить, и отличить это от «ничего не менялось» будет нечем. Строка в
  // настройках — единственное, чем человек может это увидеть.
  assert.match(SETTINGS_HTML, /Tracker signal/, 'подпись на месте');
  // Не голый поиск подстроки: та же мина, что нашло ревью у первой версии
  // теста, — упоминание в комментарии (JSDoc над trackerSignalHtml) сторожа
  // не отличило бы от настоящей проводки. Поэтому проводка ищется в теле
  // именно той функции, что собирает вкладку.
  const logBody = SETTINGS_HTML.split('function logBodyHtml() {')[1];
  assert.ok(logBody, 'logBodyHtml пропала — тест сторожит не то');
  assert.match(logBody.split('\n  }')[0], /trackerSignalHtml\(\)/,
    'вкладка Log не собирает строку сигнала — в разметке её не будет');
  assert.match(SETTINGS_HTML, /invoke\('tracker_signal_status'\)/,
    'страница не зовёт tracker_signal_status — переименование или удаление вызова тест не поймал бы');
  // Секундный такт — половина смысла строки: спрошенный один раз возраст
  // старел бы на глазах, и остановившийся трекер выглядел бы точно как
  // только что отписавшийся.
  const tick = SETTINGS_HTML.split('function refreshLogPage() {')[1];
  assert.ok(tick, 'refreshLogPage пропала — такт вкладки сторожить нечем');
  assert.match(tick.split('\n  }')[0], /refreshTrackerSignal\(\)/,
    'такт вкладки Log не обновляет возраст сигнала');
  assert.match(SETTINGS_HTML, /setInterval\(refreshLogPage, 1000\)/,
    'такт вкладки Log перестал быть секундным');
});

test('renderPage знает columns и paths, а не ui и integrations', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'settings.html'), 'utf8');
  // Маршрут страницы, а не любое упоминание: `current === 'columns'` есть и в persistOnce.
  assert.match(src, /current === 'columns' \? axesTableHtml\(\)/);
  assert.match(src, /current === 'paths'/);
  assert.doesNotMatch(src, /current === 'ui'/);
  assert.doesNotMatch(src, /current === 'integrations'/);
});

// ── <details> терминала открыт ровно когда пресет свой ──────────────────────
//
// Текстом наличие `<details` не сторожится вовсе: в файле он стоит и в
// комментариях, а такой сторож остался бы зелёным, даже переверни кто-нибудь
// условие `open` или сломай пару terminal.file/terminal.args в generalBodyHtml. Здесь настоящие
// currentPreset/fieldHtml/generalBodyHtml вычитаны из страницы и прогнаны
// через настоящий TerminalPresets — как axesHtml/panelsHtml выше, но ещё и
// с реальным матчером, а не подставным: два вызова matchPreset, разошедшиеся
// местами, дали бы ложное совпадение здесь и остались бы незамеченными при
// подмене.
const TerminalPresets = require('../frontend-src/terminal-presets');
const { PAGES: FORM_PAGES, configToFields, validate, fieldsToPatch } = require('../frontend-src/settings-form');

function generalHtml(overrides, managerTerminalReply = null) {
  const src = ['function platform', 'function linesToArgs', 'function currentPreset']
    .map(name => sourceOf(new RegExp(`\\n {2}${name}\\([^)]*\\) \\{[\\s\\S]*?\\n {2}\\}\\n`), name))
    .join('\n')
    + sourceOf(/\n {2}function fieldHtml\(field\) \{[\s\S]*?\n {2}\}\n/, 'fieldHtml')
    + sourceOf(/\n {2}function generalBodyHtml\(fieldsList\) \{[\s\S]*?\n {2}\}\n/, 'generalBodyHtml');
  const fields = { ...configToFields({}), ...overrides };
  const ctx = {
    esc: s => String(s).replace(/[&<>"]/g, c => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])),
    window: { TerminalPresets },
    fields,
    managerTerminalReply,
  };
  vm.createContext(ctx);
  const generalFields = FORM_PAGES.find(p => p.id === 'general').fields;
  return vm.runInContext(
    `${src}\ngeneralBodyHtml(${JSON.stringify(generalFields)});`, ctx, { filename: 'settings.html' });
}

test('свой путь без совпадения с пресетом открывает <details>', () => {
  // navigator в vm-контексте не задан — platform() отдаёт '', и osOf('') это
  // linux; ни один пресет linux не совпадает с выдуманным путём.
  const html = generalHtml({ 'terminal.file': '/opt/not-a-real-terminal', 'terminal.args': '' });
  assert.match(html, /<details open>/);
});

test('путь и аргументы, совпавшие с пресетом, оставляют <details> свёрнутым', () => {
  const preset = TerminalPresets.presetById('kitty-linux');
  const html = generalHtml({
    'terminal.file': preset.file,
    'terminal.args': preset.args.join('\n'),
  });
  assert.match(html, /<details>/);
  assert.doesNotMatch(html, /<details open>/);
});

// ── Терминал от windows11-manager ────────────────────────────────────────────
//
// На машине с менеджером терминал берётся у него, и пресет остаётся запасным
// (решение владельца 15.11.2026). Выпадашка обязана это сказать: иначе выбор в
// ней выглядел бы проигнорированным.
test('на машине с менеджером настройки называют его терминал, а пресет — запасным', () => {
  const html = generalHtml({}, { name: 'wezterm', file: 'wezterm-gui.exe', args: ['start', '--'] });
  assert.match(html, /Terminal: from windows11-manager \(wezterm\)/);
  assert.match(html, /Terminal preset \(used when windows11-manager is absent\)/);
});

test('без менеджера настройки показывают пресет как прежде', () => {
  const html = generalHtml({});
  assert.doesNotMatch(html, /from windows11-manager/);
  assert.doesNotMatch(html, /used when windows11-manager is absent/);
  assert.match(html, /<label>Terminal preset<\/label>/);
});

// ── Task 6: автосохранение и Save зовут одну persist ─────────────────────────
//
// Save-кнопка больше не единственный путь к записи: каждая правка планирует
// тот же persist() через общий таймер. Текстовый тест ниже сторожит форму —
// что persist существует, что таймер зовут именно его, что дебаунс 400 мс и
// что у кнопки появился отступ; поведенческие тесты после него проверяют, что
// дебаунс и правда общий на всё окно, а не по полю, и что ошибка validate
// глушит запись даже под таймером — тем же кодом, каким она глушит её и под
// ручным Save.

test('autosave и Save зовут одну persist', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'settings.html'), 'utf8');
  assert.match(src, /async function persist\(/);
  assert.match(src, /setTimeout\(\(\) => \{ saveTimer = null; persist\(\); \}, 400\)/);
  assert.match(src, /#save \{[^}]*padding/);
});

/**
 * Настоящий scheduleAutosave, прогнанный на поддельных таймерах.
 *
 * Ни DOM, ни настоящий setTimeout не нужны: у дебаунса есть ровно один
 * контракт — второй вызов подряд отменяет первый таймер, а не заводит второй,
 * — и его целиком видно по паре clearTimeout/setTimeout. Настоящие таймеры
 * заставили бы тест либо спать 400 мс, либо гадать с фиктивным временем;
 * подставные fn-таймеры дают то же самое без ожидания.
 */
function runScheduleAutosaveTwice() {
  const src = sourceOf(/\n {2}let saveTimer = null;\n/, 'saveTimer')
    + sourceOf(/\n {2}function scheduleAutosave\(\) \{[\s\S]*?\n {2}\}\n/, 'scheduleAutosave');
  let persistCalls = 0;
  let nextId = 0;
  const pending = new Map();
  const ctx = {
    persist: () => { persistCalls += 1; },
    setTimeout: (fn, ms) => {
      assert.strictEqual(ms, 400, 'дебаунс обязан быть ровно 400 мс — как в брифе');
      nextId += 1;
      pending.set(nextId, fn);
      return nextId;
    },
    clearTimeout: (id) => { pending.delete(id); },
  };
  vm.createContext(ctx);
  vm.runInContext(`${src}\nscheduleAutosave();\nscheduleAutosave();`, ctx, { filename: 'settings.html' });
  return { pending, fire: () => { for (const fn of pending.values()) fn(); }, persistCalls: () => persistCalls };
}

test('два быстрых события планируют один persist, а не два', () => {
  const run = runScheduleAutosaveTwice();
  assert.strictEqual(run.pending.size, 1,
    'второй вызов обязан отменить первый таймер — общий таймер на всё окно, не по полю');
  run.fire();
  assert.strictEqual(run.persistCalls(), 1, 'persist обязан сработать ровно один раз');
});

// ── Финальное ревью: смена вкладки не роняет ожидающий autosave ─────────────
//
// Раньше клик по вкладке менял `current` и перерисовывал страницу, не трогая
// `saveTimer`. Таймер доживал до клика сам, срабатывал уже на новой вкладке
// и уходил в persistOnce по её ветке — правка General писалась бы как
// `ui.json` вкладки Columns (или наоборот), печатая «saved» про то, чего не
// сохраняла. `flushPendingSave` (и вызов перед сменой `current`) чинят это;
// тем же приёмом, что и у остального файла, настоящий код вычитывается из
// страницы и прогоняется в vm — вторая копия в тесте разошлась бы молча.
function flushSrc() {
  return sourceOf(/\n {2}let saveTimer = null;\n/, 'saveTimer')
    + sourceOf(/\n {2}function scheduleAutosave\(\) \{[\s\S]*?\n {2}\}\n/, 'scheduleAutosave')
    + sourceOf(/\n {2}async function flushPendingSave\(\) \{[\s\S]*?\n {2}\}\n/, 'flushPendingSave');
}

test('flushPendingSave сохраняет правку старой вкладки, пока current ещё не сменился', async () => {
  const src = persistCoreSrc() + flushSrc();
  const calls = [];
  const status = { className: '', textContent: '' };
  const config = { sshHost: 'host' };
  const timers = new Map();
  let nextId = 0;
  const ctx = {
    document: { getElementById: () => status, documentElement: { dataset: {} } },
    window: {},
    invoke: (cmd, args) => {
      calls.push({ cmd, args });
      return Promise.resolve(cmd === 'load_config' ? config : undefined);
    },
    current: 'general',
    validate,
    hotkeyDefaults: {},
    fieldsToPatch,
    configToFields,
    config,
    fields: { ...configToFields(config), sshHost: 'edited-host' },
    dirtyFields: new Set(['sshHost']),
    setTimeout: (fn, ms) => { nextId += 1; timers.set(nextId, fn); return nextId; },
    clearTimeout: (id) => { timers.delete(id); },
  };
  vm.createContext(ctx);
  vm.runInContext(src, ctx, { filename: 'settings.html' });
  // Правка в поле General планирует autosave — тем же вызовом, каким это
  // делает обработчик `input`.
  vm.runInContext('scheduleAutosave();', ctx, { filename: 'settings.html' });
  assert.strictEqual(timers.size, 1, 'дебаунс обязан был запланировать таймер');

  // Клик по другой вкладке случается внутри окна дебаунса — до того, как
  // таймер сам успел бы сработать.
  vm.runInContext('var flushed = flushPendingSave();', ctx, { filename: 'settings.html' });
  await ctx.flushed;

  assert.strictEqual(timers.size, 0,
    'ожидающий таймер обязан быть снят немедленно, а не просто дожить до своего часа');
  const saved = calls.find(c => c.cmd === 'save_config');
  assert.ok(saved, 'правка обязана была дойти до save_config, пока current ещё был general');
  assert.strictEqual(saved.args.patch.sshHost, 'edited-host');
  assert.strictEqual(status.textContent, 'saved');
});

test('flushPendingSave ничего не шлёт, если autosave не был запланирован', async () => {
  const src = persistCoreSrc() + flushSrc();
  const calls = [];
  const ctx = {
    document: { getElementById: () => ({ className: '', textContent: '' }) },
    window: {},
    invoke: (cmd, args) => { calls.push({ cmd, args }); return Promise.resolve(undefined); },
    current: 'general',
    validate,
    hotkeyDefaults: {},
    fieldsToPatch,
    configToFields,
    config: {},
    fields: {},
    dirtyFields: new Set(),
    setTimeout: () => { throw new Error('таймер не должен был понадобиться — нечего сбрасывать'); },
    clearTimeout: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(src, ctx, { filename: 'settings.html' });
  vm.runInContext('var flushed = flushPendingSave();', ctx, { filename: 'settings.html' });
  await ctx.flushed;
  assert.deepStrictEqual(calls, [],
    'клик по вкладке без ожидающей правки не обязан ничего сохранять — иначе каждый клик тихо переписывал бы config.yaml');
});

/** Прогнать настоящий persist() на обычной (yaml) вкладке. */
async function persistGeneralTab({ fields, config }) {
  const src = persistCoreSrc();
  const calls = [];
  const status = { className: '', textContent: '' };
  const ctx = {
    document: { getElementById: () => status, documentElement: { dataset: {} } },
    window: {},
    invoke: (cmd, args) => {
      calls.push({ cmd, args });
      return Promise.resolve(cmd === 'load_config' ? config : undefined);
    },
    current: 'general',
    validate,
    hotkeyDefaults: {},
    fieldsToPatch,
    configToFields,
    config,
    fields,
    dirtyFields: new Set(),
  };
  vm.createContext(ctx);
  vm.runInContext(`${src}\nvar done = persist();`, ctx, { filename: 'settings.html' });
  await ctx.done;
  return { calls, status };
}

test('validate, провалившийся под автосохранением, ничего не пишет', async () => {
  // Спека говорит прямо: «autosave не пишет при ошибке validate». Проверяется
  // это на persist() напрямую — том же коде, что зовёт и таймер, и кнопка, —
  // поэтому одного теста хватает на оба пути.
  const { calls, status } = await persistGeneralTab({ fields: { sshHost: '' }, config: {} });
  assert.ok(!calls.some(c => c.cmd === 'save_config'), 'save_config не должен был позваться');
  assert.strictEqual(status.className, 'bad');
  assert.match(status.textContent, /no source/);
});

// ── нет стартового persist() при загрузке (ревью финальной волны) ───────────
//
// Раньше хвост IIFE после renderTabs()/renderPage() сам решал, нужен ли
// разовый persist() при отсутствующей высоте, — и писал config.yaml (с `.bak`
// и предупреждающей шапкой) без единого действия человека, только за то, что
// он открыл окно посмотреть. Обоснование («пикер и так уже занимает 65%
// экрана») к тому же было фактической ошибкой: `wanted_size` в main.rs при
// отсутствующем ключе берёт встроенный размер, а не долю. Запись 65
// по-прежнему происходит — но только вместе с первым настоящим autosave или
// Save, что и проверяют два теста ниже.
test('загрузка окна не пишет config.yaml сама по себе', () => {
  assert.doesNotMatch(SETTINGS_HTML, /if \(fieldsToPatch\(fields, config\)\.pickerSize\) persist\(\);/,
    'хвост загрузки не должен звать persist() без действия человека');
});

test('первый настоящий persist() всё равно пишет 65 для отсутствующей высоты', async () => {
  // Отсутствующая высота уже показана формой как 65 (configToFields) — так
  // выглядели бы fields сразу после загрузки окна, без единой правки
  // человека. Дальше persist() должен позвать что угодно ещё, лишь бы не при
  // загрузке, — здесь это обычное сохранение вкладки General.
  const config = { sshHost: 'host' };
  const fields = configToFields(config);
  const { calls } = await persistGeneralTab({ fields, config });
  const saved = calls.find(c => c.cmd === 'save_config');
  assert.ok(saved, 'save_config не был позван');
  assert.strictEqual(saved.args.patch.pickerSize.narrow.height, 65);
  assert.strictEqual(saved.args.patch.pickerSize.wide.height, 65);
});

test('повторное сохранение после записи 65 не патчит pickerSize снова', async () => {
  // Ключ в config.yaml уже есть (65, записанные предыдущим сохранением), и
  // подмена в configToFields не срабатывает: baseline и показанное
  // совпадают, patch.pickerSize не появляется — свойство то же, что раньше
  // сторожил тест на стартовом хвосте, только на настоящем сохранении, а не
  // на загрузке.
  const config = {
    sshHost: 'host',
    pickerSize: { narrow: { width: 0, height: 65 }, wide: { width: 0, height: 65 } },
  };
  const fields = configToFields(config);
  const { calls } = await persistGeneralTab({ fields, config });
  const saved = calls.find(c => c.cmd === 'save_config');
  assert.ok(saved, 'save_config всё равно вызывается — сохранение идёт, просто пустым патчем');
  assert.ok(!('pickerSize' in saved.args.patch),
    'pickerSize не должен был снова попасть в патч — высота уже записана');
});

// ── Ревью Task 8: отказ поля пикселей виден, стёртое не воскресает ──────────
//
// `setCustomValidity` сама по себе ничего не показывает без `reportValidity`
// или отправки формы — а тут нет ни того, ни другого. Отказ поэтому обязан
// быть виден через `#status`, ту же строку, которой отвечает `validate()`
// при сохранении. Проверяется настоящая проводка `[data-size]`/`[data-px]`
// из renderPage() — вычитана и прогнана в vm, как и остальные куски этого
// файла: вторая копия в тесте разошлась бы с настоящей молча.
function sizeWiringSrc() {
  const found = SETTINGS_HTML.match(
    /(\n {4}\/\/ Радиокнопки размера и поле пикселей рядом[\s\S]*?\n {4}\})\n {4}document\.getElementById\('save'\)/,
  );
  assert.ok(found, 'проводка [data-size]/[data-px] не найдена в settings.html — тест сторожит не то');
  return found[1];
}

/** Фиктивная строка размера: радиокнопки и поле пикселей внутри общего .field. */
function fakeSizeRow(id, radioValues, pxValue) {
  const radios = radioValues.map(v => ({
    dataset: { size: id },
    value: String(v),
    checked: false,
    listeners: {},
    addEventListener(type, fn) { this.listeners[type] = fn; },
  }));
  const px = {
    dataset: { px: id },
    value: pxValue || '',
    validity: '',
    listeners: {},
    setCustomValidity(msg) { this.validity = msg; },
    addEventListener(type, fn) { this.listeners[type] = fn; },
  };
  const container = {
    querySelectorAll: (sel) => (sel === 'input[type=radio]' ? radios : []),
    querySelector: (sel) => (sel === '[data-px]' ? px : null),
  };
  for (const r of radios) r.closest = () => container;
  px.closest = () => container;
  return { radios, px };
}

/** Прогнать настоящую проводку [data-size]/[data-px] на одной фиктивной строке. */
function runSizeWiring({ id, radioValues, pxValue, fields, dirtyFields }) {
  const row = fakeSizeRow(id, radioValues, pxValue);
  const status = { className: '', textContent: '' };
  const calls = { scheduleAutosave: 0 };
  const ctx = {
    page: {
      querySelectorAll: (sel) => (sel === '[data-size]' ? row.radios : sel === '[data-px]' ? [row.px] : []),
    },
    document: { getElementById: (elId) => (elId === 'status' ? status : null) },
    fields,
    dirtyFields,
    scheduleAutosave: () => { calls.scheduleAutosave += 1; },
  };
  vm.createContext(ctx);
  vm.runInContext(sizeWiringSrc(), ctx, { filename: 'settings.html' });
  return { row, status, calls };
}

test('пиксели 1–100 не пишутся и подсвечиваются статусной строкой', () => {
  const fields = { 'pickerSize.narrow.width': 0 };
  const dirtyFields = new Set();
  const { row, status, calls } = runSizeWiring({
    id: 'pickerSize.narrow.width', radioValues: [0, 50, 65, 80, 95, 100], fields, dirtyFields,
  });
  row.px.value = '50';
  row.px.listeners.input();
  assert.strictEqual(fields['pickerSize.narrow.width'], 0, 'значение не должно было записаться');
  assert.strictEqual(dirtyFields.has('pickerSize.narrow.width'), false);
  assert.strictEqual(status.className, 'bad');
  assert.strictEqual(status.textContent, 'must be at least 101 px');
  assert.strictEqual(calls.scheduleAutosave, 0, 'автосохранение не должно было планироваться на отказ');
});

test('пиксели ≥ 101 пишутся и снимают отказ', () => {
  const fields = { 'pickerSize.narrow.width': 0 };
  const dirtyFields = new Set();
  const { row, status, calls } = runSizeWiring({
    id: 'pickerSize.narrow.width', radioValues: [0, 50, 65, 80, 95, 100], fields, dirtyFields,
  });
  row.px.value = '50';
  row.px.listeners.input();
  row.px.value = '1400';
  row.px.listeners.input();
  assert.strictEqual(fields['pickerSize.narrow.width'], 1400);
  assert.ok(dirtyFields.has('pickerSize.narrow.width'));
  assert.strictEqual(status.className, '');
  assert.strictEqual(status.textContent, '');
  assert.strictEqual(calls.scheduleAutosave, 1, 'автосохранение обязано было запланироваться ровно на удачную правку');
  assert.ok(row.radios.every(r => r.checked === false), 'радиокнопки обязаны остаться пустыми у пикселей');
});

test('стёртое поле пикселей падает на Default, а не воскресает при сохранении', () => {
  // До фикса стёртое поле оставляло fields[id] прежним пиксельным числом —
  // человек стирал значение и видел его вернувшимся на следующем сохранении.
  const fields = { 'pickerSize.narrow.width': 1400 };
  const dirtyFields = new Set();
  const { row } = runSizeWiring({
    id: 'pickerSize.narrow.width', radioValues: [0, 50, 65, 80, 95, 100], pxValue: '1400', fields, dirtyFields,
  });
  row.px.value = '';
  row.px.listeners.input();
  assert.strictEqual(fields['pickerSize.narrow.width'], 0,
    'стёртое поле обязано стать Default, а не остаться прежним числом');
  assert.ok(dirtyFields.has('pickerSize.narrow.width'));
  const zero = row.radios.find(r => r.value === '0');
  assert.strictEqual(zero.checked, true, 'радиокнопка Default обязана закраситься при очистке поля');
});

test('радиокнопка снимает отказ поля пикселей рядом', () => {
  const fields = { 'pickerSize.narrow.width': 0 };
  const dirtyFields = new Set();
  const { row, status } = runSizeWiring({
    id: 'pickerSize.narrow.width', radioValues: [0, 50, 65, 80, 95, 100], fields, dirtyFields,
  });
  row.px.value = '50';
  row.px.listeners.input();
  assert.strictEqual(status.className, 'bad');
  row.radios.find(r => r.value === '80').listeners.change();
  assert.strictEqual(fields['pickerSize.narrow.width'], 80);
  assert.strictEqual(status.className, '', 'выбор радиокнопки обязан снять отказ поля пикселей рядом');
  assert.strictEqual(row.px.value, '');
});

// ── Ревью: реентерабельность persist() под автосохранением ──────────────────
//
// 400 мс дебаунса — это окно, в которое ручной клик почти никогда не попадал,
// а автосохранение попадает систематически: человек может продолжать
// печатать, пока предыдущий persist() ещё не долетел до диска (invoke —
// это IPC, не мгновенная операция). Без защиты это бьёт по двум свойствам
// сразу — второй persist() шлёт свой invoke параллельно с первым, и
// `fields = configToFields(config)` / `ui = fresh` в конце первого стирают
// то, что успело залететь на живой fields/ui, пока шёл обмен с диском.
//
// Ниже — не текстовые сторожа, а прогон настоящих persist()/persistOnce() с
// управляемым (deferred) invoke: тест сам решает, когда «диск» ответит, и
// успевает вмешаться в live fields/ui между вызовом и ответом — ровно та
// гонка, которую иначе пришлось бы ловить настоящими 400 мс ожидания или не
// поймать вовсе.

/** Обещание, которое разрешает вызывающий, а не таймер или другой промис. */
function deferred() {
  let resolve;
  const promise = new Promise((res) => { resolve = res; });
  return { promise, resolve };
}

/** Слияние патча в фиктивный диск — тем же приёмом, каким merge_patch делает это в Rust, но проще: полей с точкой в этих тестах нет. */
function mergePatch(target, patch) {
  for (const [key, value] of Object.entries(patch)) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      target[key] = mergePatch({ ...(target[key] || {}) }, value);
    } else {
      target[key] = value;
    }
  }
  return target;
}

test('persist(): правка, залетевшая во время записи конфига, не пропадает и не шлётся вторым save_config параллельно', async () => {
  const src = persistCoreSrc();
  const calls = [];
  const status = { className: '', textContent: '' };
  let diskConfig = {};
  const gate = deferred();
  let inFlight = 0;
  let maxInFlight = 0;

  const ctx = {
    document: { getElementById: () => status, documentElement: { dataset: {} } },
    window: {},
    invoke: (cmd, args) => {
      calls.push({ cmd, args });
      if (cmd === 'save_config') {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        return gate.promise.then(() => {
          inFlight -= 1;
          diskConfig = mergePatch({ ...diskConfig }, args.patch);
          return {};
        });
      }
      if (cmd === 'load_config') return Promise.resolve({ ...diskConfig });
      return Promise.resolve(undefined);
    },
    current: 'general',
    validate,
    hotkeyDefaults: {},
    fieldsToPatch,
    configToFields,
    config: diskConfig,
    fields: { sshHost: 'first-host' },
    dirtyFields: new Set(),
  };
  vm.createContext(ctx);
  // Первый persist() доходит ровно до await invoke('save_config', …) и там
  // виснет на gate — синхронный хвост до первого await уже отработал к
  // моменту, когда runInContext вернёт управление.
  vm.runInContext(`${src}\nvar first = persist();`, ctx, { filename: 'settings.html' });
  assert.strictEqual(ctx.dirtyFields.size, 0, 'снимок «что шлём» обязан очистить dirtyFields до await');

  // Человек продолжает печатать, пока первая запись всё ещё в пути.
  ctx.fields.sshHost = 'second-host';
  ctx.dirtyFields.add('sshHost');

  // Дебаунс тем временем тоже стучится — второй persist(), пока первый ещё
  // не долетел.
  vm.runInContext('var second = persist();', ctx, { filename: 'settings.html' });

  gate.resolve();
  await ctx.first;
  await ctx.second;

  assert.strictEqual(maxInFlight, 1, 'save_config не должен был идти параллельно с самим собой');
  const saveConfigCalls = calls.filter(c => c.cmd === 'save_config');
  assert.ok(saveConfigCalls.length >= 2, 'правка, залетевшая во время записи, обязана дойти отдельной записью');
  assert.strictEqual(diskConfig.sshHost, 'second-host', 'правка обязана долететь до диска, а не потеряться');
  assert.strictEqual(ctx.fields.sshHost, 'second-host', 'in-memory fields не должны откатиться на старое значение');
});

/**
 * Дать очереди микрозадач полностью опустеть.
 *
 * `await invoke('load_ui')` в persistOnce виснет на своём собственном gate,
 * а её продолжение (overlayDirtyToggles + dirtyAxes.clear(), тоже
 * синхронные) должно успеть отработать ДО того, как тест вмешается в live
 * ui/dirtyAxes — иначе правка ниже случайно уедет в тот же, первый, а не во
 * второй прогон, и тест перестанет отличать «поймали» от «повезло». Тиков
 * await у одного `await` может быть больше одного, а setImmediate в Node
 * гарантированно откладывается до полного опустошения микроочереди.
 */
function flushMicrotasks() {
  return new Promise((resolve) => { setImmediate(resolve); });
}

test('persist(): правка ui.toggles, залетевшая во время await save_ui, всё равно доходит до диска', async () => {
  const defaultsSrc = sourceOf(/\n {2}const UI_DEFAULTS = \{[\s\S]*?\n {2}\};\n/, 'UI_DEFAULTS');
  const src = `${defaultsSrc}\n${persistCoreSrc()}`;
  const calls = [];
  const status = { className: '', textContent: '' };
  let diskUi = defaults();
  const loadGate = deferred();
  const saveGate = deferred();
  let inFlight = 0;
  let maxInFlight = 0;
  const snapshot = defaults();

  const ctx = {
    document: { getElementById: () => status, documentElement: { dataset: {} } },
    window: { UiState },
    invoke: (cmd, args) => {
      calls.push({ cmd, args });
      if (cmd === 'load_ui') return loadGate.promise.then(() => diskUi);
      if (cmd === 'save_ui') {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        return saveGate.promise.then(() => {
          inFlight -= 1;
          diskUi = args.ui;
          return undefined;
        });
      }
      return Promise.resolve(undefined);
    },
    current: 'columns',
    ui: snapshot,
    dirtyAxes: new Map(),
    renderPage: () => {},
  };
  vm.createContext(ctx);
  // Первый persist() виснет на await invoke('load_ui', …) — своём gate.
  vm.runInContext(`${src}\nvar first = persist();`, ctx, { filename: 'settings.html' });

  // Пускаем load_ui и ждём, пока persistOnce дойдёт до своего собственного
  // await invoke('save_ui', …) — overlayDirtyToggles и dirtyAxes.clear() для
  // этого прогона к этому моменту уже отработали, оба синхронные.
  loadGate.resolve();
  await flushMicrotasks();
  assert.strictEqual(ctx.dirtyAxes.size, 0, 'снимок «что шлём» обязан очистить dirtyAxes до await save_ui');

  // Человек щёлкает галку showId, пока первая запись ещё в пути к диску.
  ctx.ui.toggles.showId = { ...ctx.ui.toggles.showId, list: true };
  ctx.dirtyAxes.set('showId', new Set(['list']));

  // И следом дебаунс подгоняет второй persist().
  vm.runInContext('var second = persist();', ctx, { filename: 'settings.html' });

  saveGate.resolve();
  await ctx.first;
  await ctx.second;

  assert.strictEqual(maxInFlight, 1, 'save_ui не должен был идти параллельно с самим собой');
  const saveUiCalls = calls.filter(c => c.cmd === 'save_ui');
  assert.ok(saveUiCalls.length >= 2, 'правка, залетевшая во время записи, обязана дойти отдельной записью');
  assert.strictEqual(diskUi.toggles.showId.list, true, 'правка обязана долететь до диска, а не потеряться');
  assert.strictEqual(ctx.ui.toggles.showId.list, true, 'in-memory ui не должен откатиться на старое значение');
});

test('opacity рисуется range с шагом 0.1 и текущим значением', () => {
  const { PAGES } = require('../frontend-src/settings-form');
  const field = PAGES.find(page => page.id === 'stale').fields
    .find(item => item.id === 'stale.opacity');
  const src = sourceOf(/\n {2}function fieldHtml\(field\) \{[\s\S]*?\n {2}\}\n/, 'fieldHtml');
  const ctx = {
    fields: { 'stale.opacity': 0.5 },
    esc: value => String(value),
    window: {},
  };
  vm.createContext(ctx);
  const html = vm.runInContext(`${src}\nfieldHtml(${JSON.stringify(field)});`, ctx,
    { filename: 'settings.html' });

  assert.match(html, /type="range"/);
  assert.match(html, /min="0\.1"/);
  assert.match(html, /max="1"/);
  assert.match(html, /step="0\.1"/);
  assert.match(html, /Current: 0\.5/);
});

test('подпись opacity обновляется сразу при движении range', () => {
  const src = sourceOf(
    /\n {2}function updateRangeCurrent\(input\) \{[\s\S]*?\n {2}\}\n/,
    'updateRangeCurrent',
  );
  const output = { textContent: 'Current: 0.5' };
  const input = {
    type: 'range',
    value: '0.7',
    parentElement: { querySelector: () => output },
  };
  const ctx = { input, output };
  vm.createContext(ctx);
  vm.runInContext(`${src}\nupdateRangeCurrent(input);`, ctx, { filename: 'settings.html' });
  assert.strictEqual(output.textContent, 'Current: 0.7');
});

// ── Ревью Task 3: умолчание dim stale не расходится с пикером ───────────────
//
// UI_DEFAULTS.toggles.dimStale.list в объявлении — заглушка true, только
// чтобы ключ существовал (см. комментарий рядом с ним). Настоящее значение
// пишет отдельная строка после загрузки config, тем же приёмом, что
// toggleDefaults() в sessions.html. Тест выше (`defaults()`/`allToggles()`)
// её не видит вовсе — он вычитывает только литерал UI_DEFAULTS, а не хвост
// загрузки окна, — и обе прежних правки (заведение галки и добавление её в
// settings.html) прошли бы мимо него молча: сторожа парности ключей
// (row-contract.test.js) сверяют только Object.keys, не значения умолчаний.
//
// Вычитывается настоящая строка присваивания, а не переписанная в тесте
// копия правила: разошедшийся литерал (например, снова true) обязан уронить
// именно этот тест.
function dimStaleDefaultFromConfig(configStale) {
  const uiDefaultsSrc = sourceOf(/\n {2}const UI_DEFAULTS = \{[\s\S]*?\n {2}\};\n/, 'UI_DEFAULTS');
  const fixSrc = sourceOf(
    /\n {2}UI_DEFAULTS\.toggles\.dimStale\.list = [^\n]*;\n/,
    'вывод умолчания dimStale из config.stale.enabled',
  );
  const ctx = { config: { stale: configStale } };
  vm.createContext(ctx);
  vm.runInContext(`${uiDefaultsSrc}\n${fixSrc}\nvar out = UI_DEFAULTS.toggles.dimStale.list;`,
    ctx, { filename: 'settings.html' });
  return ctx.out;
}

test('умолчание dim stale в окне настроек берётся из config.stale.enabled, а не из литерала', () => {
  assert.strictEqual(dimStaleDefaultFromConfig({ enabled: false }), false,
    'на выключенном stale.enabled галка не должна показываться нажатой');
  assert.strictEqual(dimStaleDefaultFromConfig({ enabled: true }), true,
    'на включённом stale.enabled умолчание обязано включиться следом');
  assert.strictEqual(dimStaleDefaultFromConfig(undefined), false,
    'у свежей установки (config без секции stale) умолчание — false, как в config-shape.js');
});

// ── Отчёт о не вставших хоткеях ────────────────────────────────────────────
//
// Ключи, по которым окно спрашивает результат регистрации, называет Rust
// (`save_config` в `src-tauri/src/main.rs`), а ходит по ним `HOTKEY_REPORTS` в
// settings.html. Разойдись они — `result['tileHotkeyRegistered']` стало бы
// `undefined`, проверка на `=== false` не сработала бы, и окно печатало бы
// «saved» про клавишу, которая не встала. Молча: ни ошибки, ни следа.
//
// Случай не выдуманный. Комбинацию плитки пикер отбирает у оконного трекера,
// и «занята» на ней значит «трекер ещё не выкачен» — то есть отказ здесь
// ожидаем, а не экзотика.
const MAIN_RS = fs.readFileSync(
  path.join(__dirname, '..', 'src-tauri', 'src', 'main.rs'),
  'utf8',
);

test('окно спрашивает про хоткеи теми же ключами, какими отвечает Rust', () => {
  const reports = sourceOf(/\n {2}const HOTKEY_REPORTS = \[[\s\S]*?\n {2}\];\n/, 'HOTKEY_REPORTS');
  const asked = [...reports.matchAll(/\[\s*'[^']*'\s*,\s*'([^']+)'\s*\]/g)].map(m => m[1]);
  assert.ok(asked.length, 'в HOTKEY_REPORTS не разобрано ни одной записи');

  // Ответ save_config: пары `"<key>Registered"` / `"<key>Accelerator"`.
  const payload = MAIN_RS.match(/fn save_config\([\s\S]*?Ok\(serde_json::json!\(\{([\s\S]*?)\}\)\)/);
  assert.ok(payload, 'тело ответа save_config не найдено в main.rs');
  const answered = [...payload[1].matchAll(/"(\w+)Registered":/g)].map(m => m[1]);

  assert.deepStrictEqual(
    asked.slice().sort(),
    answered.slice().sort(),
    'окно и Rust разошлись в именах хоткеев — отказ регистрации промолчал бы',
  );

  // Акселератор спрашивается тем же именем: без него подпись сказала бы
  // «did not take undefined».
  for (const key of asked) {
    assert.ok(
      payload[1].includes(`"${key}Accelerator":`),
      `${key}: Rust не отдаёт комбинацию — в подписи об отказе её нечем назвать`,
    );
  }
});

test('клавиша плитки, отданная группе, названа так, а не «занята другим приложением»', async () => {
  // Совпали tileHotkey и groupTileHotkey — клавишу забрала группа. Сказать
  // «held by the system or another application» значило бы отправить человека
  // искать чужую программу, которой нет.
  const src = persistCoreSrc();
  const status = { className: '', textContent: '' };
  const ctx = {
    document: { getElementById: () => status, documentElement: { dataset: {} } },
    window: {},
    invoke: async (cmd) => (cmd === 'save_config'
      ? { hotkeyRegistered: true, projectsHotkeyRegistered: true,
          tileHotkeyRegistered: false, tileHotkeyAccelerator: 'Control+Super+F10',
          tileHotkeyTakenByGroup: true,
          groupTileHotkeyRegistered: true, groupTileHotkeyAccelerator: 'Control+Super+F10' }
      : {}),
    current: 'general',
    fields: { sshHost: 'host' },
    config: { sshHost: 'host' },
    dirtyFields: new Set(),
    validate: () => [],
    hotkeyDefaults: {},
    fieldsToPatch: () => ({}),
    configToFields: () => ({ sshHost: 'host' }),
    setTimeout, clearTimeout, console,
  };
  vm.createContext(ctx);
  await vm.runInContext(`${src}\npersist()`, ctx, { filename: 'settings.html' });
  assert.strictEqual(status.className, 'bad');
  assert.match(status.textContent, /tile hotkey Control\+Super\+F10 is taken by the group layout hotkey/);
  assert.doesNotMatch(status.textContent, /another application/);
  // Имя поля то же, каким отвечает Rust: разойдись они, подпись молча
  // вернулась бы к «другому приложению».
  assert.match(MAIN_RS, /"tileHotkeyTakenByGroup":/);
});

test('не вставший хоткей плитки виден человеком, а не только в журнале', async () => {
  const src = persistCoreSrc();
  const status = { className: '', textContent: '' };
  const ctx = {
    document: { getElementById: () => status, documentElement: { dataset: {} } },
    window: {},
    invoke: async (cmd) => (cmd === 'save_config'
      ? { hotkeyRegistered: true, projectsHotkeyRegistered: true,
          tileHotkeyRegistered: false, tileHotkeyAccelerator: 'Ctrl+Win+F10' }
      : {}),
    current: 'general',
    fields: { sshHost: 'host' },
    config: { sshHost: 'host' },
    dirtyFields: new Set(),
    validate: () => [],
    hotkeyDefaults: {},
    fieldsToPatch: () => ({}),
    configToFields: () => ({ sshHost: 'host' }),
    setTimeout, clearTimeout, console,
  };
  vm.createContext(ctx);
  await vm.runInContext(`${src}\npersist()`, ctx, { filename: 'settings.html' });
  assert.strictEqual(status.className, 'bad');
  assert.match(status.textContent, /tile hotkey Ctrl\+Win\+F10 did not take/);
});

test('галка hide dimmed windows в таблице настроек — только на Windows', () => {
  // Там же, где её рисует статуслайн пикера: на маке и в Linux панели задач
  // нет, и строка таблицы правила бы ось, которая ничего не делает.
  const row = html => html.split('<tr>').find(chunk => chunk.includes('data-key="hideDimmedWindows"'));
  const win = row(axesHtml('Win32'));
  assert.ok(win, 'на Windows строки hide dimmed windows нет');
  assert.match(win, /title="[^"]*taskbar[^"]*"/, 'у hide dimmed windows нет подсказки про панель задач');
  assert.ok(win.includes('data-axis="statusline"'), 'у hide dimmed windows нет оси statusline');
  for (const os of ['MacIntel', 'Linux x86_64']) {
    assert.strictEqual(row(axesHtml(os)), undefined, `на ${os} строка hide dimmed windows показана`);
  }
});

test('hide dimmed windows не попадает в Recommended и не фильтр', () => {
  // Не колонка: щёлкнутый заголовок Recommended не должен прятать кнопки на
  // панели задач заодно с колонками. И не фильтр — состав списка не меняет.
  const html = axesHtml();
  const recommended = html.split('<label>Other</label>')[0];
  const filters = html.split('<label>Filters</label>')[1];
  assert.ok(!recommended.includes('data-key="hideDimmedWindows"'), 'hide dimmed windows среди Recommended');
  assert.ok(!filters.includes('data-key="hideDimmedWindows"'), 'hide dimmed windows среди фильтров');
});

test('строка Replace гаснет при любой правке хоткея', () => {
  // Иначе оставшийся Replace позже выключил бы поле, которое комбинацию уже
  // не держит.
  const src = sourceOf(/\n {2}function setHotkey\(id, combo\) \{[\s\S]*?\n {2}\}\n/, 'setHotkey');
  assert.match(src, /\.hotkey-confirm/);
  assert.match(src, /hidden = true/);
});

// ── колонка answer и строка autopilot на вкладке Columns ─────────────────
const rowOf = (html, key) => html.split('<tr>').find(row => row.includes(`data-key="${key}"`));

test('колонка answer — галка только у ключей с этой осью, у прочих пустая ячейка', () => {
  const html = axesHtml();
  for (const key of ['showId', 'showContext', 'showCache', 'showPrompts', 'showAge']) {
    assert.match(rowOf(html, key), /data-axis="answer"/, key);
  }
  assert.ok(!rowOf(html, 'showCost').includes('data-axis="answer"'));
  assert.match(rowOf(html, 'showCost'), /<td><\/td><\/tr>/);
  assert.match(html, /title="Show this in the Answer header">answer<\/th>/);
});

test('строка autopilot: list — выбор из четырёх, statusline пусто, answer галкой', () => {
  const row = axesHtml().split('<tr>').find(r => r.includes('data-field="autopilotMark"'));
  assert.ok(row, 'строки autopilot нет');
  assert.strictEqual(row.match(/<option /g).length, 4);
  assert.match(row, /<\/select><\/td><td><\/td><td><input type="checkbox" data-axis="answer" data-key="showAutopilot" checked/);
});

test('autopilotMark — поле вкладки Columns, с Window popup ушло', () => {
  const { PAGES } = require('../frontend-src/settings-form');
  const ids = id => PAGES.find(p => p.id === id).fields.map(f => f.id);
  assert.ok(ids('columns').includes('autopilotMark'));
  assert.ok(!ids('window').includes('autopilotMark'));
});

test('сохранение вкладки Columns: autopilotMark — в config.yaml, оси — в ui.json', async () => {
  const calls = [];
  const status = { className: '', textContent: '' };
  const { PAGES, configToFields, fieldsToPatch, validate } = require('../frontend-src/settings-form');
  let config = { autopilotMark: 'always' };
  const fields = { ...configToFields(config), autopilotMark: 'never' };
  const snapshot = defaults();
  snapshot.toggles.showAge = { ...snapshot.toggles.showAge, answer: false };
  const ctx = {
    window: { UiState }, PAGES, configToFields, fieldsToPatch, validate, hotkeyDefaults: {},
    document: { getElementById: () => status, documentElement: { dataset: {} } },
    invoke: (cmd, args) => {
      calls.push({ cmd, args });
      if (cmd === 'load_config') return Promise.resolve({ ...config, ...args?.patch });
      return Promise.resolve(cmd === 'load_ui' ? {} : {});
    },
    current: 'columns', ui: snapshot, config, fields,
    dirtyAxes: new Map([['showAge', new Set(['answer'])]]),
    dirtyFields: new Set(['autopilotMark']),
    renderPage: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(`${sourceOf(/\n {2}const UI_DEFAULTS = \{[\s\S]*?\n {2}\};\n/, 'UI_DEFAULTS')}
    ${persistCoreSrc()}\nvar done = persist();`, ctx, { filename: 'settings.html' });
  await ctx.done;
  const ui = calls.find(c => c.cmd === 'save_ui').args.ui;
  assert.strictEqual(ui.toggles.showAge.answer, false);
  assert.strictEqual(calls.find(c => c.cmd === 'save_config').args.patch.autopilotMark, 'never');
  assert.strictEqual(status.textContent, 'saved');
});

test('колонки letters и last letter: list и answer включены, statusline нет; на маке строк нет', () => {
  const html = axesHtml();
  for (const key of ['showLetters', 'showLastLetter']) {
    const row = rowOf(html, key);
    assert.match(row, /data-axis="list" data-key="\w+" checked/, key);
    assert.match(row, /data-axis="answer" data-key="\w+" checked/, key);
    assert.doesNotMatch(row, /data-axis="statusline" data-key="\w+" checked/, key);
    assert.ok(!axesHtml('MacIntel').includes(`data-key="${key}"`), `${key} на маке`);
  }
});

test('колонка steps после last letter: list и answer включены, statusline нет, на маке тоже', () => {
  for (const platform of [undefined, 'MacIntel']) {
    const html = axesHtml(platform);
    assert.ok(html.indexOf('data-key="showSteps"') > 0, 'строка есть');
    const row = rowOf(html, 'showSteps');
    assert.match(row, /data-axis="list" data-key="\w+" checked/);
    assert.match(row, /data-axis="answer" data-key="\w+" checked/);
    assert.doesNotMatch(row, /data-axis="statusline" data-key="\w+" checked/);
  }
});

test('колонка step text после steps: list и answer включены, statusline выключена', () => {
  for (const platform of [undefined, 'MacIntel']) {
    const html = axesHtml(platform);
    assert.ok(html.indexOf('data-key="showStepText"') > html.indexOf('data-key="showSteps"'), 'строка после steps');
    const row = rowOf(html, 'showStepText');
    assert.match(row, />step text</);
    assert.match(row, /data-axis="list" data-key="\w+" checked/);
    assert.match(row, /data-axis="answer" data-key="\w+" checked/);
    assert.doesNotMatch(row, /data-axis="statusline" data-key="\w+" checked/);
  }
});

test('срок переписки — числовое поле вкладки Columns после autopilotMark', () => {
  const { PAGES } = require('../frontend-src/settings-form');
  const fields = PAGES.find(p => p.id === 'columns').fields;
  assert.strictEqual(fields[0].id, 'autopilotMark', 'строку autopilot берут из fields[0]');
  assert.deepStrictEqual(
    [fields[1].id, fields[1].label, fields[1].type, fields[1].default],
    ['letters.keepMinutes', 'Show letters in the list for, minutes', 'number', 60]);
  assert.match(SETTINGS_HTML, /current === 'columns' \? axesTableHtml\(\) \+ lettersFieldHtml\(\)/);
});

test('autopilotMarkFor — третье поле Columns, рисуется под таблицей на всех системах', () => {
  const { PAGES } = require('../frontend-src/settings-form');
  assert.strictEqual(PAGES.find(p => p.id === 'columns').fields[2].id, 'autopilotMarkFor');
  assert.match(SETTINGS_HTML,
    /axesTableHtml\(\) \+ lettersFieldHtml\(\)\s*\+ def\.fields\.slice\(2\)\.map\(fieldHtml\)\.join\(''\)/);
});

test('сохранение вкладки Columns: один autopilotMarkFor уходит в config.yaml', async () => {
  const patches = [];
  const status = { className: '', textContent: '' };
  const { PAGES, configToFields, fieldsToPatch, validate } = require('../frontend-src/settings-form');
  const config = { sshHost: 'box' };
  const ctx = {
    window: { UiState }, PAGES, configToFields, fieldsToPatch, validate, hotkeyDefaults: {},
    document: { getElementById: () => status, documentElement: { dataset: {} } },
    invoke: (cmd, args) => {
      if (cmd === 'save_config') patches.push(args.patch);
      return Promise.resolve(cmd === 'load_config' ? config : {});
    },
    current: 'columns', ui: defaults(), config,
    fields: { ...configToFields(config), autopilotMarkFor: 'manual' },
    dirtyAxes: new Map(), dirtyFields: new Set(['autopilotMarkFor']), renderPage: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(`${sourceOf(/\n {2}const UI_DEFAULTS = \{[\s\S]*?\n {2}\};\n/, 'UI_DEFAULTS')}
    ${persistCoreSrc()}`, ctx, { filename: 'settings.html' });
  await vm.runInContext('persist()', ctx);
  assert.strictEqual(patches.length, 1);
  assert.strictEqual(patches[0].autopilotMarkFor, 'manual');
});

test('stepStrip — четвёртое поле Columns, рисуется под таблицей', () => {
  const { PAGES } = require('../frontend-src/settings-form');
  assert.strictEqual(PAGES.find(p => p.id === 'columns').fields[3].id, 'stepStrip');
  assert.match(SETTINGS_HTML,
    /axesTableHtml\(\) \+ lettersFieldHtml\(\)\s*\+ def\.fields\.slice\(2\)\.map\(fieldHtml\)\.join\(''\)/);
});

test('пороги prompts — пятое–седьмое поля Columns, рисуются после stepStrip', () => {
  const { PAGES } = require('../frontend-src/settings-form');
  const colFields = PAGES.find(p => p.id === 'columns').fields;
  assert.deepStrictEqual(
    colFields.slice(4).map(f => f.id),
    ['prompts.showFrom', 'prompts.warn', 'prompts.hot'],
  );
  assert.match(SETTINGS_HTML,
    /axesTableHtml\(\) \+ lettersFieldHtml\(\)\s*\+ def\.fields\.slice\(2\)\.map\(fieldHtml\)\.join\(''\)/);
});

test('сохранение вкладки Columns: один prompts.showFrom уходит в config.yaml', async () => {
  const patches = [];
  const status = { className: '', textContent: '' };
  const { PAGES, configToFields, fieldsToPatch, validate } = require('../frontend-src/settings-form');
  const config = { sshHost: 'box' };
  const ctx = {
    window: { UiState }, PAGES, configToFields, fieldsToPatch, validate, hotkeyDefaults: {},
    document: { getElementById: () => status, documentElement: { dataset: {} } },
    invoke: (cmd, args) => {
      if (cmd === 'save_config') patches.push(args.patch);
      return Promise.resolve(cmd === 'load_config' ? config : {});
    },
    current: 'columns', ui: defaults(), config,
    fields: { ...configToFields(config), 'prompts.showFrom': '15' },
    dirtyAxes: new Map(), dirtyFields: new Set(['prompts.showFrom']), renderPage: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(`${sourceOf(/\n {2}const UI_DEFAULTS = \{[\s\S]*?\n {2}\};\n/, 'UI_DEFAULTS')}
    ${persistCoreSrc()}`, ctx, { filename: 'settings.html' });
  await vm.runInContext('persist()', ctx);
  assert.strictEqual(patches.length, 1);
  assert.deepStrictEqual(patches[0].prompts, { showFrom: 15 });
});

test('сохранение вкладки Columns: один stepStrip уходит в config.yaml', async () => {
  const patches = [];
  const status = { className: '', textContent: '' };
  const { PAGES, configToFields, fieldsToPatch, validate } = require('../frontend-src/settings-form');
  const config = { sshHost: 'box' };
  const ctx = {
    window: { UiState }, PAGES, configToFields, fieldsToPatch, validate, hotkeyDefaults: {},
    document: { getElementById: () => status, documentElement: { dataset: {} } },
    invoke: (cmd, args) => {
      if (cmd === 'save_config') patches.push(args.patch);
      return Promise.resolve(cmd === 'load_config' ? config : {});
    },
    current: 'columns', ui: defaults(), config,
    fields: { ...configToFields(config), stepStrip: 'line' },
    dirtyAxes: new Map(), dirtyFields: new Set(['stepStrip']), renderPage: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(`${sourceOf(/\n {2}const UI_DEFAULTS = \{[\s\S]*?\n {2}\};\n/, 'UI_DEFAULTS')}
    ${persistCoreSrc()}`, ctx, { filename: 'settings.html' });
  await vm.runInContext('persist()', ctx);
  assert.strictEqual(patches.length, 1);
  assert.strictEqual(patches[0].stepStrip, 'line');
});

test('сохранение вкладки Columns: изменённый срок переписки уходит в config.yaml', async () => {
  const patches = [];
  const status = { className: '', textContent: '' };
  const { PAGES, configToFields, fieldsToPatch, validate } = require('../frontend-src/settings-form');
  const config = { sshHost: 'box' };
  const ctx = {
    window: { UiState }, PAGES, configToFields, fieldsToPatch, validate, hotkeyDefaults: {},
    document: { getElementById: () => status, documentElement: { dataset: {} } },
    invoke: (cmd, args) => {
      if (cmd === 'save_config') patches.push(args.patch);
      return Promise.resolve(cmd === 'load_config' ? config : {});
    },
    // Значение поля — строка, как у любого `<input type="number">`.
    current: 'columns', ui: defaults(), config,
    fields: { ...configToFields(config), 'letters.keepMinutes': '15' },
    dirtyAxes: new Map(), dirtyFields: new Set(['letters.keepMinutes']), renderPage: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(`${sourceOf(/\n {2}const UI_DEFAULTS = \{[\s\S]*?\n {2}\};\n/, 'UI_DEFAULTS')}
    ${persistCoreSrc()}`, ctx, { filename: 'settings.html' });
  await vm.runInContext('persist()', ctx);
  assert.strictEqual(patches.length, 1);
  assert.strictEqual(patches[0].letters.keepMinutes, 15);
});

test('заголовок Recommended по-прежнему правит только list', () => {
  const { applyRecommendedToggle } = recommendedLogic();
  const before = allToggles();
  const next = applyRecommendedToggle(before, new Map());
  assert.strictEqual(next.showContext.answer, before.showContext.answer);
});

test('autopilotMark: запись не удалась — повторный Save пишет её, а не говорит saved впустую', async () => {
  const patches = [];
  const status = { className: '', textContent: '' };
  const { PAGES, configToFields, fieldsToPatch, validate } = require('../frontend-src/settings-form');
  const config = { autopilotMark: 'always' };
  const ctx = {
    window: { UiState }, PAGES, configToFields, fieldsToPatch, validate, hotkeyDefaults: {},
    document: { getElementById: () => status, documentElement: { dataset: {} } },
    invoke: (cmd, args) => {
      if (cmd === 'save_config') {
        patches.push(args.patch);
        if (patches.length === 1) return Promise.reject(new Error('disk'));
      }
      return Promise.resolve(cmd === 'load_config' ? { ...config, autopilotMark: 'never' } : {});
    },
    current: 'columns', ui: defaults(), config,
    fields: { ...configToFields(config), autopilotMark: 'never' },
    dirtyAxes: new Map(), dirtyFields: new Set(['autopilotMark']), renderPage: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(`${sourceOf(/\n {2}const UI_DEFAULTS = \{[\s\S]*?\n {2}\};\n/, 'UI_DEFAULTS')}
    ${persistCoreSrc()}`, ctx, { filename: 'settings.html' });
  await vm.runInContext('persist()', ctx);
  assert.strictEqual(status.className, 'bad');
  await vm.runInContext('persist()', ctx);
  assert.strictEqual(patches.length, 2, 'повтор обязан дойти до save_config');
  assert.strictEqual(patches[1].autopilotMark, 'never');
  assert.strictEqual(status.textContent, 'saved');
});

// ── вкладка Task window: таблица пресетов ───────────────────────────────────

const PickerAsk = require('../frontend-src/picker-ask');

const escHtml = (s) => String(s).replace(/[&<>"]/g, c => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Разметка поля `ask.presets` через настоящий fieldHtml. */
function presetsHtml(value) {
  const src = sourceOf(/\n {2}function fieldHtml\(field\) \{[\s\S]*?\n {2}\}\n/, 'fieldHtml')
    + sourceOf(/\n {2}function presetsFieldHtml\(field\) \{[\s\S]*?\n {2}\}\n/, 'presetsFieldHtml')
    + sourceOf(/\n {2}function presetRows\(\) \{[\s\S]*?\n {2}\}\n/, 'presetRows');
  const field = FORM_PAGES.find(p => p.id === 'ask').fields[1];
  const ctx = { fields: { 'ask.presets': value }, esc: escHtml, window: { PickerAsk } };
  vm.createContext(ctx);
  return vm.runInContext(`${src}\nfieldHtml(${JSON.stringify(field)});`, ctx, { filename: 'settings.html' });
}

/** Значения ячеек строки `i`, как они стоят в разметке. */
function presetCells(html, i) {
  const out = {};
  for (const m of html.matchAll(new RegExp(`<input[^>]*data-preset-row="${i}" data-preset-col="(\\w+)"[^>]*value="([^"]*)"`, 'g'))) {
    out[m[1]] = m[2];
  }
  for (const m of html.matchAll(new RegExp(`<textarea[^>]*data-preset-row="${i}" data-preset-col="(\\w+)"[^>]*>([^<]*)</textarea>`, 'g'))) {
    out[m[1]] = m[2];
  }
  const select = html.match(new RegExp(`<select[^>]*data-preset-row="${i}"[^>]*>([\\s\\S]*?)</select>`));
  if (select) out.effort = (select[1].match(/<option value="([^"]*)" selected>/) || [])[1];
  return out;
}

test('таблица пресетов без ключа рисует встроенный список, по строке на пресет', () => {
  const html = presetsHtml(null);
  assert.deepStrictEqual([...html.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map(m => m[1]).filter(Boolean),
    ['Preset', 'Key', 'Toggles', 'Prompt', 'Model', 'Effort', 'Projects']);
  assert.strictEqual((html.match(/data-preset-remove=/g) || []).length, PickerAsk.DEFAULT_PRESETS.length);
  assert.deepStrictEqual(presetCells(html, 2), {
    name: 'new-task', key: 'Ctrl+N', toggles: 'create-task, autoclose', prompt: '',
    model: 'sonnet', effort: 'medium', projects: 'home, ExpertizeMe',
  });
  assert.strictEqual(presetCells(html, 1).prompt, '/router-sessions &lt;text&gt;');
  assert.strictEqual(presetCells(html, 4).toggles, 'default');
  assert.ok(html.includes('+ Add preset'));
  assert.ok(html.includes('Reset to built-in'));
});

test('Effort — список из default и EFFORTS; незнакомое значение из файла видно', () => {
  const options = html => [...html.matchAll(/<option value="([^"]*)"[^>]*>([^<]*)<\/option>/g)]
    .map(m => [m[1], m[2]]);
  assert.deepStrictEqual(options(presetsHtml([{ name: 'a' }])),
    [['', 'default'], ...PickerAsk.EFFORTS.map(e => [e, e])]);
  const html = presetsHtml([{ name: 'a', effort: 'lowest' }]);
  assert.strictEqual(presetCells(html, 0).effort, 'lowest');
});

test('значения из конфига в таблице экранированы', () => {
  const html = presetsHtml([{
    name: '"><img>', key: '<k>', toggles: ['<t>'], prompt: '</textarea><b> <text>',
    model: '"m', effort: '"><i>', projects: ['&p'],
  }]);
  assert.doesNotMatch(html, /<img>|<k>|<t>|<b>|<i>/);
  assert.strictEqual((html.match(/<\/textarea>/g) || []).length, 3);
});

/**
 * Настоящая проводка таблицы на поддельном DOM: что пишется в fields, когда
 * правят ячейку и жмут кнопки, и перерисовывается ли страница.
 */
function presetsWiring(value) {
  const src = sourceOf(/\n {2}function presetRows\(\) \{[\s\S]*?\n {2}\}\n/, 'presetRows')
    + sourceOf(/\n {2}function setPresets\(rows\) \{[\s\S]*?\n {2}\}\n/, 'setPresets')
    + sourceOf(/\n {2}function wirePresetsTable\(\) \{[\s\S]*?\n {2}\}\n/, 'wirePresetsTable');
  const node = dataset => ({
    dataset, value: '', listeners: {}, focused: false,
    addEventListener(type, fn) { this.listeners[type] = fn; },
    focus() { this.focused = true; },
  });
  const nodes = {
    '[data-preset-col]': [node({ presetRow: '1', presetCol: 'model' })],
    '[data-preset-remove]': [node({ presetRemove: '0' })],
    '[data-preset-add]': [node({})],
    '[data-preset-reset]': [node({})],
  };
  const calls = { renders: 0, saves: 0 };
  const added = node({});
  const ctx = {
    window: { PickerAsk },
    fields: { 'ask.presets': value },
    dirtyFields: new Set(),
    page: {
      querySelectorAll: selector => nodes[selector] || [],
      querySelector: () => added,
    },
    renderPage: () => { calls.renders += 1; },
    scheduleAutosave: () => { calls.saves += 1; },
  };
  vm.createContext(ctx);
  vm.runInContext(`${src}\nwirePresetsTable();`, ctx, { filename: 'settings.html' });
  const fire = (selector, type, text) => {
    const target = nodes[selector][0];
    if (text !== undefined) target.value = text;
    target.listeners[type]();
  };
  return { ctx, calls, fire, added, rows: () => ctx.fields['ask.presets'] };
}

test('правка ячейки превращает null в полный список и не перерисовывает таблицу', () => {
  const before = JSON.stringify(PickerAsk.DEFAULT_PRESETS);
  const t = presetsWiring(null);
  t.fire('[data-preset-col]', 'input', 'son');
  assert.strictEqual(t.rows().length, PickerAsk.DEFAULT_PRESETS.length);
  assert.strictEqual(t.rows()[1].model, 'son');
  assert.ok(t.ctx.dirtyFields.has('ask.presets'));
  assert.deepStrictEqual(t.calls, { renders: 0, saves: 1 }, 'перерисовка на вводе увела бы курсор');
  assert.strictEqual(JSON.stringify(PickerAsk.DEFAULT_PRESETS), before, 'встроенный список не правится');
});

test('Add, удаление строки и Reset перерисовывают таблицу', () => {
  const add = presetsWiring(null);
  add.fire('[data-preset-add]', 'click');
  assert.strictEqual(add.rows().length, PickerAsk.DEFAULT_PRESETS.length + 1);
  assert.strictEqual(JSON.stringify(add.rows().at(-1)), '{}');
  // Пустую строку сохранять нечем: автосохранение дало бы отказ на ровном месте.
  assert.deepStrictEqual(add.calls, { renders: 1, saves: 0 });
  assert.ok(add.added.focused, 'курсор встаёт в имя новой строки');

  const remove = presetsWiring(null);
  remove.fire('[data-preset-remove]', 'click');
  assert.strictEqual(remove.rows()[0].name, 'router');
  assert.deepStrictEqual(remove.calls, { renders: 1, saves: 1 });

  const reset = presetsWiring([{ name: 'mine' }]);
  reset.fire('[data-preset-reset]', 'click');
  assert.strictEqual(reset.rows(), null);
  assert.ok(reset.ctx.dirtyFields.has('ask.presets'));
  assert.deepStrictEqual(reset.calls, { renders: 1, saves: 1 });
});

test('renderPage подключает таблицу пресетов', () => {
  const render = SETTINGS_HTML.split('function renderPage() {')[1];
  assert.match(render, /wirePresetsTable\(\);/);
});

test('негодный пресет под автосохранением не пишется', async () => {
  const config = { sshHost: 'host' };
  const fields = { ...configToFields(config), 'ask.presets': [{ name: 'mine', effort: 'lowest' }] };
  const { calls, status } = await persistGeneralTab({ fields, config });
  assert.ok(!calls.some(c => c.cmd === 'save_config'), 'save_config не должен был позваться');
  assert.match(status.textContent, /ask\.presets mine: effort/);
});

test('кнопки шапки по умолчанию включены только в Answer', () => {
  const html = axesHtml();
  for (const key of ['showAnswerSeen', 'showAnswerClose']) {
    const row = rowOf(html, key);
    assert.match(row, /data-axis="answer" data-key="\w+" checked/);
    assert.doesNotMatch(row, /data-axis="(list|statusline)"/);
  }
});
