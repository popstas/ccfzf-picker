// Строка шагов задачи в Answer: под шапкой, мимо сравниваемой разметки.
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
const NODE = '<div class="ans-steps" hidden></div>';

const steps = (...done) => SessionSteps.stepsOf(done.map((d, i) => ({ name: `Step ${i + 1}`, percent: 50, done: d })));

/** Страница с настоящими renderAnswers и paintAnswersSteps; узел новый после каждой записи панели. */
function page(axis = { list: true, statusline: false, answer: true }) {
  let writes = 0;
  let box = null;
  let written = '';
  const ctx = {
    window: {
      PickerAnswers, UiState, SessionSteps, Vendors: require('../frontend-src/vendors.js'),
      PathMap: { vaultOf: () => '' },
    },
    uiToggles: { showSteps: axis },
    CONFIG: {},
    answersState: PickerAnswers.initialState(frame),
    answersHtml: '',
    answersBody: {
      set innerHTML(v) {
        writes++;
        written = v;
        box = v.includes('class="ans-steps"')
          ? { html: '', hidden: true, set innerHTML(x) { this.html = x; }, get innerHTML() { return this.html; } }
          : null;
      },
      get innerHTML() { return written; },
      querySelector: sel => (sel === '.ans-steps' ? box : null),
    },
    lastState: { sessions: [] },
    taskTitleHtml: Glyph.taskTitleHtml,
    answersRow: () => ctx.row,
    row: { id: 's1', live: true, steps: steps(false, false) },
    answersHeadHtml: () => '<span class="label">price-import</span>',
    answersSessionOf: () => null,
    hasLog: () => false,
    answersPanel: { style: {} }, list: { style: {} }, message: { style: {} }, notice: '',
    ansStatus: { textContent: '', hidden: true }, selectionSync: { sync: () => {} },
    answersAsks: new Map(), answersAllowed: new Map(), obsidianVaults: [],
    notesShown: () => [], clarifyRefusal: () => '', syncAgain: () => {}, placeQuoted: () => {},
    paintNotes: () => {}, syncReplyBox: () => {}, paintAnswersSuggest: () => {}, requestWindowIcons: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(['paintAnswersSteps', 'renderAnswers'].map(sourceOf).join('\n'), ctx, { filename: 'sessions.html' });
  return { ctx, box: () => box, writes: () => writes };
}

test('узел шагов стоит сразу под шапкой, до задачи и статуса', () => {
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

test('снятая галка answer, закрытая сессия и нет шагов — строка скрыта', () => {
  const off = page({ list: true, statusline: false, answer: false });
  off.ctx.renderAnswers();
  assert.strictEqual(off.box().hidden, true);
  for (const row of [{ id: 's1', live: false, steps: steps(false) }, { id: 's1', live: true, steps: [] },
    { id: 's1', live: true }, undefined]) {
    const p = page();
    p.ctx.row = row;
    p.ctx.renderAnswers();
    assert.strictEqual(p.box().hidden, true, JSON.stringify(row));
    assert.strictEqual(p.box().html, '');
  }
});

test('отметка шага меняет строку, а панель с набранным не переписывает', () => {
  const p = page();
  p.ctx.renderAnswers();
  const before = p.box();
  p.ctx.row = { id: 's1', live: true, steps: steps(true, false) };
  p.ctx.renderAnswers();
  assert.strictEqual(p.writes(), 1, 'answersBody.innerHTML не тронут');
  assert.strictEqual(p.box(), before, 'узел тот же');
  assert.match(before.html, /class="step done".*class="step now"/s);
  // Шаги убраны (`steps clear`) — строка пропадает.
  p.ctx.row = { id: 's1', live: true, steps: [] };
  p.ctx.renderAnswers();
  assert.strictEqual(before.hidden, true);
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
