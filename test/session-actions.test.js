const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const {
  availableActions, menuEntries, prNumber, reopenableRows, projectTypeChoices, projectTypeTarget, canAnswerRow,
  waitsForAnswer, countWaiting, waitingLabel, phoneActions,
} = require('../frontend-src/session-actions');
const { prBadgeHtml } = require('../frontend-src/session-glyph');
const { normalizeConfig } = require('../frontend-src/config-shape');
const { menuKeys } = require('../frontend-src/action-hotkey');
const { runActionCalls } = require('./run-action');

// Конфиг с одним настроенным действием открытия. UNC вместо буквы диска — см.
// комментарий в test/path-map.test.js.
const CONFIGURED = {
  pathMap: { remote: '/home/user', local: '\\\\nas\\home' },
  actions: [{ id: 'explorer', label: 'Open in Explorer', hotkey: 'Ctrl+Shift+E', argv: ['x'] }],
};

// Сессия Claude Desktop: Enter у неё уводит в приложение, и дорога в терминал
// остаётся только здесь. Правило «открытие висит на Enter, в меню его нет»
// этим не нарушено: в меню стоит не то, что делает Enter, а ровно то, чего он
// больше не делает.
const DESKTOP_ROW = {
  kind: 'interactive', id: 's1', cwd: '/p/site',
  entrypoint: 'claude-desktop', source: 'local',
};

test('у сессии приложения есть пункт «Resume in terminal»', () => {
  const ids = availableActions(DESKTOP_ROW).map(a => a.id);
  assert.ok(ids.includes('resume'), ids.join(','));
});

test('у терминальной сессии такого пункта нет — это дубль Enter', () => {
  const ids = availableActions({ ...DESKTOP_ROW, entrypoint: 'cli' }).map(a => a.id);
  assert.ok(!ids.includes('resume'), ids.join(','));
});

test('у сессии приложения с чужой машины пункта тоже нет', () => {
  // Enter там открывает терминал сам — пункт был бы дублем.
  const ids = availableActions({ ...DESKTOP_ROW, source: 'build-host' }).map(a => a.id);
  assert.ok(!ids.includes('resume'), ids.join(','));
});

test('Reopen session — только у разорванной строки, которую есть чем снять', () => {
  const cut = { id: 'a', cwd: '/home/user/x', live: true, pid: 42, disconnected: true };
  const has = row => availableActions(row).some(a => a.id === 'reopen');
  assert.deepStrictEqual(availableActions(cut).find(a => a.id === 'reopen'),
    { id: 'reopen', label: 'Reopen session' });
  // Целая строка — у неё Enter, перехватывать живую сессию незачем.
  assert.ok(!has({ ...cut, disconnected: false }));
  // Без pid снимать нечего: takeover без цели — это голый resume рядом.
  assert.ok(!has({ ...cut, pid: 0 }));
  // Без каталога resume не собрать.
  assert.ok(!has({ ...cut, cwd: '' }));
  assert.ok(!has({ ...cut, live: false }));
  // Своя строка на Windows: команда уходит через `/bin/sh -c`, которого там нет.
  assert.ok(!availableActions({ ...cut, source: 'local' }, {}, { os: 'windows' })
    .some(a => a.id === 'reopen'));
  // Сессия приложения: терминала у неё нет вовсе, поднимать в нём нечего.
  assert.ok(!has({ ...DESKTOP_ROW, live: true, pid: 42, disconnected: true }));
});

// Reopen обязан идти мимо развилки Enter: у разорванной сессии бывает свежая
// запись окна, и `focus` поднял бы окно-труп, а менеджер звал бы `ccfzf
// --session` со своим решением вместо перехвата. Поведением не поймать —
// openSession без половины страницы не исполняется, — сторож текстовый.
test('openSession с reopen — takeover местным терминалом, без своей сборки команды', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');
  const fn = html.match(/\n {2}async function openSession\(row, opts = \{\}\) \{[\s\S]*?\n {2}\}\n/);
  assert.ok(fn, 'openSession не найден — тест сторожит не то');
  assert.match(fn[0], /const strategy = opts\.reopen \? \(row\.lost \? 'resume' : 'takeover'\) :/);
  assert.match(fn[0], /const action = opts\.reopen \? \(row\.lost && /);
  const run = html.match(/\n {2}function runAction\(row, id\) \{[\s\S]*?\n {2}\}\n/)[0];
  assert.match(run, /id === 'reopen'\) \{\s*openSession\(row, \{ reopen: true \}\)/);
});

test('reopenableRows — те же строки, у которых меню предлагает Reopen session', () => {
  // Одно правило на оба входа: пункт трея выбирает строки той же меркой, что
  // `^K`, а не своей копией условий.
  const cut = { id: 'a', cwd: '/home/user/x', live: true, pid: 42, disconnected: true };
  const rows = [
    cut,
    { ...cut, id: 'b', disconnected: false },
    { ...cut, id: 'c', pid: 0 },
    { ...cut, id: 'd', source: 'local' },
    { ...cut, id: 'e', source: 'build-host' },
    { kind: 'project', id: '/p', cwd: '/p', disconnected: true, live: true, pid: 1 },
  ];
  assert.deepStrictEqual(reopenableRows(rows, {}, { os: 'windows' }).map(r => r.id), ['a', 'e']);
  assert.deepStrictEqual(reopenableRows(rows, {}, { os: 'linux' }).map(r => r.id), ['a', 'd', 'e']);
  assert.deepStrictEqual(reopenableRows(null), []);
});

test('reopenableRows — сессия с двумя окнами поднимается один раз', () => {
  // Карточка на окно: без отсева трей запустил бы два `resume` одной сессии.
  const row = { id: 'a', cwd: '/home/user/x', live: true, lost: true, disconnected: true };
  const rows = [{ ...row, window: { title: 'первое' } }, { ...row, window: { title: 'второе' } }];
  assert.deepStrictEqual(reopenableRows(rows, {}, { os: 'linux' }), [rows[0]]);
});

