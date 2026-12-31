// Итог самозакрытой сессии в Answer: кадр `closed` от менеджера, клавиши,
// `q` без окна и счётчик строки «N sessions waiting». Функции страницы — в vm,
// тем же приёмом, что в waiting-line.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PickerAnswers = require('../frontend-src/picker-answers.js');
const AnswersLog = require('../frontend-src/answers-log.js');
const TaskStatus = require('../frontend-src/task-status.js');
const keysOf = require('./keys-of');
const SessionWindows = require('../frontend-src/session-windows.js');
const SessionActions = require('../frontend-src/session-actions.js');
const { countWaiting } = SessionActions;
const SessionGroups = require('../frontend-src/session-groups.js');
const SessionSnooze = require('../frontend-src/session-snooze.js');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const SESSIONS_HTML = read('sessions.html');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

function run(names, call, ctx) {
  vm.createContext(ctx);
  return vm.runInContext(`${names.map(sourceOf).join('\n')}\n${call}`, ctx, { filename: 'sessions.html' });
}

const FRAME = {
  id: 'c1', version: 'v1', name: 'demo-session', kind: 'review', closed: true, readOnly: true,
  reason: 'сессия закрыта', text: 'All tests pass.', waiting: [{ id: 'c1', name: 'demo-session', closed: true }],
};
const closed = (over = {}) => PickerAnswers.initialState({ ...FRAME, ...over });
const KEYS = 'q seen · e reopen · ^R refresh · Tab next · Esc close';

test('причина переводится', () => {
  assert.strictEqual(PickerAnswers.reasonText('сессия закрыта'), 'session closed');
});

test('шапка закрытой несёт метку — и со строкой списка, и без неё', () => {
  const label = /<span class="ans-waiting ans-closed">closed<\/span>/;
  assert.match(PickerAnswers.render(closed()), label);
  assert.match(PickerAnswers.render(closed(), 0, { headHtml: '<b>demo-session</b>' }), label);
  assert.doesNotMatch(PickerAnswers.render(closed({ closed: undefined })), label);
});

test('строка клавиш закрытой — без w, s, t и ответа', () => {
  const html = PickerAnswers.render(closed(), 0, { noteKey: 'Alt+Q', statusKey: true });
  assert.strictEqual(keysOf(html), `${KEYS} · Shift+Q false call`);
});

test('у закрытой с историей остаётся листание', () => {
  const html = PickerAnswers.render(closed({ history: { total: 2, index: 2, prev: 'e1' } }));
  assert.strictEqual(keysOf(html), `${KEYS} · Ctrl+↑ older · Ctrl+↓ newer · Shift+Q false call`);
});

test('s, t, r и Enter — только подсказка: ни отправки, ни команды', () => {
  for (const key of ['s', 't', 'r', 'Enter']) {
    const state = closed({ notesOk: true });
    assert.deepStrictEqual(PickerAnswers.onKey(state, key),
      { state: { ...state, hint: 'the session is closed' }, handled: true }, key);
  }
});

test('q, e, Tab и Esc работают', () => {
  const act = key => PickerAnswers.onKey(closed(), key);
  assert.deepStrictEqual([act('q').seen, act('q').go], ['c1', 'next']);
  assert.strictEqual(act('e').go, 'open');
  assert.strictEqual(act('Tab').go, 'next');
  assert.strictEqual(act('Escape').go, 'back');
});

const HOSTS = [{ host: 'mac', http: { port: 9 }, openSession: true }, { host: 'box', http: { port: 1234 } }];

function seen(sessions) {
  const calls = [];
  run(['seenFromAnswers', 'answersRow', 'markSeenNow', 'sendMark', 'managerReachable', 'managerHttpHere'], "seenFromAnswers('c1')", {
    window: { SessionWindows },
    CONFIG: { windowHost: 'box' },
    lastState: { sessions, windowHosts: HOSTS },
    rowsOf: state => state.sessions,
    localUnread: {},
    markSeen: async () => {},
    regroup: () => {},
    render: () => {},
    showNotice: () => {},
    error: '',
    invoke: async (cmd, args) => { calls.push([cmd, JSON.parse(JSON.stringify(args))]); },
  });
  return calls;
}

test('q уходит менеджеру своей машины без строки и со строкой без окна', () => {
  // Чужой трекер первым: просьба обязана уйти своему, а не `able[0]`.
  const expected = [['seen_session', { id: 'c1', targets: [{ http: '127.0.0.1:1234' }] }]];
  assert.deepStrictEqual(seen([]), expected);
  assert.deepStrictEqual(seen([{ id: 'c1', live: false }]), expected);
});

