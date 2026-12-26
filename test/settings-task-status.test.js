// Вкладка Task status окна настроек: список статусов и ключ идут мимо config.yaml,
// командами на машине сессий. Функции вычитаны из settings.html и идут в vm.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SETTINGS_HTML = fs.readFileSync(path.join(__dirname, '..', 'settings.html'), 'utf8');

function sourceOf(re, what) {
  const found = SETTINGS_HTML.match(re);
  assert.ok(found, `${what} не найден в settings.html — тест сторожит не то`);
  return found[0];
}
const fn = name => sourceOf(new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`), name);
const FUNCTIONS = ['taskKeyPlaceholder', 'taskKeyNote', 'taskListHtml', 'paintTaskKey', 'paintTaskStatus', 'loadTaskStatuses', 'applyTaskStatuses', 'askTaskStatuses',
  'taskStatusAction', 'taskStatusEdit', 'saveTaskKey', 'testTaskKey'];

const flush = () => new Promise(resolve => setImmediate(resolve));
const statuses = () => [
  { id: 'decide', name: 'Решить', turn: 'you', when: 'ждёт ответа', detail: 'вопрос', date: null },
  { id: 'later', name: 'Отложена', turn: 'nobody', when: 'потом', detail: 'что', date: 'name' },
  { id: 'done', name: 'Готово', turn: 'done', when: 'всё', detail: '', date: null },
];
const list = (over = {}) => ({ ok: true, owner: 'Ann', statuses: statuses(), custom: false, keyTail: 'a1b2', orphans: [], ...over });

/** Вкладка с подставными командами; `answers[cmd:action]` — ответ или функция. */
async function tab(answers = {}) {
  const calls = [];
  // Поле ключа и подпись под ним — живые узлы, список — перерисовываемый.
  const boxes = {
    '#task-status-list': { innerHTML: '' }, '[data-ts="key"]': { value: '', placeholder: '' }, '[data-ts-keynote]': { textContent: '' },
  };
  const ctx = {
    config: { sshHost: 'agg' },
    esc: s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])),
    page: { querySelector: sel => boxes[sel] || null },
    invoke: async (cmd, args) => {
      calls.push({ cmd, ...args });
      const reply = answers[`${cmd}:${args.action}`];
      return typeof reply === 'function' ? reply() : reply;
    },
  };
  vm.createContext(ctx);
  vm.runInContext(sourceOf(/\n {2}const taskTab = \{[\s\S]*?\n {2}\};\n/, 'taskTab') + FUNCTIONS.map(fn).join('\n'),
    ctx, { filename: 'settings.html' });
  await ctx.loadTaskStatuses();
  const sent = cmd => calls.filter(c => c.cmd === cmd);
  const html = () => [boxes['[data-ts="key"]'].placeholder, boxes['[data-ts-keynote]'].textContent, boxes['#task-status-list'].innerHTML].join('\n');
  return { ctx, calls, sent, html, boxes };
}

test('загрузка: список, имя и хвост ключа', async () => {
  const t = await tab({ 'task_statuses:load': list({ orphans: [{ name: 'Жду', count: 3 }] }) });
  assert.deepStrictEqual(t.calls[0], { cmd: 'task_statuses', source: 'agg', action: 'load', body: '' });
  assert.match(t.html(), /saved, ends with …a1b2/);
  assert.match(t.html(), /Your name in agent messages/);
  assert.match(t.html(), /value="Ann"/);
  assert.match(t.html(), /3 open tasks still use "Жду"/);
  assert.match(t.html(), /Save statuses/);
  assert.doesNotMatch(t.html(), /data-field/, 'ничего из этого не поле формы и в config.yaml не идёт');
  // У «Готово» нет ни Delete, ни выбора хода.
  assert.strictEqual(t.html().match(/data-ts="delete"/g).length, 2);
  assert.strictEqual(t.html().match(/<select/g).length, 2);
});

test('отказ load: причина, списка и Save statuses нет', async () => {
  for (const reply of [{ ok: false, error: 'failed', why: 'update ccfzf' }, () => Promise.reject('no answer in 20 s')]) {
    const t = await tab({ 'task_statuses:load': reply });
    assert.match(t.html(), /update ccfzf|no answer in 20 s/);
    assert.doesNotMatch(t.html(), /Save statuses|data-ts="add"/);
    await t.ctx.taskStatusAction('save');
    assert.strictEqual(t.sent('task_statuses').length, 1, 'пустой список поверх настоящего не уходит');
  }
});

test('save: id и date как пришли, правки и порядок - в теле', async () => {
  const t = await tab({ 'task_statuses:load': list(), 'task_statuses:save': list() });
  t.ctx.taskStatusEdit('owner', 'Bob');
  t.ctx.taskStatusEdit('name', 'Подумать', 0);
  t.ctx.taskStatusAction('down', 0);
  t.ctx.taskStatusAction('add');
  t.ctx.taskStatusEdit('name', 'Новый', 3);
  await t.ctx.taskStatusAction('save');
  const body = JSON.parse(t.sent('task_statuses')[1].body);
  assert.strictEqual(body.owner, 'Bob');
  assert.deepStrictEqual(body.statuses.map(s => [s.id, s.name, s.date]),
    [['later', 'Отложена', 'name'], ['decide', 'Подумать', null], ['done', 'Готово', null], [undefined, 'Новый', null]]);
  assert.ok(!('open' in body.statuses[0]), 'раскрытость строки - дело страницы');
  assert.match(t.html(), /saved/);
});

test('отказ save: why на виду, набранное на месте', async () => {
  const t = await tab({ 'task_statuses:load': list(), 'task_statuses:save': { ok: false, error: 'invalid', why: 'status "X": empty when' } });
  t.ctx.taskStatusEdit('name', 'X', 0);
  await t.ctx.taskStatusAction('save');
  assert.match(t.html(), /empty when/);
  assert.match(t.html(), /value="X"/);
});

test('Reset только после подтверждения', async () => {
  const t = await tab({ 'task_statuses:load': list(), 'task_statuses:reset': list() });
  await t.ctx.taskStatusAction('reset');
  assert.match(t.html(), /data-ts="reset-yes"/);
  await t.ctx.taskStatusAction('reset-no');
  assert.strictEqual(t.sent('task_statuses').length, 1);
  await t.ctx.taskStatusAction('reset');
  await t.ctx.taskStatusAction('reset-yes');
  assert.strictEqual(t.sent('task_statuses')[1].action, 'reset');
});

test('несохранённые правки переживают уход со вкладки и обратно', async () => {
  const t = await tab({ 'task_statuses:load': () => list() });
  t.ctx.taskStatusEdit('name', 'Своё', 0);
  await t.ctx.loadTaskStatuses();
  assert.match(t.html(), /value="Своё"/);
});

test('ключ: уходит командой, поле очищается; Test ждёт сохранения', async () => {
  let done;
  const t = await tab({
    'task_statuses:load': list(),
    'task_jev_key:save': () => new Promise(resolve => { done = resolve; }),
    'task_jev_key:test': { ok: true, ms: 277 },
  });
  const input = { value: ' sk-test-0000 ' };
  t.ctx.saveTaskKey(input);
  assert.strictEqual(input.value, '', 'ключ в поле не остаётся');
  const tested = t.ctx.testTaskKey();
  await flush();
  assert.strictEqual(t.sent('task_jev_key').length, 1, 'проверка не обгоняет запись');
  done({ ok: true, keyTail: '0000' });
  await tested;
  assert.deepStrictEqual(t.sent('task_jev_key'), [
    { cmd: 'task_jev_key', source: 'agg', action: 'save', key: 'sk-test-0000' },
    { cmd: 'task_jev_key', source: 'agg', action: 'test', key: '' },
  ]);
  assert.match(t.html(), /ok, 277 ms/);
  assert.match(t.html(), /ends with …0000/);
  assert.doesNotMatch(t.html(), /sk-test/);
  t.ctx.saveTaskKey({ value: '   ' });
  assert.strictEqual(t.sent('task_jev_key').length, 2, 'пустое поле - прежний ключ');
});

test('отказ Test - why', async () => {
  const t = await tab({ 'task_statuses:load': list(), 'task_jev_key:test': { ok: false, error: 'key-refused', why: 'TypeSafe refused the key' } });
  await t.ctx.testTaskKey();
  assert.match(t.html(), /TypeSafe refused the key/);
});

test('набираемый ключ переживает ответы команд: поле не перерисовывается', async () => {
  const t = await tab({ 'task_statuses:load': () => list(), 'task_jev_key:test': { ok: true, ms: 5 } });
  const input = t.boxes['[data-ts="key"]'];
  input.value = 'набираю';
  await t.ctx.loadTaskStatuses();
  assert.strictEqual(t.ctx.page.querySelector('[data-ts="key"]'), input);
  assert.strictEqual(input.value, 'набираю');
  const paint = sourceOf(/\n {2}function paintTaskKey\(\) \{[\s\S]*?\n {2}\}\n/, 'paintTaskKey');
  assert.doesNotMatch(paint, /innerHTML/);
});

test('пока идёт запись списка, второй Save и Reset не уходят', async () => {
  let done;
  const t = await tab({ 'task_statuses:load': list(), 'task_statuses:save': () => new Promise(resolve => { done = resolve; }) });
  const first = t.ctx.taskStatusAction('save');
  await t.ctx.taskStatusAction('save');
  await t.ctx.taskStatusAction('reset');
  await t.ctx.taskStatusAction('reset-yes');
  assert.strictEqual(t.sent('task_statuses').length, 2);
  done(list());
  await first;
  assert.match(t.html(), /saved/);
});

test('чтение списка, начатое до записи, её результат не затирает', async () => {
  const loads = [];
  const t = await tab({
    'task_statuses:load': () => (loads.length ? new Promise(resolve => loads.push(resolve)) : (loads.push(null), list())),
    'task_statuses:save': list({ owner: 'Saved' }),
  });
  const reload = t.ctx.loadTaskStatuses();
  await t.ctx.taskStatusAction('save');
  loads[1](list({ owner: 'Old' }));
  await reload;
  assert.match(t.html(), /value="Saved"/);
});
