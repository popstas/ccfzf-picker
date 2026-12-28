// Конверты переписки: пары из `ccfzf --messages` (поле `recent`) в разметке
// списка. Все сессии и письма здесь выдуманы.
const { test } = require('node:test');
const assert = require('node:assert');

const Letters = require('../frontend-src/session-letters');

const NOW = 1797000000;
const HOUR = 3600;
const side = (id, name, extra) => ({ id, name, live: true, task: null, ...extra });
const A = side('aaaa', 'alpha-head', { task: 'Fix the price import' });
const B = side('bbbb', 'beta-head', { task: 'Deploy queue' });

/** Пара с письмами: `letters` — [секунд назад, от кого, текст], старые раньше. */
function pair(a, b, letters = [[60, a, 'hello']]) {
  const list = letters.map(([ago, from, text]) => ({ at: NOW - ago, from: from.id, text }));
  return { a, b, at: list.at(-1)?.at ?? NOW, count: list.length, letters: list };
}

const of = (pairs, sid, keep = HOUR) => Letters.lettersOf(pairs, sid, NOW, keep);

test('направление у двух сторон пары противоположное, собеседник — другая сторона', () => {
  const pairs = [pair(A, B, [[120, B, 'первое'], [60, A, 'второе']])];
  const [fromA] = of(pairs, A.id);
  const [fromB] = of(pairs, B.id);
  assert.deepStrictEqual([fromA.dir, fromA.peer.name], ['out', 'beta-head']);
  assert.deepStrictEqual([fromB.dir, fromB.peer.name], ['in', 'alpha-head']);
  assert.strictEqual(fromA.key, 'aaaa|bbbb');
  assert.strictEqual(fromB.key, fromA.key);
  assert.deepStrictEqual(of(pairs, 'cccc'), []);
});

test('срок: письмо 59 минут назад стоит, 61 минуту — уже нет', () => {
  assert.strictEqual(of([pair(A, B, [[59 * 60, A, 'x']])], A.id).length, 1);
  assert.strictEqual(of([pair(A, B, [[61 * 60, A, 'x']])], A.id).length, 0);
});

test('собеседники идут свежими вперёд', () => {
  const C = side('cccc', 'gamma');
  const pairs = [pair(A, B, [[300, A, 'старое']]), pair(A, C, [[30, C, 'новое']])];
  assert.deepStrictEqual(of(pairs, A.id).map(i => i.peer.name), ['gamma', 'beta-head']);
});

test('ответ без letters (старый ccfzf) конвертов не даёт и не роняет', () => {
  const bare = { a: A, b: B, at: NOW, count: 1, snippet: 'hi' };
  assert.deepStrictEqual(of([bare], A.id), []);
  assert.deepStrictEqual(of(undefined, A.id), []);
  assert.strictEqual(Letters.pairColors(undefined).size, 0);
});

test('цвет пары один у обеих сторон и разный у шести пар с совпавшим хешем', () => {
  // Одна и та же сумма кодов по модулю — хеш у всех ключей один.
  const hashOf = key => [...key].reduce((s, ch) => (s * 31 + ch.charCodeAt(0)) % 997, 0) % 6;
  const same = [];
  for (let i = 0; same.length < 6 && i < 1000; i++) {
    const p = pair(A, side(`p${i}`, `peer-${i}`));
    if (hashOf(`${A.id}|p${i}`) === 0) same.push(p);
  }
  assert.strictEqual(same.length, 6);
  const colors = Letters.pairColors(same);
  assert.deepStrictEqual([...colors.values()].sort(), [0, 1, 2, 3, 4, 5]);
  // Порядок ответа на цвет не влияет.
  assert.deepStrictEqual(Letters.pairColors([...same].reverse()), colors);
  const [fromA] = of(same, A.id);
  const [fromPeer] = of(same, fromA.peer.id);
  assert.strictEqual(fromPeer.color, fromA.color);
  // Седьмой паре свободного цвета нет — она получает свой по хешу.
  assert.strictEqual(Letters.pairColors([...same, pair(A, B)]).size, 7);
});

test('четыре собеседника — три конверта и +1', () => {
  const pairs = ['b1', 'b2', 'b3', 'b4'].map((id, i) => pair(A, side(id, id), [[i + 1, A, 'x']]));
  const html = Letters.envelopesHtml(of(pairs, A.id));
  assert.strictEqual(html.match(/class="env c\d"/g).length, 3);
  assert.match(html, /class="env-more">\+1</);
  assert.deepStrictEqual([...html.matchAll(/data-pair="aaaa\|(b\d)"/g)].map(m => m[1]), ['b1', 'b2', 'b3']);
});

