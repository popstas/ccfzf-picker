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
const FUNCTIONS = ['taskKeyPlaceholder', 'taskKeyNote', 'taskTurnsHtml', 'taskListHtml', 'paintTaskKey', 'paintTaskStatus', 'loadTaskStatuses', 'applyTaskStatuses', 'askTaskStatuses',
  'taskStatusAction', 'taskStatusEdit', 'saveTaskKey', 'testTaskKey',
  'writeTaskStatuses', 'taskDetectHtml', 'taskDetectNote', 'paintTaskDetect', 'taskSettingSet'];
const SETTINGS = ['atTurnEnd', 'onlyLinked', 'skipQuestions', 'autoWrite', 'minConfidence'];
const settings = (over = {}) => ({ atTurnEnd: false, onlyLinked: false, skipQuestions: true, autoWrite: false, minConfidence: 0.6, ...over });

const flush = () => new Promise(resolve => setImmediate(resolve));
const statuses = () => [
  { id: 'decide', name: 'Решить', turn: 'you', when: 'ждёт ответа', detail: 'вопрос', date: null },
  { id: 'later', name: 'Отложена', turn: 'nobody', when: 'потом', detail: 'что', date: 'name' },
  { id: 'done', name: 'Готово', turn: 'done', when: 'всё', detail: '', date: null },
];
const turns = () => [
  { id: 'you', name: 'You', color: 'amber' }, { id: 'agent', name: 'Agent', color: 'project' },
  { id: 'nobody', name: 'Nobody', color: 'cyan' },
];
const list = (over = {}) => ({ ok: true, owner: 'Ann', turns: turns(), statuses: statuses(), custom: false, keyTail: 'a1b2', orphans: [], settings: settings(), ...over });

/** Вкладка с подставными командами; `answers[cmd:action]` — ответ или функция. */
async function tab(answers = {}) {
  const calls = [];
  // Поле ключа и подпись под ним — живые узлы, список — перерисовываемый.
  const boxes = {
    '#task-status-list': { innerHTML: '' }, '[data-ts="key"]': { value: '', placeholder: '' }, '[data-ts-keynote]': { textContent: '' },
    '[data-ts-setnote]': { textContent: '' },
    ...Object.fromEntries(SETTINGS.map(k => [`[data-ts-set="${k}"]`, { type: k === 'minConfidence' ? 'text' : 'checkbox', checked: false, value: '', disabled: false }])),
  };
  const ctx = {
    window: { TurnColors: require('../frontend-src/turn-colors.js') },
    config: { sshHost: 'agg' },
    esc: s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])),
    page: { querySelector: sel => boxes[sel] || null },
    document: { activeElement: null },
    invoke: async (cmd, args) => {
      calls.push({ cmd, ...args });
      const reply = answers[`${cmd}:${args.action}`];
      return typeof reply === 'function' ? reply() : reply;
    },
  };
  vm.createContext(ctx);
  vm.runInContext(sourceOf(/\n {2}const taskTab = \{[\s\S]*?\n {2}\};\n/, 'taskTab')
    + sourceOf(/\n {2}const TASK_DETECT = \[[\s\S]*?\n {2}\];\n/, 'TASK_DETECT') + FUNCTIONS.map(fn).join('\n'),
    ctx, { filename: 'settings.html' });
  await ctx.loadTaskStatuses();
  const sent = cmd => calls.filter(c => c.cmd === cmd);
  const html = () => [boxes['[data-ts="key"]'].placeholder, boxes['[data-ts-keynote]'].textContent, boxes['#task-status-list'].innerHTML].join('\n');
  const set = key => boxes[`[data-ts-set="${key}"]`];
  const note = () => boxes['[data-ts-setnote]'].textContent;
  const writes = () => sent('task_statuses').filter(c => c.action === 'save').map(c => JSON.parse(c.body));
  return { ctx, calls, sent, html, boxes, set, note, writes };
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

