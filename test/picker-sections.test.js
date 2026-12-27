const { test } = require('node:test');
const assert = require('node:assert');
const PickerSections = require('../frontend-src/picker-sections');
const { buildSections, sectionHeaderText, moveInBlocks, moveBetweenBlocks } = PickerSections;

/** Живая сессия в том объёме, в каком её читают секции. */
function session(id, extra) {
  return { id, label: id, cwd: `/home/user/${id}`, live: true, ...extra };
}

// Полдень по местным часам: подпись свёрнутой секции считает дату местной, и
// от полудня она одинакова в любом часовом поясе, где гоняются тесты.
const AUG_12 = Math.floor(new Date(2026, 7, 12, 12, 0).getTime() / 1000);

const GROUPS = [
  { key: 'live', label: 'Active local sessions', sessions: [session('a'), session('b')], remote: false },
  { key: 'past', label: 'History', past: true, sessions: [session('old', { live: false, lastActivity: AUG_12 })] },
];

// Список с двумя чужими машинами: секция из них выходит одна в обеих
// раскладках, машины названы подзаголовками внутри. Пометка `remote` приезжает
// из groupSessions.
const REMOTE_GROUPS = [
  { key: 'live', label: 'Active local sessions', sessions: [session('a')], remote: false },
  { key: 'remote:alpha-host', label: 'Active on alpha-host', sessions: [session('x')], remote: true, host: 'alpha-host' },
  { key: 'remote:zeta-host', label: 'Active on zeta-host', sessions: [session('y'), session('z')], remote: true, host: 'zeta-host' },
  { key: 'past', label: 'History', past: true, sessions: [session('old', { live: false, lastActivity: AUG_12 })] },
];
const PROJECTS = [{ id: 'p1', kind: 'project', label: 'picker', cwd: '/home/user/picker' }];
const SNAPSHOTS = [{ key: 'sn:1', kind: 'snapshot', label: 'work', total: 3 }];

function base(extra) {
  return {
    groups: GROUPS, projects: PROJECTS, snapshots: SNAPSHOTS,
    mode: 'sessions', query: '', trackerHere: true, collapsed: {},
    layout: 'wide', ...extra,
  };
}

test('каждая группа сессий становится секцией, проекты и снимки — своими', () => {
  const blocks = buildSections(base());
  // Порядок — порядок чтения: колонка за колонкой, сверху вниз внутри колонки.
  assert.deepStrictEqual(blocks.map(b => b.label), [
    'Active local sessions', 'Projects', 'History', 'Snapshots',
  ]);
  assert.deepStrictEqual(blocks.map(b => b.kind), ['sessions', 'projects', 'sessions', 'snapshots']);
});

test('раскладка по колонкам: свои живые слева, рядом чужие и проекты, справа история и снимки', () => {
  // Раскладку задал человек, и держится она на смысле строк: слева то, с чем
  // работают сейчас, посередине то, что рядом, справа то, к чему возвращаются.
  const blocks = buildSections(base({ groups: REMOTE_GROUPS }));
  assert.deepStrictEqual(blocks.map(b => [b.label, b.column]), [
    ['Active local sessions', 1],
    ['Active remote sessions', 2],
    ['Projects', 2],
    ['History', 3],
    ['Snapshots', 3],
  ]);
});

test('чужие машины склеиваются в одну секцию', () => {
  // В широкой раскладке секция занимает колонку, и пять машин дали бы пять
  // узких колонок на то, что человек читает как одно «не здесь». В узкой
  // причина другая — постоянный ключ, — но склейка та же (см. ниже).
  const blocks = buildSections(base({ groups: REMOTE_GROUPS }));
  assert.deepStrictEqual(blocks.map(b => b.label), [
    'Active local sessions', 'Active remote sessions',
    'Projects', 'History', 'Snapshots',
  ]);
  // Строки — все чужие подряд, в порядке групп: сортировка внутри группы уже
  // сделана, а порядок машин задан groupSessions.
  assert.deepStrictEqual(
    blocks[1].rows.filter(r => r.kind !== 'block-subhead').map(r => r.id), ['x', 'y', 'z']);
});

test('внутри склеенной секции машины названы подзаголовками', () => {
  // Склейка убрала заголовки групп, а вопрос «на какой машине» остался — ради
  // него деление и заводили. Подзаголовок отвечает на него внутри колонки.
  const blocks = buildSections(base({ groups: REMOTE_GROUPS }));
  assert.deepStrictEqual(blocks[1].rows.map(r => r.kind === 'block-subhead' ? r.label : r.id), [
    'alpha-host - 1', 'x', 'zeta-host - 2', 'y', 'z',
  ]);
});

test('склейка идёт по пометке группы, а не по её заголовку', () => {
  // Заголовок чужой группы носит имя машины — данные с той стороны. Разбирай
  // склейка текст, имя машины стало бы форматом, который нельзя менять; тут
  // заголовок такой же, а пометки нет — и секция остаётся своей.
  const groups = [
    { key: 'live', label: 'Active on ghost-host', sessions: [session('g')] },
    { key: 'remote:alpha-host', label: 'Active on alpha-host', sessions: [session('x')], remote: true, host: 'alpha-host' },
  ];
  // Снимки спрятаны, а не обнулены: пустая секция снимков теперь стоит с
  // подписью «нет данных», а этот тест не про неё.
  const blocks = buildSections(base({ groups, projects: [], hidden: { snapshots: true } }));
  assert.deepStrictEqual(blocks.map(b => b.label),
    ['Active on ghost-host', 'Active remote sessions']);
});

test('единственная чужая машина тоже становится общей секцией', () => {
  // Колонка одна на все машины, и её заголовок не может называть одну из них:
  // с приездом второй он молча стал бы враньём.
  const groups = REMOTE_GROUPS.filter(g => g.host !== 'zeta-host');
  const blocks = buildSections(base({ groups, projects: [], hidden: { snapshots: true } }));
  assert.deepStrictEqual(blocks.map(b => b.label),
    ['Active local sessions', 'Active remote sessions', 'History']);
});

test('колонку истории выбирает пометка группы, а не её заголовок', () => {
  // Заголовок — видимая человеку строка, и опознавай мы историю по нему,
  // правка формулировки молча увела бы её из своей колонки и заодно выключила
  // бы сворачивание. Пометку `past` ставит groupSessions.
  const renamed = [
    { key: 'live', label: 'Active local sessions', sessions: [session('a')], remote: false },
    { key: 'past', label: 'Что угодно', past: true, sessions: [session('old', { live: false })] },
  ];
  const blocks = buildSections(base({ groups: renamed, projects: [], hidden: { snapshots: true } }));
  assert.deepStrictEqual(blocks.map(b => [b.label, b.column]), [
    ['Active local sessions', 1],
    ['Что угодно', 3],
  ]);
});

test('ключ склеенной секции не зависит от набора машин', () => {
  // По ключу секции помнится её отрисовка (renderedBlocks) и её свёрнутость.
  // Считайся ключ от заголовка со счётом или от имён машин — уснувшая на
  // соседней машине сессия пересобирала бы колонку целиком.
  const one = buildSections(base({ groups: REMOTE_GROUPS }))[1];
  const few = buildSections(base({ groups: REMOTE_GROUPS.filter(g => g.host !== 'zeta-host') }))[1];
  assert.strictEqual(one.key, few.key);
});

test('пустая секция проектов не заводится', () => {
  // Секция без строк — это заголовок, обещающий содержимое, которого нет.
  // Снимков это не касается: у них своё правило, тесты ниже.
  const blocks = buildSections(base({ projects: [] }));
  assert.ok(!blocks.some(b => b.kind === 'projects'));
});

/** Строки секции, которые попали бы в `rows` страницы, то есть выбираемые. */
function selectable(section) {
  return section.rows.filter(r => r.kind !== 'block-subhead');
}

