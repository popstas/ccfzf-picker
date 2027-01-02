const { test } = require('node:test');
const assert = require('node:assert');
const { normalizeUiState, uiStateToSave, listColumns, nextChildRows, keepAnswersDraft, ownedUi } = require('../frontend-src/ui-state');
// Целиком — ради самого объявления числа колонок: оно живёт здесь, и сверяться
// с ним другим модулям неоткуда больше.
const UiState = require('../frontend-src/ui-state');

const DEFAULTS = {
  sort: 'recent',
  toggles: {
    showPrompt: { list: true, statusline: true },
    showId: { list: false, statusline: true },
    showCost: { list: true, statusline: false },
  },
};

/** uiStateToSave берёт объект; сторожам ниже удобнее перечислять поля по порядку. */
const UI_KEYS = ['sort', 'toggles', 'fullscreen', 'collapsed', 'order', 'hidden', 'tree', 'wideSplit',
  'answersZoom', 'pin', 'ask', 'childRows', 'answersDrafts', 'view', 'cards'];
const saveArgs = (...values) => uiStateToSave(Object.fromEntries(values.map((v, i) => [UI_KEYS[i], v])));

test('пустой файл даёт вид по умолчанию', () => {
  // Первый запуск: ui.json ещё нет, бэкенд отдаёт пустой объект.
  assert.deepStrictEqual(normalizeUiState({}, DEFAULTS), {
    sort: 'recent',
    toggles: {
      showPrompt: { list: true, statusline: true },
      showId: { list: false, statusline: true },
      showCost: { list: true, statusline: false },
    },
    fullscreen: false,
    collapsed: { narrow: {}, wide: {} },
    order: { narrow: [], wide: [[], [], [], [], []], types: [], statuses: [] },
    hidden: { narrow: {}, wide: {} },
    tree: false,
    wideSplit: 'equal',
    answersZoom: 100,
    pin: 'off',
    ask: { zoom: 100, drafts: {}, pending: [] },
    answersDrafts: [],
    childRows: 'full',
    phone: { group: 'status', title: true },
    view: { zoom: 100 },
    cards: false,
    chat: { related: false, zoom: 100 },
  });
  assert.deepStrictEqual(normalizeUiState(null, DEFAULTS), normalizeUiState({}, DEFAULTS));
  assert.deepStrictEqual(normalizeUiState('мусор', DEFAULTS), normalizeUiState({}, DEFAULTS));
});

test('сохранённый вид возвращается как был', () => {
  const saved = {
    sort: 'name',
    toggles: {
      showPrompt: { list: false, statusline: true },
      showId: { list: true, statusline: false },
      showCost: { list: true, statusline: true },
    },
    fullscreen: true,
    collapsed: { narrow: { past: true }, wide: {} },
    order: { narrow: ['past', 'live'], wide: [['live'], [], ['past'], [], []], types: [], statuses: [] },
    hidden: { narrow: { projects: true }, wide: {} },
    tree: true,
    wideSplit: 'twoThirds',
    answersZoom: 150,
    pin: 'always',
    ask: { zoom: 90, drafts: { '/a': { text: 't', on: {} } }, pending: [] },
    answersDrafts: [{ key: 's1', reply: 'r' }],
    childRows: 'minimal',
    view: { zoom: 120 },
    cards: true,
    chat: { related: true, zoom: 110 },
    phone: { group: 'machine', title: false },
  };
  assert.deepStrictEqual(normalizeUiState(saved, DEFAULTS), saved);
});

test('незнакомая сортировка не доживает до списка', () => {
  // Иначе список остался бы в порядке, которого нет ни в одном режиме, а
  // подпись в статуслайне показывала бы слово, которого не понимает cycleSort.
  assert.strictEqual(normalizeUiState({ sort: 'по-моему' }, DEFAULTS).sort, 'recent');
  assert.strictEqual(normalizeUiState({ sort: 42 }, DEFAULTS).sort, 'recent');
  assert.strictEqual(normalizeUiState({ sort: null }, DEFAULTS).sort, 'recent');
});

