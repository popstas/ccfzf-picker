// Служба Answer для телефона: вход, проверка Origin и список команд. Сервер
// настоящий, менеджер windows11-manager и ccfzf — подставные: на живые ничего
// не уходит.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');

const { createWebServer } = require('../web/server.js');
const { createCommands } = require('../web/commands.js');

const KEY = 'test-key';
const ORIGIN = 'https://answer.example.com';
const UUID = '0f8fad5b-d9cb-469f-a165-70867728950e';

const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const close = server => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); });

/** Подставной менеджер: `reply(req, body)` отдаёт `[код, объект]` или null — молчит. */
async function fakeManager(t, reply = () => [200, { kind: 'none' }]) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body });
      const out = reply(req, body);
      if (!out) return;
      res.writeHead(out[0], { 'content-type': 'application/json' });
      res.end(JSON.stringify(out[1]));
    });
  });
  const port = await listen(server);
  t.after(() => close(server));
  return { port, seen };
}

function fakeCcfzf(reply = () => ({ code: 0, stdout: '{"sessions":[]}', stderr: '' })) {
  const calls = [];
  const run = async (args, stdin) => {
    calls.push({ args, stdin });
    return reply(args, stdin);
  };
  return { run, calls };
}

async function setup(t, { managerReply, managerPort, ccfzf = fakeCcfzf(), ...options } = {}) {
  const manager = await fakeManager(t, managerReply);
  const commands = createCommands({ managerPort: managerPort ?? manager.port, runCcfzf: ccfzf.run, ...options });
  // Своя страница: `frontend/` в свежем клоне ещё не собран.
  const frontendDir = fs.mkdtempSync(path.join(os.tmpdir(), 'web-server-'));
  fs.writeFileSync(path.join(frontendDir, 'index.html'), '<html><head></head></html>');
  t.after(() => fs.rmSync(frontendDir, { recursive: true, force: true }));
  const server = createWebServer({ key: KEY, origin: ORIGIN, commands, frontendDir });
  const port = await listen(server);
  t.after(() => close(server));
  return { port, manager, ccfzf };
}

/** Запрос с путём как есть: `fetch` сам схлопнул бы `..`. */
function request(port, { method = 'GET', path: url, headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: url, headers, agent: false }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        let raw = Buffer.concat(chunks);
        if (res.headers['content-encoding'] === 'gzip') raw = zlib.gunzipSync(raw);
        resolve({ status: res.statusCode, headers: res.headers, text: raw.toString('utf8') });
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}

async function signIn(port, key = KEY) {
  const res = await request(port, { method: 'POST', path: '/answer/login', body: JSON.stringify({ key }) });
  return { res, cookie: String(res.headers['set-cookie'] || '').split(';')[0] };
}

async function invoke(port, cmd, args, headers) {
  const { cookie } = await signIn(port);
  const res = await request(port, {
    method: 'POST', path: '/answer/api/invoke',
    headers: { cookie, origin: ORIGIN, ...headers },
    body: typeof cmd === 'string' ? JSON.stringify({ cmd, args }) : cmd.raw,
  });
  return { ...res, json: res.status === 200 ? JSON.parse(res.text) : null };
}

test('без cookie страница уводит на вход, API отвечает 401, менеджер запросов не видит', async (t) => {
  const { port, manager, ccfzf } = await setup(t);
  const page = await request(port, { path: '/answer/' });
  assert.strictEqual(page.status, 302);
  assert.strictEqual(page.headers.location, '/answer/login');
  const api = await request(port, {
    method: 'POST', path: '/answer/api/invoke', headers: { origin: ORIGIN },
    body: JSON.stringify({ cmd: 'answers_frame', args: {} }),
  });
  assert.strictEqual(api.status, 401);
  const forged = await request(port, {
    method: 'POST', path: '/answer/api/invoke', headers: { origin: ORIGIN, cookie: `cw=${'0'.repeat(64)}` },
    body: JSON.stringify({ cmd: 'poll_now' }),
  });
  assert.strictEqual(forged.status, 401);
  assert.deepStrictEqual([manager.seen.length, ccfzf.calls.length], [0, 0]);
});

