// Роли страницы: одна sessions.html на три окна (picker, ask, answers).
// Функции вычитываются из страницы и исполняются в vm, как в
// hide-before-request.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

function run(ctx, ...names) {
  vm.createContext(ctx);
  vm.runInContext(names.map(sourceOf).join('\n'), ctx);
  return ctx;
}

test('отметки соседнего окна заменяют карты, и следующая запись их несёт', async () => {
  const saved = [];
  const ctx = run({
    ROLE: 'picker', seen: {}, localUnread: {}, snoozeState: null,
    window: { SessionSnooze: { normalizeSnoozeState: (s) => s }, __TAURI__: null },
    invoke: (cmd, args) => { saved.push([cmd, args]); return Promise.resolve(); },
    scheduleSnoozeTimer: () => {}, regroup: () => {}, resendWindowSets: () => {},
  }, 'applyMarks', 'markSeen', 'tellMarks');
  ctx.applyMarks({ from: 'answers', seen: { s1: 100 }, localUnread: {}, snooze: {} });
  await ctx.markSeen('s2', 200);
  assert.deepStrictEqual({ ...saved[0][1].seen }, { s1: 100, s2: 200 });
});

test('своё событие отметок пропускается', () => {
  const ctx = run({
    ROLE: 'picker', seen: { s1: 1 }, localUnread: {}, snoozeState: null,
    window: { SessionSnooze: { normalizeSnoozeState: (s) => s } },
    scheduleSnoozeTimer: () => {}, regroup: () => {}, resendWindowSets: () => {},
  }, 'applyMarks');
  ctx.applyMarks({ from: 'picker', seen: {}, localUnread: {}, snooze: {} });
  assert.deepStrictEqual(ctx.seen, { s1: 1 });
});

test('отложенные по часам пишет только окно списка', () => {
  const written = [];
  const ctx = (role) => run({
    ROLE: role, CONFIG: { stale: {} }, snoozeState: {},
    window: { SessionSnooze: { SNOOZE_BLINK_TTL_SEC: 60, advanceSnooze: () => ({ changed: true, state: {} }) } },
    saveSnoozeState: () => written.push(role), scheduleSnoozeTimer: () => {},
    regroup: () => {}, resendWindowSets: () => {},
  }, 'advanceSnoozeNow').advanceSnoozeNow({ silent: true });
  ctx('picker'); ctx('answers'); ctx('ask');
  assert.deepStrictEqual(written, ['picker']);
});

const PickerAnswers = require('../frontend-src/picker-answers.js');
const flush = () => new Promise(resolve => setImmediate(resolve));
const calls = () => {
  const list = [];
  const invoke = (cmd, args) => { list.push([cmd, args && JSON.parse(JSON.stringify(args))]); return Promise.resolve(); };
  return { list, invoke };
};

test('Answer из списка: просьба открыть окно, кадр список не спрашивает', () => {
  const { list, invoke } = calls();
  const ctx = run({ ROLE: 'picker', invoke }, 'openAnswers');
  ctx.openAnswers('s1');
  ctx.openAnswers();
  assert.deepStrictEqual(list, [['open_answers', { id: 's1' }], ['open_answers', { id: null }]]);
});

test('`/a` в поиске списка: окно Answer и пустая строка поиска', () => {
  const { list, invoke } = calls();
  const ctx = run({
    ROLE: 'picker', invoke, active: 3, selectionReset: false, CONFIG: {}, search: { value: '/a ' },
    shownModeAndQuery: () => ({ mode: ctx.search.value.startsWith('/a') ? 'answers' : 'sessions', query: '' }),
    regroup: () => {},
  }, 'onSearchInput', 'openAnswers');
  ctx.onSearchInput();
  assert.deepStrictEqual(list, [['open_answers', { id: null }]]);
  assert.strictEqual(ctx.search.value, '');
});

