const { test } = require('node:test');
const assert = require('node:assert');
const { duration, render } = require('../frontend-src/task-summary');

const FULL = {
  ok: true, session: 'x',
  steps: { count: 4, seconds: 2072, forecastMin: 60 },
  time: { span_s: 2665, work_s: 1527, wait_s: 292, idle_s: 846 },
  cost: { totalUsd: 12.76, headUsd: 5.19, childrenUsd: 7.57, lowerBound: false },
  prs: [
    { repo: 'popstas/ccfzf', number: 235, url: 'https://github.com/popstas/ccfzf/pull/235' },
    { repo: 'popstas/ccfzf-picker', number: 314, url: 'https://github.com/popstas/ccfzf-picker/pull/314' },
  ],
  decisions: { by: 'autopilot', agents: 3, stas: 2 },
  reviews: { rounds: 2 },
  models: { head: 'opus', children: [{ model: 'sonnet', count: 3 }, { model: 'haiku', count: 1 }] },
};

/** Видимый текст: заголовок и пары «метка значение» по строке. */
const text = html => html
  .replace(/<\/div><div class="tsum-v">/g, ' ')
  .replace(/<\/div>/g, '\n')
  .replace(/<span class="tsum-steps">/g, ' ')
  .replace(/<[^>]*>/g, '')
  .split('\n').filter(Boolean);
const card = patch => text(render({ ...FULL, ...patch }));
const row = (patch, label) => card(patch).find(l => l.startsWith(`${label} `)) ?? null;

test('карточка по образцу', () => {
  assert.deepStrictEqual(card({}), [
    'Done 4 steps · 34m of 60m forecast, 1.7× faster',
    'Time 44m: 25m of work, 5m waited for you, 14m idle',
    'Cost $12.8 ($5.2 + $7.6)',
    'PRs ccfzf #235, ccfzf-picker #314',
    'Decisions autopilot 3, you 2',
    'Review codex, 2 rounds',
    'Models Opus → 3 × Sonnet, Haiku',
  ]);
});

test('время', () => {
  assert.deepStrictEqual([0, 20, 2640, 3600, 4800].map(duration), ['<1m', '<1m', '44m', '1h', '1h 20m']);
  assert.strictEqual(row({ time: { span_s: 120, work_s: 120, wait_s: 0, idle_s: 10 } }, 'Time'), 'Time 2m: 2m of work');
});

test('очередь выкатки: от минуты отдельным хвостом строки времени', () => {
  const time = queue_s => row({ time: { ...FULL.time, queue_s } }, 'Time');
  const plain = 'Time 44m: 25m of work, 5m waited for you, 14m idle';
  assert.strictEqual(time(540), `${plain} · 9m lost in deploy queue`);
  assert.strictEqual(time(60), `${plain} · 1m lost in deploy queue`);
  assert.strictEqual(time(4800), `${plain} · 1h 20m lost in deploy queue`);
  for (const queue_s of [59, 0, -600, null, undefined, '540']) assert.strictEqual(time(queue_s), plain, String(queue_s));
  // Остальные части нулевые или неизвестны — очередь всё равно видна.
  assert.strictEqual(row({ time: { span_s: 600, queue_s: 540 } }, 'Time'), 'Time 10m · 9m lost in deploy queue');
});

test('прогноз: до часа в минутах, больше — как прошедшее', () => {
  const head = (seconds, forecastMin) => card({ steps: { count: 4, seconds, forecastMin } })[0].split(', ')[0];
  assert.strictEqual(head(2072, 60), 'Done 4 steps · 34m of 60m forecast');
  assert.strictEqual(head(2072, 45), 'Done 4 steps · 34m of 45m forecast');
  assert.strictEqual(head(2072, 61), 'Done 4 steps · 34m of 1h 1m forecast');
  assert.strictEqual(head(2072, 90), 'Done 4 steps · 34m of 1h 30m forecast');
  assert.strictEqual(head(10560, 300), 'Done 4 steps · 2h 56m of 5h forecast');
});

test('нет данных — нет строки', () => {
  assert.deepStrictEqual(card({
    steps: null, time: null, cost: null, prs: [], decisions: null, reviews: null, models: null,
  }), ['Done']);
  assert.ok(!render({ ...FULL, time: null, cost: null, prs: [], decisions: null, reviews: null, models: null }).includes('tsum-card'));
  assert.strictEqual(row({ decisions: { by: 'autopilot', agents: 0, stas: 0 } }, 'Decisions'), null);
  assert.strictEqual(row({ reviews: { rounds: 0 } }, 'Review'), null);
});

