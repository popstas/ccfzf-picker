// Клавиши режима ответов — под закреплённой иконкой `?` вверху справа (как в окне Ask).
// Видимыми в строке `.ans-keys` остаются только состояние: черновик и число комментариев.
// Пустая шапка `.ans-head` (только пустая `.ans-queue`, например `nobody is waiting`) скрыта.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const PickerAnswers = require('../frontend-src/picker-answers.js');
const { initialState, errorState, nobodyState, render } = PickerAnswers;

const ROOT = path.join(__dirname, '..');
const SESSIONS_HTML = fs.readFileSync(path.join(ROOT, 'sessions.html'), 'utf8');
const PHONE_CSS = fs.readFileSync(path.join(ROOT, 'web', 'phone.css'), 'utf8');

const frame = (kind, over = {}) => ({ version: 'v1', id: 's1', name: 's1', state: 'idle', kind, notesOk: true, waiting: [], ...over });
const questions = [{ n: 1, text: 'Один?', options: [{ letter: 'a', text: 'да' }] }];
const choices = over => frame('choices', { questions, ...over });
const dialog = () => frame('dialog', { dialog: { question: 'Allow?', options: [{ n: 1, text: 'Yes' }] } });
const review = over => frame('review', { text: 'Готово.', ...over });

/** Значок `?` в начале области ответа и видимый текст строки `.ans-keys`. */
function line(state, opts) {
  const html = render(state, 0, opts);
  const help = html.match(/<div class="ans-head">[\s\S]*?<\/div><div class="ans-help">([\s\S]*?)<\/div>/);
  assert.ok(help, `.ans-help сразу после .ans-head: ${html}`);
  const icon = help[1].match(/^<span class="ask-help" role="img" title="([^"]*)" aria-label="([^"]*)">\?<\/span>$/);
  assert.ok(icon, `в .ans-help только иконка: ${help[1]}`);
  assert.strictEqual(icon[1], icon[2]);
  const [, inner] = html.match(/<div class="ans-keys">([\s\S]*?)<\/div>/) || [];
  assert.ok(inner !== undefined, html);
  assert.ok(!inner.includes('ask-help'), `иконки в .ans-keys быть не должно: ${inner}`);
  const shown = inner.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  return { shown, keys: icon[1].split('\n') };
}

const ACT = ['q seen', 'w close', 'e window', 's snooze', '^R refresh', 'Tab next'];
const FALSE_CALL = 'Shift+Q false call';

test('клавиш кадра не видно, они — по строке в подсказке закреплённого ?', () => {
  for (const [name, state, own] of [
    ['choices', initialState(choices()), ['1-9 or letter choose', '↑↓ question', 'r reply', 'Esc close']],
    ['readOnly', initialState(choices({ readOnly: true })), ['Esc close']],
    ['dialog', initialState(dialog()), ['digit or click choose', 'Esc close']],
    ['review', initialState(review()), ['Enter or r reply', 'Esc close']],
    ['none', initialState(frame('none', { reason: 'x', notesOk: false })), ['Esc close']],
  ]) {
    const { shown, keys } = line(state);
    assert.strictEqual(shown, '', name);
    for (const k of [...ACT, ...own, FALSE_CALL]) assert.ok(keys.includes(k), `${name}: нет «${k}» в ${keys.join(' | ')}`);
  }
});

test('черновик виден текстом', () => {
  const { shown, keys } = line({ ...initialState(review()), draft: 'набранное' });
  assert.strictEqual(shown, 'draft');
  assert.ok(keys.includes('Enter or r reply (draft)'), keys.join(' | '));
});

test('в открытом поле: число комментариев видно, клавиши поля в подсказке', () => {
  const state = { ...initialState(review()), reply: { text: '' } };
  const note = { quote: 'Готово.', comment: 'ок', at: 0 };
  assert.strictEqual(line(state).shown, '');
  assert.strictEqual(line(state, { notes: [note] }).shown, '1 comment');
  assert.strictEqual(line(state, { notes: [note, note] }).shown, '2 comments');
  assert.deepStrictEqual(line(state).keys, ['Enter send', 'Ctrl+Enter send and stay', 'Shift+Enter new line', 'Tab next', 'Esc cancel']);
});