test('конверт несёт пару, свою сессию, стрелку и гасит подсказку строки', () => {
  const pairs = [pair(A, B, [[60, A, 'x']])];
  const out = Letters.envelopesHtml(of(pairs, A.id));
  const into = Letters.envelopesHtml(of(pairs, B.id));
  assert.match(out, /data-pair="aaaa\|bbbb"/);
  assert.match(out, /data-session="aaaa"/);
  assert.match(out, /↑/);
  assert.match(into, /data-session="bbbb"/);
  assert.match(into, /↓/);
  // Пустой title перебивает подсказку с путём у строки: она легла бы поверх своей.
  assert.match(out, /title=""/);
  assert.strictEqual(Letters.envelopesHtml([]), '');
});

test('строка письма: стрелка, имя собеседника, время и последнее письмо самой свежей пары', () => {
  const C = side('cccc', 'gamma');
  const pairs = [
    pair(A, B, [[200, B, 'давнее'], [100, A, 'поближе']]),
    pair(A, C, [[50, A, 'раньше'], [10, C, 'самое свежее']]),
  ];
  const html = Letters.lastLetterHtml(of(pairs, A.id), NOW);
  assert.match(html, /class="last-letter" data-pair="aaaa\|cccc"/);
  assert.match(html, /↓.*gamma.*[0-9]{2}:[0-9]{2}.*самое свежее/);
  assert.doesNotMatch(html, /поближе|давнее|раньше/);
  assert.strictEqual(Letters.lastLetterHtml([], NOW), '');
});

test('строка письма без стрелки, когда стрелки уже на конвертах', () => {
  const html = Letters.lastLetterHtml(of([pair(A, B)], A.id), NOW, false);
  assert.doesNotMatch(html, /[↑↓]/);
  assert.match(html, /beta-head/);
});

test('подсказка: имена пары, задача собеседника и три письма старыми вперёд', () => {
  const pairs = [pair(A, B, [[300, A, 'раз'], [200, B, 'два'], [100, A, 'три']])];
  const html = Letters.popHtml(of(pairs, A.id)[0], NOW);
  assert.match(html, /alpha-head ↔ beta-head · Deploy queue/);
  assert.match(html, /↑.*раз.*↓.*два.*↑.*три/s);
});

test('имя, задача и текст писем — только экранированными', () => {
  const evil = side('eeee', '<img src=x onerror=1>', { task: '<b>"task"</b>' });
  const pairs = [pair(A, evil, [[60, evil, '<script>alert(1)</script> & "q"']])];
  const items = of(pairs, A.id);
  const html = Letters.envelopesHtml(items) + Letters.lastLetterHtml(items, NOW) + Letters.popHtml(items[0], NOW);
  assert.doesNotMatch(html, /<img|<script|<b>/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /&lt;img/);
  assert.match(html, /&lt;b&gt;/);
});

/** Узел конверта: то, что подсказка берёт у настоящего. */
function env(pairKey, session, rect = { left: 100, top: 40, right: 130, bottom: 56 }) {
  const classes = new Set();
  return {
    dataset: { pair: pairKey, session },
    classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)), contains: n => classes.has(n) },
    getBoundingClientRect: () => rect,
    lit: () => classes.has('lit'),
  };
}

function hoverPage() {
  let nodes = [env('a|b', 'a'), env('a|b', 'b', { left: 100, top: 200, right: 130, bottom: 216 }),
    env('a|c', 'a', { left: 140, top: 40, right: 170, bottom: 56 })];
  let content = 'first';
  let writes = 0;
  let timer = null;
  const pop = {
    hidden: true, style: {}, offsetWidth: 300, offsetHeight: 80,
    set innerHTML(v) { writes++; this.html = v; },
    get innerHTML() { return this.html; },
  };
  const hover = Letters.popover({
    nodes: () => nodes,
    pop,
    contentOf: () => content,
    viewport: () => ({ w: 900, h: 640 }),
    timers: { setTimeout: (fn, ms) => { timer = { fn, ms }; return timer; }, clearTimeout: (t) => { if (t && t === timer) timer = null; } },
  });
  return {
    hover, pop,
    nodes: () => nodes,
    repaint: (next) => { nodes = next; hover.sync(); },
    fire: () => { const t = timer; timer = null; t?.fn(); },
    pending: () => timer,
    writes: () => writes,
    content: (v) => { content = v; },
  };
}