// Пункт трея жмут при скрытом пикере, а WebView2 у скрытого окна усыпляет
// страницу, и команду собирает она. Поэтому Rust сперва показывает окно, а
// страница ждёт свежего ответа: список скрытого пикера мог отстать на восемь
// минут, и SIGHUP ушёл бы по устаревшему pid.
test('пункт трея Reopen ждёт свежего ответа и открывает общей openSession', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');
  assert.match(html, /listen\('reopen-disconnected'/);
  const targets = html.match(/\n {2}function reopenTargets\(state\) \{[\s\S]*?\n {2}\}\n/);
  assert.ok(targets, 'reopenTargets не найден — тест сторожит не то');
  assert.match(targets[0], /reopenableRows\(/);
  const fn = html.match(/\n {2}async function reopenDisconnected\(targets\) \{[\s\S]*?\n {2}\}\n/);
  assert.ok(fn, 'reopenDisconnected не найден — тест сторожит не то');
  assert.match(fn[0], /openSession\(row, \{ reopen: true, confirmed: true, keepShown: true \}\)/);
  assert.ok(!/buildOpenCommand/.test(fn[0]), 'своей сборки команды у пункта трея быть не должно');
  // Гасится один раз, после цикла: иначе строки со второй собирались бы в
  // скрытой, то есть усыплённой, странице.
  assert.match(fn[0], /\n {4}if \(!listStays\(\)\) invoke\('hide_picker'\);\n {2}\}\n$/);
  // Ответом считается и `state`, и `tick`: у неизменного списка приходят только они.
  for (const name of ['applyState\\(payload\\)', 'applyTick\\(tick\\)']) {
    const body = html.match(new RegExp(`\\n {2}function ${name} \\{[\\s\\S]*?\\n {2}\\}\\n`))[0];
    assert.match(body, /countReopenAnswer\(\);/);
  }
  const count = html.match(/\n {2}function countReopenAnswer\(\) \{[\s\S]*?\n {2}\}\n/)[0];
  assert.match(count, /!reopenWait \|\| --reopenWait\.left > 0/);
  // Пустой список до прогрева признака — ещё не «нет разорванных».
  assert.match(count, /!targets\.length && Date\.now\(\) < reopenWait\.until/);
  assert.match(html, /reopenWait = \{\s*left: 2,\s*until: Date\.now\(\) \+ REOPEN_WARMUP_MS,/);
  const open = html.match(/\n {2}async function openSession\(row, opts = \{\}\) \{[\s\S]*?\n {2}\}\n/)[0];
  assert.match(open, /if \(!opts\.keepShown && !stays\) invoke\('hide_picker'\);/);
});

test('информация о сессии есть всегда', () => {
  // Комментарий — рядом с ней и по той же причине: оба про сессию как
  // таковую, а не про её окно, живость или каталог, и потому есть у любой
  // строки с настоящим id.
  const ids = availableActions({ id: 'a' }).map(a => a.id);
  assert.deepStrictEqual(ids, ['show', 'comment', 'info']);
});

test('без конфига список действий прежний', () => {
  // Второй аргумент необязателен: вызов остаётся годным там, где конфига под
  // рукой нет.
  const row = { id: 'a', cwd: '/home/user/x' };
  assert.deepStrictEqual(availableActions(row).map(a => a.id), ['show', 'new', 'terminal', 'comment', 'info']);
  assert.deepStrictEqual(availableActions(row, {}).map(a => a.id), ['show', 'new', 'terminal', 'comment', 'info']);
});

test('действия папки идут первыми, когда путь переводится', () => {
  const ids = availableActions({ id: 'a', cwd: '/home/user/x' }, CONFIGURED).map(a => a.id);
  assert.deepStrictEqual(ids, ['show', 'editor', 'explorer', 'new', 'terminal', 'comment', 'info']);
});

test('Ctrl+O: папка сессии в редакторе — тем же правилом, что действия папки', () => {
  // Пункт стоит там же, где настроенные действия: открывается путь на этой
  // машине, и без pathMap открывать нечего.
  const zed = availableActions({ id: 'a', cwd: '/home/user/x' }, CONFIGURED, { editorLabel: 'Zed' });
  assert.deepStrictEqual(zed[1], { id: 'editor', label: 'Open in Zed' });
  // Пока Rust не ответил (или не нашёл ни одного редактора), подпись общая:
  // нажатие всё равно дойдёт до open_in_editor, и отказ тот назовёт словами.
  const [, plain] = availableActions({ id: 'a', cwd: '/home/user/x' }, CONFIGURED);
  assert.strictEqual(plain.label, 'Open in editor');
  const outside = availableActions({ id: 'a', cwd: '/etc/nginx' }, CONFIGURED).map(a => a.id);
  assert.ok(!outside.includes('editor'), 'путь не переводится — пункт вёл бы в никуда');
  for (const row of [
    { kind: 'project', id: '/home/user/x', cwd: '/home/user/x' },
    { kind: 'snapshot-session', id: 'a', cwd: '/home/user/x' },
  ]) {
    const ids = availableActions(row, CONFIGURED).map(a => a.id);
    assert.ok(ids.includes('editor'), `у строки kind=${row.kind} нет пункта редактора`);
  }
});

test('сессия вне общего дерева настроенных действий не получает', () => {
  // Пункт, открывающий несуществующую папку, хуже отсутствующего.
  const ids = availableActions({ id: 'a', cwd: '/etc/nginx' }, CONFIGURED).map(a => a.id);
  assert.deepStrictEqual(ids, ['show', 'new', 'terminal', 'comment', 'info']);
});

test('настроенное действие доносит до меню свою подпись и клавишу', () => {
  const action = availableActions({ id: 'a', cwd: '/home/user/x' }, CONFIGURED)
    .find(a => a.id === 'explorer');
  assert.strictEqual(action.label, 'Open in Explorer');
  assert.strictEqual(action.hotkey, 'Ctrl+Shift+E');
});

// Сквозной сторож на весь шов настроенной буквы: normalizeConfig кладёт
// menuKey в разобранное действие, availableActions обязана пронести его
// в объект пункта меню, а menuKeys — превратить в настоящую букву. Тест на
// объектах availableActions с уже готовым menuKey (как в CONFIGURED выше) эту
// дорогу не проверяет: он не видит normalizeConfig и не поймал бы потерю поля
// при пересборке пункта — что и произошло во всех трёх ветках availableActions.
test('буква из config.yaml доезжает до меню всей дорогой: normalizeConfig → availableActions → menuKeys', () => {
  const cfg = normalizeConfig({
    pathMap: { remote: '/home/user', local: '\\\\nas\\home' },
    actions: [{ id: 'cursor', label: 'Open in Cursor', menuKey: 'y', argv: ['cursor', '{localPath}'] }],
  });

  const sessionRow = { id: 'a', cwd: '/home/user/x' };
  const projectRow = { kind: 'project', id: '/home/user/x', cwd: '/home/user/x' };
  const snapshotSessionRow = { kind: 'snapshot-session', id: 'a', cwd: '/home/user/x' };

  for (const row of [sessionRow, projectRow, snapshotSessionRow]) {
    const menuActions = availableActions(row, cfg);
    const letters = menuKeys(menuActions);
    const index = menuActions.findIndex(a => a.id === 'cursor');
    assert.ok(index >= 0, `настроенное действие пропало у строки kind=${row.kind}`);
    assert.strictEqual(
      letters[index], 'y',
      `буква настроенного действия не дошла до меню у строки kind=${row.kind}`,
    );
  }
});

test('переклейку предлагают только живой сессии с pid', () => {
  const attach = row => availableActions(row).find(a => a.id === 'attach');
  assert.strictEqual(attach({ id: 'a', live: true, pid: 42 }).label, 'Copy reptyr command');
  // Мёртвой тянуть нечего, даже если pid откуда-то остался.
  assert.ok(!attach({ id: 'a', live: false, pid: 42 }));
  assert.ok(!attach({ id: 'a', live: true, pid: 0 }));
});

test('PR предлагается, когда ссылка разбирается в номер', () => {
  const actions = availableActions({ id: 'a', pr_url: 'https://github.com/o/r/pull/42' });
  const pr = actions.find(a => a.id === 'pr');
  assert.strictEqual(pr.label, 'Open PR #42');
});

test('мусор вместо ссылки на PR пункта не даёт', () => {
  const ids = availableActions({ id: 'a', pr_url: 'не ссылка' }).map(a => a.id);
  assert.ok(!ids.includes('pr'));
});

// «Читали» на маке — это agentSeen: отметку ставит открытие сессии, и она же
// гасит кружок. Возврат в непрочитанное бессмыслен и без записи агента
// (agentUpdated === 0: нечего отматывать), и у строки, которая и так
// непрочитана. Спрашивается именно agentUpdated: у lastActivity появился откат
// на время транскрипта, и ненулевой он теперь у всякой сессии — в том числе у
// той, про которую хук не писал ни разу.
test('вернуть в непрочитанное можно только то, что читали', () => {
  const unread = row => availableActions(row).some(x => x.id === 'unread');
  assert.ok(unread({ id: 'a', agentSeen: true, agentUpdated: 5 }));
  assert.ok(!unread({ id: 'a', agentSeen: false, agentUpdated: 5 }));
  assert.ok(!unread({ id: 'a', agentSeen: true, agentUpdated: 0 }));
  // Время транскрипта записи агента не заменяет: пункт был бы обещанием.
  assert.ok(!unread({ id: 'a', agentSeen: true, agentUpdated: 0, lastActivity: 5 }));
});

// Зеркало предыдущего: пометить просмотренным есть смысл ровно там, где
// непрочитанное — то есть у строки с записью агента, которую ещё не читали.
test('пометить просмотренным можно только непрочитанное', () => {
  const seen = row => availableActions(row).some(x => x.id === 'seen');
  assert.ok(seen({ id: 'a', agentSeen: false, agentUpdated: 5 }));
  assert.ok(!seen({ id: 'a', agentSeen: true, agentUpdated: 5 }));
  assert.ok(!seen({ id: 'a', agentSeen: false, agentUpdated: 0 }));
  assert.ok(!seen({ id: 'a', agentSeen: false, agentUpdated: 0, lastActivity: 5 }));
});

// Два пункта об одном и том же и обязаны исключать друг друга: строка, где
// предлагают оба сразу, значила бы, что условия разошлись.
test('«просмотрено» и «непрочитано» не предлагаются вместе', () => {
  for (const agentSeen of [true, false]) {
    const ids = availableActions({ id: 'a', agentSeen, agentUpdated: 5 }).map(a => a.id);
    assert.strictEqual(
      Number(ids.includes('seen')) + Number(ids.includes('unread')), 1,
      `agentSeen=${agentSeen}: ровно один из пары`,
    );
  }
});

// Пункт меню и бейдж в строке разбирают одну и ту же ссылку. Пока номер им даёт
// одна функция, разойтись они не могут — тест сторожит именно это: ссылка,
// которая дала бейдж, обязана дать и пункт меню, и наоборот.
test('пункт меню и бейдж PR судят по ссылке одинаково', () => {
  const links = [
    'https://github.com/o/r/pull/3',
    'https://github.com/o/r/pull/3/files',
    'https://github.com/o/r/pull/',
    'http://github.com/o/r/pull/3',
    'https://github.com/o/r/issues/3',
    '',
  ];
  for (const pr_url of links) {
    const inMenu = availableActions({ id: 'a', pr_url }).some(x => x.id === 'pr');
    const inRow = prBadgeHtml({ pr_url }) !== '';
    assert.strictEqual(inMenu, inRow, `расходятся на ${pr_url || '(пусто)'}`);
    assert.strictEqual(inMenu, prNumber(pr_url) !== '');
  }
});

test('новая сессия предлагается и сессии, и проекту', () => {
  const forSession = availableActions({ id: 'a', cwd: '/p', live: true, pid: 42 })
    .map(a => a.id);
  assert.ok(forSession.includes('new'), forSession);

  const forProject = availableActions({ kind: 'project', id: '/p', cwd: '/p' })
    .map(a => a.id);
  assert.deepStrictEqual(forProject, ['new', 'terminal']);
});

test('строке проекта не предлагают того, чему нужна сессия', () => {
  // PR, «прочитано» и reptyr держатся за запись агента и за pid — у каталога
  // нет ни того, ни другого. Карточка сессии у проекта тоже пуста.
  const ids = availableActions({
    kind: 'project', id: '/p', cwd: '/p',
    pr_url: 'https://github.com/o/r/pull/3', live: true, pid: 42,
    lastActivity: 1, agentUpdated: 1, agentSeen: true,
  }).map(a => a.id);
  assert.deepStrictEqual(ids, ['new', 'terminal']);
});

test('у проекта есть действия папки, когда путь переводится', () => {
  const ids = availableActions(
    { kind: 'project', id: '/remote/p', cwd: '/remote/p' },
    { pathMap: { remote: '/remote', local: '/local' },
      actions: [{ id: 'explorer', label: 'Open in Explorer', hotkey: 'Ctrl+Shift+E' }] },
  ).map(a => a.id);
  assert.deepStrictEqual(ids, ['new', 'terminal', 'editor', 'explorer']);
});

test('строке зелийной сессии предлагается только информация', () => {
  // Ни записи агента, ни pid, ни каталога — всё сессионное ей не подходит, а
  // присоединение висит на Enter и в меню не прячется.
  const actions = availableActions({ kind: 'zellij', id: 'zellij:home', zellij: 'home', live: true });
  assert.deepStrictEqual(actions, [{ id: 'info', label: 'Session info' }]);
});

// Заголовок снимка — не сессия: ни каталога, ни записи агента, ни pid у него
// нет вовсе, и общая ветка предлагала ему одну «Session info», рисовавшую
// карточку сессии по строке, в которой сессии нет. Восстановление в меню
// стоит вопреки общему правилу «открытие висит на Enter»: другого дела у
// заголовка нет, и без этого пункта меню было бы пустым.
test('заголовку снимка предлагается только восстановление', () => {
  const actions = availableActions({ kind: 'snapshot', id: 'snap-1', label: '20:13 · 2026-08-15' });
  assert.deepStrictEqual(actions, [{ id: 'restore', label: 'Restore snapshot' }]);
});

test('заголовку снимка не предлагают того, чему нужна сессия', () => {
  // Поля сессии в такой строке взяться неоткуда, но если они когда-нибудь
  // появятся — меню обязано остаться прежним: снимок это запись о месте окна,
  // а не работа агента.
  const ids = availableActions({
    kind: 'snapshot', id: 'snap-1', cwd: '/home/user/x',
    pr_url: 'https://github.com/o/r/pull/3', live: true, pid: 42,
    lastActivity: 1, agentUpdated: 1, agentSeen: true,
  }, CONFIGURED).map(a => a.id);
  assert.deepStrictEqual(ids, ['restore']);
});

// Строка внутри снимка несёт настоящий id сессии и настоящий каталог, но ни
// одного поля самой сессии. Каталог честен — на нём и держатся оба
// оставленных пункта; всё, что читает работу агента (info, pr, seen/unread,
// attach), по такой строке нарисовало бы пустоту.
test('строке внутри снимка предлагают каталог, а не сессию', () => {
  const row = {
    kind: 'snapshot-session', id: 'abc123', snapshotId: 'snap-1',
    cwd: '/home/user/x', label: 'x', open: false,
  };
  assert.deepStrictEqual(availableActions(row, CONFIGURED).map(a => a.id), ['editor', 'explorer', 'new', 'terminal']);
  assert.deepStrictEqual(availableActions(row).map(a => a.id), ['new', 'terminal']);
});

test('строке внутри снимка не предлагают того, чему нужна сессия', () => {
  const ids = availableActions({
    kind: 'snapshot-session', id: 'abc123', snapshotId: 'snap-1', cwd: '/home/user/x',
    pr_url: 'https://github.com/o/r/pull/3', live: true, pid: 42,
    lastActivity: 1, agentUpdated: 1, agentSeen: true,
  }).map(a => a.id);
  assert.deepStrictEqual(ids, ['new', 'terminal']);
});

test('строка внутри снимка без каталога меню не набирает', () => {
  // Пустой список — не оплошность: восстановление у неё висит на Enter, а
  // каталога, за который можно тянуть, нет. Меню на такой строке не
  // открывается вовсе (sessions.html), и пустая рамка человеку не показывается.
  const ids = availableActions({ kind: 'snapshot-session', id: 'abc123', cwd: '' }, CONFIGURED);
  assert.deepStrictEqual(ids, []);
});

// Сторож на будущее, и сторожит он решение, а не поведение: у каждого вида
// строки, который может оказаться под курсором, меню решено поимённо. Новый
// вид, заведённый потом, молча свалился бы в общую ветку сессии и получил бы
// её пункты — по строке, у которой их нечем наполнить. Строка здесь одна на
// всех и несёт всё сразу: так видно не «что есть у этого вида», а «что вид
// пропускает».
//
// `section` и `block-subhead` в список не входят намеренно: до меню они не
// доезжают — заголовок секции отсекает openMenu, а подзаголовок не строка
// списка вовсе и в `rows` не попадает.
test('меню решено для каждого вида строки, а не досталось ему по умолчанию', () => {
  const everything = {
    id: 'abc123', cwd: '/home/user/x', live: true, pid: 42,
    pr_url: 'https://github.com/o/r/pull/3', lastActivity: 1, agentUpdated: 1, agentSeen: true,
    zellij: 'home', snapshotId: 'snap-1',
  };
  const decided = {
    interactive: ['show', 'editor', 'explorer', 'pr', 'unread', 'snooze', 'attach', 'new', 'terminal', 'comment', 'info'],
    // Комментария у зелийной строки нет намеренно: настоящего id сессии у
    // неё не бывает, а комментарий ключуется именно им — общий список на
    // машине агрегатора хранится по id.
    zellij: ['info'],
    project: ['new', 'terminal', 'editor', 'explorer'],
    snapshot: ['restore'],
    // Пусто, и это решение, а не пропуск: под днём снимков несколько, и
    // «восстанови их все» никто не просил. Такое меню openMenu не открывает.
    'snapshot-day': [],
    'snapshot-session': ['editor', 'explorer', 'new', 'terminal'],
  };
  for (const [kind, ids] of Object.entries(decided)) {
    assert.deepStrictEqual(
      availableActions({ ...everything, kind }, CONFIGURED).map(a => a.id), ids,
      `вид ${kind}`,
    );
  }
});

// Пункт, который меню предлагает, а runAction не умеет, молчит: `runAction`
// сперва проверяет, есть ли id в списке (есть), потом перебирает свои ветки и,
// не найдя ни одной, просто выходит. Ни ошибки, ни следа — человек видит, что
// нажатие ничего не сделало, и объяснения этому нет нигде. Так и приехало бы
// восстановление снимка, добавленное в availableActions и забытое в
// sessions.html.
//
// Сторож текстовый, потому что поведением это не поймать: чтобы выполнить
// runAction по-настоящему, нужны invoke, restoreSnabshot и половина страницы.
// Список id спрашивается у самой availableActions, а не переписывается сюда
// вторым перечислением — оно разошлось бы с первым на первой же правке.
// Конфига в спросе нет намеренно: настроенные действия runAction выполняет
// общей веткой по CONFIG.actions, своей у них не бывает.
test('каждый встроенный пункт меню обработан в runAction', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');
  const src = html.match(/\n {2}function runAction\(row, id\) \{[\s\S]*?\n {2}\}\n/);
  assert.ok(src, 'runAction не найден в sessions.html — тест сторожит не то');

  const rich = {
    id: 'abc123', cwd: '/home/user/x', live: true, pid: 42,
    pr_url: 'https://github.com/o/r/pull/3', lastActivity: 1, agentUpdated: 1, agentSeen: true,
  };
  const ids = new Set([
    ...availableActions(rich),
    ...availableActions({ ...rich, agentSeen: false }),
    ...availableActions(rich, {}, { snoozedUntil: 1000 }),
    ...availableActions({ ...rich, source: 'remote-host' }, { autoCompact: { enabled: true } }, { autoExtendUntil: 1000 }),
    ...availableActions({ ...rich, disconnected: true }),
    ...availableActions({ ...rich, lost: true }, {}, { canCloseWindow: true }),
    ...availableActions({ kind: 'snapshot', id: 'snap-1' }),
    ...availableActions({ kind: 'project', id: '/p', cwd: '/p' }),
    // Сессия приложения: у неё свой пункт, и он тоже обязан быть разобран.
    ...availableActions(DESKTOP_ROW),
    // Строки с ssh-источника: «Open in Codex» у сессии Claude и у проекта,
    // «Continue in Codex» у закрытого codex.
    ...availableActions({ ...rich, source: 'remote-host' }),
    ...availableActions({ kind: 'project', id: '/p', cwd: '/p', source: 'remote-host' }),
    ...availableActions({ ...rich, live: false, vendor: 'codex', source: 'remote-host' }),
    ...availableActions({ ...rich, live: false, vendor: 'agy', source: 'remote-host' }),
    ...availableActions({ ...rich, live: false, vendor: 'gemini', source: 'remote-host' }),
    // Этот пункт availableActions не отдаёт вовсе — его добавляет страница
    // (`actionsFor`), когда окно можно открыть на машине трекера.
    { id: 'open-remote' },
    // Раскладки — тем же порядком: их страница добавляет там, где окно строки
    // стоит на своей машине.
    { id: 'tile' }, { id: 'cascade' },
  ].map(a => a.id));
  assert.ok(ids.size > 1, 'список пунктов вышел слишком коротким — тест сторожит не то');

  for (const id of ids) {
    // Пункты вендоров разбираются не по литералу, а по таблице вендоров —
    // для них runAction прогоняется на деле, на строке того же вендора.
    const vendorItem = id.match(/^(.+)-(new|continue)$/);
    const handled = vendorItem
      ? runActionCalls({ id: 'abc123', cwd: '/home/user/x', vendor: vendorItem[1] }, id).length === 1
      : src[0].includes(`id === '${id}'`);
    assert.ok(
      handled,
      `пункт ${id} есть в меню, но runAction его не разбирает — нажатие промолчит`,
    );
  }
});

