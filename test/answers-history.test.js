// История значимых ответов в режиме ответов: Ctrl+↑/↓ листает пункты кадра
// менеджера (`entry`/`history`), черновики — по паре id+entry. Функции страницы
// вычитываются из sessions.html и исполняются в vm — приёмом answers-page.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const NO_SUGGEST = require('./no-suggest');

const A = require('../frontend-src/picker-answers.js');
const AnswersLog = require('../frontend-src/answers-log.js');
const Vendors = require('../frontend-src/vendors.js');
const ActionHotkey = require('../frontend-src/action-hotkey.js');
const keysOf = require('./keys-of');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

const QUESTIONS = [
  { n: 1, text: 'one', options: [{ letter: 'a', text: 'x' }, { letter: 'b', text: 'y' }] },
  { n: 2, text: 'two', options: [{ letter: 'a', text: 'x' }, { letter: 'b', text: 'y' }] },
];
const history = (over = {}) => ({ index: 2, total: 3, prev: '9f', next: 'live', at: 1797895160, kind: 'choices', ...over });
const frameOf = (over = {}) => ({
  kind: 'choices', id: 's1', version: 'v1', waiting: [], questions: QUESTIONS, notesOk: true,
  entry: 'a1', history: history(), ...over,
});
const review = (over = {}) => ({
  kind: 'review', id: 's1', version: 'r1', waiting: [], text: 'done', textFrom: 'answer', notesOk: true,
  entry: 'a1', history: history({ kind: 'marked' }), ...over,
});
const state = over => A.initialState(frameOf(over));
const ctrl = key => ({ key, ctrl: true });

test('Ctrl+↑ идёт к history.prev, Ctrl+↓ — к history.next', () => {
  const up = A.onKey(state(), ctrl('ArrowUp'));
  assert.deepStrictEqual([up.handled, up.go, up.entry], [true, 'page', '9f']);
  const down = A.onKey(state(), ctrl('ArrowDown'));
  assert.deepStrictEqual([down.handled, down.go, down.entry], [true, 'page', 'live']);
});

test('без Ctrl ↑/↓ ходят между вопросами', () => {
  const out = A.onKey(state(), 'ArrowDown');
  assert.strictEqual(out.go, undefined);
  assert.strictEqual(out.state.current, 2);
});

test('Ctrl+Shift+стрелка — не листание', () => {
  assert.strictEqual(A.onKey(state(), { key: 'ArrowUp', ctrl: true, shift: true }).handled, false);
});

test('на краю и без истории — подсказка, запроса нет', () => {
  for (const h of [history({ prev: null, next: null }), null, undefined]) {
    for (const [key, hint] of [['ArrowUp', 'no older answers'], ['ArrowDown', 'no newer answers']]) {
      const out = A.onKey(state({ history: h }), ctrl(key));
      assert.strictEqual(out.entry, undefined);
      assert.strictEqual(out.state.hint, hint);
      assert.strictEqual(out.handled, true);
    }
  }
});

test('на «Loading…» листание молчит: истории ещё нет', () => {
  const out = A.onKey(A.loadingState(frameOf(), 's1'), ctrl('ArrowUp'));
  assert.deepStrictEqual([out.handled, out.entry, out.state.hint], [true, undefined, '']);
});

test('отправка несёт entry показанного кадра; менеджер без истории — тело прежнее', () => {
  const answered = f => ({ ...A.initialState(f), picks: [{ n: 1, letter: 'a' }] });
  assert.strictEqual(A.onKey(answered(frameOf()), 'Enter').send.entry, 'a1');
  const old = frameOf({ entry: undefined, history: undefined });
  assert.deepStrictEqual(Object.keys(A.onKey(answered(old), 'Enter').send), ['id', 'version', 'picks']);
  const reply = A.setReply(A.initialState(review()), 'ok');
  assert.strictEqual(A.onKey(reply, 'Enter').send.entry, 'a1');
  const dialog = A.initialState({ kind: 'dialog', id: 's1', version: 'd1', entry: 'live', dialog: { options: [{ n: 1 }] } });
  assert.strictEqual(A.onKey(dialog, '1').send.entry, 'live');
});

test('ключ черновика — id+entry; live и кадр без истории — id', () => {
  assert.strictEqual(A.draftKey(frameOf({ entry: 'live' })), 's1');
  assert.strictEqual(A.draftKey({ id: 's1' }), 's1');
  assert.notStrictEqual(A.draftKey(frameOf()), 's1');
  assert.notStrictEqual(A.draftKey(frameOf()), A.draftKey(frameOf({ entry: '9f' })));
});

/** `live`, повторяющий последний пункт: тот же `history.id`, версия своя. */
const liveOf = (over = {}) => frameOf({ entry: 'live', version: 'live1', history: history({ id: 'a1' }), ...over });
const itemOf = (over = {}) => frameOf({ version: 'item1', history: history({ id: 'a1' }), ...over });

test('history.id сводит live и его пункт в один черновик; чужие — врозь', () => {
  assert.strictEqual(A.draftKey(liveOf()), A.draftKey(itemOf()));
  assert.notStrictEqual(A.draftKey(liveOf()), 's1');
  assert.strictEqual(A.draftKey(liveOf({ history: history({ id: null }) })), 's1');
  assert.notStrictEqual(A.draftKey(liveOf({ history: history({ id: 'b2' }) })), A.draftKey(liveOf()));
});

