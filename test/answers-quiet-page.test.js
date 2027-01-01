// Таймер тихого кадра на странице: `quietAnswers` и `^R` после «new answer».
// Функции вычитываются из sessions.html и исполняются в vm — приёмом
// answers-refresh.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PickerAnswers = require('../frontend-src/picker-answers.js');
const AnswersLog = require('../frontend-src/answers-log.js');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

const QUESTIONS = [{ n: 1, text: 'q', options: [{ letter: 'a', text: 'x' }, { letter: 'b', text: 'y' }] }];
const frameOf = (over = {}) => ({ kind: 'choices', id: 's1', version: 'v1', waiting: [{ id: 's1' }], questions: QUESTIONS, notesOk: true, ...over });
const WORKING = { kind: 'none', id: 's1', version: 'v1', waiting: [], reason: 'агент работает', state: 'active', notesOk: true };

function page(frame = frameOf()) {
  const calls = [];
  const pending = [];
  const ctx = {
    window: { PickerAnswers, AnswersLog },
    document: { visibilityState: 'visible' },
    answersState: PickerAnswers.initialState(frame),
    answersLog: null, answersBusy: false, answersReopening: new Set(), answersEnding: false,
    answersSeq: 0, answersQuiet: false, answersDraft: null, answersDone: new Set(),
    answersDirty: new Set(), answersNotes: new Map(), answersPicks: new Map(), answersReplies: new Map(), answersAsks: new Map(), answersCarry: new Set(),
    answersPanel: { scrollTop: 250 },
    CONFIG: { answersIncludeSeen: true },
    invoke: (cmd, args) => {
      calls.push({ cmd, args });
      return new Promise((resolve, reject) => pending.push({ resolve, reject }));
    },
    render: () => {}, keepDraft: () => {},
    lastShown: 0,
    showNotice: () => {}, revealReply: () => {},
  };
  ctx.showLast = () => { ctx.lastShown++; };
  vm.createContext(ctx);
  vm.runInContext(['carriedKeys', 'moveDraftText', 'withDrafts', 'answersPaged', 'refreshAnswers',
    'quietBlocked', 'quietAnswers', 'followDrafts', 'sendAnswers'].map(sourceOf).join('\n'), ctx, { filename: 'sessions.html' });
  return { ctx, calls, pending };
}

/** Один тихий такт с ответом `next`. */
async function tick(p, next) {
  const run = p.ctx.quietAnswers();
  p.pending.at(-1).resolve(next);
  await run;
}

test('спрашивает ту же сессию без entry, answersSeq и подсказку не трогает', async () => {
  const p = page();
  p.ctx.answersState = { ...p.ctx.answersState, hint: 'h' };
  await tick(p, frameOf({ waiting: [{ id: 's1' }, { id: 's2' }] }));
  assert.deepStrictEqual(p.calls, [{ cmd: 'answers_frame', args: { id: 's1', includeSeen: true, active: false } }]);
  assert.strictEqual(p.ctx.answersSeq, 0);
  assert.strictEqual(p.ctx.answersState.hint, 'h');
  assert.strictEqual(PickerAnswers.neighbour(p.ctx.answersState.frame, 's1', 1), 's2', 'новый вопрос в очереди');
  assert.strictEqual(p.ctx.answersPanel.scrollTop, 250);
});

test('отказ запроса ничего не меняет и не мешает следующему', async () => {
  const p = page();
  const before = p.ctx.answersState;
  const run = p.ctx.quietAnswers();
  p.pending[0].reject('manager is down');
  await run;
  assert.strictEqual(p.ctx.answersState, before);
  p.ctx.quietAnswers();
  assert.strictEqual(p.calls.length, 2);
});

test('второй такт при незаконченном первом запроса не шлёт', () => {
  const p = page();
  p.ctx.quietAnswers();
  p.ctx.quietAnswers();
  assert.strictEqual(p.calls.length, 1);
});

test('пока идёт отправка, закрытие, подъём, «Loading…» или окно скрыто — запроса нет', () => {
  const cases = {
    busy: c => { c.answersBusy = { id: 's1' }; },
    ending: c => { c.answersEnding = true; },
    reopening: c => { c.answersReopening.add('s1'); },
    loading: c => { c.answersState = PickerAnswers.loadingState(c.answersState.frame, 's2'); },
    hidden: c => { c.document.visibilityState = 'hidden'; },
    closed: c => { c.answersState = null; },
    error: c => { c.answersState = PickerAnswers.errorState('down'); },
  };
  for (const [name, change] of Object.entries(cases)) {
    const p = page();
    change(p.ctx);
    p.ctx.quietAnswers();
    assert.deepStrictEqual(p.calls, [], name);
  }
});