test('снимки без трекера: секция стоит, но говорит «нет данных» и выбрать в ней нечего', () => {
  // Слепок настоящей поломки 2026-11-13: на одной из машин не переподключился сетевой диск,
  // трекер писать файл перестал, агрегатор отбросил протухший файл, и в
  // ответе не осталось ни машины, ни снимков. Секция пропадала вовсе, и
  // отличить поломку от «снимков здесь не бывает» было нечем.
  const blocks = buildSections(base({
    trackerHere: false, snapshots: [],
    snapshotsUnavailable: { count: 'no data', note: 'No data from the window tracker on alpha-host.' },
  }));
  const snap = blocks.find(b => b.kind === 'snapshots');
  assert.ok(snap, 'секция снимков обязана стоять и без трекера');
  assert.strictEqual(sectionHeaderText(snap), 'Snapshots - no data');
  assert.deepStrictEqual(selectable(snap), []);
  assert.deepStrictEqual(snap.rows.map(r => r.label), ['No data from the window tracker on alpha-host.']);
});

test('снимки без трекера не показываются строками, даже если приехали', () => {
  // Трекер есть, но поднимать окна не умеет или до машины нет дороги:
  // восстановление невыполнимо, и строка, чей Enter молчит, хуже подписи.
  const blocks = buildSections(base({
    trackerHere: false,
    snapshotsUnavailable: { count: 'no route', note: 'Can\'t restore here.' },
  }));
  const snap = blocks.find(b => b.kind === 'snapshots');
  assert.deepStrictEqual(selectable(snap), []);
  assert.strictEqual(sectionHeaderText(snap), 'Snapshots - no route');
});

test('снимки без трекера и без объяснения причины — всё равно «нет данных»', () => {
  // Зовущий, который про причину не знает, не должен получать пустую секцию
  // с нулём: ноль значит «снимков нет», а тут неизвестно, есть ли они.
  const snap = buildSections(base({ trackerHere: false })).find(b => b.kind === 'snapshots');
  assert.strictEqual(sectionHeaderText(snap), 'Snapshots - no data');
  assert.strictEqual(snap.rows.length, 1);
});

test('живой трекер без единого снимка: ноль и подпись, а не «нет данных»', () => {
  // Трекер отвечает, снимков он просто ещё не снимал — это факт, а не поломка,
  // и называться он обязан иначе.
  const snap = buildSections(base({ snapshots: [] })).find(b => b.kind === 'snapshots');
  assert.strictEqual(sectionHeaderText(snap), 'Snapshots - 0');
  assert.deepStrictEqual(selectable(snap), []);
  assert.deepStrictEqual(snap.rows.map(r => r.label), ['No snapshots yet.']);
});

test('пустая секция снимков под запросом и под префиксом не заводится', () => {
  // Правило то же, что у пустой панели живых сессий: под запросом секция без
  // совпадений исчезает у всех одинаково, а под `/s` про пустоту говорит
  // подпись страницы, и вторая такая же в секции была бы повтором.
  const off = { trackerHere: false, snapshots: [] };
  assert.ok(!buildSections(base({ ...off, query: 'zzz' })).some(b => b.kind === 'snapshots'));
  assert.ok(!buildSections(base({ snapshots: [], query: 'zzz' })).some(b => b.kind === 'snapshots'));
  assert.deepStrictEqual(buildSections(base({ snapshots: [], mode: 'snapshots' })), []);
  assert.deepStrictEqual(buildSections(base({ ...off, mode: 'snapshots' })), []);
});

test('спрятанная секция снимков остаётся спрятанной и без трекера', () => {
  // Прятать — просьба человека, и «нет данных» её не перебивает: кому снимки
  // не нужны, тому и подпись о них не нужна.
  const blocks = buildSections(base({ trackerHere: false, hidden: { snapshots: true } }));
  assert.ok(!blocks.some(b => b.kind === 'snapshots'));
});

test('префикс оставляет на экране одну секцию', () => {
  assert.deepStrictEqual(buildSections(base({ mode: 'projects' })).map(b => b.kind), ['projects']);
  assert.deepStrictEqual(buildSections(base({ mode: 'snapshots' })).map(b => b.kind), ['snapshots']);
});

test('запрос отбирает строки во всех секциях сразу', () => {
  // Снимки приезжают сюда уже отобранными: buildSnapshotRows берёт запрос
  // сама, и второй отбор здесь порвал бы пару «заголовок раскладки и её
  // сессии». Поэтому на непустом запросе вызывающая сторона передаёт то, что
  // осталось, — здесь ничего.
  const blocks = buildSections(base({ query: 'picker', snapshots: [] }));
  // Сессий с таким именем нет, проект есть — секции сессий исчезают целиком.
  assert.deepStrictEqual(blocks.map(b => b.kind), ['projects']);
});

test('в широкой раскладке история приходит развёрнутой', () => {
  // Сворачивалась она затем, чтобы «что было раньше» не оттесняло вниз «что
  // работает сейчас». Со своей колонкой во всю высоту она никого не оттесняет.
  const blocks = buildSections(base());
  const history = blocks.find(b => b.label === 'History');
  assert.strictEqual(history.collapsed, false);
  assert.deepStrictEqual(history.rows.map(r => r.id), ['old']);
});

test('узкая раскладка склеивает чужие группы, но колонок не считает', () => {
  // Склейка — не правило раскладки: ключ `remote:<host>` живёт ровно столько,
  // сколько машина видна, и панель с таким ключом не попадает в `order`, пока
  // её не перетащили. После первого перетаскивания чего угодно другого она
  // уезжает в конец списка — под историю, проекты и снимки, то есть с глаз.
  // Постоянный `remote` этим не болеет, а машины названы подзаголовками.
  const narrow = buildSections(base({ groups: REMOTE_GROUPS, layout: 'narrow' }));
  assert.deepStrictEqual(narrow.map(s => s.key), [
    'live', 'remote', 'past', 'projects', 'snapshots',
  ]);
  assert.deepStrictEqual(narrow[1].rows.map(r => r.kind === 'block-subhead' ? r.label : r.id), [
    'alpha-host - 1', 'x', 'zeta-host - 2', 'y', 'z',
  ]);
  // А колонок в узком списке нет вовсе — в том числе у склеенной секции.
  assert.ok(narrow.every(s => s.column === undefined));
});

test('широкая раскладка склеивает чужие группы и раскладывает по колонкам', () => {
  const wide = buildSections(base({ groups: REMOTE_GROUPS, layout: 'wide' }));
  assert.deepStrictEqual(wide.map(s => s.key), [
    'live', 'remote', 'projects', 'past', 'snapshots',
  ]);
  assert.deepStrictEqual(wide.map(s => s.column), [1, 2, 2, 3, 3]);
});

test('счёт секции не считает подзаголовки, а заголовок собирается из него', () => {
  const wide = buildSections(base({ groups: REMOTE_GROUPS, layout: 'wide' }));
  const remote = wide.find(s => s.key === 'remote');
  // Три чужие сессии на двух машинах: строк в секции пять (две из них —
  // подзаголовки машин), а счёт — по сессиям.
  assert.strictEqual(remote.count, 3);
  assert.strictEqual(remote.rows.length, 5);
  assert.strictEqual(sectionHeaderText(remote), 'Active remote sessions - 3');
});

test('в заголовке секции только подпись и счёт — даты нет ни в каком виде', () => {
  // Свёрнутая история носила хвост `· last Aug 12`. Обещал он больше, чем
  // стоил: в истории сотни строк за все времена, и дата самой свежей не
  // отвечает ни на один вопрос, с которым в неё приходят. Сторож смотрит на
  // свёрнутую секцию, у которой поле `lastAt` ещё и передано, — так ловится
  // и возврат подписи, и остаток старого поля.
  const past = { key: 'past', label: 'History', count: 1, lastAt: AUG_12, collapsed: true };
  assert.strictEqual(sectionHeaderText(past), 'History - 1');
  assert.strictEqual(sectionHeaderText({ ...past, collapsed: false }), 'History - 1');
});

test('умолчание свёрнутости зависит от раскладки', () => {
  // В узком списке история оттесняет вниз то, что работает сейчас, а проекты и
  // снимки — справочники, за которыми приходят намеренно. В широком у каждой
  // своя колонка, и оттеснять там некого.
  const narrow = buildSections(base({ layout: 'narrow' }));
  assert.deepStrictEqual(
    Object.fromEntries(narrow.map(s => [s.key, s.collapsed])),
    { live: false, past: true, projects: true, snapshots: true },
  );
  const wide = buildSections(base({ layout: 'wide' }));
  assert.ok(wide.every(s => s.collapsed === false));
});

