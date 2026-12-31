// Окно запроса на вход (`login.html`) в настоящем браузере с подставным мостом Tauri.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { openPage } = require('./chromium');

const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

let page;
test.before(async () => { page = await openPage(); });
test.after(async () => { if (page) await page.close(); });

const VIEW = { request: 'r1', title: 'Demo admin', origin: 'https://admin.example.com', who: 'demo-session', reason: 'check <b>prices</b>', locked: false };

// Страница в том виде, в каком её отдаёт Tauri; `refusals` - ответы login_sign_in по очереди.
async function open(view = VIEW, refusals = []) {
  const bridge = `<script>
    window.calls = [];
    const refusals = ${JSON.stringify(refusals)};
    window.__TAURI__ = { core: { invoke: (cmd, args) => {
      window.calls.push(args === undefined ? [cmd] : [cmd, args]);
      if (cmd === 'login_view') return Promise.resolve(${JSON.stringify(view).replace(/</g, '\\u003c')});
      if (cmd === 'login_sign_in') return refusals.length ? Promise.reject(refusals.shift()) : new Promise(() => {});
      return Promise.resolve(null);
    } } };
  </script>`;
  const html = read('login.html')
    .replace('<link rel="stylesheet" href="theme.css">', () => `<style>${read('frontend-src/theme.css')}</style>`)
    .replace('<head>', () => `<head>${bridge}`);
  await page.show('<p></p>');
  await page.show(html);
  await page.run('new Promise((done) => setTimeout(done, 50))');
}

const text = (id) => page.run(`document.getElementById(${JSON.stringify(id)}).textContent`);
const visible = (id) => page.run(`document.getElementById(${JSON.stringify(id)}).checkVisibility()`);
const focused = () => page.run('document.activeElement.id');
// Вызовы моста живут в мире самой страницы, не в изолированном.
const calls = async () => (await page.main('window.calls')).filter(([cmd]) => cmd !== 'feature_used' && cmd !== 'login_view');
const click = (id) => page.run(`document.getElementById(${JSON.stringify(id)}).click()`);
const press = async (key) => {
  const code = { Escape: 27, Enter: 13 }[key];
  const event = { key, code: key, windowsVirtualKeyCode: code };
  await page.call('Input.dispatchKeyEvent', { type: 'keyDown', ...event, ...(key === 'Enter' && { text: '\r' }) });
  await page.call('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
};

test('the request is shown as plain text and Deny has the focus', async () => {
  await open();
  assert.strictEqual(await text('title'), 'Demo admin');
  assert.strictEqual(await text('origin'), 'https://admin.example.com');
  assert.strictEqual(await text('who'), 'demo-session');
  assert.strictEqual(await text('reason'), 'check <b>prices</b>');
  assert.strictEqual(await page.run('document.querySelectorAll("b").length'), 0);
  assert.match(await page.run('document.body.innerText'), /written by the agent/);
  assert.strictEqual(await focused(), 'deny');
  assert.strictEqual(await visible('locked'), false);
});

test('Sign in asks once, without a password while the vault is open', async () => {
  await open();
  await click('signin');
  await click('signin');
  assert.deepStrictEqual(await calls(), [['login_sign_in', { request: 'r1', password: null }]]);
});

test('a closed vault asks for the master password, and a wrong one can be retyped', async () => {
  await open({ ...VIEW, locked: true }, ['wrong master password']);
  assert.strictEqual(await visible('locked'), true);
  assert.strictEqual(await focused(), 'deny', 'фокус при открытии всегда на Deny');
  await page.run('document.getElementById("password").focus()');
  await page.call('Input.insertText', { text: 'first try' });
  await press('Enter');
  await page.run('new Promise((done) => setTimeout(done, 50))');
  assert.strictEqual(await text('error'), 'wrong master password');
  assert.strictEqual(await page.run('document.getElementById("password").value'), '');
  assert.strictEqual(await focused(), 'password');
  await page.call('Input.insertText', { text: 'second try' });
  await click('signin');
  assert.deepStrictEqual(await calls(), [
    ['login_sign_in', { request: 'r1', password: 'first try' }],
    ['login_sign_in', { request: 'r1', password: 'second try' }],
  ]);
});

// Сохранённый ключ оказался негоден: поле появляется в том же окне, запрос жив.
test('a refusal shows the hidden password field, and the next Sign in sends it', async () => {
  await open(VIEW, ['enter the master password']);
  await click('signin');
  await page.run('new Promise((done) => setTimeout(done, 50))');
  assert.strictEqual(await text('error'), 'enter the master password');
  assert.strictEqual(await visible('locked'), true);
  assert.strictEqual(await focused(), 'password');
  await page.call('Input.insertText', { text: 'typed now' });
  await press('Enter');
  assert.deepStrictEqual(await calls(), [
    ['login_sign_in', { request: 'r1', password: null }],
    ['login_sign_in', { request: 'r1', password: 'typed now' }],
  ]);
});

test('Esc and the Deny button refuse', async () => {
  await open();
  await press('Escape');
  assert.deepStrictEqual(await calls(), [['login_deny', { request: 'r1' }]]);
  await open();
  await press('Enter');
  assert.deepStrictEqual(await calls(), [['login_deny', { request: 'r1' }]], 'Enter при открытии попадает в Deny');
});

test('a long request is not cut off in the window', async () => {
  await page.call('Emulation.setDeviceMetricsOverride', { width: 540, height: 380, deviceScaleFactor: 1, mobile: false });
  await open({
    ...VIEW,
    title: 'T'.repeat(80),
    origin: `https://${'o'.repeat(90)}.example.com:8443`,
    who: 'w'.repeat(90),
    reason: 'r'.repeat(200),
    locked: true,
  });
  const clipped = await page.run(`[...document.querySelectorAll('h1, #origin, dd, button')]
    .filter((el) => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > innerWidth).map((el) => el.id || el.tagName)`);
  assert.deepStrictEqual(clipped, []);
  const bottom = await page.run('document.getElementById("signin").getBoundingClientRect().bottom <= innerHeight');
  assert.ok(bottom, 'кнопки видны без прокрутки');
  await page.call('Emulation.clearDeviceMetricsOverride');
});
