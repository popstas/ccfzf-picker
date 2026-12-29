// Picker на телефоне: вся страница (shim.js, модули, sessions.html) исполняется в vm с
// подставным DOM, и проверяется то, что уходит службе.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'sessions.html'), 'utf8');
const SHIM = fs.readFileSync(path.join(ROOT, 'web', 'shim.js'), 'utf8');
const MODULES = [...HTML.matchAll(/<script src="([^"]+)"><\/script>/g)]
  .map(m => [m[1], fs.readFileSync(path.join(ROOT, 'frontend-src', m[1]), 'utf8')]);
const PAGE = HTML.match(/<script>\n([\s\S]*?)<\/script>/g).at(-1).replace(/^<script>|<\/script>$/g, '');

const flush = () => new Promise(resolve => setTimeout(resolve, 10));
const plain = value => (value === undefined ? value : JSON.parse(JSON.stringify(value)));
const UUID = n => `0f8fad5b-d9cb-469f-a165-7086772895${n}`;

/** Элемент, которому всё можно: помнит слушателей, классы и что в него записали. */
function element(log) {
  const listeners = {};
  const classes = new Set();
  const found = {};
  const node = {
    listeners, classes, value: '', textContent: '', innerHTML: '', hidden: false, dataset: {}, children: [], childNodes: [],
    scrollTop: 0, scrollHeight: 0, clientHeight: 0, offsetHeight: 0, offsetWidth: 0,
    style: { setProperty() {}, removeProperty() {} },
    classList: {
      add: (...c) => c.forEach(x => classes.add(x)),
      remove: (...c) => c.forEach(x => classes.delete(x)),
      toggle: (c, on = !classes.has(c)) => { classes[on ? 'add' : 'delete'](c); return on; },
      contains: c => classes.has(c),
    },
    addEventListener: (name, fn) => { (listeners[name] ||= []).push(fn); },
    querySelector: sel => (found[sel] ||= element(log)),
    querySelectorAll: () => [],
    getAttribute: () => null,
    closest: () => null,
    contains: () => false,
    getBoundingClientRect: () => ({ x: 0, y: 0, top: 0, left: 0, width: 0, height: 0, bottom: 0, right: 0 }),
    focus: () => { if (node.name) log.focused.push(node.name); },
    select: () => { if (node.name) log.focused.push(node.name); },
    click: () => log.links.push({ href: node.href, target: node.target, rel: node.rel }),
  };
  for (const noop of ['setAttribute', 'removeAttribute', 'toggleAttribute', 'append', 'appendChild', 'prepend', 'remove', 'replaceChildren', 'replaceWith', 'insertBefore', 'insertAdjacentHTML', 'removeChild', 'blur', 'setSelectionRange', 'scrollIntoView', 'removeEventListener', 'setPointerCapture', 'releasePointerCapture']) node[noop] = () => {};
  return node;
}

const NOW = Math.floor(Date.now() / 1000);
const session = (id, title, extra = {}) => ({
  id, title, cwd: `/srv/demo/${title}`, projectCwd: `/srv/demo/${title}`, live: true, kind: 'interactive',
  pid: 1, mtime: NOW - 60, ...extra,
  agent: { updated: NOW - 60, state: 'idle', ...extra.agent },
});
const STATE = {
  generated: NOW,
  sessions: [
    session(UUID(1), 'asks-one', { agent: { state: 'question', asks: true }, window: { host: 'pc', pid: 7 },
      task: { text: 'Ship the phone view', more: 1 } }),
    session(UUID(2), 'busy-one', { agent: { state: 'active' }, window: { host: 'pc', pid: 8 } }),
    session(UUID(3), 'closed-one', { live: false, pid: 0 }),
    session(UUID(5), 'child-one', { headId: UUID(2), agent: { state: 'active' }, window: { host: 'pc', pid: 9 } }),
  ],
  projects: [{ path: '/srv/demo/web shop', name: 'web shop', sessions: 1, live: 0, mtime: NOW - 60 }],
  windowHosts: [{ host: 'pc', pid: 1, canFocus: true, http: { port: 9722 } }],
};