test('карта человека перекрывает умолчание, отсутствие ключа — нет', () => {
  // Отсутствие ключа значит «как по умолчанию», а не «развёрнута»: так
  // умолчание остаётся в коде и его можно менять, не переписывая людям ui.json.
  const sections = buildSections(base({
    layout: 'narrow', collapsed: { past: false, live: true },
  }));
  const byKey = Object.fromEntries(sections.map(s => [s.key, s.collapsed]));
  assert.strictEqual(byKey.past, false);
  assert.strictEqual(byKey.live, true);
  assert.strictEqual(byKey.projects, true);
});

test('префикс оставляет одну секцию и разворачивает её', () => {
  // Иначе `/h` при свёрнутой по умолчанию истории показал бы один заголовок,
  // то есть ровно ничего.
  const history = buildSections(base({
    layout: 'narrow', mode: 'history', collapsed: { past: true },
  }));
  assert.deepStrictEqual(history.map(s => s.key), ['past']);
  assert.strictEqual(history[0].collapsed, false);

  const local = buildSections(base({ groups: REMOTE_GROUPS, layout: 'narrow', mode: 'local' }));
  assert.deepStrictEqual(local.map(s => s.key), ['live']);

  const remote = buildSections(base({ groups: REMOTE_GROUPS, layout: 'narrow', mode: 'remote' }));
  assert.deepStrictEqual(remote.map(s => s.key), ['remote']);

  const projects = buildSections(base({ layout: 'narrow', mode: 'projects' }));
  assert.deepStrictEqual(projects.map(s => s.key), ['projects']);
});

test('в режиме remote своя живая группа не показывается, и наоборот', () => {
  const remote = buildSections(base({ groups: GROUPS, layout: 'narrow', mode: 'remote' }));
  // В GROUPS чужих машин нет вовсе — секций не будет ни одной, и страница
  // скажет об этом подписью, а не подменит список.
  assert.deepStrictEqual(remote, []);
});

// Три секции подряд в одном плоском массиве: 0-1 в первой, 2-3-4 во второй,
// 5 в третьей. Ровно так строки и лежат в rows у страницы.
const ROWS = [
  { block: 0 }, { block: 0 },
  { block: 1 }, { block: 1 }, { block: 1 },
  { block: 2 },
];

test('стрелки вверх-вниз ходят внутри секции', () => {
  assert.strictEqual(moveInBlocks(ROWS, 2, 1), 3);
  assert.strictEqual(moveInBlocks(ROWS, 3, -1), 2);
});

test('вниз в конце секции упирается, а не заворачивается', () => {
  // Круг по одной колонке из шести читался бы как «список кончился и начался
  // заново», а конец секции в широком режиме виден глазом.
  assert.strictEqual(moveInBlocks(ROWS, 4, 1), 4);
  assert.strictEqual(moveInBlocks(ROWS, 2, -1), 2);
});

test('вправо переводит в соседнюю секцию на ту же позицию', () => {
  assert.strictEqual(moveBetweenBlocks(ROWS, 1, 1), 3);
  assert.strictEqual(moveBetweenBlocks(ROWS, 3, -1), 1);
});

test('в коротком соседе выбирается последняя строка', () => {
  assert.strictEqual(moveBetweenBlocks(ROWS, 4, 1), 5);
});

test('за крайней секцией стоять некуда — выбор не двигается', () => {
  assert.strictEqual(moveBetweenBlocks(ROWS, 5, 1), 5);
  assert.strictEqual(moveBetweenBlocks(ROWS, 0, -1), 0);
});

test('пустой список никуда не ведёт', () => {
  assert.strictEqual(moveInBlocks([], 0, 1), 0);
  assert.strictEqual(moveBetweenBlocks([], 0, 1), 0);
});

test('непустой запрос разворачивает секции, и память о свёрнутости не спорит', () => {
  // Свёрнутая под запросом секция показывает вместо найденного одну строку с
  // его счётом — а искали не счёт. Отсюда правило сильнее памяти: `past`
  // свёрнут и по умолчанию, и рукой человека, а под запросом всё равно раскрыт.
  const found = buildSections(base({
    layout: 'narrow', query: 'old', collapsed: { past: true },
  }));
  const past = found.find(s => s.key === 'past');
  assert.ok(past, found.map(s => s.key));
  assert.strictEqual(past.collapsed, false);
  assert.deepStrictEqual(past.rows.map(r => r.id), ['old']);

  // Пустой запрос — и память снова главная.
  const idle = buildSections(base({ layout: 'narrow', collapsed: { past: true } }));
  assert.strictEqual(idle.find(s => s.key === 'past').collapsed, true);
});

test('сворачивать можно только там, где свёрнутость не назначена сверху', () => {
  // Под запросом и под префиксом она назначена, и Enter на заголовке не дал бы
  // ничего видимого: `collapsed: true` тут же затёрлось бы обратно. Молчащий
  // переключатель хуже отсутствующего, поэтому там заголовок — подпись.
  assert.ok(buildSections(base({ layout: 'narrow' })).every(s => s.foldable === true));
  assert.ok(buildSections(base({ layout: 'wide' })).every(s => s.foldable === true));
  assert.ok(buildSections(base({ layout: 'narrow', query: 'old' }))
    .every(s => s.foldable === false));
  assert.ok(buildSections(base({ layout: 'narrow', mode: 'projects' }))
    .every(s => s.foldable === false));
  // Пробелы запросом не считаются: строка из одних пробелов ничего не отбирает.
  assert.ok(buildSections(base({ layout: 'narrow', query: '   ' }))
    .every(s => s.foldable === true));
});

// Порядок секций, назначенный человеком. Приезжает половинкой `order` из
// ui.json — своей у каждой раскладки, — и накладывается поверх умолчания,
// которое задаёт код: в узком списке это порядок сборки, в широком — колонка
// по смыслу секции.

test('узкий список идёт в назначенном порядке', () => {
  const sections = buildSections(base({
    layout: 'narrow', order: ['snapshots', 'past', 'live'],
  }));
  assert.deepStrictEqual(sections.map(s => s.key),
    ['snapshots', 'past', 'live', 'projects']);
});

test('секция, которой нет в назначенном порядке, встаёт в конец', () => {
  // Правило то же, что у normalizeCollapsed: чего нет — то по умолчанию, а
  // умолчание для порядка — конец списка. Иначе новый вид секции пришлось бы
  // дописывать людям в ui.json.
  const sections = buildSections(base({ layout: 'narrow', order: ['projects'] }));
  assert.deepStrictEqual(sections.map(s => s.key),
    ['projects', 'live', 'past', 'snapshots']);
});

test('незнакомый ключ в порядке ничего не ломает', () => {
  // `remote:<host>` приходят и уходят вместе с машинами: лёг трекер — ключ в
  // файле остался, а секции нет.
  const sections = buildSections(base({
    layout: 'narrow', order: ['remote:ушедшая-машина', 'past', 'live'],
  }));
  assert.deepStrictEqual(sections.map(s => s.key), ['past', 'live', 'projects', 'snapshots']);
});

test('в широком режиме порядок называет и колонку, и место в ней', () => {
  // Колонку задаёт смысл секции — но только пока человек не сказал иначе.
  const sections = buildSections(base({
    layout: 'wide',
    order: [['past'], ['live'], ['snapshots', 'projects']],
  }));
  assert.deepStrictEqual(sections.map(s => s.key),
    ['past', 'live', 'snapshots', 'projects']);
  assert.deepStrictEqual(sections.map(s => s.column), [1, 2, 3, 3]);
});

test('невыбранная секция остаётся в своей колонке по смыслу', () => {
  // Человек перетащил одну — остальные обязаны остаться там, где были, а не
  // съехать в первую колонку.
  const sections = buildSections(base({ layout: 'wide', order: [['snapshots'], [], []] }));
  const byKey = Object.fromEntries(sections.map(s => [s.key, s.column]));
  assert.strictEqual(byKey.snapshots, 1, 'перетащенная — в названной колонке');
  assert.strictEqual(byKey.live, 1, 'живые сессии остались в своей первой');
  assert.strictEqual(byKey.projects, 2, 'проекты остались во второй');
  assert.strictEqual(byKey.past, 3, 'история осталась в третьей');
  // И внутри первой колонки перетащенная стоит выше: её место названо, а
  // место живых сессий — нет, значит они в конец.
  assert.deepStrictEqual(
    sections.filter(s => s.column === 1).map(s => s.key), ['snapshots', 'live']);
});

