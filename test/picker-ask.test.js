const { test } = require('node:test');
const assert = require('node:assert');
const A = require('../frontend-src/picker-ask');
const { normalizeConfig } = require('../frontend-src/config-shape');
const { normalizeUiState, uiStateToSave } = require('../frontend-src/ui-state');

const DEFAULTS = A.DEFAULT_MODIFIERS;
const on = (...names) => Object.fromEntries(DEFAULTS.map(m => [m.name, names.includes(m.name)]));
const preset = name => A.DEFAULT_PRESETS.find(p => p.name === name);
// Свой модификатор, прячущий сессию: встроенного такого, кроме answer, нет.
const HIDE = { name: 'hide', text: '/head-session background', background: true, alone: '' };

test('умолчания модификаторов — таблица дизайна', () => {
  assert.deepStrictEqual(DEFAULTS.map(m => [m.name, m.text, m.key, m.on]), [
    ['create-task', '/create-task', 'Alt+1', true],
    ['brainstorming', '/brainstorming', 'Alt+2', false],
    ['autopilot', '/head-session autopilot', 'Alt+3', true],
    ['autoclose', '/head-session autoclose', 'Alt+4', true],
    ['answer', '', 'Alt+6', false],
  ]);
  assert.deepStrictEqual(DEFAULTS[0].projects, ['home', 'ExpertizeMe']);
  assert.ok(DEFAULTS.every(m => !m.turnsOff.length), 'умолчания друг друга не выключают');
  assert.deepStrictEqual(DEFAULTS.filter(m => m.background).map(m => m.name), ['answer']);
  assert.ok(DEFAULTS.every(m => A.ICONS[m.icon]), 'у каждого умолчания своя иконка');
});

test('промпт: текст первым, команды строками, одинаковая команда склеена', () => {
  assert.strictEqual(
    A.buildPrompt('  сделай "x"; $HOME 🙂\nвторая  ', DEFAULTS,
      on('create-task', 'autopilot', 'autoclose'), { background: true }),
    'сделай "x"; $HOME 🙂\nвторая\n\n/create-task\n/head-session autopilot autoclose background');
  assert.strictEqual(A.buildPrompt('x', DEFAULTS, on('brainstorming')), 'x\n\n/brainstorming');
  assert.strictEqual(A.buildPrompt('x', DEFAULTS, on()), 'x');
  assert.strictEqual(A.buildPrompt('/x "y"', DEFAULTS, on()), '/x "y"');
});

test('autoclose и скрытый старт без autopilot head-session не зовут', () => {
  const bg = { background: true };
  assert.strictEqual(A.buildPrompt('x', DEFAULTS, on('autoclose', 'answer'), bg), 'x\n\n/session-close autoclose');
  assert.strictEqual(A.buildPrompt('x', DEFAULTS, on('autoclose')), 'x\n\n/session-close autoclose');
  assert.strictEqual(A.buildPrompt('x', DEFAULTS, on(), bg), 'x');
  for (const own of ['/head-session coord\nx', 'x\n/head-session']) {
    assert.strictEqual(A.buildPrompt(own, DEFAULTS, on('autoclose'), bg),
      `${own}\n\n/head-session autoclose background`);
  }
  for (const other of ['/head-session-x', 'дело про /head-session']) {
    assert.strictEqual(A.buildPrompt(other, DEFAULTS, on('autoclose'), bg),
      `${other}\n\n/session-close autoclose`);
  }
});

test('скрытый старт дописывает background только к /head-session и один раз', () => {
  const bg = { background: true };
  assert.strictEqual(A.buildPrompt('t', DEFAULTS, on('autopilot', 'autoclose'), bg),
    't\n\n/head-session autopilot autoclose background');
  assert.strictEqual(A.buildPrompt('t', DEFAULTS, on('autopilot', 'autoclose')),
    't\n\n/head-session autopilot autoclose');
  // Свой модификатор background из старого конфига слово не задваивает.
  const { modifiers } = A.normalizeModifiers([{ name: 'a', text: '/head-session autopilot' }, HIDE]);
  assert.strictEqual(A.buildPrompt('t', modifiers, { a: true, hide: true }, bg),
    't\n\n/head-session autopilot background');
});

