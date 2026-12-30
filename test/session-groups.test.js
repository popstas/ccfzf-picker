const { test } = require('node:test');
const assert = require('node:assert');
const {
  normalizeSort, cycleSort, compareSessions, groupSessions, labelSessions, SORT_MODES,
  DEFAULT_SORT, buildSessionsPayload, activeFilters, payloadSource,
} = require('../frontend-src/session-groups');

// Сырые сессии — то, что отдаёт `ccfzf --state`, а не строки списка.
const RAW = {
  ok: true,
  seen: {},
  sessions: [
    { id: 'live-1', title: 'Живая', cwd: '/home/user/a', live: true },
    { id: 'dead-1', title: 'Мёртвая', cwd: '/home/user/b', live: false },
    { id: 'live-2', title: 'Тоже живая', cwd: '/home/user/c', live: true },
  ],
};

function idsOf(payload) {
  return payload.groups.flatMap(g => g.sessions).map(s => s.id).sort();
}

// Строки с окном: всё, кроме секции живых без окна (`windowlessGroup`).
function windowedIdsOf(payload) {
  return payload.groups.filter(g => g.key !== 'nowindow')
    .flatMap(g => g.sessions).map(s => s.id).sort();
}

function windowlessIdsOf(payload) {
  const g = payload.groups.find(g => g.key === 'nowindow');
  return g ? g.sessions.map(s => s.id).sort() : [];
}

test('без onlyLive в списке остаются все сессии', () => {
  assert.deepStrictEqual(idsOf(buildSessionsPayload(RAW, 'name')), ['dead-1', 'live-1', 'live-2']);
});

test('onlyLive оставляет одни работающие', () => {
  const payload = buildSessionsPayload(RAW, 'name', { onlyLive: true });
  assert.deepStrictEqual(idsOf(payload), ['live-1', 'live-2']);
  // Группа «History» при этом не остаётся пустой — её просто нет.
  assert.deepStrictEqual(payload.groups.map(g => g.label), ['Active sessions']);
});

test('onlyLive не отбирает у живой сессии её фонового агента', () => {
  const withChild = {
    ok: true,
    seen: {},
    sessions: [
      { id: 'p', title: 'Родитель', cwd: '/home/user/a', live: true },
      // Форк не живой и под onlyLive из списка уходит — но запись агента, под
      // которой сейчас идёт работа, обязана доехать до родителя.
      { id: 'c', kind: 'background', parent: 'p', live: false,
        agent: { state: 'active', updated: 100, summary: 'форк работает' } },
    ],
  };
  const [row] = buildSessionsPayload(withChild, 'name', { onlyLive: true })
    .groups.flatMap(g => g.sessions);
  assert.strictEqual(row.id, 'p');
  assert.strictEqual(row.agentBackground, true);
  assert.strictEqual(row.agentDescription, 'форк работает');
});

// Имена полей — те же, что кладёт buildSessionList (см. test/row-contract.test.js).
function row(extra) {
  return Object.assign({
    id: 'a', title: 'T', label: 'T', cwd: '/home/user/x', live: false,
    agentCostUsd: 0, lastActivity: 0, agentSeen: false,
  }, extra || {});
}

/** Порядок id после сортировки режимом `mode`. */
function order(rows, mode) {
  return [...rows].sort((a, b) => compareSessions(a, b, mode)).map(s => s.id);
}

test('незнакомый режим сортировки сводится к предусмотренному', () => {
  assert.strictEqual(normalizeSort('чепуха'), DEFAULT_SORT);
  assert.strictEqual(normalizeSort('newest'), 'newest');
});

test('умолчание сортировки — recent', () => {
  // Список открывают, чтобы вернуться к тому, чем занимались только что;
  // стоимость для этого не отвечает ни на один вопрос.
  assert.strictEqual(DEFAULT_SORT, 'recent');
});

test('перебор режимов зациклен', () => {
  // Раньше здесь `first` не участвовал в проверке, а утверждение сравнивало
  // значение само с собой — тест не мог упасть ни при каком поведении
  // cycleSort, включая функцию, которая просто возвращает свой аргумент.
  // Проверяем настоящее свойство цикла: ровно SORT_MODES.length шагов
  // возвращают в стартовую точку, и ни один из промежуточных шагов не стоит
  // на месте.
  const first = normalizeSort();
  let mode = first;
  const seen = [mode];
  for (let i = 0; i < SORT_MODES.length; i++) {
    mode = cycleSort(mode);
    seen.push(mode);
  }
  assert.strictEqual(mode, first, 'после SORT_MODES.length шагов должны вернуться в исходный режим');
  // Ни один шаг цикла не должен стоять на месте — иначе цикл не проходит все
  // режимы за отведённое число шагов.
  for (let i = 0; i < seen.length - 1; i++) {
    assert.notStrictEqual(seen[i], seen[i + 1], `шаг ${i} не должен повторять предыдущий режим`);
  }
});

test('живые сессии идут отдельной группой впереди', () => {
  const groups = groupSessions([
    row({ id: 'dead', live: false, lastActivity: 200 }),
    row({ id: 'alive', live: true, lastActivity: 100 }),
  ], 'newest');
  assert.strictEqual(groups[0].sessions[0].id, 'alive');
});

test('пустой список даёт пустой результат', () => {
  assert.deepStrictEqual(groupSessions([], 'cost'), []);
});

test('cost: дороже — выше', () => {
  const rows = [
    row({ id: 'mid', label: 'mid', agentCostUsd: 5 }),
    row({ id: 'rich', label: 'rich', agentCostUsd: 50 }),
    row({ id: 'cheap', label: 'cheap', agentCostUsd: 1 }),
  ];
  assert.deepStrictEqual(order(rows, 'cost'), ['rich', 'mid', 'cheap']);
});

test('recent: свежее — выше', () => {
  const rows = [
    row({ id: 'old', label: 'old', lastActivity: 100 }),
    row({ id: 'fresh', label: 'fresh', lastActivity: 900 }),
    row({ id: 'mid', label: 'mid', lastActivity: 500 }),
  ];
  assert.deepStrictEqual(order(rows, 'recent'), ['fresh', 'mid', 'old']);
});

test('recent: секунды внутри одной минуты порядок не двигают', () => {
  // Ровно та гонка, из-за которой ключ и округляется: у двух работающих сессий
  // lastActivity дёргается на каждый вызов инструмента, подача тикает раз в
  // секунду, и на секундном ключе строки менялись местами непрерывно.
  const at = (t) => [
    row({ id: 'aaa', label: 'aaa', lastActivity: t.aaa }),
    row({ id: 'bbb', label: 'bbb', lastActivity: t.bbb }),
  ];
  // 10:00:05 против 10:00:55 — минута одна, порядок по имени.
  assert.deepStrictEqual(order(at({ aaa: 600, bbb: 655 }), 'recent'), ['aaa', 'bbb']);
  // Через секунду вперёд ушла другая — порядок обязан остаться прежним.
  assert.deepStrictEqual(order(at({ aaa: 656, bbb: 655 }), 'recent'), ['aaa', 'bbb']);
  assert.deepStrictEqual(order(at({ aaa: 600, bbb: 659 }), 'recent'), ['aaa', 'bbb']);
});

test('recent: через границу минуты порядок всё-таки меняется', () => {
  // Округление не должно превращаться в «порядок не меняется никогда»: минутой
  // позже сессия обязана всплыть.
  const rows = [
    row({ id: 'aaa', label: 'aaa', lastActivity: 659 }),  // 10:00:59
    row({ id: 'bbb', label: 'bbb', lastActivity: 661 }),  // 10:01:01
  ];
  assert.deepStrictEqual(order(rows, 'recent'), ['bbb', 'aaa']);
});

test('recent: сессия без активности остаётся внизу', () => {
  const rows = [
    row({ id: 'never', label: 'never', lastActivity: 0 }),
    row({ id: 'none', label: 'none' }),                    // поля нет вовсе
    row({ id: 'some', label: 'some', lastActivity: 30 }),  // меньше минуты — но было
  ];
  // Ключ 'some' округляется в ноль, но нулём быть не должен: иначе строка с
  // активностью утонула бы к тем, у кого её не было вовсе.
  assert.deepStrictEqual(order(rows, 'recent'), ['some', 'never', 'none']);
});

test('newest и oldest — обратные друг другу порядки по началу сессии', () => {
  const rows = [
    row({ id: 'b', label: 'b', agentStarted: 200 }),
    row({ id: 'a', label: 'a', agentStarted: 100 }),
    row({ id: 'c', label: 'c', agentStarted: 300 }),
  ];
  assert.deepStrictEqual(order(rows, 'oldest'), ['a', 'b', 'c']);
  assert.deepStrictEqual(order(rows, 'newest'), ['c', 'b', 'a']);
});

test('name: по имени, а безымянная сессия зовётся заголовком', () => {
  const rows = [
    row({ id: '3', label: 'zed' }),
    row({ id: '1', label: 'alpha' }),
    // label не проставлен — имя берётся из title (см. nameOf).
    row({ id: '2', label: undefined, title: 'beta' }),
  ];
  assert.deepStrictEqual(order(rows, 'name'), ['1', '2', '3']);
});

test('пустые и нулевые значения тонут в конец при любом направлении', () => {
  // И в убывающем cost, и в возрастающем oldest: строка без данных не должна
  // всплывать наверх только потому, что её ноль меньше всех.
  const cost = [
    row({ id: 'none', label: 'none' }),                       // поля нет вовсе
    row({ id: 'zero', label: 'zero', agentCostUsd: 0 }),
    row({ id: 'some', label: 'some', agentCostUsd: 2 }),
  ];
  assert.deepStrictEqual(order(cost, 'cost'), ['some', 'none', 'zero']);

  const oldest = [
    row({ id: 'none', label: 'none' }),
    row({ id: 'late', label: 'late', agentStarted: 900 }),
    row({ id: 'early', label: 'early', agentStarted: 100 }),
  ];
  assert.deepStrictEqual(order(oldest, 'oldest'), ['early', 'late', 'none']);
});