test('набор чекбоксов задают умолчания, а не файл', () => {
  const saved = {
    toggles: {
      showId: { list: true, statusline: true },
      showДавноУбранный: { list: true, statusline: true },
    },
  };
  const ui = normalizeUiState(saved, DEFAULTS);
  // Пропавший из интерфейса чекбокс не тащится из файла дальше.
  assert.deepStrictEqual(Object.keys(ui.toggles), ['showPrompt', 'showId', 'showCost']);
  // Новый чекбокс получает своё умолчание, а не false: иначе добавление
  // колонки выключало бы её всем, у кого уже есть ui.json.
  assert.deepStrictEqual(ui.toggles.showPrompt, { list: true, statusline: true });
  assert.deepStrictEqual(ui.toggles.showId, { list: true, statusline: true });
});

test('старая плоская форма поднимается, а не выбрасывается', () => {
  // Главный тест этой правки. Не поняв старый ui.json, первый же запуск после
  // обновления сбросил бы человеку все колонки — и выглядело бы это как
  // потеря настроек, а не как несовместимость.
  const old = { sort: 'name', toggles: { showPrompt: false, showId: true, showCost: false } };
  const ui = normalizeUiState(old, DEFAULTS);
  assert.strictEqual(ui.sort, 'name');
  // Значение старой галки — это ось list: она и значила «показывать колонку».
  assert.strictEqual(ui.toggles.showPrompt.list, false);
  assert.strictEqual(ui.toggles.showId.list, true);
  // Ось statusline в старом файле не записана ничем — берётся умолчание ключа.
  assert.strictEqual(ui.toggles.showPrompt.statusline, true);
  assert.strictEqual(ui.toggles.showCost.statusline, false);
});

test('половина записанной оси не роняет вторую', () => {
  // Файл правят руками, и половина пары там встречается чаще целой.
  const ui = normalizeUiState({ toggles: { showId: { statusline: false } } }, DEFAULTS);
  assert.deepStrictEqual(ui.toggles.showId, { list: false, statusline: false });
});

test('нелогические оси заменяются умолчаниями своего ключа', () => {
  const ui = normalizeUiState({ toggles: { showPrompt: { list: 'да', statusline: 0 } } }, DEFAULTS);
  assert.deepStrictEqual(ui.toggles.showPrompt, { list: true, statusline: true });
});

test('смешанный toggles разбирается по ключам независимо', () => {
  // В одном файле встречаются сразу все формы: старая плоская галка (файл не
  // трогали со времён миграции), уже поднятая пара (файл переписан свежим
  // пикером) и мусор от неудачной ручной правки. normalizeToggle решает
  // каждый ключ отдельно, и одна форма не должна ломать разбор соседней.
  const ui = normalizeUiState({
    toggles: {
      showPrompt: true, // старая плоская форма
      showId: { list: true, statusline: false }, // уже двухосная
      showCost: 'да', // мусор — ни булево, ни объект
    },
  }, DEFAULTS);
  assert.deepStrictEqual(ui.toggles, {
    showPrompt: { list: true, statusline: true },
    showId: { list: true, statusline: false },
    showCost: { list: true, statusline: false },
  });
});

test('listColumns отдаёт плоскую карту для отрисовки', () => {
  // Рисовальщики строк (session-glyph) знают только «показывать колонку или
  // нет» и не должны узнавать про статуслайн: у них другая забота.
  const ui = normalizeUiState({}, DEFAULTS);
  assert.deepStrictEqual(listColumns(ui.toggles), {
    showPrompt: true, showId: false, showCost: true,
  });
});

test('режим окна читается из файла и переживает запись', () => {
  const ui = normalizeUiState({ fullscreen: true }, { toggles: {} });
  assert.strictEqual(ui.fullscreen, true);
  assert.strictEqual(saveArgs(ui.sort, ui.toggles, ui.fullscreen).fullscreen, true);
});

test('нелогичный режим в файле заменяется умолчанием', () => {
  assert.strictEqual(normalizeUiState({ fullscreen: 'да' }, { toggles: {} }).fullscreen, false);
});

test('в файл уходит ровно то, что читается обратно', () => {
  const toggles = {
    showPrompt: { list: false, statusline: true },
    showId: { list: true, statusline: false },
    showCost: { list: true, statusline: false },
  };
  const saved = saveArgs('name', toggles);
  assert.deepStrictEqual(saved,
    { sort: 'name', toggles, fullscreen: false, collapsed: { narrow: {}, wide: {} },
      order: { narrow: [], wide: [[], [], [], [], []], types: [], statuses: [] },
      hidden: { narrow: {}, wide: {} }, tree: false, wideSplit: 'equal', answersZoom: 100, pin: 'off',
      ask: { zoom: 100, drafts: {}, pending: [] }, childRows: 'full', answersDrafts: [],
      view: { zoom: 100 }, cards: false, chat: { related: false, zoom: 100 },
      phone: { group: 'status', title: true } });
  assert.deepStrictEqual(normalizeUiState(saved, DEFAULTS), saved);
  // Мусорная сортировка не должна попасть даже в файл: перезапуск молча
  // починит её, но человек, заглянувший в ui.json, увидел бы неправду.
  assert.strictEqual(saveArgs('нет такой', toggles).sort, 'recent');
});

