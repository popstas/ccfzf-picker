// Клавиши режима ответов — под иконкой `?`, как в окне Ask (Стас 26.12: «пора
// уже спрятать хоткеи в иконку»). Видимыми в строке остаются только кнопка
// ложного вызова и состояние: черновик и число комментариев.
const { test } = require('node:test');
const assert = require('node:assert');

const PickerAnswers = require('../frontend-src/picker-answers.js');
const { initialState, errorState, render } = PickerAnswers;

const frame = (kind, over = {}) => ({ version: 'v1', id: 's1', name: 's1', state: 'idle', kind, notesOk: true, waiting: [], ...over });
const questions = [{ n: 1, text: 'Один?', options: [{ letter: 'a', text: 'да' }] }];
const choices = over => frame('choices', { questions, ...over });
const dialog = () => frame('dialog', { dialog: { question: 'Allow?', options: [{ n: 1, text: 'Yes' }] } });
const review = over => frame('review', { text: 'Готово.', ...over });

/** Строка под кадром: видимый текст и список клавиш из подсказки иконки. */
function line(state, opts) {
  const html = render(state, 0, opts);
  const [, inner] = html.match(/<div class="ans-keys">([\s\S]*?)<\/div>/) || [];
  assert.ok(inner !== undefined, html);
  const icon = inner.match(/<span class="ask-help" role="img" title="([^"]*)" aria-label="([^"]*)">\?<\/span>$/);
  assert.ok(icon, `иконка последней в строке: ${inner}`);
  assert.strictEqual(icon[1], icon[2]);
  const shown = inner.slice(0, icon.index).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  return { shown, keys: icon[1].split('\n') };
}

const ACT = ['q seen', 'w close', 'e window', 's snooze', '^R refresh', 'Tab next'];
const FALSE_CALL = 'Shift+Q false call';

test('видны только кнопка, клавиши кадра — по строке в подсказке', () => {
  for (const [name, state, own] of [
    ['choices', initialState(choices()), ['1-9 or letter choose', '↑↓ question', 'r reply', 'Esc close']],
    ['readOnly', initialState(choices({ readOnly: true })), ['Esc close']],
    ['dialog', initialState(dialog()), ['digit or click choose', 'Esc close']],
    ['review', initialState(review()), ['Enter or r reply', 'Esc close']],
    ['none', initialState(frame('none', { reason: 'x', notesOk: false })), ['Esc close']],
  ]) {
    const { shown, keys } = line(state);
    assert.strictEqual(shown, '⇧Q false call', name);
    for (const k of [...ACT, ...own, FALSE_CALL]) assert.ok(keys.includes(k), `${name}: нет «${k}» в ${keys.join(' | ')}`);
  }
});

test('черновик виден текстом', () => {
  const { shown, keys } = line({ ...initialState(review()), draft: 'набранное' });
  assert.strictEqual(shown, '⇧Q false call draft');
  assert.ok(keys.includes('Enter or r reply (draft)'), keys.join(' | '));
});

test('в открытом поле: число комментариев видно, клавиши поля в подсказке, кнопки нет', () => {
  const state = { ...initialState(review()), reply: { text: '' } };
  const note = { quote: 'Готово.', comment: 'ок', at: 0 };
  assert.strictEqual(line(state).shown, '');
  assert.strictEqual(line(state, { notes: [note] }).shown, '1 comment');
  assert.strictEqual(line(state, { notes: [note, note] }).shown, '2 comments');
  assert.deepStrictEqual(line(state).keys, ['Enter send', 'Shift+Enter new line', 'Tab next', 'Esc cancel']);
});

test('без кнопки — без строки о ней', () => {
  const { shown, keys } = line(errorState('x'));
  assert.strictEqual(shown, '');
  assert.deepStrictEqual(keys, ['Tab next', 'Esc close']);
});

test('клавиша комментария экранирована один раз, листание — в подсказке', () => {
  const { keys } = line(initialState(review()), { noteKey: 'Alt+"<', logKeys: true });
  assert.ok(keys.includes('select text, Alt+&quot;&lt; comment'), keys.join(' | '));
  assert.ok(keys.includes('Ctrl+↑ older') && keys.includes('Ctrl+↓ newer'), keys.join(' | '));
});
