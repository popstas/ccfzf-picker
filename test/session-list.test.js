const { test } = require('node:test');
const assert = require('node:assert');
const { buildSessionList } = require('../frontend-src/session-list');

function state(extra) {
  return Object.assign({
    id: 'a', cwd: '/home/user/x', title: 'Тема', gist: '', doing: '',
    mtime: 100, live: false, frozen: false, kind: 'interactive', parent: '',
    pid: 0, tty: '', tmux: null, agent: null,
  }, extra || {});
}

test('строка собирается из сессии и её записи агента', () => {
  const rows = buildSessionList({
    sessions: [state({ agent: {
      state: 'question', event: 'stop', summary: 'Готово', lastSummary: '',
      prompt: 'сделай', branch: 'feat/x', pr_url: 'https://github.com/o/r/pull/3',
      costUsd: 2, contextPct: 10, updated: 500,
    } })],
    seen: {},
  });
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].agentState, 'question');
  assert.strictEqual(rows[0].agentEvent, 'stop');
  assert.strictEqual(rows[0].agentDescription, 'Готово');
  assert.strictEqual(rows[0].agentPrompt, 'сделай');
  assert.strictEqual(rows[0].branch, 'feat/x');
  assert.strictEqual(rows[0].pr_url, 'https://github.com/o/r/pull/3');
  assert.strictEqual(rows[0].agentCostUsd, 2);
  assert.strictEqual(rows[0].agentContextPct, 10);
  assert.strictEqual(rows[0].lastActivity, 500);
});

// ── Запись, собранная агрегатором из хвоста транскрипта ────────────────────
//
// На машине без хуков — ни на Windows, ни на маке — записи агента раньше не
// было вовсе, и строка вечно показывала серый кружок. Теперь запись есть, но
// написал её не хук, и отличается она полем `source`.

test('состояние из хвоста доезжает до кружка', () => {
  const rows = buildSessionList({
    sessions: [state({ agent: {
      state: 'question', question: 'Merge strategy?', updated: 500,
      source: 'transcript',
    } })],
    seen: {},
  });
  assert.strictEqual(rows[0].agentState, 'question');
  assert.strictEqual(rows[0].agentDescription, 'Merge strategy?');
  assert.strictEqual(rows[0].agentSource, 'transcript');
});

test('запись из хвоста не считается отметкой хука', () => {
  // agentUpdated отвечает ровно на один вопрос — «есть ли что отматывать
  // пунктами Mark seen/Mark unread». У записи из хвоста `updated` непустой, но
  // это время файла, а не отметка агента: отматывать по-прежнему нечего.
  // Прежде вопрос решало отсутствие записи целиком, и с её появлением пункты
  // включились бы там, где не работают.
  const tail = buildSessionList({
    sessions: [state({ agent: { state: 'review', updated: 500, source: 'transcript' } })],
    seen: {},
  });
  assert.strictEqual(tail[0].agentUpdated, 0);
  const hook = buildSessionList({
    sessions: [state({ agent: { state: 'review', updated: 500 } })],
    seen: {},
  });
  assert.strictEqual(hook[0].agentUpdated, 500);
});

test('кружок записи из хвоста гаснет по отметке взгляда', () => {
  // Гашение держится на `updated`, и ноль оставил бы жёлтый вопрос гореть
  // после захода в сессию навсегда. Поэтому ноль подставляется только в
  // agentUpdated, а сама запись время сохраняет.
  const sessions = [state({ agent: {
    state: 'question', updated: 500, source: 'transcript',
  } })];
  assert.strictEqual(buildSessionList({ sessions, seen: {} })[0].agentSeen, false);
  assert.strictEqual(buildSessionList({ sessions, seen: { a: 499 } })[0].agentSeen, false);
  assert.strictEqual(buildSessionList({ sessions, seen: { a: 500 } })[0].agentSeen, true);
});

test('запись из хвоста датирует строку так же, как датировал её файл', () => {
  // `updated` собранной записи — тот же mtime транскрипта, на который строка
  // откатывалась и до её появления. Значит число в колонке возраста не
  // изменилось: правка чинит кружок, а не время.
  const rows = buildSessionList({
    sessions: [state({ mtime: 500, agent: {
      state: 'review', updated: 500, source: 'transcript',
    } })],
    seen: {},
  });
  assert.strictEqual(rows[0].lastActivity, 500);
});

test('клиент сессии доезжает до строки', () => {
  const rows = buildSessionList({
    sessions: [state({ entrypoint: 'claude-desktop' })],
    seen: {},
  });
  assert.strictEqual(rows[0].entrypoint, 'claude-desktop');
});

test('сессия без клиента получает пустую строку, а не undefined', () => {
  // Поля нет у прежних версий агрегатора, и `undefined` уехал бы в стог
  // поиска словом — тем же правилом живёт windowTitle рядом.
  const rows = buildSessionList({ sessions: [state({})], seen: {} });
  assert.strictEqual(rows[0].entrypoint, '');
});

test('фоновые агенты не занимают своей строки', () => {
  const rows = buildSessionList({
    sessions: [
      state({ id: 'p', agent: { updated: 100, summary: 'ушёл в фон' } }),
      state({ id: 'c', kind: 'background', parent: 'p',
              agent: { updated: 200, summary: 'работаю' } }),
    ],
    seen: {},
  });
  assert.deepStrictEqual(rows.map(r => r.id), ['p']);
  assert.strictEqual(rows[0].agentDescription, 'работаю');
  assert.strictEqual(rows[0].agentBackground, true);
  assert.strictEqual(rows[0].agentSessionId, 'c');
});

// agentSeen — «человек это видел», обратное прежнему unread. Полярность
// проверяется с обеих сторон: отметки нет и отметка старше записи — не видел,
// отметка той же секунды — видел (сравнение нестрогое, см. seenSinceUpdate).
test('agentSeen считается по отметке открытия и означает «видел»', () => {
  const sessions = [state({ id: 'a', agent: { updated: 500, summary: 'ответ' } })];
  assert.strictEqual(buildSessionList({ sessions, seen: {} })[0].agentSeen, false);
  assert.strictEqual(buildSessionList({ sessions, seen: { a: 499 } })[0].agentSeen, false);
  assert.strictEqual(buildSessionList({ sessions, seen: { a: 500 } })[0].agentSeen, true);
  assert.strictEqual(buildSessionList({ sessions, seen: { a: 900 } })[0].agentSeen, true);
});

test('отметка открытия попадает в строку', () => {
  const sessions = [state({ id: 'a', agent: { updated: 500 } })];
  assert.strictEqual(buildSessionList({ sessions, seen: { a: 700 } })[0].focusedAt, 700);
  assert.strictEqual(buildSessionList({ sessions, seen: {} })[0].focusedAt, 0);
});

// Отметок о просмотре две, и обе настоящие: своя ставится открытием сессии из
// списка, чужая приезжает от оконного трекера — он видит, что на окно перевели
// взгляд, а пикер про это не знает никак. Побеждает поздняя: «посмотрел» верно
// с той секунды, когда посмотрели, чем бы это ни было — щелчком в списке или
// переходом к окну руками.
test('отметка трекера и своя складываются по максимуму', () => {
  const win = focusedAt => ({ title: 'wt', desktop: 1, lastSeen: 900, focusedAt });
  const sessions = [state({ id: 'a', agent: { updated: 500 }, window: win(700) })];
  assert.strictEqual(buildSessionList({ sessions, seen: {} })[0].focusedAt, 700);
  assert.strictEqual(buildSessionList({ sessions, seen: { a: 400 } })[0].focusedAt, 700);
  assert.strictEqual(buildSessionList({ sessions, seen: { a: 900 } })[0].focusedAt, 900);

  // И то же самое там, где смотрят на кружок.
  const older = [state({ id: 'a', agent: { updated: 500 }, window: win(499) })];
  const newer = [state({ id: 'a', agent: { updated: 500 }, window: win(500) })];
  assert.strictEqual(buildSessionList({ sessions: older, seen: {} })[0].agentSeen, false);
  assert.strictEqual(buildSessionList({ sessions: newer, seen: {} })[0].agentSeen, true);
});

