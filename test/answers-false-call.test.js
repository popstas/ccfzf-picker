// Ложный вызов в режиме ответов (Стас 26.12): `Shift+Q` и кнопка делают то же,
// что `q`, и шлют текст кадра команде `claude-wt session false-call`. Чистые
// функции — напрямую, страница — функциями из sessions.html в vm.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const NO_SUGGEST = require('./no-suggest');

const PickerAnswers = require('../frontend-src/picker-answers.js');
const ActionHotkey = require('../frontend-src/action-hotkey.js');
const { initialState, errorState, loadingState, falseCallOf, onKey, onClick, render, keyOfEvent } = PickerAnswers;

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

const SHIFT_Q = { key: 'q', shift: true };
const BUTTON = '<button type="button" class="ans-false" title="Mark seen and save the text as a false call">⇧Q false call</button>';

const waiting = ids => ids.map(id => ({ id, name: id }));
const review = (id = 's1', ids = ['s1', 's2'], over = {}) => ({
  version: `v-${id}`, id, name: id, state: 'idle', kind: 'review',
  text: 'Жду сборку.', notesOk: true, waiting: waiting(ids), ...over,
});
const choices = () => review('s1', ['s1', 's2'], {
  kind: 'choices', text: undefined, message: 'Итог хода.',
  questions: [
    { n: 1, text: 'Мержить?', options: [{ letter: 'a', text: 'Да' }, { letter: 'b', text: 'Нет' }] },
    { n: 2, text: 'Катить?', options: [{ letter: 'a', text: 'Да' }] },
  ],
});
const dialog = () => review('s1', ['s1'], {
  kind: 'dialog', text: undefined, message: 'Нужно разрешение.',
  dialog: { question: 'Allow Bash?', options: [{ n: 1, text: 'Yes' }] },
});

// ── чистые функции ──────────────────────────────────────────────────────────

test('текст по виду кадра: ответ, вопросы, диалог, причина', () => {
  assert.deepStrictEqual(falseCallOf(review()), { kind: 'review', text: 'Жду сборку.' });
  assert.deepStrictEqual(falseCallOf(choices()), {
    kind: 'choices', text: '1. Мержить?\na) Да\nb) Нет\n\n2. Катить?\na) Да\n\nИтог хода.',
  });
  assert.deepStrictEqual(falseCallOf(dialog()), { kind: 'dialog', text: 'Allow Bash?\n\nНужно разрешение.' });
  assert.deepStrictEqual(falseCallOf(review('s1', ['s1'], { kind: 'none', text: undefined, reason: 'ответ отправлен' })),
    { kind: 'none', text: 'answer sent' });
});

test('Shift+Q — просмотрено, переход и запись; кнопка — то же', () => {
  const state = initialState(review());
  const out = onKey(state, SHIFT_Q);
  assert.strictEqual(out.seen, 's1');
  assert.strictEqual(out.go, 'next');
  assert.deepStrictEqual(out.falseCall, { kind: 'review', text: 'Жду сборку.' });
  assert.deepStrictEqual(onClick(state, { falseCall: true }), out);
  // Простая `q` файла не пишет.
  assert.strictEqual(onKey(state, { key: 'q' }).falseCall, undefined);
});

test('не работает и кнопки нет: без id, на Loading…, при открытом поле, на старом ответе', () => {
  const old = review('s1', ['s1'], { readOnly: true, history: { index: 1, total: 3, next: 'x' } });
  const states = {
    'без id': errorState('x'),
    'Loading…': loadingState(initialState(review()), 's2'),
    'открытое поле': { ...initialState(review()), reply: { text: '' } },
    'старый ответ': initialState(old),
  };
  for (const [name, state] of Object.entries(states)) {
    const out = onKey(state, SHIFT_Q);
    assert.strictEqual(out.falseCall, undefined, name);
    assert.strictEqual(out.seen, undefined, name);
    assert.ok(!render(state).includes('ans-false'), name);
  }
  // Последний ответ истории — не старый, даже отвеченный.
  const latest = initialState(review('s1', ['s1'], { readOnly: true, history: { index: 3, total: 3 } }));
  assert.ok(onKey(latest, SHIFT_Q).falseCall);
});

test('в поле ответа Shift+Q — набор', () => {
  const out = onKey({ ...initialState(review()), reply: { text: 'а' } }, SHIFT_Q);
  assert.strictEqual(out.handled, false);
});

test('кадр самозакрытой сессии: q на нём работает, значит и ложный вызов', () => {
  const state = initialState(review('s1', ['s1'], { closed: true, readOnly: true }));
  assert.deepStrictEqual(onKey(state, SHIFT_Q).falseCall, { kind: 'review', text: 'Жду сборку.' });
  assert.ok(render(state).includes(BUTTON));
});

test('кнопка есть на кадрах ответа, вопросов, диалога и без вопросов', () => {
  for (const frame of [review(), choices(), dialog(), review('s1', ['s1'], { kind: 'none', reason: 'x' })]) {
    const html = render(initialState(frame));
    assert.ok(html.includes(BUTTON), `${frame.kind}: ${html}`);
  }
});

test('русская раскладка: Shift на физической Q — та же клавиша', () => {
  assert.strictEqual(keyOfEvent({ code: 'KeyQ', key: 'Й', shiftKey: true }), 'q');
});

// ── страница ────────────────────────────────────────────────────────────────

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

const flush = () => new Promise(resolve => setImmediate(resolve));
const plain = v => JSON.parse(JSON.stringify(v));

