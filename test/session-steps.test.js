// Шаги задачи сессии (`claude-wt steps`): разбор поля `steps`, полоса и строка.
// Все названия выдуманы.
const { test } = require('node:test');
const assert = require('node:assert');
const { stepsOf, stripHtml, barHtml, timeOf, clock, timeText, fillPercent, lineHtml } = require('../frontend-src/session-steps.js');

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

test('timeOf: startedAt обязателен, негодные forecastMin, finishedAt и nowStartedAt — 0', () => {
  assert.deepStrictEqual(timeOf({ startedAt: 1000, forecastMin: 40, finishedAt: 2000, nowStartedAt: 1500 }),
    { startedAt: 1000, forecastMin: 40, finishedAt: 2000, nowStartedAt: 1500 });
  assert.deepStrictEqual(timeOf({ startedAt: 1000 }),
    { startedAt: 1000, forecastMin: 0, finishedAt: 0, nowStartedAt: 0 });
  for (const bad of ['40', 0, -1, 1.5, true, NaN, null]) {
    assert.deepStrictEqual(timeOf({ startedAt: 1000, forecastMin: bad, finishedAt: bad, nowStartedAt: bad }),
      { startedAt: 1000, forecastMin: 0, finishedAt: 0, nowStartedAt: 0 }, JSON.stringify(bad));
    assert.strictEqual(timeOf({ startedAt: bad, forecastMin: 40 }), null, JSON.stringify(bad));
  }
  for (const bad of [undefined, null, 'x', 7, [], {}]) assert.strictEqual(timeOf(bad), null, JSON.stringify(bad));
});

test('clock: минуты и секунды, от часа — часы, меньше нуля — 0:00', () => {
  assert.strictEqual(clock(0), '0:00');
  assert.strictEqual(clock(7), '0:07');
  assert.strictEqual(clock(754), '12:34');
  assert.strictEqual(clock(3599), '59:59');
  assert.strictEqual(clock(3600), '1:00:00');
  assert.strictEqual(clock(4354), '1:12:34');
  assert.strictEqual(clock(-5), '0:00');
});

test('timeText: прошло и прогноз, late только сверх прогноза', () => {
  const t = { startedAt: 1000, forecastMin: 20, finishedAt: 0 };
  assert.deepStrictEqual(timeText(t, 1754), { text: '12:34 из 20:00', late: false });
  assert.deepStrictEqual(timeText(t, 2200), { text: '20:00 из 20:00', late: false });
  assert.deepStrictEqual(timeText(t, 2201), { text: '20:01 из 20:00', late: true });
  // Часы пикера отстают от машины агента: прошедшее не отрицательно.
  assert.deepStrictEqual(timeText(t, 990), { text: '0:00 из 20:00', late: false });
});

test('timeText: без прогноза только прошедшее, finishedAt останавливает счёт', () => {
  assert.deepStrictEqual(timeText({ startedAt: 1000, forecastMin: 0, finishedAt: 0 }, 1131),
    { text: '2:11', late: false });
  const done = { startedAt: 1000, forecastMin: 90, finishedAt: 5925 };
  assert.deepStrictEqual(timeText(done, 99999), { text: '1:22:05 из 1:30:00', late: false });
});

test('fillPercent: доля плана идущего шага, целая, от 0 до 90', () => {
  const plan = 600;
  assert.strictEqual(fillPercent(1000, plan, 1000), 0); // только начат
  assert.strictEqual(fillPercent(1000, plan, 1300), 50);
  assert.strictEqual(fillPercent(1000, plan, 1005), 0); // вниз: 0,8% ещё не процент
  assert.strictEqual(fillPercent(1000, plan, 1540), 90);
  assert.strictEqual(fillPercent(1000, plan, 1600), 90); // ровно план — не готово
  assert.strictEqual(fillPercent(1000, plan, 99999), 90); // опоздание
  assert.strictEqual(fillPercent(1000, plan, 400), 0); // часы пикера отстают
});

test('fillPercent: без начала или плана — 0', () => {
  for (const [since, plan] of [[0, 600], [1000, 0], [NaN, 600], [1000, NaN]]) {
    assert.strictEqual(fillPercent(since, plan, 2000), 0, `${since} ${plan}`);
  }
});

const running = { startedAt: 1000, forecastMin: 20, finishedAt: 0, nowStartedAt: 1300 };
const tags = html => [...html.matchAll(/<i [^>]*>/g)].map(m => m[0]);