// Пункты раскладки предлагает страница, а не availableActions: условие у них
// про машину, а не про строку, — то же, что у Enter на строке с открытым
// окном. Сторож текстовый, как и соседний: `actionsFor` живёт в sessions.html
// и без половины страницы не исполняется. Второе правило про то же самое
// («а тут проверим адрес и хост руками») разошлось бы с первым
// молча: пункты остались бы на экране, а просьба кончалась бы отказом.
test('пункты раскладки предлагаются по тому же правилу, что и подъём окна', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');
  const src = html.match(/\n {2}function actionsFor\(row\) \{[\s\S]*?\n {2}\}\n/);
  assert.ok(src, 'actionsFor не найдена в sessions.html — тест сторожит не то');
  assert.ok(src[0].includes('rowCanFocus(row)'),
    'условие пунктов раскладки разошлось с правилом Enter — второе такое правило разъедется молча');
  for (const id of ['tile', 'cascade']) {
    assert.ok(src[0].includes(`id: '${id}'`), `пункта ${id} нет в actionsFor`);
  }
});

// --- Спека и план в меню ^K (Task T5) ------------------------------------

test('план и спека дают пункты меню, план первым', () => {
  // План главнее спеки — за ним и приходят: спека отвечает «что решили», план
  // — «где сейчас».
  const acts = availableActions({
    kind: 'session',
    cwd: '/home/user/p',
    plan: 'docs/superpowers/plans/a.md',
    spec: 'docs/superpowers/specs/a-design.md',
  }, { pathMap: { remote: '/home/user', local: '/local' }, actions: [] });
  const docs = acts.filter(a => a.id === 'plan' || a.id === 'spec').map(a => a.id);
  assert.deepStrictEqual(docs, ['plan', 'spec']);
});

