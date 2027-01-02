// Шов между сборкой строки и её отрисовкой.
//
// Все остальные тесты проверяют одну сторону шва: session-list.test.js — что
// строка собралась, session-glyph.test.js — что отрисовщик рисует то, что ему
// дали. Обе стороны могут быть зелёными, пока строка приезжает под одними
// именами, а рисуется по другим: колонки просто молча пустеют. Здесь строка
// проходит настоящий путь (buildSessionsPayload → labelSessions →
// groupSessions) и уходит в настоящие отрисовщики, а проверяется то, что они
// нарисовали.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { buildSessionsPayload } = require('../frontend-src/session-groups');
const Groups = require('../frontend-src/session-groups');
const Glyph = require('../frontend-src/session-glyph');
const { buildSessionInfoRows } = require('../frontend-src/session-info');
const { filterSessions, filterProjects } = require('../frontend-src/picker-filter');
const { buildProjectList, markHotkeysTaken } = require('../frontend-src/project-list');
const { availableActions } = require('../frontend-src/session-actions');
const StaleItems = require('../frontend-src/stale-items');
const SessionWindows = require('../frontend-src/session-windows');
const SessionTree = require('../frontend-src/session-tree');
const SessionSnooze = require('../frontend-src/session-snooze');
const SessionAutoExtend = require('../frontend-src/session-auto-extend');

// Форма — с живого ответа `ccfzf --state` (см. scripts/check-state.js), поля
// в том же порядке и с теми же именами.
function aggregatorSession(extra) {
  return Object.assign({
    id: 'f8ef5e26-24b7-47f7-822c-812a5c25002a',
    cwd: '/home/user/projects/expertizeme/cup-dashboard',
    file: '/home/user/.claude/projects/-home-.../f8ef5e26.jsonl',
    projects: ['/home/user/projects/expertizeme/cup-dashboard'],
    title: 'cup-dashboard',
    gist: 'давай A, разворачивай дизайн',
    doing: 'ок',
    mtime: 1785870223.67,
    age: '0m',
    live: true,
    frozen: false,
    kind: 'interactive',
    parent: '',
    pid: 4242,
    tty: '/dev/pts/3',
    tmux: null,
    agent: {
      state: 'review',
      event: 'stop',
      // Пусто у не-attention: базовая фикстура — сессия, закончившая ход.
      message: '',
      summary: 'Готово — сборка зелёная',
      lastSummary: 'Чинил сборку',
      prompt: 'почини сборку',
      // Пусто: вопрос живёт только пока вызов AskUserQuestion не закрыт.
      question: '',
      branch: 'feat/x',
      pr_url: 'https://github.com/popstas/ccfzf/pull/3',
      costUsd: 3,
      contextPct: 41,
      updated: 1785870255,
      turnAt: 1785870015,   // пять минут до NOW
      started: 1785869115,  // двадцать минут до NOW
    },
  }, extra || {});
}

const NOW = 1785870315; // минута после updated

function firstRow(state, seen) {
  const payload = buildSessionsPayload(
    { ok: true, sessions: state, seen: seen || {} },
    'cost',
  );
  assert.strictEqual(payload.ok, true);
  return payload.groups[0].sessions[0];
}

test('строка с настоящего пути доезжает до имени в списке и до поиска', () => {
  const row = firstRow([aggregatorSession()]);
  // label назначает labelSessions внутри buildSessionsPayload: имя рисуется
  // прямо из него (sessions.html), и по нему же ищут.
  assert.strictEqual(row.label, 'cup-dashboard');
  assert.strictEqual(Glyph.escapeHtml(row.label), 'cup-dashboard');

  const groups = buildSessionsPayload({ ok: true, sessions: [aggregatorSession()] }, 'cost').groups;
  assert.strictEqual(filterSessions(groups, 'cup-dash')[0].sessions.length, 1);
  assert.strictEqual(filterSessions(groups, 'expertizeme')[0].sessions.length, 1);
  assert.strictEqual(filterSessions(groups, 'нет такой сессии').length, 0);
});

test('запрос человека из ответа агрегатора доезжает до поиска', () => {
  const groups = buildSessionsPayload({ ok: true, sessions: [aggregatorSession()] }, 'cost').groups;
  // Оба слова есть только в agent.prompt / agent.summary, не в имени и пути.
  assert.strictEqual(filterSessions(groups, 'почини')[0].sessions.length, 1);
  assert.strictEqual(filterSessions(groups, 'зелёная почини')[0].sessions.length, 1);
});

test('строка доезжает до правых колонок глифа', () => {
  const row = firstRow([aggregatorSession()]);
  assert.strictEqual(Glyph.statusDotHtml(row), '<div class="dot review"></div>');
  assert.strictEqual(Glyph.stateText(row), 'review · stop');
  assert.strictEqual(
    Glyph.usageHtml(row, { showCost: true, showContext: true }),
    '<div class="usage"><span class="ctx hot">41%</span></div>',
  );
  assert.strictEqual(Glyph.costHtml(row), '<span class="cost">$3</span>');
  assert.strictEqual(Glyph.ageHtml(row, NOW), '<div class="age">1m</div>');
  assert.strictEqual(Glyph.prBadgeHtml(row), '<span class="pr">↗ #3</span>');
  assert.strictEqual(Glyph.shortSessionId(row), 'f8ef');
  assert.strictEqual(Glyph.sessionName(row), 'cup-dashboard');
});

test('строка доезжает до подсказки и до карточки', () => {
  const row = firstRow([aggregatorSession()], { 'f8ef5e26-24b7-47f7-822c-812a5c25002a': 1785870300 });
  const title = Glyph.rowTitle(row);
  assert.ok(title.includes('~/projects/expertizeme/cup-dashboard'), title);
  assert.ok(title.includes('почини сборку'), title);
  assert.ok(title.includes('Готово — сборка зелёная'), title);
  assert.ok(!title.includes('undefined'), title);

  const rows = buildSessionInfoRows(row, NOW);
  const value = label => rows.find(r => r.label === label)?.value;
  assert.strictEqual(value('id'), 'f8ef5e26-24b7-47f7-822c-812a5c25002a');
  assert.strictEqual(value('name'), 'cup-dashboard');
  assert.strictEqual(value('cwd'), '/home/user/projects/expertizeme/cup-dashboard');
  assert.strictEqual(value('process'), 'live');
  assert.strictEqual(value('state'), 'review');
  assert.strictEqual(value('event'), 'stop');
  assert.strictEqual(value('seen'), 'yes');
  assert.strictEqual(value('prompt'), 'почини сборку');
  assert.strictEqual(value('summary'), 'Готово — сборка зелёная');
  assert.strictEqual(value('cost'), '$3');
  assert.strictEqual(value('context'), '41%');
  assert.strictEqual(value('branch'), 'feat/x');
  assert.strictEqual(value('pr_url'), 'https://github.com/popstas/ccfzf/pull/3');
  assert.match(value('last activity'), /^\d{2}:\d{2} · 1m$/);
  assert.match(value('focused'), /^\d{2}:\d{2} · /);
  // Карточка — про то, чего не видно в строке; из 19 её строк здесь ждём 17
  // (message пуст у сессии, закончившей ход, agent — не фоновая).
  assert.strictEqual(rows.length, 17);
  for (const r of rows) assert.ok(!r.value.includes('undefined'), `${r.label}: ${r.value}`);
});

test('agentSeen гасит кружок ровно с той стороны, с которой должен', () => {
  const id = 'f8ef5e26-24b7-47f7-822c-812a5c25002a';
  // Не смотрели — сессия зовёт.
  assert.strictEqual(Glyph.statusDotHtml(firstRow([aggregatorSession()], {})),
    '<div class="dot review"></div>');
  // Открыли после записи — гаснет. Перепутанная полярность даёт ровно обратную
  // пару, и этот тест на ней падает.
  assert.strictEqual(Glyph.statusDotHtml(firstRow([aggregatorSession()], { [id]: 1785870300 })),
    '<div class="dot idle"></div>');
});

test('disconnected доезжает до строки и только булевым', () => {
  // Признак считает агрегатор (застрявшая очередь ssh-сокета); страница его
  // не выводит сама, а только несёт. Без поля — false: старый агрегатор.
  assert.strictEqual(firstRow([aggregatorSession({ disconnected: true })]).disconnected, true);
  assert.strictEqual(firstRow([aggregatorSession()]).disconnected, false);
  assert.strictEqual(firstRow([aggregatorSession({ disconnected: 'yes' })]).disconnected, false);
});

test('разорванная сессия — контур цвета своего состояния', () => {
  // Цвет состояния остаётся: разорванная, работавшая до обрыва, — зелёное
  // кольцо, ждавшая ответа — жёлтое. Закрытой контура нет, как нет и кружка.
  assert.strictEqual(Glyph.statusDotHtml({ live: true, disconnected: true, agentState: 'active' }),
    '<div class="dot active disconnected"></div>');
  assert.strictEqual(Glyph.statusDotHtml({ live: true, disconnected: true, agentState: 'question' }),
    '<div class="dot question disconnected"></div>');
  assert.strictEqual(Glyph.statusDotHtml({ live: false, disconnected: true, agentState: 'active' }),
    '<div class="dot closed"></div>');
  assert.strictEqual(Glyph.statusDotHtml({ live: true, agentState: 'active' }),
    '<div class="dot active"></div>');
});

test('контур рисуется цветом состояния, без нового токена палитры', () => {
  // Кольцо берёт цвет из той же переменной, которой залит кружок, — иначе у
  // каждого из пяти состояний понадобилось бы своё правило контура, и шестое,
  // заведённое потом, осталось бы без него.
  const html = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');
  const style = html.match(/<style>([\s\S]*?)<\/style>/)[1];
  const rule = style.match(/\.dot\.disconnected\s*\{([^}]*)\}/);
  assert.ok(rule, 'нет правила .dot.disconnected');
  assert.match(rule[1], /box-shadow:\s*inset 0 0 0 2px var\(--dot\)/);
  assert.match(rule[1], /background:\s*transparent/);
  for (const state of ['active', 'shell', 'question', 'review', 'idle']) {
    assert.match(style, new RegExp(`\\.dot\\.${state}\\s*\\{\\s*--dot:\\s*var\\(--[a-z-]+\\)`),
      `.dot.${state} не задаёт --dot — контур этого состояния вышел бы бесцветным`);
  }
  const theme = fs.readFileSync(path.join(__dirname, '..', 'frontend-src', 'theme.css'), 'utf8');
  assert.ok(!/--dot\b/.test(theme), '--dot — местная переменная кружка, не токен палитры');
});

test('сессия без записи агента рисуется пусто, а не «undefined»', () => {
  const row = firstRow([aggregatorSession({ agent: null, live: false })]);
  assert.strictEqual(Glyph.statusDotHtml(row), '<div class="dot closed"></div>');
  assert.strictEqual(Glyph.stateText(row), '');
  assert.strictEqual(Glyph.stateHtml(row, true), '<div class="state"></div>');
  assert.strictEqual(Glyph.usageHtml(row, { showCost: true, showContext: true }),
    '<div class="usage"><span class="ctx">0k</span></div>');
  assert.strictEqual(Glyph.costHtml(row), '<span class="cost">$0</span>');
  // А вот возраст пустым быть не обязан, и это единственное отличие от
  // остальных колонок: деньги и состояние знает только хук, а время последней
  // записи стоит в самом транскрипте — им строка и датируется. Пустая колонка
  // здесь была бы молчанием о том, что известно.
  assert.strictEqual(Glyph.ageHtml(row, NOW), '<div class="age">1m</div>');
  assert.strictEqual(Glyph.prBadgeHtml(row), '');
  assert.strictEqual(Glyph.rowTitle(row), '~/projects/expertizeme/cup-dashboard');
  for (const r of buildSessionInfoRows(row, NOW)) {
    assert.ok(!r.value.includes('undefined'), `${r.label}: ${r.value}`);
  }
});

test('строка без записи агента датируется транскриптом, а не нулём', () => {
  // Хуков не бывает ни на Windows, ни у сессии приложения, и такая строка
  // получала lastActivity = 0: missingLast топил её в конец под сортировкой
  // `recent`, затемнение старых её не видело, а карточка молчала — при том что
  // mtime транскрипта агрегатор отдаёт каждой сессии.
  const hookless = firstRow([aggregatorSession({ agent: null })]);
  assert.strictEqual(hookless.lastActivity, 1785870223.67);
  // Запись агента главнее: она про событие агента, а не про всякую запись в
  // файле, — откат включается только там, где записи нет.
  const hooked = firstRow([aggregatorSession()]);
  assert.strictEqual(hooked.lastActivity, hooked.agentUpdated);
  assert.notStrictEqual(hooked.lastActivity, 1785870223.67);
  // Признак «хук про сессию писал» уехал в своё поле: на нём висят пункты
  // «Mark seen»/«Mark unread», и ненулевой lastActivity их больше не включает.
  assert.strictEqual(hookless.agentUpdated, 0);
});

test('поля без источника не роняют отрисовку', () => {
  const row = firstRow([aggregatorSession()]);
  // hotkey — понятие windows11-manager (claudeWt.projects), desktop — номер
  // рабочего стола Windows. Источника у них здесь нет и не будет, поэтому
  // проверяется не отсутствие ради отсутствия, а то, что отрисовка от него не
  // портится. Остальные три имени этот тест сторожил до того, как строка
  // начала их отдавать, — см. тест ниже.
  for (const key of ['hotkey', 'desktop']) {
    assert.ok(!(key in row), `${key} не должен появляться из ниоткуда`);
  }
  // Пустой подписи у сессии не остаётся вовсе: колонкой хоткей быть перестал,
  // а строку имени пустой `span` растянул бы отступом.
  assert.strictEqual(Glyph.hotkeyHtml(row, true), '');
  assert.ok(!Glyph.rowTitle(row).includes('undefined'));
});

test('ход, старт и уведомление доезжают с настоящего пути до отрисовщиков', () => {
  // Колонка возраста у работающей сессии — про текущий ход, а не про секунды
  // с последнего вызова инструмента: их десятки в минуту.
  const working = aggregatorSession({
    agent: { ...aggregatorSession().agent, state: 'active' },
  });
  assert.strictEqual(Glyph.ageHtml(firstRow([working]), NOW), '<div class="age">5m</div>');
  // Ход кончился — колонка снова про активность.
  assert.strictEqual(Glyph.ageHtml(firstRow([aggregatorSession()]), NOW),
    '<div class="age">1m</div>');

  const rows = buildSessionInfoRows(firstRow([aggregatorSession()]), NOW);
  const value = label => rows.find(r => r.label === label)?.value;
  assert.match(value('started'), /^\d{2}:\d{2} · 20m$/);
  assert.match(value('turn'), /^\d{2}:\d{2} · 5m$/);

  // Уведомление доезжает до подсказки, а фраза про простое — гасится: она
  // висела бы на каждой отдохнувшей сессии и вытесняла то, ради чего в
  // подсказку и смотрят.
  const asking = aggregatorSession({
    agent: { ...aggregatorSession().agent, state: 'question',
             message: 'Claude needs your permission to use Bash' },
  });
  assert.ok(Glyph.rowTitle(firstRow([asking])).includes('permission to use Bash'));
  const resting = aggregatorSession({
    agent: { ...aggregatorSession().agent, state: 'idle',
             message: 'Claude is waiting for your input' },
  });
  assert.ok(!Glyph.rowTitle(firstRow([resting])).includes('waiting for your input'));
});

test('вопрос доезжает с настоящего пути и перебивает сводку', () => {
  const waiting = aggregatorSession({
    agent: { ...aggregatorSession().agent, state: 'question',
             question: 'Какой вариант — A или B?' },
  });
  const row = firstRow([waiting]);
  assert.strictEqual(row.agentDescription, 'Какой вариант — A или B?');
  assert.ok(Glyph.rowTitle(row).includes('Какой вариант — A или B?'));
  assert.ok(!Glyph.rowTitle(row).includes('Готово — сборка зелёная'));
});

test('сортировка по деньгам читает то же поле, что строка кладёт', () => {
  const payload = buildSessionsPayload({
    ok: true,
    sessions: [
      aggregatorSession({ id: 'cheap', title: 'cheap', live: false,
        agent: { updated: 10, costUsd: 1 } }),
      aggregatorSession({ id: 'rich', title: 'rich', live: false,
        agent: { updated: 10, costUsd: 99 } }),
    ],
  }, 'cost');
  assert.deepStrictEqual(payload.groups[0].sessions.map(s => s.id), ['rich', 'cheap']);
});

// Структурная проверка: что отрисовщики читают с сессии — и что строка отдаёт.
// Список имён не переписывается руками: он вычитывается из исходников
// потребителей, поэтому переименование ключа в session-list.js роняет этот
// тест, даже если ни один из тестов выше про это имя не знает.
const CONSUMERS = [
  'session-glyph.js', 'session-info.js', 'session-groups.js', 'picker-filter.js',
];

// Читаются с сессии, но источника не имеют. desktop — понятие Windows,
// которого на этом проекте нет вовсе (см. groupSessions).
//
// Хоткея (`hotkey`, `hotkeyTaken`) в этом списке больше нет, и это не потеря
// сторожа: hotkeyHtml читает их у строки проекта, а не у сессии, — параметр
// у неё так и назван, и выборка ниже её больше не видит. Поле это понятие
// windows11-manager (список claudeWt.projects), у сессии его не ставит никто,
// и колонки у неё тоже не осталось.
// `found` есть только у строки выдачи поиска по транскриптам: его вешает
// TranscriptSearch.rows поверх строки сборщика.
// `hideAutopilotMark` вешает answersHeadHtml поверх строки, когда галка answer снята.
const NO_SOURCE = new Set(['desktop', 'found', 'hideAutopilotMark']);

function readsOfConsumers() {
  const names = new Set();
  for (const file of CONSUMERS) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'frontend-src', file), 'utf8');
    // Переменные, в которых у потребителей лежит сессия: `session`, `s`, а в
    // компараторе — `a` и `b`.
    for (const m of src.matchAll(/(?<![\w$.])(?:session|s|a|b)\s*\??\.\s*([A-Za-z_$][\w$]*)/g)) {
      names.add(m[1]);
    }
  }
  // Методы строк и массивов, а не поля сессии.
  for (const junk of ['map', 'filter', 'sessions', 'push', 'localeCompare', 'length', 'sort']) {
    names.delete(junk);
  }
  return names;
}

test('каждое поле, которое читают отрисовщики, строка действительно отдаёт', () => {
  const row = firstRow([aggregatorSession()]);
  const reads = readsOfConsumers();
  // Сама выборка должна быть непустой и содержать заведомо читаемые имена —
  // иначе тест зелен от того, что регулярка ничего не нашла.
  assert.ok(reads.size >= 15, `слишком мало прочитанных имён: ${reads.size}`);
  for (const anchor of ['agentState', 'label', 'pr_url', 'lastActivity', 'agentCostUsd']) {
    assert.ok(reads.has(anchor), `выборка не нашла ${anchor} — сломалась сама проверка`);
  }
  const missing = [...reads].filter(n => !NO_SOURCE.has(n) && !(n in row));
  assert.deepStrictEqual(missing, [], `отрисовщики читают поля, которых нет в строке: ${missing}`);
  // И наоборот: имена из NO_SOURCE должны и правда кем-то читаться, иначе
  // список исключений незаметно протухнет.
  for (const n of NO_SOURCE) {
    assert.ok(reads.has(n), `${n} больше никто не читает — убрать из NO_SOURCE`);
  }
});

test('labelSessions вызывается на настоящем пути, а не только в тестах', () => {
  // Прямая проверка того, что сломалось: groupSessions получает строки уже с
  // label. Если сборку списка снова обнесут мимо labelSessions, здесь будет
  // undefined.
  const row = firstRow([aggregatorSession({ title: 'без имени не искать' })]);
  assert.strictEqual(row.label, 'без имени не искать');
  assert.ok(Object.prototype.hasOwnProperty.call(row, 'label'));
  // И групповой заголовок — тоже label, но группы, а не сессии.
  const payload = buildSessionsPayload({ ok: true, sessions: [aggregatorSession()] }, 'cost');
  assert.strictEqual(payload.groups[0].label, 'Active sessions');
});

test('ошибочный ответ агрегатора не доходит до сборки строк', () => {
  assert.deepStrictEqual(
    Groups.buildSessionsPayload({ ok: false, reason: 'ccfzf: not found' }, 'cost'),
    { ok: false, reason: 'ccfzf: not found' },
  );
});

// ── Тот же шов у строк проектов ──────────────────────────────────────────────
//
// Разница одна: у сессии колонки рисуют отрисовщики из session-glyph.js, а всю
// строку целиком складывают projectItem, snapshotItem и sessionItem — они живут
// прямо в sessions.html, и требовать их через require неоткуда. Поэтому функции
// вычитываются из страницы и выполняются в vm (как именно — см. pageFunctions
// ниже) — тем же приёмом, каким frontend-load.test.js грузит модули тегами.
// Проверяется настоящий писатель в DOM, а не его копия в тесте: копия
// разъехалась бы молча.
const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

/**
 * Вычитать со страницы функции по их точным сигнатурам и склеить в один кусок
 * для vm.
 *
 * Рисовальщик теперь только обходит список, а разметку одной строки собирает
 * вынесенная из него функция: узкий и широкий режимы обходят список
 * по-разному, а разметка у них одна. Вынесенная функция осталась снаружи
 * куска, вычитанного по сигнатуре рисовальщика, и в vm вызов упал бы на
 * «projectItem is not defined». Поэтому достаются обе — и сторож от этого
 * только крепче: настоящий сборщик разметки теперь как раз строчная функция, и
 * шов, ради которого заведён этот файл, проходит через неё.
 *
 * Сигнатура сверяется целиком, как и раньше: переименованный параметр или
 * лишний аргумент обязаны уронить тест, а не молча вычитать соседнюю функцию.
 */
const PickerSections = require('../frontend-src/picker-sections');

/**
 * Строки секции без её заголовка.
 *
 * Заголовок — такая же строка списка, как и остальные, и в `rows` он стоит
 * первым; тесты ниже про содержимое секции, а не про её подпись, и сверяют
 * строки от первой настоящей. Смещение на единицу поэтому написано прямо в
 * ожиданиях `data-index` — их и правда сдвинул заголовок.
 */
function withoutHeader(items, rows) {
  // Array.from — не украшение: массив приезжает из vm, у него другой Object, и
  // deepStrictEqual сравнивает ещё и прототип.
  //
  // Отбор по виду, а не по месту: под пустым запросом заголовок секции —
  // строка списка и занимает место в `rows`, под непустым — подпись, и в
  // `rows` его нет вовсе. Срез по единице врал бы в одном из двух случаев.
  return {
    items: Array.from(items).filter(i => !String(i.key).startsWith('sec:')),
    rows: rows.filter(r => r.kind !== 'section'),
  };
}

function pageFunctions(...signatures) {
  return signatures.map((signature) => {
    // Экранируются только скобки: в сигнатурах других знаков регулярного
    // выражения не бывает.
    const head = signature.replace(/[()]/g, '\\$&');
    const source = SESSIONS_HTML.match(new RegExp(`\\n {2}function ${head} \\{[\\s\\S]*?\\n {2}\\}\\n`));
    assert.ok(source, `${signature} не найден в sessions.html — тест сторожит не то`);
    return source[0];
  }).join('\n');
}

// Форма — с живого ответа `ccfzf --state`, поля те же, что у project_rows.
const AGGREGATOR_PROJECTS = [
  { path: '/home/user/projects/ccfzf', name: 'ccfzf', mark: true,
    sessions: 12, live: 2, mtime: 1786045860 },
  // Проект без единой сессии — ровно то, ради чего режим и заведён. mtime 0
  // значит «активности не было», а не «1970 год».
  { path: '/home/user/projects/empty', name: 'empty', mark: false,
    sessions: 0, live: 0, mtime: 0 },
];

const PROJECTS_NOW = 1786045920; // минута после mtime первого

/**
 * Пропустить проекты настоящим путём: buildProjectList → markHotkeysTaken →
 * filterProjects → renderProjects.
 *
 * `taken` прогоняется через markHotkeysTaken тем же порядком, что и в
 * render() (sessions.html): признак ставится до фильтрации и отрисовки, а не
 * внутри buildProjectList — она про ответ агрегатора, а занятость клавиши
 * знает только эта машина.
 */
function renderProjectRows(projects, query, toggles, taken, stale, extra = {}) {
  const source = pageFunctions(
    'projectItem(project, nowSec)', 'sectionItem(section)', 'itemsOfSection(section, nowSec)',
    'staleSettings()');
  const projectRows = buildProjectList({ projects, windowHost: extra.windowHost }, extra.configHost);
  markHotkeysTaken(projectRows, taken || []);
  const staleConfig = stale || { enabled: false, sessionHours: 2, projectHours: 24, opacity: 0.5 };
  // Галка dimStale — как в normalizeUiState на живой странице: если тест её
  // не назвал явно, умолчание берётся из CONFIG.stale.enabled, а не гасит
  // затемнение молча.
  const toggleState = toggles || { showPaths: true };
  if (toggleState.dimStale === undefined) toggleState.dimStale = staleConfig.enabled;
  const ctx = {
    phoneList: () => false,
    // Ровно то, чем itemsOfSection пользуется снаружи себя. Секция собирается
    // настоящей buildSections — отбор и порядок строк идут той же дорогой, что
    // и на экране, а не переписанной в тесте.
    window: { PickerSections, StaleItems },
    CONFIG: {
      stale: staleConfig,
    },
    projectRows,
    rows: [],
    toggles: toggleState,
    escapeHtml: Glyph.escapeHtml,
    shortPath: Glyph.shortPath,
    projectLine: Glyph.projectLine,
    ageHtml: Glyph.ageHtml,
    hotkeyHtml: Glyph.hotkeyHtml,
    todoHtml: Glyph.todoHtml,
    projectCountHtml: Glyph.projectCountHtml,
    windowIconHtml: Glyph.windowIconHtml,
    windowIcons: extra.windowIcons || new Map(),
    titleAttr: Glyph.titleAttr,
    query: query || '',
    nowSec: PROJECTS_NOW,
  };
  vm.createContext(ctx);
  const items = vm.runInContext(`${source}
    var section = window.PickerSections.buildSections({
      projects: projectRows, mode: 'projects', query, layout: 'narrow' })[0];
    section ? itemsOfSection(section, nowSec) : [];`, ctx, { filename: 'sessions.html' });
  return withoutHeader(items, ctx.rows);
}

test('строка проекта доезжает с настоящего пути до разметки списка', () => {
  const { items, rows } = renderProjectRows(AGGREGATOR_PROJECTS);
  assert.strictEqual(items.length, 2);
  // Ключ строки — проектный префикс плюс путь: по нему picker-list-sync
  // находит, что в DOM менять, и разъехавшийся ключ перерисовывал бы список
  // целиком, роняя скролл и hover.
  assert.deepStrictEqual(items.map(i => i.key),
    AGGREGATOR_PROJECTS.map(p => `p:${p.path}`));

  // Счётчики. Имена sessionCount и liveCount — тот самый промах, который этот
  // тест обязан ловить: переименуй их в project-list.js, и здесь появится
  // «undefined», а в окне — пустая колонка.
  assert.ok(items[0].html.includes('<div class="count">12 · 2●</div>'), items[0].html);
  assert.ok(items[1].html.includes('<div class="count">0</div>'), items[1].html);

  // Точка: зелёная там, где кто-то работает; у проекта без единой сессии —
  // прозрачная. Второй проект фикстуры именно такой (`sessions: 0`).
  assert.ok(items[0].html.includes('<div class="dot active"></div>'), items[0].html);
  assert.ok(items[1].html.includes('<div class="dot closed"></div>'), items[1].html);

  // Подсказка остаётся полным путём через shortPath — это не поменялось.
  assert.ok(items[0].html.includes('title="~/projects/ccfzf"'), items[0].html);
  // А тело строки basename больше не показывает вовсе: имя проекта — тоже
  // «ccfzf», и вторая подпись с тем же смыслом только отняла бы место
  // (projectLine/hidesProject, Task 11).
  assert.ok(!items[0].html.includes('class="cwd"'), items[0].html);

  // Возраст: минута у свежего, пусто у проекта с mtime 0. «1970» здесь взяться
  // неоткуда — но взялось бы, если возраст начнут считать без проверки нуля.
  assert.ok(items[0].html.includes('<div class="age">1m</div>'), items[0].html);
  assert.ok(items[1].html.includes('<div class="age"></div>'), items[1].html);
  assert.ok(!items[1].html.includes('d</div>'), items[1].html);

  // Отметка ccfzf — только у отмеченного проекта.
  assert.ok(items[0].html.includes('<span class="mark">★</span>'), items[0].html);
  assert.ok(!items[1].html.includes('mark'), items[1].html);

  // data-index — это индекс в rows, по нему меню и клик находят строку.
  // Нумерация с нуля: под префиксом (а этот режим и есть префикс `/p`)
  // заголовок секции — подпись, а не строка, и места в `rows` не занимает.
  for (let i = 0; i < items.length; i += 1) {
    assert.ok(items[i].html.includes(`data-index="${i}"`), items[i].html);
    assert.strictEqual(rows[i].id, AGGREGATOR_PROJECTS[i].path);
    assert.strictEqual(rows[i].kind, 'project');
  }
  assert.strictEqual(rows.length, items.length);
});

test('кружок проекта различает живое, прошлое и пустое', () => {
  // Три состояния, а не два: серый кружок у закладки, в которой не работали
  // никогда, обещал историю, которой нет. Прозрачный оставляет место пустым —
  // ровно как у закрытой сессии.
  const { items } = renderProjectRows([
    { path: '/home/user/projects/a', name: 'a', mark: false, sessions: 12, live: 2, mtime: 1786045860 },
    { path: '/home/user/projects/b', name: 'b', mark: false, sessions: 5, live: 0, mtime: 1786045800 },
    { path: '/home/user/projects/c', name: 'c', mark: false, sessions: 0, live: 0, mtime: 0 },
  ]);
  assert.strictEqual(items.length, 3);
  assert.ok(items[0].html.includes('<div class="dot active"></div>'), items[0].html);
  assert.ok(items[1].html.includes('<div class="dot"></div>'), items[1].html);
  assert.ok(items[2].html.includes('<div class="dot closed"></div>'), items[2].html);
});

// Обратный случай: имя проекта ничего не говорит про каталог, и строка
// показывает basename — короче полного пути, но не пусто.
test('несовпадающее имя проекта не гасит каталог', () => {
  const { items } = renderProjectRows([{
    path: '/x/projects/js/ccfzf-picker', name: 'mac-wezterm',
    mark: false, sessions: 1, live: 0, mtime: 1786045860,
  }]);
  assert.ok(items[0].html.includes('<div class="cwd">ccfzf-picker</div>'), items[0].html);
});

test('имя проекта в разметку экранируется', () => {
  const { items } = renderProjectRows([{
    path: '/home/user/projects/<b>"x"', name: '<b>"amp & co"</b>',
    mark: false, sessions: 1, live: 0, mtime: 1786045860,
  }]);
  assert.ok(items[0].html.includes('&lt;b&gt;&quot;amp &amp; co&quot;&lt;/b&gt;'), items[0].html);
  assert.ok(!items[0].html.includes('<b>'), items[0].html);
  // И basename каталога — тоже, и в подсказке (полным путём), и в теле
  // строки (см. projectLine, Task 11).
  assert.ok(!items[0].html.includes('"x"'), items[0].html);
});

test('отбор проектов и порядок строк — тот же, что видит человек', () => {
  // Поиск идёт по имени и по пути, а data-index пересчитывается от нуля: иначе
  // после набора в строке поиска клик открывал бы соседний проект.
  const { items, rows } = renderProjectRows(AGGREGATOR_PROJECTS, 'empty');
  assert.strictEqual(items.length, 1);
  // Под непустым запросом заголовок секции — подпись, а не строка, поэтому
  // нумерация снова начинается с нуля.
  assert.ok(items[0].html.includes('data-index="0"'), items[0].html);
  assert.strictEqual(rows[0].id, '/home/user/projects/empty');

  const byPath = renderProjectRows(AGGREGATOR_PROJECTS, 'projects/ccfzf');
  assert.deepStrictEqual(byPath.rows.map(r => r.id), ['/home/user/projects/ccfzf']);
  assert.deepStrictEqual(renderProjectRows(AGGREGATOR_PROJECTS, 'нет такого').items, []);
});

test('выключенный чекбокс путей убирает путь только из тела строки', () => {
  // Имя проекта не совпадает с basename: иначе projectLine гасит каталог и без
  // галки, и тело строки галки не видело бы.
  const { items } = renderProjectRows([{
    path: '/home/user/projects/ccfzf-picker', name: 'mac-wezterm',
    mark: false, sessions: 1, live: 0, mtime: 1786045860,
  }], '', { showPaths: false });
  assert.ok(!items[0].html.includes('class="cwd"'), items[0].html);
  // Подсказка остаётся: она и заведена для того, чего в строке не видно.
  assert.ok(items[0].html.includes('title="~/projects/ccfzf-picker"'), items[0].html);
});

// Задачи 4 и 7 довели row.hotkey и row.hotkeyTaken до строки проекта, но
// renderProjects hotkeyHtml не звала вовсе — колонка hk у проектов не
// рисовалась, и обе задачи не давали ничего видимого. Сторожим то, что
// столкнуло эту дыру: настоящий вызов renderProjects с настоящей hotkeyHtml.
test('хоткей стоит в строке имени проекта, и занятая клавиша погашена', () => {
  const withHotkeys = [
    { path: '/p/one', name: 'one', sessions: 1, live: 0, mtime: 0, hotkey: 'Ctrl+F11' },
    { path: '/p/two', name: 'two', sessions: 1, live: 0, mtime: 0, hotkey: 'Ctrl+F12' },
  ];
  const taken = [{ cwd: '/p/one', hotkey: 'Ctrl+F11', reason: 'system' }];
  const { items } = renderProjectRows(withHotkeys, '', undefined, taken);
  assert.ok(items[0].html.includes('<span class="hk taken">Ctrl+F11</span>'), items[0].html);
  assert.ok(items[1].html.includes('<span class="hk">Ctrl+F12</span>'), items[1].html);
  // И именно в строке имени, а не в правой группе: место у подписи то же, где
  // читают имя, — колонкой хоткей быть перестал, и `.meta` его не носит.
  const name = items[1].html.match(/<div class="name">[\s\S]*?<\/div>/);
  assert.ok(name && name[0].includes('class="hk"'), items[1].html);
  assert.ok(!items[1].html.split('<div class="meta">')[1].includes('class="hk'), items[1].html);
});

