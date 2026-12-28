// Шаги задачи сессии (`claude-wt steps`): разбор поля `steps`, полоса и строка.
// Все названия выдуманы.
const { test } = require('node:test');
const assert = require('node:assert');
const { stepsOf, stripHtml, barHtml } = require('../frontend-src/session-steps.js');

const raw = (...done) => done.map((d, i) => ({ name: `Step ${i + 1}`, percent: [30, 45, 25][i], done: d }));
const states = list => stepsOf(list).map(s => s.state);

test('состояние сегмента: сделан, идёт первый несделанный, остальные впереди', () => {
  assert.deepStrictEqual(states(raw(false, false, false)), ['now', 'next', 'next']);
  assert.deepStrictEqual(states(raw(false, true, false)), ['now', 'done', 'next']);
  assert.deepStrictEqual(states(raw(true, true, true)), ['done', 'done', 'done']);
});

test('негодное поле — шагов нет вовсе', () => {
  const good = { name: 'A', percent: 50, done: false };
  for (const bad of [undefined, null, '', 'steps', 7, {}, [],
    [good, null], [good, 'B'],
    [good, { name: '', percent: 50 }], [good, { name: 7, percent: 50 }],
    [good, { name: 'B', percent: '50' }], [good, { name: 'B', percent: 0 }],
    [good, { name: 'B', percent: NaN }], [good, { name: 'B' }]]) {
    assert.deepStrictEqual(stepsOf(bad), [], JSON.stringify(bad));
  }
});

test('done — строго булев', () => {
  assert.deepStrictEqual(states([{ name: 'A', percent: 100, done: 'no' }]), ['now']);
});

test('полоса: ширина по проценту, подсказка с номером, долей и состоянием', () => {
  const html = stripHtml(stepsOf(raw(true, false, false)));
  assert.match(html, /^<span class="step-strip">(<i [^>]*><\/i>){3}<\/span>$/);
  assert.match(html, /<i class="step done" style="flex-grow: 30" title="1\. Step 1 · 30% · done">/);
  assert.match(html, /<i class="step now" style="flex-grow: 45" title="2\. Step 2 · 45% · now">/);
  assert.match(html, /<i class="step next" style="flex-grow: 25" title="3\. Step 3 · 25% · next">/);
});

test('строка Answer: те же сегменты с названиями', () => {
  const html = barHtml(stepsOf(raw(true, false, false)));
  assert.match(html, /^(<i [^>]*>Step \d<\/i>){3}$/);
  assert.match(html, /<i class="step now" style="flex-grow: 45" title="2\. Step 2 · 45% · now">Step 2<\/i>/);
});

test('название с <, " и & видно текстом и не ломает разметку и подсказку', () => {
  const steps = stepsOf([{ name: '<img x="1"> & co', percent: 100, done: false }]);
  const safe = '&lt;img x=&quot;1&quot;&gt; &amp; co';
  for (const html of [stripHtml(steps), barHtml(steps)]) {
    assert.ok(html.includes(`title="1. ${safe} · 100% · now"`), html);
    assert.doesNotMatch(html, /<img/);
  }
  assert.ok(barHtml(steps).includes(`>${safe}</i>`), barHtml(steps));
});

test('пустой список — пустая строка', () => {
  assert.strictEqual(stripHtml([]), '');
  assert.strictEqual(barHtml([]), '');
});
