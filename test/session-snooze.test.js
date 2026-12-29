const { test } = require('node:test');
const assert = require('node:assert');
const {
  SNOOZE_DURATIONS,
  SNOOZE_BLINK_TTL_SEC,
  parseSnoozeDuration,
  normalizeSnoozeState,
  snoozeSession,
  unsnoozeSession,
  advanceSnooze,
  resolveSnoozed,
  activeWakes,
  nextDeadlineSec,
  formatSnoozeRemaining,
  formatUntilClock,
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