test('наведение сразу подсвечивает оба конверта пары, подсказка — через 250 мс', () => {
  const p = hoverPage();
  p.hover.over(p.nodes()[0], 110, 48);
  assert.deepStrictEqual(p.nodes().map(n => n.lit()), [true, true, false]);
  assert.strictEqual(p.pop.hidden, true);
  assert.strictEqual(p.pending().ms, 250);
  p.fire();
  assert.strictEqual(p.pop.hidden, false);
  assert.strictEqual(p.pop.innerHTML, 'first');
});

test('перерисовка строки под мышью: подсказка не мигает, подсветка переезжает на новые узлы', () => {
  const p = hoverPage();
  p.hover.over(p.nodes()[0], 110, 48);
  p.fire();
  p.repaint([env('a|b', 'a'), env('a|b', 'b', { left: 100, top: 200, right: 130, bottom: 216 })]);
  assert.strictEqual(p.pop.hidden, false);
  assert.deepStrictEqual(p.nodes().map(n => n.lit()), [true, true]);
  assert.strictEqual(p.writes(), 1, 'то же содержимое заново не пишется');
  // Браузер шлёт mouseover на новый узел: таймер не заводится заново.
  p.hover.over(p.nodes()[0], 110, 48);
  assert.strictEqual(p.pending(), null);
  assert.strictEqual(p.pop.hidden, false);
  // Пришло новое письмо — содержимое обновляется на месте.
  p.content('second');
  p.repaint(p.nodes());
  assert.strictEqual(p.pop.innerHTML, 'second');
});

test('строка ушла из-под мыши — подсказка и подсветка гаснут', () => {
  const gone = hoverPage();
  gone.hover.over(gone.nodes()[0], 110, 48);
  gone.fire();
  const rest = [env('a|b', 'b', { left: 100, top: 200, right: 130, bottom: 216 })];
  gone.repaint(rest);
  assert.strictEqual(gone.pop.hidden, true);
  assert.strictEqual(rest[0].lit(), false);

  // Строка переехала из-под неподвижного указателя.
  const moved = hoverPage();
  moved.hover.over(moved.nodes()[0], 110, 48);
  moved.repaint([env('a|b', 'a', { left: 100, top: 300, right: 130, bottom: 316 })]);
  assert.strictEqual(moved.pending(), null, 'таймер снят вместе с наведением');
  assert.strictEqual(moved.pop.hidden, true);
});

test('уход с конверта и конец срока переписки гасят всё', () => {
  const p = hoverPage();
  p.hover.over(p.nodes()[0], 110, 48);
  p.fire();
  p.hover.leave();
  assert.strictEqual(p.pop.hidden, true);
  assert.deepStrictEqual(p.nodes().map(n => n.lit()), [false, false, false]);

  p.hover.over(p.nodes()[0], 110, 48);
  p.content('');
  p.fire();
  assert.strictEqual(p.pop.hidden, true, 'писать нечего — подсказки нет');
});

const view = { w: 900, h: 640 };
const size = { w: 300, h: 80 };
const rect = (left, top) => ({ left, top, right: left + 30, bottom: top + 16 });
const covers = (at, r) => at.left < r.right && at.left + size.w > r.left && at.top < r.bottom && at.top + size.h > r.top;

test('подсказка встаёт под конвертом, а у нижнего края и над вторым конвертом — с другой стороны', () => {
  const below = Letters.placePop(rect(100, 40), size, view);
  assert.ok(below.top >= 56, 'под конвертом');
  const atBottom = Letters.placePop(rect(100, 600), size, view);
  assert.ok(atBottom.top + size.h <= 600, 'над конвертом');
  const peer = rect(100, 200);
  const aside = Letters.placePop(rect(100, 150), size, view, [peer]);
  assert.ok(!covers(aside, peer), 'второй конверт пары открыт');
  assert.ok(aside.top + size.h <= 150, 'над конвертом');
});

test('подсказка не выходит за окно и не закрывает второй конверт, даже когда он под конвертом у самого верха', () => {
  const right = Letters.placePop(rect(860, 40), size, view);
  assert.ok(right.left >= 0 && right.left + size.w <= view.w);
  const peer = rect(100, 80);
  const at = Letters.placePop(rect(100, 10), size, view, [peer]);
  assert.ok(!covers(at, peer));
  assert.ok(at.left >= 0 && at.top >= 0 && at.left + size.w <= view.w && at.top + size.h <= view.h);
});
