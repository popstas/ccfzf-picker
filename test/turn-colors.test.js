// Цвета статуса задачи по ответственному: frontend-src/turn-colors.js и палитра.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { COLORS, colorOf, turnClass } = require('../frontend-src/turn-colors.js');

const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const THEME_CSS = read('frontend-src/theme.css');

test('цвет из ответа ccfzf, без него - умолчание по ходу', () => {
  assert.strictEqual(turnClass('agent'), 'turn-c-project');
  assert.strictEqual(turnClass('agent', 'red'), 'turn-c-red');
  assert.strictEqual(turnClass('you', 'pink'), 'turn-c-amber', 'чужое слово - не класс');
  assert.strictEqual(turnClass('moon'), 'turn-c-grey');
  assert.strictEqual(turnClass('done'), 'turn-c-green');
  assert.strictEqual(turnClass('constructor'), 'turn-c-grey');
  assert.strictEqual(colorOf(undefined, null), 'grey');
  assert.deepStrictEqual(['you', 'agent', 'other', 'nobody', 'unclear'].map(t => colorOf(t)),
    ['amber', 'project', 'purple', 'cyan', 'grey']);
});

test('у каждого цвета есть правило палитры, --purple есть в обеих темах', () => {
  assert.deepStrictEqual(COLORS, ['project', 'grey', 'amber', 'orange', 'red', 'crimson', 'green', 'cyan', 'blue', 'purple']);
  const vars = ['--fg-soft', '--idle', '--warn', '--review', '--danger', '--crimson', '--ok', '--shell', '--link', '--purple'];
  COLORS.forEach((color, i) => assert.ok(THEME_CSS.includes(`.turn-c-${color} { --turn: var(${vars[i]}); }`), color));
  assert.strictEqual(THEME_CSS.match(/--purple: #a371f7;/g)?.length, 1);
  assert.strictEqual(THEME_CSS.match(/--purple: #8250df;/g)?.length, 2);
  // Малиновый один на обе темы — поэтому на `html`, как `--deploy`.
  assert.match(THEME_CSS, /html \{[^}]*--crimson: #d6266b;/);
});

test('страницы и сборка подключают модуль до тех, кто его берёт', () => {
  const sessions = read('sessions.html');
  const at = sessions.indexOf('<script src="turn-colors.js">');
  assert.ok(at > 0 && at < sessions.indexOf('<script src="session-glyph.js">') && at < sessions.indexOf('<script src="task-status.js">'));
  assert.match(read('settings.html'), /<script src="turn-colors\.js">/);
  assert.match(read('scripts/prepare-frontend.js'), /'frontend-src\/turn-colors\.js'/);
});
