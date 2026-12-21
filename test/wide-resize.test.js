'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('Alt+стрелки разбираются раньше простых и перехватываются в широком режиме и в режиме ответов', () => {
  const page = read('sessions.html');
  const branch = page.indexOf('const resize = window.ActionHotkey.resizeOfEvent(e)');
  const plain = page.indexOf("if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }");
  assert.ok(branch > 0 && branch < plain, 'ветка Alt обязана стоять выше ветки простых стрелок');
  assert.match(page.slice(branch, plain),
    /if \(resize\) \{\s*if \(fullscreen \|\| answersFrame\) \{\s*e\.preventDefault\(\);[\s\S]*'resize_picker'[\s\S]*\}\s*return;/,
    'preventDefault и команда — в широком режиме и в режиме ответов, return — всегда');
});

test('шаг размера — только у Alt+стрелки без прочих модификаторов', () => {
  const { resizeOfEvent } = require('../frontend-src/action-hotkey.js');
  const ev = (key, mods = {}) => ({ key, altKey: true, ...mods });
  assert.deepStrictEqual(resizeOfEvent(ev('ArrowRight')), [1, 0]);
  assert.deepStrictEqual(resizeOfEvent(ev('ArrowLeft')), [-1, 0]);
  assert.deepStrictEqual(resizeOfEvent(ev('ArrowUp')), [0, 1]);
  assert.deepStrictEqual(resizeOfEvent(ev('ArrowDown')), [0, -1]);
  assert.deepStrictEqual(resizeOfEvent(ev('ArrowDown', { repeat: true })), [0, -1], 'автоповтор — тоже шаг');
  assert.strictEqual(resizeOfEvent({ key: 'ArrowRight' }), null, 'без Alt — простая стрелка');
  for (const mod of ['ctrlKey', 'metaKey', 'shiftKey']) {
    assert.strictEqual(resizeOfEvent(ev('ArrowRight', { [mod]: true })), null, mod);
  }
  assert.strictEqual(resizeOfEvent(ev('KeyQ')), null);
});

test('вход в режим ответов и выход из него просят у Rust раму, и только на смене', () => {
  const vm = require('node:vm');
  const src = read('sessions.html').match(/\n {2}function onSearchInput\([\s\S]*?\n {2}\}\n/);
  assert.ok(src, 'onSearchInput не найдена в sessions.html');
  const calls = [];
  const ctx = {
    fullscreen: false, answersFrame: false, askOpen: false, active: 3, selectionReset: false, mode: 'sessions', error: '',
    shownModeAndQuery: () => ({ mode: ctx.mode }),
    invoke: (cmd, args) => { calls.push([cmd, JSON.parse(JSON.stringify(args))]); return Promise.resolve(); },
    regroup: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(src[0], ctx);
  ctx.onSearchInput();
  assert.strictEqual(calls.length, 0, 'без смены режима просьбы нет');
  ctx.mode = 'answers';
  ctx.onSearchInput();
  ctx.onSearchInput();
  assert.deepStrictEqual(calls, [['set_picker_size', { fullscreen: false, answers: true, ask: false }]]);
  ctx.mode = 'sessions';
  ctx.onSearchInput();
  assert.deepStrictEqual(calls[1], ['set_picker_size', { fullscreen: false, answers: false, ask: false }]);
});

test('о новом размере узнаёт окно настроек, а пикер конфиг не перечитывает', () => {
  assert.match(read('src-tauri/src/main.rs'), /emit\("config-changed", "pickerSize"\)/);
  assert.match(read('sessions.html'), /payload === 'pickerSize'\) return;/);
  assert.match(read('settings.html'), /payload !== 'pickerSize'\) return;/);
});
