const { test } = require('node:test');
const assert = require('node:assert');
const { filterProjects, filterSessions, matchesText } = require('../frontend-src/picker-filter');

const filterRows = (rows, q) =>
  (filterSessions([{ sessions: rows }], q)[0] || { sessions: [] }).sessions;

const ROWS = [
  { label: 'ccfzf', cwd: '/home/user/projects/shell/ccfzf' },
  { label: 'demo', cwd: '/home/user/projects/js/demo' },
];

const GROUPS = [
  {
    title: 'Active sessions',
    sessions: [
      { id: '4380f1c2-aaaa-bbbb-cccc-000000000001', label: 'macos-claude-setup', cwd: '/home/user/projects/js/picker' },
      { id: '9911aaaa-4380-bbbb-cccc-000000000002', label: 'demo', cwd: '/home/user/projects/js/demo' },
    ],
  },
];

test('проекты ищутся по имени и по пути', () => {
  assert.deepStrictEqual(filterProjects(ROWS, 'ccfzf').map(r => r.label), ['ccfzf']);
  assert.deepStrictEqual(filterProjects(ROWS, 'js/').map(r => r.label), ['demo']);
  assert.deepStrictEqual(filterProjects(ROWS, '').map(r => r.label), ['ccfzf', 'demo']);
});

test('префикс /home в поиске не участвует', () => {
  // Тот же searchableCwd, что и у сессий: иначе «home» совпадает со всем.
  assert.deepStrictEqual(filterProjects(ROWS, 'home'), []);
});

const labels = groups => groups.flatMap(g => g.sessions.map(s => s.label));

test('сессии ищутся по имени и по пути', () => {
  assert.deepStrictEqual(labels(filterSessions(GROUPS, 'setup')), ['macos-claude-setup']);
  assert.deepStrictEqual(labels(filterSessions(GROUPS, 'js/demo')), ['demo']);
  assert.deepStrictEqual(labels(filterSessions(GROUPS, '')), ['macos-claude-setup', 'demo']);
});

test('сессия находится по первым знакам своего id', () => {
  assert.deepStrictEqual(labels(filterSessions(GROUPS, '4380')), ['macos-claude-setup']);
});

test('id совпадает только началом, а не серединой', () => {
  // Вторая сессия несёт «4380» в середине id: id длинный и случайный,
  // вхождение посередине давало бы ложные попадания.
  assert.deepStrictEqual(labels(filterSessions(GROUPS, 'aaaa')), []);
});

test('группа без совпавших сессий выпадает целиком', () => {
  assert.deepStrictEqual(filterSessions(GROUPS, 'нет такой'), []);
});

test('запрос в русской раскладке находит латинское имя', () => {
  // Строка поиска сфокусирована всегда, и раскладка остаётся той, в которой
  // человек только что писал. Набранное вслепую не находило ничего и
  // выглядело пустым списком, а не промахом. `вуьщ` — это `demo`, набранное
  // на тех же клавишах.
  assert.deepStrictEqual(filterProjects(ROWS, 'вуьщ').map(r => r.label), ['demo']);
  assert.deepStrictEqual(
    filterSessions(GROUPS, 'вуьщ')[0].sessions.map(s => s.label), ['demo']);
});

test('верно набранное продолжает находить себя', () => {
  // Отбор идёт по «исходный ИЛИ переложенный»: перевод добавляет совпадения,
  // а не заменяет их.
  assert.deepStrictEqual(filterProjects(ROWS, 'demo').map(r => r.label), ['demo']);
});

test('строка без кириллицы второго варианта не получает', () => {
  assert.strictEqual(matchesText('demo', 'demo'), true);
  assert.strictEqual(matchesText('demo', 'zzz'), false);
});

test('id по кириллице не находится', () => {
  // matchesId сравнивает начало шестнадцатеричного id, и перевод туда не
  // идёт: `афсу` — это `face` на тех же клавишах, и переводи мы id, сессия
  // нашлась бы началом своего идентификатора по кириллическому запросу.
  const groups = [{
    title: 'Active sessions',
    sessions: [{ id: 'face1234-aaaa-bbbb-cccc-000000000003', label: 'zzz', cwd: '/home/user/zzz' }],
  }];
  assert.deepStrictEqual(filterSessions(groups, 'face').length, 1);
  assert.deepStrictEqual(filterSessions(groups, 'афсу'), []);
});