test('без cookie открыты только вход, манифест и иконки', async (t) => {
  const { port } = await setup(t);
  assert.strictEqual((await request(port, { path: '/answer' })).status, 308);
  assert.strictEqual((await request(port, { path: '/answer/login' })).status, 200);
  for (const file of ['manifest.webmanifest', 'icon-192.png', 'icon-512.png']) {
    assert.strictEqual((await request(port, { path: `/answer/${file}` })).status, 200, file);
  }
  assert.strictEqual((await request(port, { path: '/answer/shim.js' })).status, 302);
});

test('вход с верным ключом ставит cookie на год, с неверным — 403 без cookie', async (t) => {
  const { port } = await setup(t);
  const good = await signIn(port);
  assert.strictEqual(good.res.status, 204);
  const attrs = String(good.res.headers['set-cookie']);
  for (const attr of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', 'Max-Age=31536000']) {
    assert.ok(attrs.includes(attr), `${attr}: ${attrs}`);
  }
  assert.ok(!attrs.includes(KEY), 'в cookie не сам ключ');
  for (const bad of ['nope', '', undefined, 5]) {
    const res = await request(port, { method: 'POST', path: '/answer/login', body: JSON.stringify({ key: bad }) });
    assert.strictEqual(res.status, 403, String(bad));
    assert.strictEqual(res.headers['set-cookie'], undefined);
  }
  assert.strictEqual((await request(port, { method: 'POST', path: '/answer/login', body: 'null' })).status, 400);
});

test('страница с верной cookie ставит её заново, без входа — нет', async (t) => {
  const { port } = await setup(t);
  const { res, cookie } = await signIn(port);
  const page = await request(port, { path: '/answer/', headers: { cookie } });
  assert.deepStrictEqual(page.headers['set-cookie'], res.headers['set-cookie']);
  for (const path of ['/answer/', '/answer/login']) {
    assert.strictEqual((await request(port, { path })).headers['set-cookie'], undefined, path);
  }
});

/** Скрипт страницы входа без ключа в адресе; `cookie` несут только его собственные запросы. */
async function openLogin(port, cookie) {
  const { text } = await request(port, { path: '/answer/login' });
  const seen = { fetched: [], replaced: [], message: {} };
  let settled;
  const done = new Promise(resolve => { settled = resolve; });
  vm.runInNewContext(text.split('<script>')[1].split('</script>')[0], {
    URLSearchParams,
    location: { hash: '', pathname: '/answer/login', replace: url => seen.replaced.push(url) },
    history: { replaceState() {} },
    document: { getElementById: () => seen.message },
    fetch: async (url) => {
      seen.fetched.push(url);
      const res = await request(port, { path: new URL(url, `${ORIGIN}/answer/login`).pathname, headers: { cookie } });
      setImmediate(settled);
      // Настоящий fetch идёт за перенаправлением сам.
      return { redirected: res.status === 302, ok: res.status === 200 || res.status === 302 };
    },
  });
  // Без запроса `done` не наступит никогда — тест должен упасть, а не висеть.
  const timer = setTimeout(settled, 500);
  await done;
  clearTimeout(timer);
  return seen;
}

test('вход без ключа: с cookie уходит на страницу, без неё — текст и один запрос', async (t) => {
  const { port } = await setup(t);
  const { cookie } = await signIn(port);
  const signed = await openLogin(port, cookie);
  assert.deepStrictEqual([signed.fetched, signed.replaced], [['./'], ['./']]);
  const anon = await openLogin(port, '');
  assert.deepStrictEqual([anon.fetched, anon.replaced], [['./'], []]);
  assert.match(anon.message.textContent, /Open the sign-in link/);
});

test('чужой или пустой Origin — 403', async (t) => {
  const { port, manager } = await setup(t);
  for (const origin of ['https://evil.example.com', '', 'null']) {
    const res = await invoke(port, 'answers_frame', {}, { origin });
    assert.strictEqual(res.status, 403, origin);
  }
  assert.strictEqual(manager.seen.length, 0);
});

