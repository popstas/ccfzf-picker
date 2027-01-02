// Щит «разрешить» в вопросе Answer (Стас 25.12): команда из блока кода уходит в
// названную сессию, и только после этого выбирается `a`. Чистые функции —
// напрямую, страница — функциями из sessions.html в vm.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const NO_SUGGEST = require('./no-suggest');

const PickerAnswers = require('../frontend-src/picker-answers.js');
const UiState = require('../frontend-src/ui-state.js');
const ActionHotkey = require('../frontend-src/action-hotkey.js');
const Vendors = require('../frontend-src/vendors.js');
const { allowsOf, allowRefusal, allowAnswered, initialState, render } = PickerAnswers;

const live = { x: 'id-x', y: 'id-y' };
const sessionOf = n => live[n] || null;
const q = (n, name, over = {}) => ({ n, text: `Вставить строку ниже в окно @${name}? (ок)`, options: [{ letter: 'a', text: 'Да' }, { letter: 'b', text: 'Нет' }], ...over });
const frame = (questions, message, over = {}) => ({ kind: 'choices', id: 's1', version: 'v1', notesOk: true, questions, message, ...over });
const block = s => '```\n' + s + '\n```';

// ── кто получает кнопку ─────────────────────────────────────────────────────

test('один вопрос и один блок', () => assert.deepStrictEqual(
  allowsOf(frame([q(248, 'x')], `Вопросы 1-1\n\n${block('a <b> & "c" \'d\' &lt;\nвторая')}\n\nРазрешаешь?`), sessionOf),
  [{ n: 248, name: 'x', target: 'id-x', command: 'a <b> & "c" \'d\' &lt;\nвторая' }]));

test('блок message — письмо человеку, а не команда: щит его не шлёт и в пары не берёт', () => {
  const letter = '```message\nпривет\n```';
  assert.deepStrictEqual(allowsOf(frame([q(1, 'x')], `Черновик:\n\n${letter}`), sessionOf), []);
  assert.deepStrictEqual(allowsOf(frame([q(1, 'x')], `${letter}\n\n${block('cmd')}`), sessionOf).map(a => a.command), ['cmd']);
});

test('два вопроса - блоки по порядку; закрытая сессия пары не сдвигает', () => {
  const two = [q(1, 'x'), q(2, 'y')];
  const text = `${block('one')}\n${block('two')}`;
  assert.deepStrictEqual(allowsOf(frame(two, text), sessionOf).map(a => [a.target, a.command]), [['id-x', 'one'], ['id-y', 'two']]);
  assert.deepStrictEqual(allowsOf(frame(two, text), n => (n === 'y' ? 'id-y' : null)).map(a => [a.n, a.command]), [[2, 'two']]);
});

test('слово - в варианте a; имя в кавычках кода и повтор имени считаются', () => {
  const text = block('cmd');
  const via = over => allowsOf(frame([q(1, 'x', over)], text), sessionOf).map(a => a.name);
  assert.deepStrictEqual(via({ text: 'Строка в окне `@x`? (ok)', options: [{ letter: 'a', text: 'Insert it' }] }), ['x']);
  assert.deepStrictEqual(via({ text: 'Окно @x, потом снова @x. (ок)', options: [{ letter: 'A', text: 'вставил' }] }), ['x']);
  assert.deepStrictEqual(via({ text: 'Paste into **@x**? (OK)' }), ['x']);
});

test('отступ первой строки команды сохраняется, пустые строки по краям - нет', () => {
  const cmd = '   if a; then\n     b\n   fi';
  assert.strictEqual(allowsOf(frame([q(1, 'x')], block(`\n  \n${cmd}\n\n`)), sessionOf)[0].command, cmd);
});