test('сессия находится по имени своего окна, а не только по имени сессии', () => {
  // Имя окна — то, которым человек завёл сессию (`claude -n tray-build-time`),
  // а `label` приходит из заголовка транскрипта и с ним расходится: сессию,
  // названную человеком, поиск по её имени обязан находить.
  const groups = [{
    title: 'Active sessions',
    sessions: [{
      id: 'aaaa1111-aaaa-bbbb-cccc-000000000001',
      label: 'esm-migration', cwd: '/home/user/windows-tray',
      windowTitle: 'tray-build-time',
    }],
  }];
  assert.strictEqual(filterSessions(groups, 'tray-build').length, 1);
  assert.strictEqual(filterSessions(groups, 'tray-build')[0].sessions.length, 1);
});

test('сессия внутри zellij находится по имени zellij-сессии', () => {
  // Подпись `zellij:<имя>` в строке видна, значит и искаться обязана.
  const groups = [{
    key: 'live', label: 'Active', sessions: [{
      id: 'aaaa1111-aaaa-bbbb-cccc-000000000002',
      label: 'budva-day-5', cwd: '/home/user/home', zellij: 'popstas',
    }],
  }];
  assert.strictEqual(filterSessions(groups, 'popstas').length, 1);
});

test('строка не в zellij не находится по слову null', () => {
  const groups = [{
    key: 'live', label: 'Active', sessions: [{
      id: 'aaaa1111-aaaa-bbbb-cccc-000000000003',
      label: 'esm-migration', cwd: '/home/user/x', zellij: null,
    }],
  }];
  assert.strictEqual(filterSessions(groups, 'null').length, 0);
});

test('строка без окна не находится по слову undefined', () => {
  // Стог собирается склейкой полей, и отсутствующее поле уехало бы в него
  // строкой `undefined`: запрос из этого слова нашёл бы разом все строки без
  // окна — то есть всю историю.
  const groups = [{
    title: 'Active sessions',
    sessions: [{ id: 'bbbb2222-aaaa-bbbb-cccc-000000000002', label: 'x', cwd: '/home/user/x' }],
  }];
  assert.deepStrictEqual(filterSessions(groups, 'undefined'), []);
});

test('поиск находит сессию по комментарию', () => {
  // Комментарий пишут своими словами — именно теми, по которым потом и ищут.
  // Четвёртый в стоге, рядом с именем, каталогом и именем окна.
  const rows = [
    { kind: 'session', label: 'esm-migration', cwd: '/p/a', comment: 'чинит окна' },
    { kind: 'session', label: 'other', cwd: '/p/b' },
  ];
  const got = filterRows(rows, 'окна');
  assert.deepStrictEqual(got.map(r => r.label), ['esm-migration']);
});

test('поиск находит сессию по слову её задачи из вольта', () => {
  // Задача стоит подписью в строке — показанное обязано и находиться.
  const rows = [
    { kind: 'session', label: 'alpha', cwd: '/p/a', task: { text: 'Покрасить забор', done: false } },
    { kind: 'session', label: 'other', cwd: '/p/b', task: null },
  ];
  assert.deepStrictEqual(filterRows(rows, 'забор').map(r => r.label), ['alpha']);
  // Строка без задачи не находится словом `null` или `undefined`.
  assert.deepStrictEqual(filterRows(rows, 'null'), []);
});

test('дочерняя сессия head находится по имени родителя и по подписи head:', () => {
  // Подпись `head:<имя>` в строке видна, значит и искаться обязана — тем же
  // текстом, каким нарисована.
  const groups = [{
    key: 'live', label: 'Active', sessions: [
      { id: 'aaaa1111-aaaa-bbbb-cccc-000000000011', label: 'lead-cup-dashboard', cwd: '/home/user/x', head: 'lead' },
      { id: 'aaaa1111-aaaa-bbbb-cccc-000000000012', label: 'notes', cwd: '/home/user/y', head: '' },
    ],
  }];
  assert.deepStrictEqual(filterSessions(groups, 'head:').flatMap(g => g.sessions.map(s => s.label)),
    ['lead-cup-dashboard']);
  assert.deepStrictEqual(filterSessions(groups, 'head:lead').flatMap(g => g.sessions.map(s => s.label)),
    ['lead-cup-dashboard']);
});

