// Настройки `answersLineHeight` и `answersParagraphSpacing` на странице:
// переменные на #answers и правила, которые читают оба кадра — review и choices.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

test('значения из конфига ставятся переменными на панель ответов', () => {
  const source = SESSIONS_HTML.match(/\n {2}function applyAnswersSpacing\(\)[\s\S]*?\n {2}\}\n/);
  assert.ok(source, 'applyAnswersSpacing не найдена в sessions.html');
  const calls = [];
  const ctx = {
    CONFIG: { answersLineHeight: 1.2, answersParagraphSpacing: 0.5 },
    answersPanel: { style: { setProperty: (key, value) => calls.push([key, value]) } },
  };
  vm.createContext(ctx);
  vm.runInContext(`${source[0]}\napplyAnswersSpacing();`, ctx);
  assert.deepStrictEqual(calls, [['--ans-line-height', '1.2'], ['--ans-par-space', '0.5em']]);
});

test('ставится и с загрузки, и на config-changed', () => {
  const calls = SESSIONS_HTML.match(/^\s*applyAnswersSpacing\(\);$/gm) || [];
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

test('отступ абзацев берут абзац, блок кода и таблица, заголовок — двойной сверху', () => {
  const margin = selector => {
    const found = SESSIONS_HTML.split('\n').filter(l => l.trim().startsWith(`${selector} {`));
    assert.strictEqual(found.length, 1, selector);
    return found[0].match(/margin: ([^;]+);/)[1];
  };
  for (const block of ['p', 'pre', '.md-table']) {
    assert.strictEqual(margin(`#answers .ans-msg ${block}`), 'var(--ans-par-space) 0', block);
  }
  assert.strictEqual(margin('#answers .ans-msg .md-h'), 'calc(2 * var(--ans-par-space)) 0 4px');
  // Списки настройка не трогает.
  assert.strictEqual(margin('#answers .ans-msg .md-li'), '2px 0');
});
