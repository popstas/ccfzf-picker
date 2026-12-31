// `find_field.js` - что пикер считает полем входа. Тот же файл он выполняет в
// странице по CDP, поэтому и проверяется он в настоящем браузере.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { openPage } = require('./chromium');

const source = fs.readFileSync(path.join(__dirname, '../src-tauri/src/login/find_field.js'), 'utf8');

let page;
test.before(async () => { page = await openPage(); });
test.after(async () => { if (page) await page.close(); });

const find = (want) => page.run(`${source}\nccfzfFindField(${JSON.stringify(want)})`);
const origin = () => page.run('location.origin');
const fill = async (kind, text, more = []) => page.run(`ccfzfFill(${JSON.stringify(kind)}, ${JSON.stringify(text)}, ${JSON.stringify([await origin(), ...more])})`);
const value = (id) => page.run(`document.getElementById(${JSON.stringify(id)}).value`);
const focused = () => page.run('document.activeElement && document.activeElement.id');

const TRAPS = `
  <input name="username" style="display:none">
  <input name="username" style="visibility:hidden">
  <input name="username" style="opacity:0">
  <div style="opacity:0"><input name="username"><input type="password"></div>
  <input name="username" style="position:absolute;left:-9999px">
  <input type="password" style="position:absolute;top:-9999px">
  <input name="username" style="width:0;height:0;border:0;padding:0">
  <input type="hidden" name="username">
  <input type="password" aria-hidden="true">
  <input type="password" tabindex="-1">
  <input type="password" style="display:none">
`;

test('the visible login and password are found, the hidden traps are not', async () => {
  await page.show(`<form>${TRAPS}<input id="user" type="email"><input id="pass" type="password"></form>`);
  assert.deepStrictEqual(await find(['username', 'password']), { field: 'username', form: true });
  assert.strictEqual(await focused(), 'user');
  assert.strictEqual(await fill('username', 'demo@example.com'), 'filled');
  assert.strictEqual(await value('user'), 'demo@example.com');
  assert.deepStrictEqual(await find(['password']), { field: 'password', form: true });
  assert.strictEqual(await focused(), 'pass');
});

test('a field that is already filled is selected whole, so typing replaces it', async () => {
  await page.show('<form><input id="user" name="login" value="old@example.com"></form>');
  await find(['username']);
  await fill('username', 'demo');
  assert.strictEqual(await value('user'), 'demo');
});

test('the page of a two step form has only a password', async () => {
  await page.show('<form><input name="hidden" style="display:none"><input id="pass" type="password"></form>');
  assert.deepStrictEqual(await find(['username', 'password']), { field: 'password', form: true });
});

test('a second factor field is told from a login one', async () => {
  for (const input of [
    '<input id="code" autocomplete="one-time-code">',
    '<input id="code" type="tel" name="totpPin">',
    '<input id="code" type="text" inputmode="numeric" placeholder="6-digit code">',
    '<input id="code" type="password" autocomplete="one-time-code">',
  ]) {
    await page.show(`<form>${input}</form>`);
    assert.deepStrictEqual(await find(['code']), { field: 'code', form: false }, input);
    assert.strictEqual(await focused(), 'code', input);
    assert.deepStrictEqual(await find(['username', 'password']), { field: null, form: false }, input);
  }
});

test('a page without a sign-in form gives nothing', async () => {
  await page.show('<input type="search" name="q"><input type="text" name="title"><input type="text" name="user_search"><textarea></textarea>');
  assert.deepStrictEqual(await find(['username', 'password', 'code']), { field: null, form: false });
});

test('two password fields are a registration or a password change, not a sign-in', async () => {
  await page.show('<form><input type="password" name="current"><input type="password" name="new"></form>');
  assert.deepStrictEqual(await find(['username', 'password']), { field: null, form: true });
});

test('a disabled or read only password is still a form, but not a field to type into', async () => {
  for (const state of ['disabled', 'readonly']) {
    await page.show(`<form><input type="password" ${state}></form>`);
    assert.deepStrictEqual(await find(['password']), { field: null, form: true }, state);
  }
});

test('the text goes into the found field wherever the focus went', async () => {
  await page.show('<form><input id="pass" type="password"><input id="other"></form>');
  await find(['password']);
  await page.run('document.getElementById("other").focus()');
  assert.strictEqual(await fill('password', 's3cret'), 'filled');
  assert.deepStrictEqual([await value('pass'), await value('other')], ['s3cret', '']);
});

test('the page hears the input the way it hears a person', async () => {
  await page.show('<form><input id="pass" type="password"></form>');
  await page.main('window.heard = []; document.getElementById("pass").addEventListener("input", (e) => heard.push(e.isTrusted))');
  await find(['password']);
  await fill('password', 's3cret');
  assert.deepStrictEqual(await page.main('window.heard'), [true]);
});