/** Страница на кадре `frame`; `reply` — что отдаст `session_false_call`. */
function page({ frame = review(), rows = [], reply = () => Promise.resolve({ ok: true }) } = {}) {
  const log = { seen: [], sent: [], notices: [], loaded: [], hidden: 0 };
  const box = () => ({ value: '', hidden: true, focus: () => {} });
  const ctx = {
    window: { PickerAnswers, ActionHotkey, getSelection: () => ({ toString: () => '' }) },
    document: { activeElement: null },
    CONFIG: { annotateKey: 'Alt+Q', answersAfterSend: 'next', sshHost: 'agg' },
    answersState: initialState(frame),
    falseCallFailed: '', ROLE: 'answers', search: { value: '/a ' }, showMode: () => {},
    answersBusy: false, answersEnding: false, answersLastOpt: null, answersDraft: null,
    answersDone: new Set(), answersNotes: new Map(), answersPicks: new Map(), answersReplies: new Map(),
    keepDraft: () => {},
    answersBox: box(), answersReply: box(),
    answersPanel: { querySelector: () => null },
    shownQuestions: () => ctx.answersPanel,
    lastState: { sessions: rows },
    rowsOf: state => state.sessions,
    markSeenNow: row => { log.seen.push(row.id); return Promise.resolve(''); },
    showNotice: m => log.notices.push(m),
    invoke: (cmd, args) => {
      if (cmd === 'hide_picker') { log.hidden++; return Promise.resolve(); }
      assert.strictEqual(cmd, 'session_false_call');
      log.sent.push({ source: args.source, id: args.id, body: JSON.parse(args.body) });
      return reply();
    },
    loadAnswers: id => log.loaded.push(id),
    render: () => {}, leaveAnswers: () => {}, focusSearch: () => {},
    shownModeAndQuery: () => ({ mode: 'answers' }),
  };
  vm.createContext(ctx);
  vm.runInContext(['notesNow', 'sendingThis', 'answersRow', 'seenFromAnswers', 'reportFalseCall', 'goToNeighbour',
    'applyAnswers', 'answersKeydown', 'answersClick', 'openAnswers'].map(sourceOf).join('\n')
    + '\nfunction annotateSelection() {}' + NO_SUGGEST, ctx, { filename: 'sessions.html' });
  const press = (code, key, mods = {}) => ctx.answersKeydown({ code, key, preventDefault() {}, ...mods });
  const click = () => {
    const el = { dataset: {}, classList: { contains: c => c === 'ans-false' } };
    ctx.answersClick({ detail: 1, target: { closest: sel => (sel.includes('.ans-false') ? el : null) } });
  };
  return { ctx, log, press, click };
}

test('Shift+Q: запись уходит с источником строки, переход не ждёт ответа', () => {
  const { log, press } = page({ rows: [{ id: 's1', source: 'box' }], reply: () => new Promise(() => {}) });
  assert.strictEqual(press('KeyQ', 'Й', { shiftKey: true }), true);
  assert.deepStrictEqual(plain(log.sent), [{ source: 'box', id: 's1', body: { kind: 'review', text: 'Жду сборку.' } }]);
  assert.deepStrictEqual(log.seen, ['s1']);
  assert.deepStrictEqual(log.loaded, ['s2']);
});

test('клик по кнопке — тот же вызов и тот же переход', () => {
  const { log, click } = page();
  click();
  assert.deepStrictEqual(plain(log.sent), [{ source: 'agg', id: 's1', body: { kind: 'review', text: 'Жду сборку.' } }]);
  assert.deepStrictEqual(log.seen, ['s1']);
  assert.deepStrictEqual(log.loaded, ['s2']);
});

test('на последней окно закрывается', () => {
  const { log, press } = page({ frame: review('s1', ['s1']) });
  press('KeyQ', 'Q', { shiftKey: true });
  assert.strictEqual(log.hidden, 1);
  assert.strictEqual(log.sent.length, 1);
});

test('отказ команды и обрыв ssh — текстом в статусе, сессия всё равно просмотрена', async () => {
  for (const [reply, why] of [
    [() => Promise.resolve({ ok: false, error: 'failed', why: 'update ccfzf' }), 'update ccfzf'],
    [() => Promise.reject('no answer in 20 s'), 'no answer in 20 s'],
  ]) {
    const { log, press } = page({ reply });
    press('KeyQ', 'Q', { shiftKey: true });
    await flush();
    assert.deepStrictEqual(log.notices, [`False call not saved: ${why}`]);
    assert.deepStrictEqual(log.seen, ['s1']);
  }
});

test('удачная запись и повтор молчат', async () => {
  for (const value of [{ ok: true }, { ok: true, duplicate: true }]) {
    const { log, press } = page({ reply: () => Promise.resolve(value) });
    press('KeyQ', 'Q', { shiftKey: true });
    await flush();
    assert.deepStrictEqual(log.notices, []);
  }
});

// На последней окно закрывается раньше ответа ssh, и четыре секунды статуса
// прошли бы вхолостую (ревью codex).
test('окно уже закрыто — ошибку покажет следующий показ, один раз', async () => {
  const { ctx, log, press } = page({ frame: review('s1', ['s1']), reply: () => Promise.resolve({ ok: false, why: 'update ccfzf' }) });
  ctx.leaveAnswers = () => { ctx.answersState = null; };
  press('KeyQ', 'Q', { shiftKey: true });
  await flush();
  assert.deepStrictEqual(log.notices, []);
  ctx.openAnswers(null);
  assert.deepStrictEqual(log.notices, ['False call not saved: update ccfzf']);
  ctx.openAnswers(null);
  assert.strictEqual(log.notices.length, 1);
});
