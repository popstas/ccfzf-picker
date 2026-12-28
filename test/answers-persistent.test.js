// Настройка `answersPersistent`: окно Answer вместо закрытия из-за пустой очереди
// показывает «nobody is waiting» и само берёт новый вопрос. Функции вычитываются
// из sessions.html и исполняются в vm — приёмом answers-polish-page.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const NO_SUGGEST = require('./no-suggest');

const PickerAnswers = require('../frontend-src/picker-answers.js');
const AnswersLog = require('../frontend-src/answers-log.js');
const ActionHotkey = require('../frontend-src/action-hotkey.js');
const { normalizeConfig } = require('../frontend-src/config-shape.js');
const { PAGES, configToFields, fieldsToPatch } = require('../frontend-src/settings-form.js');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

const key = (code, k, mods = {}) => ({ code, key: k, preventDefault: () => {}, ...mods });
const flush = () => new Promise(resolve => setImmediate(resolve));
const waiting = ids => ids.map(id => ({ id, name: id }));
const QUESTIONS = [{ n: 1, text: 'q', options: [{ letter: 'a', text: 'x' }, { letter: 'b', text: 'y' }] }];
const choices = (id, ids, over = {}) => ({
  version: `v-${id}`, id, name: id, state: 'idle', kind: 'choices', notesOk: true,
  questions: QUESTIONS, waiting: waiting(ids), ...over,
});
const sentFrame = (id, ids) => ({ version: `s-${id}`, id, kind: 'none', reason: 'ответ отправлен', waiting: waiting(ids) });
const managerNobody = { kind: 'none', id: null, version: 'm-empty', waiting: [], reason: 'никто не ждёт' };

/**
 * Окно Answer. `manager(id)` отдаёт кадр на `answers_frame`; отправка отвечает
 * `sent` кадром `sentFrame` без отвеченной.
 */
function page({ persistent = true, afterSend = 'next', frame = choices('s1', ['s1']), rest = [] } = {}) {
  const log = { hidden: 0, left: 0, asked: [] };
  const p = { log, manager: () => managerNobody };
  const ctx = {
    window: { PickerAnswers, AnswersLog, ActionHotkey, getSelection: () => ({ removeAllRanges: () => {}, toString: () => '' }) },
    document: { activeElement: null, visibilityState: 'visible' },
    CONFIG: { annotateKey: 'Alt+Q', answersAfterSend: afterSend, answersPersistent: persistent, answersIncludeSeen: true },
    answersState: PickerAnswers.initialState(frame),
    answersLog: null, answersBusy: false, answersReopening: new Set(), answersEnding: false,
    answersSeq: 0, answersQuiet: false, answersDraft: null, answersDone: new Set(),
    answersNotes: new Map(), answersPicks: new Map(), answersReplies: new Map(), answersAsks: new Map(),
    answersCarry: new Set(), answersAllowed: new Map(),
    answersBox: { value: '', hidden: true, focus: () => {} },
    answersReply: { value: '', hidden: true, focus: () => {} },
    answersPanel: { scrollTop: 0, querySelector: () => null },
    shownQuestions: () => ctx.answersPanel,
    pin: 'off',
    lastState: { sessions: [] },
    rowsOf: () => [],
    markSeenNow: () => Promise.resolve(''),
    showNotice: () => {}, keepDraft: () => {}, render: () => {}, renderKeeping: () => {},
    revealReply: () => {}, showLast: () => {}, syncReplyBox: () => {},
    unreadActive: async () => {},
    endSession: () => Promise.resolve({ ok: true }),
    leaveAnswers: () => { log.left++; },
    shownModeAndQuery: () => ({ mode: 'answers' }),
    invoke: async (cmd, args) => {
      if (cmd === 'hide_picker') log.hidden++;
      if (cmd === 'answers_frame') { log.asked.push(args.id || null); return p.manager(args.id || null); }
      if (cmd === 'answers_press') return { result: 'sent', frame: sentFrame(args.body.id, rest) };
      return undefined;
    },
  };
  vm.createContext(ctx);
  vm.runInContext(['notesNow', 'sendingThis', 'withOpenNote', 'closeDraft', 'finishDraft', 'draftKeydown', 'guardFieldKeys', 'replyKeydown',
    'answersRow', 'seenFromAnswers', 'reportFalseCall', 'carriedKeys', 'moveDraftText', 'withDrafts', 'followDrafts', 'answersPaged',
    'quietBlocked', 'quietAnswers', 'loadAnswers', 'goToNeighbour', 'lastInQueue', 'endFromAnswers', 'nextAfterSnooze',
    'sendAnswers', 'applyAnswers', 'answersKeydown'].map(sourceOf).join('\n')
    + '\nfunction annotateSelection() {}' + NO_SUGGEST, ctx, { filename: 'sessions.html' });
  p.ctx = ctx;
  p.shown = () => ctx.answersState.frame;
  p.press = (code, k, mods) => ctx.answersKeydown(key(code, k, mods));
  p.quiet = async () => { await ctx.quietAnswers(); await flush(); };
  return p;
}

