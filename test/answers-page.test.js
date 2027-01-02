// Режим ответов на самой странице: клик мышью и перерисовка панели. Функции
// вычитываются из sessions.html и исполняются в vm — тем же приёмом, что и в
// answers-include-seen.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const NO_SUGGEST = require('./no-suggest');

const PickerAnswers = require('../frontend-src/picker-answers.js');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

const CHOICES = {
  kind: 'choices', id: 's1', version: 'v1', waiting: [],
  questions: [{ n: 1, text: 'q', options: [{ letter: 'a', text: 'x' }, { letter: 'b', text: 'y' }] }],
};
const DIALOG = {
  kind: 'dialog', id: 's1', version: 'd1', waiting: [],
  dialog: { question: 'q', options: [{ n: 2, text: 'x' }] },
};

function page(frame, selection = '', invokeImpl = async () => {}) {
  const sent = [];
  const invoked = [];
  const notices = [];
  const ctx = {
    window: { PickerAnswers, getSelection: () => selection },
    answersState: PickerAnswers.initialState(frame),
    answersByHotkey: false,
    CONFIG: {},
    answersLog: null, answersBusy: false, answersReopening: new Set(),
    answersDone: new Set(),
    answersNotes: new Map(),
    answersPicks: new Map(),
    answersReplies: new Map(), answersCarry: new Set(),
    answersAsks: new Map(), answersAllowed: new Map(),
    keepDraft: () => {},
    answersDraft: null,
    answersLastOpt: null, answersCardEdit: null,
    answersBox: { focus: () => {} },
    answersPanel: { querySelector: () => null },
    shownQuestions: () => ctx.answersPanel,
    invoke: (cmd, args) => { invoked.push([cmd, args && JSON.parse(JSON.stringify(args))]); return invokeImpl(cmd, args); },
    showNotice: msg => notices.push(msg),
    sendAnswers: body => sent.push(JSON.parse(JSON.stringify(body))),
    goToNeighbour: () => {},
    leaveAnswers: () => {},
    render: () => {},
    navigator: { clipboard: { writeText: async () => {} } },
    setTimeout: () => 0, clearTimeout: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(['notesNow', 'sendingThis', 'dropNote', 'applyAnswers', 'copyCode', 'answerSessionAction', 'answersClick', 'answersMouseDown', 'raiseNamed'].map(sourceOf).join('\n'), ctx, { filename: 'sessions.html' });
  return { ctx, sent, invoked, notices };
}

/** Клик по узлу с классом и data-атрибутами, как его увидит обработчик. */
function click(cls, dataset = {}, detail = 1) {
  const el = { dataset, classList: { contains: c => c === cls } };
  return { detail, target: { closest: sel => (sel.split(', ').includes(`.${cls}`) ? el : null) } };
}

test('клик по варианту выбирает, кнопка Send отправляет', () => {
  const { ctx, sent } = page(CHOICES);
  ctx.answersClick(click('ans-opt', { q: '1', letter: 'b' }));
  assert.strictEqual(ctx.answersState.picks[0].letter, 'b');
  assert.deepStrictEqual(sent, []);
  ctx.answersClick(click('ans-send'));
  assert.deepStrictEqual(sent, [{ id: 's1', version: 'v1', picks: [{ n: 1, letter: 'b' }] }]);
});

test('клик по пункту диалога отправляет сразу', () => {
  const { ctx, sent } = page(DIALOG);
  ctx.answersClick(click('ans-opt', { option: '2' }));
  assert.deepStrictEqual(sent, [{ id: 's1', version: 'd1', picks: [{ option: 2 }] }]);
});

test('второй клик двойного и протяжка по тексту не отвечают', () => {
  // После отправки под курсором уже следующий вопрос диалога.
  const double = page(DIALOG);
  double.ctx.answersClick(click('ans-opt', { option: '2' }, 2));
  assert.deepStrictEqual(double.sent, []);
  const drag = page(DIALOG, 'выделенный текст');
  drag.ctx.answersClick(click('ans-opt', { option: '2' }));
  assert.deepStrictEqual(drag.sent, []);
});

/** Кнопка копирования блока кода с тем, что лежит в соседнем `<code>`. */
function copyButton(textContent) {
  const marks = new Set();
  const el = { nextElementSibling: { textContent }, classList: { add: c => marks.add(c), remove: c => marks.delete(c) } };
  return { marks, event: { detail: 1, target: { closest: sel => (sel === '.ans-copy' ? el : null) } } };
}

test('кнопка копирования кладёт блок в буфер и при открытом поле, не отвечая', async () => {
  const written = [];
  const { ctx, sent, notices } = page(DIALOG);
  ctx.navigator.clipboard.writeText = async text => { written.push(text); };
  ctx.answersDraft = { quote: 'q' };
  ctx.answersBox.focus = () => assert.fail('копирование не трогает фокус');
  const { marks, event } = copyButton('a <b> &\nвторая');
  await ctx.answersClick(event);
  await new Promise(setImmediate);
  assert.deepStrictEqual(written, ['a <b> &\nвторая']);
  assert.deepStrictEqual([...marks], ['done']);
  assert.deepStrictEqual([sent, notices], [[], []]);
});

test('отказ буфера виден уведомлением и без галочки', async () => {
  const { ctx, notices } = page(DIALOG);
  ctx.navigator.clipboard.writeText = async () => { throw new Error('denied'); };
  const { marks, event } = copyButton('x');
  ctx.answersClick(event);
  await new Promise(setImmediate);
  assert.deepStrictEqual(notices, ['Error: denied']);
  assert.strictEqual(marks.size, 0);
});

test('mousedown по кнопке копирования не снимает выделение и фокус', () => {
  const { ctx } = page(DIALOG);
  let prevented = 0;
  ctx.answersMouseDown({ detail: 1, preventDefault: () => { prevented++; }, target: { closest: sel => (sel === '.ans-copy' ? {} : null) } });
  assert.strictEqual(prevented, 1);
});

const TWO = {
  kind: 'choices', id: 's1', version: 'v1', waiting: [],
  questions: [
    { n: 1, text: 'q1', options: [{ letter: 'a', text: 'x' }, { letter: 'b', text: 'y' }] },
    { n: 2, text: 'q2', options: [{ letter: 'a', text: 'x' }, { letter: 'b', text: 'y' }] },
  ],
};

/** Пара кликов двойного: detail 1, затем 2 по тому же варианту. */
function dbl(ctx, dataset) {
  ctx.answersClick(click('ans-opt', dataset, 1));
  ctx.answersClick(click('ans-opt', dataset, 2));
}

test('двойной клик по варианту единственного вопроса отправляет один раз', () => {
  const { ctx, sent } = page(CHOICES);
  dbl(ctx, { q: '1', letter: 'b' });
  assert.deepStrictEqual(sent, [{ id: 's1', version: 'v1', picks: [{ n: 1, letter: 'b' }] }]);
});

test('двойной клик отправляет, только когда отвечены все вопросы', () => {
  const second = page(TWO);
  second.ctx.answersClick(click('ans-opt', { q: '1', letter: 'a' }));
  dbl(second.ctx, { q: '2', letter: 'b' });
  assert.deepStrictEqual(second.sent, [{ id: 's1', version: 'v1', picks: [{ n: 1, letter: 'a' }, { n: 2, letter: 'b' }] }]);
  // Второй вопрос пуст — двойной клик по первому только выбирает.
  const first = page(TWO);
  dbl(first.ctx, { q: '1', letter: 'a' });
  assert.deepStrictEqual(first.sent, []);
  assert.deepStrictEqual(first.ctx.answersState.picks, [{ n: 1, letter: 'a' }]);
});

test('второй клик по другому варианту, кадру или после отправки первым не отвечает', () => {
  // Другой вариант: первый клик лишь выбрал b, второй пришёлся на a.
  const other = page(CHOICES);
  other.ctx.answersClick(click('ans-opt', { q: '1', letter: 'b' }, 1));
  other.ctx.answersClick(click('ans-opt', { q: '1', letter: 'a' }, 2));
  assert.deepStrictEqual(other.sent, []);
  assert.strictEqual(other.ctx.answersState.picks[0].letter, 'b');
  // Сменился кадр между кликами: id или version.
  for (const next of [{ ...CHOICES, id: 's2' }, { ...CHOICES, version: 'v2' }]) {
    const moved = page(CHOICES);
    moved.ctx.answersClick(click('ans-opt', { q: '1', letter: 'b' }, 1));
    moved.ctx.answersState = PickerAnswers.initialState(next);
    moved.ctx.answersState = PickerAnswers.onKey(moved.ctx.answersState, 'b').state;
    moved.ctx.answersClick(click('ans-opt', { q: '1', letter: 'b' }, 2));
    assert.deepStrictEqual(moved.sent, []);
  }
  // Первый клик сам отправил (повтор последней пары): второй уже не наш.
  const done = page(CHOICES);
  done.ctx.answersState = PickerAnswers.onKey(done.ctx.answersState, 'b').state;
  dbl(done.ctx, { q: '1', letter: 'b' });
  assert.strictEqual(done.sent.length, 1);
});

test('третий клик и второй без первого не отвечают, диалог — как раньше', () => {
  const triple = page(CHOICES);
  triple.ctx.answersClick(click('ans-opt', { q: '1', letter: 'b' }, 1));
  triple.ctx.answersClick(click('ans-opt', { q: '1', letter: 'b' }, 3));
  assert.deepStrictEqual(triple.sent, []);
  const lone = page(CHOICES);
  lone.ctx.answersClick(click('ans-opt', { q: '1', letter: 'b' }, 2));
  assert.deepStrictEqual(lone.sent, []);
  assert.deepStrictEqual(lone.ctx.answersState.picks, []);
  // Диалог: первый клик отправил, второй отброшен.
  const dialog = page(DIALOG);
  dbl(dialog.ctx, { option: '2' });
  assert.strictEqual(dialog.sent.length, 1);
});

test('двойной клик с выделенным словом отвечает: выделение гасится на mousedown', () => {
  const { ctx, sent } = page(CHOICES, 'слово');
  ctx.answersLastOpt = { id: 's1', version: 'v1', key: '1:b:', sent: false };
  ctx.answersState = PickerAnswers.onKey(ctx.answersState, 'b').state;
  ctx.answersClick(click('ans-opt', { q: '1', letter: 'b' }, 2));
  assert.strictEqual(sent.length, 1);
});

test('mousedown двойного по варианту гасит выделение слова, одиночный и чужой — нет', () => {
  const { ctx } = page(CHOICES);
  const down = (cls, detail) => {
    let prevented = 0;
    ctx.answersMouseDown({ detail, preventDefault: () => prevented++, target: { closest: sel => (sel === '.ans-opt' && cls === 'ans-opt' ? {} : null) } });
    return prevented;
  };
  assert.strictEqual(down('ans-opt', 2), 1);
  assert.strictEqual(down('ans-opt', 3), 1);
  assert.strictEqual(down('ans-opt', 1), 0);
  assert.strictEqual(down('ans-msg', 2), 0);
});

test('выделенный в комментарии текст не глушит кнопку Send', () => {
  // Клик по кнопке выделения не снимает (проверено в Chromium).
  const { ctx, sent } = page(CHOICES, 'абзац комментария');
  ctx.answersState = PickerAnswers.onKey(ctx.answersState, 'a').state;
  ctx.answersClick(click('ans-send'));
  assert.strictEqual(sent.length, 1);
});

/** Что и в каком порядке прокручивает страница: селекторы узлов из shownQuestions(). */
function watchScrolls(ctx, missing = []) {
  const seen = [];
  let asked = 0;
  ctx.shownQuestions = () => {
    asked++;
    return { querySelector: sel => (missing.includes(sel) ? null : { scrollIntoView: () => seen.push(sel) }) };
  };
  return { take: () => seen.splice(0), asked: () => asked };
}

const CURRENT = ['.ans-q.current'];
// Строка с Send первой: не помещается вместе с текущим вопросом — важнее он.
const WITH_SEND = ['.ans-line', '.ans-q.current'];
const THREE = { ...TWO, questions: [...TWO.questions, { n: 3, text: 'q3', options: TWO.questions[0].options }] };

test('клавиша, ничего не изменившая, не сбивает чтение комментария', () => {
  const { ctx } = page(CHOICES);
  const scrolls = watchScrolls(ctx);
  ctx.applyAnswers(PickerAnswers.onKey(ctx.answersState, '0'));
  assert.deepStrictEqual(scrolls.take(), []);
  ctx.applyAnswers(PickerAnswers.onKey(ctx.answersState, '1'));
  assert.deepStrictEqual(scrolls.take(), WITH_SEND);
});

test('выбор и стрелки не в последнем вопросе прокручивают только к текущему', () => {
  const { ctx } = page(THREE);
  const scrolls = watchScrolls(ctx);
  ctx.answersClick(click('ans-opt', { q: '1', letter: 'a' }));
  assert.deepStrictEqual(scrolls.take(), CURRENT);
  ctx.applyAnswers(PickerAnswers.onKey(ctx.answersState, 'ArrowUp'));
  assert.strictEqual(ctx.answersState.current, 1);
  assert.deepStrictEqual(scrolls.take(), CURRENT);
  // Последний уже отвечен — выбор выше всё равно к Send не тянет.
  ctx.answersClick(click('ans-opt', { q: '3', letter: 'a' }));
  scrolls.take();
  ctx.answersClick(click('ans-opt', { q: '1', letter: 'b' }));
  assert.strictEqual(ctx.answersState.current, 2);
  assert.deepStrictEqual(scrolls.take(), CURRENT);
});

test('выбор в последнем вопросе показывает и Send, даже когда текущий уехал наверх', () => {
  const { ctx } = page(THREE);
  const scrolls = watchScrolls(ctx);
  ctx.answersClick(click('ans-opt', { q: '3', letter: 'a' }));
  assert.strictEqual(ctx.answersState.current, 1);
  assert.deepStrictEqual(scrolls.take(), WITH_SEND);
  // Тот же вариант ещё раз — тоже.
  ctx.answersClick(click('ans-opt', { q: '3', letter: 'a' }));
  assert.deepStrictEqual(scrolls.take(), WITH_SEND);
  // shownQuestions() берётся раз на действие: после прокрутки ответ мог бы смениться.
  assert.strictEqual(scrolls.asked(), 2);
});

test('последний вопрос стал текущим — мышью или клавишами — Send на виду', () => {
  const mouse = page(THREE);
  const byMouse = watchScrolls(mouse.ctx);
  mouse.ctx.answersClick(click('ans-q', { q: '3' }));
  assert.deepStrictEqual(byMouse.take(), WITH_SEND);
  const keys = page(THREE);
  const byKeys = watchScrolls(keys.ctx);
  keys.ctx.applyAnswers(PickerAnswers.onKey(keys.ctx.answersState, 'a'));
  assert.deepStrictEqual(byKeys.take(), CURRENT);
  keys.ctx.applyAnswers(PickerAnswers.onKey(keys.ctx.answersState, 'a'));
  assert.deepStrictEqual(byKeys.take(), WITH_SEND);
});

test('кадр без строки ответа (readOnly, dialog) прокручивает только к текущему', () => {
  for (const [frame, key] of [[{ ...CHOICES, readOnly: true }, '1'], [DIALOG, 'z']]) {
    const { ctx } = page(frame);
    const scrolls = watchScrolls(ctx, ['.ans-line']);
    ctx.applyAnswers({ ...PickerAnswers.onKey(ctx.answersState, key), state: { ...ctx.answersState, hint: 'h' } });
    assert.deepStrictEqual(scrolls.take(), CURRENT);
  }
});

test('пока ответ уходит, выбор этого кадра не меняется, а Tab и Esc работают', () => {
  const { ctx, sent } = page(CHOICES);
  let left = 0;
  ctx.leaveAnswers = () => left++;
  ctx.answersState = { ...PickerAnswers.onKey(ctx.answersState, 'a').state, hint: 'sending…' };
  ctx.answersBusy = { id: 's1', version: 'v1' };
  ctx.answersClick(click('ans-opt', { q: '1', letter: 'b' }));
  ctx.answersClick(click('ans-send'));
  ctx.applyAnswers(PickerAnswers.onKey(ctx.answersState, 'Backspace'));
  assert.strictEqual(ctx.answersState.picks[0].letter, 'a');
  assert.strictEqual(ctx.answersState.hint, 'sending…');
  assert.deepStrictEqual(sent, []);
  ctx.applyAnswers(PickerAnswers.onKey(ctx.answersState, 'Escape'));
  assert.strictEqual(left, 1);
  // Ушли на другой кадр — его выбирать можно.
  ctx.answersState = PickerAnswers.initialState({ ...CHOICES, id: 's2' });
  ctx.answersClick(click('ans-opt', { q: '1', letter: 'b' }));
  assert.strictEqual(ctx.answersState.picks[0].letter, 'b');
});

test('тик с той же разметкой не пишет панель заново', () => {
  // Переписанная панель теряла бы клик, начатый на прежнем узле, и выделение
  // в тексте комментария. Возраст и кеш в сравниваемую разметку не входят
  // (answers-head-meta.test.js): тик меняет её только со сменой шапки или кадра.
  let writes = 0;
  let head = '<div class="dot idle"></div>';
  const queue = {};
  const ctx = {
    window: { PickerAnswers: { draftKey: PickerAnswers.draftKey, queueText: PickerAnswers.queueText, takesText: () => true, render: (st, now, opts) => PickerAnswers.render(PickerAnswers.initialState({ ...CHOICES, at: 1 }), now, opts) }, PathMap: { vaultOf: () => '' } },
    answersState: { frame: { id: 's1', waiting: [] } },
    answersHtml: '',
    answersRoot: {
      style: {},
      prepend(node) {
        assert.ok(node && !this.head);
        this.head = node;
      },
      querySelector(sel) {
        if (sel === '.ans-head') return this.head;
        if (sel === '.ans-head .ans-queue' && this.head) return queue;
      },
    },
    answersPanel: { style: {}, querySelector: () => null },
    shownQuestions: () => ctx.answersPanel,
    syncAgain: () => {},
    answersBody: {
      set innerHTML(v) {
        writes++;
        assert.match(v, /^<div class="ans-head">/);
        this.firstElementChild = { remove() { ctx.answersRoot.head = null; } };
      },
      querySelector: () => null,
    },
    answersHeadHtml: () => head,
    taskTitleHtml: require('../frontend-src/session-glyph.js').taskTitleHtml,
    answersRow: () => undefined,
    answersSessionOf: () => null,
    notesNow: () => [],
    placeQuoted: () => {}, paintNotes: () => {},
    CONFIG: {},
    list: { style: {} },
    message: { style: {} },
    notice: '',
    ansStatus: { textContent: '', hidden: true }, selectionSync: { sync: () => {} },
    answersAsks: new Map(), answersAllowed: new Map(), obsidianVaults: [],
    clarifyRefusal: () => '',
    syncReplyBox: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(['notesShown', 'renderAnswers', 'hasLog'].map(sourceOf).join('\n') + NO_SUGGEST, ctx, { filename: 'sessions.html' });
  ctx.renderAnswers();
  ctx.renderAnswers();
  assert.strictEqual(writes, 1);
  head = '<div class="dot active"></div>';
  ctx.renderAnswers();
  assert.strictEqual(writes, 2, 'сменилась шапка — панель переписывается');
  ctx.answersState = { frame: { id: 's1', waiting: [{ id: 's1' }, { id: 's2' }] } };
  ctx.renderAnswers();
  assert.strictEqual(queue.innerHTML.replace(/<[^>]*>/g, ''), '[1 of 2 waiting]');
  assert.strictEqual(writes, 2, 'сменился счётчик — меняется только узел');
  ctx.answersDraft = { key: 's1' };
  ctx.answersBox = { value: 'draft' };
  ctx.answersState.frame.newer = true;
  ctx.renderAnswers();
  assert.match(queue.innerHTML, /data-nav="refresh"/);
  assert.equal(ctx.answersBox.value, 'draft');
  assert.equal(writes, 2);
  ctx.answersDraft = null;

  // Строка статуса — мимо сравнения разметки: подсказка без нового html доходит.
  const status = () => [ctx.ansStatus.textContent, ctx.ansStatus.hidden, ctx.message.style.display];
  assert.deepStrictEqual(status(), ['', true, 'none']);
  ctx.answersState = { ...ctx.answersState, hint: 'sending…' };
  ctx.renderAnswers();
  assert.deepStrictEqual(status(), ['sending…', false, 'none']);
  ctx.notice = 'no window';
  ctx.renderAnswers();
  assert.deepStrictEqual(status(), ['no window', false, 'none'], 'notice главнее');
  ctx.notice = '';
  ctx.answersState = { ...ctx.answersState, hint: '' };
  ctx.renderAnswers();
  assert.deepStrictEqual(status(), ['', true, 'none']);
  assert.strictEqual(writes, 2);
});

// ── Комментарии на странице ─────────────────────────────────────────────────

const ActionHotkey = require('../frontend-src/action-hotkey.js');
const NOTED = { ...CHOICES, notesOk: true };
const NOTE = { quote: 'q', comment: 'why', at: 0 };

/** Страница с настоящими функциями режима: отправка, клавиши, поле. */
function notePage(reply) {
  const sent = [];
  const ctx = {
    window: { PickerAnswers, ActionHotkey, getSelection: () => ({ removeAllRanges: () => {}, toString: () => '' }) },
    document: { activeElement: null },
    CONFIG: { annotateKey: 'Alt+Q', answersAfterSend: 'stay' },
    answersState: PickerAnswers.initialState(NOTED),
    answersLog: null, answersBusy: false, answersReopening: new Set(),
    answersDone: new Set(),
    answersNotes: new Map([['s1', [NOTE]], ['s2', [NOTE]]]),
    answersPicks: new Map(),
    answersReplies: new Map(), answersCarry: new Set(),
    answersAsks: new Map(), answersAllowed: new Map(),
    keepDraft: () => {},
    answersDraft: null,
    answersLastOpt: null,
    answersBox: { value: '', hidden: true, focus: () => {} },
    answersPanel: { querySelector: () => null },
    shownQuestions: () => ctx.answersPanel,
    answersZoom: 100,
    invoke: async (cmd, args) => { sent.push(JSON.parse(JSON.stringify(args.body))); return reply; },
    render: () => {},
    renderKeeping: () => {},
    showNotice: () => {},
    leaveAnswers: () => {},
    goToNeighbour: () => {},
    focusSearch: () => {},
    shownModeAndQuery: () => ({ mode: 'answers' }),
    annotated: 0,
  };
  vm.createContext(ctx);
  ctx.showLast = () => {};
  vm.runInContext(['notesNow', 'sendingThis', 'withOpenNote', 'closeDraft', 'finishDraft', 'draftKeydown', 'guardFieldKeys', 'dropNote',
    'carriedKeys', 'moveDraftText', 'withDrafts', 'answersPaged', 'revealReply', 'sendAnswers', 'applyAnswers', 'answersClick', 'answersKeydown'].map(sourceOf).join('\n')
    + '\nfunction annotateSelection() { annotated++; }' + NO_SUGGEST, ctx, { filename: 'sessions.html' });
  return { ctx, sent };
}

function key(code, k, mods = {}) {
  const e = { code, key: k, prevented: false, ...mods };
  e.preventDefault = () => { e.prevented = true; };
  return e;
}

const flush = () => new Promise(resolve => setImmediate(resolve));

test('отправленные комментарии убираются у своей сессии, чужие остаются', async () => {
  const { ctx, sent } = notePage({ result: 'sent', frame: { kind: 'none', id: 's1', waiting: [] } });
  ctx.answersKeydown(key('Enter', 'Enter'));
  // Пока ответ в пути, с кадра уже ушли.
  ctx.answersState = PickerAnswers.initialState({ ...NOTED, id: 's2' });
  await flush();
  assert.strictEqual(sent[0].notes, 'q - why');
  assert.strictEqual(ctx.answersNotes.get('s1').length, 0);
  assert.strictEqual(ctx.answersNotes.get('s2').length, 1);
});

test('stale и отказ комментарии не трогают; пары букв сбрасывает только stale', async () => {
  for (const [reply, picks] of [
    [{ error: 'stale', frame: { ...NOTED, version: 'v2' } }, 0],
    [{ result: 'unclear', reason: 'x', frame: NOTED }, 1],
  ]) {
    const { ctx } = notePage(reply);
    ctx.answersKeydown(key('KeyA', 'a'));
    ctx.answersKeydown(key('Enter', 'Enter'));
    await flush();
    assert.strictEqual(ctx.answersNotes.get('s1').length, 1);
    assert.strictEqual(ctx.answersState.picks.length, picks);
  }
});

test('крестик удаляет комментарий, а пока ответ уходит — нет', () => {
  const { ctx } = notePage({});
  ctx.answersBusy = { id: 's1', version: 'v1' };
  ctx.answersClick(click('ans-del', { note: '0' }));
  assert.strictEqual(ctx.answersNotes.get('s1').length, 1);
  ctx.answersBusy = false;
  ctx.answersClick(click('ans-del', { note: '0' }));
  assert.strictEqual(ctx.answersNotes.get('s1').length, 0);
});

test('Alt+Q открывает комментарий и в русской раскладке, а не отвечает буквой', () => {
  const { ctx } = notePage({});
  const e = key('KeyQ', 'й', { altKey: true });
  assert.strictEqual(ctx.answersKeydown(e), true);
  assert.ok(e.prevented);
  assert.strictEqual(ctx.annotated, 1);
  assert.strictEqual(ctx.answersState.picks.length, 0);
});

test('при открытом поле буквы и Send не отвечают, Enter сохраняет, а не шлёт', () => {
  const { ctx, sent } = notePage({});
  ctx.answersDraft = { key: 's1', quote: 'x', at: 0 };
  const letter = key('KeyA', 'a');
  ctx.answersKeydown(letter);
  assert.strictEqual(letter.prevented, false, 'буква должна достаться полю');
  ctx.answersClick(click('ans-send'));
  assert.strictEqual(ctx.answersState.picks.length, 0);
  const newline = key('Enter', 'Enter', { shiftKey: true });
  ctx.answersKeydown(newline);
  assert.strictEqual(newline.prevented, false);
  ctx.answersBox.value = ' second ';
  ctx.answersKeydown(key('Enter', 'Enter'));
  assert.deepStrictEqual(Array.from(ctx.answersNotes.get('s1'), n => n.comment), ['why', 'second']);
  assert.strictEqual(ctx.answersDraft, null);
  // Зажатый Enter после сохранения ответ не отправляет.
  ctx.answersKeydown(key('Enter', 'Enter', { repeat: true }));
  assert.deepStrictEqual(sent, []);
});

/** Страница с открытым полем и набранным в нём; `frame` — вместо кадра по умолчанию. */
function typing(draft = {}, frame) {
  const made = notePage({ result: 'sent', frame: { kind: 'none', id: 's1', waiting: [] } });
  const { ctx } = made;
  // Ctrl+клик шлёт со `stay`: отправка смотрит на pin окна.
  ctx.pin = 'once';
  if (frame) ctx.answersState = PickerAnswers.initialState(frame);
  ctx.answersDraft = { key: 's1', quote: 'x', at: 0, ...draft };
  ctx.answersBox.value = 'second';
  made.focused = [];
  ctx.answersBox.focus = opts => made.focused.push(!!opts?.preventScroll);
  return made;
}

const TWO_NOTED = { ...TWO, notesOk: true };
const sameDraft = ctx => [ctx.answersDraft?.key, ctx.answersBox.value];

test('клик по варианту при открытом поле выбирает, поле и текст остаются', () => {
  const { ctx, sent, focused } = typing({}, TWO_NOTED);
  const scrolls = watchScrolls(ctx);
  let kept = 0;
  ctx.renderKeeping = () => kept++;
  ctx.answersClick(click('ans-opt', { q: '1', letter: 'b' }));
  assert.deepStrictEqual(Array.from(ctx.answersState.picks, p => [p.n, p.letter]), [[1, 'b']]);
  assert.deepStrictEqual(sameDraft(ctx), ['s1', 'second']);
  assert.deepStrictEqual([sent, focused, scrolls.take(), kept], [[], [true], [], 1]);
});

test('остальные клики при открытом поле только возвращают в него фокус', () => {
  for (const cls of ['ans-send', 'md-link', 'ans-q', 'ans-edit', 'ans-del']) {
    const { ctx, sent, focused } = typing();
    ctx.answersClick(click(cls, { q: '1', note: '0', url: 'https://example.com' }));
    assert.deepStrictEqual([sent, focused, ctx.answersState.picks.length], [[], [false], 0], cls);
    assert.deepStrictEqual(sameDraft(ctx), ['s1', 'second'], cls);
    assert.strictEqual(ctx.answersNotes.get('s1').length, 1, cls);
  }
});

test('протяжка по варианту и клик, пока ответ уходит, при открытом поле не выбирают', () => {
  const drag = typing();
  drag.ctx.window.getSelection = () => 'выделено';
  drag.ctx.answersClick(click('ans-opt', { q: '1', letter: 'b' }));
  const busy = typing();
  busy.ctx.answersBusy = { id: 's1', version: 'v1' };
  busy.ctx.answersClick(click('ans-opt', { q: '1', letter: 'b' }));
  assert.deepStrictEqual([drag.ctx.answersState.picks.length, busy.ctx.answersState.picks.length], [0, 0]);
});

test('выделенное мышью при открытом поле остаётся: фокус в поле не уходит', () => {
  for (const [cls, detail] of [['ans-opt', 1], ['ans-q', 1], ['ans-q', 2], ['', 1]]) {
    const { ctx, sent, focused } = typing();
    ctx.window.getSelection = () => 'выделено';
    ctx.answersClick(click(cls, { q: '1', letter: 'b' }, detail));
    assert.deepStrictEqual([sent, focused, ctx.answersState.picks.length], [[], [], 0], `${cls} ${detail}`);
    assert.deepStrictEqual(sameDraft(ctx), ['s1', 'second'], cls);
  }
});

test('Ctrl+C при открытом поле копирует выделенное на странице, прочее возвращает фокус в поле', () => {
  const press = (selected, code, mods, active) => {
    const { ctx, focused } = typing();
    ctx.window.getSelection = () => selected;
    if (active) ctx.document.activeElement = ctx.answersBox;
    const e = key(code, 'c', mods);
    assert.strictEqual(ctx.answersKeydown(e), true);
    assert.strictEqual(e.prevented, false, code);
    return focused.length;
  };
  const ctrl = { ctrlKey: true };
  assert.strictEqual(press('выделено', 'KeyC', ctrl), 0);
  assert.strictEqual(press('выделено', 'Insert', ctrl), 0);
  assert.strictEqual(press('выделено', 'KeyC', { metaKey: true }), 0);
  // Без выделения, вставка и просто буква — полю.
  assert.strictEqual(press('', 'KeyC', ctrl), 1);
  assert.strictEqual(press('выделено', 'KeyV', ctrl), 1);
  assert.strictEqual(press('выделено', 'KeyC', {}), 1);
  // Фокус уже в поле: копирует само поле.
  assert.strictEqual(press('выделено', 'KeyC', ctrl, true), 0);
});

test('выделенное в самом поле клик по варианту не глушит', () => {
  // Chrome при фокусе в textarea отдаёт её выделение через window.getSelection().
  const { ctx } = typing();
  let selected = '';
  ctx.window.getSelection = () => selected;
  ctx.answersBox.focus = () => { selected = 'eco'; };
  ctx.answersClick(click('ans-opt', { q: '1', letter: 'b' }));
  assert.strictEqual(ctx.answersState.picks.length, 1);
});

test('двойной клик и Ctrl+клик при открытом поле шлют выбор вместе с набранным, один раз', async () => {
  for (const send of [
    ctx => dbl(ctx, { q: '1', letter: 'b' }),
    ctx => ctx.answersClick({ ...click('ans-opt', { q: '1', letter: 'b' }), ctrlKey: true }),
  ]) {
    const { ctx, sent } = typing();
    send(ctx);
    assert.strictEqual(sent.length, 1);
    assert.deepStrictEqual(sent[0].picks, [{ n: 1, letter: 'b' }]);
    assert.strictEqual(sent[0].notes.split('second').length, 2, sent[0].notes);
    assert.ok(sent[0].notes.includes('why'));
    assert.strictEqual(ctx.answersDraft, null);
    await flush();
    assert.strictEqual(ctx.answersNotes.get('s1').length, 0);
  }
});

test('свой ответ и вариант того же вопроса уходят оба', () => {
  const { ctx, sent } = typing({ q: 1, quote: '' });
  ctx.answersClick(click('ans-opt', { q: '1', letter: 'b' }));
  assert.deepStrictEqual(sameDraft(ctx), ['s1', 'second']);
  ctx.answersKeydown(key('Enter', 'Enter'));
  ctx.answersClick(click('ans-send'));
  assert.deepStrictEqual(sent[0].picks, [{ n: 1, letter: 'b' }]);
  assert.ok(sent[0].notes.includes('second'));
});

test('поле уточнения: вариант выбирается, но клик не отправляет', () => {
  const { ctx, sent } = typing({ q: 1, quote: '', clarify: true });
  ctx.answersClick({ ...click('ans-opt', { q: '1', letter: 'b' }), ctrlKey: true });
  assert.strictEqual(ctx.answersState.picks[0].letter, 'b');
  dbl(ctx, { q: '1', letter: 'b' });
  assert.deepStrictEqual([sent, sameDraft(ctx)], [[], ['s1', 'second']]);
  assert.strictEqual(ctx.answersDraft.clarify, true);
});

test('поле комментария к выделенному в вопросе встаёт под блоком вопроса, а не на вариантах', () => {
  const ctx = {
    answersPanel: { scrollTop: 10, getBoundingClientRect: () => ({ top: 0 }) },
    answersBox: { style: {} },
  };
  vm.createContext(ctx);
  vm.runInContext(sourceOf('placeBox'), ctx, { filename: 'sessions.html' });
  const at = bottom => ({ getBoundingClientRect: () => ({ bottom }) });
  const block = at(200);
  const inQuestion = { parentElement: { closest: sel => (sel === '.ans-q' ? block : null) } };
  const inMessage = { parentElement: { closest: () => null } };
  const top = anchor => { ctx.placeBox(anchor); return ctx.answersBox.style.top; };
  const range = (startContainer, endContainer, endOffset) => ({ ...at(50), startContainer, endContainer, endOffset });
  assert.strictEqual(top(range(inQuestion, inQuestion, 3)), '214px');
  assert.strictEqual(top(range(inMessage, inMessage, 3)), '64px');
  // Тройной клик кончается в начале следующего блока (элемент, offset 0).
  const next = { closest: () => at(400) };
  assert.strictEqual(top(range(inQuestion, next, 0)), '214px');
  // Узел (свой ответ, ✎) — как был.
  assert.strictEqual(top(at(70)), '84px');
});

test('Esc отменяет черновик, уход с кадра — сохраняет набранное', () => {
  const { ctx } = notePage({});
  ctx.answersDraft = { key: 's1', quote: 'x', at: 0 };
  ctx.answersBox.value = 'drop me';
  ctx.answersKeydown(key('Escape', 'Escape'));
  assert.strictEqual(ctx.answersNotes.get('s1').length, 1);
  ctx.answersDraft = { key: 's1', quote: 'x', at: 0 };
  ctx.answersBox.value = 'keep me';
  ctx.closeDraft(true);
  assert.strictEqual(ctx.answersNotes.get('s1')[1].comment, 'keep me');
});

test('в диалоге клавиша комментария не перехватывается', () => {
  const { ctx } = notePage({});
  ctx.answersState = PickerAnswers.initialState(DIALOG);
  const e = key('KeyQ', 'q', { altKey: true });
  assert.strictEqual(ctx.answersKeydown(e), false);
  assert.strictEqual(e.prevented, false);
  assert.strictEqual(ctx.annotated, 0);
});

// ── Кликабельные ссылки ─────────────────────────────────────────────────────

test('клик по .md-link с data-url зовёт open_url и не меняет выборы', () => {
  const { ctx, sent, invoked } = page(CHOICES);
  ctx.answersClick(click('ans-opt', { q: '1', letter: 'b' }));
  ctx.answersClick(click('md-link', { url: 'https://example.com/p?a=1&b=2' }));
  assert.deepStrictEqual(invoked, [['open_url', { url: 'https://example.com/p?a=1&b=2' }]]);
  assert.strictEqual(ctx.answersState.picks[0].letter, 'b');
  assert.deepStrictEqual(sent, []);
});

test('клик по .md-link без data-url, двойной клик, выделение и открытый черновик ссылку не открывают', () => {
  const noUrl = page(CHOICES);
  noUrl.ctx.answersClick(click('md-link', {}));
  assert.deepStrictEqual(noUrl.invoked, []);

  const dblClick = page(CHOICES);
  dblClick.ctx.answersClick(click('md-link', { url: 'https://example.com' }, 2));
  assert.deepStrictEqual(dblClick.invoked, []);

  const dragged = page(CHOICES, 'выделение');
  dragged.ctx.answersClick(click('md-link', { url: 'https://example.com' }));
  assert.deepStrictEqual(dragged.invoked, []);

  const drafting = page(CHOICES);
  drafting.ctx.answersDraft = { key: 's1', quote: 'x', at: 0 };
  drafting.ctx.answersClick(click('md-link', { url: 'https://example.com' }));
  assert.deepStrictEqual(drafting.invoked, []);
});

test('отказ open_url уходит в showNotice', async () => {
  const { ctx, notices } = page(CHOICES, '', async () => { throw new Error('boom'); });
  ctx.answersClick(click('md-link', { url: 'https://example.com' }));
  await flush();
  assert.deepStrictEqual(notices, ['Error: boom']);
});

test('CSS помечает кликабельную .md-link[data-url] цветом --link и курсором pointer', () => {
  const m = SESSIONS_HTML.match(/#answers \.ans-msg \.md-link\[data-url\]\s*\{([^}]*)\}/);
  assert.ok(m, 'правило #answers .ans-msg .md-link[data-url] не найдено');
  assert.match(m[1], /color:\s*var\(--link\)/);
  assert.match(m[1], /cursor:\s*pointer/);
});

// ── Пути в тексте хода ──────────────────────────────────────────────────────

/** Клик по ссылке-пути; буква диска без разделителя — шаблон стража его не видит. */
const onPath = (extra = {}, detail = 1) => ({ ...click('md-link', { path: 'x:/a.md' }, detail), ...extra });

test('клик по пути зовёт просмотрщик, Shift+клик — Obsidian, выборы целы', () => {
  const { ctx, sent, invoked } = page(CHOICES);
  ctx.answersClick(click('ans-opt', { q: '1', letter: 'b' }));
  ctx.answersClick(onPath());
  ctx.answersClick(onPath({ shiftKey: true }));
  assert.deepStrictEqual(invoked, [
    ['open_local_path', { path: 'x:/a.md', app: 'preview' }],
    ['open_local_path', { path: 'x:/a.md', app: 'obsidian' }],
  ]);
  assert.strictEqual(ctx.answersState.picks[0].letter, 'b');
  assert.deepStrictEqual(sent, []);
});

test('путь: двойной клик, выделение и открытый черновик не открывают ничего', () => {
  const dbl = page(CHOICES);
  dbl.ctx.answersClick(onPath({}, 2));
  const dragged = page(CHOICES, 'выделение');
  dragged.ctx.answersClick(onPath());
  const drafting = page(CHOICES);
  drafting.ctx.answersDraft = { key: 's1', quote: 'x', at: 0 };
  drafting.ctx.answersClick(onPath());
  assert.deepStrictEqual([dbl, dragged, drafting].flatMap(p => p.invoked), []);
});

test('Shift+клик по пути открывает и при выделенном раньше тексте', () => {
  // mousedown с Shift погашен, так что это выделение не протянуто этим кликом.
  const { ctx, invoked } = page(CHOICES, 'выделено раньше');
  ctx.answersClick(onPath({ shiftKey: true }));
  assert.deepStrictEqual(invoked, [['open_local_path', { path: 'x:/a.md', app: 'obsidian' }]]);
});

test('отказ open_local_path уходит в showNotice', async () => {
  const { ctx, notices } = page(CHOICES, '', async () => { throw 'not found: x:/a.md'; });
  ctx.answersClick(onPath());
  await flush();
  assert.deepStrictEqual(notices, ['not found: x:/a.md']);
});

/** Клик по ссылке на заметку вольта. */
const onNote = (extra = {}) => ({ ...click('md-link', { note: 'a', vault: 'home' }), ...extra });
const NOTE_CALL = ['open_note', { vault: 'home', note: 'a' }];

test('клик и Shift+клик по ссылке Obsidian открывают заметку', () => {
  const { ctx, invoked } = page(CHOICES);
  ctx.answersClick(onNote());
  ctx.answersClick(onNote({ shiftKey: true }));
  assert.deepStrictEqual(invoked, [NOTE_CALL, NOTE_CALL]);
});

test('заметка при выделенном тексте: простой клик не открывает, Shift+клик открывает', () => {
  const { ctx, invoked } = page(CHOICES, 'выделено раньше');
  ctx.answersClick(onNote());
  assert.deepStrictEqual(invoked, []);
  ctx.answersClick(onNote({ shiftKey: true }));
  assert.deepStrictEqual(invoked, [NOTE_CALL]);
});

test('отказ open_note уходит в showNotice', async () => {
  const { ctx, notices } = page(CHOICES, '', async () => { throw 'not an Obsidian vault: home'; });
  ctx.answersClick(onNote());
  await flush();
  assert.deepStrictEqual(notices, ['not an Obsidian vault: home']);
});

test('mousedown с Shift по пути не тянет выделение, без Shift и мимо пути — не трогается', () => {
  const { ctx } = page(CHOICES);
  let prevented = 0;
  const down = (shiftKey, sel) => ctx.answersMouseDown({
    detail: 1, shiftKey, preventDefault: () => prevented++, target: { closest: s => (s.split(', ').includes(sel) ? {} : null) },
  });
  down(false, '.md-link[data-path]');
  down(true, '.md-link');
  assert.strictEqual(prevented, 0);
  down(true, '.md-link[data-path]');
  down(true, '.md-link[data-note]');
  assert.strictEqual(prevented, 2);
});

test('renderAnswers переводит путь по строке кадра и pathMap', () => {
  let html = '';
  const ctx = {
    window: { PickerAnswers, Vendors: require('../frontend-src/vendors.js'), PathMap: require('../frontend-src/path-map.js') },
    answersState: PickerAnswers.initialState({ ...CHOICES, message: 'см. `docs/a.md` у @co-x' }),
    obsidianVaults: [],
    answersSessionOf: name => (name === 'co-x' ? 's2' : null),
    answersHtml: '',
    answersRoot: { style: {}, prepend() {}, querySelector: () => null },
    answersPanel: { style: {}, querySelector: () => null },
    syncAgain: () => {},
    answersBody: { set innerHTML(v) { html = v; }, querySelector: () => null },
    answersHeadHtml: () => '',
    taskTitleHtml: require('../frontend-src/session-glyph.js').taskTitleHtml,
    answersRow: id => (id === 's1' ? { cwd: '/home/user/x', source: 'host' } : undefined),
    notesNow: () => [],
    placeQuoted: () => {}, paintNotes: () => {},
    CONFIG: { pathMap: { remote: '/home/user', local: '/Volumes/r' } },
    list: { style: {} },
    message: { style: {} },
    notice: '',
    ansStatus: { textContent: '', hidden: true }, selectionSync: { sync: () => {} },
    answersAsks: new Map(), answersAllowed: new Map(),
    clarifyRefusal: () => '',
    syncReplyBox: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(['notesShown', 'renderAnswers', 'hasLog'].map(sourceOf).join('\n') + NO_SUGGEST, ctx, { filename: 'sessions.html' });
  ctx.renderAnswers();
  assert.ok(html.includes('data-path="/Volumes/r/x/docs/a.md"'), html);
  assert.ok(html.includes('data-session="s2"'), html);
});

test('renderAnswers: вольт ссылок — по каталогу строки кадра', () => {
  let html = '';
  const ctx = {
    window: { PickerAnswers, PathMap: require('../frontend-src/path-map.js'), Vendors: require('../frontend-src/vendors.js') },
    obsidianVaults: ['obsidian/home'],
    answersState: PickerAnswers.initialState({ ...CHOICES, message: 'см. [[a]]' }),
    answersSessionOf: () => null,
    answersHtml: '',
    answersRoot: { style: {}, prepend() {}, querySelector: () => null },
    answersPanel: { style: {}, querySelector: () => null },
    syncAgain: () => {},
    answersBody: { set innerHTML(v) { html = v; }, querySelector: () => null },
    answersHeadHtml: () => '',
    taskTitleHtml: require('../frontend-src/session-glyph.js').taskTitleHtml,
    answersRow: () => ({ cwd: '/home/user/obsidian/home', source: 'host' }),
    notesNow: () => [],
    placeQuoted: () => {}, paintNotes: () => {},
    CONFIG: {},
    list: { style: {} },
    message: { style: {} },
    notice: '',
    ansStatus: { textContent: '', hidden: true }, selectionSync: { sync: () => {} },
    answersAsks: new Map(), answersAllowed: new Map(),
    clarifyRefusal: () => '',
    syncReplyBox: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(['notesShown', 'renderAnswers', 'hasLog'].map(sourceOf).join('\n') + NO_SUGGEST, ctx, { filename: 'sessions.html' });
  ctx.renderAnswers();
  assert.ok(html.includes('data-note="a" data-vault="home"'), html);
});

test('CSS: ссылка Obsidian выглядит так же, как путь', () => {
  for (const tail of ['', ':hover']) {
    const re = new RegExp(`#answers \\.ans-msg \\.md-link\\[data-note\\]${tail},\\s*#answers \\.ans-msg \\.md-link\\[data-path\\]${tail},`);
    assert.match(SESSIONS_HTML, re);
  }
});

test('CSS: путь выглядит так же, как веб-ссылка', () => {
  for (const tail of ['', ':hover']) {
    const re = new RegExp(`#answers \\.ans-msg \\.md-link\\[data-path\\]${tail},\\s*#answers \\.ans-msg \\.md-link\\[data-url\\]${tail}\\s*\\{`);
    assert.match(SESSIONS_HTML, re);
  }
});

// ── Имя открытой сессии в тексте хода ───────────────────────────────────────

const onSession = (detail = 1) => click('md-link', { session: 's2' }, detail);

/** Страница с заглушками фокуса: `rows` — живые строки, чьё окно поднимается отсюда. */
function sessionPage(rows, selection = '') {
  const p = page(CHOICES, selection);
  const focused = [];
  Object.assign(p.ctx, {
    askLiveRows: () => rows,
    rowCanFocus: () => true,
    focusSession: (...args) => focused.push(args),
    openSession: () => assert.fail('клик по имени сессии не открывает'),
  });
  return { ...p, focused };
}

test('клик по имени сессии поднимает её окно, выборы целы', () => {
  const row = { id: 's2', title: 'co-x' };
  const { ctx, focused, invoked, sent } = sessionPage([row]);
  ctx.answersClick(click('ans-opt', { q: '1', letter: 'b' }));
  ctx.answersClick(onSession());
  assert.deepStrictEqual(focused, [[row, true]]);
  assert.strictEqual(ctx.answersState.picks[0].letter, 'b');
  assert.deepStrictEqual([invoked, sent], [[], []]);
});

test('имя сессии: строки уже нет — окно ищется по id', () => {
  const { ctx, focused } = sessionPage([]);
  ctx.answersClick(onSession());
  assert.deepStrictEqual(JSON.parse(JSON.stringify(focused)), [[{ id: 's2' }, true]]);
});

test('имя сессии: двойной клик, выделение и открытый черновик не поднимают ничего', () => {
  const dbl = sessionPage([]);
  dbl.ctx.answersClick(onSession(2));
  const dragged = sessionPage([], 'выделение');
  dragged.ctx.answersClick(onSession());
  const drafting = sessionPage([]);
  drafting.ctx.answersDraft = { key: 's1', quote: 'x', at: 0 };
  drafting.ctx.answersClick(onSession());
  assert.deepStrictEqual([dbl, dragged, drafting].flatMap(p => p.focused), []);
});

/** Клик по узлу внутри других, как в DOM: `closest` берёт ближайшего подходящего предка. */
function nested(detail, ...nodes) {
  const chain = nodes.map(([cls, dataset = {}]) => ({ cls, dataset, classList: { contains: c => c === cls } }));
  return { detail, target: { closest: sel => chain.find(el => sel.split(', ').includes(`.${el.cls}`)) || null } };
}

const inOption = (dataset, detail = 1) => nested(detail, ['md-link', { session: 's2' }], ['ans-opt', dataset], ['ans-q', { q: '1' }]);

test('клик по имени в варианте поднимает окно и вариант не выбирает', () => {
  const { ctx, focused, sent } = sessionPage([]);
  ctx.answersClick(click('ans-opt', { q: '1', letter: 'b' }));
  const { picks, current } = ctx.answersState;
  ctx.answersClick(inOption({ q: '1', letter: 'a' }));
  assert.strictEqual(focused.length, 1);
  assert.strictEqual(focused[0][1], true);
  assert.deepStrictEqual([ctx.answersState.picks, ctx.answersState.current, sent], [picks, current, []]);
});

test('клик по имени в пункте диалога ответ не отправляет', () => {
  const p = page(DIALOG);
  const focused = [];
  Object.assign(p.ctx, { askLiveRows: () => [], rowCanFocus: () => true, focusSession: (...args) => focused.push(args) });
  p.ctx.answersClick(inOption({ option: '2' }));
  assert.strictEqual(focused.length, 1);
  assert.deepStrictEqual(p.sent, []);
});

test('клик по варианту и сразу второй по имени в нём ответ не отправляет', () => {
  const { ctx, focused, sent } = sessionPage([]);
  ctx.answersClick(click('ans-opt', { q: '1', letter: 'b' }, 1));
  ctx.answersClick(inOption({ q: '1', letter: 'b' }, 2));
  assert.deepStrictEqual([focused, sent], [[], []]);
});

test('клик по имени внутри вопроса поднимает окно и не трогает текущий вопрос', () => {
  const two = { ...CHOICES, questions: [...CHOICES.questions, { n: 2, text: '@co-x', options: [] }] };
  const { ctx, focused } = sessionPage([]);
  ctx.answersState = PickerAnswers.initialState(two);
  ctx.answersClick(nested(1, ['md-link', { session: 's2' }], ['ans-q', { q: '2' }]));
  assert.strictEqual(focused.length, 1);
  assert.strictEqual(ctx.answersState.current, 1);
});

test('answersSessionOf: только одна сессия с поднимаемым окном', () => {
  const rows = [
    { id: 'a', title: 'co-x', win: true },
    { id: 'b', title: 'twin', win: true },
    { id: 'c', title: 'twin', win: true },
    { id: 'd', title: 'hidden' },
    { id: 'e', title: 'two-cards', win: true },
    { id: 'e', title: 'two-cards', win: true },
  ];
  const ctx = { askLiveRows: () => rows, rowCanFocus: r => !!r.win };
  vm.createContext(ctx);
  vm.runInContext(sourceOf('answersSessionOf'), ctx, { filename: 'sessions.html' });
  assert.deepStrictEqual(['co-x', 'twin', 'hidden', 'nobody', 'two-cards'].map(n => ctx.answersSessionOf(n)),
    ['a', null, null, null, 'e']);
});

/** `focusSession` с позицией pin; `log` — команды и notice по порядку. */
function focusPage(pin, refuse) {
  const log = [];
  const ctx = {
    ROLE: 'answers',
    pin,
    invoke: async (cmd, args) => {
      log.push(args?.mode ? `${cmd}:${args.mode}` : cmd);
      if (cmd === 'focus_window' && refuse) throw 'no window';
    },
    focusHttp: () => '',
    markSeen: async () => {},
    showNotice: text => log.push(`notice:${text}`),
    inBackground: () => false,
  };
  vm.createContext(ctx);
  ctx.listStays = () => false;
  vm.runInContext(['openFailed', 'makeWay', 'focusSession'].map(sourceOf).join('\n'), ctx, { filename: 'sessions.html' });
  return { ctx, log };
}

async function focusLog(pin, raiseOnly, refuse, keepShown) {
  const { ctx, log } = focusPage(pin, refuse);
  await ctx.focusSession({ id: 's2' }, raiseOnly, keepShown);
  return log;
}

test('клик по имени Answer не гасит: pin once до просьбы о подъёме', async () => {
  assert.deepStrictEqual(await focusLog('off', true), ['set_pin:once', 'focus_window']);
});

test('клик по имени включённый pin не трогает', async () => {
  for (const pin of ['once', 'always']) {
    assert.deepStrictEqual(await focusLog(pin, true), ['focus_window']);
    assert.deepStrictEqual(await focusLog(pin, true, true), ['focus_window', 'notice:no window']);
  }
});

test('отказ поднять названную сессию: Answer на месте, свой pin снят', async () => {
  assert.deepStrictEqual(await focusLog('off', true, true),
    ['set_pin:once', 'focus_window', 'set_pin:off', 'notice:no window']);
});

test('`e` Answer не гасит, отказ снимает свой pin и окно заново не открывает', async () => {
  assert.deepStrictEqual(await focusLog('off', false, false, true), ['set_pin:once', 'focus_window']);
  assert.deepStrictEqual(await focusLog('off', false, true, true),
    ['set_pin:once', 'focus_window', 'set_pin:off', 'notice:no window']);
});

test('raiseOnly шлёт только клик по имени: `e` и прочие просят как прежде', async () => {
  const bodies = [];
  const ctx = {
    invoke: async (cmd, args) => { if (cmd === 'focus_window') bodies.push(JSON.parse(JSON.stringify(args))); },
    focusHttp: () => 'h',
    answersRow: () => undefined,
    answersState: null,
    answersReopening: new Set(),
    markSeen: async () => {},
    inBackground: () => false,
    pin: 'off',
  };
  vm.createContext(ctx);
  ctx.listStays = () => false;
  vm.runInContext(['openFailed', 'makeWay', 'focusSession', 'openFromAnswers'].map(sourceOf).join('\n'), ctx, { filename: 'sessions.html' });
  await ctx.focusSession({ id: 's2' }, true);
  await ctx.focusSession({ id: 's2' });
  ctx.openFromAnswers('s3');
  await flush();
  assert.deepStrictEqual(bodies, [
    { id: 's2', http: 'h', raiseOnly: true },
    { id: 's2', http: 'h' },
    { id: 's3', http: 'h' },
  ]);
});

test('CSS: имя сессии выглядит так же, как веб-ссылка', () => {
  // Вопросы и варианты лежат вне `.ans-msg`: им нужны те же правила. Цвет стоит на
  // самой ссылке, поэтому выбранный вариант (`.picked`) его не перебивает.
  for (const area of ['qtext', 'opt']) {
    assert.match(SESSIONS_HTML, new RegExp(`#answers \\.ans-${area} \\.md-link[,\\s][^{}]*\\{[^}]*text-decoration: underline`));
    for (const tail of ['\\[data-session\\]', '\\[data-session\\]:hover']) {
      assert.match(SESSIONS_HTML, new RegExp(`#answers \\.ans-${area} \\.md-link${tail}[,\\s]`));
    }
  }
  for (const tail of ['', ':hover']) {
    const re = new RegExp(`#answers \\.ans-msg \\.md-link\\[data-session\\]${tail}[,\\s][^{}]*\\{[^}]*(${tail ? 'text-decoration-thickness' : 'cursor: pointer'})`);
    assert.match(SESSIONS_HTML, re);
  }
});

// ── Свой ответ на вопрос ────────────────────────────────────────────────────

const OWN = {
  ...NOTED,
  questions: [121, 122, 123].map(n => ({ n, text: `вопрос ${n}`, options: [{ letter: 'a', text: 'x' }] })),
};

/**
 * `notePage` с настоящими функциями поля. `sel.text` — выделенное; якорь поля —
 * узел вопроса, по которому видно, у какого его открыли.
 */
function ownPage(frame = OWN) {
  const { ctx, sent } = notePage({});
  const sel = { text: '' };
  const node = { data: 'вопрос 121' };
  ctx.answersState = PickerAnswers.initialState(frame);
  ctx.answersNotes = new Map();
  ctx.anchors = [];
  ctx.window.getSelection = () => ({
    toString: () => sel.text,
    removeAllRanges: () => { sel.text = ''; },
    getRangeAt: () => ({ getBoundingClientRect: () => ({ bottom: 10 }), intersectsNode: () => true, startContainer: node, startOffset: 0, endContainer: node, endOffset: 6 }),
  });
  ctx.answersTextNodes = () => [node];
  Object.assign(ctx.answersBox, { style: {}, scrollIntoView: () => {} });
  ctx.answersPanel = { scrollTop: 0, getBoundingClientRect: () => ({ top: 0 }), querySelector: () => null };
  ctx.shownQuestions = () => ({
    querySelector: css => {
      ctx.anchors.push(css);
      return { getBoundingClientRect: () => ({ bottom: 10 }), scrollIntoView: () => {} };
    },
  });
  ctx.paintNotes = () => {};
  vm.runInContext(['openDraft', 'placeBox', 'openOwn', 'editNote', 'selectedQuote', 'annotateSelection'].map(sourceOf).join('\n'), ctx, { filename: 'sessions.html' });
  const altQ = () => ctx.answersKeydown(key('KeyQ', 'q', { altKey: true }));
  const write = (text, how = 'Enter') => {
    ctx.answersBox.value = text;
    ctx.answersKeydown(key(how, how));
  };
  const line = () => {
    const html = PickerAnswers.render(ctx.answersState, 0, { notes: ctx.notesNow(), noteKey: 'Alt+Q' });
    return /answer: ([^<]*?) </.exec(html)[1];
  };
  return { ctx, sent, sel, altQ, write, line };
}

test('Alt+Q без выделения — свой ответ на текущий вопрос, Enter сохраняет и идёт дальше', () => {
  const { ctx, sent, altQ, write, line } = ownPage();
  ctx.answersKeydown(key('ArrowDown', 'ArrowDown'));
  altQ();
  const { qk, ...draft } = ctx.answersDraft;
  assert.deepStrictEqual(draft, { key: 's1', quote: '', at: 0, q: 122, qv: 'v1', qt: 'вопрос 122' });
  assert.ok(qk);
  assert.strictEqual(ctx.answersBox.hidden, false);
  assert.strictEqual(ctx.answersBox.ariaLabel, 'Own answer to 122');
  assert.strictEqual(ctx.answersBox.placeholder, 'Own answer to 122 - Enter saves, Shift+Enter new line, Esc cancels');
  assert.ok(ctx.anchors.includes('.ans-q[data-q="122"]'), 'поле под блоком своего вопроса');
  write('  свой  ');
  assert.strictEqual(ctx.answersDraft, null);
  assert.deepStrictEqual(sent, [], 'Enter в поле ответ не отправляет');
  assert.strictEqual(line(), '121_ 122+ 123_');
  assert.strictEqual(ctx.answersState.current, 123);
  ctx.answersKeydown(key('Enter', 'Enter'));
  assert.deepStrictEqual(sent, [{ id: 's1', version: 'v1', picks: [], notes: '122 - свой' }]);
});

test('повторный Alt+Q правит тот же свой ответ, сохранённый пустым — удаляет его', () => {
  const { ctx, altQ, write, line } = ownPage();
  altQ();
  write('первый');
  ctx.answersKeydown(key('ArrowUp', 'ArrowUp'));
  altQ();
  assert.strictEqual(ctx.answersBox.value, 'первый');
  write('второй');
  assert.deepStrictEqual(Array.from(ctx.notesNow(), n => [n.q, n.comment]), [[121, 'второй']]);
  ctx.answersKeydown(key('ArrowUp', 'ArrowUp'));
  altQ();
  write('  ');
  assert.strictEqual(ctx.notesNow().length, 0);
  assert.strictEqual(line(), '121_ 122_ 123_');
  assert.strictEqual(ctx.answersState.current, 121, 'удаление вопрос не уводит');
});

test('Esc в поле своего ответа текущий вопрос не двигает', () => {
  const { ctx, altQ, write } = ownPage();
  altQ();
  write('брошено', 'Escape');
  assert.strictEqual(ctx.notesNow().length, 0);
  assert.strictEqual(ctx.answersState.current, 121);
});

test('Alt+Q с выделением — прежний комментарий к цитате', () => {
  const { ctx, sel, altQ, write } = ownPage();
  sel.text = 'вопрос';
  altQ();
  assert.strictEqual(ctx.answersDraft.quote, 'вопрос');
  assert.strictEqual(ctx.answersDraft.q, undefined);
  write('почему');
  assert.deepStrictEqual(Array.from(ctx.notesNow(), n => ({ ...n })), [{ quote: 'вопрос', comment: 'почему', at: 0 }]);
  assert.strictEqual(ctx.answersState.current, 121, 'комментарий вопрос не двигает');
});

test('Alt+Q с выделением вне вопросов молчит, «только чтение» и review без выделения — тоже', () => {
  const outside = ownPage();
  outside.sel.text = 'шапка панели';
  outside.altQ();
  assert.strictEqual(outside.ctx.answersDraft, null);
  for (const frame of [{ ...OWN, readOnly: true }, { kind: 'review', id: 's1', version: 'r', notesOk: true, waiting: [] }]) {
    const { ctx, altQ } = ownPage(frame);
    altQ();
    assert.strictEqual(ctx.answersDraft, null, frame.kind);
    assert.strictEqual(ctx.answersState.hint, '', frame.kind);
  }
});

test('Alt+Q без notesOk и без выделения — подсказка обновить менеджер', () => {
  const { ctx, altQ } = ownPage({ ...OWN, notesOk: false });
  altQ();
  assert.strictEqual(ctx.answersDraft, null);
  assert.strictEqual(ctx.answersState.hint, 'update windows11-manager');
});

test('пока кадр отправляется, поле своего ответа не открывается', () => {
  const { ctx, altQ } = ownPage();
  ctx.answersBusy = { id: 's1', version: 'v1' };
  altQ();
  ctx.answersClick(click('ans-own', { q: '122' }));
  assert.strictEqual(ctx.answersDraft, null);
  assert.strictEqual(ctx.answersState.current, 121);
});

test('клик по ✎ открывает свой ответ своего вопроса и делает его текущим', () => {
  const { ctx, sel } = ownPage();
  // Выделенное где-то ещё не помеха: строка своего ответа сама не выделяется.
  sel.text = 'вопрос';
  ctx.answersClick(click('ans-own', { q: '123' }));
  assert.strictEqual(ctx.answersDraft.q, 123);
  assert.strictEqual(ctx.answersState.current, 123);
});

test('✎ в строке своего ответа сохраняет номер вопроса', () => {
  const { ctx, altQ, write } = ownPage();
  altQ();
  write('первый');
  const edit = click('ans-edit', { note: '0' });
  edit.target.closest('.ans-edit').getBoundingClientRect = () => ({ bottom: 10 });
  ctx.answersClick(edit);
  assert.strictEqual(ctx.answersBox.value, 'первый');
  assert.strictEqual(ctx.answersBox.ariaLabel, 'Own answer to 121');
  write('правка');
  assert.deepStrictEqual(Array.from(ctx.notesNow(), n => [n.q, n.comment]), [[121, 'правка']]);
});

test('CSS: кнопка ✎ видна у текущего вопроса, под мышью и в фокусе, место держит всегда', () => {
  assert.match(SESSIONS_HTML, /#answers button\.ans-own \{[^}]*opacity: 0;/);
  assert.match(SESSIONS_HTML, /#answers \.ans-q\.current button\.ans-own, #answers \.ans-q:hover button\.ans-own, #answers button\.ans-own:focus-visible \{ opacity: 1; \}/);
  assert.ok(!/button\.ans-(own|ask)::before/.test(SESSIONS_HTML), 'значки — SVG в разметке');
});


test('вопрос под номером сменился: Alt+Q пишет новый ответ, прежний правится как комментарий', () => {
  const { ctx, altQ, write, line } = ownPage();
  altQ();
  write('прежний');
  ctx.answersState = PickerAnswers.initialState({ ...OWN, version: 'v2', questions: OWN.questions.map(q => ({ ...q, text: `новый ${q.n}` })) });
  assert.strictEqual(line(), '121_ 122_ 123_ + 1 comment');
  altQ();
  assert.strictEqual(ctx.answersBox.value, '', 'чужой ответ в поле не подставляется');
  write('свежий');
  assert.strictEqual(line(), '121+ 122_ 123_ + 1 comment');
  const edit = click('ans-edit', { note: '0' });
  edit.target.closest('.ans-edit').getBoundingClientRect = () => ({ bottom: 10 });
  ctx.answersClick(edit);
  assert.strictEqual(ctx.answersBox.ariaLabel, 'Comment on the selected text');
  write('правка');
  assert.deepStrictEqual(Array.from(ctx.notesNow(), n => [n.quote, n.q, n.comment]),
    [['вопрос 121', undefined, 'правка'], ['', 121, 'свежий']]);
});

test('Shift+клик по варианту помечает без отправки, выделенное на странице не мешает', () => {
  const { ctx, sent } = page(CHOICES, 'выделенное раньше');
  const e = { ...click('ans-opt', { q: '1', letter: 'b' }), shiftKey: true };
  ctx.answersClick(e);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(ctx.answersState.picks)), [{ n: 1, letter: 'b', auto: true }]);
  assert.deepStrictEqual(sent, []);
});

test('Shift+mousedown по варианту не тянет выделение', () => {
  const { ctx } = page(CHOICES);
  let prevented = 0;
  const down = shiftKey => ctx.answersMouseDown({ shiftKey, detail: 1, preventDefault: () => { prevented++; }, target: { closest: sel => (sel.split(', ').includes('.ans-opt[data-letter]') ? {} : null) } });
  down(false);
  assert.strictEqual(prevented, 0);
  down(true);
  assert.strictEqual(prevented, 1);
});

test('клики шапки вызывают те же сочетания, что и клавиатура', () => {
  const { ctx } = page(CHOICES);
  vm.runInContext(sourceOf('pressAnswersKey'), ctx);
  const keys = [];
  ctx.answersKeydown = e => keys.push([e.code, !!e.ctrlKey, !!e.shiftKey]);
  for (const nav of ['older', 'newer', 'prev', 'next', 'refresh']) ctx.answersClick(click('ans-nav', { nav }));
  assert.deepEqual(keys, [['ArrowUp', true, false], ['ArrowDown', true, false],
    ['Tab', false, true], ['Tab', false, false], ['KeyR', true, false]]);
});

test('меню Answer берёт сессию кадра при открытии и выполнении, левый клик показывает список', () => {
  const { ctx, invoked } = page(CHOICES);
  const row = { id: CHOICES.id, label: 'current' };
  Object.assign(ctx, { rows: [{ id: 'other' }], active: 0, answersRow: id => id === row.id && row,
    actionsFor: () => [{ id: 'info' }], rowKey: r => r.id, menuActive: 0, menuSubmenu: null,
    renderMenu: data => Object.assign(ctx, { menuMainData: data, menuKey: data.key, menuActions: data.actions }),
    closeMenu: () => { ctx.menuMainData = null; }, runAction: r => assert.equal(r.id, row.id) });
  vm.runInContext(['openMenu', 'openAnswersMenu', 'runMenuAction'].map(sourceOf).join('\n'), ctx);
  ctx.openAnswersMenu();
  assert.equal(ctx.menuKey, row.id);
  ctx.runMenuAction();
  ctx.answersClick(click('ans-name'));
  assert.deepEqual(invoked[0], ['open_list', { id: row.id }]);
  assert.match(SESSIONS_HTML, /KeyK'[\s\S]{0,140}openAnswersMenu\(/);
  assert.match(SESSIONS_HTML, /answersRoot.addEventListener\('contextmenu'[\s\S]{0,200}ans-name[\s\S]{0,150}openAnswersMenu\(/);
});

test('кнопки шапки вызывают q и w, отмена подтверждения исключает закрытие', () => {
  const { ctx } = page(CHOICES);
  const keys = [];
  ctx.pressAnswersKey = k => keys.push(k);
  ctx.confirm = () => false;
  ctx.answersClick(click('ans-action', { key: 'q' }));
  ctx.answersClick(click('ans-action', { key: 'w' }));
  assert.deepEqual(keys, ['q']);
  ctx.confirm = () => true;
  ctx.answersClick(click('ans-action', { key: 'w' }));
  assert.deepEqual(keys, ['q', 'w']);
});

test('действие пользователя close в меню Answer не закрывает сессию', () => {
  const { ctx } = page(CHOICES);
  const row = { id: CHOICES.id };
  const action = { id: 'close' };
  const calls = [];
  Object.assign(ctx, { CONFIG: { actions: [action] }, menuActions: [action], menuActive: 0,
    menuKey: row.id, menuMainData: { ...row, answers: true }, menuSubmenu: null,
    closeMenu() {}, answersRow: () => row, runAction: (r, id) => calls.push([r, id]),
    confirm: () => assert.fail('пользовательское действие не закрывает сессию') });
  vm.runInContext(sourceOf('runMenuAction'), ctx);
  ctx.runMenuAction();
  assert.deepEqual(calls, [[row, 'close']]);
});

test('кнопки сессии при открытом ответе объясняют отказ до подтверждения', () => {
  const { ctx, notices } = page({ ...CHOICES, kind: 'review' });
  ctx.answersState.reply = { text: 'draft' };
  ctx.confirm = () => assert.fail('поле открыто');
  ctx.pressAnswersKey = () => assert.fail('поле открыто');
  for (const key of ['w', 'q']) ctx.answersClick(click('ans-action', { key }));
  assert.equal(notices.length, 2);
  assert.equal(ctx.answersState.reply.text, 'draft');
});

test('меню без строки использует кадр, глаз отмечает его и переходит дальше', () => {
  for (const extra of [{ closed: true }, { closed: true, closedUnread: true }, { state: 'review' }, { state: 'active' }]) {
    const frame = { kind: 'review', id: 'current', name: 'test', waiting: [{ id: 'current' }, { id: 'next' }], ...extra };
    const { ctx, notices } = page(frame);
    const calls = [];
    Object.assign(ctx, { rows: [{ id: 'other' }], active: 0, answersRow: () => undefined,
      CONFIG: { sshHost: 'remote', actions: [] }, rowKey: row => row.id, menuSubmenu: null,
      renderMenu: data => Object.assign(ctx, { menuMainData: data, menuKey: data.key, menuActions: data.actions }),
      closeMenu: () => { ctx.menuMainData = null; },
      pressAnswersKey: key => ctx.applyAnswers(PickerAnswers.onKey(ctx.answersState, key)),
      seenFromAnswers: id => calls.push(id), goToNeighbour: (f, id, dir) => calls.push(PickerAnswers.neighbour(f, id, dir)) });
    vm.runInContext(['openMenu', 'openAnswersMenu', 'runMenuAction'].map(sourceOf).join('\n'), ctx);
    ctx.openAnswersMenu();
    assert.equal(ctx.menuKey, frame.id);
    const ids = ctx.menuActions.map(a => a.id);
    assert.equal(ids.includes('close'), !frame.closed && frame.state !== 'active');
    assert.equal(ids.includes('show'), !frame.closed);
    assert.equal(ids.includes('snooze'), !frame.closed || !!frame.closedUnread);
    ctx.menuActive = ids.indexOf('seen');
    ctx.runMenuAction();
    assert.deepEqual(calls, ['current', 'next']);
    ctx.answersState.frame = {};
    ctx.openAnswersMenu();
    assert.match(notices.at(-1), /No session actions/);
  }
});
