// Полоса и строка шагов задачи в Answer: под шапкой, мимо сравниваемой разметки.
// Все сессии и названия выдуманы.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const Glyph = require('../frontend-src/session-glyph.js');
const PickerAnswers = require('../frontend-src/picker-answers.js');
const UiState = require('../frontend-src/ui-state.js');
const SessionSteps = require('../frontend-src/session-steps.js');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const found = SESSIONS_HTML.match(new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`));
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

const frame = {
  kind: 'choices', id: 's1', version: 'v1', waiting: [],
  questions: [{ n: 1, text: 'Merge today?', options: [{ letter: 'a', text: 'yes' }] }],
};
const render = extra => PickerAnswers.render(PickerAnswers.initialState(frame), Date.now(), extra);
const NODE = '<div class="ans-steps" hidden></div><div class="ans-step-text" hidden></div>';

const steps = (...done) => SessionSteps.stepsOf(done.map((d, i) => ({ name: `Step ${i + 1}`, percent: 50, done: d })));

const ON = { list: true, statusline: false, answer: true };
const OFF = { list: true, statusline: false, answer: false };
const fakeNode = () => ({ html: '', hidden: true, set innerHTML(x) { this.html = x; }, get innerHTML() { return this.html; } });

/** Страница с настоящими renderAnswers и рисовальщиками шагов; узлы новые после каждой записи панели. */
function page(axis = ON, textAxis = ON) {
  let writes = 0;
  let box = null;
  let line = null;
  let written = '';
  /** Что стояло в строке на каждый вызов тика: время заполняется после записи строки. */
  const ticks = [];
  const boxTicks = [];
  const ctx = {
    window: {
      PickerAnswers, UiState, SessionSteps, Vendors: require('../frontend-src/vendors.js'),
      PathMap: { vaultOf: () => '' },
    },
    uiToggles: { showSteps: axis, showStepText: textAxis },
    paintStepTimes: () => { ticks.push(line.html); boxTicks.push(box.html); },
    CONFIG: {},
    answersState: PickerAnswers.initialState(frame),
    answersHtml: '',
    answersBody: {
      set innerHTML(v) {
        writes++;
        written = v;
        box = v.includes('class="ans-steps"') ? fakeNode() : null;
        line = v.includes('class="ans-step-text"') ? fakeNode() : null;
      },
      get innerHTML() { return written; },
      querySelector: sel => ({ '.ans-steps': box, '.ans-step-text': line }[sel] || null),
    },
    lastState: { sessions: [] },
    taskTitleHtml: Glyph.taskTitleHtml,
    answersRow: () => ctx.row,
    row: { id: 's1', live: true, steps: steps(false, false) },
    answersHeadHtml: () => '<span class="label">price-import</span>',
    answersSessionOf: () => null,
    hasLog: () => false,
    answersRoot: { style: {}, prepend() {}, querySelector: () => null },
    answersPanel: { style: {} }, list: { style: {} }, message: { style: {} }, notice: '',
    ansStatus: { textContent: '', hidden: true }, selectionSync: { sync: () => {} },
    answersAsks: new Map(), answersAllowed: new Map(), obsidianVaults: [],
    notesShown: () => [], clarifyRefusal: () => '', syncAgain: () => {}, placeQuoted: () => {},
    paintNotes: () => {}, syncReplyBox: () => {}, paintAnswersSuggest: () => {}, requestWindowIcons: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(['paintAboveText', 'paintAnswersSteps', 'paintAnswersStepText', 'renderAnswers'].map(sourceOf).join('\n'),
    ctx, { filename: 'sessions.html' });
  return { ctx, box: () => box, line: () => line, writes: () => writes, ticks, boxTicks };
}

test('узлы шагов стоят сразу под шапкой, до задачи и статуса', () => {
  const full = render({ taskHtml: 'task', statusHtml: '<div class="ans-status">st</div>' });
  assert.ok(full.includes(`</div>${NODE}<div class="ans-task">task</div>`), full);
  const bare = render({});
  assert.ok(bare.includes(`</div>${NODE}`), bare);
});

test('у живой сессии с шагами строка с названиями', () => {
  const p = page();
  p.ctx.renderAnswers();
  assert.strictEqual(p.box().hidden, false);
  assert.match(p.box().html, /class="step now"[^>]*>Step 1<\/i><i class="step next"[^>]*>Step 2<\/i>/);
});

const TIMED = { id: 's1', live: true, steps: steps(true, false), stepsTime: { startedAt: 100, forecastMin: 20, finishedAt: 0 } };

test('строка под полосой — та же, что в списке, и время заполняется сразу', () => {
  const p = page();
  p.ctx.row = TIMED;
  p.ctx.renderAnswers();
  assert.strictEqual(p.line().hidden, false);
  assert.strictEqual(p.line().html, SessionSteps.lineHtml(TIMED.steps, TIMED.stepsTime));
  assert.match(p.line().html, /Шаг 2 из 2: Step 2.*<span class="t" data-start="100" data-forecast="20"/);
  assert.strictEqual(p.ticks.at(-1), p.line().html);
});

test('идущий в Answer несёт начало и план, и тик идёт после записи полосы', () => {
  for (const textAxis of [ON, OFF]) {
    const p = page(ON, textAxis);
    p.ctx.row = { ...TIMED, stepsTime: { ...TIMED.stepsTime, nowStartedAt: 160 } };
    p.ctx.renderAnswers();
    assert.match(p.box().html, /class="step now"[^>]* data-since="160" data-plan="600"/);
    assert.strictEqual(p.boxTicks.at(-1), p.box().html);
  }
});

test('идущий в Answer: заливка слева направо в цвет шага, рамка остаётся', () => {
  for (const rule of [
    '#answers .ans-steps > .step.done { color: var(--fg-strong); background: color-mix(in srgb, var(--step-done) 38%, var(--bg)); }',
    '#answers .ans-steps > .step.now { color: var(--fg); background: linear-gradient(90deg, color-mix(in srgb, var(--step-done) 38%, var(--bg)) var(--f, 0%), color-mix(in srgb, var(--step-done) 10%, var(--bg)) var(--f, 0%)); box-shadow: inset 0 0 0 1px var(--step-done); }',
  ]) assert.ok(SESSIONS_HTML.includes(rule), rule);
});

test('галки steps и step text независимы', () => {
  const textOnly = page(OFF, ON);
  textOnly.ctx.renderAnswers();
  assert.strictEqual(textOnly.box().hidden, true);
  assert.strictEqual(textOnly.line().hidden, false);
  assert.match(textOnly.line().html, /class="step-line"/);
  const barOnly = page(ON, OFF);
  barOnly.ctx.renderAnswers();
  assert.strictEqual(barOnly.box().hidden, false);
  assert.strictEqual(barOnly.line().hidden, true);
  assert.strictEqual(barOnly.line().html, '');
});

test('ui.json без оси answer у step text — галка включена', () => {
  const source = SESSIONS_HTML.match(/\n {2}let uiToggles = \{[\s\S]*?\n {2}\};\n/);
  assert.ok(source, 'умолчания колонок не найдены в sessions.html');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(`${source[0]}\nvar out = uiToggles;`, ctx, { filename: 'sessions.html' });
  for (const saved of [{ list: false, statusline: false }, false]) {
    const ui = UiState.normalizeUiState({ toggles: { showStepText: saved, showSteps: { answer: false } } },
      { toggles: ctx.out });
    assert.strictEqual(UiState.answerColumns(ui.toggles).showStepText, true, JSON.stringify(saved));
  }
});

test('закрытая сессия и нет шагов — полоса и строка скрыты', () => {
  for (const row of [{ id: 's1', live: false, steps: steps(false) }, { id: 's1', live: true, steps: [] },
    { id: 's1', live: true }, undefined]) {
    const p = page();
    p.ctx.row = row;
    p.ctx.renderAnswers();
    assert.strictEqual(p.box().hidden, true, JSON.stringify(row));
    assert.strictEqual(p.box().html, '');
    assert.strictEqual(p.line().hidden, true, JSON.stringify(row));
    assert.strictEqual(p.line().html, '');
  }
});

test('отметка шага меняет строку, а панель с набранным не переписывает', () => {
  const p = page();
  p.ctx.renderAnswers();
  const before = p.box();
  const line = p.line();
  p.ctx.row = { id: 's1', live: true, steps: steps(true, false) };
  p.ctx.renderAnswers();
  assert.strictEqual(p.writes(), 1, 'answersBody.innerHTML не тронут');
  assert.strictEqual(p.box(), before, 'узел тот же');
  assert.match(before.html, /class="step done".*class="step now"/s);
  assert.strictEqual(p.line(), line, 'узел строки тот же');
  assert.match(line.html, /Шаг 2 из 2: Step 2/);
  // Шаги убраны (`steps clear`) — строка пропадает.
  p.ctx.row = { id: 's1', live: true, steps: [] };
  p.ctx.renderAnswers();
  assert.strictEqual(before.hidden, true);
  assert.strictEqual(line.hidden, true);
  assert.strictEqual(p.writes(), 1);
});

test('стили строки шагов: 20px, названия с многоточием, не выделяются', () => {
  assert.match(SESSIONS_HTML, /#answers \.ans-steps \{[^}]*height: 20px; margin-bottom: 8px;[^}]*user-select: none;/);
  assert.match(SESSIONS_HTML, /#answers \.ans-steps\[hidden\] \{ display: none; \}/);
  assert.match(SESSIONS_HTML, /#answers \.ans-steps > \.step \{[^}]*text-overflow: ellipsis;/);
});

test('строка появилась или пропала под открытым полем комментария — поле едет с текстом', () => {
  const p = page();
  p.ctx.row = { id: 's1', live: true, steps: [] };
  p.ctx.answersDraft = { q: 1 };
  p.ctx.answersBox = { style: { top: '100px' } };
  p.ctx.renderAnswers();
  const box = p.box();
  // Скрытая переписка стоит следом: мерить по ней нечего. Текст под строкой съезжает
  // на 34px — больше высоты строки: без неё отступы шапки и вопроса схлопывались.
  box.nextElementSibling = { offsetHeight: 0, offsetTop: 0, nextElementSibling: {
    offsetHeight: 50, get offsetTop() { return box.hidden ? 40 : 74; } } };
  for (const [list, top] of [[steps(false, false), '134px'], [steps(true, false), '134px'], [[], '100px']]) {
    p.ctx.row = { id: 's1', live: true, steps: list };
    p.ctx.renderAnswers();
    assert.strictEqual(p.ctx.answersBox.style.top, top);
  }
});

test('одна строка без полосы тоже везёт поле комментария', () => {
  const p = page(OFF, ON);
  p.ctx.row = { id: 's1', live: true, steps: [] };
  p.ctx.answersDraft = { q: 1 };
  p.ctx.answersBox = { style: { top: '100px' } };
  p.ctx.renderAnswers();
  const line = p.line();
  line.nextElementSibling = { offsetHeight: 50, get offsetTop() { return line.hidden ? 40 : 60; } };
  for (const [list, top] of [[steps(false, false), '120px'], [steps(true, false), '120px'], [[], '100px']]) {
    p.ctx.row = { id: 's1', live: true, steps: list };
    p.ctx.renderAnswers();
    assert.strictEqual(p.ctx.answersBox.style.top, top);
  }
});

test('стили строки шагов в Answer: не выделяется, скрытая не занимает места', () => {
  assert.match(SESSIONS_HTML, /#answers \.ans-step-text \{[^}]*margin-bottom: 8px;[^}]*user-select: none;/);
  assert.match(SESSIONS_HTML, /#answers \.ans-step-text\[hidden\] \{ display: none; \}/);
});