// Агент (`claude-wt session unread`) не дотягивается до seen.json пикера, а
// откат трекерного focusedAt своя отметка пикера перебивала по максимуму.
// unreadAt от трекера перебивает обе, пока новее их; взгляд на окно — новый
// focusedAt — снимает его сам.
test('unreadAt трекера перебивает свою отметку пикера, новый фокус окна снимает', () => {
  const win = (focusedAt, unreadAt) => ({ title: 'wt', desktop: 1, lastSeen: 900, focusedAt, unreadAt });
  const marked = [state({ id: 'a', agent: { state: 'review', updated: 500 }, window: win(499, 800) })];
  const row = buildSessionList({ sessions: marked, seen: { a: 700 } })[0];
  assert.strictEqual(row.focusedAt, 700);
  assert.strictEqual(row.unreadAt, 800);
  assert.strictEqual(row.agentSeen, false);
  // Своя отметка позже unreadAt (открыли из списка после отметки) — видел.
  assert.strictEqual(buildSessionList({ sessions: marked, seen: { a: 801 } })[0].agentSeen, true);
  // Окно вывели вперёд после отметки — видел.
  const focused = [state({ id: 'a', agent: { state: 'review', updated: 500 }, window: win(850, 800) })];
  assert.strictEqual(buildSessionList({ sessions: focused, seen: { a: 700 } })[0].agentSeen, true);
});

// Отметка — у окна карточки: взгляд на одно окно сессии второй карточке её не
// снимает, как и с focusedAt.
test('unreadAt считается по окну своей карточки', () => {
  const sessions = [state({ id: 'a', agent: { state: 'review', updated: 500 }, windows: [
    { host: 'nb', title: 'wt', desktop: 1, lastSeen: 900, focusedAt: 850, unreadAt: 800 },
    { host: 'mac', title: 'wt', desktop: 1, lastSeen: 900, focusedAt: 600, unreadAt: 800 },
  ] })];
  const rows = buildSessionList({ sessions, seen: {} });
  assert.deepStrictEqual(rows.map(r => [r.windowHost, r.agentSeen]), [['nb', true], ['mac', false]]);
});

// Трекера может не быть вовсе (на маке его нет), а прежний трекер поля не
// писал. Строка при этом обязана остаться такой же, как до всей этой затеи.
test('без окна и без отметки трекера считается только своя', () => {
  const sessions = [state({ id: 'a', agent: { updated: 500 }, window: null })];
  assert.strictEqual(buildSessionList({ sessions, seen: { a: 700 } })[0].focusedAt, 700);
  const old = [state({ id: 'a', agent: { updated: 500 },
                       window: { title: 'wt', desktop: null, lastSeen: 900 } })];
  assert.strictEqual(buildSessionList({ sessions: old, seen: { a: 700 } })[0].focusedAt, 700);
  assert.strictEqual(buildSessionList({ sessions: old, seen: {} })[0].focusedAt, 0);
});

// Записи агента нет — сессия не считается ни просмотренной, ни зовущей: звать
// нечему, потому что и кружок, и текст статуса завязаны на пустой agentState
// (это проверяет test/row-contract.test.js на настоящих отрисовщиках).
test('сессия без записи агента не бывает ни просмотренной, ни зовущей', () => {
  const rows = buildSessionList({ sessions: [state({ agent: null })], seen: {} });
  assert.strictEqual(rows[0].agentSeen, false);
  assert.strictEqual(rows[0].agentState, '');
  assert.strictEqual(rows[0].agentEvent, '');
  assert.strictEqual(rows[0].agentDescription, '');
});

test('поля процесса переносятся как есть', () => {
  const rows = buildSessionList({
    sessions: [state({ live: true, pid: 42, tty: '/dev/pts/1', tmux: 'work:2.0' })],
    seen: {},
  });
  assert.strictEqual(rows[0].live, true);
  assert.strictEqual(rows[0].pid, 42);
  assert.strictEqual(rows[0].tty, '/dev/pts/1');
  assert.strictEqual(rows[0].tmux, 'work:2.0');
});

test('пустой список сессий даёт пустой список строк', () => {
  assert.deepStrictEqual(buildSessionList({ sessions: [], seen: {} }), []);
  assert.deepStrictEqual(buildSessionList({}), []);
});

// Фоновый агент отвечает за turnAt/message/question/state — это его работа
// показывается в строке. Но started — про саму строку, а не про того, кто в
// ней сейчас работает: старт принадлежит сессии, и увод в форк его не меняет.
test('agentStarted берётся у самой сессии, а не у фонового агента', () => {
  const rows = buildSessionList({
    sessions: [
      state({ id: 'p', agent: { updated: 100, started: 50, turnAt: 40, summary: 'ушёл в фон' } }),
      state({ id: 'c', kind: 'background', parent: 'p',
              agent: { updated: 200, started: 999, turnAt: 150, summary: 'работаю' } }),
    ],
    seen: {},
  });
  assert.strictEqual(rows[0].agentStarted, 50);
  assert.strictEqual(rows[0].agentTurnAt, 150);
});

test('поля хода, старта и уведомления доезжают до строки', () => {
  const rows = buildSessionList({
    sessions: [state({ agent: {
      state: 'active', updated: 500, turnAt: 400, started: 100,
      message: 'Claude needs your permission to use Bash',
    } })],
    seen: {},
  });
  assert.strictEqual(rows[0].agentTurnAt, 400);
  assert.strictEqual(rows[0].agentStarted, 100);
  assert.strictEqual(rows[0].agentMessage, 'Claude needs your permission to use Bash');
});

// Сессия, поднятая до появления этих полей: ноль и пустая строка значат
// «данных нет», и каждый читатель это переживает — колонка возраста
// откатывается на lastActivity, строки карточки просто не печатаются.
test('без новых полей строка отдаёт умолчания, а не undefined', () => {
  const withAgent = buildSessionList({
    sessions: [state({ agent: { state: 'idle', updated: 500 } })], seen: {},
  })[0];
  assert.strictEqual(withAgent.agentTurnAt, 0);
  assert.strictEqual(withAgent.agentStarted, 0);
  assert.strictEqual(withAgent.agentMessage, '');

  const noAgent = buildSessionList({ sessions: [state({ agent: null })], seen: {} })[0];
  assert.strictEqual(noAgent.agentTurnAt, 0);
  assert.strictEqual(noAgent.agentStarted, 0);
  assert.strictEqual(noAgent.agentMessage, '');
});

// Дата создания сессии — ключ FIFO в карточках. Старый ccfzf поля не шлёт, и
// тогда берётся started: порядок приблизительный, но без ошибок.
test('createdAt: поле сессии, без него agent.started, без обоих ноль', () => {
  const rows = buildSessionList({
    sessions: [
      state({ id: 'new', createdAt: 70, agent: { updated: 500, started: 100 } }),
      state({ id: 'old', agent: { updated: 500, started: 100 } }),
      state({ id: 'bare', agent: null }),
    ],
    seen: {},
  });
  const byId = new Map(rows.map(r => [r.id, r.createdAt]));
  assert.strictEqual(byId.get('new'), 70);
  assert.strictEqual(byId.get('old'), 100);
  assert.strictEqual(byId.get('bare'), 0);
});

// ── машина чужого окна ──────────────────────────────────────────────────────
//
// Пометка ▣ одинакова у своего окна и у окна соседней машины, и по строке было
// не понять, где оно стоит и почему Enter ведёт себя иначе.
function withWindow(win, extra) {
  return buildSessionList(Object.assign({
    sessions: [state({ window: win })],
    seen: {},
    configHost: 'win-host',
  }, extra || {}))[0];
}

