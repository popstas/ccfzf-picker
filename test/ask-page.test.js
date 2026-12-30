// Окно быстрого ввода задачи на самой странице: открытие по picker-ask, Enter,
// черновики, клавиши. Функции вычитываются из sessions.html и исполняются в vm
// — тем же приёмом, что и в answers-page.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PickerAsk = require('../frontend-src/picker-ask.js');
const OpenStrategy = require('../frontend-src/open-strategy.js');
const ActionHotkey = require('../frontend-src/action-hotkey.js');
const PickerAnswers = require('../frontend-src/picker-answers.js');
const SessionName = require('../frontend-src/session-name.js');
const KeyReference = require('../frontend-src/key-reference.js');
const PickerFilter = require('../frontend-src/picker-filter.js');
const SessionList = require('../frontend-src/session-list.js');
const SessionGroups = require('../frontend-src/session-groups.js');
const SessionGlyph = require('../frontend-src/session-glyph.js');
const { normalizeConfig } = require('../frontend-src/config-shape.js');
const Vendors = require('../frontend-src/vendors.js');
const ActionIcons = require('../frontend-src/action-icons.js');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

const FUNCTIONS = [
  'askRow', 'askModifiers', 'returnLostTask', 'flushAskDraft', 'saveAskDraftSoon', 'askSeenNames', 'forgetSentTasks',
  'openAsk', 'closeAsk', 'switchAsk', 'onPickerAsk', 'askFailure', 'askSessionName', 'submitAsk', 'askProjects',
  'pickAskProject', 'toggleAskMenu', 'toggleAskModifier', 'askPresets', 'restoreAskToggles', 'applyAskPreset',
  'askKeydown', 'altModel', 'askAgentModifiers', 'askShownModifiers', 'toggleAskAgents', 'pickAskAgent', 'cycleAskAgent',
  'issueName', 'loadSkills', 'loadAskSkills', 'suggestField', 'suggestTyped', 'suggestFor', 'paintSuggest', 'paintAskSkills',
  'insertSuggest', 'suggestKeydown', 'askLiveRows', 'rowsOf', 'requestWindowIcons', 'onPhone',
];

const HOME = '/p/home';
const PICKER = '/p/js/ccfzf-picker';