test('без pathMap пунктов бумаг нет вовсе', () => {
  // Файл лежит на машине агрегатора, и открыть его здесь можно только через
  // переведённый путь. То же правило, что у действий с папкой: пункт меню,
  // ведущий в никуда, хуже отсутствующего.
  const acts = availableActions({
    kind: 'session', cwd: '/home/user/p', plan: 'docs/superpowers/plans/a.md',
  }, { pathMap: {}, actions: [] });
  assert.deepStrictEqual(acts.filter(a => a.id === 'plan'), []);
});

test('есть только спека — только её пункт', () => {
  const acts = availableActions({
    kind: 'session', cwd: '/home/user/p', spec: 'docs/superpowers/specs/a-design.md',
  }, { pathMap: { remote: '/home/user', local: '/local' }, actions: [] });
  const docs = acts.filter(a => a.id === 'plan' || a.id === 'spec').map(a => a.id);
  assert.deepStrictEqual(docs, ['spec']);
});

test('спека, записанная в чужой каталог, даёт пункт по своему пути', () => {
  // Каталог строки здесь ни при чём: абсолютный путь переводится сам, и пункт
  // есть, пока его переводит pathMap.
  const cfg = { pathMap: { remote: '/home/user', local: '/local' }, actions: [] };
  const spec = '/home/user/grafana/docs/superpowers/specs/a-design.md';
  const acts = availableActions({ kind: 'session', cwd: '/home/user/otel', spec }, cfg);
  assert.deepStrictEqual(acts.filter(a => a.id === 'spec').map(a => a.id), ['spec']);
  const outside = availableActions({ kind: 'session', cwd: '/home/user/otel',
    spec: '/srv/x/docs/specs/a.md' }, cfg);
  assert.deepStrictEqual(outside.filter(a => a.id === 'spec'), []);
});

// --- Сессия приложения и своя строка под Windows --------------------------

test('сессии приложения не предлагают reptyr', () => {
  // pid у неё настоящий — агрегатор находит процесс, — то есть без оговорки
  // пункт стоял бы в меню и давал команду, которой не за что взяться: reptyr
  // перевешивает процесс на другой терминал, а терминала у сессии Claude
  // Desktop нет вовсе.
  const live = { ...DESKTOP_ROW, live: true, pid: 42 };
  assert.ok(!availableActions(live).some(a => a.id === 'attach'));
  // Та же строка, заведённая терминалом, пункт сохраняет: разница именно в
  // происхождении, а не в живости или pid.
  assert.ok(availableActions({ ...live, entrypoint: 'cli' }).some(a => a.id === 'attach'));
});

// Пункты, которые на своей строке под Windows не сработают. Причин две
// разные, и обе молчаливые: `new`, `terminal`, `attach` и `resume` уходят
// через `/bin/sh -c` (`commandParts`), которого там нет, а `comment` зовёт
// местный агрегатор мимо bash-обёртки, где ветка `--comment` не разбирается
// вовсе. Мерка на обе одна — `isWindowsLocalRow`.
const SHELL_ITEMS = ['new', 'terminal', 'attach', 'resume', 'comment'];

// Строка, несущая всё сразу: так видно не «что осталось», а «что мерка
// пропускает» — тем же приёмом, что и сторож видов строк выше.
const WIN_ROW = {
  kind: 'interactive', id: 'abc123', cwd: 'X:\\projects\\demo', live: true, pid: 42,
  entrypoint: 'claude-desktop', source: 'local',
};

test('под Windows у своей строки не остаётся ни одного пункта через шелл', () => {
  const ids = availableActions(WIN_ROW, CONFIGURED, { os: 'windows' }).map(a => a.id);
  for (const id of SHELL_ITEMS) assert.ok(!ids.includes(id), `${id} остался: ${ids.join(',')}`);
  // Пустым меню при этом не становится: настроенное действие с папкой,
  // Answer, Snooze и «Session info» работают там как прежде.
  assert.deepStrictEqual(ids, ['show', 'answer', 'editor', 'explorer', 'snooze', 'info']);
});

test('под Windows строка с ssh-источника пункты сохраняет', () => {
  // Мерка по строке, а не по системе пикера: команда такой строки уходит
  // `ssh -t host`, и все пять пунктов честно работают. Спрятать их значило
  // бы отобрать рабочее.
  const ids = availableActions(
    { ...WIN_ROW, cwd: '/home/user/site', source: 'build-host', entrypoint: 'cli' },
    CONFIGURED, { os: 'windows' },
  ).map(a => a.id);
  for (const id of ['new', 'terminal', 'attach', 'comment']) {
    assert.ok(ids.includes(id), `${id} пропал: ${ids.join(',')}`);
  }
});

test('на маке своя строка пункты сохраняет', () => {
  const ids = availableActions(
    { ...WIN_ROW, cwd: '/home/user/site', entrypoint: 'cli' }, CONFIGURED, { os: 'macos' },
  ).map(a => a.id);
  for (const id of ['new', 'terminal', 'attach', 'comment']) {
    assert.ok(ids.includes(id), `${id} пропал: ${ids.join(',')}`);
  }
});

test('несказанная система оставляет список прежним', () => {
  // Пункт, спрятанный по догадке, хуже показанного: у вызова без `opts` —
  // а такие есть в соседних тестах формы строки — поведение обязано остаться
  // тем же, что и до появления мерки.
  const withOpts = availableActions(WIN_ROW, CONFIGURED, {}).map(a => a.id);
  assert.deepStrictEqual(availableActions(WIN_ROW, CONFIGURED).map(a => a.id), withOpts);
  assert.ok(withOpts.includes('new'), withOpts.join(','));
});

test('под Windows своя строка проекта и строка снимка теряют те же два пункта', () => {
  // Копий у `new` и `terminal` три — общая ветка, строка проекта и строка
  // внутри снимка, — и правило обязано стоять при каждой, иначе оно работало
  // бы через строку.
  const project = availableActions(
    { kind: 'project', id: 'X:\\projects\\demo', cwd: 'X:\\projects\\demo', source: 'local' },
    CONFIGURED, { os: 'windows' },
  ).map(a => a.id);
  assert.deepStrictEqual(project, ['editor', 'explorer']);
  const snap = availableActions(
    { kind: 'snapshot-session', id: 'abc123', cwd: 'X:\\projects\\demo', source: 'local' },
    CONFIGURED, { os: 'windows' },
  ).map(a => a.id);
  assert.deepStrictEqual(snap, ['editor', 'explorer']);
});

// --- SSH Remote ----------------------------------------------------------------

test('SSH Remote: пункт редактора, план и спека есть без карты путей, настроенные действия — нет', () => {
  // Zed открывает удалённую папку по ssh сам, и сетевой диск ему не нужен. А
  // настроенное действие подставляет `{localPath}` — без карты ему открывать
  // нечего, и пункт вёл бы в никуда.
  const cfg = {
    sshHost: 'build-host.example', editorSshRemote: true,
    actions: CONFIGURED.actions,
  };
  const row = { id: 'a', cwd: '/srv/x', plan: 'docs/plan.md', spec: '/srv/y/spec.md' };
  const ids = availableActions(row, cfg, { editorLabel: 'Zed', editorId: 'zed' }).map(a => a.id);
  assert.ok(ids.includes('editor'), ids.join(','));
  assert.ok(ids.includes('plan'), ids.join(','));
  assert.ok(ids.includes('spec'), ids.join(','));
  assert.ok(!ids.includes('explorer'), ids.join(','));
});