test('строка без отметки старта оставляет порядок устойчивым, а не случайным', () => {
  // Отметку пишет хук в `<id>.meta.json`, и у сессий, поднятых до его
  // появления, её нет. У таких oldest и newest вырождаются в общий порядок по
  // имени и id, но остаются порядком.
  const rows = [
    row({ id: 'y', label: 'b' }),
    row({ id: 'x', label: 'a' }),
    row({ id: 'z', label: 'a' }),
  ];
  assert.deepStrictEqual(order(rows, 'oldest'), ['x', 'z', 'y']);
  assert.deepStrictEqual(order(rows, 'newest'), ['x', 'z', 'y']);
});

test('равные значения разводятся именем, а одинаковые имена — id', () => {
  const rows = [
    row({ id: 'b2', label: 'same', agentCostUsd: 7 }),
    row({ id: 'a1', label: 'same', agentCostUsd: 7 }),
    row({ id: 'c3', label: 'aaa', agentCostUsd: 7 }),
  ];
  assert.deepStrictEqual(order(rows, 'cost'), ['c3', 'a1', 'b2']);
  // Полностью одинаковые ключи — 0, и порядок остаётся исходным.
  const twins = [row({ id: 'a', label: 'x' }), row({ id: 'a', label: 'x' })];
  assert.strictEqual(compareSessions(twins[0], twins[1], 'cost'), 0);
});

test('незнакомый режим сортирует умолчанием, а не как попало', () => {
  const rows = [
    row({ id: 'old', label: 'old', lastActivity: 100 }),
    row({ id: 'fresh', label: 'fresh', lastActivity: 900 }),
  ];
  assert.deepStrictEqual(order(rows, 'чепуха'), order(rows, DEFAULT_SORT));
  assert.deepStrictEqual(order(rows, undefined), ['fresh', 'old']);
});

test('режим сортировки действует внутри каждой группы', () => {
  const groups = groupSessions([
    row({ id: 'live-cheap', label: 'live-cheap', live: true, agentCostUsd: 1 }),
    row({ id: 'live-rich', label: 'live-rich', live: true, agentCostUsd: 9 }),
    row({ id: 'dead-cheap', label: 'dead-cheap', agentCostUsd: 2 }),
    row({ id: 'dead-rich', label: 'dead-rich', agentCostUsd: 8 }),
  ], 'cost');
  assert.deepStrictEqual(groups[0].sessions.map(s => s.id), ['live-rich', 'live-cheap']);
  assert.deepStrictEqual(groups[1].sessions.map(s => s.id), ['dead-rich', 'dead-cheap']);
});

test('labelSessions даёт имя каждой строке и не трогает остальные поля', () => {
  const [out] = labelSessions([row({ id: 'a', title: 'Тема', label: undefined, agentCostUsd: 3 })]);
  assert.strictEqual(out.label, 'Тема');
  assert.strictEqual(out.agentCostUsd, 3);
  assert.strictEqual(out.id, 'a');
});

test('двойники разводятся именем машины окна', () => {
  // Одинаковые имя и каталог, окна на разных машинах. Своя машина названа
  // пустотой намеренно: имя пикера в каждой строке было бы шумом, а голая
  // строка рядом с «· mac» читается как «здесь».
  const rows = labelSessions([
    { id: 'f381b515', title: 'settings', cwd: '/home/user/p', windowHost: '' },
    { id: 'b4ed3029', title: 'settings', cwd: '/home/user/p', windowHost: 'mac' },
  ]);
  assert.deepStrictEqual(rows.map(r => r.label), ['settings', 'settings · mac']);
});

test('двойники на одной машине разводятся хвостом id', () => {
  // Пометка, одинаковая у всей пары, не различает ничего — и хвост достаётся
  // именно ей, а не приписывается поверх бесполезного имени машины.
  const rows = labelSessions([
    { id: 'f381b515', title: 'settings', cwd: '/home/user/p', windowHost: 'mac' },
    { id: 'b4ed3029', title: 'settings', cwd: '/home/user/p', windowHost: 'mac' },
  ]);
  assert.deepStrictEqual(rows.map(r => r.label), ['settings · f381', 'settings · b4ed']);
});

test('тройке достаётся и машина, и хвост — но только тем, кому нужно', () => {
  const rows = labelSessions([
    { id: 'aaaa1111', title: 'settings', cwd: '/home/user/p', windowHost: '' },
    { id: 'bbbb2222', title: 'settings', cwd: '/home/user/p', windowHost: 'mac' },
    { id: 'cccc3333', title: 'settings', cwd: '/home/user/p', windowHost: 'mac' },
  ]);
  assert.deepStrictEqual(rows.map(r => r.label),
    ['settings', 'settings · mac · bbbb', 'settings · mac · cccc']);
});

test('закрытая тёзка живую не помечает', () => {
  // Поймано на живых данных (2026-08-18, `picker-list-polish`): живая сессия с
  // окном на маке и закрытая тёзка того же каталога. Пикер на маке рисовал
  // обеим хвост id, потому что имя машины у обеих вышло пустым — у живой
  // «своя машина», у закрытой окна нет вовсе. Пометки здесь не нужно ни одной:
  // строки лежат в разных секциях (`live` и `past`), рядом их не видно, а под
  // умолчанием `onlyLive` закрытой в списке нет вообще.
  const rows = labelSessions([
    { id: 'fdd74d58', title: 'picker-list-polish', cwd: '/home/user/p', windowHost: '', live: true },
    { id: '4b93d3bd', title: 'picker-list-polish', cwd: '/home/user/p', windowHost: '', live: false },
  ]);
  assert.deepStrictEqual(rows.map(r => r.label), ['picker-list-polish', 'picker-list-polish']);
});

test('две закрытые тёзки в истории по-прежнему разводятся хвостом id', () => {
  // Сторож на противоположную починку: «неживым пометок не давать вовсе»
  // оставила бы историю с двумя дословно одинаковыми строками, а там они как
  // раз стоят рядом.
  const rows = labelSessions([
    { id: 'aaaa1111', title: 'settings', cwd: '/home/user/p', windowHost: '', live: false },
    { id: 'bbbb2222', title: 'settings', cwd: '/home/user/p', windowHost: '', live: false },
  ]);
  assert.deepStrictEqual(rows.map(r => r.label), ['settings · aaaa', 'settings · bbbb']);
});

test('одинокая строка и тёзка из другого каталога остаются как есть', () => {
  // Двойник — это совпадение имени И каталога. Одно имя на два проекта
  // различается путём, который и так виден в строке.
  const rows = labelSessions([
    { id: 'aaaa1111', title: 'settings', cwd: '/home/user/a', windowHost: '' },
    { id: 'bbbb2222', title: 'settings', cwd: '/home/user/b', windowHost: 'mac' },
    { id: 'cccc3333', title: 'other', cwd: '/home/user/a', windowHost: '' },
  ]);
  assert.deepStrictEqual(rows.map(r => r.label), ['settings', 'settings', 'other']);
});

// ── карточка на окно: двойник — это тёзка, а не своя же вторая карточка ────
//
// Пометка двойников ловит РАЗНЫЕ сессии с одинаковым именем и каталогом.
// Сессия с двумя окнами (buildSessionList) даёт две карточки с общим id, и
// они совпадают по twinKey (имя, каталог, живость) точно так же, как настоящие
// тёзки, — а различаются как раз windowHost, то есть первым же проходом
// withTwinMarks помечались бы друг против друга. Пойман живьём (ревью
// соседней работы): удалённая карточка получала паразитный хвост «· mac-host»,
// хотя машина и так названа соседней колонкой, а разные подписи у одной и той
// же сессии читаются как две разные сессии.
test('карточки одной сессии на разных машинах не считаются двойниками друг другу', () => {
  const res = {
    ok: true,
    seen: {},
    sessions: [{
      id: 'twin-session', title: 'myproject', cwd: '/home/user/p', live: true,
      windows: [
        { host: 'windows-box', pid: 7, focusedAt: 5 },
        { host: 'mac-host', pid: 3, focusedAt: 3 },
      ],
    }],
  };
  const payload = buildSessionsPayload(res, 'recent', { configHost: 'windows-box' });
  const labels = payload.groups.flatMap(g => g.sessions).map(s => s.label);
  assert.deepStrictEqual(labels, ['myproject', 'myproject']);
});

/**
 * Проверка на пару «многооконная сессия + настоящая тёзка» — общая для обоих
 * порядков карточек ниже. Пометка обязана считаться по СВОЕЙ машине каждой
 * карточки, а не по машине представителя (тем, кто первым встретился в
 * списке): представитель решает только, надо ли вообще что-то различать, а
 * какую метку носит карточка — решает её собственный windowHost.
 */
function assertTwinCardsDistinguished(rows) {
  const local = rows.filter(r => r.id === 'twin-session' && r.windowHost === '')[0];
  const foreign = rows.filter(r => r.id === 'twin-session' && r.windowHost === 'mac-host')[0];
  const lookalike = rows.find(r => r.id === 'lookalike');
  assert.ok(local && foreign && lookalike, 'тест сторожит не то');
  // Критично (Critical из ревью): местная карточка не смеет носить имя чужой
  // машины — оно принадлежит второй карточке той же сессии, не этой.
  assert.ok(!local.label.includes('mac-host'),
    `местная карточка помечена чужой машиной: ${local.label}`);
  // Чужая карточка обязана нести своё имя машины — эту часть представитель не
  // портил никогда, но регрессия здесь дешева, а сторож дёшев тоже.
  assert.ok(foreign.label.includes('mac-host'),
    `чужая карточка своей машины не назвала: ${foreign.label}`);
  // Настоящая тёзка обязана остаться отличимой от местной карточки той же
  // сессии — иначе различить их снова нечем, ровно то, что нашло ревью.
  assert.notStrictEqual(lookalike.label, local.label,
    `тёзка и местная карточка неотличимы: обе «${local.label}»`);
}

