const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { validateState } = require('../frontend-src/state-shape');
const { buildSessionList } = require('../frontend-src/session-list');
const { vendorOf } = require('../frontend-src/vendors');
const Glyph = require('../frontend-src/session-glyph');
const { filterSessions } = require('../frontend-src/picker-filter');
const {
  chooseOpenStrategy, buildOpenCommand, resumeCommand, inDir, q,
} = require('../frontend-src/open-strategy');
const { canOpenRemote } = require('../frontend-src/open-transport');
const { availableActions, reopenableRows } = require('../frontend-src/session-actions');

const { runActionCalls } = require('./run-action');
const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

const agyRow = (extra = {}) => ({
  kind: 'interactive',
  id: '79f7a294-9a12-41cb-8a0c-cdf78582e273',
  label: 'agy-adopt',
  cwd: '/home/user/projects/x',
  source: 'remote-host',
  vendor: 'agy',
  live: false,
  ...extra,
});

const ids = (row, opts) => availableActions(row, {}, opts).map(a => a.id);

test('vendorOf и validateState для vendor: agy', () => {
  assert.strictEqual(vendorOf({ vendor: 'agy' }).id, 'agy');
  assert.strictEqual(vendorOf({ vendor: 'codex' }).id, 'codex');
  assert.strictEqual(vendorOf({ vendor: '' }).id, 'claude');

  const state = {
    generated: 1000,
    sessions: [{
      id: '79f7a294-9a12-41cb-8a0c-cdf78582e273',
      cwd: '/home/user/x',
      title: 'agy-adopt',
      mtime: 1000,
      live: true,
      kind: 'interactive',
      vendor: 'agy',
      agent: { state: 'active' },
    }],
  };
  assert.deepStrictEqual(validateState(state), []);
  const rows = buildSessionList(state, '');
  assert.strictEqual(rows[0].vendor, 'agy');
});

test('метка вендора в строке и поиск по agy / antigravity', () => {
  assert.strictEqual(
    Glyph.vendorNameHtml(agyRow(), 'text'),
    '<span class="vname" title="Antigravity session">agy</span>',
  );
  const groups = [{ key: 'live', sessions: [agyRow(), agyRow({ id: 'c1', label: 'claude-one', vendor: '' })] }];
  assert.strictEqual(filterSessions(groups, 'agy')[0].sessions.length, 1);
  assert.strictEqual(filterSessions(groups, 'antigravity')[0].sessions.length, 1);
  assert.strictEqual(filterSessions(groups, 'antigravity')[0].sessions[0].vendor, 'agy');
});

test('стратегия открытия, resumeCommand и canOpenRemote для agy', () => {
  assert.strictEqual(chooseOpenStrategy(agyRow(), { reptyr: true }, {}), 'resume');
  assert.strictEqual(chooseOpenStrategy(agyRow({ live: true, pid: 42 }), { reptyr: true }, {}), 'none');
  assert.strictEqual(chooseOpenStrategy(agyRow({ live: true, window: {} }), {}, { canFocus: true }), 'focus');

  assert.strictEqual(
    resumeCommand('/home/user/x', '79f7a294-9a12-41cb-8a0c-cdf78582e273', 'agy'),
    inDir('/home/user/x', `ccfzf --session ${q('79f7a294-9a12-41cb-8a0c-cdf78582e273')} --kiosk`),
  );

  // Reopen снимает процесс и продолжает через ccfzf; reptyr и голого Windows claude --resume нет
  const takeover = buildOpenCommand(agyRow({ live: true, pid: 42 }), 'takeover', { terminal: { file: 'kitty', args: [] } });
  assert.strictEqual(takeover.destructive, true);
  assert.ok(takeover.argv.join(' ').includes('ccfzf --session'));
  assert.ok(!takeover.argv.join(' ').includes(';'));
  assert.strictEqual(buildOpenCommand(agyRow({ live: true, pid: 42 }), 'reptyr', { terminal: { file: 'kitty', args: [] } }), null);
  assert.strictEqual(buildOpenCommand(agyRow({ source: 'local' }), 'resume', { os: 'windows', terminal: { file: 'wt.exe', args: [] } }), null);

  // Живой agy без окна — нельзя open-remote; с окном — можно
  const mgr = { host: 'win-host' };
  assert.strictEqual(canOpenRemote(agyRow({ live: true, window: null }), mgr, 'mac-host', true), false);
  assert.strictEqual(canOpenRemote(agyRow({ live: true, window: { host: 'win-host' } }), mgr, 'mac-host', true), true);
});