test('ответ отброшен, если кадр за это время сменился', async () => {
  const cases = {
    // Tab: другой кадр и новый answersSeq.
    tab: c => { c.answersSeq++; c.answersState = PickerAnswers.loadingState(c.answersState.frame, 's2'); },
    // Отправка успела начаться и кончиться: answersSeq прежний, кадр новый.
    sent: c => { c.answersState = PickerAnswers.initialState({ ...WORKING, reason: 'ответ отправлен', version: 'v2' }); },
    // `Ctrl+↑` читает лог: кадр прежний, answersSeq новый.
    log: c => { c.answersSeq++; },
    off: c => { c.answersState = null; },
  };
  for (const [name, change] of Object.entries(cases)) {
    const p = page();
    const run = p.ctx.quietAnswers();
    change(p.ctx);
    const after = p.ctx.answersState;
    p.pending[0].resolve(frameOf({ waiting: [{ id: 's2' }] }));
    await run;
    assert.strictEqual(p.ctx.answersState, after, name);
  }
});

test('разобранная сессия, ушедшая из очереди, забывается', async () => {
  const p = page();
  p.ctx.answersDone = new Set(['s2', 's3']);
  await tick(p, frameOf({ waiting: [{ id: 's1' }, { id: 's3' }] }));
  assert.deepStrictEqual([...p.ctx.answersDone], ['s3']);
});

test('взятое тело — с черновиком, с начала, лог читается заново', async () => {
  const p = page(WORKING);
  p.ctx.answersLog = { id: 's1', items: [] };
  p.ctx.answersPicks.set('s1', { version: 'v2', picks: [{ n: 1, letter: 'b' }], current: 1 });
  await tick(p, frameOf({ version: 'v2' }));
  assert.strictEqual(p.ctx.answersState.frame.kind, 'choices');
  assert.strictEqual(p.ctx.answersState.frame.latest, true);
  assert.strictEqual(p.ctx.answersState.picks[0].letter, 'b');
  assert.strictEqual(p.ctx.answersPanel.scrollTop, 0);
  assert.strictEqual(p.ctx.answersLog, null);
  assert.strictEqual(p.ctx.lastShown, 1);
});

test('та же сессия без смены тела — лог не читается', async () => {
  const p = page(WORKING);
  await tick(p, WORKING);
  assert.strictEqual(p.ctx.lastShown, 0);
});

test('набранное у сессии не даёт подменить тело: комментарий, поле, открытый комментарий, ждущий текст', async () => {
  const cases = [
    c => c.answersNotes.set('s1', [{ quote: 'q', comment: 'c', at: 0 }]),
    c => c.answersReplies.set('s1', 'text'),
    c => { c.answersDraft = { key: 's1', quote: 'q', at: 0 }; },
    c => { c.answersCarry.add('s1 old'); },
  ];
  for (const set of cases) {
    const p = page(WORKING);
    set(p.ctx);
    await tick(p, frameOf({ version: 'v2' }));
    assert.strictEqual(p.ctx.answersState.frame.kind, 'none');
    assert.strictEqual(p.ctx.answersState.frame.newer, true);
  }
});

test('версия сменилась без смены вопросов — сохранённый выбор идёт за ней', async () => {
  const p = page();
  p.ctx.answersPicks.set('s1', { version: 'v1', picks: [{ n: 1, letter: 'b' }] });
  await tick(p, frameOf({ version: 'v2' }));
  assert.strictEqual(p.ctx.answersPicks.get('s1').version, 'v2');
});

test('менеджер дописал пункт истории — набранное переезжает под его ключ', async () => {
  const p = page();
  const note = [{ quote: 'q', comment: 'c', at: 0 }];
  p.ctx.answersNotes.set('s1', note);
  p.ctx.answersDraft = { key: 's1' };
  await tick(p, frameOf({ entry: 'live', history: { id: 'i1', index: 1, total: 1, next: null } }));
  assert.strictEqual(p.ctx.answersNotes.get('s1 i1'), note);
  assert.strictEqual(p.ctx.answersNotes.has('s1'), false);
  assert.strictEqual(p.ctx.answersDraft.key, 's1 i1');
});

test('^R при newer просит без entry и берёт последний', async () => {
  const p = page(frameOf({ entry: 'i1', newer: true }));
  const run = p.ctx.refreshAnswers();
  assert.deepStrictEqual(p.calls[0].args, { id: 's1', includeSeen: true, active: false });
  p.pending[0].resolve(frameOf({ version: 'v2', entry: 'live' }));
  await run;
  assert.strictEqual(p.ctx.answersState.frame.latest, true);
  assert.strictEqual(p.ctx.answersState.frame.newer, undefined);
});

test('^R без newer перечитывает показанный пункт', async () => {
  const p = page(frameOf({ entry: 'i1' }));
  p.ctx.refreshAnswers();
  assert.strictEqual(p.calls[0].args.entry, 'i1');
});

test('новое сообщение работающей сессии — лог читается заново, прежнее не мигает', async () => {
  const p = page({ ...WORKING, last: { text: 'old' } });
  p.ctx.answersLog = { id: 's1', items: [] };
  await tick(p, { ...WORKING, version: 'v2' });
  assert.deepStrictEqual(p.ctx.answersState.frame.last, { text: 'old' });
  assert.strictEqual(p.ctx.answersLog, null);
  assert.strictEqual(p.ctx.lastShown, 1);
});