test('свёрнутость читается по раскладкам и чистится от мусора', () => {
  const ui = normalizeUiState({
    collapsed: {
      narrow: { past: true, projects: 'да', snapshots: false },
      wide: { past: false },
      garbage: { x: true },
    },
  }, { toggles: {} });
  assert.deepStrictEqual(ui.collapsed, {
    narrow: { past: true, snapshots: false },
    wide: { past: false },
  });
});

test('старый ui.json без collapsed читается как «человек ничего не трогал»', () => {
  // Не поняв старый файл, первый же запуск после обновления сбросил бы
  // человеку настройки — и выглядело бы это потерей, а не сменой формата.
  for (const raw of [{}, { collapsed: null }, { collapsed: 'нет' }, { collapsed: [] }]) {
    assert.deepStrictEqual(
      normalizeUiState(raw, { toggles: {} }).collapsed,
      { narrow: {}, wide: {} },
    );
  }
});

test('свёрнутость доезжает до файла четвёртым аргументом', () => {
  const saved = saveArgs('cost', {}, false, { narrow: { past: true }, wide: {} });
  assert.deepStrictEqual(saved.collapsed, { narrow: { past: true }, wide: {} });
});

// Порядок секций — пятое поле верхнего уровня, рядом с sort/toggles/
// fullscreen/collapsed. Половинки свои у каждой раскладки, как у collapsed, но
// формы у них разные: в узком списке секции идут одним потоком, и порядок —
// это последовательность ключей; в широком секцию можно перенести и в другую
// колонку, поэтому порядок там — три последовательности, по одной на колонку.
// Так колонка и место внутри неё записаны одной структурой, а разворот её
// колонка за колонкой даёт ровно тот порядок чтения, по которому ходят ←/→.

test('порядок секций читается по раскладкам', () => {
  const ui = normalizeUiState({
    order: {
      narrow: ['past', 'live', 'projects'],
      wide: [['live'], ['remote', 'projects'], ['past', 'snapshots']],
    },
  }, { toggles: {} });
  assert.deepStrictEqual(ui.order, {
    narrow: ['past', 'live', 'projects'],
    wide: [['live'], ['remote', 'projects'], ['past', 'snapshots'], [], []],
    types: [], statuses: [],
  });
});

test('старый ui.json без order читается как «человек ничего не трогал»', () => {
  // Пустой порядок значит «как по умолчанию», а умолчание живёт в коде
  // (buildSections). Не поняв старый файл, первый же запуск после обновления
  // перетасовал бы человеку список.
  for (const raw of [{}, { order: null }, { order: 'нет' }, { order: 42 }]) {
    assert.deepStrictEqual(
      normalizeUiState(raw, { toggles: {} }).order,
      { narrow: [], wide: [[], [], [], [], []], types: [], statuses: [] },
      JSON.stringify(raw),
    );
  }
});

test('в порядке остаются только строки, и каждый ключ ровно один раз', () => {
  // Файл правят чем угодно, а испорченный порядок — это список, в котором
  // секция либо пропала, либо задвоилась; чинить его изнутри нечем.
  const ui = normalizeUiState({
    order: {
      narrow: ['past', 42, 'past', '', null, 'live', '  '],
      wide: [['live', 'live'], ['live', 'projects'], [null, 'past']],
    },
  }, { toggles: {} });
  assert.deepStrictEqual(ui.order.narrow, ['past', 'live']);
  // Ключ не может стоять в двух колонках сразу: секция одна, и вторая
  // запись про неё — это спор, который надо разрешить, а не сохранить.
  assert.deepStrictEqual(ui.order.wide,
    [['live'], ['projects'], ['past'], [], []]);
});