test('выборы переезжают с live на пункт по самим вопросам, а не по версии', () => {
  const picked = { version: 'live1', questions: QUESTIONS, picks: [{ n: 1, letter: 'b' }], current: 2 };
  const restored = f => A.restoreDraft(A.initialState(f), picked).picks;
  assert.deepStrictEqual(restored(itemOf()), picked.picks);
  const other = [{ ...QUESTIONS[0], text: 'another' }, QUESTIONS[1]];
  assert.deepStrictEqual(restored(itemOf({ questions: other })), []);
  // Менеджер без history.id: сообщения не различить, остаётся сверка версии.
  assert.deepStrictEqual(restored(itemOf({ history: undefined })), []);
});

test('409 с другим сообщением того же entry: набранный ответ остаётся в открытом поле', () => {
  const on = (id, version) => review({ entry: 'live', version, history: history({ id }) });
  const st = A.setReply(A.initialState(on('a1', 'r1')), 'typed');
  const out = A.onResult(st, { error: 'stale', frame: on('b2', 'r2') }, 'close', { id: 's1', version: 'r1', entry: 'live' });
  assert.deepStrictEqual(out.state.reply, { text: 'typed' });
});

test('readOnly: выбор и отправка не работают, подсказка называет причину', () => {
  const ro = { readOnly: true, reason: 'есть вопросы новее' };
  const picked = () => ({ ...state(ro), picks: [{ n: 1, letter: 'a' }] });
  const hint = 'read only: newer questions are waiting';
  for (const key of ['a', '1', 'Enter', 'r', 'Backspace']) {
    const out = A.onKey(picked(), key);
    assert.deepStrictEqual([out.send, out.write, out.state.hint], [undefined, undefined, hint], key);
    assert.deepStrictEqual(out.state.picks, [{ n: 1, letter: 'a' }], key);
  }
  for (const target of [{ q: 1, letter: 'b' }, { send: true }]) {
    const out = A.onClick(picked(), target);
    assert.deepStrictEqual([out.send, out.state.hint], [undefined, hint]);
    assert.deepStrictEqual(out.state.picks, [{ n: 1, letter: 'a' }]);
  }
  const rv = A.initialState(review(ro));
  for (const key of ['Enter', 'r']) {
    const out = A.onKey(rv, key);
    assert.deepStrictEqual([out.state.reply, out.state.hint], [null, hint], key);
  }
  assert.strictEqual(A.annotateRefusal(frameOf(ro)), hint);
});

test('readOnly: q, w, e, Tab, Esc и стрелки работают', () => {
  const ro = state({ readOnly: true, reason: 'x' });
  assert.strictEqual(A.onKey(ro, 'q').seen, 's1');
  assert.strictEqual(A.onKey(ro, 'w').end, 's1');
  assert.strictEqual(A.onKey(ro, 'e').go, 'open');
  assert.strictEqual(A.onKey(ro, 'Tab').go, 'next');
  assert.strictEqual(A.onKey(ro, 'Escape').go, 'back');
  assert.strictEqual(A.onKey(ro, 'ArrowDown').state.current, 2);
  assert.strictEqual(A.onKey(ro, ctrl('ArrowUp')).entry, '9f');
});

test('readOnly: ни кнопки Send, ни подсказки про выбор', () => {
  const html = A.render(state({ readOnly: true, reason: 'x' }));
  assert.ok(!html.includes('ans-send'));
  assert.ok(!html.includes('choose'));
  assert.ok(html.includes('q seen'));
});

/** Местное HH:MM, как в шапке. */
const hhmm = at => {
  const d = new Date(at * 1000);
  return [d.getHours(), d.getMinutes()].map(n => String(n).padStart(2, '0')).join(':');
};

test('шапка и строка клавиш при total > 1', () => {
  const html = A.render(state());
  assert.ok(html.replace(/<[^>]+>/g, '').includes(`2 of 3 · ${hhmm(1797895160)}`), html);
  assert.ok(keysOf(html).includes('Ctrl+↑ older · Ctrl+↓ newer'));
  assert.ok(A.render(A.initialState(review())).replace(/<[^>]+>/g, '').includes(`2 of 3 · ${hhmm(1797895160)}`));
  const none = A.initialState({ kind: 'none', id: 's1', entry: 'live', history: history({ at: null }) });
  assert.ok(A.render(none).replace(/<[^>]+>/g, '').includes('2 of 3'));
  assert.ok(A.render(none).includes('Ctrl+↑ older'));
});

test('один пункт или менеджер без истории — шапка и клавиши прежние', () => {
  for (const h of [history({ total: 1, index: 1 }), null, undefined]) {
    const html = A.render(state({ history: h }));
    assert.ok(!html.includes('ans-history') && !html.includes('Ctrl+↑'), String(h && h.total));
  }
});

test('frameArgs несёт entry, только когда он назван', () => {
  assert.deepStrictEqual(A.frameArgs('s1', true, false, '9f'), { id: 's1', includeSeen: true, active: false, entry: '9f' });
  assert.deepStrictEqual(A.frameArgs('s1', true, false, undefined), { id: 's1', includeSeen: true, active: false });
});

test('ответ по другому entry текущий кадр не трогает', () => {
  const st = state();
  const sent = { id: 's1', version: 'v1', entry: '9f' };
  assert.strictEqual(A.onResult(st, { result: 'sent' }, 'close', sent).late, true);
  assert.strictEqual(A.onResult(st, { result: 'sent' }, 'close', { ...sent, entry: 'a1' }).late, undefined);
});

