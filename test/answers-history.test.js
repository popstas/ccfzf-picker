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
const ActionHotkey = require('../frontend-src/action-hotkey.js');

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
  assert.ok(html.includes(`answer 2 of 3 · ${hhmm(1797895160)}</span>`), html);
  assert.ok(html.includes('Ctrl+↑ older · Ctrl+↓ newer'));
  assert.ok(A.render(A.initialState(review())).includes(`answer 2 of 3 · ${hhmm(1797895160)} · summary</span>`));
  const none = A.initialState({ kind: 'none', id: 's1', entry: 'live', history: history({ at: null }) });
  assert.ok(A.render(none).includes('answer 2 of 3</span>'));
  assert.ok(A.render(none).includes('Ctrl+↑ older'));
});

test('один пункт или менеджер без истории — шапка и клавиши прежние', () => {
  for (const h of [history({ total: 1, index: 1 }), null, undefined]) {
    const html = A.render(state({ history: h }));
    assert.ok(!html.includes('answer 1 of') && !html.includes('Ctrl+↑'), String(h && h.total));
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

/** Страница: `invoke` отдаёт кадр по `entry` из `frames`. */
function page(frames = {}, first = frameOf(), pressed = { result: 'sent' }) {
  const calls = [];
  const list = { '9f': frameOf({ entry: '9f', version: 'v0', history: history({ index: 1, prev: null, next: 'a1' }) }), a1: first, ...frames };
  const box = { value: '', hidden: true };
  const ctx = {
    window: { PickerAnswers: A, ActionHotkey, getSelection: () => ({ removeAllRanges: () => {} }) },
    answersState: A.initialState(first),
    answersBusy: false,
    answersEnding: false,
    answersSeq: 0,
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
    CONFIG: { answersIncludeSeen: false, annotateKey: 'Alt+Q', answersAfterSend: 'stay' },
    invoke: async (cmd, args) => {
      calls.push({ cmd, args });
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
    'withOpenNote', 'closeDraft', 'draftKeydown', 'replyKeydown', 'guardFieldKeys', 'answersKeydown', 'applyAnswers']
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
  assert.deepStrictEqual(calls, [{ cmd: 'answers_frame', args: { id: 's1', includeSeen: false, active: false, entry: '9f' } }]);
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
