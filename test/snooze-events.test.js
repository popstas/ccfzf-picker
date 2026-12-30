// Пробуждение отложенного по событию (дизайн 29.12: что зовёт кнопкой, то и
// будит): чистый модуль и вызовы из sessions.html.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SessionActions = require('../frontend-src/session-actions.js');
const SessionSnooze = require('../frontend-src/session-snooze.js');

const { snoozeSession, unsnoozeSession, advanceSnooze, normalizeSnoozeState, wakeByEvents, activeWakes, applyRequests, resolveSnoozed } = SessionSnooze;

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
  vm.runInContext(['advanceSnoozeNow', 'snoozeRow', 'onPhone'].map(sourceOf).join('\n'), ctx, { filename: 'sessions.html' });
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

test('askedAt и humanAt позже просьбы будят сразу, loudAt раньше неё — нет', () => {
  const rows = [{ id: 'head', live: true, snooze: { at: NOW, until: NOW + 3600 } }];
  const asked = applyRequests(null, rows, AFTER).state;
  for (const agent of [{ askedAt: NOW + 1 }, human(NOW + 1)]) {
    assert.strictEqual(wake(asked, { head: agent }).changed, true, JSON.stringify(agent));
  }
  assert.strictEqual(wake(asked, { head: { loudAt: BEFORE, ...human(BEFORE) } }).changed, false);
});

// Ответ с просьбой агента и страница, на которой она применяется.
const request = (at, until, agent) => ({
  generated: AFTER,
  sessions: [{ id: 'head', live: true, snooze: { at, until }, agent }],
});

function requestPage(over = {}) {
  let now = AFTER;
  const marks = [];
  const made = page({
    Date: { now: () => now * 1000 },
    markSeenNow: (row) => { marks.push(`seen ${row.id}`); return Promise.resolve(''); },
    markUnread: row => marks.push(`unread ${row.id}`),
    ...over,
  });
  return { ...made, marks, tick: (sec) => { now = sec; } };
}

test('страница: просьба убирает сессию из очереди, пишется один раз и в срок возвращает непрочитанной', () => {
  const { ctx, calls, marks, tick } = requestPage({ lastState: request(NOW, NOW + 600) });
  const queued = () => SessionActions.countWaiting(
    [{ id: 'head', live: true, agentState: 'review', window: {} }],
    { snoozed: resolveSnoozed(ctx.lastState.sessions, ctx.snoozeState, AFTER).snoozedIds },
  );
  assert.strictEqual(queued(), 1);
  assert.strictEqual(ctx.advanceSnoozeNow(), true);
  assert.strictEqual(queued(), 0);
  assert.strictEqual(ctx.advanceSnoozeNow(), false, 'тот же ответ второй раз');
  assert.deepStrictEqual(calls, ['save', 'regroup']);
  assert.deepStrictEqual(marks, ['seen head']);

  tick(NOW + 600);
  assert.strictEqual(ctx.advanceSnoozeNow(), true);
  assert.deepStrictEqual(Object.keys(ctx.snoozeState.woken), ['head']);
  assert.deepStrictEqual(marks, ['seen head', 'unread head']);
});

test('страница: просьба, разбуженная в том же проходе, и чужое окно не отмечают просмотренной', () => {
  const woken = requestPage({ lastState: request(NOW, NOW + 600, { askedAt: NOW + 1 }) });
  woken.ctx.advanceSnoozeNow({ silent: true });
  assert.deepStrictEqual(Object.keys(woken.ctx.snoozeState.woken), ['head']);
  assert.deepStrictEqual(woken.marks, []);

  const other = requestPage({ ROLE: 'answers', lastState: request(NOW, NOW + 600) });
  other.ctx.advanceSnoozeNow({ silent: true });
  assert.deepStrictEqual(Object.keys(other.ctx.snoozeState.active), ['head']);
  assert.deepStrictEqual(other.marks, []);
  assert.deepStrictEqual(other.calls, []);
});

test('страница: снятие просьбой и истёкшая просьба не отмечают просмотренной', () => {
  const asked = applyRequests(null, request(NOW, NOW + 600).sessions, AFTER).state;
  for (const [state, answered] of [
    [asked, request(NOW + 1, 0)],
    [normalizeSnoozeState(null), request(BEFORE - 600, BEFORE)],
  ]) {
    const { ctx, marks } = requestPage({ snoozeState: state, lastState: answered });
    ctx.advanceSnoozeNow({ silent: true });
    assert.deepStrictEqual(ctx.snoozeState.active, {});
    assert.deepStrictEqual(marks, []);
  }
});

// Телефон `snooze.json` не хранит: просьба применялась бы на каждой загрузке
// заново и слала бы менеджеру отметки за уже снятое на компьютере.
test('страница: на телефоне просьба не применяется и отметок не шлёт', () => {
  const { ctx, calls, marks } = requestPage({
    lastState: request(NOW, NOW + 600),
    document: { body: { classList: { contains: name => name === 'phone' } } },
  });
  assert.strictEqual(ctx.advanceSnoozeNow(), false);
  assert.deepStrictEqual(ctx.snoozeState.active, {});
  assert.deepStrictEqual([calls, marks], [[], []]);
});

test('страница: просьба ожившей отложенной закрытой переживает отсев closedIds', () => {
  const closed = snoozeSession(null, 'head', 7200, NOW - 600, 0, { closed: true });
  const { ctx } = requestPage({ snoozeState: closed, lastState: request(NOW, NOW + 600) });
  ctx.advanceSnoozeNow({ closedIds: new Set(['head']), silent: true });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(ctx.snoozeState.active)), { head: NOW + 600 });
});