test('409: поле ответа идёт за кадром, на котором можно ответить, и закрывается на readOnly и choices', () => {
  const st = A.setReply(A.initialState(review()), 'typed');
  const sent = { id: 's1', version: 'r1', entry: 'a1' };
  for (const frame of [review({ entry: 'b2', version: 'r2', readOnly: true }), frameOf({ version: 'r2' })]) {
    assert.strictEqual(A.onResult(st, { error: 'stale', frame }, 'close', sent).state.reply, null, frame.kind);
  }
  const same = A.onResult(st, { error: 'stale', frame: review({ version: 'r2' }) }, 'close', sent);
  assert.deepStrictEqual(same.state.reply, { text: 'typed' });
});

/** Ответ `ccfzf --answers`: два ответа из лога вокруг запомненного `a1`. */
const LOG = [
  { id: 'log-1', at: 1797890000, text: 'first answer' },
  { id: 'a1', at: 1797895000, stored: true },
  { id: 'log-2', at: 1797899000, text: 'second answer' },
];

/** Лог, в котором только запомненные пункты стенда. */
const STORED = () => ({ id: 's1', items: [{ id: '9f', stored: true }, { id: 'a1', stored: true }] });

/**
 * Страница: `invoke` отдаёт кадр по `entry` из `frames`, лог — из `log` (функция
 * зовётся на каждый запрос), строка сессии списка — `row`.
 */
function page(frames = {}, first = frameOf(), pressed = { result: 'sent' }, { log = STORED, row } = {}) {
  const calls = [];
  const list = { '9f': frameOf({ entry: '9f', version: 'v0', history: history({ index: 1, prev: null, next: 'a1' }) }), a1: first, ...frames };
  const box = { value: '', hidden: true };
  const ctx = {
    window: { PickerAnswers: A, AnswersLog, ActionHotkey, Vendors, getSelection: () => ({ removeAllRanges: () => {} }) },
    answersLog: null,
    answersRow: () => row,
    answersState: A.initialState(first),
    answersBusy: false, answersReopening: new Set(),
    answersEnding: false,
    answersSeq: 0,
    answersLastSeq: 0,
    answersDraft: null,
    answersBox: box,
    answersDone: new Set(),
    answersNotes: new Map(),
    answersPicks: new Map(),
    answersReplies: new Map(), answersCarry: new Set(),
    answersAsks: new Map(), answersAllowed: new Map(),
    keepDraft: () => {},
    answersPanel: { scrollTop: 0 },
    answersByHotkey: false,
    answersZoom: 100,
    CONFIG: { answersIncludeSeen: false, annotateKey: 'Alt+Q', answersAfterSend: 'stay', sshHost: 'far' },
    invoke: async (cmd, args) => {
      if (cmd === 'poll_now') return {};
      calls.push({ cmd, args });
      if (cmd === 'session_answers') return log();
      return cmd === 'answers_press' ? pressed : list[args.entry || 'a1'];
    },
    render: () => {},
    focusSearch: () => {},
    syncReplyBox: () => {},
    showNotice: () => {},
    shownModeAndQuery: () => ({ mode: 'answers' }),
    shownQuestions: () => ({ querySelector: () => null }),
  };
  vm.createContext(ctx);
  vm.runInContext(['carriedKeys', 'moveDraftText', 'withDrafts', 'loadAnswers', 'refreshAnswers', 'revealReply', 'sendAnswers', 'notesNow', 'sendingThis',
    'withOpenNote', 'closeDraft', 'finishDraft', 'draftKeydown', 'replyKeydown', 'guardFieldKeys', 'answersKeydown', 'applyAnswers',
    'hasLog', 'askLog', 'loadLog', 'showPage', 'answersPages', 'answersPaged', 'showLast']
    .map(sourceOf).join('\n') + NO_SUGGEST, ctx, { filename: 'sessions.html' });
  const press = async (code, key, over = {}) => {
    const e = { code, key, preventDefault: () => {}, ...over };
    const handled = ctx.answersKeydown(e);
    await new Promise(setImmediate);
    return handled;
  };
  const older = () => press('ArrowUp', 'ArrowUp', { ctrlKey: true });
  const newer = () => press('ArrowDown', 'ArrowDown', { ctrlKey: true });
  return { ctx, calls, box, press, older, newer };
}

test('Ctrl+↑ просит кадр пункта prev; выборы у каждого пункта свои и переживают уход', async () => {
  const { ctx, calls, press, older, newer } = page();
  await press('KeyB', 'b');
  await older();
  assert.deepStrictEqual(cmds(calls), ['session_answers', 'frame 9f']);
  assert.deepStrictEqual(calls[1].args, { id: 's1', includeSeen: false, active: false, entry: '9f' });
  assert.strictEqual(ctx.answersState.frame.entry, '9f');
  assert.deepStrictEqual(ctx.answersState.picks, []);
  await newer();
  assert.deepStrictEqual(ctx.answersState.picks.map(p => p.letter), ['b']);
});

test('комментарии и черновик ответа — у своего пункта', async () => {
  const { ctx, older, newer } = page({ '9f': review({ entry: '9f', history: history({ prev: null, next: 'a1' }) }) }, review());
  ctx.answersNotes.set(A.draftKey(review()), [{ quote: '', comment: 'mine', at: 0 }]);
  ctx.answersReplies.set(A.draftKey(review()), 'half');
  await older();
  assert.strictEqual(ctx.notesNow().length, 0);
  assert.strictEqual(ctx.answersState.draft, undefined);
  await newer();
  assert.strictEqual(ctx.notesNow().length, 1);
  assert.strictEqual(ctx.answersState.draft, 'half');
});

