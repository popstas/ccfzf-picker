// Строка поиска списка спрятана, пока её не позвали (Стас 29.12).
//
// Настоящие функции и настоящий обработчик keydown вычитываются из
// sessions.html и исполняются в vm. Браузерную часть — вставку знака в поле,
// на котором фокус, если нажатие не отменено, — повторяет `press`.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ActionHotkey = require('../frontend-src/action-hotkey');
const PickerMode = require('../frontend-src/picker-mode');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

const KEYDOWN = [...SESSIONS_HTML.matchAll(/\n {2}document\.addEventListener\('keydown', \(e\) => \{[\s\S]*?\n {2}\}\);\n/g)]
  .map(m => m[0]).find(s => s.includes('if (keysOpen)'));

const classList = () => {
  const set = new Set();
  return {
    add: c => set.add(c), remove: c => set.delete(c), contains: c => set.has(c),
    toggle: (c, on) => { if (on) set.add(c); else set.delete(c); },
  };
};

function page(overrides = {}) {
  const listeners = {};
  const log = { invoked: [] };
  const noop = () => {};
  const document = { activeElement: null, body: { classList: classList() }, addEventListener: (n, fn) => { listeners[n] = fn; } };
  const search = {
    value: '',
    focus: () => { document.activeElement = search; },
    select: noop,
    setSelectionRange: noop,
  };
  const ctx = {
    ROLE: 'picker', document, search, searchButton: { classList: classList() }, searchOpen: false,
    window: { ActionHotkey, PickerMode, OpenTransport: { noAutoplaceWanted: () => false }, SessionGroups: { labelSessions: r => r } },
    CONFIG: { closeSessionKey: 'Control+W', actions: [] }, CODE_TO_ACTION: {}, matchesHotkey: ActionHotkey.matchesHotkey,
    rows: [], active: 0, selectionReset: false, fullscreen: false,
    commentOpen: false, keysOpen: false, infoOpen: false, menuOpen: false, answersState: null,
    askKeydown: () => false, chatShortcut: () => false, answersKeydown: () => false, isKeysHotkey: () => false,
    onPhone: () => false, phoneList: () => false,
    invoke: (cmd) => { log.invoked.push(cmd); return Promise.resolve({}); },
    regroup: noop, transcriptSearch: { input: noop, reset: noop }, openAnswers: noop,
    shownModeAndQuery: () => PickerMode.parseQuery(search.value),
    move: noop, moveBlock: noop, atQueryEdge: () => false, choose: noop, tabToProject: noop,
    // beginShow и clearAfterOpen
    closeMenu: noop, closeInfo: noop, closeKeys: noop, lettersFeed: { refresh: noop }, applyUsage: noop, paintUsage: noop,
    openTails: new Set(), advanceSnoozeNow: () => false, resendWindowSets: noop, render: noop, refreshBell: noop,
    reloadUi: noop, projectRows: [], hotkeysTaken: [], error: '', message: {}, rowKey: r => r.id,
    selectionKey: () => '', paint: noop, scrollActiveIntoView: noop,
    ...overrides,
  };
  ctx.window.ProjectList = { markHotkeysTaken: noop };
  vm.createContext(ctx);
  vm.runInContext([
    ...['searchHides', 'searchShown', 'paintSearch', 'closeSearch', 'toggleSearch', 'onEscape', 'onSearchInput',
      'focusSearch', 'showMode', 'showProjects', 'beginShow', 'clearAfterOpen'].map(sourceOf),
    KEYDOWN,
  ].join('\n'), ctx, { filename: 'sessions.html' });

  const press = (code, key, opts = {}) => {
    const e = { code, key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, prevented: false, ...opts };
    e.preventDefault = () => { e.prevented = true; };
    listeners.keydown(e);
    if (!e.prevented && document.activeElement === search && key.length === 1 && !e.ctrlKey && !e.metaKey) {
      search.value += key;
      ctx.onSearchInput();
    }
    return e;
  };
  // Свежий показ: фокус в поле, строка спрятана.
  ctx.beginShow();
  const hidden = () => document.body.classList.contains('search-hidden');
  return { ctx, log, press, search, hidden, document };
}

test('показ списка начинается без строки поиска, и открытая прошлым разом прячется', () => {
  const p = page();
  assert.ok(p.hidden());
  p.press('Slash', '/');
  p.press('KeyA', 'a');
  p.ctx.beginShow();
  assert.ok(p.hidden());
  assert.strictEqual(p.search.value, '');
});