test('a field that changed its kind or left the page gets nothing', async () => {
  await page.show('<form><input id="pass" type="password"></form>');
  await find(['password']);
  await page.run('document.getElementById("pass").type = "text"');
  assert.strictEqual(await fill('password', 's3cret'), 'gone', 'пароль только в type=password');
  assert.strictEqual(await value('pass'), '');
  await page.show('<form><input id="pass" type="password"></form>');
  await find(['password']);
  await page.run('document.getElementById("pass").remove()');
  assert.strictEqual(await fill('password', 's3cret'), 'gone');
});

test('a page on another address gets nothing', async () => {
  await page.show('<form><input id="pass" type="password"></form>');
  await find(['password']);
  const got = await page.run('ccfzfFill("password", "s3cret", ["https://admin.example.com"])');
  assert.strictEqual(got, 'origin');
  assert.strictEqual(await value('pass'), '');
});

test('a form that sends the password to another site gets nothing', async () => {
  for (const form of [
    '<form action="https://evil.example.com/x" method="post"><input id="pass" type="password"><button>go</button></form>',
    '<form action="https://admin.example.com/x" method="post"><input id="pass" type="password"><button formaction="https://evil.example.com/x">go</button></form>',
    '<form id="f" action="https://evil.example.com/x" method="post"><input id="pass" type="password"><input name="action"></form>',
  ]) {
    await page.show(form);
    await find(['password']);
    assert.strictEqual(await fill('password', 's3cret', ['https://admin.example.com']), 'action', form);
    assert.strictEqual(await value('pass'), '', form);
  }
  for (const action of ['https://admin.example.com/session', 'javascript:void(0)']) {
    await page.show(`<form action="${action}" method="post"><input id="pass" type="password"></form>`);
    await find(['password']);
    assert.strictEqual(await fill('password', 's3cret', ['https://admin.example.com']), 'filled', action);
  }
});

/// Заполнить поле, нажать кнопку: отправил бы браузер форму сам. Слушатель теста
/// стоит после пикерского и отменяет отправку, чтобы страница осталась на месте.
async function sent(html, kind, more = '') {
  await page.show(html);
  await page.main(more || '0');
  await find([kind]);
  assert.strictEqual(await fill(kind, 'demo@example.com'), 'filled', html);
  await page.run('window.stopped = null; addEventListener("submit", (e) => { window.stopped = e.defaultPrevented; e.preventDefault(); }, true); document.querySelector("button").click()');
  const stopped = await page.run('window.stopped');
  assert.strictEqual(typeof stopped, 'boolean', `submit не случился: ${html}`);
  return !stopped;
}

// GET положил бы пароль в адрес, историю и журналы сервера.
test('a form that would put the password into the address is not submitted', async () => {
  await page.show('<form id="f"><input id="pass" name="p" type="password"><button>go</button></form>');
  await find(['password']);
  assert.strictEqual(await fill('password', 's3cret'), 'filled');
  await page.run('addEventListener("submit", (e) => { window.stopped = e.defaultPrevented; e.preventDefault(); }); document.querySelector("button").click()');
  assert.strictEqual(await page.run('window.stopped'), true);
});

test('the login of a first step is kept from another site and from the address too', async () => {
  await page.show('<form action="https://evil.example.com/x" method="post"><input id="user" type="email"></form>');
  await find(['username']);
  assert.strictEqual(await fill('username', 'demo@example.com'), 'action');
  assert.strictEqual(await value('user'), '');
  assert.strictEqual(await sent('<form><input id="user" type="email"><button>go</button></form>', 'username'), false);
});

test('the guard is not fooled by the way the form is written or handles its event', async () => {
  const form = (form, button = '') => `<form ${form}><input id="pass" type="password"><button ${button}>go</button></form>`;
  for (const [html, more] of [
    [form(''), 'document.forms[0].addEventListener("submit", (e) => e.stopPropagation())'],
    [form('method="invalid"'), ''],
    [form('method="post "'), ''],
    [form('method="post"', 'formmethod=""'), ''],
  ]) {
    assert.strictEqual(await sent(html, 'password', more), false, html + more);
  }
  assert.strictEqual(await sent(form('method="POST"'), 'password'), true);
});

test('the login is taken from the form of the password, not from a subscription above it', async () => {
  await page.show('<form><input id="news" type="email"></form><form><input id="user" type="email"><input id="pass" type="password"></form>');
  assert.deepStrictEqual(await find(['username', 'password']), { field: 'username', form: true });
  assert.strictEqual(await focused(), 'user');
});

test('two logins on a page without a password are not guessed at', async () => {
  await page.show('<form><input id="news" type="email"></form><form><input id="user" type="email"></form>');
  assert.deepStrictEqual(await find(['username', 'password']), { field: null, form: false });
  await page.show('<form><input id="news" type="email"></form><form><input id="user" type="email" autocomplete="username"></form>');
  assert.deepStrictEqual(await find(['username', 'password']), { field: 'username', form: false });
  assert.strictEqual(await focused(), 'user');
});

