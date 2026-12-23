// Роли страницы: одна sessions.html на три окна (picker, ask, answers).
// Функции вычитываются из страницы и исполняются в vm, как в
// hide-before-request.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

function run(ctx, ...names) {
  vm.createContext(ctx);
  vm.runInContext(names.map(sourceOf).join('\n'), ctx);
  return ctx;
}

test('отметки соседнего окна заменяют карты, и следующая запись их несёт', async () => {
  const saved = [];
  const ctx = run({
    ROLE: 'picker', seen: {}, localUnread: {}, snoozeState: null,
    window: { SessionSnooze: { normalizeSnoozeState: (s) => s }, __TAURI__: null },
    invoke: (cmd, args) => { saved.push([cmd, args]); return Promise.resolve(); },
    scheduleSnoozeTimer: () => {}, regroup: () => {}, resendWindowSets: () => {},
  }, 'applyMarks', 'markSeen', 'tellMarks');
  ctx.applyMarks({ from: 'answers', seen: { s1: 100 }, localUnread: {}, snooze: {} });
  await ctx.markSeen('s2', 200);
  assert.deepStrictEqual({ ...saved[0][1].seen }, { s1: 100, s2: 200 });
});

test('своё событие отметок пропускается', () => {
  const ctx = run({
    ROLE: 'picker', seen: { s1: 1 }, localUnread: {}, snoozeState: null,
    window: { SessionSnooze: { normalizeSnoozeState: (s) => s } },
    scheduleSnoozeTimer: () => {}, regroup: () => {}, resendWindowSets: () => {},
  }, 'applyMarks');
  ctx.applyMarks({ from: 'picker', seen: {}, localUnread: {}, snooze: {} });
  assert.deepStrictEqual(ctx.seen, { s1: 1 });
});

test('отложенные по часам пишет только окно списка', () => {
  const written = [];
  const ctx = (role) => run({
    ROLE: role, CONFIG: { stale: {} }, snoozeState: {},
    window: { SessionSnooze: { SNOOZE_BLINK_TTL_SEC: 60, advanceSnooze: () => ({ changed: true, state: {} }) } },
    saveSnoozeState: () => written.push(role), scheduleSnoozeTimer: () => {},
    regroup: () => {}, resendWindowSets: () => {},
  }, 'advanceSnoozeNow').advanceSnoozeNow({ silent: true });
  ctx('picker'); ctx('answers'); ctx('ask');
  assert.deepStrictEqual(written, ['picker']);
});
