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
      UiState: require('../frontend-src/ui-state.js'),
    },
    uiToggles: {},
    sessionIdHtml: Glyph.sessionIdHtml,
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
    row: { id: 's1', agentContextTokens: 91000, agentCacheAt: 0, promptCount: 12, lastActivity: 0 },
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
    answersRoot: { style: {}, prepend() {}, querySelector: sel => sel === '.ans-head' ? null : ctx.answersBody.querySelector(sel) },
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

test('в шапке кеш, контекст, промпты и возраст — теми же функциями и в том же порядке, что в списке', () => {
  const p = page();
  p.ctx.row = { ...p.ctx.row, agentCacheAt: now() - 60, lastActivity: now() - 360 };
  p.ctx.renderAnswers();
  assert.match(p.meta(), /class="usage".*class="cache.*91k.*class="prompts">🗨︎12<\/div>.*class="age">6m/);
});

test('в шапке промпты скрываются ниже showFrom и красятся по CONFIG.prompts', () => {
  const p = page();
  p.ctx.row = { ...p.ctx.row, promptCount: 2 };
  p.ctx.renderAnswers();
  assert.doesNotMatch(p.meta(), /class="prompts/);
  p.ctx.row = { ...p.ctx.row, promptCount: 30 };
  p.ctx.renderAnswers();
  assert.match(p.meta(), /<div class="prompts warn">🗨︎30<\/div>/);
  p.ctx.row = { ...p.ctx.row, promptCount: 50 };
  p.ctx.renderAnswers();
  assert.match(p.meta(), /<div class="prompts hot">🗨︎50<\/div>/);
  p.ctx.CONFIG = { prompts: { showFrom: 0, warn: 5, hot: 10 } };
  p.ctx.row = { ...p.ctx.row, promptCount: 2 };
  p.ctx.renderAnswers();
  assert.match(p.meta(), /<div class="prompts">🗨︎2<\/div>/);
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

// Шапка читает ось `answer`, а не `list` (Стас 27.12).
const headDefaults = () => ({
  toggles: {
    showId: { list: false, statusline: true, answer: false },
    showContext: { list: true, statusline: true, answer: 'list' },
    showCache: { list: true, statusline: false, answer: 'list' },
    showPrompts: { list: true, statusline: false, answer: 'list' },
    showAge: { list: true, statusline: false, answer: true },
  },
});
const UiState = require('../frontend-src/ui-state.js');
function headMeta(file) {
  const p = page();
  p.ctx.row = { ...p.ctx.row, id: 'abcd1234', agentCacheAt: now() - 60, lastActivity: now() - 360 };
  p.ctx.uiToggles = UiState.normalizeUiState(file, headDefaults()).toggles;
  p.ctx.toggles = UiState.listColumns(p.ctx.uiToggles);
  p.ctx.renderAnswers();
  return p.meta().replace(/cache[^<]*">\d+/, 'cache">N');
}

test('файл прежней версии даёт ту же шапку: cache, context, prompts — как в списке, возраст есть', () => {
  const same = (file, shown) => {
    const p = page();
    p.ctx.row = { ...p.ctx.row, id: 'abcd1234', agentCacheAt: now() - 60, lastActivity: now() - 360 };
    p.ctx.toggles = shown;
    const before = p.ctx.sizeAgeHtml(p.ctx.row, now()).replace(/cache[^<]*">\d+/, 'cache">N');
    assert.strictEqual(headMeta(file), before);
  };
  same({}, { showContext: true, showCache: true, showPrompts: true });
  same({ toggles: { showContext: false, showPrompts: false } },
    { showContext: false, showCache: true, showPrompts: false });
});

test('answer у id ставит номер первым в .meta; снятая ось убирает свой элемент; list на шапку не влияет', () => {
  assert.match(headMeta({ toggles: { showId: { answer: true } } }), /^<span class="sid">abcd<\/span><div class="usage"/);
  assert.doesNotMatch(headMeta({}), /sid/);
  assert.doesNotMatch(headMeta({ toggles: { showAge: { answer: false } } }), /class="age"/);
  assert.doesNotMatch(headMeta({ toggles: { showContext: { answer: false }, showCache: { answer: false } } }), /usage/);
  const listOff = headMeta({ toggles: { showContext: { list: false, answer: true }, showAge: { list: false } } });
  assert.match(listOff, /class="usage".*class="age"/);
});

test('автопилот в шапке — по своей оси answer, номер из строки имени ушёл', () => {
  const name = uiToggles => {
    const ctx = {
      window: { SessionGroups: { labelSessions: rows => rows }, UiState },
      lastState: { sessions: [{ id: 's1', autopilot: true }] }, rowsOf: state => state.sessions,
      statusDotHtml: () => '', bellMode: 'off', uiToggles,
      sessionNameHtml: (row, depth, tail, title, mark, showId) =>
        `<span class="label">head</span>${row.autopilot && !row.hideAutopilotMark ? 'AP' : ''}${showId ? 'ID' : ''}`,
    };
    vm.createContext(ctx);
    vm.runInContext(sourceOf('answersHeadHtml'), ctx);
    return ctx.answersHeadHtml({ id: 's1' });
  };
  assert.match(name({}), /AP<span/);
  assert.match(name({ showAutopilot: { list: true, answer: false } }), /<\/span><span class="ans-kids"/);
  assert.doesNotMatch(name({ showId: { list: true, answer: true } }), /ID/);
  assert.doesNotMatch(SESSIONS_HTML, /\.ans-row \.sid \{ display: none; \}/);
});

test('галка answer строки autopilot прячет в шапке оба значка', () => {
  const name = (row, markFor, uiToggles = {}) => {
    const ctx = {
      window: { SessionGroups: { labelSessions: rows => rows }, UiState },
      lastState: { sessions: [{ id: 's1', ...row }] }, rowsOf: state => state.sessions,
      statusDotHtml: () => '', bellMode: 'off', uiToggles,
      sessionNameHtml: session => `<span class="label">head</span>${Glyph.autopilotNameHtml(session, markFor)}`,
    };
    vm.createContext(ctx);
    vm.runInContext(sourceOf('answersHeadHtml'), ctx);
    return ctx.answersHeadHtml({ id: 's1' });
  };
  const off = { showAutopilot: { list: true, answer: false } };
  for (const [row, markFor] of [[{ live: true, autopilot: true }, 'autopilot'], [{ live: true, autopilot: false }, 'manual'],
    [{ live: true }, 'manual']]) {
    assert.match(name(row, markFor), /apname/, markFor);
    assert.doesNotMatch(name(row, markFor, off), /apname/, markFor);
  }
});

test('строка списка зовёт ту же sizeAgeHtml', () => {
  assert.ok(sourceOf('sessionItem').includes('sizeAgeHtml(session, nowSec)'));
});

test('showAge: list false убирает возраст у сессии, находка его сохраняет', () => {
  const p = page();
  p.ctx.toggles = { showAge: false };
  assert.doesNotMatch(p.ctx.sizeAgeHtml(p.ctx.row, now()), /class="age"/);
  assert.match(p.ctx.sizeAgeHtml({ ...p.ctx.row, found: { match: 'x' } }, now()), /class="age"/);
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
    window: { SessionGroups: { labelSessions: rows => rows }, UiState: require('../frontend-src/ui-state.js') },
    uiToggles: {},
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
  const ctx = { list: { querySelectorAll: () => [] }, answersRoot: { querySelectorAll: () => [box] } };
  vm.createContext(ctx);
  vm.runInContext(sourceOf('fitChildStrips'), ctx);
  ctx.fitChildStrips();
  assert.strictEqual(more.textContent, '+2');
});

test('поля карточки сообщения встают после того, как шапка дописана: от неё зависит место карточки', () => {
  const p = page();
  const seen = [];
  p.ctx.placeCardEdit = () => seen.push(['правка', p.filled()]);
  p.ctx.placeRewriteBox = () => seen.push(['указание', p.filled()]);
  p.ctx.renderAnswers();
  assert.deepStrictEqual(seen.at(-1), ['указание', 1]);
  assert.deepStrictEqual(seen.filter(s => s[0] === 'правка').at(-1), ['правка', 1]);
});
