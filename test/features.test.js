const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Features = require('../frontend-src/features');
const PickerMode = require('../frontend-src/picker-mode');
const Vendors = require('../frontend-src/vendors');
const { BUILTIN_SHORTCUTS } = require('../frontend-src/action-hotkey');
const { runActionCalls } = require('./run-action');

const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const SESSIONS_HTML = read('sessions.html');
const MAIN_RS = read('src-tauri/src/main.rs');
const KNOWN = new Set(Features.FEATURES.map(f => f.id));
const all = (text, re) => [...text.matchAll(re)].map(m => m[1]);
const assertKnown = (ids, where) => {
  assert.ok(ids.length, `${where}: не найдено ни одного id — тест сторожит не то`);
  assert.deepStrictEqual(ids.filter(id => !KNOWN.has(id)), [], `${where}: нет в features.js`);
};

test('id каталога уникальны и проходят шаблон Rust', () => {
  assert.strictEqual(KNOWN.size, Features.FEATURES.length);
  for (const { id, name } of Features.FEATURES) {
    assert.match(id, /^[a-z0-9][a-z0-9._-]{0,40}$/);
    assert.ok(name, `${id} без названия`);
  }
});

test('каждый пункт меню есть в каталоге', () => {
  const actions = read('frontend-src/session-actions.js');
  const html = SESSIONS_HTML.match(/\n {2}function actionsFor\(row\) \{[\s\S]*?\n {2}\}\n/)[0];
  const run = SESSIONS_HTML.match(/\n {2}function runAction\(row, id\) \{[\s\S]*?\n {2}\}\n/)[0];
  const ids = [
    ...all(actions, /\bid: '([a-z-]+)'/g),
    ...all(actions, /\['([a-z]+)', 'Open [a-z]+'\]/g),
    ...all(html, /\bid: '([a-z-]+)'/g),
    ...all(run, /\bid === '([a-z-]+)'/g),
    ...Vendors.launchers().flatMap(v => [`${v.id}-new`, ...(v.continueItem ? [`${v.id}-continue`] : [])]),
  ];
  // `raise` — только телефон; `snooze` считается по выбранному сроку, но в каталоге есть.
  assertKnown(ids.filter(id => id !== 'raise'), 'пункты меню');
});

test('каждая встроенная клавиша есть в каталоге', () => {
  assertKnown(BUILTIN_SHORTCUTS.map(s => s.action || Features.KEY_FEATURES[s.code] || s.code), 'клавиши');
});