test('кнопки нет', () => {
  const none = (qs, msg = block('cmd'), over) => assert.deepStrictEqual(allowsOf(frame(qs, msg, over), sessionOf), [], JSON.stringify([qs[0].text, msg, over]));
  none([q(1, 'x', { text: 'Вставить в @x?' })]);                       // нет (ок)
  none([q(1, 'x', { text: 'Закрыть @x? (ок)' })]);                     // не про вставку
  none([q(1, 'x', { text: 'Вставить в @x или @y? (ок)' })]);           // две сессии
  none([q(1, 'x', { options: [{ letter: 'b', text: 'Нет' }] })]);      // нет варианта a
  none([q(1, 'x')], `${block('1')}\n${block('2')}`);                   // блоков больше
  none([q(1, 'x')], 'без блока, только `код`');
  none([q(1, 'x')], '```\nобрезано…');
  none([q(1, 'x')], `${block('cmd')}\nхвост обрезан…`);
  none([q(1, 'x')], block('cmd'), { readOnly: true });
  none([q(1, 'x')], block('cmd'), { id: 'id-x' });                     // сама себе
  none([q(1, 'x')], block('  '));                                      // пустая команда
  none([q(1, 'x')], block('cmd'), { kind: 'dialog' });
  none([q(1, 'x', { text: null })]);
  assert.deepStrictEqual(allowsOf(frame([q(1, 'x')], block('cmd'))), [], 'без sessionOf');
  assert.deepStrictEqual(allowsOf(null, sessionOf), []);
});

// ── куда можно печатать и чем отвечать ──────────────────────────────────────

test('allowRefusal', () => {
  const ok = [{ kind: 'review', notesOk: true }, { kind: 'none', reason: 'агент работает', notesOk: true }, { kind: 'choices', notesOk: true }];
  for (const f of ok) assert.strictEqual(allowRefusal({ id: 't', ...f }, 't'), '');
  assert.strictEqual(allowRefusal({ id: 't', kind: 'dialog' }, 't'), 'a dialog is open');
  assert.strictEqual(allowRefusal({ id: 't', kind: 'none', reason: 'окна нет' }, 't'), 'the session has no window');
  assert.strictEqual(allowRefusal({ id: 't', kind: 'review', notesOk: true, readOnly: true, reason: 'окна нет' }, 't'), 'the session has no window');
  assert.ok(allowRefusal({ id: 'other', kind: 'review', notesOk: true }, 't'));
  assert.ok(allowRefusal({ id: 't', kind: 'choices' }, 't'));
  assert.ok(allowRefusal(null, 't'));
});

test('allowAnswered: последний вопрос - отправка, иначе отметка и следующий', () => {
  const one = allowAnswered(initialState(frame([q(248, 'x')], '')), 248, []);
  assert.deepStrictEqual(one.send.picks, [{ n: 248, letter: 'a' }]);
  const two = allowAnswered(initialState(frame([q(1, 'x'), q(2, 'y')], '')), 1, []);
  assert.strictEqual(two.send, undefined);
  assert.deepStrictEqual([two.state.picks, two.state.current], [[{ n: 1, letter: 'a' }], 2]);
  const again = allowAnswered({ ...initialState(frame([q(1, 'x')], '')), picks: [{ n: 1, letter: 'b' }] }, 1, []);
  assert.deepStrictEqual(again.send.picks, [{ n: 1, letter: 'a' }], 'прежний b заменён');
  const repeat = allowAnswered({ ...initialState(frame([q(1, 'x')], '')), picks: [{ n: 1, letter: 'a' }] }, 1, []);
  assert.deepStrictEqual(repeat.send.picks, [{ n: 1, letter: 'a' }]);
  // Вопроса в кадре нет — чужие выборы не отправляются.
  const gone = allowAnswered({ ...initialState(frame([q(1, 'x')], '')), picks: [{ n: 1, letter: 'b' }] }, 9, []);
  assert.strictEqual(gone.send, undefined);
});

// ── разметка ────────────────────────────────────────────────────────────────

const qtext = html => /<div class="ans-qtext">([\s\S]*?)<\/div>/.exec(html)[1];
const cmd = 'echo "<b>" & \'x\'\nвторая';
const marked = over => render(initialState(frame([q(248, 'x')], block(cmd))), 0, { sessionOf, canClarify: true, ...over });