test('настоящий двойник рядом с многооконной сессией по-прежнему помечается (своя карточка первой)', () => {
  // «Удачный» порядок из первой редакции починки — при нём Critical-баг не
  // проявлялся, и тест его не ловил. Оставлен как есть (сторож на регрессию в
  // эту сторону), рядом — тот же случай в обратном порядке.
  const rows = labelSessions([
    { id: 'twin-session', title: 'myproject', cwd: '/home/user/p', windowHost: '' },
    { id: 'twin-session', title: 'myproject', cwd: '/home/user/p', windowHost: 'mac-host' },
    { id: 'lookalike', title: 'myproject', cwd: '/home/user/p', windowHost: '' },
  ]);
  assertTwinCardsDistinguished(rows);
});

// Тот самый порядок из ревью: чужое окно смотрели позже своего — оно едет
// первой карточкой сессии («свежайший взгляд первым», session-list.js), и
// представитель (первая встреченная карточка) оказывается чужим. Прогонка
// через настоящий buildSessionsPayload — снимает вопрос «а не подмешал ли
// тест своё group-разбиение» и ловит баг end-to-end, как его нашло ревью.
test('настоящий двойник рядом с многооконной сессией по-прежнему помечается (чужую карточку смотрели позже — порядок из ревью)', () => {
  const res = {
    ok: true,
    seen: {},
    sessions: [
      {
        id: 'twin-session', title: 'myproject', cwd: '/home/user/p', live: true,
        windows: [
          { host: 'mac-host', pid: 3, focusedAt: 50 },
          { host: 'windows-box', pid: 7, focusedAt: 10 },
        ],
      },
      { id: 'lookalike', title: 'myproject', cwd: '/home/user/p', live: true },
    ],
  };
  const payload = buildSessionsPayload(res, 'recent', { configHost: 'windows-box' });
  const rows = payload.groups.flatMap(g => g.sessions);
  assertTwinCardsDistinguished(rows);
});

// Фильтр `only windowed` живёт на одном лишь наличии поля `window` и о машинах
// не знает ничего: `rows.filter(r => r.window)` в buildSessionsPayload. Сторож
// на то, что окно с чужой машины он считает окном — этим и чинится «чекбокс
// only windowed на macOS»: не правкой фильтра, а появлением источника.
test('onlyWindow считает окном и окно на соседней машине', () => {
  const raw = {
    ok: true,
    seen: {},
    sessions: [
      { id: 'mac-1', title: 'На маке', cwd: '/home/user/a', live: true,
        window: { title: 'На маке', host: 'macbook', pid: 7, canFocus: false, lastSeen: 1 } },
      { id: 'win-1', title: 'На Windows', cwd: '/home/user/b', live: true,
        window: { title: 'На Windows', host: 'desktop-box', pid: 42, canFocus: true, lastSeen: 1 } },
      { id: 'none-1', title: 'Без окна', cwd: '/home/user/c', live: true },
    ],
  };
  const out = buildSessionsPayload(raw, 'name', { onlyWindow: true });
  assert.deepStrictEqual(windowedIdsOf(out), ['mac-1', 'win-1']);
  assert.deepStrictEqual(windowlessIdsOf(out), ['none-1']);
});

test('onlyWindow считает окном и само приложение Claude Desktop', () => {
  // Иначе фильтр спорил бы с тем, что нарисовано: в колонке окна у такой
  // строки стоит `c`, а «покажи то, что сейчас на экране» её выбрасывало —
  // пометка окна есть, а строки нет.
  const raw = {
    ok: true,
    seen: {},
    sessions: [
      { id: 'app-1', title: 'В приложении', cwd: '/home/user/a', live: true,
        entrypoint: 'claude-desktop' },
      { id: 'cli-1', title: 'В терминале', cwd: '/home/user/b', live: true,
        entrypoint: 'cli' },
    ],
  };
  const out = buildSessionsPayload(raw, 'name', { onlyWindow: true });
  assert.deepStrictEqual(windowedIdsOf(out), ['app-1']);
  assert.deepStrictEqual(windowlessIdsOf(out), ['cli-1']);
});

test('hideDesktop убирает сессии приложения Claude Desktop, и только их', () => {
  // Отсев про entrypoint, а не про живость: приложение отвечает на вопрос «в
  // чём открыта сессия», и закрытая в нём — такая же его сессия, как живая.
  const raw = {
    ok: true,
    seen: {},
    sessions: [
      { id: 'app-live', title: 'В приложении', cwd: '/home/user/a', live: true,
        entrypoint: 'claude-desktop' },
      { id: 'app-past', title: 'Было в приложении', cwd: '/home/user/b', live: false,
        entrypoint: 'claude-desktop' },
      { id: 'cli-live', title: 'В терминале', cwd: '/home/user/c', live: true,
        entrypoint: 'cli' },
      { id: 'cli-past', title: 'Было в терминале', cwd: '/home/user/d', live: false },
    ],
  };
  assert.deepStrictEqual(
    idsOf(buildSessionsPayload(raw, 'name', { hideDesktop: true })),
    ['cli-live', 'cli-past'],
  );
  // Выключенный отсев — нынешнее поведение: не убирает никого.
  assert.deepStrictEqual(
    idsOf(buildSessionsPayload(raw, 'name', { hideDesktop: false })).sort(),
    ['app-live', 'app-past', 'cli-live', 'cli-past'],
  );
});

test('hideDesktop и onlyWindow спорят в пользу отсева приложения', () => {
  // `onlyWindow` считает приложение окном (сторож выше), и без явного порядка
  // строка приложения пережила бы отсев, которым её и просили убрать.
  const raw = {
    ok: true,
    seen: {},
    sessions: [
      { id: 'app-1', title: 'В приложении', cwd: '/home/user/a', live: true,
        entrypoint: 'claude-desktop' },
      { id: 'win-1', title: 'С окном', cwd: '/home/user/b', live: true,
        window: { title: 'С окном', host: 'desktop-box', pid: 42, canFocus: true, lastSeen: 1 } },
    ],
  };
  assert.deepStrictEqual(
    idsOf(buildSessionsPayload(raw, 'name', { onlyWindow: true, hideDesktop: true })),
    ['win-1'],
  );
});

// ── hideStale: спрятана ⇔ погашена ─────────────────────────────────────────
//
// Что погашено, решает предикат страницы (`isDimmed` — тот же isStale, каким
// красится строка): знание про порог, галку dim stale и свёрнутые окна живёт
// там, а здесь только отсев.

test('hideStale убирает погашенные сессии, и только их', () => {
  const res = {
    ok: true,
    sessions: [
      { id: 'old', title: 'Старая', live: true },
      { id: 'new', title: 'Свежая', live: true },
    ],
  };
  const out = buildSessionsPayload(res, 'recent', { hideStale: true, isDimmed: r => r.id === 'old' });
  const ids = out.groups.flatMap(g => g.sessions.map(r => r.id));
  assert.deepStrictEqual(ids, ['new']);
});

test('hideStale без предиката ничего не убирает', () => {
  // Страница, не подавшая предиката, не знает, что погашено, — и прятать по
  // догадке хуже, чем не прятать вовсе.
  const res = { ok: true, sessions: [{ id: 'old', title: 'Старая', live: true }] };
  const out = buildSessionsPayload(res, 'recent', { hideStale: true });
  assert.deepStrictEqual(out.groups.flatMap(g => g.sessions.map(r => r.id)), ['old']);
});

test('hideStale зелийных строк не касается', () => {
  // Зелийная строка не гаснет никогда (isStale на её вид отвечает false), а
  // отсев стоит до подмешивания — даже предикат «всё погашено» её не тронет.
  const res = {
    ok: true,
    sessions: [{ id: 'old', title: 'Старая', live: true }],
    zellij: [{ name: 'home', created: 50 }],
  };
  const out = buildSessionsPayload(res, 'recent', { hideStale: true, isDimmed: () => true });
  assert.ok(out.groups.some(g => g.label === 'Zellij'));
  assert.ok(!out.groups.flatMap(g => g.sessions.map(r => r.id)).includes('old'));
});

test('onlyWindow историю не трогает: окна у неё не бывает по определению', () => {
  // Отсев спрашивает «покажи то, что сейчас на экране», и живой сессии без
  // окна отвечает честно. История же вычищалась им целиком — не потому, что
  // человек её не просил, а потому, что окна у закрытой сессии нет и быть не
  // может. Выглядело это пропажей: с `show all` галка «only windowed»
  // опустошала историю до заголовка, и причину было не прочитать нигде.
  const res = {
    ok: true,
    sessions: [
      { id: 'live-win', title: 'С окном', live: true,
        window: { title: 'С окном', host: 'desktop-box', pid: 42, canFocus: true, lastSeen: 1 } },
      { id: 'live-bare', title: 'Без окна', live: true },
      { id: 'past-1', title: 'Закрытая', live: false },
    ],
  };
  const out = buildSessionsPayload(res, 'name', { onlyWindow: true });
  assert.deepStrictEqual(windowedIdsOf(out), ['live-win', 'past-1']);
  const past = out.groups.find(g => g.key === 'past');
  assert.deepStrictEqual(past.sessions.map(s => s.id), ['past-1']);
});

// Случай 2026-11-14: wifi оборвался, окно терминала закрыли, а sshd держал
// мёртвое соединение, и агент жил, ожидая ответа на вопрос. В `--state` у
// сессии `live: true`, `window: null`, и при «only windowed» её не было в
// пикере нигде: живые без окна выбрасывались, история берёт только неживые.
// Окно `live-win` — на своей машине: иначе оно уехало бы в чужую группу.
const HERE = 'desktop-box';
const ORPHAN_STATE = {
  ok: true,
  seen: {},
  sessions: [
    { id: 'live-win', title: 'С окном', cwd: '/home/user/a', live: true,
      window: { title: 'С окном', host: 'desktop-box', pid: 42, canFocus: true, lastSeen: 1 } },
    { id: 'orphan', title: 'Ждёт ответа', cwd: '/home/user/b', live: true, window: null,
      agent: { state: 'question', updated: 100 } },
    { id: 'past-1', title: 'Закрытая', cwd: '/home/user/c', live: false },
  ],
};