test('SSH Remote: с другим редактором пункты держатся за карту путей, как прежде', () => {
  const cfg = { sshHost: 'build-host.example', editorSshRemote: true };
  const row = { id: 'a', cwd: '/srv/x', plan: 'docs/plan.md' };
  const ids = availableActions(row, cfg, { editorLabel: 'VS Code', editorId: 'vscode' }).map(a => a.id);
  assert.ok(!ids.includes('editor'), ids.join(','));
  assert.ok(!ids.includes('plan'), ids.join(','));
});

// ── Type в ^K: тип проекта у строки проекта и у сессии ──────────────────────

const TYPES = { projectTypes: ['work', 'home', 'alpha'] };
const typeItems = (row, opts) => availableActions(row, {}, opts).filter(a => a.id.startsWith('type:'));

test('выбор типов: work и home всегда, встреченные в проектах — по алфавиту, без дублей и мусора', () => {
  assert.deepStrictEqual(projectTypeChoices([
    { projectType: 'zeta' }, { projectType: 'home' }, { projectType: '' }, { projectType: 'alpha' },
    { projectType: 'zeta' }, null, { projectType: 'untyped' }, { projectType: 'none' },
  ]), ['work', 'home', 'alpha', 'zeta']);
  assert.deepStrictEqual(projectTypeChoices(undefined), ['work', 'home']);
});

test('у строки проекта пункт Type есть, текущий отмечен, none — снять', () => {
  const row = { kind: 'project', id: '/p/site', cwd: '/p/site', projectType: 'home' };
  const items = typeItems(row, TYPES);
  assert.deepStrictEqual(items.map(a => a.id), ['type:work', 'type:home', 'type:alpha', 'type:none']);
  assert.deepStrictEqual(items.filter(a => a.checked).map(a => a.id), ['type:home']);
  assert.ok(items.every(a => /^Type: /.test(a.label)), items.map(a => a.label).join());
});

test('без текущего типа пункта none нет — снимать нечего', () => {
  const row = { kind: 'project', id: '/p/site', cwd: '/p/site', projectType: '' };
  assert.ok(!typeItems(row, TYPES).some(a => a.id === 'type:none'));
});

test('у сессии пункт Type ставит тип её projectCwd; без projectCwd (старый агрегатор) — нет', () => {
  const session = { id: 's', cwd: '/p/site/.worktrees/x', projectCwd: '/p/site', projectType: 'work', agentUpdated: 0 };
  assert.ok(typeItems(session, TYPES).length > 0);
  assert.strictEqual(projectTypeTarget(session), '/p/site');
  const old = { ...session, projectCwd: '' };
  assert.deepStrictEqual(typeItems(old, TYPES), []);
});

test('без дороги до менеджера пункта Type нет', () => {
  const row = { kind: 'project', id: '/p/site', cwd: '/p/site', projectType: '' };
  assert.deepStrictEqual(typeItems(row, {}), []);
  assert.deepStrictEqual(typeItems(row, undefined), []);
});

test('цель не POSIX-путь (Windows) — пункта нет: менеджер такой отвергнет', () => {
  // UNC вместо буквы диска — см. комментарий в test/path-map.test.js.
  const row = { kind: 'project', id: '\\\\nas\\p', cwd: '\\\\nas\\p', projectType: '' };
  assert.deepStrictEqual(typeItems(row, TYPES), []);
  const session = { id: 's', cwd: 'x', projectCwd: '\\\\nas\\x', projectType: '' };
  assert.deepStrictEqual(typeItems(session, TYPES), []);
});

test('у зелийной строки и снимка пункта Type нет', () => {
  assert.deepStrictEqual(typeItems({ kind: 'zellij', cwd: '/p', projectCwd: '/p' }, TYPES), []);
  assert.deepStrictEqual(typeItems({ kind: 'snapshot', id: 'sn', cwd: '/p' }, TYPES), []);
});

// ── Автокомпакт одной сессии ────────────────────────────────────────────────
//
// Подпись называет текущее состояние, нажатие его переворачивает. Пункт есть
// только при включённом режиме: без таймера флаг ничего не значит.

const COMPACT_ON = normalizeConfig({ autoCompact: { enabled: true } });
const compactItem = (row, config = COMPACT_ON, opts) =>
  availableActions(row, config, opts).find(a => a.id === 'auto-compact');

test('пункт автокомпакта называет текущее состояние', () => {
  assert.strictEqual(compactItem({ id: 'a', live: true, autoCompact: true }).label, 'Auto-compact: on');
  assert.strictEqual(compactItem({ id: 'a', live: true, autoCompact: false }).label, 'Auto-compact: off');
});

test('пункта автокомпакта нет без режима, у неживой строки и строки без id', () => {
  assert.strictEqual(compactItem({ id: 'a', live: true, autoCompact: true }, normalizeConfig({})), undefined);
  assert.strictEqual(compactItem({ id: 'a', live: false, autoCompact: true }), undefined);
  assert.strictEqual(compactItem({ live: true, autoCompact: true }), undefined);
});

test('у своей строки на Windows пункта автокомпакта нет', () => {
  // Та же причина, что у комментария: ветку `--auto-compact` местный
  // агрегатор на Windows не разбирает, и пикер принял бы молчание за успех.
  assert.strictEqual(
    compactItem({ id: 'a', live: true, autoCompact: true, source: 'local' }, COMPACT_ON, { os: 'windows' }),
    undefined,
  );
});

test('у местного источника пункта автокомпакта нет и на маке с Linux', () => {
  // Таймер местному источнику не шлёт: `claude-wt` живёт на машине агрегатора.
  for (const os of ['macos', 'linux']) {
    assert.strictEqual(compactItem({ id: 'a', live: true, autoCompact: true, source: 'local' }, COMPACT_ON, { os }),
      undefined, os);
  }
  assert.ok(compactItem({ id: 'a', live: true, autoCompact: true, source: 'remote-host' }, COMPACT_ON, { os: 'macos' }));
});

// ── Ручной Auto extend на выбранное время ──────────────────────────────────

test('Auto extend… и Stop auto extend стоят сразу после Auto-compact и не требуют extend/extendParents', () => {
  const row = { id: 'a', live: true, autoCompact: false, source: 'remote-host' };
  const plain = availableActions(row, COMPACT_ON);
  const compactIdx = plain.findIndex(a => a.id === 'auto-compact');
  assert.strictEqual(plain[compactIdx + 1].id, 'auto-extend');
  assert.strictEqual(plain[compactIdx + 1].label, 'Auto extend…');
  assert.ok(!plain.some(a => a.id === 'auto-extend-stop'));

  // Когда активен — сначала Stop auto extend, следом Auto extend… для продления.
  const active = availableActions(row, COMPACT_ON, { autoExtendUntil: 9999 });
  const cIdx = active.findIndex(a => a.id === 'auto-compact');
  assert.deepStrictEqual(active.slice(cIdx + 1, cIdx + 3), [
    { id: 'auto-extend-stop', label: 'Stop auto extend' },
    { id: 'auto-extend', label: 'Auto extend…' },
  ]);

  // Отсутствует без autoCompact.enabled, у неживой, локальной и Codex/agy.
  for (const [r, cfg] of [
    [row, normalizeConfig({})],
    [{ ...row, live: false }, COMPACT_ON],
    [{ ...row, source: 'local' }, COMPACT_ON],
    [{ ...row, vendor: 'codex' }, COMPACT_ON],
    [{ ...row, vendor: 'agy' }, COMPACT_ON],
  ]) {
    const ids = availableActions(r, cfg, { autoExtendUntil: 9999 }).map(a => a.id);
    assert.ok(!ids.includes('auto-extend') && !ids.includes('auto-extend-stop'), JSON.stringify(r));
  }
});

// ── режим ответов ──────────────────────────────────────────────────────────
// Пункт `Answer` — у каждой строки сессии в любом статусе и только на Windows:
// кадр строит windows11-manager своей машины.
test('Answer есть у любой строки сессии, только на Windows', () => {
  const ids = (row, os = 'windows') => availableActions(row, {}, { os }).map(a => a.id);
  const base = { id: 's1', live: true, cwd: '/w', agentUpdated: 100, agentSeen: true };
  for (const extra of [
    { agentAsks: true }, { agentState: 'idle' }, { agentState: 'active' }, { live: false },
    { vendor: 'codex' }, { vendor: 'agy', agentState: 'active' }, { windowHost: 'other' },
  ]) {
    assert.ok(ids({ ...base, ...extra }).includes('answer'), JSON.stringify(extra));
    assert.ok(!ids({ ...base, ...extra }, 'macos').includes('answer'), JSON.stringify(extra));
  }
  assert.ok(!ids(base, 'linux').includes('answer'));
  for (const kind of ['project', 'zellij', 'snapshot', 'snapshot-day', 'section', 'sublist-group', 'snapshot-session']) {
    assert.ok(!ids({ ...base, kind }).includes('answer'), kind);
  }
  // У строк без сессии (`child-strip`, `⋯`) нет id.
  assert.ok(!ids({ kind: 'tail' }).includes('answer'));
  const list = ids(base);
  assert.deepStrictEqual(list.slice(0, 2), ['show', 'answer']);
  assert.strictEqual(availableActions(base, {}, { os: 'windows' }).find(a => a.id === 'answer').label, 'Answer');
  // Счёт ждущих не расширен: расширено только меню.
  assert.strictEqual(canAnswerRow({ ...base, agentState: 'active' }), false);
});