test('тело больше 64 КБ — 413, битый JSON — 400', async (t) => {
  const { port } = await setup(t);
  assert.strictEqual((await invoke(port, { raw: JSON.stringify({ cmd: 'x'.repeat(70 * 1024) }) })).status, 413);
  assert.strictEqual((await invoke(port, { raw: '{"cmd":' })).status, 400);
  assert.strictEqual((await invoke(port, { raw: 'null' })).status, 400);
});

test('выход за каталог страницы — 404', async (t) => {
  const { port } = await setup(t);
  const { cookie } = await signIn(port);
  for (const url of ['/answer/../package.json', '/answer/%2e%2e/package.json', '/answer/%2e%2e%2fpackage.json', '/answer/..', '/answer/.env']) {
    assert.strictEqual((await request(port, { path: url, headers: { cookie } })).status, 404, url);
  }
});

test('answers_frame кодирует id и ходит к менеджеру с Host loopback-порта nb', async (t) => {
  const { port, manager } = await setup(t, { managerReply: () => [200, { kind: 'choices', id: 'a&b' }] });
  const res = await invoke(port, 'answers_frame', { id: 'a&b', includeSeen: true, active: true });
  assert.deepStrictEqual(res.json, { ok: true, value: { kind: 'choices', id: 'a&b' } });
  assert.strictEqual(manager.seen[0].url, '/claude-wt/session-answers?id=a%26b&includeSeen=1');
  assert.strictEqual(manager.seen[0].headers.host, '127.0.0.1:9722');
});

test('404 менеджера прежней версии назван своими словами, прочий отказ — с причиной', async (t) => {
  let code = 404;
  const { port } = await setup(t, { managerReply: () => [code, { error: 'why not' }] });
  assert.strictEqual((await invoke(port, 'answers_frame', {})).json.error,
    'the manager does not know answers mode - update windows11-manager');
  code = 500;
  assert.strictEqual((await invoke(port, 'answers_press', { body: {} })).json.error,
    'manager refused /claude-wt/session-answers/press: status 500: why not');
});

test('answers_press: 409 — значение со свежим кадром, тело уходит как есть', async (t) => {
  const { port, manager } = await setup(t, { managerReply: () => [409, { error: 'stale', frame: {} }] });
  const body = { id: UUID, version: 'v1', picks: [], notes: 'привет' };
  const res = await invoke(port, 'answers_press', { body });
  assert.strictEqual(res.json.ok, true);
  assert.strictEqual(res.json.value.error, 'stale');
  assert.strictEqual(manager.seen[0].method, 'POST');
  assert.strictEqual(manager.seen[0].url, '/claude-wt/session-answers/press');
  assert.deepStrictEqual(JSON.parse(manager.seen[0].body), body);
});

test('молчание на отправку — не отказ, и повтора нет', async (t) => {
  const { port, manager } = await setup(t, { managerReply: () => null, pressTimeoutMs: 100 });
  const res = await invoke(port, 'answers_press', { body: { id: UUID, picks: [] } });
  assert.strictEqual(res.json.ok, false);
  assert.match(res.json.error, /may still be in the input box/);
  assert.strictEqual(manager.seen.length, 1);
});

test('связь оборвалась после отправки — ответ мог напечататься', async (t) => {
  const server = http.createServer((req) => req.socket.destroy());
  const managerPort = await listen(server);
  t.after(() => close(server));
  const { port } = await setup(t, { managerPort });
  const press = await invoke(port, 'answers_press', { body: { id: UUID, picks: [] } });
  assert.match(press.json.error, /the PC is not reachable.*may still be in the input box/);
  assert.strictEqual((await invoke(port, 'answers_frame', {})).json.error, 'the PC is not reachable');
});

test('нечитаемый ответ на отправку предупреждает, что ответ мог напечататься', async (t) => {
  const server = http.createServer((req, res) => { req.resume(); res.end('{"result":'); });
  const managerPort = await listen(server);
  t.after(() => close(server));
  const { port } = await setup(t, { managerPort });
  const press = await invoke(port, 'answers_press', { body: { id: UUID, picks: [] } });
  assert.match(press.json.error, /unreadable .*press reply.*may still be in the input box/);
  assert.doesNotMatch((await invoke(port, 'answers_frame', {})).json.error, /input box/);
});

