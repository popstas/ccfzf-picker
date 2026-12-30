// Страница Answer на телефоне: вставка в `<head>`, замена моста Tauri
// (`web/shim.js`) и кнопки панели вместо клавиш.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const NO_SUGGEST = require('./no-suggest');

const { createWebServer } = require('../web/server.js');
const { osOf } = require('../frontend-src/terminal-presets.js');
const PickerAnswers = require('../frontend-src/picker-answers.js');
const ActionHotkey = require('../frontend-src/action-hotkey.js');

const ROOT = path.join(__dirname, '..');
const SESSIONS_HTML = fs.readFileSync(path.join(ROOT, 'sessions.html'), 'utf8');
const SHIM = fs.readFileSync(path.join(ROOT, 'web', 'shim.js'), 'utf8');
const MAY_BE_TYPED = /may still be in the input box/;

test('отданная страница: shim.js раньше всех скриптов, стили телефона — после своих', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'answer-web-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.copyFileSync(path.join(ROOT, 'sessions.html'), path.join(dir, 'index.html'));
  const server = createWebServer({ key: 'k', origin: 'https://answer.example.com', commands: {}, frontendDir: dir });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}/answer/`;
  const login = await fetch(`${base}login`, { method: 'POST', body: JSON.stringify({ key: 'k' }) });
  const res = await fetch(base, { headers: { cookie: login.headers.get('set-cookie').split(';')[0] } });
  const html = await res.text();
  assert.strictEqual(res.status, 200);
  assert.strictEqual(html.indexOf('<script'), html.indexOf('<script src="shim.js" data-role="answers">'));
  assert.ok(html.indexOf('<link rel="manifest"') > 0);
  assert.ok(html.indexOf('interactive-widget=resizes-content') > 0, 'панель не должна уезжать под клавиатуру');
  assert.ok(html.lastIndexOf('</style>', html.indexOf('href="phone.css"')) > 0, 'phone.css после своих стилей');
  assert.match(html, /<div id="phone-bar">[\s\S]*data-key="r"[\s\S]*data-key="Tab"[\s\S]*data-key="q"/);
  // Esc на телефоне нет: без кнопки из открытого поля не выйти, не отправив.
  assert.match(html, /class="pb-cancel" data-key="Escape"/);
});

/** `shim.js` в vm с подставными браузерными объектами; `reply` — ответ службы. */
function shimPage(reply = () => ({ status: 200, body: { ok: true, value: null } }), { role = 'answers', hash = '', stored = {} } = {}) {
  const store = new Map(Object.entries(stored));
  const requests = [];
  const replaced = [];
  const opened = [];
  const assigned = [];
  const listeners = {};
  const timers = [];
  // Один и тот же потомок на селектор: тест читает то, что записал shim.
  const element = () => {
    const found = {};
    return {
      hidden: false,
      textContent: '',
      click: () => {},
      addEventListener: (name, fn) => { listeners[`button.${name}`] = fn; },
      querySelector: selector => (found[selector] ||= element()),
    };
  };
  const created = [];
  const fields = { 'ans-reply': { hidden: true }, 'ans-box': { hidden: true } };
  const classes = new Set();
  const ctx = {
    navigator: { platform: 'Linux armv8l', clipboard: { writeText: async (text) => { store.set('clipboard', text); } } },
    document: {
      visibilityState: 'visible',
      currentScript: { dataset: { role } },
      addEventListener: (name, fn) => { listeners[name] = fn; },
      createElement: () => { const el = element(); created.push(el); return el; },
      getElementById: id => fields[id],
      body: { classList: { add: c => classes.add(c) }, append: () => {} },
    },
    localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) },
    location: { assign: url => assigned.push(url), hash, pathname: `/${role}/` },
    history: { replaceState: (state, title, url) => replaced.push(url) },
    URLSearchParams,
    fetch: async (url, init) => {
      const sent = { url, ...JSON.parse(init.body) };
      requests.push(sent);
      const out = reply(sent);
      if (!out) throw new TypeError('fetch failed');
      return { status: out.status, ok: out.status < 300, json: async () => out.body };
    },
    open: (...args) => opened.push(args),
    setInterval: fn => timers.push(fn),
    setTimeout,
    AbortSignal,
  };
  ctx.window = ctx;
  ctx.addEventListener = (name, fn) => { listeners[name] = fn; };
  vm.createContext(ctx);
  vm.runInContext(SHIM, ctx, { filename: 'shim.js' });
  const tauri = ctx.window.__TAURI__;
  return {
    ctx, tauri, store, requests, opened, assigned, replaced, listeners, timers, created, fields, classes,
    invoke: (cmd, args) => tauri.core.invoke(cmd, args),
  };
}

// Объект из vm — чужого realm: deepStrictEqual сравнивает прототипы.
const plain = value => (value === undefined ? value : JSON.parse(JSON.stringify(value)));
// Не по часам: цепочка shim — микрозадачи и `setTimeout(…, 0)`. Сначала дать пройти
// микрозадачам, потом встать таймером той же длительности — он сработает вторым.
// Ожидание в 5 мс под нагрузкой обгоняло `picker-ask`.
const flush = async () => {
  await new Promise(setImmediate);
  await new Promise(resolve => setTimeout(resolve));
};

test('shim выдаёт себя за окно answers на Windows', async () => {
  const { ctx, tauri, classes, listeners } = shimPage();
  assert.strictEqual(tauri.webviewWindow.getCurrentWebviewWindow().label, 'answers');
  assert.strictEqual(osOf(ctx.navigator.platform), 'windows');
  assert.strictEqual(await tauri.window.getCurrentWindow().isVisible(), true);
  listeners.DOMContentLoaded();
  assert.ok(classes.has('phone'));
});

test('команды старта роли answers не отклоняются, местные — без сети', async () => {
  const { invoke, requests } = shimPage(() => null);
  for (const [cmd, args] of [
    ['app_version'], ['load_seen'], ['load_snooze'], ['load_config'], ['load_ui'], ['save_ui', { ui: {} }],
    ['set_picker_size', { fullscreen: false }], ['project_hotkeys_taken'], ['claude_usage'],
    ['editor_info', { editor: '' }], ['obsidian_vaults'], ['action_icons', { specs: [] }], ['page_log', { line: 'x' }],
  ]) await invoke(cmd, args);
  // Конфиг собирает служба (имя машины менеджера); без неё — прежнее умолчание телефона.
  assert.deepStrictEqual(requests.map(r => r.cmd), ['load_config']);
  assert.strictEqual(plain(await invoke('load_config')).taskStatusShow, false);
  // Без сети список не ждёт вечно и не роняет start(): пустое состояние с причиной.
  assert.deepStrictEqual(plain(await invoke('poll_now')), { state: null, error: 'the server is not reachable' });
});

test('конфиг, не прочитанный без сети, перечитывается с первым удачным опросом', async () => {
  let online = false;
  const { tauri, invoke, timers } = shimPage(() => (online
    ? { status: 200, body: { ok: true, value: { state: { sessions: [] }, error: '' } } }
    : null));
  const events = [];
  await tauri.webviewWindow.getCurrentWebviewWindow().listen('config-changed', () => events.push('config'));
  await invoke('load_config');
  timers[0]();
  await flush();
  assert.deepStrictEqual(events, []);
  online = true;
  timers[0]();
  await flush();
  timers[0]();
  await flush();
  assert.deepStrictEqual(events, ['config']);
});

test('роль окна — из data-role скрипта', () => {
  assert.strictEqual(shimPage(undefined, { role: 'ask' }).tauri.webviewWindow.getCurrentWebviewWindow().label, 'ask');
});

test('служба не ответила на запуск — timed out, запрос один', async () => {
  let out = null;
  const { invoke, requests } = shimPage(() => out, { role: 'ask' });
  await assert.rejects(invoke('new_session', { cwd: '/srv/p', name: 'p', prompt: 'x' }), e => /timed out/.test(e));
  assert.strictEqual(requests.length, 1);
  out = { status: 502 };
  await assert.rejects(invoke('new_session', {}), e => /timed out/.test(e));
});

test('save_ui сливает ключи верхнего уровня, save_seen заменяет отметки', async () => {
  const { invoke } = shimPage();
  await invoke('save_ui', { ui: { answersZoom: 120, sort: 'cost' } });
  await invoke('save_ui', { ui: { sort: 'age' } });
  assert.deepStrictEqual(plain(await invoke('load_ui')), { answersZoom: 120, sort: 'age' });
  await invoke('save_seen', { seen: { a: 1 } });
  await invoke('save_seen', { seen: { b: 2 } });
  assert.deepStrictEqual(plain(await invoke('load_seen')), { b: 2 });
});

test('open_url открывает только веб-ссылки', async () => {
  const { invoke, opened } = shimPage();
  for (const url of ['javascript:alert(1)', 'file:///etc/passwd', 'obsidian://open', 'data:text/html,x']) {
    await assert.rejects(invoke('open_url', { url }), url);
  }
  assert.strictEqual(opened.length, 0);
  await invoke('open_url', { url: 'https://example.com/a' });
  assert.deepStrictEqual(plain(opened), [['https://example.com/a', '_blank', 'noopener']]);
});

test('команда службы: значение, отказ строкой, обрыв сети и выход', async () => {
  let out = { status: 200, body: { ok: true, value: { kind: 'none' } } };
  const { invoke, requests, assigned } = shimPage(() => out);
  assert.deepStrictEqual(plain(await invoke('answers_frame', { id: 'a' })), { kind: 'none' });
  assert.deepStrictEqual(requests[0], { url: 'api/invoke', cmd: 'answers_frame', args: { id: 'a' } });
  out = { status: 200, body: { ok: false, error: 'the PC is not reachable' } };
  await assert.rejects(invoke('answers_frame'), e => e === 'the PC is not reachable');
  out = null;
  await assert.rejects(invoke('answers_press', { body: {} }), e => MAY_BE_TYPED.test(e));
  await assert.rejects(invoke('answers_frame'), e => e === 'the server is not reachable');
  out = { status: 502 };
  await assert.rejects(invoke('answers_press', { body: {} }), e => MAY_BE_TYPED.test(e));
  out = { status: 403 };
  await assert.rejects(invoke('answers_frame'), e => /403/.test(e));
  out = { status: 401 };
  await assert.rejects(invoke('answers_frame'));
  assert.deepStrictEqual(assigned, ['login']);
});

test('опрос раз в 5 с идёт только на видимой странице и не копится', async () => {
  const { tauri, ctx, requests, timers } = shimPage(() => ({ status: 200, body: { ok: true, value: { state: null, error: '' } } }));
  const states = [];
  await tauri.webviewWindow.getCurrentWebviewWindow().listen('state-answers', e => states.push(e.payload));
  ctx.document.visibilityState = 'hidden';
  timers[0]();
  assert.strictEqual(requests.length, 0);
  ctx.document.visibilityState = 'visible';
  timers[0]();
  timers[0]();
  await flush();
  assert.strictEqual(requests.length, 1);
  assert.deepStrictEqual(plain(states), [{ state: null, error: '' }]);
});

test('hide_picker — экран «Nothing is waiting», Refresh и возврат просят кадр заново', async () => {
  const { tauri, invoke, listeners, created, fields, ctx } = shimPage();
  const events = [];
  const own = tauri.webviewWindow.getCurrentWebviewWindow();
  await own.listen('answers-open', () => events.push('open'));
  await own.listen('picker-hidden', () => events.push('hidden'));
  listeners.DOMContentLoaded();
  const screen = created[0];
  assert.strictEqual(screen.hidden, true);
  await invoke('hide_picker');
  await flush();
  assert.strictEqual(screen.hidden, false);
  listeners['button.click']();
  assert.strictEqual(screen.hidden, true);
  listeners.visibilitychange();
  // Набранное в открытом поле возвращение в приложение не трогает.
  fields['ans-reply'].hidden = false;
  listeners.visibilitychange();
  ctx.document.visibilityState = 'hidden';
  fields['ans-reply'].hidden = true;
  listeners.visibilitychange();
  assert.deepStrictEqual(events, ['hidden', 'open', 'open']);
});

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

/** Страница на кадре `frame` с настоящими обработчиками клавиш. */
function answersPage(frame) {
  const wrote = [];
  const ctx = {
    window: { PickerAnswers, ActionHotkey },
    document: { activeElement: null },
    CONFIG: { annotateKey: 'Alt+Q' },
    answersState: PickerAnswers.initialState(frame),
    answersDone: new Set(), answersPicks: new Map(), answersReplies: new Map(),
    answersDraft: null, answersBusy: false, answersReopening: new Set(), answersEnding: null,
    answersNotes: new Map(),
    answersReply: { focus: () => {} },
    shownModeAndQuery: () => ({ mode: 'answers' }),
    keepDraft: () => {},
    render: () => {},
    writeReply: () => wrote.push('write'),
    shownQuestions: () => ({ querySelector: () => null }),
  };
  vm.createContext(ctx);
  vm.runInContext(['notesNow', 'sendingThis', 'guardFieldKeys', 'replyKeydown', 'applyAnswers', 'answersKeydown', 'pressAnswersKey']
    .map(sourceOf).join('\n') + NO_SUGGEST, ctx, { filename: 'sessions.html' });
  return { ctx, wrote };
}

test('кнопка Reply: на review открывает поле ответа, на choices — свой ответ', () => {
  const review = answersPage({ version: 'r1', id: 's1', kind: 'review', text: 'Done.', notesOk: true, waiting: [] });
  review.ctx.pressAnswersKey('r');
  assert.ok(review.ctx.answersState.reply);
  const choices = answersPage({
    version: 'c1', id: 's1', kind: 'choices', notesOk: true, waiting: [],
    questions: [{ n: 1, text: 'Ship?', options: [{ letter: 'a', text: 'Yes' }] }],
  });
  choices.ctx.pressAnswersKey('r');
  assert.deepStrictEqual(choices.wrote, ['write']);
  assert.strictEqual(choices.ctx.answersState.reply, null);
});

test('кнопка Cancel закрывает поле ответа без отправки', () => {
  const { ctx } = answersPage({ version: 'r1', id: 's1', kind: 'review', text: 'Done.', notesOk: true, waiting: [] });
  ctx.pressAnswersKey('r');
  ctx.pressAnswersKey('Escape');
  assert.strictEqual(ctx.answersState.reply, null);
});

// Вёрстку node не меряет: снимки — headless-стендом, здесь сторож самих правил.
test('шапка кадра на телефоне: имя сессии переносится, а не сжимается в многоточие', () => {
  const css = fs.readFileSync(path.join(ROOT, 'web', 'phone.css'), 'utf8');
  const rule = selector => css.split('\n').find(line => line.startsWith(`body.phone #answers ${selector} {`)) || '';
  assert.match(rule('.ans-row .name .label'), /overflow: visible;.*white-space: normal/);
  // Метки под именем, счётчики — своей строкой: иначе они отнимали у имени всю ширину.
  assert.match(rule('.ans-row .name'), /flex-wrap: wrap/);
  assert.match(rule('.ans-row'), /flex-wrap: wrap/);
  assert.match(rule('.ans-row .text'), /flex: 1 1 calc\(100% - 40px\)/);
});