function fromAnswers(sessions, frame) {
  const calls = [];
  run(['openFromAnswers', 'answersRow'], "openFromAnswers('c1')", {
    lastState: { sessions },
    rowsOf: state => state.sessions,
    answersState: { frame },
    openSession: row => calls.push(['open', row.id]),
    answersReopening: new Set(),
    focusSession: row => calls.push(['focus', row.id]),
    showNotice: text => calls.push(['notice', text]),
    render: () => {},
  });
  return calls;
}

test('e: строка закрытой открывается обычной дорогой, без строки — сообщение, а не подъём окна', () => {
  assert.deepStrictEqual(fromAnswers([{ id: 'c1' }], FRAME), [['open', 'c1']]);
  assert.deepStrictEqual(fromAnswers([], FRAME), [['notice', 'the session is closed and not in the list']]);
  // Живая из `waiting` без строки — как раньше.
  assert.deepStrictEqual(fromAnswers([], { id: 'c1' }), [['focus', 'c1']]);
});

const LIVE = { id: 'a', live: true, window: {}, windowHost: '', agentState: 'review', agentSeen: false };

function count(rows, closed, snoozed = []) {
  return run(['waitingNow'], 'waitingNow()', {
    answersHere: () => true,
    lastState: { sessions: [] },
    rowsOf: () => rows,
    CONFIG: { answersIncludeSeen: true },
    dimmedSent: new Set(),
    closedIds: new Set(closed),
    snoozeResolved: { snoozedIds: new Set(snoozed) },
    window: { SessionActions: { countWaiting } },
  });
}

test('счётчик — живые плюс закрытые без отложенных', () => {
  assert.strictEqual(count([], ['c1', 'c2']), 2);
  assert.strictEqual(count([LIVE], ['c1', 'c2']), 3);
  assert.strictEqual(count([LIVE], []), 1);
  assert.strictEqual(count([LIVE], ['c1', 'c2'], ['c1', 'a']), 1);
});

test('список закрытых приезжает событием: пересборка только на смену, под перетаскиванием — после него', () => {
  let regroups = 0;
  const ctx = { closedIds: new Set(), drag: null, regroup: () => { regroups += 1; } };
  run(['applyClosedWaiting'], "applyClosedWaiting(['a']); applyClosedWaiting(['a']); applyClosedWaiting(['b']); applyClosedWaiting([])", ctx);
  assert.strictEqual(regroups, 3);
  assert.strictEqual(ctx.closedIds.size, 0);
  ctx.drag = {};
  vm.runInContext("applyClosedWaiting(['a'])", ctx);
  assert.deepStrictEqual([regroups, ctx.drag.regroup], [3, true]);
  // Имя события общее у страницы и опроса трея.
  assert.match(SESSIONS_HTML, /listen\('closed-waiting', \(event\) => applyClosedWaiting\(event\.payload\)\)/);
  assert.match(read('src-tauri/src/tray_unread.rs'), /"closed-waiting"/);
});

// Что `regroup` кладёт в `groups`: настоящие отсевы и группировка, заглушено окружение.
function regrouped(mode, closed, snoozeState = SessionSnooze.normalizeSnoozeState(null)) {
  const nowSec = Math.floor(Date.now() / 1000);
  const ctx = {
    ROLE: 'picker',
    shownModeAndQuery: () => ({ mode, query: '' }),
    CONFIG: { onlyLive: true, windowHost: '' },
    toggles: { showAll: false, onlyWindow: false, showDesktop: true, hideStale: true },
    window: { SessionGroups, SessionWindows, SessionSnooze },
    snoozeState,
    refreshSnoozeResolved: () => {
      ctx.snoozeResolved = SessionSnooze.resolveSnoozed(ctx.lastState.sessions, ctx.snoozeState, nowSec);
    },
    dimmedAt: () => r => !r.live,
    snoozeResolved: { snoozedIds: new Set(), rootOf: new Map(), untilOf: new Map(), wakeAtOf: new Map() },
    closedIds: new Set(closed),
    lastState: { sessions: [{ id: 'c1', title: 'demo', cwd: '/p/demo', live: false }] },
    seen: {}, localUnread: {}, sortMode: 'name', order: {}, groups: [], bellMode: null, cards: false, phoneList: () => false,
    paintSort: () => {}, paintToggles: () => {}, render: () => {},
  };
  run(['groupBy', 'regroup'], 'regroup()', ctx);
  return JSON.parse(JSON.stringify(ctx.groups))
    .map(g => [g.key, g.sessions.map(s => s.id), (g.closed || []).map(s => s.id), (g.snoozed || []).map(s => s.id)]);
}

