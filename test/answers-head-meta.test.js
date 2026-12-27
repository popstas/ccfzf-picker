// Величины строки списка в шапке Answer (Стас 25.12): контекст, кеш, промпты, возраст.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const Glyph = require('../frontend-src/session-glyph.js');
const PickerAnswers = require('../frontend-src/picker-answers.js');
const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

/** Страница с настоящими renderAnswers и sizeAgeHtml; узел `.meta` новый после каждой записи панели. */
function page() {
  let writes = 0;
  let node = null;
  let filled = 0;
  let kids = null;
  const ctx = {
    window: {
      PickerAnswers, Vendors: require('../frontend-src/vendors.js'), PathMap: { vaultOf: () => '' },
      SessionTree: require('../frontend-src/session-tree.js'), SessionGroups: { labelSessions: rows => rows },
    },
    answersState: PickerAnswers.initialState({
      kind: 'choices', id: 's1', version: 'v1', waiting: [],
      questions: [{ n: 1, text: 'Да?', options: [{ letter: 'a', text: 'да' }] }],
    }),
    answersHtml: '',
    answersBody: {
      set innerHTML(v) {
        writes++;
        node = v.includes('<div class="meta"></div>')
          ? { html: '', set innerHTML(x) { filled++; this.html = x; }, get innerHTML() { return this.html; } }
          : null;
        const dots = { innerHTML: '' };
        kids = v.includes('class="meta"') ? { hidden: true, dots, querySelector: () => dots } : null;
      },
      querySelector: sel => (sel === '.ans-head .meta' ? node : sel === '.ans-head .ans-kids' ? kids : null),
    },
    lastState: { sessions: [] },
    rowsOf: state => state.sessions,
    fitChildStrips: () => {},
    statusDotHtml: Glyph.statusDotHtml, deployNameHtml: Glyph.deployNameHtml,
    sessionName: Glyph.sessionName, escapeHtml: Glyph.escapeHtml, bellMode: 'off',
    row: { id: 's1', agentContextTokens: 91000, agentCacheAt: 0, promptCount: 2, lastActivity: 0 },
    head: '<div class="meta"></div>',
    answersHeadHtml: () => ctx.head,
    taskTitleHtml: require('../frontend-src/session-glyph.js').taskTitleHtml,
    answersRow: () => ctx.row,
    usageHtml: Glyph.usageHtml,
    promptsHtml: Glyph.promptsHtml,
    ageHtml: Glyph.ageHtml,
    toggles: { showContext: true, showCache: true, showPrompts: true },
    CONFIG: {},
    answersSessionOf: () => null,
    answersPanel: { style: {} },
    list: { style: {} },
    message: { style: {} },
    notice: '',
    ansStatus: { textContent: '', hidden: true }, selectionSync: { sync: () => {} },
    answersAsks: new Map(), answersAllowed: new Map(), obsidianVaults: [],
    notesShown: () => [],
    clarifyRefusal: () => '',
    syncAgain: () => {},
    placeQuoted: () => {}, paintNotes: () => {},
    syncReplyBox: () => {},
    paintAnswersSuggest: () => {},
    requestWindowIcons: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(['sizeAgeHtml', 'renderAnswers', 'hasLog', 'answersKidsHtml', 'childDotsHtml'].map(sourceOf).join('\n'), ctx, { filename: 'sessions.html' });
  return { ctx, meta: () => node.html, writes: () => writes, filled: () => filled, kids: () => kids };
}

const now = () => Math.floor(Date.now() / 1000);

test('в шапке контекст, кеш, промпты и возраст — теми же функциями и в том же порядке, что в списке', () => {
  const p = page();
  p.ctx.row = { ...p.ctx.row, agentCacheAt: now() - 60, lastActivity: now() - 360 };
  p.ctx.renderAnswers();
  assert.match(p.meta(), /class="usage".*91k.*class="cache.*class="prompts".*2.*class="age">6m/);
});

test('задача строки списка стоит своей строкой под шапкой; без задачи строки нет', () => {
  const p = page();
  p.ctx.renderAnswers();
  assert.doesNotMatch(p.ctx.answersHtml, /ans-task/);
  p.ctx.row = { ...p.ctx.row, task: { text: 'Починить <b>', vault: 'home', more: 1 } };
  p.ctx.renderAnswers();
  assert.match(p.ctx.answersHtml, /<\/div><div class="ans-task"><span class="label ttl" title="home: Починить &lt;b&gt; \(\+1 more\)">Починить &lt;b&gt;<\/span><span class="more">\+1<\/span><\/div>/);
});

test('смена одного возраста не переписывает панель, а только величины', () => {
  const p = page();
  p.ctx.row = { ...p.ctx.row, lastActivity: now() - 360 };
  p.ctx.renderAnswers();
  p.ctx.renderAnswers();
  assert.deepStrictEqual([p.writes(), p.filled()], [1, 1], 'тот же тик не пишет ничего');
  p.ctx.row = { ...p.ctx.row, lastActivity: now() - 720 };
  p.ctx.renderAnswers();
  assert.deepStrictEqual([p.writes(), p.filled()], [1, 2]);
  assert.match(p.meta(), />12m</);
});

test('после полной перерисовки новый узел величин заполнен снова', () => {
  const p = page();
  p.ctx.renderAnswers();
  p.ctx.head = '<div class="dot active"></div><div class="meta"></div>';
  p.ctx.renderAnswers();
  assert.deepStrictEqual([p.writes(), p.filled()], [2, 2]);
  assert.match(p.meta(), /91k/);
});

test('галки context, cache и prompts действуют на шапку', () => {
  const p = page();
  p.ctx.row = { ...p.ctx.row, agentCacheAt: now() - 60 };
  p.ctx.renderAnswers();
  p.ctx.toggles = { showContext: false, showCache: false, showPrompts: false };
  p.ctx.renderAnswers();
  assert.doesNotMatch(p.meta(), /usage|prompts/);
  assert.match(p.meta(), /class="age"/);
});

test('строка списка зовёт ту же sizeAgeHtml', () => {
  assert.ok(sourceOf('sessionItem').includes('sizeAgeHtml(session, nowSec)'));
});

// Кружки детей в шапке (Стас 27.12): живые потомки, мимо сравниваемой разметки.
const count = html => html.split('class="child-dot"').length - 1;
const FAMILY = [
  { id: 's1', title: 'head', live: true },
  { id: 'c1', title: 'kid-one', live: true, headId: 's1', agentState: 'active',
    deploy: [{ target: 'nb:ccfzf-picker', branch: 'feat/x' }] },
  { id: 'c2', title: 'kid-two', live: true, headId: 'c1' },
  { id: 'c3', title: 'kid-closed', live: false, headId: 's1' },
  { id: 'z', title: 'stranger', live: true },
];

test('в шапке — кружок на каждого живого потомка, закрытых и чужих нет', () => {
  const p = page();
  p.ctx.lastState = { sessions: FAMILY };
  p.ctx.renderAnswers();
  const { innerHTML } = p.kids().dots;
  assert.strictEqual(count(innerHTML), 2, innerHTML);
  assert.match(innerHTML, /data-id="c1" title="kid-one"[\s\S]*class="deploy"[\s\S]*data-id="c2" title="kid-two"/);
  assert.strictEqual(p.kids().hidden, false);
});

test('нет живых детей — место под кружки спрятано и пустое', () => {
  const p = page();
  p.ctx.lastState = { sessions: [FAMILY[0], FAMILY[3]] };
  p.ctx.renderAnswers();
  assert.strictEqual(p.kids().hidden, true);
  assert.strictEqual(p.kids().dots.innerHTML, '');
});

test('смена состояния ребёнка меняет кружок и не переписывает панель', () => {
  const p = page();
  p.ctx.lastState = { sessions: FAMILY };
  p.ctx.renderAnswers();
  const before = p.kids().dots.innerHTML;
  p.ctx.lastState = { sessions: FAMILY.map(r => (r.id === 'c2' ? { ...r, agentState: 'question' } : r)) };
  p.ctx.renderAnswers();
  assert.strictEqual(p.writes(), 1);
  assert.notStrictEqual(p.kids().dots.innerHTML, before);
});

test('место под кружки — в строке имени после всех меток', () => {
  const ctx = {
    window: { SessionGroups: { labelSessions: rows => rows } },
    lastState: { sessions: FAMILY }, rowsOf: state => state.sessions,
    statusDotHtml: () => '', bellMode: 'off', sessionNameHtml: () => '<span class="label">head</span>',
  };
  vm.createContext(ctx);
  vm.runInContext(sourceOf('answersHeadHtml'), ctx);
  assert.match(ctx.answersHeadHtml({ id: 's1' }), /<span class="label ans-name" title="Show in the list">head<\/span><span class="ans-kids" hidden><span class="child-dots"><\/span><span class="child-more"><\/span><\/span><\/div>/);
});

test('не влезшие кружки уходят под «+N» и в шапке, а не только в списке', () => {
  const dots = [{}, {}, {}, {}];
  const more = { textContent: '' };
  const box = {
    nextElementSibling: more, clientWidth: 100,
    get scrollWidth() { return 40 * dots.filter(d => !d.hidden).length; },
    querySelectorAll: () => dots,
  };
  const ctx = { list: { querySelectorAll: () => [] }, answersBody: { querySelectorAll: () => [box] } };
  vm.createContext(ctx);
  vm.runInContext(sourceOf('fitChildStrips'), ctx);
  ctx.fitChildStrips();
  assert.strictEqual(more.textContent, '+2');
});