test('машина сравнивается без учёта регистра и пробелов', () => {
  // Одна сторона — os.hostname() соседней машины, другая — строка, набранная
  // человеком в конфиге.
  assert.strictEqual(withWindow({ host: ' WIN-Host ', pid: 7 }).windowHost, '');
});

test('чужая машина называется как её написал трекер', () => {
  assert.strictEqual(withWindow({ host: 'Mac-Host', pid: 7 }).windowHost, 'Mac-Host');
});

test('без окна машины нет', () => {
  assert.strictEqual(withWindow(null).windowHost, '');
});

test('на старом агрегаторе машина берётся из верхних полей ответа', () => {
  // Там трекер один, и все окна его; поля host у записи окна нет вовсе.
  const row = withWindow({ pid: 7 }, { state: { windowHost: 'mac-host', windowPid: 7 } });
  assert.strictEqual(row.windowHost, 'mac-host');
});

test('без своей машины в конфиге называются все', () => {
  // Пустое поле в конфиге значит «фокуса не бывает»; раз своей машины пикер не
  // знает, чужими становятся все окна разом — и это верно.
  const row = buildSessionList({
    sessions: [state({ window: { host: 'mac-host', pid: 7 } })], seen: {}, configHost: '',
  })[0];
  assert.strictEqual(row.windowHost, 'mac-host');
});

// ── карточка на окно ────────────────────────────────────────────────────────
//
// Сессию открывают на двух машинах сразу: id один, окон два. Владелец решил
// видеть это двумя карточками — одна встаёт в местный блок списка, вторая в
// блок чужой машины, и у каждой своё время (см. «Дополнение от 2026-08-18:
// карточка на окно» в design.md). Сессия без окон по-прежнему даёт одну
// строку.

test('сессия с двумя окнами даёт две карточки — по одной на окно', () => {
  const rows = buildSessionList({
    sessions: [{ id: 'a', title: 'x', windows: [
      { host: 'mac-host', app: 'kitty', focusedAt: 10 },
      { host: 'windows-box', app: 'WindowsTerminal.exe', focusedAt: 900 },
    ] }],
    seen: {}, state: { sessions: [] }, configHost: 'windows-box',
  });
  assert.strictEqual(rows.length, 2);
  // Обе карточки — одна и та же сессия; различать их ключом строки будет
  // следующая работа (страница и группировка сюда не входят).
  assert.deepStrictEqual(rows.map(r => r.id), ['a', 'a']);
  // Порядок — порядок окон в ответе агрегатора («свежайший взгляд первым»),
  // здесь он не пересчитывается.
  assert.deepStrictEqual(rows.map(r => r.windows[0].host), ['mac-host', 'windows-box']);
});

test('сессия без окон по-прежнему даёт одну строку', () => {
  const rows = buildSessionList({
    sessions: [{ id: 'a', title: 'x', windows: [] }],
    seen: {}, state: { sessions: [] }, configHost: 'windows-box',
  });
  assert.strictEqual(rows.length, 1);
  assert.deepStrictEqual(rows[0].windows, []);
  assert.strictEqual(rows[0].windowHost, '');
});

test('у каждой карточки своя машина: своя пустая, чужая — как написал трекер', () => {
  const rows = buildSessionList({
    sessions: [{ id: 'a', title: 'x', windows: [
      { host: 'mac-host', focusedAt: 0 },
      { host: 'Windows-Box', focusedAt: 0 },
    ] }],
    seen: {}, state: { sessions: [] }, configHost: 'windows-box',
  });
  assert.strictEqual(rows[0].windowHost, 'mac-host');
  // Своя машина по-прежнему названа пустотой: имя пикера в каждой строке шум.
  assert.strictEqual(rows[1].windowHost, '');
});

test('у каждой карточки своё окно, а sessionWindows несёт оба без урезания', () => {
  const rows = buildSessionList({
    sessions: [{ id: 'a', title: 'x', windows: [
      { host: 'mac-host', focusedAt: 10 },
      { host: 'windows-box', focusedAt: 900 },
    ] }],
    seen: {}, state: { sessions: [] }, configHost: 'windows-box',
  });
  assert.deepStrictEqual(rows[0].windows.map(w => w.host), ['mac-host']);
  assert.deepStrictEqual(rows[1].windows.map(w => w.host), ['windows-box']);
  assert.strictEqual(rows[0].window.host, 'mac-host');
  assert.strictEqual(rows[1].window.host, 'windows-box');
  // sessionWindows — полный список у обеих карточек, не только «своё».
  assert.deepStrictEqual(rows[0].sessionWindows.map(w => w.host), ['mac-host', 'windows-box']);
  assert.deepStrictEqual(rows[1].sessionWindows.map(w => w.host), ['mac-host', 'windows-box']);
});

test('у каждой карточки своё время — максимум своей отметки и focusedAt именно этого окна', () => {
  // Раньше отметка складывалась по максимуму всех окон в одной строке; теперь
  // окна разведены по карточкам, и у каждой — максимум своей отметки и
  // focusedAt только её собственного окна.
  const [rowMac, rowWin] = buildSessionList({
    sessions: [{ id: 'a', title: 'x', windows: [
      { host: 'mac-host', focusedAt: 10 },
      { host: 'windows-box', focusedAt: 900 },
    ] }],
    seen: { a: 500 }, state: { sessions: [] }, configHost: 'windows-box',
  });
  assert.strictEqual(rowMac.focusedAt, 500); // max(500, 10)
  assert.strictEqual(rowWin.focusedAt, 900); // max(500, 900)
});

test('карточка несёт заголовок своего окна', () => {
  // Имя окна — то, которым сессию завёл человек; заголовок сессии приезжает из
  // транскрипта и с ним расходится. По имени окна её ищут и опознают, поэтому
  // оно едет в строку отдельным полем, а не достаётся из `window` по месту:
  // читателей у него двое — поиск и разметка имени.
  const rows = buildSessionList({
    sessions: [state({ id: 'a', live: true, title: 'esm-migration', windows: [
      { host: 'mac-host', title: 'tray-build-time', lastSeen: 2, focusedAt: 2 },
      { host: 'windows-box', title: 'tray-build-time', lastSeen: 1, focusedAt: 1 },
    ] })],
    seen: {},
    configHost: 'mac-host',
  });
  assert.strictEqual(rows.length, 2);
  assert.deepStrictEqual(rows.map(r => r.windowTitle), ['tray-build-time', 'tray-build-time']);
});

test('у строки без окна заголовок окна пуст, а не отсутствует', () => {
  // Пустая строка, а не undefined: поле склеивается в стог поиска, и
  // отсутствующее уехало бы туда словом `undefined`.
  const rows = buildSessionList({ sessions: [state({ id: 'a' })], seen: {} });
  assert.strictEqual(rows[0].windowTitle, '');
});

test('окно фонового форка достаётся строке родителя, и та оживает', () => {
  // Фоновое задание уводит работу в форк со своим id, и трекер привязывает
  // окно терминала к нему — id ему называют хуки самого форка. Родитель при
  // этом перестаёт быть живым (процесс ушёл), то есть его строка уезжает в
  // историю, а форка в списке нет вовсе: он спрятан, чтобы не отбирать у
  // родителя его же окно. В итоге живое отслеживаемое окно не показано ничем.
  const parent = state({ id: 'p', title: 'work', live: false, pid: 0, agent: null });
  const fork = state({
    id: 'f', title: 'work', live: true, kind: 'background', parent: 'p',
    windows: [{ host: 'mac-host', title: 'work', lastSeen: 9, focusedAt: 9 }],
    agent: { state: 'idle', event: 'stop', summary: 'Готово', updated: 500 },
  });
  const rows = buildSessionList({ sessions: [parent, fork], seen: {}, configHost: 'mac-host' });
  assert.deepStrictEqual(rows.map(r => r.id), ['p'], 'форк по-прежнему без своей строки');
  assert.strictEqual(rows[0].live, true, 'работает форк — значит работает и сессия');
  assert.strictEqual(rows[0].window && rows[0].window.host, 'mac-host');
  assert.strictEqual(rows[0].windowTitle, 'work');
});

