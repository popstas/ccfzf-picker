// Карточка итогов в окне Answer, страница: функции sessions.html в vm, тем же
// приёмом, что в answers-task-status.test.js. Разметка самой карточки — task-summary.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PickerAnswers = require('../frontend-src/picker-answers.js');
const TaskSummary = require('../frontend-src/task-summary.js');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

const review = (over = {}) => ({ id: 's1', version: 'v1', kind: 'review', text: 'Готово.', waiting: [], ...over });
const DONE = { id: 's1', source: 'agg', task: { text: 'Задача', done: true } };
const OK = { ok: true, steps: { count: 4, seconds: 2072, forecastMin: 60 }, prs: [] };

/** Страница на кадре `frame`; `task_summary` не отвечает, пока тест не назовёт ответ. */
function page({ frame = review(), row = DONE, config = {} } = {}) {
  const calls = [];
  const box = { innerHTML: '', hidden: true };
  const ctx = {
    window: { TaskSummary },
    CONFIG: { answersTaskSummary: true, sshHost: 'other', ...config },
    answersState: { frame },
    answersBody: { querySelector: () => box },
    taskSummaryMemory: new Map(),
    answersRow: id => (row && row.id === id ? row : undefined),
    invoke: (cmd, args) => new Promise((resolve, reject) => calls.push({ cmd, ...args, resolve, reject })),
  };
  vm.createContext(ctx);
  vm.runInContext(['taskStatusKey', 'paintTaskSummary', 'loadTaskSummary'].map(sourceOf).join('\n'), ctx);
  const paint = () => ctx.paintTaskSummary(box, ctx.answersRow(ctx.answersState.frame.id));
  const settle = () => new Promise(resolve => setImmediate(resolve));
  paint();
  return { ctx, box, calls, paint, settle };
}

test('закрытая задача на последнем ответе: один вызов на версию, карточка под текстом', async () => {
  const p = page();
  p.paint();
  assert.deepStrictEqual(p.calls.map(c => [c.cmd, c.source, c.id]), [['task_summary', 'agg', 's1']]);
  assert.strictEqual(p.box.hidden, true);
  p.calls[0].resolve(OK);
  await p.settle();
  assert.strictEqual(p.box.hidden, false);
  assert.ok(p.box.innerHTML.includes('4 steps · 34m of 60m forecast'));
  p.paint();
  assert.strictEqual(p.calls.length, 1);
});

test('closed и resumable — тоже последний ответ', () => {
  for (const over of [{ closed: true, readOnly: true }, { resumable: true }]) {
    assert.strictEqual(page({ frame: review(over) }).calls.length, 1, JSON.stringify(over));
  }
});

test('не зовётся: задача открыта, прошлый ответ, лог, не review, галка выключена', () => {
  const cases = {
    'задача открыта': { row: { ...DONE, task: { text: 'З', done: false } } },
    'задачи нет': { row: { ...DONE, task: null } },
    'строки нет': { row: null },
    'прошлый ответ': { frame: review({ history: { index: 1, total: 2, next: 'e2' } }) },
    'ответ из лога': { frame: review({ history: { index: 1, total: 1, kind: 'log' } }) },
    'не review': { frame: review({ kind: 'choices' }) },
    'галка выключена': { config: { answersTaskSummary: false } },
  };
  for (const [name, over] of Object.entries(cases)) assert.strictEqual(page(over).calls.length, 0, name);
});

test('отказ, обрыв и ответ прежней версии — карточки нет и повторного вызова нет', async () => {
  for (const finish of [c => c.resolve({ ok: false, why: 'update ccfzf' }), c => c.reject('no answer in 20 s')]) {
    const p = page();
    finish(p.calls[0]);
    await p.settle();
    p.paint();
    assert.strictEqual(p.box.hidden, true);
    assert.strictEqual(p.box.innerHTML, '');
    assert.strictEqual(p.calls.length, 1);
  }
});

test('опоздавший ответ не рисуется на чужом кадре', async () => {
  const p = page();
  p.ctx.answersState = { frame: review({ id: 's2' }) };
  p.paint();
  p.calls[0].resolve(OK);
  await p.settle();
  assert.strictEqual(p.box.innerHTML, '');
});

test('разметка кадра review: место карточки под текстом и до строки клавиш', () => {
  const html = PickerAnswers.render(PickerAnswers.initialState(review()), 0);
  const at = s => html.indexOf(s);
  assert.ok(at('ans-review') < at('ans-tsum') && at('ans-tsum') < at('ans-keys'), html);
});
