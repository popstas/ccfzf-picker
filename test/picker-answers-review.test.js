// Кадр `review` (готовая сессия без вопросов) и клавиша `q` «просмотрено».
// Кадр строит windows11-manager (контракт B↔C: docs/superpowers/plans/2026-12-09-review-frame.md),
// здесь — клавиши и вид на фикстуре кадра.
const { test } = require('node:test');
const assert = require('node:assert');
const A = require('../frontend-src/picker-answers');
const keysOf = require('./keys-of');

function reviewFrame(over = {}) {
  return {
    version: 'r1', id: 's1', name: 'sign-pdf', state: 'idle', at: 1000,
    kind: 'review', text: 'Внёс **обе** правки.\n\n| a | b |\n|---|---|\n| 1 | 2 |', textFrom: 'answer', notesOk: true,
    waiting: [{ id: 's1', name: 'sign-pdf' }, { id: 's2', name: 'other' }],
    ...over,
  };
}

function choicesFrame() {
  return {
    version: 'v1', id: 's1', name: 'budva', state: 'review', at: 1000, kind: 'choices', notesOk: true,
    questions: [{ n: 1, text: 'Обход?', options: [{ letter: 'q', text: 'Да' }, { letter: 'a', text: 'Нет' }] }],
    waiting: [{ id: 's1', name: 'budva' }, { id: 's2', name: 'other' }],
  };
}

const opened = (text = '') => ({ ...A.initialState(reviewFrame()), reply: { text } });

// ── q ──────────────────────────────────────────────────────────────────────

test('q во всех кадрах — просмотрено этой сессии и переход к следующей', () => {
  const frames = [reviewFrame(), choicesFrame(), { ...choicesFrame(), kind: 'dialog', dialog: { question: 'x', options: [] } },
    { version: 'n', id: 's1', kind: 'none', reason: 'ответ отправлен', waiting: [] }];
  for (const f of frames) {
    const out = A.onKey(A.initialState(f), 'q');
    assert.strictEqual(out.seen, 's1', f.kind);
    assert.strictEqual(out.go, 'next', f.kind);
    assert.strictEqual(out.send, undefined, f.kind);
    assert.strictEqual(out.handled, true, f.kind);
  }
});

test('q больше не выбирает вариант с буквой q', () => {
  const out = A.onKey(A.initialState(choicesFrame()), 'q');
  assert.deepStrictEqual(out.state.picks, []);
});

test('q с модификатором — не «просмотрено»', () => {
  const st = A.initialState(reviewFrame());
  assert.strictEqual(A.onKey(st, { key: 'q', ctrl: true }).seen, undefined);
  assert.strictEqual(A.onKey(st, { key: 'q', ctrl: true }).handled, false);
});

test('q на «Loading…» и без id ничего не отмечает: кадра человек не видел', () => {
  const loading = A.loadingState(A.initialState(reviewFrame()), 's2');
  const out = A.onKey(loading, 'q');
  assert.strictEqual(out.seen, undefined);
  assert.strictEqual(out.go, undefined);
  assert.strictEqual(out.handled, true);
  assert.strictEqual(A.onKey(A.errorState('boom'), 'q').seen, undefined);
});

test('Tab только листает: отметки «просмотрено» нет (решение 5b)', () => {
  const out = A.onKey(A.initialState(reviewFrame()), 'Tab');
  assert.strictEqual(out.go, 'next');
  assert.strictEqual(out.seen, undefined);
});

// ── поле ответа ────────────────────────────────────────────────────────────

test('Enter в review открывает поле, цифры и буквы кадр не меняют', () => {
  const st = A.initialState(reviewFrame());
  assert.strictEqual(st.reply, null);
  const out = A.onKey(st, 'Enter');
  assert.deepStrictEqual(out.state.reply, { text: '' });
  assert.strictEqual(out.send, undefined);
  for (const k of ['1', 'a', 'Backspace', 'ArrowDown']) {
    const r = A.onKey(st, k);
    assert.strictEqual(r.handled, true, k);
    assert.strictEqual(r.send, undefined, k);
    assert.strictEqual(r.state.reply, null, k);
  }
});

test('поле открыто: q, цифры, буквы и Shift+Enter — ввод, а не команды', () => {
  const st = opened('при');
  for (const k of ['q', '1', 'a', { key: 'Enter', shift: true }]) {
    const out = A.onKey(st, k);
    assert.strictEqual(out.handled, false, JSON.stringify(k));
    assert.strictEqual(out.seen, undefined, JSON.stringify(k));
    assert.strictEqual(out.go, undefined, JSON.stringify(k));
    assert.strictEqual(out.send, undefined, JSON.stringify(k));
  }
});

