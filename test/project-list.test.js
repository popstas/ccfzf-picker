const { test } = require('node:test');
const assert = require('node:assert');
const {
  buildProjectList, markHotkeysTaken, hotkeysTakenMessage, projectFocusRow,
  projectHotkeyTarget,
} = require('../frontend-src/project-list');

const STATE = {
  projects: [
    { path: '/home/user/projects/ccfzf', name: 'ccfzf', mark: true, sessions: 12, live: 2, mtime: 1786045860 },
    { path: '/home/user/projects/empty', name: 'empty', mark: true, sessions: 0, live: 0, mtime: 0 },
  ],
};

// Полдень по местным часам: ключ сортировки округляется до абсолютной минуты,
// и от полудня он одинаков в любом часовом поясе, где гоняются тесты.
const NOON = Math.floor(new Date(2026, 7, 12, 12, 0).getTime() / 1000);

test('проекты идут по свежести, а не в том порядке, в каком приехали', () => {
  const rows = buildProjectList({
    projects: [
      { path: '/p/old', name: 'old', mtime: NOON - 3600 },
      { path: '/p/fresh', name: 'fresh', mtime: NOON },
      { path: '/p/never', name: 'never', mtime: 0 },
    ],
  });
  assert.deepStrictEqual(rows.map(r => r.label), ['fresh', 'old', 'never']);
});

test('проекты с живыми сессиями идут первыми, даже если закрытый свежее', () => {
  // Стас: «сортируются по времени последней сессии, даже если сессия
  // закрыта. Надо в начале выводить проекты с активными сессиями». Живой
  // проект — тот, куда возвращаются; закрытый, тронутый минуту назад, над ним
  // только мешает. Внутри каждой половины порядок прежний — по свежести.
  const rows = buildProjectList({
    projects: [
      { path: '/p/closed-fresh', name: 'closed-fresh', live: 0, mtime: NOON },
      { path: '/p/live-old', name: 'live-old', live: 1, mtime: NOON - 7200 },
      { path: '/p/live-fresh', name: 'live-fresh', live: 3, mtime: NOON - 600 },
      { path: '/p/closed-old', name: 'closed-old', live: 0, mtime: NOON - 3600 },
    ],
  });
  assert.deepStrictEqual(rows.map(r => r.label),
    ['live-fresh', 'live-old', 'closed-fresh', 'closed-old']);
});

test('порядок проектов не скачет от секунд', () => {
  // Та же беда, ради которой у сессий заведён recentKey: mtime двигают
  // записи в каталоге, подача тикает раз в секунду, и два почти одинаково
  // свежих проекта менялись местами на каждом опросе — попасть мышью по такой
  // строке нельзя. Ключ округляется до минуты, а равных разводит tieBreak по
  // имени, поэтому порядок один и тот же в обе стороны.
  const within = (aTime, bTime) => buildProjectList({
    projects: [
      { path: '/p/beta', name: 'beta', mtime: aTime },
      { path: '/p/alpha', name: 'alpha', mtime: bTime },
    ],
  }).map(r => r.label);
  // Полминуты разницы — одна корзина, и решает имя.
  assert.deepStrictEqual(within(NOON + 30, NOON), ['alpha', 'beta']);
  assert.deepStrictEqual(within(NOON, NOON + 30), ['alpha', 'beta']);
  // А целая минута — уже разные корзины, и свежесть главнее имени.
  assert.deepStrictEqual(within(NOON + 60, NOON), ['beta', 'alpha']);
});

test('проект без отметки времени тонет вниз, а не всплывает', () => {
  // Ноль — «неизвестно когда», и missingLast топит такие строки в конец: без
  // этого проект, про который ничего не известно, стоял бы первым.
  const rows = buildProjectList({
    projects: [
      { path: '/p/never', name: 'never', mtime: 0 },
      { path: '/p/stale', name: 'stale', mtime: 1 },
    ],
  });
  assert.deepStrictEqual(rows.map(r => r.label), ['stale', 'never']);
});

