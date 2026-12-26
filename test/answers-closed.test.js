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
const keysOf = require('./keys-of');
const SessionWindows = require('../frontend-src/session-windows.js');
const { countWaiting } = require('../frontend-src/session-actions.js');
const SessionGroups = require('../frontend-src/session-groups.js');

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
  const label = /<span class="ans-waiting ans-closed">session closed<\/span>/;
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

test('w, s, t, r и Enter — только подсказка: ни отправки, ни команды', () => {
  for (const key of ['w', 's', 't', 'r', 'Enter']) {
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
    CONFIG: { windowHost: 'box', mqtt: {} },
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
  const expected = [['seen_session_mqtt', { id: 'c1', targets: [{ base: '', http: '127.0.0.1:1234' }] }]];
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

function count(rows, closed) {
  return run(['waitingNow'], 'waitingNow()', {
    answersHere: () => true,
    lastState: { sessions: [] },
    rowsOf: () => rows,
    CONFIG: { answersIncludeSeen: true },
    dimmedSent: new Set(),
    closedIds: new Set(closed),
    window: { SessionActions: { countWaiting } },
  });
}

test('счётчик — живые плюс закрытые', () => {
  assert.strictEqual(count([], ['c1', 'c2']), 2);
  assert.strictEqual(count([LIVE], ['c1', 'c2']), 3);
  assert.strictEqual(count([LIVE], []), 1);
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
function regrouped(mode, closed) {
  const ctx = {
    ROLE: 'picker',
    shownModeAndQuery: () => ({ mode, query: '' }),
    CONFIG: { onlyLive: true, windowHost: '' },
    toggles: { showAll: false, onlyWindow: false, showDesktop: true, hideStale: true },
    window: { SessionGroups, SessionWindows },
    refreshSnoozeResolved: () => {},
    dimmedAt: () => r => !r.live,
    snoozeResolved: { snoozedIds: new Set() },
    closedIds: new Set(closed),
    lastState: { sessions: [{ id: 'c1', title: 'demo', cwd: '/p/demo', live: false }] },
    seen: {}, localUnread: {}, sortMode: 'name', order: {}, groups: [],
    paintSort: () => {}, paintToggles: () => {}, render: () => {},
  };
  run(['regroup'], 'regroup()', ctx);
  return JSON.parse(JSON.stringify(ctx.groups))
    .map(g => [g.key, g.sessions.map(s => s.id), (g.closed || []).map(s => s.id)]);
}

test('закрытая стоит в Closed, после q — в History; префиксы /l, /r, /h как раньше', () => {
  assert.deepStrictEqual(regrouped('sessions', ['c1']), [['live', [], ['c1']]]);
  // q прочитал: из очереди ушла — с onlyLive строки нет, в /h она в History.
  assert.deepStrictEqual(regrouped('sessions', []), []);
  for (const mode of ['local', 'remote', 'history']) {
    assert.deepStrictEqual(regrouped(mode, ['c1']), [['past', ['c1'], []]], mode);
  }
});

test('страница из лога закрытой сессии остаётся закрытой', () => {
  const pages = [{ entry: 'log-1' }, { entry: 'live' }];
  const frame = AnswersLog.logFrame({ entry: 'log-1', text: 'older' }, FRAME, pages);
  assert.strictEqual(frame.closed, true);
  assert.strictEqual(PickerAnswers.onKey(PickerAnswers.initialState(frame), 'w').end, undefined);
  assert.ok(!('closed' in AnswersLog.logFrame({ entry: 'log-1' }, { id: 'a' }, pages)));
});