test('закрытая стоит в Closed, при snooze — в Snoozed, после q — в History; префиксы /l, /r, /h как раньше', () => {
  assert.deepStrictEqual(regrouped('sessions', ['c1']), [['live', [], ['c1'], []]]);
  // Отложенная закрытая переезжает из Closed в Snoozed и переживает onlyLive + hideStale.
  const nowSec = Math.floor(Date.now() / 1000);
  const snoozedClosed = SessionSnooze.snoozeSession(null, 'c1', 3600, nowSec, nowSec, { closed: true });
  assert.deepStrictEqual(regrouped('sessions', ['c1'], snoozedClosed), [['live', [], [], ['c1']]]);
  assert.deepStrictEqual(regrouped('sessions', [], snoozedClosed), [['live', [], [], ['c1']]]);
  // Под /l, /r, /h отложенная закрытая остаётся в History (не попадает в local/remote).
  assert.deepStrictEqual(regrouped('history', [], snoozedClosed), [['past', ['c1'], [], []]]);
  // q прочитал: из очереди ушла — с onlyLive строки нет, в /h она в History.
  assert.deepStrictEqual(regrouped('sessions', []), []);
  for (const mode of ['local', 'remote', 'history']) {
    assert.deepStrictEqual(regrouped(mode, ['c1']), [['past', ['c1'], [], []]], mode);
  }
});

test('страница из лога закрытой сессии остаётся закрытой', () => {
  const pages = [{ entry: 'log-1' }, { entry: 'live' }];
  const frame = AnswersLog.logFrame({ entry: 'log-1', text: 'older' }, FRAME, pages);
  assert.strictEqual(frame.closed, true);
  assert.strictEqual(PickerAnswers.onKey(PickerAnswers.initialState(frame), 'w').end, undefined);
  assert.ok(!('closed' in AnswersLog.logFrame({ entry: 'log-1' }, { id: 'a' }, pages)));
});

// ── `resumable`: Send поднимает закрытую сессию и отдаёт ей ответ ──────────

// Как по контракту менеджера: без `readOnly` и `reason`, с `notesOk`.
const RESUMABLE = { id: 'c1', version: 'v1', kind: 'review', closed: true, resumable: true, notesOk: true, text: 'Done.', waiting: [] };
const QUESTIONS = [1, 2].map(n => ({ n, text: `q${n}`, options: [{ letter: 'a', text: 'x' }, { letter: 'b', text: 'y' }] }));
const resumable = (over = {}) => PickerAnswers.initialState({ ...RESUMABLE, ...over });
const asking = (over = {}) => resumable({ kind: 'choices', questions: QUESTIONS, ...over });

test('resumable: r и Enter открывают поле ответа, Enter в нём отправляет', () => {
  for (const state of [resumable(), resumable({ kind: 'none', text: undefined })]) {
    for (const key of ['r', 'Enter']) assert.deepStrictEqual(PickerAnswers.onKey(state, key).state.reply, { text: '' }, key);
    const sent = PickerAnswers.onKey(PickerAnswers.setReply(state, 'go on'), 'Enter').send;
    assert.deepStrictEqual(sent, { id: 'c1', version: 'v1', picks: [], notes: 'go on' });
  }
});

test('resumable: буквы, цифры, комментарии и Send', () => {
  let state = PickerAnswers.onKey(asking(), 'a').state;
  state = PickerAnswers.onKey(state, '2').state;
  assert.deepStrictEqual(state.picks, [{ n: 1, letter: 'a' }, { n: 2, letter: 'b' }]);
  const notes = [{ quote: 'q1', comment: 'why', at: 1 }];
  assert.strictEqual(PickerAnswers.annotateRefusal(state.frame), '');
  assert.strictEqual(PickerAnswers.onKey(state, 'r').write, true);
  const send = { id: 'c1', version: 'v1', picks: state.picks, notes: 'q1 - why' };
  assert.deepStrictEqual(PickerAnswers.onKey(state, 'Enter', notes).send, send);
  assert.deepStrictEqual(PickerAnswers.onClick(state, { send: true }, notes).send, send);
});

test('resumable: s, t — только подсказка, и без метки closed у кадра', () => {
  for (const state of [asking(), resumable({ closed: undefined })]) {
    for (const key of ['s', 't']) {
      assert.deepStrictEqual(PickerAnswers.onKey(state, key),
        { state: { ...state, hint: 'the session is closed' }, handled: true }, key);
    }
  }
});

test('resumable: метка closed и клавиши без w, s, t', () => {
  const label = /ans-closed">closed<\/span><span class="ans-waiting ans-queue"><\/span><\/div>/;
  for (const state of [resumable(), resumable({ closed: undefined })]) {
    const html = PickerAnswers.render(state, 0, { statusKey: true });
    assert.match(html, label);
    assert.strictEqual(keysOf(html), 'q seen · e reopen · ^R refresh · Tab next · Enter or r reply · Ctrl+Enter send and stay · Esc close · Shift+Q false call');
  }
  assert.match(keysOf(PickerAnswers.render(asking())), /q seen · e reopen · \^R refresh · Tab next · Esc close · r reply/);
});

