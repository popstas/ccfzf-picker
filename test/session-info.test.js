const { test } = require('node:test');
const assert = require('node:assert');
const { buildSessionInfoRows } = require('../frontend-src/session-info');

const session = {
  id: 'abc-123',
  label: 'ccfzf',
  cwd: '/home/user/projects/shell/ccfzf',
  live: true,
  agentState: 'review',
  agentEvent: 'stop',
  agentMessage: '',
  agentPrompt: 'почини сборку',
  agentDescription: 'Готово — сборка зелёная',
  agentCostUsd: 3,
  agentContextPct: 41,
  agentStarted: 1000,
  agentBackground: false,
  agentSessionId: 'abc-123',
  lastActivity: 3400,
  agentTurnAt: 3160,
  focusedAt: 3000,
  agentSeen: false,
  branch: 'feat/x',
  pr_url: 'https://github.com/popstas/ccfzf/pull/3',
};

function valueOf(rows, label) {
  return rows.find(r => r.label === label)?.value;
}

test('buildSessionInfoRows shows the fields a row cannot fit', () => {
  const rows = buildSessionInfoRows(session, 3460);
  assert.strictEqual(valueOf(rows, 'id'), 'abc-123');
  assert.strictEqual(valueOf(rows, 'event'), 'stop');
  assert.strictEqual(valueOf(rows, 'branch'), 'feat/x');
  assert.strictEqual(valueOf(rows, 'pr_url'), 'https://github.com/popstas/ccfzf/pull/3');
});

// На маке нет окон — карточка описывает процесс, а не окно: "process: live"
// вместо "window: open · hwnd N". См. session-glyph.js о том же сдвиге
// смысла для statusDotHtml/stateText.
test('buildSessionInfoRows describes the process instead of a window', () => {
  assert.strictEqual(valueOf(buildSessionInfoRows(session, 3460), 'process'), 'live');
  assert.strictEqual(
    valueOf(buildSessionInfoRows({ ...session, live: false }, 3460), 'process'),
    'not running',
  );
});

test('buildSessionInfoRows prints timestamps as clock plus age', () => {
  const rows = buildSessionInfoRows(session, 3460);
  // 3400 — минута назад относительно 3460.
  assert.match(valueOf(rows, 'last activity'), /^\d{2}:\d{2} · 1m$/);
});

test('buildSessionInfoRows tells the running turn apart from the session start', () => {
  const rows = buildSessionInfoRows(session, 3460);
  // 3160 — пять минут назад, 1000 — сорок одна: колонка возраста в строке
  // показывает первое, и без этой строки в карточке её нечем объяснить.
  assert.match(valueOf(rows, 'turn'), /^\d{2}:\d{2} · 5m$/);
  assert.match(valueOf(rows, 'started'), /^\d{2}:\d{2} · 41m$/);
});

test('buildSessionInfoRows skips the turn row for a session older than the hook change', () => {
  const rows = buildSessionInfoRows({ ...session, agentTurnAt: 0 }, 3460);
  assert.ok(!rows.map(r => r.label).includes('turn'));
});

test('buildSessionInfoRows skips fields the session does not have', () => {
  const rows = buildSessionInfoRows(
    { id: 'x', label: 'x', cwd: '', live: false },
    100,
  );
  const labels = rows.map(r => r.label);
  assert.ok(!labels.includes('pr_url'));
  assert.ok(!labels.includes('branch'));
  assert.ok(labels.includes('id'));
});

test('buildSessionInfoRows names the background agent that answers for the session', () => {
  const rows = buildSessionInfoRows(
    { ...session, agentBackground: true, agentSessionId: 'fork-9' },
    3460,
  );
  assert.strictEqual(valueOf(rows, 'agent'), 'background · fork-9');
});

test('buildSessionInfoRows reports whether the state was seen', () => {
  assert.strictEqual(valueOf(buildSessionInfoRows(session, 3460), 'seen'), 'no');
  assert.strictEqual(
    valueOf(buildSessionInfoRows({ ...session, agentSeen: true }, 3460), 'seen'),
    'yes',
  );
});

test('buildSessionInfoRows spells recent activity in seconds', () => {
  const rows = buildSessionInfoRows(
    { ...session, lastActivity: 3459 }, // 1 сек назад
    3460,
  );
  assert.match(valueOf(rows, 'last activity'), /^\d{2}:\d{2} · 1s$/);
});

test('buildSessionInfoRows skips zero timestamps', () => {
  const rows = buildSessionInfoRows(
    {
      id: 'x',
      label: 'x',
      cwd: '/p',
      live: false,
      agentStarted: 0,
      lastActivity: 0,
      agentTurnAt: 0,
      focusedAt: 0,
    },
    100,
  );
  const labels = rows.map(r => r.label);
  assert.ok(!labels.includes('started'));
  assert.ok(!labels.includes('last activity'));
  assert.ok(!labels.includes('turn'));
  assert.ok(!labels.includes('focused'));
});

test('buildSessionInfoRows omits agent field when background is true but sessionId is missing', () => {
  const rows = buildSessionInfoRows(
    { ...session, agentBackground: true, agentSessionId: undefined },
    3460,
  );
  const labels = rows.map(r => r.label);
  assert.ok(!labels.includes('agent'));
});

test('в карточке сессии приложения строки контекста нет', () => {
  // Та же оговорка, что и в строке списка: доли контекста у Claude Desktop не
  // бывает вовсе, и показанный ноль был бы единственным числом карточки,
  // которое врёт. Два места об одном факте расходиться не должны.
  const rows = buildSessionInfoRows({ entrypoint: 'claude-desktop', agentContextPct: 0 }, 1785870000);
  assert.ok(!rows.some(r => r.label === 'context'), JSON.stringify(rows));
});