// Пометка идёт по каталогу, а не по комбинации: у дважды названной клавиши
// она общая, а работает клавиша у одного — у первого по каталогу. Пометив по
// комбинации, список перечеркнул бы обоих, и человек искал бы поломку там,
// где её нет.
test('дважды названная клавиша гасит проигравшего, но не победителя', () => {
  const twins = [
    { path: '/p/one', name: 'one', sessions: 1, live: 0, mtime: 0, hotkey: 'Ctrl+F11' },
    { path: '/p/two', name: 'two', sessions: 1, live: 0, mtime: 0, hotkey: 'Ctrl+F11' },
  ];
  const taken = [{ cwd: '/p/two', hotkey: 'Ctrl+F11', reason: 'duplicate' }];
  const { items } = renderProjectRows(twins, '', undefined, taken);
  assert.ok(items[0].html.includes('<span class="hk">Ctrl+F11</span>'), items[0].html);
  assert.ok(items[1].html.includes('<span class="hk taken">Ctrl+F11</span>'), items[1].html);
});

// Строку статуслайна складывает тот же помощник, что и помечает строки: две
// копии разошлись бы на первой же правке формулировок, а поймать это было бы
// нечем — статуслайн ни один тест не читает.
test('статуслайн складывает жалобу помощником, а не своими руками', () => {
  assert.ok(
    SESSIONS_HTML.includes('ProjectList.hotkeysTakenMessage('),
    'sessions.html обязан звать hotkeysTakenMessage — иначе причина отказа снова врёт',
  );
});

test('выключенный чекбокс hotkeys убирает подпись hk у строки проекта', () => {
  const { items } = renderProjectRows(
    [{ path: '/p/one', name: 'one', sessions: 0, live: 0, mtime: 0, hotkey: 'Ctrl+F11' }],
    '', { showPaths: true, showHotkey: false },
  );
  assert.ok(!items[0].html.includes('class="hk'), items[0].html);
});

// ── Тот же шов у строк снимков ───────────────────────────────────────────────
//
// Здесь швов два: buildSnapshotRows называет поля строки, а renderSnapshots в
// sessions.html их читает — разъехавшись, они дадут «undefined» в разметке при
// зелёном picker-snapshots.test.js. Функция так же вычитывается из страницы и
// выполняется в vm: копия отрисовщика в тесте разошлась бы с настоящим молча.
const { buildSnapshotRows, openIdsFromState, snapshotDay } = require('../frontend-src/picker-snapshots');

// Форма — с живого ответа `ccfzf --state`, поле `snapshots`.
const AGGREGATOR_SNAPSHOTS = [{
  id: 'snap-1',
  created: 1786045860,
  sessions: [
    { id: 'aaa', cwd: '/home/user/projects/ccfzf', title: 'ccfzf' },
    // Имя сессии второй разошлось с каталогом — так бывает у долгой сессии, и
    // ровно этим сессии одного каталога в снимке и отличаются друг от друга.
    { id: 'bbb', cwd: '/home/user/projects/empty', title: 'tray-build-time' },
  ],
}];

/** Пропустить снимки настоящим путём: buildSnapshotRows → renderSnapshots. */
function renderSnapshotRows(snapshots, query, options) {
  // Строки снимков считает snapshotItemsFor — она вычитывается вместе с
  // рисовальщиком по той же причине, что и snapshotItem: живёт снаружи его тела.
  const source = pageFunctions(
    'snapshotItem(row, nowSec)', 'snapshotItemsFor(query)',
    'sectionItem(section)', 'itemsOfSection(section, nowSec)');
  const opts = options || {};
  const ctx = {
    phoneList: () => false,
    // Ровно то, чем itemsOfSection пользуется снаружи себя.
    window: { PickerSnapshots: { buildSnapshotRows, openIdsFromState }, PickerSections, SessionWindows },
    CONFIG: { windowHost: opts.configHost || '' },
    windowIconHtml: Glyph.windowIconHtml,
    windowIcons: opts.windowIcons || new Map(),
    snapshotRows: snapshots,
    // Отступлений нет — дни складываются по умолчанию: свежий развёрнут.
    collapsedDays: (opts.collapsedDays || {}),
    // Открытые окна приезжают тем же ответом, что и весь список.
    lastState: {
      sessions: (opts.open || []).map(id => ({ id, window: { hwnd: 1 } })),
      windowHost: opts.windowHost || '',
      projects: opts.projects || [],
    },
    rows: [],
    toggles: opts.toggles || { showPaths: true },
    escapeHtml: Glyph.escapeHtml,
    shortPath: Glyph.shortPath,
    projectLine: Glyph.projectLine,
    snapshotNameHtml: Glyph.snapshotNameHtml,
    query: query || '',
    nowSec: PROJECTS_NOW,
  };
  vm.createContext(ctx);
  const items = vm.runInContext(`${source}
    var section = window.PickerSections.buildSections({
      snapshots: snapshotItemsFor(query), mode: 'snapshots',
      query, trackerHere: true, layout: 'narrow' })[0];
    section ? itemsOfSection(section, nowSec) : [];`, ctx, { filename: 'sessions.html' });
  return withoutHeader(items, ctx.rows);
}

test('подпись пустой секции снимков рисуется подписью, а не строкой', () => {
  // Без трекера секция снимков стоит с «нет данных» внутри. Рисует её
  // настоящая itemsOfSection: отдай она подпись в snapshotItem, та положила бы
  // её в `rows`, и на строке без действия встал бы выбор с молчащим Enter.
  const source = pageFunctions(
    'snapshotItem(row, nowSec)', 'subheadItem(row)',
    'sectionItem(section)', 'itemsOfSection(section, nowSec)');
  const ctx = {
    phoneList: () => false,
    window: { PickerSections },
    rows: [], toggles: { showPaths: true },
    escapeHtml: Glyph.escapeHtml, nowSec: PROJECTS_NOW,
  };
  vm.createContext(ctx);
  const items = vm.runInContext(`${source}
    var section = window.PickerSections.buildSections({
      snapshots: [], mode: 'sessions', query: '', trackerHere: false, layout: 'wide',
      snapshotsUnavailable: { count: 'no data', note: 'No data from the window tracker on alpha-host.' },
    }).find(function (s) { return s.kind === 'snapshots'; });
    itemsOfSection(section, nowSec);`, ctx, { filename: 'sessions.html' });
  const rows = Array.from(ctx.rows);
  // Единственная строка `rows` — заголовок секции: его можно свернуть.
  assert.deepStrictEqual(rows.map(r => r.kind), ['section']);
  assert.match(items[0].html, /Snapshots - no data/);
  assert.match(items[1].html, /class="group-label block-subhead">No data from the window tracker on alpha-host\./);
  assert.doesNotMatch(items[1].html, /data-index/);
});

test('строка снимка доезжает с настоящего пути до разметки списка', () => {
  const { items, rows } = renderSnapshotRows(AGGREGATOR_SNAPSHOTS, '', { open: ['aaa'] });
  // День, заголовок снимка и две сессии одним потоком, все четыре — строки
  // rows: у каждой своё действие, и у дня оно тоже есть — свернуть его.
  assert.deepStrictEqual(rows.map(r => r.kind),
    ['snapshot-day', 'snapshot', 'snapshot-session', 'snapshot-session']);
  assert.deepStrictEqual(items.map(i => i.key), [
    `g:snapday:${snapshotDay(AGGREGATOR_SNAPSHOTS[0])}`,
    'g:snap:snap-1', 'snap:snap-1:aaa', 'snap:snap-1:bbb',
  ]);
  for (let i = 0; i < items.length; i += 1) {
    // С нуля по той же причине, что и у проектов: режим снимков — префикс.
    assert.ok(items[i].html.includes(`data-index="${i}"`), items[i].html);
    assert.ok(!items[i].html.includes('undefined'), items[i].html);
  }

  // Заголовок дня: значок развёрнутости, английский месяц и оба счётчика.
  assert.ok(items[0].html.includes('class="row snapshot-day"'), items[0].html);
  assert.match(items[0].html, /<div class="name">▾ [A-Z][a-z]{2} \d{1,2}<\/div>/);
  assert.ok(items[0].html.includes('<div class="count">1 snapshot · 2 sessions</div>'),
    items[0].html);

  // Счёт в заголовке снимка: сколько сессий всего и сколько из них ещё не на
  // экране. Имена total и missing — тот самый промах, который тест обязан
  // ловить. Даты в имени нет: её говорит день, а строка — только час.
  assert.ok(items[1].html.includes('<div class="count">2 · 1 not open</div>'), items[1].html);
  assert.match(items[1].html, /<div class="name">\d{2}:\d{2}<\/div>/);

  // Открытая сессия — тусклая и с пометкой; восстановление её пропустит.
  // Класс именно `on-screen`: `closed` в этом файле значит обратное — «сессии
  // нет», — и строка снимка носила бы его ровно в тех случаях, когда окно есть.
  assert.ok(items[2].html.includes('class="row snapshot-session on-screen"'), items[2].html);
  assert.ok(!items[2].html.includes('closed'), items[2].html);
  assert.ok(items[2].html.includes('<div class="dot active"></div>'), items[2].html);
  assert.ok(items[2].html.includes('▣ open'), items[2].html);
  // Закрытая — обычная, и колонка пуста, а не «undefined».
  assert.ok(items[3].html.includes('class="row snapshot-session"'), items[3].html);
  assert.ok(items[3].html.includes('<div class="dot"></div>'), items[3].html);
  assert.ok(items[3].html.includes('<div class="count"></div>'), items[3].html);

  // Имя строки — каталог проекта, а имя сессии стоит при нём подписью и той
  // же тусклостью, что метка PR и имя окна: опознают строку по проекту, имя
  // сессии уточняет, какая она. В подсказке остаётся полный путь.
  assert.ok(
    items[3].html.includes(
      '<div class="name">empty<span class="sname">tray-build-time</span></div>'),
    items[3].html);
  assert.ok(items[3].html.includes('title="/home/user/projects/empty"'), items[3].html);
  // Совпало с каталогом по словам — подписи нет вовсе: вторая с тем же
  // смыслом только отняла бы место (sameWords, session-glyph.js).
  assert.ok(items[2].html.includes('<div class="name">ccfzf</div>'), items[2].html);
  assert.ok(!items[2].html.includes('class="sname"'), items[2].html);
  // Тусклость подписи держат стили страницы, и с именем окна (и подписями
  // zellij и head-сессии) она общая.
  assert.match(SESSIONS_HTML, /\.name \.wname, \.name \.sname, \.name \.zname, \.name \.hname \{[^}]*color: var\(--fg-dim\)/);
  // Тело же basename не повторяет, и не только у этой строки: у
  // snapshot-session имя строки — сам projectBasename(session)
  // (picker-snapshots.js), то есть уже basename каталога; hidesProject видит
  // их равными у любой сессии снимка с непустым cwd, и .cwd под именем не
  // рисуется никогда — не потому, что имя и каталог совпали именно здесь,
  // а по устройству самой строки (Task 11).
  assert.ok(!items[3].html.includes('class="cwd"'), items[3].html);
});

test('снимок отделён от соседа сильнее, чем его сессии друг от друга', () => {
  // Группы читаются отступами, а не разделителями, и порядок величин тут и
  // есть правило: между снимками больше базовых 7px, внутри снимка меньше.
  // Переставь их местами — снимок слипся бы с соседом, а его сессии разъехались
  // бы, и на экране пропала бы сама граница группы. Поймать это можно только
  // глазами или вот так, по тексту: разметка в обоих случаях одна и та же.
  const px = (re) => {
    const found = SESSIONS_HTML.match(re);
    assert.ok(found, `правило не найдено: ${re}`);
    return Number(found[1]);
  };
  const base = px(/\.row \{[^}]*padding: (\d+)px var\(--row-pad\);/);
  const between = px(/\.row\.snapshot \{ padding-top: (\d+)px; \}/);
  const inside = px(/\.row\.snapshot-session \{ padding-top: (\d+)px;/);
  assert.ok(between > base, `между снимками (${between}) должно быть больше базового (${base})`);
  assert.ok(inside < base, `внутри снимка (${inside}) должно быть меньше базового (${base})`);
});

test('свёрнутый день отдаёт один заголовок, и значок при нём другой', () => {
  // Строки свёрнутого дня в список не попадают вовсе — ни в разметку, ни в
  // rows: иначе стрелки ходили бы по невидимому.
  const day = snapshotDay(AGGREGATOR_SNAPSHOTS[0]);
  const { items, rows } = renderSnapshotRows(AGGREGATOR_SNAPSHOTS, '',
    { collapsedDays: { [day]: true } });
  assert.deepStrictEqual(rows.map(r => r.kind), ['snapshot-day']);
  assert.strictEqual(items.length, 1);
  assert.match(items[0].html, /<div class="name">▸ [A-Z][a-z]{2} \d{1,2}<\/div>/);
});

test('все окна на экране — заголовок говорит об этом, а не молчит', () => {
  const { items } = renderSnapshotRows(AGGREGATOR_SNAPSHOTS, '', { open: ['aaa', 'bbb'] });
  assert.ok(items[1].html.includes('<div class="count">2 · all on screen</div>'), items[1].html);
});

test('отбор снимков и порядок строк — тот же, что видит человек', () => {
  // Снимок без подошедших сессий уходит с заголовком, а data-index
  // пересчитывается от нуля: иначе после набора Enter поднимал бы не ту строку.
  //
  // Заголовок дня под запросом — подпись, а не строка: свёрнутость там
  // назначена сверху, и переключатель молчал бы. Поэтому в `rows` его нет, а
  // data-index у строк считается от нуля так, будто дня и не было.
  const { items, rows } = renderSnapshotRows(AGGREGATOR_SNAPSHOTS, 'empty');
  assert.strictEqual(items.length, 3);
  assert.ok(items[0].html.includes('class="group-label"'), items[0].html);
  assert.ok(!items[0].html.includes('data-index'), items[0].html);
  assert.deepStrictEqual(rows.map(r => r.id), ['snap-1', 'bbb']);
  assert.ok(items[1].html.includes('data-index="0"'), items[1].html);
  assert.ok(items[2].html.includes('data-index="1"'), items[2].html);
  assert.deepStrictEqual(renderSnapshotRows(AGGREGATOR_SNAPSHOTS, 'нет такого').items, []);
});

test('имя и путь снимка в разметку экранируются', () => {
  // Имя сессии нарочно не похоже на каталог — иначе строка спрятала бы
  // basename целиком (hidesProject, Task 11), и здесь стало бы нечего
  // экранировать.
  const { items } = renderSnapshotRows([{
    id: 'snap-2', created: 1786045860,
    sessions: [{ id: 'ccc', cwd: '/home/user/projects/<b>"x"', title: 'unrelated' }],
  }]);
  // Путь идёт и в подсказку, и в тело строки — обе через escapeHtml.
  assert.ok(!items[2].html.includes('<b>'), items[2].html);
  assert.ok(!items[2].html.includes('"x"'), items[2].html);
  assert.ok(items[2].html.includes('&lt;b&gt;&quot;x&quot;'), items[2].html);
});

test('выключенный чекбокс путей убирает путь из строки снимка', () => {
  const { items } = renderSnapshotRows(AGGREGATOR_SNAPSHOTS, '', { toggles: { showPaths: false } });
  assert.ok(!items[2].html.includes('class="cwd"'), items[2].html);
  // Подсказка остаётся: она и заведена для того, чего в строке не видно.
  assert.ok(items[2].html.includes('title="/home/user/projects/ccfzf"'), items[2].html);
});

// ── Какой режим показан на самом деле ────────────────────────────────────────
//
// Развилка одна, а раскладок две: узкий список и блоки широкого режима. Пока
// она стояла по месту, широкая ветка брала `mode` как есть — и `/s` на машине
// без трекера давал там пустой экран, потому что buildBlocks на `snapshots`
// без трекера не отдаёт ни одного блока, а узкий список в том же случае честно
// искал по сессиям. Вычитывается со страницы тем же приёмом, что и
// рисовальщики выше.
const { parseQuery } = require('../frontend-src/picker-mode');

function shownFor(value, trackerHere) {
  const ctx = {
    phoneList: () => false,
    // Ровно то, чем shownModeAndQuery пользуется снаружи себя.
    window: { PickerMode: { parseQuery } },
    search: { value },
    trackerIsHere: () => trackerHere,
  };
  vm.createContext(ctx);
  vm.runInContext(`${pageFunctions('shownModeAndQuery()')}\nvar shown = shownModeAndQuery();`,
    ctx, { filename: 'sessions.html' });
  // Поля переписываются в свой объект: у сделанного внутри vm другой Object, и
  // deepStrictEqual сравнивает ещё и прототип.
  return { mode: ctx.shown.mode, query: ctx.shown.query };
}

test('без трекера `/s` откатывается в поиск по сессиям, а не показывает пустоту', () => {
  // Ищется вся строка целиком, вместе с префиксом: в поиске по сессиям `/s` —
  // то, что человек набрал, а не команда.
  assert.deepStrictEqual(shownFor('/s foo', false), { mode: 'sessions', query: '/s foo' });
  assert.deepStrictEqual(shownFor('/s', false), { mode: 'sessions', query: '/s' });
});

test('с трекером `/s` остаётся режимом снимков, и префикс из отбора уходит', () => {
  assert.deepStrictEqual(shownFor('/s foo', true), { mode: 'snapshots', query: 'foo' });
});

test('режим проектов и обычный поиск от трекера не зависят', () => {
  for (const here of [true, false]) {
    assert.deepStrictEqual(shownFor('/p foo', here), { mode: 'projects', query: 'foo' });
    assert.deepStrictEqual(shownFor('foo', here), { mode: 'sessions', query: 'foo' });
  }
});

// Сторож на само устройство: обе раскладки обязаны брать режим у одной
// функции. Посчитай его render() у себя — и широкая ветка снова разойдётся с
// узкой, а поймать это будет нечем: пустой экран от зелёных тестов не отличим.
test('обе раскладки берут режим из одного места, а не считают его порознь', () => {
  const source = pageFunctions('render()');
  assert.ok(source.includes('shownModeAndQuery()'),
    'render() обязан спрашивать режим у shownModeAndQuery');
  assert.ok(!source.includes('parseQuery'),
    'render() снова разбирает строку поиска сам — раскладки разойдутся');
  // Секции обе раскладки берут у одной sectionsFor: ни своего разбора строки,
  // ни своей развилки по трекеру, ни второй сборки.
  assert.ok(source.includes('sectionsFor(mode, query)'), source);
});

test('панель строки проставляется одним местом на обе раскладки', () => {
  // itemsOfSection — единственный, кто знает и секцию, и добавленные ею
  // строки. Проставь панель renderWide, и в узком списке память была бы
  // пустой, а сброс — прежним.
  const source = pageFunctions('itemsOfSection(section, nowSec)');
  assert.match(source, /rows\[i\]\.panel = section\.key/,
    'itemsOfSection не проставляет row.panel');
});

test('память об активной панели пишется в paint, а не в render', () => {
  // Через paint проходят все смены выбора — стрелки, ←/→, клик, правая
  // кнопка и сам render. Записывай мы память в конце render, выбор,
  // наведённый стрелками за секунду до набора запроса, помнился бы прежним.
  const paint = pageFunctions('paint()');
  assert.match(paint, /activePanel = \(rows\[active\] \|\| \{\}\)\.panel \|\| ''/,
    'paint не запоминает панель активной строки');
  assert.match(SESSIONS_HTML, /firstRowInPanel\(rows, activePanel, HEADER_KINDS\)/,
    'сброс выбора не спрашивает запомненную панель');
});

test('показ окна забывает панель прошлого показа', () => {
  // Иначе выбор вставал бы на панель, которой на экране может уже не быть.
  const source = pageFunctions('beginShow()');
  assert.match(source, /activePanel = ''/, 'beginShow не чистит activePanel');
});

test('показ окна забывает наведение на проект прошлого показа', () => {
  // Указатель мог стоять на строке проекта в прошлом сеансе; beginShow
  // намеренно оставляет старый список на экране первым кадром, и без сброса
  // paintProjectDim погасил бы его по каталогу, наведённому в прошлый раз —
  // ни одна строка при этом яркой не остаётся.
  const source = pageFunctions('beginShow()');
  assert.match(source, /hoverProjectCwd = ''/, 'beginShow не чистит hoverProjectCwd');
});

test('подсветка восстанавливается после каждой смены выбора', () => {
  // Подача тикает раз в секунду, и planListSync правит изменившиеся
  // элементы: без восстановления класс исчезал бы на первом же такте — то
  // есть почти сразу и без всякой видимой причины.
  //
  // Красит именно paint, а не render: гашение теперь зависит и от того, где
  // стоит выбор, а стрелки render не зовут вовсе — с вызовом в render
  // гашение по фокусу отставало бы до секунды, до следующего ответа
  // агрегатора. paint — единственная воронка, через которую проходят все
  // смены выбора, включая сам render.
  const paintSource = pageFunctions('paint()');
  assert.match(paintSource, /paintProjectDim\(\)/, 'paint не восстанавливает подсветку проекта');
});

// ── Куда Enter уводит строку снимка ──────────────────────────────────────────
//
// Единственное место, которое различает три исхода — поднять всю раскладку,
// поднять из неё одну сессию, показать уже открытое окно, — и единственное,
// которое обязано взять с сессионной строки `snapshotId`, а не `id`: у неё
// есть оба. Ошибка здесь не краснеет нигде: пикер опубликует тело правильной
// формы с несуществующим id, приёмник запишет «нет такого снимка» себе в лог и
// вернёт пустой ответ, а пикер к тому времени погашен и ответа не ждёт.
// Поэтому строки берутся настоящие — из renderSnapshots выше, — а сам choose
// вычитывается из страницы и выполняется в vm.
function chooseWith(rows, active) {
  const source = SESSIONS_HTML.match(/\n {2}function choose\(opts = \{\}\) \{[\s\S]*?\n {2}\}\n/);
  assert.ok(source, 'choose не найден в sessions.html — тест сторожит не то');
  const calls = [];
  const ctx = {
    phoneList: () => false,
    rows,
    active,
    // Заголовок секции не открывает ничего, а переключает свёрнутость: ключ
    // секции меняется в своей половинке `collapsed`, состояние уходит в файл,
    // а список рисуется заново.
    fullscreen: false,
    collapsed: { narrow: { past: true }, wide: {} },
    // Свёрнутость дней снимков — своя карта и живёт только в памяти страницы,
    // поэтому `saveUi` её ветка не зовёт.
    collapsedDays: {},
    layoutName: () => 'narrow',
    saveUi: () => calls.push(['saveUi']),
    render: () => calls.push(['render']),
    // Array.from — не украшение: массив, собранный внутри vm, приходит с
    // прототипом другого realm, и deepStrictEqual сравнивает в том числе его.
    restoreSnapshot: (id, sessionIds) => calls.push(['restoreSnapshot', id, Array.from(sessionIds)]),
    focusSession: row => calls.push(['focusSession', row.id]),
    newSession: cwd => calls.push(['newSession', cwd]),
    openSession: row => calls.push(['openSession', row.id]),
  };
  vm.createContext(ctx);
  vm.runInContext(`${source[0]}\nchoose();`, ctx, { filename: 'sessions.html' });
  // JSON-круг — не украшение: объект пересобран внутри vm, у него другой
  // Object, и deepStrictEqual сравнивает ещё и прототип.
  return {
    calls,
    collapsed: JSON.parse(JSON.stringify(ctx.collapsed)),
    collapsedDays: JSON.parse(JSON.stringify(ctx.collapsedDays)),
  };
}

test('Enter на строке снимка уходит по четырём разным веткам', () => {
  // Настоящие строки: день, заголовок, открытая сессия (aaa), закрытая (bbb).
  const { rows } = renderSnapshotRows(AGGREGATOR_SNAPSHOTS, '', { open: ['aaa'] });
  assert.deepStrictEqual(rows.map(r => r.kind),
    ['snapshot-day', 'snapshot', 'snapshot-session', 'snapshot-session']);

  // День — переключатель, и восстановления в нём нет: снимков под ним бывает
  // несколько, и «подними их все» никто не просил. Записывается только в
  // память страницы, поэтому `saveUi` тут не зовётся.
  const day = chooseWith(rows, 0);
  assert.deepStrictEqual(day.calls, [['render']]);
  assert.deepStrictEqual(day.collapsedDays, { [snapshotDay(AGGREGATOR_SNAPSHOTS[0])]: true });

  // Заголовок снимка — вся раскладка. Пустой список сессий здесь значит «все»,
  // и непустой на его месте поднял бы часть вместо целого.
  assert.deepStrictEqual(chooseWith(rows, 1).calls, [['restoreSnapshot', 'snap-1', []]]);

  // Открытая сессия — окно уже есть, Enter показывает его, а не заводит второе.
  assert.deepStrictEqual(chooseWith(rows, 2).calls, [['focusSession', 'aaa']]);

  // Закрытая — просьба на один id, и адресована она снимку. `snapshotId` и
  // `id` здесь заведомо разные: подстановка одного вместо другого роняет
  // именно это сравнение.
  assert.strictEqual(rows[3].id, 'bbb');
  assert.strictEqual(rows[3].snapshotId, 'snap-1');
  assert.deepStrictEqual(chooseWith(rows, 3).calls, [['restoreSnapshot', 'snap-1', ['bbb']]]);
});

// Заголовок секции приходит из buildSections и сессией не является вовсе: у
// него нет ни id, ни cwd. Не разбери его choose первым, он ушёл бы в
// openSession — в просьбу открыть сессию с `id: undefined`, а это отказ на
// той стороне.
test('Enter на заголовке секции переключает её, а не открывает сессию', () => {
  const { calls, collapsed } = chooseWith(
    [{ kind: 'section', sectionKey: 'past', collapsed: true }], 0);
  assert.deepStrictEqual(calls, [['saveUi'], ['render']]);
  // Свёрнутая развернулась, и это запомнилось в своей половинке.
  assert.deepStrictEqual(collapsed, { narrow: { past: false }, wide: {} });

  // И обратно: одна и та же строка сворачивает и разворачивает — прежняя
  // строка-переключатель умела только разворачивать.
  const back = chooseWith([{ kind: 'section', sectionKey: 'past', collapsed: false }], 0);
  assert.deepStrictEqual(back.collapsed, { narrow: { past: true }, wide: {} });

  // Чужая половинка не трогается: умолчания у раскладок разные, и свёрнутая в
  // узком списке история не должна опустошать колонку в широком.
  const other = chooseWith([{ kind: 'section', sectionKey: 'projects', collapsed: true }], 0);
  assert.deepStrictEqual(other.collapsed.wide, {});
});

// ── saveUi сохраняет достоверный uiToggles, а не плоскую toggles (C1, round 1 fix) ──
//
// Ревью нашло: если saveUi() отправляет в save_ui плоскую карту вместо
// двухосного uiToggles, ось statusline у любого ключа схлопывается в
// умолчание при первом же сохранении — не только по клику своего чекбокса,
// но и по смене сортировки. Тест вычитывает настоящий saveUi из страницы (тем
// же приёмом, что renderProjects и choose выше) и проверяет, что сохранённый
// объект правда двухосный и ось statusline из uiToggles никуда не делась.
function saveUiWith(uiToggles, fullscreen, treeMode, wideSplit, pinMode) {
  const source = SESSIONS_HTML.match(/\n {2}function saveUi\(\) \{[\s\S]*?\n {2}\}\n/);
  assert.ok(source, 'saveUi не найден в sessions.html — тест сторожит не то');
  const calls = [];
  const ctx = {
    phoneList: () => false,
    window: { UiState: require('../frontend-src/ui-state') },
    invoke: (cmd, args) => { calls.push(args); return Promise.resolve(); },
    error: null,
    render: () => {},
    sortMode: 'name',
    uiToggles,
    // Режим окна — третий аргумент uiStateToSave: не передай его saveUi, и
    // широкий режим забывался бы при первом же сохранении вида списка.
    fullscreen: Boolean(fullscreen),
    // Четвёртый — свёрнутые секции, по половинке на раскладку.
    collapsed: { narrow: {}, wide: {} },
    // Пятый — порядок секций, тоже по половинке на раскладку. Не передай его
    // saveUi, и назначенный перетаскиванием порядок стирался бы при первой же
    // смене сортировки — та же мина, что уже сработала на fullscreen и на
    // collapsed.
    order: { narrow: [], wide: [[], [], []] },
    // Шестой — спрятанные панели, той же формы, что и свёрнутость.
    hidden: { narrow: {}, wide: {} },
    // Седьмой — режим иерархии head-сессий, кнопка рядом с ^F.
    tree: Boolean(treeMode),
    cards: false,
    childRows: 'full',
    phonePrefs: { group: 'status', title: true },
    // Восьмой — доли ширины широкой раскладки; ставят его настройки, а пишет
    // и пикер — при каждой смене сортировки.
    wideSplit: wideSplit || 'equal',
    // Девятый — размер текста панели ответов.
    answersZoom: 130,
    // Десятый — pin окна; в файл попадает только `always`.
    pin: pinMode || 'off',
    // Одиннадцатый — окно ask.
    askUi: { zoom: 100, drafts: {}, pending: [] },
    answersDrafts: [],
    ROLE: 'picker',
  };
  vm.createContext(ctx);
  vm.runInContext(`${source[0]}\nsaveUi();`, ctx, { filename: 'sessions.html' });
  return calls;
}

test('saveUi пишет двухосный uiToggles, ось statusline не теряется', () => {
  const calls = saveUiWith({
    showPrompt: { list: true, statusline: true },
    showId: { list: false, statusline: false },
  });
  assert.strictEqual(calls.length, 1);
  assert.deepStrictEqual(calls[0].ui, {
    sort: 'name',
    toggles: {
      showPrompt: { list: true, statusline: true },
      showId: { list: false, statusline: false },
    },
    // Узкое окно — это и есть умолчание режима.
    fullscreen: false,
    // Свёрнутых секций человек не трогал — обе половинки пусты.
    collapsed: { narrow: {}, wide: {} },
    // Порядка не назначал — тоже пусто, то есть «как по умолчанию».
    order: { narrow: [], wide: [[], [], [], [], []], types: [], statuses: [] },
    hidden: { narrow: {}, wide: {} },
    // Иерархию не включали — режим выключен.
    tree: false,
    childRows: 'full',
    // Переключатель ширины не трогали — поровну.
    wideSplit: 'equal',
    // Карточки не включали.
    cards: false,
    // answersZoom, answersDrafts и ask пишут окна answers и ask.
    pin: 'off',
    // Вид списка телефона: пикер возвращает его в файл как прочитал.
    phone: { group: 'status', title: true },
  });
});

test('saveUi помнит pin always и не пишет once', () => {
  // Десятый аргумент. Забудь его saveUi — и `always` слетал бы первой же
  // сменой сортировки; пиши он once — и pin «до закрытия» пережил бы
  // перезапуск.
  const kept = saveUiWith({}, false, false, 'equal', 'always');
  assert.strictEqual(kept[0].ui.pin, 'always');
  const once = saveUiWith({}, false, false, 'equal', 'once');
  assert.strictEqual(once[0].ui.pin, 'off');
});

test('saveUi запоминает и режим окна, а не только вид списка', () => {
  // Третий аргумент uiStateToSave. Забудь его saveUi — и ^F помнился бы ровно
  // до первого сохранения вида списка (смена сортировки, любая галка), после
  // чего перезапуск открывал бы узкое окно, хотя человек его не просил.
  const calls = saveUiWith({ showPrompt: { list: true, statusline: true } }, true);
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].ui.fullscreen, true);
});

test('saveUi не сбрасывает ширину колонок', () => {
  // Восьмой аргумент. Забудь его saveUi — и включённые в настройках 2/3
  // сбрасывались бы на «поровну» первой же сменой сортировки в пикере.
  const calls = saveUiWith({ showPrompt: { list: true, statusline: true } }, true, false, 'twoThirds');
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].ui.wideSplit, 'twoThirds');
});

test('saveUi запоминает режим иерархии', () => {
  // Седьмой аргумент. Забудь его saveUi — и кнопка дерева помнилась бы до
  // первой смены сортировки.
  const calls = saveUiWith({ showPrompt: { list: true, statusline: true } }, false, true);
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].ui.tree, true);
});

// ── renderChecks рисует только галки с осью statusline (C2) ─────────────────
//
// До C2 статуслайн строился один раз при загрузке из TOGGLE_CHECKS целиком —
// ось statusline на разметку никак не влияла. Тест вычитывает настоящие
// TOGGLE_CHECKS и renderChecks из страницы (тем же приёмом, что saveUi выше) и
// проверяет, что в DOM попадают только вынесенные галки, а клик по
// нарисованному чекбоксу по-прежнему правит ось list в uiToggles.
//
// statusChecks — не настоящий DOM, а его минимальная имитация: innerHTML
// парсится регуляркой на data-toggle, querySelectorAll отдаёт получившиеся
// фейковые input'ы. Полноценный jsdom здесь избыточен — renderChecks
// пользуется только этими двумя методами элемента.
function fakeStatusChecks() {
  let html = '';
  let inputs = [];
  return {
    get innerHTML() { return html; },
    set innerHTML(value) {
      html = value;
      inputs = [...value.matchAll(/data-toggle="([^"]+)"/g)].map(([, key]) => ({
        dataset: { toggle: key },
        checked: false,
        listeners: {},
        addEventListener(type, fn) { this.listeners[type] = fn; },
      }));
    },
    querySelectorAll() { return inputs; },
  };
}

// `os` — PICKER_OS страницы: галка hide dimmed windows рисуется только на
// Windows, и без системы в контексте renderChecks упал бы ReferenceError.
function renderChecksWith(uiToggles, os = 'windows') {
  const checksSource = SESSIONS_HTML.match(/\n {2}const TOGGLE_CHECKS = \[[\s\S]*?\n {2}\];\n/);
  assert.ok(checksSource, 'TOGGLE_CHECKS не найден в sessions.html — тест сторожит не то');
  // FILTER_KEYS считается из TOGGLE_CHECKS и стоит следом за ним; без него
  // обработчик галки не знает, какая из них отбирает строки.
  const filterKeysSource = SESSIONS_HTML.match(/\n {2}const FILTER_KEYS = new Set\(.*\);\n/);
  assert.ok(filterKeysSource, 'FILTER_KEYS не найден в sessions.html — тест сторожит не то');
  const renderSource = SESSIONS_HTML.match(
    /\n {2}const toggleInputs = new Map\(\);\n\n {2}function renderChecks\(\) \{[\s\S]*?\n {2}\}\n/,
  );
  assert.ok(renderSource, 'renderChecks не найден в sessions.html — тест сторожит не то');
  const calls = { render: 0, regroup: 0, saveUi: 0, resend: 0 };
  const ctx = {
    phoneList: () => false,
    window: { UiState: require('../frontend-src/ui-state') },
    escapeHtml: Glyph.escapeHtml,
    statusChecks: fakeStatusChecks(),
    PICKER_OS: os,
    uiToggles,
    toggles: {},
    render: () => { calls.render += 1; },
    regroup: () => { calls.regroup += 1; },
    saveUi: () => { calls.saveUi += 1; },
    resendWindowSets: () => { calls.resend += 1; },
  };
  vm.createContext(ctx);
  // `toggleInputs` объявлен внутри вычитанного исходника через const — такие
  // объявления не становятся свойствами контекста (в отличие от var), и без
  // явного экспорта ctx.toggleInputs остался бы undefined.
  vm.runInContext(
    `${checksSource[0]}${filterKeysSource[0]}\n${renderSource[0]}\nrenderChecks();`
    + `\nvar toggleInputsExport = toggleInputs;`,
    ctx, { filename: 'sessions.html' },
  );
  return { statusChecks: ctx.statusChecks, toggleInputs: ctx.toggleInputsExport, ctx, calls };
}

