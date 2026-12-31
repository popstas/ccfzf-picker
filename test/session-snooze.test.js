const { test } = require('node:test');
const assert = require('node:assert');
const {
  SNOOZE_DURATIONS,
  SNOOZE_BLINK_TTL_SEC,
  parseSnoozeDuration,
  normalizeSnoozeState,
  snoozeSession,
  dropSnooze,
  unsnoozeSession,
  advanceSnooze,
  wakeByEvents,
  resolveSnoozed,
  activeWakes,
  nextDeadlineSec,
  formatSnoozeRemaining,
  formatUntilClock,
  applyRequests,
} = require('../frontend-src/session-snooze');

const NOW = 1_800_000_000;

test('периоды snooze и TTL жёлтого мигания совпадают со спецификацией', () => {
  assert.deepStrictEqual(
    SNOOZE_DURATIONS.map(d => [d.id, d.label, d.sec, d.key]),
    [
      ['30m', '30m', 1800, '`'],
      ['1h', '1h', 3600, '1'],
      ['2h', '2h', 7200, '2'],
      ['3h', '3h', 10800, '3'],
      ['4h', '4h', 14400, '4'],
      ['6h', '6h', 21600, '6'],
      ['8h', '8h', 28800, '8'],
    ],
  );
  assert.strictEqual(SNOOZE_BLINK_TTL_SEC, 3600);
});

test('parseSnoozeDuration понимает часы и минуты, голое число — часы, остальное — ошибка ввода', () => {
  const cases = {
    '2h30m': 9000,
    '2h 30m': 9000,
    ' 2H 30M ': 9000,
    '90m': 5400,
    '3h': 10800,
    '0h 5m': 300,
    '0m': 0,
    '0h0m': 0,
    abc: 0,
    2: 7200,
    24: 86400,
    ' 24 ': 86400,
    0: 0,
    '2h 30': 0,
    '1d': 0,
    '1.5h': 0,
    '30m 2h': 0,
    '2 h': 0,
    '': 0,
    '   ': 0,
  };
  for (const [text, sec] of Object.entries(cases)) {
    assert.strictEqual(parseSnoozeDuration(text), sec, JSON.stringify(text));
  }
  assert.strictEqual(parseSnoozeDuration(undefined), 0);
  assert.strictEqual(parseSnoozeDuration(`${'9'.repeat(400)}h`), 0);
});

test('normalizeSnoozeState отбрасывает мусор, NaN, отрицательные числа и конфликты', () => {
  const norm = normalizeSnoozeState({
    active: {
      ok: NOW + 1800,
      zero: 0,
      neg: -10,
      nan: NaN,
      inf: Infinity,
      str: '1800',
      '   ': NOW + 100,
    },
    woken: {
      // Если id уже в active, устаревшая запись woken не выживает.
      ok: { at: NOW - 10, blink: true },
      wokeBlink: { at: NOW - 5, blink: true },
      wokeQuiet: { at: NOW - 5, blink: false },
      wokeTruthy: { at: NOW - 5, blink: 'yes' },
      badAt: { at: -1, blink: true },
      badEntry: 'junk',
    },
  });
  assert.deepStrictEqual(norm, {
    active: { ok: NOW + 1800 },
    woken: {
      wokeBlink: { at: NOW - 5, blink: true },
      wokeQuiet: { at: NOW - 5, blink: false },
      wokeTruthy: { at: NOW - 5, blink: false },
    },
  });
  assert.deepStrictEqual(normalizeSnoozeState(null), { active: {}, woken: {} });
  assert.deepStrictEqual(normalizeSnoozeState('bad'), { active: {}, woken: {} });
});

test('snoozeSession ставит дедлайн, снимает прошлый woken и не мутирует вход', () => {
  const prev = { active: {}, woken: { s1: { at: NOW - 10, blink: true } } };
  const next = snoozeSession(prev, 's1', 3600, NOW);
  assert.deepStrictEqual(next, { active: { s1: NOW + 3600 }, woken: {}, snoozedAt: { s1: NOW }, last: 3600 });
  assert.deepStrictEqual(prev, { active: {}, woken: { s1: { at: NOW - 10, blink: true } } });
  // Негодные доводы состояние не портят.
  assert.deepStrictEqual(snoozeSession(next, '', 3600, NOW), next);
  assert.deepStrictEqual(snoozeSession(next, 's2', 0, NOW), next);
  assert.deepStrictEqual(snoozeSession(next, 's2', -60, NOW), next);
});

