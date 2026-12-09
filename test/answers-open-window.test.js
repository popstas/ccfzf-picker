// Клавиша `e` режима ответов — перейти в окно сессии кадра. Чистая часть
// (`onKey`, подсказки) и страничная (`openFromAnswers`, `applyAnswers`) —
// страница вычитывается из sessions.html и исполняется в vm, как у соседей.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const A = require('../frontend-src/picker-answers.js');
const ActionHotkey = require('../frontend-src/action-hotkey.js');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

const waiting = [{ id: 's1', name: 's1' }, { id: 's2', name: 's2' }];
const base = { version: 'v1', id: 's1', name: 's1', state: 'idle', at: 1000, waiting };
const FRAMES = {
  review: { ...base, kind: 'review', text: 'Готово.', notesOk: true },
  choices: { ...base, kind: 'choices', questions: [{ n: 1, text: 'q', options: ['a', 'b', 'c', 'd', 'e'].map(letter => ({ letter, text: letter })) }] },
  dialog: { ...base, kind: 'dialog', dialog: { question: 'q', options: [{ n: 1, text: 'x' }] } },
  none: { ...base, kind: 'none', reason: 'ответ отправлен' },
};

// ── onKey ───────────────────────────────────────────────────────────────────

test('e в каждом кадре с id отдаёт open и не отмечает просмотренной', () => {
  for (const [kind, f] of Object.entries(FRAMES)) {
    const out = A.onKey(A.initialState(f), 'e');
    assert.strictEqual(out.open, 's1', kind);
    assert.strictEqual(out.handled, true, kind);
    assert.strictEqual(out.seen, undefined, `${kind}: просмотренной не делает`);
    assert.strictEqual(out.go, undefined, `${kind}: по списку не идёт`);
  }
});

test('e в choices не выбирает вариант e, он выбирается цифрой', () => {
  const st = A.initialState(FRAMES.choices);
  const out = A.onKey(st, 'e');
  assert.deepStrictEqual(out.state.picks, []);
  assert.strictEqual(out.send, undefined);
  assert.deepStrictEqual(A.onKey(st, '5').state.picks, [{ n: 1, letter: 'e' }], 'вариант e — цифрой 5');
});

test('e без кадра, на «Loading…», с Shift и с Ctrl — не открывает', () => {
  const st = A.initialState(FRAMES.review);
  for (const out of [
    A.onKey(A.errorState('x'), 'e'),
    A.onKey(A.loadingState(st, 's2'), 'e'),
    A.onKey(st, { key: 'e', shift: true }),
  ]) {
    assert.strictEqual(out.open, undefined);
    assert.strictEqual(out.handled, true);
  }
  assert.strictEqual(A.onKey(st, { key: 'e', ctrl: true }).handled, false);
});

test('e в открытом поле ответа — ввод, окно не открывается', () => {
  const out = A.onKey({ ...A.initialState(FRAMES.review), reply: { text: '' } }, 'e');
  assert.strictEqual(out.open, undefined);
  assert.strictEqual(out.handled, false);
});

test('у — та же e: keyOfEvent берёт букву по code', () => {
  assert.strictEqual(A.keyOfEvent({ code: 'KeyE', key: 'у' }), 'e');
});

test('подсказки: e window во всех кадрах с id, на «Loading…» и без id — нет', () => {
  for (const [kind, f] of Object.entries(FRAMES)) {
    assert.ok(A.render(A.initialState(f), 0).includes('e window'), kind);
  }
  assert.ok(!A.render(A.errorState('x'), 0).includes('e window'));
  assert.ok(!A.render(A.loadingState(A.initialState(FRAMES.review), 's2'), 0).includes('e window'));
  assert.ok(!A.render({ ...A.initialState(FRAMES.review), reply: { text: '' } }, 0).includes('e window'));
});

test('подсказка review: Esc back есть, Alt+Q при открытом поле не обещан', () => {
  const closed = A.render(A.initialState(FRAMES.review), 0, { noteKey: 'Alt+Q' });
  assert.ok(closed.includes('Esc back') && closed.includes('Alt+Q comment'), closed);
  const open = A.render({ ...A.initialState(FRAMES.review), reply: { text: '' } }, 0, { noteKey: 'Alt+Q' });
  assert.ok(!open.includes('Alt+Q'), open);
});

// ── страница ────────────────────────────────────────────────────────────────