test('ни одна галка не вынесена — статуслайн пуст', () => {
  const { statusChecks, toggleInputs } = renderChecksWith({
    showPrompt: { list: true, statusline: false },
    showId: { list: false, statusline: false },
  });
  assert.strictEqual(statusChecks.innerHTML, '');
  assert.strictEqual(toggleInputs.size, 0);
});

test('все галки вынесены — статуслайн рисует все', () => {
  const { toggleInputs } = renderChecksWith({
    showPrompt: { list: true, statusline: true },
    showAnswer: { list: true, statusline: true },
    showPaths: { list: true, statusline: true },
    showHotkey: { list: true, statusline: true },
    showEvent: { list: false, statusline: true },
    showId: { list: false, statusline: true },
    showCost: { list: false, statusline: true },
    showContext: { list: true, statusline: true },
    showWindow: { list: true, statusline: true },
    onlyWindow: { list: false, statusline: true },
  });
  assert.strictEqual(toggleInputs.size, 10);
});

test('вынесена часть — статуслайн рисует ровно её, в порядке TOGGLE_CHECKS', () => {
  const { statusChecks, toggleInputs } = renderChecksWith({
    showPrompt: { list: true, statusline: true },
    showAnswer: { list: true, statusline: false },
    showId: { list: false, statusline: true },
    showCost: { list: false, statusline: true },
  });
  // Порядок — из TOGGLE_CHECKS, а не из порядка ключей в ui.json: id стоит в
  // строке имени, то есть выше тела, и в таблице он первый.
  assert.deepStrictEqual([...toggleInputs.keys()], ['showId', 'showPrompt', 'showCost']);
  // Отбивка между группами (left → right) стоит на первом чекбоксе новой
  // группы — showCost идёт третьим, сразу после двух левых.
  assert.ok(statusChecks.innerHTML.includes('class="status-check gap"'), statusChecks.innerHTML);
});

test('щелчок dim stale при включённой hide dimmed пересчитывает состав', () => {
  // Затемнение само по себе состав не меняет, и обработчику dim stale хватало
  // render. При hide dimmed меняет: выключил затемнение — спрятанные обязаны
  // вернуться сразу, а не на следующем ответе агрегатора (тот может не прийти
  // вовсе — неизменившееся состояние отсекается по отпечатку).
  const on = renderChecksWith({
    dimStale: { list: true, statusline: true },
    hideStale: { list: true, statusline: true },
  });
  const input = on.toggleInputs.get('dimStale');
  input.checked = false;
  input.listeners.change();
  assert.strictEqual(on.calls.regroup, 1, 'regroup не позван');
  assert.strictEqual(on.calls.render, 0);

  const off = renderChecksWith({
    dimStale: { list: true, statusline: true },
    hideStale: { list: false, statusline: true },
  });
  const plain = off.toggleInputs.get('dimStale');
  plain.checked = false;
  plain.listeners.change();
  assert.strictEqual(off.calls.regroup, 0, 'без hide dimmed пересобирать нечего');
  assert.strictEqual(off.calls.render, 1);
});

test('hide dimmed — фильтр: щелчок по нему зовёт regroup', () => {
  const { toggleInputs, calls } = renderChecksWith({ hideStale: { list: false, statusline: true } });
  const input = toggleInputs.get('hideStale');
  assert.ok(input, 'галки hide dimmed нет в статуслайне');
  input.checked = true;
  input.listeners.change();
  assert.strictEqual(calls.regroup, 1);
});

test('клик по нарисованному чекбоксу правит ось list, не трогая statusline', () => {
  const uiToggles = {
    showPrompt: { list: true, statusline: true },
    showId: { list: false, statusline: true },
  };
  const { toggleInputs, ctx, calls } = renderChecksWith(uiToggles);
  const input = toggleInputs.get('showId');
  input.checked = true;
  input.listeners.change();
  // Не deepStrictEqual: объект собран внутри vm своим `{...spread}`, и его
  // прототип — из другого реалма (см. комментарий в frontend-load.test.js про
  // ту же ловушку). Сверяются только значения полей.
  assert.strictEqual(uiToggles.showId.list, true);
  assert.strictEqual(uiToggles.showId.statusline, true);
  // toggles — производная, её тоже обязаны пересчитать тем же тиком, иначе
  // отрисовка строк ещё один кадр рисовала бы колонку по старому значению.
  assert.strictEqual(ctx.toggles.showId, true);
  assert.strictEqual(calls.render, 1);
  assert.strictEqual(calls.saveUi, 1);
  // Колонка — это отрисовка, состав списка от неё не зависит: пересчитывать
  // группы незачем.
  assert.strictEqual(calls.regroup, 0);
});

test('клик по галке-фильтру пересчитывает состав списка, а не только рисунок', () => {
  // Фильтр отбирает строки, а отбор живёт в regroup. С одним только render
  // галка сработала бы к следующему ответу агрегатора — а на скрытом окне тот
  // приходит через минуты, и неизменившееся состояние отсекается по отпечатку.
  const uiToggles = {
    showPrompt: { list: true, statusline: true },
    showAll: { list: false, statusline: true },
  };
  const { toggleInputs, calls } = renderChecksWith(uiToggles);
  const input = toggleInputs.get('showAll');
  input.checked = true;
  input.listeners.change();
  assert.strictEqual(uiToggles.showAll.list, true);
  assert.strictEqual(calls.regroup, 1);
  // render зовёт сам regroup — второй раз отсюда он рисовал бы список дважды.
  assert.strictEqual(calls.render, 0);
  assert.strictEqual(calls.saveUi, 1);
});

// ── Таблицы галок в пикере и в настройках не расходятся (C-final) ───────────
//
// Ключи живут в двух окнах: TOGGLE_CHECKS в sessions.html и TOGGLE_LABELS +
// FILTER_LABELS в settings.html. Один список из другого не построить — это
// разные страницы, общего состояния у них нет, — а расхождение молчаливое и
// одностороннее: `normalizeUiState(load_ui(), UI_DEFAULTS)` в окне настроек
// оставляет только свои ключи, так что колонка, добавленная в пикер и забытая
// в настройках, теряла бы своё значение при каждом сохранении вкладки UI.
// Отсюда и сторож: сравниваются наборы, а не порядок — порядок у страниц свой
// (в статуслайне галки идут группами left/right/filter, в таблице настроек
// колонки отделены от фильтров).
const SETTINGS_HTML = fs.readFileSync(path.join(__dirname, '..', 'settings.html'), 'utf8');

function keysFromSettings() {
  const labels = SETTINGS_HTML.match(/\n {2}const TOGGLE_LABELS = \{[\s\S]*?\n {2}\};\n/);
  assert.ok(labels, 'TOGGLE_LABELS не найден в settings.html — тест сторожит не то');
  const filters = SETTINGS_HTML.match(/\n {2}const FILTER_LABELS = \{[^}]*\};\n/);
  assert.ok(filters, 'FILTER_LABELS не найден в settings.html — тест сторожит не то');
  const defaults = SETTINGS_HTML.match(/\n {2}const UI_DEFAULTS = \{[\s\S]*?\n {2}\};\n/);
  assert.ok(defaults, 'UI_DEFAULTS не найден в settings.html — тест сторожит не то');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(
    `${labels[0]}\n${filters[0]}\n${defaults[0]}\nvar toggles = Object.keys(TOGGLE_LABELS);`
    + `\nvar filterKeys = Object.keys(FILTER_LABELS);`
    + `\nvar defaultKeys = Object.keys(UI_DEFAULTS.toggles);`
    + `\nvar toggleLabelsOut = TOGGLE_LABELS;`,
    ctx, { filename: 'settings.html' },
  );
  return {
    toggles: Array.from(ctx.toggles),
    filters: Array.from(ctx.filterKeys),
    defaults: Array.from(ctx.defaultKeys),
    // Только TOGGLE_LABELS (колонки), не FILTER_LABELS: подписи фильтров в
    // двух окнах уже расходятся сегодня (`onlyWindow` — «only windowed» в
    // пикере и «only sessions with a window» в настройках) — это отдельная,
    // не заявленная в этой задаче поломка, и сторожить её здесь значило бы
    // чинить чужой баг мимо брифа.
    toggleLabels: { ...ctx.toggleLabelsOut },
  };
}

function checksFromPicker() {
  const source = SESSIONS_HTML.match(/\n {2}const TOGGLE_CHECKS = \[[\s\S]*?\n {2}\];\n/);
  assert.ok(source, 'TOGGLE_CHECKS не найден в sessions.html — тест сторожит не то');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(
    `${source[0]}\nvar out = TOGGLE_CHECKS.map(c => ({ key: c.key, side: c.side, label: c.label }));`,
    ctx, { filename: 'sessions.html' });
  return Array.from(ctx.out).map(c => ({ key: c.key, side: c.side, label: c.label }));
}

test('окно настроек знает все галки пикера и ни одной лишней', () => {
  const checks = checksFromPicker();
  const settings = keysFromSettings();
  assert.deepStrictEqual(
    [...settings.toggles, ...settings.filters].sort(),
    checks.map(c => c.key).sort(),
  );
  // И третий список той же страницы — умолчания: по ним нормализуется
  // прочитанное, а таблица галок читает `ui.toggles[key].statusline` без
  // предохранителя. Подпись без умолчания уронила бы отрисовку вкладки UI.
  assert.deepStrictEqual(
    // showAutopilot — только ось answer: в list у него выбор вида
    // (autopilotMark), галки в пикере нет.
    settings.defaults.filter(key => !['showAutopilot', 'showAnswerSeen', 'showAnswerClose'].includes(key)).sort(),
    [...settings.toggles, ...settings.filters].sort(),
  );
});

test('фильтры и колонки разделены в обоих окнах одинаково', () => {
  // Фильтр решает, какие строки попадут в список, а не какие колонки видны:
  // попав в таблицу колонок настроек, он обещал бы человеку не то, что делает.
  const checks = checksFromPicker();
  const settings = keysFromSettings();
  assert.deepStrictEqual(
    settings.filters.sort(),
    checks.filter(c => c.side === 'filter').map(c => c.key).sort(),
  );
});

test('фильтр Claude Desktop включён по умолчанию в обоих окнах', () => {
  // Единственный из трёх фильтров, включённый по умолчанию, — и потому
  // единственный, чьё разошедшееся умолчание молча прячет сессии: набор
  // ключей сторожат тесты выше, а значения — нет. Забудь `true` в пикере, и
  // приложение Claude Desktop пропало бы у всех, кто про галку не знает.
  const picker = SESSIONS_HTML.match(/\n {2}let uiToggles = \{[\s\S]*?\n {2}\};\n/);
  assert.ok(picker, 'uiToggles не найден в sessions.html — тест сторожит не то');
  const settings = SETTINGS_HTML.match(/\n {2}const UI_DEFAULTS = \{[\s\S]*?\n {2}\};\n/);
  assert.ok(settings, 'UI_DEFAULTS не найден в settings.html — тест сторожит не то');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(
    `${picker[0]}\n${settings[0]}\nvar a = uiToggles.showDesktop;\nvar b = UI_DEFAULTS.toggles.showDesktop;`,
    ctx, { filename: 'two-windows.js' });
  assert.deepStrictEqual({ ...ctx.a }, { list: true, statusline: false },
    'умолчание showDesktop в пикере не то');
  assert.deepStrictEqual({ ...ctx.b }, { list: true, statusline: false },
    'умолчание showDesktop в настройках не то');
});

test('подписи колонок совпадают в пикере и в настройках', () => {
  // Расхождение здесь молчаливое: строка статуслайна берёт подпись из
  // TOGGLE_CHECKS, таблица настроек — из TOGGLE_LABELS, и разница видна
  // только тому, кто открыл оба окна разом. showPaths — прямой повод: ключ
  // остаётся прежним, а подпись меняется на project и обязана смениться в
  // обоих окнах вместе. Фильтры (FILTER_LABELS) сюда не входят — см.
  // комментарий у keysFromSettings.
  const checks = checksFromPicker().filter(c => c.side !== 'filter');
  const settings = keysFromSettings();
  for (const c of checks) {
    assert.strictEqual(settings.toggleLabels[c.key], c.label, `подпись ${c.key} разошлась`);
  }
  assert.strictEqual(settings.toggleLabels.showPaths, 'project');
});

