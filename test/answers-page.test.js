// Режим ответов на самой странице: клик мышью и перерисовка панели. Функции
// вычитываются из sessions.html и исполняются в vm — тем же приёмом, что и в
// answers-include-seen.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PickerAnswers = require('../frontend-src/picker-answers.js');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

const CHOICES = {
  kind: 'choices', id: 's1', version: 'v1', waiting: [],
  questions: [{ n: 1, text: 'q', options: [{ letter: 'a', text: 'x' }, { letter: 'b', text: 'y' }] }],
};
const DIALOG = {
  kind: 'dialog', id: 's1', version: 'd1', waiting: [],
  dialog: { question: 'q', options: [{ n: 2, text: 'x' }] },
};

function page(frame, selection = '') {
  const sent = [];
  const ctx = {
    window: { PickerAnswers, getSelection: () => selection },
    answersState: PickerAnswers.initialState(frame),
    answersBusy: false,
    answersPanel: { querySelector: () => null },
    sendAnswers: body => sent.push(JSON.parse(JSON.stringify(body))),
    goToNeighbour: () => {},
    leaveAnswers: () => {},
    render: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(['applyAnswers', 'answersClick'].map(sourceOf).join('\n'), ctx, { filename: 'sessions.html' });
  return { ctx, sent };
}

/** Клик по узлу с классом и data-атрибутами, как его увидит обработчик. */
function click(cls, dataset = {}, detail = 1) {
  const el = { dataset, classList: { contains: c => c === cls } };
  return { detail, target: { closest: sel => (sel.split(', ').includes(`.${cls}`) ? el : null) } };
}

test('клик по варианту выбирает, кнопка Send отправляет', () => {
  const { ctx, sent } = page(CHOICES);
  ctx.answersClick(click('ans-opt', { q: '1', letter: 'b' }));
  assert.strictEqual(ctx.answersState.picks[0].letter, 'b');
  assert.deepStrictEqual(sent, []);
  ctx.answersClick(click('ans-send'));
  assert.deepStrictEqual(sent, [{ id: 's1', version: 'v1', picks: [{ n: 1, letter: 'b' }] }]);
});

test('клик по пункту диалога отправляет сразу', () => {
  const { ctx, sent } = page(DIALOG);
  ctx.answersClick(click('ans-opt', { option: '2' }));
  assert.deepStrictEqual(sent, [{ id: 's1', version: 'd1', picks: [{ option: 2 }] }]);
});

test('второй клик двойного и протяжка по тексту не отвечают', () => {
  // После отправки под курсором уже следующий вопрос диалога.
  const double = page(DIALOG);
  double.ctx.answersClick(click('ans-opt', { option: '2' }, 2));
  assert.deepStrictEqual(double.sent, []);
  const drag = page(DIALOG, 'выделенный текст');
  drag.ctx.answersClick(click('ans-opt', { option: '2' }));
  assert.deepStrictEqual(drag.sent, []);
});

test('выделенный в комментарии текст не глушит кнопку Send', () => {
  // Клик по кнопке выделения не снимает (проверено в Chromium).
  const { ctx, sent } = page(CHOICES, 'абзац комментария');
  ctx.answersState = PickerAnswers.onKey(ctx.answersState, 'a').state;
  ctx.answersClick(click('ans-send'));
  assert.strictEqual(sent.length, 1);
});

test('клавиша, ничего не изменившая, не сбивает чтение комментария', () => {
  const { ctx } = page(CHOICES);
  let scrolls = 0;
  ctx.answersPanel.querySelector = () => ({ scrollIntoView: () => scrolls++ });
  ctx.applyAnswers(PickerAnswers.onKey(ctx.answersState, '0'));
  assert.strictEqual(scrolls, 0);
  ctx.applyAnswers(PickerAnswers.onKey(ctx.answersState, '1'));
  assert.strictEqual(scrolls, 1);
});

test('пока ответ уходит, выбор этого кадра не меняется, а Tab и Esc работают', () => {
  const { ctx, sent } = page(CHOICES);
  let left = 0;
  ctx.leaveAnswers = () => left++;
  ctx.answersState = { ...PickerAnswers.onKey(ctx.answersState, 'a').state, hint: 'sending…' };
  ctx.answersBusy = { id: 's1', version: 'v1' };
  ctx.answersClick(click('ans-opt', { q: '1', letter: 'b' }));
  ctx.answersClick(click('ans-send'));
  ctx.applyAnswers(PickerAnswers.onKey(ctx.answersState, 'Backspace'));
  assert.strictEqual(ctx.answersState.picks[0].letter, 'a');
  assert.strictEqual(ctx.answersState.hint, 'sending…');
  assert.deepStrictEqual(sent, []);
  ctx.applyAnswers(PickerAnswers.onKey(ctx.answersState, 'Escape'));
  assert.strictEqual(left, 1);
  // Ушли на другой кадр — его выбирать можно.
  ctx.answersState = PickerAnswers.initialState({ ...CHOICES, id: 's2' });
  ctx.answersClick(click('ans-opt', { q: '1', letter: 'b' }));
  assert.strictEqual(ctx.answersState.picks[0].letter, 'b');
});

test('тик с новым возрастом правит один узел, а не всю панель', () => {
  // Переписанная панель теряла бы клик, начатый на прежнем узле, и выделение
  // в тексте комментария.
  const age = { textContent: '' };
  let writes = 0;
  let now = 5000;
  const ctx = {
    window: { PickerAnswers: { render: () => PickerAnswers.render(PickerAnswers.initialState({ ...CHOICES, at: 1 }), now) } },
    answersState: {},
    answersHtml: '',
    answersPanel: { style: {}, querySelector: () => age, set innerHTML(v) { writes++; } },
    list: { style: {} },
    message: { style: {} },
    notice: '',
    selectionSync: { sync: () => {} },
  };
  vm.createContext(ctx);
  vm.runInContext(sourceOf('renderAnswers'), ctx, { filename: 'sessions.html' });
  ctx.renderAnswers();
  now = 7000;
  ctx.renderAnswers();
  assert.strictEqual(writes, 1);
  assert.strictEqual(age.textContent, '6s');
});