test('настройки определения: значения с машины сессий, изменение уезжает сразу и без недописанных правок списка', async () => {
  const t = await tab({ 'task_statuses:load': list(), 'task_statuses:save': list({ settings: settings({ atTurnEnd: true }) }) });
  assert.deepStrictEqual(SETTINGS.map(k => t.set(k).disabled), [false, false, false, false, false]);
  assert.deepStrictEqual([t.set('atTurnEnd').checked, t.set('skipQuestions').checked, t.set('minConfidence').value], [false, true, '0.6']);
  t.ctx.taskStatusEdit('owner', 'Bob');
  await t.ctx.taskSettingSet('atTurnEnd', true);
  assert.deepStrictEqual(t.writes(), [{ owner: 'Ann', statuses: statuses(), settings: settings({ atTurnEnd: true }) }]);
  assert.strictEqual(t.set('atTurnEnd').checked, true);
  assert.strictEqual(t.note(), 'saved');
  assert.ok(!t.calls.some(c => c.cmd === 'save_config'));
  // Набранное в списке на месте.
  await t.ctx.taskStatusAction('reset-no');
  assert.match(t.html(), /value="Bob"/);
});

test('две галки подряд: записи по очереди, вторая несёт обе', async () => {
  const done = [];
  const t = await tab({ 'task_statuses:load': list(), 'task_statuses:save': () => new Promise(resolve => done.push(resolve)) });
  const first = t.ctx.taskSettingSet('atTurnEnd', true);
  const second = t.ctx.taskSettingSet('onlyLinked', true);
  await flush();
  assert.strictEqual(done.length, 1);
  done[0](list({ settings: settings({ atTurnEnd: true }) }));
  await flush();
  assert.strictEqual(t.set('onlyLinked').checked, true, 'ответ первой записи не снимает вторую галку');
  assert.deepStrictEqual(t.writes()[1].settings, settings({ atTurnEnd: true, onlyLinked: true }));
  done[1](list({ settings: settings({ atTurnEnd: true, onlyLinked: true }) }));
  await Promise.all([first, second]);
});

test('порог: запятая читается, вне 0..1 не уезжает', async () => {
  const t = await tab({ 'task_statuses:load': list(), 'task_statuses:save': list({ settings: settings({ minConfidence: 0.8 }) }) });
  for (const bad of ['1.5', '-1', '', 'x']) {
    await t.ctx.taskSettingSet('minConfidence', bad);
    assert.match(t.note(), /between 0 and 1/, bad);
  }
  assert.strictEqual(t.writes().length, 0);
  await t.ctx.taskSettingSet('minConfidence', '0,8');
  assert.strictEqual(t.writes()[0].settings.minConfidence, 0.8);
});

test('отказ записи настройки: галка возвращается, причина видна', async () => {
  const t = await tab({ 'task_statuses:load': list(), 'task_statuses:save': { ok: false, why: 'no answer in 20 s' } });
  t.set('atTurnEnd').checked = true;
  await t.ctx.taskSettingSet('atTurnEnd', true);
  assert.strictEqual(t.set('atTurnEnd').checked, false);
  assert.strictEqual(t.note(), 'no answer in 20 s');
});

test('без связи и со старым ccfzf галки недоступны, причина видна', async () => {
  const old = list();
  delete old.settings;
  for (const [reply, why] of [[{ ok: false, why: 'no route to host' }, /no route to host/], [old, /update ccfzf/]]) {
    const t = await tab({ 'task_statuses:load': reply });
    assert.deepStrictEqual(SETTINGS.map(k => t.set(k).disabled), [true, true, true, true, true]);
    assert.match(t.note(), why);
    await t.ctx.taskSettingSet('atTurnEnd', true);
    assert.strictEqual(t.writes().length, 0);
  }
});

test('Reset предупреждает про настройки определения и показывает новые значения', async () => {
  const t = await tab({
    'task_statuses:load': list({ settings: settings({ atTurnEnd: true }) }),
    'task_statuses:reset': list({ settings: settings() }),
  });
  assert.strictEqual(t.set('atTurnEnd').checked, true);
  await t.ctx.taskStatusAction('reset');
  assert.match(t.html(), /detection settings/);
  await t.ctx.taskStatusAction('reset-yes');
  assert.strictEqual(t.set('atTurnEnd').checked, false);
});