test('шаблон пресета: текст вместо <text>, команды модификаторов под ним', () => {
  const opts = { prompt: '/router-sessions <text>' };
  assert.strictEqual(A.buildPrompt(' кто держит стенд ', DEFAULTS, on('answer'), opts),
    '/router-sessions кто держит стенд');
  assert.strictEqual(A.buildPrompt('a $& <text>', DEFAULTS, on(), opts), '/router-sessions a $& <text>');
  assert.strictEqual(A.buildPrompt('x', DEFAULTS, on('autoclose'), opts),
    '/router-sessions x\n\n/session-close autoclose');
  // Команда из шаблона тоже зовёт head-session.
  assert.strictEqual(A.buildPrompt('x', DEFAULTS, on(), { prompt: '/head-session <text>', background: true }),
    '/head-session x\n\n/head-session background');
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
  assert.strictEqual(A.opensAnswer(DEFAULTS, on('autopilot')), false);
  const { modifiers, problems } = A.normalizeModifiers([{ name: 'a', answer: true, background: true }]);
  assert.deepStrictEqual(problems, []);
  assert.strictEqual(modifiers[0].text, '');
  assert.strictEqual(modifiers[0].answer, true);
});

test('background читается по включённым', () => {
  assert.strictEqual(A.isBackground(A.normalizeModifiers([HIDE]).modifiers, { hide: true }), true);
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
  assert.deepStrictEqual(A.presetOn(modifiers, { toggles: ['a', 'b'] }), { a: true, b: true });
});

test('встроенные пресеты — таблица спеки', () => {
  assert.deepStrictEqual(
    A.DEFAULT_PRESETS.map(p => [p.name, p.key, p.toggles, p.prompt, p.model, p.effort, p.projects]),
    [
      ['quick', 'Ctrl+O', ['autoclose', 'answer'], '', '', '', null],
      ['router', 'Ctrl+R', ['answer'], '/router-sessions <text>', 'opus', 'low', null],
      ['new-task', 'Ctrl+N', ['create-task', 'autoclose'], '', 'sonnet', 'medium', ['home', 'ExpertizeMe']],
      ['full', 'Ctrl+F', ['create-task', 'brainstorming', 'autopilot', 'autoclose'], '', '', '', null],
      ['default', 'Ctrl+D', 'default', '', '', '', null],
    ]);
  assert.deepStrictEqual(A.EFFORTS, ['low', 'medium', 'high', 'xhigh', 'max']);
});

test('presetOn: кнопки пресета, default — по on, чужих флагов нет', () => {
  const all = A.visibleModifiers(DEFAULTS, '/p/obsidian/home');
  assert.deepStrictEqual(A.presetOn(all, preset('quick')), on('autoclose', 'answer'));
  assert.deepStrictEqual(A.presetOn(all, preset('full')),
    on('create-task', 'brainstorming', 'autopilot', 'autoclose'));
  assert.deepStrictEqual(A.presetOn(all, preset('default')), A.defaultsOn(all));
  const repo = A.visibleModifiers(DEFAULTS, '/p/js/ccfzf-picker');
  assert.deepStrictEqual(A.presetOn(repo, preset('new-task')),
    { brainstorming: false, autopilot: false, autoclose: true, answer: false }, 'create-task не виден');
});

test('пресет с projects виден только в своих каталогах', () => {
  const names = cwd => A.visiblePresets(A.DEFAULT_PRESETS, cwd).map(p => p.name);
  assert.deepStrictEqual(names('/p/js/ccfzf-picker'), ['quick', 'router', 'full', 'default']);
  assert.ok(names('/p/obsidian/home/').includes('new-task'));
  assert.ok(names('/p/ExpertizeMe').includes('new-task'));
});