test('порядок чтения и порядок секций — одно и то же', () => {
  // По этому порядку ходят ←/→ (moveBetweenBlocks). Разъедься он с видимым —
  // стрелка уводила бы не туда, куда смотрит глаз, и поймать это тестом на
  // одну функцию нельзя: врут они согласованно. Поэтому сверяется здесь:
  // список секций обязан идти колонка за колонкой, сверху вниз внутри колонки.
  const sections = buildSections(base({
    layout: 'wide', order: [['past', 'snapshots'], ['live'], ['projects']],
  }));
  const columns = sections.map(s => s.column);
  assert.deepStrictEqual(columns, [...columns].sort((a, b) => a - b),
    'секции идут не колонка за колонкой');
  assert.deepStrictEqual(sections.map(s => s.key),
    ['past', 'snapshots', 'live', 'projects']);
});

test('порядок применяется и под запросом, хотя перетаскивать там нельзя', () => {
  // Перетаскивание живёт только там, где набор секций постоянный (foldable),
  // но применять уже назначенный порядок надо всегда: иначе секции прыгали бы
  // местами на первую же набранную букву.
  // Запрос совпадает со всеми строками: под `a` история выпадала, и
  // порядок с ней сравнивать было не с чем.
  const sections = buildSections(base({
    layout: 'narrow', query: 'user', order: ['past', 'live'],
  }));
  const keys = sections.map(s => s.key);
  assert.ok(keys.indexOf('past') < keys.indexOf('live'), keys.join(' '));
  assert.strictEqual(sections.every(s => s.foldable === false), true,
    'под запросом секции не сворачиваются и не перетаскиваются');
});

test('мусор вместо порядка не роняет список', () => {
  for (const order of [null, 'нет', 42, [], [[], [], []]]) {
    const narrow = buildSections(base({ layout: 'narrow', order }));
    assert.ok(narrow.length, JSON.stringify(order));
    const wide = buildSections(base({ layout: 'wide', order }));
    assert.ok(wide.length, JSON.stringify(order));
  }
});

// Свёрнутая секция в широком режиме опускается в низ своей колонки.
//
// Свёрнутая секция — это одна строка заголовка, а доля колонки ей достаётся
// такая же, как развёрнутому соседу: измерено, свёрнутая история занимала 260
// пикселей из 417 при содержимом в 25, и в WebKit то же самое — 347 из 504.
// Полколонки пустоты, а рядом сосед, которому не хватило.
//
// Опускание сделано сортировкой здесь, а не CSS-трюком в раскладке: по этому
// же списку считается `rows` и порядок блоков, по которому ходят `←/→`.
// Подвинь мы блок одним оформлением — стрелка уводила бы не туда, куда
// смотрит глаз, и это ровно та поломка, от которой бережёт правило про
// порядок чтения.

test('свёрнутая секция опускается в низ своей колонки', () => {
  const sections = buildSections(base({ layout: 'wide', collapsed: { past: true } }));
  const third = sections.filter(s => s.column === 3).map(s => s.key);
  // Умолчание колонки — история сверху, снимки под ней. Свёрнутая история
  // уходит вниз, снимкам достаётся вся высота.
  assert.deepStrictEqual(third, ['snapshots', 'past']);
});

test('развёрнутые секции колонки сохраняют свой порядок', () => {
  // Опускание трогает только свёрнутые: остальные стоят там, где стояли.
  const sections = buildSections(base({
    layout: 'wide', groups: REMOTE_GROUPS, collapsed: { projects: true },
  }));
  const second = sections.filter(s => s.column === 2).map(s => s.key);
  assert.deepStrictEqual(second, ['remote', 'projects']);
});

test('две свёрнутые секции ложатся вниз в своём прежнем порядке', () => {
  const sections = buildSections(base({
    layout: 'wide', collapsed: { past: true, snapshots: true },
  }));
  const third = sections.filter(s => s.column === 3).map(s => s.key);
  // Обе свёрнуты — двигать друг относительно друга их незачем.
  assert.deepStrictEqual(third, ['past', 'snapshots']);
});

test('опускание сильнее назначенного порядка, но только внутри колонки', () => {
  // Человек перетащил историю наверх третьей колонки, потом свернул её.
  // Свёрнутая она всё равно уходит вниз: полоска-заголовок наверху колонки
  // отнимала бы высоту у того, ради чего колонку и открыли. Колонку при этом
  // назначенный порядок задаёт по-прежнему.
  const sections = buildSections(base({
    layout: 'wide',
    order: [[], [], ['past', 'snapshots']],
    collapsed: { past: true },
  }));
  const third = sections.filter(s => s.column === 3).map(s => s.key);
  assert.deepStrictEqual(third, ['snapshots', 'past']);
});

test('порядок чтения остаётся порядком чтения и после опускания', () => {
  // По нему ходят ←/→, и разъедься он с видимым — стрелка уводила бы не туда.
  const sections = buildSections(base({
    layout: 'wide', groups: REMOTE_GROUPS, collapsed: { past: true, projects: true },
  }));
  const columns = sections.map(s => s.column);
  assert.deepStrictEqual(columns, [...columns].sort((a, b) => a - b),
    'секции идут не колонка за колонкой');
});

test('в узком списке свёрнутая секция никуда не уезжает', () => {
  // Там секции идут одним потоком, «низа колонки» не существует, а свёрнутая
  // секция и так занимает ровно строку заголовка. Уехавшая вниз история
  // выглядела бы самовольной перестановкой списка.
  // Проекты и снимки развёрнуты явно: в узком списке они свёрнуты по
  // умолчанию вместе с историей, и опускание свёрнутых порядка бы не тронуло.
  const sections = buildSections(base({
    layout: 'narrow', collapsed: { past: true, projects: false, snapshots: false },
  }));
  assert.deepStrictEqual(sections.map(s => s.key), ['live', 'past', 'projects', 'snapshots']);
});

// Спрятанные панели: третья ось поверх колонки и свёрнутости. Ставится только
// из окна настроек — случайной клавишей панель не убрать.

test('спрятанная панель не попадает в список вовсе', () => {
  const sections = buildSections(base({ layout: 'wide', hidden: { past: true } }));
  assert.ok(!sections.some(s => s.key === 'past'), sections.map(s => s.key).join(' '));
  // Остальные на месте: прячется названная, а не всё подряд.
  assert.ok(sections.some(s => s.key === 'live'));
});

test('прятанье переживает непустой запрос', () => {
  // Свернуть значит «покажи одной строкой», спрятать — «убери». Запрос
  // разворачивает свёрнутое, но отменять просьбу убрать ему не за чем.
  // Запрос находит строку истории: иначе она пропала бы и без прятанья.
  const sections = buildSections(base({ layout: 'wide', query: 'old', hidden: { past: true } }));
  assert.ok(!sections.some(s => s.key === 'past'), sections.map(s => s.key).join(' '));
});

test('префикс сильнее прятанья — он спрашивает про панель поимённо', () => {
  // `/h` при спрятанной истории иначе показал бы пустой экран, а это то же
  // самое, что молчащий Enter.
  const sections = buildSections(base({
    layout: 'wide', mode: 'history', hidden: { past: true },
  }));
  assert.deepStrictEqual(sections.map(s => s.key), ['past']);
});

test('прятанье работает и в узком списке', () => {
  const sections = buildSections(base({ layout: 'narrow', hidden: { projects: true } }));
  assert.ok(!sections.some(s => s.key === 'projects'), sections.map(s => s.key).join(' '));
});

// ── своя живая панель показывается всегда ───────────────────────────────────
//
// Это главная панель, и в широкой раскладке ей отдана первая колонка. Пустая
// колонка не рисуется, и на машине без своих живых сессий она исчезала целиком:
// три назначенных колонки давали на экране две, и выглядело это потерянной
// настройкой, а не отсутствием сессий. Поймано на маке.

const NO_GROUPS = { groups: [], projects: [], snapshots: [] };

