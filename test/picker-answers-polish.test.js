// Доводка кадра review: `й` и `w` в чистом модуле, набор «разобранных» в neighbour.
// Страничная часть (набор, закрытие пикера на последней) — answers-polish-page.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const A = require('../frontend-src/picker-answers');
const keysOf = require('./keys-of');

const waiting = ids => ids.map(id => ({ id, name: id }));
const frame = (over = {}) => ({
  version: 'r1', id: 's1', name: 'sign-pdf', state: 'idle', at: 1000, kind: 'review',
  text: 'Готово.', notesOk: true, waiting: waiting(['s1', 's2']), ...over,
});
const choices = (over = {}) => frame({
  kind: 'choices', questions: [{ n: 1, text: 'Обход?', options: [{ letter: 'w', text: 'Да' }, { letter: 'a', text: 'Нет' }] }], ...over,
});
const dialog = (over = {}) => frame({ kind: 'dialog', dialog: { question: 'x', options: [{ n: 1, text: 'один' }] }, ...over });
const none = (over = {}) => ({ version: 'n', id: 's1', kind: 'none', reason: 'ответ отправлен', waiting: [], ...over });

// ── neighbour и набор разобранных ───────────────────────────────────────────

test('neighbour пропускает разобранные вперёд и назад', () => {
  const f = { waiting: waiting(['a', 'b', 'c']) };
  assert.strictEqual(A.neighbour(f, 'a', 1, ['b']), 'c');
  assert.strictEqual(A.neighbour(f, 'a', -1, ['c']), 'b');
  assert.strictEqual(A.neighbour(f, 'c', 1, new Set(['a'])), 'b');
});

test('neighbour: остались только разобранные — null, как когда ждущих нет', () => {
  const f = { waiting: waiting(['a', 'b', 'c']) };
  assert.strictEqual(A.neighbour(f, 'a', 1, new Set(['b', 'c'])), null);
  assert.strictEqual(A.neighbour(f, 'gone', 1, new Set(['a', 'b', 'c'])), null);
});

test('neighbour: текущей нет в waiting — первая не из разобранных', () => {
  const f = { waiting: waiting(['a', 'b']) };
  assert.strictEqual(A.neighbour(f, 'gone', 1, ['a']), 'b');
  assert.strictEqual(A.neighbour(f, 'gone', -1, ['b']), 'a');
});

test('neighbour без skip — как раньше', () => {
  assert.strictEqual(A.neighbour({ waiting: waiting(['a', 'b']) }, 'a', 1), 'b');
});

// ── й и w ───────────────────────────────────────────────────────────────────

test('keyOfEvent: й на физической Q — это q, ц на физической W — это w', () => {
  assert.strictEqual(A.keyOfEvent({ code: 'KeyQ', key: 'й' }), 'q');
  assert.strictEqual(A.keyOfEvent({ code: 'KeyW', key: 'ц' }), 'w');
});

test('w во всех кадрах закрывает сессию кадра и не выбирает вариант', () => {
  for (const f of [frame(), choices(), dialog(), none()]) {
    const out = A.onKey(A.initialState(f), 'w');
    assert.strictEqual(out.end, 's1', f.kind);
    assert.strictEqual(out.handled, true, f.kind);
    assert.strictEqual(out.send, undefined, f.kind);
    assert.strictEqual(out.go, undefined, f.kind);
    assert.deepStrictEqual(out.state.picks, [], f.kind);
  }
});

test('w на работающей сессии — подсказка busy, закрывать нечего', () => {
  const out = A.onKey(A.initialState(frame({ state: 'active' })), 'w');
  assert.strictEqual(out.end, undefined);
  assert.strictEqual(out.handled, true);
  assert.ok(out.state.hint.includes('busy'), out.state.hint);
});

test('w без кадра, на «Loading…» и с Shift или Ctrl — не закрывает', () => {
  const st = A.initialState(frame());
  for (const out of [
    A.onKey(A.errorState('x'), 'w'),
    A.onKey(A.loadingState(st, 's2'), 'w'),
    A.onKey(st, { key: 'w', shift: true }),
  ]) assert.strictEqual(out.end, undefined);
  assert.strictEqual(A.onKey(st, { key: 'w', ctrl: true }).handled, false);
});