test('onlyWindow не прячет живую без окна, а уводит её в свою секцию', () => {
  const out = buildSessionsPayload(ORPHAN_STATE, 'name', { onlyWindow: true, configHost: HERE });
  const group = out.groups.find(g => g.key === 'nowindow');
  assert.ok(group, out.groups.map(g => g.key).join(' '));
  assert.strictEqual(group.label, 'Live without window');
  assert.deepStrictEqual(group.sessions.map(s => s.id), ['orphan']);
  // Строка та же, что была бы в «Active sessions»: имя для поиска и показа,
  // состояние агента для глифа вопроса.
  assert.strictEqual(group.sessions[0].label, 'Ждёт ответа');
  assert.ok(group.sessions[0].live);
  // Из живых она ушла, в историю не попала.
  const live = out.groups.find(g => g.key === 'live');
  assert.deepStrictEqual(live.sessions.map(s => s.id), ['live-win']);
  const past = out.groups.find(g => g.key === 'past');
  assert.deepStrictEqual(past.sessions.map(s => s.id), ['past-1']);
});

test('секция живых без окна стоит между живыми и историей', () => {
  const out = buildSessionsPayload(ORPHAN_STATE, 'name', { onlyWindow: true, configHost: HERE });
  assert.deepStrictEqual(out.groups.map(g => g.key), ['live', 'nowindow', 'past']);
});

test('при чужих машинах секция без окна стоит под своими, раньше чужих', () => {
  const res = {
    ...ORPHAN_STATE,
    sessions: [...ORPHAN_STATE.sessions, { id: 'far', title: 'Там', cwd: '/home/user/d', live: true,
      window: { title: 'Там', host: 'other-box', pid: 9, canFocus: false, lastSeen: 1 } }],
  };
  const out = buildSessionsPayload(res, 'name', { onlyWindow: true, configHost: HERE });
  assert.deepStrictEqual(out.groups.map(g => g.key), ['live', 'nowindow', 'remote:other-box', 'past']);
});

test('без onlyWindow секции живых без окна нет, сессия стоит среди живых', () => {
  // Нынешнее поведение галки снятой: делить не на что, вопрос «есть ли окно»
  // никто не задавал.
  const out = buildSessionsPayload(ORPHAN_STATE, 'name', { configHost: HERE });
  assert.ok(!out.groups.some(g => g.key === 'nowindow'));
  const live = out.groups.find(g => g.key === 'live');
  assert.deepStrictEqual(live.sessions.map(s => s.id).sort(), ['live-win', 'orphan']);
});

test('секции живых без окна нет, когда таких сессий нет', () => {
  // Пустая группа не заводится — то же правило, что у истории и зелия.
  const res = { ...ORPHAN_STATE, sessions: ORPHAN_STATE.sessions.filter(s => s.id !== 'orphan') };
  const out = buildSessionsPayload(res, 'name', { onlyWindow: true, configHost: HERE });
  assert.ok(!out.groups.some(g => g.key === 'nowindow'));
});

test('живые без окна — и когда окон нет ни у кого', () => {
  // Группы «Active sessions» тогда нет вовсе, а секция без окна остаётся.
  const res = { ...ORPHAN_STATE, sessions: ORPHAN_STATE.sessions.filter(s => s.id !== 'live-win') };
  const out = buildSessionsPayload(res, 'name', { onlyWindow: true, configHost: HERE });
  assert.deepStrictEqual(out.groups.map(g => g.key), ['nowindow', 'past']);
});

test('Claude Desktop и зелий в секцию без окна не уходят', () => {
  // Приложение считается окном (глиф `c`), у зелия окна не бывает никогда и
  // своя группа — поведение обоих не меняется.
  const res = {
    ok: true,
    sessions: [
      { id: 'app-1', title: 'В приложении', cwd: '/home/user/a', live: true, entrypoint: 'claude-desktop' },
    ],
    zellij: [{ name: 'home', created: 50 }],
  };
  const out = buildSessionsPayload(res, 'name', { onlyWindow: true });
  assert.ok(!out.groups.some(g => g.key === 'nowindow'), out.groups.map(g => g.key).join(' '));
  assert.deepStrictEqual(out.groups.find(g => g.key === 'live').sessions.map(s => s.id), ['app-1']);
  assert.ok(out.groups.some(g => g.key === 'zellij'));
});

test('зелийные сессии идут своей группой, и она последняя', () => {
  const res = {
    ok: true,
    sessions: [
      { id: 'a', title: 'жив', live: true, agent: { state: 'active', updated: 100 } },
      { id: 'b', title: 'мёртв', live: false },
    ],
    zellij: [{ name: 'home', created: 50, agents: 0 }],
  };
  const out = buildSessionsPayload(res, 'recent');
  const labels = out.groups.map(g => g.label);
  assert.strictEqual(labels[labels.length - 1], 'Zellij');
  const last = out.groups[out.groups.length - 1].sessions;
  assert.strictEqual(last.length, 1);
  assert.strictEqual(last[0].kind, 'zellij');
  // Живая группа не должна их всосать: у строки live: true, и без явной
  // ветки она встала бы среди работающих агентов.
  assert.ok(!out.groups[0].sessions.some(s => s.kind === 'zellij'));
});

test('без зелийных сессий группы не появляется вовсе', () => {
  const res = { ok: true, sessions: [{ id: 'a', title: 'жив', live: true }], zellij: [] };
  const out = buildSessionsPayload(res, 'recent');
  assert.ok(!out.groups.some(g => g.label.startsWith('Zellij')));
});

test('отсев onlyLive и onlyWindow зелийных строк не касается', () => {
  // Оба отсева про сессии агента: у зелийной строки окна нет никогда, и
  // onlyWindow вычистил бы весь режим.
  const res = {
    ok: true,
    sessions: [{ id: 'a', title: 'жив', live: true }],
    zellij: [{ name: 'home', created: 50 }],
  };
  const out = buildSessionsPayload(res, 'recent', { onlyWindow: true });
  assert.ok(out.groups.some(g => g.label === 'Zellij'));
});

// ── живые сессии делятся по машине окна ─────────────────────────────────────
//
// «Своё/чужое» у строки одно — машина её окна (поле windowHost, ставит
// buildSessionList). Оно же решает, поднимет ли Enter окно или откроет
// терминал, так что деление списка отвечает на тот же вопрос, что и Enter.
const TWO_HOSTS = {
  ok: true,
  seen: {},
  windowHost: 'win-host',
  windowPid: 7,
  sessions: [
    { id: 'here', title: 'Тут', cwd: '/home/user/a', live: true,
      window: { host: 'win-host', pid: 7 } },
    { id: 'there', title: 'Там', cwd: '/home/user/b', live: true,
      window: { host: 'mac-host', pid: 9 } },
    { id: 'nowhere', title: 'Без окна', cwd: '/home/user/c', live: true },
  ],
};

test('живые сессии делятся на свои и чужие по машине окна', () => {
  const payload = buildSessionsPayload(TWO_HOSTS, 'name', { configHost: 'win-host' });
  assert.deepStrictEqual(payload.groups.map(g => g.label),
    ['Active local sessions', 'Active on mac-host']);
  // Сессия без окна — своя: чужой её делает только названная чужая машина.
  const local = payload.groups[0].sessions.map(s => s.id).sort();
  assert.deepStrictEqual(local, ['here', 'nowhere']);
  assert.deepStrictEqual(payload.groups[1].sessions.map(s => s.id), ['there']);
});

test('без единого чужого окна группа остаётся одна и называется как раньше', () => {
  // На машине с одним трекером делить нечего, и «Active local sessions» без
  // пары читалось бы вопросом «а где тогда остальные».
  const payload = buildSessionsPayload(RAW, 'name', { onlyLive: true, configHost: 'win-host' });
  assert.deepStrictEqual(payload.groups.map(g => g.label), ['Active sessions']);
});

test('когда своих живых нет, пустая группа не заводится', () => {
  const onlyThere = {
    ...TWO_HOSTS,
    sessions: TWO_HOSTS.sessions.filter(s => s.id === 'there'),
  };
  const payload = buildSessionsPayload(onlyThere, 'name', { configHost: 'win-host' });
  assert.deepStrictEqual(payload.groups.map(g => g.label), ['Active on mac-host']);
});

// Трекеров несколько, и «чужое» перестало быть одним местом: сессия на соседнем
// маке и сессия на сервере — это два разных «дотуда», и общая группа отвечала
// бы на вопрос «где она» словом «не здесь».
const MANY_HOSTS = {
  ok: true,
  seen: {},
  windowHost: 'win-host',
  windowPid: 7,
  sessions: [
    { id: 'here', title: 'Тут', cwd: '/home/user/a', live: true,
      window: { host: 'win-host', pid: 7 } },
    // Порядок в ответе агрегатора — не алфавитный намеренно: сортировку групп
    // проверяет как раз он.
    { id: 'z1', title: 'Зета', cwd: '/home/user/b', live: true,
      window: { host: 'zeta-host', pid: 9 } },
    { id: 'a1', title: 'Альфа', cwd: '/home/user/c', live: true,
      window: { host: 'alpha-host', pid: 10 } },
    { id: 'z2', title: 'Зета вторая', cwd: '/home/user/d', live: true,
      window: { host: 'zeta-host', pid: 11 } },
  ],
};

test('чужие живые сессии делятся по машинам, своя группа впереди', () => {
  const payload = buildSessionsPayload(MANY_HOSTS, 'name', { configHost: 'win-host' });
  assert.deepStrictEqual(payload.groups.map(g => g.label),
    ['Active local sessions', 'Active on alpha-host', 'Active on zeta-host']);
  assert.deepStrictEqual(payload.groups[2].sessions.map(s => s.id), ['z1', 'z2']);
});