// ── Ask: задача с телефона ──────────────────────────────────────────────

/** Страница роли ask поверх shim: ответ службы — `state`, `picker-ask` записываются. */
async function askShim({ state = { projects: [{ path: '/srv/first' }, { path: '/srv/second' }] }, error = '', ...options } = {}) {
  const out = { state, error };
  const page = shimPage(sent => ({
    status: 200,
    body: { ok: true, value: sent.cmd === 'poll_now' ? { state: out.state, error: out.error } : null },
  }), { role: 'ask', ...options });
  const events = [];
  const own = page.tauri.webviewWindow.getCurrentWebviewWindow();
  page.listeners.DOMContentLoaded();
  const listenAsk = () => own.listen('picker-ask', e => events.push(e.payload.cwd));
  const screen = page.created[0];
  const text = selector => screen.querySelector(selector).textContent;
  return { ...page, out, events, own, listenAsk, screen, text };
}

test('picker-ask уходит один раз и после первого state', async () => {
  const p = await askShim();
  await p.listenAsk();
  await p.invoke('poll_now');
  assert.deepStrictEqual(p.events, [], 'страница ещё не разобрала ответ');
  await flush();
  await p.invoke('poll_now');
  await flush();
  assert.deepStrictEqual(p.events, ['/srv/first']);
});

