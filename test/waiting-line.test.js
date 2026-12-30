// Строка «N sessions waiting» и её клавиша — то, что видно только на странице.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

test('^R входит в режим ответов и не перезагружает страницу', () => {
  const branch = SESSIONS_HTML.match(/if \(plainCtrl && e\.code === 'KeyR'\) \{[\s\S]*?\n {4}\}\n/);
  assert.ok(branch, 'ветки ^R нет');
  // preventDefault раньше проверки системы: иначе на маке webview перезагрузился бы.
  assert.match(branch[0], /e\.preventDefault\(\);[\s\S]*if \(answersHere\(\)\) openAnswers\(answerIdOf\(rows\[active\]\), \{ focusOnly: true \}\);/);
  // От панели `waiting` клавиша не зависит: её можно спрятать в настройках.
  assert.doesNotMatch(branch[0], /panel|section|waitingCount/i);
});

const vm = require('node:vm');
const { availableActions, countWaiting, waitingLabel } = require('../frontend-src/session-actions');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

function run(names, call, ctx) {
  vm.createContext(ctx);
  return vm.runInContext(`${names.map(sourceOf).join('\n')}\n${call}`, ctx, { filename: 'sessions.html' });
}

const WAITING_ROW = { id: 'a', live: true, window: {}, windowHost: '', agentState: 'review', agentSeen: false };

function count({ here, sessions = [], dimmed = new Set(), rows = [WAITING_ROW], snoozed = new Set(), closed = [] }) {
  return run(['waitingNow'], 'waitingNow()', {
    answersHere: () => here,
    lastState: { sessions },
    rowsOf: () => rows,
    CONFIG: { answersIncludeSeen: true },
    dimmedSent: dimmed,
    closedIds: new Set(closed),
    snoozeResolved: { snoozedIds: snoozed },
    window: { SessionActions: { countWaiting } },
  });
}

test('ждущие считаются только там, где есть режим ответов', () => {
  assert.strictEqual(count({ here: true }), 1);
  assert.strictEqual(count({ here: false }), 0, 'на маке строки нет');
});