test('панель своих сессий есть и когда своих сессий нет', () => {
  for (const layout of ['wide', 'narrow']) {
    const sections = buildSections(base({ ...NO_GROUPS, layout }));
    const live = sections.find(s => s.key === 'live');
    assert.ok(live, `${layout}: панели нет — колонка исчезнет`);
    assert.strictEqual(live.count, 0);
  }
});

test('пустая панель стоит в первой колонке и первой в списке', () => {
  // Колонка нужна затем, ради чего всё и делалось: непустая первая колонка и
  // есть то, что рисуется. Место — то же, где панель стоит с сессиями.
  const sections = buildSections(base({ ...NO_GROUPS, layout: 'wide' }));
  assert.strictEqual(sections[0].key, 'live');
  assert.strictEqual(sections[0].column, 1);
});

test('пустая панель называется по тому же правилу, что и полная', () => {
  // Без чужих машин — «Active sessions», с ними — «Active local sessions».
  // Разойдись эти имена, панель называлась бы по-разному в зависимости от
  // того, пуста она или нет.
  const alone = buildSections(base({ ...NO_GROUPS, layout: 'wide' }));
  assert.strictEqual(alone[0].label, 'Active sessions');
  const withRemote = buildSections(base({
    ...NO_GROUPS, layout: 'wide',
    groups: [{ key: 'remote:alpha-host', label: 'Active on alpha-host', remote: true, host: 'alpha-host', sessions: [session('x')] }],
  }));
  assert.strictEqual(withRemote.find(s => s.key === 'live').label, 'Active local sessions');
});

test('пустая панель говорит о пустоте подписью, а не строкой', () => {
  // У `block-subhead` нет ни `data-index`, ни класса `row`: ни стрелки, ни
  // клик её не видят, и Enter на ней невозможен. Иначе выбор вставал бы на
  // строку, которую нечем открыть.
  const live = buildSections(base({ ...NO_GROUPS, layout: 'wide' }))[0];
  assert.deepStrictEqual(live.rows.map(r => r.kind), ['block-subhead']);
  assert.strictEqual(live.rows[0].label, 'No local sessions.');
  // И в счёт она не входит: счёт про сессии, а не про строки разметки.
  assert.strictEqual(live.count, 0);
});

test('своей панели не заводится второй, когда сессии есть', () => {
  const sections = buildSections(base({ layout: 'wide' }));
  assert.strictEqual(sections.filter(s => s.key === 'live').length, 1);
  assert.ok(sections.find(s => s.key === 'live').count > 0);
});

test('под запросом пустая панель исчезает, как и все остальные', () => {
  // Секция без совпадений уходит у всех одинаково, и пустой блок посреди
  // найденного был бы шумом.
  const sections = buildSections(base({ ...NO_GROUPS, layout: 'wide', query: 'ничего-такого' }));
  assert.ok(!sections.some(s => s.key === 'live'), sections.map(s => s.key).join(' '));
});

test('под префиксом `/l` пустая панель не заводится', () => {
  // Про пустоту там прямо говорит подпись «No sessions on this machine.», и
  // заголовок с нулём рядом с ней — второй раз одно и то же.
  const sections = buildSections(base({ ...NO_GROUPS, layout: 'wide', mode: 'local' }));
  assert.deepStrictEqual(sections, []);
});

test('спрятанная панель остаётся спрятанной и пустой', () => {
  // «Убери» сказано намеренно, и всегда-показ это не перебивает.
  const sections = buildSections(base({ ...NO_GROUPS, layout: 'wide', hidden: { live: true } }));
  assert.ok(!sections.some(s => s.key === 'live'), sections.map(s => s.key).join(' '));
});

test('мусор вместо карты спрятанных ничего не прячет', () => {
  for (const hidden of [null, 'нет', 42, { past: 'да' }]) {
    const sections = buildSections(base({ layout: 'wide', hidden }));
    assert.ok(sections.some(s => s.key === 'past'), JSON.stringify(hidden));
  }
});

test('сброс выбора встаёт на первую строку своей панели', () => {
  // Панель помнится ключом секции, а не номером: номер съезжает, стоит
  // соседней панели опустеть, и выбор уехал бы в чужую.
  const HEADERS = new Set(['section', 'snapshot-day']);
  const rows = [
    { kind: 'section', panel: 'live' },
    { kind: 'session', panel: 'live' },
    { kind: 'section', panel: 'projects' },
    { kind: 'project', panel: 'projects' },
    { kind: 'project', panel: 'projects' },
  ];
  assert.strictEqual(PickerSections.firstRowInPanel(rows, 'projects', HEADERS), 3);
  assert.strictEqual(PickerSections.firstRowInPanel(rows, 'live', HEADERS), 1);
});

test('панель без совпадений отдаёт выбор первой строке списка', () => {
  // Запрос может не оставить в прежней панели ни строки — тогда работает
  // прежнее умолчание, и заголовок оно по-прежнему пропускает.
  const HEADERS = new Set(['section', 'snapshot-day']);
  const rows = [
    { kind: 'section', panel: 'live' },
    { kind: 'session', panel: 'live' },
  ];
  assert.strictEqual(PickerSections.firstRowInPanel(rows, 'snapshots', HEADERS), 1);
  // Пустая память — то же умолчание: так ведёт себя свежепоказанное окно.
  assert.strictEqual(PickerSections.firstRowInPanel(rows, '', HEADERS), 1);
  // Список из одних заголовков не оставляет выбора вовсе.
  assert.strictEqual(PickerSections.firstRowInPanel([{ kind: 'section', panel: 'live' }], 'live', HEADERS), 0);
});

test('при 2/3 колонки 1 и 3 без второй делят ширину 2:1', () => {
  assert.deepStrictEqual(PickerSections.wideColumnGrow([1, 3], 'twoThirds'), [2, 1]);
});

test('поровну — колонки 1 и 3 тоже поровну', () => {
  assert.deepStrictEqual(PickerSections.wideColumnGrow([1, 3], 'equal'), [1, 1]);
  assert.deepStrictEqual(PickerSections.wideColumnGrow([1, 3], undefined), [1, 1]);
});

test('при 2/3 три колонки поровну — у третьей та же треть', () => {
  assert.deepStrictEqual(PickerSections.wideColumnGrow([1, 2, 3], 'twoThirds'), [1, 1, 1]);
});

test('при 2/3 одна колонка (/p, /s, запрос без своих) — во весь экран', () => {
  assert.deepStrictEqual(PickerSections.wideColumnGrow([3], 'twoThirds'), [1]);
  assert.deepStrictEqual(PickerSections.wideColumnGrow([1], 'twoThirds'), [1]);
});

test('при 2/3 другие пары колонок поровну', () => {
  // 2/3 сказано только про набор {1, 3}.
  for (const pair of [[1, 2], [2, 3], [1, 4], [3, 5]]) {
    assert.deepStrictEqual(PickerSections.wideColumnGrow(pair, 'twoThirds'), [1, 1], String(pair));
  }
});

test('пустой набор колонок — пустой ответ', () => {
  assert.deepStrictEqual(PickerSections.wideColumnGrow([], 'twoThirds'), []);
});

test('страница знает правило grow-2 и читает долю ширины из ui.json дважды', () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'sessions.html'), 'utf8');
  assert.match(html, /#list\.blocks \.block-col\.grow-2\s*\{[^}]*flex-grow:\s*2/,
    'в <style> нет правила для grow-2 — класс ничего не меняет');
  // Загрузка и `ui-changed` читают ui.json одной loadUi: забудь вызов во
  // второй — и переключатель из настроек доходил бы только после перезапуска.
  assert.match(html, /wideSplit = ui\.wideSplit;/);
  assert.strictEqual((html.match(/await loadUi\(\);/g) || []).length, 2);
});

// ── живые без окна при «only windowed» ─────────────────────────────────────

const NOWINDOW_GROUP = {
  key: 'nowindow', label: 'Live without window', remote: false, host: '',
  sessions: [session('orphan', { agent: { state: 'question' } })],
};