test('автоповтор, отправка и закрытие листание не запускают', async () => {
  const cases = {
    repeat: (p) => p.press('ArrowUp', 'ArrowUp', { ctrlKey: true, repeat: true }),
    busy: (p) => { p.ctx.answersBusy = { id: 's2' }; return p.older(); },
    ending: (p) => { p.ctx.answersEnding = true; return p.older(); },
  };
  for (const [name, run] of Object.entries(cases)) {
    const p = page();
    assert.strictEqual(await run(p), true, `${name}: клавиша съедена`);
    assert.deepStrictEqual(p.calls, [], name);
  }
});

test('в открытом поле ответа и комментария Ctrl+стрелки остаются полю', async () => {
  for (const open of [c => { c.answersDraft = { key: 's1', quote: 'q', at: 0 }; },
    c => { c.answersState = A.setReply(c.answersState, 'x'); }]) {
    const p = page({}, review());
    p.ctx.answersReply = p.box;
    p.ctx.document = { activeElement: p.box };
    open(p.ctx);
    let prevented = false;
    await p.press('ArrowUp', 'ArrowUp', { ctrlKey: true, preventDefault: () => { prevented = true; } });
    assert.deepStrictEqual([p.calls, prevented], [[], false]);
  }
});

test('^R перечитывает тот же entry', async () => {
  const { calls, press } = page();
  await press('KeyR', 'r', { ctrlKey: true });
  assert.strictEqual(calls[0].args.entry, 'a1');
});

test('отправка пункта несёт entry и чистит только его черновики', async () => {
  const { ctx, calls, press } = page();
  ctx.answersPicks.set('s1', { version: 'v9', picks: [{ n: 1, letter: 'b' }], current: 1 });
  await press('KeyA', 'a');
  await press('KeyA', 'a');
  await press('Enter', 'Enter');
  assert.strictEqual(calls[0].cmd, 'answers_press');
  assert.strictEqual(calls[0].args.body.entry, 'a1');
  assert.ok(ctx.answersPicks.has('s1'), 'черновик live цел');
});

test('набранное на live доступно на том же сообщении, ставшем пунктом', async () => {
  const live = frameOf({ entry: 'live', version: 'live1', history: history({ id: 'a1', next: null }) });
  const item = frameOf({ version: 'item1', history: history({ id: 'a1' }) });
  const { ctx, press } = page({ a1: item }, live);
  await press('KeyB', 'b');
  ctx.answersNotes.set(A.draftKey(live), [{ quote: '', comment: 'mine', at: 0 }]);
  await ctx.loadAnswers('s1', { entry: 'a1' });
  assert.deepStrictEqual(ctx.answersState.picks.map(p => p.letter), ['b']);
  assert.strictEqual(ctx.notesNow().length, 1);
});

test('отправка с live чистит черновики его пункта', async () => {
  const live = frameOf({ entry: 'live', version: 'live1', history: history({ id: 'a1', next: null }) });
  const { ctx, press } = page({}, live);
  await press('KeyA', 'a');
  await press('KeyA', 'a');
  assert.strictEqual(ctx.answersPicks.size, 1);
  await press('Enter', 'Enter');
  assert.strictEqual(ctx.answersPicks.size, 0);
});

test('refused на пункте остаётся на нём: выборы на месте, причина переведена', async () => {
  const { ctx, press } = page({}, frameOf(), { result: 'refused', reason: 'сессия не ждёт ответа', frame: frameOf() });
  await press('KeyA', 'a');
  await press('KeyA', 'a');
  await press('Enter', 'Enter');
  assert.strictEqual(ctx.answersState.frame.entry, 'a1');
  assert.strictEqual(ctx.answersState.picks.length, 2);
  assert.strictEqual(ctx.answersState.hint, 'the session is not waiting for an answer');
});

test('причины readOnly и отказов пункта переведены все', () => {
  for (const reason of [
    'после этого сообщения уже был ответ', 'есть вопросы новее', 'окна нет', 'не WezTerm', 'в окне другая сессия',
    'у сессии есть тёзка, окно не однозначно', 'агент работает', 'открыт диалог в окне сессии', 'сессия не ждёт ответа',
    'окно сессии сменилось', 'состояние сессии не прочитано', 'окна не сверены, окно не однозначно', 'экран не прочитан',
    'в окне не та панель или их несколько', 'на экране нет поля ввода', 'поле ввода не пустое',
  ]) assert.doesNotMatch(A.reasonText(reason), /[а-яё]/i, reason);
});

// Прошлые ответы из лога сессии (`ccfzf --answers`).
const liveFrame = (over = {}) => frameOf({ entry: 'live', version: 'live1', history: history({ index: 2, total: 2, prev: 'a1', next: null, id: null }), ...over });
/** Открытый на `live` Answer: у менеджера есть кадры `a1` и `live`. */
const logPage = (opts, pressed, live = liveFrame()) =>
  page({ live, a1: frameOf() }, live, pressed, { log: () => ({ id: 's1', items: LOG }), ...opts });
const cmds = calls => calls.map(c => c.cmd === 'answers_frame' ? `frame ${c.args.entry}` : c.cmd);

