// Доска на странице Answer: вид уходит менеджеру при смене и тактом, нажатия
// идут путём клавиатуры. Функции вычитываются из sessions.html и исполняются в
// vm — тем же приёмом, что в answers-page.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PickerAnswers = require('../frontend-src/picker-answers.js');
const Deck = require('../frontend-src/deck.js');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

const CHOICES = {
  kind: 'choices', id: 's1', version: 'v1', waiting: [], notesOk: true,
  questions: [{ n: 1, text: 'q', options: [{ letter: 'a', text: 'x' }, { letter: 'b', text: 'y' }] }],
};

function page(frame = CHOICES, extra = {}) {
  const calls = { sent: [], applied: [], own: [], dom: [], closed: [] };
  const ctx = {
    window: { Deck },
    ROLE: 'answers', answersHere: () => true, onPhone: () => false,
    answersState: frame && PickerAnswers.initialState(frame),
    menuOpen: false, infoOpen: false, keysOpen: false, commentOpen: false,
    taskStatusMenu: '', taskStatusKey: f => `${f?.id} ${f?.version}`,
    answersDraft: null,
    notesNow: () => [],
    invoke: (cmd, args) => { calls.sent.push([cmd, JSON.parse(JSON.stringify(args.view))]); return Promise.resolve(); },
    applyAnswers: out => { calls.applied.push(out); ctx.answersState = out.state; },
    openOwn: n => calls.own.push(n),
    closeDraft: save => { calls.closed.push(save); ctx.answersDraft = null; },
    renderKeeping: () => {},
    document: { activeElement: { dispatchEvent: e => calls.dom.push(e.key) } },
    KeyboardEvent: class { constructor(type, init) { this.key = init.key; } },
    ...extra,
  };
  vm.createContext(ctx);
  vm.runInContext(
    'let deckSeq = 0; let deckKey = ""; const deckBoot = "boot1";\n'
      + ['deckField', 'deckReport', 'onDeck'].map(sourceOf).join('\n'),
    ctx, { filename: 'sessions.html' },
  );
  ctx.deckReport();
  return { ctx, calls, views: () => calls.sent.map(([, v]) => v) };
}

test('вид уходит при смене, повтор по такту seq не двигает', () => {
  const p = page();
  assert.deepStrictEqual(p.calls.sent[0][0], 'answer_window');
  assert.deepStrictEqual(p.views()[0], {
    boot: 'boot1', seq: 1, id: 's1', view: 'choices', letters: ['a', 'b'], n: 1, ready: false, last: null, field: '',
  });
  p.ctx.deckReport();
  assert.strictEqual(p.views().length, 1);
  p.ctx.deckReport(true);
  assert.deepStrictEqual(p.views().map(v => v.seq), [1, 1]);
});

test('новые вопросы с теми же буквами — новый seq', () => {
  const p = page();
  p.ctx.answersState = PickerAnswers.initialState({ ...CHOICES, version: 'v2' });
  p.ctx.deckReport();
  assert.deepStrictEqual(p.views().map(v => v.seq), [1, 2]);
});

test('тихий кадр, сменивший closed, перепосылает вид', () => {
  const p = page();
  const next = { ...CHOICES, resumable: true, latest: true };
  p.ctx.answersState = PickerAnswers.mergeQuiet(p.ctx.answersState, next).state;
  p.ctx.deckReport();
  assert.deepStrictEqual(p.views().map(v => [v.seq, v.sessionClosed]), [[1, undefined], [2, true]]);
});

test('закрытие шлёт id null один раз и тактом не повторяется', () => {
  const p = page();
  p.ctx.answersState = null;
  p.ctx.deckReport();
  p.ctx.deckReport(true);
  assert.deepStrictEqual(p.views().map(v => [v.seq, v.id]), [[1, 's1'], [2, null]]);
});

test('на телефоне, маке и в списке вид не шлётся', () => {
  for (const extra of [{ onPhone: () => true }, { answersHere: () => false }, { ROLE: 'picker' }]) {
    assert.deepStrictEqual(page(CHOICES, extra).calls.sent, []);
  }
});

test('comment выбирает и открывает свой ответ того же вопроса', () => {
  const p = page();
  p.ctx.onDeck({ do: 'comment', arg: 'b', seq: 1 });
  assert.deepStrictEqual(p.calls.own, [1]);
  assert.strictEqual(p.calls.applied[0].send, undefined);
});

test('нажатие по прежнему кадру отбрасывается', () => {
  const p = page();
  // Answer уже на другой сессии, а вид ещё не ушёл.
  p.ctx.answersState = PickerAnswers.initialState({ ...CHOICES, id: 's2' });
  p.ctx.onDeck({ do: 'seen', seq: 1 });
  assert.deepStrictEqual(p.calls.applied, []);
  p.ctx.onDeck({ do: 'seen', seq: 2 });
  assert.strictEqual(p.calls.applied[0].seen, 's2');
});

test('при открытом поле проходят только enter, esc, next, prev', () => {
  const p = page(CHOICES, { answersDraft: { q: 1 } });
  for (const what of ['pick', 'comment', 'seen', 'end', 'open', 'snooze', 'status']) {
    p.ctx.onDeck({ do: what, arg: 'a', seq: 1 });
  }
  assert.deepStrictEqual(p.calls.applied, []);
  p.ctx.onDeck({ do: 'enter', seq: 1 });
  p.ctx.onDeck({ do: 'esc', seq: 1 });
  assert.deepStrictEqual(p.calls.dom, ['Enter', 'Escape']);
  p.ctx.onDeck({ do: 'next', seq: 1 });
  assert.deepStrictEqual(p.calls.closed, [true], 'набранное сохраняется');
  assert.strictEqual(p.calls.applied[0].go, 'next');
});

test('при открытом экране проходят только enter и esc', () => {
  const p = page(CHOICES, { menuOpen: true });
  for (const what of ['next', 'prev', 'seen']) p.ctx.onDeck({ do: what, seq: 1 });
  p.ctx.onDeck({ do: 'esc', seq: 1 });
  assert.deepStrictEqual(p.calls.applied, []);
  assert.deepStrictEqual(p.calls.dom, ['Escape']);
  assert.strictEqual(p.views()[0].field, 'menu');
});

test('такт повторяет вид каждый пятый раз', () => {
  const beats = [];
  const ctx = { answersBeat: 0, answersQuiet: false, quietAnswers: () => {}, deckReport: full => beats.push(full) };
  vm.createContext(ctx);
  vm.runInContext(sourceOf('quietBeat'), ctx);
  for (let i = 0; i < 5; i++) ctx.quietBeat();
  assert.deepStrictEqual(beats, [false, false, false, false, true]);
});

test('страница подписана на deck-do и следит за DOM', () => {
  assert.match(SESSIONS_HTML, /listen\('deck-do', \(event\) => onDeck\(event\.payload\)\)/);
  assert.match(SESSIONS_HTML, /new MutationObserver\(\(\) => deckReport\(\)\)/);
  assert.match(SESSIONS_HTML, /<script src="picker-answers\.js"><\/script>\n<script src="deck\.js"><\/script>/);
});