test('canAnswerRow — живость и вопрос, мусор не считается', () => {
  assert.strictEqual(canAnswerRow({ live: true, agentAsks: true }), true);
  assert.strictEqual(canAnswerRow({ live: true, agentDialog: true }), true);
  assert.strictEqual(canAnswerRow({ live: true, agentAsks: 'true' }), false);
  assert.strictEqual(canAnswerRow({ live: false, agentAsks: true }), false);
  assert.strictEqual(canAnswerRow(null), false);
});

test('canAnswerRow — готовая непросмотренная живая сессия: review и idle после attention', () => {
  const ready = { live: true, agentSeen: false };
  assert.strictEqual(canAnswerRow({ ...ready, agentState: 'review' }), true);
  assert.strictEqual(canAnswerRow({ ...ready, agentState: 'idle', agentEvent: 'attention' }), true);
  // Просмотренную список проверки не возвращает (анти-цель дизайна 09.12).
  assert.strictEqual(canAnswerRow({ ...ready, agentSeen: true, agentState: 'review' }), false);
  // Простой без attention и работающий агент не ждут проверки.
  assert.strictEqual(canAnswerRow({ ...ready, agentState: 'idle', agentEvent: 'stop' }), false);
  assert.strictEqual(canAnswerRow({ ...ready, agentState: 'active' }), false);
  assert.strictEqual(canAnswerRow({ ...ready, live: false, agentState: 'review' }), false);
});

// ── Строка «N sessions waiting» ─────────────────────────────────────────────
// Считать надо то, что менеджер положит в `waiting` режима ответов
// (dock/waiting.js в windows11-manager): число в строке и M в `[N of M]` — одно.

/** Живая сессия с окном на этой машине, готовая и непросмотренная. */
function waiting(extra) {
  return {
    id: 'a', live: true, window: {}, windowHost: '', headId: '',
    agentState: 'review', agentSeen: false, ...extra,
  };
}
const both = (row, opts = {}) => [true, false].map(includeSeen => waitsForAnswer(row, { ...opts, includeSeen }));

test('waitingLabel — число и единственное число', () => {
  assert.strictEqual(waitingLabel(1), '1 session waiting');
  assert.strictEqual(waitingLabel(3), '3 sessions waiting');
  assert.strictEqual(waitingLabel(21), '21 sessions waiting');
});

test('непросмотренные ждут при обеих настройках: review, idle после attention, вопрос', () => {
  assert.deepStrictEqual(both(waiting()), [true, true]);
  assert.deepStrictEqual(both(waiting({ agentState: 'idle', agentEvent: 'attention' })), [true, true]);
  assert.deepStrictEqual(both(waiting({ agentAsks: true })), [true, true]);
});

test('includeSeen возвращает только просмотренные с вопросами', () => {
  assert.deepStrictEqual(both(waiting({ agentSeen: true, agentAsks: true })), [true, false]);
  assert.deepStrictEqual(both(waiting({ agentSeen: true, agentState: 'active', agentDialog: true })), [true, false]);
  // Готовую без вопросов менеджер и с флагом не зовёт, когда на неё смотрели.
  assert.deepStrictEqual(both(waiting({ agentSeen: true })), [false, false]);
});

test('без окна на этой машине сессия не ждёт: отвечать некуда', () => {
  assert.deepStrictEqual(both(waiting({ window: null })), [false, false]);
  assert.deepStrictEqual(both(waiting({ windowHost: 'other-box' })), [false, false]);
});

test('мёртвая, работающая и тихо простаивающая не ждут', () => {
  assert.deepStrictEqual(both(waiting({ live: false })), [false, false]);
  assert.deepStrictEqual(both(waiting({ agentState: 'active' })), [false, false]);
  assert.deepStrictEqual(both(waiting({ agentState: 'idle', agentEvent: 'stop', agentAsks: true })), [false, false]);
  assert.strictEqual(waitsForAnswer(null), false);
});

test('дети head и погашенные зовут только диалогом', () => {
  const dimmed = new Set(['a']);
  for (const [row, opts] of [[{ headId: 'boss' }, {}], [{}, { dimmed }]]) {
    // Готовая и вопросы в тексте ответа — не зовут.
    assert.deepStrictEqual(both(waiting(row), opts), [false, false]);
    assert.deepStrictEqual(both(waiting({ ...row, agentAsks: true }), opts), [false, false]);
    // Диалог держит агента — зовёт.
    assert.deepStrictEqual(both(waiting({ ...row, agentState: 'question', agentDialog: true }), opts), [true, true]);
    assert.deepStrictEqual(both(waiting({ ...row, agentState: 'active', agentDialog: true }), opts), [true, true]);
  }
});

test('ребёнок без живого родителя ждёт как обычная сессия, погашенный — нет', () => {
  const orphan = waiting({ headId: 'boss', headGone: true });
  assert.deepStrictEqual(both(orphan), [true, true]);
  assert.deepStrictEqual(both(orphan, { dimmed: new Set(['a']) }), [false, false]);
});

test('«непросмотрено», поставленное руками, сильнее детей и погашенных', () => {
  const marked = waiting({ headId: 'boss', agentMarkedUnread: true });
  assert.deepStrictEqual(both(marked, { dimmed: new Set(['a']) }), [true, true]);
});

test('отложенная сессия не ждёт ответа ни в одном статусе (включая question, dialog и agentMarkedUnread)', () => {
  const snoozed = new Set(['a']);
  for (const row of [
    waiting(),
    waiting({ agentAsks: true }),
    waiting({ agentState: 'question', agentDialog: true }),
    waiting({ agentState: 'active', agentDialog: true }),
    waiting({ agentMarkedUnread: true }),
    waiting({ agentState: 'idle', agentEvent: 'stop', agentMarkedUnread: true }),
  ]) {
    assert.deepStrictEqual(both(row, { snoozed }), [false, false], JSON.stringify(row));
  }
  assert.strictEqual(countWaiting([waiting(), waiting({ id: 'b' })], { includeSeen: true, snoozed }), 1);
});

test('countWaiting считает сессии, а не карточки: окон у сессии бывает несколько', () => {
  const rows = [waiting(), waiting(), waiting({ id: 'b' }), waiting({ id: 'c', agentSeen: true })];
  assert.strictEqual(countWaiting(rows, { includeSeen: true }), 2);
  assert.strictEqual(countWaiting([], { includeSeen: true }), 0);
});

test('«непросмотрено» на простаивающей зовёт и без уведомления — как у менеджера', () => {
  // canAnswerRow такую не берёт, а менеджер берёт: отметку ставят нарочно.
  const marked = waiting({ agentState: 'idle', agentEvent: 'stop', agentMarkedUnread: true });
  assert.deepStrictEqual(both(marked), [true, true]);
  assert.deepStrictEqual(both({ ...marked, headId: 'boss' }), [true, true]);
  // Работающей и мёртвой отметка не помогает.
  assert.deepStrictEqual(both({ ...marked, agentState: 'active' }), [false, false]);
  assert.deepStrictEqual(both({ ...marked, live: false }), [false, false]);
});

// ── Порядок Codex/Antigravity и разделители блока Type ───────────────────────

test('Open in Codex и Open in Antigravity стоят сразу после действий папки, до Open PR / plan / spec', () => {
  const claude = {
    kind: 'interactive', id: 's1', cwd: '/home/user/x', projectCwd: '/home/user/x',
    source: 'remote-host', live: true, pid: 42,
    pr_url: 'https://github.com/o/r/pull/7',
    plan: 'docs/plan.md', spec: 'docs/spec.md',
    agentUpdated: 1, agentSeen: true,
  };
  const claudeIds = availableActions(claude, CONFIGURED, TYPES).map(a => a.id);
  assert.deepStrictEqual(
    claudeIds.slice(0, 8),
    ['show', 'editor', 'explorer', 'codex-new', 'agy-new', 'pr', 'plan', 'spec'],
    `ssh Claude: ${claudeIds.join(',')}`,
  );

  // Закрытый codex: оба пункта Open in ..., а следом codex-continue — до PR.
  const closedCodex = { ...claude, live: false, vendor: 'codex' };
  const codexIds = availableActions(closedCodex, CONFIGURED, TYPES).map(a => a.id);
  assert.deepStrictEqual(
    codexIds.slice(0, 7),
    ['show', 'editor', 'explorer', 'codex-new', 'agy-new', 'codex-continue', 'pr'],
    `ssh закрытый codex: ${codexIds.join(',')}`,
  );

  // Закрытый agy: оба пункта Open in ..., а следом agy-continue — до PR.
  const closedAgy = { ...claude, live: false, vendor: 'agy' };
  const agyIds = availableActions(closedAgy, CONFIGURED, TYPES).map(a => a.id);
  assert.deepStrictEqual(
    agyIds.slice(0, 7),
    ['show', 'editor', 'explorer', 'codex-new', 'agy-new', 'agy-continue', 'pr'],
    `ssh закрытый agy: ${agyIds.join(',')}`,
  );

  // Живой codex и живой agy: оба пункта Open in ... сразу после действий папки, без Continue.
  const liveCodex = { ...claude, live: true, vendor: 'codex' };
  const liveCodexIds = availableActions(liveCodex, CONFIGURED, TYPES).map(a => a.id);
  assert.deepStrictEqual(
    liveCodexIds.slice(0, 6),
    ['show', 'editor', 'explorer', 'codex-new', 'agy-new', 'pr'],
    `ssh живой codex: ${liveCodexIds.join(',')}`,
  );

  const liveAgy = { ...claude, live: true, vendor: 'agy' };
  const liveAgyIds = availableActions(liveAgy, CONFIGURED, TYPES).map(a => a.id);
  assert.deepStrictEqual(
    liveAgyIds.slice(0, 6),
    ['show', 'editor', 'explorer', 'codex-new', 'agy-new', 'pr'],
    `ssh живой agy: ${liveAgyIds.join(',')}`,
  );

  // Строка проекта: действия папки перед codex-new / agy-new, чтобы блок Open совпадал с сессией.
  const project = { kind: 'project', id: '/home/user/x', cwd: '/home/user/x', source: 'remote-host' };
  const projectIds = availableActions(project, CONFIGURED, TYPES).map(a => a.id);
  assert.deepStrictEqual(
    projectIds.slice(0, 6),
    ['new', 'terminal', 'editor', 'explorer', 'codex-new', 'agy-new'],
    `ssh project: ${projectIds.join(',')}`,
  );
});

