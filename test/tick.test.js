// Тик: документ не изменился, прошло только время (`publish` в poller.rs).
// Функции вычитываются из sessions.html и исполняются в vm — тем же приёмом,
// что в ask-page.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SessionGlyph = require('../frontend-src/session-glyph.js');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const found = SESSIONS_HTML.match(new RegExp(`\\n {2}function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`));
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

function page(over = {}) {
  const calls = [];
  const ctx = {
    now: 1000,
    drag: null,
    error: 'не ушёл набор',
    answerError: 'ssh: timeout',
    shownDimmed: '',
    dimmed: '',
    woke: false,
    lastState: { generated: 1, sessions: [{ lastActivity: 990 }] },
    html: '',
    calls,
    dimmedKey: () => ctx.dimmed,
    advanceSnoozeNow: () => ctx.woke,
    sendWindowSets: () => calls.push('sets'),
    regroup: () => calls.push('regroup'),
    render: () => {
      calls.push('render');
      ctx.html = SessionGlyph.ageHtml(ctx.lastState.sessions[0], ctx.now);
    },
    returnLostTask: () => calls.push('lost'),
    paintAsk: () => calls.push('ask'),
    countReopenAnswer: () => calls.push('reopen'),
    ...over,
  };
  vm.createContext(ctx);
  vm.runInContext(sourceOf('applyTick'), ctx, { filename: 'sessions.html' });
  return ctx;
}

test('tick: строки перерисованы с новым «сейчас», группы не пересобраны', () => {
  const ctx = page();
  ctx.applyTick({ generated: 2 });
  const first = ctx.html;
  ctx.now = 1000 + 3600;
  ctx.applyTick({ generated: 3 });
  assert.notStrictEqual(ctx.html, first, 'возраст строки не вырос');
  assert.deepStrictEqual(ctx.calls.slice(0, 5), ['sets', 'render', 'lost', 'ask', 'reopen']);
  assert.ok(!ctx.calls.includes('regroup'));
  assert.strictEqual(ctx.lastState.generated, 3);
  assert.strictEqual(ctx.error, 'ssh: timeout', 'отказ страницы живёт один такт, отказ ответа остаётся');
});

test('tick: сменился набор погашенных или проснулась отложенная — regroup', () => {
  const dimmed = page({ dimmed: 'a' });
  dimmed.applyTick({ generated: 2 });
  dimmed.applyTick({ generated: 3 });
  assert.strictEqual(dimmed.calls.filter(c => c === 'regroup').length, 1);

  const woke = page({ woke: true });
  woke.applyTick({ generated: 2 });
  assert.ok(woke.calls.includes('regroup'));
});

test('tick до первого ответа и под перетаскиванием ничего не делает', () => {
  for (const over of [{ lastState: {} }, { drag: {} }]) {
    const ctx = page(over);
    ctx.applyTick({ generated: 2 });
    assert.deepStrictEqual(ctx.calls, []);
  }
});

test('страница слушает tick тем же путём, что state', () => {
  assert.match(SESSIONS_HTML, /listen\(`tick-\$\{ROLE\}`, \(event\) => applyTick\(event\.payload\)\)/);
});
