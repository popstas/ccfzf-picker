// «Ответить и остаться»: Ctrl+Enter и Ctrl+клик на самой странице. Функции
// вычитываются из sessions.html и исполняются в vm — приёмом
// answers-review-page.test.js.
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

const flush = () => new Promise(resolve => setImmediate(resolve));
const WAITING = [{ id: 's1' }, { id: 's2' }];
const QUESTIONS = [{ n: 1, text: 'q', options: [{ letter: 'a', text: 'x' }, { letter: 'b', text: 'y' }] }];
const CHOICES = { kind: 'choices', id: 's1', version: 'v1', questions: QUESTIONS, notesOk: true, waiting: WAITING };
const REVIEW = { kind: 'review', id: 's1', version: 'r1', text: 'done', notesOk: true, waiting: WAITING };
const SENT = { kind: 'none', id: 's1', version: 'n1', reason: 'ответ отправлен', notesOk: true, waiting: [{ id: 's2' }] };

function page(frame = CHOICES, { reply = { result: 'sent', frame: SENT }, pin = 'off', phone = false, pinFails = false } = {}) {
  const calls = [];
  const went = [];
  const ctx = {
    window: { PickerAnswers, ActionHotkey, getSelection: () => '', Features: require('../frontend-src/features.js') },
    document: { activeElement: null, body: { classList: { contains: c => phone && c === 'phone' } } },
    CONFIG: { annotateKey: 'Alt+Q', answersAfterSend: 'next' },
    pin,
    answersState: PickerAnswers.initialState(frame),
    answersLog: null, answersBusy: false, answersReopening: new Set(), answersEnding: false,
    answersDone: new Set(), answersNotes: new Map(), answersPicks: new Map(),
    answersReplies: new Map(), answersAsks: new Map(), answersAllowed: new Map(), answersCarry: new Set(),
    keepDraft: () => {},
    answersDraft: null, answersLastOpt: null,
    answersBox: { value: '', hidden: true, focus: () => {} },
    answersReply: { value: '', hidden: true, focus: () => {}, scrollIntoView: () => {} },
    answersBody: { querySelector: () => null },
    answersPanel: { querySelector: () => null },
    shownQuestions: () => ctx.answersPanel,
    answersZoom: 100,
    invoke: async (cmd, args) => {
      calls.push([cmd, args && JSON.parse(JSON.stringify(args))]);
      if (cmd === 'set_pin' && pinFails) throw new Error('no pin');
      return cmd === 'answers_press' ? reply : null;
    },
    showNotice: () => {}, render: () => {}, showLast: () => {},
    leaveAnswers: () => went.push('close'),
    goToNeighbour: () => went.push('next'),
    shownModeAndQuery: () => ({ mode: 'answers' }),
  };
  vm.createContext(ctx);
  vm.runInContext(['notesNow', 'sendingThis', 'withOpenNote', 'closeDraft', 'finishDraft', 'draftKeydown',
    'guardFieldKeys', 'replyKeydown', 'carriedKeys', 'moveDraftText', 'withDrafts', 'answersPaged', 'revealReply',
    'sendAnswers', 'applyAnswers', 'answersKeydown', 'answersClick'].map(sourceOf).join('\n')
    + '\nfunction annotateSelection() {}' + NO_SUGGEST, ctx, { filename: 'sessions.html' });
  const cmds = () => calls.map(c => c[0]);
  const press = () => calls.find(c => c[0] === 'answers_press')?.[1];
  return { ctx, calls, cmds, press, went };
}

function enter(mods = {}) {
  return { code: 'Enter', key: 'Enter', preventDefault() {}, ...mods };
}
const CTRL = { ctrlKey: true };

function click(cls, dataset = {}, mods = {}) {
  const el = { dataset, classList: { contains: c => c === cls } };
  return { detail: 1, ...mods, target: { closest: sel => (sel.split(', ').includes(`.${cls}`) ? el : null) } };
}

/** Ушло и окно осталось на этой сессии: ни соседа, ни закрытия. */
function stayed(p) {
  assert.ok(p.press(), 'ответ не ушёл');
  assert.deepStrictEqual(p.went, []);
  assert.ok(!p.cmds().includes('hide_picker'));
  assert.strictEqual(p.ctx.answersState.frame.id, 's1');
}

const picked = p => p.ctx.answersKeydown({ code: 'KeyB', key: 'b', preventDefault() {} });

