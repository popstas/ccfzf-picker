// Esc в окне Answer всегда закрывает окно, откуда бы его ни открыли. Функции
// вычитываются из sessions.html и исполняются в vm — тем же приёмом, что в
// answers-polish-page.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const NO_SUGGEST = require('./no-suggest');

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

/** Страница окна Answer с настоящими openAnswers, leaveAnswers, applyAnswers и Esc/Tab. */
function page({ frames = {} } = {}) {
  const log = { hidden: 0, loaded: [] };
  const ctx = {
    ROLE: 'answers',
    window: {
      PickerAnswers, ActionHotkey,
      PickerMode: { stripPrefix: s => s.replace(/^\/a\b/, ''), withPrefix: (s, m) => `/${m[0]} ${s}` },
      getSelection: () => ({ removeAllRanges: () => {}, toString: () => '' }),
    },
    document: { activeElement: null },
    CONFIG: { annotateKey: 'Alt+Q', answersAfterSend: 'next' },
    answersState: null,
    answersBusy: false, answersReopening: new Set(),
    answersEnding: false,
    answersSeq: 0,
    answersDone: new Set(), falseCallFailed: '',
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
  vm.runInContext(['notesNow', 'sendingThis', 'withOpenNote', 'closeDraft', 'finishDraft', 'draftKeydown', 'guardFieldKeys', 'replyKeydown',
    'answersRow', 'seenFromAnswers', 'goToNeighbour', 'lastInQueue', 'endFromAnswers', 'applyAnswers', 'answersKeydown',
    'showMode', 'openAnswers', 'leaveAnswers'].map(sourceOf).join('\n')
    + '\nfunction annotateSelection() {}\nfunction refreshAnswers() {}' + NO_SUGGEST, ctx, { filename: 'sessions.html' });
  const press = (code, k, mods) => ctx.answersKeydown(key(code, k, mods));
  return { ctx, log, press };
}

const FRAMES = { first: review('s1', ['s1', 's2']), s1: review('s1', ['s1', 's2']), s2: review('s2', ['s1', 's2']) };
const esc = p => p.press('Escape', 'Escape');

test('Esc закрывает окно при любом входе', () => {
  for (const open of [[null, { byHotkey: true }], [null], ['s2']]) {
    const p = page({ frames: FRAMES });
    p.ctx.openAnswers(...open);
    assert.ok(esc(p));
    assert.strictEqual(p.log.hidden, 1, JSON.stringify(open));
    assert.strictEqual(p.ctx.search.value, '', 'режим не снят');
  }
});

test('Tab к соседу → Esc закрывает окно', () => {
  const p = page({ frames: FRAMES });
  p.ctx.openAnswers(null);
  p.press('Tab', 'Tab');
  assert.deepStrictEqual(p.log.loaded.slice(-1), ['s2']);
  esc(p);
  assert.strictEqual(p.log.hidden, 1);
});

test('ошибка загрузки и «Loading…»: Esc тоже закрывает окно', () => {
  for (const text of ['no manager', 'Loading…']) {
    const p = page();
    p.ctx.loadAnswers = () => { p.ctx.answersState = PickerAnswers.errorState(text); };
    p.ctx.openAnswers(null);
    assert.ok(esc(p));
    assert.strictEqual(p.log.hidden, 1, text);
  }
});

test('Esc в открытом поле ответа закрывает только поле, окно остаётся', () => {
  const p = page({ frames: FRAMES });
  p.ctx.openAnswers(null);
  p.ctx.answersState = { ...p.ctx.answersState, reply: { text: '' } };
  esc(p);
  assert.strictEqual(p.log.hidden, 0);
  assert.ok(!p.ctx.answersState.reply, 'поле не закрыто');
  esc(p);
  assert.strictEqual(p.log.hidden, 1, 'второй Esc, без поля, должен гасить');
});

test('старый ключ answersHotkeyEscCloses в конфиге — не ошибка', () => {
  const config = normalizeConfig({ answersHotkeyEscCloses: false });
  assert.ok(!('answersHotkeyEscCloses' in config));
});
