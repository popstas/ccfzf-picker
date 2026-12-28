'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ChatPage = require('../frontend-src/chat-page');
const UiState = require('../frontend-src/ui-state');

// Время в тестах — местное: страница показывает местное, и пояс машины не важен.
const at = (day, hours, minutes) => new Date(2030, 0, day, hours, minutes).getTime() / 1000;
const NOW = at(12, 15, 0);

const side = (id, extra) => ({ id, name: `name-${id}`, live: true, task: null, ...extra });
const pair = (a, b, extra) => ({
  a: typeof a === 'string' ? side(a) : a, b: typeof b === 'string' ? side(b) : b,
  count: 2, at: at(12, 9, 5), snippet: 'start of the last one', related: false, ...extra,
});
const letter = (from, text, extra) => ({ id: `${from}-${text}`, at: at(12, 9, 5), from, text, hit: false, ...extra });
const count = (text, what) => text.split(what).length - 1;

test('строка пары: имена, задачи, время, число писем и начало последнего', () => {
  const html = ChatPage.pairsHtml([pair(side('a', { task: 'paint the fence' }), side('b', { task: 'buy paint' }))], 'a|b', NOW);
  for (const part of ['name-a', 'name-b', 'paint the fence', 'buy paint', '>09:05<', '>2<', 'start of the last one']) {
    assert.ok(html.includes(part), part);
  }
  assert.match(html, /class="pair sel" data-key="a\|b"/);
  assert.ok(!html.includes('data-session'), 'клик по строке выбирает пару, а не поднимает окно');
});

test('вчерашняя пара названа датой, а не временем', () => {
  assert.ok(ChatPage.pairsHtml([pair('a', 'b', { at: at(11, 23, 40) })], null, NOW).includes('>11.01<'));
});

test('общая задача — одной строкой на пару', () => {
  const html = ChatPage.pairsHtml([pair(side('a', { task: 'one task' }), side('b', { task: 'one task' }))], null, NOW);
  assert.strictEqual(count(html, '>one task<'), 1);
});

test('письма a слева, b справа, между днями дата', () => {
  const html = ChatPage.threadHtml(pair('a', 'b'), [
    letter('a', 'first', { at: at(11, 23, 25) }),
    letter('b', 'second', { at: at(11, 23, 26) }),
    letter('a', 'third', { at: at(12, 0, 4) }),
  ]);
  assert.deepStrictEqual([...html.matchAll(/class="msg (from-[ab])"/g)].map(m => m[1]), ['from-a', 'from-b', 'from-a']);
  assert.deepStrictEqual([...html.matchAll(/class="day">([^<]*)</g)].map(m => m[1]), ['11.01', '12.01']);
  assert.ok(html.includes('>23:25<') && html.includes('>00:04<'));
});

test('HTML в имени, задаче, начале письма и тексте виден текстом', () => {
  const evil = side('a', { name: '<img src=x>', task: '<b>task</b>' });
  const p = pair(evil, 'b', { snippet: '</script><script>alert(1)</script>' });
  const html = ChatPage.pairsHtml([p], null, NOW) + ChatPage.threadHtml(p, [letter('a', '</script><img src=y onerror=z>')]);
  assert.ok(!/<(img|script|b)[\s>]/i.test(html), html);
  assert.ok(!html.includes('</script>'));
  assert.ok(html.includes('&lt;/script&gt;') && html.includes('&lt;img src=x&gt;'));
});

test('имя живой сессии кликается, закрытой — нет', () => {
  const html = ChatPage.threadHtml(pair('a', side('b', { live: false })), [letter('a', 'x'), letter('b', 'y')]);
  // Шапка и письмо живой — два раза, закрытой — ни разу.
  assert.strictEqual(count(html, 'data-session="a"'), 2);
  assert.strictEqual(count(html, 'data-session="b"'), 0);
  assert.strictEqual(count(html, '>name-b<'), 2);
});

test('слова поиска подсвечены и разметку не ломают', () => {
  const html = ChatPage.threadHtml(pair('a', 'b'),
    [letter('a', '**Strong** code `strong`, [link](https://example.org/strong) & amp; Ещё', { hit: true })],
    ['strong', 'amp', 'еще', 'href']);
  assert.ok(html.includes('<mark>Strong</mark></strong>'));
  assert.ok(html.includes('<code><mark>strong</mark></code>'));
  assert.ok(html.includes('data-url="https://example.org/strong"'), 'атрибут не тронут');
  assert.ok(html.includes('&amp; <mark>amp</mark>;'), 'сущность &amp; цела');
  assert.ok(html.includes('<mark>Ещё</mark>'), 'е и ё — одна буква');
  assert.match(html, /class="msg from-a hit"/);
});