test('во время Reset галки недоступны и их значения не уезжают', async () => {
  let done;
  const t = await tab({
    'task_statuses:load': list({ settings: settings({ autoWrite: true }) }),
    'task_statuses:reset': () => new Promise(resolve => { done = resolve; }),
  });
  await t.ctx.taskStatusAction('reset');
  const reset = t.ctx.taskStatusAction('reset-yes');
  assert.deepStrictEqual(SETTINGS.map(k => t.set(k).disabled), [true, true, true, true, true]);
  await t.ctx.taskSettingSet('atTurnEnd', true);
  // Правка списка во время Reset не оставляет на галках значения до сброса.
  t.ctx.taskStatusEdit('owner', 'Bob');
  done(list({ settings: settings() }));
  await reset;
  assert.strictEqual(t.writes().length, 0);
  assert.deepStrictEqual([t.set('autoWrite').checked, t.set('autoWrite').disabled], [false, false]);
});

/** Строки раздела Responsible: имя, подпись числа статусов, доступна ли Delete. */
const responsible = html => [...html.matchAll(/<div class="ts-turn">([\s\S]*?)<\/div>/g)].map(([, row]) => [
  row.match(/data-ts-edit="turn-name"[^>]* value="([^"]*)"/)[1],
  row.match(/<span class="hint">([^<]*)<\/span>/)[1],
  !/data-ts="turn-delete"[^>]* disabled/.test(row),
]);

test('ответственные: имя, цвет, число статусов; Delete только без статусов', async () => {
  const more = [...statuses(), { id: 'x', name: 'Ещё', turn: 'you', when: 'w', detail: '', date: null },
    { id: 'y', name: 'И ещё', turn: 'you', when: 'w', detail: '', date: null }];
  const t = await tab({ 'task_statuses:load': list({ statuses: more }) });
  assert.match(t.html(), /Whose move a status means\. Colours are used in the session list and in Answer\./);
  assert.deepStrictEqual(responsible(t.html()), [['You', '3 statuses', false], ['Agent', 'no statuses', true], ['Nobody', '1 status', false]]);
  assert.match(t.html(), /<button type="button" class="ts-swatch turn-c-project" data-ts="turn-palette" data-ts-i="1" aria-label="Colour of Agent: project">/);
  assert.ok(t.html().indexOf('Responsible') < t.html().indexOf('<b>Statuses</b>'), 'раздел над статусами');
  await t.ctx.taskStatusAction('turn-delete', 0);
  assert.strictEqual(responsible(t.html()).length, 3, 'за кем есть статусы, не удаляется');
  await t.ctx.taskStatusAction('turn-delete', 1);
  assert.deepStrictEqual(responsible(t.html()).map(r => r[0]), ['You', 'Nobody']);
});

test('новый ответственный: свободный id, серый, сразу в выборе статусов и в теле Save', async () => {
  const own = [...turns(), { id: 'turn-1', name: 'Lawyer', color: 'blue' }];
  const t = await tab({ 'task_statuses:load': list({ turns: own }), 'task_statuses:save': list() });
  await t.ctx.taskStatusAction('turn-add');
  t.ctx.taskStatusEdit('turn-name', 'Bank', 4);
  t.ctx.taskStatusEdit('turn', 'turn-2', 0);
  await t.ctx.taskStatusAction('reset-no');
  assert.match(t.html(), /<option value="turn-2" selected>Bank<\/option>/);
  await t.ctx.taskStatusAction('save');
  const [body] = t.writes();
  assert.deepStrictEqual(Object.keys(body), ['owner', 'turns', 'statuses']);
  assert.deepStrictEqual(body.turns[4], { id: 'turn-2', name: 'Bank', color: 'grey' });
  assert.strictEqual(body.statuses[0].turn, 'turn-2');
});

