// Группы живых по статусу — «чей ход» (`groupSessions: status`).
const { test } = require('node:test');
const assert = require('node:assert');
const { STATUS_GROUPS, statusGroupOf, statusOrder, statusGroups } = require('../frontend-src/status-groups');

const row = extra => ({ id: 'a', title: 'a', live: true, agentState: 'idle', ...extra });
const turn = t => ({ taskStatus: { name: 'S', turn: t } });

test('групп шесть, порядок по умолчанию: Working перед Idle', () => {
  assert.deepStrictEqual(STATUS_GROUPS.map(g => [g.id, g.label]), [
    ['you', 'Needs you'], ['other', 'Waiting for someone'], ['nobody', 'Later'],
    ['done', 'Done'], ['working', 'Working'], ['idle', 'Idle'],
  ]);
});

test('работающий агент и фоновая команда — Working, что бы ни говорил статус задачи', () => {
  assert.strictEqual(statusGroupOf(row({ agentState: 'active', ...turn('you') })), 'working');
  assert.strictEqual(statusGroupOf(row({ shell: true, ...turn('done') })), 'working');
});

test('вопрос и непросмотренный итог — Needs you, просмотренные решает ход', () => {
  assert.strictEqual(statusGroupOf(row({ agentState: 'question', ...turn('done') })), 'you');
  assert.strictEqual(statusGroupOf(row({ agentState: 'review', ...turn('done') })), 'you');
  assert.strictEqual(statusGroupOf(row({ agentState: 'question', agentSeen: true, ...turn('other') })), 'other');
  assert.strictEqual(statusGroupOf(row({ agentState: 'review', agentSeen: true })), 'idle');
});

test('ход статуса задачи выбирает группу', () => {
  for (const [t, group] of [['you', 'you'], ['other', 'other'], ['nobody', 'nobody'], ['done', 'done'],
    ['agent', 'working'], ['unclear', 'idle'], ['новое', 'idle'], ['', 'idle']]) {
    assert.strictEqual(statusGroupOf(row(turn(t))), group, t);
  }
  assert.strictEqual(statusGroupOf(row()), 'idle');
});

test('ребёнок в тихом режиме звонка непросмотренным не зовёт', () => {
  const child = row({ agentState: 'review', headId: 'h' });
  assert.strictEqual(statusGroupOf(child, 'all'), 'you');
  assert.strictEqual(statusGroupOf(child, 'noChildren'), 'idle');
});

test('statusOrder: пусто — по умолчанию, недостающие на местах, мусор выброшен', () => {
  const all = ['you', 'other', 'nobody', 'done', 'working', 'idle'];
  assert.deepStrictEqual(statusOrder([]), all);
  assert.deepStrictEqual(statusOrder(undefined), all);
  assert.deepStrictEqual(statusOrder(['idle', 'you']), ['idle', 'you', 'other', 'nobody', 'done', 'working']);
  assert.deepStrictEqual(statusOrder(['working', 'нет-такой', 'working', 7]),
    ['you', 'other', 'nobody', 'done', 'working', 'idle']);
});

// ── дерево head ──────────────────────────────────────────────────────────
const head = extra => row({ id: 'head', title: 'head', ...extra });
const kid = extra => row({ id: 'kid', title: 'kid', headId: 'head', ...extra });
const groupOf = (rows, bellMode) => statusGroups(rows, [], bellMode).map(g => [g.key, g.sessions.map(r => r.id)]);

test('дерево стоит целиком в группе head', () => {
  assert.deepStrictEqual(groupOf([head(turn('other')), kid(turn('done'))]), [['status:other', ['head', 'kid']]]);
});

test('head ждёт Стаса — Needs you, даже когда ребёнок работает', () => {
  assert.deepStrictEqual(groupOf([head(turn('you')), kid({ agentState: 'active' })]),
    [['status:you', ['head', 'kid']]]);
});

test('вопрос ребёнка поднимает дерево в Needs you', () => {
  assert.deepStrictEqual(groupOf([head({ agentState: 'active' }), kid({ agentState: 'question' })]),
    [['status:you', ['head', 'kid']]]);
});

test('работающий в дереве поднимает в Working', () => {
  assert.deepStrictEqual(groupOf([head(turn('done')), kid({ agentState: 'active' })]),
    [['status:working', ['head', 'kid']]]);
});

test('непросмотренный итог ребёнка дерево не поднимает', () => {
  assert.deepStrictEqual(groupOf([head(turn('nobody')), kid({ agentState: 'review' })]),
    [['status:nobody', ['head', 'kid']]]);
});

test('пустые группы не заводятся, порядок — сохранённый, секции идут блоком', () => {
  const rows = [row({ id: 'i', title: 'i' }), row({ id: 'y', title: 'y', ...turn('you') })];
  const groups = statusGroups(rows, ['idle', 'you']);
  assert.deepStrictEqual(groups.map(g => [g.key, g.label]), [['status:idle', 'Idle'], ['status:you', 'Needs you']]);
  assert.ok(groups.every(g => g.typeBlock === true && g.desktop === null));
});