test('Ctrl+Enter на вопросах отправляет и остаётся, обычный Enter следом уходит к соседней', async () => {
  const p = page();
  picked(p);
  p.ctx.answersKeydown(enter(CTRL));
  await flush();
  stayed(p);
  p.calls.length = 0;
  p.ctx.answersState = PickerAnswers.initialState({ ...CHOICES, version: 'v2' });
  picked(p);
  p.ctx.answersKeydown(enter());
  await flush();
  assert.deepStrictEqual(p.went, ['next']);
});

test('Ctrl+Enter открывает поле ответа, в нём Ctrl+Enter отправляет и остаётся; Cmd тоже', async () => {
  for (const mods of [CTRL, { metaKey: true }]) {
    const p = page(REVIEW);
    p.ctx.answersKeydown(enter(mods));
    assert.deepStrictEqual(p.ctx.answersState.reply, { text: '' });
    assert.strictEqual(p.press(), undefined);
    p.ctx.answersState = PickerAnswers.setReply(p.ctx.answersState, 'ok');
    p.ctx.answersKeydown(enter({ ...mods, repeat: true }));
    assert.strictEqual(p.press(), undefined, 'автоповтор не отправляет');
    p.ctx.answersKeydown(enter(mods));
    await flush();
    stayed(p);
    assert.strictEqual(p.press().body.notes, 'ok');
  }
});

test('Ctrl+клик по Send и по последнему варианту — отправка и остаться', async () => {
  const send = page();
  send.ctx.answersClick(click('ans-opt', { q: '1', letter: 'b' }));
  send.ctx.answersClick(click('ans-send', {}, CTRL));
  await flush();
  stayed(send);
  const opt = page();
  opt.ctx.answersClick(click('ans-opt', { q: '1', letter: 'b' }, CTRL));
  await flush();
  stayed(opt);
});

test('Ctrl+Alt+Enter и Ctrl+Shift+Enter не отправляют — ни на вопросах, ни в поле ответа', async () => {
  for (const mods of [{ ctrlKey: true, altKey: true }, { ctrlKey: true, shiftKey: true }]) {
    const p = page();
    picked(p);
    p.ctx.answersKeydown(enter(mods));
    const field = page(REVIEW);
    field.ctx.answersState = PickerAnswers.setReply({ ...field.ctx.answersState, reply: { text: '' } }, 'ok');
    field.ctx.answersKeydown(enter(mods));
    await flush();
    assert.strictEqual(p.press(), undefined);
    assert.strictEqual(field.press(), undefined);
  }
});

test('Ctrl+Enter в поле комментария ничего не шлёт, поле открыто', async () => {
  const p = page();
  p.ctx.answersDraft = { key: 's1', quote: '', at: 0 };
  p.ctx.answersBox.value = 'typed';
  p.ctx.answersKeydown(enter(CTRL));
  await flush();
  assert.ok(p.ctx.answersDraft);
  assert.deepStrictEqual(p.calls, []);
});

test('кадр resumable: Ctrl+Enter остаётся, запрос с resumable', async () => {
  const p = page({ ...CHOICES, resumable: true });
  picked(p);
  p.ctx.answersKeydown(enter(CTRL));
  await flush();
  stayed(p);
  assert.strictEqual(p.press().resumable, true);
});

test('отказ менеджера: набранное и выбор на месте', async () => {
  const p = page(CHOICES, { reply: { result: 'refused', reason: 'no', frame: CHOICES } });
  picked(p);
  p.ctx.answersNotes.set('s1', [{ quote: '', comment: 'c', at: 0 }]);
  p.ctx.answersKeydown(enter(CTRL));
  await flush();
  assert.strictEqual(p.ctx.answersPicks.get('s1').picks[0].letter, 'b');
  assert.strictEqual(p.ctx.answersNotes.get('s1').length, 1);
  assert.deepStrictEqual(p.went, []);
});

test('pin off — once до отправки; always, телефон и обычный Enter pin не трогают', async () => {
  const run = async (opts, mods = CTRL) => {
    const p = page(CHOICES, opts);
    picked(p);
    p.ctx.answersKeydown(enter(mods));
    await flush();
    return p;
  };
  const off = await run();
  assert.deepStrictEqual(off.cmds().slice(0, 2), ['set_pin', 'answers_press']);
  assert.deepStrictEqual(off.calls[0][1], { mode: 'once' });
  for (const p of [await run({ pin: 'always' }), await run({ phone: true }), await run({}, {})]) {
    assert.ok(!p.cmds().includes('set_pin'));
  }
  assert.ok((await run({ pinFails: true })).press(), 'отказ set_pin отправку не отменяет');
});

test('у кнопки Send подсказка про Ctrl+клик', () => {
  const html = PickerAnswers.render(PickerAnswers.initialState(CHOICES));
  assert.match(html, /class="ans-send" title="Ctrl\+click: send and stay on this session">Send</);
});