test('unsnoozeSession снимает active и пишет woken без жёлтого мигания', () => {
  const prev = { active: { s1: NOW + 3600 }, woken: {} };
  const next = unsnoozeSession(prev, 's1', NOW);
  assert.deepStrictEqual(next, { active: {}, woken: { s1: { at: NOW, blink: false } } });
  assert.strictEqual(prev.active.s1, NOW + 3600);
});

test('advanceSnooze переводит истёкшие в woken с миганием, чистит протухшие и закрытые', () => {
  const state = {
    active: {
      due: NOW - 1,
      exact: NOW,
      future: NOW + 60,
      closedActive: NOW + 120,
      closedDue: NOW - 5,
    },
    woken: {
      freshWoken: { at: NOW - 3599, blink: true },
      oldWoken: { at: NOW - 3600, blink: true },
      closedWoken: { at: NOW - 10, blink: true },
    },
  };
  const res = advanceSnooze(state, NOW, {
    pruneAfterSec: 3600,
    closedIds: new Set(['closedActive', 'closedDue', 'closedWoken']),
  });
  assert.strictEqual(res.changed, true);
  // Закрытая сессия не просыпается и не мигает, даже если срок вышел.
  assert.deepStrictEqual(res.state, {
    active: { future: NOW + 60 },
    woken: {
      due: { at: NOW - 1, blink: true },
      exact: { at: NOW, blink: true },
      freshWoken: { at: NOW - 3599, blink: true },
    },
  });
  // Повторный прогон в ту же секунду без изменений.
  const again = advanceSnooze(res.state, NOW, { pruneAfterSec: 3600 });
  assert.strictEqual(again.changed, false);
});

test('last — последний выбранный срок: пишется при откладывании, переживает остальные ходы', () => {
  const state = snoozeSession(null, 's1', 64800, NOW);
  assert.strictEqual(state.last, 64800);
  assert.strictEqual(snoozeSession(state, 's2', 0, NOW).last, 64800, 'отказ не меняет');
  assert.strictEqual(snoozeSession(state, '', 60, NOW).last, 64800, 'отказ не меняет');
  assert.strictEqual(snoozeSession(state, 's2', 60, NOW).last, 60);
  assert.strictEqual(normalizeSnoozeState(state).last, 64800);
  assert.strictEqual(unsnoozeSession(state, 's1', NOW).last, 64800);
  assert.strictEqual(advanceSnooze(state, NOW + 70000).state.last, 64800);
  for (const last of [0, -1, NaN, Infinity, '60', null, undefined]) {
    assert.ok(!('last' in normalizeSnoozeState({ last })), String(last));
  }
});

test('resolveSnoozed распространяет snooze на потомков произвольной глубины, а wakeAt — только на главную', () => {
  const rows = [
    { id: 'head', title: 'lead' },
    { id: 'coord', title: 'lead-coord', headId: 'head' },
    { id: 'exec', title: 'lead-exec', headId: 'coord' },
    { id: 'byName', title: 'lead-kid', head: 'lead' },
    { id: 'wokenHead', title: 'woken' },
    { id: 'wokenKid', title: 'woken-kid', headId: 'wokenHead' },
    { id: 'other', title: 'free' },
  ];
  const state = {
    active: {
      head: NOW + 1800,
      // Ребёнок отложен дольше родителя: rootOf остаётся на корневой отложенной
      // сессии, а untilOf — максимум по цепочке предков.
      coord: NOW + 7200,
      expired: NOW - 1,
    },
    woken: {
      wokenHead: { at: NOW - 30, blink: true },
    },
  };
  const r = resolveSnoozed(rows, state, NOW);
  assert.deepStrictEqual([...r.snoozedIds].sort(), ['byName', 'coord', 'exec', 'head']);
  assert.strictEqual(r.rootOf.get('head'), 'head');
  assert.strictEqual(r.rootOf.get('coord'), 'head');
  assert.strictEqual(r.rootOf.get('exec'), 'head');
  assert.strictEqual(r.rootOf.get('byName'), 'head');
  assert.strictEqual(r.untilOf.get('head'), NOW + 1800);
  assert.strictEqual(r.untilOf.get('coord'), NOW + 7200);
  assert.strictEqual(r.untilOf.get('exec'), NOW + 7200);
  assert.strictEqual(r.untilOf.get('byName'), NOW + 1800);
  // wakeAt только у главной сессии, без распространения на детей.
  assert.strictEqual(r.wakeAtOf.get('wokenHead'), NOW - 30);
  assert.strictEqual(r.wakeAtOf.has('wokenKid'), false);
  assert.strictEqual(r.snoozedIds.has('expired'), false);
  assert.strictEqual(r.snoozedIds.has('other'), false);
});