/** Страница Picker целиком. `requests` — всё, что ушло службе. */
async function pickerPage({ stored = {}, config = { taskStatusShow: false, windowHost: 'pc' }, state = STATE } = {}) {
  // Что отдаёт следующий опрос; тест меняет его на ходу.
  const feed = { state };
  const log = { requests: [], links: [], focused: [] };
  const store = new Map(Object.entries(stored));
  const ids = {};
  const byId = id => (ids[id] ||= Object.assign(element(log), { name: id }));
  const docListeners = {};
  const on = (name, fn) => { (docListeners[name] ||= []).push(fn); };
  const timers = [];
  const document = {
    visibilityState: 'visible', activeElement: null,
    currentScript: { dataset: { role: 'picker' } },
    body: element(log), documentElement: element(log),
    getElementById: byId,
    querySelector: sel => byId(sel),
    querySelectorAll: () => [],
    createElement: () => element(log),
    createDocumentFragment: () => element(log),
    addEventListener: on,
    removeEventListener: () => {},
    hasFocus: () => true,
    getSelection: () => null,
    listeners: docListeners,
  };
  const ctx = {
    console, document, URLSearchParams, URL, AbortSignal,
    navigator: { platform: 'Linux armv8l', userAgent: 'Android', clipboard: { writeText: async () => {} } },
    localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) },
    location: { assign: () => {}, hash: '', pathname: '/picker/' },
    history: { replaceState: () => {} },
    matchMedia: () => ({ matches: false, addEventListener: () => {} }),
    addEventListener: on,
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    getSelection: () => null,
    requestAnimationFrame: fn => setTimeout(fn, 0),
    ResizeObserver: class { observe() {} },
    MutationObserver: class { observe() {} },
    // Отложенное на ноль исполняется, таймеры подольше тесту не нужны.
    setTimeout: (fn, ms) => (ms ? 0 : setTimeout(fn, 0)),
    clearTimeout: () => {}, clearInterval: () => {},
    setInterval: (fn) => { timers.push(fn); return 1; },
    fetch: async (url, init) => {
      const sent = JSON.parse(init.body);
      log.requests.push(sent);
      const value = sent.cmd === 'poll_now' ? { state: feed.state, error: '' } : sent.cmd === 'load_config' ? config : null;
      return { status: 200, ok: true, json: async () => ({ ok: true, value }) };
    },
  };
  ctx.window = ctx;
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(SHIM, ctx, { filename: 'shim.js' });
  for (const [file, code] of MODULES) vm.runInContext(code, ctx, { filename: file });
  vm.runInContext(PAGE, ctx, { filename: 'sessions.html' });
  for (const fn of docListeners.DOMContentLoaded) fn();
  for (let i = 0; i < 5; i++) await flush();

  const run = code => vm.runInContext(code, ctx);
  const list = byId('list');
  const fire = async (node, name, event) => {
    for (const fn of node.listeners[name] || []) fn({ preventDefault() {}, stopPropagation() {}, detail: 1, button: 0, ...event });
    await flush();
  };
  /** Событие по строке списка: `find` — условие на строку, `also` — что ещё под пальцем. */
  const row = async (name, find, also = []) => {
    const index = run(`rows.findIndex(${find})`);
    assert.ok(index >= 0, `строки нет: ${find}`);
    const node = { dataset: { index: String(index) } };
    await fire(list, name, {
      target: { closest: sel => (sel === '.row' || sel === '.row, .subagent-row' || also.includes(sel) ? node : null) },
    });
  };
  return {
    ...log, ctx, store, run, fire, row, list, byId, feed,
    message: () => byId('message').textContent,
    sent: () => plain(log.requests.map(r => r.cmd)),
    tap: (find, also) => row('click', find, also),
    hold: find => row('contextmenu', find),
    menu: () => plain(run('menuOpen ? menuActions.map(a => a.id) : []')),
    async pick(id) {
      const index = run(`menuActions.findIndex(a => a.id === ${JSON.stringify(id)})`);
      const node = { dataset: { index: String(index) } };
      await fire(byId('actions-list'), 'click', { target: { closest: () => node } });
    },
    async type(text) {
      byId('search').value = text;
      await fire(byId('search'), 'input', {});
    },
    async poll() {
      for (const fn of timers) fn();
      await flush();
    },
    async bar(cls) {
      const button = element(log);
      button.classList.add(cls);
      await fire(byId('phone-bar'), 'click', { target: { closest: () => button } });
    },
  };
}