test('живые без окна — своя секция в первой колонке, под своими живыми', () => {
  // Это живые сессии, а не справочник: место им рядом с работающими, а не в
  // колонке истории.
  const sections = buildSections(base({ groups: [GROUPS[0], NOWINDOW_GROUP, GROUPS[1]], layout: 'wide' }));
  const keys = sections.map(s => s.key);
  assert.strictEqual(keys.indexOf('nowindow'), keys.indexOf('live') + 1, keys.join(' '));
  const section = sections.find(s => s.key === 'nowindow');
  assert.strictEqual(section.column, 1);
  assert.strictEqual(section.count, 1);
  // Строки — обычные строки сессий: Enter, ^K и глиф агента у них свои.
  assert.deepStrictEqual(section.rows.map(r => r.id), ['orphan']);
});

test('живые без окна не свёрнуты по умолчанию ни в одной раскладке', () => {
  // Секция и заведена затем, чтобы сессию, ждущую ответа, было видно; свёрнутая
  // по умолчанию, она показала бы ровно тот счётчик, от которого отказались.
  for (const layout of ['narrow', 'wide']) {
    const sections = buildSections(base({ groups: [GROUPS[0], NOWINDOW_GROUP], layout }));
    assert.strictEqual(sections.find(s => s.key === 'nowindow').collapsed, false, layout);
  }
});

test('пустая своя панель при живых без окна не говорит «сессий нет»', () => {
  // Сессии есть, нет окон: «No local sessions.» над секцией с ними было бы
  // неправдой.
  const live = buildSections(base({ ...NO_GROUPS, groups: [NOWINDOW_GROUP], layout: 'narrow' }))
    .find(s => s.key === 'live');
  assert.strictEqual(live.rows[0].label, 'No local sessions with a window.');
  assert.strictEqual(live.count, 0);
});

test('живые без окна идут за своими живыми и поверх записанного порядка', () => {
  // Секция появляется редко, и в `order` из ui.json её почти никогда нет. По
  // общему правилу неназванная уезжает в конец узкого списка — под историю,
  // проекты и снимки, — и сессия, ждущая ответа, пропадала бы с глаз снова.
  const groups = [GROUPS[0], NOWINDOW_GROUP, GROUPS[1]];
  const narrow = buildSections(base({
    groups, layout: 'narrow',
    order: ['projects', 'live', 'remote', 'past', 'zellij', 'snapshots'],
  })).map(s => s.key);
  assert.deepStrictEqual(narrow.slice(0, 3), ['projects', 'live', 'nowindow'], narrow.join(' '));
  // Названная в файле — стоит, где назвали.
  const named = buildSections(base({
    groups, layout: 'narrow', order: ['nowindow', 'past', 'live'],
  })).map(s => s.key);
  assert.deepStrictEqual(named.slice(0, 3), ['nowindow', 'past', 'live'], named.join(' '));
});

test('в широкой живые без окна идут за своими живыми и в их колонку', () => {
  // Своих живых перенесли в третью колонку — секция без окна едет за ними, а
  // не остаётся одна в первой.
  const groups = [GROUPS[0], NOWINDOW_GROUP, GROUPS[1]];
  const sections = buildSections(base({
    groups, layout: 'wide', order: [['projects'], [], ['live', 'past']],
  }));
  const byKey = Object.fromEntries(sections.map(s => [s.key, s.column]));
  assert.strictEqual(byKey.nowindow, 3);
  const third = sections.filter(s => s.column === 3).map(s => s.key);
  assert.deepStrictEqual(third.slice(0, 2), ['live', 'nowindow'], third.join(' '));
  // Названная в другой колонке остаётся там.
  const moved = buildSections(base({
    groups, layout: 'wide', order: [['nowindow'], [], ['live']],
  }));
  assert.strictEqual(moved.find(s => s.key === 'nowindow').column, 1);
});

test('режим промпта оставляет в секции ровно целевой проект', () => {
  // `/p <проект> <промпт>`: хвост-промпт фильтром не служит — по нему не
  // нашлось бы ничего, а Enter жмут по строке целевого проекта.
  const projects = [
    { kind: 'project', id: '/p/ccfzf', cwd: '/p/ccfzf', label: 'ccfzf' },
    { kind: 'project', id: '/p/ccfzf-picker', cwd: '/p/ccfzf-picker', label: 'ccfzf-picker' },
  ];
  const [section] = buildSections(base({ mode: 'projects', projects, query: 'ccfzf fix the bug' }));
  assert.deepStrictEqual(section.rows.map(r => r.cwd), ['/p/ccfzf']);
  // Неоднозначный кусок — прежний фильтр всем хвостом.
  assert.deepStrictEqual(
    buildSections(base({ mode: 'projects', projects, query: 'cc fix' })).map(s => s.kind),
    [],
  );
});

// ── Блок типов на месте live ───────────────────────────────────────────────

const TYPE_GROUPS = [
  { key: 'type:work', label: 'work', typeBlock: true, remote: false,
    sessions: [session('w1'), session('w2', { windowHost: 'host-b' })] },
  { key: 'type:home', label: 'home', typeBlock: true, remote: false, sessions: [session('h1')] },
  { key: 'type:untyped', label: 'untyped', typeBlock: true, remote: false,
    sessions: [session('u1', { windowHost: 'host-b' })] },
  { key: 'nowindow', label: 'Live without window', remote: false, sessions: [session('n1')] },
  { key: 'past', label: 'History', past: true, sessions: [session('old', { live: false, lastActivity: AUG_12 })] },
];

function typed(extra) {
  return base({ groups: TYPE_GROUPS, ...extra });
}

test('без типовых групп buildSessions ровно прежний (сторож выключенной галки)', () => {
  const keys = (o) => buildSections(o).map(s => [s.key, s.column]);
  assert.deepStrictEqual(keys(base()), [['live', 1], ['projects', 2], ['past', 3], ['snapshots', 3]]);
  assert.deepStrictEqual(keys(base({ layout: 'narrow' })).map(([k]) => k), ['live', 'past', 'projects', 'snapshots']);
});

test('типовые секции — в колонке live, пустой панели Active sessions при них нет', () => {
  const got = buildSections(typed()).map(s => [s.key, s.column]);
  assert.deepStrictEqual(got, [['type:work', 1], ['type:home', 1], ['type:untyped', 1], ['nowindow', 1],
    ['projects', 2], ['past', 3], ['snapshots', 3]]);
});

test('узкая: order [past, live, projects] ставит весь блок на место live, nowindow за последней типовой', () => {
  const got = buildSections(typed({ layout: 'narrow', order: ['past', 'live', 'projects'] })).map(s => s.key);
  assert.deepStrictEqual(got, ['past', 'type:work', 'type:home', 'type:untyped', 'nowindow', 'projects', 'snapshots']);
});

test('широкая: order кладёт live во вторую колонку — туда уезжает весь блок', () => {
  const got = buildSections(typed({ order: [['past'], ['projects', 'live']] })).map(s => [s.key, s.column]);
  assert.deepStrictEqual(got, [['past', 1], ['projects', 2], ['type:work', 2], ['type:home', 2], ['type:untyped', 2],
    ['nowindow', 2], ['snapshots', 3]]);
});

test('/l — свои сессии по типу, /r — чужие по типу', () => {
  const local = buildSections(typed({ mode: 'local' }));
  assert.deepStrictEqual(local.map(s => [s.key, s.rows.map(r => r.id)]), [['type:work', ['w1']], ['type:home', ['h1']]]);
  const remote = buildSections(typed({ mode: 'remote' }));
  assert.deepStrictEqual(remote.map(s => [s.key, s.rows.map(r => r.id)]), [['type:work', ['w2']], ['type:untyped', ['u1']]]);
});

test('свёрнутость типовой секции — по её ключу type:<имя>', () => {
  const got = buildSections(typed({ collapsed: { 'type:home': true } }));
  assert.strictEqual(got.find(s => s.key === 'type:home').collapsed, true);
  assert.strictEqual(got.find(s => s.key === 'type:work').collapsed, false);
});

test('спрятанная live прячет весь блок типов', () => {
  const got = buildSections(typed({ hidden: { live: true } })).map(s => s.key);
  assert.ok(!got.some(k => k.startsWith('type:')), got.join());
});