test('погашенные берутся из того набора, что ушёл менеджеру', () => {
  assert.strictEqual(count({ here: true, dimmed: new Set(['a']) }), 0);
  // Набор запоминается после отсева целей без дороги: не довезённое менеджер
  // погашенным не считает.
  assert.match(sourceOf('sendWindowSets'),
    /sets\.delete\(key\)[\s\S]*dimmedSent = new Set\(\[\.\.\.hideSets\.values\(\)\]\.flatMap\(/);
});

test('до первого ответа считать нечего', () => {
  assert.strictEqual(count({ here: true, sessions: undefined, rows: [] }), 0);
});

test('отложенные живые и закрытые не входят в счётчик waitingNow', () => {
  const question = { ...WAITING_ROW, id: 'q1', agentState: 'question', agentDialog: true };
  assert.strictEqual(count({ here: true, rows: [WAITING_ROW, question], closed: ['c1', 'c2'] }), 4);
  assert.strictEqual(count({
    here: true,
    rows: [WAITING_ROW, question],
    closed: ['c1', 'c2'],
    snoozed: new Set(['q1', 'c1']),
  }), 2);
});

test('счёт доходит до секций', () => {
  assert.match(sourceOf('sectionsFor'), /waitingCount: waitingNow\(\)/);
});

test('строка рисуется подписью с клавишей и не становится строкой списка', () => {
  const items = run(['waitingItem', 'itemsOfSection'], 'itemsOfSection({ kind: "waiting", key: "waiting", count: 3 })', {
    window: { SessionActions: { waitingLabel } },
    escapeHtml: s => String(s),
    // Тронь itemsOfSection `rows` или заголовок секции — тест упадёт: Enter
    // сразу после открытия окна обязан открыть сессию, а не режим ответов.
    sectionItem: () => { throw new Error('у строки ждущих заголовка нет'); },
  });
  assert.strictEqual(items.length, 1);
  assert.match(items[0].html, /3 sessions waiting/);
  assert.match(items[0].html, />\/a</);
  assert.doesNotMatch(items[0].html, /\^R/);
  assert.doesNotMatch(items[0].html, /data-index|class="row/);
});

test('^R берёт выделенную сессию, без неё и на проекте — первую ждущую', () => {
  const idOf = (rows, active) => run(['answerIdOf'], 'answerIdOf(rows[active])', {
    rows, active,
    actionsFor: row => availableActions(row, {}, { os: 'windows' }),
  });
  const rows = [WAITING_ROW, { id: 'b', live: false, cwd: '/w' }, { kind: 'project', cwd: '/w' }];
  assert.strictEqual(idOf(rows, 1), 'b');
  assert.strictEqual(idOf(rows, -1), null);
  assert.strictEqual(idOf(rows, 2), null);
});

test('клик по строке входит в режим ответов без id', () => {
  const click = SESSIONS_HTML.match(/list\.addEventListener\('click', \(e\) => \{[\s\S]*?closest\('\.row'\)/);
  assert.ok(click, 'обработчик клика по списку не найден');
  assert.match(click[0], /closest\('\.waiting-line'\)\) \{\s*openAnswers\(\);\s*return;/);
});

test('в широкой раскладке строка не отнимает высоту у соседа по колонке', () => {
  // Без второго правила одинокий список живых стал бы «нижним блоком колонки»
  // и упёрся бы в потолок 50%.
  assert.match(SESSIONS_HTML, /#list\.blocks \.block\.waiting \{ flex: 0 0 auto;/);
  assert.match(SESSIONS_HTML,
    /#list\.blocks \.block\.waiting:first-child \+ \.block:last-child:not\(\.collapsed\) \{ flex: 1 1 0; max-height: none; \}/);
  assert.match(sourceOf('blockCellHtml'), /section\.kind === 'waiting'/);
});

test('в настройках у строки ждущих нет галки «expanded»: сворачивать нечего', () => {
  const settings = fs.readFileSync(path.join(__dirname, '..', 'settings.html'), 'utf8');
  assert.match(settings, /row\.key === 'waiting' \? '<td><\/td>' : box\(row, 'expanded'/);
});

test('пересборка колонок не сбрасывает прокрутку: строка ждущих появляется на каждом переходе через ноль', () => {
  const scroller = (key) => ({
    className: 'block-rows', scrollTop: 0, children: [], closest: () => ({ dataset: { block: key } }),
  });
  let bodies = [];
  const list = {
    // Новая разметка — новые узлы, и прокрутка у них нулевая.
    set innerHTML(html) {
      bodies = [...html.matchAll(/data-block="([^"]+)"/g)].map(m => ({ key: m[1], el: scroller(m[1]) }));
    },
    querySelectorAll: sel => bodies.map(b => (sel === '.block'
      ? { getAttribute: () => b.key, querySelector: () => b.el }
      : b.el)),
  };
  const ctx = {
    list, rows: [], wideSplit: 'equal', blocksShape: null, renderedBlocks: new Map(), blockBodies: new Map(),
    WIDE_COLUMNS: 3,
    window: {
      PickerSections: { wideColumnGrow: cols => cols.map(() => 1) },
      PickerListSync: { planListSync: () => ({}) },
    },
    wideColumnHtml: column => column.map(s => `<div data-block="${s.key}">`).join(''),
    itemsOfSection: () => [],
    applyPlan: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(`${sourceOf('blockScrollers')}\n${sourceOf('renderWide')}`, ctx, { filename: 'sessions.html' });
  const past = { key: 'past', column: 3 };
  ctx.renderWide([past], 0);
  bodies[0].el.scrollTop = 120;
  ctx.renderWide([{ key: 'waiting', column: 1 }, past], 0);
  assert.strictEqual(bodies.find(b => b.key === 'past').el.scrollTop, 120);
});