test('menuEntries отделяет блок Type разделителями без ведущих и хвостовых линий', () => {
  const act = id => ({ id, label: id });
  const shape = entries => entries.map(e => (e.kind === 'separator' ? '---' : `${e.index}:${e.action.id}`));

  // Сессия: блок Type в середине — разделители сверху и снизу, индексы совпадают с исходным массивом.
  const mid = [act('editor'), act('unread'), act('type:work'), act('type:home'), act('type:none'), act('new'), act('info')];
  assert.deepStrictEqual(shape(menuEntries(mid)), [
    '0:editor', '1:unread', '---', '2:type:work', '3:type:home', '4:type:none', '---', '5:new', '6:info',
  ]);

  // Проект: блок Type в конце — ровно один разделитель сверху, без хвостового.
  const tail = [act('new'), act('terminal'), act('type:work'), act('type:home')];
  assert.deepStrictEqual(shape(menuEntries(tail)), [
    '0:new', '1:terminal', '---', '2:type:work', '3:type:home',
  ]);

  // Блок Type в самом начале: без ведущего разделителя; с пунктами после — разделитель снизу.
  assert.deepStrictEqual(shape(menuEntries([act('type:work'), act('type:home')])), [
    '0:type:work', '1:type:home',
  ]);
  assert.deepStrictEqual(shape(menuEntries([act('type:work'), act('info')])), [
    '0:type:work', '---', '1:info',
  ]);

  // Без Type и на пустом / null: разделителей нет.
  assert.deepStrictEqual(shape(menuEntries([act('editor'), act('info')])), ['0:editor', '1:info']);
  assert.deepStrictEqual(menuEntries([]), []);
  assert.deepStrictEqual(menuEntries(null), []);
});

test('renderMenu в sessions.html рендерит разделители через menuEntries и сохраняет data-index строк', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');
  const fn = html.match(/\n {2}function renderMenu\(data\) \{[\s\S]*?\n {2}\}\n/);
  assert.ok(fn, 'renderMenu не найден в sessions.html — тест сторожит не то');
  assert.match(fn[0], /SessionActions\.menuEntries\(menuActions\)/);
  assert.match(fn[0], /entry\.kind === 'separator'/);
  assert.ok(
    fn[0].includes('<div class="action-sep" role="separator"></div>'),
    'renderMenu должен рендерить <div class="action-sep" role="separator"></div> для разделителя',
  );
  assert.match(fn[0], /class="action-row[^"]*" data-index="\$\{entry\.index\}"/);
});

// ── Close session в меню ^K / правом клике ───────────────────────────────────

test('Close session: есть у живых ssh-сессий Claude, Codex и agy, стоит между auto-compact и info', () => {
  const base = {
    kind: 'interactive', id: 'sid-1', cwd: '/home/user/x',
    source: 'remote-host', live: true, pid: 42,
  };
  const cfg = { closeSessionKey: 'Control+W', autoCompact: { enabled: true } };

  for (const vendor of [undefined, 'codex', 'agy']) {
    const row = vendor ? { ...base, vendor } : base;
    const list = availableActions(row, cfg);
    const closeIdx = list.findIndex(a => a.id === 'close');
    const infoIdx = list.findIndex(a => a.id === 'info');
    assert.ok(closeIdx >= 0, `у живой ssh-сессии (${vendor || 'claude'}) пропал Close session`);
    assert.strictEqual(closeIdx, infoIdx - 1, 'Close session должен стоять прямо перед Session info');
    assert.deepStrictEqual(list[closeIdx], { id: 'close', label: 'Close session', hotkey: 'Control+W' });
    if (!vendor) {
      const compactIdx = list.findIndex(a => a.id === 'auto-compact');
      const extendIdx = list.findIndex(a => a.id === 'auto-extend');
      assert.strictEqual(extendIdx, compactIdx + 1, 'Auto extend… должен стоять сразу после Auto-compact');
      assert.strictEqual(extendIdx, closeIdx - 1, 'Close session должен стоять сразу после Auto extend…');
    }
  }

  // Без настроенного хоткея (`none` -> '') пункт остаётся, но без поля hotkey.
  const noKey = availableActions(base, { closeSessionKey: '' }).find(a => a.id === 'close');
  assert.deepStrictEqual(noKey, { id: 'close', label: 'Close session' });
});

test('Close session: отсутствует у закрытых, локальных, Claude Desktop и не-сессионных строк', () => {
  const base = {
    kind: 'interactive', id: 'sid-1', cwd: '/home/user/x',
    source: 'remote-host', live: true, pid: 42,
  };
  const absent = [
    ['закрытая ssh-сессия', { ...base, live: false }],
    // Окно осталось, агента нет: строка живая, а снимать нечего (и Ctrl+W тоже —
    // runAction берёт только пункты меню).
    ['lost', { ...base, pid: 0, disconnected: true, lost: true }],
    ['локальная живая сессия', { ...base, source: 'local' }],
    ['пустой source', { ...base, source: '' }],
    ['Claude Desktop', { ...DESKTOP_ROW, live: true }],
    ['без id', { ...base, id: '' }],
    ['проект', { kind: 'project', id: '/p', cwd: '/p', source: 'remote-host', live: true }],
    ['zellij', { kind: 'zellij', id: 'z1', source: 'remote-host', live: true }],
    ['снимок', { kind: 'snapshot', id: 'snap-1', source: 'remote-host', live: true }],
    ['строка снимка', { kind: 'snapshot-session', id: 's1', cwd: '/p', source: 'remote-host', live: true }],
    ['день снимка', { kind: 'snapshot-day', id: '2026-12-17' }],
  ];
  for (const [label, row] of absent) {
    assert.strictEqual(
      availableActions(row, { closeSessionKey: 'Control+W' }).some(a => a.id === 'close'),
      false,
      `${label}: Close session не должен предлагаться`,
    );
  }
});

// --- вендоры ---

/** Закрытая ssh-строка заданного вендора. */
const vendorRow = (vendor, extra) => ({
  kind: 'interactive', id: 'v1', cwd: '/home/user/projects/x', source: 'remote-host',
  vendor, live: false, ...extra,
});

test('неизвестный вендор: Continue есть, перехвата, reptyr и автокомпакта нет', () => {
  const closed = availableActions(vendorRow('gemini'), {});
  assert.deepStrictEqual(
    closed.find(a => a.id === 'gemini-continue'),
    { id: 'gemini-continue', label: 'Continue in gemini' },
  );
  const live = vendorRow('gemini', { live: true, pid: 42, disconnected: true });
  const ids = availableActions(live, { autoCompact: { enabled: true } }).map(a => a.id);
  for (const forbidden of ['gemini-continue', 'reopen', 'attach', 'auto-compact']) {
    assert.ok(!ids.includes(forbidden), `не должно быть ${forbidden} в ${ids.join(',')}`);
  }
});

test('Open in Codex/Antigravity стоят у ssh-строки любого вендора, порядок прежний', () => {
  for (const vendor of ['', 'codex', 'gemini']) {
    const ids = availableActions(vendorRow(vendor), {}).map(a => a.id);
    const at = ids.indexOf('codex-new');
    assert.ok(at >= 0, `${vendor || 'claude'}: ${ids.join(',')}`);
    assert.strictEqual(ids[at + 1], 'agy-new', `${vendor || 'claude'}: ${ids.join(',')}`);
    assert.ok(!ids.includes(`${vendor}-new`) || vendor === 'codex', `у неизвестного вендора нет своего Open in: ${ids.join(',')}`);
  }
});

// ── Snooze / Unsnooze ───────────────────────────────────────────────────────