test('перетаскивание типовой секции пишет ключ live и двигает весь блок', () => {
  const { moveBlockKey, orderKeyOf } = PickerSections;
  assert.strictEqual(orderKeyOf('type:work'), 'live');
  assert.strictEqual(orderKeyOf('past'), 'past');
  const headers = ['type:work', 'type:home', 'type:untyped', 'nowindow', 'past', 'projects'];
  // home тащат под past: блок встаёт целиком между past и projects.
  assert.deepStrictEqual(moveBlockKey(headers, 'type:home', 5), ['nowindow', 'past', 'live', 'projects']);
  // Без типовых ключей — то же, что прежний moveKey.
  assert.deepStrictEqual(moveBlockKey(['live', 'past', 'projects'], 'projects', 0), ['projects', 'live', 'past']);
  assert.deepStrictEqual(moveBlockKey(['live', 'past', 'projects'], 'live', 3), ['past', 'projects', 'live']);
  // Секция из другой колонки (ключа в списке нет) — просто вставка.
  assert.deepStrictEqual(moveBlockKey(['past'], 'type:work', 0), ['live', 'past']);
});

// ── Строка «N sessions waiting» ─────────────────────────────────────────────

const keysOf = o => buildSections(base(o)).map(s => s.key);

test('строка ждущих — первой, без строк, заголовка и сворачивания', () => {
  for (const layout of ['narrow', 'wide']) {
    // Свёрнутость из ui.json её не берёт: сворачивать в одной строке нечего.
    const [first] = buildSections(base({ layout, waitingCount: 3, collapsed: { waiting: true } }));
    assert.strictEqual(first.key, 'waiting', layout);
    assert.strictEqual(first.kind, 'waiting');
    assert.strictEqual(first.count, 3);
    assert.deepStrictEqual(first.rows, []);
    assert.strictEqual(first.foldable, false);
    assert.strictEqual(first.collapsed, false);
    assert.strictEqual(first.column, layout === 'wide' ? 1 : undefined);
  }
});

test('ждущих ноль — строки нет', () => {
  assert.ok(!keysOf({ waitingCount: 0 }).includes('waiting'));
  assert.ok(!keysOf({}).includes('waiting'));
});

test('под префиксом и под запросом строки ждущих нет: это панель списка сессий', () => {
  for (const mode of ['history', 'projects', 'local', 'remote', 'snapshots']) {
    assert.ok(!keysOf({ waitingCount: 3, mode }).includes('waiting'), mode);
  }
  assert.ok(!keysOf({ waitingCount: 3, query: 'user' }).includes('waiting'), 'под запросом');
});

test('панель waiting прячется, как остальные', () => {
  assert.ok(!keysOf({ waitingCount: 3, hidden: { waiting: true } }).includes('waiting'));
});

test('порядок из ui.json, не знающий про waiting, оставляет её сверху', () => {
  // Перетаскивали до появления панели: по общему правилу неназванная уехала
  // бы под историю и проекты.
  assert.deepStrictEqual(keysOf({ waitingCount: 1, layout: 'narrow', order: ['past', 'live'] }),
    ['waiting', 'past', 'live', 'projects', 'snapshots']);
  const wide = buildSections(base({ waitingCount: 1, order: [['past', 'live'], [], []] }));
  assert.deepStrictEqual(wide.filter(s => s.column === 1).map(s => s.key), ['waiting', 'past', 'live']);
});

test('назначенное место waiting уважается', () => {
  assert.deepStrictEqual(keysOf({ waitingCount: 1, layout: 'narrow', order: ['live', 'waiting'] }).slice(0, 2),
    ['live', 'waiting']);
  const wide = buildSections(base({ waitingCount: 1, order: [['live'], ['projects', 'waiting'], []] }));
  assert.deepStrictEqual(wide.filter(s => s.column === 2).map(s => s.key), ['projects', 'waiting']);
});

// ── Snoozed подсписок и секция ──────────────────────────────────────────────

test('live с group.snoozed добавляет свёрнутый по умолчанию заголовок sublist-group и не меняет count', () => {
  const groups = [{
    key: 'live',
    label: 'Active sessions',
    sessions: [session('a')],
    snoozed: [session('sn1', { label: 'alpha' }), session('sn2', { label: 'beta' })],
    remote: false,
  }];
  const [live] = buildSections(base({ groups, projects: [], snapshots: [], hidden: { snapshots: true } }));
  assert.strictEqual(live.count, 1);
  assert.deepStrictEqual(
    live.rows.map(r => (r.kind === 'sublist-group' ? [r.kind, r.count, r.collapsed] : r.id)),
    ['a', ['sublist-group', 2, true]],
  );

  // Развёрнутый snoozed показывает строки под заголовком.
  const [expanded] = buildSections(base({
    groups, projects: [], snapshots: [], hidden: { snapshots: true }, sublistCollapsed: { snoozed: false },
  }));
  assert.deepStrictEqual(
    expanded.rows.map(r => (r.kind === 'sublist-group' ? [r.kind, r.count, r.collapsed] : r.id)),
    ['a', ['sublist-group', 2, false], 'sn1', 'sn2'],
  );
});

test('непустой поиск фильтрует group.snoozed и разворачивает его автоматически', () => {
  const groups = [{
    key: 'live',
    label: 'Active sessions',
    sessions: [session('other', { label: 'other' })],
    snoozed: [session('sn1', { label: 'billing-fix' }), session('sn2', { label: 'docs' })],
    remote: false,
  }];
  const [live] = buildSections(base({
    groups, projects: [], snapshots: [], query: 'billing', sublistCollapsed: { snoozed: true },
  }));
  assert.strictEqual(live.key, 'live');
  assert.strictEqual(live.count, 0);
  assert.deepStrictEqual(
    live.rows.map(r => (r.kind === 'sublist-group' ? [r.kind, r.count, r.collapsed, r.foldable] : r.id)),
    [['sublist-group', 1, false, false], 'sn1'],
  );
});

test('секция snoozed в groupByProjectType: orderKeyOf = live, свёрнута по умолчанию в обеих раскладках, typeDrop её не трогает', () => {
  const groups = [
    { key: 'type:work', label: 'work', sessions: [session('a')], typeBlock: true, remote: false },
    { key: 'snoozed', label: 'Snoozed', sessions: [session('sn')], typeBlock: true, remote: false },
  ];
  for (const layout of ['narrow', 'wide']) {
    const sections = buildSections(base({ groups, layout, projects: [], hidden: { snapshots: true } }));
    const sn = sections.find(s => s.key === 'snoozed');
    assert.ok(sn, layout);
    assert.strictEqual(sn.collapsed, true, `${layout}: snoozed по умолчанию свёрнут`);
    assert.strictEqual(PickerSections.orderKeyOf(sn), 'live');
    assert.strictEqual(PickerSections.orderKeyOf('snoozed'), 'live');
  }
  // Непустой поиск разворачивает snoozed и в groupByProjectType.
  const searched = buildSections(base({ groups, query: 'sn', projects: [] }));
  assert.strictEqual(searched.find(s => s.key === 'snoozed').collapsed, false);
  // typeDrop не перетаскивает snoozed в order.types.
  assert.strictEqual(PickerSections.typeDrop(['type:work', 'type:home', 'snoozed'], 'snoozed', 0), null);
  assert.deepStrictEqual(
    PickerSections.typeDrop(['type:work', 'type:home', 'snoozed'], 'type:work', 2),
    ['home', 'work'],
  );
});

test('отложенная сессия находится по словам запроса человека', () => {
  const groups = [{
    key: 'live',
    label: 'Active sessions',
    sessions: [session('other', { label: 'other' })],
    snoozed: [session('sn1', { label: 'alpha', agentPrompt: 'чини биллинг' }), session('sn2', { label: 'docs' })],
    remote: false,
  }];
  const [live] = buildSections(base({
    groups, projects: [], snapshots: [], query: 'биллинг alpha', sublistCollapsed: { snoozed: true },
  }));
  assert.deepStrictEqual(
    live.rows.map(r => (r.kind === 'sublist-group' ? r.kind : r.id)), ['sublist-group', 'sn1'],
  );
});

// ── Многоточие свёрнутых панелей ───────────────────────────────────────────

