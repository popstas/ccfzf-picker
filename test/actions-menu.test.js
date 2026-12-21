// Меню ^K длиннее окна: прокручивается, и выбранный клавишами пункт виден.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

const rule = (selector) => SESSIONS_HTML.match(new RegExp(`\\n {8}${selector} \\{[^}]*\\}`))[0];

test('меню не выше окна, а список пунктов прокручивается', () => {
  assert.match(rule('#actions-menu'), /max-height: 100%/);
  assert.match(rule('#actions-menu'), /flex-direction: column/);
  assert.match(rule('#actions-list'), /min-height: 0; overflow-y: auto/);
});

test('ход клавишами подводит прокрутку к выбранному пункту', () => {
  const scrolled = [];
  const nodes = [0, 1, 2].map(i => ({
    classList: { toggle: () => {} },
    scrollIntoView: (opts) => scrolled.push([i, opts.block]),
  }));
  const source = SESSIONS_HTML.match(/\n {2}function paintMenu\([\s\S]*?\n {2}\}\n/)[0];
  const ctx = { actionsList: { querySelectorAll: () => nodes }, menuActive: 2 };
  vm.createContext(ctx);
  vm.runInContext(`${source}\npaintMenu();`, ctx);
  assert.deepStrictEqual(scrolled, [[2, 'nearest']]);
});
