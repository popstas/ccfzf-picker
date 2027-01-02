// Строка переписки в Answer: под статусом задачи, мимо сравниваемой разметки.
// Все сессии и письма выдуманы.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const Glyph = require('../frontend-src/session-glyph.js');
const PickerAnswers = require('../frontend-src/picker-answers.js');
const UiState = require('../frontend-src/ui-state.js');
const SessionLetters = require('../frontend-src/session-letters.js');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const found = SESSIONS_HTML.match(new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`));
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

const frame = {
  kind: 'choices', id: 's1', version: 'v1', waiting: [],
  questions: [{ n: 1, text: 'Merge today?', options: [{ letter: 'a', text: 'yes' }] }],
};
const render = extra => PickerAnswers.render(PickerAnswers.initialState(frame), Date.now(), extra);

test('узел переписки стоит под статусом задачи, без статуса — под задачей, без задачи — под шапкой', () => {
  const node = '<div class="ans-letters" hidden></div>';
  const full = render({ taskHtml: 'task', statusHtml: '<div class="ans-status">st</div>' });
  assert.ok(full.includes(`<div class="ans-status">st</div>${node}`), full);
  const noStatus = render({ taskHtml: 'task' });
  assert.ok(noStatus.includes(`<div class="ans-task">task</div>${node}`), noStatus);
  const bare = render({});
  assert.match(bare, /^<div class="ans-head">(?:(?!ans-task).)*<\/div><div class="ans-letters" hidden><\/div>/s);
});

const now = () => Math.floor(Date.now() / 1000);
const me = { id: 's1', name: 'price-import', live: true, task: null };
const peer = (id, name) => ({ id, name, live: true, task: null });
const pair = (other, text, ago = 60) => ({
  a: me, b: other, at: now() - ago, count: 1, letters: [{ at: now() - ago, from: other.id, text }],
});

/** Страница с настоящими renderAnswers и paintAnswersLetters; узлы новые после каждой записи панели. */
function page(axes = {}) {
  let writes = 0;
  let box = null;
  let written = '';
  const ctx = {
    window: {
      PickerAnswers, UiState, SessionLetters, Vendors: require('../frontend-src/vendors.js'),
      PathMap: { vaultOf: () => '' },
    },
    uiToggles: {
      showLetters: { list: true, statusline: false, answer: true },
      showLastLetter: { list: true, statusline: false, answer: true },
      ...axes,
    },
    CONFIG: { letters: { keepMinutes: 60 } },
    chatHere: () => true,
    letterPairs: [pair(peer('s2', 'deploy-queue'), 'wait for my merge')],
    answersState: PickerAnswers.initialState(frame),
    answersHtml: '',
    answersBody: {
      set innerHTML(v) {
        writes++;
        written = v;
        box = v.includes('class="ans-letters"')
          ? { html: '', hidden: true, set innerHTML(x) { this.html = x; }, get innerHTML() { return this.html; } }
          : null;
      },
      get innerHTML() { return written; },
      querySelector: sel => (sel === '.ans-letters' ? box : null),
    },
    lastState: { sessions: [] },
    taskTitleHtml: Glyph.taskTitleHtml,
    answersRow: () => ctx.row,
    row: { id: 's1', live: true },
    answersHeadHtml: () => '<span class="label">price-import</span>',
    answersSessionOf: () => null,
    hasLog: () => false,
    answersRoot: { style: {}, prepend() {}, querySelector: () => null },
    answersPanel: { style: {} }, list: { style: {} }, message: { style: {} }, notice: '',
    ansStatus: { textContent: '', hidden: true }, selectionSync: { sync: () => {} },
    answersAsks: new Map(), answersAllowed: new Map(), obsidianVaults: [],
    notesShown: () => [], clarifyRefusal: () => '', syncAgain: () => {}, placeQuoted: () => {},
    paintNotes: () => {}, syncReplyBox: () => {}, paintAnswersSuggest: () => {}, requestWindowIcons: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(['letterKeep', 'lettersFor', 'paintAnswersLetters', 'renderAnswers'].map(sourceOf).join('\n'),
    ctx, { filename: 'sessions.html' });
  return { ctx, box: () => box, writes: () => writes };
}

test('в Answer конверты и последнее письмо одной строкой, стрелка у письма не повторяется', () => {
  const p = page();
  p.ctx.renderAnswers();
  const { html, hidden } = p.box();
  assert.strictEqual(hidden, false);
  assert.match(html, /class="env c\d".*class="last-letter".*deploy-queue.*wait for my merge/s);
  assert.strictEqual(html.match(/[↑↓]/g).length, 1, 'стрелка только на конверте');
});

test('новое письмо не переписывает панель: набранное и выделение на месте', () => {
  const p = page();
  p.ctx.renderAnswers();
  const before = p.box();
  p.ctx.letterPairs = [pair(peer('s2', 'deploy-queue'), 'go ahead', 1), pair(peer('s3', 'docs'), 'old', 90)];
  p.ctx.renderAnswers();
  assert.strictEqual(p.writes(), 1, 'answersBody.innerHTML не тронут');
  assert.strictEqual(p.box(), before);
  assert.match(before.html, /go ahead/);
  assert.strictEqual(before.html.match(/class="env c\d"/g).length, 2);
});

test('ось answer у каждой колонки своя', () => {
  const off = { list: true, statusline: false, answer: false };
  const noEnv = page({ showLetters: off });
  noEnv.ctx.renderAnswers();
  assert.doesNotMatch(noEnv.box().html, /class="env /);
  assert.match(noEnv.box().html, /class="arr c\d">↓/, 'без конвертов стрелка у письма');
  const noLine = page({ showLastLetter: off });
  noLine.ctx.renderAnswers();
  assert.match(noLine.box().html, /class="env /);
  assert.doesNotMatch(noLine.box().html, /last-letter/);
  const none = page({ showLetters: off, showLastLetter: off });
  none.ctx.renderAnswers();
  assert.deepStrictEqual([none.box().html, none.box().hidden], ['', true]);
});

test('без писем и у закрытой сессии узел скрыт', () => {
  for (const patch of [{ letterPairs: [] }, { row: { id: 's1', live: false } }, { row: undefined }]) {
    const p = page();
    Object.assign(p.ctx, patch);
    p.ctx.renderAnswers();
    assert.deepStrictEqual([p.box().html, p.box().hidden], ['', true], JSON.stringify(patch));
  }
});

test('в закреплённой шапке конвертов нет: имя и там, и тут рисует одна функция', () => {
  assert.doesNotMatch(sourceOf('sessionNameHtml'), /rowLetters|SessionLetters/);
  assert.doesNotMatch(sourceOf('answersHeadHtml'), /rowLetters|SessionLetters/);
});