test('activeWakes включает active и мигающие woken в пределах TTL, отсортировано по id', () => {
  const state = {
    active: { b: NOW + 600, a: NOW + 1800 },
    woken: {
      c: { at: NOW - 100, blink: true },
      quiet: { at: NOW - 100, blink: false },
      tooOld: { at: NOW - SNOOZE_BLINK_TTL_SEC, blink: true },
    },
  };
  assert.deepStrictEqual(activeWakes(state, NOW), [
    { id: 'a', at: NOW + 1800 },
    { id: 'b', at: NOW + 600 },
    { id: 'c', at: NOW - 100 },
  ]);
});

test('nextDeadlineSec возвращает минимальный будущий дедлайн или 0', () => {
  assert.strictEqual(nextDeadlineSec({ active: {}, woken: {} }, NOW), 0);
  assert.strictEqual(nextDeadlineSec({ active: { past: NOW - 10, exact: NOW } }, NOW), 0);
  assert.strictEqual(
    nextDeadlineSec({ active: { past: NOW - 10, late: NOW + 7200, soon: NOW + 600 } }, NOW),
    NOW + 600,
  );
});

test('formatSnoozeRemaining и formatUntilClock отдают компактные английские подписи', () => {
  assert.strictEqual(formatSnoozeRemaining(NOW + 6300, NOW), '1h 45m');
  assert.strictEqual(formatSnoozeRemaining(NOW + 1500, NOW), '25m');
  assert.strictEqual(formatSnoozeRemaining(NOW + 7200, NOW), '2h');
  assert.strictEqual(formatSnoozeRemaining(NOW + 10, NOW), '1m');
  assert.strictEqual(formatSnoozeRemaining(NOW, NOW), '');
  assert.strictEqual(formatSnoozeRemaining(NOW - 10, NOW), '');
  assert.strictEqual(formatSnoozeRemaining(NaN, NOW), '');

  const clock = formatUntilClock(Math.floor(new Date(2026, 11, 21, 3, 20, 0).getTime() / 1000));
  assert.strictEqual(clock, 'until 03:20');
  assert.strictEqual(formatUntilClock(0), '');
  assert.strictEqual(formatUntilClock(NaN), '');
});

test('normalizeSnoozeState хранит closed, returnUnread (только у active) и woken.unread', () => {
  const norm = normalizeSnoozeState({
    active: { live1: NOW + 600, closed1: NOW + 600, live2: NOW + 600 },
    woken: {
      w1: { at: NOW - 10, blink: true, unread: true },
      w2: { at: NOW - 10, blink: true, unread: false },
      w3: { at: NOW - 10, blink: false, unread: 'yes' },
    },
    closed: { closed1: true, orphan: true, live1: false },
    returnUnread: { live1: true, closed1: true, orphan: true, live2: 'yes' },
  });
  assert.deepStrictEqual(norm, {
    active: { live1: NOW + 600, closed1: NOW + 600, live2: NOW + 600 },
    woken: {
      w1: { at: NOW - 10, blink: true, unread: true },
      w2: { at: NOW - 10, blink: true },
      w3: { at: NOW - 10, blink: false },
    },
    closed: { closed1: true },
    returnUnread: { live1: true },
  });
});

test('snoozeSession поддерживает closed и returnUnread и сохраняет флаги при продлении', () => {
  const c1 = snoozeSession(null, 'c1', 1800, NOW, NOW, { closed: true, returnUnread: true });
  assert.deepStrictEqual(c1.closed, { c1: true });
  assert.ok(!('returnUnread' in c1), 'у closed нет returnUnread');

  // Продление без опций сохраняет флаг closed.
  const c1ext = snoozeSession(c1, 'c1', 3600, NOW + 60, NOW + 60);
  assert.deepStrictEqual(c1ext.closed, { c1: true });
  assert.strictEqual(c1ext.active.c1, NOW + 3660);

  // Живая с returnUnread сохраняет флаг при продлении и снимает при явном false.
  const l1 = snoozeSession(c1ext, 'l1', 1800, NOW, NOW, { returnUnread: true });
  assert.deepStrictEqual(l1.returnUnread, { l1: true });
  const l1ext = snoozeSession(l1, 'l1', 7200, NOW + 10, NOW + 10);
  assert.deepStrictEqual(l1ext.returnUnread, { l1: true });
  const l1quiet = snoozeSession(l1ext, 'l1', 3600, NOW + 20, NOW + 20, { returnUnread: false });
  assert.ok(!('returnUnread' in l1quiet));
});