test('слово со знаками регулярки не роняет подсветку', () => {
  const html = ChatPage.threadHtml(pair('a', 'b'), [letter('a', 'see a.b(c) here')], ['a.b(c)', '[', '+']);
  assert.ok(html.includes('<mark>a.b(c)</mark>'));
});

test('выбранная пара остаётся выбранной после перестановки, пропавшая — первая', () => {
  const [ab, cd, ef] = [pair('a', 'b'), pair('c', 'd'), pair('e', 'f')];
  assert.strictEqual(ChatPage.nextPair([cd, ab], 'a|b', 0), 'a|b');
  assert.strictEqual(ChatPage.nextPair([cd, ef], 'a|b', 0), 'c|d');
  assert.strictEqual(ChatPage.nextPair([cd, ef], null, 0), 'c|d');
  assert.strictEqual(ChatPage.nextPair([], 'a|b', 0), null);
});

test('стрелки ходят по парам и не выходят за края', () => {
  const pairs = [pair('a', 'b'), pair('c', 'd'), pair('e', 'f')];
  assert.strictEqual(ChatPage.nextPair(pairs, 'a|b', 1), 'c|d');
  assert.strictEqual(ChatPage.nextPair(pairs, 'a|b', -1), 'a|b');
  assert.strictEqual(ChatPage.nextPair(pairs, 'e|f', 1), 'e|f');
});

test('stickToEnd: у конца — прокрутить, выше — не трогать', () => {
  assert.strictEqual(ChatPage.stickToEnd(600, 400, 1000), true);
  assert.strictEqual(ChatPage.stickToEnd(590, 400, 1000), true);
  assert.strictEqual(ChatPage.stickToEnd(300, 400, 1000), false);
  assert.strictEqual(ChatPage.stickToEnd(0, 400, 300), true, 'короткая переписка');
});

test('пусто, ничего не найдено, старый ccfzf, прочий отказ', () => {
  const empty = { data: { pairs: [], messages: [], more: false } };
  assert.strictEqual(ChatPage.statusText(empty, { query: '', host: 'box' }), 'No messages');
  assert.strictEqual(ChatPage.statusText(empty, { query: 'fence', host: 'box' }), 'Nothing found');
  assert.strictEqual(ChatPage.statusText({ data: { pairs: [pair('a', 'b')] } }, { query: '', host: 'box' }), '');
  const old = 'Update ccfzf on box: it has no --messages';
  assert.strictEqual(ChatPage.statusText({ error: 'update ccfzf' }, { query: '', host: 'box' }), old);
  assert.strictEqual(ChatPage.statusText({ error: 'ccfzf: unknown option --messages' }, { query: '', host: 'box' }), old);
  assert.strictEqual(ChatPage.statusText({ error: 'ssh: no route' }, { query: '', host: 'box' }), 'ssh: no route');
});

// Первый `ccfzf --messages` на машине идёт до 20 с.
test('пока ответа нет — Loading, а не пустота и не No messages', () => {
  assert.strictEqual(ChatPage.statusText(null, { query: '', host: 'box' }), 'Loading…');
  assert.strictEqual(ChatPage.statusText(null, { query: 'fence', host: 'box' }), 'Loading…');
});

test('источник — sshHost, без него местный', () => {
  assert.strictEqual(ChatPage.sourceOf({ sshHost: ' user@box ' }), 'user@box');
  assert.strictEqual(ChatPage.sourceOf({ sshHost: '' }), 'local');
  assert.strictEqual(ChatPage.sourceOf(null), 'local');
});

test('запрос по контракту ccfzf --messages', () => {
  assert.deepStrictEqual(ChatPage.requestOf({ related: false, query: ' fence ', selected: 'a|b', limit: 200 }),
    { related: false, query: 'fence', limit: 200, pair: ['a', 'b'] });
  assert.deepStrictEqual(ChatPage.requestOf({ related: true, query: '', selected: null, limit: 400 }),
    { related: true, query: '', limit: 400 });
});

/** Таймеры под рукой теста: `tick` исполняет заведённый. */
function fakeTimers() {
  let next = null;
  return {
    setTimeout: (run, ms) => { next = { run, ms }; return next; },
    clearTimeout: (t) => { if (t === next) next = null; },
    pending: () => next?.ms ?? null,
    tick() { const t = next; next = null; t.run(); },
  };
}
function fakeFeed() {
  const timers = fakeTimers();
  const asked = [];
  const shown = [];
  const feed = ChatPage.feed(
    () => new Promise((resolve, reject) => asked.push({ resolve, reject })),
    reply => shown.push(reply), 5000, timers);
  const settle = () => new Promise(resolve => setImmediate(resolve));
  return { feed, timers, asked, shown, settle };
}