test('своё окно родителя главнее форкового', () => {
  // Обычный `claude agents`: окно остаётся за родителем, форк работает без
  // окна. Складывать оба списка нельзя — одно и то же окно, привязанное
  // разными трекерами к разным id, дало бы на одной машине две карточки.
  const parent = state({
    id: 'p', title: 'work', live: true,
    windows: [{ host: 'mac-host', title: 'parent-window', lastSeen: 9, focusedAt: 9 }],
    agent: { state: 'idle', event: 'stop', summary: '', updated: 10 },
  });
  const fork = state({
    id: 'f', title: 'work', live: true, kind: 'background', parent: 'p',
    windows: [{ host: 'mac-host', title: 'fork-window', lastSeen: 9, focusedAt: 9 }],
    agent: { state: 'idle', event: 'stop', summary: '', updated: 500 },
  });
  const rows = buildSessionList({ sessions: [parent, fork], seen: {}, configHost: 'mac-host' });
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].windowTitle, 'parent-window');
});

test('живость родителя не отбирается уснувшим форком', () => {
  // Обратный ход: форк кончился, а родитель работает — строка обязана
  // остаться живой. Живость складывается, а не подменяется.
  const parent = state({ id: 'p', live: true, agent: { state: 'idle', updated: 10 } });
  const fork = state({
    id: 'f', live: false, kind: 'background', parent: 'p',
    agent: { state: 'idle', updated: 500 },
  });
  const rows = buildSessionList({ sessions: [parent, fork], seen: {}, configHost: 'mac-host' });
  assert.strictEqual(rows[0].live, true);
});

test('машину строке без окна называет её источник — если тот следит за окнами', () => {
  // При одном источнике «своей» считалась всякая строка без окна, и это было
  // верно. С двумя — соврёт: удалённая сессия без окна встала бы в блок
  // местных, и отличить её было бы нечем. Оговорка про трекер — в соседнем
  // тесте ниже.
  const rows = buildSessionList({
    sessions: [
      { id: 'a', cwd: '/a', title: 'a', mtime: 1, live: true, kind: 'session', source: 'remote-host' },
      { id: 'b', cwd: '/b', title: 'b', mtime: 1, live: true, kind: 'session', source: 'local' },
    ],
    seen: {},
    state: { windowHosts: [{ host: 'remote-host', pid: 3 }] },
    configHost: 'host-a',
  });
  assert.strictEqual(rows.find(r => r.id === 'a').windowHost, 'remote-host');
  assert.strictEqual(rows.find(r => r.id === 'b').windowHost, '', 'местная сессия — своя');
});

test('источник без трекера машину не называет', () => {
  // Машина, на которой не стоит оконный трекер, окна не показывает никогда:
  // сессии там живут в терминалах, открытых с других машин по ssh. «Записи
  // окна нет» значит на ней «никто не смотрит», а не «окно там», и блок
  // `Active on <host>` собирал бы из таких строк не машину, а список
  // непривязанных окон — рядом с их же соседями по машине, которых трекер
  // привязать сумел.
  //
  // Поймано живьём на машине с двумя источниками: шесть сессий ssh-источника
  // стояли в местном блоке, потому что их окна трекер привязал, а две — те,
  // что заведены без `claude -n`, и заголовок окна с именем сессии не совпал,
  // — уезжали в блок «Active on <источник>». Терминалы у всех восьми были на
  // одной и той же машине, той самой, где показан список.
  const rows = buildSessionList({
    sessions: [
      { id: 'a', cwd: '/a', title: 'a', mtime: 1, live: true, kind: 'session', source: 'remote-host' },
      { id: 'b', cwd: '/b', title: 'b', mtime: 1, live: true, kind: 'session', source: 'local' },
    ],
    seen: {},
    state: { windowHosts: [{ host: 'host-a', pid: 1 }] },
    configHost: 'host-a',
  });
  assert.strictEqual(rows.find(r => r.id === 'a').windowHost, '',
    'трекера у источника нет — строка остаётся местной');
});

test('запись окна главнее источника', () => {
  // Окно называет машину, на экране которой сессия видна; источник — машину, у
  // которой про неё спросили. Это разные вопросы, и первый главнее.
  const rows = buildSessionList({
    sessions: [{
      id: 'a', cwd: '/a', title: 'a', mtime: 1, live: true, kind: 'session',
      source: 'remote-host',
      windows: [{ host: 'host-b', pid: 7, lastSeen: 1 }],
    }],
    seen: {}, state: {}, configHost: 'host-a',
  });
  assert.strictEqual(rows[0].windowHost, 'host-b');
});

test('источник едет в строку полем', () => {
  // По нему выбирается транспорт действия: ssh или местный запуск.
  const rows = buildSessionList({
    sessions: [{ id: 'a', cwd: '/a', title: 'a', mtime: 1, live: true, kind: 'session', source: 'local' }],
    seen: {}, state: {}, configHost: 'host-a',
  });
  assert.strictEqual(rows[0].source, 'local');
});

test('окно на своей машине возвращает пустоту, несмотря на чужой источник', () => {
  // Запись окна ответ полный — включая когда ответ «своя машина». Даже если
  // источник другой (агрегатор слил данные нескольких трекеров), окно на
  // экране пикера отправляет сессию в локальный блок — туда и встанет.
  const rows = buildSessionList({
    sessions: [{
      id: 'a', cwd: '/a', title: 'a', mtime: 1, live: true, kind: 'session',
      source: 'remote-host',
      windows: [{ host: 'host-a', pid: 1, lastSeen: 1 }],
    }],
    seen: {}, state: {}, configHost: 'host-a',
  });
  assert.strictEqual(rows[0].windowHost, '', 'окно на экране пикера — своя машина');
});

test('источник в форме user@host достаётся без правок', () => {
  // Этой же строкой адресуются действия: ssh или местный запуск. Красивое имя
  // машины увело бы ssh не туда. Источников два — иначе атрибуция не
  // включилась бы вовсе (см. тест про byte-identical единственный источник).
  const rows = buildSessionList({
    sessions: [
      { id: 'a', cwd: '/a', title: 'a', mtime: 1, live: true, kind: 'session', source: 'user@remote-host' },
      { id: 'b', cwd: '/b', title: 'b', mtime: 1, live: true, kind: 'session', source: 'local' },
    ],
    seen: {},
    state: { windowHosts: [{ host: 'remote-host', pid: 3 }] },
    configHost: 'host-a',
  });
  assert.strictEqual(rows.find(r => r.id === 'a').windowHost, 'user@remote-host');
});

test('источник называет машину только когда их несколько', () => {
  // Обычная установка — один sshHost, localSource выключен, — и все строки
  // приехали от одного источника. Сравнивать нечего: сессия без окна остаётся
  // в местном блоке, как было до появления двух источников. Комментарий у
  // session-groups.js:304 обещает именно это, и это тест на его слово.
  //
  // Двухисточниковый случай пиннует соседний тест выше, «машину строке без
  // окна называет её источник»: в нём два разных `source`, и атрибуция
  // включается.
  const rows = buildSessionList({
    sessions: [
      { id: 'a', cwd: '/a', title: 'a', mtime: 1, live: true, kind: 'session', source: 'remote-host' },
      { id: 'b', cwd: '/b', title: 'b', mtime: 1, live: true, kind: 'session', source: 'remote-host' },
    ],
    seen: {}, state: {}, configHost: 'host-a',
  });
  assert.strictEqual(rows[0].windowHost, '', 'единственный источник — атрибуции нет');
  assert.strictEqual(rows[1].windowHost, '');
});