test('первый Ctrl+↑ просит лог один раз, дальше ответы из лога — без запросов', async () => {
  const { ctx, calls, older, newer } = logPage();
  await older();
  assert.strictEqual(JSON.stringify(calls), '[{"cmd":"session_answers","args":{"source":"far","id":"s1"}}]');
  const f = ctx.answersState.frame;
  assert.deepStrictEqual([f.entry, f.kind, f.text, f.readOnly], ['log-2', 'review', 'second answer', true]);
  assert.deepStrictEqual(f.history, { at: 1797899000, kind: 'log', index: 3, total: 4, prev: 'a1', next: 'live' });
  await newer();
  assert.strictEqual(ctx.answersState.frame.entry, 'live');
  assert.deepStrictEqual(ctx.answersState.frame.history.index, 4);
  await older();
  assert.deepStrictEqual(cmds(calls), ['session_answers', 'frame live']);
  assert.strictEqual(ctx.answersState.frame.entry, 'log-2');
});

test('источник запроса — у строки сессии', async () => {
  const { calls, older } = logPage({ row: { id: 's1', source: 'near' } });
  await older();
  assert.strictEqual(calls[0].args.source, 'near');
});

test('запомненная страница просит entry у менеджера, и на неё можно ответить', async () => {
  const { ctx, calls, press, older } = logPage();
  await older();
  await older();
  assert.deepStrictEqual(cmds(calls), ['session_answers', 'frame a1']);
  assert.deepStrictEqual(ctx.answersState.frame.history, { index: 2, total: 4, prev: 'log-1', next: 'log-2', at: 1797895160, kind: 'choices' });
  await press('KeyA', 'a');
  await press('KeyA', 'a');
  await press('Enter', 'Enter');
  assert.strictEqual(calls.at(-1).args.body.entry, 'a1');
});

test('пункт, повторяющий live, отдельной страницей не идёт', async () => {
  const live = liveFrame({ history: history({ index: 1, total: 1, prev: null, next: null, id: 'log-2' }) });
  const { ctx, older } = logPage({}, undefined, live);
  await older();
  assert.deepStrictEqual([ctx.answersState.frame.entry, ctx.answersState.frame.history.total], ['a1', 3]);
});

test('ответ из лога только читают: a, Enter и r называют причину', async () => {
  const { ctx, calls, press, older } = logPage();
  await older();
  for (const [code, key] of [['KeyA', 'a'], ['Enter', 'Enter'], ['KeyR', 'r']]) {
    ctx.answersState = { ...ctx.answersState, hint: '' };
    await press(code, key);
    assert.deepStrictEqual([ctx.answersState.hint, ctx.answersState.reply], ['read only: from the session log', null], key);
  }
  assert.deepStrictEqual(cmds(calls), ['session_answers']);
});

test('лог не прочитан: листаются запомненные, подсказка называет причину', async () => {
  const { ctx, calls, older, newer } = logPage({ log: () => Promise.reject(new Error('update ccfzf')) });
  await older();
  assert.strictEqual(ctx.answersState.frame.entry, 'a1');
  assert.strictEqual(ctx.answersState.hint, 'session log unavailable: Error: update ccfzf');
  await newer();
  await older();
  assert.deepStrictEqual(cmds(calls), ['session_answers', 'frame a1', 'frame live', 'frame a1']);
});

test('живого ответа нет: Ctrl+↑ ведёт к последнему ходу лога, новый live его убирает', async () => {
  // Кадр `none` менеджера — без `entry`: это тоже `live`.
  const bare = state => ({ kind: 'none', id: 's1', version: state, state, reason: 'окна нет', history: null, waiting: [] });
  const log = () => ({ id: 's1', items: [...LOG, { id: 'log-3', at: 1797899500, text: 'last answer', last: true }] });
  const p = page({ live: bare('active') }, bare('idle'), undefined, { log });
  await p.older();
  assert.deepStrictEqual([p.ctx.answersState.frame.entry, p.ctx.answersState.frame.text], ['log-3', 'last answer']);
  // Следующий live — агент уже работает: недописанный ход страницей не идёт.
  await p.newer();
  await p.older();
  assert.deepStrictEqual([p.ctx.answersState.frame.entry, p.ctx.answersState.frame.history.total], ['log-2', 4]);
});

test('не список вместо ответа — тоже ошибка лога', async () => {
  const { ctx, older } = logPage({ log: () => ({ ok: true }) });
  await older();
  assert.match(ctx.answersState.hint, /^session log unavailable: /);
});

/** Лог, который отдают по команде теста. */
function held() {
  let give;
  const log = () => new Promise(resolve => { give = () => { resolve({ id: 's1', items: LOG }); return new Promise(setImmediate); }; });
  return { log, give: () => give() };
}

test('пока лог грузится: повтор Ctrl+↑ не просит заново', async () => {
  const h = held();
  const { ctx, calls, older } = logPage({ log: h.log });
  await older();
  assert.strictEqual(ctx.answersState.hint, 'Loading…');
  await older();
  assert.deepStrictEqual(cmds(calls), ['session_answers']);
  await h.give();
  assert.strictEqual(ctx.answersState.frame.entry, 'log-2');
});

