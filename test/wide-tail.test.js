// Строка `⋯` широкого списка: свёрнутые панели низа колонки (foldTails).
//
// Проверяется настоящий код sessions.html, вычитанный и исполненный в vm, —
// тем же приёмом, что в section-drag.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');
const { foldTails } = require('../frontend-src/picker-sections');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

function load(names, ctx) {
  ctx.phoneList ||= () => false;
  vm.createContext(ctx);
  vm.runInContext(names.map(sourceOf).join('\n'), ctx, { filename: 'sessions.html' });
  return ctx;
}

// Объекты из vm-контекста с чужими прототипами: сравнивать их копии.
const own = value => JSON.parse(JSON.stringify(value));

const escapeHtml = require('../frontend-src/session-glyph').escapeHtml;
const tail = extra => ({
  key: 'tail:1', kind: 'tail', column: 1, label: 'Zellij 2 · Projects 83', open: false, ...extra,
});

test('tailItem: закрытый даёт ⋯ и названия, открытый — только ⋯', () => {
  const ctx = load(['tailItem'], { rows: [], escapeHtml });
  const shut = ctx.tailItem(tail());
  assert.match(shut.html, /class="row tail-row" data-index="0" title="Zellij 2 · Projects 83"/);
  assert.match(shut.html, />⋯</);
  assert.match(shut.html, /class="tail-names">Zellij 2 · Projects 83</);
  const open = ctx.tailItem(tail({ open: true }));
  assert.doesNotMatch(open.html, /tail-names/);
  assert.match(open.html, /title="Zellij 2 · Projects 83"/);
  assert.deepStrictEqual(own(ctx.rows), [{ kind: 'tail', column: 1 }, { kind: 'tail', column: 1 }]);
  // Ключи спрятанных едут на строке: по ним перетаскивание держит их места.
  ctx.tailItem(tail({ folded: ['past'] }));
  assert.deepStrictEqual(own(ctx.rows[2].folded), ['past']);
});

test('tailItem: название панели не попадает в разметку тегом и не рвёт title', () => {
  const ctx = load(['tailItem'], { rows: [], escapeHtml });
  const { html } = ctx.tailItem(tail({ label: '<b>"x" 1' }));
  assert.doesNotMatch(html, /<b>/);
  assert.match(html, /title="&lt;b&gt;&quot;x&quot; 1"/);
});

test('choose на строке ⋯ открывает и закрывает колонку, в ui.json не пишет', () => {
  const calls = [];
  const ctx = load(['choose'], {
    rows: [{ kind: 'tail', column: 2 }], active: 0, openTails: new Set(),
    saveUi: () => calls.push('save'), render: () => calls.push('render'),
  });
  ctx.choose();
  assert.deepStrictEqual([...ctx.openTails], [2]);
  ctx.choose();
  assert.deepStrictEqual([...ctx.openTails], []);
  assert.deepStrictEqual(calls, ['render', 'render']);
});

test('перетаскивание при закрытом ⋯: спрятанные панели остаются на своих местах в order', () => {
  // Колонка: live и past раскрыты, projects и snapshots — под многоточием.
  const block = (key, top, extra = '') => ({
    dataset: { block: key }, className: `block${extra}`,
    getBoundingClientRect: () => ({ top, bottom: top + 20, height: 20 }),
  });
  const blocks = [block('live', 0), block('past', 40), block('tail:1', 80, ' collapsed tail')];
  const col = {
    className: 'block-col col-1',
    getBoundingClientRect: () => ({ left: 0, right: 100 }),
    querySelectorAll: sel => (sel === '.block:not(.tail)'
      ? blocks.filter(b => !b.className.includes('tail')) : blocks),
  };
  const drop = (key) => {
    const ctx = load(['dropIndexOf', 'wideDropTarget', 'commitDrag'], {
      list: { querySelectorAll: () => [col] },
      window: { PickerSections: require('../frontend-src/picker-sections') },
      rows: [{ kind: 'tail', column: 1, folded: ['projects', 'snapshots'] }],
      fullscreen: true, drag: { key }, saveUi: () => {},
      order: { wide: [['live', 'past', 'projects', 'snapshots'], [], []], narrow: [], types: [] },
    });
    // Бросили ниже строки ⋯: позиция считается по видимым блокам.
    assert.strictEqual(ctx.wideDropTarget(10, 200).at, 2);
    ctx.commitDrag(10, 200);
    return [...ctx.order.wide[0]];
  };
  assert.deepStrictEqual(drop('live'), ['past', 'live', 'projects', 'snapshots']);
  // Брошенная на своё же место ничего не меняет.
  assert.deepStrictEqual(drop('past'), ['live', 'past', 'projects', 'snapshots']);
});

test('линия вставки считает те же блоки, что и бросок', () => {
  assert.match(sourceOf('paintDropLine'), /querySelectorAll\('\.block:not\(\.tail\)'\)/);
});

test('blockCellHtml: блок многоточия помечен классом tail', () => {
  const ctx = load(['blockCellHtml'], { escapeHtml });
  assert.match(ctx.blockCellHtml(tail({ collapsed: true })), /class="block collapsed tail" data-block="tail:1"/);
});