test('проект Ask: адрес, потом память, потом первый из списка; #cwd уходит из адреса', async () => {
  const stored = { 'answer.askCwd': '/srv/last' };
  for (const [options, cwd, replaced] of [
    [{ hash: '#cwd=%2Fsrv%2Fa%20%2B%20b', stored }, '/srv/a + b', ['/ask/']],
    [{ stored }, '/srv/last', []],
    [{}, '/srv/first', []],
  ]) {
    const p = await askShim(options);
    await p.listenAsk();
    await p.invoke('poll_now');
    await flush();
    assert.deepStrictEqual(p.events, [cwd]);
    assert.deepStrictEqual(p.replaced, replaced);
  }
});

test('первый опрос отказал, проект сохранён — Ask открывается на нём', async () => {
  const p = await askShim({ state: null, error: 'ccfzf exited with 1: boom', stored: { 'answer.askCwd': '/srv/last' } });
  await p.listenAsk();
  await p.invoke('poll_now');
  await flush();
  assert.deepStrictEqual(p.events, ['/srv/last']);
  assert.strictEqual(p.screen.hidden, true);
});

test('ни проектов, ни последнего — экран с ошибкой опроса, Refresh опрашивает снова', async () => {
  const p = await askShim({ state: null, error: 'ccfzf exited with 1: boom' });
  await p.listenAsk();
  await p.invoke('poll_now');
  await flush();
  assert.deepStrictEqual([p.screen.hidden, p.text('p'), p.text('button')], [false, 'ccfzf exited with 1: boom', 'Refresh']);
  Object.assign(p.out, { state: { projects: [] }, error: '' });
  p.listeners['button.click']();
  await flush();
  assert.deepStrictEqual([p.screen.hidden, p.text('p')], [false, 'No projects']);
  p.out.state = { projects: [{ path: '/srv/first' }] };
  p.listeners['button.click']();
  await flush();
  assert.deepStrictEqual([p.screen.hidden, p.events], [true, ['/srv/first']]);
});

