// Пробуждение отложенного по событию (дизайн 29.12: что зовёт кнопкой, то и
// будит): чистый модуль и вызовы из sessions.html.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SessionSnooze = require('../frontend-src/session-snooze.js');

const { snoozeSession, unsnoozeSession, advanceSnooze, normalizeSnoozeState, wakeByEvents, activeWakes } = SessionSnooze;

const NOW = 1_800_000_000;
const AFTER = NOW + 60;
const BEFORE = NOW - 60;

// head → child → grand, рядом чужая сессия.
const ROWS = [
  { id: 'head', title: 'head' },
  { id: 'child', title: 'child', headId: 'head' },
  { id: 'grand', title: 'grand', headId: 'child' },
  { id: 'other', title: 'other' },
];
const sessions = agents => ROWS.map(r => ({ id: r.id, agent: agents[r.id] }));

const snoozed = (...ids) => ids.reduce((s, id) => snoozeSession(s, id, 3600, NOW), null);
const wake = (state, agents, now = AFTER) => wakeByEvents(state, ROWS, sessions(agents), now);

const human = at => ({ turnFrom: 'human', humanAt: at });

test('snoozeSession запоминает время откладывания: позднее из часов машины и generated ответа', () => {
  assert.deepStrictEqual(snoozeSession(null, 's', 3600, NOW).snoozedAt, { s: NOW });
  assert.deepStrictEqual(snoozeSession(null, 's', 3600, NOW, NOW + 3.5).snoozedAt, { s: NOW + 3.5 });
  assert.deepStrictEqual(snoozeSession(null, 's', 3600, NOW, BEFORE).snoozedAt, { s: NOW });
  assert.deepStrictEqual(snoozeSession(null, 's', 3600, NOW, 0).snoozedAt, { s: NOW });
});

test('snoozedAt живёт только вместе с active и переживает normalize', () => {
  const state = snoozed('a', 'b');
  assert.deepStrictEqual(normalizeSnoozeState(JSON.parse(JSON.stringify(state))), state);
  assert.deepStrictEqual(unsnoozeSession(state, 'a', AFTER).snoozedAt, { b: NOW });
  assert.ok(!('snoozedAt' in advanceSnooze(state, NOW + 3600).state), 'истёкшие уносят отметку');
  assert.ok(!('snoozedAt' in advanceSnooze(state, AFTER, { closedIds: ['a', 'b'] }).state));
  assert.deepStrictEqual(
    normalizeSnoozeState({ active: { a: AFTER }, snoozedAt: { a: 'x', b: NOW } }),
    { active: { a: AFTER }, woken: {} },
  );
});

test('промпт человека, письмо и новый вопрос будят — своей сессии и любого потомка', () => {
  for (const id of ['head', 'child', 'grand']) {
    for (const agent of [human(AFTER), { mailAt: AFTER }, { askedAt: AFTER }]) {
      const res = wake(snoozed('head'), { [id]: agent });
      assert.strictEqual(res.changed, true, `${id} ${JSON.stringify(agent)}`);
      assert.deepStrictEqual(res.state.active, {});
      assert.deepStrictEqual(res.state.woken, { head: { at: AFTER, blink: true } });
      assert.ok(!('snoozedAt' in res.state));
    }
  }
});

test('события до откладывания, промпт head, чужая сессия и строка без новых полей не будят', () => {
  const quiet = [
    { head: human(BEFORE) }, { head: human(NOW) }, { head: { mailAt: BEFORE, askedAt: BEFORE, loudAt: BEFORE } },
    { child: { turnFrom: 'head', humanAt: AFTER } }, { head: { turnFrom: 'child', humanAt: AFTER } },
    { other: { ...human(AFTER), mailAt: AFTER, askedAt: AFTER, loudAt: AFTER } },
    { head: { state: 'review', updated: AFTER } }, {},
  ];
  for (const agents of quiet) {
    const res = wake(snoozed('head'), agents);
    assert.strictEqual(res.changed, false, JSON.stringify(agents));
    assert.deepStrictEqual(res.state, snoozed('head'));
  }
});