// ── showAll перекрывает onlyLive из конфига ────────────────────────────────
//
// Галка и настройка отвечают на один вопрос, и связь между ними живёт ровно в
// одной строке `regroup()`. Строка эта незаметная: перепутанный знак не роняет
// ничего — список просто всегда фильтруется (или всегда не фильтруется), а
// заметить это можно только сравнив с содержимым config.yaml. Поэтому здесь
// вычитывается настоящий regroup, тем же приёмом, что renderChecks выше, и
// проверяется, что уезжает в buildSessionsPayload при всех четырёх сочетаниях.
// Показанные режим и запрос подставные, а `activeFilters` — настоящая, из
// session-groups.js: правило «спрошенное перебивает отобранное» проверяется
// здесь вместе с проводкой, а не вместо неё.
function regroupWith(configOnlyLive, toggles, shown = { mode: 'sessions', query: '' }, lastState = {},
  config = {}) {
  const source = SESSIONS_HTML.match(/\n {2}function regroup\(\) \{[\s\S]*?\n {2}\}\n/);
  assert.ok(source, 'regroup не найден в sessions.html — тест сторожит не то');
  // staleSettings — настоящая, из страницы: предикат isDimmed обязан гасить
  // ровно то, что гасит отрисовщик строки, а тот спрашивает её.
  const staleSource = SESSIONS_HTML.match(/\n {2}function staleSettings\(\) \{[\s\S]*?\n {2}\}\n/);
  assert.ok(staleSource, 'staleSettings не найден в sessions.html — тест сторожит не то');
  // dimmedAt — тоже из страницы: этот же предикат берёт набор для панели задач,
  // и копия в regroup разошлась бы с ним молча.
  const dimmedSource = SESSIONS_HTML.match(/\n {2}function dimmedAt\(nowSec\) \{[\s\S]*?\n {2}\}\n/);
  assert.ok(dimmedSource, 'dimmedAt не найден в sessions.html — тест сторожит не то');
  const snoozeSources = pageFunctions(
    'refreshSnoozeResolved(nowSec, sourceRows)', 'snoozeOptsFor(row)', 'groupBy()');
  let opts = null;
  const ctx = {
    phoneList: () => config.phone === true,
    phonePrefs: { group: 'status', title: true },
    ROLE: 'picker',
    window: {
      StaleItems,
      SessionSnooze,
      SessionGroups: {
        activeFilters: Groups.activeFilters,
        payloadSource: Groups.payloadSource,
        buildSessionsPayload: (state, sort, o) => {
          opts = o;
          // Ответ, который regroup подал на вход, — для сторожа ниже; сам
          // список здесь не строится, отсевы сверяются по opts.
          Object.defineProperty(opts, 'input', { value: state, enumerable: false });
          return { groups: [], sort };
        },
      },
      SessionWindows,
    },
    CONFIG: { onlyLive: configOnlyLive, windowHost: 'win-host', ...config },
    toggles,
    shownModeAndQuery: () => shown,
    lastSessions: [],
    lastState,
    rowsOf: () => [],
    snoozeState: SessionSnooze.normalizeSnoozeState(config.snoozeState || null),
    snoozeResolved: { snoozedIds: new Set(), rootOf: new Map(), untilOf: new Map(), wakeAtOf: new Map() },
    seen: {},
    localUnread: {},
    sortMode: 'recent',
    groups: [],
    order: { narrow: [], wide: [], types: config.typeOrder || [], statuses: config.statusOrder || [] },
    cards: config.cards === true,
    bellMode: 'noChildren',
    paintSort: () => {},
    paintToggles: () => {},
    render: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(`${staleSource[0]}\n${snoozeSources}\n${dimmedSource[0]}\n${source[0]}\nregroup();`, ctx, { filename: 'sessions.html' });
  assert.ok(opts, 'buildSessionsPayload не позван');
  return opts;
}

test('showAll снимает onlyLive, заданный конфигом', () => {
  assert.strictEqual(regroupWith(true, { showAll: true }).onlyLive, false);
});

test('без showAll решает конфиг', () => {
  assert.strictEqual(regroupWith(true, { showAll: false }).onlyLive, true);
  assert.strictEqual(regroupWith(false, { showAll: false }).onlyLive, false);
});

test('showAll при выключенном onlyLive ничего не ломает', () => {
  // Галка — отступление от настройки, а не второй фильтр: включённая поверх
  // уже выключенного onlyLive она обязана остаться без последствий.
  assert.strictEqual(regroupWith(false, { showAll: true }).onlyLive, false);
});

test('onlyWindow едет мимо showAll', () => {
  // Два фильтра независимы: showAll про живость, onlyWindow про окна. Один
  // общий `&&` на оба схлопнул бы их в один, и «показать все» заодно
  // отключало бы фильтр по окнам.
  const opts = regroupWith(true, { showAll: true, onlyWindow: true });
  assert.strictEqual(opts.onlyWindow, true);
});

// ── Спрошенное перебивает отобранное ───────────────────────────────────────
//
// Правило живёт в activeFilters, но доехать до buildSessionsPayload оно может
// только через regroup — и вот эту проводку здесь и сторожат. Отсев при поиске
// не сообщает о себе ничем: найденного просто нет в списке, и почему, не
// сказано ни словом.

test('непустой запрос снимает оба отсева', () => {
  const opts = regroupWith(true, { showAll: false, onlyWindow: true }, {
    mode: 'sessions', query: 'ccfzf',
  });
  assert.strictEqual(opts.onlyLive, false);
  assert.strictEqual(opts.onlyWindow, false);
});

test('префикс режима снимает отсевы и на пустом запросе', () => {
  // `/h` — просьба про историю, а история неживая и без окон по определению:
  // с обоими отсевами она пуста всегда, сколько бы её ни было, и подпись
  // «Nothing in history.» врала бы про причину.
  const opts = regroupWith(true, { showAll: false, onlyWindow: true }, {
    mode: 'history', query: '',
  });
  assert.strictEqual(opts.onlyLive, false);
  assert.strictEqual(opts.onlyWindow, false);
});

test('пустой запрос без префикса отсевы не трогает', () => {
  // Отступление временное и кончается вместе с запросом: сними оно отсевы
  // насовсем, галка и настройка перестали бы значить хоть что-нибудь.
  const opts = regroupWith(true, { showAll: false, onlyWindow: true }, {
    mode: 'sessions', query: '   ',
  });
  assert.strictEqual(opts.onlyLive, true);
  assert.strictEqual(opts.onlyWindow, true);
});

test('regroup подаёт CONFIG.searchDesktop: при запросе и searchDesktop: false уезжает hideDesktop: true', () => {
  // Галка списка показывает Desktop, но при поиске решает не она, а ключ
  // конфига. Без проводки ключ значил бы что-то только в тестах activeFilters.
  const opts = regroupWith(true, { showDesktop: true }, { mode: 'sessions', query: 'x' }, {},
    { searchDesktop: false });
  assert.strictEqual(opts.hideDesktop, true);
  // Без запроса решает галка списка, как и раньше.
  const plain = regroupWith(true, { showDesktop: true }, { mode: 'sessions', query: '' }, {},
    { searchDesktop: false });
  assert.strictEqual(plain.hideDesktop, false);
});

// ── hide dimmed: спрятана ⇔ погашена ───────────────────────────────────────
//
// Предикат isDimmed уезжает из regroup в buildSessionsPayload, и гасить он
// обязан ровно то, что гасит отрисовщик строки: те же staleSettings, тот же
// isStale, тот же довод свёрнутого окна. Разойдись они — пряталась бы яркая
// строка или оставалась бы тусклая.
const DIM_CONFIG = { stale: { enabled: true, sessionHours: 1, projectHours: 1 } };

test('hide dimmed: уехавший isDimmed гасит старую строку и не трогает свежую', () => {
  const now = Math.floor(Date.now() / 1000);
  const opts = regroupWith(true, { hideStale: true, dimStale: true }, undefined, {}, DIM_CONFIG);
  assert.strictEqual(opts.hideStale, true);
  assert.strictEqual(typeof opts.isDimmed, 'function', 'isDimmed не передан');
  assert.strictEqual(opts.isDimmed({ id: 'old', lastActivity: now - 7200 }), true);
  assert.strictEqual(opts.isDimmed({ id: 'new', lastActivity: now - 60 }), false);
});

test('hide dimmed при выключенной dim stale прятать нечего', () => {
  // Решение Стаса 22.11: прятать ⇔ гасить. Ничего не погашено — ничего и не
  // спрятано, сколько бы часов строке ни было.
  const now = Math.floor(Date.now() / 1000);
  const opts = regroupWith(true, { hideStale: true, dimStale: false }, undefined, {}, DIM_CONFIG);
  assert.strictEqual(opts.isDimmed({ id: 'old', lastActivity: now - 7200 }), false);
  assert.strictEqual(opts.isDimmed({ id: 'new', lastActivity: now - 60 }), false);
});

test('hide dimmed: свёрнутое окно этой машины прячет и свежую строку', () => {
  // Без исключений: свёрнутое гасится — значит, и прячется.
  const now = Math.floor(Date.now() / 1000);
  const opts = regroupWith(true, { hideStale: true, dimStale: true }, undefined, {}, DIM_CONFIG);
  const row = { id: 'min', lastActivity: now - 60,
    windows: [{ host: 'win-host', title: 'x', minimized: true }] };
  assert.strictEqual(SessionWindows.minimizedHere(row, null, 'win-host'), true,
    'строка теста не свёрнута — тест сторожит не то');
  assert.strictEqual(opts.isDimmed(row), true);
});

test('hide dimmed насквозь: regroup → buildSessionsPayload прячет старую и свёрнутую', () => {
  // Сквозная дорога, а не подставной предикат: ответ в форме агрегатора, строки
  // собирает настоящий buildSessionList, гасит настоящий isStale.
  const now = Math.floor(Date.now() / 1000);
  const win = (title, minimized) => ({ title, host: 'win-host', pid: 7, canFocus: true, lastSeen: now,
    minimized });
  const lastState = {
    ok: true,
    sessions: [
      { id: 'old', title: 'Старая', live: true, mtime: now - 7200 },
      { id: 'fresh', title: 'Свежая', live: true, mtime: now - 60, window: win('Свежая', false) },
      { id: 'min', title: 'Свёрнутая', live: true, mtime: now - 60, window: win('Свёрнутая', true) },
    ],
  };
  const opts = regroupWith(false, { hideStale: true, dimStale: true }, undefined, lastState, DIM_CONFIG);
  const out = Groups.buildSessionsPayload(opts.input, 'recent', opts);
  assert.deepStrictEqual(out.groups.flatMap(g => g.sessions.map(r => r.id)), ['fresh']);
  // Без dim stale ничего не погашено — ничего и не спрятано.
  const off = regroupWith(false, { hideStale: true, dimStale: false }, undefined, lastState, DIM_CONFIG);
  const all = Groups.buildSessionsPayload(off.input, 'recent', off);
  assert.deepStrictEqual(all.groups.flatMap(g => g.sessions.map(r => r.id)).sort(), ['fresh', 'min', 'old']);
});

test('hide dimmed снимается запросом', () => {
  const opts = regroupWith(true, { hideStale: true, dimStale: true }, { mode: 'sessions', query: 'x' }, {},
    DIM_CONFIG);
  assert.strictEqual(opts.hideStale, false);
});

// ── Панель задач: набор берёт галку, а не activeFilters ────────────────────
//
// activeFilters снимает hideStale при непустом запросе и префиксе — для
// списка. Набор для панели задач обязан взять саму галку: иначе каждая
// набранная буква возвращала бы все кнопки на панель.
function taskbarHideEnabledWith(config, toggles, os = 'windows') {
  const source = SESSIONS_HTML.match(/\n {2}function taskbarHideEnabled\(\) \{[\s\S]*?\n {2}\}\n/);
  assert.ok(source, 'taskbarHideEnabled не найден в sessions.html — тест сторожит не то');
  const staleSource = SESSIONS_HTML.match(/\n {2}function staleSettings\(\) \{[\s\S]*?\n {2}\}\n/);
  // Ни shownModeAndQuery, ни activeFilters в контексте нет: обратись функция
  // к запросу или режиму — вызов упал бы.
  const ctx = { CONFIG: { stale: { enabled: true }, ...config }, toggles, window: {}, PICKER_OS: os };
  vm.createContext(ctx);
  return vm.runInContext(`${staleSource[0]}\n${source[0]}\ntaskbarHideEnabled();`, ctx,
    { filename: 'sessions.html' });
}

test('запрос не меняет набор: включённость панели задач не смотрит на запрос и режим', () => {
  assert.strictEqual(taskbarHideEnabledWith({}, { hideDimmedWindows: true, dimStale: true }), true);
  // При запросе список свой отсев снимает, а набор — нет.
  const shown = regroupWith(true, { hideStale: true, hideDimmedWindows: true, dimStale: true },
    { mode: 'history', query: 'x' }, {}, DIM_CONFIG);
  assert.strictEqual(shown.hideStale, false, 'запрос не снял отсев списка — тест сторожит не то');
  const body = SESSIONS_HTML.match(/\n {2}function taskbarHideEnabled\(\) \{[\s\S]*?\n {2}\}\n/)[0];
  assert.doesNotMatch(body, /shownModeAndQuery|activeFilters|query|mode/);
});

test('панель задач: нужны hide dimmed windows и dim stale, hide dimmed не участвует', () => {
  // Галки независимы (решение Стаса 25.11, 1a): hide dimmed прячет строки,
  // hide dimmed windows — кнопки на панели задач.
  const on = { hideDimmedWindows: true, dimStale: true };
  assert.strictEqual(taskbarHideEnabledWith({}, { ...on, hideStale: false }), true,
    'кнопки прячутся только вместе с hide dimmed — галки не независимы');
  assert.strictEqual(taskbarHideEnabledWith({}, { ...on, hideStale: true }), true);
  assert.strictEqual(taskbarHideEnabledWith({}, { ...on, hideDimmedWindows: false, hideStale: true }), false,
    'hide dimmed снова прячет кнопки на панели задач');
  // Ничего не погашено — нечего и прятать.
  assert.strictEqual(taskbarHideEnabledWith({}, { ...on, dimStale: false }), false);
  // Опция config.yaml больше не выключатель: решает галка.
  assert.strictEqual(taskbarHideEnabledWith({ hideDimmedFromTaskbar: true }, { ...on, hideDimmedWindows: false }),
    false, 'hideDimmedFromTaskbar из config.yaml всё ещё прячет кнопки мимо галки');
  // Не на Windows галка не нарисована, и включённая миграцией действовать
  // молча не вправе.
  for (const os of ['macos', 'linux']) {
    assert.strictEqual(taskbarHideEnabledWith({}, on, os), false, `на ${os} невидимая галка прячет кнопки`);
  }
  assert.strictEqual(taskbarHideEnabledWith({ hideDimmedFromTaskbar: false }, on), true,
    'hideDimmedFromTaskbar из config.yaml всё ещё нужна галке');
});

test('hide dimmed windows — не фильтр и стоит в статуслайне сразу за hide dimmed', () => {
  // Состав списка галка не меняет: попади она в FILTER_KEYS, щелчок звал бы
  // regroup впустую, а activeFilters снимал бы её при поиске — и кнопки
  // мигали бы от набранных букв.
  const checks = checksFromPicker();
  const at = checks.findIndex(c => c.key === 'hideDimmedWindows');
  assert.ok(at > 0, 'галки hide dimmed windows нет в TOGGLE_CHECKS');
  assert.strictEqual(checks[at].label, 'hide dimmed windows');
  assert.notStrictEqual(checks[at].side, 'filter', 'hide dimmed windows стала фильтром');
  assert.strictEqual(checks[at - 1].key, 'hideStale', 'hide dimmed windows стоит не рядом с hide dimmed');
});

test('hide dimmed windows рисуется в статуслайне только на Windows', () => {
  // Панель задач и прячущая её служба windows11-manager есть только там: на
  // маке галка была бы мёртвым чекбоксом.
  const ui = {
    hideStale: { list: false, statusline: true },
    hideDimmedWindows: { list: false, statusline: true },
  };
  assert.deepStrictEqual([...renderChecksWith(ui, 'windows').toggleInputs.keys()],
    ['hideStale', 'hideDimmedWindows']);
  for (const os of ['macos', 'linux']) {
    assert.deepStrictEqual([...renderChecksWith(ui, os).toggleInputs.keys()], ['hideStale'],
      `на ${os} галка hide dimmed windows нарисована`);
  }
});

test('hide dimmed windows стоит вплотную к hide dimmed, отбивка — перед dim stale', () => {
  // Своя группа у галки — ради обработчика, а не ради вида: отбивка между
  // hide dimmed и hide dimmed windows развела бы две галки об одном.
  const { statusChecks } = renderChecksWith({
    hideStale: { list: false, statusline: true },
    hideDimmedWindows: { list: false, statusline: true },
    dimStale: { list: true, statusline: true },
  });
  const labels = statusChecks.innerHTML.match(/<label class="[^"]*"><input[^>]*data-toggle="[^"]+"/g);
  const gapOf = key => / gap"/.test(labels.find(l => l.includes(`data-toggle="${key}"`)));
  assert.strictEqual(gapOf('hideDimmedWindows'), false, 'отбивка между hide dimmed и hide dimmed windows');
  assert.strictEqual(gapOf('dimStale'), true, 'нет отбивки перед dim stale');
});

test('умолчание hide dimmed windows одинаково в обоих окнах', () => {
  // Выключена (прячет кнопки только по явной просьбе: окно без кнопки ищут
  // через Alt+Tab), но вынесена в статуслайн — ради быстрого щелчка и
  // заводилась (решение Стаса 25.11, 3a).
  const picker = SESSIONS_HTML.match(/\n {2}let uiToggles = \{[\s\S]*?\n {2}\};\n/);
  const settings = SETTINGS_HTML.match(/\n {2}const UI_DEFAULTS = \{[\s\S]*?\n {2}\};\n/);
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(
    `${picker[0]}\n${settings[0]}\nvar a = uiToggles.hideDimmedWindows;\nvar b = UI_DEFAULTS.toggles.hideDimmedWindows;`,
    ctx, { filename: 'two-windows.js' });
  assert.deepStrictEqual({ ...ctx.a }, { list: false, statusline: true }, 'умолчание в пикере не то');
  assert.deepStrictEqual({ ...ctx.b }, { list: false, statusline: true }, 'умолчание в настройках не то');
});

// ── Миграция hideDimmedFromTaskbar → галка hide dimmed windows ────────────
//
// Опция ушла из config.yaml, но у включивших её кнопки обязаны прятаться и
// после обновления. Поэтому `hideDimmedFromTaskbar: true` становится
// умолчанием оси list — тем же приёмом, каким `stale.enabled` даёт умолчание
// `dim stale`: умолчание действует, пока ключа галки в ui.json нет, и первое
// же сохранение пикера записывает его туда насовсем.
function pickerUiWith(config, savedUi) {
  const togglesSource = SESSIONS_HTML.match(/\n {2}let uiToggles = \{[\s\S]*?\n {2}\};\n/);
  const defaultsSource = SESSIONS_HTML.match(/\n {2}function toggleDefaults\(\) \{[\s\S]*?\n {2}\}\n/);
  assert.ok(defaultsSource, 'toggleDefaults не найден в sessions.html — тест сторожит не то');
  const ctx = { CONFIG: { stale: { enabled: true }, ...config } };
  vm.createContext(ctx);
  const defaults = vm.runInContext(`${togglesSource[0]}\n${defaultsSource[0]}\ntoggleDefaults();`, ctx,
    { filename: 'sessions.html' });
  return require('../frontend-src/ui-state').normalizeUiState(savedUi, { sort: 'recent', toggles: defaults });
}

test('миграция: hideDimmedFromTaskbar: true включает галку, пока её нет в ui.json', () => {
  assert.strictEqual(pickerUiWith({ hideDimmedFromTaskbar: true }, {}).toggles.hideDimmedWindows.list, true,
    'включённая опция после обновления перестала прятать кнопки');
  assert.strictEqual(pickerUiWith({}, {}).toggles.hideDimmedWindows.list, false);
  assert.strictEqual(pickerUiWith({ hideDimmedFromTaskbar: false }, {}).toggles.hideDimmedWindows.list, false);
  // Ось statusline опция не трогает: ею распоряжается только человек.
  assert.strictEqual(pickerUiWith({ hideDimmedFromTaskbar: true }, {}).toggles.hideDimmedWindows.statusline, true);
});

test('миграция: ключ галки в ui.json сильнее опции', () => {
  // Снятая человеком галка не должна включаться обратно на каждом запуске
  // оттого, что в config.yaml осталась старая опция.
  const saved = { toggles: { hideDimmedWindows: { list: false, statusline: true } } };
  assert.strictEqual(pickerUiWith({ hideDimmedFromTaskbar: true }, saved).toggles.hideDimmedWindows.list, false);
  const on = { toggles: { hideDimmedWindows: { list: true, statusline: false } } };
  assert.strictEqual(pickerUiWith({}, on).toggles.hideDimmedWindows.list, true);
});

test('миграция повторена в окне настроек', () => {
  // Иначе окно показало бы галку снятой, а первое же сохранение вкладки UI
  // записало бы в ui.json false — и кнопки вернулись бы на панель.
  assert.match(SETTINGS_HTML,
    /UI_DEFAULTS\.toggles\.hideDimmedWindows\.list = config\?\.hideDimmedFromTaskbar === true;/,
    'окно настроек не выводит умолчание галки из hideDimmedFromTaskbar');
});

// hide dimmed прячет и проекты, но только в секциях: projectRows читают хоткеи
// проектов, `/p` и справочник клавиш, и спрятанный с глаз проект там обязан
// остаться — его хоткей и `/p <проект>` продолжают работать.
function sectionsForWith(projectRows, toggles, mode = 'sessions', query = '') {
  const source = pageFunctions('staleSettings()', 'sectionsFor(mode, query)', 'layoutName()');
  let projects = null;
  const ctx = {
    phoneList: () => false,
    window: {
      StaleItems,
      SessionGroups: { activeFilters: Groups.activeFilters },
      PickerSections: { buildSections: (o) => { projects = o.projects; return []; } },
    },
    CONFIG: DIM_CONFIG,
    toggles,
    tree: false,
    childRows: 'full',
    fullscreen: false,
    groups: [],
    projectRows,
    snapshotItemsFor: () => [],
    trackerIsHere: () => false,
    snapshotsUnavailableHere: () => null,
    waitingNow: () => 0,
    sublistCollapsed: {},
    openTails: new Set(),
    collapsed: { narrow: {}, wide: {} },
    order: { narrow: [], wide: [] },
    hidden: { narrow: {}, wide: {} },
  };
  vm.createContext(ctx);
  vm.runInContext(`${source}\nsectionsFor(${JSON.stringify(mode)}, ${JSON.stringify(query)});`, ctx,
    { filename: 'sessions.html' });
  assert.ok(projects, 'buildSections не позван');
  return projects;
}

test('hide dimmed прячет погашенный проект только в секциях', () => {
  const now = Math.floor(Date.now() / 1000);
  const rows = [
    { path: '/p/old', name: 'old', lastActivity: now - 7200 },
    { path: '/p/new', name: 'new', lastActivity: now - 60 },
  ];
  const shown = sectionsForWith(rows, { hideStale: true, dimStale: true });
  assert.deepStrictEqual(Array.from(shown, r => r.name), ['new']);
  // Глобальный список не тронут: хоткеи и `/p` читают его.
  assert.strictEqual(rows.length, 2);
  // Без hide dimmed, при выключенной dim stale и при запросе — все на месте.
  assert.strictEqual(sectionsForWith(rows, { hideStale: false, dimStale: true }).length, 2);
  assert.strictEqual(sectionsForWith(rows, { hideStale: true, dimStale: false }).length, 2);
  assert.strictEqual(sectionsForWith(rows, { hideStale: true, dimStale: true }, 'sessions', 'old').length, 2);
  assert.strictEqual(sectionsForWith(rows, { hideStale: true, dimStale: true }, 'projects', '').length, 2);
});

test('правка запроса пересчитывает состав списка, а не только рисунок', () => {
  // От запроса зависит не только рисунок, но и то, что вообще попадает в
  // список. С одним только render отмена отсевов срабатывала бы к следующему
  // ответу агрегатора — а на скрытом окне тот приходит через минуты, и
  // неизменившееся состояние отсекается по отпечатку. Текстовый сторож:
  // поведением это не поймать, список на видимом окне догонит сам через
  // секунду, и ошибка видна лишь на скрытом.
  const source = SESSIONS_HTML.match(/\n {2}function onSearchInput\(\) \{[\s\S]*?\n {2}\}\n/);
  assert.ok(source, 'onSearchInput не найден в sessions.html — тест сторожит не то');
  assert.match(source[0], /\bregroup\(\)/);
  assert.ok(
    !/\brender\(\)/.test(source[0]),
    'onSearchInput зовёт render напрямую — regroup сделает это сам, а два вызова рисуют список дважды',
  );
});

// ── Выбор виден поверх наведения ───────────────────────────────────────────
//
// `.row:hover` и `.row.active` красят один и тот же фон, и специфичность у них
// равная: класс с псевдоклассом против двух классов. Спор решает порядок в
// таблице стилей — и только он. Переставленные местами, они гасили бы выбор
// под курсором мыши: строка, которую откроет Enter, переставала бы отличаться
// от соседних ровно тогда, когда человек ведёт по ней мышью. Ни один тест
// разметки этого не увидит — классы на строке те же самые, разница только в
// том, какой из двух фонов победил.
test('подсветка наведения объявлена до подсветки выбора', () => {
  const hover = SESSIONS_HTML.indexOf('.row:hover {');
  const active = SESSIONS_HTML.indexOf('.row.active {');
  assert.notStrictEqual(hover, -1, '.row:hover пропал из sessions.html — тест сторожит не то');
  assert.notStrictEqual(active, -1, '.row.active пропал из sessions.html — тест сторожит не то');
  assert.ok(hover < active, 'при равной специфичности порядок решает всё: выбор должен быть ниже');
});

// Меню `^K` лежит поверх того же списка — свои два фона выдали бы его за
// другое окно. Поэтому сверяются не только порядок правил, но и цвета:
// разойдясь, они разойдутся молча, пикер на такое не падает.
test('строка меню красится тем же, чем строка списка', () => {
  // Цвет теперь называется токеном, а не литералом (`frontend-src/theme.css`),
  // и сверять надо именно имя токена: разойдись они, меню поехало бы своим
  // фоном ровно так же молча, как и прежде.
  const menuHover = SESSIONS_HTML.match(/\.action-row:hover \{ background: (var\(--[a-z-]+\)); \}/);
  const menuActive = SESSIONS_HTML.match(/\.action-row\.active \{ background: (var\(--[a-z-]+\)); \}/);
  const rowHover = SESSIONS_HTML.match(/\.row:hover \{ background: (var\(--[a-z-]+\)); \}/);
  const rowActive = SESSIONS_HTML.match(/\.row\.active \{ background: (var\(--[a-z-]+\)); \}/);
  assert.ok(menuHover, '.action-row:hover пропал — у меню снова нет подсветки под мышью');
  assert.ok(menuActive && rowHover && rowActive, 'правила фона переписаны — тест сторожит не то');
  assert.strictEqual(menuHover[1], rowHover[1], 'наведение в меню и в списке — один цвет');
  assert.strictEqual(menuActive[1], rowActive[1], 'выбор в меню и в списке — один цвет');
  assert.ok(
    menuHover.index < menuActive.index,
    'выбор должен стоять ниже наведения: специфичность равная, решает порядок',
  );
});

// Слот значка обязан быть у каждой строки меню, включая глифовые: строка без
// слота съезжает влево, и подписи в меню перестают стоять в одну линию.
test('строка меню начинается со слота значка', () => {
  const row = SESSIONS_HTML.match(/<div class="action-row\$\{[\s\S]*?<\/div>`/);
  assert.ok(row, 'шаблон строки меню не найден — тест сторожит не то');
  const icon = row[0].indexOf('${actionIconHtml(action)}');
  const label = row[0].indexOf('<span class="action-label"');
  assert.notStrictEqual(icon, -1, 'у строки меню нет слота значка');
  assert.ok(icon < label, 'слот значка идёт перед подписью');
});

// Выбор «картинка или глиф» принадлежит модулю: собранный по месту, он
// разошёлся бы с таблицей глифов молча.
test('слот значка собирается через ActionIcons', () => {
  assert.match(
    SESSIONS_HTML,
    /window\.ActionIcons\.actionIcon\(action, actionIcons, resolvedTheme\(\)\)/,
    'значок должен выбирать модуль, а не разметка по месту',
  );
  assert.match(SESSIONS_HTML, /class="action-icon/, 'слот рисуется классом action-icon');
});

test('стиль слота задаёт одну ширину всем строкам меню', () => {
  assert.match(
    SESSIONS_HTML,
    /\.action-icon \{[^}]*flex: 0 0 16px/,
    'без фиксированной ширины подписи разъедутся на строке без иконки',
  );
});

// Иконки спрашиваются один раз при старте и ещё раз на config-changed — не
// при первом ^K: меню обязано открываться уже с картинками, а не дорисовывать
// их на глазах. Поймать это тестом поведения нельзя (страница целиком тут не
// живёт), поэтому сторожится форма: вызов есть в обоих местах.
//
// Сравнивать позиции вызовов с одним индексом `listen('config-changed'` уже
// нельзя: вызов внутри start() нарочно стоит после регистрации всех
// подписок, включая config-changed (см. комментарий у вызова в
// sessions.html) — раньше список ждал бы поход за иконками, которые нужны
// только к первому ^K. Поэтому здесь вырезается сам блок слушателя
// config-changed, и вызовы ищутся отдельно внутри него и отдельно снаружи —
// в любом месте start(), а не в жёстко заданной позиции.
test('иконки спрашиваются при старте и после смены конфига', () => {
  const startMatch = SESSIONS_HTML.match(/\n {2}async function start\(\) \{[\s\S]*?\n {2}\}\n/);
  assert.ok(startMatch, 'тест сторожит не то');
  const startBody = startMatch[0];
  const configChangedMatch = startBody.match(
    /await listen\('config-changed', async \(event\) => \{[\s\S]*?\n {4}\}\);\n/,
  );
  assert.ok(configChangedMatch, 'тест сторожит не то');
  const blockStart = configChangedMatch.index;
  const blockEnd = blockStart + configChangedMatch[0].length;
  const calls = [...startBody.matchAll(/await loadActionIcons\(\)/g)].map(m => m.index);
  const outsideCalls = calls.filter(i => i < blockStart || i >= blockEnd);
  assert.ok(outsideCalls.length > 0, 'иконки не запрашиваются при старте');
  assert.ok(
    calls.some(i => i >= blockStart && i < blockEnd),
    'после смены конфига иконки остались бы от прежних приложений',
  );

  // Порядок внутри start() — не только наличие: вызов вне config-changed
  // обязан стоять после первого опроса и после ветки гонки первого показа, а
  // не перед ними (правки этого файла и 31ddb46 — ровно про эту перестановку,
  // и откат любой из них здесь должен покраснеть).
  const outsideCall = Math.max(...outsideCalls);
  const pollNowIndex = startBody.indexOf("applyState(await invoke('poll_now'))");
  assert.notStrictEqual(pollNowIndex, -1, 'тест сторожит не то');
  assert.ok(
    pollNowIndex < outsideCall,
    'список сессий не должен ждать иконок',
  );
  const alreadyVisibleIndex = startBody.indexOf('getCurrentWindow().isVisible()');
  assert.notStrictEqual(alreadyVisibleIndex, -1, 'тест сторожит не то');
  assert.ok(
    alreadyVisibleIndex < outsideCall,
    'поле поиска при гонке первого показа тоже не должно ждать иконок',
  );
});

// ── Правая кнопка открывает то же меню, что и `^K` ─────────────────────────
//
// Обработчик вычитывается из страницы и выполняется в vm — как choose выше.
// Проверять его иначе некому: в браузере тестов нет, а сломать здесь можно
// молча. Забытый preventDefault не гасит меню WebView2 — оно встаёт поверх
// нашего; забытый paint оставляет подсветку на прежней строке, и меню
// открывается для сессии, по которой не щёлкали.
function contextMenuOn(target, menuOpen) {
  const source = SESSIONS_HTML.match(
    /\n {2}list\.addEventListener\('contextmenu',[\s\S]*?\n {2}\}\);\n/,
  );
  assert.ok(source, 'обработчик contextmenu не найден в sessions.html — тест сторожит не то');
  const calls = [];
  const ctx = {
    phoneList: () => false,
    menuOpen,
    active: 0,
    paint: () => calls.push('paint'),
    openMenu: () => calls.push('openMenu'),
    list: { addEventListener: (name, fn) => { ctx.handler = fn; } },
  };
  vm.createContext(ctx);
  vm.runInContext(source[0], ctx, { filename: 'sessions.html' });
  ctx.handler({
    preventDefault: () => calls.push('preventDefault'),
    target: { closest: sel => (sel === '.row' ? target : null) },
  });
  return { calls, active: ctx.active };
}

test('правый клик по строке переносит выбор и открывает меню', () => {
  const { calls, active } = contextMenuOn({ dataset: { index: '3' } }, false);
  assert.strictEqual(active, 3, 'меню читает rows[active] — выбор обязан переехать на строку под курсором');
  assert.deepStrictEqual(calls, ['preventDefault', 'paint', 'openMenu']);
});

test('правый клик мимо строки гасит только родное меню', () => {
  const { calls } = contextMenuOn(null, false);
  assert.deepStrictEqual(calls, ['preventDefault']);
});

test('при открытом меню правый клик ничего не открывает заново', () => {
  const { calls } = contextMenuOn({ dataset: { index: '3' } }, true);
  assert.deepStrictEqual(calls, ['preventDefault']);
});

/**
 * Пропустить строки общего списка настоящим путём: buildSessionsPayload →
 * filterSessions → renderSessions.
 *
 * Сестра renderProjectRows и renderSnapshotRows: те гоняют свои режимы, а
 * этот — общий список сессий. Понадобился он ради строк, которые сессиями не
 * являются: у зелийной нет ни pid, ни записи агента, ни каталога, и молчаливо
 * опустевшая колонка видна только здесь, где строку рисуют настоящей
 * renderSessions из sessions.html, а не вызовом отрисовщика по одному.
 */
function renderSessionRows(state, query, toggles, stale, treeMode, extra = {}) {
  // markToggleId вычитывается из той же страницы, а не подставляется заглушкой:
  // от неё зависит класс `markable`, то есть обещание про Shift+клик, и копия
  // разошлась бы с настоящим правилом молча.
  const source = pageFunctions(
    'markToggleId(row)', 'rowKey(session)', 'snoozeOptsFor(row)', 'snoozeBadgeHtml(session, nowSec)',
    'autoExtendUntilOf(session, nowSec)', 'autoExtendBadgeHtml(session, nowSec)',
    'nameTagsHtml(session, depth)', "sessionNameHtml(session, depth, tail = '', title = '', mark = '', showId = toggles.showId)",
    'sessionItem(session, nowSec)', 'sizeAgeHtml(session, nowSec, shown = toggles)', 'subheadItem(row)',
    'sublistGroupItem(row)', 'subagentItems(session, index, depth, nowSec)', 'dimmedAt(nowSec)',
    'sectionItem(section)', 'itemsOfSection(section, nowSec)', 'staleSettings()',
    'sectionsFor(mode, query)', 'layoutName()', 'childDotsHtml(children)', 'childStripItem(row, nowSec)',
    'isCard(session)', 'cardPart(session)', 'cardHtml(session, index, nowSec, depth, compact, markable, stale)',
    'rowLetters(session, nowSec)', 'lettersFor(id, nowSec)', 'rowSteps(session, place)',
    'rowStepLine(session, compact)');
  const staleConfig = stale || { enabled: false, sessionHours: 2, projectHours: 24, opacity: 0.5 };
  // Та же подстановка умолчания, что и в renderProjectRows: тест, назвавший
  // только stale.enabled, не должен молча получить погашенную галку.
  const toggleState = toggles || { showPaths: true };
  if (toggleState.dimStale === undefined) toggleState.dimStale = staleConfig.enabled;
  const ctx = {
    phoneList: () => false,
    // Переписка: без названных пар окна переписки «нет», как на маке.
    chatHere: () => Boolean(extra.letters),
    letterPairs: extra.letters || [],
    letterKeep: () => 3600,
    // Ровно то, чем itemsOfSection пользуется снаружи себя.
    window: {
      SessionActions: { availableActions },
      PickerSections,
      StaleItems,
      SessionWindows,
      SessionTree,
      SessionSnooze,
      SessionAutoExtend,
      StatusGroups: require('../frontend-src/status-groups'),
      SessionLetters: require('../frontend-src/session-letters'),
      SessionSteps: require('../frontend-src/session-steps'),
      // sectionsFor спрашивает activeFilters, прятать ли погашенные проекты.
      SessionGroups: Groups,
    },
    snoozeResolved: extra.snoozeResolved || { snoozedIds: new Set(), rootOf: new Map(), untilOf: new Map(), wakeAtOf: new Map() },
    autoExtendState: extra.autoExtendState || SessionAutoExtend.normalizeAutoExtendState(null),
    sublistCollapsed: extra.sublistCollapsed || {},
    CONFIG: {
      stale: staleConfig,
      vendorMark: extra.vendorMark,
      taskStatusList: extra.taskStatusList,
      autopilotMark: extra.autopilotMark,
      autopilotMarkFor: extra.autopilotMarkFor,
      stepStrip: extra.stepStrip || 'bottom',
      prompts: extra.prompts,
    },
    // Им выбирается заливка значка вендора.
    resolvedTheme: () => extra.theme || 'dark',
    // Режим иерархии. Секции в нём собирает настоящая sectionsFor — перестановка
    // живёт там, и копия в тесте сторожила бы не её. Без режима — прежний
    // прямой buildSections, на котором стоят остальные тесты.
    tree: Boolean(treeMode),
    childRows: extra.childRows || 'full',
    expandedChildren: extra.expandedChildren || new Set(),
    openTails: new Set(),
    cards: Boolean(extra.cards),
    sessionName: Glyph.sessionName,
    fullscreen: Boolean(extra.fullscreen),
    // Режим звонка WezTerm страницы: им sessionItem красит кружки детей.
    bellMode: extra.bellMode ?? null,
    projectRows: [],
    snapshotItemsFor: () => [],
    trackerIsHere: () => false,
    snapshotsUnavailableHere: () => ({ count: 'no data', note: 'No data.' }),
    waitingNow: () => 0,
    collapsed: { narrow: { past: false, ...(extra.collapsed || {}) }, wide: {} },
    order: { narrow: [], wide: [] },
    hidden: { narrow: {}, wide: {} },
    // Своя машина — только когда тест её назвал: остальные тесты стоят на
    // прежнем «машина не названа», и отказ от неё их не касается.
    // `payload` — прочие доводы сборки групп (groupBy): тест,
    // не назвавший их, получает прежнее умолчание.
    groups: buildSessionsPayload(state, 'recent',
      extra.configHost || extra.payload
        ? Object.assign(extra.configHost ? { configHost: extra.configHost } : {}, extra.payload || {})
        : undefined).groups,
    rows: [],
    items: [],
    toggles: toggleState,
    escapeHtml: Glyph.escapeHtml,
    shortPath: Glyph.shortPath,
    projectLine: Glyph.projectLine,
    titleAttr: Glyph.titleAttr,
    statusDotHtml: Glyph.statusDotHtml,
    prBadgeHtml: Glyph.prBadgeHtml,
    docsBadgeHtml: Glyph.docsBadgeHtml,
    commentHtml: Glyph.commentHtml,
    shellHtml: Glyph.shellHtml,
    windowNameHtml: Glyph.windowNameHtml,
    windowIconHtml: Glyph.windowIconHtml,
    windowIcons: extra.windowIcons || new Map(),
    zellijNameHtml: Glyph.zellijNameHtml,
    headNameHtml: Glyph.headNameHtml,
    taskNameHtml: Glyph.taskNameHtml,
    taskTitleHtml: Glyph.taskTitleHtml,
    autopilotNameHtml: Glyph.autopilotNameHtml,
    telegramNameHtml: Glyph.telegramNameHtml,
    disconnectedNameHtml: Glyph.disconnectedNameHtml,
    worktreeNameHtml: Glyph.worktreeNameHtml,
    deployNameHtml: Glyph.deployNameHtml,
    taskStatusHtml: Glyph.taskStatusHtml,
    taskStatusBarHtml: Glyph.taskStatusBarHtml,
    modelNameHtml: Glyph.modelNameHtml,
    vendorNameHtml: Glyph.vendorNameHtml,
    windowHtml: Glyph.windowHtml,
    windowHostHtml: Glyph.windowHostHtml,
    stateHtml: Glyph.stateHtml,
    sessionIdHtml: Glyph.sessionIdHtml,
    hotkeyHtml: Glyph.hotkeyHtml,
    usageHtml: Glyph.usageHtml,
    costHtml: Glyph.costHtml,
    todoHtml: Glyph.todoHtml,
    promptsHtml: Glyph.promptsHtml,
    ageHtml: Glyph.ageHtml,
    visibleSubagents: Glyph.visibleSubagents,
    subagentRowHtml: Glyph.subagentRowHtml,
    subagentMoreHtml: Glyph.subagentMoreHtml,
    query: query || '',
    nowSec: NOW,
  };
  // Находка поиска: поле вешает TranscriptSearch.rows поверх строки сборщика.
  if (extra.found) {
    ctx.window.TranscriptSearch = require('../frontend-src/transcript-search.js');
    for (const group of ctx.groups) for (const row of group.sessions) row.found = extra.found;
  }
  vm.createContext(ctx);
  const sections = treeMode || extra.childRows
    ? 'sectionsFor(\'sessions\', query)'
    : "window.PickerSections.buildSections({ groups, mode: 'sessions', query, layout: 'narrow', collapsed: { past: false } })";
  const items = vm.runInContext(`${source}
    ${sections}
      .flatMap(function (section) { return itemsOfSection(section, nowSec); });`,
  ctx, { filename: 'sessions.html' });
  return { items: Array.from(items), rows: ctx.rows };
}

// Shift+клик один, а отметки две. Развилку решает markToggleId, и она же
// решает, зажечь ли строке класс `markable` — то есть пообещать подсказкой то,
// что клик и сделает.
test('Shift выбирает отметку по состоянию строки', () => {
  const src = SESSIONS_HTML.match(/\n {2}function markToggleId\(row\) \{[\s\S]*?\n {2}\}\n/);
  assert.ok(src, 'markToggleId не найден в sessions.html — тест сторожит не то');
  const ctx = { window: { SessionActions: { availableActions } } };
  vm.createContext(ctx);
  vm.runInContext(`${src[0]}\nvar pick = markToggleId;`, ctx, { filename: 'sessions.html' });

  assert.strictEqual(ctx.pick({ id: 'a', agentUpdated: 5, agentSeen: true }), 'unread');
  assert.strictEqual(ctx.pick({ id: 'a', agentUpdated: 5, agentSeen: false }), 'seen');
  // Сессия без записи агента: отматывать нечего и отмечать нечего, а промах по
  // Shift не должен превращаться в открытие сессии. Время транскрипта её
  // записью агента не делает — у lastActivity на него есть откат.
  assert.strictEqual(ctx.pick({ id: 'a', agentUpdated: 0, agentSeen: false }), null);
  assert.strictEqual(ctx.pick({ id: 'a', agentUpdated: 0, lastActivity: 5, agentSeen: false }), null);
});

test('строка зелийной сессии доезжает до отрисовки и не пустует', () => {
  // Строки проектов живут в своём режиме, а эта идёт в общий список сессий —
  // дорогой, которой строка-не-сессия ещё не ходила. Здесь и видно, если
  // отрисовщик спросит поле, которого у неё нет.
  const state = { ok: true, sessions: [], zellij: [{ name: 'home', created: 1785591360, agents: 0 }] };
  const payload = buildSessionsPayload(state, 'recent');
  const group = payload.groups.find(g => g.label === 'Zellij');
  assert.ok(group, payload.groups.map(g => g.label));

  const { items } = renderSessionRows(state);
  const html = items.map(i => i.html).join('\n');
  assert.ok(html.includes('Zellij'), html);
  assert.ok(html.includes('home'), html);
  assert.ok(!html.includes('undefined'), html);
  // Ключ строки — с префиксом: он же уходит в picker-list-sync, и столкнись
  // он с uuid сессии, список перерисовывался бы целиком.
  assert.ok(items.some(i => i.key === 's:zellij:home'), items.map(i => i.key));
});

// Пример из спеки: имя сессии не называет каталог, и строка показывает
// basename — короче полного пути из подсказки, но не пусто.
test('сессия mac-wezterm показывает каталог ccfzf-picker, а подсказка остаётся полным путём', () => {
  const { items } = renderSessionRows({
    ok: true,
    sessions: [aggregatorSession({ title: 'mac-wezterm', cwd: '/home/user/ccfzf-picker' })],
  });
  const session = items.find(i => i.key.startsWith('s:'));
  assert.ok(session.html.includes('<div class="cwd">ccfzf-picker</div>'), session.html);
  // Подсказка не поменялась: тот же titleAttr, что и раньше, полный путь
  // через shortPath.
  assert.ok(session.html.includes('~/ccfzf-picker'), session.html);
});

// id переехал из правой группы колонок в строку имени: прижат вправо и
// приглушён — не спорит с именем, но даёт глазу зацепку для поиска (по началу
// id пикер искать умеет). Проверяется на настоящей разметке: разметку строки и
// sessionIdHtml связывает только вызов из шаблона, и разойтись они могут
// молча — id просто вернулся бы в правую группу, никого не сломав на вид.
test('id сессии стоит в строке имени, а не в правой группе колонок', () => {
  const { items } = renderSessionRows(
    { ok: true, sessions: [aggregatorSession({ title: 'esm-migration' })] },
    '',
    { showPaths: true, showId: true },
  );
  const session = items.find(i => i.key.startsWith('s:'));
  const name = session.html.match(/<div class="name">[\s\S]*?<\/div>/);
  assert.ok(name, session.html);
  assert.ok(name[0].includes('<span class="sid">'), name[0]);
  // Имя обёрнуто своим элементом: без него многоточие обрезки повисло бы на
  // безымянном flex-элементе, а прижать id вправо было бы нечем.
  assert.ok(name[0].includes('<span class="label">'), name[0]);
  const meta = session.html.match(/<div class="meta">[\s\S]*$/);
  assert.ok(!meta[0].includes('class="sid"'), meta[0]);
});

// Двe строчки стилей, без которых перенос выглядит сделанным наполовину, а
// сломать их можно молча — разметка и тесты выше останутся зелёными.
// `margin-left: auto` и есть «прижат вправо»: без него id встал бы вплотную к
// подписям. Растяжение текста — то, от чего правый край один на все строки:
// ширина по содержимому у каждой строки своя, и id стоял бы лесенкой.
// Замерено в обоих движках (Chromium и WebKit — на втором пикер живёт на маке):
// длинное имя обрезается многоточием, id остаётся на месте.
test('id прижат вправо, и правый край у всех строк общий', () => {
  const style = SESSIONS_HTML.match(/<style>[\s\S]*?<\/style>/)[0];
  assert.match(style, /\.name \.sid \{[^}]*margin-left: auto/,
    'id перестал прижиматься вправо — встанет вплотную к подписям');
  assert.match(style, /\.row\.session \.text[^{]*\{[^}]*flex: 1 1 auto/,
    'текст строки перестал растягиваться — id встанет лесенкой, по ширине содержимого');
});

// Табличная раскладка правой группы у проектов держится на трёх местах, и
// каждое ломается молча: без общей ширины левый край счёта задач стоит
// лесенкой, без снятого `min-width` колонка шире посчитанной, без вызова из
// render() переменные не ставит никто и ширины схлопываются в ноль.
test('колонки строки проекта одной ширины на все строки', () => {
  const style = SESSIONS_HTML.match(/<style>[\s\S]*?<\/style>/)[0];
  for (const column of ['todo', 'count', 'age']) {
    assert.match(style, new RegExp(`#list \\.row\\.project \\.${column}[^{]*\\{[^}]*width: calc\\(var\\(--pcol-${column}`),
      `колонка ${column} перестала брать общую ширину — левые края разъедутся`);
  }
  // Пол базовых правил снят у обеих числовых колонок: 48px и 34px держали бы
  // ширину шире посчитанной, и счёт задач снова встал бы лесенкой.
  assert.match(style, /#list \.row\.project \.count \{[^}]*min-width: 0/);
  assert.match(style, /#list \.row\.project \.age \{[^}]*min-width: 0/);
  // Счёт задач выровнен влево: вопрос был именно про его левый край.
  assert.match(style, /#list \.row\.project \.todo \{[^}]*text-align: left/);
  // Вызов — в теле render(): объявление функции по всему файлу совпало бы и так.
  assert.ok(pageFunctions('render()').includes('paintProjectColumns(sections, nowSec)'),
    'render() перестал считать ширины — переменные --pcol-* некому ставить');
  // Отступ звезды — правилом, а не пробелом в разметке: строка имени у проекта
  // стала flex, и пробел между flex-элементами схлопывается. Поймано глазами
  // на снимке — «★windows11-manager» слитно.
  assert.match(style, /\.row\.project \.name \.mark \{[^}]*margin-right/,
    'звезда снова слипнется с именем — пробел между flex-элементами схлопывается');
});

test('выключенная галка id не оставляет в строке имени ничего', () => {
  const { items } = renderSessionRows(
    { ok: true, sessions: [aggregatorSession({ title: 'esm-migration' })] },
    '',
    { showPaths: true, showId: false },
  );
  const session = items.find(i => i.key.startsWith('s:'));
  assert.ok(!session.html.includes('class="sid"'), session.html);
});

// Имён у сессии два, и второе — имя окна — до отрисовки доезжало только в
// подсказке ▣, то есть нигде: строку опознавали по `title` из транскрипта, а
// человек знает её по имени, которым сам её завёл. Проверяется на настоящей
// разметке, а не на одной windowNameHtml: разойтись они могут молча — вызов
// из шаблона строки не сторожит ничто другое.
test('имя окна доезжает до строки, когда расходится с именем сессии', () => {
  const { items } = renderSessionRows({
    ok: true,
    sessions: [aggregatorSession({
      title: 'esm-migration',
      windows: [{ title: 'tray-build-time', host: 'mac-host', lastSeen: 2, focusedAt: 2 }],
    })],
    windowHost: 'mac-host',
    windowPid: 7,
  });
  const session = items.find(i => i.key.startsWith('s:'));
  assert.ok(session.html.includes('<span class="wname">tray-build-time</span>'), session.html);

  // Совпали — подписи нет: та же мерка слов, что у второй строки с каталогом.
  const { items: same } = renderSessionRows({
    ok: true,
    sessions: [aggregatorSession({
      title: 'tray-build-time',
      windows: [{ title: 'tray-build-time', host: 'mac-host', lastSeen: 2, focusedAt: 2 }],
    })],
    windowHost: 'mac-host',
    windowPid: 7,
  });
  const row = same.find(i => i.key.startsWith('s:'));
  assert.ok(!row.html.includes('wname'), row.html);
});

// Иконка окна — решение владельца 15.11.2026: 16×16 перед именем строки.
// Путь трекер пишет на своей машине, поэтому читается он только у окна этой
// машины; картинку по пути даёт Rust (`window_icons`), здесь — готовая карта.
test('иконка окна своей машины встаёт перед именем, чужой — нет', () => {
  const ICON = 'X:\\icons\\proj.ico';
  const URL = 'data:image/png;base64,AAAA';
  const icons = new Map([[ICON, URL]]);
  const stateWith = host => ({
    ok: true,
    sessions: [aggregatorSession({
      title: 'tray-build-time',
      windows: [{ title: 'tray-build-time', host, icon: ICON, lastSeen: 2, focusedAt: 2 }],
    })],
    windowHosts: [{ host: 'win-host', pid: 7, canFocus: true }, { host: 'other-host', pid: 8, canFocus: true }],
  });
  const sessionHtml = (state, extra) => renderSessionRows(state, '', null, null, false, extra)
    .items.find(i => i.key.startsWith('s:')).html;

  // Своё окно с иконкой — картинка первой в строке имени, перед самим именем.
  const own = sessionHtml(stateWith('win-host'), { configHost: 'win-host', windowIcons: icons });
  assert.ok(own.includes(`<div class="name"><img class="winicon" src="${URL}" width="16" height="16" alt=""><span class="label">`), own);

  // Окно соседней машины: её путь здесь не прочитается — картинки нет.
  const foreign = sessionHtml(stateWith('other-host'), { configHost: 'win-host', windowIcons: icons });
  assert.ok(!foreign.includes('winicon'), foreign);

  // Своя машина не названа — своё окно от чужого не отличить, картинки нет.
  assert.ok(!sessionHtml(stateWith('win-host'), { windowIcons: icons }).includes('winicon'));

  // Rust картинку не дал (нет файла, не читается, ответа ещё нет) — строка
  // как прежде, без пустого места под иконку.
  const none = sessionHtml(stateWith('win-host'), { configHost: 'win-host', windowIcons: new Map([[ICON, '']]) });
  assert.ok(none.includes('<div class="name"><span class="label">'), none);
});

test('окно без иконки рисуется как прежде', () => {
  const { items } = renderSessionRows({
    ok: true,
    sessions: [aggregatorSession({
      title: 'tray-build-time',
      windows: [{ title: 'tray-build-time', host: 'win-host', lastSeen: 2, focusedAt: 2 }],
    })],
    windowHosts: [{ host: 'win-host', pid: 7, canFocus: true }],
  }, '', null, null, false, { configHost: 'win-host' });
  const html = items.find(i => i.key.startsWith('s:')).html;
  assert.ok(html.includes('<div class="name"><span class="label">'), html);
});

// Подпись zellij проверяется на настоящей разметке по той же причине, что имя
// окна: вызов из шаблона строки не сторожит больше ничто.
test('сессия внутри zellij доезжает до строки с подписью zellij-сессии', () => {
  const { items } = renderSessionRows({
    ok: true,
    sessions: [aggregatorSession({ title: 'budva-day-5', zellij: 'popstas' })],
  });
  const session = items.find(i => i.key.startsWith('s:'));
  assert.ok(session.html.includes('>zellij:popstas</span>'), session.html);

  const { items: plain } = renderSessionRows({
    ok: true,
    sessions: [aggregatorSession({ title: 'budva-day-5' })],
  });
  const row = plain.find(i => i.key.startsWith('s:'));
  assert.ok(!row.html.includes('zname'), row.html);
});

// Подпись head-сессии — на настоящей разметке по той же причине, что zellij:
// вызов из шаблона строки не сторожит больше ничто. `parent` фонового форка
// подписью head не становится — у того поля другой смысл.
test('дочерняя сессия head доезжает до строки с подписью родителя', () => {
  const { items } = renderSessionRows({
    ok: true,
    sessions: [aggregatorSession({ title: 'lead-cup-dashboard', head: 'lead' })],
  });
  const session = items.find(i => i.key.startsWith('s:'));
  assert.ok(session.html.includes('>head:lead</span>'), session.html);

  const { items: plain } = renderSessionRows({
    ok: true,
    sessions: [aggregatorSession({ title: 'lead-cup-dashboard', parent: 'f8ef5e26-0000-0000-0000-000000000000' })],
  });
  const row = plain.find(i => i.key.startsWith('s:'));
  assert.ok(!row.html.includes('hname'), row.html);
});

// Метка codex — на настоящей разметке по той же причине, что zellij и head:
// вызов из шаблона строки не сторожит больше ничто. Строка Claude той же
// формы проходит без метки — сессии Claude не меняются.
test('codex-сессия доезжает от ответа агрегатора до метки после имени и до поиска', () => {
  const codex = aggregatorSession({ title: 'x-codex', vendor: 'codex', agent: undefined });
  const { items } = renderSessionRows({ ok: true, sessions: [codex] });
  const session = items.find(i => i.key.startsWith('s:'));
  assert.ok(session.html.includes('<span class="label">x-codex</span><span class="vname vicon" title="Codex session"><img '), session.html);
  // Заливка значка — по нарисованной теме.
  const light = renderSessionRows({ ok: true, sessions: [codex] }, '', undefined, undefined, false, { theme: 'light' })
    .items.find(i => i.key.startsWith('s:'));
  assert.ok(light.html.includes(Glyph.vendorNameHtml({ vendor: 'codex' }, 'icon', 'light')), light.html);
  // Настройка `text` — прежнее слово.
  const word = renderSessionRows({ ok: true, sessions: [codex] }, '', undefined, undefined, false, { vendorMark: 'text' })
    .items.find(i => i.key.startsWith('s:'));
  assert.ok(word.html.includes('<span class="label">x-codex</span><span class="vname" title="Codex session">codex</span>'), word.html);

  const { items: plain } = renderSessionRows({ ok: true, sessions: [aggregatorSession({ title: 'x-codex' })] });
  const row = plain.find(i => i.key.startsWith('s:'));
  assert.ok(!row.html.includes('vname'), row.html);

  const groups = buildSessionsPayload({ ok: true, sessions: [codex, aggregatorSession({ id: 'b', title: 'other' })] }, 'cost').groups;
  const found = filterSessions(groups, 'codex').flatMap(g => g.sessions).map(s => s.id);
  assert.deepStrictEqual(found, [codex.id]);
});

test('неизвестный вендор помечен словом даже в виде icon, знака у него нет', () => {
  const html = Glyph.vendorNameHtml({ vendor: 'gemini' }, 'icon', 'dark');
  assert.strictEqual(html, '<span class="vname" title="gemini session">gemini</span>');
  assert.doesNotMatch(html, /<img/);
});

test('поиск находит неизвестного вендора по его слову', () => {
  const foreign = aggregatorSession({ title: 'x-foreign', vendor: 'gemini', agent: undefined });
  const groups = buildSessionsPayload({ ok: true, sessions: [foreign, aggregatorSession({ id: 'b', title: 'other' })] }, 'cost').groups;
  const found = filterSessions(groups, 'gemini').flatMap(g => g.sessions).map(s => s.id);
  assert.deepStrictEqual(found, [foreign.id]);
});

test('открытая задача вольта — между цветом имени и тусклым, закрытая — цветом «готово»', () => {
  // Стас 22.11.2026: тусклой (`--fg-dim`, как у соседних подписей) открытую
  // задачу было не разглядеть, а цветом имени она с ним сливалась. Середина
  // смешивается от `currentColor` — цвета имени в любом состоянии строки.
  assert.match(SESSIONS_HTML,
    /\.name \.task \{[^}]*color: color-mix\(in srgb, currentColor 50%, var\(--fg-dim\)\);/);
  assert.match(SESSIONS_HTML, /\.name \.task\.done \{ color: var\(--ok\); \}/);
});

// Задача вольта — на настоящей разметке: вызов из шаблона строки и галку
// `showTask` не сторожит больше ничто.
test('задача вольта доезжает до строки подписью после имени и гаснет галкой', () => {
  const task = { text: 'Покрасить забор', done: true, vault: 'home' };
  const { items } = renderSessionRows({ ok: true, sessions: [aggregatorSession({ task })] },
    '', { showTask: true });
  const session = items.find(i => i.key.startsWith('s:'));
  assert.ok(session.html.includes('>✓ Покрасить забор</span>'), session.html);
  // После имени, а не перед ним: опознают строку по имени.
  assert.ok(session.html.indexOf('class="label"') < session.html.indexOf('class="task'), session.html);

  const { items: off } = renderSessionRows({ ok: true, sessions: [aggregatorSession({ task })] },
    '', { showTask: false });
  assert.ok(!off.find(i => i.key.startsWith('s:')).html.includes('class="task'));

  const { items: none } = renderSessionRows({ ok: true, sessions: [aggregatorSession()] },
    '', { showTask: true });
  assert.ok(!none.find(i => i.key.startsWith('s:')).html.includes('class="task'));
});

// Галка `task title` (showTaskTitle): задача на месте имени, имя — второй строкой.
const TITLED = { showTask: true, showTaskTitle: true, showPaths: true };
const TASK = { text: 'Покрасить забор', done: false, vault: 'home' };
function taskRow(toggles, fields = {}, extra = {}) {
  const { items } = renderSessionRows(
    { ok: true, sessions: [aggregatorSession({ task: TASK, ...fields })] },
    '', { ...toggles }, undefined, false, extra);
  return items.find(i => i.key.startsWith('s:')).html;
}

test('task title ставит задачу первой, а имя и проект — второй строкой', () => {
  const html = taskRow(TITLED, { title: 'fence' });
  assert.match(html, /class="row session[^"]* task-title/);
  assert.match(html, /<div class="name"><span class="label ttl" title="home: Покрасить забор">Покрасить забор<\/span>/);
  assert.match(html, /<div class="sub"><span class="who">fence<\/span> · <span class="proj">cup-dashboard<\/span><\/div>/);
  assert.ok(!html.includes('class="task"'), html);
  assert.ok(!html.includes('class="cwd"'), html);

  // Без проекта — и без разделителя.
  const bare = taskRow({ ...TITLED, showPaths: false }, { title: 'fence' });
  assert.match(bare, /<div class="sub"><span class="who">fence<\/span><\/div>/);
});

test('task title: закрытая задача с ✓, +N не внутри обрезаемого заголовка', () => {
  const html = taskRow(TITLED, { task: { ...TASK, done: true, more: 2 } });
  assert.match(html, /<span class="label ttl done"[^>]*>✓ Покрасить забор<\/span><span class="more">\+2<\/span>/);
});

test('task title: подписи имени стоят во второй строке, snooze и PR — в первой', () => {
  const html = taskRow(TITLED, { title: 'fence', head: 'boss', headId: 'head-uuid' });
  const sub = html.slice(html.indexOf('class="sub"'));
  assert.ok(sub.includes('class="hname"'), html);
  assert.ok(html.indexOf('class="pr"') < html.indexOf('class="sub"'), html);
  assert.ok(html.indexOf('class="hname"') > html.indexOf('class="sub"'), html);
});

test('task title не трогает строку без задачи и молчит без галки task', () => {
  const same = (toggles, fields, extra) => assert.strictEqual(
    taskRow(toggles, fields, extra), taskRow({ ...toggles, showTaskTitle: false }, fields, extra));
  same(TITLED, { task: undefined });
  same({ ...TITLED, showTask: false });
  const child = { head: 'boss', headId: 'head-uuid' };
  for (const fullscreen of [false, true]) {
    const extra = { childRows: 'compact', fullscreen };
    same(TITLED, { ...child, task: undefined }, extra);
    same({ ...TITLED, showTask: false }, child, extra);
  }
});

// Сжатый ребёнок (Стас 23.12): задача крупно, имя — в узком виде второй
// строкой, в широком последним в `.meta`, правее возраста.
test('task title: сжатый ребёнок в узком виде — как обычная строка с заголовком', () => {
  const html = taskRow(TITLED, { title: 'fence', head: 'boss', headId: 'head-uuid' },
    { childRows: 'compact' });
  assert.match(html, /class="row session[^"]* compact task-title/);
  assert.match(html, /<span class="label ttl"[^>]*>Покрасить забор<\/span>/);
  assert.match(html, /<div class="sub"><span class="who">fence<\/span><span class="hname"[^>]*>.*? · <span class="proj">cup-dashboard<\/span><\/div>/);
  assert.ok(html.indexOf('class="sub"') < html.indexOf('class="meta"'), html);
  assert.ok(!html.includes('class="cwd"'), html);
  assert.ok(!html.includes('class="summary"'), html);
});

test('task title: сжатый ребёнок в широком виде — имя в конце .meta, за возрастом', () => {
  for (const childRows of ['compact', 'minimal']) {
    // Поиск: в `minimal` без запроса дети свёрнуты в кружки.
    const { items } = renderSessionRows({ ok: true, sessions: [aggregatorSession({
      task: TASK, title: 'fence', head: 'boss', headId: 'head-uuid' })] },
      childRows === 'minimal' ? 'fence' : '', { ...TITLED }, undefined, false,
      { childRows, fullscreen: true });
    const html = items.find(i => i.key.startsWith('s:')).html;
    assert.match(html, /class="row session[^"]* compact task-title/, childRows);
    assert.match(html, /<div class="age">[^<]*<\/div><div class="sub"><span class="who">fence<\/span>.*? · <span class="proj">cup-dashboard<\/span><\/div><\/div><\/div>$/);
    assert.strictEqual(html.match(/class="sub"/g).length, 1, html);
    assert.ok(!html.includes('class="cwd"'), html);
  }
  // Обычная строка в широком виде — по-прежнему второй строкой под задачей.
  const full = taskRow(TITLED, { title: 'fence' }, { fullscreen: true });
  assert.ok(full.indexOf('class="sub"') < full.indexOf('class="meta"'), full);
});

test('task title: сжатый ребёнок без тела держит cost и model в строке имени', () => {
  const html = taskRow(
    { ...TITLED, showPrompt: false, showCost: true, showModel: true },
    { title: 'fence', head: 'boss', headId: 'head-uuid', leaf: true, agent: { costUsd: 3, model: 'claude-opus-5', modelFamily: 'opus' } },
    { childRows: 'compact', fullscreen: true });
  const name = html.slice(html.indexOf('class="name"'), html.indexOf('class="meta"'));
  assert.ok(name.includes('class="cost"') && name.includes('class="model"'), html);
});

test('стили имени в .meta: ужимается многоточием, а не третьей строкой', () => {
  const rule = SESSIONS_HTML.match(/#list\.blocks \.row\.session \.meta > \.sub \{[^}]*\}/)?.[0] || '';
  for (const decl of ['flex: 1 1 0', 'min-width: 0']) assert.ok(rule.includes(decl), `${decl}: ${rule}`);
});

test('task title экранирует задачу', () => {
  const html = taskRow(TITLED, { task: { text: '<b>"x"</b>', done: false } });
  assert.ok(!html.includes('<b>'), html);
  assert.ok(html.includes('title="&lt;b&gt;&quot;x&quot;&lt;/b&gt;"'), html);
});

test('task title: имя видно и без prompt, answer, project; cost и model на месте', () => {
  const html = taskRow(
    { ...TITLED, showPaths: false, showPrompt: false, showAnswer: false, showCost: true, showModel: true },
    { title: 'fence', head: 'boss', headId: 'head-uuid', leaf: true, agent: { costUsd: 3, model: 'claude-opus-5', modelFamily: 'opus' } });
  assert.ok(html.includes('class="who">fence<'), html);
  assert.ok(html.indexOf('class="cost"') < html.indexOf('class="sub"'), html);
  assert.ok(html.includes('class="model"'), html);
});

test('стили заголовка-задачи: 15px/600, две строки, длинное слово переносится', () => {
  const rule = SESSIONS_HTML.match(/\.row\.session \.name \.label\.ttl \{[^}]*\}/)?.[0] || '';
  for (const decl of ['font-size: 15px', 'font-weight: 600', 'line-height: 19px',
    '-webkit-line-clamp: 2', 'overflow-wrap: anywhere', 'white-space: normal']) {
    assert.ok(rule.includes(decl), `${decl}: ${rule}`);
  }
});

// Маркер вида строки — самый хрупкий инвариант широкого режима: карточка в
// `#list.blocks` бьёт по `.row.session`, и держится это на одном слове в
// шаблоне sessionItem. Потеряй он `session` — карточки молча исчезнут; потеряй
// `zellij` — зелийная псевдосессия молча станет карточкой, то есть вернётся
// уже чинённый дефект. Ни то, ни другое не видно ни в одном другом assert:
// ключи, колонки и подписи от подмены класса не меняются вовсе.
test('вид строки назван классом: сессия — session, зелийная — zellij', () => {
  const { items } = renderSessionRows({ ok: true, sessions: [aggregatorSession()] });
  assert.ok(items.length, 'сессия не доехала до отрисовки');
  // Ищется по ключу строки, а не по `class="row `: заголовок секции — теперь
  // тоже строка списка, и он стоит первым.
  const session = items.find(i => i.key.startsWith('s:'));
  assert.ok(/class="row session(?:[ "])/.test(session.html), session.html);

  const { items: zellij } = renderSessionRows(
    { ok: true, sessions: [], zellij: [{ name: 'home', created: 1785591360, agents: 0 }] });
  const row = zellij.find(i => i.key.startsWith('s:'));
  assert.ok(/class="row zellij(?:[ "])/.test(row.html), row.html);
  // И не «session» заодно: строка с двумя классами сразу поймалась бы обеими
  // проверками, а карточкой всё равно стала бы.
  assert.ok(!row.html.includes('row session'), row.html);
});

