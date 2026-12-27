const { test } = require('node:test');
const assert = require('node:assert');
const A = require('../frontend-src/picker-ask');
const { normalizeConfig } = require('../frontend-src/config-shape');
const { normalizeUiState, uiStateToSave } = require('../frontend-src/ui-state');

const DEFAULTS = A.DEFAULT_MODIFIERS;
const on = (...names) => Object.fromEntries(DEFAULTS.map(m => [m.name, names.includes(m.name)]));

test('умолчания модификаторов — таблица дизайна', () => {
  assert.deepStrictEqual(DEFAULTS.map(m => [m.name, m.text, m.key, m.on]), [
    ['create-task', '/create-task', 'Alt+1', true],
    ['brainstorming', '/brainstorming', 'Alt+2', false],
    ['autopilot', '/head-session autopilot', 'Alt+3', true],
    ['autoclose', '/head-session autoclose', 'Alt+4', true],
    ['background', '/head-session background', 'Alt+5', true],
    ['answer', '', 'Alt+6', false],
  ]);
  assert.deepStrictEqual(DEFAULTS[0].projects, ['home', 'ExpertizeMe']);
  assert.ok(DEFAULTS.every(m => !m.turnsOff.length), 'умолчания друг друга не выключают');
  assert.deepStrictEqual(DEFAULTS.filter(m => m.background).map(m => m.name), ['background', 'answer']);
  assert.ok(DEFAULTS.every(m => A.ICONS[m.icon]), 'у каждого умолчания своя иконка');
});

test('промпт: текст первым, команды строками, одинаковая команда склеена', () => {
  assert.strictEqual(
    A.buildPrompt('  сделай "x"; $HOME 🙂\nвторая  ', DEFAULTS,
      on('create-task', 'autopilot', 'autoclose', 'background')),
    'сделай "x"; $HOME 🙂\nвторая\n\n/create-task\n/head-session autopilot autoclose background');
  assert.strictEqual(A.buildPrompt('x', DEFAULTS, on('brainstorming')), 'x\n\n/brainstorming');
  assert.strictEqual(A.buildPrompt('x', DEFAULTS, on()), 'x');
  assert.strictEqual(A.buildPrompt('/x "y"', DEFAULTS, on()), '/x "y"');
});

test('autoclose и background без autopilot head-session не зовут', () => {
  assert.strictEqual(A.buildPrompt('x', DEFAULTS, on('autoclose', 'background', 'answer')), 'x\n\n/session-close autoclose');
  assert.strictEqual(A.buildPrompt('x', DEFAULTS, on('autoclose')), 'x\n\n/session-close autoclose');
  assert.strictEqual(A.buildPrompt('x', DEFAULTS, on('background')), 'x');
  for (const own of ['/head-session coord\nx', 'x\n/head-session']) {
    assert.strictEqual(A.buildPrompt(own, DEFAULTS, on('autoclose', 'background')),
      `${own}\n\n/head-session autoclose background`);
  }
  for (const other of ['/head-session-x', 'дело про /head-session']) {
    assert.strictEqual(A.buildPrompt(other, DEFAULTS, on('autoclose', 'background')),
      `${other}\n\n/session-close autoclose`);
  }
});

test('alone своего модификатора: строка и пустая принимаются, другой тип — запись вон', () => {
  const { modifiers, problems } = A.normalizeModifiers([
    { name: 'a', text: '/x one', alone: ' /y ' },
    { name: 'b', text: '/x two', alone: '' },
    { name: 'c', text: '/c', alone: null },
    { name: 'd', text: '/d', alone: false },
  ]);
  assert.deepStrictEqual(modifiers.map(m => m.alone), ['/y', '', undefined]);
  assert.deepStrictEqual(problems, ['ask.modifiers d: alone must be a string']);
  assert.strictEqual(A.buildPrompt('t', modifiers, { a: true, b: true }), 't\n\n/y');
});

test('свой модификатор без команды не склеивается, повтор команды не двоится', () => {
  const { modifiers } = A.normalizeModifiers([
    { name: 'a', text: 'Отвечай по-русски' },
    { name: 'b', text: '/x' },
    { name: 'c', text: '/x' },
    { name: 'd', text: '/x one' },
  ]);
  assert.strictEqual(A.buildPrompt('t', modifiers, { a: true, b: true, c: true, d: true }),
    't\n\nОтвечай по-русски\n/x one');
});