test('громкий итог будит только самой отложенной сессии', () => {
  assert.strictEqual(wake(snoozed('head'), { head: { loudAt: AFTER } }).changed, true);
  assert.strictEqual(wake(snoozed('head'), { child: { loudAt: AFTER }, grand: { loudAt: AFTER } }).changed, false);
  // Отложенный ребёнок — сам себе «самая отложенная», а head над ним — нет.
  const res = wake(snoozed('head', 'child'), { child: { loudAt: AFTER } });
  assert.deepStrictEqual(Object.keys(res.state.active), ['head']);
  assert.deepStrictEqual(Object.keys(res.state.woken), ['child']);
});

test('событие в потомке снимает все отложенные на пути, но не боковые', () => {
  const res = wake(snoozed('head', 'child', 'other'), { grand: { askedAt: AFTER } });
  assert.deepStrictEqual(Object.keys(res.state.active), ['other']);
  assert.deepStrictEqual(Object.keys(res.state.woken).sort(), ['child', 'head']);
});

test('запись без времени откладывания по событиям не будится', () => {
  const state = { active: { head: NOW + 3600 }, woken: {} };
  const res = wake(state, { head: { ...human(AFTER), mailAt: AFTER, askedAt: AFTER, loudAt: AFTER } });
  assert.strictEqual(res.changed, false);
  assert.deepStrictEqual(res.state, state);
});

test('события фонового форка считаются событиями родителя', () => {
  const list = [...sessions({}), { id: 'fork', kind: 'background', parent: 'head', agent: { loudAt: AFTER } }];
  assert.strictEqual(wakeByEvents(snoozed('head'), ROWS, list, AFTER).changed, true);
});

test('разбуженное событием мигает, а отложенное снова тот же ответ не будит', () => {
  const agents = { head: { loudAt: AFTER } };
  const woke = wake(snoozed('head'), agents).state;
  assert.deepStrictEqual(activeWakes(woke, AFTER), [{ id: 'head', at: AFTER }]);
  // Снова отложили: часы машины отстают, но ответ с событием уже на экране.
  const again = snoozeSession(woke, 'head', 3600, NOW + 30, AFTER);
  assert.strictEqual(wake(again, agents, AFTER + 1).changed, false);
});

// ── страница ────────────────────────────────────────────────────────────────

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

function page(over = {}) {
  const calls = [];
  const none = () => {};
  const ctx = {
    ROLE: 'picker', CONFIG: { stale: { sessionHours: 2 } }, snoozeState: normalizeSnoozeState(null),
    lastState: {}, window: { SessionSnooze }, Date: { now: () => AFTER * 1000 },
    rowsOf: state => state.sessions, saveSnoozeState: () => calls.push('save'), scheduleSnoozeTimer: none,
    regroup: () => calls.push('regroup'), resendWindowSets: none, markSeenNow: () => Promise.resolve(''),
    showNotice: none,
    ...over,
  };
  vm.createContext(ctx);
  vm.runInContext(['advanceSnoozeNow', 'snoozeRow'].map(sourceOf).join('\n'), ctx, { filename: 'sessions.html' });
  return { ctx, calls };
}

const answer = agent => ({ generated: AFTER, sessions: [{ id: 'head', live: true, agent }] });

test('advanceSnoozeNow будит событием из последнего ответа; пишет только окно списка', () => {
  for (const [role, saved] of [['picker', ['save']], ['answers', []]]) {
    const { ctx, calls } = page({
      ROLE: role, snoozeState: snoozed('head'), lastState: answer({ askedAt: AFTER }),
    });
    assert.strictEqual(ctx.advanceSnoozeNow({ silent: true }), true, role);
    assert.deepStrictEqual(Object.keys(ctx.snoozeState.woken), ['head'], role);
    assert.deepStrictEqual(calls, saved, role);
  }
});

test('advanceSnoozeNow до первого ответа ничего не будит', () => {
  const { ctx } = page({ snoozeState: snoozed('head') });
  assert.strictEqual(ctx.advanceSnoozeNow(), false);
  assert.deepStrictEqual(Object.keys(ctx.snoozeState.active), ['head']);
});

test('snoozeRow берёт время откладывания и из generated ответа', () => {
  const { ctx } = page({ lastState: { generated: AFTER + 5, sessions: [] } });
  ctx.snoozeRow({ id: 'head' }, 3600);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(ctx.snoozeState.snoozedAt)), { head: AFTER + 5 });
});