test('To background — сразу под Snooze…, только на Windows и при окне на этой машине', () => {
  const row = { id: 's1', live: true, agentUpdated: 5, agentSeen: true };
  const ids = (opts, r = row) => availableActions(r, {}, opts).map(a => a.id);
  const shown = ids({ os: 'windows', windowHere: true });
  assert.strictEqual(shown[shown.indexOf('snooze') + 1], 'background');
  assert.deepStrictEqual(
    availableActions(row, {}, { os: 'windows', windowHere: true }).find(a => a.id === 'background'),
    { id: 'background', label: 'To background' },
  );
  assert.ok(!ids({ os: 'windows' }).includes('background'), 'без окна сворачивать нечего');
  assert.ok(!ids({ os: 'macos', windowHere: true }).includes('background'), 'мак этого не умеет');
  assert.ok(!ids({ os: 'windows', windowHere: true }, { kind: 'project', id: '/p', cwd: '/p' }).includes('background'));
});

test('окно в фоне — на месте To background стоит From background', () => {
  const row = { id: 's1', live: true, agentUpdated: 5, agentSeen: true };
  const opts = { os: 'windows', windowHere: true, inBackground: true };
  const actions = availableActions(row, {}, opts);
  const at = actions.findIndex(a => a.id === 'background');
  assert.strictEqual(actions[at - 1].id, 'snooze');
  assert.deepStrictEqual(actions[at], { id: 'background', label: 'From background', restore: true });
  assert.ok(!availableActions(row, {}, { ...opts, windowHere: false }).some(a => a.id === 'background'));
});

test('Snooze… и Unsnooze — у живой локальной и у непрочитанной/отложенной закрытой, но не у обычной History', () => {
  const localLive = { id: 's1', live: true, agentUpdated: 5, agentSeen: true };
  const plain = availableActions(localLive).map(a => a.id);
  assert.strictEqual(plain[plain.indexOf('unread') + 1], 'snooze');
  assert.ok(!plain.includes('unsnooze'));

  const snoozed = availableActions(localLive, {}, { snoozedUntil: 9999 }).map(a => a.id);
  const at = snoozed.indexOf('unread');
  assert.deepStrictEqual(snoozed.slice(at + 1, at + 3), ['unsnooze', 'snooze']);
  assert.deepStrictEqual(
    availableActions(localLive, {}, { snoozedUntil: 9999 }).filter(a => a.id === 'snooze' || a.id === 'unsnooze'),
    [{ id: 'unsnooze', label: 'Unsnooze' }, { id: 'snooze', label: 'Snooze…' }],
  );

  // Закрытые из Closed (closedWaiting) и отложенные закрытые (snoozedUntil > 0) — для всех вендоров.
  for (const vendor of [undefined, 'codex', 'agy']) {
    const closedRow = { id: 'c1', live: false, vendor };
    const fromClosed = availableActions(closedRow, {}, { closedWaiting: true }).map(a => a.id);
    assert.ok(fromClosed.includes('snooze') && !fromClosed.includes('unsnooze'), `closedWaiting ${vendor}`);
    const fromSnoozed = availableActions(closedRow, {}, { snoozedUntil: 9999 }).map(a => a.id);
    assert.ok(fromSnoozed.includes('unsnooze') && fromSnoozed.includes('snooze'), `closedSnoozed ${vendor}`);
    // Обычная History (без closedWaiting и без snoozedUntil) — без snooze/unsnooze.
    const history = availableActions(closedRow, {}, {}).map(a => a.id);
    assert.ok(!history.includes('snooze') && !history.includes('unsnooze'), `history ${vendor}`);
  }

  for (const row of [
    { id: 's1', live: true, windowHost: 'other-host' },
    { id: '', live: true },
    { id: '', live: false },
    { kind: 'project', id: '/p', cwd: '/p', live: true },
    { kind: 'zellij', id: 'z1', live: true },
    { kind: 'snapshot', id: 'sn1', live: true },
  ]) {
    const ids = availableActions(row, {}, { snoozedUntil: 9999, closedWaiting: true }).map(a => a.id);
    assert.ok(!ids.includes('snooze') && !ids.includes('unsnooze'), JSON.stringify(row));
  }
});

test('phoneActions: из меню строки — только answer, seen или unread, raise и info', () => {
  const full = ['answer', 'new', 'terminal', 'pr', 'close', 'comment', 'unread', 'seen', 'snooze', 'editor', 'info', 'tile', 'open-remote']
    .map(id => ({ id, label: id }));
  assert.deepStrictEqual(phoneActions(full, { canRaise: true }).map(a => a.id), ['answer', 'unread', 'seen', 'raise', 'info']);
  assert.deepStrictEqual(phoneActions(full, { canRaise: false }).map(a => a.id), ['answer', 'unread', 'seen', 'info']);
  assert.strictEqual(phoneActions(full, { canRaise: true }).find(a => a.id === 'raise').label, 'Raise window on the PC');
});

test('настроенное на компьютере действие с id `raise` остаётся своим действием', () => {
  const calls = runActionCalls({ id: 'abc123' }, 'raise', {
    CONFIG: { actions: [{ id: 'raise', argv: ['x'] }], pathMap: [] },
  });
  assert.deepStrictEqual(calls, [['spawn_detached']]);
});

test('заголовкам секции и подсписка не предлагается ничего, даже Session info', () => {
  for (const kind of ['section', 'sublist-group']) {
    assert.deepStrictEqual(availableActions({ kind, sectionKey: 'x' }, CONFIGURED, { os: 'linux' }), [], kind);
  }
});

// ── Autopilot head-сессии ───────────────────────────────────────────────────

test('Autopilot on / off — только по полю autopilot, на Windows, у живой строки с окном здесь', () => {
  const row = { id: 's1', live: true, autopilot: false };
  const item = (r, opts = { os: 'windows', windowHere: true }) => availableActions(r, {}, opts).find(a => a.id === 'autopilot');
  assert.deepStrictEqual(item(row), { id: 'autopilot', label: 'Autopilot on' });
  assert.deepStrictEqual(item({ ...row, autopilot: true }), { id: 'autopilot', label: 'Autopilot off' });
  assert.strictEqual(item({ id: 's1', live: true }), undefined, 'старый ccfzf');
  assert.strictEqual(item({ ...row, live: false }), undefined, 'печатать некуда');
  assert.strictEqual(item(row, { os: 'windows' }), undefined, 'окна здесь нет');
  assert.strictEqual(item(row, { os: 'macos', windowHere: true }), undefined, 'менеджер ответов только на Windows');
});

// `lost`: процесса нет — ни pid, ни перехвата, ни reptyr, а поднять есть что.
const LOST = { id: 'a', cwd: '/home/user/x', live: true, pid: 0, disconnected: true, lost: true };

test('Reopen session у lost — без pid и live, у всех трёх вендоров; reptyr нет', () => {
  const ids = row => availableActions(row).map(a => a.id);
  for (const vendor of [undefined, 'codex', 'agy']) {
    for (const row of [{ ...LOST, vendor }, { ...LOST, vendor, live: false }]) {
      assert.ok(ids(row).includes('reopen'), `${vendor} live=${row.live}`);
      // pid мёртвого процесса, приехавший по ошибке, reptyr не возвращает.
      assert.ok(!ids({ ...row, pid: 42 }).includes('attach'), `${vendor}: attach`);
    }
  }
  assert.ok(!ids({ ...LOST, cwd: '' }).includes('reopen'));
  assert.ok(!availableActions({ ...LOST, source: 'local' }, {}, { os: 'windows' }).some(a => a.id === 'reopen'));
  assert.ok(!ids({ ...DESKTOP_ROW, ...LOST, entrypoint: 'claude-desktop' }).includes('reopen'));
});

test('reopenableRows берёт lost', () => {
  assert.deepStrictEqual(reopenableRows([LOST], {}, { os: 'windows' }).map(r => r.id), ['a']);
});

test('Close window — только у lost с менеджером, следом за Reopen session, у всех агентов', () => {
  const ids = (row, opts = { os: 'windows', canCloseWindow: true }) =>
    availableActions(row, {}, opts).map(a => a.id);
  for (const vendor of [undefined, 'codex', 'agy']) {
    const got = ids({ ...LOST, vendor });
    assert.strictEqual(got[got.indexOf('reopen') + 1], 'close-window', `${vendor}: ${got.join()}`);
  }
  assert.deepStrictEqual(
    availableActions(LOST, {}, { canCloseWindow: true }).find(a => a.id === 'close-window'),
    { id: 'close-window', label: 'Close window' });
  // Без каталога поднять нечем, а закрыть окно есть что.
  assert.ok(ids({ ...LOST, cwd: '' }).includes('close-window'));
  assert.ok(!ids({ ...LOST, lost: false }).includes('close-window'), 'живое окно не трогаем');
  assert.ok(!ids(LOST, { os: 'windows' }).includes('close-window'), 'менеджер этого не умеет');
  assert.ok(!ids({ ...LOST, source: 'local' }).includes('close-window'), 'местная строка Windows');
  assert.ok(!ids({ ...DESKTOP_ROW, ...LOST, entrypoint: 'claude-desktop' }).includes('close-window'));
  const phone = phoneActions(availableActions(LOST, {}, { canCloseWindow: true }), { canRaise: true });
  assert.ok(!phone.some(a => a.id === 'close-window'), 'на телефоне пункта нет');
});