test('широкий порядок всегда о пяти колонках', () => {
  // Колонок в раскладке ровно столько, сколько их у раскладки, и список другой
  // длины сделал бы номер колонки зависимым от содержимого файла.
  const short = normalizeUiState({ order: { wide: [['live']] } }, { toggles: {} });
  assert.deepStrictEqual(short.order.wide, [['live'], [], [], [], []]);
  const long = normalizeUiState(
    { order: { wide: [['a'], ['b'], ['c'], ['d'], ['e'], ['f']] } }, { toggles: {} });
  assert.deepStrictEqual(long.order.wide, [['a'], ['b'], ['c'], ['d'], ['e']]);
  const notArrays = normalizeUiState(
    { order: { wide: ['live', null, 7] } }, { toggles: {} });
  assert.deepStrictEqual(notArrays.order.wide, [[], [], [], [], []]);
});

test('число колонок объявлено и вывешено наружу', () => {
  assert.strictEqual(UiState.WIDE_COLUMNS, 5);
});

test('порядок доезжает до файла пятым аргументом', () => {
  const order = { narrow: ['past', 'live'], wide: [['live'], [], ['past'], [], []], types: ['home'], statuses: [] };
  const saved = saveArgs('cost', {}, false, { narrow: {}, wide: {} }, order);
  assert.deepStrictEqual(saved.order, order);
  // И читается обратно тем же: файл пишет и читает одна пара функций.
  assert.deepStrictEqual(normalizeUiState(saved, { toggles: {} }).order, order);
});

// Режим иерархии — седьмое поле. Включает его только настоящее `true`:
// испорченный файл не должен переставлять человеку список.
test('режим иерархии читается только из true', () => {
  for (const raw of [undefined, null, 'true', 1, {}, false]) {
    assert.strictEqual(normalizeUiState({ tree: raw }, DEFAULTS).tree, false, String(raw));
  }
  assert.strictEqual(normalizeUiState({ tree: true }, DEFAULTS).tree, true);
  assert.strictEqual(saveArgs('name', {}, false, {}, {}, {}, true).tree, true);
});

// Восьмое поле — доли ширины широкой раскладки. Умолчание — поровну: у тех,
// кто переключатель не трогал, ничего не меняется.
test('ширина колонок читается только из известных слов, иначе поровну', () => {
  assert.strictEqual(normalizeUiState({}, DEFAULTS).wideSplit, 'equal');
  assert.strictEqual(normalizeUiState({ wideSplit: 'twoThirds' }, DEFAULTS).wideSplit, 'twoThirds');
  for (const raw of ['2/3', true, 1, null, {}, 'TwoThirds']) {
    assert.strictEqual(normalizeUiState({ wideSplit: raw }, DEFAULTS).wideSplit, 'equal', String(raw));
  }
  assert.strictEqual(saveArgs('name', {}, false, {}, {}, {}, false, 'twoThirds').wideSplit, 'twoThirds');
  assert.deepStrictEqual(require('../frontend-src/ui-state').WIDE_SPLITS, ['equal', 'twoThirds']);
});

test('свёрнутость секции типа проекта переживает запись ui.json', () => {
  // Ключ type:<имя> непостоянен, но для свёрнутости это не страшно: она не
  // порядок, и незнакомый ключ normalizeFlagMap не выбрасывает.
  const { normalizeUiState, uiStateToSave } = require('../frontend-src/ui-state');
  const saved = saveArgs('recent', {}, false, { narrow: { 'type:home': true }, wide: {} },
    { narrow: [], wide: [] }, { narrow: {}, wide: {} }, false, 'equal');
  assert.strictEqual(normalizeUiState(JSON.parse(JSON.stringify(saved))).collapsed.narrow['type:home'], true);
});

test('order.types — порядок типов проекта, общий для обеих раскладок', () => {
  const ui = normalizeUiState({ order: { types: ['home', ' work ', 'home', 7, ''] } }, { toggles: {} });
  assert.deepStrictEqual(ui.order.types, ['home', 'work']);
  // Старый файл без поля — «ничего не двигали».
  assert.deepStrictEqual(normalizeUiState({ order: { narrow: ['live'] } }, { toggles: {} }).order.types, []);
  // И уходит в файл тем же полем.
  const saved = saveArgs('recent', {}, false, {}, { narrow: [], wide: [], types: ['work'] }, {}, false, undefined);
  assert.deepStrictEqual(saved.order.types, ['work']);
});