test('itemsOfSection: многоточие — одна строка без заголовка, хотя секция свёрнута', () => {
  const ctx = load(['tailItem', 'itemsOfSection'], { rows: [], escapeHtml });
  const items = ctx.itemsOfSection(tail({ collapsed: true, rows: [] }), 0);
  assert.strictEqual(items.length, 1);
  assert.match(items[0].html, /tail-row/);
});

test('sectionsFor пропускает секции через foldTails только в широкой раскладке', () => {
  const sections = [
    { key: 'live', column: 1, collapsed: false, foldable: true, label: 'A', count: 1 },
    { key: 'past', column: 1, collapsed: true, foldable: true, label: 'B', count: 1 },
    { key: 'snapshots', column: 1, collapsed: true, foldable: true, label: 'C', count: 1 },
  ];
  const noop = () => undefined;
  const ctx = load(['sectionsFor'], {
    window: {
      SessionGroups: { activeFilters: () => ({ hideStale: false }) },
      PickerSections: { buildSections: () => sections, foldTails },
    },
    toggles: {}, projectRows: [], groups: [], snapshotItemsFor: noop, trackerIsHere: noop,
    transcriptRows: noop, snapshotsUnavailableHere: noop, waitingNow: noop, sublistCollapsed: {},
    layoutName: () => (ctx.fullscreen ? 'wide' : 'narrow'), collapsed: {}, order: {}, hidden: {},
    childRows: '', tree: false, openTails: new Set(), fullscreen: true,
  });
  const keys = () => [...ctx.sectionsFor('sessions', '').map(s => s.key)];
  assert.deepStrictEqual(keys(), ['live', 'tail:1']);
  // Второй выход функции — с деревом head.
  ctx.tree = true;
  assert.deepStrictEqual(keys(), ['live', 'tail:1']);
  ctx.tree = false;
  ctx.fullscreen = false;
  assert.deepStrictEqual(keys(), ['live', 'past', 'snapshots']);
});

test('новый показ окна закрывает многоточие', () => {
  const noop = () => undefined;
  const ctx = load(['beginShow'], {
    ROLE: 'picker', openTails: new Set([1, 2]), closeMenu: noop, closeInfo: noop, lettersFeed: { refresh: noop, stop: noop }, lettersPop: { leave: noop }, closeKeys: noop,
    invoke: () => Promise.resolve(), applyUsage: noop, paintUsage: noop,
    document: { body: { classList: { remove: noop } } }, search: { focus: noop, select: noop },
    advanceSnoozeNow: () => false, render: () => { assert.strictEqual(ctx.openTails.size, 0); },
    rows: [1], error: '', message: {}, refreshBell: noop, paintSearch: noop,
  });
  ctx.beginShow();
  assert.strictEqual(ctx.openTails.size, 0);
});

test('строка ⋯ — заголовок: выбор на неё не встаёт сам, ^K и действия молчат', () => {
  assert.match(SESSIONS_HTML, /const HEADER_KINDS = new Set\(\[[^\]]*'tail'[^\]]*\]\)/);
  const calls = [];
  const ctx = load(['openMenu', 'runAction'], {
    rows: [{ kind: 'tail', column: 1 }], active: 0, actionsFor: () => { calls.push('actions'); return []; },
  });
  ctx.openMenu();
  ctx.runAction(ctx.rows[0], 'info');
  assert.deepStrictEqual(calls, []);
});

test('второй клик двойного нажатия по ⋯ не попадает в строку, приехавшую под курсор', () => {
  const handler = SESSIONS_HTML.match(/\n {2}list\.addEventListener\('click', (\(e\) => \{[\s\S]*?\n {2}\})\);\n/);
  assert.ok(handler, 'обработчик клика списка не найден — тест сторожит не то');
  const chosen = [];
  const ctx = {
    menuOpen: false, suppressClick: false, tailClicked: false, active: 0, CONFIG: {},
    rows: [{ kind: 'tail' }, { kind: 'section' }, { kind: 'session' }],
    window: { OpenTransport: { noAutoplaceWanted: () => false } },
    openAnswers: () => {}, runAction: () => {}, phoneList: () => false, listStays: () => false, choose: () => chosen.push(ctx.rows[ctx.active].kind),
  };
  vm.createContext(ctx);
  vm.runInContext(`var onClick = ${handler[1]};`, ctx, { filename: 'sessions.html' });
  const click = (index, detail) => ctx.onClick({
    detail, shiftKey: false,
    target: {
      closest: (sel) => {
        if (sel === '.row, .subagent-row') return { dataset: { index: String(index) } };
        return sel === '.tail-row' && ctx.rows[index].kind === 'tail' ? {} : null;
      },
    },
  });
  // Двойное и тройное нажатие по ⋯: переключение одно, остальное глохнет.
  click(0, 1); click(1, 2); click(2, 3);
  assert.deepStrictEqual(chosen, ['tail']);
  // Отдельный клик следом и двойные по прочим строкам работают как прежде.
  click(1, 1); click(2, 1); click(2, 2);
  assert.deepStrictEqual(chosen, ['tail', 'section', 'session', 'session']);
});