test('пока лог грузится: Tab или закрытие Answer — опоздавший ответ отброшен', async () => {
  const other = frameOf({ id: 's2', entry: 'live', history: null });
  const leaves = {
    tab: ctx => ctx.loadAnswers('s2'),
    close: ctx => { ctx.answersState = null; ctx.answersSeq++; },
  };
  for (const [name, leave] of Object.entries(leaves)) {
    const h = held();
    const p = page({ a1: other }, liveFrame(), undefined, { log: h.log });
    await p.older();
    await leave(p.ctx);
    await h.give();
    assert.strictEqual(p.ctx.answersState?.frame.id, name === 'tab' ? 's2' : undefined, name);
    assert.strictEqual(p.ctx.answersLog, null, name);
  }
});

test('пока лог грузится, открыли поле ответа — кадр не уводится', async () => {
  const h = held();
  const p = logPage({ log: h.log }, undefined, liveFrame({ kind: 'review', text: 'now' }));
  await p.older();
  p.ctx.answersReply = p.box;
  p.ctx.answersState = A.setReply(p.ctx.answersState, 'typing');
  await h.give();
  assert.deepStrictEqual([p.ctx.answersState.frame.entry, p.ctx.answersState.reply.text], ['live', 'typing']);
});

test('^R на ответе из лога: кадр остаётся, следующее листание читает лог заново', async () => {
  let items = LOG;
  const { ctx, calls, press, older, newer } = logPage({ log: () => ({ id: 's1', items }) });
  await older();
  await press('KeyR', 'r', { ctrlKey: true });
  assert.deepStrictEqual([cmds(calls), ctx.answersState.frame.entry], [['session_answers'], 'log-2']);
  items = [...LOG, { id: 'log-3', at: 1797899500, text: 'third answer' }];
  await newer();
  assert.deepStrictEqual(cmds(calls), ['session_answers', 'session_answers']);
  assert.deepStrictEqual([ctx.answersState.frame.entry, ctx.answersState.frame.history.total], ['log-3', 5]);
});

test('новый Answer читает лог заново, ^R на пункте — тоже', async () => {
  for (const again of [p => p.ctx.loadAnswers('s1'), p => p.press('KeyR', 'r', { ctrlKey: true })]) {
    const p = logPage();
    await p.older();
    await p.older();
    await again(p);
    await p.older();
    assert.strictEqual(cmds(p.calls).filter(c => c === 'session_answers').length, 2);
  }
});

test('ушедший ответ сбрасывает список', async () => {
  const { ctx, press, older } = logPage();
  await older();
  await older();
  await press('KeyA', 'a');
  await press('KeyA', 'a');
  await press('Enter', 'Enter');
  assert.strictEqual(ctx.answersLog, null);
});

test('отказ на пункте: номера остаются по страницам лога', async () => {
  const item = frameOf();
  const { ctx, press, older } = logPage({}, { result: 'refused', reason: 'сессия не ждёт ответа', frame: item });
  await older();
  await older();
  await press('KeyA', 'a');
  await press('KeyA', 'a');
  await press('Enter', 'Enter');
  assert.deepStrictEqual([ctx.answersState.frame.history.index, ctx.answersState.frame.history.total], [2, 4]);
});

test('Codex и agy: лог не просится, листание прежнее', async () => {
  for (const vendor of ['codex', 'agy']) {
    const { calls, older } = logPage({ row: { id: 's1', vendor } });
    await older();
    assert.deepStrictEqual(cmds(calls), ['frame a1'], vendor);
  }
});

test('шапка ответа из лога и строка клавиш без запомненных', () => {
  const frame = AnswersLog.logFrame({ entry: 'log-2', at: 1797899000, text: 'x' }, { id: 's1' },
    AnswersLog.pagesOf(LOG, null));
  const html = A.render(A.initialState(frame), 0, { logKeys: true });
  assert.ok(html.replace(/<[^>]+>/g, '').includes(`3 of 4 · ${hhmm(1797899000)} · log`), html);
  assert.ok(keysOf(html).includes('Ctrl+↑ older · Ctrl+↓ newer'));
  for (const over of [{ history: null }, { kind: 'review', history: null }, { kind: 'dialog', history: null }, { kind: 'none', history: null }]) {
    assert.ok(A.render(state(over), 0, { logKeys: true }).includes('Ctrl+↑ older'), over.kind);
  }
});

test('обновление кадра не по ^R: ответ из лога менеджеру не уходит, номера — по списку', async () => {
  const { ctx, calls, older, newer } = logPage();
  await older();
  await ctx.refreshAnswers();
  assert.deepStrictEqual([cmds(calls), ctx.answersState.frame.entry], [['session_answers'], 'log-2']);
  await newer();
  await ctx.refreshAnswers();
  assert.deepStrictEqual([ctx.answersState.frame.history.index, ctx.answersState.frame.history.total], [4, 4]);
});

// Работающая сессия: под «the agent is working» — последнее сообщение из лога.
const working = (over = {}) => ({ kind: 'none', id: 's1', version: 'w1', state: 'active', reason: 'агент работает', notesOk: true, waiting: [], history: null, ...over });
/** Открытый на работающей сессии Answer: `open` — вход в режим, как по хоткею. */
function workingPage({ log = () => ({ id: 's1', items: LOG }), frames = {}, pressed } = {}) {
  const p = page({ a1: working(), live: working(), ...frames }, working(), pressed, { log });
  return { ...p, open: () => p.ctx.loadAnswers('s1') };
}
const lastText = ctx => ctx.answersState.frame.last?.text;