test('клавиша пресета ищется по коду', () => {
  assert.strictEqual(A.presetByCode(A.DEFAULT_PRESETS, 'KeyR').name, 'router');
  assert.strictEqual(A.presetByCode(A.DEFAULT_PRESETS, 'KeyB'), null);
  assert.strictEqual(A.presetByCode([{ name: 'n', key: '' }], ''), null);
  const { presets } = A.normalizePresets([{ name: 'a', key: 'ctrl+w' }], () => true);
  assert.strictEqual(A.presetByCode(presets, 'KeyW').name, 'a');
});

const validModel = v => v === 'opus' || v === ' opus ';

test('ask.presets: нет ключа — встроенные, пустой список — пусто, не список — problem', () => {
  for (const raw of [undefined, null]) {
    assert.deepStrictEqual(A.normalizePresets(raw, validModel), { presets: A.DEFAULT_PRESETS, problems: [] });
  }
  assert.deepStrictEqual(A.normalizePresets([], validModel), { presets: [], problems: [] });
  const wrong = A.normalizePresets('quick', validModel);
  assert.deepStrictEqual(wrong.presets, A.DEFAULT_PRESETS);
  assert.deepStrictEqual(wrong.problems, ['ask.presets is not a list, using the built-in one']);
});

test('ask.presets: запись целиком и запись из одного имени', () => {
  const { presets, problems } = A.normalizePresets([
    { name: ' a ', key: ' Ctrl+R ', toggles: [' answer '], prompt: ' /x <text> ', model: ' opus ', effort: 'xhigh', projects: [' home '] },
    { name: 'b' },
    { name: 'c', toggles: 'default', key: null, prompt: '', model: '', effort: null, projects: null },
  ], validModel);
  assert.deepStrictEqual(problems, []);
  assert.deepStrictEqual(presets, [
    { name: 'a', key: 'Ctrl+R', toggles: ['answer'], prompt: '/x <text>', model: 'opus', effort: 'xhigh', projects: ['home'] },
    { name: 'b', key: '', toggles: [], prompt: '', model: '', effort: '', projects: null },
    { name: 'c', key: '', toggles: 'default', prompt: '', model: '', effort: '', projects: null },
  ]);
});

test('ask.presets: кривые записи выброшены с причиной, соседи остаются', () => {
  const bad = [
    [{ key: 'Ctrl+E' }, 'needs a name'],
    ['мусор', 'needs a name'],
    [{ name: 'ok' }, 'already taken'],
    ...['Alt+1', 'Ctrl+1', 'Ctrl+Shift+E', 'Ctrl+A', 'Ctrl+C', 'Ctrl+V', 'ctrl+x', 'Ctrl+Y', 'Ctrl+Z']
      .map(key => [{ name: 'k', key }, 'Ctrl+<letter>']),
    [{ name: 'k', key: 'ctrl+q' }, 'already taken'],
    [{ name: 'k', toggles: 'all' }, 'toggles'],
    [{ name: 'k', toggles: [1] }, 'toggles'],
    [{ name: 'k', prompt: '/router-sessions' }, '<text>'],
    [{ name: 'k', prompt: 7 }, '<text>'],
    [{ name: 'k', model: 'opus; rm' }, 'model'],
    [{ name: 'k', effort: 'ultra' }, 'effort'],
    [{ name: 'k', projects: 'home' }, 'projects'],
  ];
  for (const [item, why] of bad) {
    const { presets, problems } = A.normalizePresets(
      [{ name: 'ok', key: 'Ctrl+Q' }, item, { name: 'last', key: 'Ctrl+W' }], validModel);
    const label = JSON.stringify(item);
    assert.deepStrictEqual(presets.map(p => p.name), ['ok', 'last'], label);
    assert.strictEqual(problems.length, 1, label);
    assert.ok(problems[0].startsWith('ask.presets ') && problems[0].includes(why), `${label}: ${problems[0]}`);
  }
});

test('выброшенная запись не занимает ни имя, ни клавишу', () => {
  const { presets } = A.normalizePresets(
    [{ name: 'a', key: 'Ctrl+E', effort: 'нет' }, { name: 'a', key: 'Ctrl+E' }], validModel);
  assert.deepStrictEqual(presets.map(p => [p.name, p.key]), [['a', 'Ctrl+E']]);
});

