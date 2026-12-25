// Затемнение отвеченных вопросов (Стас 23.12): класс ставит render, цвет — CSS.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { initialState, render } = require('../frontend-src/picker-answers.js');
const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

const options = [{ letter: 'a', text: 'первый' }, { letter: 'b', text: 'второй' }];
const frame = (over = {}) => ({
  version: 'v1', id: 's1', name: 's1', state: 'question', kind: 'choices', notesOk: true, waiting: [],
  questions: [1, 2, 3, 4].map(n => ({ n, text: `Вопрос ${n}?`, options })), ...over,
});
const classes = html => [...html.matchAll(/<div class="(ans-q[^"]*)" data-q="(\d+)"><div/g)].map(m => `${m[2]}:${m[1]}`);

test('answered — у вопроса с буквой и со своим ответом, в том числе у текущего; у пропущенного нет', () => {
  const state = { ...initialState(frame()), picks: [{ n: 1, letter: 'a' }, { n: 4, letter: 'b' }], current: 4 };
  const notes = [{ quote: '', at: 0, q: 2, comment: 'своё' }];
  const html = render(state, 0, { notes, dimAnswered: true });
  assert.deepStrictEqual(classes(html), ['1:ans-q answered', '2:ans-q answered', '3:ans-q', '4:ans-q current answered']);
});

test('без dimAnswered разметка прежняя', () => {
  const state = { ...initialState(frame()), picks: [{ n: 1, letter: 'a' }], current: 2 };
  assert.deepStrictEqual(classes(render(state, 0)), ['1:ans-q', '2:ans-q current', '3:ans-q', '4:ans-q']);
});

test('повтор вопросов под текстом хода бледнеет так же', () => {
  const state = { ...initialState(frame({ message: 'Текст хода.' })), picks: [{ n: 1, letter: 'a' }], current: 2 };
  const all = classes(render(state, 0, { dimAnswered: true }));
  assert.strictEqual(all.length, 8);
  assert.deepStrictEqual(all.slice(0, 4), all.slice(4));
  assert.strictEqual(all[0], '1:ans-q answered');
});

test('страница отдаёт настройку в render, а текущий вопрос CSS не гасит', () => {
  assert.match(SESSIONS_HTML, /dimAnswered: CONFIG\.answersDimAnswered/);
  assert.match(SESSIONS_HTML, /#answers \.ans-q\.answered:not\(\.current\) \{ opacity: \.45; \}/);
});

test('фокус на Send: текущего вопроса нет, строка ответа current — в обеих копиях', () => {
  const picks = [1, 2, 3, 4].map(n => ({ n, letter: 'a' }));
  const state = { ...initialState(frame({ message: 'Текст хода.' })), picks, current: 4, onSend: true };
  const html = render(state, 0, { dimAnswered: true });
  assert.deepStrictEqual(classes(html), [...'12341234'].map(n => `${n}:ans-q answered`));
  assert.strictEqual(html.match(/<div class="ans-line current">/g).length, 2);
  const plain = render(state, 0);
  assert.ok(!plain.includes('ans-q current') && plain.includes('ans-line current'), plain);
  // Без фокуса у строки класса нет.
  assert.ok(render({ ...state, onSend: false }, 0).includes('<div class="ans-line">'));
});