test('опрос раньше подписки страницы не съедает picker-ask', async () => {
  const p = await askShim();
  p.timers[0]();
  await flush();
  await p.listenAsk();
  await p.invoke('poll_now');
  await flush();
  assert.deepStrictEqual(p.events, ['/srv/first']);
});

test('Ask после возврата из фона поле не трогает', async () => {
  const p = await askShim();
  await p.listenAsk();
  await p.own.listen('answers-open', () => p.events.push('answers-open'));
  await p.invoke('poll_now');
  await flush();
  p.listeners.visibilitychange();
  await flush();
  assert.deepStrictEqual(p.events, ['/srv/first']);
});

test('запуск — экран Started <name>, New task открывает поле того же проекта', async () => {
  const p = await askShim();
  await p.listenAsk();
  const hidden = [];
  await p.own.listen('picker-hidden', () => hidden.push(true));
  await p.invoke('hide_picker');
  await flush();
  assert.deepStrictEqual([p.screen.hidden, hidden], [true, []], 'без запуска прятаться некуда');
  await p.invoke('poll_now');
  await flush();
  p.ctx.window.rememberAskProject('/srv/second');
  await p.invoke('new_session', { cwd: '/srv/second', name: 'fix-login', prompt: 'x' });
  await p.invoke('hide_picker');
  await flush();
  assert.deepStrictEqual([p.screen.hidden, p.text('p'), p.text('button'), hidden.length], [false, 'Started fix-login', 'New task', 1]);
  p.listeners['button.click']();
  assert.deepStrictEqual([p.screen.hidden, p.events], [true, ['/srv/first', '/srv/second']]);
  assert.strictEqual(p.store.get('answer.askCwd'), '/srv/second');
});