test('resumable: на время отправки — reopening the session…', () => {
  const text = 'reopening the session…';
  assert.strictEqual(PickerAnswers.sendingText(RESUMABLE), text);
  assert.strictEqual(PickerAnswers.sendingText(FRAME), PickerAnswers.SENDING);
});

test('resumable: отказ и unclear на кадре без поля не стирают набранное с экрана', () => {
  // `none` «сессия запускается» после unclear: текст и выбор остаются на прежнем кадре.
  const launching = { id: 'c1', version: 'v2', kind: 'none', reason: 'сессия запускается', waiting: [] };
  for (const result of ['unclear', 'refused']) {
    const state = { ...asking(), picks: [{ n: 1, letter: 'a' }] };
    const out = PickerAnswers.onResult(state, { result, reason: 'сессия запускается', frame: launching }, 'next', PickerAnswers.sendOf(state.frame));
    assert.deepStrictEqual(out, { state: { ...state, hint: 'the session is starting' } }, result);
  }
  // Кадр, на котором отвечают, берётся от менеджера, поле остаётся.
  const typed = PickerAnswers.setReply(resumable(), 'go on');
  const fresh = { ...RESUMABLE, version: 'v2' };
  const out = PickerAnswers.onResult(typed, { result: 'refused', reason: 'x', frame: fresh }, 'next');
  assert.deepStrictEqual([out.state.frame.version, out.state.reply], ['v2', { text: 'go on' }]);
});

test('щит не поднимает закрытую сессию', () => {
  assert.strictEqual(PickerAnswers.allowRefusal(RESUMABLE, 'c1'), 'the session is closed');
});

/** Страница с настоящими `sendAnswers` и соседями; `press` — ответы менеджера по очереди. */
function sending(frame) {
  const calls = [];
  const waiting = [];
  const ctx = {
    window: { PickerAnswers, AnswersLog },
    CONFIG: { answersAfterSend: 'stay' },
    answersState: PickerAnswers.initialState(frame),
    answersBusy: false, answersReopening: new Set(), answersDone: new Set(), answersLog: null, answersDraft: null,
    answersNotes: new Map(), answersPicks: new Map(), answersReplies: new Map(), answersCarry: new Set(),
    answersAsks: new Map(), answersAllowed: new Map(),
    render: () => {}, keepDraft: () => {}, showNotice: () => {}, revealReply: () => {}, showLast: () => {},
    answersPaged: f => f, withDrafts: s => s,
    invoke: (cmd, args) => (cmd !== 'answers_press' ? Promise.resolve(null)
      : new Promise(resolve => { calls.push(JSON.parse(JSON.stringify(args))); waiting.push(resolve); })),
  };
  vm.createContext(ctx);
  vm.runInContext(['sendingThis', 'sendAnswers'].map(sourceOf).join('\n'), ctx, { filename: 'sessions.html' });
  const body = (id = 'c1') => ({ id, version: 'v1', picks: [], notes: 'go' });
  return { ctx, calls, waiting, body };
}

test('страница: resumable просит долгий срок и не занимает отправку другим сессиям', async () => {
  const { ctx, calls, waiting, body } = sending(RESUMABLE);
  const first = ctx.sendAnswers(body());
  assert.strictEqual(ctx.answersState.hint, 'reopening the session…');
  assert.strictEqual(ctx.sendingThis(), true);
  ctx.sendAnswers(body());
  assert.deepStrictEqual(calls, [{ body: body(), resumable: true }]);

  // Пока первая поднимается, соседней живой отвечают обычным сроком.
  ctx.answersState = PickerAnswers.initialState({ id: 'a', version: 'v1', kind: 'review', notesOk: true });
  assert.strictEqual(ctx.sendingThis(), false);
  const second = ctx.sendAnswers(body('a'));
  assert.deepStrictEqual(calls[1], { body: body('a') });
  assert.strictEqual(ctx.answersState.hint, PickerAnswers.SENDING);

  // Ответ первой не освобождает чужую отправку.
  waiting[0]({ result: 'sent', resumed: true, frame: { id: 'c1', kind: 'none', waiting: [] } });
  await first;
  assert.strictEqual(ctx.sendingThis(), true);
  assert.strictEqual(ctx.answersReopening.size, 0);
  waiting[1]({ result: 'sent', frame: { id: 'a', kind: 'none', waiting: [] } });
  await second;
  assert.strictEqual(ctx.answersBusy, false);
});