test('щит, ✎ и ? - в одном .ans-acts, подсказка атрибутами, новых текстовых узлов нет', () => {
  const html = marked();
  const inner = qtext(html);
  assert.match(inner, /<span class="ans-acts"><button type="button" class="ans-allow" data-q="248" aria-label="Send the command to @x and answer 248a"><svg[^>]*>(<path[^>]*\/>)+<\/svg><\/button><span class="ans-tip" data-to="Send to @x, then answer 248a" data-command="echo &quot;&lt;b&gt;&quot; &amp; &#39;x&#39;\nвторая"><\/span><button type="button" class="ans-own"[^>]*><svg[^>]*>(<path[^>]*\/>)+<\/svg><\/button><button type="button" class="ans-ask"[^>]*><svg[^>]*>(<path[^>]*\/>)+<\/svg><\/button><\/span>$/);
  assert.ok(!/class="ans-allow"[^>]*title=/.test(inner), 'подсказка своя, не title');
  assert.strictEqual(inner.replace(/<[^>"']*(?:(?:"[^"]*"|'[^']*')[^>"']*)*>/g, ''), '248. Вставить строку ниже в окно @x? (ок)');
});

test('состояние allowed - классом кнопки, и получает пару целиком', () => {
  for (const state of ['busy', 'done', 'fail', 'unclear']) {
    const seen = [];
    const html = marked({ allowed: a => { seen.push(a); return state; } });
    assert.ok(html.includes(`class="ans-allow ${state}"`), state);
    assert.deepStrictEqual(seen[0], { n: 248, name: 'x', target: 'id-x', command: cmd });
  }
});

test('без кандидатов щита нет; ни одной кнопки - нет и ans-acts', () => {
  const html = render(initialState(frame([q(248, 'x', { text: 'Что? (ок)' })], block('cmd'))), 0, { sessionOf });
  assert.ok(!html.includes('ans-allow') && html.includes('<span class="ans-acts"><button type="button" class="ans-own"'), html);
  const bare = render(initialState(frame([q(248, 'x', { text: 'Что?' })], '', { notesOk: false })), 0, { sessionOf });
  assert.ok(!bare.includes('ans-acts'), bare);
});

// ── страница ────────────────────────────────────────────────────────────────

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

const plain = v => JSON.parse(JSON.stringify(v));
const settle = async () => { for (let i = 0; i < 4; i++) await new Promise(resolve => setImmediate(resolve)); };
const source = (questions = [q(248, 'x')], over) => frame(questions, questions.map((x, i) => block(`cmd ${i + 1}`)).join('\n'), over);
const target = (id = 'id-x', over) => ({ kind: 'review', id, version: 't1', notesOk: true, text: 'Готово.', ...over });
const COMMAND = { id: 'id-x', version: 't1', picks: [], notes: 'cmd 1' };