test('Esc закрывает поле без отправки и не уходит из режима', () => {
  const out = A.onKey(opened('черновик'), 'Escape');
  assert.strictEqual(out.state.reply, null);
  assert.strictEqual(out.go, undefined);
  assert.strictEqual(out.send, undefined);
  assert.strictEqual(out.handled, true);
});

test('Enter в открытом поле шлёт notes с picks: [] и версией кадра', () => {
  const out = A.onKey(opened('  ок, шли  '), 'Enter');
  assert.deepStrictEqual(out.send, { id: 's1', version: 'r1', picks: [], notes: 'ок, шли' });
});

test('аннотации Alt+Q уходят с ответом: сначала текст поля, пустая строка, комментарии', () => {
  const notes = [{ quote: 'обе правки', comment: 'проверь вторую' }];
  const out = A.onKey(opened('ок'), 'Enter', notes);
  assert.strictEqual(out.send.notes, 'ок\n\nобе правки - проверь вторую');
  // Поле пустое, но комментарии есть — уходят одни они.
  assert.strictEqual(A.onKey(opened(''), 'Enter', notes).send.notes, 'обе правки - проверь вторую');
});

test('пустое поле без комментариев не отправляется — подсказка', () => {
  const out = A.onKey(opened('   '), 'Enter');
  assert.strictEqual(out.send, undefined);
  assert.ok(out.state.hint, 'нужна подсказка');
  assert.ok(out.state.reply, 'поле остаётся открытым');
});

test('слишком длинный ответ не уходит', () => {
  const out = A.onKey(opened('x'.repeat(A.NOTES_LIMIT + 1)), 'Enter');
  assert.strictEqual(out.send, undefined);
  assert.ok(/too long/.test(out.state.hint), out.state.hint);
});

test('ответ пустой, комментарий с / в начале — уходит в кавычках; набранная команда — как есть', () => {
  const notes = [{ quote: '/compact', comment: 'зачем' }];
  assert.strictEqual(A.onKey(opened(''), 'Enter', notes).send.notes, '"/compact" - зачем');
  // Команду, напечатанную в поле, пикер не меняет: отказ — у менеджера.
  assert.strictEqual(A.onKey(opened('/compact'), 'Enter').send.notes, '/compact');
});

test('без notesOk поле не открывается: менеджер прежней версии notes отбросил бы', () => {
  const out = A.onKey(A.initialState(reviewFrame({ notesOk: false })), 'Enter');
  assert.strictEqual(out.state.reply, null);
  assert.strictEqual(out.state.hint, 'update windows11-manager');
});

test('Ctrl-сочетания в открытом поле достаются странице', () => {
  assert.strictEqual(A.onKey(opened('x'), { key: 'k', ctrl: true }).handled, false);
});

test('setReply кладёт текст поля в состояние', () => {
  assert.deepStrictEqual(A.setReply(opened(''), 'привет').reply, { text: 'привет' });
});

test('annotateRefusal: review комментируется, как choices', () => {
  assert.strictEqual(A.annotateRefusal(reviewFrame()), '');
  assert.strictEqual(A.annotateRefusal(reviewFrame({ notesOk: false })), 'update windows11-manager');
});

// ── результат отправки ─────────────────────────────────────────────────────

test('sent закрывает поле; без других ждущих — nobody', () => {
  const sent = { id: 's1', version: 'r1' };
  const out = A.onResult(opened('ок'), { result: 'sent', frame: reviewFrame({ kind: 'none', reason: 'ответ отправлен', waiting: [] }) }, 'next', sent);
  assert.strictEqual(out.state.reply, null);
  assert.strictEqual(out.go, 'nobody');
});

test('stale и refused в review не теряют набранное', () => {
  const sent = { id: 's1', version: 'r1' };
  const fresh = reviewFrame({ version: 'r2' });
  const stale = A.onResult(opened('долгий ответ'), { error: 'stale', frame: fresh }, 'next', sent);
  assert.strictEqual(stale.state.frame.version, 'r2');
  assert.deepStrictEqual(stale.state.reply, { text: 'долгий ответ' });
  const refused = A.onResult(opened('долгий ответ'), { result: 'refused', reason: 'окна нет', frame: fresh }, 'next', sent);
  assert.deepStrictEqual(refused.state.reply, { text: 'долгий ответ' });
  assert.strictEqual(refused.state.hint, 'the session has no window');
});

