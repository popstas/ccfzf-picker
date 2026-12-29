// Вкладка Step types окна настроек: список типов идёт мимо config.yaml, командой
// `claude-wt steps types` на машине сессий. Функции вычитаны из settings.html и идут в vm.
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
const FUNCTIONS = ['stepTypeRowHtml', 'stepTypesHtml', 'paintStepTypes', 'applyStepTypes', 'loadStepTypes',
  'stepTypeEdit', 'stepTypeAction', 'askTaskStatuses'];

const types = () => [
  { id: 'research', name: 'Разведка', color: 'cyan', words: ['развед', 'audit'] },
  { id: 'deploy', name: 'Выкатка', color: 'crimson', words: ['выкатк'] },
  { id: 'other', name: 'Прочее', color: 'project', words: [] },
];
const list = (over = {}) => ({ ok: true, types: types(), ...over });

/** Вкладка с подставными командами; `answers[action]` — ответ или функция. */
async function tab(answers = {}) {
  const calls = [];
  const box = { innerHTML: '' };
  const ctx = {
    window: { TurnColors: require('../frontend-src/turn-colors.js') },
    config: { sshHost: 'agg' },
    esc: s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])),
    page: { querySelector: sel => (sel === '#step-types-list' ? box : null) },
    invoke: async (cmd, args) => {
      calls.push({ cmd, ...args });
      const reply = answers[args.action];
      return typeof reply === 'function' ? reply() : reply;
    },
  };
  vm.createContext(ctx);
  vm.runInContext(sourceOf(/\n {2}const stepTab = \{[\s\S]*?\n {2}\};\n/, 'stepTab') + FUNCTIONS.map(fn).join('\n'),
    ctx, { filename: 'settings.html' });
  await ctx.loadStepTypes();
  const writes = () => calls.filter(c => c.action === 'save').map(c => JSON.parse(c.body).types);
  return { ctx, calls, box, writes, html: () => box.innerHTML };
}

const names = html => [...html.matchAll(/data-st-edit="name" data-st-i="\d+" value="([^"]*)"/g)].map(m => m[1]);
const words = html => [...html.matchAll(/data-st-edit="words" data-st-i="(\d+)" value="([^"]*)"/g)].map(m => [Number(m[1]), m[2]]);
const deletes = html => [...html.matchAll(/data-st="delete" data-st-i="\d+"[^>]*?( disabled)?>/g)].map(m => Boolean(m[1]));

test('загрузка: тип, цвет, id, название, слова через запятую; у other слов нет и он не удаляется', async () => {
  const t = await tab({ load: list() });
  assert.deepStrictEqual(t.calls, [{ cmd: 'step_types', source: 'agg', action: 'load', body: '' }]);
  assert.deepStrictEqual(names(t.html()), ['Разведка', 'Выкатка', 'Прочее']);
  assert.deepStrictEqual(words(t.html()), [[0, 'развед, audit'], [1, 'выкатк']]);
  assert.deepStrictEqual(deletes(t.html()), [false, false, true]);
  assert.match(t.html(), /class="ts-swatch turn-c-crimson" data-st="palette" data-st-i="1" aria-label="Colour of Выкатка: crimson"/);
  assert.match(t.html(), /<code class="st-id">deploy<\/code>/);
});

test('отказ команды: причина вместо списка и без Save', async () => {
  const t = await tab({ load: { ok: false, error: 'failed', why: 'update ccfzf' } });
  assert.match(t.html(), />update ccfzf</);
  assert.doesNotMatch(t.html(), /data-st="save"/);
  await t.ctx.stepTypeAction('save');
  assert.strictEqual(t.calls.length, 1, 'пустой список поверх настоящего не уходит');
});

test('ответ без types — ccfzf старый', async () => {
  const t = await tab({ load: { ok: true } });
  assert.match(t.html(), />update ccfzf</);
});