test('строка проекта несёт всё, что рисует список', () => {
  const [a, b] = buildProjectList(STATE);
  assert.strictEqual(a.kind, 'project');
  assert.strictEqual(a.id, '/home/user/projects/ccfzf');
  assert.strictEqual(a.cwd, '/home/user/projects/ccfzf');
  assert.strictEqual(a.label, 'ccfzf');
  assert.strictEqual(a.mark, true);
  assert.strictEqual(a.sessionCount, 12);
  assert.strictEqual(a.liveCount, 2);
  assert.strictEqual(a.lastActivity, 1786045860);
  // Проект без единой сессии — ровно то, ради чего режим и заводится.
  assert.strictEqual(b.sessionCount, 0);
});

test('источник переезжает в строку под тем же именем, что и у сессии', () => {
  // merge_state.rs метит источником и projects тоже; транспорт действия
  // (commandParts) читает row.source, а не CONFIG.sshHost, — без поля
  // местный проект открылся бы ssh-командой на удалённой машине.
  const rows = buildProjectList({
    projects: [{ path: '/p', name: 'p', source: 'remote-host' }],
  });
  assert.strictEqual(rows[0].source, 'remote-host');
});

test('пустой источник — пустая строка, а не undefined', () => {
  // Стог поиска и транспорт склеиваются из полей, и недостающее уехало бы
  // туда словом «undefined».
  const rows = buildProjectList({ projects: [{ path: '/p', name: 'p' }] });
  assert.strictEqual(rows[0].source, '');
});

test('счётчик живых не зовётся live', () => {
  // У строки сессии live — булево, и render вешает по нему класс closed.
  // Счётчик под тем же именем молча превратил бы «две живые» в «живая».
  assert.strictEqual('live' in buildProjectList(STATE)[0], false);
});

test('пустой или отсутствующий список — не поломка', () => {
  assert.deepStrictEqual(buildProjectList({}), []);
  assert.deepStrictEqual(buildProjectList(), []);
  assert.deepStrictEqual(buildProjectList({ projects: null }), []);
});

test('хоткей переезжает в строку под тем же именем, что читает колонка hk', () => {
  const rows = buildProjectList({
    projects: [{ path: '/p/one', name: 'one', sessions: 0, live: 0, mtime: 0,
      hotkey: 'Ctrl+F11' }],
  });
  assert.equal(rows[0].hotkey, 'Ctrl+F11');
});

// Пустая строка, а не undefined: hotkeyHtml подставляет значение в разметку, и
// «undefined» доехало бы до экрана словом.
test('без хоткея поле пустое, а не отсутствует', () => {
  const rows = buildProjectList({
    projects: [{ path: '/p/one', name: 'one', sessions: 0, live: 0, mtime: 0 }],
  });
  assert.equal(rows[0].hotkey, '');
});

test('запись без пути выбрасывается, безымянная берёт путь именем', () => {
  const rows = buildProjectList({ projects: [
    { path: '', name: 'нет пути' },
    { path: '/p/x' },
  ] });
  assert.deepStrictEqual(rows.map(r => r.label), ['/p/x']);
});

// Хоткей у менеджера пишет человек, и пробелы вокруг него — обычное дело.
// Rust их снимает при разборе ответа, а строка списка — нет: разойдись эти
// два вида, пометка «клавиша не встала» промахнулась бы мимо строки молча,
// потому что сверяется она с тем, что приехало от Rust.
test('хоткей приезжает в строку без пробелов по краям', () => {
  const rows = buildProjectList({
    projects: [{ path: '/p/one', name: 'one', sessions: 0, live: 0, mtime: 0,
      hotkey: ' Ctrl+F12 ' }],
  });
  assert.equal(rows[0].hotkey, 'Ctrl+F12');
});