// Поле `head` пишет ccfzf по реестру дочерних сессий head, то есть чужой
// репозиторий, — и в строку оно доезжает только строкой. `parent` рядом занят
// фоновыми форками и в имя родителя не превращается.
test('имя head-сессии доезжает до строки, а мусор и отсутствие — пустой строкой', () => {
  const rows = buildSessionList({
    sessions: [
      state({ id: 'a', head: ' lead-cup ' }),
      state({ id: 'b' }),
      state({ id: 'c', head: 42 }),
      state({ id: 'd', head: null }),
    ],
    seen: {},
  });
  assert.deepStrictEqual(rows.map(r => r.head), ['lead-cup', '', '', '']);
});

// ── Метка кеша промпта ─────────────────────────────────────────────────────
//
// `cacheAt` — время последнего ответа ассистента, которое агрегатор находит в
// хвосте транскрипта. Строке она нужна для таймера рядом с долей контекста.

test('метка кеша доезжает до строки', () => {
  const rows = buildSessionList({
    sessions: [state({ agent: { state: 'review', updated: 500, cacheAt: 480 } })],
  });
  assert.strictEqual(rows[0].agentCacheAt, 480);
});

test('нет метки кеша — ноль, «не знаем»', () => {
  const rows = buildSessionList({
    sessions: [state({ agent: { state: 'review', updated: 500 } })],
  });
  assert.strictEqual(rows[0].agentCacheAt, 0);
});

// ── Метка сжатия ───────────────────────────────────────────────────────────
//
// `compactAt` агрегатор ставит сессии, которую сжали (`/compact`) и после
// этого не продолжили: контекст пуст, продолжения нет. По ней строка гаснет
// сразу, не дожидаясь порога возраста (StaleItems.isStale).

test('метка сжатия доезжает до строки', () => {
  const rows = buildSessionList({
    sessions: [state({ agent: { state: 'idle', updated: 500, compactAt: 470 } })],
  });
  assert.strictEqual(rows[0].agentCompactAt, 470);
});

test('нет метки сжатия — ноль', () => {
  const rows = buildSessionList({
    sessions: [state({ agent: { state: 'review', updated: 500 } })],
  });
  assert.strictEqual(rows[0].agentCompactAt, 0);
});

// ── Иконка у строки без окна ──────────────────────────────────────────────
//
// Решение владельца 16.11.2026: история и проекты тоже с иконками. Окна нет —
// иконка берётся у проекта по каталогу, у head-сессии — корона. Своё окно с
// иконкой главнее: её трекер поставил именно этому окну.
{
  const ICONS = {
    windowHost: 'win-host',
    projects: [{ path: '/home/user/x', icon: 'X:\\i\\x.ico' }],
    windowHosts: [{ host: 'win-host', pid: 7, canFocus: true, headIcon: 'X:\\r\\crown.ico' }],
  };
  const build = (sessions, configHost = 'win-host', st = ICONS) =>
    buildSessionList({ sessions, seen: {}, state: st, configHost });

  test('закрытая сессия берёт иконку своего проекта', () => {
    const [row] = build([state()]);
    assert.strictEqual(row.windowIcon, 'X:\\i\\x.ico');
  });

  test('сессия из чужого каталога — без иконки', () => {
    const [row] = build([state({ cwd: '/home/user/elsewhere' })]);
    assert.strictEqual(row.windowIcon, '');
  });

  test('head-сессия — корона, даже закрытая', () => {
    const rows = build([state({ id: 'h' }), state({ id: 'c', headId: 'h' })]);
    assert.strictEqual(rows.find(r => r.id === 'h').windowIcon, 'X:\\r\\crown.ico');
    assert.strictEqual(rows.find(r => r.id === 'c').windowIcon, 'X:\\i\\x.ico');
  });

  test('иконка своего окна главнее иконки проекта', () => {
    const [row] = build([state({
      windows: [{ host: 'win-host', title: 't', icon: 'X:\\i\\own.ico', lastSeen: 1, focusedAt: 0 }],
    })]);
    assert.strictEqual(row.windowIcon, 'X:\\i\\own.ico');
  });

  test('проекты чужой машины здесь не читаются', () => {
    const [row] = build([state()], 'mac-host');
    assert.strictEqual(row.windowIcon, '');
  });

  test('сессия из worktree без окна берёт иконку основного проекта', () => {
    // Менеджер ставит окну иконку по `projectCwd || cwd` — закрытая строка
    // обязана выглядеть так же, как выглядела с окном.
    const [row] = build([state({
      cwd: '/home/user/x.wt', projectCwd: '/home/user/x',
      worktree: { path: '/home/user/x.wt', branch: 'feat/x' },
    })]);
    assert.strictEqual(row.windowIcon, 'X:\\i\\x.ico');
  });
}

// ── Задача вольта (поле `task` от ccfzf, sess2task) ─────────────────────────

test('задача вольта доезжает до строки целиком', () => {
  const rows = buildSessionList({
    sessions: [state({ task: { text: 'Покрасить забор', done: true, vault: 'home', more: 2 } })],
    seen: {},
  });
  assert.deepStrictEqual(rows[0].task, { text: 'Покрасить забор', done: true, vault: 'home', more: 2 });
});

test('без задачи и с мусором вместо неё — null', () => {
  // Агрегатор старый (поля нет), чужая версия (не объект), пустой текст —
  // подписи нет во всех трёх случаях, и строка от этого не ломается.
  for (const task of [undefined, null, 'строка', 5, [], {}, { text: '' }, { text: '   ' }, { text: 7 }]) {
    const rows = buildSessionList({ sessions: [state({ task })], seen: {} });
    assert.strictEqual(rows[0].task, null, JSON.stringify(task));
  }
});

test('у задачи без done и more — открытая и без счёта', () => {
  const rows = buildSessionList({
    sessions: [state({ task: { text: 'Задача', done: 'yes', more: -1 } })],
    seen: {},
  });
  // Только строгое `true` значит «закрыта»: ✓ у открытой задачи сказал бы
  // неправду ровно о том, ради чего подпись и заведена.
  assert.deepStrictEqual(rows[0].task, { text: 'Задача', done: false, vault: '', more: 0 });
});

// ── Тип проекта: projectType и проект-владелец projectCwd ─────────────────

test('projectType доезжает строкой, мусор и отсутствие — пустая строка', () => {
  const rows = buildSessionList({ sessions: [
    state({ id: 'a', projectType: 'work' }),
    state({ id: 'b', projectType: 7 }),
    state({ id: 'c' }),
  ] });
  assert.deepStrictEqual(rows.map(r => r.projectType), ['work', '', '']);
});

test('projectCwd: поле есть — оно, флаг есть без поля — свой cwd, флага нет — пусто', () => {
  // Агрегатор пишет projectCwd только при отличии от cwd, а что владельцев он
  // считает вообще, говорит верхний projectOwners. Без флага — агрегатор
  // старый, и пункта Type у сессии нет (пустая строка).
  const sessions = [
    state({ id: 'a', cwd: '/p/site/.worktrees/x', projectCwd: '/p/site' }),
    state({ id: 'b', cwd: '/p/home' }),
  ];
  const withFlag = buildSessionList({ sessions, state: { projectOwners: true, sessions } });
  assert.deepStrictEqual(withFlag.map(r => r.projectCwd), ['/p/site', '/p/home']);
  const old = buildSessionList({ sessions: [state({ id: 'b', cwd: '/p/home' })], state: { sessions: [] } });
  assert.deepStrictEqual(old.map(r => r.projectCwd), ['']);
  // Флаг — только строгое true: поле пишет чужой репозиторий.
  const junk = buildSessionList({ sessions: [state({ id: 'b' })], state: { projectOwners: 'yes' } });
  assert.deepStrictEqual(junk.map(r => r.projectCwd), ['']);
});