test('answer: сама прячет сессию и в промпт ничего не добавляет', () => {
  assert.strictEqual(A.buildPrompt(' дело ', DEFAULTS, on('answer')), 'дело');
  assert.strictEqual(A.buildPrompt('дело', DEFAULTS, on('brainstorming', 'answer')), 'дело\n\n/brainstorming');
  assert.strictEqual(A.isBackground(DEFAULTS, on('answer')), true);
  assert.strictEqual(A.opensAnswer(DEFAULTS, on('answer')), true);
  assert.strictEqual(A.opensAnswer(DEFAULTS, on('background')), false);
  const { modifiers, problems } = A.normalizeModifiers([{ name: 'a', answer: true, background: true }]);
  assert.deepStrictEqual(problems, []);
  assert.strictEqual(modifiers[0].text, '');
  assert.strictEqual(modifiers[0].answer, true);
});

test('background читается по включённым', () => {
  assert.strictEqual(A.isBackground(DEFAULTS, on('background')), true);
  assert.strictEqual(A.isBackground(DEFAULTS, on('autopilot')), false);
  assert.strictEqual(A.isBackground(A.visibleModifiers(DEFAULTS, '/p/home'), on()), false);
});

test('turnsOff своего модификатора выключает соседа, обратно руками можно', () => {
  const { modifiers } = A.normalizeModifiers([
    { name: 'a', text: '/a', turnsOff: ['b'] },
    { name: 'b', text: '/b' },
  ]);
  const off = A.toggle(modifiers, { a: false, b: true }, 'a');
  assert.deepStrictEqual(off, { a: true, b: false });
  const back = A.toggle(modifiers, off, 'b');
  assert.deepStrictEqual(back, { a: true, b: true });
  // Выключение ничего соседнего не трогает.
  assert.strictEqual(A.toggle(modifiers, back, 'a').b, true);
  // Пресет turnsOff не слушает.
  assert.deepStrictEqual(A.preset(modifiers, 'KeyF'), { a: true, b: true });
});

test('пресеты Ctrl+N, Ctrl+F, Ctrl+D, Ctrl+O и Ctrl+B', () => {
  const all = A.visibleModifiers(DEFAULTS, '/p/obsidian/home');
  assert.deepStrictEqual(A.preset(all, 'KeyN'), on('create-task'));
  assert.deepStrictEqual(A.preset(all, 'KeyF'),
    on('create-task', 'brainstorming', 'autopilot', 'autoclose', 'background'), 'answer пресет «всё» выключает');
  assert.deepStrictEqual(A.preset(all, 'KeyD'), A.defaultsOn(all));
  assert.deepStrictEqual(A.preset(all, 'KeyO'), on('autoclose', 'background', 'answer'));
  assert.deepStrictEqual(A.preset(all, 'KeyB'), on('background', 'answer'));
  const repo = A.visibleModifiers(DEFAULTS, '/p/js/ccfzf-picker');
  assert.deepStrictEqual(A.preset(repo, 'KeyN'),
    { brainstorming: false, autopilot: false, autoclose: false, background: false, answer: false }, 'create-task не виден');
  assert.deepStrictEqual(A.preset(repo, 'KeyB'),
    { brainstorming: false, autopilot: false, autoclose: false, background: true, answer: true });
  assert.deepStrictEqual(A.preset(repo, 'KeyO'),
    { brainstorming: false, autopilot: false, autoclose: true, background: true, answer: true });
  assert.strictEqual(A.preset(all, 'KeyA'), null);
});

test('умолчания включённости', () => {
  assert.deepStrictEqual(A.defaultsOn(DEFAULTS),
    on('create-task', 'autopilot', 'autoclose', 'background'));
});

test('модификатор с projects виден только в своих каталогах', () => {
  const names = cwd => A.visibleModifiers(DEFAULTS, cwd).map(m => m.name);
  assert.deepStrictEqual(names('/p/js/ccfzf-picker'),
    ['brainstorming', 'autopilot', 'autoclose', 'background', 'answer']);
  assert.ok(names('/p/obsidian/home/').includes('create-task'), 'по последней части пути');
  assert.ok(names('/p/ExpertizeMe').includes('create-task'));
  const { modifiers } = A.normalizeModifiers([{ name: 'a', text: '/a', projects: ['/p/one'] }]);
  assert.strictEqual(A.visibleModifiers(modifiers, '/p/one').length, 1);
  assert.strictEqual(A.visibleModifiers(modifiers, '/q/one').length, 0);
});

test('скрытый проектом модификатор в промпт не попадает', () => {
  const shown = A.visibleModifiers(DEFAULTS, '/p/js/ccfzf-picker');
  assert.strictEqual(A.buildPrompt('x', shown, on('create-task')), 'x');
});