test('опрос — через 5 с после прошлого ответа', async () => {
  const { feed, timers, asked, shown, settle } = fakeFeed();
  feed.refresh();
  assert.strictEqual(asked.length, 1);
  assert.strictEqual(timers.pending(), null, 'пока ответа нет, таймера нет');
  asked[0].resolve('one');
  await settle();
  assert.deepStrictEqual(shown, [{ data: 'one' }]);
  assert.strictEqual(timers.pending(), 5000);
  timers.tick();
  asked[1].reject('no link');
  await settle();
  assert.deepStrictEqual(shown[1], { error: 'no link' });
  assert.strictEqual(timers.pending(), 5000, 'после отказа опрос идёт дальше');
});

test('опоздавший ответ на прежний запрос отброшен, новый идёт за ним', async () => {
  const { feed, asked, shown, settle } = fakeFeed();
  feed.refresh();
  feed.refresh();   // сменили пару или поиск
  feed.refresh();
  assert.strictEqual(asked.length, 1, 'по одному запросу в полёте');
  asked[0].resolve('old pair');
  await settle();
  assert.deepStrictEqual(shown, []);
  assert.strictEqual(asked.length, 2);
  asked[1].resolve('new pair');
  await settle();
  assert.deepStrictEqual(shown, [{ data: 'new pair' }]);
});

test('погашенное окно не спрашивает и опоздавшее не рисует', async () => {
  const { feed, timers, asked, shown, settle } = fakeFeed();
  feed.refresh();
  asked[0].resolve('one');
  await settle();
  feed.stop();
  assert.strictEqual(timers.pending(), null);
  feed.refresh();
  feed.stop();
  asked[1].resolve('two');
  await settle();
  assert.deepStrictEqual(shown, [{ data: 'one' }]);
  assert.strictEqual(timers.pending(), null);
});

test('ui.json: chat по умолчанию — только чужие, свой ключ у своего окна', () => {
  assert.deepStrictEqual(UiState.normalizeUiState({}, { toggles: {} }).chat, { related: false, zoom: 100 });
  assert.deepStrictEqual(UiState.normalizeUiState({ chat: { related: true, zoom: 130 } }, { toggles: {} }).chat,
    { related: true, zoom: 130 });
  assert.deepStrictEqual(UiState.normalizeUiState({ chat: { related: 'yes' } }, { toggles: {} }).chat,
    { related: false, zoom: 100 });
  const ui = { chat: { related: true, zoom: 100 }, sort: 'name' };
  assert.deepStrictEqual(UiState.ownedUi('chat', ui), { chat: ui.chat });
  assert.ok(!('chat' in UiState.ownedUi('picker', ui)), 'список не затирает настройки чата');
});

test('страница грузит соседей раньше chat-page и читает только своё', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'chat.html'), 'utf8');
  const tags = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
  assert.ok(tags.indexOf('picker-answers.js') < tags.indexOf('chat-page.js'));
  const prepare = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'prepare-frontend.js'), 'utf8');
  assert.ok(prepare.includes("'frontend-src/chat-page.js'") && prepare.includes("'chat.html'"));
});

// ── открытие на паре: конверт или строка письма списка ─────────────────────

const vm = require('node:vm');