// ── git worktree: поле `worktree` от ccfzf ─────────────────────────────────

test('worktree доезжает до строки путём и веткой', () => {
  const rows = buildSessionList({ sessions: [
    state({ id: 'a', worktree: { path: '/home/user/x.wt', branch: 'feat/x' } }),
    state({ id: 'b', worktree: { path: '/home/user/x.wt', branch: '' } }),
  ] });
  assert.deepStrictEqual(rows.map(r => r.worktree), [
    { path: '/home/user/x.wt', branch: 'feat/x' },
    { path: '/home/user/x.wt', branch: '' },
  ]);
});

test('без worktree и с мусором вместо него — null', () => {
  // Сессия не из worktree (поля нет), старый агрегатор, чужая форма: значка
  // нет во всех случаях, и строка от этого не ломается.
  for (const worktree of [undefined, null, 'строка', 5, [], {}, { path: '' }, { path: 7 }]) {
    const rows = buildSessionList({ sessions: [state({ worktree })], seen: {} });
    assert.strictEqual(rows[0].worktree, null, JSON.stringify(worktree));
  }
  // Ветка не строкой — путь остаётся, ветка пустая.
  const rows = buildSessionList({ sessions: [state({ worktree: { path: '/p', branch: 3 } })], seen: {} });
  assert.deepStrictEqual(rows[0].worktree, { path: '/p', branch: '' });
});

// ── цели выкатки: поле `deploy` от ccfzf ───────────────────────────────────

test('цели выкатки доезжают до строки списком', () => {
  const deploy = [
    { target: 'mac:ccfzf-picker', branch: 'feat/x', pr: 108, since: '2026-12-05T04:00:00.000Z' },
    { target: 'nb:ccfzf-picker', branch: 'feat/x', pr: null, since: '2026-12-05T04:01:00.000Z' },
  ];
  const rows = buildSessionList({ sessions: [state({ deploy })], seen: {} });
  assert.deepStrictEqual(rows[0].deploy, deploy);
});

test('без deploy и с мусором вместо него целей нет, кривая запись выпадает одна', () => {
  const { validateState } = require('../frontend-src/state-shape');
  for (const deploy of [undefined, null, 'nb', {}, [null, 1, 'x', [], { branch: 'x' }, { target: '  ' }]]) {
    const s = state({ deploy });
    assert.deepStrictEqual(buildSessionList({ sessions: [s] })[0].deploy, [], JSON.stringify(deploy));
    assert.deepStrictEqual(validateState({ generated: 1, sessions: [s] }), [], JSON.stringify(deploy));
  }
  const rows = buildSessionList({ sessions: [state({ deploy: [
    { target: 'nb:x', branch: 3, pr: '108', since: 1764907200 }, null,
  ] })] });
  assert.deepStrictEqual(rows[0].deploy, [{ target: 'nb:x', branch: '', pr: null, since: '' }]);
});

// ── вопросы в последнем ответе: `agent.asks` от ccfzf ──────────────────────

test('признак вопросов доезжает до строки, и просмотр его не снимает', () => {
  const agent = { state: 'review', updated: 500, asks: true };
  for (const seen of [{}, { a: 400 }, { a: 900 }]) {
    const rows = buildSessionList({ sessions: [state({ agent })], seen });
    assert.strictEqual(rows[0].agentAsks, true, JSON.stringify(seen));
  }
});

test('без asks и с мусором вместо него признака нет', () => {
  // Старый агрегатор поля не отдаёт. Кривое поле стоит только метки, а не
  // опроса: validateState к нему не придирается.
  const { validateState } = require('../frontend-src/state-shape');
  for (const asks of [undefined, null, false, 'true', 1, {}]) {
    const s = state({ agent: { state: 'review', updated: 500, asks } });
    assert.strictEqual(buildSessionList({ sessions: [s] })[0].agentAsks, false, JSON.stringify(asks));
    assert.deepStrictEqual(validateState({ generated: 1, sessions: [s] }), [], JSON.stringify(asks));
  }
  assert.strictEqual(buildSessionList({ sessions: [state()] })[0].agentAsks, false);
});

test('признак вопросов — свой у сессии, а не у её фонового агента', () => {
  // Остальные поля агента строка берёт у форка, если его запись свежее. Здесь
  // так нельзя: кнопки доски отвечают на вопросы самой сессии.
  const pair = (own, fork) => buildSessionList({ sessions: [
    state({ id: 'p', agent: { state: 'review', updated: 500, ...own } }),
    state({ id: 'f', kind: 'background', parent: 'p', agent: { state: 'review', updated: 900, ...fork } }),
  ] });
  const [mine] = pair({ asks: true }, {});
  assert.strictEqual(mine.agentBackground, true);
  assert.strictEqual(mine.agentAsks, true);
  assert.strictEqual(pair({}, { asks: true })[0].agentAsks, false);
});

test('открытый диалог AskUserQuestion — непустой question при active или question', () => {
  // Хук ставит текст на PreToolUse, и состояние при этом бывает active. У
  // диалога разрешения текста нет — так их и различают (решение 05.12).
  const dialog = (agent) => buildSessionList({ sessions: [state({ agent: { updated: 500, ...agent } })] })[0].agentDialog;
  assert.strictEqual(dialog({ state: 'active', question: 'Какой вариант?' }), true);
  assert.strictEqual(dialog({ state: 'question', question: 'Какой вариант?' }), true);
  assert.strictEqual(dialog({ state: 'question', question: '' }), false);
  assert.strictEqual(dialog({ state: 'question', question: '   ' }), false);
  assert.strictEqual(dialog({ state: 'review', question: 'старый' }), false);
  assert.strictEqual(dialog({ state: 'active', question: 42 }), false);
  assert.strictEqual(buildSessionList({ sessions: [state()] })[0].agentDialog, false);
});

test('флаг автокомпакта: выключает только явное false', () => {
  // Агрегатор пишет поле, только когда автокомпакт сессии выключен; нет поля —
  // включён, как у комментария нет поля — пусто.
  const row = (extra) => buildSessionList({ sessions: [state(extra)], seen: {} })[0];
  assert.strictEqual(row({ autoCompact: false }).autoCompact, false);
  assert.strictEqual(row({}).autoCompact, true);
  assert.strictEqual(row({ autoCompact: 'off' }).autoCompact, true);
});

test('метка продления кеша: только явное true', () => {
  // `autoExtend` ставит Rust (`auto_compact::mark_extend`), не агрегатор.
  const row = (extra) => buildSessionList({ sessions: [state(extra)], seen: {} })[0];
  assert.strictEqual(row({ autoExtend: true }).autoExtend, true);
  assert.strictEqual(row({}).autoExtend, false);
  assert.strictEqual(row({ autoExtend: 'yes' }).autoExtend, false);
});

test('метка «под сессией работают»: только явное true', () => {
  // `workingBelow` ставит Rust (`place_order::mark_working_below`).
  const row = (extra) => buildSessionList({ sessions: [state(extra)], seen: {} })[0];
  assert.strictEqual(row({ workingBelow: true }).workingBelow, true);
  assert.strictEqual(row({}).workingBelow, false);
  assert.strictEqual(row({ workingBelow: 'yes' }).workingBelow, false);
});

