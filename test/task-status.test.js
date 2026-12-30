// Строка статуса задачи в окне Answer: чистые функции frontend-src/task-status.js
// и клавиша `t` в picker-answers.js.
const { test } = require('node:test');
const assert = require('node:assert');

const TaskStatus = require('../frontend-src/task-status.js');
const PickerAnswers = require('../frontend-src/picker-answers.js');
const keysOf = require('./keys-of');
const { messageText, canDetect, autoMode, keyAction, render, closeTaskText, requestBody } = TaskStatus;
const { initialState, onKey, keyOfEvent } = PickerAnswers;

const config = (over = {}) => ({
  taskStatusShow: true, taskStatusAuto: false, ...over,
});
const review = (over = {}) => ({ id: 's1', version: 'v1', kind: 'review', state: 'idle', text: 'Готово.', ...over });
const choices = (over = {}) => ({
  id: 's1', version: 'v1', kind: 'choices', state: 'question', message: 'Смотри.',
  questions: [{ n: 1, text: 'Мержить?', options: [{ letter: 'a', text: 'да' }, { letter: 'b', text: 'нет' }] }], ...over,
});
const dialog = () => ({ id: 's1', version: 'v1', kind: 'dialog', state: 'question', dialog: { question: 'Allow?', options: [{ n: 1, text: 'Yes' }] } });

const file = (name, turn = 'nobody', detail = '') => ({ name, turn, detail });
const det = (name, confidence, over = {}) => ({ name, turn: 'you', confidence, manual: false, top: [], ...over });
const reply = (over = {}) => ({
  ok: true, session: 'kb', task: { title: 'Задача про тесты', vault: 'home', status: file('Осталась проверка', 'nobody', 'бот до 28.12') },
  taskWhy: null, detected: null, written: false, canUndo: false, previous: null, ...over,
});
const line = (over = {}) => render({ reply: reply(), busy: null, error: '', min: 0.6, can: true, ...over });
const acts = html => [...html.matchAll(/data-act="(\w+)"/g)].map(m => m[1]);
const text = html => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

test('messageText: весь текст сообщения по кадрам', () => {
  assert.strictEqual(messageText(review()), 'Готово.');
  assert.strictEqual(messageText(choices()), 'Смотри.\n1. Мержить?\na) да\nb) нет');
  assert.strictEqual(messageText(dialog()), 'Allow?\n1. Yes');
  assert.strictEqual(messageText({ kind: 'none', reason: 'working' }), '');
  assert.strictEqual(messageText(review({ text: '  ' })), '');
});

test('canDetect: есть текст, не только чтение, не прошлый ответ', () => {
  assert.strictEqual(canDetect(review()), true);
  assert.strictEqual(canDetect(review({ history: { index: 3, total: 3, prev: 'a', next: null } })), true);
  assert.strictEqual(canDetect(review({ history: { index: 2, total: 3, next: 'live' } })), false);
  assert.strictEqual(canDetect(review({ history: { kind: 'log' } })), false);
  assert.strictEqual(canDetect(review({ readOnly: true })), false);
  assert.strictEqual(canDetect({ kind: 'none', id: 's1' }), false);
});

test('autoMode: auto × вопросы - вопросы отсеивает машина сессий, не страница', () => {
  for (const auto of [false, true]) {
    for (const frame of [review(), choices()]) {
      assert.strictEqual(autoMode(frame, config({ taskStatusAuto: auto })), auto ? 'auto' : 'read');
    }
  }
});

test('autoMode: диалог - тоже вопрос; работающая сессия и прошлый ответ только читаются; выключено - ничего', () => {
  const auto = config({ taskStatusAuto: true });
  // Сообщения с вопросами отсеивает машина сессий (`skipQuestions`).
  assert.strictEqual(autoMode(dialog(), auto), 'auto');
  assert.strictEqual(autoMode(review({ state: 'active' }), auto), 'read');
  assert.strictEqual(autoMode(review({ history: { next: 'live' } }), auto), 'read');
  assert.strictEqual(autoMode(review(), config({ taskStatusShow: false, taskStatusAuto: true })), null);
  // Без текста `claude-wt task status` отказывает разбором: не зовём.
  assert.strictEqual(autoMode({ kind: 'none', id: 's1' }, auto), null);
});

test('читаем: пустая строка той же высоты', () => {
  const html = line({ reply: null, busy: 'read' });
  assert.match(html, /class="ans-status[ "]/);
  assert.strictEqual(text(html), '');
});