test('умолчания включённости', () => {
  assert.deepStrictEqual(A.defaultsOn(DEFAULTS),
    on('create-task', 'autopilot', 'autoclose'));
});

test('модификатор с projects виден только в своих каталогах', () => {
  const names = cwd => A.visibleModifiers(DEFAULTS, cwd).map(m => m.name);
  assert.deepStrictEqual(names('/p/js/ccfzf-picker'),
    ['brainstorming', 'autopilot', 'autoclose', 'answer']);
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
    { name: 'agentkey', text: '/k', key: 'Alt+A' },
    { name: 'badprojects', text: '/k', projects: 'home' },
    { name: 'last', text: '/last', key: 'Alt+Q', on: true, icon: 'нет такой' },
  ]);
  assert.deepStrictEqual(modifiers.map(m => m.name), ['ok', 'last']);
  assert.strictEqual(problems.length, 9, problems.join('; '));
  assert.ok(problems.some(p => p.includes('samekey')), problems.join('; '));
  assert.ok(problems.some(p => p.includes('agentkey') && p.includes('Alt+A')), problems.join('; '));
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

test('config.yaml: ask.background выключает только явный false', () => {
  assert.strictEqual(normalizeConfig({}).ask.background, true);
  assert.strictEqual(normalizeConfig({ ask: { background: false } }).ask.background, false);
  assert.strictEqual(normalizeConfig({ ask: { background: 'no' } }).ask.background, true);
});