// Тихий режим звонка гасит у ребёнка только «не смотрели после записи», а
// явное «непросмотрено» оставляет (решение Стаса 05.12) — строка несёт его
// отдельным признаком, а `agentSeen` остаётся склейкой обоих для меню,
// карточки и taskbar-hide.
test('agentMarkedUnread — это unreadAt новее взгляда, отдельно от agentSeen', () => {
  const win = (focusedAt, unreadAt) => ({ title: 'wt', desktop: 1, lastSeen: 900, focusedAt, unreadAt });
  const head = state({ id: 'h', live: true });
  const row = (w, seen) => buildSessionList({
    sessions: [state({ id: 'a', headId: 'h', agent: { state: 'review', updated: 500 }, window: w }), head], seen,
  })[0];
  // Помечено после взгляда: оба говорят «не видел».
  const marked = row(win(600, 800), {});
  assert.deepStrictEqual([marked.agentMarkedUnread, marked.agentSeen], [true, false]);
  // Не смотрели после записи, отметки нет: признак молчит, agentSeen — нет.
  const unseen = row(win(400, 0), {});
  assert.deepStrictEqual([unseen.agentMarkedUnread, unseen.agentSeen], [false, false]);
  // Взгляд после отметки снимает признак.
  assert.strictEqual(row(win(850, 800), {}).agentMarkedUnread, false);
  // И дальше, до кружка: в тихом режиме ребёнок без отметки серый, с ней — оранжевый.
  const Glyph = require('../frontend-src/session-glyph');
  const live = r => ({ ...r, live: true });
  assert.match(Glyph.statusDotHtml(live(unseen), 'noChildren'), /dot idle/);
  assert.match(Glyph.statusDotHtml(live(marked), 'noChildren'), /dot review/);
  assert.match(Glyph.statusDotHtml(live(unseen), 'all'), /dot review/);
});

// Mark unread ставит и местную отметку страницы (`unread`, только в памяти):
// трекер мака `unreadAt` не пишет, и у ребёнка в тихом режиме звонка, где
// отмотка взгляда не красит, кружок оставался бы серым навсегда.
test('местное «непросмотрено» красит ребёнка в тихом режиме, гаснет взглядом и Mark seen', () => {
  const Glyph = require('../frontend-src/session-glyph');
  // Трекер окна без unreadAt (как на маке), взгляд на окно — 400.
  const sessions = (focusedAt) => [state({ id: 'a', headId: 'h', live: true, agent: { state: 'review', updated: 500 },
    window: { title: 'wt', desktop: 1, lastSeen: 900, focusedAt } }), state({ id: 'h', live: true })];
  const dotOf = (focusedAt, seen, unread) => Glyph.statusDotHtml(
    { ...buildSessionList({ sessions: sessions(focusedAt), seen, unread })[0], live: true }, 'noChildren')
    .match(/dot (\w+)/)[1];
  // До отметки: просмотрено (своя отметка 600 новее записи).
  assert.strictEqual(dotOf(400, { a: 600 }, {}), 'idle');
  // Mark unread: отмотка (499) и местная отметка (1000) — оранжевый.
  assert.strictEqual(dotOf(400, { a: 499 }, { a: 1000 }), 'review');
  const marked = buildSessionList({ sessions: sessions(400), seen: { a: 499 }, unread: { a: 1000 } })[0];
  assert.deepStrictEqual([marked.unreadAt, marked.agentMarkedUnread, marked.agentSeen], [1000, true, false]);
  // Взгляд на окно новее отметки — гаснет.
  assert.strictEqual(dotOf(1001, { a: 499 }, { a: 1000 }), 'idle');
  // Mark seen: местная снята, своя отметка «сейчас» — гаснет.
  assert.strictEqual(dotOf(400, { a: 1100 }, {}), 'idle');
  // Трекерная отметка новее местной побеждает (берётся поздняя).
  const both = [state({ id: 'a', agent: { state: 'review', updated: 500 },
    window: { title: 'wt', desktop: 1, lastSeen: 900, focusedAt: 400, unreadAt: 1200 } })];
  assert.strictEqual(buildSessionList({ sessions: both, seen: {}, unread: { a: 1000 } })[0].unreadAt, 1200);
});

// ── Сумма по дереву head ───────────────────────────────────────────────────

test('сумма дерева читается с самой строки --state, признак — по одной константе', () => {
  const { treeCostOf, TREE_COST_LOWER_BOUND } = require('../frontend-src/session-list');
  assert.strictEqual(TREE_COST_LOWER_BOUND, 'treeCostLowerBound');
  const [row] = buildSessionList({
    sessions: [state({ treeCostUsd: 28.4, [TREE_COST_LOWER_BOUND]: true,
      agent: { costUsd: 6, updated: 1 } })],
    seen: {},
  });
  assert.deepStrictEqual(row.treeCost, { usd: 28.4, lowerBound: true });
  assert.strictEqual(row.agentCostUsd, 6);
  assert.deepStrictEqual(treeCostOf({ treeCostUsd: 3 }), { usd: 3, lowerBound: false });
  // Нет поля, null, не число — суммы нет, а не ноль.
  for (const s of [{}, { treeCostUsd: null }, { treeCostUsd: '3' }, { treeCostUsd: -1 }, null]) {
    assert.strictEqual(treeCostOf(s), null);
  }
});

test('строка несёт токены контекста и долю до автокомпакта, мусор — нулём', () => {
  const rowOf = agent => buildSessionList({ sessions: [state({ agent })], seen: {} })[0];
  const row = rowOf({ contextPct: 5, contextTokens: 54316, compactPct: 14 });
  assert.strictEqual(row.agentContextTokens, 54316);
  assert.strictEqual(row.agentCompactPct, 14);
  // Старый ccfzf полей не пишет.
  assert.strictEqual(rowOf({ contextPct: 5 }).agentContextTokens, 0);
  assert.strictEqual(rowOf({ contextPct: 5 }).agentCompactPct, 0);
  for (const junk of ['5', -1, null, NaN]) {
    const bad = rowOf({ contextTokens: junk, compactPct: junk });
    assert.strictEqual(bad.agentContextTokens, 0, String(junk));
    assert.strictEqual(bad.agentCompactPct, 0, String(junk));
  }
});

test('субагенты доезжают до строки и просеиваются по типу', () => {
  const rows = buildSessionList({
    sessions: [
      state({
        id: 'a',
        live: true,
        subagents: [
          { id: 'a1', description: 'X', agentType: 'general-purpose', model: 'claude-opus-5-5',
            state: 'done', status: 'failed', startedAt: 1, endedAt: 2, costUsd: 4.48 },
          { description: 'без id' },
          { id: 7 },
          'мусор',
          null,
          { id: 'a2', description: 5, model: {}, state: 'что-то', costUsd: '3' },
        ],
      }),
      state({ id: 'b' }),
      state({ id: 'c', subagents: 'мусор' }),
    ],
  });
  const byId = Object.fromEntries(rows.map(r => [r.id, r]));
  assert.deepStrictEqual(byId.a.subagents, [
    { id: 'a1', description: 'X', agentType: 'general-purpose', model: 'claude-opus-5-5',
      state: 'done', status: 'failed', costUsd: 4.48 },
    { id: 'a2', description: '', agentType: '', model: '', state: 'active', status: '', costUsd: null },
  ]);
  // Старый агрегатор и закрытая сессия поля не везут — пустой список, а не undefined.
  assert.deepStrictEqual(byId.b.subagents, []);
  assert.deepStrictEqual(byId.c.subagents, []);
});

test('деньги субагента не попадают ни в стоимость строки, ни в сумму дерева', () => {
  const [row] = buildSessionList({
    sessions: [state({
      agent: { state: 'active', costUsd: 2, updated: 500 },
      subagents: [{ id: 'a1', state: 'active', costUsd: 9 }],
    })],
  });
  assert.strictEqual(row.agentCostUsd, 2);
  assert.strictEqual(row.treeCost, null);
});