test('размер текста ответов: мусор — 100, крайнее прижато, шаг 10', () => {
  const zoom = require('../frontend-src/ui-state').normalizeZoom;
  assert.deepStrictEqual([undefined, 'big', NaN, 65, 999, 114, 150].map(zoom), [100, 100, 100, 70, 200, 110, 150]);
});

test('размер текста ответов переживает запись ui.json', () => {
  const { uiStateToSave, normalizeUiState } = require('../frontend-src/ui-state');
  const saved = saveArgs('recent', {}, false, {}, {}, {}, false, 'equal', 130);
  assert.strictEqual(normalizeUiState(saved, {}).answersZoom, 130);
});

test('pin крутится по кругу off → once → always → off', () => {
  const { nextPin, PIN_MODES } = require('../frontend-src/ui-state');
  assert.deepStrictEqual(PIN_MODES, ['off', 'once', 'always']);
  assert.strictEqual(nextPin('off'), 'once');
  assert.strictEqual(nextPin('once'), 'always');
  assert.strictEqual(nextPin('always'), 'off');
  // Мусор считается выключенным: следующий шаг — once, а не always.
  assert.strictEqual(nextPin('x'), 'once');
  assert.strictEqual(nextPin(undefined), 'once');
});

test('ui.json помнит только pin always: once и мусор читаются как off', () => {
  const { normalizeUiState, uiStateToSave } = require('../frontend-src/ui-state');
  // Старый файл без поля — off.
  assert.strictEqual(normalizeUiState({}, {}).pin, 'off');
  assert.strictEqual(normalizeUiState({ pin: 'always' }, {}).pin, 'always');
  // once живёт до закрытия окна — после перезапуска это off.
  assert.strictEqual(normalizeUiState({ pin: 'once' }, {}).pin, 'off');
  assert.strictEqual(normalizeUiState({ pin: 5 }, {}).pin, 'off');
  assert.strictEqual(saveArgs('recent', {}, false, {}, {}, {}, false, 'equal', 100, 'once').pin, 'off');
  assert.strictEqual(saveArgs('recent', {}, false, {}, {}, {}, false, 'equal', 100, 'always').pin, 'always');
});

test('прежняя галка compact children rows читается как compact', () => {
  const old = list => ({ toggles: { compactChildren: { list, statusline: false } } });
  assert.strictEqual(normalizeUiState(old(true), DEFAULTS).childRows, 'compact');
  assert.strictEqual(normalizeUiState({ toggles: { compactChildren: true } }, DEFAULTS).childRows, 'compact');
  assert.strictEqual(normalizeUiState(old(false), DEFAULTS).childRows, 'full');
  // Записанное положение главнее галки; незнакомое слово — full, а не галка.
  assert.strictEqual(normalizeUiState({ ...old(true), childRows: 'full' }, DEFAULTS).childRows, 'full');
  assert.strictEqual(normalizeUiState({ ...old(true), childRows: 'мусор' }, DEFAULTS).childRows, 'full');
});

test('кнопка строк детей ходит по кругу full → compact → minimal → full', () => {
  assert.deepStrictEqual(['full', 'compact', 'minimal', 'мусор'].map(nextChildRows),
    ['compact', 'minimal', 'full', 'compact']);
  assert.strictEqual(saveArgs('recent', {}, false, {}, {}, {}, false, 'equal', 100, 'off', {}, 'minimal').childRows,
    'minimal');
});

