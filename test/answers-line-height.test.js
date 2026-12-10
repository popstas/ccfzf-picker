// Настройка `answersLineHeight` на странице: переменная на #answers и одно
// правило, которое читают оба кадра — review и choices.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

test('значение из конфига ставится переменной на панель ответов', () => {
  const source = SESSIONS_HTML.match(/\n {2}function applyAnswersLineHeight\(\)[\s\S]*?\n {2}\}\n/);
  assert.ok(source, 'applyAnswersLineHeight не найдена в sessions.html');
  const calls = [];
  const ctx = {
    CONFIG: { answersLineHeight: 1.2 },
    answersPanel: { style: { setProperty: (key, value) => calls.push([key, value]) } },
  };
  vm.createContext(ctx);
  vm.runInContext(`${source[0]}\napplyAnswersLineHeight();`, ctx);
  assert.deepStrictEqual(calls, [['--ans-line-height', '1.2']]);
});

test('ставится и с загрузки, и на config-changed', () => {
  const calls = SESSIONS_HTML.match(/^\s*applyAnswersLineHeight\(\);$/gm) || [];
  const themes = SESSIONS_HTML.match(/^\s*applyTheme\(\);$/gm) || [];
  assert.strictEqual(calls.length, themes.length);
});

test('переменную читают вопрос с вариантами, текст хода и комментарии — и никто их не перебивает', () => {
  const rules = [...SESSIONS_HTML.matchAll(/^ *(#answers [^{}\n]*)\{([^}\n]*line-height[^}\n]*)\}/gm)]
    .map(([, selector, body]) => [selector.trim(), body.trim()]);
  assert.deepStrictEqual(rules, [
    ['#answers .ans-q, #answers .ans-msg, #answers .ans-anns', 'line-height: var(--ans-line-height);'],
    // Значки правки и удаления комментария интервала не берут.
    ['#answers .ans-edit, #answers .ans-del',
      'padding: 0 4px; font: inherit; line-height: 1; cursor: pointer; color: var(--fg-dim); background: none; border: 0;'],
  ]);
});