test('меню ^K для agy: Open in Antigravity есть всегда, Continue — у закрытой, Reopen — у живой без окна', () => {
  const closed = availableActions(agyRow(), {});
  assert.deepStrictEqual(closed.find(a => a.id === 'agy-new'), { id: 'agy-new', label: 'Open in Antigravity' });
  assert.deepStrictEqual(closed.find(a => a.id === 'agy-continue'), { id: 'agy-continue', label: 'Continue in Antigravity' });

  const live = agyRow({ live: true, pid: 42, disconnected: true, agentUpdated: 1 });
  const liveIds = availableActions(live, { autoCompact: { enabled: true } }).map(a => a.id);
  assert.ok(liveIds.includes('agy-new'), `у живой agy-сессии должен быть agy-new в ${liveIds.join(',')}`);
  for (const forbidden of ['agy-continue', 'attach', 'auto-compact']) {
    assert.ok(!liveIds.includes(forbidden), `не должно быть ${forbidden} в ${liveIds.join(',')}`);
  }
  assert.ok(liveIds.includes('reopen'), liveIds.join(','));
  assert.deepStrictEqual(reopenableRows([{ ...live, disconnected: false }], {}), []);

  assert.deepStrictEqual(runActionCalls(agyRow(), 'agy-continue'), [['openSession']]);
  assert.ok(
    SESSIONS_HTML.includes('vendorOf(row).name') && SESSIONS_HTML.includes('window not found'),
    'нет текста отказа для живого agy без окна',
  );
});

// --- Mark seen / Mark unread (решение Стаса 14.12.2026) ---

test('Mark seen / Mark unread: строка agy получает пункты от времени журнала', () => {
  const markIds = (row) => availableActions(row).map(a => a.id).filter(id => id === 'seen' || id === 'unread');
  const build = ({ agent, seen = {}, unread = {} }) => {
    const sess = { id: 'sid-agy', cwd: '/p', title: 't', mtime: 400, live: false, kind: 'interactive', vendor: 'agy' };
    if (agent) sess.agent = agent;
    return buildSessionList({ seen, unread, sessions: [sess] })[0];
  };
  const agent = (extra) => ({ state: 'review', updated: 500, source: 'agy', ...extra });

  const cases = [
    // [название, вход, agentUpdated, пункты]
    ['новый ход непросмотрен', { agent: agent() }, 500, ['seen']],
    ['взгляд после хода', { agent: agent(), seen: { 'sid-agy': 500 } }, 500, ['unread']],
    ['новый ход после взгляда', { agent: agent({ updated: 501 }), seen: { 'sid-agy': 500 } }, 501, ['seen']],
    ['явное unread новее взгляда', { agent: agent(), seen: { 'sid-agy': 500 }, unread: { 'sid-agy': 600 } }, 500, ['seen']],
    ['updated 0 — пустая сессия', { agent: agent({ updated: 0 }) }, 0, []],
    ['нет agent — только журнал участников', {}, 0, []],
  ];
  for (const [name, input, updated, items] of cases) {
    const row = build(input);
    assert.strictEqual(row.agentUpdated, updated, name + ': agentUpdated');
    assert.deepStrictEqual(markIds(row), items, name + ': пункты');
  }
});

test('Mark seen: запись из хвоста транскрипта Claude по-прежнему без пунктов', () => {
  const row = buildSessionList({ seen: {}, sessions: [{
    id: 'sid-t', cwd: '/p', title: 't', mtime: 400, live: false, kind: 'interactive',
    agent: { state: 'review', updated: 500, source: 'transcript' },
  }] })[0];
  assert.strictEqual(row.agentUpdated, 0);
  assert.deepStrictEqual(availableActions(row).map(a => a.id).filter(id => id === 'seen' || id === 'unread'), []);
});

test('Mark seen: agy с файлом хука (без source) сохраняет пункты', () => {
  const row = buildSessionList({ seen: {}, sessions: [{
    id: 'sid-hook', cwd: '/p', title: 't', mtime: 400, live: false, kind: 'interactive', vendor: 'agy',
    agent: { state: 'review', updated: 500 },
  }] })[0];
  assert.strictEqual(row.agentUpdated, 500);
  assert.deepStrictEqual(availableActions(row).map(a => a.id).filter(id => id === 'seen' || id === 'unread'), ['seen']);
});