test('черновики ответов: мусор отбрасывается, остаются последние 50', () => {
  const note = { quote: 'раз', comment: 'один', at: 3 };
  const picks = { version: 'v1', current: 2, picks: [{ n: 1, letter: 'b' }],
    questions: [{ n: 1, text: 'x', options: [{ letter: 'b', text: 'y' }] }] };
  const read = raw => normalizeUiState({ answersDrafts: raw }, {}).answersDrafts;
  for (const junk of [undefined, 'x', {}, [null, 1, {}, { key: '' }, { key: 'k' }, { key: 'k', notes: [], reply: '' }]]) {
    assert.deepStrictEqual(read(junk), [], JSON.stringify(junk));
  }
  assert.deepStrictEqual(read([{ key: 'k', notes: [null, { comment: 1 }, note, { comment: 'свой' }],
    picks, reply: 'ответ', extra: 1 }]),
  [{ key: 'k', notes: [note, { quote: '', comment: 'свой', at: 0 }], picks, reply: 'ответ' }]);
  // Испорченные выборы и вопросы не должны уронить отрисовку кадра.
  assert.deepStrictEqual(read([{ key: 'k', picks: { version: 'v1', picks: [null, { n: 'x' }] }, reply: 'r' }]),
    [{ key: 'k', reply: 'r' }]);
  assert.strictEqual(read([{ key: 'k', picks: { ...picks, questions: [null] } }])[0].picks.questions, undefined);
  // Метка Shift (`1a!`) переживает ui.json.
  const marked = [{ n: 1, letter: 'b', auto: true }];
  assert.deepStrictEqual(read([{ key: 'k', picks: { ...picks, picks: marked } }])[0].picks.picks, marked);
  const many = Array.from({ length: 60 }, (_, i) => ({ key: `k${i}`, reply: 'r' }));
  const kept = saveArgs('recent', {}, false, {}, {}, {}, false, 'equal', 100, 'off', {}, 'full', many).answersDrafts;
  assert.deepStrictEqual([kept.length, kept[0].key, kept[49].key], [50, 'k10', 'k59']);
});

test('черновик ответов: изменённый уходит в конец, пустой убирается, без изменений список тот же', () => {
  const list = [{ key: 'a', reply: '1' }, { key: 'b', reply: '2' }];
  assert.strictEqual(keepAnswersDraft(list, { key: 'a', reply: '1' }), list);
  assert.strictEqual(keepAnswersDraft(list, { key: 'нет', reply: '' }), list);
  assert.deepStrictEqual(keepAnswersDraft(list, { key: 'a', reply: '3' }).map(d => d.key), ['b', 'a']);
  assert.deepStrictEqual(keepAnswersDraft(list, { key: 'a', notes: [] }), [list[1]]);
});

test('черновик карточки сообщения: галочка на диск не пишется, sending читается как unknown', () => {
  const read = messages => (normalizeUiState({ answersDrafts: [{ key: 'k', messages }] }, {}).answersDrafts[0] || {}).messages;
  const base = { block: 0, source: 'abc', session: 's1', text: 'Hi', state: 'idle', attempt: 0, checked: false };
  const attempt = { chatId: -100500, topic: 7, title: 'Team', startedAt: 1000 };
  const [sending] = read([{ ...base, ...attempt, state: 'sending', checked: true }]);
  assert.deepStrictEqual(sending, { ...base, ...attempt, state: 'unknown', why: 'the picker was closed while sending' },
    'пикер закрыли посреди отправки: после запуска — unknown и check, не чистая карточка');
  const sent = { ...base, ...attempt, state: 'sent', messageId: 42, sentAt: 2000, reported: true, edited: true, prev: 'Yo' };
  assert.deepStrictEqual(read([sent]), [sent]);
  assert.deepStrictEqual(read([{ ...base, state: 'rewriting', prev: 'Yo', edited: true }]), [{ ...base, prev: 'Yo', edited: true }]);
  assert.deepStrictEqual(read([{ ...base, attempt: 2, junk: 1 }]), [{ ...base, attempt: 2 }]);
  // Нечего хранить: одна галочка, чистая карточка и мусор.
  for (const junk of [undefined, 'x', [null, 1, {}], [base], [{ ...base, checked: true }], [{ ...base, block: -1, attempt: 1 }],
    [{ ...base, source: '', attempt: 1 }], [{ ...base, text: 5, attempt: 1 }], [{ ...base, state: 'boom', attempt: 1 }]]) {
    assert.strictEqual(read(junk), undefined, JSON.stringify(junk));
  }
});

test('карточка с адресатом: to, reply, chatId, topic, title и username переживают запись', () => {
  const card = {
    block: 0, source: 'abc', session: 's1', text: 'Hi', state: 'unknown', attempt: 0, checked: false,
    chatId: 555, topic: 12, to: '@login', reply: 12345, title: 'Марина Иванова', username: 'marina', startedAt: 1000,
  };
  const read = m => normalizeUiState({ answersDrafts: [{ key: 'k', messages: [m] }] }, {}).answersDrafts[0].messages[0];
  assert.deepStrictEqual(read(card), card);
  // Мусор и `null` от карточки без `to` или `reply` не пишутся.
  const bare = read({ ...card, to: null, reply: 'x', username: 5 });
  assert.deepStrictEqual(['to', 'reply', 'username'].filter(k => k in bare), []);
});