// markHotkeysTaken — общий помощник для события project-hotkeys и разового
// опроса project_hotkeys_taken на старте страницы: обе ветки применяют один и
// тот же список к строкам одним и тем же способом.
//
// Помечается строка по каталогу, а не по комбинации: у внутреннего
// столкновения комбинация общая, и пометка по ней гасила бы и победителя —
// того, у кого клавиша как раз работает.
test('markHotkeysTaken помечает строку проигравшего, а не всех с той же клавишей', () => {
  const rows = [
    { cwd: '/p/one', hotkey: 'Ctrl+F11' },
    { cwd: '/p/two', hotkey: 'Ctrl+F11' },
    { cwd: '/p/three', hotkey: '' },
  ];
  markHotkeysTaken(rows, [{ cwd: '/p/two', hotkey: 'Ctrl+F11', reason: 'duplicate' }]);
  assert.deepStrictEqual(rows.map(r => r.hotkeyTaken), [false, true, false]);
});

// У проекта две клавиши — своя и пара с Shift (`projectHotkeyShiftModel`).
// Пару отобрал сосед по системе — основная жива, и строку перечёркивать нельзя;
// а вот в статуслайне названа именно пара, а не клавиша строки.
test('отказ по паре с Shift не перечёркивает основную клавишу строки', () => {
  const rows = [{ cwd: '/p/one', hotkey: 'Ctrl+F11' }];
  const taken = [{ cwd: '/p/one', hotkey: 'Shift+Ctrl+F11', reason: 'system' }];
  markHotkeysTaken(rows, taken);
  assert.strictEqual(rows[0].hotkeyTaken, false);
  assert.match(hotkeysTakenMessage(taken), /^Shift\+Ctrl\+F11 is taken by another app$/);
});

test('отказ по основной клавише по-прежнему перечёркивает строку, а запись без клавиши — по каталогу', () => {
  const rows = [{ cwd: '/p/one', hotkey: 'Ctrl+F11' }, { cwd: '/p/two', hotkey: 'Ctrl+F12' }];
  markHotkeysTaken(rows, [
    { cwd: '/p/one', hotkey: 'Ctrl+F11', reason: 'system' },
    { cwd: '/p/two', reason: 'system' },
  ]);
  assert.deepStrictEqual(rows.map(r => r.hotkeyTaken), [true, true]);
});

test('markHotkeysTaken на пустом списке занятых снимает пометку со всех', () => {
  const rows = [{ cwd: '/p/one', hotkey: 'Ctrl+F11', hotkeyTaken: true }];
  markHotkeysTaken(rows, []);
  assert.strictEqual(rows[0].hotkeyTaken, false);
});

test('markHotkeysTaken переживает мусор вместо списка', () => {
  const rows = [{ cwd: '/p/one', hotkey: 'Ctrl+F11', hotkeyTaken: true }];
  markHotkeysTaken(rows, undefined);
  assert.strictEqual(rows[0].hotkeyTaken, false);
});

// Строка в статуслайне — единственное место, где человек узнаёт об отказе, и
// назвать в ней надо настоящую причину: отправить искать чужое приложение
// там, где хоткей просто назван дважды, — час впустую.
test('каждая причина отказа говорит человеку своё', () => {
  const one = r => hotkeysTakenMessage([{ cwd: '/p/one', hotkey: 'Ctrl+F11', reason: r }]);
  assert.match(one('system'), /another app/);
  assert.match(one('duplicate'), /more than one project/);
  assert.match(one('reserved'), /picker/);
  assert.match(one('unparsable'), /not a valid hotkey/);
  // Причины сведены в одну строку по группам, а не свалены в кучу.
  const both = hotkeysTakenMessage([
    { cwd: '/p/one', hotkey: 'Ctrl+F11', reason: 'system' },
    { cwd: '/p/two', hotkey: 'Ctrl+F12', reason: 'duplicate' },
  ]);
  assert.ok(both.includes('Ctrl+F11') && both.includes('Ctrl+F12'), both);
  assert.match(both, /another app/);
  assert.match(both, /more than one project/);
});