test('без колонки окна пустая колонка карточки не занимает места', () => {
  // Пустые `.winhost`/`.state`/`.usage` держали padding и gap и уводили контекст
  // от левого края текста (без колонки окна первой встаёт как раз `.winhost`).
  assert.match(SESSIONS_HTML,
    /#list\.blocks \.row\.session \.meta:not\(:has\(> \.win\)\) > :is\(\.winhost, \.state, \.usage\):empty \{ display: none; \}/);
  // `:empty` держится только на разметке без единого пробела внутри.
  assert.strictEqual(Glyph.windowHostHtml({}, true), '<div class="winhost"></div>');
  assert.strictEqual(Glyph.stateHtml({}, true), '<div class="state"></div>');
  assert.strictEqual(Glyph.usageHtml({ entrypoint: 'claude-desktop' }, {}, 0), '<div class="usage"></div>');
});

test('renderWide: номер строки в разметке совпадает с её местом в rows', () => {
  // По индексу строки ходит клик, по номеру секции — `←/→`. Подзаголовок
  // машины при этом элемент без строки, и арифметика «строк ровно столько же,
  // сколько элементов» на нём врёт — ради этого случая тест и написан.
  const SECTIONS = [
    {
      key: 'live', label: 'Active local sessions', kind: 'sessions',
      count: 1, lastAt: 0, collapsed: false, foldable: true, column: 1,
      rows: [{ id: 'a' }],
    },
    {
      key: 'remote', label: 'Active remote sessions', kind: 'sessions',
      count: 2, lastAt: 0, collapsed: false, foldable: true, column: 2,
      rows: [
        { kind: 'block-subhead', key: 'sub:alpha-host', label: 'alpha-host - 2' },
        { id: 'x' }, { id: 'y' },
      ],
    },
  ];

  const rows = [];
  // Заглушка строки: делает ровно то, что делают настоящие sessionItem и
  // соседи, — кладёт строку в rows и подписывает разметку её номером.
  const stubItem = (row) => {
    const index = rows.length;
    rows.push(row);
    return { key: `k:${index}`, html: `<div class="row" data-index="${index}"></div>` };
  };

  const ctx = vm.createContext({
    rows,
    escapeHtml: (s) => String(s),
    window: {
      PickerSections,
      // Отдаёт элементы как есть: что попало в план, то и нарисовано.
      PickerListSync: {
        planListSync: (_prev, items) => ({
          mode: 'rebuild', keys: items.map(i => i.key), html: items.map(i => i.html),
        }),
      },
    },
    // Каркас считается уже собранным: тогда renderWide не трогает `list`
    // вовсе, и двойник DOM нужен только на тела секций.
    // Тот же вид отпечатка, что и в renderWide: свёрнутость входит в него,
    // потому что от неё зависит класс блока.
    // Доля ширины тоже входит: от неё зависит класс колонки.
    wideSplit: 'equal',
    blocksShape: `equal\n${SECTIONS.map(s => `${s.key}|${s.column}|${s.collapsed ? 1 : 0}`).join('\n')}`,
    renderedBlocks: new Map(),
    blockBodies: new Map(SECTIONS.map(s => [s.key, { children: [] }])),
    // Субагентов у этих строк нет — их порядок сторожат тесты ниже по файлу.
    subagentItems: () => [],
    tree: false,
    phoneList: () => false,
    childRows: 'full',
    applyPlan: () => {},
    sessionItem: stubItem,
    projectItem: stubItem,
    snapshotItem: stubItem,
    // Подзаголовок — подпись, а не строка: в rows он не попадает.
    subheadItem: (row) => ({ key: `sh:${row.key}`, html: '<div class="group-label"></div>' }),
    SECTIONS,
  });

  vm.runInContext(
    `${pageFunctions('sectionItem(section)', 'itemsOfSection(section, nowSec)', 'renderWide(sections, nowSec)')}
     renderWide(SECTIONS, 0);`,
    ctx, { filename: 'sessions.html' });

  // Две строки-заголовка и три сессии; подзаголовок машины строкой не стал.
  assert.deepStrictEqual(rows.map(r => r.kind || r.id), ['section', 'a', 'section', 'x', 'y']);
  // Номер секции стоит у каждой строки, включая заголовки.
  assert.deepStrictEqual(rows.map(r => r.block), [0, 0, 1, 1, 1]);
  // Заголовок знает свой ключ и своё состояние — по ним choose() переключает.
  assert.deepStrictEqual(
    rows.filter(r => r.kind === 'section').map(r => r.sectionKey),
    ['live', 'remote'],
  );
});

/**
 * Прогнать настоящий renderWide с пересборкой каркаса и вернуть разметку
 * колонок. Двойник `#list` помнит последнюю `innerHTML` и отдаёт по блоку на
 * секцию — ровно то, что renderWide у него спрашивает после пересборки.
 */
function wideColumnsHtml(columns, wideSplit, ctxBase) {
  const SECTIONS = columns.map(column => ({
    key: `k${column}`, label: `L${column}`, kind: 'sessions',
    count: 0, lastAt: 0, collapsed: false, foldable: true, column, rows: [],
  }));
  const list = {
    html: '',
    set innerHTML(v) { this.html = v; this.builds = (this.builds || 0) + 1; },
    querySelectorAll: () => SECTIONS.map(s => ({
      getAttribute: () => s.key,
      querySelector: () => ({ children: [] }),
    })),
  };
  const ctx = ctxBase || vm.createContext({
    rows: [],
    escapeHtml: (x) => String(x),
    window: {
      PickerSections,
      PickerListSync: { planListSync: () => ({ mode: 'rebuild', keys: [], html: [] }) },
    },
    WIDE_COLUMNS: 5,
    list,
    blocksShape: '',
    renderedBlocks: new Map(),
    blockBodies: new Map(),
    // Прокрутку между пересборками сторожит waiting-line.test.js.
    blockScrollers: () => new Map(),
    applyPlan: () => {},
    sessionItem: () => ({ key: 'x', html: '' }),
    projectItem: () => ({ key: 'x', html: '' }),
    snapshotItem: () => ({ key: 'x', html: '' }),
    subheadItem: () => ({ key: 'x', html: '' }),
  });
  ctx.SECTIONS = SECTIONS;
  ctx.wideSplit = wideSplit;
  vm.runInContext(
    `${pageFunctions('blockCellHtml(section)', 'wideColumnHtml(column)', 'sectionItem(section)', 'itemsOfSection(section, nowSec)', 'renderWide(sections, nowSec)')}
     renderWide(SECTIONS, 0);`,
    ctx, { filename: 'sessions.html' });
  return { html: ctx.list.html, ctx };
}

test('renderWide: при 2/3 колонке 1 рядом с одной третьей — класс grow-2', () => {
  const { html } = wideColumnsHtml([1, 3], 'twoThirds');
  assert.match(html, /class="block-col col-1 grow-2"/);
  assert.match(html, /class="block-col col-3"/);
});

test('renderWide: поровну и при трёх колонках grow-2 нет', () => {
  assert.ok(!wideColumnsHtml([1, 3], 'equal').html.includes('grow-2'));
  assert.ok(!wideColumnsHtml([1, 2, 3], 'twoThirds').html.includes('grow-2'));
});

test('renderWide: смена доли ширины пересобирает каркас при том же наборе колонок', () => {
  // Переключатель правят в настройках, пока пикер открыт в ^F, и набор
  // колонок при этом прежний. Не входи доля в отпечаток каркаса — колонка
  // осталась бы со старым классом до первой смены набора секций.
  const first = wideColumnsHtml([1, 3], 'equal');
  assert.ok(!first.html.includes('grow-2'));
  const second = wideColumnsHtml([1, 3], 'twoThirds', first.ctx);
  assert.match(second.html, /col-1 grow-2/);
  assert.strictEqual(second.ctx.list.builds, 2, 'каркас не пересобран');
});

test('свёрнутая секция отдаёт один заголовок, но счёт в нём полный', () => {
  const rows = [];
  const ctx = vm.createContext({
    rows,
    escapeHtml: (s) => String(s),
    window: { PickerSections },
    sessionItem: () => { throw new Error('свёрнутая секция не должна рисовать строки'); },
    projectItem: () => { throw new Error('свёрнутая секция не должна рисовать строки'); },
    snapshotItem: () => { throw new Error('свёрнутая секция не должна рисовать строки'); },
    subheadItem: () => { throw new Error('свёрнутая секция не должна рисовать строки'); },
    SECTION: {
      key: 'past', label: 'History', kind: 'sessions', count: 47,
      lastAt: 0, collapsed: true, foldable: true,
      rows: new Array(47).fill({ id: 'old' }),
    },
  });
  const items = vm.runInContext(
    `${pageFunctions('sectionItem(section)', 'itemsOfSection(section, nowSec)')}
     itemsOfSection(SECTION, 0);`,
    ctx, { filename: 'sessions.html' });
  assert.strictEqual(items.length, 1);
  assert.strictEqual(rows.length, 1);
  assert.ok(items[0].html.includes('History - 47'), items[0].html);
});

test('стрелки уходят в навигацию только на краю запроса и без выделения', () => {
  // Поле поиска сфокусировано всегда, и отнять у него стрелки насовсем значило
  // бы лишить человека правки запроса.
  const ctx = vm.createContext({});
  const check = (value, start, end, key) => {
    ctx.search = { value, selectionStart: start, selectionEnd: end };
    return vm.runInContext(
      `${pageFunctions('atQueryEdge(key)')}\natQueryEdge(${JSON.stringify(key)});`,
      ctx, { filename: 'sessions.html' });
  };
  assert.strictEqual(check('picker', 0, 0, 'ArrowLeft'), true);
  assert.strictEqual(check('picker', 6, 6, 'ArrowRight'), true);
  assert.strictEqual(check('picker', 3, 3, 'ArrowLeft'), false);
  assert.strictEqual(check('picker', 3, 3, 'ArrowRight'), false);
  // Есть выделение — стрелки остаются полю: ими его снимают.
  assert.strictEqual(check('picker', 0, 6, 'ArrowLeft'), false);
});

test('сброс выбора уводит его с заголовка, а наведённый — нет', () => {
  // Заголовок секции — обычная строка списка и всегда первая. Не снимай сброс
  // выбор с него, Enter сразу после открытия окна сворачивал бы верхнюю
  // секцию вместо того, чтобы открыть верхнюю сессию. А наведённый стрелками
  // выбор трогать нельзя: свернуть первую секцию с клавиатуры было бы нечем.
  //
  // Заголовков теперь два вида, и второй — день снимков: в режиме `/s` он и
  // есть первая строка списка, так что Enter сразу после `/s` сворачивал бы
  // сегодняшний день вместо того, чтобы поднять свежую раскладку. Проверка на
  // один `section` этого не ловила бы вовсе.
  const source = pageFunctions('render()');
  assert.ok(source.includes('selectionReset'),
    'render() обязан спрашивать про сброс выбора');
  // Поиск первой не-заголовка переехал в firstRowInPanel — она же несёт и
  // память о панели, см. отдельный тест ниже.
  assert.ok(source.includes('window.PickerSections.firstRowInPanel(rows, activePanel, HEADER_KINDS)'),
    'сброс обязан искать первую строку, которая не заголовок, через firstRowInPanel');
  assert.match(SESSIONS_HTML, /const HEADER_KINDS = new Set\(\['section', 'snapshot-day', 'sublist-group', 'tail'\]\)/,
    'все виды заголовков-переключателей обязаны стоять в HEADER_KINDS');
  // Просят сброс ровно два места, и оба — начало нового отбора: новая строка
  // поиска и новый показ окна.
  for (const fn of ['onSearchInput()', 'beginShow()']) {
    assert.ok(pageFunctions(fn).includes('selectionReset = true;'), fn);
  }
});

test('меню не открывается на заголовке секции', () => {
  // Ни id, ни имени у него нет: меню вышло бы озаглавленным «undefined» и без
  // единого работающего пункта.
  const source = SESSIONS_HTML.match(/\n {2}function openMenu\([^\n]*\) \{[\s\S]*?\n {2}\}\n/);
  assert.ok(source, 'openMenu не найден в sessions.html — тест сторожит не то');
  const calls = [];
  const ctx = {
    phoneList: () => false,
    rows: [{ kind: 'section', sectionKey: 'live', collapsed: false }],
    active: 0,
    actionsFor: () => { throw new Error('меню на заголовке секции собираться не должно'); },
    renderMenu: () => calls.push(['renderMenu']),
  };
  vm.createContext(ctx);
  vm.runInContext(`${source[0]}\nopenMenu();`, ctx, { filename: 'sessions.html' });
  assert.deepStrictEqual(calls, []);
});

test('заголовок несворачиваемой секции — подпись, а не строка списка', () => {
  // Под запросом и под префиксом свернуть секцию нечем, и заголовок обязан
  // перестать быть строкой: иначе Enter на нём молчал бы, а стрелки ходили бы
  // через строку, по которой ничего не открывается.
  const rows = [];
  const ctx = vm.createContext({
    rows,
    escapeHtml: (s) => String(s),
    window: { PickerSections },
    SECTION: {
      key: 'past', label: 'History', kind: 'sessions', count: 3,
      lastAt: 0, collapsed: false, foldable: false, rows: [],
    },
  });
  const item = vm.runInContext(
    `${pageFunctions('sectionItem(section)')}\nsectionItem(SECTION);`,
    ctx, { filename: 'sessions.html' });
  assert.ok(item.html.includes('class="group-label"'), item.html);
  assert.ok(!item.html.includes('data-index'), item.html);
  assert.ok(!item.html.includes('▾'), item.html);
  // Главное: в rows он не попал, то есть ни стрелке, ни клику не виден.
  assert.strictEqual(rows.length, 0);
  // Счёт при этом на месте — подпись остаётся подписью секции.
  assert.ok(item.html.includes('History - 3'), item.html);
});

test('старые обычные сессии и проекты получают stale, а Zellij нет', () => {
  const stale = { enabled: true, sessionHours: 2, projectHours: 24, opacity: 0.4 };
  const { items: sessions } = renderSessionRows({
    ok: true,
    sessions: [aggregatorSession({
      live: false,
      window: null,
      // У сессии с записью агента lastActivity — это agent.updated; откат на
      // mtime включается только там, где записи нет вовсе.
      agent: { updated: NOW - 7200 },
    })],
  }, '', undefined, stale);
  const session = sessions.find(item => item.key.startsWith('s:'));
  assert.match(session.html, /class="row session[^"]*\bstale\b/);

  const { items: projects } = renderProjectRows([{
    path: '/p/old', name: 'old', sessions: 1, live: 0,
    mtime: PROJECTS_NOW - 7 * 86400,
  }], '', undefined, undefined, stale);
  assert.match(projects[0].html, /class="row project stale"/);

  const { items: zellij } = renderSessionRows({
    ok: true,
    sessions: [],
    zellij: [{ name: 'home', created: NOW - 999999, agents: 0 }],
  }, '', undefined, stale);
  assert.ok(!zellij.find(item => item.key.startsWith('s:')).html.includes(' stale'));
});

test('stale CSS затемняет, но hover возвращает opacity 1, active не трогает', () => {
  assert.match(SESSIONS_HTML, /\.row\.stale\s*\{[^}]*var\(--stale-opacity,\s*0\.5\)/);
  assert.match(SESSIONS_HTML, /\.row\.stale:hover[\s\S]*?opacity:\s*1/);
  assert.ok(!/\.row\.stale\.active/.test(SESSIONS_HTML),
    'выбор больше не снимает затемнение stale — первая строка не станет самой яркой');
});

test('настроенная stale opacity записывается в CSS property', () => {
  const source = pageFunctions('applyStaleOpacity()');
  const calls = [];
  const ctx = {
    phoneList: () => false,
    CONFIG: { stale: { opacity: 0.4 } },
    list: { style: { setProperty: (key, value) => calls.push([key, value]) } },
  };
  vm.createContext(ctx);
  vm.runInContext(`${source}\napplyStaleOpacity();`, ctx, { filename: 'sessions.html' });
  assert.deepStrictEqual(calls, [['--stale-opacity', '0.4']]);
});

test('меню подписывает пункты и слушает клавиши одним списком букв', () => {
  // Две копии счёта букв разошлись бы на первом же столкновении: подпись
  // обещала бы клавишу, которую обработчик отдал соседу.
  assert.match(SESSIONS_HTML, /menuKeysShown = window\.ActionHotkey\.menuKeys\(menuActions\)/,
    'renderMenu не считает буквы через ActionHotkey.menuKeys');
  assert.match(SESSIONS_HTML, /menuKeysShown\.indexOf\(letter\)/,
    'обработчик меню ищет букву не в том же списке');
});