test('черновик с одной карточкой не пуст', () => {
  const card = { block: 0, source: 'a', session: 's1', text: 'Hi', state: 'sent', attempt: 0, checked: false, messageId: 1 };
  assert.strictEqual(keepAnswersDraft([], { key: 'k', messages: [card] }).length, 1);
  assert.strictEqual(keepAnswersDraft([], { key: 'k', messages: [] }).length, 0);
});

test('черновики с попыткой отправки свежими не вытесняются: иначе то же ушло бы второй раз', () => {
  const card = { block: 0, source: 'abc', session: 's1', text: 'Hi', state: 'idle', attempt: 0, checked: false };
  const tried = [
    { key: 'sent', messages: [{ ...card, state: 'sent', messageId: 1 }] },
    { key: 'unknown', messages: [{ ...card, state: 'unknown' }] },
    { key: 'again', messages: [{ ...card, attempt: 1 }] },
  ];
  let list = [];
  for (const draft of tried) list = keepAnswersDraft(list, draft);
  for (let i = 0; i < 60; i++) list = keepAnswersDraft(list, { key: `k${i}`, reply: 'x' });
  const keys = l => l.map(d => d.key);
  assert.deepStrictEqual(keys(list).slice(0, 4), ['sent', 'unknown', 'again', 'k10']);
  assert.strictEqual(list.length, 53);
  assert.deepStrictEqual(keys(normalizeUiState({ answersDrafts: list }, {}).answersDrafts), keys(list));
  // Свой предел есть и у них: ui.json не растёт без конца.
  for (let i = 0; i < 300; i++) list = keepAnswersDraft(list, { key: `s${i}`, messages: [{ ...card, state: 'sent' }] });
  assert.strictEqual(list.filter(d => d.messages?.[0].state === 'sent').length, 200);
  // Неясный исход не вытесняется вовсе: без него то же ушло бы без `check`.
  list = keepAnswersDraft(list, { key: 'doubt', messages: [{ ...card, state: 'unknown' }] });
  for (let i = 0; i < 300; i++) list = keepAnswersDraft(list, { key: `t${i}`, messages: [{ ...card, state: 'sent' }] });
  assert.ok(keys(list).includes('doubt'));
});

test('окна пишут в ui.json только своё, а вместе — всё', () => {
  const all = Object.keys(saveArgs('name', {}, false));
  const parts = ['picker', 'ask', 'answers', 'view', 'chat'].map((r) => Object.keys(ownedUi(r, saveArgs('name', {}, false))));
  assert.deepStrictEqual(parts.flat().sort(), all.slice().sort());
  assert.strictEqual(new Set(parts.flat()).size, parts.flat().length, 'ключ у двух окон сразу');
  assert.deepStrictEqual(parts[1], ['ask']);
  assert.deepStrictEqual(parts[2].sort(), ['answersDrafts', 'answersZoom']);
  assert.deepStrictEqual(parts[3], ['view']);
  assert.deepStrictEqual(parts[4], ['chat']);
});

test('окно настроек чужих черновиков и pin не пишет', () => {
  const keys = Object.keys(ownedUi('settings', saveArgs('name', {}, false)));
  assert.deepStrictEqual(keys.sort(), ['collapsed', 'hidden', 'order', 'toggles', 'wideSplit']);
});

test('черновик ответов: onSend переживает нормализацию, мусор в поле — нет', () => {
  const read = picks => normalizeUiState({ answersDrafts: [{ key: 'k', reply: 'r', picks }] }, {}).answersDrafts[0].picks;
  const picks = { version: 'v1', current: 2, picks: [{ n: 1, letter: 'b' }] };
  assert.strictEqual(read({ ...picks, onSend: true }).onSend, true);
  for (const junk of ['true', 1, false]) assert.strictEqual(read({ ...picks, onSend: junk }).onSend, undefined, String(junk));
  // Все вопросы отвечены своим текстом: букв нет, а фокус есть.
  assert.strictEqual(read({ ...picks, picks: [], onSend: true }).onSend, true);
});

test('свёрнутость уточнения читается только как true', () => {
  const asks = [true, false, 'yes', 1, undefined].map((folded, i) => ({ q: 1, at: i + 1, ask: '', text: 't', folded }));
  const [draft] = normalizeUiState({ answersDrafts: [{ key: 's1', asks }] }).answersDrafts;
  assert.deepStrictEqual(draft.asks.map(a => a.folded), [true, undefined, undefined, undefined, undefined]);
  assert.strictEqual(Object.keys(draft.asks[1]).includes('folded'), false);
});