test('страница: unclear и отказ оставляют выбор и комментарии', async () => {
  for (const result of ['unclear', 'refused']) {
    const { ctx, waiting, body } = sending({ ...RESUMABLE, kind: 'choices', questions: QUESTIONS });
    ctx.answersState = { ...ctx.answersState, picks: [{ n: 1, letter: 'a' }] };
    ctx.answersPicks.set('c1', { picks: ctx.answersState.picks });
    ctx.answersNotes.set('c1', [{ quote: '', comment: 'go', at: 0 }]);
    const done = ctx.sendAnswers(body());
    waiting[0]({ result, reason: 'x', frame: { id: 'c1', version: 'v2', kind: 'none', waiting: [] } });
    await done;
    assert.deepStrictEqual(ctx.answersState.picks, [{ n: 1, letter: 'a' }], result);
    assert.strictEqual(ctx.answersPicks.size, 1, result);
    assert.strictEqual(ctx.answersNotes.get('c1').length, 1, result);
    assert.strictEqual(ctx.answersReopening.size, 0, result);
  }
});

test('страница: пока сессия поднимается, её кадр не перечитывают и не листают', async () => {
  const { ctx } = sending({ ...RESUMABLE, history: { prev: 'log-1', kind: 'log' } });
  ctx.answersReopening.add('c1');
  ctx.answersEnding = false;
  ctx.hasLog = () => true;
  vm.runInContext(['askLog', 'refreshAnswers'].map(sourceOf).join('\n'), ctx);
  assert.strictEqual(ctx.askLog(true), true);
  await ctx.refreshAnswers();
  assert.strictEqual(ctx.answersState.hint, '');
});

test('статус задачи на resumable не определяют и не меняют: ни t, ни Close task, ни автовызова', () => {
  const frame = { ...RESUMABLE, resumable: true };
  assert.strictEqual(TaskStatus.canDetect({ ...frame, resumable: undefined }), true);
  assert.strictEqual(TaskStatus.canDetect(frame), false);
  assert.strictEqual(TaskStatus.autoMode(frame, { taskStatusShow: true, taskStatusAuto: true }), 'read');
});

test('страница: e, пока сессия поднимается, второй копии не открывает', () => {
  const calls = [];
  run(['openFromAnswers', 'answersRow'], "openFromAnswers('c1')", {
    answersReopening: new Set(['c1']),
    lastState: { sessions: [{ id: 'c1' }] }, rowsOf: state => state.sessions,
    answersState: { frame: RESUMABLE },
    openSession: () => calls.push('open'), focusSession: () => calls.push('focus'),
    showNotice: text => calls.push(text), render: () => {},
  });
  assert.deepStrictEqual(calls, ['the session is starting']);
});

test('причины отказа и unclear у resumable переводятся', () => {
  const to = [
    ['сессия не подтвердила ответ за 25 с: посмотрите на её окно', 'the session did not confirm the reply in 25 s: check its window'],
    ['сессия запускается', 'the session is starting'],
    ['сессия, возможно, ещё работает, а окна нет: сессия не поднята', 'the session may still be running without a window: not reopened'],
    ['ответ длиннее 8192 байт', 'the reply is longer than 8192 bytes'],
    // Хвост — подробность запуска, как есть.
    ['сессия не запущена: spawn ENOENT', 'the session did not start: spawn ENOENT'],
  ];
  for (const [from, want] of to) assert.strictEqual(PickerAnswers.reasonText(from), want);
});