test('менеджер не слушает — the PC is not reachable', async (t) => {
  const spare = http.createServer();
  const managerPort = await listen(spare);
  await close(spare);
  const { port } = await setup(t, { managerPort });
  for (const [cmd, args] of [['answers_frame', {}], ['answers_press', { body: {} }]]) {
    assert.deepStrictEqual((await invoke(port, cmd, args)).json, { ok: false, error: 'the PC is not reachable' }, cmd);
  }
});

test('молчание на кадр — the PC is not reachable', async (t) => {
  const { port } = await setup(t, { managerReply: () => null, frameTimeoutMs: 100 });
  assert.strictEqual((await invoke(port, 'answers_frame', {})).json.error, 'the PC is not reachable');
});

test('seen_session — просьба session-seen с id', async (t) => {
  const { port, manager } = await setup(t, { managerReply: () => [200, {}] });
  assert.strictEqual((await invoke(port, 'seen_session', { id: UUID, targets: [] })).json.ok, true);
  assert.strictEqual(manager.seen[0].url, '/claude-wt/session-seen');
  assert.deepStrictEqual(JSON.parse(manager.seen[0].body), { id: UUID });
});

test('session_answers: id — только uuid', async (t) => {
  const { port, ccfzf } = await setup(t, { ccfzf: fakeCcfzf(() => ({ code: 0, stdout: '{"items":[]}', stderr: '' })) });
  const bad = await invoke(port, 'session_answers', { id: 'x; rm' });
  assert.strictEqual(bad.json.ok, false);
  assert.strictEqual(ccfzf.calls.length, 0);
  const good = await invoke(port, 'session_answers', { id: UUID, source: 'other' });
  assert.deepStrictEqual(good.json, { ok: true, value: { items: [] } });
  assert.deepStrictEqual(ccfzf.calls[0].args, ['--answers', UUID]);
});

test('task_summary: claude-wt этой машины, id только uuid, отказ команды — ответом', async (t) => {
  const claude = fakeCcfzf(() => ({ code: 1, stdout: '{"ok":false,"error":"unknown-session"}\n', stderr: '' }));
  const { port, ccfzf } = await setup(t, { runClaudeWt: claude.run });
  assert.strictEqual((await invoke(port, 'task_summary', { id: 'x; rm' })).json.ok, false);
  assert.strictEqual(claude.calls.length, 0);
  const res = await invoke(port, 'task_summary', { id: UUID, source: 'other' });
  assert.deepStrictEqual(res.json, { ok: true, value: { ok: false, error: 'unknown-session' } });
  assert.deepStrictEqual(claude.calls[0].args, ['task', 'summary', '--session-id', UUID]);
  assert.strictEqual(ccfzf.calls.length, 0);
});

test('list_skills отдаёт каталог на stdin', async (t) => {
  const { port, ccfzf } = await setup(t, { ccfzf: fakeCcfzf(() => ({ code: 0, stdout: '{"skills":[]}', stderr: '' })) });
  const res = await invoke(port, 'list_skills', { cwd: '/srv/project' });
  assert.deepStrictEqual(res.json, { ok: true, value: { skills: [] } });
  assert.deepStrictEqual(ccfzf.calls[0], { args: ['--skills'], stdin: '/srv/project\n' });
});

test('команды вне списка не выполняются', async (t) => {
  const { port, manager, ccfzf } = await setup(t);
  for (const cmd of ['answers_end', 'open_local_path', 'constructor', '__proto__', 'toString']) {
    assert.deepStrictEqual((await invoke(port, cmd, {})).json, { ok: false, error: 'not available on the phone' }, cmd);
  }
  assert.deepStrictEqual([manager.seen.length, ccfzf.calls.length], [0, 0]);
});

test('страница прежней версии зовёт *_mqtt — ей говорят перезагрузиться', async (t) => {
  const { port, manager, ccfzf } = await setup(t);
  assert.deepStrictEqual((await invoke(port, 'focus_window_mqtt', {})).json,
    { ok: false, error: 'the picker was updated - reload the page' });
  assert.deepStrictEqual([manager.seen.length, ccfzf.calls.length], [0, 0]);
});