// «Ctrl+F11, Ctrl+F12 is taken» — то, что выходило раньше на любом втором
// отказе: одна формулировка на любое число клавиш.
test('число клавиш и число в сказуемом сходятся', () => {
  const single = hotkeysTakenMessage([{ cwd: '/p/one', hotkey: 'Ctrl+F11', reason: 'system' }]);
  assert.match(single, /^Ctrl\+F11 is taken by another app$/);
  const many = hotkeysTakenMessage([
    { cwd: '/p/one', hotkey: 'Ctrl+F11', reason: 'system' },
    { cwd: '/p/two', hotkey: 'Ctrl+F12', reason: 'system' },
  ]);
  assert.match(many, /^Ctrl\+F11, Ctrl\+F12 are taken by another app$/);
});

// Дважды названная клавиша приезжает записью на каждого проигравшего: три
// проекта на одном Ctrl+F11 дали бы «Ctrl+F11, Ctrl+F11 are…».
test('одна и та же комбинация называется в строке один раз', () => {
  const message = hotkeysTakenMessage([
    { cwd: '/p/two', hotkey: 'Ctrl+F11', reason: 'duplicate' },
    { cwd: '/p/three', hotkey: 'Ctrl+F11', reason: 'duplicate' },
  ]);
  assert.match(message, /^Ctrl\+F11 is set on more than one project$/);
});

test('пустой список занятых — пустая строка, а не пустое обещание', () => {
  assert.strictEqual(hotkeysTakenMessage([]), '');
  assert.strictEqual(hotkeysTakenMessage(undefined), '');
});

test('счётчики docs/TODO.md доезжают до строки проекта, а мусор — нет', () => {
  // Ключа в ответе нет у половины проектов: агрегатор ставит его только
  // непустым. Пустой массив здесь значит ровно то же — считать нечего, — и
  // отрисовщику не приходится различать «нет ключа» и «нет задач».
  const sections = [{ label: 'next', done: 1, todo: 2 }];
  const [withTodo, without, broken] = buildProjectList({
    projects: [
      { path: '/p/a', name: 'a', sessions: 1, live: 0, mtime: 3, todo: sections },
      { path: '/p/b', name: 'b', sessions: 1, live: 0, mtime: 2 },
      { path: '/p/c', name: 'c', sessions: 1, live: 0, mtime: 1, todo: 'нет' },
    ],
  });
  assert.deepStrictEqual(withTodo.todo, sections);
  assert.deepStrictEqual(without.todo, []);
  assert.deepStrictEqual(broken.todo, []);
});

// --- Окно проекта, которое можно поднять здесь ------------------------------

// Повод один: Enter на строке проекта под Windows, где заводить сессию нечем —
// местная дорога кончается `/bin/sh -c`. Вместо неё сперва ищется уже открытое
// окно каталога, и только не найдя его, пикер открывает папку.
const HERE = 'pc-win';
const WINDOW_HERE = { host: HERE, pid: 4242, canFocus: true };

function sessionRow(extra) {
  return {
    kind: 'interactive', id: 'a', cwd: '/home/user/projects/x', live: true,
    windows: [WINDOW_HERE], lastActivity: 100, ...extra,
  };
}

test('поднимается окно сессии этого каталога', () => {
  const row = sessionRow();
  const found = projectFocusRow({ cwd: '/home/user/projects/x' }, [row], {}, HERE);
  assert.strictEqual(found, row);
});

test('чужой каталог и чужая машина не годятся', () => {
  const other = sessionRow({ id: 'b', cwd: '/home/user/projects/y' });
  // Пометка ▣ у строки соседней машины стоит, а поднимать там нечего: вопрос
  // тот же, что у Enter на строке сессии, и решает его та же focusWindowOf.
  const elsewhere = sessionRow({ id: 'c', windows: [{ host: 'mac-host', pid: 7, canFocus: true }] });
  assert.strictEqual(projectFocusRow({ cwd: '/home/user/projects/x' }, [other, elsewhere], {}, HERE), null);
});