test('закрытые agy и codex попадают в Closed (перед Snoozed), живут с onlyLive, считаются в waitingNow и получают контролы closed + resumable', () => {
  const closedVendors = [
    { id: 'v-agy', title: 'agy-done', cwd: '/p/a', live: false, vendor: 'agy' },
    { id: 'v-codex', title: 'codex-done', cwd: '/p/b', live: false, vendor: 'codex' },
  ];
  const snoozedLive = { id: 's-live', title: 'snoozed', cwd: '/p/c', live: true, window: {}, windowHost: '' };
  const ids = closedVendors.map(s => s.id);
  const res = { ok: true, sessions: [...closedVendors, snoozedLive], seen: {}, unread: {} };
  const isClosed = r => ids.includes(r.id);
  const isSnoozed = r => r.id === snoozedLive.id;

  // При onlyLive: true и группировке по умолчанию обе строки попадают в live.closed, а отложенная — в live.snoozed.
  const def = SessionGroups.buildSessionsPayload(res, 'name', {
    onlyLive: true, hideStale: true, isDimmed: r => !r.live, isClosed, isSnoozed,
  });
  assert.deepStrictEqual(def.groups.map(g => g.key), ['live']);
  assert.deepStrictEqual(def.groups[0].closed.map(s => [s.id, s.vendor]), [
    ['v-agy', 'agy'],
    ['v-codex', 'codex'],
  ]);
  assert.deepStrictEqual(def.groups[0].snoozed.map(s => s.id), ['s-live']);

  // При группировке по статусу/типу проекта секция Closed стоит перед Snoozed.
  for (const groupBy of ['status', 'projectType']) {
    const typed = SessionGroups.buildSessionsPayload(res, 'name', {
      onlyLive: true, hideStale: true, isDimmed: r => !r.live, isClosed, isSnoozed, groupBy,
    });
    assert.deepStrictEqual(typed.groups.map(g => g.key), ['closed', 'snoozed'], groupBy);
    assert.deepStrictEqual(typed.groups[0].sessions.map(s => s.id), ids, groupBy);
  }

  // Через настоящий regroup() страницы: строки не-живых agy/codex сохраняются при onlyLive: true.
  const ctx = {
    ROLE: 'picker',
    shownModeAndQuery: () => ({ mode: 'sessions', query: '' }),
    CONFIG: { onlyLive: true, windowHost: '' },
    toggles: { showAll: false, onlyWindow: false, showDesktop: true, hideStale: true },
    window: { SessionGroups, SessionWindows },
    refreshSnoozeResolved: () => {},
    dimmedAt: () => r => !r.live,
    snoozeResolved: { snoozedIds: new Set(['s-live']) },
    closedIds: new Set(ids),
    lastState: { sessions: [...closedVendors, snoozedLive] },
    seen: {}, localUnread: {}, sortMode: 'name', order: {}, groups: [], bellMode: null, cards: false, phoneList: () => false,
    paintSort: () => {}, paintToggles: () => {}, render: () => {},
  };
  run(['groupBy', 'regroup'], 'regroup()', ctx);
  assert.deepStrictEqual(ctx.groups.map(g => g.key), ['live']);
  assert.deepStrictEqual(ctx.groups[0].closed.map(s => s.id), ids);
  assert.deepStrictEqual(ctx.groups[0].snoozed.map(s => s.id), ['s-live']);

  // waitingNow() считает закрытые agy и codex так же, как Claude.
  assert.strictEqual(count([], ids), 2);
  assert.strictEqual(count([LIVE], ids), 3);

  // PickerAnswers отдаёт одинаковые контролы closed и resumable для agy и codex.
  for (const vendor of ['agy', 'codex']) {
    const closedState = closed({ id: `v-${vendor}`, vendor });
    assert.match(PickerAnswers.render(closedState), /<span class="ans-waiting ans-closed">closed<\/span>/);
    assert.strictEqual(keysOf(PickerAnswers.render(closedState, 0, { noteKey: 'Alt+Q', statusKey: true })),
      `${KEYS} · Shift+Q false call`);
    for (const key of ['s', 't', 'r', 'Enter']) {
      assert.deepStrictEqual(PickerAnswers.onKey(closedState, key),
        { state: { ...closedState, hint: 'the session is closed' }, handled: true }, `${vendor}:${key}`);
    }

    const resState = resumable({ id: `v-${vendor}`, vendor });
    assert.match(PickerAnswers.render(resState), /<span class="ans-waiting ans-closed">closed<\/span>/);
    assert.strictEqual(PickerAnswers.sendingText(resState.frame), 'reopening the session…');
    assert.deepStrictEqual(PickerAnswers.onKey(resState, 'r').state.reply, { text: '' }, `${vendor}:r`);
    assert.deepStrictEqual(PickerAnswers.onKey(PickerAnswers.setReply(resState, 'go on'), 'Enter').send,
      { id: `v-${vendor}`, version: 'v1', picks: [], notes: 'go on' }, `${vendor}:send`);
    for (const key of ['s', 't']) {
      assert.deepStrictEqual(PickerAnswers.onKey(resState, key),
        { state: { ...resState, hint: 'the session is closed' }, handled: true }, `${vendor}:res:${key}`);
    }
  }
});

// ── Snooze ответов и закрытых сессий на странице sessions.html ─────────────

function snoozePage(over = {}) {
  const nowSec = over.nowSec || 1_800_000_000;
  const log = { saved: 0, seen: [], unread: [], resent: 0, regrouped: 0, notices: [], next: [] };
  let clockSec = nowSec;
  const ctx = {
    ROLE: 'picker',
    CONFIG: { stale: { sessionHours: 2 }, answersIncludeSeen: true, windowHost: 'nb' },
    Date: { now: () => clockSec * 1000 },
    window: { SessionSnooze, SessionActions, SessionWindows, PickerAnswers },
    snoozeState: SessionSnooze.normalizeSnoozeState(null),
    snoozeResolved: { snoozedIds: new Set(), rootOf: new Map(), untilOf: new Map(), wakeAtOf: new Map() },
    closedIds: new Set(),
    lastState: { generated: nowSec, sessions: [] },
    rowsOf: state => state.sessions,
    rows: [],
    rowKey: r => `s:${r.id}`,
    answersRow: id => (ctx.lastState.sessions || []).find(r => r.id === id),
    answersState: null,
    menuKey: null,
    menuMainData: null,
    localUnread: {},
    seen: {},
    saveSnoozeState: () => { log.saved++; },
    scheduleSnoozeTimer: () => {},
    regroup: () => { log.regrouped++; },
    resendWindowSets: () => { log.resent++; },
    showNotice: text => log.notices.push(text),
    markSeen: async () => {},
    sendMark: async (cmd, row) => {
      if (cmd === 'seen_session') log.seen.push(row.id);
      if (cmd === 'unread_session') log.unread.push(row.id);
      return '';
    },
    markUnread: row => { log.unread.push(row.id); return Promise.resolve(''); },
    closeMenu: () => {},
    renderSnoozeMenu: data => { ctx.menuKey = data.key; ctx.menuMainData = data; },
    sessionName: r => r.label || r.title || r.id,
    nextAfterSnooze: id => log.next.push(id),
    ...over,
  };
  vm.createContext(ctx);
  vm.runInContext([
    'closedSnoozeIds', 'advanceSnoozeNow', 'onPhone', 'snoozeRow', 'unsnoozeRow',
    'markSeenNow', 'seenFromAnswers', 'openAnswersSnooze', 'snoozeFromMenu',
  ].map(sourceOf).join('\n'), ctx, { filename: 'sessions.html' });
  return { ctx, log, setNow: s => { clockSec = s; } };
}

