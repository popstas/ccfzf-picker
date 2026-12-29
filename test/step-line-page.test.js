// Тик времени в строке текущего шага: раз в секунду меняется только текст,
// сама строка списка не перерисовывается. Функция вычитывается из sessions.html.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SessionSteps = require('../frontend-src/session-steps');

const PAGE = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');
const body = signature => {
  const head = signature.replace(/[()]/g, '\\$&');
  const source = PAGE.match(new RegExp(`\\n {2}function ${head} \\{[\\s\\S]*?\\n {2}\\}\\n`));
  assert.ok(source, `${signature} не найден в sessions.html`);
  return source[0];
};

const NOW = 2000;

/** Пустое место под время: писать в него можно только текст и класс `late`. */
function slot(startedAt, forecastMin, finishedAt = 0) {
  const classes = new Set();
  let text = '';
  const el = {
    writes: 0,
    dataset: { start: String(startedAt), forecast: String(forecastMin), end: String(finishedAt) },
    classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) },
    get textContent() { return text; },
    set textContent(value) { text = value; el.writes += 1; },
    late: () => classes.has('late'),
  };
  return Object.seal(el);
}

/** Идущий сегмент: писать в него можно только переменную `--f`. */
function segment(since, plan) {
  const vars = new Map();
  const el = {
    writes: 0,
    dataset: { since: String(since), plan: String(plan) },
    style: {
      getPropertyValue: name => vars.get(name) ?? '',
      setProperty: (name, value) => { vars.set(name, value); el.writes += 1; },
    },
    fill: () => vars.get('--f'),
  };
  return Object.seal(el);
}

function ticker(slots, visibilityState = 'visible', segments = []) {
  const ctx = {
    window: { SessionSteps },
    // Один поиск на весь документ: строка есть и в списке, и под шапкой Answer.
    document: {
      visibilityState,
      querySelectorAll: sel => (sel === '.step-line .t' ? slots
        : sel === '.step[data-since]' ? segments : assert.fail(sel)),
    },
    Date: { now: () => ctx.now * 1000 },
    now: NOW,
  };
  vm.createContext(ctx);
  vm.runInContext(`${body('paintStepTimes()')}\nvar tick = paintStepTimes;`, ctx, { filename: 'sessions.html' });
  return ctx;
}

test('тик заполняет время и красит только просроченное', () => {
  const slots = [slot(NOW - 754, 20), slot(NOW - 2831, 40), slot(NOW - 131, 0), slot(100, 90, 5025)];
  ticker(slots).tick();
  assert.deepStrictEqual(slots.map(s => s.textContent),
    ['12:34 из 20:00', '47:11 из 40:00', '2:11', '1:22:05 из 1:30:00']);
  assert.deepStrictEqual(slots.map(s => s.late()), [false, true, false, false]);
});

test('следующий тик меняет текст тех же узлов, стоящее время не переписывает', () => {
  const slots = [slot(NOW - 754, 20), slot(100, 90, 5025)];
  const page = ticker(slots);
  page.tick();
  page.now = NOW + 1;
  page.tick();
  assert.deepStrictEqual(slots.map(s => s.textContent), ['12:35 из 20:00', '1:22:05 из 1:30:00']);
  assert.deepStrictEqual(slots.map(s => s.writes), [2, 1]);
});

test('скрытое окно не тикает', () => {
  const slots = [slot(NOW - 754, 20)];
  ticker(slots, 'hidden').tick();
  assert.strictEqual(slots[0].writes, 0);
});

test('тик заливает идущий шаг долей плана и пишет только сменившийся процент', () => {
  // Без строки «Шаг N из M» (галка `step text` снята) заливка идёт так же.
  const segments = [segment(NOW - 300, 600), segment(NOW - 1500, 600), segment(NOW + 60, 600)];
  const page = ticker([], 'visible', segments);
  page.tick();
  assert.deepStrictEqual(segments.map(s => s.fill()), ['50%', '90%', '0%']);
  page.now = NOW + 1; // ещё тот же процент
  page.tick();
  assert.deepStrictEqual(segments.map(s => s.writes), [1, 1, 1]);
  page.now = NOW + 6;
  page.tick();
  assert.deepStrictEqual(segments.map(s => s.fill()), ['51%', '90%', '0%']);
  assert.deepStrictEqual(segments.map(s => s.writes), [2, 1, 1]);
});

test('тик идёт раз в секунду и сразу после отрисовки списка', () => {
  assert.match(PAGE, /setInterval\(paintStepTimes, 1000\);/);
  // Отрисовка у скрытого окна время пропускает: показ заполняет его сразу.
  assert.match(PAGE, /document\.addEventListener\('visibilitychange', paintStepTimes\);/);
  assert.match(body('render()'), /syncList\(items\);\n {4}\}\n {4}paintStepTimes\(\);/);
});