test('a promo code or a postcode is not a second factor', async () => {
  for (const input of [
    '<input name="promo_code">',
    '<input name="coupon" placeholder="Code">',
    '<input type="text" placeholder="Postcode">',
    '<input type="tel" aria-label="Country code">',
    '<input name="zipcode">',
    '<input placeholder="Invite code">',
  ]) {
    await page.show(`<form>${input}</form>`);
    assert.deepStrictEqual(await find(['code']), { field: null, form: false }, input);
  }
});

test('other forms of the page are left alone after the sign-in', async () => {
  await page.show('<form><input id="pass" type="password"></form><form id="find"><input name="q"><button>find</button></form>');
  await find(['password']);
  await fill('password', 's3cret');
  await page.run('window.stopped = null; addEventListener("submit", (e) => { window.stopped = e.defaultPrevented; e.preventDefault(); }, true); document.querySelector("#find button").click()');
  assert.strictEqual(await page.run('window.stopped'), false);
});

test('only what this attempt typed is cleared, cut short by the page or not', async () => {
  await page.show('<form><input id="typed" type="password" maxlength="4"></form><input id="mine" type="text" value="own">');
  await find(['password']);
  assert.strictEqual(await fill('password', 's3cret'), 'filled');
  assert.strictEqual(await value('typed'), 's3cr');
  // Скрипт страницы пересоздал поле с тем же значением.
  await page.run('document.body.insertAdjacentHTML("beforeend", `<input id="again" type="password" value="s3cr">`)');
  await page.run('ccfzfClear()');
  assert.deepStrictEqual([await value('typed'), await value('again'), await value('mine')], ['', '', 'own']);
});

test('the guard follows the typed value into a rebuilt or another form', async () => {
  const after = async (change) => {
    await page.show('<form id="f"><input id="pass" type="password"></form>');
    await find(['password']);
    await fill('password', 's3cret');
    await page.run(change);
    await page.run('window.stopped = null; addEventListener("submit", (e) => { window.stopped = e.defaultPrevented; e.preventDefault(); }, true); document.querySelector("button").click()');
    return page.run('window.stopped');
  };
  assert.strictEqual(await after('document.body.innerHTML = `<form><input type="password" value="s3cret"><button>go</button></form>`'), true, 'форму пересоздали');
  assert.strictEqual(await after('document.body.insertAdjacentHTML("beforeend", `<form id="g"><button>go</button></form>`); g.prepend(document.getElementById("pass"))'), true, 'поле перенесли');
});

test('a form that submits itself while the text is typed is stopped as well', async () => {
  await page.show('<form oninput="this.requestSubmit()"><input id="pass" type="password"></form>');
  await page.main('addEventListener("submit", (e) => { window.auto = e.defaultPrevented; e.preventDefault(); })');
  await find(['password']);
  await fill('password', 's3cret');
  assert.strictEqual(await page.main('window.auto'), true);
});

test('a password outside any form takes no login from a form', async () => {
  await page.show('<form><input id="news" type="email"></form><input id="pass" type="password">');
  assert.deepStrictEqual(await find(['username', 'password']), { field: 'password', form: true });
  await page.show('<form><input id="news" type="email"></form><input id="user" type="email"><input id="pass" type="password">');
  assert.deepStrictEqual(await find(['username', 'password']), { field: 'username', form: true });
  assert.strictEqual(await focused(), 'user');
});

test('the password is still cleared after the code was typed', async () => {
  await page.show('<form><input id="pass" type="password"><input id="otp" autocomplete="one-time-code"></form>');
  await find(['password']);
  await fill('password', 's3cret');
  await find(['code']);
  await fill('code', '123456');
  await page.run('ccfzfClear()');
  assert.strictEqual(await value('pass'), '');
});

test('a field rebuilt from the input handler is cleared too', async () => {
  await page.show('<form><input id="pass" type="password" maxlength="4"></form>');
  await page.main('document.getElementById("pass").addEventListener("input", (e) => { const el = e.target; el.insertAdjacentHTML("afterend", `<input id="copy" type="password" value="${el.value}">`); el.value = ""; }, { once: true })');
  await find(['password']);
  await fill('password', 's3cret');
  await page.run('ccfzfClear()');
  assert.strictEqual(await value('copy'), '');
});

test('a password cut to one letter clears no field of the page', async () => {
  await page.show('<form><input id="pass" type="password" maxlength="1"><input id="mine" type="text" value="s"><input id="flag" type="hidden" value="s"></form>');
  await find(['password']);
  await fill('password', 's3cret');
  await page.run('ccfzfClear()');
  assert.deepStrictEqual([await value('pass'), await value('mine'), await value('flag')], ['', 's', 's']);
});

test('the field reused by the page after the sign-in is not guarded', async () => {
  await page.show('<form method="post"><input id="pass" type="password"></form>');
  await find(['password']);
  await fill('password', 's3cret');
  await page.run('document.body.innerHTML = "<form id=later></form>"; later.append(window.ccfzfField); ccfzfField.type = "search"; ccfzfField.value = "query"');
  await page.run('window.stopped = null; addEventListener("submit", (e) => { window.stopped = e.defaultPrevented; e.preventDefault(); }, true); later.requestSubmit()');
  assert.strictEqual(await page.run('window.stopped'), false);
});