test('кадр работающей сессии догружает последнее сообщение из лога', async () => {
  const { ctx, calls, open } = workingPage();
  await open();
  assert.deepStrictEqual(cmds(calls), ['frame undefined', 'session_answers']);
  assert.deepStrictEqual({ ...ctx.answersState.frame.last }, { entry: 'log-2', at: 1797899000, text: 'second answer' });
  assert.strictEqual(ctx.answersState.hint, '');
});

test('Ctrl+↑ после показа ведёт к предыдущему ответу и лог не просит', async () => {
  const { ctx, calls, open, older, newer } = workingPage({ frames: { a1: frameOf() } });
  ctx.invoke = (send => (cmd, args) => (cmd === 'answers_frame' && !args.entry ? Promise.resolve(working()) : send(cmd, args)))(ctx.invoke);
  await open();
  await older();
  assert.strictEqual(ctx.answersState.frame.entry, 'a1');
  await older();
  assert.strictEqual(ctx.answersState.frame.text, 'first answer');
  await newer();
  await newer();
  assert.strictEqual(lastText(ctx), 'second answer');
  assert.strictEqual(calls.filter(c => c.cmd === 'session_answers').length, 1);
});

test('лог пришёл в открытое поле: набранное на месте, сообщение нарисовано', async () => {
  const h = held();
  const p = workingPage({ log: h.log });
  const opening = p.open();
  await new Promise(setImmediate);
  let scrolled = 0;
  p.ctx.answersReply = Object.assign(p.box, { scrollIntoView: () => { scrolled++; } });
  p.ctx.answersBody = { querySelector: () => null };
  p.ctx.answersState = A.setReply(p.ctx.answersState, 'typing');
  await h.give();
  await opening;
  assert.deepStrictEqual([p.ctx.answersState.reply.text, lastText(p.ctx)], ['typing', 'second answer']);
  // Сообщение встало над полем: его возвращают в окно.
  assert.strictEqual(scrolled, 1);
});

test('лог пришёл после Tab или закрытия Answer: чужой кадр не меняется', async () => {
  const leaves = {
    tab: ctx => ctx.loadAnswers('s2', { entry: 'x' }),
    close: ctx => { ctx.answersState = null; },
  };
  for (const [name, leave] of Object.entries(leaves)) {
    const h = held();
    const p = workingPage({ log: h.log, frames: { x: frameOf({ id: 's2' }) } });
    p.open();
    await new Promise(setImmediate);
    await leave(p.ctx);
    await h.give();
    assert.strictEqual(p.ctx.answersState?.frame.last, undefined, name);
    assert.strictEqual(p.ctx.answersLog, null, name);
  }
});

test('последний пункт запомненный: берётся его текст или message, а не более старый ответ', async () => {
  const items = [{ id: 'log-1', at: 1, text: 'older' }, { id: 'a1', at: 2, stored: true }];
  for (const [item, want] of [
    [review({ text: 'marked' }), 'marked'],
    [frameOf({ message: 'question turn' }), 'question turn'],
    [frameOf(), undefined],
    [review({ id: 's2', text: 'чужой' }), undefined],
  ]) {
    const p = workingPage({ log: () => ({ id: 's1', items }) });
    p.ctx.invoke = (send => (cmd, args) => (cmd === 'answers_frame' && args.entry === 'a1' ? Promise.resolve(item) : send(cmd, args)))(p.ctx.invoke);
    await p.open();
    assert.strictEqual(lastText(p.ctx), want);
  }
});

test('лог пуст или не читается: только причина, r отвечает, Ctrl+↑ спрашивает сам', async () => {
  for (const log of [() => ({ id: 's1', items: [] }), () => Promise.reject(new Error('update ccfzf')), () => ({ ok: true })]) {
    const { ctx, box, open, press } = workingPage({ log });
    ctx.answersReply = box;
    await open();
    assert.deepStrictEqual([lastText(ctx), ctx.answersState.hint], [undefined, '']);
    await press('KeyR', 'r');
    assert.ok(ctx.answersState.reply);
  }
  const { ctx, calls, open, older } = workingPage({ log: () => Promise.reject(new Error('update ccfzf')) });
  await open();
  await older();
  assert.strictEqual(calls.filter(c => c.cmd === 'session_answers').length, 2);
  assert.strictEqual(ctx.answersState.hint, 'session log unavailable: Error: update ccfzf');
});

test('Ctrl+↑, пока сообщение грузится, не теряется; опоздавший лог кадр не меняет', async () => {
  const gives = [];
  const p = workingPage({ log: () => new Promise(resolve => gives.push(() => resolve({ id: 's1', items: LOG }))) });
  p.open();
  await new Promise(setImmediate);
  await p.older();
  assert.strictEqual(gives.length, 2);
  gives[1]();
  await new Promise(setImmediate);
  gives[0]();
  await new Promise(setImmediate);
  assert.strictEqual(p.ctx.answersState.frame.entry, 'log-2');
});

test('^R и отправка в очередь перечитывают сообщение', async () => {
  let text = 'one';
  const log = () => ({ id: 's1', items: [{ id: `log-${text}`, at: 1, text }] });
  const p = workingPage({ log, pressed: { result: 'sent', queued: true } });
  await p.open();
  text = 'two';
  await p.press('KeyR', 'r', { ctrlKey: true });
  assert.strictEqual(lastText(p.ctx), 'two');
  // Refresh телефона — тот же refreshAnswers, без обнуления в keydown.
  text = 'three';
  await p.ctx.refreshAnswers();
  assert.strictEqual(lastText(p.ctx), 'three');
  text = 'four';
  p.ctx.answersReply = p.box;
  p.ctx.answersState = A.setReply(p.ctx.answersState, 'go');
  await p.press('Enter', 'Enter');
  assert.strictEqual(p.ctx.answersState.hint, 'queued');
  assert.strictEqual(lastText(p.ctx), 'four');
});