/** `press(body)` и `frames[id]` — ответы менеджера; промис или исключение — тоже ответ. */
function page({ s1 = source(), x = target(), press = () => ({ result: 'sent', frame: { kind: 'none', id: 's1', waiting: [] } }) } = {}) {
  const calls = [];
  const notices = [];
  const ctx = {
    window: { PickerAnswers, ActionHotkey, UiState, Vendors, PathMap: { mapTextPath: () => null, vaultOf: () => '' }, getSelection: () => ({ removeAllRanges: () => {}, toString: () => '' }) },
    document: { activeElement: null },
    CONFIG: { answersAfterSend: 'stay' },
    answersState: initialState(s1),
    answersSeq: 0, answersLog: null, answersBusy: false, answersReopening: new Set(), answersEnding: false, answersDone: new Set(),
    answersNotes: new Map(), answersPicks: new Map(), answersReplies: new Map(), answersCarry: new Set(), answersAsks: new Map(), answersAllowed: new Map(), obsidianVaults: [],
    answersDrafts: [], answersDirty: new Set(), answersSaveTimer: 0, answersHtml: '',
    answersDraft: null, answersLastOpt: null, replyShown: false,
    setTimeout: () => 0, clearTimeout: () => {},
    ROLE: 'answers', sortMode: 'recent', uiToggles: {}, fullscreen: false, collapsed: {}, order: {}, hidden: {}, tree: false, cards: false,
    wideSplit: 'equal', answersZoom: 100, pin: 'off', askUi: {}, childRows: 'full', phonePrefs: {},
    answersBox: { value: '', hidden: true, focus: () => {} }, answersReply: { value: '', hidden: true, focus: () => {}, scrollIntoView: () => {} },
    answersBody: { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] },
    answersRoot: { style: {}, prepend() {}, querySelector: () => null },
    answersPanel: { querySelector: () => null, scrollTop: 0, style: {} },
    shownQuestions: () => ({ querySelector: () => null }),
    ansStatus: { textContent: '', hidden: true }, selectionSync: { sync: () => {} }, list: { style: {} }, message: { style: {} }, notice: '',
    lastState: { sessions: [] }, rowsOf: state => state.sessions, answersHeadHtml: () => '', taskTitleHtml: require('../frontend-src/session-glyph.js').taskTitleHtml, answersSessionOf: sessionOf,
    syncAgain: () => {}, placeQuoted: () => {}, paintNotes: () => {}, focusSearch: () => {}, leaveAnswers: () => {}, requestWindowIcons: () => {},
    showNotice: text => notices.push(text),
    frames: { s1, 'id-x': x, 'id-y': target('id-y'), s2: target('s2') },
    press,
    invoke: (cmd, args) => {
      if (cmd === 'save_ui') return Promise.resolve(null);
      if (cmd === 'poll_now') return Promise.resolve({});
      calls.push([cmd, plain(args)]);
      const answer = () => (cmd === 'answers_frame' ? ctx.frames[args.id] : ctx.press(args.body));
      return new Promise(resolve => resolve(answer()));
    },
  };
  vm.createContext(ctx);
  ctx.showLast = () => {};
  vm.runInContext(['notesNow', 'sendingThis', 'closeDraft', 'carriedKeys', 'moveDraftText', 'withDrafts', 'answersPaged', 'loadAnswers', 'revealReply', 'sendAnswers', 'applyAnswers',
    'answersClick', 'syncReplyBox', 'goToNeighbour', 'lastInQueue', 'keepDraft', 'keepDraftSoon', 'flushAnswersDrafts', 'saveUi', 'answersRow', 'notesShown', 'renderAnswers', 'hasLog',
    'clarifyRefusal', 'askable', 'allowStateKey', 'typeAllowed', 'allowFromAnswers'].map(sourceOf).join('\n')
    + '\nfunction render() { renderAnswers(); }' + NO_SUGGEST, ctx, { filename: 'sessions.html' });
  ctx.render();
  const click = (n = 248, detail = 1) => {
    const el = { classList: { contains: c => c === 'ans-allow' }, dataset: { q: String(n) } };
    ctx.answersClick({ detail, target: { closest: s => (s.split(', ').includes('.ans-allow') ? el : null) } });
    return settle();
  };
  const html = () => ctx.answersBody.innerHTML;
  const state = () => /class="ans-allow ?(\w*)"/.exec(html())?.[1];
  const hint = () => ctx.answersState.hint;
  const presses = () => calls.filter(c => c[0] === 'answers_press').map(c => c[1].body);
  const typed = () => presses().filter(b => b.notes !== undefined);
  return { ctx, calls, notices, click, html, state, hint, presses, typed };
}

/** Ответ менеджера, который тест отдаёт сам. */
function later() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test('sent: сначала команда в свою сессию, потом a исходной', async () => {
  const p = page();
  await p.click();
  assert.deepStrictEqual(p.calls.map(c => [c[0], c[1].id || c[1].body.id]), [['answers_frame', 'id-x'], ['answers_press', 'id-x'], ['answers_press', 's1']]);
  assert.deepStrictEqual(p.presses(), [COMMAND, { id: 's1', version: 'v1', picks: [{ n: 248, letter: 'a' }] }]);
});