test('чужая группа помечена полем, а не заголовком', () => {
  // По этой пометке список склеивает чужие группы обратно в один блок.
  // Разбирай он заголовок, имя машины в нём стало бы форматом, который нельзя
  // менять, — а это данные, приехавшие с чужой машины.
  const payload = buildSessionsPayload(MANY_HOSTS, 'name', { configHost: 'win-host' });
  assert.deepStrictEqual(payload.groups.map(g => g.remote === true),
    [false, true, true]);
  assert.deepStrictEqual(payload.groups.map(g => g.host || ''),
    ['', 'alpha-host', 'zeta-host']);
});

test('единственная группа живых чужой не считается', () => {
  // Пометка идёт от деления: делить нечего — и склеивать нечего, блок
  // остаётся тем же, что и группа.
  const payload = buildSessionsPayload(RAW, 'name', { onlyLive: true, configHost: 'win-host' });
  assert.strictEqual(payload.groups[0].remote, false);
});

test('мёртвые сессии делению не подлежат', () => {
  // Они группируются по рабочим столам, и это деление другого рода: там вопрос
  // «где она стояла», а не «дотянусь ли я до неё сейчас».
  const dead = {
    ...TWO_HOSTS,
    sessions: [{ id: 'gone', title: 'Ушла', cwd: '/home/user/a', live: false,
      window: { host: 'mac-host', pid: 9 } }],
  };
  const payload = buildSessionsPayload(dead, 'name', { configHost: 'win-host' });
  assert.ok(!payload.groups.some(g => /Active/.test(g.label)), payload.groups.map(g => g.label));
});

test('ключ группы стабилен, а счёт из заголовка убран', () => {
  // Ключ — то, по чему помнится свёрнутость секции. Считайся он от заголовка
  // со счётом, уснувшая сессия меняла бы ключ и сбрасывала бы состояние.
  const live = (id) => ({ id, label: id, cwd: `/w/${id}`, live: true });
  const one = groupSessions([live('a')]);
  const two = groupSessions([live('a'), live('b')]);
  assert.strictEqual(one[0].key, 'live');
  assert.strictEqual(two[0].key, 'live');
  assert.strictEqual(one[0].label, 'Active sessions');
  assert.strictEqual(two[0].label, 'Active sessions');
});

test('ключи чужих групп, истории и зелия', () => {
  const row = (id, extra) => ({ id, label: id, cwd: `/w/${id}`, live: true, ...extra });
  const groups = groupSessions([
    row('a'),
    row('x', { windowHost: 'alpha-host' }),
    row('old', { live: false }),
    row('z', { kind: 'zellij' }),
  ]);
  const byKey = Object.fromEntries(groups.map(g => [g.key, g.label]));
  assert.strictEqual(byKey['live'], 'Active local sessions');
  assert.strictEqual(byKey['remote:alpha-host'], 'Active on alpha-host');
  assert.strictEqual(byKey['past'], 'History');
  assert.strictEqual(byKey['zellij'], 'Zellij');
});

test('чужие машины идут по свежести, свежая первой', () => {
  // Машина, на которой только что говорили, должна стоять сверху. Раньше
  // порядок был алфавитным, и `zeta-host` с полуминутной сессией уходил вниз
  // под `alpha-host`, где последний раз говорили час назад.
  const now = Math.floor(Date.now() / 1000);
  const row = (id, host, ago) => ({
    id, label: id, cwd: `/w/${id}`, live: true,
    windowHost: host, lastActivity: now - ago,
  });
  const groups = groupSessions([
    row('a', 'alpha-host', 3600),
    row('z', 'zeta-host', 30),
  ]);
  assert.deepStrictEqual(
    groups.filter(g => g.remote).map(g => g.key),
    ['remote:zeta-host', 'remote:alpha-host'],
  );
});

test('на равной свежести машины разводятся по имени', () => {
  // Иначе две одинаково свежие менялись бы местами от опроса к опросу — тот же
  // класс дрожания, из-за которого свежесть меряется минутами, а не секундами.
  const now = Math.floor(Date.now() / 1000);
  const row = (id, host) => ({
    id, label: id, cwd: `/w/${id}`, live: true,
    windowHost: host, lastActivity: now,
  });
  const groups = groupSessions([row('z', 'zeta-host'), row('a', 'alpha-host')]);
  assert.deepStrictEqual(
    groups.filter(g => g.remote).map(g => g.key),
    ['remote:alpha-host', 'remote:zeta-host'],
  );
});

// ── карточка на окно: id больше не уникален ─────────────────────────────────
//
// Сессию с двумя окнами buildSessionList превращает в две карточки с общим
// id — одна карточка со своим окном, вторая с чужим. tieBreak и группировка
// обязаны различать их без дрожи.

test('тай-брейк разводит карточки одной сессии по машине окна', () => {
  // Имя и id у карточек одной сессии совпадают всегда — их развела бы только
  // машина окна. Без неё compareSessions вернул бы 0, и пара менялась бы
  // местами от тика к тику вместе с порядком, в котором агрегатор шлёт окна.
  const own = { id: 'twin', label: 'x', windowHost: '' };
  const foreign = { id: 'twin', label: 'x', windowHost: 'mac-host' };
  assert.notStrictEqual(compareSessions(own, foreign, 'name'), 0);
  // Порядок стабилен независимо от того, кто передан первым.
  assert.strictEqual(
    compareSessions(own, foreign, 'name'),
    -compareSessions(foreign, own, 'name'),
  );
});

test('карточки сессии с окнами на своей и на чужой машине попадают в разные группы', () => {
  // Ревью нашло: строка с местным и чужим окном уезжала в блок чужой машины
  // целиком. После карточки-на-окно это чинится само — у каждой карточки
  // своё windowHost, — и тест это подтверждает, а не полагается на слово.
  const res = {
    ok: true,
    seen: {},
    sessions: [{
      id: 'twin', title: 'На двух машинах', cwd: '/home/user/a', live: true,
      windows: [
        { host: 'win-host', pid: 7, focusedAt: 5 },
        { host: 'mac-host', pid: 9, focusedAt: 3 },
      ],
    }],
  };
  const payload = buildSessionsPayload(res, 'name', { configHost: 'win-host' });
  assert.deepStrictEqual(payload.groups.map(g => g.label),
    ['Active local sessions', 'Active on mac-host']);
  assert.strictEqual(payload.groups[0].sessions.length, 1);
  assert.strictEqual(payload.groups[0].sessions[0].windowHost, '');
  assert.strictEqual(payload.groups[1].sessions.length, 1);
  assert.strictEqual(payload.groups[1].sessions[0].windowHost, 'mac-host');
  // Обе карточки несут один и тот же id сессии.
  assert.strictEqual(payload.groups[0].sessions[0].id, 'twin');
  assert.strictEqual(payload.groups[1].sessions[0].id, 'twin');
});

// ── activeFilters: спрошенное перебивает отобранное ────────────────────────

test('без запроса и без префикса отсевы остаются как есть', () => {
  assert.deepStrictEqual(
    activeFilters({ mode: 'sessions', query: '', onlyLive: true, onlyWindow: true, hideDesktop: true, hideStale: true }),
    { onlyLive: true, onlyWindow: true, hideDesktop: true, hideStale: true },
  );
  assert.deepStrictEqual(
    activeFilters({ mode: 'sessions', query: '', onlyLive: false, onlyWindow: false, hideDesktop: false, hideStale: false }),
    { onlyLive: false, onlyWindow: false, hideDesktop: false, hideStale: false },
  );
});

test('непустой запрос снимает все отсевы', () => {
  // Искали сессию, а не отбор. Отсев при поиске молчит: найденного просто нет
  // в списке, и почему — не сказано ни словом.
  assert.deepStrictEqual(
    activeFilters({ mode: 'sessions', query: 'ccfzf', onlyLive: true, onlyWindow: true, hideDesktop: true, hideStale: true }),
    { onlyLive: false, onlyWindow: false, hideDesktop: false, hideStale: false },
  );
});

test('пробелы запросом не считаются', () => {
  // Иначе случайно нажатый пробел молча снимал бы отсевы, и человек видел бы
  // другой список, ничего не набрав.
  assert.deepStrictEqual(
    activeFilters({ mode: 'sessions', query: '   ', onlyLive: true, onlyWindow: true, hideDesktop: true, hideStale: true }),
    { onlyLive: true, onlyWindow: true, hideDesktop: true, hideStale: true },
  );
});

test('любой префикс режима снимает отсевы и на пустом запросе', () => {
  // Оговорок по режимам нет намеренно: `/p` и `/s` сессий не касаются вовсе, а
  // `/l` и `/r` живые по построению — таблица «какой режим что отменяет» была
  // бы вторым списком рядом с PREFIXES и разошлась бы с ним на первой правке.
  for (const mode of ['local', 'remote', 'history', 'projects', 'snapshots']) {
    assert.deepStrictEqual(
      activeFilters({ mode, query: '', onlyLive: true, onlyWindow: true, hideDesktop: true, hideStale: true }),
      { onlyLive: false, onlyWindow: false, hideDesktop: false, hideStale: false },
      `режим ${mode}`,
    );
  }
});

// searchDesktop — исключение из правила для одного отсева (Стас 22.11, решение
// B): сессии Claude Desktop мешают в поиске и в `/h`, а галка списка решает
// только за обычный список.
test('searchDesktop: false прячет Desktop при запросе, даже если галка списка его показывает', () => {
  assert.strictEqual(
    activeFilters({ query: 'x', hideDesktop: false, searchDesktop: false }).hideDesktop, true);
});

test('searchDesktop: false прячет Desktop и в /h', () => {
  assert.strictEqual(
    activeFilters({ mode: 'history', query: '', searchDesktop: false }).hideDesktop, true);
});