test('на странице есть кнопка Start', () => {
  assert.match(SESSIONS_HTML, /<div id="phone-bar">[\s\S]*?class="pb-start">Start<\/button>/);
});

// Answer с именем машины менеджера получил бы клик по имени сессии и «разрешить» в чужую сессию.
test('load_config: answers получает пустой windowHost, ask — настоящий', async () => {
  for (const [role, windowHost] of [['answers', ''], ['ask', 'pc.test']]) {
    const { invoke } = shimPage(() => ({ status: 200, body: { ok: true, value: { taskStatusShow: false, windowHost: 'pc.test' } } }), { role });
    assert.deepStrictEqual(plain(await invoke('load_config')), { taskStatusShow: false, windowHost }, role);
  }
});

// Поле задачи под списком проектов скрыто, а выбранный фильтром проект ещё не открыт.
test('пока выбирают проект, Start на телефоне не нажать', () => {
  const css = fs.readFileSync(path.join(ROOT, 'web', 'phone.css'), 'utf8');
  assert.match(css, /^body\.phone\.ask:has\(#ask-menu:not\(\[hidden\]\)\) #phone-bar \{ display: none; \}$/m);
});

// `overflow-wrap: anywhere` текста хода даёт flex сжать маркер до знака: «1» и точка на разных строках.
// Правило общее: Answer (и телефон — это та же страница) берёт его из sessions.html, View и переписка — из md.css.
test('номер пункта списка не сжимается ни в Answer, ни в View и переписке', () => {
  const read = name => fs.readFileSync(path.join(ROOT, name), 'utf8');
  assert.match(read('sessions.html'), /^ *#answers \.ans-msg \.md-m \{ flex-shrink: 0; \}$/m);
  assert.match(read('frontend-src/md.css'), /^\.md \.md-m \{ flex-shrink: 0; \}$/m);
  for (const page of ['view.html', 'chat.html']) assert.match(read(page), /href="md\.css"/);
  assert.doesNotMatch(read('web/phone.css'), /\.md-m\b/);
});

// ── Picker и ссылки между приложениями ──────────────────────────────────

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';

test('роль picker: open_answers и open_ask — ссылки для установленных приложений, экрана Nothing is waiting нет', async () => {
  const p = shimPage(undefined, { role: 'picker' });
  p.listeners.DOMContentLoaded();
  await p.invoke('open_answers', { id: ID });
  await p.invoke('open_answers', { id: null });
  await p.invoke('open_ask', { cwd: '/srv/a b' });
  await p.invoke('open_ask', {});
  const links = p.created.filter(el => el.href);
  assert.deepStrictEqual(links.map(a => [a.href, a.target, a.rel]), [
    [`/answer/#id=${ID}`, '_blank', 'noopener'],
    ['/answer/', '_blank', 'noopener'],
    ['/ask/#cwd=%2Fsrv%2Fa%20b', '_blank', 'noopener'],
    ['/ask/', '_blank', 'noopener'],
  ]);
  await p.invoke('hide_picker');
  assert.strictEqual(p.created[0].querySelector('p').textContent, '');
  assert.deepStrictEqual(p.requests, []);
});

test('роль picker: имя машины менеджера приходит, класс страницы — picker', async () => {
  const p = shimPage(() => ({ status: 200, body: { ok: true, value: { windowHost: 'pc' } } }), { role: 'picker' });
  p.listeners.DOMContentLoaded();
  assert.strictEqual((await p.invoke('load_config')).windowHost, 'pc');
  assert.deepStrictEqual([...p.classes], ['phone', 'picker']);
});

/** Answer поверх shim: `answers-open` записываются. */
async function answerShim(options) {
  const page = shimPage(undefined, options);
  const events = [];
  page.listeners.DOMContentLoaded();
  await page.tauri.webviewWindow.getCurrentWebviewWindow().listen('answers-open', e => events.push(plain(e.payload)));
  await flush();
  return { ...page, events };
}

test('Answer с #id= открывает названную сессию, не UUID — первую ждущую, без #id сам не зовёт', async () => {
  const named = await answerShim({ hash: `#id=${ID}` });
  assert.deepStrictEqual(named.events, [{ id: ID }]);
  assert.deepStrictEqual(named.replaced, ['/answers/']);
  assert.deepStrictEqual((await answerShim({ hash: '#id=x' })).events, [{}]);
  assert.deepStrictEqual((await answerShim({})).events, []);
});

test('уже открытый Answer берёт #id= по hashchange, и возврат на экран не перебивает выбор', async () => {
  const p = await answerShim({});
  p.ctx.location.hash = `#id=${ID}`;
  p.listeners.hashchange();
  p.listeners.visibilitychange();
  await flush();
  assert.deepStrictEqual(p.events, [{ id: ID }]);
});

test('уже открытый Ask меняет проект по hashchange и убирает экран Started', async () => {
  const p = await askShim();
  await p.listenAsk();
  await p.invoke('poll_now');
  await flush();
  await p.invoke('new_session', { name: 'n' });
  await p.invoke('hide_picker');
  assert.strictEqual(p.screen.hidden, false);
  p.ctx.location.hash = '#cwd=%2Fsrv%2Fsecond';
  p.listeners.hashchange();
  assert.deepStrictEqual(p.events, ['/srv/first', '/srv/second']);
  assert.strictEqual(p.screen.hidden, true);
  assert.deepStrictEqual(p.replaced, ['/ask/']);
});

test('#id=, пришедший до подписки Answer, не теряется', async () => {
  const p = shimPage();
  p.listeners.DOMContentLoaded();
  p.ctx.location.hash = `#id=${ID}`;
  p.listeners.hashchange();
  assert.deepStrictEqual(p.replaced, []);
  const events = [];
  await p.tauri.webviewWindow.getCurrentWebviewWindow().listen('answers-open', e => events.push(plain(e.payload)));
  await flush();
  assert.deepStrictEqual(events, [{ id: ID }]);
});

test('отметки просмотра соседнего приложения запись своей не затирает', async () => {
  const p = shimPage(undefined, { role: 'picker', stored: { 'answer.seen': '{"a":1,"gone":1}' } });
  const seen = await p.invoke('load_seen');
  p.store.set('answer.seen', '{"a":1,"gone":1,"neighbour":5}');
  delete seen.gone;
  seen.b = 2;
  await p.invoke('save_seen', { seen });
  seen.a = 0; // Mark unread отматывает назад
  await p.invoke('save_seen', { seen });
  assert.deepStrictEqual(JSON.parse(p.store.get('answer.seen')), { a: 0, neighbour: 5, b: 2 });
});