const bySession = n => `r => r.id === ${JSON.stringify(UUID(n))}`;
const onlyRead = cmds => cmds.filter(cmd => cmd !== 'poll_now' && cmd !== 'load_config');

test('старт, три опроса и возврат из фона — к службе только poll_now и load_config', async () => {
  const p = await pickerPage();
  for (let i = 0; i < 3; i++) await p.poll();
  await p.fire(p.ctx.document, 'visibilitychange', {});
  assert.ok(p.run('rows.length') > 0, p.message());
  assert.deepStrictEqual(onlyRead(p.sent()), []);
  assert.ok(p.sent().filter(c => c === 'poll_now').length >= 4);
});

test('клавиатура сама не выскакивает: поиск в фокус не берётся', async () => {
  const p = await pickerPage();
  assert.ok(!p.focused.includes('search'), p.focused.join());
  await p.hold(bySession(1));
  await p.fire(p.byId('actions-backdrop'), 'click', { target: p.byId('actions-backdrop') });
  assert.ok(!p.focused.includes('search'), p.focused.join());
});

test('строка телефона — имя, возраст и проект; «?» и широкой разметки нет', async () => {
  const p = await pickerPage();
  const html = p.run("rendered.html.join('')");
  assert.ok(html.includes('asks-one') && !html.includes('answer-btn') && !html.includes('>?<'), html);
  for (const cls of ['usage', 'winhost', 'summary', 'prompt']) assert.ok(!html.includes(`class="${cls}`), cls);
  assert.strictEqual(p.message(), '');
  assert.ok(p.ctx.document.body.classList.contains('picker'));
});

test('касание ждущей строки открывает её Answer', async () => {
  const p = await pickerPage();
  await p.tap(bySession(1));
  const link = { href: `/answer/#id=${UUID(1)}`, target: '_blank', rel: 'noopener' };
  assert.deepStrictEqual(plain(p.links), [link]);
  assert.deepStrictEqual(onlyRead(p.sent()), []);
});

test('касание живой не ждущей и закрытой строки тоже открывает Answer', async () => {
  const p = await pickerPage();
  await p.tap(bySession(2));
  await p.type('closed');
  await p.tap(bySession(3));
  assert.deepStrictEqual(p.links.map(l => l.href), [`/answer/#id=${UUID(2)}`, `/answer/#id=${UUID(3)}`]);
  assert.deepStrictEqual(onlyRead(p.sent()), []);
});

test('долгое касание — только answer, seen или unread, raise и info', async () => {
  const p = await pickerPage();
  await p.hold(bySession(1));
  const menu = p.menu();
  assert.deepStrictEqual(menu.filter(id => !['seen', 'unread'].includes(id)), ['answer', 'raise', 'info']);
  assert.ok(menu.some(id => id === 'seen' || id === 'unread'), menu.join());
});

test('пункты меню: raise поднимает окно, seen и unread уходят службе, answer — ссылкой', async () => {
  for (const [id, cmd] of [['raise', 'focus_window'], ['seen', 'seen_session'], ['unread', 'unread_session'], ['info', null]]) {
    const p = await pickerPage();
    await p.hold(bySession(1));
    if (!p.menu().includes(id)) {
      // Непрочитанной строке предлагают `seen`; `unread` появляется после него.
      await p.pick('seen');
      await p.hold(bySession(1));
      p.requests.length = 0;
    }
    await p.pick(id);
    assert.deepStrictEqual(onlyRead(p.sent()), cmd ? [cmd] : [], id);
  }
});