test('без запроса searchDesktop не участвует', () => {
  assert.strictEqual(
    activeFilters({ query: '', hideDesktop: false, searchDesktop: false }).hideDesktop, false);
});

test('searchDesktop по умолчанию — поиск показывает Desktop', () => {
  // Ключа нет — как true: сегодняшнее поведение у всех, кто его не трогал.
  assert.strictEqual(activeFilters({ query: 'x', hideDesktop: true }).hideDesktop, false);
});

test('пустой вход не роняет и не выдумывает отсевов', () => {
  // Зовётся она из regroup, а тот бывает позван и до первого ответа.
  assert.deepStrictEqual(activeFilters(),
    { onlyLive: false, onlyWindow: false, hideDesktop: false, hideStale: false });
  assert.deepStrictEqual(activeFilters({}),
    { onlyLive: false, onlyWindow: false, hideDesktop: false, hideStale: false });
});

test('без запроса hideStale держится', () => {
  assert.strictEqual(activeFilters({ query: '', hideStale: true }).hideStale, true);
});

// Стас 16.11.2026: «в history нет иконок проектов». Причина — форма ответа,
// который страница отдаёт сюда: regroup в sessions.html пересобирает его из
// четырёх полей (sessions, seen, windowHost, windowPid), и ни `projects`, ни
// `windowHosts` в нём нет — иконкам проекта и короне взяться было неоткуда.
// Тест сверяет ровно эту форму: карта иконок приезжает опцией `icons`.
test('история берёт иконку проекта из opts.icons, когда ответ пересобран страницей', () => {
  const pageShaped = {
    ok: true, seen: {}, windowHost: 'win-host', windowPid: 7,
    sessions: [
      { id: 'h', title: 'head', cwd: '/home/user/a', live: false },
      { id: 'c', title: 'child', cwd: '/home/user/a', live: false, headId: 'h' },
      { id: 'x', title: 'чужой каталог', cwd: '/home/user/zzz', live: false },
    ],
  };
  const icons = { projects: new Map([['/home/user/a', 'X:\\i\\a.ico']]), head: 'X:\\r\\crown.ico' };
  const rows = buildSessionsPayload(pageShaped, 'recent', { configHost: 'win-host', icons })
    .groups.flatMap(g => g.sessions);
  const icon = id => rows.find(r => r.id === id).windowIcon;
  assert.strictEqual(icon('h'), 'X:\\r\\crown.ico');
  assert.strictEqual(icon('c'), 'X:\\i\\a.ico');
  assert.strictEqual(icon('x'), '');
});

// ── вход buildSessionsPayload из regroup ────────────────────────────────────
//
// Тесты выше зовут buildSessionsPayload с настоящим ответом агрегатора, а окно
// подаёт ему не ответ, а то, что из него собрал regroup(). Собирал он новый
// объект поимённо, и поле, не названное там, до списка не доезжало: так
// пропадала группа Zellij целиком (`res.zellij` — undefined). Сборка теперь
// живёт здесь, payloadSource; сторож самой дороги окна — в row-contract.test.js,
// где исполняется настоящий regroup().

test('payloadSource доносит до списка всё, что пришло в ответе, — и зелийные сессии тоже', () => {
  const state = {
    sessions: [{ id: 'a', title: 'жив', live: true }],
    zellij: [{ name: 'home', created: 50 }],
    windowHost: 'win', windowPid: 7,
  };
  const src = payloadSource(state, { a: 1 });
  assert.strictEqual(src.ok, true);
  assert.deepStrictEqual(src.seen, { a: 1 });
  assert.strictEqual(src.windowHost, 'win');
  assert.strictEqual(src.windowPid, 7);
  const out = buildSessionsPayload(src, 'recent');
  const z = out.groups.find(g => g.key === 'zellij');
  assert.ok(z, 'группы Zellij нет: ' + out.groups.map(g => g.key).join(' '));
  assert.deepStrictEqual(z.sessions.map(s => s.id), ['zellij:home']);
});

test('payloadSource до первого ответа даёт пустой, но рабочий список', () => {
  // regroup зовут и раньше первого опроса (клавиши проектов приходят из
  // setup()), когда lastState ещё `{}`.
  const out = buildSessionsPayload(payloadSource({}, {}), 'recent');
  assert.strictEqual(out.ok, true);
  assert.ok(Array.isArray(out.groups));
});


// ── Группировка живых по типу проекта (groupByProjectType) ────────────────

const TYPED = [
  row({ id: 'wa', live: true, projectType: 'work', windowHost: '' }),
  row({ id: 'wb', live: true, projectType: 'work', windowHost: 'host-b' }),
  row({ id: 'h', live: true, projectType: 'home', windowHost: '' }),
  row({ id: 'al', live: true, projectType: 'alpha', windowHost: 'host-b' }),
  row({ id: 'u', live: true, projectType: '', windowHost: 'host-b' }),
  row({ id: 'old', live: false, projectType: 'work' }),
];

test('без опции группировка ровно прежняя', () => {
  // Сторож анти-цели: выключенная галка не меняет раскладку ни на бит.
  const sessions = TYPED.map(s => ({ ...s }));
  assert.deepStrictEqual(groupSessions(sessions.map(s => ({ ...s })), 'recent', {}),
    groupSessions(sessions.map(s => ({ ...s })), 'recent', { groupBy: 'machine' }));
  const keys = groupSessions(sessions, 'recent', {}).map(g => g.key);
  assert.deepStrictEqual(keys, ['live', 'remote:host-b', 'past']);
});

test('с опцией живые — секциями по типу, машины вместе, порядок work, home, прочие, untyped', () => {
  const groups = groupSessions(TYPED.map(s => ({ ...s })), 'recent', { groupBy: 'projectType' });
  assert.deepStrictEqual(groups.map(g => g.key), ['type:work', 'type:home', 'type:alpha', 'type:untyped', 'past']);
  assert.deepStrictEqual(groups.map(g => g.label), ['work', 'home', 'alpha', 'untyped', 'History']);
  const work = groups.find(g => g.key === 'type:work');
  assert.deepStrictEqual(work.sessions.map(s => s.id).sort(), ['wa', 'wb']);
  assert.ok(groups.filter(g => g.key.startsWith('type:')).every(g => g.typeBlock === true && g.remote === false));
  // История по типу не делится.
  assert.deepStrictEqual(groups.find(g => g.key === 'past').sessions.map(s => s.id), ['old']);
});

test('с опцией живые без окна (onlyWindow) — за последней типовой секцией', () => {
  const sessions = [
    row({ id: 'w', live: true, projectType: 'work', window: { host: 'h' } }),
    row({ id: 'bare', live: true, projectType: 'work', window: null }),
  ];
  const groups = groupSessions(sessions, 'recent', { groupBy: 'projectType', onlyWindow: true });
  assert.deepStrictEqual(groups.map(g => g.key), ['type:work', 'nowindow']);
});

test('buildSessionsPayload подаёт groupByProjectType в groupSessions', () => {
  const res = { ok: true, seen: {}, sessions: [{ id: 'a', title: 'A', cwd: '/p/a', live: true, projectType: 'home' }] };
  const on = buildSessionsPayload(res, 'recent', { groupBy: 'projectType' });
  assert.deepStrictEqual(on.groups.map(g => g.key), ['type:home']);
  const off = buildSessionsPayload(res, 'recent', {});
  assert.deepStrictEqual(off.groups.map(g => g.key), ['live']);
});

// ── Свой порядок типов (order.types в ui.json) ─────────────────────────────

const typeKeys = (typeOrder) => groupSessions(TYPED.map(s => ({ ...s })), 'recent',
  { groupBy: 'projectType', typeOrder })
  .filter(g => g.typeBlock).map(g => g.label);

test('сохранённый порядок типов перебивает зашитый', () => {
  assert.deepStrictEqual(typeKeys(['alpha', 'home', 'work', 'untyped']), ['alpha', 'home', 'work', 'untyped']);
});

test('типы, которых нет в сохранённом порядке, — за названными по прежнему правилу', () => {
  // home и work не двигали: встают после alpha, в зашитом порядке.
  assert.deepStrictEqual(typeKeys(['alpha']), ['alpha', 'work', 'home', 'untyped']);
});

test('untyped остаётся последней, пока её не поставили выше другого типа', () => {
  // После любого переноса в файл уходят все видимые типы, untyped тоже.
  // Новый тип при этом не должен вставать за untyped: её место — хвост.
  assert.deepStrictEqual(typeKeys(['home', 'work', 'untyped']), ['home', 'work', 'alpha', 'untyped']);
  // Человек сам поднял untyped выше — её место уважается.
  assert.deepStrictEqual(typeKeys(['untyped', 'home']), ['untyped', 'home', 'work', 'alpha']);
});

test('тип из сохранённого порядка, которого сейчас нет, секции не заводит', () => {
  assert.deepStrictEqual(typeKeys(['gone', 'home']), ['home', 'work', 'alpha', 'untyped']);
});

test('buildSessionsPayload подаёт typeOrder в groupSessions', () => {
  const res = { ok: true, seen: {}, sessions: [
    { id: 'a', title: 'A', cwd: '/p/a', live: true, projectType: 'home' },
    { id: 'b', title: 'B', cwd: '/p/b', live: true, projectType: 'work' },
  ] };
  const out = buildSessionsPayload(res, 'recent', { groupBy: 'projectType', typeOrder: ['home', 'work'] });
  assert.deepStrictEqual(out.groups.map(g => g.key), ['type:home', 'type:work']);
});

test('untyped, поставленная первой, не уезжает в хвост, когда её соседа сейчас нет', () => {
  // ['untyped', 'gone']: живых gone нет, work/home/alpha не названы. Правило
  // хвоста смотрит на исходный порядок — untyped там не последняя.
  assert.deepStrictEqual(typeKeys(['untyped', 'gone']), ['untyped', 'work', 'home', 'alpha']);
});

