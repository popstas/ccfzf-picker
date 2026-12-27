// Кнопка «compact, then continue» в блоке кода Answer (Стас 27.12).
const { test } = require('node:test');
const assert = require('node:assert');

const PickerAnswers = require('../frontend-src/picker-answers.js');
const { compactPrompt, compactNote, initialState, render, markdown } = PickerAnswers;

const block = s => '```\n' + s + '\n```';
const ask = 'Промпт для продолжения после compact:';
const frame = (text, over = {}) => ({ kind: 'review', id: 's1', version: 'v1', notesOk: true, compactOk: true, text, ...over });
const html = (text, over, opts) => render(initialState(frame(text, over)), 0, opts);
const has = (text, over, opts) => /ans-compact/.test(html(text, over, opts));

test('кнопка есть', () => {
  assert.ok(has(`${ask}\n\n${block('go')}`));
  assert.ok(has(`Prompt to paste after /compact:\n${block('go')}`));
  assert.ok(has(`**Промпта** после \`compact\` хватит:\n~~~\ngo\n~~~`));
});

test('кнопки нет', () => {
  assert.ok(!has(`${ask}\n${block('go')}`, { compactOk: undefined }));
  assert.ok(!has(`Задача «compact children rows»:\n${block('go')}`)); // нет слова «промпт»
  assert.ok(!has(`Промпт про AGY_CLI_AUTO_COMPACT_OVERRIDE:\n${block('go')}`)); // не отдельное слово
  assert.ok(!has(`Промпт ветки compact-run:\n${block('go')}`));
  assert.ok(!has(`Prompt while compacting:\n${block('go')}`));
  assert.ok(!has(`${ask}\n\nЕщё строка.\n\n${block('go')}`)); // не строка перед блоком
  assert.ok(!has(`${ask}\n\`\`\`\ngo`)); // ограда не закрыта
  assert.ok(!has(`${ask}\n${block('  ')}`));
  assert.ok(!has(`> ${ask}\n> \`\`\`\n> go\n> \`\`\``)); // цитата
  assert.ok(!/ans-compact/.test(markdown(`${ask}\n${block('go')}`))); // окно View
});

test('compactPrompt: без экранирования, отступ первой строки цел, хвост срезан', () => {
  assert.strictEqual(compactPrompt(ask, 'a &lt;b&gt; &amp; &quot;c&quot;'), 'a <b> & "c"');
  assert.strictEqual(compactPrompt(ask, '\n  \n   go\n then  \n\n'), '   go\n then');
  assert.strictEqual(compactPrompt('Промпт:', 'go'), '');
});

test('после отправки кнопка видна и без compactOk, состояние - по тексту блока', () => {
  const seen = [];
  const compacted = text => (seen.push(text), 'done');
  assert.match(html(`${ask}\n${block('a < b')}`, { compactOk: undefined }, { compacted }), /class="ans-compact done"/);
  assert.deepStrictEqual(seen, ['a < b']);
});

test('в кнопке нет текстовых узлов, копирование стоит прямо перед кодом', () => {
  const out = html(`${ask}\n${block('go')}`);
  const found = out.match(/<pre>(<button[^>]*class="ans-compact"[\s\S]*?<\/button>)<button[^>]*class="ans-copy"(?:(?!<\/button>)[\s\S])*<\/button><code>go<\/code>/);
  assert.ok(found, out);
  assert.strictEqual(found[1].replace(/<[^>]*>/g, ''), '');
  assert.match(found[1], /aria-label="Compact, then send this prompt"/);
});

test('choices: кнопка в тексте хода', () => {
  const questions = [{ n: 1, text: 'Да?', options: [{ letter: 'a', text: 'Да' }] }];
  assert.ok(has('', { kind: 'choices', questions, message: `${ask}\n${block('go')}` }));
});

// ── что сказать при неясном исходе ──────────────────────────────────────────

const SECOND_HALF = '/compact нажат, промпт нет: посмотрите на поле ввода';
const FIRST_HALF = 'ответ в поле ввода, Enter не нажат';

test('сорвалась вторая половина: /compact ушёл', () => {
  assert.strictEqual(compactNote(SECOND_HALF, true), '/compact sent, the prompt is in the clipboard');
  assert.strictEqual(compactNote(SECOND_HALF, false), '/compact sent, the prompt is not: look at the session window');
});

test('прочие неясные исходы и 5xx: причина менеджера, о буфере - если скопировалось', () => {
  assert.strictEqual(compactNote(FIRST_HALF, true), 'the answer is in the input box, Enter was not pressed; the prompt is in the clipboard');
  assert.strictEqual(compactNote(FIRST_HALF, false), 'the answer is in the input box, Enter was not pressed');
  assert.strictEqual(compactNote('HTTP 502', true), 'HTTP 502; the prompt is in the clipboard');
  assert.strictEqual(compactNote(undefined, false), 'unexpected reply');
});