// Быстрый такт (раз в 1 с): только за новым ответом работающей сессии.
const REVIEW = { kind: 'review', id: 's1', version: 'v2', waiting: [{ id: 's1' }], text: 'done', notesOk: true };

async function fastTick(p, next) {
  const run = p.ctx.quietAnswers({ fast: true });
  p.pending.at(-1).resolve(next);
  await run;
}

test('быстрый такт: ответ работающей сессии встаёт на экран с начала', async () => {
  const p = page(WORKING);
  await fastTick(p, REVIEW);
  assert.strictEqual(p.ctx.answersState.frame.kind, 'review');
  assert.strictEqual(p.ctx.answersPanel.scrollTop, 0);
});

test('быстрый такт: пришедший none отброшен целиком, лог не спрашивается', async () => {
  const p = page(WORKING);
  const before = p.ctx.answersState;
  await fastTick(p, { ...WORKING, version: 'v2' });
  assert.strictEqual(p.ctx.answersState, before);
  assert.strictEqual(p.ctx.lastShown, 0);
});

test('быстрый такт: не на кадре работающей сессии запроса нет', () => {
  for (const frame of [frameOf(), { ...WORKING, closed: true }, { ...WORKING, resumable: true }, { ...WORKING, id: null }]) {
    const p = page(frame);
    p.ctx.quietAnswers({ fast: true });
    assert.deepStrictEqual(p.calls, []);
  }
});

test('быстрый такт: набранное в поле не подменяется, в кадре newer', async () => {
  const p = page(WORKING);
  p.ctx.answersState = { ...p.ctx.answersState, reply: { text: 'next' } };
  p.ctx.answersReplies.set('s1', 'next');
  await fastTick(p, REVIEW);
  assert.strictEqual(p.ctx.answersState.frame.kind, 'none');
  assert.deepStrictEqual(p.ctx.answersState.reply, { text: 'next' });
  assert.strictEqual(p.ctx.answersState.frame.newer, true);
});

test('каждый пятый такт обычный и не теряется за незаконченным запросом', () => {
  const fast = [];
  const ctx = { answersBeat: 0, answersQuiet: false, quietAnswers: o => fast.push(o.fast), deckReport: () => {} };
  vm.createContext(ctx);
  vm.runInContext(sourceOf('quietBeat'), ctx);
  for (let i = 0; i < 5; i++) ctx.quietBeat();
  assert.deepStrictEqual(fast.splice(0), [true, true, true, true, false]);
  for (let i = 0; i < 4; i++) ctx.quietBeat();
  ctx.answersQuiet = true;
  ctx.quietBeat();
  ctx.answersQuiet = false;
  ctx.quietBeat();
  ctx.quietBeat();
  assert.deepStrictEqual(fast.slice(4), [false, false, true]);
});

// Отказ с последнего кадра приходит с кадром `none`: панель коротка, браузер прижимает
// прокрутку к началу, а вопросы через такт возвращает тихий кадр.
const BUSY_BOX = { kind: 'none', id: 's1', version: 'n1', waiting: [{ id: 's1' }], reason: 'поле ввода не пустое' };

async function refused(p, frame = BUSY_BOX) {
  const run = p.ctx.sendAnswers({ id: 's1', version: 'v1', picks: [{ n: 1, letter: 'a' }] });
  p.pending.at(-1).resolve({ result: 'refused', reason: frame.reason, frame });
  await run;
  p.ctx.answersPanel.scrollTop = 0;
}

test('после отказа вернувшиеся вопросы стоят на прежнем месте', async () => {
  const p = page();
  await refused(p);
  await tick(p, frameOf({ version: 'v2' }));
  assert.strictEqual(p.ctx.answersState.frame.kind, 'choices');
  assert.strictEqual(p.ctx.answersPanel.scrollTop, 250);
  assert.strictEqual(p.ctx.answersState.hint, 'the input box is not empty');
});

test('после отказа с комментарием те же вопросы тоже возвращаются на место', async () => {
  const p = page();
  p.ctx.answersNotes.set('s1', [{ quote: '', comment: 'c', at: 0 }]);
  await refused(p);
  await tick(p, frameOf({ version: 'v2' }));
  assert.strictEqual(p.ctx.answersState.frame.kind, 'choices');
  assert.ok(!p.ctx.answersState.frame.newer, 'тот же ответ — не новый');
  assert.strictEqual(p.ctx.answersPanel.scrollTop, 250);
  assert.strictEqual(p.ctx.answersNotes.get('s1').length, 1);
});

test('новый ответ после отказа читается с начала', async () => {
  const p = page();
  await refused(p);
  await tick(p, frameOf({ version: 'v3', message: 'other' }));
  assert.strictEqual(p.ctx.answersPanel.scrollTop, 0);
});