test('пока ^R перечитывает лог, прежнее сообщение на месте', async () => {
  const gives = [];
  const p = workingPage({ log: () => new Promise(resolve => gives.push(text => resolve({ id: 's1', items: [{ id: 'log-1', at: 1, text }] }))) });
  p.open();
  await new Promise(setImmediate);
  gives[0]('one');
  await new Promise(setImmediate);
  await p.press('KeyR', 'r', { ctrlKey: true });
  assert.strictEqual(lastText(p.ctx), 'one');
  gives[1]('two');
  await new Promise(setImmediate);
  assert.strictEqual(lastText(p.ctx), 'two');
});

test('Ctrl+↑ до прихода сообщения: листать некуда — сообщение всё равно встаёт', async () => {
  const gives = [];
  const items = [{ id: 'log-1', at: 1, text: 'only', last: true }];
  const p = workingPage({ log: () => new Promise(resolve => gives.push(() => resolve({ id: 's1', items }))) });
  p.open();
  await new Promise(setImmediate);
  await p.older();
  gives[1]();
  await new Promise(setImmediate);
  gives[0]();
  await new Promise(setImmediate);
  assert.deepStrictEqual([lastText(p.ctx), p.ctx.answersState.hint], ['only', 'no older answers']);
});

test('сессия доработала, Refresh телефона: прежний список лога не держится', async () => {
  const p = workingPage();
  await p.open();
  p.ctx.invoke = async () => review({ entry: 'live', history: null });
  await p.ctx.refreshAnswers();
  assert.deepStrictEqual([p.ctx.answersState.frame.kind, p.ctx.answersLog], ['review', null]);
});

test('после отправки прежнее сообщение на месте, пока лог перечитывается', async () => {
  let hold = false;
  const log = () => (hold ? new Promise(() => {}) : { id: 's1', items: LOG });
  const p = workingPage({ log, pressed: { result: 'sent', queued: true, frame: working() } });
  await p.open();
  hold = true;
  p.ctx.answersReply = p.box;
  p.ctx.answersState = A.setReply(p.ctx.answersState, 'go');
  await p.press('Enter', 'Enter');
  assert.deepStrictEqual([p.ctx.answersState.hint, lastText(p.ctx)], ['queued', 'second answer']);
});

// Самозакрытая: менеджер `live` не ведёт — без `entry` и на `entry=live` отдаёт последний пункт.
const closedFrame = (entry, h) => review({
  entry, version: entry, closed: true, readOnly: true, reason: 'сессия закрыта',
  history: history({ kind: 'marked', id: entry, ...h }),
});
const TAIL = closedFrame('b2', { index: 2, total: 2, prev: 'a1', next: null });
const PAST = closedFrame('a1', { index: 1, total: 2, prev: null, next: 'b2' });
const closedPage = () => page({ a1: PAST, b2: TAIL, live: TAIL }, TAIL, undefined, { log: () => ({ id: 's1', items: [
  { id: 'log-1', at: 100, text: 'first answer' }, { id: 'a1', at: 200, stored: true }, { id: 'b2', at: 300, stored: true },
] }) });
const where = ctx => [ctx.answersState.frame.entry, ctx.answersState.frame.history.index, ctx.answersState.frame.history.total];

test('закрытая: Ctrl+↑, Ctrl+↓ возвращает на последнюю страницу, дальше листать некуда', async () => {
  const { ctx, calls, older, newer } = closedPage();
  await older();
  assert.deepStrictEqual(where(ctx), ['a1', 2, 3]);
  await newer();
  assert.deepStrictEqual(where(ctx), ['b2', 3, 3]);
  assert.strictEqual(ctx.answersState.frame.history.next, null);
  await newer();
  assert.strictEqual(ctx.answersState.hint, 'no newer answers');
  assert.deepStrictEqual(cmds(calls), ['session_answers', 'frame a1', 'frame b2']);
});

test('закрытая: после ^R на прошлой странице конец списка тот же', async () => {
  const { ctx, press, older, newer } = closedPage();
  await older();
  await press('KeyR', 'r', { ctrlKey: true });
  await older();
  assert.strictEqual(ctx.answersState.frame.entry, 'log-1');
  await newer();
  await newer();
  assert.deepStrictEqual(where(ctx), ['b2', 3, 3]);
  await newer();
  assert.strictEqual(ctx.answersState.hint, 'no newer answers');
});

test('закрытая: после ^R на прошлой странице счёт не растёт', async () => {
  // `^R` на пункте и на ответе из лога: оба сбрасывают список вместе с последним кадром.
  for (const steps of [1, 2]) {
    const { ctx, press, older, newer } = closedPage();
    for (let i = 0; i < steps; i++) await older();
    await press('KeyR', 'r', { ctrlKey: true });
    await (steps === 1 ? older() : newer());
    assert.deepStrictEqual(where(ctx), steps === 1 ? ['log-1', 1, 3] : ['a1', 2, 3]);
    await newer();
    assert.deepStrictEqual(where(ctx), steps === 1 ? ['a1', 2, 3] : ['b2', 3, 3]);
  }
});