test('в карточке строки с машины без хуков строки контекста нет', () => {
  // Правило одно на строку и карточку и живёт в session-list.js — здесь
  // проверяется, что карточка ходит именно в него, а не носит своё.
  const rows = buildSessionInfoRows(
    { entrypoint: 'cli', agentSource: 'transcript', agentContextPct: 0 }, 1785870000);
  assert.ok(!rows.some(r => r.label === 'context'), JSON.stringify(rows));
});

test('в карточке терминальной сессии контекст остаётся', () => {
  const rows = buildSessionInfoRows({ entrypoint: 'cli', agentContextPct: 0 }, 1785870000);
  assert.deepStrictEqual(rows.find(r => r.label === 'context'), { label: 'context', value: '0%' });
});

test('карточка показывает остаток кеша тем же текстом, что и строка', () => {
  // 3460 − 3000 = 460 с прошло, из 3595 осталось 3135 с — 53 минуты с хвостом.
  const rows = buildSessionInfoRows({ ...session, agentCacheAt: 3000 }, 3460);
  assert.strictEqual(valueOf(rows, 'cache'), '53m');
});

test('карточка без метки кеша строки cache не рисует', () => {
  const labels = buildSessionInfoRows(session, 3460).map(r => r.label);
  assert.ok(!labels.includes('cache'));
});

test('карточка называет задачу вольта: текст, вольт, закрыта ли, сколько ещё', () => {
  const rows = buildSessionInfoRows({ ...session, task: { text: 'Забор', done: true, vault: 'home', more: 2 } }, 3460);
  assert.strictEqual(valueOf(rows, 'task'), '✓ Забор · home · +2 more');
  const open = buildSessionInfoRows({ ...session, task: { text: 'Забор', done: false, vault: 'home', more: 0 } }, 3460);
  assert.strictEqual(valueOf(open, 'task'), 'Забор · home');
  // Без задачи строки нет вовсе: карточка пустых строк не рисует.
  assert.ok(!buildSessionInfoRows({ ...session, task: null }, 3460).some(r => r.label === 'task'));
});

// «seen: no» при свежем focused необъяснимо без отметки «непросмотрено»
// трекера: она перебивает взгляд, пока новее его.
test('buildSessionInfoRows shows the tracker unread mark, hides it when absent', () => {
  const marked = buildSessionInfoRows({ ...session, unreadAt: 3400 }, 3460);
  assert.ok(/ · /.test(valueOf(marked, 'marked unread')));
  const labels = buildSessionInfoRows({ ...session, unreadAt: 0 }, 3460).map(r => r.label);
  assert.ok(!labels.includes('marked unread'));
});

test('карточка пишет строку deploy на каждый захват, без PR — без #', () => {
  const rows = buildSessionInfoRows({ ...session, deploy: [
    { target: 'mac:ccfzf-picker', branch: 'feat/x', pr: 108, since: '2026-12-05T04:00:00.000Z' },
    { target: 'nb:ccfzf-picker', branch: 'feat/x', pr: null, since: '2026-12-05T04:00:00.000Z' },
  ] }, 3460);
  assert.deepStrictEqual(rows.filter(r => r.label === 'deploy').map(r => r.value),
    ['mac:ccfzf-picker feat/x #108', 'nb:ccfzf-picker feat/x']);
});

test('без захвата строки deploy в карточке нет', () => {
  for (const deploy of [undefined, []]) {
    assert.ok(!buildSessionInfoRows({ ...session, deploy }, 3460).some(r => r.label === 'deploy'));
  }
});

test('карточка: токены и доля до автокомпакта, без доли — одни токены, без токенов — проценты', () => {
  const ctx = row => buildSessionInfoRows({ entrypoint: 'cli', ...row }, 1785870000)
    .find(r => r.label === 'context').value;
  assert.strictEqual(ctx({ agentContextTokens: 243000, agentCompactPct: 61, agentContextPct: 24 }),
    '243k · 61% to auto-compact');
  assert.strictEqual(ctx({ agentContextTokens: 243000, agentCompactPct: 0, agentContextPct: 24 }), '243k');
  assert.strictEqual(ctx({ agentContextPct: 24 }), '24%');
  // Мусор в полях — ноль: токенов нет, остаются проценты.
  assert.strictEqual(ctx({ agentContextTokens: '5', agentCompactPct: -1, agentContextPct: 24 }), '24%');
});

test('строка task status в карточке', () => {
  const row = buildSessionInfoRows({ taskStatus: { name: 'Решить', turn: 'you', confidence: 0.93, manual: false } }, 0)
    .find(r => r.label === 'task status');
  assert.strictEqual(row?.value, 'Решить · 0.93');
  assert.ok(!buildSessionInfoRows({ taskStatus: null }, 0).some(r => r.label === 'task status'));
});

test('карточка показывает строку auto extend с остатком и часами окончания', () => {
  const now = 1_800_000_000;
  const until = now + 3 * 3600 + 40 * 60;
  const rows = buildSessionInfoRows(session, now, { autoExtendUntil: until });
  assert.match(valueOf(rows, 'auto extend'), /^3h 40m \(until \d{2}:\d{2}\)$/);

  // Истёкший или нулевой срок строки не рисует.
  assert.ok(!buildSessionInfoRows(session, now, { autoExtendUntil: now }).some(r => r.label === 'auto extend'));
  assert.ok(!buildSessionInfoRows(session, now).some(r => r.label === 'auto extend'));
});