test('на строке с окном нет ни одного лишнего действия: имя, значок, Shift, Enter, перетаскивание', async () => {
  const p = await pickerPage();
  for (const also of [['.name'], ['.win'], ['.comment']]) await p.tap(bySession(2), also);
  await p.row('click', bySession(2));
  await p.fire(p.list, 'click', { shiftKey: true, target: { closest: sel => (sel === '.row, .subagent-row' ? { dataset: { index: '1' } } : null) } });
  for (const key of ['Enter', 'ArrowDown']) {
    for (const fn of p.ctx.document.listeners?.keydown || []) fn({ key });
    await p.fire(p.byId('search'), 'keydown', { key });
  }
  await p.row('pointerdown', 'r => r.kind === "section"');
  assert.strictEqual(p.run('drag'), null);
  assert.deepStrictEqual(onlyRead(p.sent()), []);
});

test('заголовок секции сворачивается, черновики Ask и Answer запись списка не трогает', async () => {
  const ui = { ask: { drafts: { '/srv/demo/web-shop': { text: 'недописанное', at: Date.now() } } }, answersDrafts: { x: { text: 'ответ', at: Date.now() } } };
  const p = await pickerPage({ stored: { 'answer.ui': JSON.stringify(ui) } });
  const before = p.run('rows.length');
  await p.tap('r => r.kind === "section"');
  assert.ok(p.run('rows.length') < before);
  const saved = JSON.parse(p.store.get('answer.ui'));
  assert.ok(saved.collapsed);
  assert.deepStrictEqual([saved.ask, saved.answersDrafts], [ui.ask, ui.answersDrafts]);
  assert.deepStrictEqual(onlyRead(p.sent()), []);
});

test('проект открывается в Ask, поиск `*` на телефоне не работает, + Task и Refresh', async () => {
  const p = await pickerPage();
  await p.type('/p web');
  const project = p.run("rendered.html.join('')");
  assert.ok(project.includes('web shop') && !project.includes('class="count'), project);
  await p.tap('r => r.kind === "project"');
  await p.bar('pb-task');
  assert.deepStrictEqual(plain(p.links.map(l => l.href)), ['/ask/#cwd=%2Fsrv%2Fdemo%2Fweb%20shop', '/ask/']);
  await p.type('*web');
  assert.strictEqual(p.message(), 'not available on the phone');
  p.requests.length = 0;
  await p.bar('pb-refresh');
  assert.deepStrictEqual(p.sent(), ['poll_now']);
});

test('снимок не восстанавливается, `/a` уходит в приложение Answer', async () => {
  const p = await pickerPage();
  p.run("rows.push({ kind: 'snapshot', id: 's1' })");
  await p.tap('r => r.kind === "snapshot"');
  assert.strictEqual(p.message(), 'not available on the phone');
  await p.type('/a ');
  assert.deepStrictEqual(plain(p.links.map(l => l.href)), ['/answer/']);
  assert.deepStrictEqual(onlyRead(p.sent()), []);
});

test('без WINDOW_HOST пункта raise нет', async () => {
  const p = await pickerPage({ config: { taskStatusShow: false, windowHost: '' } });
  await p.hold(bySession(1));
  assert.ok(!p.menu().includes('raise'), p.menu().join());
});

// ── `picker-select`: клик по имени сессии в Answer ──────────────────────────

const select = (p, id) => p.run(`selectSession(${JSON.stringify(id)})`);

test('picker-select ставит выбор на названную сессию, не только на первую', async () => {
  const p = await pickerPage();
  select(p, UUID(2));
  assert.strictEqual(p.run('rows[active].id'), UUID(2));
  assert.strictEqual(p.byId('search').value, '');
  assert.match(PAGE, /await listen\('picker-select', \(event\) => selectSession\(event\.payload\)\);/);
});

test('спрятанная строка: имя встаёт в поиск, среди тёзок выбирается по id', async () => {
  const twin = session(UUID(4), 'closed-one', { live: false, pid: 0 });
  const p = await pickerPage({ state: { ...STATE, sessions: [...STATE.sessions, twin] } });
  assert.ok(!p.run(`rows.some(r => r.id === ${JSON.stringify(UUID(4))})`), 'строка не спрятана — тест сторожит не то');
  select(p, UUID(4));
  assert.ok(p.byId('search').value.startsWith('closed-one'), p.byId('search').value);
  assert.strictEqual(p.run('rows[active].id'), UUID(4));
});