test('poll_now: разом пришедшие делят один запуск ccfzf, ответ сжат', async (t) => {
  const state = { sessions: [], filler: 'x'.repeat(4000) };
  const { port, ccfzf } = await setup(t, {
    ccfzf: fakeCcfzf(() => new Promise(resolve => setTimeout(resolve, 50, { code: 0, stdout: JSON.stringify(state), stderr: '' }))),
  });
  const headers = { 'accept-encoding': 'gzip' };
  const [a, b] = await Promise.all([invoke(port, 'poll_now', {}, headers), invoke(port, 'poll_now', {}, headers)]);
  await invoke(port, 'poll_now', {});
  assert.deepStrictEqual(a.json, { ok: true, value: { state, error: '' } });
  assert.deepStrictEqual(b.json, a.json);
  assert.strictEqual(a.headers['content-encoding'], 'gzip');
  assert.deepStrictEqual(ccfzf.calls.map(c => c.args), [['--state']]);
});

test('poll_now: отказ ccfzf — строка ошибки, а не падение команды', async (t) => {
  const { port } = await setup(t, { ccfzf: fakeCcfzf(() => ({ code: 1, stdout: '', stderr: 'boom\n' })) });
  assert.deepStrictEqual((await invoke(port, 'poll_now', {})).json,
    { ok: true, value: { state: null, error: 'ccfzf exited with 1: boom' } });
});

test('/ask/ открывается cookie, полученной на /answer/login; без неё — на вход своего приложения', async (t) => {
  const { port } = await setup(t);
  const { cookie } = await signIn(port);
  for (const [app, role] of [['answer', 'answers'], ['ask', 'ask']]) {
    const page = await request(port, { path: `/${app}/`, headers: { cookie } });
    assert.strictEqual(page.status, 200, app);
    assert.match(page.text, new RegExp(`<script src="shim\\.js" data-role="${role}"></script>`));
    const anon = await request(port, { path: `/${app}/` });
    assert.deepStrictEqual([anon.status, anon.headers.location], [302, `/${app}/login`]);
    assert.strictEqual((await request(port, { path: `/${app}` })).headers.location, `/${app}/`);
    assert.match((await request(port, { path: `/${app}/login` })).text, /<title>(Answer|Ask|Picker)<\/title>/);
  }
});

test('у каждого приложения свой манифест и значки, отдаются без cookie; чужих путей нет', async (t) => {
  const { port } = await setup(t);
  const manifests = {};
  for (const app of ['answer', 'ask', 'picker']) {
    const res = await request(port, { path: `/${app}/manifest.webmanifest` });
    assert.strictEqual(res.status, 200, app);
    const m = manifests[app] = JSON.parse(res.text);
    assert.deepStrictEqual([m.id, m.start_url, m.scope], [`/${app}/`, `/${app}/`, `/${app}/`]);
    assert.deepStrictEqual(m.launch_handler, { client_mode: 'navigate-existing' });
    assert.deepStrictEqual(m.icons.map(i => i.sizes), ['192x192', '512x512']);
    for (const icon of m.icons) {
      const png = await request(port, { path: `/${app}/${icon.src}` });
      assert.deepStrictEqual([png.status, png.headers['content-type']], [200, 'image/png'], `${app}/${icon.src}`);
    }
  }
  assert.deepStrictEqual([manifests.answer.short_name, manifests.answer.name], ['Answer', 'Answer']);
  assert.deepStrictEqual([manifests.ask.short_name, manifests.ask.name], ['Ask', 'Ask']);
  assert.deepStrictEqual([manifests.picker.short_name, manifests.picker.name], ['Picker', 'Picker']);
  const { cookie } = await signIn(port);
  for (const url of ['/other/', '/other/login', '/constructor/', '/']) {
    assert.strictEqual((await request(port, { path: url, headers: { cookie } })).status, 404, url);
  }
});

test('load_config отдаёт имя машины менеджера, без него — пустую строку', async (t) => {
  const named = await setup(t, { windowHost: 'pc.test' });
  assert.deepStrictEqual((await invoke(named.port, 'load_config', {})).json,
    { ok: true, value: { taskStatusShow: false, windowHost: 'pc.test' } });
  const bare = await setup(t);
  assert.strictEqual((await invoke(bare.port, 'load_config', {})).json.value.windowHost, '');
});