test('идущий сегмент несёт начало и план в секундах, остальные и саму долю — нет', () => {
  const steps = stepsOf(raw(true, false, false)); // 45% от 20 минут — 540 с
  for (const html of [stripHtml(steps, running), barHtml(steps, running)]) {
    const [done, now, next] = tags(html);
    assert.match(now, / class="step now"[^>]* data-since="1300" data-plan="540"/);
    assert.doesNotMatch(done + next, /data-since|data-plan/);
    assert.doesNotMatch(html, /--f/);
  }
});

test('без прогноза или начала идущего шага разметка прежняя байт в байт', () => {
  const steps = stepsOf(raw(true, false, false));
  for (const time of [null, undefined, { ...running, forecastMin: 0 }, { ...running, nowStartedAt: 0 }]) {
    assert.strictEqual(stripHtml(steps, time), stripHtml(steps), JSON.stringify(time));
    assert.strictEqual(barHtml(steps, time), barHtml(steps), JSON.stringify(time));
  }
  assert.doesNotMatch(stripHtml(steps), /data-/);
});

const five = (...done) => stepsOf(done.map((d, i) => ({
  name: ['Модель', 'ccfzf', 'Пикер', 'Ревью', 'Выкатка'][i], percent: [20, 30, 25, 15, 10][i], done: d,
})));
const TIME = { startedAt: 1000, forecastMin: 20, finishedAt: 0 };
const SPAN = '<span class="t" data-start="1000" data-forecast="20" data-end="0"></span>';

test('lineHtml: идущий шаг, процент сделанного и пустое место под время', () => {
  assert.strictEqual(lineHtml(five(true, true, false, false, false), TIME),
    '<div class="step-line"><span class="nm">Шаг 3 из 5: Пикер</span>'
    + `<span class="tm">, 50%, <span class="word">время: </span>${SPAN}</span></div>`);
});

test('lineHtml: сделан второй, а первый нет — идёт первый', () => {
  const html = lineHtml(five(false, true, false, false, false), TIME);
  assert.match(html, /<span class="nm">Шаг 1 из 5: Модель<\/span><span class="tm">, 30%, /);
});

test('lineHtml: всё сделано — Готово и 100%', () => {
  const steps = stepsOf([{ name: 'A', percent: 33, done: true }, { name: 'B', percent: 33, done: true },
    { name: 'C', percent: 33, done: true }]);
  assert.match(lineHtml(steps, TIME),
    /<span class="nm">Готово 3 из 3<\/span><span class="tm">, 100%, <span class="word">время: /);
});

test('lineHtml: без времени — без хвоста «время», пустой список — пустая строка', () => {
  assert.strictEqual(lineHtml(five(false, false, false, false, false), null),
    '<div class="step-line"><span class="nm">Шаг 1 из 5: Модель</span><span class="tm">, 0%</span></div>');
  assert.strictEqual(lineHtml([], TIME), '');
  assert.strictEqual(lineHtml(undefined, TIME), '');
});

test('lineHtml: название шага экранировано', () => {
  const html = lineHtml(stepsOf([{ name: '<img x="1"> & co', percent: 100, done: false }]), null);
  assert.ok(html.includes('Шаг 1 из 1: &lt;img x=&quot;1&quot;&gt; &amp; co</span>'), html);
  assert.doesNotMatch(html, /<img/);
});

// ── цвета типов шагов ────────────────────────────────────────────────────

const coloured = [{ name: 'A', percent: 60, done: true, type: 'code', color: 'blue' },
  { name: 'B', percent: 40, done: false, type: 'deploy', color: 'crimson' }];

test('цвет шага — классом turn-c-* на сегменте полосы и Answer', () => {
  const steps = stepsOf(coloured);
  assert.deepStrictEqual(steps.map(s => s.color), ['blue', 'crimson']);
  for (const html of [stripHtml(steps), barHtml(steps)]) {
    assert.deepStrictEqual([...html.matchAll(/<i class="([^"]*)"/g)].map(m => m[1]),
      ['step done turn-c-blue', 'step now turn-c-crimson']);
  }
});

test('цвета нет или он не из палитры — разметка прежняя байт в байт', () => {
  const bare = '<i class="step now" style="flex-grow: 100" title="1. A · 100% · now"></i>';
  for (const color of [undefined, null, '', 'pink', 'constructor', 'blue x', 7]) {
    const steps = stepsOf([{ name: 'A', percent: 100, done: false, color }]);
    assert.strictEqual('color' in steps[0], false, String(color));
    assert.strictEqual(stripHtml(steps), `<span class="step-strip">${bare}</span>`, String(color));
  }
});

test('строка текущего шага от цвета не меняется', () => {
  const plain = coloured.map(({ type, color, ...s }) => s);
  assert.strictEqual(lineHtml(stepsOf(coloured), TIME), lineHtml(stepsOf(plain), TIME));
});