test('без детей, без прогноза, один шаг и один раунд', () => {
  assert.strictEqual(card({ steps: { count: 1, seconds: 2040, forecastMin: null } })[0], 'Done 1 step · 34m');
  assert.strictEqual(row({ cost: { totalUsd: 5.19, headUsd: 5.19, childrenUsd: null } }, 'Cost'), 'Cost $5.2');
  assert.strictEqual(row({ cost: { totalUsd: 5.19, headUsd: 5.19, childrenUsd: null, lowerBound: true } }, 'Cost'), 'Cost ≥$5.2');
  assert.strictEqual(row({ models: { head: 'opus', children: [] } }, 'Models'), 'Models Opus');
  assert.strictEqual(row({ reviews: { rounds: 1 } }, 'Review'), 'Review codex, 1 round');
  assert.strictEqual(row({ decisions: { by: 'head', agents: 3, stas: 2 } }, 'Decisions'), 'Decisions head 3, you 2');
  assert.strictEqual(row({ decisions: { by: 'autopilot', agents: 0, stas: 2 } }, 'Decisions'), 'Decisions you 2');
});

test('PR — ссылка только на http(s), значения экранированы', () => {
  assert.ok(render(FULL).includes('<span class="md-link" data-url="https://github.com/popstas/ccfzf/pull/235"'));
  const bad = render({ ...FULL, prs: [{ repo: 'a/<b>', number: 1, url: 'javascript:alert(1)' }], models: { head: '<img>', children: [] } });
  assert.ok(!bad.includes('data-url'));
  assert.ok(!bad.includes('<b> #1'));
  assert.ok(bad.includes('&lt;b&gt; #1'));
  assert.ok(!bad.includes('<img>'));
  const quoted = render({ ...FULL, prs: [{ repo: 'a', number: 2, url: 'https://x/"onmouseover="y' }] });
  assert.ok(quoted.includes('data-url="https://x/&quot;onmouseover=&quot;y"'));
});

test('отказ и пустой ответ — карточки нет', () => {
  assert.strictEqual(render({ ok: false, error: 'unknown-session' }), '');
  assert.strictEqual(render(null), '');
  assert.strictEqual(render({}), '');
});

test('null-часть не рисуется, семейства codex и agy — как остальные', () => {
  assert.strictEqual(row({ time: { span_s: 2665, work_s: 1527, wait_s: null, idle_s: null } }, 'Time'), 'Time 44m: 25m of work');
  assert.strictEqual(row({ models: { head: 'opus', children: [{ model: 'codex', count: 1 }] } }, 'Models'), 'Models Opus → Codex');
  assert.strictEqual(row({ models: { head: 'codex', children: [{ model: 'agy', count: 2 }] } }, 'Models'), 'Models Codex → 2 × Agy');
});

test('расхождение с прогнозом в заголовке', () => {
  const head = (seconds, forecastMin) => card({ steps: { count: 4, seconds, forecastMin } })[0];
  assert.strictEqual(head(2072, 60), 'Done 4 steps · 34m of 60m forecast, 1.7× faster');
  assert.strictEqual(head(3600, 26), 'Done 4 steps · 1h of 26m forecast, 2.3× slower');
  assert.strictEqual(head(3900, 60), 'Done 4 steps · 1h 5m of 60m forecast, on forecast');
  assert.strictEqual(head(3960, 60), 'Done 4 steps · 1h 6m of 60m forecast, 1.1× slower');
  // Меньше минуты делитель не берёт: иначе `600× faster`.
  assert.strictEqual(head(1, 10), 'Done 4 steps · &lt;1m of 10m forecast, 10.0× faster');
  assert.strictEqual(head(2072, null), 'Done 4 steps · 34m');
});

test('таблица кусков: план, факт, расхождение, added; названия экранированы', () => {
  const pieces = [
    { names: ['Код', 'Стенд'], planMin: 42, factSec: 1701, added: false },
    { names: ['Выкатка', '<img src=x>'], planMin: 18, factSec: 360, added: false },
    { names: ['Правка'], planMin: null, factSec: 120, added: true },
  ];
  const html = render({ ...FULL, steps: { ...FULL.steps, pieces } });
  const cells = [...html.matchAll(/<tr>(.*?)<\/tr>/g)].map(m => [...m[1].matchAll(/<t[dh]>(.*?)<\/t[dh]>/g)].map(c => c[1]));
  assert.deepStrictEqual(cells, [
    ['Step', 'Plan', 'Fact', ''],
    ['Код + Стенд', '42m', '28m', '1.5× faster'],
    ['Выкатка + &lt;img src=x&gt;', '18m', '6m', '3.0× faster'],
    ['Правка <i>added</i>', '', '2m', ''],
  ]);
  assert.ok(html.includes('class="tsum-head tsum-more" data-pair="tsum"'));
  assert.ok(html.includes('<div class="tsum-pieces" hidden>'));
});

test('кусков нет (старый ccfzf, прогноз менялся) — ни таблицы, ни наведения', () => {
  for (const pieces of [undefined, null, []]) {
    const html = render({ ...FULL, steps: { ...FULL.steps, pieces } });
    assert.ok(!html.includes('tsum-more') && !html.includes('tsum-table'), String(pieces));
  }
});