test('страница: snooze закрытой из Answer и из Closed не зовёт seen_session, возвращается по сроку и Unsnooze (Claude, codex, agy)', () => {
  for (const vendor of [undefined, 'codex', 'agy']) {
    const row = { id: `c-${vendor || 'claude'}`, live: false, label: 'done', vendor };
    const { ctx, log, setNow } = snoozePage({
      closedIds: new Set([row.id]),
      lastState: { generated: 1_800_000_000, sessions: [row] },
      rows: [row],
      answersState: PickerAnswers.initialState({
        id: row.id, version: 'v1', name: 'done', kind: 'review', closed: true, closedUnread: true, text: 'ok', waiting: [],
      }),
    });

    // Snooze из Answer по s: ставится closed: true, seen_session НЕ зовётся.
    ctx.openAnswersSnooze(row.id);
    ctx.snoozeFromMenu(1800);
    assert.strictEqual(ctx.snoozeState.closed?.[row.id], true, `${vendor}:closed flag`);
    assert.strictEqual(ctx.snoozeState.returnUnread?.[row.id], undefined, `${vendor}:no returnUnread`);
    assert.deepStrictEqual(log.seen, [], `${vendor}:closed-seen не тронут`);
    assert.deepStrictEqual(log.next, [row.id], `${vendor}:nextAfterSnooze`);

    // Пока сессия остаётся !live, closedSnoozeIds НЕ вычищает её из snooze.json.
    assert.strictEqual(ctx.closedSnoozeIds(ctx.lastState, {}), undefined, `${vendor}:not pruned while dead`);

    // Если сессию открыли заново (live: true), closedSnoozeIds помечает её к снятию.
    const reopened = { generated: 1_800_000_100, sessions: [{ ...row, live: true }] };
    assert.deepStrictEqual([...ctx.closedSnoozeIds(reopened, {})], [row.id], `${vendor}:pruned on reopen`);

    // По истечении срока закрытая снимается без woken и resendWindowSets обновляет менеджер.
    const resentBefore = log.resent;
    setNow(1_800_001_800);
    assert.strictEqual(ctx.advanceSnoozeNow(), true, `${vendor}:expired`);
    assert.strictEqual(ctx.snoozeState.active[row.id], undefined);
    assert.strictEqual(ctx.snoozeState.woken[row.id], undefined, `${vendor}:no woken/blink`);
    assert.deepStrictEqual(log.unread, [], `${vendor}:no markUnread for closed`);
    assert.ok(log.resent > resentBefore, `${vendor}:resendWindowSets`);

    // Snooze из группы Closed списка + ручной Unsnooze.
    ctx.snoozeRow(row, 3600);
    assert.strictEqual(ctx.snoozeState.closed?.[row.id], true);
    assert.deepStrictEqual(log.seen, []);
    ctx.unsnoozeRow(row);
    assert.strictEqual(ctx.snoozeState.active[row.id], undefined);
    assert.strictEqual(ctx.snoozeState.woken[row.id], undefined);
    assert.deepStrictEqual(log.unread, []);
  }
});