// Ребёнок глушится в тихом режиме звонка, только пока жив его прямой родитель
// (решение Стаса 22.12): `headGone` — родителя в `--state` нет или он закрыт.
test('headGone: по прямому родителю из полного списка', () => {
  const gone = (sessions) => buildSessionList({ sessions }).find(r => r.id === 'c').headGone;
  const child = (extra) => state({ id: 'c', headId: 'h', live: true, ...extra });
  assert.strictEqual(gone([state({ id: 'h', live: false }), child()]), true, 'родитель закрыт');
  assert.strictEqual(gone([child()]), true, 'строки родителя нет');
  assert.strictEqual(gone([state({ id: 'h', live: true }), child()]), false, 'родитель жив');
  // Цепочку предков не смотрим: дед жив, прямой родитель закрыт.
  assert.strictEqual(gone([state({ id: 'g', live: true }), state({ id: 'h', headId: 'g' }), child()]), true);
  for (const vendor of ['codex', 'agy']) {
    assert.strictEqual(gone([state({ id: 'h' }), child({ vendor })]), true, `${vendor}: родитель закрыт`);
    assert.strictEqual(gone([state({ id: 'h', live: true }), child({ vendor })]), false, `${vendor}: родитель жив`);
  }
  // Без родителя осиротеть нечему.
  assert.strictEqual(gone([child({ headId: '' })]), false);
  // Список без поля live — данных нет, глушим как прежде.
  assert.strictEqual(gone([{ id: 'h' }, { id: 'c', headId: 'h' }]), false);
});

// Работу родителя ведёт фоновый форк — его строка живая, ребёнок не сирота.
test('headGone: родитель, за которого работает фоновый форк, жив', () => {
  const [, child] = buildSessionList({ sessions: [
    state({ id: 'h', agent: { state: 'active', updated: 1 } }),
    state({ id: 'c', headId: 'h', live: true }),
    state({ id: 'fork', kind: 'background', parent: 'h', live: true, agent: { state: 'active', updated: 2 } }),
  ] });
  assert.strictEqual(child.headGone, false);
});

// Отсев списка не делает родителя мёртвым: считается по ответу до фильтров.
test('headGone: живой родитель, спрятанный фильтром, не сиротит', () => {
  const { buildSessionsPayload } = require('../frontend-src/session-groups');
  const res = { ok: true, sessions: [
    state({ id: 'h', live: true, entrypoint: 'claude-desktop' }),
    state({ id: 'c', headId: 'h', live: true }),
  ] };
  const rows = buildSessionsPayload(res, undefined, { hideDesktop: true }).groups.flatMap(g => g.sessions);
  assert.deepStrictEqual(rows.map(r => [r.id, r.headGone]), [['c', false]]);
});

test('статус задачи: цвет из --state едет в строку, без него - пусто', () => {
  const rows = buildSessionList({
    sessions: [
      state({ id: 'a', taskStatus: { name: 'Решить', turn: 'you', color: 'blue' } }),
      state({ id: 'b', taskStatus: { name: 'Решить', turn: 'you', color: 7 } }),
    ],
    seen: {},
  });
  const colors = Object.fromEntries(rows.map(r => [r.id, r.taskStatus.color]));
  assert.deepStrictEqual(colors, { a: 'blue', b: '' });
});

test('фоновый форк ищется не перебором всего ответа на каждую строку', () => {
  // Сторож без часов: считаются чтения `kind`. Перебор всех сессий на каждую
  // строку растил бы их вчетверо на удвоении, а на 585 сессиях это заметный CPU.
  const reads = (n) => {
    let count = 0;
    const sessions = Array.from({ length: n }, (_, i) => Object.defineProperty(
      state({ id: `s${i}` }), 'kind', { get: () => { count++; return 'interactive'; } },
    ));
    buildSessionList({ sessions, seen: {} });
    return count;
  };
  const small = reads(100);
  const big = reads(200);
  assert.ok(big < small * 3, `100 сессий - ${small} чтений, 200 - ${big}`);
});

test('autopilot доезжает до строки только булевым', () => {
  const rows = buildSessionList({ sessions: [
    { id: 'a', cwd: '/p', autopilot: true }, { id: 'b', cwd: '/p', autopilot: false },
    { id: 'c', cwd: '/p' }, { id: 'd', cwd: '/p', autopilot: 'yes' },
  ] });
  const got = Object.fromEntries(rows.map(r => [r.id, r.autopilot]));
  assert.deepStrictEqual(got, { a: true, b: false, c: null, d: null });
});

test('поле steps доезжает до строки разобранным, негодное — пустым списком', () => {
  const of = steps => buildSessionList({ sessions: [state({ live: true, steps })], seen: {} })[0].steps;
  assert.deepStrictEqual(of([{ name: 'A', percent: 100, done: false }]),
    [{ name: 'A', percent: 100, done: false, state: 'now' }]);
  assert.deepStrictEqual(of(undefined), []);
  assert.deepStrictEqual(of('broken'), []);
});

test('поле stepsTime доезжает до строки разобранным, негодное — null', () => {
  const of = stepsTime => buildSessionList({ sessions: [state({ live: true, stepsTime })], seen: {} })[0].stepsTime;
  assert.deepStrictEqual(of({ startedAt: 1798494000, forecastMin: 40, nowStartedAt: 1798494600 }),
    { startedAt: 1798494000, forecastMin: 40, finishedAt: 0, nowStartedAt: 1798494600 });
  assert.strictEqual(of(undefined), null);
  assert.strictEqual(of({ forecastMin: 40 }), null);
});

// ── telegram-connect: поле `telegram` от ccfzf ─────────────────────────────

test('telegram доезжает до строки белым списком', () => {
  const rows = buildSessionList({ sessions: [
    state({ id: 'a', telegram: { title: ' Анна Тестова ', chat: '@anna_test', junk: 1 } }),
    state({ id: 'b', telegram: { title: 'Проект\nальфа', chat: '-100123', topic: 12 } }),
  ] });
  assert.deepStrictEqual(rows.map(r => r.telegram), [
    { title: 'Анна Тестова', chat: '@anna_test', topic: null },
    { title: 'Проект альфа', chat: '-100123', topic: 12 },
  ]);
});

test('chatId чата доезжает только целым числом: без него слать некуда', () => {
  const chatIdOf = chatId => buildSessionList({ sessions: [state({ telegram: { title: 'Проект', chatId } })] })[0].telegram.chatId;
  assert.strictEqual(chatIdOf(-1001234567890), -1001234567890);
  for (const junk of [undefined, null, '-100', 1.5, 0, NaN]) assert.strictEqual(chatIdOf(junk), undefined, String(junk));
});

test('без telegram и с мусором вместо него — null', () => {
  for (const telegram of [undefined, null, 'строка', 5, [], {}, { title: '' }, { title: '  ' }, { title: 7 }, { chat: '@anna_test' }]) {
    const rows = buildSessionList({ sessions: [state({ telegram })] });
    assert.strictEqual(rows[0].telegram, null, JSON.stringify(telegram));
  }
  // Топик — только целое больше нуля; чат не строкой — пустой.
  for (const topic of [0, -3, '12', 1.5, null]) {
    const rows = buildSessionList({ sessions: [state({ telegram: { title: 'Проект', chat: 5, topic } })] });
    assert.deepStrictEqual(rows[0].telegram, { title: 'Проект', chat: '', topic: null }, JSON.stringify(topic));
  }
});

test('просьба об откладывании (`snooze`) доезжает до строки как есть', () => {
  const snooze = { at: 1_800_000_000, until: 1_800_000_600 };
  assert.deepStrictEqual(buildSessionList({ sessions: [state({ snooze })], seen: {} })[0].snooze, snooze);
  assert.strictEqual(buildSessionList({ sessions: [state({})], seen: {} })[0].snooze, undefined);
});