test('dropSnooze полностью очищает id без записи в woken, не трогая соседей и last', () => {
  let s = snoozeSession(null, 'c1', 1800, NOW, NOW, { closed: true });
  s = snoozeSession(s, 'l1', 3600, NOW, NOW, { returnUnread: true });
  s = { ...s, woken: { w1: { at: NOW - 5, blink: true, unread: true } } };

  const afterClosed = dropSnooze(s, 'c1');
  assert.strictEqual(afterClosed.active.c1, undefined);
  assert.strictEqual(afterClosed.woken.c1, undefined);
  assert.ok(!('closed' in afterClosed));
  assert.deepStrictEqual(afterClosed.returnUnread, { l1: true });
  assert.strictEqual(afterClosed.last, 3600);

  const afterWoken = dropSnooze(afterClosed, 'w1');
  assert.deepStrictEqual(afterWoken.woken, {});
  assert.deepStrictEqual(dropSnooze(afterWoken, ''), afterWoken);
});

test('unsnoozeSession для closed работает как dropSnooze, для живой — тихий woken без returnUnread', () => {
  let s = snoozeSession(null, 'c1', 1800, NOW, NOW, { closed: true });
  s = snoozeSession(s, 'l1', 1800, NOW, NOW, { returnUnread: true });

  const afterClosed = unsnoozeSession(s, 'c1', NOW + 10);
  assert.strictEqual(afterClosed.active.c1, undefined);
  assert.strictEqual(afterClosed.woken.c1, undefined);
  assert.ok(!('closed' in afterClosed));

  const afterLive = unsnoozeSession(afterClosed, 'l1', NOW + 20);
  assert.deepStrictEqual(afterLive.woken, { l1: { at: NOW + 20, blink: false } });
  assert.ok(!('returnUnread' in afterLive));
});

test('advanceSnooze различает истёкшие closed, живые returnUnread и спокойные живые', () => {
  let s = snoozeSession(null, 'closedDue', 60, NOW, NOW, { closed: true });
  s = snoozeSession(s, 'closedReopened', 600, NOW, NOW, { closed: true });
  s = snoozeSession(s, 'liveUnreadDue', 60, NOW, NOW, { returnUnread: true });
  s = snoozeSession(s, 'liveQuietDue', 60, NOW, NOW);
  s = snoozeSession(s, 'liveFuture', 600, NOW, NOW, { returnUnread: true });

  const res = advanceSnooze(s, NOW + 60, { closedIds: new Set(['closedReopened']) });
  assert.strictEqual(res.changed, true);
  assert.deepStrictEqual(res.expiredClosedIds, ['closedDue']);
  assert.deepStrictEqual(res.expiredLiveUnreadIds, ['liveUnreadDue']);
  assert.deepStrictEqual(res.state.active, { liveFuture: NOW + 600 });
  assert.deepStrictEqual(res.state.returnUnread, { liveFuture: true });
  assert.ok(!('closed' in res.state));
  assert.deepStrictEqual(res.state.woken, {
    liveUnreadDue: { at: NOW + 60, blink: true, unread: true },
    liveQuietDue: { at: NOW + 60, blink: true },
  });
});

test('activeWakes передаёт unread: true только для returnUnread и проснувшихся с unread + blink', () => {
  const state = {
    active: { a: NOW + 600, b: NOW + 600, c: NOW + 600 },
    closed: { c: true },
    returnUnread: { a: true },
    woken: {
      d: { at: NOW - 10, blink: true, unread: true },
      e: { at: NOW - 10, blink: true },
      f: { at: NOW - 10, blink: false, unread: true },
    },
  };
  assert.deepStrictEqual(activeWakes(state, NOW), [
    { id: 'a', at: NOW + 600, unread: true },
    { id: 'b', at: NOW + 600 },
    { id: 'c', at: NOW + 600 },
    { id: 'd', at: NOW - 10, unread: true },
    { id: 'e', at: NOW - 10 },
  ]);
});