test('два вопроса: a отмечена, текущий - второй, щит первого done; у второго - своя сессия и команда', async () => {
  const p = page({ s1: source([q(1, 'x'), q(2, 'y')]) });
  await p.click(1);
  assert.strictEqual(p.presses().length, 1);
  assert.deepStrictEqual(plain(p.ctx.answersState.picks), [{ n: 1, letter: 'a' }]);
  assert.strictEqual(p.ctx.answersState.current, 2);
  assert.strictEqual(p.state(), 'done');
  assert.strictEqual(p.hint(), '');
  await p.click(2);
  assert.deepStrictEqual(p.typed().map(b => [b.id, b.notes]), [['id-x', 'cmd 1'], ['id-y', 'cmd 2']]);
  assert.deepStrictEqual(p.presses().at(-1).picks, [{ n: 1, letter: 'a' }, { n: 2, letter: 'a' }]);
});

test('отказ: a не выбрана, причина в подсказке, повторный клик шлёт заново', async () => {
  const throwing = text => () => { throw text; };
  const cases = [
    [{ press: () => ({ result: 'refused', reason: 'поле ввода не пустое' }) }, 'the input box is not empty', 1],
    [{ press: () => ({ error: 'stale' }) }, 'the session changed', 1],
    [{ press: throwing('manager refused /claude-wt/session-answers/press: status 400: nope') }, 'manager refused /claude-wt/session-answers/press: status 400: nope', 1],
    [{ x: target('id-x', { kind: 'dialog' }) }, 'a dialog is open', 0],
    [{ x: target('id-x', { kind: 'none', notesOk: false, reason: 'окна нет' }) }, 'the session has no window', 0],
  ];
  for (const [over, why, pressed] of cases) {
    const p = page(over);
    await p.click();
    assert.strictEqual(p.hint(), `@x: ${why} - nothing sent`);
    assert.strictEqual(p.state(), 'fail', why);
    assert.strictEqual(p.presses().length, pressed, why);
    assert.deepStrictEqual(plain(p.ctx.answersState.picks), [], why);
    assert.strictEqual(p.ctx.answersBusy, false);
    await p.click();
    assert.strictEqual(p.presses().length, pressed * 2, why);
  }
  const p = page();
  p.ctx.frames = new Proxy({}, { get: () => { throw 'no frame'; } });
  await p.click();
  assert.strictEqual(p.hint(), '@x: no frame - nothing sent');
  assert.strictEqual(p.state(), 'fail');
});

test('неясный исход: a не выбрана, повторный клик ничего не шлёт', async () => {
  const throwing = text => () => { throw text; };
  for (const press of [
    () => ({ result: 'unclear', reason: 'x' }),
    () => ({}),
    throwing('no reply from the manager in 10 s - the answer may still be in the input box, check the session window'),
    throwing('manager refused /claude-wt/session-answers/press: status 500: Internal error'),
    throwing('manager refused /claude-wt/session-answers/press: Connection reset'),
  ]) {
    const p = page({ press });
    for (let i = 0; i < 2; i++) {
      await p.click();
      assert.strictEqual(p.hint(), '@x: check its window - the command may have been sent');
      assert.strictEqual(p.state(), 'unclear');
      assert.strictEqual(p.calls.length, 2, 'кадр цели и одна команда');
      assert.deepStrictEqual(plain(p.ctx.answersState.picks), []);
    }
  }
});