test('страница: q (seenFromAnswers) и sent на resumable снимают закрытую из snooze.json', async () => {
  const row = { id: 'c-agy', live: false, label: 'done', vendor: 'agy' };
  const { ctx, log } = snoozePage({
    closedIds: new Set([row.id]),
    lastState: { generated: 1_800_000_000, sessions: [row] },
  });
  ctx.snoozeRow(row, 3600);
  assert.strictEqual(ctx.snoozeState.closed?.['c-agy'], true);

  ctx.seenFromAnswers('c-agy');
  assert.strictEqual(ctx.snoozeState.active['c-agy'], undefined);
  assert.strictEqual(ctx.snoozeState.closed, undefined);
  assert.deepStrictEqual(log.seen, ['c-agy']);

  // Отправка ответа на отложенную resumable закрытую снимает snooze.
  const { ctx: sendCtx, waiting, body } = sending({ ...RESUMABLE, id: 'c-codex', closedUnread: true, vendor: 'codex' });
  let saved = 0;
  let resent = 0;
  sendCtx.window.SessionSnooze = SessionSnooze;
  sendCtx.snoozeState = SessionSnooze.snoozeSession(null, 'c-codex', 3600, 1_800_000_000, 1_800_000_000, { closed: true });
  sendCtx.saveSnoozeState = () => { saved++; };
  sendCtx.scheduleSnoozeTimer = () => {};
  sendCtx.resendWindowSets = () => { resent++; };
  const done = sendCtx.sendAnswers(body('c-codex'));
  waiting[0]({ result: 'sent', resumed: true, frame: { id: 'c-codex', kind: 'none', waiting: [] } });
  await done;
  assert.strictEqual(sendCtx.snoozeState.active['c-codex'], undefined);
  assert.strictEqual(sendCtx.snoozeState.closed, undefined);
  assert.strictEqual(saved, 1);
  assert.strictEqual(resent, 1);
});

test('страница: живая ждущая возвращается в unread по сроку и по Unsnooze, спокойная прочитанная — нет', () => {
  const waitingRow = { id: 'l-wait', live: true, agentState: 'review', agentSeen: false, lastActivity: 100 };
  const quietRow = { id: 'l-quiet', live: true, agentState: 'review', agentSeen: true, lastActivity: 100 };
  const { ctx, log, setNow } = snoozePage({
    lastState: { generated: 1_800_000_000, sessions: [waitingRow, quietRow] },
  });

  // Ждущая из списка → returnUnread: true, спокойная → без returnUnread.
  ctx.snoozeRow(waitingRow, 60);
  ctx.snoozeRow(quietRow, 60);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(ctx.snoozeState.returnUnread)), { 'l-wait': true });
  assert.deepStrictEqual(log.seen, ['l-wait', 'l-quiet']);

  // По истечении срока markUnread зовётся только для l-wait (и в woken[id] стоит unread: true).
  setNow(1_800_000_060);
  ctx.advanceSnoozeNow();
  assert.deepStrictEqual(log.unread, ['l-wait']);
  assert.strictEqual(ctx.snoozeState.woken['l-wait'].unread, true);
  assert.strictEqual(ctx.snoozeState.woken['l-quiet'].unread, undefined);

  // Ручной Unsnooze: для ждущей (или отложенной из Answer) зовёт markUnread без мигания, для спокойной — нет.
  log.unread.length = 0;
  ctx.snoozeRow(quietRow, 600, { fromAnswers: true });
  assert.strictEqual(ctx.snoozeState.returnUnread?.['l-quiet'], true, 'из Answer даже прочитанная ставит returnUnread');
  ctx.unsnoozeRow(quietRow);
  assert.deepStrictEqual(log.unread, ['l-quiet']);
  assert.strictEqual(ctx.snoozeState.woken['l-quiet'].blink, false);

  log.unread.length = 0;
  ctx.snoozeRow(quietRow, 600);
  ctx.unsnoozeRow(quietRow);
  assert.deepStrictEqual(log.unread, [], 'спокойная из списка не возвращается в unread');
});

test('страница: просмотренная с вопросами возвращается в unread только при Include seen', () => {
  for (const includeSeen of [false, true]) {
    const rows = [
      { id: 'l-asks', live: true, agentState: 'review', agentAsks: true, agentSeen: true },
      { id: 'l-dialog', live: true, agentState: 'question', agentDialog: true, agentSeen: true },
    ];
    const { ctx } = snoozePage({ lastState: { generated: 1_800_000_000, sessions: rows } });
    ctx.CONFIG.answersIncludeSeen = includeSeen;
    rows.forEach(row => ctx.snoozeRow(row, 60));
    assert.deepStrictEqual(Object.keys(ctx.snoozeState.returnUnread || {}).sort(),
      includeSeen ? ['l-asks', 'l-dialog'] : [], `includeSeen: ${includeSeen}`);
  }
});

test('w у закрытой как q, у живой закрывает', () => {
  for (const state of [closed(), asking(), resumable({ closed: undefined })]) {
    const result = PickerAnswers.onKey(state, 'w');
    assert.deepStrictEqual(result, PickerAnswers.onKey(state, 'q'));
    assert.strictEqual(result.go, 'next');
    assert.strictEqual(result.seen, state.frame.id);
    assert.strictEqual(result.end, undefined);
  }
  assert.strictEqual(PickerAnswers.onKey(closed({ closed: false, readOnly: false }), 'w').end, 'c1');
});
