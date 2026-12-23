// Кнопка pin в статуслайне и её общий код с `^G`.
//
// Входов два — клавиша и кнопка, — а работа одна: следующая позиция, просьба
// к Rust (`set_pin`), запись в ui.json и перекраска. Вторая копия разъехалась
// бы с первой молча: одна дорога перестала бы снимать подложку или помнить
// `always`. Код берётся из sessions.html и исполняется в vm — тем же приёмом,
// что в wide-button.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

/** Прогнать настоящую cyclePin из названной позиции. */
function cycle(from) {
  const calls = [];
  const ctx = {
    pin: from,
    window: { UiState: require('../frontend-src/ui-state') },
    invoke: (cmd, args) => { calls.push([cmd, args]); return Promise.resolve(); },
    saveUi: () => { calls.push(['saveUi']); },
    paintToggles: () => { calls.push(['paintToggles']); },
    error: '',
  };
  vm.createContext(ctx);
  vm.runInContext(`${sourceOf('sendPin')}\n${sourceOf('cyclePin')}\ncyclePin();`, ctx,
    { filename: 'sessions.html' });
  return { calls, pin: ctx.pin, names: calls.map(c => c[0]) };
}

test('кнопка крутит pin по кругу off → once → always → off', () => {
  assert.strictEqual(cycle('off').pin, 'once');
  assert.strictEqual(cycle('once').pin, 'always');
  assert.strictEqual(cycle('always').pin, 'off');
});

test('новая позиция уходит в Rust, в ui.json и на кнопку', () => {
  const { calls, names } = cycle('once');
  const ask = calls.find(c => c[0] === 'set_pin');
  assert.ok(ask, 'set_pin не позван');
  assert.strictEqual(ask[1].mode, 'always');
  assert.ok(names.includes('saveUi'), 'saveUi не позван — always не переживёт перезапуск');
  assert.ok(names.includes('paintToggles'), 'кнопка не перекрашена');
});

test('кнопка стоит сразу справа от кнопки широкого режима', () => {
  const wide = SESSIONS_HTML.indexOf('<span id="wide-button"');
  const pinAt = SESSIONS_HTML.indexOf('<span id="pin-button"');
  assert.ok(wide > 0 && pinAt > 0, 'кнопки не найдены');
  const between = SESSIONS_HTML.slice(wide, pinAt);
  assert.strictEqual((between.match(/<span id="/g) || []).length, 1,
    'между wide-button и pin-button стоит другая кнопка');
});

test('^G и клик зовут одну и ту же cyclePin', () => {
  assert.match(SESSIONS_HTML, /plainCtrl && e\.code === 'KeyG'\) \{\s*e\.preventDefault\(\);\s*cyclePin\(\);/,
    '^G не зовёт cyclePin или не гасит событие (webview увёл бы его в поиск)');
  assert.match(SESSIONS_HTML, /pinButton\.addEventListener\('click'[\s\S]{0,200}?cyclePin\(\)/,
    'клик по кнопке не зовёт cyclePin');
});

test('кнопка называет позицию и клавишу и подсвечена при включённом pin', () => {
  const paint = sourceOf('paintToggles');
  for (const title of ['Pin: off (Ctrl+G)', 'Pin until closed (Ctrl+G)', 'Pin always (Ctrl+G)']) {
    assert.ok(SESSIONS_HTML.includes(`'${title}'`), `нет подписи ${title}`);
  }
  assert.match(paint, /pinButton\.classList\.toggle\('on', pin !== 'off'\)/);
  assert.match(paint, /pinButton\.classList\.toggle\('always', pin === 'always'\)/);
});

/** Обработчик события страницы — тело `listen('<name>', ...)` до следующего `await listen(`. */
function listener(name) {
  const at = SESSIONS_HTML.indexOf(`await listen('${name}'`);
  assert.ok(at > 0, `listen('${name}') не найден`);
  const end = SESSIONS_HTML.indexOf('await listen(', at + 10);
  return SESSIONS_HTML.slice(at, end > 0 ? end : undefined);
}

test('once снимает Rust и называет позицию событием pin-changed', () => {
  // Окно погасло одно из трёх — once ещё жив, поэтому по picker-hidden
  // страница позицию не трогает.
  assert.doesNotMatch(listener('picker-hidden'), /\bpin = /);
  assert.match(SESSIONS_HTML, /await listen\('pin-changed', \(event\) => onPinChanged\(event\.payload\)\);/);
});

test('загрузка страницы отдаёт позицию из ui.json в Rust', () => {
  // Rust после старта в off; `always` из файла он узнаёт только отсюда.
  // Безусловно: после перезагрузки страницы Rust мог остаться в once.
  const start = SESSIONS_HTML.slice(SESSIONS_HTML.indexOf('async function start()'));
  const load = start.slice(start.indexOf("const ui = window.UiState.normalizeUiState(await invoke('load_ui')"));
  const head = load.slice(0, load.indexOf('} catch'));
  assert.match(head, /pin = ui\.pin;/);
  assert.match(head, /sendPin\(\);/);
});

test('ui-changed не трогает pin: окно настроек им не распоряжается', () => {
  // Перечитай страница pin из файла — живой once затёрся бы в off, а Rust
  // остался бы в once: кнопка соврала бы.
  assert.match(SESSIONS_HTML, /await listen\('ui-changed', reloadUi\);/);
  const reload = SESSIONS_HTML.match(/\n {2}async function reloadUi\([\s\S]*?\n {2}\}\n/);
  assert.ok(reload, 'reloadUi не найдена');
  assert.doesNotMatch(reload[0], /\bpin = /);
});