test('сессия из worktree находится по основному проекту, который назван под ней', () => {
  // Подпись каталога у неё — основной проект (projectLine), а worktree может
  // лежать где угодно, и в его пути имени проекта нет вовсе.
  const rows = [
    { label: 'child', cwd: '/home/user/wt/feature-x', projectCwd: '/home/user/projects/site',
      worktree: { path: '/home/user/wt/feature-x', branch: 'feat/x' } },
    // Владелец подкаталога известен, но подписан он своим basename — и
    // находиться по владельцу не обязан.
    { label: 'other', cwd: '/home/user/elsewhere', projectCwd: '/home/user/projects/site' },
  ];
  assert.deepStrictEqual(filterRows(rows, 'site').map(r => r.label), ['child']);
});

// ── Несколько слов и поиск по запросу и ответу ─────────────────────────────

const WORDS = [{
  key: 'live', label: 'Active', sessions: [
    {
      id: '4380f1c2-aaaa-bbbb-cccc-000000000021', label: 'picker-search',
      cwd: '/home/user/projects/js/snooze-ui',
      agentPrompt: 'почини сборку', agentDescription: 'Зелёные тесты',
    },
    { id: '9911aaaa-4380-bbbb-cccc-000000000022', label: 'picker', cwd: '/home/user/projects/js/demo' },
  ],
}];

const found = q => filterSessions(WORDS, q).flatMap(g => g.sessions.map(s => s.label));

test('слова ищутся в любом порядке и в разных полях', () => {
  assert.deepStrictEqual(found('snooze picker'), ['picker-search']);
  assert.deepStrictEqual(found('picker snooze'), ['picker-search']);
});

test('не нашлось одно слово из двух — строки нет', () => {
  assert.deepStrictEqual(found('picker нетслова'), []);
});

test('несколько пробелов между словами не мешают', () => {
  assert.deepStrictEqual(found('picker    snooze'), ['picker-search']);
});

test('раскладка переводится у каждого слова отдельно', () => {
  // `зшслук` — это `picker`, набранный на тех же клавишах.
  assert.deepStrictEqual(found('зшслук snooze'), ['picker-search']);
});

test('сессия находится по словам из запроса человека и ответа агента', () => {
  assert.deepStrictEqual(found('сборку зелёные'), ['picker-search']);
});

test('строка без запроса и ответа не находится по undefined и null', () => {
  const rows = [
    { label: 'x', cwd: '/home/user/x' },
    { label: 'y', cwd: '/home/user/y', agentPrompt: null, agentDescription: null },
  ];
  assert.deepStrictEqual(filterRows(rows, 'undefined'), []);
  assert.deepStrictEqual(filterRows(rows, 'null'), []);
});

test('начало id вместе со словом имени находит, середина id — нет', () => {
  assert.deepStrictEqual(labels(filterSessions(GROUPS, '4380 setup')), ['macos-claude-setup']);
  assert.deepStrictEqual(labels(filterSessions(GROUPS, '4380 demo')), []);
});

test('проекты ищутся по двум словам', () => {
  assert.deepStrictEqual(filterProjects(ROWS, 'js demo').map(r => r.label), ['demo']);
  assert.deepStrictEqual(filterProjects(ROWS, 'demo shell'), []);
});

test('«е» и «ё» — одна буква, в обе стороны', () => {
  assert.ok(matchesText('Отчёт за неделю', 'отчет'));
  assert.ok(matchesText('отчет за неделю', 'отчёт'));
  assert.ok(matchesText('перевёл строки', 'перевел'));
  assert.ok(matchesText('ЁЛКА и ель', 'елка ёль'));
  assert.ok(!matchesText('отчт', 'отчет'));
});

test('клавиша «ё» перекладывается в обратную кавычку и после сведения с «е»', () => {
  assert.ok(matchesText('a`b', 'фёи'));
  assert.ok(!matchesText('atb', 'фёи'));
});