test('кривые записи выброшены с причиной, остальные целы', () => {
  const { modifiers, problems } = A.normalizeModifiers([
    { text: '/no-name' },
    { name: 'no-text' },
    'мусор',
    { name: 'ok', text: '/ok', key: 'Alt+1' },
    { name: 'ok', text: '/again' },
    { name: 'samekey', text: '/k', key: 'alt+1' },
    { name: 'badkey', text: '/k', key: 'Ctrl+1' },
    { name: 'switcher', text: '/k', key: 'Alt+P' },
    { name: 'badprojects', text: '/k', projects: 'home' },
    { name: 'last', text: '/last', key: 'Alt+Q', on: true, icon: 'нет такой' },
  ]);
  assert.deepStrictEqual(modifiers.map(m => m.name), ['ok', 'last']);
  assert.strictEqual(problems.length, 8, problems.join('; '));
  assert.ok(problems.some(p => p.includes('samekey')), problems.join('; '));
  assert.deepStrictEqual(modifiers[1], {
    name: 'last', text: '/last', key: 'Alt+Q', on: true, projects: null,
    turnsOff: [], background: false, answer: false, icon: '',
  });
});

test('нет ключа — умолчания, пустой список — пустой список', () => {
  assert.deepStrictEqual(A.normalizeModifiers(undefined).modifiers, DEFAULTS);
  assert.deepStrictEqual(A.normalizeModifiers([]).modifiers, []);
  const wrong = A.normalizeModifiers('create-task');
  assert.deepStrictEqual(wrong.modifiers, DEFAULTS);
  assert.strictEqual(wrong.problems.length, 1);
});

test('config.yaml: ask.modifiers и pickerSize.ask', () => {
  assert.deepStrictEqual(normalizeConfig({}).ask.modifiers, DEFAULTS);
  assert.deepStrictEqual(normalizeConfig({ ask: { modifiers: [] } }).ask.modifiers, []);
  assert.deepStrictEqual(normalizeConfig({ pickerSize: { ask: { width: 900, maxWidth: 80, height: 5 } } })
    .pickerSize.ask, { width: 900, minWidth: 0, maxWidth: 80 });
});

test('клавиша модификатора ищется по коду', () => {
  assert.strictEqual(A.modifierByCode(DEFAULTS, 'Digit2').name, 'brainstorming');
  const { modifiers } = A.normalizeModifiers([{ name: 'q', text: '/q', key: 'Alt+Q' }]);
  assert.strictEqual(A.modifierByCode(modifiers, 'KeyQ').name, 'q');
  assert.strictEqual(A.modifierByCode(modifiers, 'Digit1'), null);
  assert.strictEqual(A.modifierByCode([{ name: 'n', key: '' }], ''), null);
});

test('черновики проектов не смешиваются, пустой текст удаляет', () => {
  let drafts = A.setDraft({}, '/a', { text: 'раз', on: { x: true } });
  drafts = A.setDraft(drafts, '/b', { text: 'два', on: {} });
  assert.deepStrictEqual(drafts['/a'], { text: 'раз', on: { x: true } });
  assert.deepStrictEqual(drafts['/b'], { text: 'два', on: {} });
  assert.deepStrictEqual(Object.keys(A.setDraft(drafts, '/a', { text: '  \n', on: {} })), ['/b']);
  assert.deepStrictEqual(Object.keys(A.clearDraft(drafts, '/b')), ['/a']);
});

test('черновик переезжает только в проект без своего', () => {
  const drafts = { '/a': { text: 'раз', on: {} } };
  assert.deepStrictEqual(A.moveDraft(drafts, '/a', '/b'), { '/b': { text: 'раз', on: {} } });
  const both = { ...drafts, '/b': { text: 'два', on: {} } };
  assert.deepStrictEqual(A.moveDraft(both, '/a', '/b'), both);
  assert.deepStrictEqual(A.moveDraft(drafts, '/c', '/a'), drafts);
});

test('черновики из файла: мусор выброшен', () => {
  assert.deepStrictEqual(A.normalizeDrafts({
    '/a': { text: 'x', on: { m: true, n: 'да' } },
    '/b': { text: '' },
    '/c': 'строка',
  }), { '/a': { text: 'x', on: { m: true } } });
  assert.deepStrictEqual(A.normalizeDrafts(null), {});
});

test('запущенный текст: имя в списке — забыт, через минуту без имени — вернулся', () => {
  const pending = [
    { name: 'seen', cwd: '/a', text: 'a', on: {}, at: 0 },
    { name: 'lost', cwd: '/b', text: 'b', on: { x: true }, at: 0 },
    { name: 'fresh', cwd: '/c', text: 'c', on: {}, at: 50000 },
  ];
  const early = A.takePending(pending, ['seen'], 59000);
  assert.strictEqual(early.returned, null);
  assert.deepStrictEqual(early.pending.map(p => p.name), ['lost', 'fresh']);
  const late = A.takePending(pending, ['seen'], 61000);
  assert.deepStrictEqual(late.returned, { cwd: '/b', text: 'b', on: { x: true } });
  assert.deepStrictEqual(late.pending.map(p => p.name), ['fresh']);
});