test('unclear набранное тоже сохраняет: повтор менеджер откажет «поле ввода не пустое»', () => {
  const sent = { id: 's1', version: 'r1' };
  const out = A.onResult(opened('ок'), { result: 'unclear', reason: 'ответ в поле ввода, Enter не нажат', frame: reviewFrame() }, 'next', sent);
  assert.deepStrictEqual(out.state.reply, { text: 'ок' });
  assert.strictEqual(out.state.hint, 'the answer is in the input box, Enter was not pressed');
});

test('причины отказов кадра review переведены, незнакомые показываются как есть', () => {
  assert.strictEqual(A.reasonText('окно сессии сменилось'), 'the session window changed');
  assert.strictEqual(A.reasonText('окна не сверены, окно не однозначно'), 'the window was not checked and may be ambiguous');
  assert.strictEqual(A.reasonText('у сессии есть тёзка, окно не однозначно'), 'the session has a namesake, its window is ambiguous');
  assert.strictEqual(A.reasonText('поле ввода не пустое'), 'the input box is not empty');
  assert.strictEqual(A.reasonText('что-то новое от менеджера'), 'что-то новое от менеджера');
});

test('просмотренная готовая по id — кадр review вне waiting: Tab и q идут с начала списка', () => {
  const f = reviewFrame({ waiting: [{ id: 's2', name: 'other' }] });
  assert.strictEqual(A.neighbour(f, 's1', 1), 's2');
  const out = A.onKey(A.initialState(f), 'q');
  assert.strictEqual(out.seen, 's1');
});

// ── вид ────────────────────────────────────────────────────────────────────

test('render review: шапка, markdown с таблицей, подсказка клавиш', () => {
  const html = A.render(A.initialState(reviewFrame()), 1000 * 1000 + 5000, { noteKey: '' });
  assert.ok(html.includes('sign-pdf'), html);
  assert.ok(html.includes('<strong>обе</strong>'), html);
  assert.ok(html.includes('class="md-table"'), html);
  assert.ok(keysOf(html).includes('q seen · w close · e window · s snooze · ^R refresh · Tab next · Enter or r reply · Ctrl+Enter send and stay · Esc close'), html);
  assert.strictEqual(A.queueText(reviewFrame()), '[1 of 2 waiting]');
});

test('render review: текст агента экранируется, <script> не доезжает до разметки', () => {
  const html = A.render(A.initialState(reviewFrame({ text: '<script>alert(1)</script> `x`' })), 0);
  assert.ok(!html.includes('<script>'), html);
  assert.ok(html.includes('&lt;script&gt;'), html);
});

test('render review: подсказка про комментарии при notesOk и noteKey', () => {
  const html = A.render(A.initialState(reviewFrame()), 0, { noteKey: 'Alt+Q' });
  assert.ok(html.includes('select text, Alt+Q comment'), html);
});

test('render review: textFrom summary — пометка, что полного ответа нет', () => {
  const html = A.render(A.initialState(reviewFrame({ textFrom: 'summary', text: 'сводка' })), 0);
  assert.ok(html.includes('summary only'), html);
  assert.ok(!A.render(A.initialState(reviewFrame()), 0).includes('summary only'));
});

test('render review: пустой text не даёт пустую панель', () => {
  assert.ok(A.render(A.initialState(reviewFrame({ text: '' })), 0).includes('no text'));
});

test('render review: при открытом поле подсказка про отправку и перенос', () => {
  const html = A.render(opened('x'), 0);
  assert.ok(keysOf(html).includes('Enter send · Ctrl+Enter send and stay · Shift+Enter new line · Tab next · Esc cancel'), html);
  assert.ok(!keysOf(html).includes('q seen · w close · e window · s snooze · ^R refresh · Tab next · Enter or r reply · Ctrl+Enter send and stay · Esc close'), html);
});

test('render review: комментарии к выделенному под текстом', () => {
  const html = A.render(A.initialState(reviewFrame()), 0, { notes: [{ quote: 'обе', comment: 'ок?' }] });
  assert.ok(html.includes('ans-ann'), html);
});

test('в подсказках остальных кадров появился q seen', () => {
  assert.ok(A.render(A.initialState(choicesFrame()), 0).includes('q seen'));
  const none = { version: 'n', id: 's1', kind: 'none', reason: 'ответ отправлен', waiting: [] };
  assert.ok(A.render(A.initialState(none), 0).includes('q seen'));
  // Без кадра (ошибка, «Loading…») q ничего не отмечает — и подсказки нет.
  assert.ok(!A.render(A.errorState('x'), 0).includes('q seen'));
  assert.ok(!A.render(A.loadingState(A.initialState(reviewFrame()), 's2'), 0).includes('q seen'));
});