function page({ invoke, http = 'manager:9722', action = 'manager', os = 'windows' } = {}) {
  const invoked = [];
  let saved = 0;
  // Как у textarea: новое значение уводит курсор в конец.
  const box = {
    text: '', selectionStart: 0, selectionEnd: 0, readOnly: false, focused: 0,
    get value() { return this.text; },
    set value(v) { this.text = v; this.selectionStart = this.selectionEnd = v.length; },
    setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; },
    focus() { this.focused++; },
  };
  const classes = new Set();
  const ctx = {
    ROLE: 'ask',
    PICKER_OS: os,
    window: {
      PickerAsk, OpenStrategy, ActionHotkey, PickerAnswers, SessionName, KeyReference, PickerFilter,
      SessionList, SessionGroups, Vendors, ActionIcons,
      OpenTransport: {
        rowProjectDir: row => row.cwd,
        chooseProjectOpenAction: () => ctx.action,
      },
    },
    action,
    CONFIG: normalizeConfig({ windowHost: 'pc' }),
    askUi: { zoom: 100, drafts: {}, pending: [] },
    askOpen: false,
    askCwd: '',
    askOn: {},
    askPreset: '',
    askAgentsHtml: '',
    askRetry: null,
    askAgent: 'claude',
    askAgentsOpen: false,
    askAgentsEl: { hidden: true, innerHTML: '' },
    resolvedTheme: () => 'dark',
    askPresetsEl: { hidden: true, innerHTML: '' },
    askPresetsHtml: '',
    askError: '',
    askSending: false,
    askMenu: false,
    askMenuActive: 0,
    askSentHeight: 0,
    askSaveTimer: 0,
    askErrorCwd: '',
    askSkills: new Map(),
    askLive: { state: null, rows: [] },
    render: () => {},
    sortMode: 'name',
    seen: {},
    localUnread: {},
    windowIcons: new Map(),
    windowIconHtml: SessionGlyph.windowIconHtml,
    taskNameHtml: SessionGlyph.taskNameHtml,
    askSkillsEl: { hidden: true, innerHTML: '', querySelector: () => null },
    escapeHtml: v => String(v).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`),
    fitAsk: () => {},
    fullscreen: false,
    askBox: box,
    askPanel: { hidden: true, style: { setProperty() {} } },
    askFilterEl: { value: '', focus() {} },
    document: { body: { classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c) } } },
    askStart: { disabled: false },
    projectRows: [
      { cwd: HOME, label: 'home', hotkey: 'Ctrl+F11', source: '' },
      { cwd: PICKER, label: 'ccfzf-picker', hotkey: 'Ctrl+F10', source: '' },
    ],
    lastSessions: [],
    lastState: { generated: Date.now() / 1000 },
    issuedNames: new Map(),
    takenSessionNames: () => [...ctx.issuedNames.keys()],
    openManagerHere: () => ({}),
    managerReachable: () => true,
    managerHttpHere: () => http,
    closeMenu: () => {},
    closeInfo: () => {},
    closeKeys: () => {},
    saveUi: () => { saved++; },
    paintAsk: () => ctx.paintAskSkills(), // из настоящего paintAsk здесь нужен только список
    invoke: (cmd, args) => {
      invoked.push([cmd, args && JSON.parse(JSON.stringify(args))]);
      return invoke ? invoke(cmd, args) : Promise.resolve();
    },
    setTimeout: fn => { ctx.timer = fn; return 1; },
    clearTimeout: () => { ctx.timer = null; },
    Date,
  };
  vm.createContext(ctx);
  const field = SESSIONS_HTML.match(/\n {2}const askField = suggestField\([\s\S]*?\n {2}\}\);\n/);
  assert.ok(field, 'askField не найдено в sessions.html');
  vm.runInContext(FUNCTIONS.map(sourceOf).join('\n') + field[0], ctx, { filename: 'sessions.html' });
  return {
    ctx, box, invoked, classes,
    saved: () => saved,
    calls: name => invoked.filter(([cmd]) => cmd === name).map(([, args]) => args),
    // Набор: значение и то, что делает обработчик `input`.
    type(text) { box.value = text; vm.runInContext('suggestTyped(askField)', ctx); },
  };
}

/** Нажатие, как его увидит обработчик. */
function key(code, extra = {}) {
  const e = {
    code, key: extra.key || code, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false,
    repeat: false, isComposing: false, prevented: false,
    preventDefault() { this.prevented = true; },
    ...extra,
  };
  return e;
}

const plain = v => JSON.parse(JSON.stringify(v));
const tick = () => new Promise(resolve => setImmediate(resolve));

test('picker-ask открывает черновик проекта и ставит фокус в поле', () => {
  const p = page();
  p.ctx.askUi.drafts = { [PICKER]: { text: 'черновик', on: { autoclose: false } } };
  p.ctx.onPickerAsk({ cwd: PICKER, wasVisible: false });
  assert.strictEqual(p.ctx.askOpen, true);
  assert.strictEqual(p.ctx.askPanel.hidden, false);
  assert.ok(p.classes.has('ask'));
  assert.strictEqual(p.box.value, 'черновик');
  assert.ok(p.box.focused > 0);
  assert.strictEqual(p.ctx.askOn.autoclose, false);
  assert.strictEqual(p.ctx.askOn.autopilot, true);
});

test('повторное нажатие на видимом окне гасит его, черновик сохранён', () => {
  const p = page();
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  p.type('дело');
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: true });
  assert.deepStrictEqual(p.calls('hide_picker').length, 1);
  assert.strictEqual(p.ctx.askUi.drafts[HOME].text, 'дело');
});

test('смена проекта: у нового нет черновика — текст переходит, есть — каждый при своём', () => {
  const p = page();
  p.ctx.onPickerAsk({ cwd: PICKER, wasVisible: false });
  p.type('из пикера');
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: true });
  assert.strictEqual(p.calls('hide_picker').length, 0, 'другой проект не гасит окно');
  assert.strictEqual(p.ctx.askCwd, HOME);
  assert.strictEqual(p.box.value, 'из пикера');
  assert.strictEqual(p.ctx.askUi.drafts[PICKER], undefined);
  assert.strictEqual(p.ctx.askOn['create-task'], true, 'у home свой модификатор по умолчанию');

  p.ctx.askUi.drafts[PICKER] = { text: 'старый', on: {} };
  p.type('набранное в home');
  p.ctx.switchAsk(PICKER);
  assert.strictEqual(p.box.value, 'старый');
  assert.strictEqual(p.ctx.askUi.drafts[HOME].text, 'набранное в home');
});

test('Enter шлёт одну просьбу с собранным промптом, второй Enter до ответа — ничего', async () => {
  let release;
  const p = page({ invoke: cmd => cmd === 'new_session' ? new Promise(r => { release = r; }) : Promise.resolve() });
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  p.type('  сделай "x"; $HOME 🙂\n/вторая  ');
  const enter = key('Enter');
  assert.strictEqual(p.ctx.askKeydown(enter), true);
  assert.strictEqual(enter.prevented, true);
  p.ctx.askKeydown(key('Enter'));
  await tick();
  const sent = p.calls('new_session');
  assert.strictEqual(sent.length, 1);
  assert.deepStrictEqual(sent[0], {
    cwd: HOME, name: 'home', http: 'manager:9722', noAutoplace: false,
    prompt: 'сделай "x"; $HOME 🙂\n/вторая\n\n/create-task\n/head-session autopilot autoclose background',
    background: true, openAnswer: false,
  });
  assert.strictEqual(p.box.readOnly, true, 'пока ждём ответа, поле не правится');
  release();
  await tick();
  assert.strictEqual(p.box.readOnly, false);
});

test('успех: черновик уходит в запущенные, модификаторы по умолчанию, окно скрыто', async () => {
  const p = page();
  p.ctx.onPickerAsk({ cwd: PICKER, wasVisible: false });
  p.ctx.askKeydown(key('Digit4', { altKey: true }));
  p.type('дело');
  await p.ctx.submitAsk();
  assert.strictEqual(p.ctx.askUi.drafts[PICKER], undefined);
  assert.strictEqual(p.box.value, '');
  assert.strictEqual(p.calls('hide_picker').length, 1);
  p.ctx.closeAsk(); // это делает `picker-hidden`
  const [sent] = p.ctx.askUi.pending;
  assert.deepStrictEqual([sent.name, sent.cwd, sent.text, sent.on.autoclose], ['ccfzf-picker', PICKER, 'дело', false]);
  p.ctx.onPickerAsk({ cwd: PICKER, wasVisible: false });
  assert.strictEqual(p.ctx.askOn.autoclose, true, 'после запуска — умолчания');
  assert.strictEqual(p.box.value, '', 'минуты не прошло — текст не возвращается');

  p.ctx.lastSessions = [{ title: 'ccfzf-picker', live: true }];
  p.ctx.forgetSentTasks();
  assert.deepStrictEqual(plain(p.ctx.askUi.pending), []);
});

test('имя не появилось за минуту — следующее открытие возвращает текст', () => {
  const p = page();
  p.ctx.askUi.pending = [{ name: 'home', cwd: HOME, text: 'пропавшая', on: { autoclose: false }, at: Date.now() - 61000 }];
  // Старая закрытая тёзка из истории — не та сессия.
  p.ctx.lastSessions = [{ title: 'home', live: false, mtime: (Date.now() - 86400000) / 1000 }];
  p.ctx.forgetSentTasks();
  assert.strictEqual(p.ctx.askUi.pending.length, 1);
  p.ctx.onPickerAsk({ cwd: PICKER, wasVisible: false });
  assert.strictEqual(p.box.value, '', 'в чужой проект текст не едет');
  p.ctx.closeAsk();
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  assert.strictEqual(p.box.value, 'пропавшая');
  assert.strictEqual(p.ctx.askOn.autoclose, false);
  assert.strictEqual(p.ctx.askError, 'The last task may not have started.');
  assert.deepStrictEqual(plain(p.ctx.askUi.pending), []);
});

test('по списку, снятому до истечения минуты, задача не возвращается — ждём свежий', () => {
  const p = page();
  const at = Date.now() - 120000;
  p.ctx.askUi.pending = [{ name: 'home', cwd: HOME, text: 'отправленная', on: {}, at }];
  p.ctx.lastState = { generated: (at + 5000) / 1000 }; // лежал у скрытого окна
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  assert.strictEqual(p.box.value, '');
  assert.strictEqual(p.ctx.askError, '');
  p.ctx.lastState = { generated: Date.now() / 1000 };
  p.ctx.returnLostTask();
  assert.strictEqual(p.box.value, 'отправленная');
  assert.strictEqual(p.ctx.askError, 'The last task may not have started.');

  p.ctx.askUi.pending = [{ name: 'home-2', cwd: HOME, text: 'вторая', on: {}, at }];
  p.ctx.returnLostTask();
  assert.strictEqual(p.box.value, 'отправленная', 'набранное не затирается');
  assert.strictEqual(p.ctx.askUi.pending.length, 1);
});

test('отказ, пришедший после смены проекта, ждёт у своего', async () => {
  let fail;
  const p = page({ invoke: cmd => cmd === 'new_session' ? new Promise((_, r) => { fail = r; }) : Promise.resolve() });
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  p.type('дело');
  const done = p.ctx.submitAsk();
  p.ctx.closeAsk();
  p.ctx.onPickerAsk({ cwd: PICKER, wasVisible: false });
  await tick();
  fail('boom');
  await done;
  p.ctx.closeAsk();
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  assert.match(p.ctx.askError, /boom/);
  assert.strictEqual(p.ctx.askErrorCwd, HOME);
});

test('сессия, открывшаяся и уже закрывшаяся, считается дошедшей', () => {
  const p = page();
  p.ctx.askUi.pending = [{ name: 'home', cwd: HOME, text: 't', on: {}, at: Date.now() - 61000 }];
  p.ctx.lastSessions = [{ title: 'home', live: false, mtime: (Date.now() - 30000) / 1000 }];
  p.ctx.forgetSentTasks();
  assert.deepStrictEqual(plain(p.ctx.askUi.pending), []);
});

test('отказ и таймаут: окно на месте, текст цел, причина видна', async () => {
  let failure = 'manager at m:1 refused /claude-wt/session-open: status 400: session-open: no cwd';
  const p = page({ invoke: cmd => cmd === 'new_session' ? Promise.reject(failure) : Promise.resolve() });
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  p.type('дело');
  await p.ctx.submitAsk();
  assert.strictEqual(p.ctx.askOpen, true);
  assert.strictEqual(p.box.value, 'дело');
  assert.strictEqual(p.ctx.askError, `Not started: ${failure}. The text is kept, Enter tries again.`);
  assert.strictEqual(p.ctx.askUi.drafts[HOME].text, 'дело');
  assert.strictEqual(p.calls('hide_picker').length, 0);
  assert.deepStrictEqual(plain(p.ctx.askUi.pending), []);
  assert.strictEqual(p.ctx.issuedNames.size, 0, 'имя отказанной сессии свободно');

  failure = 'manager at m:1 refused /claude-wt/session-open: Network Error: timed out reading response';
  await p.ctx.submitAsk();
  assert.strictEqual(p.ctx.askError,
    'No answer from the manager. Check the list before trying again: the session may have started.');

  failure = 'status 400: session-open: unsupported action terminal-prompt';
  await p.ctx.submitAsk();
  assert.match(p.ctx.askError, /update windows11-manager/);
});

test('пустой текст и промпт сверх предела не уходят', async () => {
  const p = page();
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  p.type('   \n ');
  await p.ctx.submitAsk();
  assert.strictEqual(p.ctx.askError, '');
  p.type('я'.repeat(5000));
  await p.ctx.submitAsk();
  assert.strictEqual(p.calls('new_session').length, 0);
  assert.match(p.ctx.askError, /the limit is 8192/);
});

test('без http-адреса менеджера или без менеджера просьба не уходит', async () => {
  for (const options of [{ http: '' }, { action: 'local' }]) {
    const p = page(options);
    p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
    p.type('дело');
    await p.ctx.submitAsk();
    assert.strictEqual(p.calls('new_session').length, 0);
    assert.match(p.ctx.askError, /manager/i);
    assert.strictEqual(p.box.value, 'дело');
  }
});

test('Alt+цифра и Alt+P работают в русской раскладке и ничего не печатают', () => {
  const p = page();
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  const two = key('Digit2', { key: '2', altKey: true });
  assert.strictEqual(p.ctx.askKeydown(two), true);
  assert.strictEqual(two.prevented, true);
  assert.strictEqual(p.ctx.askOn.brainstorming, true);
  const sw = key('KeyP', { key: 'з', altKey: true });
  p.ctx.askKeydown(sw);
  assert.strictEqual(sw.prevented, true);
  assert.strictEqual(p.ctx.askMenu, true);
});

test('кнопка answer одна: чистый текст задачи, скрытая сессия и просьба открыть Answer', async () => {
  const p = page();
  p.ctx.onPickerAsk({ cwd: PICKER, wasVisible: false });
  p.type('дело');
  // Пресета «всё выключено» нет: кнопки снимаются по одной.
  p.ctx.askOn = {};
  p.ctx.askKeydown(key('Digit6', { key: '6', altKey: true }));
  p.ctx.askKeydown(key('Enter'));
  await tick();
  const [sent] = p.calls('new_session');
  assert.strictEqual(sent.prompt, 'дело');
  assert.strictEqual(sent.background, true);
  assert.strictEqual(sent.openAnswer, true);
});

test('answer нет на маке и телефоне, черновик с ней ничего не включает', async () => {
  for (const [os, phone] of [['macos', false], ['windows', true]]) {
    const p = page({ os });
    if (phone) p.classes.add('phone');
    p.ctx.askUi.drafts = { [PICKER]: { text: 'дело', on: { answer: true } } };
    p.ctx.onPickerAsk({ cwd: PICKER, wasVisible: false });
    assert.ok(!p.ctx.askModifiers().some(m => m.name === 'answer'));
    // Не Enter: на телефоне он переносит строку, задачу шлёт кнопка.
    await p.ctx.submitAsk();
    const [sent] = p.calls('new_session');
    assert.strictEqual(sent.openAnswer, false);
  }
});

const enabled = p => Object.keys(p.ctx.askOn).filter(name => p.ctx.askOn[name]);
const DEFAULT_ON = ['create-task', 'autopilot', 'autoclose'];

/**
 * Окно с `answersPersistent`: черновик — как оставил прошлый раз. `ask.background`
 * выключен, чтобы скрытый старт задавала только `answer`.
 */
function persistentPage(draft) {
  const p = page();
  p.ctx.CONFIG = normalizeConfig({ windowHost: 'pc', answersPersistent: true, ask: { background: false } });
  if (draft) p.ctx.askUi.drafts = { [HOME]: { text: 'дело', ...draft } };
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  p.type('дело');
  return p;
}

test('answersPersistent: кнопки answer нет, ни в подсказке, ни по Alt+6', () => {
  const p = persistentPage();
  const { html, lines } = help(p);
  assert.doesNotMatch(html, /data-mod="answer"/);
  assert.match(html, /data-mod="autoclose"/);
  assert.ok(!lines.includes('Alt+6 — answer'));
  const six = key('Digit6', { key: '6', altKey: true });
  p.ctx.askKeydown(six);
  assert.strictEqual(six.prevented, false);
  assert.strictEqual(p.ctx.askOn.answer, false);
});

test('answersPersistent: quick и router по-прежнему прячут старт и просят Answer', async () => {
  for (const [code, ru] of [['KeyO', 'щ'], ['KeyR', 'к']]) {
    const p = persistentPage();
    ctrl(p, code, ru);
    p.ctx.askKeydown(key('Enter'));
    await tick();
    const [sent] = p.calls('new_session');
    assert.strictEqual(sent.background, true, code);
    assert.strictEqual(sent.openAnswer, true, code);
  }
});

test('answersPersistent: answer берётся из пресета, а не из черновика', async () => {
  for (const [preset, answer] of [['quick', true], ['default', false]]) {
    const p = persistentPage({ preset, on: { answer: !answer } });
    p.ctx.askKeydown(key('Enter'));
    await tick();
    const [sent] = p.calls('new_session');
    assert.strictEqual(sent.openAnswer, answer, preset);
    assert.strictEqual(Boolean(sent.background), answer, preset);
  }
});

test('answersPersistent, включённый при открытом окне, отменяет нажатую answer', async () => {
  const p = page();
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  p.type('дело');
  p.ctx.askKeydown(key('Digit6', { key: '6', altKey: true }));
  assert.strictEqual(p.ctx.askOn.answer, true);
  p.ctx.CONFIG = normalizeConfig({ windowHost: 'pc', answersPersistent: true });
  p.ctx.askKeydown(key('Enter'));
  await tick();
  assert.strictEqual(p.calls('new_session')[0].openAnswer, false);
});

test('Ctrl+O, R, N, F и D выбирают пресет и в русской раскладке, черновик его помнит', () => {
  const p = page();
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  assert.strictEqual(p.ctx.askPreset, 'default');
  p.type('дело');
  for (const [code, ru, name, want] of [
    ['KeyN', 'т', 'new-task', ['create-task', 'autoclose']],
    ['KeyF', 'а', 'full', ['create-task', 'brainstorming', 'autopilot', 'autoclose']],
    ['KeyD', 'в', 'default', DEFAULT_ON],
    ['KeyR', 'к', 'router', ['answer']],
    ['KeyO', 'щ', 'quick', ['autoclose', 'answer']],
    // Повторное нажатие ничего не меняет.
    ['KeyO', 'щ', 'quick', ['autoclose', 'answer']],
  ]) {
    const e = key(code, { key: ru, ctrlKey: true });
    assert.strictEqual(p.ctx.askKeydown(e), true);
    assert.strictEqual(e.prevented, true, code);
    assert.strictEqual(p.ctx.askPreset, name, code);
    assert.deepStrictEqual(enabled(p), want, code);
    p.ctx.timer();
    assert.deepStrictEqual(plain(p.ctx.askUi.drafts[HOME].on), plain(p.ctx.askOn), code);
    assert.strictEqual(p.ctx.askUi.drafts[HOME].preset, name, code);
  }
});

test('Ctrl+B в окне ввода ничего не меняет, но до списка и webview не доходит', () => {
  const p = page();
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  const before = plain([p.ctx.askPreset, p.ctx.askOn]);
  const e = key('KeyB', { key: 'и', ctrlKey: true });
  assert.strictEqual(p.ctx.askKeydown(e), true);
  assert.strictEqual(e.prevented, true);
  assert.deepStrictEqual(plain([p.ctx.askPreset, p.ctx.askOn]), before);
});

test('пресет молчит с лишним модификатором, в списке проектов и пока задача отправляется', () => {
  const p = page();
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  const before = plain([p.ctx.askPreset, p.ctx.askOn]);
  const press = extra => p.ctx.askKeydown(key('KeyN', { ctrlKey: true, ...extra }));
  for (const extra of [{ shiftKey: true }, { altKey: true }, { metaKey: true }, { ctrlKey: false, metaKey: true }]) {
    press(extra);
  }
  p.ctx.toggleAskMenu();
  press();
  p.ctx.toggleAskMenu();
  p.ctx.askSending = true;
  press();
  assert.deepStrictEqual(plain([p.ctx.askPreset, p.ctx.askOn]), before);
});

// ── Пресеты: промпт, модель, effort ─────────────────────────────────────

/** Окно home с набранной задачей; `config` — поверх обычного. */
function presetPage(text = 'дело', config = {}, options) {
  const p = page(options);
  p.ctx.CONFIG = normalizeConfig({ windowHost: 'pc', ...config });
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  p.type(text);
  return p;
}

const ctrl = (p, code, ru) => p.ctx.askKeydown(key(code, { key: ru, ctrlKey: true }));

test('Ctrl+R и Enter шлют одну просьбу с промптом, моделью и effort пресета router', async () => {
  const p = presetPage('кто');
  ctrl(p, 'KeyR', 'к');
  p.ctx.askKeydown(key('Enter'));
  await tick();
  assert.deepStrictEqual(p.calls('new_session'), [{
    cwd: HOME, name: 'home', http: 'manager:9722', noAutoplace: false,
    prompt: '/router-sessions кто', background: true, openAnswer: true, model: 'opus', effort: 'low',
  }]);
});

test('Ctrl+Enter и Ctrl+Shift+Enter главнее модели пресета, effort остаётся', async () => {
  for (const [shiftKey, model] of [[false, 'opus'], [true, 'fable']]) {
    const p = presetPage('дело', { projectHotkeyShiftModel: 'opus', ask: { strongModel: 'fable' } });
    ctrl(p, 'KeyN', 'т');
    p.ctx.askKeydown(key('Enter', { ctrlKey: true, shiftKey }));
    await tick();
    const [sent] = p.calls('new_session');
    assert.strictEqual(sent.model, model);
    assert.strictEqual(sent.effort, 'medium');
  }
});

test('quick и default ключей model и effort не шлют', async () => {
  for (const [code, ru] of [['KeyO', 'щ'], ['KeyD', 'в']]) {
    const p = presetPage();
    ctrl(p, code, ru);
    p.ctx.askKeydown(key('Enter'));
    await tick();
    const [sent] = p.calls('new_session');
    assert.ok(!('model' in sent) && !('effort' in sent), code);
  }
});

/** Обработчик щелчка по колонке пресетов — как он стоит на странице. */
function presetClick(p) {
  const found = SESSIONS_HTML.match(/\n {2}askPresetsEl\.addEventListener\('click', [\s\S]*?\n {2}\}\);\n/);
  assert.ok(found, 'обработчик щелчка #ask-presets не найден в sessions.html');
  let handler;
  p.ctx.askPresetsEl.addEventListener = (name, fn) => { handler = fn; };
  vm.runInContext(found[0], p.ctx);
  return (preset, detail = 1) => handler({ detail, target: { closest: () => ({ dataset: { preset } }) } });
}

test('щелчок по пресету только выбирает, двойной отправляет один раз', async () => {
  const p = presetPage('кто');
  const click = presetClick(p);
  click('router');
  await tick();
  assert.strictEqual(p.ctx.askPreset, 'router');
  assert.deepStrictEqual(enabled(p), ['answer']);
  assert.strictEqual(p.calls('new_session').length, 0);
  // Второй щелчок по другому пресету — не двойной: только выбор.
  click('quick', 2);
  await tick();
  assert.strictEqual(p.ctx.askPreset, 'quick');
  assert.strictEqual(p.calls('new_session').length, 0);
  click('router');
  const focused = p.box.focused;
  click('router', 2);
  click('router', 3);
  await tick();
  assert.strictEqual(p.calls('new_session').length, 1);
  assert.strictEqual(p.calls('new_session')[0].model, 'opus');
  assert.ok(p.box.focused > focused, 'фокус возвращается в поле');
});

test('двойной щелчок с пустым полем и во время отправки ничего не шлёт', async () => {
  // Шаблон router делает из пустого поля непустой промпт: проверяется набранное.
  const empty = presetPage('  ');
  const click = presetClick(empty);
  click('router');
  click('router', 2);
  await tick();
  assert.strictEqual(empty.calls('new_session').length, 0);

  const p = presetPage('дело', {}, { invoke: cmd => cmd === 'new_session' ? new Promise(() => {}) : Promise.resolve() });
  const again = presetClick(p);
  p.ctx.askKeydown(key('Enter'));
  await tick();
  again('router');
  again('router', 2);
  await tick();
  assert.strictEqual(p.ctx.askPreset, 'default', 'пока отправляется, пресет не меняется');
  assert.strictEqual(p.calls('new_session').length, 1);
});

test('пока открыт список проектов, щелчок и двойной щелчок по пресету ничего не делают', async () => {
  const p = presetPage('кто');
  const click = presetClick(p);
  p.ctx.toggleAskMenu();
  const on = plain(p.ctx.askOn);
  const focused = p.box.focused;
  // Выбранный default: второй щелчок по нему отправил бы задачу в прежний проект.
  click('default');
  click('default', 2);
  click('router');
  click('router', 2);
  await tick();
  assert.strictEqual(p.calls('new_session').length, 0);
  assert.strictEqual(p.ctx.askPreset, 'default');
  assert.deepStrictEqual(plain(p.ctx.askOn), on);
  assert.strictEqual(p.box.focused, focused, 'фокус остаётся в списке проектов');
});

test('двойной щелчок по выбранному пресету сбрасывает кнопки, нажатые руками, а Enter шлёт с ними', async () => {
  const double = (p, click) => { click('router'); click('router', 2); };
  const enter = p => p.ctx.askKeydown(key('Enter'));
  for (const [send, want] of [[double, '/router-sessions кто'], [enter, '/router-sessions кто\n\n/brainstorming']]) {
    const p = presetPage('кто');
    const click = presetClick(p);
    click('router');
    p.ctx.askKeydown(key('Digit2', { key: '2', altKey: true }));
    send(p, click);
    await tick();
    assert.deepStrictEqual(p.calls('new_session').map(c => c.prompt), [want]);
  }
});

test('кнопка после пресета меняет только свой флаг: промпт, модель и effort остаются', async () => {
  const p = presetPage('кто');
  ctrl(p, 'KeyR', 'к');
  p.ctx.askKeydown(key('Digit2', { key: '2', altKey: true }));
  assert.strictEqual(p.ctx.askPreset, 'router');
  assert.deepStrictEqual(enabled(p), ['brainstorming', 'answer']);
  p.ctx.askKeydown(key('Enter'));
  await tick();
  const [sent] = p.calls('new_session');
  assert.deepStrictEqual([sent.prompt, sent.model, sent.effort],
    ['/router-sessions кто\n\n/brainstorming', 'opus', 'low']);
});

test('черновик с пресетом открывается с ним, после запуска — default', async () => {
  const p = page();
  p.ctx.askUi.drafts = { [HOME]: { text: 'кто', on: { brainstorming: true }, preset: 'router' } };
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  assert.strictEqual(p.ctx.askPreset, 'router');
  assert.deepStrictEqual(enabled(p), ['brainstorming', 'answer']);
  await p.ctx.submitAsk();
  assert.strictEqual(p.ctx.askUi.pending[0].preset, 'router');
  assert.strictEqual(p.ctx.askPreset, 'default');
  assert.deepStrictEqual(enabled(p), DEFAULT_ON);
});

test('потерянная задача возвращается со своим пресетом', () => {
  const p = page();
  p.ctx.askUi.pending = [{ name: 'home', cwd: HOME, text: 'кто', on: { answer: true }, preset: 'router', at: Date.now() - 61000 }];
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  assert.strictEqual(p.box.value, 'кто');
  assert.strictEqual(p.ctx.askPreset, 'router');
  assert.strictEqual(p.ctx.askUi.drafts[HOME].preset, 'router');
});

test('пресет не из этого проекта — default: ни модели, ни кнопок того пресета', async () => {
  const p = presetPage();
  ctrl(p, 'KeyN', 'т');
  p.ctx.switchAsk(PICKER);
  assert.strictEqual(p.box.value, 'дело');
  assert.strictEqual(p.ctx.askPreset, 'default');
  assert.strictEqual(p.ctx.askOn.autopilot, true, 'кнопки new-task с черновиком не приехали');
  const before = plain(p.ctx.askOn);
  ctrl(p, 'KeyN', 'т');
  assert.strictEqual(p.ctx.askPreset, 'default');
  assert.deepStrictEqual(plain(p.ctx.askOn), before);
  await p.ctx.submitAsk();
  const [sent] = p.calls('new_session');
  assert.ok(!('model' in sent) && !('effort' in sent));
});

test('пресета default в конфиге нет — ничего не выбрано, кнопки по умолчанию', async () => {
  const p = presetPage('дело', { ask: { presets: [{ name: 'only', key: 'Ctrl+O', toggles: [], model: 'haiku' }] } });
  assert.strictEqual(p.ctx.askPreset, '');
  assert.deepStrictEqual(enabled(p), DEFAULT_ON);
  await p.ctx.submitAsk();
  assert.ok(!('model' in p.calls('new_session')[0]));
  assert.strictEqual(p.ctx.askPreset, '');
  assert.deepStrictEqual(enabled(p), DEFAULT_ON);
});

test('ask.background: false — сессия открывается видимой и без слова background', async () => {
  const p = presetPage('дело', { ask: { background: false } });
  p.ctx.askKeydown(key('Enter'));
  await tick();
  const [sent] = p.calls('new_session');
  assert.strictEqual(sent.background, false);
  assert.strictEqual(sent.prompt, 'дело\n\n/create-task\n/head-session autopilot autoclose');
});

/** Настоящий paintAsk на стенде: что уходит в панель и в колонку. */
function paint(p) {
  Object.assign(p.ctx, {
    askBar: { innerHTML: '' }, askCorner: { innerHTML: '' }, askBarHtml: '', askErr: {}, askMenuEl: {}, askPresetsHtml: '', askAgentsHtml: '',
    windowIcons: {}, windowIconHtml: () => '', fitAsk: () => {}, requestWindowIcons: () => {},
  });
  vm.runInContext(sourceOf('paintAsk'), p.ctx);
  p.ctx.paintAsk();
}

test('колонка: имя, модель, effort и клавиша; выбранный отмечен; значения из конфига экранированы', () => {
  const p = presetPage();
  ctrl(p, 'KeyN', 'т');
  paint(p);
  const html = p.ctx.askPresetsEl.innerHTML;
  assert.strictEqual(p.ctx.askPresetsEl.hidden, false);
  const rows = [...html.matchAll(/data-preset="([^"]*)" aria-pressed="(\w+)"><span>[^<]*<\/span><small>([^<]*)<\/small>/g)]
    .map(m => m.slice(1));
  assert.deepStrictEqual(rows, [
    ['quick', 'false', '^O'], ['router', 'false', 'opus low · ^R'], ['new-task', 'true', 'sonnet medium · ^N'],
    ['full', 'false', '^F'], ['default', 'false', '^D'],
  ]);

  const raw = presetPage();
  // Мимо normalizePresets: страница не должна надеяться на его проверки.
  raw.ctx.CONFIG = { ...raw.ctx.CONFIG, ask: { ...raw.ctx.CONFIG.ask, presets: [
    { name: '<b>"n"', key: '', toggles: [], prompt: '', model: '<m>', effort: '<e>', projects: null },
  ] } };
  paint(raw);
  assert.doesNotMatch(raw.ctx.askPresetsEl.innerHTML, /<b>|<m>|<e>/);
  assert.match(raw.ctx.askPresetsEl.innerHTML, /&#60;m&#62; &#60;e&#62;/);

  const none = presetPage('дело', { ask: { presets: [] } });
  paint(none);
  assert.strictEqual(none.ctx.askPresetsEl.hidden, true);
});

test('на телефоне у пресета нет клавиши, модель и effort остаются', () => {
  const p = presetPage();
  p.classes.add('phone');
  paint(p);
  const meta = [...p.ctx.askPresetsEl.innerHTML.matchAll(/<small>([^<]*)<\/small>/g)].map(m => m[1]);
  assert.deepStrictEqual(meta, ['', 'opus low', 'sonnet medium', '', '']);
});

test('высота окна не меньше колонки пресетов; строкой под полем — прибавляется', () => {
  for (const [flexDirection, column, want] of [['row', 200, 202], ['row', 40, 82], ['column', 60, 142]]) {
    const p = page();
    p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
    Object.assign(p.ctx, {
      askErr: { hidden: true }, askBar: { hidden: false, offsetHeight: 36 }, askMenuEl: { hidden: true },
      askSkillsEl: { hidden: true },
      askPresetsEl: { hidden: false, offsetHeight: column, scrollHeight: column },
      getComputedStyle: () => ({ marginBottom: '0px', flexDirection }),
    });
    Object.assign(p.box, { style: {}, scrollHeight: 44 });
    vm.runInContext(sourceOf('fitAsk'), p.ctx);
    p.ctx.fitAsk();
    assert.deepStrictEqual(p.calls('set_ask_height'), [{ height: want }], `${flexDirection} ${column}`);
  }
});

test('Shift+Enter — новая строка; Esc закрывает сначала список, потом окно', () => {
  const p = page();
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  p.type('черновик');
  const newline = key('Enter', { shiftKey: true });
  assert.strictEqual(p.ctx.askKeydown(newline), true);
  assert.strictEqual(newline.prevented, false);
  p.ctx.toggleAskMenu();
  p.ctx.askKeydown(key('Escape'));
  assert.strictEqual(p.ctx.askMenu, false);
  assert.strictEqual(p.calls('hide_picker').length, 0);
  p.ctx.askKeydown(key('Escape'));
  assert.strictEqual(p.calls('hide_picker').length, 1);
  assert.strictEqual(p.ctx.askUi.drafts[HOME].text, 'черновик');
});

test('список проектов: фильтр, стрелки и Enter выбирают проект', () => {
  const p = page();
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  p.ctx.toggleAskMenu();
  p.ctx.askFilterEl.value = 'ccf';
  assert.deepStrictEqual(plain(p.ctx.askProjects().map(r => r.label)), ['ccfzf-picker']);
  p.ctx.askKeydown(key('Enter'));
  assert.strictEqual(p.ctx.askCwd, PICKER);
  assert.strictEqual(p.ctx.askMenu, false);
});

test('фильтр проектов — общий: слова в любом порядке и русская раскладка', () => {
  const p = page();
  const found = (value) => {
    p.ctx.askFilterEl.value = value;
    return plain(p.ctx.askProjects().map(r => r.label));
  };
  assert.deepStrictEqual(found('picker js'), ['ccfzf-picker']);
  assert.deepStrictEqual(found('зшслук'), ['ccfzf-picker']);
  assert.deepStrictEqual(found(''), ['home', 'ccfzf-picker']);
});

test('Ctrl+W и Ctrl+R не доходят до webview, правка текста доходит', () => {
  const p = page();
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  for (const code of ['KeyW', 'KeyR', 'KeyP']) {
    const e = key(code, { ctrlKey: true });
    assert.strictEqual(p.ctx.askKeydown(e), true);
    assert.strictEqual(e.prevented, true, code);
  }
  for (const code of ['KeyA', 'KeyV', 'ArrowLeft', 'Backspace']) {
    const e = key(code, { ctrlKey: true });
    p.ctx.askKeydown(e);
    assert.strictEqual(e.prevented, false, code);
  }
});

test('черновик пишется с задержкой, пока окно открыто', () => {
  const p = page();
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  const before = p.saved();
  p.type('по ходу');
  p.ctx.saveAskDraftSoon();
  assert.strictEqual(p.saved(), before);
  p.ctx.timer();
  assert.strictEqual(p.saved(), before + 1);
  assert.strictEqual(p.ctx.askUi.drafts[HOME].text, 'по ходу');
});

test('закрытое окно не перехватывает клавиши', () => {
  const p = page();
  assert.strictEqual(p.ctx.askKeydown(key('Enter')), false);
});

/** Окно с настроенной моделью Ctrl+Enter, уже с набранной задачей. */
function altPage(model = 'opus', options) {
  const p = page(options);
  p.ctx.CONFIG = normalizeConfig({ windowHost: 'pc', projectHotkeyShiftModel: model });
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  p.type('дело');
  return p;
}

const ctrlEnter = (extra = {}) => key('Enter', { ctrlKey: true, ...extra });

test('Ctrl+Enter шлёт тот же запуск с моделью из projectHotkeyShiftModel, один раз', async () => {
  for (const code of ['Enter', 'NumpadEnter']) {
    let release;
    const p = altPage('opus', { invoke: cmd => cmd === 'new_session' ? new Promise(r => { release = r; }) : Promise.resolve() });
    // Фокус на кнопке, пришли Tab-ом: Ctrl+Enter — всё равно запуск.
    const e = key(code, { ctrlKey: true, target: { tagName: 'BUTTON' } });
    assert.strictEqual(p.ctx.askKeydown(e), true);
    assert.strictEqual(e.prevented, true);
    p.ctx.askKeydown(ctrlEnter());
    p.ctx.askKeydown(key('Enter'));
    await tick();
    const sent = p.calls('new_session');
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(sent[0].model, 'opus');
    assert.strictEqual(sent[0].prompt, 'дело\n\n/create-task\n/head-session autopilot autoclose background');
    assert.strictEqual(sent[0].background, true);
    release();
    await tick();
  }
});

test('Enter при настроенной модели ключа model не шлёт', async () => {
  const p = altPage();
  p.ctx.askKeydown(key('Enter'));
  await tick();
  const [sent] = p.calls('new_session');
  assert.ok(!('model' in sent));
});

test('Ctrl+Enter не запускает: нет модели, повтор клавиши, лишний модификатор', () => {
  const none = altPage('');
  const e = ctrlEnter();
  assert.strictEqual(none.ctx.askKeydown(e), true);
  assert.strictEqual(e.prevented, true, 'и новой строки в поле нет');
  assert.strictEqual(none.calls('new_session').length, 0);

  const p = altPage();
  for (const extra of [{ repeat: true }, { shiftKey: true }, { altKey: true }, { metaKey: true }]) {
    p.ctx.askKeydown(ctrlEnter(extra));
  }
  p.ctx.askKeydown(key('Enter', { metaKey: true }));
  assert.strictEqual(p.calls('new_session').length, 0);
});

test('в открытом списке проектов Ctrl+Enter выбирает проект, а не запускает', () => {
  const p = altPage();
  p.ctx.toggleAskMenu();
  p.ctx.askFilterEl.value = 'ccf';
  p.ctx.askKeydown(ctrlEnter());
  assert.strictEqual(p.ctx.askCwd, PICKER);
  assert.strictEqual(p.calls('new_session').length, 0);
});

test('отказ запуска с моделью зовёт повторить Ctrl+Enter', async () => {
  const p = altPage('opus', { invoke: cmd => cmd === 'new_session' ? Promise.reject('boom') : Promise.resolve() });
  p.ctx.askKeydown(ctrlEnter());
  await tick();
  assert.strictEqual(p.ctx.askError, 'Not started: boom. The text is kept, Ctrl+Enter tries again.');
  assert.strictEqual(p.box.value, 'дело');
});

/** Окно с моделью Ctrl+Shift+Enter (`ask.strongModel`), уже с набранной задачей. */
function strongPage(extra = {}, options) {
  const p = page(options);
  p.ctx.CONFIG = normalizeConfig({ windowHost: 'pc', ask: { strongModel: 'fable' }, ...extra });
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  p.type('дело');
  return p;
}

const strongEnter = (extra = {}) => key('Enter', { ctrlKey: true, shiftKey: true, ...extra });

test('Ctrl+Shift+Enter шлёт тот же запуск на ask.strongModel, один раз', async () => {
  for (const code of ['Enter', 'NumpadEnter']) {
    let release;
    const p = strongPage({}, { invoke: cmd => cmd === 'new_session' ? new Promise(r => { release = r; }) : Promise.resolve() });
    const e = key(code, { ctrlKey: true, shiftKey: true, target: { tagName: 'BUTTON' } });
    assert.strictEqual(p.ctx.askKeydown(e), true);
    assert.strictEqual(e.prevented, true);
    p.ctx.askKeydown(strongEnter());
    p.ctx.askKeydown(key('Enter'));
    await tick();
    const sent = p.calls('new_session');
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(sent[0].model, 'fable');
    assert.strictEqual(sent[0].prompt, 'дело\n\n/create-task\n/head-session autopilot autoclose background');
    assert.strictEqual(sent[0].background, true);
    release();
    await tick();
  }
});

test('Ctrl+Shift+Enter не подменяет модель запасной, даже совпавшую с основной', async () => {
  const p = strongPage({ projectHotkeyShiftModel: 'opus', projectHotkeyBackupModel: 'sonnet' });
  p.ctx.lastState = { generated: Date.now() / 1000, defaultModel: 'fable' };
  p.ctx.askKeydown(strongEnter());
  await tick();
  assert.strictEqual(p.calls('new_session')[0].model, 'fable');
});

test('Ctrl+Shift+Enter не запускает: нет модели, повтор клавиши, Alt или Meta', () => {
  const none = altPage();
  const e = strongEnter();
  assert.strictEqual(none.ctx.askKeydown(e), true);
  assert.strictEqual(e.prevented, true, 'и новой строки в поле нет');
  assert.strictEqual(none.calls('new_session').length, 0);

  const p = strongPage();
  for (const extra of [{ repeat: true }, { altKey: true }, { metaKey: true }]) {
    p.ctx.askKeydown(strongEnter(extra));
  }
  p.ctx.askKeydown(key('Enter', { shiftKey: true }));
  assert.strictEqual(p.calls('new_session').length, 0);
});

test('в открытом списке проектов Ctrl+Shift+Enter выбирает проект, а не запускает', () => {
  const p = strongPage();
  p.ctx.toggleAskMenu();
  p.ctx.askFilterEl.value = 'ccf';
  p.ctx.askKeydown(strongEnter());
  assert.strictEqual(p.ctx.askCwd, PICKER);
  assert.strictEqual(p.calls('new_session').length, 0);
});

test('отказ зовёт повторить ту же клавишу и при одной модели на обеих', async () => {
  const options = { invoke: cmd => cmd === 'new_session' ? Promise.reject('boom') : Promise.resolve() };
  for (const [e, again] of [[strongEnter(), 'Ctrl+Shift+Enter'], [ctrlEnter(), 'Ctrl+Enter']]) {
    const p = strongPage({ projectHotkeyShiftModel: 'fable' }, options);
    p.ctx.askKeydown(e);
    await tick();
    assert.strictEqual(p.ctx.askError, `Not started: boom. The text is kept, ${again} tries again.`);
    assert.strictEqual(p.box.value, 'дело');
  }
});

/** Подсказка окна и модель справочника клавиш — то, что видит человек. */
function shownModels(p) {
  let reference;
  Object.assign(p.ctx, {
    askBar: { innerHTML: '' }, askCorner: { innerHTML: '' }, askBarHtml: '', askErr: {}, askMenuEl: {}, askPresetsHtml: '', askAgentsHtml: '',
    windowIcons: {}, windowIconHtml: () => '', escapeHtml: s => String(s), fitAsk: () => {}, requestWindowIcons: () => {},
    trackerIsHere: () => false, answersHere: () => true, chatHere: () => false, hotkeysTaken: [], search: { blur() {} },
    keysRows: {}, keysBackdrop: { classList: { add() {} }, setAttribute() {} },
  });
  p.ctx.window.KeyReference = { ...KeyReference, buildKeyReference: o => { reference = o.askModel; return []; } };
  vm.runInContext(['paintAsk', 'openKeys'].map(sourceOf).join('\n'), p.ctx);
  p.ctx.paintAsk();
  p.ctx.openKeys();
  return [p.ctx.askCorner.innerHTML.match(/Ctrl\+Enter — Start it on ([^\n"]+)/)?.[1], reference];
}

test('альтернативная совпала с основной — Ctrl+Enter берёт запасную, и подсказка с ней же', async () => {
  const p = page();
  p.ctx.CONFIG = normalizeConfig({ windowHost: 'pc', projectHotkeyShiftModel: 'opus', projectHotkeyBackupModel: 'sonnet' });
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  // Основная сменилась между двумя нажатиями — без перечитывания конфига.
  for (const [defaultModel, want] of [['opus', 'sonnet'], ['claude-sonnet-5-6', 'opus']]) {
    p.ctx.lastState = { generated: Date.now() / 1000, defaultModel };
    assert.deepStrictEqual(shownModels(p), [want, want], defaultModel);
    p.ctx.askOpen = true;
    p.type('дело');
    p.ctx.askKeydown(ctrlEnter());
    await tick();
    assert.strictEqual(p.calls('new_session').at(-1).model, want, defaultModel);
  }
  p.type('дело');
  p.ctx.askKeydown(key('Enter'));
  await tick();
  assert.ok(!('model' in p.calls('new_session').at(-1)), 'Enter по-прежнему без модели');
});

/** Подсказка знака «?» построчно и весь HTML панели. */
function help(p) {
  paint(p);
  const html = p.ctx.askCorner.innerHTML;
  const [, title, label] = html.match(/class="ask-help" role="img" title="([^"]*)" aria-label="([^"]*)">\?</) || [];
  assert.strictEqual(label, title, html);
  return { html: p.ctx.askBar.innerHTML + html, lines: title.split('\n') };
}

test('клавиши окна названы подсказкой знака «?», на панели их нет', () => {
  for (const model of ['opus', '']) {
    const { html, lines } = help(altPage(model));
    assert.deepStrictEqual(lines, [
      'Enter — Start a session with the task',
      ...(model ? ['Ctrl+Enter — Start it on opus'] : []),
      'Shift+Enter — New line',
      '/ — Suggest a skill of the project (Tab or Enter inserts)', '@ — Mention a live session (Tab or Enter inserts)',
    'Esc — Close the open list, then hide (the text is kept)',
      'Alt+P — Change the project',
      'Alt+A — Next agent',
      'Alt+1 — create-task', 'Alt+2 — brainstorming', 'Alt+3 — autopilot', 'Alt+4 — autoclose', 'Alt+6 — answer',
      'Ctrl+O — Preset quick', 'Ctrl+R — Preset router', 'Ctrl+N — Preset new-task', 'Ctrl+F — Preset full',
      'Ctrl+D — Preset default',
      'Double click — Start with the preset',
    ]);
    assert.doesNotMatch(html, /ask-keys|ask-n\b|\(Alt\+P\)/);
    assert.match(html, /title="Change project"/);
  }
  const p = page();
  p.ctx.onPickerAsk({ cwd: PICKER, wasVisible: false });
  const lines = help(p).lines;
  assert.ok(!lines.includes('Alt+1 — create-task'), 'скрытый в проекте модификатор не назван');
  assert.ok(!lines.includes('Ctrl+N — Preset new-task'), 'и скрытый пресет тоже');
});

test('подсказка и справочник называют Ctrl+Shift+Enter только при заданной модели', () => {
  const lines = help(strongPage({ projectHotkeyShiftModel: 'opus' })).lines;
  assert.deepStrictEqual(lines.slice(1, 4), ['Ctrl+Enter — Start it on opus', 'Ctrl+Shift+Enter — Start it on fable', 'Shift+Enter — New line']);
  assert.strictEqual(help(strongPage()).lines[1], 'Ctrl+Shift+Enter — Start it on fable');
  assert.ok(!help(altPage()).lines.some(l => l.startsWith('Ctrl+Shift+Enter')));

  const p = strongPage();
  let asked;
  p.ctx.window.KeyReference = { ...KeyReference, buildKeyReference: o => { asked = o.askStrongModel; return []; } };
  Object.assign(p.ctx, {
    answersHere: () => true, chatHere: () => false, trackerIsHere: () => false, hotkeysTaken: [], search: { blur() {} },
    keysRows: {}, keysBackdrop: { classList: { add() {} }, setAttribute() {} },
  });
  vm.runInContext(sourceOf('openKeys'), p.ctx);
  p.ctx.openKeys();
  assert.strictEqual(asked, 'fable');
});

const SKILLS = [
  { name: 'do-task', description: 'Run the task', scope: 'project' },
  { name: 'prepare-task', description: '<b>"x"&', scope: 'project' },
  { name: 'do', description: '', scope: 'user' },
];

/** Окно с приехавшим списком скиллов. */
async function withSkills(reply = () => Promise.resolve({ skills: SKILLS })) {
  const p = page({ invoke: (cmd, args) => cmd === 'list_skills' ? reply(args) : Promise.resolve() });
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  await tick();
  p.type('/');
  return p;
}

const press = (p, code, extra) => { const e = key(code, extra); p.ctx.askKeydown(e); return e; };
const names = p => [...p.ctx.askSkillsEl.innerHTML.matchAll(/data-key="([^"]*)"/g)].map(m => m[1]);
const current = p => p.ctx.askSkillsEl.innerHTML.match(/data-key="([^"]*)" class="cur"/)?.[1];

test('открытие и смена проекта просят скиллы; прошлый список виден сразу и обновляется', async () => {
  let fresh = SKILLS;
  const p = await withSkills(() => Promise.resolve({ skills: fresh }));
  assert.deepStrictEqual(p.calls('list_skills'), [{ source: '', cwd: HOME }]);
  p.ctx.switchAsk(PICKER);
  await tick();
  assert.deepStrictEqual(p.calls('list_skills')[1], { source: '', cwd: PICKER });
  p.ctx.closeAsk();
  fresh = [{ name: 'new-one', description: '' }];
  p.ctx.openAsk(HOME);
  p.type('/');
  p.ctx.paintAskSkills();
  assert.deepStrictEqual(names(p), ['do-task', 'prepare-task', 'do'], 'до ответа — прошлый');
  await tick();
  assert.deepStrictEqual(names(p), ['new-one']);
});

test('опоздавший ответ прежнего проекта не меняет список текущего', async () => {
  const waiting = {};
  const p = page({ invoke: (cmd, args) => cmd === 'list_skills'
    ? new Promise(r => { waiting[args.cwd] = r; }) : Promise.resolve() });
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  p.ctx.switchAsk(PICKER);
  p.type('/');
  waiting[PICKER]({ skills: [{ name: 'mine', description: '' }] });
  await tick();
  waiting[HOME]({ skills: SKILLS });
  await tick();
  p.ctx.paintAskSkills();
  assert.deepStrictEqual(names(p), ['mine']);
});

test('отказ list_skills: списка нет, ошибки на экране нет, причина в журнале', async () => {
  const p = await withSkills(() => Promise.reject('ccfzf exited with 2'));
  p.ctx.paintAskSkills();
  assert.strictEqual(p.ctx.askSkillsEl.hidden, true);
  assert.strictEqual(p.ctx.askError, '');
  assert.match(p.calls('page_log')[0].line, /skills of .*ccfzf exited with 2/);
});

test('список открыт: стрелки по кругу, Tab и Enter вставляют и не запускают', async () => {
  const p = await withSkills();
  p.ctx.paintAskSkills();
  assert.strictEqual(current(p), 'do-task');
  assert.strictEqual(press(p, 'ArrowUp').prevented, true);
  assert.strictEqual(current(p), 'do');
  press(p, 'ArrowDown');
  press(p, 'ArrowDown');
  assert.strictEqual(press(p, 'Tab').prevented, true);
  assert.strictEqual(p.box.value, '/prepare-task ');
  assert.strictEqual(p.ctx.askSkillsEl.hidden, true, 'после вставки список закрыт');
  p.type('сделай /pre');
  press(p, 'Enter');
  assert.strictEqual(p.box.value, 'сделай /prepare-task ');
  assert.strictEqual(p.calls('new_session').length, 0);
});

test('имя набрано целиком — Enter запускает, после стрелок вставляет', async () => {
  const p = await withSkills();
  p.type('/do');
  p.ctx.paintAskSkills();
  assert.strictEqual(current(p), 'do', 'набранное целиком подсвечено');
  press(p, 'ArrowDown');
  press(p, 'Enter');
  assert.strictEqual(p.box.value, '/do-task ');
  assert.strictEqual(p.calls('new_session').length, 0);
  p.type('и /do');
  press(p, 'Enter');
  await tick();
  assert.strictEqual(p.calls('new_session').length, 1);
});

test('путь, Ctrl+Enter и Shift+Enter список не перехватывает', async () => {
  const p = await withSkills();
  p.type('/srv/demo/x');
  p.ctx.paintAskSkills();
  assert.strictEqual(p.ctx.askSkillsEl.hidden, true);
  p.type('/pre');
  assert.strictEqual(press(p, 'Enter', { shiftKey: true }).prevented, false, 'перевод строки — полю');
  assert.strictEqual(p.box.value, '/pre');
  press(p, 'Enter', { ctrlKey: true });
  assert.strictEqual(p.box.value, '/pre', 'не вставка');
});

test('Esc закрывает только список, пока набирается то же слово; второй Esc прячет окно', async () => {
  const p = await withSkills();
  p.type('/p');
  press(p, 'Escape');
  assert.strictEqual(p.ctx.askSkillsEl.hidden, true);
  assert.strictEqual(p.calls('hide_picker').length, 0);
  p.type('/pr');
  p.ctx.paintAskSkills();
  assert.strictEqual(p.ctx.askSkillsEl.hidden, true);
  press(p, 'Escape');
  assert.strictEqual(p.calls('hide_picker').length, 1);
  p.type('');
  p.ctx.paintAskSkills();
  p.type('/');
  p.ctx.paintAskSkills();
  assert.strictEqual(p.ctx.askSkillsEl.hidden, false, 'новое слово — список снова');
});

test('список закрыт: Tab и стрелки не перехвачены; меню проектов список гасит', async () => {
  const p = await withSkills();
  p.type('дело');
  for (const code of ['Tab', 'ArrowUp', 'ArrowDown']) {
    assert.strictEqual(press(p, code).prevented, false, code);
  }
  p.type('/');
  p.ctx.askMenu = true;
  p.ctx.paintAskSkills();
  assert.strictEqual(p.ctx.askSkillsEl.hidden, true);
});

test('описание скилла экранировано', async () => {
  const p = await withSkills();
  p.ctx.paintAskSkills();
  assert.ok(!p.ctx.askSkillsEl.innerHTML.includes('<b>'));
  assert.ok(p.ctx.askSkillsEl.innerHTML.includes('&#60;b&#62;&#34;x&#34;&#38;'));
});

test('курсор, пришедший к `/имя` без набора, и черновик при открытии список не открывают', async () => {
  const p = await withSkills();
  p.type('/do\nещё');
  p.box.setSelectionRange(3, 3); // ArrowUp из второй строки
  p.ctx.paintAskSkills();
  assert.strictEqual(p.ctx.askSkillsEl.hidden, true);
  assert.strictEqual(press(p, 'ArrowUp').prevented, false);
  p.ctx.closeAsk();
  p.ctx.askUi.drafts = { [HOME]: { text: 'сделай /do', on: {} } };
  p.ctx.openAsk(HOME);
  await tick();
  assert.strictEqual(p.ctx.askSkillsEl.hidden, true);
  press(p, 'Enter');
  await tick();
  assert.strictEqual(p.calls('new_session').length, 1);
});

// Порядок `sortMode: 'name'` из стенда — по алфавиту.
const SESSIONS = [
  { id: 'k1', title: 'a-kid', headId: 'h1', leaf: true, live: true, task: { text: 'Fix the login form' } },
  { id: 'p1', title: 'b-plain', leaf: true, live: true },
  { id: 'h1', title: 'c-lead', live: true, task: { text: 'Release <v2> & "tag"' } },
  { id: 'c1', title: 'closed', live: false, task: { text: 'Old work' } },
  { id: 's1', title: 'my <"&> session', leaf: true, live: true },
];

/** Окно с открытым `@`-списком поверх ответа агрегатора. */
function withSessions(text = '@', sessions = SESSIONS, config = {}) {
  const p = page();
  p.ctx.CONFIG = normalizeConfig({ windowHost: 'pc', ...config });
  p.ctx.lastState = { generated: Date.now() / 1000, sessions };
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  p.type(text);
  p.ctx.paintAskSkills();
  return p;
}

test('@: head, обычные, дети; закрытой нет; разметка из имени и задачи экранирована', () => {
  const p = withSessions();
  assert.deepStrictEqual(names(p), ['h1', 'p1', 's1', 'k1']);
  const html = p.ctx.askSkillsEl.innerHTML;
  assert.ok(!html.includes('<v2>') && !html.includes('my <'), html);
  assert.ok(html.includes('class="task"'), 'задача в строке');
});

test('@: имя, набранное целиком, первым; поиск по задаче и в другой раскладке', () => {
  const more = [...SESSIONS, { id: 'h2', title: 'b-plain-head', live: true }];
  assert.deepStrictEqual(names(withSessions('@b-plain', more)), ['p1', 'h2']);
  assert.deepStrictEqual(names(withSessions('@login')), ['k1']);
  assert.deepStrictEqual(names(withSessions('see @дщпшт')), ['k1']);
});

const LOGINS = [{ name: 'ivan_test', description: 'Иван Тестов' }, { name: 'petr_demo', description: '<b>"x"&' }];
const TELEGRAM = {
  skills: [...SKILLS, { name: 'telegram-connect', description: '' }],
  mentions: [{ after: ['telegram-connect'], items: LOGINS }],
};

/** Окно с приехавшими списками и живыми сессиями, набрано `text`. */
async function withLogins(text, reply = TELEGRAM) {
  const p = await withSkills(() => Promise.resolve(reply));
  p.ctx.lastState = { generated: Date.now() / 1000, sessions: SESSIONS };
  p.type(text);
  p.ctx.paintAskSkills();
  return p;
}

test('@ после telegram-команды: логины с именем, выбор переживает опрос, Tab вставляет', async () => {
  const p = await withLogins('/telegram-connect @');
  const logged = [];
  p.ctx.used = id => logged.push(id);
  assert.deepStrictEqual(names(p), ['ivan_test', 'petr_demo']);
  const html = p.ctx.askSkillsEl.innerHTML;
  assert.match(html, /<span>@ivan_test<\/span><span>Иван Тестов<\/span>/);
  assert.ok(html.includes('&#60;b&#62;&#34;x&#34;&#38;') && !html.includes('<b>'), html);
  press(p, 'ArrowDown');
  p.ctx.lastState = { generated: Date.now() / 1000, sessions: SESSIONS };
  p.ctx.paintAskSkills();
  assert.strictEqual(current(p), 'petr_demo');
  press(p, 'ArrowUp');
  assert.strictEqual(press(p, 'Tab').prevented, true);
  assert.strictEqual(p.ctx.askBox.value, '/telegram-connect @ivan_test ');
  assert.deepStrictEqual(logged, ['ask.login']);
});

test('@ без telegram-команды, без совпадений среди логинов и без mentions — сессии', async () => {
  const sessions = ['h1', 'p1', 's1', 'k1'];
  assert.deepStrictEqual(names(await withLogins('привет @')), sessions);
  assert.deepStrictEqual(names(await withLogins('/telegram-connect @login')), ['k1']);
  assert.deepStrictEqual(names(await withLogins('/telegram-connect /do @')), sessions);
  assert.deepStrictEqual(names(await withLogins('/telegram-connect @', { skills: TELEGRAM.skills })), sessions);
});

const LONG_TASK = 'Разобрать кладовку <b> и "составить" список того, что отдать соседям';
const TASK_ITEMS = [['Починить [[Чайник|крышку]]', 'Week:'], ['чайник', 'Waiting'], [LONG_TASK, 'Week+']]
  .map(([text, section]) => ({ name: text, description: section, insert: text }));
// `do-task` в skills нет: так выглядит подпапка вольта.
const TASKS = { skills: SKILLS, mentions: [{ after: ['do-task'], items: TASK_ITEMS }] };

test('@ после /do-task: задачи без `@` с разделом, Tab и Enter вставляют текст как есть', async () => {
  const p = await withLogins('/do-task @', TASKS);
  const logged = [];
  p.ctx.used = id => logged.push(id);
  assert.deepStrictEqual(names(p), TASK_ITEMS.map(i => i.name.replace(/"/g, '&#34;').replace(/</g, '&#60;').replace(/>/g, '&#62;')));
  const html = p.ctx.askSkillsEl.innerHTML;
  assert.match(html, /<span class="sug-task">Починить \[\[Чайник\|крышку\]\]<\/span><span>Week:<\/span>/);
  assert.ok(!html.includes('@') && !html.includes('<b>'), html);
  assert.strictEqual(press(p, 'Tab').prevented, true);
  assert.strictEqual(p.ctx.askBox.value, '/do-task Починить [[Чайник|крышку]] ');
  assert.strictEqual(p.ctx.askSkillsEl.hidden, true);
  assert.deepStrictEqual(logged, ['ask.task']);
});

test('@ задача: слово, набранное целиком, всё равно вставляет задачу по Enter', async () => {
  // Иначе в промпте осталось бы `@чайник`, а не задача.
  const p = await withLogins('/do-task @чайник', TASKS);
  assert.strictEqual(press(p, 'Enter').prevented, true);
  assert.strictEqual(p.ctx.askBox.value, '/do-task чайник ');
});

test('@ задача: ни одна не подошла — сессии', async () => {
  assert.deepStrictEqual(names(await withLogins('/do-task @login', TASKS)), ['k1']);
});

test('стили: текст задачи обрезается, раздел не сжимается', () => {
  assert.match(SESSIONS_HTML, /\.sug-task \{[^}]*min-width: 0;[^}]*text-overflow: ellipsis;/);
  assert.match(SESSIONS_HTML, /\.sug-task \+ span \{[^}]*flex: none;/);
});

test('в Ask и Answer список не группируют: под `@` те же живые в том же порядке', () => {
  for (const role of ['ask', 'answers']) {
    const p = withSessions();
    let painted = 0;
    // Отсевов и buildSessionsPayload у стенда нет: пойди regroup дальше — упал бы.
    Object.assign(p.ctx, { ROLE: role, paintSort: () => {}, paintToggles: () => {}, render: () => { painted++; } });
    p.ctx.lastState = { ...p.ctx.lastState, sessions: [...SESSIONS, { id: 'h0', title: 'a-new', live: true }] };
    vm.runInContext(sourceOf('regroup'), p.ctx);
    p.ctx.regroup();
    p.ctx.paintAskSkills();
    assert.strictEqual(painted, 1, 'кадр Answer перерисовывает render внутри regroup');
    assert.deepStrictEqual(names(p), ['h0', 'h1', 'p1', 's1', 'k1']);
  }
});

test('@: опрос переставил список — выбранной остаётся та же сессия', () => {
  const p = withSessions();
  press(p, 'ArrowDown');
  assert.strictEqual(current(p), 'p1');
  p.ctx.lastState = { ...p.ctx.lastState, sessions: [...SESSIONS, { id: 'h0', title: 'a-new', live: true }] };
  p.ctx.paintAskSkills();
  assert.deepStrictEqual(names(p).slice(0, 2), ['h0', 'h1']);
  assert.strictEqual(current(p), 'p1');
  press(p, 'Enter');
  assert.strictEqual(p.box.value, '@b-plain ');
  assert.deepStrictEqual(p.calls('start_session'), []);
});

test('@: стрелками не ходили — опрос всё равно не подменяет подсвеченную', () => {
  const p = withSessions();
  p.ctx.lastState = { ...p.ctx.lastState, sessions: [...SESSIONS, { id: 'h0', title: 'a-new', live: true }] };
  press(p, 'Tab');
  assert.strictEqual(p.box.value, '@c-lead ');
});

test('@: имя с пробелом — в кавычках; у близнецов вставляется имя без пометки', () => {
  const p = withSessions('ask @my');
  press(p, 'Tab');
  assert.strictEqual(p.box.value, 'ask @"my <"&> session" ');
  const twins = [{ id: 'aaaa1', title: 'twin', live: true }, { id: 'bbbb2', title: 'twin', live: true }];
  const t = withSessions('@tw', twins);
  assert.match(t.ctx.askSkillsEl.innerHTML, /@twin · aaaa/);
  press(t, 'Tab');
  assert.strictEqual(t.box.value, '@twin ');
});

test('@: a@b, @src/x и имя целиком — списка нет или Enter запускает задачу', () => {
  for (const text of ['mail a@b', 'read @src/x', 'ping @nobody', 'ping @b-plain']) {
    const p = withSessions(text);
    assert.strictEqual(p.ctx.askSkillsEl.hidden, text !== 'ping @b-plain', text);
    press(p, 'Enter');
    assert.strictEqual(p.box.value, text);
    assert.strictEqual(p.ctx.askSending, true, text);
  }
});

test('@: иконки просятся и для сессий, которых в списке нет; закрытым — нет', () => {
  const win = icon => ({ host: 'pc', icon });
  const p = withSessions('@', [
    { id: 'a', title: 'hidden-live', live: true, window: win('live.ico') },
    { id: 'b', title: 'closed', live: false, window: win('closed.ico') },
  ]);
  Object.assign(p.ctx, { rows: [], windowIconsPending: false, windowIconsCheckedAt: Date.now(), WINDOW_ICONS_RECHECK_MS: 60000 });
  p.ctx.requestWindowIcons();
  assert.deepStrictEqual(p.calls('window_icons'), [{ paths: ['live.ico'] }]);
});

test('@: прокрутка идёт за переехавшей подсветкой, а простой опрос её не трогает', () => {
  const p = withSessions();
  let scrolls = 0;
  p.ctx.askSkillsEl.querySelector = () => ({ scrollIntoView: () => { scrolls++; } });
  const poll = sessions => {
    p.ctx.lastState = { ...p.ctx.lastState, sessions };
    p.ctx.paintAskSkills();
  };
  poll(SESSIONS.map(s => ({ ...s, task: { text: 'new task' } })));
  assert.strictEqual(scrolls, 0, 'строки на местах');
  poll([...SESSIONS, { id: 'h0', title: 'a-new', live: true }]);
  assert.strictEqual(current(p), 'h1');
  assert.strictEqual(scrolls, 1, 'подсвеченная переехала ниже');
});

test('@: с sshHost местных сессий нет — задача стартует на другой машине; без него они в списке', () => {
  const both = [
    { id: 'r1', title: 'remote', live: true, source: 'host' },
    { id: 'l1', title: 'desktop', live: true, source: 'local' },
  ];
  assert.deepStrictEqual(names(withSessions('@', both, { sshHost: 'host' })), ['r1']);
  assert.deepStrictEqual(names(withSessions('@', [both[1]])), ['l1']);
});

// ── Имя сессии по задаче (`ccfzf --session-name`) ───────────────────────────

const named = (name, extra = () => Promise.resolve()) => (cmd, args) =>
  cmd === 'suggest_session_name' ? Promise.resolve({ name }) : extra(cmd, args);

async function send(p, text = 'дело') {
  if (!p.ctx.askOpen) p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  p.type(text);
  await p.ctx.submitAsk();
}

test('имя из ответа уходит в new_session; спрашивается текст поля без модификаторов', async () => {
  const p = page({ invoke: named('picker-snooze-head') });
  await send(p, 'отложить "сессию"; rm -rf ~\nответь «да»');
  assert.deepStrictEqual(p.calls('suggest_session_name'),
    [{ source: '', text: 'отложить "сессию"; rm -rf ~\nответь «да»', head: true }]);
  assert.strictEqual(p.calls('new_session')[0].name, 'picker-snooze-head');
  assert.deepStrictEqual(plain(p.ctx.askUi.pending.map(x => x.name)), ['picker-snooze-head']);
  assert.deepStrictEqual([...p.ctx.issuedNames.keys()], ['picker-snooze-head']);
});

test('head — только строка /head-session в промпте: модификатором или руками', async () => {
  for (const [text, on, head] of [
    ['дело', false, false],
    ['дело про /head-session', false, false],
    ['/head-session-x', false, false],
    ['/head-session a\nдело', false, true],
    ['дело', true, true],
  ]) {
    const p = page({ invoke: named('x') });
    p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
    if (!on) p.ctx.askOn = {};
    await send(p, text);
    assert.strictEqual(p.calls('suggest_session_name')[0].head, head, text);
  }
});

test('Ctrl+O: в промпте только /session-close autoclose, имя без -head', async () => {
  const p = page({ invoke: named('x') });
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  p.ctx.askKeydown(key('KeyO', { key: 'o', ctrlKey: true }));
  await send(p, 'дело');
  assert.strictEqual(p.calls('suggest_session_name')[0].head, false);
  const [sent] = p.calls('new_session');
  assert.strictEqual(sent.prompt, 'дело\n\n/session-close autoclose');
  assert.strictEqual(sent.background, true);
  assert.strictEqual(sent.openAnswer, true);
});

test('занятое имя получает -2: две задачи одной сути подряд', async () => {
  const p = page({ invoke: named('krisp-subscription') });
  await send(p);
  p.ctx.issuedNames.clear(); // минута прошла, но задача ещё не в списке
  await send(p);
  await send(p);
  assert.deepStrictEqual(p.calls('new_session').map(x => x.name),
    ['krisp-subscription', 'krisp-subscription-2', 'krisp-subscription-3']);
});

test('ошибка и негодный ответ — имя по каталогу, запуск идёт, в журнале причина без задачи', async () => {
  for (const reply of [
    () => Promise.reject('ccfzf exited with exit status: 1: no key'),
    () => Promise.resolve(),
    () => Promise.resolve({ name: 'a; rm -rf ~' }),
  ]) {
    const p = page({ invoke: cmd => cmd === 'suggest_session_name' ? reply() : Promise.resolve() });
    await send(p, 'секретная задача');
    assert.strictEqual(p.calls('new_session')[0].name, 'home');
    const [log] = p.calls('page_log');
    assert.match(log.line, /^session name: /);
    assert.doesNotMatch(log.line, /секретная/);
    assert.strictEqual(p.ctx.askError, '');
  }
});

test('таймаут имени — запуск по каталогу; до него второй Enter ничего не шлёт', async () => {
  const p = page({ invoke: cmd => cmd === 'suggest_session_name' ? new Promise(() => {}) : Promise.resolve() });
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  p.type('дело');
  const done = p.ctx.submitAsk();
  p.ctx.askKeydown(key('Enter'));
  p.ctx.submitAsk();
  await tick();
  assert.strictEqual(p.box.readOnly, true);
  assert.strictEqual(p.calls('suggest_session_name').length, 1);
  assert.strictEqual(p.calls('new_session').length, 0);
  p.ctx.timer(); // истекли 4 с
  await done;
  assert.deepStrictEqual(p.calls('new_session').map(x => x.name), ['home']);
  assert.strictEqual(p.box.value, '');
});

test('отказ до запроса имени не ждёт API', async () => {
  const p = page({ http: '' });
  await send(p);
  assert.strictEqual(p.calls('suggest_session_name').length, 0);
});

// ── Телефон (`body.phone`): запускает кнопка Start, а не Enter ──────────

/** Обработчик нижней панели телефона — как он стоит на странице. */
function phoneBarClick(p) {
  const found = SESSIONS_HTML.match(/\n {2}phoneBar\?\.addEventListener\('click', [\s\S]*?\n {2}\}\);\n/);
  assert.ok(found, 'обработчик #phone-bar не найден в sessions.html');
  let handler;
  p.ctx.phoneBar = { addEventListener: (name, fn) => { handler = fn; } };
  p.ctx.answersState = null;
  vm.runInContext(found[0], p.ctx);
  return () => handler({ target: { closest: () => ({ dataset: {} }) } });
}

function phonePage(options) {
  const p = page(options);
  p.classes.add('phone');
  p.ctx.onPickerAsk({ cwd: HOME });
  return p;
}

test('на телефоне Enter клавиатуры — перенос строки, а не запуск и не выбор подсказки', async () => {
  const p = phonePage();
  p.ctx.askSkills.set(HOME, { skills: [{ name: 'brainstorming' }] });
  p.type('дело /bra');
  p.box.setSelectionRange(9, 9);
  const enter = key('Enter');
  assert.strictEqual(p.ctx.askKeydown(enter), true);
  assert.strictEqual(enter.prevented, false);
  // Ctrl+Enter приставной клавиатуры тоже не запускает: модель служба не передаёт.
  p.ctx.askKeydown(key('Enter', { ctrlKey: true }));
  await tick();
  assert.strictEqual(p.box.value, 'дело /bra');
  assert.strictEqual(p.calls('new_session').length, 0);
});

test('два нажатия Start подряд — один new_session, пока идёт отправка кнопка не жмётся', async () => {
  let release;
  const p = phonePage({ invoke: cmd => (cmd === 'new_session' ? new Promise(r => { release = r; }) : Promise.resolve()) });
  const start = phoneBarClick(p);
  p.type('дело');
  start();
  start();
  await tick();
  start();
  assert.strictEqual(p.ctx.askStart.disabled, true);
  assert.strictEqual(p.calls('new_session').length, 1);
  release();
  await tick();
  assert.strictEqual(p.ctx.askStart.disabled, false);
});

test('Start на телефоне передаёт настройку фона для codex и agy', async () => {
  for (const agent of ['codex', 'agy']) {
    for (const background of [true, false]) {
      const p = phonePage();
      p.ctx.CONFIG.ask.background = background;
      p.ctx.pickAskAgent(agent);
      p.type('дело');
      phoneBarClick(p)();
      await tick();
      const [sent] = p.calls('new_session');
      assert.deepStrictEqual([sent.agent, sent.background, sent.openAnswer], [agent, background, false]);
    }
  }
});

test('на телефоне отказ называет кнопку Start, а timed out велит проверить список', async () => {
  for (const [error, expected] of [
    ['the PC is not reachable', 'Not started: the PC is not reachable. The text is kept, Start tries again.'],
    ['timed out: the server is not reachable', 'No answer from the manager. Check the list before trying again: the session may have started.'],
  ]) {
    const p = phonePage({ invoke: cmd => (cmd === 'new_session' ? Promise.reject(error) : Promise.resolve()) });
    p.type('дело');
    await p.ctx.submitAsk();
    assert.strictEqual(p.ctx.askError, expected);
    assert.strictEqual(p.box.value, 'дело');
    assert.strictEqual(p.calls('new_session').length, 1);
    assert.strictEqual(p.calls('hide_picker').length, 0);
  }
});

test('открытый проект запоминается: при открытии и при смене', () => {
  const p = page();
  const remembered = [];
  p.ctx.window.rememberAskProject = cwd => remembered.push(cwd);
  p.ctx.onPickerAsk({ cwd: HOME });
  p.ctx.switchAsk(PICKER);
  assert.deepStrictEqual(remembered, [HOME, PICKER]);
});

test('свёрнутое приложение пишет черновики Ask и Answer сразу, не дожидаясь паузы в наборе', () => {
  const found = SESSIONS_HTML.match(/\n {2}document\.addEventListener\('visibilitychange',[^\n]*\n/);
  assert.ok(found, 'запись черновика по сворачиванию не найдена');
  const p = phonePage();
  let handler;
  let answers = 0;
  p.ctx.flushAnswersDrafts = () => { answers++; };
  p.ctx.document.addEventListener = (name, fn) => { handler = fn; };
  vm.runInContext(found[0], p.ctx);
  p.type('дело');
  p.ctx.saveAskDraftSoon(); // это делает обработчик `input`
  p.ctx.document.visibilityState = 'hidden';
  handler();
  assert.strictEqual(p.ctx.askUi.drafts[HOME].text, 'дело');
  assert.strictEqual(answers, 1);
  // Нетронутая вкладка своим старым снимком не затирает то, что записала соседняя.
  const saved = p.saved();
  handler();
  assert.strictEqual(p.saved(), saved);
  // В окне пикера сворачивание ничего не пишет.
  p.classes.delete('phone');
  p.ctx.saveAskDraftSoon();
  handler();
  assert.deepStrictEqual([p.saved(), answers], [saved, 2]);
});

test('на телефоне список подсказок не прячет строку с курсором в конце задачи', () => {
  for (const [phone, caret, expected] of [[true, 'end', 500], [true, 'start', 0], [false, 'end', 0]]) {
    const p = page();
    if (phone) p.classes.add('phone');
    p.ctx.onPickerAsk({ cwd: HOME });
    p.ctx.askSkills.set(HOME, { skills: [{ name: 'brainstorming' }] });
    Object.assign(p.box, { scrollTop: 0, scrollHeight: 500 });
    p.box.value = caret === 'end' ? 'дело /bra' : '/bra дело';
    if (caret === 'start') p.box.setSelectionRange(4, 4);
    vm.runInContext('suggestTyped(askField); paintSuggest(askField)', p.ctx);
    assert.strictEqual(p.ctx.askSkillsEl.hidden, false);
    assert.strictEqual(p.box.scrollTop, expected, `phone=${phone}, caret=${caret}`);
  }
});

test('в открытом списке подсказок Ctrl+Shift+Enter ведёт себя как Ctrl+Enter', async () => {
  const seen = [];
  for (const extra of [{ ctrlKey: true }, { ctrlKey: true, shiftKey: true }]) {
    const p = await withSkills();
    p.ctx.CONFIG = normalizeConfig({ windowHost: 'pc', projectHotkeyShiftModel: 'opus', ask: { strongModel: 'fable' } });
    p.ctx.paintAskSkills();
    press(p, 'Enter', extra);
    await tick();
    seen.push([p.box.value, p.calls('new_session').length]);
  }
  assert.deepStrictEqual(seen[1], seen[0]);
});

/** Открыть окно проекта, выбрать агента и набрать задачу. */
function agentPage(agent, cwd = HOME, options) {
  const p = page(options);
  p.ctx.onPickerAsk({ cwd, wasVisible: false });
  p.ctx.pickAskAgent(agent);
  p.type('дело');
  return p;
}

async function sentBy(p) {
  await p.ctx.submitAsk();
  return plain(p.calls('new_session')[0]);
}

test('codex: команды с $, без модели, effort и answer, агент в просьбе', async () => {
  const p = agentPage('codex');
  p.ctx.applyAskPreset(p.ctx.askPresets().find(x => x.name === 'new-task'));
  p.ctx.toggleAskModifier('autopilot');
  assert.deepStrictEqual(await sentBy(p), {
    cwd: HOME, name: 'home', http: 'manager:9722', noAutoplace: false,
    prompt: 'дело\n\n$create-task\n$head-session autopilot autoclose',
    background: true, openAnswer: false, agent: 'codex',
  });
});

test('brainstorming у codex — под именем плагина, у agy и Claude — как есть', async () => {
  for (const [agent, command] of [['codex', '$superpowers:brainstorming'], ['agy', '/brainstorming'], ['claude', '/brainstorming']]) {
    const p = agentPage(agent);
    p.ctx.toggleAskModifier('brainstorming');
    assert.ok((await sentBy(p)).prompt.split('\n').includes(command), agent);
  }
});

test('agy: команды как у Claude, но без /head-session background', async () => {
  const sent = await sentBy(agentPage('agy'));
  assert.strictEqual(sent.prompt, 'дело\n\n/create-task\n/head-session autopilot autoclose');
  assert.deepStrictEqual([sent.agent, sent.background, sent.openAnswer], ['agy', true, false]);
});

test('codex и agy учитывают отключённый фон даже с пресетом quick', async () => {
  for (const agent of ['codex', 'agy']) {
    const p = presetPage('дело', { ask: { background: false } });
    p.ctx.pickAskAgent(agent);
    p.ctx.applyAskPreset(p.ctx.askPresets().find(x => x.name === 'quick'));
    const sent = await sentBy(p);
    assert.deepStrictEqual([sent.agent, sent.background, sent.openAnswer], [agent, false, false]);
  }
});

test('пресет с answer, выбранный при codex, у Claude снова с answer', async () => {
  const p = agentPage('codex');
  p.ctx.applyAskPreset(p.ctx.askPresets().find(x => x.name === 'quick'));
  assert.deepStrictEqual(plain(p.ctx.askAgentModifiers().map(m => m.name).filter(n => n === 'answer')), []);
  p.ctx.pickAskAgent('claude');
  const sent = await sentBy(p);
  assert.deepStrictEqual([sent.openAnswer, sent.background, sent.agent], [true, true, undefined]);
});

test('Alt+6 (answer) при codex кнопку не трогает', () => {
  const p = agentPage('codex');
  const before = p.ctx.askOn.answer;
  p.ctx.askKeydown(key('Digit6', { altKey: true }));
  assert.strictEqual(p.ctx.askOn.answer, before);
});

test('Ctrl+Enter и Ctrl+Shift+Enter у codex и agy - отказ строкой, сессии нет', () => {
  for (const agent of ['codex', 'agy']) {
    for (const shiftKey of [false, true]) {
      const p = agentPage(agent);
      // Альтернативная модель не настроена - отказ всё равно виден.
      p.ctx.CONFIG = normalizeConfig({ windowHost: 'pc', projectHotkeyShiftModel: '' });
      const e = key('Enter', { ctrlKey: true, shiftKey });
      assert.strictEqual(p.ctx.askKeydown(e), true);
      assert.strictEqual(e.prevented, true);
      assert.strictEqual(p.ctx.askError, 'Model choice is for Claude only');
      assert.strictEqual(p.calls('new_session').length, 0);
      p.ctx.pickAskAgent('claude');
      assert.strictEqual(p.ctx.askError, '', 'смена агента стирает отказ');
    }
  }
});

test('агент: смена проекта его держит, новое открытие и отправка возвращают Claude', async () => {
  const p = agentPage('codex');
  p.ctx.onPickerAsk({ cwd: PICKER, wasVisible: true });
  assert.strictEqual(p.ctx.askAgent, 'codex');
  p.ctx.closeAsk();
  p.ctx.onPickerAsk({ cwd: PICKER, wasVisible: false });
  assert.strictEqual(p.ctx.askAgent, 'claude');

  p.ctx.pickAskAgent('agy');
  await p.ctx.submitAsk();
  assert.strictEqual(p.ctx.askAgent, 'claude');
  assert.strictEqual(JSON.stringify(p.ctx.askUi.drafts).includes('agy'), false, 'в черновик агент не пишется');
});

test('отказ отправки агента не меняет', async () => {
  const p = agentPage('codex', HOME, { invoke: cmd => (cmd === 'new_session' ? Promise.reject('boom') : Promise.resolve()) });
  await p.ctx.submitAsk();
  assert.strictEqual(p.ctx.askAgent, 'codex');
  assert.match(p.ctx.askError, /Not started: boom/);
});

test('имя по каталогу у codex - знаками менеджера, занятое получает номер; у Claude прежнее', async () => {
  const cwd = '/p/My Project';
  for (const [agent, taken, want] of [['codex', [], 'My-Project'], ['codex', ['My-Project'], 'My-Project-2'], ['claude', [], 'My Project']]) {
    const p = agentPage(agent, cwd);
    p.ctx.takenSessionNames = () => taken;
    assert.strictEqual((await sentBy(p)).name, want, agent);
  }
});

test('head-задача codex: имя по задаче просят с пометкой head', async () => {
  const p = agentPage('codex');
  await p.ctx.submitAsk();
  assert.strictEqual(p.calls('suggest_session_name')[0].head, true);
});

test('Esc сначала закрывает список агентов', () => {
  const p = agentPage('codex');
  p.ctx.toggleAskAgents();
  assert.strictEqual(p.ctx.askAgentsOpen, true);
  p.ctx.askKeydown(key('Escape'));
  assert.strictEqual(p.ctx.askAgentsOpen, false);
  assert.strictEqual(p.calls('hide_picker').length, 0);
});

test('панель: значок агента перед «?», список из трёх; у codex без answer, моделей и Ctrl+Enter', () => {
  const p = page();
  p.ctx.CONFIG = normalizeConfig({ windowHost: 'pc', projectHotkeyShiftModel: 'opus' });
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  paint(p);
  const bar = () => p.ctx.askBar.innerHTML;
  assert.match(bar(), /data-agent-menu title="Agent: Claude"[^>]*>.*<\/button>$/);
  assert.match(p.ctx.askCorner.innerHTML, /class="ask-help"/);
  assert.match(bar(), /data-mod="answer"/);
  assert.strictEqual(p.ctx.askAgentsEl.hidden, true);

  p.ctx.toggleAskAgents();
  p.ctx.paintAsk();
  assert.strictEqual(p.ctx.askAgentsEl.hidden, false);
  assert.deepStrictEqual([...p.ctx.askAgentsEl.innerHTML.matchAll(/data-agent="(\w+)" aria-selected="(\w+)"/g)].map(m => m.slice(1)),
    [['claude', 'true'], ['codex', 'false'], ['agy', 'false']]);

  p.ctx.pickAskAgent('codex');
  p.ctx.paintAsk();
  assert.match(bar(), /title="Agent: Codex"/);
  assert.doesNotMatch(bar(), /data-mod="answer"|Ctrl\+Enter|Ctrl\+Shift\+Enter/);
  assert.doesNotMatch(p.ctx.askPresetsEl.innerHTML, /opus|sonnet|medium/);
  assert.match(p.ctx.askPresetsEl.innerHTML, /\^R/);
});

test('отказ о модели не переживает окно и не появляется во время отправки', async () => {
  const p = agentPage('codex');
  p.ctx.askKeydown(key('Enter', { ctrlKey: true }));
  p.ctx.closeAsk();
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  assert.strictEqual(p.ctx.askError, '');

  let release;
  const slow = agentPage('codex', HOME, { invoke: cmd => cmd === 'new_session' ? new Promise(r => { release = r; }) : Promise.resolve() });
  const sending = slow.ctx.submitAsk();
  await tick();
  slow.ctx.askKeydown(key('Enter', { ctrlKey: true }));
  assert.strictEqual(slow.ctx.askError, '');
  release();
  await sending;
});

test('список агентов не перерисовывается тактом опроса: клик и фокус не теряются', () => {
  const p = page();
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  p.ctx.toggleAskAgents();
  paint(p);
  let writes = 0;
  let html = p.ctx.askAgentsEl.innerHTML;
  Object.defineProperty(p.ctx.askAgentsEl, 'innerHTML', { get: () => html, set: v => { writes += 1; html = v; } });
  p.ctx.paintAsk();
  assert.strictEqual(writes, 0);
});

test('«?» — в углу поля, текст под него не заезжает; в окне Answer он прижат вправо', () => {
  const css = fs.readFileSync(path.resolve(__dirname, '..', 'sessions.html'), 'utf8');
  assert.match(css, /\.ask-help \{[^}]*margin-left: auto/);
  assert.match(css, /#ask-corner \{ position: absolute; top: \d+px; right: 20px; \}/);
  assert.match(css, /#ask-text \{[^}]*padding: 12px 44px 10px 14px/);
});

test('список агентов — поверх окна: раскрытие не меняет его высоту', () => {
  const p = page();
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  Object.assign(p.ctx, {
    askErr: { hidden: true }, askBar: { hidden: false, offsetHeight: 36 }, askMenuEl: { hidden: true },
    askSkillsEl: { hidden: true }, askAgentsEl: { hidden: false, offsetHeight: 75 },
    askPresetsEl: { hidden: true }, getComputedStyle: () => ({ marginBottom: '0px' }),
  });
  Object.assign(p.box, { style: {}, scrollHeight: 44 });
  vm.runInContext(sourceOf('fitAsk'), p.ctx);
  p.ctx.fitAsk();
  assert.deepStrictEqual(p.calls('set_ask_height'), [{ height: 82 }]);
});

/** Отправить задачу codex, погасить окно до ответа менеджера и получить отказ. */
async function refusedWhileHidden() {
  let reject;
  let sends = 0;
  const p = agentPage('codex', HOME, { invoke: (cmd) => {
    if (cmd !== 'new_session') return Promise.resolve();
    sends += 1;
    return sends === 1 ? new Promise((_, r) => { reject = r; }) : Promise.resolve();
  } });
  const sending = p.ctx.submitAsk();
  await tick();
  p.ctx.closeAsk();
  reject('boom');
  await sending;
  return p;
}

test('отказ при погашенном окне: агент возвращается с текстом, и Enter шлёт ему же', async () => {
  const p = await refusedWhileHidden();
  for (let i = 0; i < 2; i += 1) {
    p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
    assert.deepStrictEqual([p.ctx.askAgent, p.box.value], ['codex', 'дело']);
    p.ctx.closeAsk();
  }
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  await p.ctx.submitAsk();
  assert.strictEqual(p.calls('new_session')[1].agent, 'codex');
  p.ctx.closeAsk();
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  assert.deepStrictEqual([p.ctx.askAgent, p.box.value], ['claude', ''], 'после запуска - как обычно');
});

test('после отказа человек выбрал другого агента или стёр текст - дальше Claude', async () => {
  const picked = await refusedWhileHidden();
  picked.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  picked.ctx.pickAskAgent('claude');
  picked.ctx.closeAsk();
  picked.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  assert.strictEqual(picked.ctx.askAgent, 'claude');

  const erased = await refusedWhileHidden();
  erased.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  erased.type('');
  erased.ctx.closeAsk();
  erased.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  assert.strictEqual(erased.ctx.askAgent, 'claude');
  erased.type('другое');
  erased.ctx.closeAsk();
  erased.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  assert.strictEqual(erased.ctx.askAgent, 'claude', 'новый текст к прежнему агенту не привязан');
});

test('задача codex не появилась за минуту: текст и агент возвращаются, чужой проект - Claude', () => {
  const p = page();
  p.ctx.askUi.pending = [{ name: 'home', cwd: HOME, text: 'пропавшая', on: {}, agent: 'codex', at: Date.now() - 61000 }];
  p.ctx.onPickerAsk({ cwd: PICKER, wasVisible: false });
  assert.strictEqual(p.ctx.askAgent, 'claude');
  p.ctx.closeAsk();
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  assert.deepStrictEqual([p.ctx.askAgent, p.box.value], ['codex', 'пропавшая']);
  p.ctx.closeAsk();
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  assert.strictEqual(p.ctx.askAgent, 'codex', 'пока текст не отправлен, агент с ним');
});

test('успешная отправка codex кладёт агента в отправленное', async () => {
  const p = agentPage('codex');
  await p.ctx.submitAsk();
  assert.strictEqual(p.ctx.askUi.pending[0].agent, 'codex');
  const claude = agentPage('claude');
  await claude.ctx.submitAsk();
  assert.strictEqual('agent' in claude.ctx.askUi.pending[0], false);
});

test('подсказка `/` у codex показывает и вставляет $имя, @-списки после неё на месте', async () => {
  for (const [agent, mark] of [['codex', '$'], ['agy', '/'], ['claude', '/']]) {
    const p = await withLogins('', TASKS);
    p.ctx.pickAskAgent(agent);
    p.type('/do-t');
    p.ctx.paintAskSkills();
    assert.ok(p.ctx.askSkillsEl.innerHTML.includes(`<span>${mark}do-task</span>`), agent);
    press(p, 'Tab');
    assert.strictEqual(p.ctx.askBox.value, `${mark}do-task `, agent);
    p.type(`${mark}do-task @`);
    p.ctx.paintAskSkills();
    assert.strictEqual(names(p).length, TASK_ITEMS.length, `${agent}: задачи под @`);
  }
  const p = await withLogins('', TELEGRAM);
  p.ctx.pickAskAgent('codex');
  p.type('$telegram-connect @');
  p.ctx.paintAskSkills();
  assert.deepStrictEqual(names(p), ['ivan_test', 'petr_demo']);
});

function tickRacePage(now) {
  let resolveStateNow;
  const p = page({
    invoke: (cmd) => cmd === 'state_now'
      ? new Promise((resolve) => { resolveStateNow = resolve; })
      : Promise.resolve(),
  });
  const none = () => {};
  Object.assign(p.ctx, {
    drag: null,
    heldState: null,
    missedPatch: false,
    askingFull: null,
    askAgain: null,
    stateRev: 1,
    rustError: '',
    error: '',
    answerError: '',
    selectLater: '',
    shownDimmed: '',
    dimmedKey: () => '',
    advanceSnoozeNow: () => false,
    closedSnoozeIds: () => [],
    sendWindowSets: none,
    regroup: none,
    countReopenAnswer: none,
    selectSession: none,
    lastSessions: [],
    lastState: { generated: (now - 90_000) / 1000, sessions: [] },
    askUi: {
      zoom: 100,
      drafts: {},
      pending: [{ name: 'my-task', cwd: HOME, text: 'hello', on: {}, at: now - 90_000 }],
    },
  });
  p.ctx.window.StateShape = {
    validateState: () => [],
    projectProblems: () => [],
    snapshotProblems: () => [],
  };
  p.ctx.window.ProjectList = {
    buildProjectList: () => p.ctx.projectRows,
  };
  p.ctx.window.PickerSnapshots = {
    snapshotsHere: () => [],
  };
  vm.runInContext(['applyTick', 'applyState', 'askFull', 'applyFull'].map(sourceOf).join('\n'),
    p.ctx, { filename: 'sessions.html' });
  return { p, resolveStateNow: (payload) => resolveStateNow(payload) };
}

test('повторное открытие Ask во время state_now: tick с новым rev не возвращает задачу до ответа', async () => {
  for (const [label, sessions, want] of [
    ['живая сессия есть', [{ title: 'my-task', live: true }], { text: '', error: '' }],
    ['сессии нет', [], { text: 'hello', error: 'The last task may not have started.' }],
  ]) {
    const now = Date.now();
    const { p, resolveStateNow } = tickRacePage(now);
    p.ctx.applyFull({ rev: 5, error: '', generated: now / 1000 });
    p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });

    // До ответа state_now прилетает tick с rev: 5 — он не должен трогать generated или вызывать returnLostTask.
    p.ctx.applyTick({ rev: 5, generated: now / 1000 });
    assert.strictEqual(p.box.value, '', `${label}: до ответа поле пустое`);
    assert.strictEqual(p.ctx.askError, '', `${label}: до ответа ошибки нет`);
    assert.strictEqual(p.ctx.askUi.pending.length, 1, `${label}: до ответа pending на месте`);
    assert.strictEqual(p.ctx.lastState.generated, (now - 90_000) / 1000, `${label}: generated не убежал вперёд`);

    resolveStateNow({ rev: 5, error: '', state: { generated: now / 1000, sessions } });
    await tick();
    await tick();

    assert.strictEqual(p.box.value, want.text, `${label}: текст`);
    assert.strictEqual(p.ctx.askError, want.error, `${label}: ошибка`);
    assert.deepStrictEqual(plain(p.ctx.askUi.pending), [], `${label}: pending очищен`);
    assert.strictEqual(p.calls('state_now').length, 1, `${label}: лишний state_now не ушёл`);
  }
});

test('Alt+A сохраняет настройку фона при выборе Codex и agy', async () => {
  for (const background of [true, false]) {
    for (const [count, agent] of [[1, 'codex'], [2, 'agy']]) {
      const p = presetPage('дело', { ask: { background } });
      for (let i = 0; i < count; i++) p.ctx.askKeydown(key('KeyA', { key: 'a', altKey: true }));
      const sent = await sentBy(p);
      assert.deepStrictEqual([sent.agent, sent.background], [agent, background]);
    }
  }
});

test('Alt+A переключает агента по кругу и в русской раскладке без раскрытия списка', () => {
  const p = page();
  const logged = [];
  p.ctx.used = id => logged.push(id);
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  assert.strictEqual(p.ctx.askAgent, 'claude');
  for (const want of ['codex', 'agy', 'claude']) {
    const focused = p.box.focused;
    const e = key('KeyA', { key: 'ф', altKey: true });
    assert.strictEqual(p.ctx.askKeydown(e), true);
    assert.strictEqual(e.prevented, true, want);
    assert.strictEqual(p.ctx.askAgent, want);
    assert.strictEqual(p.ctx.askAgentsOpen, false);
    assert.ok(p.box.focused > focused, `${want}: фокус возвращён в поле`);
  }
  assert.deepStrictEqual(logged, ['ask.agent', 'ask.agent', 'ask.agent']);
});

test('Alt+A с repeat или во время отправки гасит клавишу и агента не меняет', () => {
  const p = page();
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  const rep = key('KeyA', { key: 'ф', altKey: true, repeat: true });
  assert.strictEqual(p.ctx.askKeydown(rep), true);
  assert.strictEqual(rep.prevented, true);
  assert.strictEqual(p.ctx.askAgent, 'claude');

  p.ctx.askSending = true;
  const sending = key('KeyA', { key: 'a', altKey: true });
  assert.strictEqual(p.ctx.askKeydown(sending), true);
  assert.strictEqual(sending.prevented, true);
  assert.strictEqual(p.ctx.askAgent, 'claude');
});

test('Alt+A закрывает открытые меню проектов или агентов и возвращает фокус в поле', () => {
  const p = page();
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  p.ctx.toggleAskMenu();
  assert.strictEqual(p.ctx.askMenu, true);
  const focusedAfterMenu = p.box.focused;
  p.ctx.askKeydown(key('KeyA', { altKey: true }));
  assert.strictEqual(p.ctx.askMenu, false);
  assert.strictEqual(p.ctx.askAgent, 'codex');
  assert.ok(p.box.focused > focusedAfterMenu);

  p.ctx.toggleAskAgents();
  assert.strictEqual(p.ctx.askAgentsOpen, true);
  const focusedAfterAgents = p.box.focused;
  p.ctx.askKeydown(key('KeyA', { altKey: true }));
  assert.strictEqual(p.ctx.askAgentsOpen, false);
  assert.strictEqual(p.ctx.askAgent, 'agy');
  assert.ok(p.box.focused > focusedAfterAgents);
});

test('Ctrl+Alt+A и Alt+Shift+A агента не переключают', () => {
  const p = page();
  p.ctx.onPickerAsk({ cwd: HOME, wasVisible: false });
  for (const extra of [{ ctrlKey: true }, { shiftKey: true }, { metaKey: true }]) {
    p.ctx.askKeydown(key('KeyA', { altKey: true, ...extra }));
    assert.strictEqual(p.ctx.askAgent, 'claude', JSON.stringify(extra));
  }
});

test('Alt+A при открытой подсказке `/` сразу меняет знак команд (/ ↔ $)', async () => {
  const p = await withLogins('', TASKS);
  p.type('/do-t');
  p.ctx.paintAskSkills();
  assert.ok(p.ctx.askSkillsEl.innerHTML.includes('<span>/do-task</span>'));
  p.ctx.askKeydown(key('KeyA', { key: 'ф', altKey: true }));
  assert.strictEqual(p.ctx.askAgent, 'codex');
  assert.ok(p.ctx.askSkillsEl.innerHTML.includes('<span>$do-task</span>'));
  p.ctx.askKeydown(key('KeyA', { altKey: true }));
  assert.strictEqual(p.ctx.askAgent, 'agy');
  assert.ok(p.ctx.askSkillsEl.innerHTML.includes('<span>/do-task</span>'));
});