function page(frame, { rows = [{ id: 's1', kind: 'session' }] } = {}) {
  const log = { opened: [], focused: [], left: 0, seen: [], done: 0 };
  const ctx = {
    window: { PickerAnswers: A, ActionHotkey, getSelection: () => ({ removeAllRanges: () => {}, toString: () => '' }) },
    document: { activeElement: null },
    CONFIG: { annotateKey: 'Alt+Q', answersAfterSend: 'stay' },
    answersState: A.initialState(frame),
    answersBusy: false,
    answersDone: new Set(),
    answersNotes: new Map(),
    answersDraft: null,
    answersBox: { value: '', hidden: true, focus: () => {} },
    answersReply: { value: '', hidden: true, focus: () => {} },
    answersPanel: { querySelector: () => null },
    answersZoom: 100,
    lastState: { sessions: rows },
    rowsOf: () => rows,
    markSeenNow: row => { log.seen.push(row.id); return Promise.resolve(''); },
    openSession: row => log.opened.push(row),
    focusSession: row => log.focused.push(row),
    goToNeighbour: () => { log.done++; },
    leaveAnswers: () => { log.left++; },
    focusSearch: () => {},
    render: () => {},
    shownModeAndQuery: () => ({ mode: 'answers' }),
  };
  vm.createContext(ctx);
  vm.runInContext(['notesNow', 'sendingThis', 'closeDraft', 'draftKeydown', 'guardFieldKeys', 'replyKeydown',
    'answersRow', 'seenFromAnswers', 'openFromAnswers', 'applyAnswers', 'answersKeydown'].map(sourceOf).join('\n')
    + '\nfunction annotateSelection() {}\nfunction sendAnswers() {}\nfunction endFromAnswers() {}', ctx, { filename: 'sessions.html' });
  return { ctx, log };
}

const key = (code, k) => {
  const e = { code, key: k, prevented: false };
  e.preventDefault = () => { e.prevented = true; };
  return e;
};

test('e на странице: выход из режима и openSession со строкой списка, без отметки', () => {
  for (const [kind, f] of Object.entries(FRAMES)) {
    const { ctx, log } = page(f);
    const e = key('KeyE', 'e');
    assert.strictEqual(ctx.answersKeydown(e), true, kind);
    assert.ok(e.prevented, kind);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(log.opened)), [{ id: 's1', kind: 'session' }], kind);
    assert.strictEqual(log.left, 1, kind);
    assert.deepStrictEqual(log.seen, [], `${kind}: просмотренной не отмечает`);
    assert.strictEqual(ctx.answersDone.size, 0, `${kind}: в разобранные не попадает`);
    assert.strictEqual(log.done, 0, kind);
  }
});

test('у на физической E — то же, что e', () => {
  const { ctx, log } = page(FRAMES.review);
  assert.strictEqual(ctx.answersKeydown(key('KeyE', 'у')), true);
  assert.strictEqual(log.opened.length, 1);
});

test('e по сессии не из списка: подъём окна по id', () => {
  const { ctx, log } = page(FRAMES.review, { rows: [] });
  ctx.answersKeydown(key('KeyE', 'e'));
  assert.deepStrictEqual(JSON.parse(JSON.stringify(log.focused)), [{ id: 's1' }]);
  assert.deepStrictEqual(log.opened, []);
});

test('e в choices на странице не выбирает вариант', () => {
  const { ctx, log } = page(FRAMES.choices);
  ctx.answersKeydown(key('KeyE', 'e'));
  assert.deepStrictEqual(ctx.answersState.picks, []);
  assert.strictEqual(log.opened.length, 1);
});

test('e, пока ответ уходит, всё равно открывает окно', () => {
  const { ctx, log } = page(FRAMES.review);
  ctx.answersBusy = { id: 's1', version: 'v1' };
  ctx.answersKeydown(key('KeyE', 'e'));
  assert.strictEqual(log.opened.length, 1);
});

test('e в открытом поле ответа — ввод: окно не открывается, событие не гасится', () => {
  const { ctx, log } = page(FRAMES.review);
  ctx.answersState = { ...ctx.answersState, reply: { text: '' } };
  const e = key('KeyE', 'e');
  assert.strictEqual(ctx.answersKeydown(e), true);
  assert.ok(!e.prevented);
  assert.deepStrictEqual(log.opened, []);
});