test('config.yaml: ask.presets, модель проверяется, причины — в ask.problems', () => {
  assert.deepStrictEqual(normalizeConfig({}).ask.presets, A.DEFAULT_PRESETS);
  const { ask } = normalizeConfig({ ask: {
    modifiers: 'x',
    presets: [{ name: 'a', model: ' fable ' }, { name: 'b', model: '--resume' }, { name: 'c', model: 7 }],
    strongModel: 7,
  } });
  assert.deepStrictEqual(ask.presets.map(p => [p.name, p.model]), [['a', 'fable']]);
  assert.strictEqual(ask.problems.length, 4, ask.problems.join('; '));
  assert.strictEqual(ask.problems.filter(p => p.startsWith('ask.presets ')).length, 2);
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

test('черновик и запущенное помнят пресет, пустой и чужой тип — без ключа', () => {
  const drafts = A.setDraft({}, '/a', { text: 'раз', on: {}, preset: 'router' });
  assert.deepStrictEqual(drafts['/a'], { text: 'раз', on: {}, preset: 'router' });
  assert.deepStrictEqual(A.setDraft({}, '/a', { text: 'раз', on: {}, preset: '' })['/a'], { text: 'раз', on: {} });
  assert.deepStrictEqual(A.normalizeDrafts({
    '/a': { text: 'x', on: {}, preset: 'router' },
    '/b': { text: 'y', on: {}, preset: 7 },
  }), { '/a': { text: 'x', on: {}, preset: 'router' }, '/b': { text: 'y', on: {} } });
  const pending = A.normalizePending([
    { name: 'n', cwd: '/a', text: 'x', on: {}, preset: 'quick', at: 0 },
    { name: 'm', cwd: '/b', text: 'y', on: {}, preset: '', at: 0 },
  ]);
  assert.deepStrictEqual(pending.map(p => p.preset), ['quick', undefined]);
  assert.ok(!('preset' in pending[1]));
  assert.deepStrictEqual(A.takePending(pending, [], 61000).returned,
    { cwd: '/a', text: 'x', on: {}, preset: 'quick' });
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
    drafts: { '/a': { text: 'раз\nдва', on: { answer: false }, preset: 'router' } },
    pending: [{ name: 'home-2', cwd: '/h', text: 't', on: {}, preset: 'quick', at: 5 }],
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

const MENTION_SKILLS = [{ name: 'telegram-connect' }, { name: 'create-task' }, { name: 'telegram-delegate' }];
const LOGINS = [{ name: 'ivan_test', description: 'Иван Тестов' }, { name: 'petr_demo', description: 'Пётр Иванов' }];

test('mentionItems: списки последней команды перед курсором, путь — не команда', () => {
  const mentions = [{ after: ['telegram-connect'], items: LOGINS }];
  const at = text => A.mentionItems(mentions, MENTION_SKILLS, text, text.length);
  assert.deepStrictEqual(at('/telegram-connect '), LOGINS);
  assert.deepStrictEqual(at('/telegram-connect текст /tmp '), LOGINS);
  assert.deepStrictEqual(at('/telegram-connect /create-task/x '), LOGINS);
  assert.deepStrictEqual(at('/telegram-connect смотри src/create-task '), LOGINS);
  assert.deepStrictEqual(at('/telegram-connect @a\n/create-task '), []);
  assert.deepStrictEqual(at('привет '), []);
  // Считается только то, что перед курсором.
  assert.deepStrictEqual(A.mentionItems(mentions, MENTION_SKILLS, '@ /telegram-connect', 0), []);
  // Старый ccfzf поля не присылает.
  assert.deepStrictEqual(A.mentionItems(undefined, MENTION_SKILLS, '/telegram-connect ', 18), []);
});

test('mentionItems: несколько записей на одну команду склеиваются по порядку', () => {
  const mentions = [
    { after: ['telegram-connect'], items: [LOGINS[1]] },
    { after: ['telegram-delegate'], items: [{ name: 'other', description: '' }] },
    { after: ['telegram-connect'], items: [LOGINS[0], { name: 'Petr_Demo', description: 'повтор' }] },
  ];
  assert.deepStrictEqual(A.mentionItems(mentions, MENTION_SKILLS, '/telegram-connect ', 18).map(i => i.name),
    ['petr_demo', 'ivan_test']);
});

const task = (text, section) => ({ name: text, description: section, insert: text });

test('mentionItems: команда из `after` известна и без скилла в списке', () => {
  // В подпапке вольта ccfzf скиллов вольта не видит, а задачи отдаёт.
  const items = [task('Починить чайник', 'Week:')];
  const mentions = [{ after: ['do-task'], items }];
  const at = text => A.mentionItems(mentions, MENTION_SKILLS, text, text.length);
  assert.deepStrictEqual(at('/do-task '), items);
  assert.deepStrictEqual(A.mentionItems(mentions, undefined, '/do-task ', 9), items);
  assert.deepStrictEqual(at('/do-task /create-task '), []);
  assert.deepStrictEqual(at('смотри src/do-task '), []);
});

test('matchNames: задача ищется по тексту в любом месте, раздел не считается', () => {
  const items = [task('Дождаться доставки коробки', 'Waiting'), task('Позвонить про доставку', 'Week:')];
  const names = query => A.matchNames(items, query).map(i => i.name);
  assert.deepStrictEqual(names('доставк'), ['Дождаться доставки коробки', 'Позвонить про доставку']);
  assert.deepStrictEqual(names('коробки'), ['Дождаться доставки коробки']);
  assert.deepStrictEqual(names('позв'), ['Позвонить про доставку']);
  for (const query of ['waiting', 'week']) assert.deepStrictEqual(names(query), [], query);
});

test('matchNames: логин целиком, с начала, вхождение, потом имя; любая раскладка', () => {
  const names = (items, query) => A.matchNames(items, query).map(i => i.name);
  assert.deepStrictEqual(names(LOGINS, 'иван'), ['ivan_test', 'petr_demo']);
  assert.deepStrictEqual(names(LOGINS, 'шмфт'), ['ivan_test']);
  assert.deepStrictEqual(names(LOGINS, 'IVAN'), ['ivan_test']);
  assert.deepStrictEqual(names(LOGINS, 'нет'), []);
  assert.deepStrictEqual(names(LOGINS, ''), ['ivan_test', 'petr_demo']);
  const items = [
    { name: 'by_name', description: 'Ann' }, { name: 'joann' }, { name: 'anna' }, { name: 'ann', description: '' },
  ];
  assert.deepStrictEqual(names(items, 'ann'), ['ann', 'anna', 'joann', 'by_name']);
});

test('codex зовёт скиллы знаком $: команды кнопок и шаблона, набранное не меняется', () => {
  const codex = { sign: '$' };
  assert.strictEqual(
    A.buildPrompt('сделай /x', DEFAULTS, on('create-task', 'autopilot', 'autoclose'), codex),
    'сделай /x\n\n$create-task\n$head-session autopilot autoclose');
  assert.strictEqual(A.buildPrompt('x', DEFAULTS, on('autoclose'), codex), 'x\n\n$session-close autoclose');
  assert.strictEqual(
    A.buildPrompt('/x "y"', DEFAULTS, on(), { ...codex, prompt: '/router-sessions <text>' }),
    '$router-sessions /x "y"');
  // alone считается по тем же командам, что и у Claude: задача, начатая с /head-session, их зовёт.
  assert.strictEqual(
    A.buildPrompt('/head-session a', DEFAULTS, on('autoclose'), codex),
    '/head-session a\n\n$head-session autoclose');
  // Путь в шаблоне - не команда.
  assert.strictEqual(A.buildPrompt('x', DEFAULTS, on(), { ...codex, prompt: '/srv/a <text>' }), '/srv/a x');
});

test('имя сессии codex и agy - только знаками, которые пропустит менеджер', () => {
  const name = A.agentSessionName;
  assert.strictEqual(name('My Project', 'codex'), 'My-Project');
  assert.strictEqual(name('c++', 'codex'), 'c');
  assert.strictEqual(name('site (old)', 'agy'), 'site-old');
  assert.strictEqual(name('проект', 'codex'), 'проект');
  assert.strictEqual(name('мои\u0306 сайт', 'codex'), 'мой-сайт', 'разложенная «й» остаётся буквой');
  assert.strictEqual(name('refexp.com_x└y', 'codex'), 'refexp.com_x└y');
  assert.strictEqual(name('--x', 'codex'), 'x');
  assert.strictEqual(name('()', 'agy'), 'agy');
  assert.strictEqual(name('', 'agy'), '');
  // Шина ccfzf режет имя на 80 знаках, а пикер ждёт сессию по имени: запас на `-2`.
  assert.strictEqual(name('a'.repeat(200), 'codex'), 'a'.repeat(76));
  assert.strictEqual(name(`${'a'.repeat(75)} b`, 'codex'), 'a'.repeat(75));
});

test('набранный $head-session зовёт head у codex так же, как /head-session у Claude', () => {
  assert.strictEqual(
    A.buildPrompt('$head-session сделай', DEFAULTS, on('autoclose'), { sign: '$' }),
    '$head-session сделай\n\n$head-session autoclose');
});

test('агент отправленной задачи переживает ui.json и возвращается с текстом', () => {
  const pending = A.normalizePending([
    { name: 'n', cwd: '/a', text: 'x', on: {}, agent: 'codex', at: 0 },
    { name: 'm', cwd: '/b', text: 'y', on: {}, agent: 'gemini', at: 0 },
    { name: 'k', cwd: '/c', text: 'z', on: {}, agent: 'claude', at: 0 },
  ]);
  assert.deepStrictEqual(pending.map(p => p.agent), ['codex', undefined, undefined]);
  assert.deepStrictEqual(A.takePending(pending, [], 61000).returned, { cwd: '/a', text: 'x', on: {}, agent: 'codex' });
  assert.deepStrictEqual(A.setDraft({}, '/a', { text: 'x', on: {}, agent: 'codex' }), { '/a': { text: 'x', on: {} } });
});

test('mentionItems у codex: команда и с $, и с /; у остальных $ - не команда', () => {
  const mentions = [{ after: ['telegram-connect'], items: LOGINS }];
  const at = (text, sign) => A.mentionItems(mentions, MENTION_SKILLS, text, text.length, sign);
  assert.deepStrictEqual(at('$telegram-connect ', '$'), LOGINS);
  assert.deepStrictEqual(at('/telegram-connect ', '$'), LOGINS);
  assert.deepStrictEqual(at('$telegram-connect $HOME $tmp ', '$'), LOGINS);
  assert.deepStrictEqual(at('$telegram-connect '), []);
  assert.deepStrictEqual(at('$telegram-connect ', '/'), []);
});