test('ui.json: черновики, запущенное и масштаб переживают сохранение', () => {
  const ask = {
    zoom: 120,
    drafts: { '/a': { text: 'раз\nдва', on: { background: false } } },
    pending: [{ name: 'home-2', cwd: '/h', text: 't', on: {}, at: 5 }],
  };
  const saved = uiStateToSave({ sort: 'recent', ask });
  assert.deepStrictEqual(saved.ask, ask);
  assert.deepStrictEqual(normalizeUiState(JSON.parse(JSON.stringify(saved)), {}).ask, ask);
  assert.deepStrictEqual(normalizeUiState({}, {}).ask, { zoom: 100, drafts: {}, pending: [] });
  assert.deepStrictEqual(normalizeUiState({ ask: { zoom: 'x', pending: [{ name: 1 }] } }, {}).ask,
    { zoom: 100, drafts: {}, pending: [] });
});

test('commandAt: слово с `/` под курсором, путь и середина слова — не команда', () => {
  const { commandAt } = A;
  assert.deepStrictEqual(commandAt('/prep', 5), { start: 0, query: 'prep' });
  assert.deepStrictEqual(commandAt('текст\n/', 7), { start: 6, query: '' });
  assert.strictEqual(commandAt('/srv/x', 6), null);
  assert.strictEqual(commandAt('a/b', 3), null);
  assert.strictEqual(commandAt('/prepare', 3), null); // курсор внутри слова
  assert.strictEqual(commandAt('/a ', 3), null);
  assert.strictEqual(commandAt('', 0), null);
});

test('matchCommands: сначала по началу, потом по вхождению, порядок ccfzf внутри групп', () => {
  const skills = ['set-prep', 'prepare-task', 'push', 'Prep-2'].map(name => ({ name }));
  const names = query => A.matchCommands(skills, query).map(s => s.name);
  assert.deepStrictEqual(names('prep'), ['prepare-task', 'Prep-2', 'set-prep']);
  assert.deepStrictEqual(names('PUSH'), ['push']);
  assert.deepStrictEqual(names('зкуз'), ['prepare-task', 'Prep-2', 'set-prep'], 'забытая раскладка');
  assert.deepStrictEqual(names(''), ['set-prep', 'prepare-task', 'push', 'Prep-2']);
  assert.deepStrictEqual(names('zzz'), []);
});

test('insertCommand: имя с пробелом, курсор после него', () => {
  const { insertCommand } = A;
  assert.deepStrictEqual(insertCommand('a /pr', 5, 2, 'prepare-task'), { text: 'a /prepare-task ', caret: 16 });
  assert.deepStrictEqual(insertCommand('/pr b', 3, 0, 'push'), { text: '/push b', caret: 6 });
  assert.deepStrictEqual(insertCommand('/pr\nb', 3, 0, 'push'), { text: '/push \nb', caret: 6 });
});

test('matchCommands: набранное целиком — первым, без учёта регистра и в любой раскладке', () => {
  const skills = ['do-task', 'redo', 'Do'].map(name => ({ name }));
  for (const query of ['do', 'DO', 'вщ']) {
    assert.deepStrictEqual(A.matchCommands(skills, query).map(s => s.name), ['Do', 'do-task', 'redo'], query);
  }
});

test('matchMentions: целиком → с начала → в имени → в задаче; внутри групп head, обычные, дети', () => {
  const row = (id, title, extra = {}) => ({ id, title, label: title, ...extra });
  const kid = { headId: 'h', leaf: true };
  const sessions = [
    row('task-head', 'wp80-head', { task: { text: 'Import CO data' } }),
    row('mid-kid', 'do-co', kid),
    row('mid-plain', 'x-co', { leaf: true }),
    row('mid-head', 'y-co'),
    row('start-kid', 'co-b', kid),
    row('start-plain', 'Co-yesterday', { leaf: true }),
    row('start-head', 'co-z'),
    row('exact', 'co', kid),
  ];
  const ids = query => A.matchMentions(sessions, query).map(s => s.id);
  const typed = ['exact', 'start-head', 'start-plain', 'start-kid', 'mid-head', 'mid-plain', 'mid-kid', 'task-head'];
  for (const query of ['co', 'CO', 'сщ']) assert.deepStrictEqual(ids(query), typed, query);
  assert.deepStrictEqual(ids(''),
    ['task-head', 'mid-head', 'start-head', 'mid-plain', 'start-plain', 'mid-kid', 'start-kid', 'exact']);
});