test('ложного вызова нет — нет и строки о нём', () => {
  const { shown, keys } = line(errorState('x'));
  assert.strictEqual(shown, '');
  assert.deepStrictEqual(keys, ['Tab next', 'Esc close']);
});

test('клавиша комментария экранирована один раз, листание — в подсказке', () => {
  const { keys } = line(initialState(review()), { noteKey: 'Alt+"<', logKeys: true });
  assert.ok(keys.includes('select text, Alt+&quot;&lt; comment'), keys.join(' | '));
  assert.ok(keys.includes('Ctrl+↑ older') && keys.includes('Ctrl+↓ newer'), keys.join(' | '));
});

test('пустая шапка .ans-head: в nobody is waiting внутри только пустая .ans-queue, в обычном кадре есть содержимое', () => {
  const empty = render(nobodyState([]), 0);
  assert.match(empty, /^<div class="ans-head"><span class="ans-waiting ans-queue"><\/span><\/div><div class="ans-help">/);
  const err = render(errorState('offline'), 0);
  assert.match(err, /^<div class="ans-head"><span class="ans-waiting ans-queue"><\/span><\/div><div class="ans-help">/);
  const shown = render(initialState(review()), 0);
  assert.match(shown, /^<div class="ans-head"><span class="ans-title">s1 · idle<\/span><span class="ans-waiting ans-queue"><\/span><\/div>/);
});

test('CSS: пустая .ans-head и пустая .ans-keys скрыты, ? закреплён вверху справа с отступом', () => {
  assert.match(SESSIONS_HTML, /#answers \{[^}]*--ans-pad: 14px;[^}]*--ans-pad-r: 40px;[^}]*padding: 0 var\(--ans-pad-r\) 8px var\(--ans-pad\);/);
  assert.match(SESSIONS_HTML, /#answers \.ans-head \{[^}]*margin: 0 calc\(-1 \* var\(--ans-pad-r\)\) 8px calc\(-1 \* var\(--ans-pad\)\);/);
  assert.match(SESSIONS_HTML, /#answers \.ans-head:not\(:has\(> :not\(\.ans-queue:empty\)\)\) \{ display: none; \}/);
  assert.match(SESSIONS_HTML, /#answers \.ans-help \{[^}]*position: sticky;[^}]*top: calc\(var\(--ans-head-h, 0px\) \+ 8px\);[^}]*height: 0;[^}]*overflow: visible;[^}]*margin-right: calc\(var\(--ans-pad\) - var\(--ans-pad-r\)\);[^}]*pointer-events: none;/);
  assert.match(SESSIONS_HTML, /#answers \.ans-help \.ask-help \{[^}]*pointer-events: auto;/);
  assert.match(SESSIONS_HTML, /#answers \.ans-keys:empty \{ display: none; \}/);
  assert.match(SESSIONS_HTML, /#ans-reply \{[^}]*width: 100%;[^}]*margin: 10px 0 4px;/);
  assert.match(SESSIONS_HTML, /#ans-box \{[^}]*left: var\(--ans-pad\);[^}]*width: calc\(100% - var\(--ans-pad\) - var\(--ans-pad-r\)\);/);
});

test('телефон: .ans-help скрыт и правый отступ не съедает ширину', () => {
  assert.match(PHONE_CSS, /body\.phone #answers \{[^}]*--ans-pad-r: 10px;[^}]*padding: 0 var\(--ans-pad-r\) 8px var\(--ans-pad\);/);
  assert.match(PHONE_CSS, /body\.phone #answers :is\(\.ans-keys, \.ans-help\) \{ display: none; \}/);
});