/** Ждёт ли на экране панель «никто не ждёт»: окно открыто, кадр без id. */
function assertNobody(p, message) {
  assert.strictEqual(p.log.hidden, 0, message);
  assert.strictEqual(p.log.left, 0, message);
  assert.strictEqual(p.shown().id, null, message);
  const html = PickerAnswers.render(p.ctx.answersState, 0, {});
  assert.match(html, /nobody is waiting/, message);
  assert.strictEqual(PickerAnswers.queueText(p.shown()), '', `счётчик спорит с панелью: ${message || ''}`);
}

const assertClosed = (p, message) => {
  assert.strictEqual(p.log.hidden, 1, message);
  assert.strictEqual(p.log.left, 1, message);
};

/** Все способы разобрать последнюю в очереди. */
const LAST = {
  send: async p => {
    await p.ctx.sendAnswers({ id: 's1', version: 'v-s1', picks: [{ n: 1, letter: 'a' }] });
  },
  q: p => { p.press('KeyQ', 'q'); },
  'Shift+Q': p => { p.press('KeyQ', 'Q', { shiftKey: true }); },
  w: p => { p.press('KeyW', 'w'); },
  s: p => { p.ctx.nextAfterSnooze('s1'); },
};

for (const [name, act] of Object.entries(LAST)) {
  test(`${name} на последней с галкой — панель «nobody is waiting»`, async () => {
    const p = page({ rest: [] });
    await act(p);
    await flush();
    assertNobody(p, name);
  });

  test(`${name} на последней без галки — окно закрывается`, async () => {
    const p = page({ persistent: false });
    await act(p);
    await flush();
    assertClosed(p, name);
  });
}

test('answersAfterSend: close закрывает и с галкой', async () => {
  const p = page({ afterSend: 'close' });
  await LAST.send(p);
  assertClosed(p);
});

test('Esc на панели закрывает окно', async () => {
  const p = page();
  LAST.q(p);
  await flush();
  p.press('Escape', 'Escape');
  assertClosed(p);
});

test('пройденная просмотренная сессия на тихом такте не возвращается', async () => {
  const p = page({ frame: choices('s1', ['s1']) });
  LAST.q(p);
  // `answersIncludeSeen`: кадр без id — первая из очереди, то есть только что пройденная.
  p.manager = () => choices('s1', ['s1']);
  await p.quiet();
  await p.quiet();
  assertNobody(p);
  assert.deepStrictEqual(p.log.asked, [null, null]);
  assert.ok(p.ctx.answersDone.has('s1'));
});

test('новая сессия за пройденной в очереди показывается сама', async () => {
  const p = page();
  LAST.q(p);
  p.manager = id => choices(id || 's1', ['s1', 's2']);
  await p.quiet();
  assert.deepStrictEqual(p.log.asked, [null, 's2']);
  assert.strictEqual(p.shown().id, 's2');
  assert.strictEqual(p.log.hidden, 0);
});

test('новая сессия в пустой очереди показывается сама', async () => {
  const p = page({ rest: [] });
  await LAST.send(p);
  p.manager = () => choices('s2', ['s2']);
  await p.quiet();
  assert.strictEqual(p.shown().id, 's2');
  assert.strictEqual(p.shown().kind, 'choices');
});

test('пройденная, ушедшая из очереди и пришедшая снова, показывается', async () => {
  const p = page();
  LAST.q(p);
  await p.quiet(); // очередь пуста — набор забывает s1
  assert.strictEqual(p.ctx.answersDone.size, 0);
  p.manager = () => choices('s1', ['s1'], { version: 'v2' });
  await p.quiet();
  assert.strictEqual(p.shown().id, 's1');
  assert.strictEqual(p.shown().kind, 'choices');
});

test('опоздавший ответ прежнего запроса на панель не ложится', async () => {
  const p = page();
  let resolve;
  p.manager = () => new Promise(r => { resolve = r; });
  const loading = p.ctx.loadAnswers('s1');
  p.ctx.lastInQueue({ waiting: [] });
  resolve(choices('s1', ['s1']));
  await loading;
  assertNobody(p);
});

test('галка answersPersistent: вкладка Answers, умолчание выключено, включает только true', () => {
  const fields = PAGES.find(p => p.id === 'answers').fields;
  const at = fields.findIndex(f => f.id === 'answersPersistent');
  assert.strictEqual(fields[at - 1].id, 'answersAfterSend', 'рядом с выбором «после отправки»');
  assert.strictEqual(fields[at].type, 'bool');
  assert.strictEqual(fields[at].default, false);
  assert.strictEqual(fields[at].label, 'Keep the window open when nobody is waiting');
  assert.match(fields[at].hint, /Close the window/);
  assert.strictEqual(normalizeConfig(null).answersPersistent, false);
  assert.strictEqual(normalizeConfig({ answersPersistent: true }).answersPersistent, true);
  for (const junk of ['true', 1, {}, null]) {
    assert.strictEqual(normalizeConfig({ answersPersistent: junk }).answersPersistent, false, String(junk));
  }
  const original = { sshHost: 'host', pickerSize: {} };
  const shown = configToFields(original);
  assert.strictEqual(shown.answersPersistent, false);
  assert.strictEqual(fieldsToPatch({ ...shown, answersPersistent: true }, original).answersPersistent, true);
});