test('закончившаяся сессия окна не отдаёт', () => {
  // Слот переживает закрытие окна, и без проверки живости Enter уходил бы
  // поднимать окно вчерашней сессии.
  const dead = sessionRow({ live: false });
  assert.strictEqual(projectFocusRow({ cwd: '/home/user/projects/x' }, [dead], {}, HERE), null);
});

test('из нескольких берётся свежайшая', () => {
  // Той же compareSessions(…, 'recent'), какой список сортирует сам себя:
  // округление до минуты и устойчивое разведение равных — одно правило.
  const old = sessionRow({ id: 'old', lastActivity: 1_000 });
  const fresh = sessionRow({ id: 'fresh', lastActivity: 2_000_000 });
  const found = projectFocusRow({ cwd: '/home/user/projects/x' }, [old, fresh], {}, HERE);
  assert.strictEqual(found.id, 'fresh');
});

test('без каталога и без списка — пусто, а не отказ', () => {
  assert.strictEqual(projectFocusRow({ cwd: '' }, [sessionRow()], {}, HERE), null);
  assert.strictEqual(projectFocusRow({ cwd: '/home/user/projects/x' }, undefined, {}, HERE), null);
});

// --- нажатый проектный хоткей -----------------------------------------------

// Тело события `project-hotkey`: каталог и что с ним делать. Приезжает оно из
// Rust — `projectHotkeyAction` читает он, у скрытого пикера webview усыплён
// целиком, — и страница обязана разобрать его так же терпимо, как разбирает
// всё остальное чужое.

test('нажатие называет каталог, действие и источник строки', () => {
  // Источник берётся у строки проекта, а не у CONFIG.sshHost: местный проект,
  // открытый ssh-командой, уехал бы на удалённую машину. Это то же правило,
  // по которому живёт commandParts.
  const rows = buildProjectList({
    projects: [{ path: '/home/user/projects/ccfzf', name: 'ccfzf', source: 'local' }],
  });
  assert.deepStrictEqual(
    projectHotkeyTarget({ cwd: '/home/user/projects/ccfzf', action: 'focus' }, rows),
    { cwd: '/home/user/projects/ccfzf', action: 'focus', source: 'local', model: '' },
  );
});

test('каталога нет среди строк — источник пуст, а не выдуман', () => {
  // Ответ поллера у скрытого пикера отстаёт до восьми минут, и проекта,
  // названного клавишей, может в нём ещё не быть. Пустой источник читается
  // как «бери sshHost из конфига» — так же, как у любой строки без метки.
  assert.deepStrictEqual(
    projectHotkeyTarget({ cwd: '/home/user/projects/new', action: 'new' }, []),
    { cwd: '/home/user/projects/new', action: 'new', source: '', model: '' },
  );
});

test('модель из события доезжает до цели, без неё — пустая строка', () => {
  assert.strictEqual(projectHotkeyTarget({ cwd: '/p/api', action: 'new', model: 'sonnet' }, []).model, 'sonnet');
  assert.strictEqual(projectHotkeyTarget({ cwd: '/p/api', action: 'new' }, []).model, '');
  assert.strictEqual(projectHotkeyTarget('/p/api', []).model, '');
});

test('пустой каталог — не цель', () => {
  assert.strictEqual(projectHotkeyTarget({ cwd: '', action: 'focus' }, []), null);
  assert.strictEqual(projectHotkeyTarget(null, []), null);
  assert.strictEqual(projectHotkeyTarget({}, undefined), null);
});

test('прежнее тело — просто строка с каталогом', () => {
  // Rust и страница выкатываются одним бинарём, и всё же: строка без действия
  // обязана значить прежнее поведение — новую сессию, — а не непонятую
  // команду. Неизвестное действие читается так же.
  assert.deepStrictEqual(
    projectHotkeyTarget('/home/user/projects/ccfzf', []),
    { cwd: '/home/user/projects/ccfzf', action: '', source: '', model: '' },
  );
});