test('resolveSnoozed: неживые дети живого head не наследуют snooze, но напрямую отложенная закрытая видна', () => {
  const rows = [
    { id: 'head', title: 'lead', live: true },
    { id: 'liveKid', title: 'k1', headId: 'head', live: true },
    { id: 'deadKid', title: 'k2', headId: 'head', live: false },
    { id: 'liveGrand', title: 'g1', headId: 'deadKid', live: true },
    { id: 'closedSnoozed', title: 'c1', live: false },
  ];
  const state = {
    active: { head: NOW + 1800, closedSnoozed: NOW + 1800 },
    closed: { closedSnoozed: true },
    woken: {},
  };
  const r = resolveSnoozed(rows, state, NOW);
  assert.deepStrictEqual([...r.snoozedIds].sort(), ['closedSnoozed', 'head', 'liveGrand', 'liveKid']);
  assert.strictEqual(r.snoozedIds.has('deadKid'), false);
});

test('wakeByEvents не будит отложенные закрытые сессии', () => {
  const state = snoozeSession(null, 'c1', 3600, NOW, NOW, { closed: true });
  const rows = [{ id: 'c1', title: 'c1', live: false }];
  const res = wakeByEvents(state, rows, [{ id: 'c1', agent: { loudAt: NOW + 60 } }], NOW + 60);
  assert.strictEqual(res.changed, false);
  assert.deepStrictEqual(res.state, state);
});

// ── просьбы агента (`claude-wt session snooze`, поле `snooze` строки) ────────

const asking = (at, until, over = {}) => [{ id: 's', live: true, snooze: { at, until }, ...over }];

test('applyRequests откладывает живую сессию по просьбе и не трогает last', () => {
  const before = { active: {}, woken: { s: { at: NOW - 10, blink: true } }, closed: {}, last: 7200 };
  const res = applyRequests(before, asking(NOW - 5, NOW + 600), NOW);
  assert.strictEqual(res.changed, true);
  assert.deepStrictEqual(res.appliedIds, ['s']);
  assert.deepStrictEqual(res.state, {
    active: { s: NOW + 600 },
    woken: {},
    snoozedAt: { s: NOW - 5 },
    returnUnread: { s: true },
    last: 7200,
    requested: { s: { at: NOW - 5, until: NOW + 600 } },
  });
});

test('applyRequests: тот же at второй раз ничего не меняет, снятое руками не возвращается', () => {
  const rows = asking(NOW - 5, NOW + 600);
  const first = applyRequests(null, rows, NOW).state;
  const again = applyRequests(first, rows, NOW + 1);
  assert.strictEqual(again.changed, false);
  assert.deepStrictEqual(again.appliedIds, []);
  assert.deepStrictEqual(again.state, first);

  const manual = unsnoozeSession(first, 's', NOW + 2);
  const after = applyRequests(manual, rows, NOW + 3);
  assert.strictEqual(after.changed, false);
  assert.deepStrictEqual(after.state.active, {});

  const fresh = applyRequests(manual, asking(NOW + 3, NOW + 900), NOW + 4);
  assert.strictEqual(fresh.changed, true);
  assert.deepStrictEqual(fresh.state.active, { s: NOW + 900 });
});

test('applyRequests: истёкшая просьба, неживая строка и мусор ничего не меняют', () => {
  const rows = [
    ...asking(NOW - 700, NOW - 100),
    { id: 'closed', live: false, snooze: { at: NOW, until: NOW + 600 } },
    { id: 'zero', live: true, snooze: { at: 0, until: NOW + 600 } },
    { id: 'text', live: true, snooze: { at: NOW, until: `${NOW + 600}` } },
    { id: 'none', live: true },
    { id: 'clear', live: true, snooze: { at: NOW, until: 0 } },
  ];
  const res = applyRequests(null, rows, NOW);
  assert.strictEqual(res.changed, false);
  assert.deepStrictEqual(res.appliedIds, []);
  assert.deepStrictEqual(res.state, { active: {}, woken: {} });
});