test('команда не печатается дважды: двойной клик, клик во время отправки и после перерисовки', async () => {
  const sending = later();
  const p = page({ press: body => (body.notes ? sending.promise : { result: 'refused', reason: 'занято' }) });
  await p.click();
  assert.strictEqual(p.state(), 'busy');
  assert.strictEqual(p.hint(), 'sending to @x…');
  await p.click(248, 2);
  await p.click();
  p.ctx.render();
  await p.click();
  assert.strictEqual(p.calls.length, 2);
  sending.resolve({ result: 'sent' });
  await settle();
  assert.strictEqual(p.typed().length, 1);
  // Ответ исходной отказан: щит остаётся done, клик только отвечает a.
  assert.strictEqual(p.state(), 'done');
  await p.click(248, 2);
  assert.strictEqual(p.presses().length, 2, 'второй клик двойного молчит и по done');
  await p.click();
  assert.strictEqual(p.typed().length, 1);
  assert.deepStrictEqual(p.presses().at(-1).picks, [{ n: 248, letter: 'a' }]);
  assert.strictEqual(p.presses().length, 3);
  // Тот же кадр приехал заново (Tab и назад) — щит помнит.
  await p.ctx.loadAnswers('s1');
  assert.strictEqual(p.state(), 'done');
});

test('кадр сменился, пока команда уходила: исходной ничего, уведомление', async () => {
  for (const [reply, notice] of [
    [{ result: 'sent' }, 'sent to @x; 248a is not answered'],
    [{ result: 'unclear' }, '@x: check its window - the command may have been sent'],
    [{ result: 'refused', reason: 'окна нет' }, '@x: the session has no window - nothing sent'],
  ]) {
    const sending = later();
    const p = page({ press: () => sending.promise });
    await p.click();
    await p.ctx.loadAnswers('s2');
    await settle();
    sending.resolve(reply);
    await settle();
    assert.deepStrictEqual(p.notices, [notice]);
    assert.strictEqual(p.presses().length, 1);
    assert.strictEqual(p.ctx.answersPicks.size, 0);
    assert.strictEqual(p.ctx.answersBusy, false);
  }
});

test('поле комментария: открытое до клика держит щит, открытое во время отправки - ответ', async () => {
  const held = page();
  held.ctx.answersDraft = { id: 's1' };
  await held.click();
  assert.strictEqual(held.calls.length, 0);

  const sending = later();
  const p = page({ press: () => sending.promise });
  await p.click();
  p.ctx.answersDraft = { id: 's1', key: 's1' };
  sending.resolve({ result: 'sent' });
  await settle();
  assert.strictEqual(p.presses().length, 1);
  assert.deepStrictEqual(p.notices, ['sent to @x; 248a is not answered']);
  assert.strictEqual(p.hint(), '');
});

test('без истории: новый такой же вопрос - новый щит, после отказа на a - прежний', async () => {
  // Ответ ушёл из пикера: тот же вопрос той же сессии с тем же текстом - уже другой.
  const answered = page();
  await answered.click();
  answered.ctx.frames.s1 = source(undefined, { version: 'v2' });
  await answered.ctx.loadAnswers('s1');
  assert.strictEqual(answered.state(), '');
  await answered.click();
  assert.strictEqual(answered.typed().length, 2);

  // Ответили руками в окне: сообщение другое - щит новый.
  const byHand = page({ press: body => (body.notes ? { result: 'unclear' } : { result: 'sent' }) });
  await byHand.click();
  byHand.ctx.frames.s1 = source(undefined, { version: 'v2', message: `ещё раз\n${block('cmd 1')}` });
  await byHand.ctx.loadAnswers('s1');
  assert.strictEqual(byHand.state(), '');

  // Отказ на `a` меняет версию, а сообщение то же: команда не печатается снова.
  const refused = page({ press: body => (body.notes ? { result: 'sent' } : { result: 'refused', reason: 'занято' }) });
  await refused.click();
  refused.ctx.frames.s1 = source(undefined, { version: 'v2' });
  await refused.ctx.loadAnswers('s1');
  assert.strictEqual(refused.state(), 'done');

  // С историей сообщение называет `history.id`: `sent` щит не забывает.
  const paged = page({ s1: source(undefined, { history: { id: 'h1', index: 1, total: 1 } }) });
  await paged.click();
  await paged.ctx.loadAnswers('s1');
  assert.strictEqual(paged.state(), 'done');
});