test('каждый пункт трея, глобальная клавиша, режим, галка и кнопка статуслайна есть в каталоге', () => {
  const items = [
    ...all(MAIN_RS, /MenuItem::with_id\(\s*app,\s*"([a-z-]+)"/g),
    ...all(MAIN_RS, /\("(show-[a-z]+)", "/g),
  ].filter(id => id !== 'version');
  assertKnown(items.map(id => `tray.${id}`), 'трей');
  const hotkeys = all(MAIN_RS, /register_hotkey\(\s*app,[^;]*?"([a-z ]+)",\s*[a-z_]+\)/g);
  assert.strictEqual(hotkeys.length, 6, `глобальные клавиши: ${hotkeys}`);
  assertKnown(hotkeys.map(what => `hotkey.${what.replaceAll(' ', '-')}`), 'глобальные клавиши');
  const literals = ['main.rs', 'project_hotkeys.rs']
    .flatMap(f => all(read(`src-tauri/src/${f}`), /"((?:hotkey|tray)\.[a-z.-]+)"/g));
  assertKnown(literals, 'id в Rust');
  assertKnown(Object.values(Features.MODE_FEATURES), 'режимы');
  for (const text of ['/l ', '/r ', '/h ', '/p ', '/s ', '/a ', '*x']) {
    assert.ok(Features.MODE_FEATURES[PickerMode.parseQuery(text).mode], `префикс ${text}`);
  }
  assertKnown(Object.values(Features.STATUS_BUTTONS), 'статуслайн');
  for (const id of Object.keys(Features.STATUS_BUTTONS)) assert.ok(SESSIONS_HTML.includes(`id="${id}"`), id);
  const checks = SESSIONS_HTML.match(/const TOGGLE_CHECKS = \[[\s\S]*?\n {2}\];/)[0];
  const toggles = Object.fromEntries([...checks.matchAll(/key: '(\w+)', label: '([^']+)'/g)].map(m => [m[1], m[2]]));
  assert.deepStrictEqual(Features.TOGGLES, toggles, 'TOGGLES разошлись с TOGGLE_CHECKS');
});

test('каждый id, записанный страницей буквально, есть в каталоге', () => {
  const calls = all(SESSIONS_HTML, /used\?\.\(([^\n]*)\);/g);
  assertKnown(calls.flatMap(c => all(c, /'((?:[a-z]+\.[a-z-]+))'/g)), 'вызовы used');
});

test('окно переписки: кнопка, клавиша и вызовы страницы есть в каталоге', () => {
  const ids = all(read('chat.html'), /used\('((?:[a-z]+\.[a-z-]+))'/g);
  assert.deepStrictEqual([...new Set(ids)].sort(), ['chat.focus', 'chat.related', 'chat.search']);
  assertKnown(ids, 'вызовы used окна переписки');
  assert.strictEqual(Features.STATUS_BUTTONS['chat-button'], 'chat.open');
  assert.match(SESSIONS_HTML, /used\?\.\('chat\.open'\)/);
  assertKnown(['chat.open'], 'открытие');
});

test('каждый id, записанный окном запроса на вход, есть в каталоге', () => {
  const ids = all(read('login.html'), /used\('((?:[a-z]+\.[a-z-]+))'/g);
  assert.deepStrictEqual([...new Set(ids)].sort(), ['login.deny', 'login.sign-in']);
  assertKnown(ids, 'вызовы used окна входа');
});

test('имена действий и типов пользователя в id не попадают', () => {
  const configured = [{ id: 'editor' }, { id: 'open-my-project' }];
  assert.strictEqual(Features.featureOf('open-my-project', configured), 'custom-action');
  assert.strictEqual(Features.featureOf('editor', configured), 'custom-action');
  assert.strictEqual(Features.featureOf('type:client'), 'type');
  assert.strictEqual(Features.featureOf('unknown-thing'), '');
  assert.strictEqual(Features.featureOf('snooze'), '');
  assert.strictEqual(Features.featureOf('auto-extend'), '');
  assert.strictEqual(Features.featureOf('auto-extend-stop'), 'auto-extend-stop');
  assert.strictEqual(Features.featureOf('raise'), '');
});

test('Enter, клик и итог Answer называют фичу из каталога', () => {
  assert.strictEqual(Features.rowFeature({ kind: 'section' }), 'list.fold');
  assert.strictEqual(Features.rowFeature({ kind: 'snapshot-session', open: false }), 'restore');
  assert.strictEqual(Features.rowFeature({ kind: 'project' }, { prompt: {} }), 'list.project-prompt');
  assert.strictEqual(Features.rowFeature({}, { noAutoplace: true }), 'list.no-autoplace');
  assert.strictEqual(Features.rowFeature({}), 'list.open');
  assert.strictEqual(Features.answersFeature({ send: { picks: [{ n: 1 }] } }), 'answers.send');
  assert.strictEqual(Features.answersFeature({ send: { picks: [], notes: 'x' } }), 'answers.reply');
  assert.strictEqual(Features.answersFeature({ send: { picks: [] } }, true), 'answers.stay');
  assert.strictEqual(Features.answersFeature({ state: {} }, true), '', 'Ctrl+Enter без отправки (открыл поле) — не stay');
  assert.strictEqual(Features.answersFeature({ seen: 'a', go: 'next' }), 'answers.seen');
  assert.strictEqual(Features.answersFeature({ state: {} }), '', 'выбор варианта без отправки не пишется');
  assert.strictEqual(Features.answersFeature({ state: {}, mark: true }), 'answers.mark', 'метка Shift пишется');
});

test('действие через runAction пишется один раз, неприменимое — ни разу', () => {
  const written = [];
  const extra = { used: id => written.push(id), window: { Vendors, Features } };
  runActionCalls({ id: 's', cwd: '/x' }, 'codex-new', extra);
  assert.deepStrictEqual(written, ['codex-new']);
  runActionCalls({ id: 's' }, 'seen', { ...extra, actionsFor: () => [] });
  assert.deepStrictEqual(written, ['codex-new']);
});

test('автоповтор клавиши не пишется, способ берётся от последнего нажатия', () => {
  const source = SESSIONS_HTML.match(/\n {2}let usedVia = [\s\S]*?\n {2}function used\([\s\S]*?\n {2}\}\n/)[0];
  const sent = [];
  const ctx = {
    document: { addEventListener() {} },
    window: { __TAURI__: { core: { invoke: (cmd, args) => { sent.push({ cmd, ...args }); } } } },
  };
  vm.createContext(ctx);
  vm.runInContext(source, ctx);
  vm.runInContext("noteKey({ repeat: false }); used('list.open'); noteKey({ repeat: true }); used('list.open');"
    + " notePointer(); used('list.open'); used('');", ctx);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(sent)), [
    { cmd: 'feature_used', id: 'list.open', via: 'key' },
    { cmd: 'feature_used', id: 'list.open', via: 'mouse' },
  ]);
});

test('набранный префикс пишется один раз за ввод, уже стоящий режим — не пишется', () => {
  const source = SESSIONS_HTML.match(/\n {2}let modeBefore = [\s\S]*?\n {2}search\.addEventListener\('input', \(\) => \{[\s\S]*?\n {2}\}\);\n/)[0];
  const on = {};
  const written = [];
  const ctx = {
    search: { value: '', addEventListener: (name, f) => { on[name] = f; } },
    window: { PickerMode, Features },
    used: id => written.push(id),
  };
  vm.createContext(ctx);
  vm.runInContext(source, ctx);
  const type = (value) => { on.beforeinput(); ctx.search.value = value; on.input(); };
  for (const value of ['/', '/p', '/pr', '/projects']) type(value);
  assert.deepStrictEqual(written, ['mode.projects']);
  // Режим поставили трей или клавиша — набранное в нём режима не выбирает.
  ctx.search.value = '/h ';
  type('/h x');
  assert.deepStrictEqual(written, ['mode.projects']);
  ctx.search.value = '';
  type('*');
  assert.deepStrictEqual(written, ['mode.projects', 'search.transcripts']);
});

test('каждый id, записанный окном View, есть в каталоге', () => {
  const ids = all(read('view.html'), /used\('((?:[a-z]+\.[a-z-]+))'/g);
  assert.deepStrictEqual([...new Set(ids)].sort(), ['view.open', 'view.zoom']);
  assertKnown(ids, 'вызовы used окна View');
});