test('новый статус берёт первого ответственного списка', async () => {
  const t = await tab({ 'task_statuses:load': list({ turns: turns().slice(1), statuses: [] }), 'task_statuses:save': list() });
  await t.ctx.taskStatusAction('add');
  await t.ctx.taskStatusAction('save');
  assert.strictEqual(t.writes()[0].statuses[0].turn, 'agent');
});

test('цвет: квадрат открывает десять, выбор меняет, закрывает и ждёт Save', async () => {
  const t = await tab({ 'task_statuses:load': () => list() });
  const palette = () => [...t.html().matchAll(/data-ts="turn-color" data-ts-i="(\d+)" data-ts-color="(\w+)"/g)];
  assert.strictEqual(palette().length, 0);
  await t.ctx.taskStatusAction('turn-palette', 1);
  assert.deepStrictEqual(palette().map(m => m[2]),
    ['project', 'grey', 'amber', 'orange', 'red', 'crimson', 'green', 'cyan', 'blue', 'purple']);
  assert.match(t.html(), /data-ts-color="project" aria-label="project" aria-pressed="true"/);
  await t.ctx.taskStatusAction('turn-color', 1, 'red');
  assert.strictEqual(palette().length, 0, 'палитра закрылась');
  assert.match(t.html(), /class="ts-swatch turn-c-red" data-ts="turn-palette" data-ts-i="1"/);
  assert.match(t.html(), /<b class="turn-c-amber">Решить<\/b>/);
  assert.strictEqual(t.writes().length, 0, 'до Save ничего не уезжает');
  // Правка не сохранена: повторный заход на вкладку её не затирает.
  await t.ctx.loadTaskStatuses();
  assert.match(t.html(), /ts-swatch turn-c-red/);
  await t.ctx.taskStatusAction('turn-palette', 1);
  await t.ctx.taskStatusAction('turn-palette', 1);
  assert.strictEqual(palette().length, 0, 'второе нажатие закрывает');
});

test('ccfzf без turns: update ccfzf, ключа turns в записи нет, выбор прежний', async () => {
  const old = list();
  delete old.turns;
  const t = await tab({ 'task_statuses:load': old, 'task_statuses:save': old });
  assert.match(t.html(), /<b>Responsible<\/b>[\s\S]*update ccfzf[\s\S]*<b>Statuses<\/b>/);
  assert.doesNotMatch(t.html(), /turn-add|ts-swatch/);
  assert.match(t.html(), /<option value="unclear">Unclear<\/option>/);
  await t.ctx.taskStatusAction('save');
  assert.ok(!('turns' in t.writes()[0]));
});

test('имя ответственного с разметкой и кавычкой экранировано', async () => {
  const nasty = [{ id: 'you', name: '<img src=x> "q', color: 'amber' }];
  const t = await tab({ 'task_statuses:load': list({ turns: nasty }) });
  assert.doesNotMatch(t.html(), /<img/);
  assert.match(t.html(), /value="&lt;img src=x&gt; &quot;q"/);
  assert.match(t.html(), /<option value="you" selected>&lt;img src=x&gt; &quot;q<\/option>/);
  assert.match(t.html(), /<span data-ts-whose="you">&lt;img src=x&gt; &quot;q<\/span>/);
});

test('галка определения не несёт недописанных turns; Reset называет список ответственных', async () => {
  const t = await tab({ 'task_statuses:load': list(), 'task_statuses:save': list() });
  t.ctx.taskStatusEdit('turn-name', 'Me', 0);
  await t.ctx.taskSettingSet('atTurnEnd', true);
  assert.ok(!('turns' in t.writes()[0]));
  await t.ctx.taskStatusAction('reset');
  assert.match(t.html(), /the responsible list/);
});

test('последний ответственный не удаляется: пустой список ccfzf не берёт, а новому статусу нужен ход', async () => {
  const t = await tab({ 'task_statuses:load': list({ turns: turns().slice(0, 1), statuses: [] }) });
  assert.deepStrictEqual(responsible(t.html()), [['You', 'no statuses', false]]);
  await t.ctx.taskStatusAction('turn-delete', 0);
  assert.strictEqual(responsible(t.html()).length, 1);
});