const PROMPT = { cwd: '/srv/project', name: 'fix-login', prompt: 'fix the login\n\n/autopilot' };

test('new_session — один session-open с действием terminal-prompt', async (t) => {
  const { port, manager } = await setup(t, { managerReply: () => [200, { ok: true }] });
  // Лишнее со страницы (base, http, noAutoplace) до менеджера не доходит.
  const extra = { base: 'x', http: '127.0.0.1:1', noAutoplace: false, background: false };
  assert.strictEqual((await invoke(port, 'new_session', { ...PROMPT, ...extra })).json.ok, true);
  assert.deepStrictEqual([manager.seen[0].method, manager.seen[0].url], ['POST', '/claude-wt/session-open']);
  assert.deepStrictEqual(JSON.parse(manager.seen[0].body), { action: 'terminal-prompt', ...PROMPT });
  assert.strictEqual((await invoke(port, 'new_session', { ...PROMPT, background: true })).json.ok, true);
  assert.deepStrictEqual(JSON.parse(manager.seen[1].body), { action: 'terminal-prompt', ...PROMPT, background: true });
  assert.strictEqual(manager.seen.length, 2);
});

test('new_session везёт model и effort, пустые — без ключей', async (t) => {
  const { port, manager } = await setup(t, { managerReply: () => [200, { ok: true }] });
  const body = () => JSON.parse(manager.seen.at(-1).body);
  await invoke(port, 'new_session', { ...PROMPT, model: 'opus', effort: 'low' });
  assert.deepStrictEqual(body(), { action: 'terminal-prompt', ...PROMPT, model: 'opus', effort: 'low' });
  for (const none of [undefined, null, '', 5]) {
    await invoke(port, 'new_session', { ...PROMPT, model: none, effort: none });
    assert.deepStrictEqual(body(), { action: 'terminal-prompt', ...PROMPT });
  }
});

test('new_session агенту codex и agy - своё действие с фоном, без model и effort', async (t) => {
  const { port, manager } = await setup(t, { managerReply: () => [200, { ok: true }] });
  const extra = { model: 'opus', effort: 'low', background: true };
  for (const agent of ['codex', 'agy']) {
    assert.strictEqual((await invoke(port, 'new_session', { ...PROMPT, ...extra, agent })).json.ok, true);
    const expected = { action: 'terminal-agent-prompt', ...PROMPT, agent };
    assert.deepStrictEqual(JSON.parse(manager.seen.at(-1).body), { ...expected, background: true });
    for (const background of [false, undefined, 'true']) {
      await invoke(port, 'new_session', { ...PROMPT, agent, background });
      assert.deepStrictEqual(JSON.parse(manager.seen.at(-1).body), expected);
    }
  }
  // claude и пусто - прежнее тело.
  for (const agent of ['claude', '', undefined]) {
    await invoke(port, 'new_session', { ...PROMPT, agent });
    assert.deepStrictEqual(JSON.parse(manager.seen.at(-1).body), { action: 'terminal-prompt', ...PROMPT });
  }
  const sent = manager.seen.length;
  for (const agent of ['gemini', 'constructor', 5]) {
    assert.match((await invoke(port, 'new_session', { ...PROMPT, agent })).json.error, /unknown agent/);
  }
  assert.strictEqual(manager.seen.length, sent);
});

test('new_session без cwd, имени или промпта до менеджера не доходит', async (t) => {
  const { port, manager } = await setup(t);
  for (const field of ['cwd', 'name', 'prompt']) {
    for (const bad of ['', '  ', undefined, 5]) {
      const res = await invoke(port, 'new_session', { ...PROMPT, [field]: bad });
      assert.strictEqual(res.json.ok, false, `${field}=${bad}`);
    }
  }
  assert.strictEqual(manager.seen.length, 0);
});