test('сессии в списке нет — список без запроса и причина в статуслайне', async () => {
  const p = await pickerPage();
  select(p, UUID(9));
  assert.strictEqual(p.byId('search').value, '');
  assert.strictEqual(p.message(), 'Session is not in the list');
});

test('холодный список: выбор ждёт первого состояния', async () => {
  const p = await pickerPage({ state: null });
  select(p, UUID(2));
  p.feed.state = STATE;
  await p.poll();
  assert.strictEqual(p.run('rows[active].id'), UUID(2));
});

test('следующий показ не помнит прошлый id', async () => {
  const p = await pickerPage({ state: null });
  select(p, UUID(2));
  p.run('beginShow()');
  p.feed.state = STATE;
  await p.poll();
  assert.notStrictEqual(p.run('rows[active].id'), UUID(2));
});

test('после запроса в прошлом показе выбор не съезжает на следующем опросе', async () => {
  // Окна только у нижних трёх: под запросом видны все шесть, без него — отсев.
  const jobs = [1, 2, 3, 4, 5, 6].map(n => session(UUID(n), `job-${n}`,
    { mtime: NOW - 60 * n, ...(n > 3 && { window: { host: 'pc', pid: n } }) }));
  const p = await pickerPage({ state: { ...STATE, sessions: jobs } });
  p.run('toggles.onlyWindow = true; regroup()');
  await p.type('job');
  p.run('beginShow()');
  select(p, UUID(5));
  assert.strictEqual(p.run('rows[active].id'), UUID(5));
  p.run('regroup()');
  assert.strictEqual(p.run('rows[active].id'), UUID(5));
});

// ── вид списка: группы, задача заголовком, дерево head ──────────────────────

const markup = p => p.run("rendered.html.join('')");
/** Разметка строки сессии с этим именем. */
const lineOf = (p, name) => p.run('rendered.html').find(h => h.includes('class="row session') && h.includes(name));
const withPhone = phone => ({ stored: { 'answer.ui': JSON.stringify({ phone }) } });

test('по умолчанию на телефоне — группы по статусу', async () => {
  const p = await pickerPage();
  assert.ok(markup(p).includes('Needs you') && markup(p).includes('Working'), markup(p));
});

