// Esc в режиме ответов, открытом глобальным хоткеем, гасит пикер
// (`answersHotkeyEscCloses`). Функции вычитываются из sessions.html и
// исполняются в vm — тем же приёмом, что в answers-polish-page.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PickerAnswers = require('../frontend-src/picker-answers.js');
const ActionHotkey = require('../frontend-src/action-hotkey.js');
const { normalizeConfig } = require('../frontend-src/config-shape.js');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

function key(code, k, mods = {}) {
  const e = { code, key: k, prevented: false, repeat: false, ...mods };
  e.preventDefault = () => { e.prevented = true; };
  return e;
}

const waiting = ids => ids.map(id => ({ id, name: id }));
const review = (id, ids) => ({
  version: `v-${id}`, id, name: id, state: 'idle', at: 1000, kind: 'review',
  text: 'Готово.', notesOk: true, waiting: waiting(ids),
});

/** Страница с настоящими openAnswers, leaveAnswers, applyAnswers и Esc/Tab. */
function page({ escCloses = true, frames = {} } = {}) {
  const log = { hidden: 0, left: [], loaded: [] };
  const ctx = {
    window: {
      PickerAnswers, ActionHotkey,
      PickerMode: { stripPrefix: s => s.replace(/^\/a\b/, ''), withPrefix: (s, m) => `/${m[0]} ${s}` },
      getSelection: () => ({ removeAllRanges: () => {}, toString: () => '' }),
    },
    document: { activeElement: null },
    CONFIG: { annotateKey: 'Alt+Q', answersAfterSend: 'next', answersHotkeyEscCloses: escCloses },
    answersState: null,
    answersByHotkey: false,
    answersFrame: true,
    answersBusy: false,
    answersEnding: false,
    answersSeq: 0,
    answersDone: new Set(),
    answersNotes: new Map(),
    answersPicks: new Map(),
    answersReplies: new Map(),
    keepDraft: () => {},
    answersDraft: null,
    answersBox: { value: '', hidden: true, focus: () => {} },
    answersReply: { value: '', hidden: true, focus: () => {} },
    answersPanel: { querySelector: () => null },
    shownQuestions: () => ctx.answersPanel,
    answersZoom: 100,
    lastState: { sessions: [] },
    rowsOf: () => [],
    search: { value: '', focus: () => {}, setSelectionRange: () => {} },
    markSeenNow: () => Promise.resolve(''),
    showNotice: () => {},
    invoke: async (cmd) => { if (cmd === 'hide_picker') log.hidden++; },
    loadAnswers: (id) => {
      log.loaded.push(id);
      // Как loadAnswers после ответа менеджера: кадр сессии `id` (или первой).
      const f = frames[id || 'first'];
      if (f) ctx.answersState = PickerAnswers.initialState(f);
    },
    render: () => {},
    onSearchInput: () => {},
    focusSearch: () => {},
    shownModeAndQuery: () => ({ mode: ctx.search.value.startsWith('/a') ? 'answers' : 'list' }),
    syncReplyBox: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(['notesNow', 'sendingThis', 'withOpenNote', 'closeDraft', 'draftKeydown', 'guardFieldKeys', 'replyKeydown',
    'answersRow', 'seenFromAnswers', 'goToNeighbour', 'endFromAnswers', 'applyAnswers', 'answersKeydown',
    'showMode', 'openAnswers', 'leaveAnswers'].map(sourceOf).join('\n')
    + '\nfunction annotateSelection() {}\nfunction refreshAnswers() {}', ctx, { filename: 'sessions.html' });
  const press = (code, k, mods) => ctx.answersKeydown(key(code, k, mods));
  return { ctx, log, press };
}

const FRAMES = { first: review('s1', ['s1', 's2']), s1: review('s1', ['s1', 's2']), s2: review('s2', ['s1', 's2']) };
const esc = p => p.press('Escape', 'Escape');

test('умолчание answersHotkeyEscCloses — true, выключает только булев false', () => {
  assert.strictEqual(normalizeConfig(null).answersHotkeyEscCloses, true);
  assert.strictEqual(normalizeConfig({ answersHotkeyEscCloses: false }).answersHotkeyEscCloses, false);
  assert.strictEqual(normalizeConfig({ answersHotkeyEscCloses: true }).answersHotkeyEscCloses, true);
  for (const junk of ['false', 0, null, 'no', [], {}]) {
    assert.strictEqual(normalizeConfig({ answersHotkeyEscCloses: junk }).answersHotkeyEscCloses, true,
      `мусор ${JSON.stringify(junk)} должен читаться как true`);
  }
});

test('хоткей + Esc гасит пикер', () => {
  const p = page({ frames: FRAMES });
  p.ctx.openAnswers(null, { byHotkey: true });
  assert.ok(esc(p));
  assert.strictEqual(p.log.hidden, 1, 'пикер не погашен');
  assert.strictEqual(p.ctx.search.value, '', 'режим не снят');
  assert.strictEqual(p.ctx.answersFrame, false, 'рама ответов не снята перед гашением');
  assert.strictEqual(p.ctx.answersByHotkey, false);
});

test('хоткей при выключенной настройке: Esc ведёт в список', () => {
  const p = page({ escCloses: false, frames: FRAMES });
  p.ctx.openAnswers(null, { byHotkey: true });
  esc(p);
  assert.strictEqual(p.log.hidden, 0);
  assert.strictEqual(p.ctx.search.value, '');
});

test('вход не с хоткея (^R, «?», ^K, строка ждущих): Esc ведёт в список', () => {
  const p = page({ frames: FRAMES });
  p.ctx.openAnswers(null);
  esc(p);
  assert.strictEqual(p.log.hidden, 0);
  p.ctx.openAnswers('s2');
  esc(p);
  assert.strictEqual(p.log.hidden, 0);
});

test('хоткей → Tab к соседу → Esc гасит: признак живёт при переходах', () => {
  const p = page({ frames: FRAMES });
  p.ctx.openAnswers(null, { byHotkey: true });
  p.press('Tab', 'Tab');
  assert.deepStrictEqual(p.log.loaded.slice(-1), ['s2']);
  assert.strictEqual(p.ctx.answersByHotkey, true, 'Tab потерял признак');
  esc(p);
  assert.strictEqual(p.log.hidden, 1);
});

test('хоткей → гашение → вход из списка → Esc в список: признак не переехал', () => {
  const p = page({ frames: FRAMES });
  p.ctx.openAnswers(null, { byHotkey: true });
  esc(p);
  assert.strictEqual(p.log.hidden, 1);
  p.ctx.openAnswers('s1');
  esc(p);
  assert.strictEqual(p.log.hidden, 1, 'второй Esc погасил пикер, хотя вход был из списка');
});

test('вход с хоткея после входа из списка снова ставит признак', () => {
  const p = page({ frames: FRAMES });
  p.ctx.openAnswers('s1');
  p.ctx.openAnswers(null, { byHotkey: true });
  esc(p);
  assert.strictEqual(p.log.hidden, 1);
});

test('ошибка загрузки кадра после хоткея: Esc тоже гасит пикер', () => {
  // Менеджера нет — loadAnswers кладёт заглушку с ошибкой, кадра в ней нет.
  const p = page();
  p.ctx.loadAnswers = () => { p.ctx.answersState = PickerAnswers.errorState('no manager'); };
  p.ctx.openAnswers(null, { byHotkey: true });
  assert.ok(esc(p));
  assert.strictEqual(p.log.hidden, 1);
});

test('«Loading…» после хоткея: Esc гасит пикер', () => {
  const p = page();
  p.ctx.loadAnswers = () => { p.ctx.answersState = PickerAnswers.errorState('Loading…'); };
  p.ctx.openAnswers(null, { byHotkey: true });
  esc(p);
  assert.strictEqual(p.log.hidden, 1);
});

test('Esc в открытом поле ответа закрывает только поле, пикер остаётся', () => {
  const p = page({ frames: FRAMES });
  p.ctx.openAnswers(null, { byHotkey: true });
  p.ctx.answersState = { ...p.ctx.answersState, reply: { text: '' } };
  esc(p);
  assert.strictEqual(p.log.hidden, 0);
  assert.ok(!p.ctx.answersState.reply, 'поле не закрыто');
  assert.strictEqual(p.ctx.answersByHotkey, true, 'признак пропал вместе с полем');
  esc(p);
  assert.strictEqual(p.log.hidden, 1, 'второй Esc, без поля, должен гасить');
});