const { foldTails } = PickerSections;
const ONE = [['live', 'projects', 'past', 'snapshots']];
const SHUT = { projects: true, past: true, snapshots: true };
// Счёт снимков берётся из заголовков дней, а не из длины списка.
const DAYS = [{ key: 'day:1', kind: 'snapshot-day', snapshots: 1 }, ...SNAPSHOTS];
const tailed = (extra, open = []) => foldTails(buildSections(base({ snapshots: DAYS, ...extra })), new Set(open));
const keysOfTailed = (extra, open) => tailed(extra, open).map(s => s.key);

test('foldTails: две и больше свёрнутых внизу колонки — одна псевдосекция', () => {
  const got = tailed({ order: ONE, collapsed: SHUT });
  assert.deepStrictEqual(got.map(s => s.key), ['live', 'tail:1']);
  assert.deepStrictEqual(got[1], {
    key: 'tail:1', kind: 'tail', column: 1, label: 'Projects 1 · History 1 · Snapshots 1',
    open: false, folded: ['projects', 'past', 'snapshots'],
    rows: [], count: 0, collapsed: true, foldable: true,
  });
});

test('foldTails: раскрытое многоточие остаётся первой строкой, панели под ним', () => {
  const got = tailed({ order: ONE, collapsed: SHUT }, [1]);
  assert.deepStrictEqual(got.map(s => s.key), ['live', 'tail:1', 'projects', 'past', 'snapshots']);
  assert.strictEqual(got[1].open, true);
  assert.deepStrictEqual(got[1].folded, [], 'раскрытые видны сами, прятать нечего');
});

test('foldTails: одна свёрнутая панель остаётся заголовком', () => {
  const sections = buildSections(base({ order: ONE, collapsed: { past: true } }));
  assert.deepStrictEqual(foldTails(sections, new Set()), sections);
});

test('foldTails: раскрытая панель из многоточия уходит', () => {
  assert.deepStrictEqual(keysOfTailed({ order: ONE, collapsed: { projects: true, snapshots: true } }),
    ['live', 'past', 'tail:1']);
});

test('foldTails: в колонке без раскрытой панели многоточия нет, строка waiting не в счёт', () => {
  for (const extra of [{}, { waitingCount: 2 }]) {
    const got = keysOfTailed({ order: ONE, collapsed: { ...SHUT, live: true }, ...extra });
    assert.ok(!got.some(k => k.startsWith('tail:')), got.join());
    assert.strictEqual(got.length, extra.waitingCount ? 5 : 4);
  }
});

test('foldTails: под запросом и под префиксом многоточия нет', () => {
  for (const extra of [{ query: 'old' }, { mode: 'history' }]) {
    const got = keysOfTailed({ order: ONE, collapsed: SHUT, ...extra });
    assert.ok(got.length && !got.some(k => k.startsWith('tail:')), got.join());
  }
});

test('foldTails: у каждой колонки свой хвост и своё раскрытие', () => {
  const extra = {
    groups: REMOTE_GROUPS,
    order: [['live', 'projects', 'snapshots'], ['remote', 'past']],
    collapsed: { projects: true, snapshots: true, past: true },
  };
  assert.deepStrictEqual(keysOfTailed(extra), ['live', 'tail:1', 'remote', 'past']);
  const two = { ...extra, order: [['live', 'projects', 'snapshots'], ['remote', 'past', 'extra']] };
  two.groups = [...REMOTE_GROUPS, { key: 'zellij', label: 'Zellij', sessions: [session('zj')] }];
  two.order[1][2] = 'zellij';
  two.collapsed = { ...extra.collapsed, zellij: true };
  assert.deepStrictEqual(keysOfTailed(two), ['live', 'tail:1', 'remote', 'tail:2']);
  assert.deepStrictEqual(keysOfTailed(two, [1]),
    ['live', 'tail:1', 'projects', 'snapshots', 'remote', 'tail:2']);
});

test('foldTails: типовые секции в хвост не входят, входной список не меняется', () => {
  const sections = buildSections(typed({
    order: ONE, collapsed: { ...SHUT, 'type:home': true, 'type:untyped': true },
  }));
  const before = structuredClone(sections);
  const got = foldTails(sections, new Set());
  assert.deepStrictEqual(got.map(s => s.key),
    ['type:work', 'type:home', 'type:untyped', 'nowindow', 'tail:1']);
  assert.deepStrictEqual(sections, before);
});

// ── Closed подсписок и секция ───────────────────────────────────────────────

const closedLive = () => [{
  key: 'live', label: 'Active sessions', remote: false, sessions: [session('a')],
  closed: [session('c1', { label: 'alpha' })],
  snoozed: [session('sn1', { label: 'beta' })],
}];
const shape = s => s.rows.map(r => (r.kind === 'sublist-group' ? [r.key, r.count, r.collapsed] : r.id));
const closedBase = over => base({ groups: closedLive(), projects: [], snapshots: [], hidden: { snapshots: true }, ...over });

test('Closed стоит перед Snoozed, развёрнут по умолчанию и не входит в count', () => {
  for (const layout of ['narrow', 'wide']) {
    const [live] = buildSections(closedBase({ layout }));
    assert.deepStrictEqual(shape(live), ['a', ['closed', 1, false], 'c1', ['snoozed', 1, true]], layout);
    assert.strictEqual(live.count, 1);
  }
  const [folded] = buildSections(closedBase({ sublistCollapsed: { closed: true } }));
  assert.deepStrictEqual(shape(folded), ['a', ['closed', 1, true], ['snoozed', 1, true]]);
});

test('поиск отбирает и закрытые, разворачивая свёрнутый Closed', () => {
  const [live] = buildSections(closedBase({ query: 'alpha', sublistCollapsed: { closed: true } }));
  assert.deepStrictEqual(shape(live), [['closed', 1, false], 'c1']);
});

test('секция closed в groupByProjectType: внутри блока live, развёрнута, typeDrop её не трогает', () => {
  const groups = [
    { key: 'type:work', label: 'work', sessions: [session('a')], typeBlock: true, remote: false },
    { key: 'closed', label: 'Closed', sessions: [session('c1')], typeBlock: true, remote: false },
  ];
  for (const layout of ['narrow', 'wide']) {
    const sections = buildSections(base({ groups, projects: [], snapshots: [], layout }));
    assert.strictEqual(sections.find(s => s.key === 'closed').collapsed, false, layout);
    assert.ok(!sections.some(s => s.key === 'live'), 'пустой Active sessions не добавлен');
  }
  assert.strictEqual(PickerSections.orderKeyOf('closed'), 'live');
  assert.strictEqual(PickerSections.orderKeyOf({ key: 'closed' }), 'live');
  assert.strictEqual(PickerSections.typeDrop(['type:work', 'closed', 'snoozed'], 'closed', 0), null);
});

test('группы по статусу — тот же блок, что и типы: место live, /l и /r, typeDrop', () => {
  assert.strictEqual(PickerSections.orderKeyOf('status:you'), 'live');
  assert.deepStrictEqual(
    PickerSections.moveBlockKey(['status:you', 'status:idle', 'past'], 'status:idle', 3), ['past', 'live']);
  const groups = [
    { key: 'status:you', label: 'Needs you', sessions: [session('a')], typeBlock: true, remote: false },
    { key: 'status:idle', label: 'Idle', sessions: [{ ...session('b'), windowHost: 'other' }], typeBlock: true, remote: false },
  ];
  for (const [query, keys] of [['/l ', ['status:you']], ['/r ', ['status:idle']]]) {
    const sections = buildSections(base({ groups, projects: [], mode: query === '/l ' ? 'local' : 'remote' }));
    assert.deepStrictEqual(sections.map(s => s.key).filter(k => k.startsWith('status:')), keys, query);
  }
});

test('typeDrop двигает группы статуса внутри своего блока и не смешивает виды', () => {
  const keys = ['status:you', 'status:working', 'status:idle', 'past'];
  assert.deepStrictEqual(PickerSections.typeDrop(keys, 'status:idle', 0), ['idle', 'you', 'working']);
  assert.strictEqual(PickerSections.typeDrop(keys, 'status:idle', 4), null);
  assert.strictEqual(PickerSections.typeDrop(['type:work', 'status:you'], 'status:you', 0), null);
  assert.deepStrictEqual(PickerSections.typeDrop(['type:work', 'type:home', 'status:you'], 'type:home', 0),
    ['home', 'work']);
});