// Сторож текстовый, и иначе нельзя: нажатие хоткея приходит в Rust, событие
// уходит в webview, а исход у ошибки один — ничего не происходит. Ни ошибки,
// ни следа: страница молча не найдёт обработчика, а пикер об этом не узнает —
// у события нет ответа. Ровно так проектные хоткеи и не работали на маке.
const fs = require('node:fs');
const path = require('node:path');
const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

test('нажатый проектный хоткей уходит в openProjectHotkey', () => {
  assert.match(
    SESSIONS_HTML,
    /listen\('project-hotkey', \(event\) => \{\s*openProjectHotkey\(event\.payload\);/,
    'подписка на project-hotkey должна звать openProjectHotkey',
  );
});

test('открывает он тем же, чем открывает Enter на строке проекта', () => {
  const found = SESSIONS_HTML.match(/\n {2}async function openProjectHotkey\([\s\S]*?\n {2}\}\n/);
  assert.ok(found, 'openProjectHotkey не найдена в sessions.html — сторож сторожит не то');
  const body = found[0];
  // Разбор тела события — общей функцией: источник строки решает транспорт,
  // и второй его разбор разошёлся бы с этим.
  assert.match(body, /ProjectList\.projectHotkeyTarget\(/, body);
  // Дальше — общая openProjectHere, та же, в которую уходит Enter на строке
  // проекта. Своей развилки у хоткея быть не должно: она уже разъезжалась —
  // окно искал он один, а Enter на машине без менеджера шёл прямиком в
  // newSession.
  assert.match(body, /openProjectHere\(target\.cwd, target\.source, target\.action, target\.model\)/, body);
  assert.doesNotMatch(body, /ProjectList\.projectFocusRow\(/, body);
  const shared = SESSIONS_HTML.match(/\n {2}async function openProjectHere\([\s\S]*?\n {2}\}\n/);
  assert.ok(shared, 'openProjectHere не найдена в sessions.html');
  // Подъём окна — та же пара: поиск окна этого каталога здесь и общая
  // focusSession, в которой написаны гашение до публикации и отметка
  // «просмотрено».
  assert.match(shared[0], /ProjectList\.projectFocusRow\(/, shared[0]);
  assert.match(shared[0], /focusSession\(/, shared[0]);
  // Терминал — общей newSession: второй сборки argv терминала на странице
  // быть не должно, на этой мине уже подорвался newSession с самодельным argv.
  assert.match(shared[0], /newSession\(cwd, source, '', model\)/, shared[0]);
});

// Решение владельца 16.11.2026: у строки проекта иконка — та, что трекер
// поставил бы окну сессии этого каталога. Путь на диске машины трекера
// (`windowHost`), поэтому только у своей.
test('строка проекта несёт иконку только со своей машины', () => {
  const st = {
    windowHost: 'win-host',
    projects: [{ path: '/p/a', name: 'a', icon: 'X:\\i\\a.ico' }, { path: '/p/b', name: 'b' }],
  };
  const byId = rows => Object.fromEntries(rows.map(r => [r.id, r.windowIcon]));
  assert.deepStrictEqual(byId(buildProjectList(st, 'WIN-HOST')), { '/p/a': 'X:\\i\\a.ico', '/p/b': '' });
  assert.deepStrictEqual(byId(buildProjectList(st, 'mac-host')), { '/p/a': '', '/p/b': '' });
  assert.deepStrictEqual(byId(buildProjectList(st)), { '/p/a': '', '/p/b': '' });
});

test('тип проекта доезжает строкой, мусор и отсутствие — пустая строка', () => {
  const rows = buildProjectList({ projects: [
    { path: '/p/a', name: 'a', mark: false, sessions: 0, live: 0, mtime: 3, type: 'work' },
    { path: '/p/b', name: 'b', mark: false, sessions: 0, live: 0, mtime: 2, type: 5 },
    { path: '/p/c', name: 'c', mark: false, sessions: 0, live: 0, mtime: 1 },
  ] });
  assert.deepStrictEqual(rows.map(r => [r.cwd, r.projectType]), [['/p/a', 'work'], ['/p/b', ''], ['/p/c', '']]);
});