test('задача встаёт заголовком, имя и проект — под ней; без задачи строка прежняя', async () => {
  const p = await pickerPage();
  const titled = lineOf(p, 'asks-one');
  assert.match(titled, /class="row session task-title/);
  assert.match(titled, /<span class="label ttl"[^>]*>Ship the phone view<\/span><span class="more">\+1<\/span>/);
  assert.match(titled, /<div class="cwd">asks-one(<| · )/);
  assert.ok(!titled.includes('class="task"'), titled);
  const plainRow = lineOf(p, 'busy-one');
  assert.match(plainRow, /<span class="label">busy-one<\/span>/);
  assert.ok(!plainRow.includes('task-title') && !plainRow.includes('ttl'), plainRow);
});

test('дочерняя сессия стоит под родителем с отступом; без родителя в выдаче — без отступа', async () => {
  const p = await pickerPage();
  assert.match(lineOf(p, 'child-one'), /tree-child[^>]*style="--depth: 1"/);
  assert.ok(p.run(`rows.findIndex(${bySession(5)}) > rows.findIndex(${bySession(2)})`));
  await p.type('child-one');
  assert.ok(!lineOf(p, 'child-one').includes('tree-child'), lineOf(p, 'child-one'));
});

test('выбор телефона: группы по машине и задача мелким', async () => {
  const p = await pickerPage(withPhone({ group: 'machine', title: false }));
  assert.ok(!markup(p).includes('Needs you') && !markup(p).includes(' ttl'), markup(p));
  assert.match(lineOf(p, 'asks-one'), /<span class="label">asks-one<\/span>.*class="task"/);
});

test('мусор в выборе телефона — вид по умолчанию', async () => {
  for (const phone of ['x', 7, { group: 'nope', title: 'no' }, null]) {
    const p = await pickerPage(withPhone(phone));
    assert.ok(markup(p).includes('Needs you') && lineOf(p, 'asks-one').includes(' ttl'), JSON.stringify(phone));
  }
});

test('группы по типу проекта: сессии без типа и без задачи рисуются', async () => {
  const p = await pickerPage(withPhone({ group: 'projectType', title: true }));
  assert.ok(lineOf(p, 'busy-one') && !markup(p).includes('undefined'), markup(p));
});

// ── кнопка View ─────────────────────────────────────────────────────────────

const VIEW_IDS = ['view:group:status', 'view:group:projectType', 'view:group:machine', 'view:title'];
const menuText = p => p.byId('actions-list').innerHTML;
/** Подписи пунктов с галкой. */
const checked = p => [...menuText(p).matchAll(/<span class="action-icon">✓<\/span><span class="action-label">([^<]*)</g)].map(m => m[1]);
const phoneUi = p => JSON.parse(p.store.get('answer.ui')).phone;

test('View открывает меню: группировки с галкой у выбранной и задача заголовком', async () => {
  const p = await pickerPage();
  await p.bar('pb-view');
  assert.strictEqual(p.byId('actions-title').textContent, 'View');
  assert.deepStrictEqual(p.menu(), VIEW_IDS);
  for (const label of ['Group by: Status', 'Group by: Project type', 'Group by: Machine', 'Task as title: on']) {
    assert.ok(menuText(p).includes(label), label);
  }
  assert.deepStrictEqual(checked(p), ['Group by: Status']);
  assert.match(HTML, /<button type="button" class="pb-view">View<\/button>/);
});

test('выбор группировки применяется сразу, запоминается и черновики не стирает', async () => {
  const ui = { ask: { drafts: { '/srv/demo/x': { text: 'недописанное', at: Date.now() } } }, answersDrafts: { x: { text: 'ответ', at: Date.now() } } };
  const p = await pickerPage({ stored: { 'answer.ui': JSON.stringify(ui) } });
  await p.bar('pb-view');
  await p.pick('view:group:machine');
  assert.deepStrictEqual(p.menu(), []);
  assert.ok(!markup(p).includes('Needs you'), markup(p));
  assert.deepStrictEqual(phoneUi(p), { group: 'machine', title: true });
  const saved = JSON.parse(p.store.get('answer.ui'));
  assert.deepStrictEqual([saved.ask, saved.answersDrafts], [ui.ask, ui.answersDrafts]);
  assert.deepStrictEqual(onlyRead(p.sent()), []);
  // Перезагрузка страницы: выбор читается из того же хранилища.
  const again = await pickerPage({ stored: Object.fromEntries(p.store) });
  assert.ok(!markup(again).includes('Needs you'));
  await again.bar('pb-view');
  assert.deepStrictEqual(checked(again), ['Group by: Machine']);
});

test('Task as title переключает заголовок строки', async () => {
  const p = await pickerPage();
  await p.bar('pb-view');
  await p.pick('view:title');
  assert.ok(!markup(p).includes(' ttl'), markup(p));
  assert.deepStrictEqual(phoneUi(p), { group: 'status', title: false });
  await p.bar('pb-view');
  assert.ok(menuText(p).includes('Task as title: off'));
  await p.pick('view:title');
  assert.ok(lineOf(p, 'asks-one').includes(' ttl'));
  assert.deepStrictEqual(onlyRead(p.sent()), []);
});

test('опрос при открытом меню View его не закрывает и пункты не меняет', async () => {
  const p = await pickerPage();
  await p.bar('pb-view');
  p.feed.state = { ...STATE, generated: NOW + 1, sessions: STATE.sessions.slice(1) };
  await p.poll();
  assert.deepStrictEqual(p.menu(), VIEW_IDS);
  assert.strictEqual(p.byId('actions-title').textContent, 'View');
});