test('буква пункта берётся по тому же index, что и сам пункт', () => {
  // Два предыдущих ассерта проверяют только присутствие фрагментов где-то в
  // файле — замена `menuKeysShown[entry.index]` на литеральный индекс (скажем,
  // `menuKeysShown[0]`) прошла бы их нетронутой: все строки получили бы букву
  // первого пункта, и обработчик отзывался бы только на неё. Регэксп
  // связывает `menuEntries(menuActions).map((entry) => …)` с чтением
  // `menuKeysShown[entry.index]` чуть ниже — ровно ту связку, которая и
  // превращает подпись в рабочую клавишу, а не в украшение (в том числе
  // после вставки разделителей в разметку).
  assert.match(SESSIONS_HTML,
    /SessionActions\.menuEntries\(menuActions\)\.map\(\(entry\) => \{[\s\S]*?const letter = menuKeysShown\[entry\.index\];/,
    'буква пункта не привязана к entry.index своего колбэка — подпись может разойтись с действием');
});

test('буква в меню сверяется по e.code', () => {
  // e.key в русской раскладке приходит кириллицей, и меню перестало бы
  // слушаться ровно у того, кто набирает вслепую.
  assert.match(SESSIONS_HTML, /e\.code\.match\(\/\^Key\(\[A-Z\]\)\$\/\)/,
    'буква пункта меню разбирается не из e.code');
});

test('число колонок написано ровно один раз', () => {
  // Оно было написано пять раз: разбор ui.json, окно настроек, сборка
  // колонок, зоны перетаскивания и выпадашка. Поднятое в четырёх из пяти,
  // оно даёт панель, которая из файла читается, а на экране не рисуется, —
  // и молча.
  const files = ['frontend-src/ui-state.js', 'frontend-src/picker-panels.js',
    'sessions.html', 'settings.html'];
  const declarations = files.flatMap((rel) => {
    const src = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
    return (src.match(/WIDE_COLUMNS = \d/g) || []).map(m => `${rel}: ${m}`);
  });
  assert.deepStrictEqual(declarations, ['frontend-src/ui-state.js: WIDE_COLUMNS = 5']);
  // Литералы списков колонок — тоже объявление числа, просто другой формы.
  assert.ok(!/\[1, 2, 3\]/.test(SESSIONS_HTML), 'в sessions.html остался литерал [1, 2, 3]');
  assert.ok(!/\['1', '2', '3'\]/.test(SESSIONS_HTML), "в sessions.html остался литерал ['1', '2', '3']");
  // Стартовый `order.wide` — того же рода литерал: до загрузки ui.json это
  // единственный порядок, который есть у страницы, и короткий список оставил
  // бы commitDrag дыру в массиве при переносе в четвёртую колонку.
  assert.ok(!/wide: \[\[\], \[\], \[\]\]/.test(SESSIONS_HTML),
    'в sessions.html остался литерал wide: [[], [], []]');
});

test('спека и план доезжают с ответа агрегатора до значка в строке', () => {
  // Сквозной сторож: поле агрегатора → session-list → разметка. Половинки по
  // отдельности уже проверены, а разъехаться они могут ровно здесь — так уже
  // было с колонкой `hk`, которую довели до строки проекта и не позвали.
  const { items } = renderSessionRows({
    ok: true,
    sessions: [aggregatorSession({
      plan: 'docs/superpowers/plans/2026-08-18-x.md',
      spec: 'docs/superpowers/specs/2026-08-18-x-design.md',
    })],
  });
  // items[0] — заголовок секции: он тоже строка списка (см. buildSections).
  assert.match(items[1].html, /<span class="docs" title="plan">▤<\/span>/);
});

test('сессия без бумаг значка не получает', () => {
  const { items } = renderSessionRows({ ok: true, sessions: [aggregatorSession()] });
  assert.doesNotMatch(items[1].html, /class="docs"/);
});

test('число реплик доезжает с ответа агрегатора до колонки строки', () => {
  // Сквозной сторож дороги целиком: поле `prompts` агрегатора → session-list →
  // разметка. Половинки по отдельности зелены, а разъехаться могут ровно
  // здесь.
  const { items } = renderSessionRows(
    { ok: true, sessions: [aggregatorSession({ prompts: 97 })] },
    '', { showPaths: true, showPrompts: true });
  assert.match(items[1].html, /<div class="prompts hot">🗨︎97<\/div>/);
  const warn = renderSessionRows(
    { ok: true, sessions: [aggregatorSession({ prompts: 30 })] },
    '', { showPaths: true, showPrompts: true });
  assert.match(warn.items[1].html, /<div class="prompts warn">🗨︎30<\/div>/);
  const low = renderSessionRows(
    { ok: true, sessions: [aggregatorSession({ prompts: 9 })] },
    '', { showPaths: true, showPrompts: true });
  assert.doesNotMatch(low.items[1].html, /class="prompts/);
  assert.match(SESSIONS_HTML, /\.prompts\.warn\s*\{\s*color:\s*var\(--attention\);\s*\}/);
  assert.match(SESSIONS_HTML, /\.prompts\.hot\s*\{\s*color:\s*var\(--danger\);\s*\}/);
});

test('комментарий доезжает с ответа агрегатора до строки под ответом', () => {
  // Сквозной сторож дороги целиком: поле `comment` агрегатора → session-list →
  // разметка. Комментарий приходит из общего файла на машине агрегатора, то
  // есть его мог написать человек с любой машины, не только с этой.
  const { items } = renderSessionRows({
    ok: true,
    sessions: [aggregatorSession({ comment: 'чинит окна' })],
  });
  assert.match(items[1].html, /<div class="comment">чинит окна<\/div>/);
});

test('счётчики TODO доезжают и до строки сессии, а не только проекта', () => {
  // Человек читает список сессий, а не проектов, и счёт нужен ему там же, где
  // он работает. Каталог у сессии свой, файл — тот же самый, что у её проекта.
  const { items } = renderSessionRows(
    { ok: true, sessions: [aggregatorSession({ todo: [{ label: 'next', done: 1, todo: 3 }] })] },
    '', { showPaths: true, showTodo: true });
  assert.match(items[1].html, /<div class="todo">☑ 1\/4 next<\/div>/);
});

test('сессия без TODO колонки не получает', () => {
  const { items } = renderSessionRows(
    { ok: true, sessions: [aggregatorSession()] }, '', { showPaths: true, showTodo: true });
  assert.doesNotMatch(items[1].html, /class="todo"/);
});

test('счётчики TODO стоят первой колонкой у обоих видов строк', () => {
  // Порядок колонок виден только глазами, а разъехаться половинкам легко:
  // рисует их одна функция, но зовут её два разных места. Разойдись они —
  // правый край списка ломался бы ровно на границе строки сессии и строки
  // проекта, и заметить это можно было бы лишь на списке, где есть обе.
  const todo = [{ label: 'next', done: 1, todo: 3 }];
  const session = renderSessionRows(
    { ok: true, sessions: [aggregatorSession({ todo })] },
    '', { showPaths: true, showTodo: true, showWindow: true });
  // До пометки терминала: за «сколько осталось» в строку смотрят чаще, чем за
  // тем, открыто ли окно.
  assert.match(session.items[1].html, /<div class="meta"><div class="todo">/);
  assert.ok(session.items[1].html.indexOf('class="todo"')
    < session.items[1].html.indexOf('class="win"'),
    'колонка TODO обязана стоять до пометки окна');

  const project = renderProjectRows(
    [Object.assign({}, AGGREGATOR_PROJECTS[0], { todo })],
    '', { showPaths: true, showTodo: true });
  assert.match(project.items[0].html, /<div class="meta"><div class="todo">/);
});

// ── Фраза человеку про машину строки ────────────────────────────────────────
//
// Две английские фразы (takeover-подтверждение, подсказка после attach)
// печатают row.source прямо в предложение. «Process 4711 on local will get
// SIGHUP» читалось бы как имя чужой машины `local` — а сессия на этом же
// компьютере, — поэтому местный источник называется словами «this machine».
function sourceLabelOf(row, sshHost) {
  const source = pageFunctions('sourceLabel(row)');
  const ctx = { CONFIG: { sshHost } };
  vm.createContext(ctx);
  return vm.runInContext(`${source}\nsourceLabel(${JSON.stringify(row)});`, ctx, { filename: 'sessions.html' });
}

test('местный источник называется «this machine», а не своим служебным именем', () => {
  assert.strictEqual(sourceLabelOf({ source: 'local' }, 'remote-host'), 'this machine');
});

test('удалённый источник печатается как есть', () => {
  assert.strictEqual(sourceLabelOf({ source: 'remote-host' }, 'host-a'), 'remote-host');
});

test('без source остаётся откат на CONFIG.sshHost — старые строки этой ветки', () => {
  assert.strictEqual(sourceLabelOf({}, 'remote-host'), 'remote-host');
});

// ── режим иерархии head-сессий ──────────────────────────────────────────────
//
// Перестановка живёт в sectionsFor, отступ и снятая подпись — в sessionItem,
// и обе проверяются на настоящей разметке: разойдись они, ребёнок встал бы на
// место без отступа или с отступом, но с подписью — и молча.
const HEAD_ID = 'aaaa0000-0000-4000-8000-000000000001';
function headFamily() {
  return {
    ok: true,
    sessions: [
      aggregatorSession({ id: HEAD_ID, title: 'lead', mtime: 300 }),
      aggregatorSession({ id: 'aaaa0000-0000-4000-8000-000000000002', title: 'mid', mtime: 250 }),
      aggregatorSession({ id: 'aaaa0000-0000-4000-8000-000000000003', title: 'zz-child', mtime: 200,
        head: 'lead', headId: HEAD_ID }),
    ],
  };
}
const labels = items => items.filter(i => i.key.startsWith('s:'))
  .map(i => (i.html.match(/<span class="label">([^<]*)</) || [])[1]);

test('в режиме иерархии ребёнок стоит после родителя с отступом и без подписи', () => {
  const { items, rows } = renderSessionRows(headFamily(), '', null, null, true);
  assert.deepStrictEqual(labels(items), ['lead', 'zz-child', 'mid']);
  const child = items.find(i => i.html.includes('>zz-child<'));
  assert.ok(child.html.includes('style="--depth: 1"'), child.html);
  assert.ok(child.html.includes(' tree-child'), child.html);
  assert.ok(!child.html.includes('hname'), child.html);
  const parent = items.find(i => i.html.includes('>lead<'));
  assert.ok(!parent.html.includes('margin-left'), parent.html);
  // Стрелки ходят по `rows`, и порядок в нём — видимый.
  assert.deepStrictEqual(rows.filter(r => r.id).map(r => r.title), ['lead', 'zz-child', 'mid']);
});

test('без режима иерархии порядок прежний, и подпись head: на месте', () => {
  const { items } = renderSessionRows(headFamily());
  assert.deepStrictEqual(labels(items), ['lead', 'mid', 'zz-child']);
  const child = items.find(i => i.html.includes('>zz-child<'));
  assert.ok(child.html.includes('>head:lead</span>'), child.html);
  assert.ok(!child.html.includes('margin-left'), child.html);
});

test('ребёнок, чей родитель не прошёл в список, остаётся с подписью и без отступа', () => {
  const state = headFamily();
  state.sessions = state.sessions.filter(s => s.id !== HEAD_ID);
  const { items } = renderSessionRows(state, '', null, null, true);
  assert.deepStrictEqual(labels(items), ['mid', 'zz-child']);
  const child = items.find(i => i.html.includes('>zz-child<'));
  assert.ok(child.html.includes('>head:lead</span>'), child.html);
  assert.ok(!child.html.includes('margin-left'), child.html);
});

test('кнопка иерархии стоит между широким режимом и настройками', () => {
  const wide = SESSIONS_HTML.indexOf('id="wide-button"');
  const tree = SESSIONS_HTML.indexOf('id="tree-button"');
  const settings = SESSIONS_HTML.indexOf('id="settings-button"');
  assert.ok(wide > 0 && tree > wide && settings > tree, `${wide} ${tree} ${settings}`);
});

// Решение владельца 16.11.2026: строка проекта тоже с иконкой — той, что
// трекер своей машины поставил бы окну сессии этого каталога.
test('иконка проекта встаёт перед именем строки проекта', () => {
  const ICON = 'X:\\icons\\proj.ico';
  const URL = 'data:image/png;base64,AAAA';
  const projects = [{ ...AGGREGATOR_PROJECTS[0], icon: ICON }];
  const html = (extra) => renderProjectRows(projects, '', null, null, null, extra).items[0].html;
  const own = html({ windowHost: 'win-host', configHost: 'win-host', windowIcons: new Map([[ICON, URL]]) });
  assert.ok(own.includes(`<div class="name"><img class="winicon" src="${URL}" width="16" height="16" alt="">`), own);
  // Проекты чужой машины — путь здесь не прочитается.
  const foreign = html({ windowHost: 'mac-host', configHost: 'win-host', windowIcons: new Map([[ICON, URL]]) });
  assert.ok(!foreign.includes('winicon'), foreign);
});

// Иконка проекта у строки сессии снимка (Стас 16.11.2026) — тем же путём, что
// у истории: карта трекера своей машины, путь → картинка от Rust.
test('строка сессии снимка рисует иконку своего проекта перед именем', () => {
  const ICON = 'X:\\icons\\proj.ico';
  const URL = 'data:image/png;base64,AAAA';
  const { items } = renderSnapshotRows(AGGREGATOR_SNAPSHOTS, '', {
    configHost: 'win-host', windowHost: 'win-host',
    projects: [{ path: '/home/user/projects/ccfzf', icon: ICON }],
    windowIcons: new Map([[ICON, URL]]),
  });
  const session = items.find(i => i.key === 'snap:snap-1:aaa');
  assert.ok(session.html.includes(`<div class="name"><img class="winicon" src="${URL}" width="16" height="16" alt="">`), session.html);
  const other = items.find(i => i.key === 'snap:snap-1:bbb');
  assert.ok(!other.html.includes('winicon'), other.html);
});

// Стас 16.11.2026: «в history нет иконок проектов». regroup пересобирает ответ
// из четырёх полей, и источников иконок (`projects`, `windowHosts`) в нём нет —
// поэтому карта обязана уехать в buildSessionsPayload опцией, собранной с
// полного ответа. Вычитывается настоящий regroup.
test('regroup отдаёт карту иконок с полного ответа — иначе у истории их нет', () => {
  const opts = regroupWith(false, {}, undefined, {
    windowHost: 'win-host',
    projects: [{ path: '/home/user/a', icon: 'X:\\i\\a.ico' }],
    windowHosts: [{ host: 'win-host', pid: 7, canFocus: true, headIcon: 'X:\\r\\crown.ico' }],
  });
  assert.ok(opts.icons, 'карта иконок не передана');
  assert.strictEqual(opts.icons.projects.get('/home/user/a'), 'X:\\i\\a.ico');
  assert.strictEqual(opts.icons.head, 'X:\\r\\crown.ico');
});

test('regroup доносит зелийные сессии ответа до buildSessionsPayload — иначе группы Zellij нет', () => {
  // Сторож дороги окна, а не модуля: тесты session-groups.test.js зовут
  // buildSessionsPayload с настоящим ответом и видят группу Zellij, а
  // regroup() собирал ответ заново поимённо — без `zellij`, — и в живом окне
  // группы не было никогда. Здесь вход берётся у настоящего regroup и
  // скармливается настоящему buildSessionsPayload.
  const lastState = {
    sessions: [{ id: 'a', title: 'жив', live: true }],
    zellij: [{ name: 'home', created: 50 }],
  };
  const opts = regroupWith(false, {}, undefined, lastState);
  assert.deepStrictEqual(opts.input.zellij, lastState.zellij, 'zellij потерялся по дороге');
  const out = Groups.buildSessionsPayload(opts.input, 'recent', opts);
  const z = out.groups.find(g => g.key === 'zellij');
  assert.ok(z, 'группы Zellij нет: ' + out.groups.map(g => g.key).join(' '));
  assert.deepStrictEqual(z.sessions.map(r => r.id), ['zellij:home']);
});

test('shell: признак ccfzf доезжает до кружка и строки карточки', () => {
  const row = firstRow([aggregatorSession({
    shell: true, shellCmd: 'until ! pgrep -f x; do sleep 5; done',
    agent: { state: 'idle', event: 'stop', updated: 1785870223, summary: 'жду' },
  })], { 'f8ef5e26-24b7-47f7-822c-812a5c25002a': 1785870300 });
  assert.strictEqual(row.shell, true);
  assert.strictEqual(Glyph.statusDotHtml(row), '<div class="dot shell"></div>');
  assert.match(Glyph.shellHtml(row), /shell: until ! pgrep -f x/);
});

test('shell: ответ старого ccfzf без поля — строка без признака', () => {
  const row = firstRow([aggregatorSession()]);
  assert.strictEqual(row.shell, false);
  assert.strictEqual(row.shellCmd, '');
  assert.strictEqual(Glyph.shellHtml(row), '');
});

test('regroup подаёт порядок типов из ui.json (order.types) в buildSessionsPayload', () => {
  const opts = regroupWith(true, {}, undefined, {}, { groupSessions: 'projectType', typeOrder: ['home', 'work'] });
  assert.deepStrictEqual([...opts.typeOrder], ['home', 'work']);
});

test('regroup подаёт группировку, порядок групп по статусу и режим звонка', () => {
  const config = { groupSessions: 'status', statusOrder: ['idle'] };
  const opts = regroupWith(true, {}, undefined, {}, config);
  assert.strictEqual(opts.groupBy, 'status');
  assert.deepStrictEqual([...opts.statusOrder], ['idle']);
  assert.strictEqual(opts.bellMode, 'noChildren');
  // Раскладка, а не отсев: запрос её не отменяет.
  assert.strictEqual(regroupWith(true, {}, { mode: 'sessions', query: 'x' }, {}, config).groupBy, 'status');
});

test('галки hide dimmed windows и dim stale пересылают набор панели задач сразу, hide dimmed — нет', () => {
  // Без resendWindowSets кнопки возвращались бы только на следующем такте —
  // а скрытый пикер ждёт его минутами. hide dimmed на набор больше не
  // влияет (галки независимы), и пересылать ей нечего.
  assert.match(
    SESSIONS_HTML,
    /if \(key === 'hideDimmedWindows' \|\| key === 'dimStale'\) resendWindowSets\(\);/,
    'обработчик галки не зовёт resendWindowSets для hideDimmedWindows/dimStale',
  );
  for (const [key, want] of [['hideDimmedWindows', 1], ['dimStale', 1], ['hideStale', 0], ['showAll', 0]]) {
    const r = renderChecksWith({ [key]: { list: true, statusline: true } });
    const input = r.toggleInputs.get(key);
    assert.ok(input, `галки ${key} нет в статуслайне — тест сторожит не то`);
    input.checked = false;
    input.listeners.change();
    assert.strictEqual(r.calls.resend, want, `галка ${key}: resendWindowSets зван ${r.calls.resend} раз`);
  }
});

test('щелчок hide dimmed windows не пересобирает список', () => {
  // Состав списка галка не меняет — regroup был бы пустой работой.
  const r = renderChecksWith({ hideDimmedWindows: { list: false, statusline: true } });
  const input = r.toggleInputs.get('hideDimmedWindows');
  assert.ok(input, 'галки hide dimmed windows нет в статуслайне');
  input.checked = true;
  input.listeners.change();
  assert.deepStrictEqual({ ...r.calls }, { render: 1, regroup: 0, saveUi: 1, resend: 1 });
  assert.deepStrictEqual({ ...r.ctx.uiToggles.hideDimmedWindows }, { list: true, statusline: true });
});
// ── знака «?» в строке нет ───────────────────────────────────────────────────

test('у ждущей сессии в строке нет «?», метка выкатки — сразу за именем', () => {
  const deploy = [{ target: 'nb:ccfzf-picker', branch: 'feat/x', pr: 108, since: '2026-12-05T04:00:00.000Z' }];
  const agent = { ...aggregatorSession().agent, asks: true };
  const { items, rows } = renderSessionRows({
    ok: true,
    sessions: [aggregatorSession({ title: 'asking', agent, deploy })],
  });
  // Признак доехал: по нему считаются ждущие и открывается Answer.
  assert.strictEqual(rows.find(r => r.title === 'asking').agentAsks, true);
  const { html } = items.find(i => i.html.includes('>asking<'));
  assert.ok(!html.includes('class="asks') && !html.includes('>?<'), html);
  assert.match(html, /<span class="label">asking<\/span><span class="deploy"/);
});

// ── метка выкатки: поле `deploy` от ccfzf ────────────────────────────────────

test('метка выкатки — у живого держателя; у остальных и у закрытой её нет', () => {
  const deploy = [{ target: 'nb:ccfzf-picker', branch: 'feat/x', pr: 108, since: '2026-12-05T04:00:00.000Z' }];
  const row = (n, title, extra) => aggregatorSession({
    id: `aaaa0000-0000-4000-8000-00000000003${n}`, title, window: null, windows: [], ...extra });
  const { items, rows } = renderSessionRows({
    ok: true,
    sessions: [
      row(1, 'holder', { deploy }),
      row(2, 'bystander'),
      row(3, 'finished', { deploy, live: false, pid: 0 }),
    ],
  });
  const html = title => items.find(i => i.html.includes(`<span class="label">${title}<`)).html;
  // Поле доехало и до закрытой строки: метку у неё снимает `live`.
  assert.deepStrictEqual(rows.find(r => r.title === 'finished').deploy, deploy);
  const holder = html('holder');
  assert.ok(holder.includes('class="deploy"'), holder);
  assert.ok(!html('bystander').includes('class="deploy"'), html('bystander'));
  assert.ok(html('finished').includes(' closed'), html('finished'));
  assert.ok(!html('finished').includes('class="deploy"'), html('finished'));
});

test('метка выкатки — залитый круг, не сжимается, цвета — токены', () => {
  const style = SESSIONS_HTML.match(/<style>[\s\S]*?<\/style>/)[0];
  const rule = style.match(/\.name \.deploy, \.child-dot \.deploy \{[^}]*\}/);
  assert.ok(rule, 'нет правила .name .deploy');
  assert.match(rule[0], /flex: 0 0 auto/);
  assert.match(rule[0], /border-radius: 50%/);
  assert.match(rule[0], /background: var\(--deploy\)/);
  assert.match(rule[0], /color: var\(--deploy-fg\)/);
  // Стрелка в обоих шрифтах садится ниже центра круга — сдвиг вверх держит
  // padding-bottom внутри border-box, иначе он раздул бы круг до 16px.
  assert.match(rule[0], /box-sizing: border-box/);
  assert.match(rule[0], /padding-bottom: 2px/);
  // Без обводки ножка стрелки в 1× — волосок в 0,7px рядом с жирным «?».
  assert.match(rule[0], /-webkit-text-stroke: 0\.8px var\(--deploy-fg\)/);
  // Цвет круга — одной строкой в палитре, а не тремя (по блоку на тему).
  const theme = fs.readFileSync(path.join(__dirname, '..', 'frontend-src', 'theme.css'), 'utf8');
  assert.strictEqual((theme.match(/--deploy:/g) || []).length, 1, '--deploy объявлен не один раз');
  assert.strictEqual((theme.match(/--deploy-fg:/g) || []).length, 1, '--deploy-fg объявлен не один раз');
  // Стенды — янтарный шага check, знак цвета фона; обе темы берут это через токены.
  assert.match(style, /\.deploy\.stand \{ --deploy: var\(--deploy-stand\); --deploy-fg: var\(--deploy-stand-fg\); \}/);
  assert.match(theme, /html \{[^}]*--deploy-stand: oklch\(var\(--step-lc\) 82\);[^}]*--deploy-stand-fg: var\(--bg\);/);
});

// ── сессия из git worktree ──────────────────────────────────────────────────
//
// Владельца считает агрегатор: `projectCwd`/`projectType` у сессии из worktree
// — основного проекта, а `worktree` говорит, что это worktree. Строка пикера
// своей логики про владельца не заводит, и проверяется здесь именно это: тип,
// секция и дерево head сходятся без неё.
const WT_PATH = '/home/user/projects/ccfzf-picker.bell-children';
function worktreeFamily() {
  return {
    ok: true,
    projectOwners: true,
    sessions: [
      aggregatorSession({ id: HEAD_ID, title: 'lead', mtime: 300,
        cwd: '/home/user/projects/ccfzf-picker', projectType: 'home' }),
      aggregatorSession({ id: 'aaaa0000-0000-4000-8000-000000000002', title: 'mid', mtime: 250,
        cwd: '/home/user/projects/site', projectType: 'work' }),
      aggregatorSession({ id: 'aaaa0000-0000-4000-8000-000000000003', title: 'zz-child', mtime: 200,
        cwd: WT_PATH, projectCwd: '/home/user/projects/ccfzf-picker', projectType: 'home',
        worktree: { path: WT_PATH, branch: 'feat/bell-children' },
        head: 'lead', headId: HEAD_ID }),
    ],
  };
}

test('строка сессии из worktree несёт значок, а подпись каталога — основной проект', () => {
  const { items } = renderSessionRows(worktreeFamily());
  const child = items.find(i => i.html.includes('>zz-child<'));
  assert.ok(child.html.includes('class="wtname"'), child.html);
  assert.ok(child.html.includes('Git worktree: feat/bell-children — ' + WT_PATH), child.html);
  assert.ok(child.html.includes('<div class="cwd">ccfzf-picker</div>'), child.html);
  // Полный путь worktree не пропал: он в подсказке строки, как у всех.
  // Короткий путь пишет только подсказка строки: в подсказке значка он полный.
  assert.ok(child.html.includes('~/projects/ccfzf-picker.bell-children'), child.html);
  // Сессия не из worktree — без значка.
  const parent = items.find(i => i.html.includes('>lead<'));
  assert.ok(!parent.html.includes('wtname'), parent.html);
});

test('ребёнок head в worktree встаёт под head в секции его типа', () => {
  const { items } = renderSessionRows(worktreeFamily(), '', null, null, true,
    { payload: { groupBy: 'projectType' } });
  // Секция home держит head и ребёнка подряд, ребёнок — с отступом; work —
  // своя секция, и ребёнок туда не уехал.
  const keys = items.map(i => i.key);
  const home = keys.findIndex(k => /type:home/.test(k));
  const work = keys.findIndex(k => /type:work/.test(k));
  assert.ok(home >= 0 && work >= 0, JSON.stringify(keys));
  const lead = items.findIndex(i => i.html.includes('>lead<'));
  const child = items.findIndex(i => i.html.includes('>zz-child<'));
  const mid = items.findIndex(i => i.html.includes('>mid<'));
  const sectionOf = idx => (idx > home && (work < home || idx < work) ? 'home' : 'work');
  assert.strictEqual(sectionOf(lead), 'home', JSON.stringify(keys));
  assert.strictEqual(sectionOf(child), 'home', JSON.stringify(keys));
  assert.strictEqual(sectionOf(mid), 'work', JSON.stringify(keys));
  assert.strictEqual(child, lead + 1, JSON.stringify(keys));
  assert.ok(items[child].html.includes(' tree-child'), items[child].html);
});

// Кружок дочерней строки в тихом режиме звонка гасит настоящий sessionItem, а
// не только глиф: страница обязана передать ему свой режим (решение Стаса 05.12).
test('sessionItem передаёт режим звонка в кружок дочерней строки', () => {
  // Живой родитель обязателен: сироту тихий режим не гасит. Он работает, чтобы
  // оранжевым мог быть только ребёнок.
  const child = { ok: true, sessions: [
    aggregatorSession({ headId: 'head-uuid', head: 'boss' }),
    aggregatorSession({ id: 'head-uuid', title: 'boss', agent: { state: 'active', updated: 1 } }),
  ] };
  const dotOf = (mode) => renderSessionRows(child, '', undefined, undefined, false, { bellMode: mode })
    .items.find(i => i.key.startsWith('s:f8ef5e26')).html.match(/class="dot (\w+)/)[1];
  assert.strictEqual(dotOf('all'), 'review');
  assert.strictEqual(dotOf(null), 'review');
  assert.strictEqual(dotOf('noChildren'), 'idle');
  assert.strictEqual(dotOf('off'), 'idle');
});

// Mark unread и Mark seen страницы ведут местную отметку «непросмотрено»:
// первая ставит «сейчас», вторая снимает; seen.json при этом пишется как
// раньше, а местная туда не попадает.
test('markUnread ставит местную отметку, markSeenNow снимает', async () => {
  const src = ['markUnread', 'markSeenNow', 'sendMark'].map((name) => {
    const m = SESSIONS_HTML.match(new RegExp(`\\n {2}function ${name}\\([\\w, ]*row\\) \\{[\\s\\S]*?\\n {2}\\}\\n`));
    assert.ok(m, `${name} не найдена в sessions.html — тест сторожит не то`);
    return m[0];
  }).join('\n');
  const saved = [];
  const ctx = {
    phoneList: () => false,
    localUnread: {},
    Date,
    Math,
    markSeen: (id, at) => { saved.push([id, at]); return Promise.resolve(); },
    regroup: () => {},
    // Окон нет и менеджера нет — просьбе уйти некуда, остаётся местная отметка.
    window: { SessionWindows: { unreadTargets: () => [] } },
    lastState: {},
    CONFIG: {},
    managerReachable: () => false,
  };
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  const before = Math.floor(Date.now() / 1000);
  vm.runInContext("markUnread({ id: 'a', lastActivity: 500 })", ctx);
  assert.ok(ctx.localUnread.a >= before, 'местная отметка не поставлена');
  assert.deepStrictEqual(saved[0], ['a', 499], 'отмотка взгляда пропала');
  vm.runInContext("markSeenNow({ id: 'a', lastActivity: 500 })", ctx);
  assert.ok(!('a' in ctx.localUnread), 'Mark seen не снял местную отметку');
});

test('местная отметка доезжает до строки через payloadSource', () => {
  const src = Groups.payloadSource({ sessions: [aggregatorSession()] }, {}, { 'f8ef5e26-24b7-47f7-822c-812a5c25002a': 1785870400 });
  const row = buildSessionsPayload(src, 'cost').groups[0].sessions[0];
  assert.strictEqual(row.unreadAt, 1785870400);
  assert.strictEqual(row.agentMarkedUnread, true);
});

// ── буква модели исполнителя ─────────────────────────────────────────────────

test('модель исполнителя доезжает от ответа агрегатора до буквы под id', () => {
  const base = aggregatorSession().agent;
  const withModel = (model, family) => ({ ...base, model, modelFamily: family });
  const { items, rows } = renderSessionRows({
    ok: true,
    sessions: [
      aggregatorSession({ id: 'aaaa0000-0000-4000-8000-000000000031', title: 'lead',
        leaf: false, agent: withModel('claude-opus-5-5', 'opus') }),
      aggregatorSession({ id: 'aaaa0000-0000-4000-8000-000000000032', title: 'coordinator',
        leaf: false, headId: 'aaaa0000-0000-4000-8000-000000000031', head: 'lead',
        agent: withModel('claude-sonnet-5-5', 'sonnet') }),
      aggregatorSession({ id: 'aaaa0000-0000-4000-8000-000000000033', title: 'executor',
        leaf: true, headId: 'aaaa0000-0000-4000-8000-000000000032', head: 'coordinator',
        agent: withModel('claude-opus-5-5[1m]', 'opus') }),
      // Старый агрегатор: `leaf` нет — исполнителя не угадываем.
      aggregatorSession({ id: 'aaaa0000-0000-4000-8000-000000000034', title: 'legacy',
        headId: 'aaaa0000-0000-4000-8000-000000000032', head: 'coordinator',
        agent: withModel('claude-sonnet-5-5', 'sonnet') }),
    ],
  }, '', { showPaths: true, showPrompt: true, showId: true, showModel: true });
  const html = title => items.find(i => i.html.includes(`<span class="label">${title}<`)).html;
  const row = rows.find(r => r.title === 'executor');
  assert.strictEqual(row.leaf, true);
  assert.strictEqual(row.agentModel, 'claude-opus-5-5[1m]');
  assert.strictEqual(row.agentModelFamily, 'opus');
  // Под id: строка имени кончается id, а буква плавает перед первой строкой
  // тела — каталогом. Стоимость плавает следом и встаёт левее буквы: второй
  // float уезжает влево от первого (`$3 O`), потому в разметке она после.
  assert.match(html('executor'),
    /<span class="sid">[^<]*<\/span><\/div><span class="model" title="Model: claude-opus-5-5\[1m\]">O<\/span><span class="cost">\$3<\/span><div class="cwd">/);
  for (const title of ['lead', 'coordinator', 'legacy']) {
    assert.ok(!html(title).includes('class="model"'), title);
  }
});

test('буква модели снимается галкой, а без тела строки встаёт в строку имени после id', () => {
  const agent = { ...aggregatorSession().agent, model: 'claude-sonnet-5-5', modelFamily: 'sonnet' };
  const state = {
    ok: true,
    sessions: [aggregatorSession({ id: 'aaaa0000-0000-4000-8000-000000000041', title: 'executor',
      leaf: true, headId: 'aaaa0000-0000-4000-8000-000000000040', head: 'lead', agent })],
  };
  const off = renderSessionRows(state, '', { showPaths: true, showPrompt: true, showModel: false }).items;
  assert.ok(!off[off.length - 1].html.includes('class="model"'));
  // Тела нет (каталог, запрос и ответ выключены): плавающая буква выросла
  // бы новой строкой, поэтому она в строке имени — вплотную за id.
  const bare = renderSessionRows(state, '', { showId: true, showModel: true, showCost: false }).items;
  const html = bare.find(i => i.html.includes('>executor<')).html;
  assert.match(html, /<span class="sid">[^<]*<\/span><span class="model" title="Model: claude-sonnet-5-5">S<\/span><\/div><\/div>/);
});

// ── стоимость в правом углу ──────────────────────────────────────────────────

function costState(extra) {
  return {
    ok: true,
    sessions: [aggregatorSession(Object.assign({
      id: 'aaaa0000-0000-4000-8000-000000000051', title: 'lead',
      agent: { ...aggregatorSession().agent, model: 'claude-opus-5-5', modelFamily: 'opus' },
    }, extra))],
  };
}

test('стоимость head с деревом стоит в углу под id, а в колонке usage её нет', () => {
  const { items } = renderSessionRows(
    costState({ treeCostUsd: 28.4 }), '', { showPaths: true, showId: true, showCost: true, showContext: true });
  const html = items.find(i => i.html.includes('>lead<')).html;
  // Плавает перед телом; head — не исполнитель, буквы модели у неё нет.
  assert.match(html, /<span class="sid">[^<]*<\/span><\/div><span class="cost">\$3 · <span class="sigma">Σ<\/span>\$28<\/span><div class="cwd">/);
  // Колонка держит контекст, и стоимость там не задвоилась.
  const usage = html.match(/<div class="usage">.*?<\/div>/)[0];
  assert.doesNotMatch(usage, /\$|Σ|class="cost"/);
  assert.match(usage, /41%/);
  assert.strictEqual((html.match(/class="cost"/g) || []).length, 1);
});

test('нижняя граница суммы доезжает до угла как Σ≥', () => {
  const { items } = renderSessionRows(
    costState({ treeCostUsd: 28, treeCostLowerBound: true }), '', { showPaths: true, showCost: true });
  assert.match(items.find(i => i.html.includes('>lead<')).html, /<span class="cost">\$3 · <span class="sigma">Σ≥<\/span>\$28<\/span>/);
});

test('у исполнителя стоимость стоит рядом с буквой модели: $N, потом буква', () => {
  const agent = { ...aggregatorSession().agent, model: 'claude-sonnet-5-5', modelFamily: 'sonnet' };
  const state = {
    ok: true,
    sessions: [aggregatorSession({ id: 'aaaa0000-0000-4000-8000-000000000061', title: 'executor',
      leaf: true, headId: 'aaaa0000-0000-4000-8000-000000000060', head: 'lead', agent })],
  };
  // Тела нет: оба в строке имени после id, и порядок там прямой.
  const bare = renderSessionRows(state, '', { showId: true, showModel: true, showCost: true }).items;
  assert.match(bare.find(i => i.html.includes('>executor<')).html,
    /<span class="sid">[^<]*<\/span><span class="cost">\$3<\/span><span class="model" title="Model: claude-sonnet-5-5">S<\/span><\/div><\/div>/);
  // Тело есть: плавающие, буква раньше — глазом стоимость левее.
  const body = renderSessionRows(state, '', { showPaths: true, showId: true, showModel: true, showCost: true }).items;
  assert.match(body.find(i => i.html.includes('>executor<')).html,
    /<\/div><span class="model"[^>]*>S<\/span><span class="cost">\$3<\/span><div class="cwd">/);
});

test('строка без тела: стоимость встаёт в строку имени после id', () => {
  const { items } = renderSessionRows(
    costState({ treeCostUsd: 28.4 }), '', { showId: true, showCost: true });
  assert.match(items.find(i => i.html.includes('>lead<')).html,
    /<span class="sid">[^<]*<\/span><span class="cost">\$3 · <span class="sigma">Σ<\/span>\$28<\/span><\/div><\/div>/);
});

test('галка showCost снимает стоимость из угла целиком, и Σ тоже', () => {
  const { items } = renderSessionRows(
    costState({ treeCostUsd: 28.4 }), '', { showPaths: true, showId: true, showCost: false, showContext: true });
  const html = items.find(i => i.html.includes('>lead<')).html;
  assert.doesNotMatch(html, /class="cost"|Σ|\$\d/);
  assert.match(html, /<div class="usage">/);
});

test('галка модели включена по умолчанию в обоих окнах', () => {
  // Умолчания живут в двух окнах; для старого ui.json без ключа normalizeUiState
  // берёт именно их, то есть на машинах буква появится сама.
  for (const [name, html] of [['sessions.html', SESSIONS_HTML], ['settings.html', SETTINGS_HTML]]) {
    assert.match(html, /\n\s+showModel: \{ list: true, statusline: false \},/, name);
  }
});

test('compact children: у ребёнка head нет ответа, проект в конце строки имени', () => {
  const state = {
    ok: true,
    sessions: [
      aggregatorSession({ id: 'aaaa0000-0000-4000-8000-000000000071', title: 'lead' }),
      aggregatorSession({ id: 'aaaa0000-0000-4000-8000-000000000072', title: 'executor',
        headId: 'aaaa0000-0000-4000-8000-000000000071', head: 'lead' }),
    ],
  };
  const flags = { showPaths: true, showPrompt: true, showAnswer: true };
  const html = (items, title) => items.find(i => i.html.includes(`>${title}<`)).html;
  const draw = (childRows, extraFlags = {}, st = state) =>
    renderSessionRows(st, '', { ...flags, ...extraFlags }, null, false, { childRows }).items;
  const on = draw('compact');
  const child = html(on, 'executor');
  assert.match(child, /class="row session[^"]* compact/);
  assert.doesNotMatch(child, /class="summary"|<div class="cwd">/);
  assert.match(child, /<span class="cwd">[^<]+<\/span><\/div>/);
  // С id проект стоит перед ним: id остаётся у правого края.
  const withId = html(draw('compact', { showId: true }), 'executor');
  assert.match(withId, /<span class="cwd">[^<]+<\/span><span class="sid">/);
  // Без тела буква модели по-прежнему вплотную за id.
  const agent = { ...aggregatorSession().agent, model: 'claude-sonnet-5-5', modelFamily: 'sonnet' };
  const bare = draw('compact', { showPrompt: false, showId: true, showModel: true, showCost: false },
    { ok: true, sessions: [aggregatorSession({
      id: 'aaaa0000-0000-4000-8000-000000000073', title: 'leafy', leaf: true,
      headId: 'aaaa0000-0000-4000-8000-000000000071', head: 'lead', agent })] });
  assert.match(html(bare, 'leafy'), /<span class="sid">[^<]*<\/span><span class="model"[^>]*>S<\/span><\/div><\/div>/);
  // Родитель и строки в положении `full` — как были.
  assert.doesNotMatch(html(on, 'lead'), / compact|<span class="cwd">/);
  const off = draw('full');
  assert.doesNotMatch(html(off, 'executor'), / compact|<span class="cwd">/);
});

// ── Дети head одной строкой (`minimal`) ────────────────────────────────────

const FAMILY = (() => {
  const id = n => `bbbb0000-0000-4000-8000-00000000000${n}`;
  const child = (n, title, head, more = {}) => aggregatorSession({
    id: id(n), title, headId: id(head), head: 'x', ...more });
  return {
    id,
    state: { ok: true, sessions: [
      aggregatorSession({ id: id(1), title: 'lead' }),
      child(2, 'coord', 1),
      child(3, 'executor', 2, { deploy: [{ target: 'nb:picker', branch: 'feat/x' }] }),
      // Родителя в списке нет — стоит сам.
      child(4, 'orphan', 9),
    ] },
  };
})();

function drawFamily(extra = {}, { query = '', tree = false, flags = {} } = {}) {
  return renderSessionRows(FAMILY.state, query, { showPaths: true, ...flags }, null, tree,
    { childRows: 'minimal', ...extra });
}
const stripOf = drawn => drawn.items.find(i => i.html.includes('child-strip'));
const namesOf = drawn => drawn.rows.filter(r => r.title).map(r => r.title).sort();

test('minimal: дети и внуки head — одна строка кружков, сирота стоит сжатой строкой', () => {
  const drawn = drawFamily();
  assert.deepStrictEqual(namesOf(drawn), ['lead', 'orphan']);
  const { html } = stripOf(drawn);
  assert.strictEqual(html.match(/class="child-dot"/g).length, 2);
  assert.strictEqual(html.match(/class="dot /g).length, 2);
  assert.strictEqual(html.match(/class="deploy"/g).length, 1);
  assert.match(html, /title="coord"/);
  // Треугольника нет: состояние и действие — в подсказке строки.
  assert.doesNotMatch(html, /[▸▾]/);
  assert.match(html, /title="Child sessions hidden - click or Enter to show them"/);
  assert.doesNotMatch(html, /class="name"|class="meta"|winicon/);
  // Строка стоит сразу под своим head и занимает одну позицию в rows.
  const at = drawn.rows.findIndex(r => r.kind === 'child-strip');
  assert.strictEqual(drawn.rows[at - 1].title, 'lead');
  assert.match(drawn.items.find(i => i.html.includes('>orphan<')).html, / compact/);
  // Счёт секции от сворачивания не меняется.
  assert.match(drawn.items[0].html, /- 4</);
});

test('minimal: развёрнутый head показывает детей сжатыми строками под строкой кружков', () => {
  const drawn = drawFamily({ expandedChildren: new Set([FAMILY.id(1)]) }, { tree: true });
  assert.match(stripOf(drawn).html, /title="Child sessions shown below - click or Enter to hide them"/);
  assert.match(stripOf(drawn).html, /style="--depth: 1"/);
  const at = drawn.rows.findIndex(r => r.kind === 'child-strip');
  assert.deepStrictEqual(drawn.rows.slice(at + 1, at + 3).map(r => r.title), ['coord', 'executor']);
  assert.match(drawn.items.find(i => i.html.includes('>executor<')).html, / compact/);
});

test('minimal: под запросом ничего не свёрнуто', () => {
  const drawn = drawFamily({}, { query: 'e' });
  assert.strictEqual(stripOf(drawn), undefined);
  assert.match(drawn.items.find(i => i.html.includes('>executor<')).html, / compact/);
});

test('minimal: погашенный head гасит и строку детей', () => {
  const state = { ok: true, sessions: FAMILY.state.sessions.map(s => (s.title === 'lead'
    ? { ...s, agent: { ...s.agent, updated: NOW - 100 * 3600 }, updated: NOW - 100 * 3600 } : s)) };
  const drawn = renderSessionRows(state, '', { showPaths: true },
    { enabled: true, sessionHours: 2, projectHours: 24, opacity: 0.5 }, false, { childRows: 'minimal' });
  assert.match(drawn.items.find(i => i.html.includes('>lead<')).html, / stale/);
  assert.match(stripOf(drawn).html, /child-strip stale/);
});

test('minimal: Enter на строке детей разворачивает и сворачивает, а действий у неё нет', () => {
  const ctx = {
    phoneList: () => false,
    rows: [{ kind: 'child-strip', key: 'h', cwd: '/x', children: [] }], active: 0,
    expandedChildren: new Set(), render: () => {},
    actionsFor: () => { throw new Error('строка детей дошла до действий'); },
  };
  vm.createContext(ctx);
  vm.runInContext(pageFunctions('choose(opts = {})', 'runAction(row, id)'), ctx, { filename: 'sessions.html' });
  vm.runInContext('runAction(rows[0], "open"); choose();', ctx);
  assert.ok(ctx.expandedChildren.has('h'));
  vm.runInContext('choose();', ctx);
  assert.strictEqual(ctx.expandedChildren.size, 0);
});

test('уровень дерева — кружок плюс зазор строки, свои у карточки широкой раскладки', () => {
  // Кружок ребёнка стоит на левом крае текста родителя (Стас 22.12): отступ
  // обязан считаться из тех же чисел, что кружок и зазор, а не литералом.
  assert.match(SESSIONS_HTML, /\.row\.tree-child, \.row\.child-strip, \.subagent-row \{\s*margin-left: calc\(var\(--depth\) \* \(var\(--dot-size\) \+ var\(--row-gap\)\)\);/);
  assert.match(SESSIONS_HTML, /#list\.blocks \.row\.session, #list\.blocks \.row\.child-strip, #list\.blocks \.subagent-row \{\s*--row-gap: 8px; --row-pad: 12px;/);
  assert.match(SESSIONS_HTML, /\.row \{\s*display: flex; align-items: center; gap: var\(--row-gap\);\s*padding: 7px var\(--row-pad\);/);
  assert.match(SESSIONS_HTML, /width: var\(--dot-size\); height: var\(--dot-size\)/);
});

// ── Субагенты — строки под родителем, только для информации ─────────────────

const SUBS = [
  { id: 'a1', description: 'Zebra scan', model: 'claude-opus-5-5', state: 'done', costUsd: 4.48 },
  { id: 'a2', description: 'Yak check', model: 'claude-sonnet-5-5', state: 'active' },
];

/** Семья из headFamily, где у head есть субагенты. */
function familyWithSubagents(subagents = SUBS, extra = {}) {
  const state = headFamily();
  state.sessions[0] = aggregatorSession({ id: HEAD_ID, title: 'lead', mtime: 300, subagents, ...extra });
  return state;
}

// Строки сессий и субагентов в порядке списка, без заголовков секций.
const listKeys = items => items.map(i => i.key).filter(k => /^sa?:/.test(k));
const subItems = items => items.filter(i => i.key.startsWith('sa:'));

test('строки субагентов идут сразу под родителем и до детей дерева', () => {
  const { items, rows } = renderSessionRows(familyWithSubagents(), '', null, null, true);
  const lead = `s:${HEAD_ID}`;
  assert.deepStrictEqual(listKeys(items), [
    lead, `sa:${lead}:a1`, `sa:${lead}:a2`,
    's:aaaa0000-0000-4000-8000-000000000003', 's:aaaa0000-0000-4000-8000-000000000002',
  ]);
  // Стрелки, хоткеи и действия ходят по `rows` — субагентов там нет.
  assert.deepStrictEqual(rows.filter(r => r.id).map(r => r.title), ['lead', 'zz-child', 'mid']);
  // `data-index` — номер строки родителя, отступ — уровнем глубже него.
  const parent = rows.findIndex(r => r.id === HEAD_ID);
  for (const item of subItems(items)) {
    assert.ok(item.html.includes(`data-index="${parent}"`), item.html);
    assert.ok(item.html.includes('style="--depth: 1"'), item.html);
  }
});

test('субагенты ребёнка дерева стоят уровнем глубже самого ребёнка', () => {
  const state = headFamily();
  state.sessions[2] = aggregatorSession({ id: 'aaaa0000-0000-4000-8000-000000000003', title: 'zz-child',
    mtime: 200, head: 'lead', headId: HEAD_ID, subagents: SUBS });
  const { items } = renderSessionRows(state, '', null, null, true);
  assert.ok(subItems(items)[0].html.includes('style="--depth: 2"'), subItems(items)[0].html);
});

test('строки субагентов есть и без режима иерархии, а галка cost снимает их деньги', () => {
  const { items } = renderSessionRows(familyWithSubagents());
  const lead = `s:${HEAD_ID}`;
  assert.deepStrictEqual(listKeys(items).slice(0, 3), [lead, `sa:${lead}:a1`, `sa:${lead}:a2`]);
  assert.ok(subItems(items)[0].html.includes('style="--depth: 1"'));
  assert.ok(subItems(items)[0].html.includes('≈$4.48'));
  const off = renderSessionRows(familyWithSubagents(), '', { showCost: false });
  assert.ok(!subItems(off.items)[0].html.includes('≈$'), subItems(off.items)[0].html);
});

test('строки субагентов идут один раз после последней карточки родителя', () => {
  const windows = ['win-host', 'mac-host'].map(host => ({ title: 'lead', host, lastSeen: 2, focusedAt: 2 }));
  const { items, rows } = renderSessionRows(familyWithSubagents(SUBS, { windows }));
  const keys = listKeys(items);
  const cards = keys.filter(k => k.startsWith(`s:${HEAD_ID}`));
  assert.strictEqual(cards.length, 2, `ждали две карточки: ${keys}`);
  assert.strictEqual(subItems(items).length, 2, `субагенты задвоились: ${keys}`);
  const last = keys.indexOf(cards[1]);
  assert.deepStrictEqual(keys.slice(last + 1, last + 3), [`sa:${cards[1]}:a1`, `sa:${cards[1]}:a2`]);
  const index = Number(subItems(items)[0].html.match(/data-index="(\d+)"/)[1]);
  assert.strictEqual(rows[index].id, HEAD_ID);
});

test('субагенты сверх восьми уходят в строку «ещё N» под показанными', () => {
  const many = Array.from({ length: 10 }, (_, i) => ({ id: `a${i}`, description: `task ${i}` }));
  const { items } = renderSessionRows(familyWithSubagents(many));
  const keys = subItems(items).map(i => i.key.split(':').pop());
  assert.deepStrictEqual(keys, ['a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9', 'more']);
  assert.ok(subItems(items).at(-1).html.includes('+2 more'));
});

test('субагент не ищется по описанию, а с найденным родителем виден', () => {
  assert.deepStrictEqual(listKeys(renderSessionRows(familyWithSubagents(), 'Zebra').items), []);
  assert.strictEqual(subItems(renderSessionRows(familyWithSubagents(), 'lead').items).length, 2);
});

test('строки субагентов гаснут вместе с погашенным родителем и только с ним', () => {
  const stale = { enabled: true, sessionHours: 2, projectHours: 24, opacity: 0.5 };
  const old = renderSessionRows(familyWithSubagents(SUBS, { agent: null, mtime: NOW - 3 * 3600 }), '', null, stale);
  assert.ok(old.items.find(i => i.key === `s:${HEAD_ID}`).html.includes(' stale'), 'родитель не погашен');
  for (const item of subItems(old.items)) assert.match(item.html, /class="subagent-row (running|done) stale"/, item.html);
  // Свежий родитель и снятая галка dim stale: строки субагентов не тускнеют.
  const fresh = renderSessionRows(familyWithSubagents(SUBS, { agent: null, mtime: NOW - 60 }), '', null, stale);
  for (const item of subItems(fresh.items)) assert.ok(!item.html.includes('stale'), item.html);
  const off = renderSessionRows(familyWithSubagents(SUBS, { agent: null, mtime: NOW - 3 * 3600 }), '', { dimStale: false }, stale);
  for (const item of subItems(off.items)) assert.ok(!item.html.includes('stale'), item.html);
  // «+N more» гаснет так же, как строки над ним.
  const many = Array.from({ length: 10 }, (_, i) => ({ id: `a${i}` }));
  const more = renderSessionRows(familyWithSubagents(many, { agent: null, mtime: NOW - 3 * 3600 }), '', null, stale);
  assert.match(subItems(more.items).at(-1).html, /class="subagent-row more stale"/);
  // CSS: класс без правила ничего не гасит.
  assert.match(SESSIONS_HTML, /\.subagent-row\.stale \{ opacity: var\(--stale-opacity, 0\.5\); \}/);
});

test('законченный субагент тускл, как погашенная строка, а работающий — нет', () => {
  // Одного цвета мало: законченные строки читались как активные (Стас, 19.12).
  const done = /\.subagent-row\.done \{ opacity: var\(--stale-opacity, 0\.5\); \}/;
  assert.match(SESSIONS_HTML, done, 'законченная строка не приглушена');
  assert.match(SESSIONS_HTML, /\.subagent-row\.done:hover \{ opacity: 1; \}/, 'наведение не возвращает строку');
  assert.ok(SESSIONS_HTML.search(done) < SESSIONS_HTML.indexOf('.subagent-row.dim-other {'),
    'гашение по проекту должно быть главнее');
  // Ни одно правило с opacity не достаёт работающую строку и «+N more».
  const style = SESSIONS_HTML.match(/<style>([\s\S]*?)<\/style>/)[1].replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [, selectors, body] of style.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!body.includes('opacity')) continue;
    for (const selector of selectors.split(',').filter(s => s.includes('.subagent-row'))) {
      assert.match(selector, /\.(done|stale|dim-other)\b/, `opacity достаётся работающей строке: ${selector.trim()}`);
    }
  }
});

test('свёрнутая секция прячет субагентов вместе с родителем', () => {
  const open = renderSessionRows(familyWithSubagents(), '', null, null, true);
  const section = open.rows.find(r => r.id === HEAD_ID).panel;
  const closed = renderSessionRows(familyWithSubagents(), '', null, null, true,
    { collapsed: { [section]: true } });
  assert.deepStrictEqual(listKeys(closed.items), []);
});

// Обработчик списка, вычитанный из страницы, по имени события. `node` — строка
// субагента: она отвечает только на селектор, который её называет.
function onSubagentRow(event, ctxExtra, flags = {}) {
  const source = SESSIONS_HTML.match(
    new RegExp(`\\n {2}list\\.addEventListener\\('${event}',[\\s\\S]*?\\n {2}\\}\\);\\n`),
  );
  assert.ok(source, `обработчик ${event} не найден в sessions.html — тест сторожит не то`);
  const calls = [];
  const node = { dataset: { index: '4' } };
  const ctx = {
    phoneList: () => false,
    menuOpen: false,
    suppressClick: false,
    CONFIG: {},
    active: 0,
    rows: [],
    paint: () => calls.push('paint'),
    openMenu: () => calls.push('openMenu'),
    openAnswers: () => calls.push('openAnswers'),
    choose: () => calls.push('choose'),
    runAction: (row, id) => calls.push(`runAction:${id}`),
    markToggleId: () => 'mark-seen',
    window: { OpenTransport: { noAutoplaceWanted: () => false } },
    list: { addEventListener: (name, fn) => { ctx.handler = fn; } },
    ...ctxExtra,
  };
  vm.createContext(ctx);
  vm.runInContext(source[0], ctx, { filename: 'sessions.html' });
  ctx.handler({
    ...flags,
    preventDefault: () => calls.push('preventDefault'),
    target: { closest: sel => (sel.split(',').map(x => x.trim()).includes('.subagent-row') ? node : null) },
  });
  return { calls, active: ctx.active };
}

test('клик по строке субагента — тот же выбор, что у родителя', () => {
  assert.deepStrictEqual(onSubagentRow('click'), { calls: ['choose'], active: 4 });
  const shifted = onSubagentRow('click', {}, { shiftKey: true });
  assert.deepStrictEqual(shifted, { calls: ['runAction:mark-seen'], active: 4 });
});

test('правый клик по строке субагента меню не открывает', () => {
  assert.deepStrictEqual(onSubagentRow('contextmenu'), { calls: ['preventDefault'], active: 0 });
});

test('гашение по проекту гасит строки субагентов вместе с родителем', () => {
  const toggled = node => {
    node.classList = { toggle: (name, on) => { node[name] = on; } };
    return node;
  };
  const parents = [toggled({}), toggled({})];
  const subs = [toggled({ dataset: { index: '1' } }), toggled({ dataset: { index: '0' } })];
  const ctx = {
    phoneList: () => false,
    rows: [], active: 0, hoverProjectCwd: '', toggles: {}, HEADER_KINDS: new Set(),
    window: { ProjectDim: { dimCwd: () => '/x', dimsForHover: () => [false, true] } },
    list: { querySelectorAll: sel => (sel === '.row' ? parents : subs) },
  };
  vm.createContext(ctx);
  vm.runInContext(`${pageFunctions('paintProjectDim()')}
    paintProjectDim();`, ctx, { filename: 'sessions.html' });
  assert.deepStrictEqual(subs.map(n => n['dim-other']), [true, false]);
});

test('snooze: бейдж оставшегося времени и заголовок sublist-group рисуются в списке', () => {
  const until = NOW + 6300; // 1h 45m
  const snoozeResolved = SessionSnooze.resolveSnoozed(
    [{ id: 'sn-1', title: 'sn-1', live: true }],
    { active: { 'sn-1': until }, woken: {} },
    NOW,
  );
  const state = {
    ok: true,
    seen: {},
    sessions: [
      aggregatorSession({ id: 'live-1', title: 'live-1', live: true }),
      aggregatorSession({ id: 'sn-1', title: 'sn-1', live: true }),
    ],
  };
  const { items } = renderSessionRows(state, '', { showPaths: true, dimStale: true }, false,
    { enabled: true, sessionHours: 2, compactMinutes: 10, projectHours: 24, opacity: 0.5 }, {
      snoozeResolved,
      sublistCollapsed: { snoozed: false },
      payload: { isSnoozed: r => snoozeResolved.snoozedIds.has(r.id) },
    });
  const header = items.find(i => i.key === 'sg:snoozed');
  assert.ok(header, 'нет заголовка sublist-group');
  assert.ok(header.html.includes('▾ Snoozed - 1'), header.html);
  const snRow = items.find(i => i.key === 's:sn-1');
  assert.ok(snRow, 'нет строки отложенной сессии');
  assert.ok(snRow.html.includes(' stale'), 'отложенная строка должна быть погашена');
  assert.ok(snRow.html.includes('class="snooze-until"'), snRow.html);
  assert.ok(snRow.html.includes('>1h 45m<'), snRow.html);
  assert.ok(snRow.html.includes('title="Snoozed until '), snRow.html);
});

test('snooze: второй экран меню, команды сохранения и событие snooze-due связаны на странице', () => {
  assert.match(SESSIONS_HTML, /invoke\('load_snooze'\)/);
  assert.match(SESSIONS_HTML, /invoke\('save_snooze'/);
  assert.match(SESSIONS_HTML, /listen\('snooze-due'/);
  assert.match(SESSIONS_HTML, /function renderSnoozeMenu\(data\)/);
  assert.match(SESSIONS_HTML, /menuActions\.findIndex\(a => a\.key === key\)/);
  // Ветка поля custom-срока стоит раньше стрелок, цифр и «назад», иначе они съели бы набор.
  const custom = SESSIONS_HTML.indexOf("actionsList.querySelector('#snooze-custom-input')");
  assert.ok(custom > 0 && custom < SESSIONS_HTML.indexOf("if (e.key === 'ArrowDown') { e.preventDefault(); moveMenu(1); }"));
  // На заголовке sublist-group контекстное меню не открывается.
  assert.match(SESSIONS_HTML, /session\.kind === 'section' \|\| session\.kind === 'sublist-group'/);
});

test('auto extend: бейдж оставшегося времени рисуется для ручного срока и не рисуется для автоматического', () => {
  const until = NOW + 3 * 3600 + 40 * 60;
  const state = {
    ok: true,
    seen: {},
    sessions: [
      aggregatorSession({ id: 'ae-manual', title: 'manual', live: true, source: 'remote-host', autoExtend: true }),
      aggregatorSession({ id: 'ae-auto', title: 'auto-child', live: true, source: 'remote-host', autoExtend: true }),
    ],
  };
  const autoExtendState = SessionAutoExtend.normalizeAutoExtendState({ active: { 'ae-manual': until } });
  const { items } = renderSessionRows(state, '', { showPaths: true }, null, false, { autoExtendState });
  const manualRow = items.find(i => i.key === 's:ae-manual');
  const autoRow = items.find(i => i.key === 's:ae-auto');
  assert.ok(manualRow.html.includes('class="extend-until"'), manualRow.html);
  assert.ok(manualRow.html.includes('3h 40m'), manualRow.html);
  assert.ok(manualRow.html.includes('title="Auto extend until '), manualRow.html);
  assert.ok(!autoRow.html.includes('class="extend-until"'), 'автоматический родитель-ребёнок метку срока не рисует');

  // В карточках метка тоже рисуется.
  const { items: cardItems } = renderSessionRows(state, '', { showPaths: true }, null, false, {
    autoExtendState,
    cards: true,
  });
  const manualCard = cardItems.find(i => i.key === 's:ae-manual');
  assert.ok(manualCard.html.includes('class="extend-until"'), manualCard.html);
});

test('auto extend: второй экран меню, команды сохранения и sendWindowSets связаны на странице', () => {
  assert.match(SESSIONS_HTML, /invoke\('load_auto_extend'\)/);
  assert.match(SESSIONS_HTML, /invoke\('save_auto_extend'/);
  assert.match(SESSIONS_HTML, /function renderAutoExtendMenu\(data\)/);
  assert.match(SESSIONS_HTML, /function openAutoExtendCustom\(\)/);
  assert.match(SESSIONS_HTML, /actionsList\.querySelector\('#auto-extend-custom-input'\)/);
  // Ветка custom-ввода стоит раньше стрелок и навигации меню.
  const custom = SESSIONS_HTML.indexOf("actionsList.querySelector('#auto-extend-custom-input')");
  assert.ok(custom > 0 && custom < SESSIONS_HTML.indexOf("if (e.key === 'ArrowDown') { e.preventDefault(); moveMenu(1); }"));
  // sendWindowSets строит rows и при cacheWarnMinutes === 0, если есть autoExtend.
  assert.match(SESSIONS_HTML, /CONFIG\.cacheWarnMinutes > 0 \|\| wakes\.length > 0 \|\| hideOn \|\| hasAutoExtend/);
});

// Статус задачи в списке (`taskStatus` из --state, вид - `taskStatusList`).
const TASK_STATUS = { name: 'Решить', turn: 'you', confidence: 0.93, at: '2026-12-26T10:00:00Z' };
const statusRow = (way, over = {}, toggles = { showAnswer: true, showTask: true }, extra = {}) => {
  const state = { ok: true, sessions: [aggregatorSession({ agent: { state: 'idle', summary: 'сделано' }, ...over })] };
  return renderSessionRows(state, '', { ...toggles }, null, false, { taskStatusList: way, ...extra })
    .items.find(i => i.key.startsWith('s:')).html;
};
const CHILD = { headId: 'aaaa0000-0000-4000-8000-000000000040', head: 'lead' };
const TITLE = { showAnswer: true, showTask: true, showTaskTitle: true };
const VAULT_TASK = { task: { text: 'Задача про тесты', vault: 'home' } };
const nameLine = html => html.slice(html.indexOf('<div class="name">'), html.indexOf('</div>', html.indexOf('<div class="name">')));
const metaLine = html => html.slice(html.indexOf('<div class="meta">'));

test('статус задачи: метка после имени, до задачи; в строке с заголовком - в первой строке', () => {
  const extra = { childRows: 'compact' };
  for (const [over, toggles] of [[{}, undefined], [CHILD, undefined], [VAULT_TASK, TITLE], [{ agent: {} }, undefined]]) {
    const html = statusRow('name', { ...over, taskStatus: TASK_STATUS }, toggles, extra);
    assert.match(nameLine(html), /<span class="tstat turn-c-amber" title="Решить · 0\.93">Решить<\/span>/, html);
    assert.strictEqual(html.split('tstat').length, 2, 'метка одна');
  }
  const named = statusRow('name', { ...VAULT_TASK, taskStatus: TASK_STATUS });
  assert.ok(named.indexOf('class="label"') < named.indexOf('tstat') && named.indexOf('tstat') < named.indexOf('class="task'), named);
});

const YOU = '<span class="tstat turn-c-amber" title="Решить · 0\\.93">Решить</span>';
const mark = html => new RegExp(html);
const count = html => html.split('class="tstat ').length - 1;

test('статус задачи после проекта: в строке проекта, в ответе и колонках метки нет', () => {
  for (const toggles of [{ showPaths: true, showAnswer: true }, { showPaths: true, showAnswer: false }]) {
    const html = statusRow('answer', { cwd: '/tmp/probe', title: 'Имя', taskStatus: TASK_STATUS }, toggles);
    assert.match(html, mark(`<div class="cwd">probe · ${YOU}</div>`), html);
    assert.strictEqual(count(html), 1);
  }
  const answered = statusRow('answer', { taskStatus: TASK_STATUS }, { showPaths: true, showAnswer: true });
  assert.match(answered, /<div class="summary">сделано<\/div>/);
});

test('статус задачи после проекта: в строке с заголовком - в конце второй строки', () => {
  const html = statusRow('answer', { ...VAULT_TASK, cwd: '/tmp/probe', title: 'Имя', taskStatus: TASK_STATUS },
    { ...TITLE, showPaths: true });
  assert.match(html, mark(`<span class="proj">probe</span> · ${YOU}</div>`), html);
  assert.strictEqual(count(html), 1);
});

test('статус задачи после проекта: у сжатого ребёнка и находки - в строке имени, не в колонках', () => {
  const compact = statusRow('answer', { ...CHILD, cwd: '/tmp/probe', title: 'Имя', taskStatus: TASK_STATUS },
    { showPaths: true, showAnswer: true }, { childRows: 'compact' });
  const found = statusRow('answer', { cwd: '/tmp/probe', title: 'Имя', taskStatus: TASK_STATUS },
    { showPaths: true }, { found: { role: 'user', snippet: 'фрагмент' } });
  for (const html of [compact, found]) {
    assert.match(nameLine(html), mark(`<span class="cwd">probe · ${YOU}</span>`), html);
    assert.doesNotMatch(metaLine(html), /tstat/);
    assert.strictEqual(count(html), 1);
  }
});

test('статус задачи после проекта: проекта не видно - статус один, без « · »', () => {
  for (const [over, toggles, extra] of [
    [{ cwd: '/tmp/probe', title: 'Имя' }, { showPaths: false }, {}],
    [{ cwd: '/tmp/probe', title: 'probe' }, { showPaths: true }, {}],
    [{ ...CHILD, cwd: '/tmp/probe', title: 'probe' }, { showPaths: true }, { childRows: 'compact' }],
  ]) {
    const html = statusRow('answer', { ...over, taskStatus: TASK_STATUS }, toggles, extra);
    assert.match(html, mark(`<(div|span) class="cwd">${YOU}</`), html);
    assert.strictEqual(count(html), 1);
  }
});

test('статус задачи: цвет ответственного из --state доходит до метки и полосы', () => {
  for (const way of ['name', 'answer', 'bar']) {
    const html = statusRow(way, { taskStatus: { ...TASK_STATUS, color: 'blue' } });
    assert.match(html, /turn-c-blue/, way);
    assert.doesNotMatch(html, /turn-c-amber/, way);
  }
});

test('статус задачи: полоса слева с названием в подсказке', () => {
  for (const [over, toggles, extra] of [[{}, undefined, {}], [CHILD, undefined, { childRows: 'compact' }], [VAULT_TASK, TITLE, {}], [{ agent: {} }, undefined, {}]]) {
    const html = statusRow('bar', { ...over, taskStatus: TASK_STATUS }, toggles, extra);
    assert.match(html, /^<div class="row [^"]*has-bar[^"]*"[^>]*><span class="tstat-bar turn-c-amber" title="Решить · 0\.93"><\/span>/, html);
    assert.doesNotMatch(html, /class="tstat /);
  }
});

test('статус задачи: без поля taskStatus строка прежняя байт в байт', () => {
  for (const [over, toggles] of [[{}, undefined], [CHILD, undefined], [VAULT_TASK, TITLE], [{ agent: {} }, undefined]]) {
    const before = statusRow(undefined, over, toggles, { childRows: 'compact' });
    for (const way of ['name', 'answer', 'bar']) {
      assert.strictEqual(statusRow(way, over, toggles, { childRows: 'compact' }), before, way);
    }
    // Старый ccfzf поля не шлёт, кривое значение строкой не считается.
    assert.strictEqual(statusRow('name', { ...over, taskStatus: 'junk' }, toggles, { childRows: 'compact' }), before);
  }
});

test('статус задачи: длинное название режется у метки, цел title; html экранирован', () => {
  const name = '<img src=x onerror=alert(1)> очень длинное название статуса';
  for (const way of ['name', 'answer', 'bar']) {
    const html = statusRow(way, { taskStatus: { name, turn: 'moon' } });
    assert.doesNotMatch(html, /<img/, way);
    assert.match(html, /turn-c-grey/, way);
    assert.match(html, /title="&lt;img src=x onerror=alert\(1\)&gt; очень длинное название статуса"/, way);
  }
  const label = statusRow('name', { taskStatus: { name: 'Очень длинное название статуса задачи', turn: 'you' } });
  assert.match(label, />Очень длинное назван…<\/span>/);
});

test('статус задачи: шапка Answer рисует имя без метки', () => {
  assert.match(SESSIONS_HTML, /const name = sessionNameHtml\(\s*[^;]*?, 0, '', '', '', false\);/);
});

test('значок автопилота после возраста — только при autopilotMark: hoverTime', () => {
  const row = autopilotMark => taskRow({ showAnswer: true }, { autopilot: true }, { autopilotMark });
  assert.match(metaLine(row('hoverTime')), /<div class="age">[^<]*<\/div><span class="apname"/);
  for (const way of [undefined, 'always', 'hoverName', 'never']) {
    assert.ok(!metaLine(row(way)).includes('apname'), String(way));
    // В строке имени значок есть всегда: видимость решает CSS по `#list[data-apmark]`.
    assert.ok(nameLine(row(way)).includes('apname'), String(way));
  }
});

test('autopilotMarkFor: manual доходит до строки имени и до значка после возраста', () => {
  const row = (autopilot, extra) => taskRow({ showAnswer: true }, { autopilot, live: true }, extra);
  const manual = { autopilotMarkFor: 'manual', autopilotMark: 'hoverTime' };
  assert.match(metaLine(row(false, manual)), /<div class="age">[^<]*<\/div><span class="apname" title="No autopilot"/);
  assert.ok(nameLine(row(false, manual)).includes('title="No autopilot"'));
  assert.ok(!row(true, manual).includes('apname'));
  assert.ok(!row(false, { autopilotMark: 'hoverTime' }).includes('apname'), 'умолчание');
});

test('autopilotMarkFor доходит до всех трёх вызовов значка', () => {
  const calls = SESSIONS_HTML.match(/autopilotNameHtml\(session[^)]*\)/g);
  assert.strictEqual(calls.length, 3);
  for (const call of calls) assert.strictEqual(call, 'autopilotNameHtml(session, CONFIG.autopilotMarkFor)');
});

test('значок автопилота в карточке при hoverTime не гаснет и не обрезается', () => {
  const style = SESSIONS_HTML.match(/<style>([\s\S]*?)<\/style>/)[1].replace(/\/\*[\s\S]*?\*\//g, '');
  // В карточке `.meta` лежит внутри `.name`: правило «значка у имени» берёт только
  // прямого потомка, иначе гасит и значок после времени.
  assert.doesNotMatch(style, /\.name \.apname/);
  assert.match(style, /#list\[data-apmark="hoverTime"\] \.name > \.apname \{ display: none; \}/);
  // `.name` режет содержимое, а значок выходит за правый край `.meta` — в поле карточки.
  const rule = style.match(
    /#list\.cards\[data-apmark="hoverTime"\] \.row\.card \.name \{ margin-right: -(\d+)px; padding-right: (\d+)px; \}/);
  assert.ok(rule, 'карточке не оставлено место под значок');
  assert.strictEqual(rule[1], rule[2], 'ширина содержимого имени не меняется');
  const width = Number(Glyph.autopilotNameHtml({ autopilot: true }).match(/<svg width="(\d+)"/)[1]);
  const gap = Number(style.match(/#list\.cards \.row\.card \.meta > \.apname svg \{ margin-left: (\d+)px; \}/)[1]);
  assert.ok(Number(rule[1]) >= width + gap, `${rule[1]}px меньше значка ${width + gap}px`);
});

test('клик и Ctrl+клик ведут в Answer по своим настройкам', () => {
  const click = (CONFIG, ctrl, answerId = 's1') => {
    const opened = [];
    const { calls } = onSubagentRow('click', {
      CONFIG,
      window: { OpenTransport: { noAutoplaceWanted: () => ctrl } },
      answerIdOf: () => answerId,
      openAnswers: id => opened.push(id),
      choose: opts => opened.push(opts.noAutoplace ? 'choose:here' : 'choose'),
    });
    assert.deepStrictEqual(calls, []);
    return opened;
  };
  assert.deepStrictEqual(click({ sessionClick: 'answer', sessionCtrlClick: 'terminal' }, false), ['s1']);
  assert.deepStrictEqual(click({ sessionClick: 'answer', sessionCtrlClick: 'terminal' }, true), ['choose:here']);
  assert.deepStrictEqual(click({ sessionClick: 'terminal', sessionCtrlClick: 'answer' }, false), ['choose']);
  assert.deepStrictEqual(click({ sessionClick: 'terminal', sessionCtrlClick: 'answer' }, true), ['s1']);
  // Без пункта Answer (проект, снимок, zellij, мак) строка открывается как раньше.
  assert.deepStrictEqual(click({ sessionClick: 'answer', sessionCtrlClick: 'answer' }, false, null), ['choose']);
  assert.deepStrictEqual(click({ sessionClick: 'answer', sessionCtrlClick: 'answer' }, true, null), ['choose:here']);
});

// ── вид карточками (`^J`) ────────────────────────────────────────────────
const CARD_TOGGLES = {
  showPaths: true, showId: true, showModel: true, showCost: true, showContext: true, showCache: true,
  showPrompts: true, showPrompt: true, showAnswer: true, showComment: true, showTask: true,
  showTodo: true, showEvent: true, showWindowHost: true,
};
const cardSession = extra => aggregatorSession({
  title: 'demo-session', cwd: '/home/user/projects/shop', prompts: 14,
  plan: '/p/plan.md', comment: 'после обеда', task: { text: 'Разобрать папку', more: 2 },
  todo: [{ label: 'next', done: 1, todo: 3 }], wait: { kind: 'other', ask: 'ждём Юлю' },
  agent: { state: 'idle', updated: NOW - 60, prompt: 'сделай', summary: 'сделал', costUsd: 6,
    contextPct: 40, contextTokens: 98000, pr_url: 'https://github.com/o/r/pull/12' },
  ...extra,
});
const render = (session, toggles = CARD_TOGGLES, extra = { cards: true }) =>
  renderSessionRows({ ok: true, sessions: [session], seen: { [session.id]: NOW } }, '', { ...toggles }, undefined, false, extra)
    .items.filter(item => item.html.includes('data-index') && !item.html.includes('row section'))
    .map(item => item.html).join('');

test('карточка: строки по порядку макета', () => {
  const html = render(cardSession({ shell: true, shellCmd: 'npm test' }));
  assert.match(html, /^<div class="row session card[^"]*"/);
  const order = ['Разобрать папку', 'class="more">+2', 'class="pr"', 'class="docs"', 'class="meta"',
    'class="todo', 'class="ctx', 'class="prompts"', 'class="l2"', 'class="chip turn-c-green', '>ждём Юлю<',
    'class="prompt"', 'class="summary">сделал', 'class="bgshell"', 'class="comment"', 'class="l3"',
    'class="who">demo-session', 'class="sid"', 'class="cost"'];
  let at = 0;
  for (const piece of order) {
    const next = html.indexOf(piece, at);
    assert.ok(next >= 0, `${piece} нет после позиции ${at}: ${html}`);
    at = next;
  }
  assert.ok(!html.includes('tstat'), 'taskStatusList на карточку не влияет');
});

test('карточка: правый блок нижней строки в порядке model → id → cost', () => {
  const html = render(cardSession({
    leaf: true,
    headId: 'head-1',
    agent: {
      state: 'idle', updated: NOW - 60, prompt: 'сделай', summary: 'сделал', costUsd: 6,
      contextPct: 40, contextTokens: 98000, model: 'claude-sonnet-4-5', modelFamily: 'sonnet',
    },
  }));
  const r = html.match(/<span class="r">([\s\S]*?)<\/span><\/div>/);
  assert.ok(r, `нет блока .r в карточке: ${html}`);
  const order = ['class="model"', 'class="sid"', 'class="cost"'];
  let at = 0;
  for (const piece of order) {
    const next = r[1].indexOf(piece, at);
    assert.ok(next >= 0, `${piece} нет после позиции ${at}: ${r[1]}`);
    at = next;
  }
});

test('карточка: статус всегда, ответ не повторяет строку 2, без задачи имя в первой', () => {
  const html = render(cardSession({ wait: undefined, task: undefined, shell: false }));
  assert.match(html, /class="chip turn-c-grey"[^>]*>Idle</);
  assert.match(html, /class="say">сделал</);
  assert.ok(!html.includes('class="summary"'), 'ответ уже стоит во второй строке');
  assert.ok(html.indexOf('class="label">demo-session') < html.indexOf('class="l2"'));
  assert.ok(!html.includes('class="who"'));
});

test('карточка: каждая галка list убирает свой элемент', () => {
  const session = cardSession({ task: { text: 'Разобрать папку' } });
  for (const [key, piece] of [['showId', 'class="sid"'], ['showCost', 'class="cost"'], ['showContext', 'class="ctx'],
    ['showPrompts', 'class="prompts"'], ['showPrompt', 'class="prompt"'], ['showAnswer', 'class="summary"'],
    ['showComment', 'class="comment"'], ['showTask', 'Разобрать папку'], ['showTodo', 'class="todo'],
    ['showPaths', ' · shop<'], ['showEvent', 'class="state"']]) {
    assert.ok(render(session).includes(piece), `${key}: ${piece} не нарисован`);
    assert.ok(!render(session, { ...CARD_TOGGLES, [key]: false }).includes(piece), `${key} не убрал ${piece}`);
  }
  assert.strictEqual(render(session, CARD_TOGGLES, { cards: true, taskStatusList: 'bar' }), render(session));
});

test('карточкой становится только живая сессия, не находка; cards: false — строка прежняя', () => {
  const session = cardSession();
  assert.strictEqual(render(session, CARD_TOGGLES, { cards: false }), render(session, CARD_TOGGLES, {}));
  assert.ok(!render(session, CARD_TOGGLES, {}).includes(' card'));
  assert.ok(!render(cardSession({ live: false })).includes(' card'), 'закрытая');
  assert.ok(!render(session, CARD_TOGGLES, { cards: true, found: { who: 'you', before: '', match: 'x', after: '' } })
    .includes(' card'), 'находка');
  const zellij = renderSessionRows({ ok: true, sessions: [], zellij: [{ name: 'home', created: 50 }], seen: {} },
    '', { ...CARD_TOGGLES }, undefined, false, { cards: true }).items;
  assert.ok(!zellij.some(item => item.html.includes(' card')), 'zellij');
});

test('карточка: тон you и review классом', () => {
  assert.match(render(cardSession({ agent: { state: 'question', updated: NOW + 60, question: 'Что?' } })),
    /class="row session card[^"]* tone-you/);
  assert.match(render(cardSession({ agent: { state: 'review', updated: NOW + 60 } })),
    /class="row session card[^"]* tone-review/);
});

test('карточка: compact-ребёнок без текста, minimal и субагенты — части карточки родителя', () => {
  const state = { ok: true, seen: {}, sessions: [
    cardSession({ id: 'h', title: 'head', agent: { state: 'question', updated: NOW + 60, question: 'Что?' },
      subagents: [{ id: 's', description: 'ревью', state: 'running' }] }),
    cardSession({ id: 'k', title: 'kid', headId: 'h', head: 'head', wait: undefined }),
  ] };
  const draw = childRows => renderSessionRows(state, '', { ...CARD_TOGGLES }, undefined, true,
    { cards: true, childRows }).items.map(item => item.html);
  const kid = draw('compact').find(h => h.includes('class="who">kid'));
  assert.ok(kid.includes('class="chip') && !kid.includes('class="say"') && !kid.includes('class="summary"'), kid);
  assert.ok(draw('full').find(h => h.includes('class="who">kid')).includes('class="say"'));
  const minimal = draw('minimal');
  const strip = minimal.find(h => h.includes('child-strip'));
  assert.match(strip, /class="row child-strip card-part tone-you[^"]*" data-index="\d+" style="--depth: 0"/);
  assert.match(strip, /class="child-dot" data-child="0" data-id="k"/);
  assert.match(minimal.find(h => h.includes('subagent-row')), /class="subagent-row running card-part tone-you" data-index="\d+" style="--depth: 0"/);
  const flat = renderSessionRows(state, '', { ...CARD_TOGGLES }, undefined, true, { childRows: 'minimal' }).items;
  assert.ok(!flat.some(item => item.html.includes('card-part')), 'в списке части не помечаются');
});

test('в карточках regroup передаёт fifo; в списке и на телефоне — нет', () => {
  const fifo = config => regroupWith(true, {}, undefined, {}, config).fifo;
  assert.strictEqual(fifo({ cards: true }), true);
  assert.strictEqual(fifo({}), false);
  assert.strictEqual(fifo({ cards: true, phone: true }), false);
});

test('showAge снят в list — возраста нет в строке и на карточке, у проекта остаётся', () => {
  const off = { ...CARD_TOGGLES, showAge: false };
  const session = cardSession();
  assert.ok(render(session, CARD_TOGGLES, {}).includes('class="age"'));
  assert.ok(!render(session, off, {}).includes('class="age"'));
  assert.ok(!render(session, off).includes('class="age"'));
  const out = renderProjectRows([{ path: '/home/user/projects/shop', name: 'shop', sessions: 2, mtime: NOW - 60 }],
    '', { ...off });
  const project = JSON.stringify(out);
  assert.match(project, /class=\\"age\\"/);
});

// Рамка склеенной карточки (`^J`): части — соседи в DOM, поэтому рамку на всю
// группу ставит код, а не CSS. Узлы здесь — только классы, соседи и «под мышью».
function cardFrames(spec) {
  const nodes = spec.map(line => {
    const set = new Set(line.split(' '));
    return {
      set,
      classList: { contains: c => set.has(c), add: c => set.add(c), remove: c => set.delete(c) },
    };
  });
  nodes.forEach((n, i) => {
    n.previousElementSibling = nodes[i - 1] || null;
    n.nextElementSibling = nodes[i + 1] || null;
  });
  // `:hover` в макете узла — класс `:hover`; запятая — «или», точки — «и».
  const matches = (n, selector) => selector.split(',').some(part =>
    part.trim().split(/(?=[.:])/).every(t => n.set.has(t[0] === '.' ? t.slice(1) : t)));
  const list = {
    querySelector: s => nodes.find(n => matches(n, s)) || null,
    querySelectorAll: s => nodes.filter(n => matches(n, s)),
  };
  const ctx = { list };
  vm.createContext(ctx);
  vm.runInContext(`${pageFunctions('paintCardFrames()')}\npaintCardFrames();`, ctx);
  return cls => nodes.map((n, i) => (n.set.has(cls) ? i : -1)).filter(i => i >= 0);
}

const CARD_GROUPS = [
  'row card', // 0 — соседняя карточка выше
  'row card', 'subagent-row card-part', 'row child-strip card-part', // 1–3 — одна карточка
  'row card', 'subagent-row card-part', // 4–5 — карточка ребёнка
];
const withState = (index, state) => CARD_GROUPS.map((line, i) => (i === index ? `${line} ${state}` : line));

test('карточки: выбранная или наведённая часть рамит всю свою карточку и только её', () => {
  for (const index of [1, 3]) assert.deepStrictEqual(cardFrames(withState(index, 'active'))('card-lit'), [1, 2, 3]);
  for (const index of [1, 2, 3]) assert.deepStrictEqual(cardFrames(withState(index, ':hover'))('card-over'), [1, 2, 3]);
  assert.deepStrictEqual(cardFrames(withState(4, 'active'))('card-lit'), [4, 5]);
  assert.deepStrictEqual(cardFrames(withState(0, 'active'))('card-lit'), [0], 'карточка без частей');
  // Прошлая разметка снимается, а строка списка (без `card`) не помечается.
  const flat = cardFrames(['row active card-lit', 'row card-over', 'subagent-row :hover']);
  assert.deepStrictEqual([...flat('card-lit'), ...flat('card-over')], []);
});

test('карточки: рамка обновляется из paint и от мыши, кружки выбранного блока — на подложке', () => {
  assert.match(pageFunctions('paint()'), /paintCardFrames\(\)/);
  // Субагент выбора не переносит (mousemove смотрит только `.row`), и paint его не увидит.
  assert.match(SESSIONS_HTML, /\['mouseover', 'mouseleave'\]\) list\.addEventListener\(\w+, paintCardFrames\)/);
  assert.match(SESSIONS_HTML, /#list\.cards [^{]*\.card-lit \{ border-color: var\(--link\); \}/);
  assert.match(SESSIONS_HTML, /#list\.cards [^{]*\.card-over \{ border-color: var\(--border\); \}/);
  assert.match(SESSIONS_HTML, /\.child-strip\.card-part\.active::before \{ background: var\(--row-active\); \}/);
  assert.match(SESSIONS_HTML, /\.child-strip\.card-part:hover::before \{ background: var\(--row-hover\); \}/);
});

// ── переписка в строке списка и карточке ─────────────────────────────────

const letterPair = (ago = 60) => {
  const me = { id: 'f8ef5e26-24b7-47f7-822c-812a5c25002a', name: 'cup-dashboard', live: true, task: null };
  const peer = { id: 'peer-1', name: 'deploy-queue', live: false, task: null };
  return { a: me, b: peer, at: NOW - ago, count: 1, letters: [{ at: NOW - ago, from: peer.id, text: 'wait for my merge' }] };
};
const lettered = (extra = {}, toggles = {}, session = {}) => renderSessionRows(
  // Имя не называет каталог — строка проекта на месте.
  { ok: true, sessions: [aggregatorSession({ title: 'price-import', ...session })] }, '',
  { showPaths: true, showLetters: true, showLastLetter: true, ...toggles },
  undefined, false, { letters: [letterPair()], ...extra },
).items.map(i => i.html).join('');

test('переписка: конверт в строке имени, последнее письмо под строкой проекта', () => {
  const html = lettered();
  assert.match(html, /class="name">.*class="env c\d" data-pair="f8ef[^"]*\|peer-1"/);
  assert.ok(html.indexOf('class="env ') < html.indexOf('class="cwd"'), 'конверт раньше проекта');
  assert.ok(html.indexOf('class="cwd"') < html.indexOf('class="last-letter"'), 'письмо под проектом');
  assert.match(html, /class="last-letter".*↓.*deploy-queue.*wait for my merge/);
});

test('переписка: конверт стоит до id, а не после него', () => {
  const html = lettered({}, { showId: true });
  assert.ok(html.indexOf('class="env ') < html.indexOf('class="sid'), html);
});

test('переписка на карточке: конверт у имени, письмо после строки статуса', () => {
  const html = lettered({ cards: true });
  assert.match(html, /class="env c\d"/);
  assert.ok(html.indexOf('class="l2"') < html.indexOf('class="last-letter"'), html);
  assert.ok(html.indexOf('class="last-letter"') < html.indexOf('class="l3"'), html);
});

test('у сжатой строки ребёнка только конверт, без строки письма', () => {
  for (const cards of [false, true]) {
    const html = lettered({ childRows: 'compact', cards }, {}, { head: 'boss', headId: 'head-uuid' });
    assert.match(html, /class="env c\d"/, `cards=${cards}`);
    assert.doesNotMatch(html, /last-letter/, `cards=${cards}`);
  }
});

test('переписка: снятая галка убирает своё и не трогает второе', () => {
  const noEnv = lettered({}, { showLetters: false });
  assert.doesNotMatch(noEnv, /class="env /);
  assert.match(noEnv, /class="last-letter"/);
  const noLine = lettered({}, { showLastLetter: false });
  assert.match(noLine, /class="env /);
  assert.doesNotMatch(noLine, /last-letter/);
});

test('переписки нет у закрытой сессии, у находки поиска, на маке и после срока', () => {
  assert.doesNotMatch(lettered({}, {}, { live: false }), /class="env |last-letter/);
  assert.doesNotMatch(lettered({ found: { snippet: 'x', who: 'user' } }), /class="env |last-letter/);
  assert.doesNotMatch(lettered({ letters: undefined }), /class="env |last-letter/);
  assert.doesNotMatch(lettered({ letters: [letterPair(61 * 60)] }), /class="env |last-letter/);
});

// ── полоса шагов в списке и карточке ─────────────────────────────────────

const STEPS = [{ name: 'Design', percent: 30, done: true }, { name: 'Code', percent: 70, done: false }];
const stepped = (extra = {}, toggles = {}, session = {}) => renderSessionRows(
  { ok: true, sessions: [aggregatorSession({ title: 'price-import', steps: STEPS, ...session })] }, '',
  { showPaths: true, showSteps: true, ...toggles }, undefined, false, extra,
).items.filter(i => i.key.startsWith('s:')).map(i => i.html).join('');

test('шаги: полоса последним узлом живой строки и карточки', () => {
  for (const cards of [false, true]) {
    const html = stepped({ cards });
    assert.match(html, /<span class="step-strip"><i class="step done"[^>]*><\/i><i class="step now"[^>]*><\/i><\/span><\/div>$/, `cards=${cards}`);
  }
});

test('шаги: полоса и у сжатой строки ребёнка head', () => {
  for (const cards of [false, true]) {
    const html = stepped({ childRows: 'compact', cards }, {}, { head: 'boss', headId: 'head-uuid' });
    assert.match(html, /class="step-strip"/, `cards=${cards}`);
  }
});

test('шагов нет у закрытой, у находки поиска и при снятой галке list', () => {
  for (const cards of [false, true]) {
    assert.doesNotMatch(stepped({ cards }, {}, { live: false }), /step-strip/);
    assert.doesNotMatch(stepped({ cards, found: { snippet: 'x', who: 'user' } }), /step-strip/);
    assert.doesNotMatch(stepped({ cards }, { showSteps: false }), /step-strip/);
  }
});

test('без поля steps и с негодным полем разметка строки прежняя', () => {
  for (const cards of [false, true]) {
    const bare = stepped({ cards }, { showSteps: false });
    assert.strictEqual(stepped({ cards }, {}, { steps: undefined }), bare);
    assert.strictEqual(stepped({ cards }, {}, { steps: 'broken' }), bare);
  }
});

test('шагов нет у зелийной строки и в строке телефона', () => {
  const rowSteps = pageFunctions('rowSteps(session, place)');
  const ctx = { CONFIG: { stepStrip: 'bottom' }, toggles: { showSteps: true },
    window: { SessionSteps: require('../frontend-src/session-steps') } };
  vm.createContext(ctx);
  vm.runInContext(`${rowSteps}\nvar draw = rowSteps;`, ctx, { filename: 'sessions.html' });
  const steps = ctx.window.SessionSteps.stepsOf(STEPS);
  assert.match(ctx.draw({ live: true, steps }, 'edge'), /step-strip/);
  assert.strictEqual(ctx.draw({ live: true, steps }, 'line'), '');
  assert.strictEqual(ctx.draw({ live: true, kind: 'zellij', steps }, 'edge'), '');
  ctx.CONFIG.stepStrip = 'line';
  assert.match(ctx.draw({ live: true, steps }, 'line'), /step-strip/);
  assert.strictEqual(ctx.draw({ live: true, steps }, 'edge'), '');
  assert.strictEqual(ctx.draw({ live: true, kind: 'zellij', steps }, 'line'), '');
  assert.doesNotMatch(pageFunctions('phoneRowHtml(session, index, rowKind, stale, nowSec)'), /rowSteps/);
});

test('шаги: стили полосы не меняют высоту строки, у карточки она от края до края', () => {
  assert.match(SESSIONS_HTML, /\.step-strip \{[^}]*position: absolute;[^}]*left: var\(--row-pad\); right: var\(--row-pad\);[^}]*height: 3px;/);
  assert.match(SESSIONS_HTML, /\.row:has\(> \.step-strip\) \{ position: relative; \}/);
  assert.match(SESSIONS_HTML, /#list\.cards :is\(\.row\.card, \.card-part\) > \.step-strip \{ left: 0; right: 0; bottom: 0; \}/);
});

// ── полоса блока: по низу последней приклеенной части ─────────────────────

const BAR = /<span class="step-strip">.*<\/span><\/div>$/;
// `$&` в названии: переносимая полоса не должна разбирать его как подстановку.
const BLOCK_STEPS = [{ name: 'Cost $& $1', percent: 100, done: false }];
const withSteps = (state, title = 'lead') => ({ ok: true, sessions: state.sessions.map(s => (s.title === title
  ? { ...s, steps: BLOCK_STEPS } : s)) });
const drawBlock = (state, extra = {}, { tree = false, showSteps = true } = {}) => renderSessionRows(
  state, '', { showPaths: true, showSteps }, null, tree, { childRows: 'minimal', ...extra });
/** У кого полоса: ключи строк с ней, и сколько полос всего. */
const barsOf = drawn => ({
  keys: drawn.items.filter(i => BAR.test(i.html)).map(i => i.key),
  count: drawn.items.map(i => i.html).join('').split('class="step-strip"').length - 1,
});

test('полоса: есть строка кружков — под ней, а не в строке head, в списке и карточке', () => {
  for (const cards of [false, true]) {
    for (const expandedChildren of [new Set(), new Set([FAMILY.id(1)])]) {
      for (const tree of [false, true]) {
        const drawn = drawBlock(withSteps(FAMILY.state), { cards, expandedChildren }, { tree });
        const strip = stripOf(drawn);
        assert.deepStrictEqual(barsOf(drawn), { keys: [strip.key], count: 1 }, `cards=${cards} tree=${tree}`);
        assert.ok(strip.html.includes('title="1. Cost $&amp; $1 · 100% · now"'), strip.html);
      }
    }
  }
});

test('полоса: у карточки с субагентами — в последней их строке', () => {
  const state = withSteps(familyWithSubagents(SUBS));
  const drawn = drawBlock(state, { cards: true, childRows: 'full' });
  assert.deepStrictEqual(barsOf(drawn), { keys: [`sa:s:${HEAD_ID}:a2`], count: 1 });
});

test('полоса: субагенты и строка кружков — в строке кружков', () => {
  for (const cards of [false, true]) {
    const drawn = drawBlock(withSteps(familyWithSubagents(SUBS)), { cards });
    assert.deepStrictEqual(barsOf(drawn), { keys: [stripOf(drawn).key], count: 1 }, `cards=${cards}`);
  }
});

test('полоса: в обычном списке субагенты без кружков её не забирают', () => {
  const drawn = drawBlock(withSteps(familyWithSubagents(SUBS)), { childRows: 'full' });
  assert.deepStrictEqual(barsOf(drawn), { keys: [`s:${HEAD_ID}`], count: 1 });
});

test('полоса: шаги ребёнка остаются у ребёнка, без шагов и галки строка кружков пустая', () => {
  const open = drawBlock(withSteps(FAMILY.state, 'coord'), { expandedChildren: new Set([FAMILY.id(1)]) });
  assert.deepStrictEqual(barsOf(open), { keys: [`s:${FAMILY.id(2)}`], count: 1 });
  for (const cards of [false, true]) {
    assert.strictEqual(barsOf(drawBlock(withSteps(FAMILY.state), { cards }, { showSteps: false })).count, 0);
    assert.strictEqual(barsOf(drawBlock(FAMILY.state, { cards })).count, 0);
  }
});

test('полоса: стили строки кружков и приклеенной части, зазор 4px', () => {
  assert.match(SESSIONS_HTML, /\.step-strip \{[^}]*gap: 4px;/);
  // Высота строки кружков растёт, чтобы полоса не легла на сами кружки.
  assert.match(SESSIONS_HTML, /\.row\.child-strip:has\(> \.step-strip\) \{ padding-bottom: 8px; \}/);
  // Поля — как у строки head: строка кружков стоит уровнем глубже.
  assert.match(SESSIONS_HTML, /\.row\.child-strip > \.step-strip \{ left: calc\(var\(--row-pad\) - var\(--dot-size\) - var\(--row-gap\)\); \}/);
  assert.match(SESSIONS_HTML, /#list\.cards :is\(\.row\.card, \.card-part\):has\(> \.step-strip\) \{ position: relative; overflow: hidden; \}/);
});

test('шаги: два тона на шаг, без цвета типа и со снятой галкой полоса голубая', () => {
  const plain = '--step-done: var(--link); --step-dim: color-mix(in srgb, var(--link) 42%, var(--step-off));';
  for (const rule of [
    // Умолчание (старый ccfzf, `color` нет) — палитра theme.css бьёт его специфичностью.
    `.step { --step-off: color-mix(in srgb, var(--fg-dim) 28%, transparent); background: var(--step-off); ${plain} }`,
    '.step-strip > .step.done { background: var(--step-done); }',
    // Идущий залит до доли `--f`, без неё весь приглушённый.
    '.step-strip > .step.now { background: linear-gradient(var(--fill-to, 90deg), var(--step-done) var(--f, 0%), var(--step-dim) var(--f, 0%)); }',
    // Галка снята: `html` впереди, чтобы перебить правило палитры.
    `html.plain-steps .step { ${plain} }`,
  ]) assert.ok(SESSIONS_HTML.includes(rule), rule);
});

test('шаги: идущий несёт начало и план и без строки «Шаг N из M»', () => {
  for (const cards of [false, true]) {
    for (const stepStrip of ['bottom', 'left', 'line']) {
      const html = stepped({ cards, stepStrip }, { showStepText: false },
        { stepsTime: { startedAt: NOW - 600, forecastMin: 20, nowStartedAt: NOW - 300 } });
      assert.doesNotMatch(html, /step-line/);
      assert.match(html, new RegExp(`class="step now"[^>]* data-since="${NOW - 300}" data-plan="\\d+"`), `${stepStrip} ${cards}`);
    }
  }
});

test('шаги: галка Colour steps by type ставит класс на <html> с конфигом', () => {
  const flags = {};
  const ctx = { CONFIG: { stepTypeColors: false }, document: { documentElement: { classList: { toggle: (c, on) => { flags[c] = on; } } } } };
  vm.createContext(ctx);
  vm.runInContext(`${pageFunctions('applyStepColors()')}\nvar run = applyStepColors;`, ctx, { filename: 'sessions.html' });
  ctx.run();
  assert.deepStrictEqual(flags, { 'plain-steps': true });
  ctx.CONFIG.stepTypeColors = true;
  ctx.run();
  assert.deepStrictEqual(flags, { 'plain-steps': false });
  // Обе дороги конфига: загрузка и config-changed.
  assert.strictEqual(SESSIONS_HTML.match(/\n {4,6}applyStepColors\(\);/g)?.length, 2);
});

// ── строка текущего шага ─────────────────────────────────────────────────

const lineOf = (extra = {}, toggles = {}, session = {}) => stepped(extra, { showStepText: true, ...toggles },
  { stepsTime: { startedAt: NOW - 600, forecastMin: 20 }, ...session });
const LINE = '<div class="step-line"><span class="nm">Шаг 2 из 2: Code</span><span class="tm">, 30%, '
  + `<span class="word">время: </span><span class="t" data-start="${NOW - 600}" data-forecast="20" data-end="0"></span></span></div>`;

// ── место полосы: настройка stepStrip ────────────────────────────────────

const EDGES = ['top', 'left', 'right', 'bottom'];
const STRIP = /<span class="step-strip">.*?<\/span>/;

test('полоса по краю: разметка строки и карточки одна на все четыре края', () => {
  for (const cards of [false, true]) {
    for (const stepStrip of EDGES) {
      assert.strictEqual(stepped({ cards, stepStrip }), stepped({ cards }), `${stepStrip} cards=${cards}`);
    }
  }
});

test('полоса line: сразу под строкой шага внутри текста, одна', () => {
  for (const cards of [false, true]) {
    const html = lineOf({ cards, stepStrip: 'line' });
    assert.ok(html.includes(`${LINE}<span class="step-strip">`), html);
    assert.strictEqual(html.split('class="step-strip"').length, 2);
    assert.doesNotMatch(html, BAR, 'по краю строки её нет');
  }
});

test('полоса line: без строки шага остаётся в тексте, стоимость и модель не сдвигаются', () => {
  const agent = { ...aggregatorSession().agent, costUsd: 3, model: 'claude-sonnet-5-6', modelFamily: 'sonnet' };
  for (const cards of [false, true]) {
    for (const extra of [{}, { childRows: 'compact' }]) {
      const draw = stepStrip => stepped({ cards, ...extra, stepStrip }, { showCost: true, showModel: true },
        { head: 'boss', headId: 'head-uuid', leaf: true, agent });
      const line = draw('line');
      assert.match(line, STRIP);
      assert.ok(line.includes('class="cost"') && line.includes('class="model"'), line);
      assert.strictEqual(line.replace(STRIP, ''), draw('bottom').replace(STRIP, ''));
    }
  }
});

test('полоса: не bottom - остаётся в строке head, под кружки и субагентов не уходит', () => {
  for (const stepStrip of ['top', 'left', 'right', 'line']) {
    for (const cards of [false, true]) {
      const drawn = drawBlock(withSteps(familyWithSubagents(SUBS)), { cards, stepStrip });
      const holders = drawn.items.filter(i => STRIP.test(i.html)).map(i => i.key);
      assert.deepStrictEqual(holders, [`s:${HEAD_ID}`], `${stepStrip} cards=${cards}`);
    }
  }
});

test('полоса: стили краёв строки и карточки, под строкой шага 250px', () => {
  for (const rule of [
    '#list[data-steps="top"] .row > .step-strip { top: 2px; bottom: auto; }',
    '#list:is([data-steps="left"], [data-steps="right"]) .row > .step-strip {\n'
      + '            top: 3px; bottom: 3px; width: 4px; height: auto; flex-direction: column;\n'
      + '            gap: clamp(1px, 4%, 4px); overflow: hidden; --fill-to: 180deg;\n        }',
    '#list[data-steps="left"] .row > .step-strip { left: 0; right: auto; }',
    '#list[data-steps="right"] .row > .step-strip { left: auto; right: 0; }',
    '#list[data-steps="left"] .row.has-bar > .step-strip { left: 6px; }',
    '#list:is([data-steps="left"], [data-steps="right"]) .row > .step-strip > .step { min-height: 1px; }',
    '#list.cards[data-steps="top"] .row.card > .step-strip { top: 0; bottom: auto; }',
    '#list.cards:is([data-steps="left"], [data-steps="right"]) .row.card > .step-strip { top: 0; bottom: 0; }',
    '#list.cards[data-steps="left"] .row.card > .step-strip { left: 0; right: auto; }',
    '#list.cards[data-steps="right"] .row.card > .step-strip { left: auto; right: 0; }',
    '.text > .step-strip { position: static; width: auto; max-width: 250px; margin-top: 4px; }',
  ]) assert.ok(SESSIONS_HTML.includes(rule), rule);
});

test('полоса: место ставится на список с конфигом', () => {
  // Обе дороги конфига: загрузка и config-changed.
  assert.strictEqual(SESSIONS_HTML.match(/list\.dataset\.steps = CONFIG\.stepStrip;/g)?.length, 2);
});

test('строка шага: в списке после проекта и до письма', () => {
  const html = lineOf({ letters: [letterPair()] }, { showLetters: true, showLastLetter: true });
  assert.ok(html.includes(`</div>${LINE}<div class="last-letter"`), html);
  assert.match(html, /<div class="cwd">[^<]*<\/div><div class="step-line">/);
});

test('строка шага: в карточке последней строкой тела, над полосой', () => {
  const html = lineOf({ cards: true });
  assert.ok(html.includes(`</span></div>${LINE}</div><span class="step-strip">`), html);
});

test('строки шага нет у закрытой, находки, сжатого ребёнка и при снятой галке', () => {
  for (const cards of [false, true]) {
    assert.doesNotMatch(lineOf({ cards }, {}, { live: false }), /step-line/);
    assert.doesNotMatch(lineOf({ cards, found: { snippet: 'x', who: 'user' } }), /step-line/);
    assert.doesNotMatch(lineOf({ cards, childRows: 'compact' }, {}, { head: 'boss', headId: 'head-uuid' }), /step-line/);
    assert.doesNotMatch(lineOf({ cards }, { showStepText: false }), /step-line/);
  }
});

test('снятая галка steps строку шага не убирает; без stepsTime строка без времени', () => {
  for (const cards of [false, true]) {
    assert.ok(lineOf({ cards }, { showSteps: false }).includes(LINE), `cards=${cards}`);
    assert.ok(lineOf({ cards }, {}, { stepsTime: undefined })
      .includes('<span class="tm">, 30%</span></div>'), `cards=${cards}`);
  }
});

test('строки шага нет у зелийной строки и в строке телефона', () => {
  const rowStepLine = pageFunctions('rowStepLine(session, compact)');
  const ctx = { toggles: { showStepText: true }, window: { SessionSteps: require('../frontend-src/session-steps') } };
  vm.createContext(ctx);
  vm.runInContext(`${rowStepLine}\nvar draw = rowStepLine;`, ctx, { filename: 'sessions.html' });
  const steps = ctx.window.SessionSteps.stepsOf(STEPS);
  assert.match(ctx.draw({ live: true, steps }, false), /step-line/);
  assert.strictEqual(ctx.draw({ live: true, kind: 'zellij', steps }, false), '');
  assert.doesNotMatch(pageFunctions('phoneRowHtml(session, index, rowKind, stale, nowSec)'), /rowStepLine/);
});

test('строка шага: обрезается название, а процент и время нет; просрочено — цветом вопроса', () => {
  assert.match(SESSIONS_HTML, /\.step-line \{[^}]*display: flex;[^}]*font-size: 12px; color: var\(--fg-muted\);[^}]*font-variant-numeric: tabular-nums;/);
  assert.match(SESSIONS_HTML, /\.step-line \.nm \{ min-width: 0; overflow: hidden; text-overflow: ellipsis; \}/);
  assert.match(SESSIONS_HTML, /\.step-line \.tm \{ flex: none; \}/);
  assert.match(SESSIONS_HTML, /\.step-line \.t\.late \{ color: var\(--warn\); \}/);
  // Не влезли и процент со временем (узкое окно, лишние колонки) — обрезаются,
  // а не ложатся поверх правых колонок.
  assert.match(SESSIONS_HTML, /\.step-line \{[^}]*overflow: hidden;/);
  // В узкой строке пропадает только слово «время: » (ответ head 28.12).
  assert.match(SESSIONS_HTML, /\.step-line \{[^}]*container: step-line \/ inline-size;/);
  assert.match(SESSIONS_HTML, /@container step-line \(max-width: 260px\) \{ \.step-line \.word \{ display: none; \} \}/);
});

// ── значок telegram-connect ──────────────────────────────────────────────
const TG = { telegram: { title: 'Анна Тестова', chat: '@anna_test' } };
const TG_SPAN = /<span class="tgname"[^>]*>.*?<\/span>/g;

test('значок telegram стоит у имени один раз, перед автопилотом; без поля разметка та же', () => {
  const cases = {
    'строка': fields => taskRow({ showAnswer: true }, fields),
    'task title': fields => taskRow(TITLED, fields),
    'карточка': fields => render(cardSession(fields)),
  };
  for (const [name, draw] of Object.entries(cases)) {
    const plain = draw({ autopilot: true });
    const marked = draw({ autopilot: true, ...TG });
    assert.ok(!plain.includes('tgname'), name);
    assert.strictEqual(marked.split('class="tgname"').length, 2, `${name}: ${marked}`);
    assert.ok(marked.indexOf('class="tgname"') < marked.indexOf('class="apname"'), `${name}: ${marked}`);
    assert.strictEqual(marked.replace(TG_SPAN, ''), plain, name);
  }
});

test('значок telegram тусклый, не сжимается и не прячется вместе с автопилотом', () => {
  const style = SESSIONS_HTML.match(/<style>([\s\S]*?)<\/style>/)[1].replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...style.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, selector]) => selector.includes('.tgname'))
    .map(([, selector, body]) => [selector.trim(), body]);
  const [, base] = rules.find(([selector]) => !selector.includes('task-title')) || [];
  assert.match(base || '', /flex: 0 0 auto;[\s\S]*margin-left: 5px; color: var\(--fg-dim\)/);
  const [, titled] = rules.find(([selector]) => selector.includes('.row.task-title')) || [];
  assert.match(titled || '', /align-self: flex-start; margin-top: 3px/);
  assert.ok(rules.every(([selector]) => !selector.includes('data-apmark')), JSON.stringify(rules));
});

// `lost` (ccfzf): окно осталось, а процесса агента нет. codex и agy агрегатор
// оставляет `live: false` — такая всё равно стоит среди живых, а не в истории.
test('lost доезжает до строки и только булевым', () => {
  assert.strictEqual(firstRow([aggregatorSession({ lost: true, disconnected: true })]).lost, true);
  assert.strictEqual(firstRow([aggregatorSession()]).lost, false);
  assert.strictEqual(firstRow([aggregatorSession({ lost: 'yes' })]).lost, false);
});

test('закрытая codex- и agy-строка с lost стоит среди живых, а не в истории', () => {
  for (const vendor of ['codex', 'agy']) {
    const dead = aggregatorSession({ vendor, live: false, pid: undefined, agent: undefined,
      lost: true, disconnected: true });
    const groupsOf = s => buildSessionsPayload({ ok: true, sessions: [s] }, 'cost').groups;
    const [group] = groupsOf(dead);
    assert.strictEqual(group.past, undefined, `${vendor}: ушла в историю`);
    assert.strictEqual(group.sessions[0].live, true, vendor);
    // Без признака та же запись — обычная история.
    assert.strictEqual(groupsOf({ ...dead, lost: false, disconnected: false })[0].past, true, vendor);
  }
});

test('значок разрыва стоит в подписи строки сразу после имени, перед Telegram', () => {
  const dead = aggregatorSession({ lost: true, disconnected: true, telegram: { title: 'chat', chat: '@chatname' } });
  const { items } = renderSessionRows({ ok: true, sessions: [dead] });
  const { html } = items.find(i => i.html.includes('class="label"'));
  assert.match(html, /<span class="label">cup-dashboard<\/span><span class="dcname" title="Disconnected: the window is left, the agent is gone"><svg[\s\S]*?<\/svg><\/span><span class="tgname"/);
});

// Тесты выше подставляют функции значков сами, а страница берёт их у
// SessionGlyph списком: забытое имя роняет отрисовку только в окне.
test('всё, чем sessionNameHtml рисует значки, взято у SessionGlyph', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');
  const imported = html.match(/const \{([^}]*)\} = window\.SessionGlyph;/)[1].split(/[\s,]+/);
  const fn = html.match(/\n {2}function sessionNameHtml\([\s\S]*?\n {2}\}\n/)[0];
  const used = Object.keys(Glyph).filter(name => fn.includes(`${name}(`));
  assert.ok(used.includes('disconnectedNameHtml'), used.join());
  assert.deepStrictEqual(used.filter(name => !imported.includes(name)), []);
});
