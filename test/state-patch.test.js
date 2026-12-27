// Заплатка состояния (`state_patch.rs` в Rust): наложение и приём на странице.
// Фикстура общая с Rust — разойтись двум концам молча нечем.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const cases = require('./fixtures/state-patch.json');
const StatePatch = require('../frontend-src/state-patch.js');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const found = SESSIONS_HTML.match(new RegExp(`\\n {2}function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`));
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

test('apply: каждый случай общей фикстуры, вход не тронут, прочие строки те же', () => {
  const patched = cases.filter(c => c.patch);
  assert.ok(patched.length > 5);
  for (const { name, old, new: next, patch } of patched) {
    const input = structuredClone(old);
    const got = StatePatch.apply(input, patch);
    assert.deepStrictEqual(got, next, name);
    assert.deepStrictEqual(input, old, `${name}: вход изменён`);
    const sent = new Set(patch.rows.map(([, row]) => row.id));
    for (const row of input.sessions.filter(r => !sent.has(r.id) && !patch.removed.includes(r.id))) {
      assert.strictEqual(got.sessions.find(r => r.id === row.id), row, `${name}: ${row.id} скопирована`);
    }
  }
});

/** Настоящие `applyState`, `applyPatch` и `askFull` страницы; `poll_now` отвечает тест. */
function page(over = {}) {
  const asked = [];
  const none = () => {};
  const ctx = {
    drag: null, heldState: null, missedPatch: false, askingFull: false, stateRev: 0,
    lastState: {}, lastSessions: [], error: '', answerError: '', selectLater: '', shownDimmed: '',
    CONFIG: {},
    window: {
      StatePatch,
      StateShape: { validateState: () => [], projectProblems: () => [], snapshotProblems: () => [] },
      ProjectList: { buildProjectList: () => [] },
      PickerSnapshots: { snapshotsHere: () => [] },
    },
    advanceSnoozeNow: none, closedSnoozeIds: none, sendWindowSets: none, regroup: none, render: none,
    dimmedKey: () => '', selectSession: none, forgetSentTasks: none, returnLostTask: none,
    paintAsk: none, countReopenAnswer: none,
    invoke: cmd => new Promise((resolve, reject) => asked.push({ cmd, resolve, reject })),
    ...over,
  };
  vm.createContext(ctx);
  vm.runInContext(['applyState', 'askFull', 'applyPatch'].map(sourceOf).join('\n'), ctx,
    { filename: 'sessions.html' });
  return { ctx, asked };
}

const full = (rev, ...ids) => ({ state: { generated: 1, sessions: ids.map(id => ({ id })) }, error: '', rev });
const patch = (base, rev, id) => ({
  base, rev, generated: 2, error: '', rows: [[0, { id }]], removed: [], fields: {}, dropped: [],
});
const ids = ctx => ctx.lastState.sessions.map(s => s.id).join(' ');
const settle = () => new Promise(setImmediate);

test('заплатка к своему номеру накладывается, номер растёт, отказ едет с ней', () => {
  const { ctx, asked } = page();
  ctx.applyState(full(1, 'a'));
  ctx.applyPatch(patch(1, 2, 'b'));
  ctx.applyPatch({ ...patch(2, 3, 'c'), error: 'ssh: timeout' });
  assert.strictEqual(ids(ctx), 'c b a');
  assert.deepStrictEqual([ctx.stateRev, ctx.lastState.generated, ctx.error], [3, 2, 'ssh: timeout']);
  assert.strictEqual(asked.length, 0);
});

test('заплатка до номера, что уже есть, не накладывается и полного не просит', () => {
  const { ctx, asked } = page();
  ctx.applyState(full(2, 'a'));
  const before = ctx.lastState;
  ctx.applyPatch(patch(1, 2, 'b'));
  assert.strictEqual(ctx.lastState, before);
  assert.strictEqual(asked.length, 0);
});

test('пропущенная заплатка: один poll_now на все, после ответа и отказа — снова можно', async () => {
  const { ctx, asked } = page();
  ctx.applyState(full(1, 'a'));
  ctx.applyPatch(patch(3, 4, 'b'));
  ctx.applyPatch(patch(4, 5, 'c'));
  assert.deepStrictEqual(asked.map(a => a.cmd), ['poll_now']);
  asked[0].reject(new Error('нет ответа'));
  await settle();
  ctx.applyPatch(patch(5, 6, 'd'));
  assert.strictEqual(asked.length, 2);
  asked[1].resolve(full(6, 'd', 'a'));
  await settle();
  assert.deepStrictEqual([ids(ctx), ctx.stateRev], ['d a', 6]);
  ctx.applyPatch(patch(8, 9, 'e'));
  assert.strictEqual(asked.length, 3);
});

test('под перетаскиванием заплатка не накладывается, а отмечается', () => {
  const { ctx, asked } = page();
  ctx.applyState(full(1, 'a'));
  ctx.drag = {};
  ctx.applyPatch(patch(1, 2, 'b'));
  assert.deepStrictEqual([ids(ctx), ctx.missedPatch, asked.length], ['a', true, 0]);
});

test('страница слушает patch своего окна', () => {
  assert.match(SESSIONS_HTML, /listen\(`patch-\$\{ROLE\}`, \(event\) => applyPatch\(event\.payload\)\)/);
});

test('запоздавший ответ poll_now не откатывает наложенную заплатку', () => {
  // Ответ команды и события идут разными каналами, а после отката приехали бы одни tick.
  const { ctx } = page();
  ctx.applyState(full(1, 'a'));
  ctx.applyPatch(patch(1, 2, 'b'));
  ctx.applyState(full(1, 'a'));
  assert.deepStrictEqual([ids(ctx), ctx.stateRev], ['b a', 2]);
  // Тот же номер берётся: так приезжает смена отказа.
  ctx.applyState({ ...full(2, 'b', 'a'), error: 'ssh: timeout' });
  assert.strictEqual(ctx.error, 'ssh: timeout');
});

test('ответ без номера (телефон) берётся всегда', () => {
  const { ctx } = page();
  ctx.applyState({ state: full(1, 'a').state, error: '' });
  ctx.applyState({ state: full(1, 'b').state, error: '' });
  assert.strictEqual(ids(ctx), 'b');
});
