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
const still = (kind) => page.run(`ccfzfStillThere(${JSON.stringify(kind)})`);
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
  assert.strictEqual(await still('username'), true);
  assert.deepStrictEqual(await find(['password']), { field: 'password', form: true });
  assert.strictEqual(await focused(), 'pass');
});

test('a field that is already filled is selected whole, so typing replaces it', async () => {
  await page.show('<form><input id="user" name="login" value="old@example.com"></form>');
  await find(['username']);
  await page.call('Input.insertText', { text: 'demo' });
  assert.strictEqual(await page.run('document.getElementById("user").value'), 'demo');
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

test('the focus that moved away is noticed before typing', async () => {
  await page.show('<form><input id="pass" type="password"><input id="other"></form>');
  await find(['password']);
  await page.run('document.getElementById("other").focus()');
  assert.strictEqual(await still('password'), false);
  await find(['password']);
  await page.run('document.getElementById("pass").type = "text"');
  assert.strictEqual(await still('password'), false, 'пароль только в type=password');
});