/** Настоящий скрипт chat.html на подставных узлах и Tauri. */
async function chatWindow({ pairInRust = null } = {}) {
  const html = fs.readFileSync(path.join(__dirname, '..', 'chat.html'), 'utf8');
  const script = html.match(/<script>\n\(function \(\) \{[\s\S]*?<\/script>/)[0].replace(/^<script>|<\/script>$/g, '');
  const nodes = {};
  const scrolled = [];
  const node = id => (nodes[id] ||= {
    innerHTML: '', textContent: '', value: '', hidden: false, scrollTop: 0, clientHeight: 100, scrollHeight: 500,
    children: [], handlers: {},
    addEventListener(type, fn) { this.handlers[type] = fn; },
    querySelector(sel) {
      return sel === '.pair.sel' && this.innerHTML.includes('class="pair sel"')
        ? { scrollIntoView: () => scrolled.push(this.innerHTML.match(/class="pair sel" data-key="([^"]+)"/)[1]) }
        : null;
    },
    querySelectorAll: () => [], focus() {}, select() {},
  });
  const listeners = {};
  const requests = [];
  const rust = { pair: pairInRust };
  const invoke = (cmd, args) => {
    if (cmd === 'chat_messages') return new Promise(resolve => requests.push({ request: args.request, resolve }));
    if (cmd === 'chat_current') { const p = rust.pair; rust.pair = null; return Promise.resolve(p); }
    return Promise.resolve(cmd === 'load_config' ? {} : cmd === 'load_ui' ? {} : null);
  };
  const ctx = {
    document: { getElementById: node, activeElement: null, documentElement: { dataset: {} }, body: { style: { setProperty() {} } } },
    setTimeout, clearTimeout, navigator: {},
  };
  ctx.window = {
    ChatPage, UiState, PickerAnswers: require('../frontend-src/picker-answers'), ActionHotkey: {},
    addEventListener() {},
    __TAURI__: {
      core: { invoke },
      webviewWindow: {
        getCurrentWebviewWindow: () => ({
          listen: (name, fn) => { listeners[name] = fn; return Promise.resolve(); },
          isVisible: () => Promise.resolve(true),
        }),
      },
    },
  };
  vm.createContext(ctx);
  vm.runInContext(script, ctx, { filename: 'chat.html' });
  const settle = async () => { for (let i = 0; i < 10; i++) await new Promise(r => setImmediate(r)); };
  await settle();
  const pairs = [pair('a', 'b'), pair('c', 'd')];
  return {
    nodes, requests, rust, scrolled, settle,
    async answer(at = requests.length - 1, data) {
      const asked = requests[at].request.pair;
      requests[at].resolve(data || { pairs, more: false, messages: asked ? [letter(asked[0], `letters of ${asked.join('|')}`)] : [] });
      await settle();
    },
    async fire(name) { await listeners[name]?.({}); await settle(); },
    async type(text) {
      node('query').value = text;
      node('query').handlers.input();
      await new Promise(r => setTimeout(r, 450));
      await settle();
    },
  };
}
const last = w => JSON.parse(JSON.stringify(w.requests.at(-1).request));
const selected = w => w.nodes.pairs.innerHTML.match(/class="pair sel" data-key="([^"]+)"/)?.[1];

test('свежее окно берёт пару у Rust и открывает её на последнем письме', async () => {
  const w = await chatWindow({ pairInRust: 'c|d' });
  assert.deepStrictEqual(last(w).pair, ['c', 'd']);
  await w.answer();
  // Поздние запросы за той же парой отвечают так же.
  if (w.requests.length > 1) await w.answer();
  assert.strictEqual(selected(w), 'c|d');
  assert.match(w.nodes.thread.innerHTML, /letters of c\|d/);
  assert.strictEqual(w.nodes.thread.scrollTop, w.nodes.thread.scrollHeight);
  assert.deepStrictEqual(w.scrolled, ['c|d'], 'список пар прокручен к ней один раз');
  assert.strictEqual(w.rust.pair, null);
});

test('открытое окно с поиском и на другой паре: поиск пуст, пара нужная, прежний ответ её не сбивает', async () => {
  const w = await chatWindow();
  await w.answer();
  await w.answer();
  assert.strictEqual(selected(w), 'a|b');
  await w.type('fence');
  const stale = w.requests.length - 1;
  assert.strictEqual(last(w).query, 'fence');
  w.rust.pair = 'c|d';
  await w.fire('chat-pair');
  assert.strictEqual(w.nodes.query.value, '');
  // Ответ на запрос с поиском приходит после просьбы — он отбрасывается.
  await w.answer(stale);
  assert.deepStrictEqual([last(w).query, last(w).pair], ['', ['c', 'd']]);
  await w.answer();
  assert.strictEqual(selected(w), 'c|d');
  assert.match(w.nodes.thread.innerHTML, /letters of c\|d/);
  assert.doesNotMatch(w.nodes.thread.innerHTML, /letters of a\|b/);
});

test('открытие без пары (кнопка, Ctrl+Shift+M) оставляет окно на прежней', async () => {
  const w = await chatWindow();
  await w.answer();
  await w.answer();
  await w.type('fence');
  await w.answer();
  const before = w.requests.length;
  await w.fire('picker-shown');
  assert.strictEqual(w.nodes.query.value, 'fence');
  assert.ok(w.requests.length > before);
  assert.deepStrictEqual([last(w).query, last(w).pair], ['fence', ['a', 'b']]);
});

test('конверт на паре, которой в окне ещё нет: Loading, а не прежнее Nothing found и не пустота', async () => {
  const w = await chatWindow();
  await w.answer();
  await w.answer();
  await w.type('fence');
  await w.answer(undefined, { pairs: [], messages: [], more: false });
  assert.strictEqual(w.nodes.empty.textContent, 'Nothing found');
  w.rust.pair = 'c|d';
  await w.fire('chat-pair');
  assert.strictEqual(w.nodes.empty.textContent, 'Loading…');
  assert.strictEqual(w.nodes.empty.hidden, false);
});