test('есть статус: цвет по ходу, подробность, задача, t', () => {
  const html = line();
  assert.match(html, /turn-c-cyan/);
  assert.strictEqual(text(html), 'Осталась проверка бот до 28.12 Задача про тесты t');
  assert.deepStrictEqual(acts(html), ['menu', 't']);
});

test('статуса в файле нет', () => {
  const html = line({ reply: reply({ task: { title: 'Задача про тесты', status: null } }) });
  assert.strictEqual(text(html), 'no status Задача про тесты t');
});

test('цвета по ходу', () => {
  const cls = turn => line({ reply: reply({ task: { title: 'x', status: file('a', turn) } }) }).match(/turn-c-\w+/)[0];
  assert.deepStrictEqual(['you', 'agent', 'done', 'other', 'nobody', 'unclear', null].map(cls),
    ['amber', 'project', 'green', 'purple', 'cyan', 'grey', 'grey'].map(c => `turn-c-${c}`));
});

test('цвет ответственного из ответа: в строке, меню, вариантах и по строке списка', () => {
  const blue = { ...file('a', 'you'), color: 'blue' };
  assert.match(line({ reply: reply({ task: { title: 'x', status: blue } }) }), /ans-status turn-c-blue/);
  assert.match(line({ reply: reply({ task: { title: 'x', status: blue } }), list: [{ name: 'b', turn: 'you', color: 'red' }] }),
    /ts-name turn-c-red" data-act="set" data-name="b"/);
  assert.match(line({ reply: reply({ detected: { ...det('Решить', 0.93), color: 'orange' } }) }), /turn-c-orange/);
  assert.match(line({ reply: reply({ detected: { ...det('Решить', 0.2), top: [{ name: 'c', turn: 'agent', color: 'green', p: 0.2 }] } }) }),
    /ts-name turn-c-green/);
  assert.match(line({ reply: null, known: { name: 'Решить', turn: 'you', color: 'purple', manual: true } }), /ans-status turn-c-purple/);
});

test('думает', () => {
  const html = line({ busy: 'detect' });
  assert.strictEqual(text(html), 'detecting… Задача про тесты');
  assert.deepStrictEqual(acts(html), []);
});

test('не записан: новый, уверенность, прежний, Save t', () => {
  const html = line({ reply: reply({ detected: det('Решить', 0.931) }) });
  assert.strictEqual(text(html), 'Решить 0.93 in file: Осталась проверка Задача про тесты Save t');
  assert.match(html, /turn-c-amber/);
  assert.match(html, /data-act="save" data-name="Решить"/);
});

test('записан: was, undo и t видны сразу', () => {
  const html = line({ reply: reply({
    task: { title: 'Задача про тесты', status: file('Решить', 'you', 'см. ответ kb 26.12 01:00') },
    detected: det('Решить', 0.93), written: true, canUndo: true, previous: 'Осталась проверка',
  }) });
  assert.strictEqual(text(html), 'Решить 0.93 was: Осталась проверка Задача про тесты undo t');
  assert.deepStrictEqual(acts(html), ['menu', 'undo', 't']);
});

test('ниже порога: три кнопки, «Готово» среди них не бывает', () => {
  const top = [{ name: 'Решить', turn: 'you', p: 0.48 }, { name: 'Готово', turn: 'done', p: 0.3 },
    { name: 'Ждём ответа', turn: 'nobody', p: 0.12 }, { name: 'В работе', turn: 'agent', p: 0.05 }];
  const html = line({ reply: reply({ detected: det('Решить', 0.48, { top }) }) });
  assert.strictEqual(text(html), 'not sure, pick: Решить 0.48 Ждём ответа 0.12 В работе 0.05 t');
  assert.deepStrictEqual(acts(html), ['set', 'set', 'set', 't']);
});

test('порог из настроек', () => {
  const html = line({ reply: reply({ detected: det('Решить', 0.7) }), min: 0.8 });
  assert.match(text(html), /^not sure, pick:/);
});

test('готово: только Close task', () => {
  const html = line({ reply: reply({ detected: det('Готово', 0.91, { turn: 'done' }) }) });
  assert.strictEqual(text(html), 'Готово 0.91 Задача про тесты Close task');
  assert.deepStrictEqual(acts(html), ['close']);
});

test('задачи нет: строки нет, пока не нажат t', () => {
  const none = reply({ task: null, taskWhy: 'none', detected: det('Решить', 0.93) });
  assert.strictEqual(line({ reply: none }), '');
  for (const busy of ['read', 'auto']) assert.strictEqual(line({ reply: null, busy, noTask: true }), '');
  assert.match(line({ reply: null, busy: 'detect', noTask: true }), /detecting…/);
  assert.match(line({ reply: null, error: 'no answer in 20 s', noTask: true }), /no answer/);
});

test('задачи нет (по t) или их две: причина, без кнопок записи', () => {
  const none = line({ asked: true, reply: reply({ task: null, taskWhy: 'none', detected: det('Решить', 0.93) }) });
  assert.strictEqual(text(none), 'Решить 0.93 no task is signed with this session');
  assert.deepStrictEqual(acts(none), []);
  const many = line({ reply: reply({ task: null, taskWhy: 'many' }) });
  assert.strictEqual(text(many), 'two tasks are signed with this session');
});

test('ошибка: why и t', () => {
  const refused = line({ reply: reply({ ok: false, error: 'limit', why: 'TypeSafe limit' }) });
  assert.strictEqual(text(refused), 'TypeSafe limit Задача про тесты t');
  const thrown = line({ reply: null, error: 'no answer in 20 s' });
  assert.strictEqual(text(thrown), 'no answer in 20 s t');
});

test('прошлый ответ: статус виден, кнопок нет', () => {
  const html = line({ can: false });
  assert.strictEqual(text(html), 'Осталась проверка бот до 28.12 Задача про тесты');
  assert.deepStrictEqual(acts(html), []);
});

test('список статусов по клику - все, кроме «Готово»', () => {
  const list = [{ name: 'Решить', turn: 'you' }, { name: 'В работе', turn: 'agent' }, { name: 'Готово', turn: 'done' }];
  const html = line({ list });
  assert.deepStrictEqual([...html.matchAll(/data-act="set" data-name="([^"]*)"/g)].map(m => m[1]), ['Решить', 'В работе']);
});

test('всё из ответа экранируется', () => {
  const bad = '<img src=x onerror=alert(1)>';
  const list = [{ name: bad, turn: 'you' }];
  for (const html of [
    line({ reply: reply({ task: { title: bad, status: file(bad, 'you', bad) }, canUndo: true, previous: bad }), list }),
    line({ reply: reply({ detected: det(bad, 0.9) }) }),
    line({ reply: reply({ detected: det(bad, 0.1, { top: [{ name: bad, turn: 'you', p: 0.1 }] }) }) }),
    line({ reply: reply({ ok: false, why: bad }) }),
  ]) assert.ok(!html.includes('<img'), html);
});

test('keyAction: сохранить показанное или определить заново', () => {
  const c = 0.6;
  assert.strictEqual(keyAction(reply({ detected: det('Решить', 0.9) }), c), 'save');
  assert.strictEqual(keyAction(reply({ detected: det('Решить', 0.5) }), c), 'detect');
  assert.strictEqual(keyAction(reply({ detected: det('Готово', 0.9, { turn: 'done' }) }), c), 'detect');
  assert.strictEqual(keyAction(reply({ detected: det('осталась проверка', 0.9) }), c), 'detect');
  assert.strictEqual(keyAction(reply({ task: null, taskWhy: 'none', detected: det('Решить', 0.9) }), c), 'detect');
  assert.strictEqual(keyAction(reply({ ok: false, detected: det('Решить', 0.9) }), c), 'detect');
  assert.strictEqual(keyAction(null, c), 'detect');
});

test('t: статус на любом кадре с сессией, в раскладке ЙЦУКЕН тоже', () => {
  const key = keyOfEvent({ code: 'KeyT', key: 'е' });
  assert.strictEqual(key, 't');
  for (const frame of [review(), choices(), dialog()]) {
    assert.strictEqual(onKey(initialState(frame), key).status, true, frame.kind);
  }
});

test('t при открытом поле - буква; только чтение и Loading - ничего', () => {
  const open = { ...initialState(review()), reply: { text: '' } };
  assert.strictEqual(onKey(open, 't').status, undefined);
  assert.strictEqual(onKey(open, 't').handled, false);
  assert.strictEqual(onKey(initialState(review({ readOnly: true })), 't').status, undefined);
  assert.strictEqual(onKey(initialState({ kind: 'none', id: 's1', loading: true }), 't').status, undefined);
  assert.strictEqual(onKey(initialState(review()), { key: 't', shift: true }).status, undefined);
});

test('подсказка t status - только когда t работает', () => {
  const hint = (frame, opts) => keysOf(PickerAnswers.render(initialState(frame), 0, opts));
  for (const frame of [review(), choices(), dialog()]) {
    assert.match(hint(frame, { statusKey: true }), /s snooze · t status · \^R refresh/, frame.kind);
    assert.doesNotMatch(hint(frame), /t status/, frame.kind);
  }
});

test('строка статуса встаёт под шапкой', () => {
  const html = PickerAnswers.render(initialState(review({ name: 'kb' })), 0, { statusHtml: '<div class="ans-status">S</div>' });
  assert.match(html, /<div class="ans-head">.*?<\/div><div class="ans-status">S<\/div>/s);
  const both = PickerAnswers.render(initialState(review({ name: 'kb' })), 0, { taskHtml: 'T', statusHtml: '<div class="ans-status">S</div>' });
  assert.match(both, /<div class="ans-head">.*?<\/div><div class="ans-task">T<\/div><div class="ans-status">S<\/div>/s);
});

test('готово, а команду отправить нельзя: вместо кнопки - куда идти', () => {
  const html = line({ reply: reply({ detected: det('Готово', 0.91, { turn: 'done' }) }), canClose: false });
  assert.strictEqual(text(html), 'Готово 0.91 Задача про тесты close the task in the session window');
  assert.deepStrictEqual(acts(html), []);
});

test('Close task: одна строка с вольтом и задачей, без переводов строк и управляющих', () => {
  assert.strictEqual(closeTaskText({ vault: 'home', title: 'Починить\n/quit\r\n\u001b[31mтесты\u2028тут ' }),
    'Закрой задачу в tasks.md вольта home (скилл close-task): Починить /quit [31mтесты тут');
});

test('«Готово» ниже порога: Close task среди вариантов', () => {
  const top = [{ name: 'Готово', turn: 'done', p: 0.48 }, { name: 'Решить', turn: 'you', p: 0.3 }];
  const unsure = reply({ detected: det('Готово', 0.48, { turn: 'done', top }) });
  const html = line({ reply: unsure });
  assert.strictEqual(text(html), 'not sure, pick: Close task 0.48 Решить 0.30 t');
  assert.deepStrictEqual(acts(html), ['close', 'set', 't']);
  // Правила те же, что у кнопки выше порога.
  const noSend = line({ reply: unsure, canClose: false });
  assert.match(text(noSend), /close the task in the session window/);
  assert.deepStrictEqual(acts(noSend), ['set', 't']);
  assert.deepStrictEqual(acts(line({ reply: unsure, can: false })), []);
  assert.doesNotMatch(line({ reply: { ...unsure, task: null, taskWhy: 'many' } }), /Close task/);
});

test('Close task с путём вольта: называет файл правил', () => {
  assert.strictEqual(closeTaskText({ vault: 'home', title: 'Тесты', vaultPath: '/vaults/demo\n/quit' }),
    'Закрой задачу в tasks.md вольта home: Тесты. Правила - /vaults/demo /quit/skills/close-task/SKILL.md, прочитай и выполни их.');
});

test('тело запроса: у автовызова - questions по кадру, у set - название', () => {
  assert.deepStrictEqual(JSON.parse(requestBody(review(), 'auto')), { text: 'Готово.', questions: false });
  assert.strictEqual(JSON.parse(requestBody(choices(), 'auto')).questions, true);
  assert.strictEqual(JSON.parse(requestBody(dialog(), 'auto')).questions, true);
  assert.deepStrictEqual(JSON.parse(requestBody(choices(), 'set', 'Решить')), { text: messageText(choices()), name: 'Решить' });
  assert.deepStrictEqual(JSON.parse(requestBody(review(), 'read')), { text: 'Готово.' });
});

test('confidence null (статус вопросам без модели) - уверен, числа нет', () => {
  const view = reply({ detected: det('Решить', null) });
  const html = line({ reply: view });
  assert.strictEqual(text(html), 'Решить in file: Осталась проверка Задача про тесты Save t');
  assert.doesNotMatch(html, /null/);
  assert.strictEqual(keyAction(view, 0.6), 'save');
});

test('skipped от --auto - не ошибка', () => {
  for (const skipped of ['not-linked', 'questions', 'stale']) {
    const html = line({ reply: reply({ skipped, written: false }) });
    assert.doesNotMatch(html, /ts-why/, skipped);
  }
  assert.strictEqual(line({ reply: reply({ skipped: 'not-linked', task: null, taskWhy: 'none' }) }), '');
});

test('до ответа по ssh строка рисуется из taskStatus сессии', () => {
  const known = { name: 'Решить', turn: 'you', confidence: 0.93, manual: false };
  const html = line({ reply: null, busy: 'read', known });
  assert.strictEqual(text(html), 'Решить 0.93');
  assert.match(html, /turn-c-amber/);
  assert.strictEqual(text(line({ reply: null, known: { ...known, confidence: null } })), 'Решить');
  assert.strictEqual(text(line({ reply: null, known: { ...known, manual: true, confidence: 1 } })), 'Решить');
});
