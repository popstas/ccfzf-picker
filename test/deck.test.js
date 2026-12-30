// Доска OpenDeck в Answer: что пикер сообщает менеджеру о кадре (`viewOf`) и
// что делает по нажатию (`step`). Тела без текстов вопросов и комментариев —
// их сверяет первый тест.
const { test } = require('node:test');
const assert = require('node:assert');

const A = require('../frontend-src/picker-answers.js');
const Deck = require('../frontend-src/deck.js');

const opts = (...letters) => letters.map(letter => ({ letter, text: `secret ${letter}` }));
const CHOICES = {
  kind: 'choices', id: 's1', version: 'v1', waiting: [], notesOk: true,
  questions: [{ n: 1, text: 'secret one', options: opts('a', 'b') }, { n: 2, text: 'secret two', options: opts('a', 'b', 'q') }],
};
const DIALOG = {
  kind: 'dialog', id: 's1', version: 'd1', waiting: [],
  dialog: { question: 'secret', options: [{ n: 1, text: 'x' }, { n: 2, text: 'y' }, { n: 3, text: 'z' }] },
};

const state = (frame, ...picks) => picks.reduce((s, letter) => Deck.step(s, { do: 'pick', arg: letter }).state, A.initialState(frame));

test('вид: отвечен первый вопрос — номер и буквы второго, без текстов', () => {
  const view = Deck.viewOf(state(CHOICES, 'a'), {});
  assert.deepStrictEqual(view, { id: 's1', view: 'choices', letters: ['a', 'b', 'q'], n: 2, ready: false, last: 'a', field: '' });
  assert.ok(!JSON.stringify(view).includes('secret'));
});

test('вид: всё отвечено — ready и буква последнего выбора', () => {
  const view = Deck.viewOf(state(CHOICES, 'a', 'b'), {});
  assert.strictEqual(view.ready, true);
  assert.strictEqual(view.last, 'b');
});

test('вид: свои ответы комментарием тоже отвечают на вопрос', () => {
  const notes = [1, 2].map(n => ({ quote: '', comment: 'secret own', at: 0, ...A.ownDraft(CHOICES, n) }));
  const view = Deck.viewOf(A.initialState(CHOICES), { notes });
  assert.strictEqual(view.ready, true);
  assert.strictEqual(view.last, null);
});

test('вид: readOnly и review — none, диалог — цифры, поле — field', () => {
  assert.strictEqual(Deck.viewOf(A.initialState({ ...CHOICES, readOnly: true }), {}).view, 'none');
  assert.strictEqual(Deck.viewOf(A.initialState({ kind: 'review', id: 's1', text: 'secret' }), {}).view, 'none');
  const dialog = Deck.viewOf(A.initialState(DIALOG), {});
  assert.deepStrictEqual([dialog.view, dialog.letters, dialog.n], ['dialog', ['1', '2', '3'], null]);
  assert.strictEqual(Deck.viewOf(A.initialState(CHOICES), { field: 'text' }).field, 'text');
});

test('вид: закрытый Answer и кадр без сессии — id null', () => {
  for (const s of [null, A.errorState('boom')]) {
    assert.deepStrictEqual(Deck.viewOf(s, {}), { id: null, view: 'none', letters: [], n: null, ready: false, last: null, field: '' });
  }
});

test('вид: sessionClosed и canSnooze — только у кадра закрытой и поднимаемой сессии', () => {
  for (const f of [{ ...CHOICES, resumable: true }, { kind: 'review', id: 's1', closed: true, readOnly: true }]) {
    const plain = Deck.viewOf(A.initialState(f), {});
    assert.strictEqual(plain.sessionClosed, true);
    assert.strictEqual(plain.canSnooze, false);
    const unread = Deck.viewOf(A.initialState({ ...f, closedUnread: true }), {});
    assert.strictEqual(unread.sessionClosed, true);
    assert.strictEqual(unread.canSnooze, true);
  }
  const liveView = Deck.viewOf(A.initialState(CHOICES), {});
  assert.ok(!('sessionClosed' in liveView));
  assert.ok(!('canSnooze' in liveView));
});

test('вид: readOnly — только у кадра, на котором отвечать нельзя', () => {
  const view = Deck.viewOf(A.initialState({ ...CHOICES, readOnly: true }), {});
  assert.strictEqual(view.readOnly, true);
  assert.ok(!('sessionClosed' in view));
  assert.ok(!('readOnly' in Deck.viewOf(A.initialState(CHOICES), {})));
});

test('pick q выбирает вариант q, а не «просмотрено»', () => {
  const s = state(CHOICES, 'a');
  const out = Deck.step(s, { do: 'pick', arg: 'q' });
  assert.strictEqual(out.seen, undefined);
  assert.deepStrictEqual(out.state.picks.at(-1), { n: 2, letter: 'q' });
});

test('comment выбирает вариант текущего вопроса и открывает его же комментарий', () => {
  const out = Deck.step(A.initialState(CHOICES), { do: 'comment', arg: 'b' });
  assert.deepStrictEqual(out.state.picks, [{ n: 1, letter: 'b' }]);
  assert.strictEqual(out.own, 1);
  assert.strictEqual(out.state.current, 1);
  assert.strictEqual(out.send, undefined);
});

test('comment не отправляет, когда всё уже отвечено и буква та же', () => {
  const answered = state(CHOICES, 'a', 'b');
  const out = Deck.step(answered, { do: 'comment', arg: 'b' });
  assert.strictEqual(out.own, 2);
  assert.strictEqual(out.send, undefined);
  assert.deepStrictEqual(out.state.picks, [{ n: 1, letter: 'a' }, { n: 2, letter: 'b' }]);
});

test('comment по чужой букве выбор не теряет и поле не открывает', () => {
  const s = state(CHOICES, 'a');
  const out = Deck.step(s, { do: 'comment', arg: 'z' });
  assert.strictEqual(out.own, undefined);
  assert.deepStrictEqual(out.state.picks, s.picks);
  assert.match(out.state.hint, /no option/);
});

test('действия доски — те же, что клавиши', () => {
  const s = A.initialState(CHOICES);
  const act = (what, st = s) => Deck.step(st, { do: what });
  assert.deepStrictEqual([act('seen').seen, act('seen').go], ['s1', 'next']);
  assert.strictEqual(act('end').end, 's1');
  assert.strictEqual(act('snooze').snooze, 's1');
  assert.strictEqual(act('status').status, true);
  assert.strictEqual(act('open').go, 'open');
  assert.strictEqual(act('next').go, 'next');
  assert.strictEqual(act('prev').go, 'prev');
  assert.strictEqual(act('esc').go, 'back');
  assert.strictEqual(act('enter', state(CHOICES, 'a', 'b')).send.picks.length, 2);
  assert.strictEqual(act('нет такого').handled, false);
  const busy = act('end', A.initialState({ ...CHOICES, state: 'active' }));
  assert.strictEqual(busy.end, undefined);
  assert.match(busy.state.hint, /busy/);
});

test('option отправляет пункт диалога', () => {
  const out = Deck.step(A.initialState(DIALOG), { do: 'option', arg: '2' });
  assert.deepStrictEqual(out.send.picks, [{ option: 2 }]);
});

test('option с буквой действия — не клавиша: сессию не закрывает и не отмечает', () => {
  for (const arg of ['w', 'q', 's', 'Enter', undefined]) {
    const out = Deck.step(A.initialState(DIALOG), { do: 'option', arg });
    assert.deepStrictEqual([out.handled, out.end, out.seen], [false, undefined, undefined], String(arg));
  }
});
