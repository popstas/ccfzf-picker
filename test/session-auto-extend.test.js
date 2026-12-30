const { test } = require('node:test');
const assert = require('node:assert');
const {
  AUTO_EXTEND_DURATIONS,
  normalizeAutoExtendState,
  setAutoExtend,
  stopAutoExtend,
  pruneAutoExtend,
  activeUntil,
} = require('../frontend-src/session-auto-extend');

test('AUTO_EXTEND_DURATIONS: периоды от 1h до 8h с клавишами 1..8', () => {
  assert.strictEqual(AUTO_EXTEND_DURATIONS.length, 8);
  for (let h = 1; h <= 8; h++) {
    assert.deepStrictEqual(AUTO_EXTEND_DURATIONS[h - 1], {
      id: `${h}h`,
      label: `${h}h`,
      sec: h * 3600,
      key: String(h),
    });
  }
});

test('normalizeAutoExtendState отбрасывает мусор, пустые ключи и неположительные сроки', () => {
  assert.deepStrictEqual(normalizeAutoExtendState(null), { active: {} });
  assert.deepStrictEqual(normalizeAutoExtendState('bad'), { active: {} });
  assert.deepStrictEqual(
    normalizeAutoExtendState({
      active: {
        a: 2000,
        '': 3000,
        '   ': 4000,
        zero: 0,
        neg: -5,
        nan: NaN,
        inf: Infinity,
        str: '2000',
      },
      last: 7200,
    }),
    { active: { a: 2000 }, last: 7200 },
  );
  assert.deepStrictEqual(
    normalizeAutoExtendState({ active: ['a'], last: 0 }),
    { active: {} },
  );
});

test('setAutoExtend ставит срок, обновляет last и не мутирует входное состояние', () => {
  const initial = normalizeAutoExtendState({ active: { other: 5000 } });
  const next = setAutoExtend(initial, 's1', 3600, 1000);
  assert.deepStrictEqual(initial, { active: { other: 5000 } });
  assert.deepStrictEqual(next, { active: { other: 5000, s1: 4600 }, last: 3600 });

  // Негодные аргументы возвращают нормализованную копию без изменений.
  assert.deepStrictEqual(setAutoExtend(next, '', 3600, 1000), next);
  assert.deepStrictEqual(setAutoExtend(next, 's2', 0, 1000), next);
  assert.deepStrictEqual(setAutoExtend(next, 's2', -60, 1000), next);
  assert.deepStrictEqual(setAutoExtend(next, 's2', 3600, -1), next);
});

test('stopAutoExtend снимает запись сессии, но сохраняет last и соседей', () => {
  const state = { active: { s1: 5000, s2: 6000 }, last: 7200 };
  const next = stopAutoExtend(state, 's1');
  assert.deepStrictEqual(next, { active: { s2: 6000 }, last: 7200 });
  assert.deepStrictEqual(state, { active: { s1: 5000, s2: 6000 }, last: 7200 });
  assert.deepStrictEqual(stopAutoExtend(next, 'missing'), next);
});

test('pruneAutoExtend вычищает истёкшие и закрытые записи и сообщает changed', () => {
  const state = { active: { expired: 1000, exact: 2000, closed: 5000, alive: 5000 }, last: 3600 };
  const res = pruneAutoExtend(state, 2000, new Set(['closed']));
  assert.strictEqual(res.changed, true);
  assert.deepStrictEqual(res.state, { active: { alive: 5000 }, last: 3600 });

  const again = pruneAutoExtend(res.state, 2000, ['other']);
  assert.strictEqual(again.changed, false);
  assert.deepStrictEqual(again.state, { active: { alive: 5000 }, last: 3600 });
});

test('activeUntil возвращает until только пока срок не вышел', () => {
  const state = { active: { s1: 2000 } };
  assert.strictEqual(activeUntil(state, 's1', 1999), 2000);
  assert.strictEqual(activeUntil(state, 's1', 2000), 0);
  assert.strictEqual(activeUntil(state, 's1', 2500), 0);
  assert.strictEqual(activeUntil(state, 'other', 1000), 0);
  assert.strictEqual(activeUntil(null, 's1', 1000), 0);
});