test('w при открытом поле ответа — ввод, а не закрытие', () => {
  const out = A.onKey({ ...A.initialState(frame()), reply: { text: '' } }, 'w');
  assert.strictEqual(out.handled, false);
  assert.strictEqual(out.end, undefined);
});

// ── причины отказа закрытия ─────────────────────────────────────────────────

test('endReasonText: известные коды — коротко по-английски, неизвестные — как есть', () => {
  assert.strictEqual(A.endReasonText({ error: 'busy' }), 'busy');
  assert.strictEqual(A.endReasonText({ error: 'not-running' }), 'not running');
  assert.strictEqual(A.endReasonText({ error: 'pid-mismatch' }), 'pid mismatch');
  assert.strictEqual(A.endReasonText({ error: 'unknown-session' }), 'unknown session');
  assert.strictEqual(A.endReasonText({ error: 'timeout' }), 'timed out');
  assert.strictEqual(A.endReasonText({ error: 'weird', why: 'странно' }), 'странно');
  assert.strictEqual(A.endReasonText({ error: 'weird' }), 'weird');
  assert.strictEqual(A.endReasonText(null), 'no answer');
});

// ── подсказки ───────────────────────────────────────────────────────────────

test('подсказки: w close рядом с q seen во всех кадрах с id, на «Loading…» и без id — нет', () => {
  for (const f of [frame(), choices(), dialog(), none()]) {
    assert.ok(keysOf(A.render(A.initialState(f), 0)).includes('q seen · w close'), f.kind);
  }
  assert.ok(!A.render(A.errorState('x'), 0).includes('w close'));
  assert.ok(!A.render(A.loadingState(A.initialState(frame()), 's2'), 0).includes('w close'));
  // Открытое поле — ввод: подсказка про его клавиши, без w.
  assert.ok(!A.render({ ...A.initialState(frame()), reply: { text: '' } }, 0).includes('w close'));
});

// ── отправка не должна терять набор разобранных ─────────────────────────────

test('onResult после sent: из соседей остались только разобранные — nobody, а не next', () => {
  const f = { ...frame({ id: 's2', waiting: waiting(['s1', 's2']) }) };
  const st = A.initialState(f);
  const reply = { result: 'sent', frame: { kind: 'none', id: 's2', waiting: waiting(['s1', 's2']) } };
  assert.strictEqual(A.onResult(st, reply, 'next', { id: 's2', version: 'r1' }).go, 'next');
  assert.strictEqual(A.onResult(st, reply, 'next', { id: 's2', version: 'r1' }, ['s1']).go, 'nobody');
});

// ── шапка кадра ─────────────────────────────────────────────────────────────

test('шапка: готовая разметка строки списка кладётся как есть, справа остаётся счёт ждущих', () => {
  const html = A.render(A.initialState(frame()), 0, { headHtml: '<div class="dot idle"></div><b>row</b>' });
  assert.ok(html.includes('<div class="dot idle"></div><b>row</b>'), html);
  assert.strictEqual(A.queueText(frame()), '[1 of 2 waiting]');
  // Прежней шапки нет: ни `? имя`, ни возраста.
  assert.ok(!html.includes('? sign-pdf'), html);
  assert.ok(!html.includes('ans-age'), html);
});

test('запасная шапка (сессии нет в списке): имя и состояние из кадра, без ? и возраста', () => {
  const html = A.render(A.initialState(frame({ name: 'sign-pdf', state: 'idle' })), 5000 * 1000);
  assert.ok(html.includes('<span class="ans-title">sign-pdf · idle</span>'), html);
  assert.ok(!html.includes('? '), html);
  assert.ok(!html.includes('ans-age'), html);
});

test('запасная шапка экранирует имя из кадра', () => {
  const html = A.render(A.initialState(frame({ name: '<img onerror=x>' })), 0);
  assert.ok(!html.includes('<img'), html);
});

test('без имени и id шапки нет вовсе, счёт ждущих остаётся', () => {
  const html = A.render(A.errorState('x'), 0);
  assert.ok(!html.includes('ans-title'), html);
});