test('`/` на спрятанной строке открывает пустую, второй `/` — обычный знак', () => {
  const p = page();
  p.press('Slash', '/');
  assert.ok(!p.hidden());
  assert.strictEqual(p.search.value, '');
  p.press('Slash', '/');
  assert.strictEqual(p.search.value, '/');
  assert.ok(p.ctx.searchButton.classList.contains('on'));
});

test('та же клавиша в русской раскладке открывает, а на открытой строке печатается', () => {
  const p = page();
  p.press('Slash', '.');
  assert.ok(!p.hidden());
  assert.strictEqual(p.search.value, '');
  p.press('Slash', '.');
  assert.strictEqual(p.search.value, '.');
});

test('Slash с Shift на спрятанной строке — набранный знак, а не команда', () => {
  const p = page();
  p.press('Slash', ',', { shiftKey: true });
  assert.strictEqual(p.search.value, ',');
  assert.ok(!p.hidden());
});

test('набранный знак открывает строку и попадает в запрос', () => {
  const p = page();
  p.press('KeyA', 'a');
  assert.ok(!p.hidden());
  assert.strictEqual(p.search.value, 'a');
});

test('знак при фокусе вне поля возвращает фокус в том же нажатии', () => {
  const p = page();
  p.document.activeElement = {};
  p.press('KeyA', 'a');
  assert.strictEqual(p.document.activeElement, p.search);
  assert.strictEqual(p.search.value, 'a');
  assert.ok(!p.hidden());
});

test('пробел и сочетания вне поля фокус не забирают', () => {
  const p = page();
  const box = {};
  for (const [code, key, opts] of [['Space', ' '], ['KeyQ', 'q', { ctrlKey: true }], ['KeyQ', 'q', { altKey: true }], ['ShiftLeft', 'Shift']]) {
    p.document.activeElement = box;
    p.press(code, key, opts);
    assert.strictEqual(p.document.activeElement, box, code);
  }
  assert.ok(p.hidden());
});

test('под меню, сведениями, справочником и комментарием буква поиск не открывает', () => {
  for (const flag of ['menuOpen', 'infoOpen', 'keysOpen', 'commentOpen']) {
    const p = page({ [flag]: true, menuKeysShown: '', menuActions: [], menuSubmenu: null, actionsList: { querySelector: () => null } });
    p.document.activeElement = {};
    p.press('KeyZ', 'z');
    p.press('Slash', '/');
    assert.ok(p.hidden(), flag);
    assert.strictEqual(p.search.value, '', flag);
  }
});

test('Esc: текст стирается и строка убирается одним нажатием, окно остаётся', () => {
  const p = page();
  p.press('KeyA', 'a');
  p.press('Escape', 'Escape');
  assert.ok(p.hidden());
  assert.strictEqual(p.search.value, '');
  assert.ok(!p.log.invoked.includes('hide_picker'));
});

test('Esc: пустая видимая строка убирается, следующий гасит окно', () => {
  const p = page();
  p.press('Slash', '/');
  p.press('Escape', 'Escape');
  assert.ok(p.hidden());
  assert.ok(!p.log.invoked.includes('hide_picker'));
  p.press('Escape', 'Escape');
  assert.ok(p.log.invoked.includes('hide_picker'));
});

test('стёртый Backspace-ом запрос строку не убирает', () => {
  const p = page();
  p.press('KeyA', 'a');
  p.search.value = '';
  p.ctx.onSearchInput();
  assert.ok(!p.hidden());
});

test('лупа открывает, а вторым нажатием стирает запрос и прячет; фокус в поле', () => {
  const p = page();
  p.document.activeElement = {};
  p.ctx.toggleSearch();
  assert.ok(!p.hidden());
  assert.strictEqual(p.document.activeElement, p.search);
  p.press('KeyA', 'a');
  p.document.activeElement = {};
  p.ctx.toggleSearch();
  assert.ok(p.hidden());
  assert.strictEqual(p.search.value, '');
  assert.ok(!p.ctx.searchButton.classList.contains('on'));
  assert.strictEqual(p.document.activeElement, p.search);
});

test('^P и программная запись запроса показывают строку', () => {
  const p = page();
  p.press('KeyP', 'p', { ctrlKey: true });
  assert.strictEqual(p.search.value, '/p ');
  assert.ok(!p.hidden());
});

