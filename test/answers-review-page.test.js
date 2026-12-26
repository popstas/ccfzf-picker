// Кадр review на самой странице: `q` «просмотрено» и поле ответа. Функции
// вычитываются из sessions.html и исполняются в vm — тем же приёмом, что в
// answers-page.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const NO_SUGGEST = require('./no-suggest');

const PickerAnswers = require('../frontend-src/picker-answers.js');
const ActionHotkey = require('../frontend-src/action-hotkey.js');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

function key(code, k, mods = {}) {
  const e = { code, key: k, prevented: false, ...mods };
  e.preventDefault = () => { e.prevented = true; };
  return e;
}

const flush = () => new Promise(resolve => setImmediate(resolve));

const REVIEW = {
  version: 'r1', id: 's1', name: 'sign-pdf', state: 'idle', at: 1000, kind: 'review',
  text: 'Готово.', textFrom: 'answer', notesOk: true,
  waiting: [{ id: 's1', name: 'sign-pdf' }, { id: 's2', name: 'other' }],
};

/** Страница на кадре review; `seenReply` — что ответит отметка «просмотрено». */
function reviewPage({ seenReply = '', reply = { result: 'sent', frame: { kind: 'none', id: 's1', waiting: [] } } } = {}) {
  const seen = [];
  const went = [];
  const notices = [];
  const sent = [];
  const ctx = {
    window: { PickerAnswers, ActionHotkey, getSelection: () => ({ removeAllRanges: () => {}, toString: () => '' }) },
    document: { activeElement: null },
    CONFIG: { annotateKey: 'Alt+Q', answersAfterSend: 'stay' },
    answersState: PickerAnswers.initialState(REVIEW),
    answersLog: null, answersBusy: false, answersReopening: new Set(),
    answersDone: new Set(),
    answersNotes: new Map(),
    answersPicks: new Map(),
    answersReplies: new Map(), answersCarry: new Set(),
    keepDraft: () => {},
    answersDraft: null,
    answersBox: { value: '', hidden: true, focus: () => {} },
    answersReply: { value: '', hidden: true, focus: () => {}, scrollIntoView: () => {} },
    answersBody: { querySelector: () => null },
    answersPanel: { querySelector: () => null },
    shownQuestions: () => ctx.answersPanel,
    answersZoom: 100,
    lastState: { sessions: [] },
    rowsOf: () => [{ id: 's1' }],
    markSeenNow: row => { seen.push(row.id); return Promise.resolve(seenReply); },
    showNotice: m => notices.push(m),
    invoke: async (cmd, args) => { sent.push(JSON.parse(JSON.stringify(args.body))); return reply; },
    render: () => {},
    leaveAnswers: () => {},
    goToNeighbour: (frame, from, dir) => went.push([from, dir]),
    focusSearch: () => {},
    shownModeAndQuery: () => ({ mode: 'answers' }),
  };
  vm.createContext(ctx);
  ctx.showLast = () => {};
  vm.runInContext(['notesNow', 'sendingThis', 'withOpenNote', 'closeDraft', 'finishDraft', 'draftKeydown', 'guardFieldKeys', 'replyKeydown',
    'answersRow', 'seenFromAnswers', 'carriedKeys', 'moveDraftText', 'withDrafts', 'answersPaged', 'revealReply', 'sendAnswers', 'applyAnswers', 'answersKeydown'].map(sourceOf).join('\n')
    + '\nfunction annotateSelection() {}' + NO_SUGGEST, ctx, { filename: 'sessions.html' });
  return { ctx, seen, went, notices, sent };
}

test('q на review: отметка просмотренной через менеджер и переход к следующей', () => {
  const { ctx, seen, went } = reviewPage();
  const e = key('KeyQ', 'q');
  assert.strictEqual(ctx.answersKeydown(e), true);
  assert.ok(e.prevented);
  assert.deepStrictEqual(seen, ['s1']);
  assert.deepStrictEqual(went, [['s1', 1]]);
});

test('q: ошибка отметки — подсказкой в статусной строке, переход всё равно сделан', async () => {
  const { ctx, went, notices } = reviewPage({ seenReply: 'status 500' });
  ctx.answersKeydown(key('KeyQ', 'q'));
  await flush();
  assert.deepStrictEqual(went, [['s1', 1]]);
  assert.ok(notices.some(n => n.includes('status 500')), JSON.stringify(notices));
});

test('q по сессии, которой нет в списке строк, шлёт просьбу по её id', () => {
  const { ctx, seen } = reviewPage();
  ctx.rowsOf = () => [];
  ctx.answersKeydown(key('KeyQ', 'q'));
  assert.deepStrictEqual(seen, ['s1']);
});

test('Tab только листает: просмотренной не отмечает', () => {
  const { ctx, seen, went } = reviewPage();
  ctx.answersKeydown(key('Tab', 'Tab'));
  assert.deepStrictEqual(seen, []);
  assert.deepStrictEqual(went, [['s1', 1]]);
});

test('Enter открывает поле ответа, в нём q — ввод и сессию не отмечает', () => {
  const { ctx, seen, sent, went } = reviewPage();
  const open = key('Enter', 'Enter');
  ctx.answersKeydown(open);
  assert.ok(open.prevented);
  assert.deepStrictEqual(ctx.answersState.reply, { text: '' });
  assert.deepStrictEqual(sent, []);
  for (const e of [key('KeyQ', 'q'), key('Tab', 'Tab'), key('Digit1', '1'), key('Enter', 'Enter', { shiftKey: true })]) {
    assert.strictEqual(ctx.answersKeydown(e), true);
    assert.strictEqual(e.prevented, e.key === 'Tab', `${e.key}: буква достаётся полю, Tab не уводит фокус`);
  }
  assert.deepStrictEqual(went, [['s1', 1]], 'Tab из поля — к соседней');
  assert.deepStrictEqual(seen, []);
});

test('Enter в поле отправляет ответ с picks: [], зажатый Enter — один раз', async () => {
  const { ctx, sent } = reviewPage();
  ctx.answersState = PickerAnswers.setReply({ ...ctx.answersState, reply: { text: '' } }, 'ок, шли');
  ctx.answersKeydown(key('Enter', 'Enter'));
  ctx.answersKeydown(key('Enter', 'Enter', { repeat: true }));
  await flush();
  assert.deepStrictEqual(sent, [{ id: 's1', version: 'r1', picks: [], notes: 'ок, шли' }]);
});

test('Esc закрывает поле без отправки', () => {
  const { ctx, sent } = reviewPage();
  ctx.answersState = PickerAnswers.setReply({ ...ctx.answersState, reply: { text: '' } }, 'черновик');
  ctx.answersKeydown(key('Escape', 'Escape'));
  assert.strictEqual(ctx.answersState.reply, null);
  assert.deepStrictEqual(sent, []);
});

test('страница держит поле ответа и сторожа форм: разметка, стиль, подписка на ввод', () => {
  assert.ok(/<textarea id="ans-reply"[^>]*\bhidden\b/.test(SESSIONS_HTML), 'поле вне #answers-body и скрыто');
  assert.ok(SESSIONS_HTML.includes("answersReply.addEventListener('input'"), 'текст поля должен попадать в состояние');
  assert.ok(sourceOf('syncReplyBox').includes('answersReply.focus()'), 'открытие берёт фокус');
});