// ── Дети в дереве родителя при группировке по типу (часть 5) ──────────────
// Решение Стаса 27.11.2026: ребёнок стоит в секции типа своего head, даже
// если тип его проекта другой. Тип для группировки — тип корня дерева
// (родство по правилу nestByHead, среди живых строк); свой projectType строки
// не меняется и показывается как раньше.

const typeOf = (groups, id) => (groups.find(g => g.typeBlock && g.sessions.some(s => s.id === id)) || {}).label;
const byType = sessions => groupSessions(sessions, 'recent', { groupBy: 'projectType' });

test('ребёнок другого типа стоит в секции своего head', () => {
  const groups = byType([
    row({ id: 'head', title: 'tg-gate-head', live: true, projectType: 'home' }),
    row({ id: 'child', title: 'co-tg-gate', live: true, projectType: 'work', headId: 'head', head: 'tg-gate-head' }),
  ]);
  assert.strictEqual(typeOf(groups, 'head'), 'home');
  assert.strictEqual(typeOf(groups, 'child'), 'home');
  assert.ok(!groups.some(g => g.key === 'type:work'), 'секция work завелась ради ребёнка');
  const child = groups.find(g => g.key === 'type:home').sessions.find(s => s.id === 'child');
  assert.strictEqual(child.projectType, 'work', 'свой тип строки не меняется');
});

test('внук идёт за корнем, а не за своим родителем', () => {
  const groups = byType([
    row({ id: 'root', title: 'root', live: true, projectType: 'home' }),
    row({ id: 'mid', title: 'mid', live: true, projectType: 'alpha', headId: 'root' }),
    row({ id: 'leaf', title: 'leaf', live: true, projectType: 'work', headId: 'mid' }),
  ]);
  assert.deepStrictEqual(['root', 'mid', 'leaf'].map(id => typeOf(groups, id)), ['home', 'home', 'home']);
});

test('родство по имени head, без headId, — тот же итог', () => {
  const groups = byType([
    row({ id: 'head', title: 'tg-gate-head', live: true, projectType: 'home' }),
    row({ id: 'child', title: 'co-tg-gate', live: true, projectType: 'work', head: 'tg-gate-head' }),
  ]);
  assert.strictEqual(typeOf(groups, 'child'), 'home');
});

test('head не среди живых — ребёнок по своему типу', () => {
  const groups = byType([
    row({ id: 'head', title: 'tg-gate-head', live: false, projectType: 'home' }),
    row({ id: 'child', title: 'co-tg-gate', live: true, projectType: 'work', headId: 'head' }),
  ]);
  assert.strictEqual(typeOf(groups, 'child'), 'work');
});

test('head в секции без окна (onlyWindow) — ребёнок по своему типу', () => {
  const groups = groupSessions([
    row({ id: 'head', title: 'h', live: true, projectType: 'home', window: null }),
    row({ id: 'child', title: 'c', live: true, projectType: 'work', headId: 'head', window: { host: 'x' } }),
  ], 'recent', { groupBy: 'projectType', onlyWindow: true });
  assert.strictEqual(typeOf(groups, 'child'), 'work');
});

test('корень без типа уводит в untyped всё дерево', () => {
  const groups = byType([
    row({ id: 'root', title: 'root', live: true, projectType: '' }),
    row({ id: 'child', title: 'child', live: true, projectType: 'work', headId: 'root' }),
  ]);
  assert.strictEqual(typeOf(groups, 'child'), 'untyped');
});

// Цикл разрывается так же, как в дереве: первый узел цикла остаётся корнем,
// второй — его ребёнком. Секция обязана совпасть с тем, что дерево покажет.
test('цикл в данных — разрыв как в дереве, без зависания', () => {
  const groups = byType([
    row({ id: 'a', title: 'a', live: true, projectType: 'home', headId: 'b' }),
    row({ id: 'b', title: 'b', live: true, projectType: 'work', headId: 'a' }),
  ]);
  assert.strictEqual(typeOf(groups, 'a'), 'home');
  assert.strictEqual(typeOf(groups, 'b'), 'home');
});

test('карточки одной сессии ребёнка — обе в типе корня', () => {
  const groups = byType([
    row({ id: 'head', title: 'h', live: true, projectType: 'home' }),
    row({ id: 'child', title: 'c', live: true, projectType: 'work', headId: 'head', window: { id: 1 } }),
    row({ id: 'child', title: 'c', live: true, projectType: 'work', headId: 'head', window: { id: 2 } }),
  ]);
  const home = groups.find(g => g.key === 'type:home');
  assert.strictEqual(home.sessions.filter(s => s.id === 'child').length, 2);
});

// ── Snooze ──────────────────────────────────────────────────────────────────

test('groupSessions выносит отложенные локальные живые в live.snoozed, в том числе при 0 обычных', () => {
  const isSnoozed = r => r.id === 's1' || r.id === 's2';
  const groups = groupSessions([
    row({ id: 'a', label: 'a', live: true, lastActivity: 500 }),
    row({ id: 's1', label: 's1', live: true, lastActivity: 300 }),
    row({ id: 's2', label: 's2', live: true, lastActivity: 600 }),
    row({ id: 'rem', label: 'rem', live: true, windowHost: 'other-host', lastActivity: 400 }),
  ], 'recent', { isSnoozed });
  const live = groups.find(g => g.key === 'live');
  assert.deepStrictEqual(live.sessions.map(s => s.id), ['a']);
  assert.deepStrictEqual(live.snoozed.map(s => s.id), ['s2', 's1']);

  // Если все локальные отложены, live всё равно создаётся с пустым sessions и непустым snoozed.
  const onlySnoozed = groupSessions([
    row({ id: 's1', label: 's1', live: true }),
  ], 'recent', { isSnoozed });
  assert.strictEqual(onlySnoozed.length, 1);
  assert.strictEqual(onlySnoozed[0].key, 'live');
  assert.deepStrictEqual(onlySnoozed[0].sessions, []);
  assert.deepStrictEqual(onlySnoozed[0].snoozed.map(s => s.id), ['s1']);
});

test('groupSessions в режиме groupBy: projectType добавляет секцию snoozed в тот же typeBlock', () => {
  const isSnoozed = r => r.id === 's1';
  const groups = groupSessions([
    row({ id: 'a', label: 'a', live: true, projectType: 'work' }),
    row({ id: 's1', label: 's1', live: true, projectType: 'work' }),
  ], 'recent', { groupBy: 'projectType', isSnoozed });
  assert.deepStrictEqual(groups.map(g => g.key), ['type:work', 'snoozed']);
  const sn = groups[1];
  assert.strictEqual(sn.label, 'Snoozed');
  assert.strictEqual(sn.typeBlock, true);
  assert.deepStrictEqual(sn.sessions.map(s => s.id), ['s1']);
});

test('buildSessionsPayload при hideStale сохраняет отложенные локальные живые в Snoozed', () => {
  const raw = {
    ok: true,
    seen: {},
    sessions: [
      { id: 'dim', title: 'dim', cwd: '/p/a', live: true },
      { id: 'sn', title: 'sn', cwd: '/p/b', live: true },
      { id: 'bright', title: 'bright', cwd: '/p/c', live: true },
    ],
  };
  const payload = buildSessionsPayload(raw, 'name', {
    hideStale: true,
    isDimmed: r => r.id === 'dim' || r.id === 'sn',
    isSnoozed: r => r.id === 'sn',
  });
  const live = payload.groups.find(g => g.key === 'live');
  assert.deepStrictEqual(live.sessions.map(s => s.id), ['bright']);
  assert.deepStrictEqual(live.snoozed.map(s => s.id), ['sn']);
});


// ── Closed ──────────────────────────────────────────────────────────────────

const CLOSED_RAW = {
  ok: true,
  seen: {},
  sessions: [
    { id: 'a', title: 'a', cwd: '/p/a', live: true, projectType: 'work' },
    { id: 'sn', title: 'sn', cwd: '/p/b', live: true, projectType: 'work' },
    { id: 'c', title: 'c', cwd: '/p/c', live: false },
    { id: 'old', title: 'old', cwd: '/p/d', live: false },
  ],
};
const isSnoozed = r => r.id === 'sn';
const ids = list => (list || []).map(s => s.id);

test('закрытая с итогом уходит из History в live.closed; с onlyLive и hideStale тоже видна', () => {
  const { groups } = buildSessionsPayload(CLOSED_RAW, 'name', {
    isClosed: r => r.id === 'c', isSnoozed, onlyLive: true, onlyWindow: true,
    hideStale: true, isDimmed: r => r.id === 'c' || r.id === 'sn',
  });
  const live = groups.find(g => g.key === 'live');
  assert.deepStrictEqual(ids(live.closed), ['c']);
  assert.deepStrictEqual(ids(live.snoozed), ['sn']);
  assert.ok(!ids(live.sessions).includes('c'));
  assert.ok(!groups.some(g => g.past), 'в History её нет');
});

test('без живых своих закрытая всё равно создаёт Local sessions', () => {
  const groups = groupSessions([row({ id: 'c', live: false })], 'recent', { isClosed: () => true });
  assert.deepStrictEqual(groups.map(g => [g.key, ids(g.sessions), ids(g.closed)]), [['live', [], ['c']]]);
});

test('при groupBy: projectType closed — отдельная секция перед snoozed', () => {
  const { groups } = buildSessionsPayload(CLOSED_RAW, 'name', {
    isClosed: r => r.id === 'c', isSnoozed, groupBy: 'projectType',
  });
  assert.deepStrictEqual(groups.map(g => g.key), ['type:work', 'closed', 'snoozed', 'past']);
  assert.strictEqual(groups[1].label, 'Closed');
  assert.strictEqual(groups[1].typeBlock, true);
  assert.deepStrictEqual(ids(groups[1].sessions), ['c']);
});