test('applyRequests: until 0 снимает отложенное просьбой и не трогает отложенное руками', () => {
  const asked = applyRequests(null, asking(NOW, NOW + 600), NOW).state;
  const cleared = applyRequests(asked, asking(NOW + 10, 0), NOW + 10);
  assert.strictEqual(cleared.changed, true);
  assert.deepStrictEqual(cleared.appliedIds, []);
  assert.deepStrictEqual(cleared.state, { active: {}, woken: { s: { at: NOW + 10, blink: false } } });

  const manual = snoozeSession(asked, 's', 7200, NOW + 5);
  const kept = applyRequests(manual, asking(NOW + 10, 0), NOW + 10);
  assert.strictEqual(kept.changed, false);
  assert.deepStrictEqual(kept.state.active, { s: NOW + 5 + 7200 });

  const only = snoozeSession(null, 's', 7200, NOW);
  assert.strictEqual(applyRequests(only, asking(NOW + 10, 0), NOW + 10).changed, false);
});

test('applyRequests вычищает истёкшие записи requested один раз', () => {
  const rows = asking(NOW, NOW + 600);
  const asked = applyRequests(null, rows, NOW).state;
  const late = applyRequests(asked, rows, NOW + 600);
  assert.strictEqual(late.changed, true);
  assert.ok(!('requested' in late.state));
  assert.deepStrictEqual(late.state.active, { s: NOW + 600 }, 'будит advanceSnooze, а не чистка');
  assert.strictEqual(applyRequests(late.state, rows, NOW + 601).changed, false);
  assert.strictEqual(applyRequests(asked, [], NOW + 600).changed, true, 'и без строки сессии');
});

test('requested переживает normalizeSnoozeState и остальные ходы, мусор выбрасывается', () => {
  const good = { at: NOW, until: NOW + 600 };
  assert.deepStrictEqual(normalizeSnoozeState({
    requested: { s: good, a: { at: 'x', until: NOW }, b: { at: NOW }, c: null, d: 5 },
  }), { active: {}, woken: {}, requested: { s: good } });
  const asked = applyRequests(null, asking(NOW, NOW + 600), NOW).state;
  for (const state of [
    unsnoozeSession(asked, 's', NOW + 1),
    dropSnooze(asked, 's'),
    advanceSnooze(asked, NOW + 1, { closedIds: ['s'] }).state,
    snoozeSession(asked, 'other', 60, NOW),
  ]) assert.deepStrictEqual(state.requested, { s: good });
});

test('applyRequests: ручной snooze после просьбы сохраняет свой срок, более новая просьба применяется', () => {
  const rows = asking(NOW, NOW + 600);
  const manual = snoozeSession(null, 's', 7200, NOW + 4);
  const res = applyRequests(manual, rows, NOW + 10);
  assert.strictEqual(res.changed, true, 'просьба запомнена');
  assert.deepStrictEqual(res.appliedIds, []);
  assert.deepStrictEqual(res.state, { ...manual, requested: { s: { at: NOW, until: NOW + 600 } } });

  assert.strictEqual(applyRequests(res.state, rows, NOW + 11).changed, false);
  const woken = unsnoozeSession(res.state, 's', NOW + 12);
  assert.deepStrictEqual(applyRequests(woken, rows, NOW + 13).state.active, {}, 'и после Unsnooze');

  const fresh = applyRequests(res.state, asking(NOW + 20, NOW + 900), NOW + 20);
  assert.deepStrictEqual(fresh.appliedIds, ['s']);
  assert.deepStrictEqual(fresh.state.active, { s: NOW + 900 });
});

test('resolveSnoozed: отложенная закрытая head-сессия живых потомков не гасит', () => {
  const rows = [
    { id: 'head', title: 'lead', live: false },
    { id: 'kid', title: 'k1', headId: 'head', live: true, headGone: true },
    { id: 'grand', title: 'g1', headId: 'kid', live: true },
  ];
  const state = { active: { head: NOW + 1800 }, closed: { head: true }, woken: {} };
  assert.deepStrictEqual([...resolveSnoozed(rows, state, NOW).snoozedIds], ['head']);
  // Свой snooze потомка дерево под ним гасит, как и раньше.
  const own = { ...state, active: { ...state.active, kid: NOW + 600 } };
  const r = resolveSnoozed(rows, own, NOW);
  assert.deepStrictEqual([...r.snoozedIds].sort(), ['grand', 'head', 'kid']);
  assert.deepStrictEqual([r.rootOf.get('grand'), r.untilOf.get('grand')], ['kid', NOW + 600]);
});