test('молчание и обрыв после отправки запуска — timed out, повтора нет', async (t) => {
  const silent = await setup(t, { managerReply: () => null, openTimeoutMs: 100 });
  assert.match((await invoke(silent.port, 'new_session', PROMPT)).json.error, /timed out/);
  assert.strictEqual(silent.manager.seen.length, 1);
  let hits = 0;
  const server = http.createServer((req) => { hits += 1; req.resume().on('end', () => req.socket.destroy()); });
  const managerPort = await listen(server);
  t.after(() => close(server));
  const cut = await setup(t, { managerPort });
  assert.match((await invoke(cut.port, 'new_session', PROMPT)).json.error, /timed out/);
  assert.strictEqual(hits, 1);
});

test('отказ менеджера на запуск называет его причину', async (t) => {
  const { port } = await setup(t, { managerReply: () => [400, { error: 'unsupported action terminal-prompt' }] });
  assert.strictEqual((await invoke(port, 'new_session', PROMPT)).json.error,
    'manager refused /claude-wt/session-open: status 400: unsupported action terminal-prompt');
});

test('менеджер не слушает — запуск, отмотка и подъём отвечают the PC is not reachable', async (t) => {
  const spare = http.createServer();
  const managerPort = await listen(spare);
  await close(spare);
  const { port } = await setup(t, { managerPort });
  for (const [cmd, args] of [['new_session', PROMPT], ['unread_session', { id: UUID }], ['focus_window', { id: UUID }]]) {
    assert.deepStrictEqual((await invoke(port, cmd, args)).json, { ok: false, error: 'the PC is not reachable' }, cmd);
  }
});

test('suggest_session_name: текст уходит на stdin, а не аргументом', async (t) => {
  const { port, ccfzf } = await setup(t, { ccfzf: fakeCcfzf(() => ({ code: 0, stdout: '{"name":"a-rm"}', stderr: '' })) });
  const head = await invoke(port, 'suggest_session_name', { source: 'x', text: 'a; rm', head: true });
  assert.deepStrictEqual(head.json, { ok: true, value: { name: 'a-rm' } });
  await invoke(port, 'suggest_session_name', { text: 'task', head: false });
  assert.deepStrictEqual(ccfzf.calls, [
    { args: ['--session-name', 'head'], stdin: 'a; rm' },
    { args: ['--session-name'], stdin: 'task' },
  ]);
});

test('unread_session и focus_window — свои маршруты, цели страницы не уходят', async (t) => {
  const { port, manager } = await setup(t, { managerReply: () => [200, { ok: true }] });
  assert.strictEqual((await invoke(port, 'unread_session', { id: UUID, targets: [{ http: 'x' }] })).json.ok, true);
  assert.strictEqual((await invoke(port, 'focus_window', { id: UUID, http: 'x', base: 'y' })).json.ok, true);
  assert.deepStrictEqual(manager.seen.map(r => [r.url, JSON.parse(r.body)]), [
    ['/claude-wt/session-unread', { id: UUID }],
    ['/claude-wt/focus', { id: UUID, raiseOnly: true }],
  ]);
});

test('focus_window: ok:false в ответе 200 — отказ с причиной менеджера', async (t) => {
  let reply = { ok: false, reason: 'no window' };
  const { port } = await setup(t, { managerReply: () => [200, reply] });
  assert.deepStrictEqual((await invoke(port, 'focus_window', { id: UUID })).json, { ok: false, error: 'no window' });
  reply = { ok: false };
  assert.strictEqual((await invoke(port, 'focus_window', { id: UUID })).json.error, 'the manager did not raise the window');
});

test('answers_press resumable: ждёт свой долгий срок, тело прежнее', async (t) => {
  const server = http.createServer((req, res) => { req.resume(); setTimeout(() => res.end('{"result":"sent"}'), 150); });
  const managerPort = await listen(server);
  t.after(() => close(server));
  const { port } = await setup(t, { managerPort, pressTimeoutMs: 20, resumeTimeoutMs: 5000 });
  const body = { id: UUID, picks: [] };
  assert.strictEqual((await invoke(port, 'answers_press', { body, resumable: true })).json.value.result, 'sent');
  assert.match((await invoke(port, 'answers_press', { body })).json.error, /no reply from the manager/);
});