test('открытие из списка, оставшегося на экране, убирает и пустую открытую строку', () => {
  const p = page();
  p.press('Slash', '/');
  p.ctx.clearAfterOpen();
  assert.ok(p.hidden());
  p.press('KeyA', 'a');
  p.ctx.clearAfterOpen();
  assert.ok(p.hidden());
  assert.strictEqual(p.search.value, '');
});

test('Answer и телефон: строка всегда на месте, Esc и Slash как прежде', () => {
  for (const overrides of [{ ROLE: 'answers' }, { onPhone: () => true }]) {
    const p = page(overrides);
    p.ctx.paintSearch();
    assert.ok(!p.hidden());
    p.ctx.onSearchInput();
    p.ctx.onEscape();
    assert.ok(p.log.invoked.includes('hide_picker'));
    assert.ok(!p.hidden());
  }
  const answers = page({ ROLE: 'answers' });
  answers.ctx.paintSearch();
  answers.search.focus();
  answers.press('Slash', '.');
  assert.strictEqual(answers.search.value, '.');
});

test('Answer с `answersPersistent`: строка `/a` спрятана, а клавиши прежние', () => {
  const p = page({ ROLE: 'answers', CONFIG: { closeSessionKey: 'Control+W', actions: [], answersPersistent: true } });
  p.search.value = '/a ';
  p.ctx.paintSearch();
  assert.ok(p.hidden());
  p.ctx.onSearchInput();
  assert.ok(p.hidden(), 'непустой префикс режима строку не открывает');
  p.press('Slash', '.');
  assert.ok(p.hidden());
  // Список с этой галкой ничего не меняет: он живёт по своим правилам.
  const list = page({ CONFIG: { closeSessionKey: 'Control+W', actions: [], answersPersistent: true } });
  list.press('Slash', '/');
  assert.ok(!list.hidden());
});

test('галка, прочитанная и сменённая на ходу, перекрашивает строку', () => {
  const start = sourceOf('start');
  const load = "normalizeConfig(await invoke('load_config'));";
  const first = start.slice(start.indexOf(load), start.indexOf('await loadUi()'));
  const changed = start.slice(start.indexOf("listen('config-changed'"), start.indexOf("listen('picker-shown'"));
  assert.match(first, /paintSearch\(\);/, 'после первой загрузки конфига');
  assert.match(changed, /paintSearch\(\);/, 'после config-changed');
});

test('первый кадр после старта тоже без строки, поле остаётся в DOM', () => {
  assert.match(sourceOf('start'), /paintSearch\(\);[\s\S]*await /, 'start() не красит строку до первого await');
  const rule = SESSIONS_HTML.match(/body\.search-hidden #search \{([^}]*)\}/);
  assert.ok(rule, 'нет правила спрятанной строки');
  assert.doesNotMatch(rule[1], /display|visibility/, 'поле обязано оставаться в фокусе');
});

test('лупа стоит первой в ряду кнопок и переключает строку', () => {
  const lupa = SESSIONS_HTML.indexOf('<span id="search-button"');
  assert.ok(lupa > 0 && lupa < SESSIONS_HTML.indexOf('<span id="keys-button"'));
  assert.match(SESSIONS_HTML, /searchButton\.addEventListener\('click', toggleSearch\)/);
  assert.match(SESSIONS_HTML, /body\.answers-window :is\([^)]*#search-button[^)]*\)/);
});

test('постоянное окно стоит без тени, и углы у `body` прямые', () => {
  const corners = (ROLE, CONFIG) => {
    const ctx = { ROLE, CONFIG, document: { body: { classList: classList() } } };
    vm.createContext(ctx);
    vm.runInContext(`${sourceOf('applyCorners')}\napplyCorners();`, ctx);
    return ctx.document.body.classList.contains('square');
  };
  assert.ok(corners('picker', { listPersistent: true }));
  assert.ok(corners('answers', { answersPersistent: true }));
  assert.ok(!corners('picker', { answersPersistent: true }));
  assert.ok(!corners('answers', { listPersistent: true }));
  assert.ok(!corners('ask', { listPersistent: true, answersPersistent: true }));
  assert.match(SESSIONS_HTML, /body\.square \{ border-radius: 0; \}/);
  const start = sourceOf('start');
  assert.strictEqual(start.match(/applyCorners\(\);/g)?.length, 2, 'загрузка конфига и config-changed');
});