test('цвет: палитра по клику, выбор меняет и ждёт Save', async () => {
  const t = await tab({ load: () => list() });
  const palette = () => [...t.html().matchAll(/data-st="color" data-st-i="1" data-st-color="(\w+)"/g)].map(m => m[1]);
  assert.strictEqual(palette().length, 0);
  await t.ctx.stepTypeAction('palette', 1);
  assert.deepStrictEqual(palette(), require('../frontend-src/turn-colors.js').COLORS);
  await t.ctx.stepTypeAction('color', 1, 'red');
  assert.strictEqual(palette().length, 0);
  assert.match(t.html(), /turn-c-red" data-st="palette" data-st-i="1"/);
  assert.strictEqual(t.writes().length, 0);
  // Несохранённое повторный заход на вкладку не затирает.
  await t.ctx.loadStepTypes();
  assert.match(t.html(), /turn-c-red" data-st="palette"/);
});

test('Save: порядок, названия и слова списком; other без слов', async () => {
  const t = await tab({ load: list(), save: list() });
  t.ctx.stepTypeEdit('name', 'Аудит', 0);
  t.ctx.stepTypeEdit('words', ' аудит, ,code review , ', 0);
  await t.ctx.stepTypeAction('down', 0);
  await t.ctx.stepTypeAction('save');
  assert.deepStrictEqual(t.writes()[0], [
    { id: 'deploy', name: 'Выкатка', color: 'crimson', words: ['выкатк'] },
    { id: 'research', name: 'Аудит', color: 'cyan', words: ['аудит', 'code review'] },
    { id: 'other', name: 'Прочее', color: 'project', words: [] },
  ]);
  assert.match(t.html(), />saved</);
});

test('удалить: тип уходит из списка, other остаётся', async () => {
  const t = await tab({ load: list(), save: list() });
  await t.ctx.stepTypeAction('delete', 2);
  await t.ctx.stepTypeAction('delete', 0);
  assert.deepStrictEqual(names(t.html()), ['Выкатка', 'Прочее']);
});

test('свой тип: id вводится, уходит в нижнем регистре, негодный не уходит', async () => {
  const t = await tab({ load: list(), save: list() });
  await t.ctx.stepTypeAction('add');
  assert.match(t.html(), /data-st-edit="id" data-st-i="2" value=""/);
  assert.deepStrictEqual(names(t.html()), ['Разведка', 'Выкатка', '', 'Прочее'], 'перед other');
  t.ctx.stepTypeEdit('name', 'Дизайн', 2);
  for (const bad of ['', 'дизайн', 'a b', 'a:b', 'a_b', 'x'.repeat(41)]) {
    t.ctx.stepTypeEdit('id', bad, 2);
    await t.ctx.stepTypeAction('save');
    assert.strictEqual(t.writes().length, 0, `«${bad}»`);
    assert.match(t.html(), />id: 1–40 latin letters, digits or -</, `«${bad}»`);
  }
  t.ctx.stepTypeEdit('id', ' Design-2 ', 2);
  await t.ctx.stepTypeAction('save');
  assert.deepStrictEqual(t.writes()[0][2], { id: 'design-2', name: 'Дизайн', color: 'grey', words: [] });
});

test('отказ Save: причина рядом с кнопкой, правки на месте', async () => {
  const t = await tab({ load: () => list(), save: { ok: false, error: 'invalid', why: 'type "X": empty name' } });
  t.ctx.stepTypeEdit('name', '', 0);
  await t.ctx.stepTypeAction('save');
  assert.match(t.html(), /type &quot;X&quot;: empty name/);
  await t.ctx.loadStepTypes();
  assert.deepStrictEqual(names(t.html())[0], '', 'несохранённое не перечитано');
});

test('Reset to defaults — только с подтверждением', async () => {
  const t = await tab({ load: list(), reset: list({ types: types().slice(2) }) });
  await t.ctx.stepTypeAction('reset');
  assert.match(t.html(), /data-st="reset-yes"/);
  assert.strictEqual(t.calls.length, 1);
  await t.ctx.stepTypeAction('reset-no');
  assert.doesNotMatch(t.html(), /data-st="reset-yes"/);
  await t.ctx.stepTypeAction('reset');
  await t.ctx.stepTypeAction('reset-yes');
  assert.deepStrictEqual([t.calls[1].action, t.calls[1].body], ['reset', '']);
  assert.deepStrictEqual(names(t.html()), ['Прочее']);
});

test('пока идёт запись, вторая не уходит и правка не теряется', async () => {
  let done;
  const t = await tab({ load: list(), save: () => new Promise(resolve => { done = resolve; }) });
  t.ctx.stepTypeEdit('name', 'Один', 0);
  const first = t.ctx.stepTypeAction('save');
  t.ctx.stepTypeEdit('name', 'Два', 0);
  await t.ctx.stepTypeAction('save');
  assert.strictEqual(t.writes().length, 1);
  done(list());
  await first;
  assert.strictEqual(names(t.html())[0], 'Два');
});

test('названия и слова экранируются', async () => {
  const t = await tab({ load: list({ types: [{ id: 'other', name: '<img x="1">', color: 'nope', words: [] }] }) });
  assert.doesNotMatch(t.html(), /<img/);
  assert.match(t.html(), /ts-swatch turn-c-grey/);
});

test('вкладка подключена: рисуется, читается при заходе, клики и ввод разбираются', () => {
  assert.match(SETTINGS_HTML, /current === 'stepTypes'[^\n]*\n[^\n]*id="step-types-list"/);
  assert.match(SETTINGS_HTML, /if \(current === 'stepTypes'\) loadStepTypes\(\);/);
  assert.match(SETTINGS_HTML, /button\[data-st\]/);
  assert.match(SETTINGS_HTML, /\[data-st-edit\]/);
});
