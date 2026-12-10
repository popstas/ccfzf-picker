'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('Alt+стрелки разбираются раньше простых и перехватываются только в широком режиме', () => {
  const page = read('sessions.html');
  const branch = page.indexOf('const resize = e.altKey');
  const plain = page.indexOf("if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }");
  assert.ok(branch > 0 && branch < plain, 'ветка Alt обязана стоять выше ветки простых стрелок');
  assert.match(page.slice(branch, plain),
    /if \(resize\) \{\s*if \(fullscreen\) \{\s*e\.preventDefault\(\);[\s\S]*'resize_picker'[\s\S]*\}\s*return;/,
    'preventDefault и команда — только в широком режиме, return — всегда');
});

test('о новом размере узнаёт окно настроек, а пикер конфиг не перечитывает', () => {
  assert.match(read('src-tauri/src/main.rs'), /emit\("config-changed", "pickerSize"\)/);
  assert.match(read('sessions.html'), /payload === 'pickerSize'\) return;/);
  assert.match(read('settings.html'), /payload !== 'pickerSize'\) return;/);
});