test('order.statuses — порядок групп по статусу, общий для обеих раскладок', () => {
  const ui = normalizeUiState({ order: { statuses: ['idle', ' you ', 'idle', 7, ''] } }, { toggles: {} });
  assert.deepStrictEqual(ui.order.statuses, ['idle', 'you']);
  assert.deepStrictEqual(normalizeUiState({}, { toggles: {} }).order.statuses, []);
});

test('cards — только true, пишет его окно списка, а не настройки', () => {
  for (const raw of ['yes', 1, undefined, null]) {
    assert.strictEqual(normalizeUiState({ cards: raw }, DEFAULTS).cards, false, String(raw));
  }
  const ui = normalizeUiState({ cards: true }, DEFAULTS);
  assert.strictEqual(ui.cards, true);
  assert.strictEqual(ownedUi('picker', ui).cards, true);
  assert.ok(!('cards' in ownedUi('settings', ui)));
});

// ── ось answer (шапка Answer) ────────────────────────────────────────────
const ANSWER_DEFAULTS = {
  toggles: {
    showId: { list: false, statusline: true, answer: false },
    showContext: { list: true, statusline: true, answer: 'list' },
    showCache: { list: true, statusline: false, answer: 'list' },
    showPrompts: { list: true, statusline: false, answer: 'list' },
    showAge: { list: true, statusline: false, answer: true },
    showAutopilot: { list: true, statusline: false, answer: true },
    showCost: { list: false, statusline: false },
  },
};
const answersOf = file => UiState.answerColumns(normalizeUiState(file, ANSWER_DEFAULTS).toggles);

test('ось answer — только у ключей, у чьего умолчания она названа', () => {
  assert.deepStrictEqual(answersOf({}),
    { showId: false, showContext: true, showCache: true, showPrompts: true, showAge: true, showAutopilot: true });
  assert.ok(!('answer' in normalizeUiState({ toggles: { showCost: { list: true, answer: true } } },
    ANSWER_DEFAULTS).toggles.showCost));
});

test('файл без answer и старая булева форма: context, cache, prompts — как их list', () => {
  for (const off of [{ list: false, statusline: true }, false]) {
    const got = answersOf({ toggles: { showContext: off, showCache: off, showPrompts: off, showId: true, showAge: off } });
    assert.deepStrictEqual(got,
      { showId: false, showContext: false, showCache: false, showPrompts: false, showAge: true, showAutopilot: true });
  }
});

test('записанное answer переживает смену list и запись файла', () => {
  const ui = normalizeUiState({ toggles: { showContext: { list: false, answer: true }, showId: { answer: true } } },
    ANSWER_DEFAULTS);
  ui.toggles.showContext = { ...ui.toggles.showContext, list: true };
  ui.toggles.showId = { ...ui.toggles.showId, list: false, statusline: false };
  const again = uiStateToSave(ui);
  assert.strictEqual(again.toggles.showContext.answer, true);
  assert.strictEqual(again.toggles.showId.answer, true);
});

test('вид списка на телефоне: умолчание, мусор и сохранённый выбор', () => {
  const phone = raw => normalizeUiState(raw, { toggles: {} }).phone;
  assert.deepStrictEqual(phone({}), { group: 'status', title: true });
  assert.deepStrictEqual(phone({ phone: { group: 'x', title: 'no' } }), { group: 'status', title: true });
  assert.deepStrictEqual(phone({ phone: { group: 'machine', title: false } }), { group: 'machine', title: false });
});

test('обе кнопки Answer по умолчанию включены и выключаются независимо', () => {
  for (const key of ['showAnswerSeen', 'showAnswerClose']) {
    const other = key === 'showAnswerSeen' ? 'showAnswerClose' : 'showAnswerSeen';
    const defaults = { toggles: { [key]: { answer: true }, [other]: { answer: true } } };
    const ui = normalizeUiState({ toggles: { [key]: { answer: false } } }, defaults);
    assert.deepEqual(ui.toggles[key], { answer: false });
    const axes = UiState.answerColumns(ui.toggles);
    assert.equal(axes[key], false);
    assert.equal(axes[other], true);
  }
});