test('answers-open по другой сессии грузит её, комментарий прежней остаётся', async () => {
  const { list } = calls();
  const review = id => ({ version: 'v', id, name: id, state: 'idle', at: 1, kind: 'review', text: 't', notesOk: true, waiting: [] });
  const ctx = run({
    ROLE: 'answers', CONFIG: { answersIncludeSeen: false }, window: { PickerAnswers, getSelection: () => ({ removeAllRanges() {} }) },
    answersState: PickerAnswers.initialState(review('s1')), answersSeq: 0, answersDone: new Set(),
    answersDraft: { key: 's1', note: null, quote: 'q', at: 0 }, answersBox: { value: 'мой', hidden: false },
    answersNotes: new Map(), answersPicks: new Map(), answersReplies: new Map(),
    keepDraft: () => {}, focusSearch: () => {}, syncReplyBox: () => {}, render: () => {}, showMode: () => {},
    shownModeAndQuery: () => ({ mode: 'answers' }),
    invoke: (cmd, args) => { list.push([cmd, args.id, args.active]); return Promise.resolve(review(args.id)); },
  }, 'onAnswersOpen', 'openAnswers', 'loadAnswers', 'withDrafts', 'closeDraft', 'withOpenNote');
  ctx.onAnswersOpen({ id: 's2', byHotkey: false });
  await flush();
  assert.deepStrictEqual(list, [['answers_frame', 's2', false]]);
  assert.strictEqual(ctx.answersState.frame.id, 's2');
  assert.strictEqual(ctx.answersNotes.get('s1')[0].comment, 'мой');
});

test('в окнах ask и answers наборы окон, проектный хоткей и Reopen не шлют ничего', async () => {
  for (const role of ['ask', 'answers']) {
    // Пустой контекст: любой шаг дальше проверки роли — ReferenceError.
    const ctx = run({ ROLE: role }, 'sendWindowSets', 'openProjectHotkey', 'requestReopenDisconnected');
    ctx.sendWindowSets({});
    await ctx.openProjectHotkey({});
    ctx.requestReopenDisconnected();
  }
});

test('pin-changed красит кнопку в каждом окне, файл пишет только список', () => {
  for (const role of ['picker', 'ask', 'answers']) {
    const done = [];
    const ctx = run({
      ROLE: role, pin: 'once', paintToggles: () => done.push('paint'), saveUi: () => done.push('save'),
    }, 'onPinChanged');
    ctx.onPinChanged('off');
    assert.strictEqual(ctx.pin, 'off');
    assert.deepStrictEqual(done, role === 'picker' ? ['paint', 'save'] : ['paint'], role);
  }
});

test('в окнах ask и answers render список не рисует', () => {
  const ctx = run({
    ROLE: 'ask', window: { ProjectList: { markHotkeysTaken() {} } }, rows: [], projectRows: [], hotkeysTaken: [],
    CONFIG: {}, transcriptSearch: { reset() {} }, answersState: null, notice: '', error: 'boom',
    shownModeAndQuery: () => ({ mode: 'sessions', query: '' }),
    answersPanel: { style: {} }, list: { style: {} }, message: { style: {} },
  }, 'render');
  ctx.render();
  assert.strictEqual(ctx.list.style.display, 'none');
  assert.strictEqual(ctx.message.textContent, 'boom');
});

test('показ: список начинает с чистой строки, ask и answers своё не трогают и перечитывают ui.json', () => {
  const shown = (role) => {
    const done = [];
    const noop = () => {};
    const ctx = run({
      ROLE: role, search: { value: '/a ', focus: noop, select: noop }, rows: [1], error: '',
      active: 5, selectionReset: false, activePanel: 'x', hoverProjectCwd: 'x', message: {},
      document: { body: { classList: { remove: noop } } },
      invoke: () => Promise.resolve(), applyUsage: noop, paintUsage: noop, closeMenu: noop, closeInfo: noop,
      closeKeys: noop, advanceSnoozeNow: () => false, render: noop, refreshBell: noop,
      reloadUi: () => done.push('ui'),
    }, 'beginShow');
    ctx.beginShow();
    return [ctx.search.value, done.length];
  };
  assert.deepStrictEqual(shown('picker'), ['', 0]);
  assert.deepStrictEqual(shown('answers'), ['/a ', 1]);
  assert.deepStrictEqual(shown('ask'), ['/a ', 1]);
});

test('страница подписана только на события своего окна и выбор строки шлёт только из списка', () => {
  // `event.listen` получает и `emit_to` соседних окон (цель Any).
  assert.doesNotMatch(SESSIONS_HTML, /const \{ listen \} = window\.__TAURI__\.event/);
  assert.match(SESSIONS_HTML, /getCurrentWebviewWindow\(\);\s*const listen = \(name, handler\) => own\.listen\(name, handler\);/);
  assert.match(SESSIONS_HTML, /createSelectionSync\(\s*id => \(ROLE === 'picker' \? invoke\('set_picker_selection'/);
});

test('клавиши списка в окнах ask и answers не работают', () => {
  assert.match(SESSIONS_HTML, /ROLE !== 'picker' && plainCtrl && \/\^Key\[PLHF\]\$\/\.test\(e\.code\)/);
});