test('без закрытых нет и группы; строка с live: true остаётся среди живых', () => {
  for (const groupBy of ['machine', 'projectType']) {
    for (const isClosed of [() => false, r => r.id === 'a']) {
      const { groups } = buildSessionsPayload(CLOSED_RAW, 'name', { isClosed, groupBy });
      assert.ok(!groups.some(g => g.key === 'closed' || g.closed), groupBy);
      assert.ok(groups.some(g => ids(g.sessions).includes('a') && !g.past));
    }
  }
});

// ── FIFO карточек ────────────────────────────────────────────────────────────
// `fifo` меняет порядок одних живых: история, Closed и Zellij стоят по `sort`.
const { nestByHead } = require('../frontend-src/session-tree');

const sessionsOf = (groups, key) => (groups.find(g => g.key === key) || { sessions: [] }).sessions;
const idsIn = list => list.map(r => r.id);

test('fifo: живые идут по дате создания, ноль в конец, равные — по имени', () => {
  const live = extra => row({ live: true, window: { pid: 1 }, ...extra });
  const rows = [
    live({ id: 'none', label: 'none', createdAt: 0, lastActivity: 999 }),
    live({ id: 'late', label: 'late', createdAt: 300 }),
    live({ id: 'b', label: 'b', createdAt: 100 }),
    live({ id: 'a', label: 'a', createdAt: 100 }),
  ];
  const groups = groupSessions(rows, 'recent', { fifo: true });
  assert.deepStrictEqual(idsIn(sessionsOf(groups, 'live')), ['a', 'b', 'late', 'none']);
});

test('fifo: Snoozed, без окна и чужие машины тоже по дате создания', () => {
  const rows = [
    row({ id: 'w2', label: 'w2', live: true, createdAt: 100 }),
    row({ id: 'w1', label: 'w1', live: true, createdAt: 200 }),
    row({ id: 's2', label: 's2', live: true, createdAt: 100 }),
    row({ id: 's1', label: 's1', live: true, createdAt: 200 }),
    row({ id: 'r2', label: 'r2', live: true, windowHost: 'other', window: { pid: 1 }, createdAt: 100 }),
    row({ id: 'r1', label: 'r1', live: true, windowHost: 'other', window: { pid: 2 }, createdAt: 200 }),
  ];
  const groups = groupSessions(rows, 'newest', {
    fifo: true, onlyWindow: true, isSnoozed: r => r.id.startsWith('s'),
  });
  assert.deepStrictEqual(idsIn(sessionsOf(groups, 'nowindow')), ['w2', 'w1']);
  assert.deepStrictEqual(idsIn(groups.find(g => g.key === 'live').snoozed), ['s2', 's1']);
  assert.deepStrictEqual(idsIn(sessionsOf(groups, 'remote:other')), ['r2', 'r1']);
});

test('fifo не трогает Closed, историю и Zellij', () => {
  const rows = [
    row({ id: 'c1', label: 'c1', createdAt: 100, agentStarted: 100 }),
    row({ id: 'c2', label: 'c2', createdAt: 200, agentStarted: 200 }),
    row({ id: 'h1', label: 'h1', createdAt: 100, agentStarted: 100 }),
    row({ id: 'h2', label: 'h2', createdAt: 200, agentStarted: 200 }),
    row({ id: 'z1', label: 'z1', kind: 'zellij', live: true, createdAt: 100, agentStarted: 100 }),
    row({ id: 'z2', label: 'z2', kind: 'zellij', live: true, createdAt: 200, agentStarted: 200 }),
  ];
  const groups = groupSessions(rows, 'newest', { fifo: true, isClosed: r => r.id.startsWith('c') });
  assert.deepStrictEqual(idsIn(groups.find(g => g.key === 'live').closed), ['c2', 'c1']);
  assert.deepStrictEqual(idsIn(sessionsOf(groups, 'past')), ['h2', 'h1']);
  assert.deepStrictEqual(idsIn(sessionsOf(groups, 'zellij')), ['z2', 'z1']);
});

test('без fifo порядок прежний, а режимы сортировки не менялись', () => {
  const rows = [
    row({ id: 'old', label: 'old', live: true, createdAt: 100, lastActivity: 60 }),
    row({ id: 'fresh', label: 'fresh', live: true, createdAt: 200, lastActivity: 600 }),
  ];
  assert.deepStrictEqual(idsIn(sessionsOf(groupSessions(rows, 'recent'), 'live')), ['fresh', 'old']);
  assert.deepStrictEqual(SORT_MODES, ['cost', 'oldest', 'newest', 'recent', 'name']);
  assert.strictEqual(cycleSort('name'), 'cost');
});

test('fifo и nestByHead: дети стоят под родителем, старшие сверху', () => {
  const live = extra => row({ live: true, ...extra });
  const rows = [
    live({ id: 'kid-new', label: 'kid-new', title: 'kid-new', headId: 'head', createdAt: 300 }),
    live({ id: 'kid-old', label: 'kid-old', title: 'kid-old', headId: 'head', createdAt: 200 }),
    live({ id: 'head', label: 'head', title: 'head', createdAt: 100 }),
  ];
  const groups = groupSessions(rows, 'recent', { fifo: true });
  assert.deepStrictEqual(idsIn(nestByHead(sessionsOf(groups, 'live'))), ['head', 'kid-old', 'kid-new']);
});

test('buildSessionsPayload передаёт fifo в группировку', () => {
  const res = { ...RAW, sessions: [
    { id: 'b', title: 'b', live: true, createdAt: 200 },
    { id: 'a', title: 'a', live: true, createdAt: 100 },
  ] };
  const groups = buildSessionsPayload(res, 'name', { fifo: false }).groups;
  assert.deepStrictEqual(idsIn(sessionsOf(groups, 'live')), ['a', 'b']);
  const byDate = buildSessionsPayload({ ...res, sessions: [
    { id: 'a', title: 'a', live: true, createdAt: 200 },
    { id: 'b', title: 'b', live: true, createdAt: 100 },
  ] }, 'name', { fifo: true }).groups;
  assert.deepStrictEqual(idsIn(sessionsOf(byDate, 'live')), ['b', 'a']);
});

// ── Группировка живых по статусу (groupBy: status) ───────────────────────────
test('groupBy status: секции status:* без пустых, за ними Closed, Snoozed, без окна и история', () => {
  const live = extra => row({ live: true, window: { pid: 1 }, ...extra });
  const rows = [
    live({ id: 'work', label: 'work', agentState: 'active' }),
    live({ id: 'ask', label: 'ask', agentState: 'question' }),
    row({ id: 'closed', label: 'closed' }),
    row({ id: 'snoozed', label: 'snoozed', live: true }),
    row({ id: 'bare', label: 'bare', live: true }),
    row({ id: 'old', label: 'old' }),
  ];
  const groups = groupSessions(rows, 'name', {
    groupBy: 'status', onlyWindow: true,
    isClosed: r => r.id === 'closed', isSnoozed: r => r.id === 'snoozed',
  });
  assert.deepStrictEqual(groups.map(g => g.key),
    ['status:you', 'status:working', 'closed', 'snoozed', 'nowindow', 'past']);
  assert.deepStrictEqual(groups.map(g => g.typeBlock === true), [true, true, true, true, false, false]);
});

test('groupBy status: порядок групп из statusOrder, режим звонка из bellMode', () => {
  const rows = [
    row({ id: 'kid', label: 'kid', live: true, headId: 'gone-elsewhere', agentState: 'review' }),
    row({ id: 'w', label: 'w', live: true, agentState: 'active' }),
  ];
  const keys = opts => groupSessions(rows, 'name', { groupBy: 'status', ...opts }).map(g => g.key);
  assert.deepStrictEqual(keys({ statusOrder: ['working', 'you'] }), ['status:working', 'status:you']);
  assert.deepStrictEqual(keys({ bellMode: 'off' }), ['status:working', 'status:idle']);
});

test('buildSessionsPayload: Mark seen и Mark unread переносят строку в другую группу', () => {
  const res = { ok: true, seen: {}, sessions: [
    { id: 'a', title: 'a', live: true, agent: { state: 'review', updated: 100 } },
  ] };
  const keys = marks => buildSessionsPayload({ ...res, ...marks }, 'name', { groupBy: 'status' })
    .groups.map(g => g.key);
  assert.deepStrictEqual(keys({}), ['status:you']);
  assert.deepStrictEqual(keys({ seen: { a: 101 } }), ['status:idle']);
  assert.deepStrictEqual(keys({ seen: { a: 99 }, unread: { a: 200 } }), ['status:you']);
});

test('отложенная закрытая идёт в Snoozed раньше Closed и переживает onlyLive и hideStale', () => {
  const res = {
    ok: true,
    seen: {},
    sessions: [
      { id: 'c-snoozed', title: 'c-snoozed', cwd: '/p/a', live: false, vendor: 'codex' },
      { id: 'c-wait', title: 'c-wait', cwd: '/p/b', live: false, vendor: 'agy' },
      { id: 'c-hist', title: 'c-hist', cwd: '/p/c', live: false },
    ],
  };
  // c-snoozed одновременно в isClosed и isSnoozed (гонка до ответа closed-waiting): Snoozed побеждает.
  const opts = {
    onlyLive: true,
    hideStale: true,
    isDimmed: r => !r.live,
    isClosed: r => r.id === 'c-snoozed' || r.id === 'c-wait',
    isSnoozed: r => r.id === 'c-snoozed',
  };
  const def = buildSessionsPayload(res, 'name', opts);
  assert.deepStrictEqual(def.groups.map(g => g.key), ['live']);
  assert.deepStrictEqual(def.groups[0].closed.map(s => s.id), ['c-wait']);
  assert.deepStrictEqual(def.groups[0].snoozed.map(s => s.id), ['c-snoozed']);

  for (const groupBy of ['status', 'projectType']) {
    const grouped = buildSessionsPayload(res, 'name', { ...opts, groupBy });
    assert.deepStrictEqual(grouped.groups.map(g => [g.key, g.sessions.map(s => s.id)]), [
      ['closed', ['c-wait']],
      ['snoozed', ['c-snoozed']],
    ], groupBy);
  }
});
