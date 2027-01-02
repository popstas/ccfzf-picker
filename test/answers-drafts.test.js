// Черновики режима ответов, правка комментария и свой ответ по `r` (Стас
// 10.12). Чистые функции — напрямую, страница — функциями из sessions.html в
// vm, тем же приёмом, что в answers-page.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const NO_SUGGEST = require('./no-suggest');

const PickerAnswers = require('../frontend-src/picker-answers.js');
const UiState = require('../frontend-src/ui-state.js');
const ActionHotkey = require('../frontend-src/action-hotkey.js');
const AnswersLog = require('../frontend-src/answers-log.js');
const keysOf = require('./keys-of');
const { initialState, onKey, notesText, restoreDraft, setReply, render, loadingState } = PickerAnswers;

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

const abc = ['a', 'b', 'r'].map(letter => ({ letter, text: letter }));
const choices = (id = 's1', version = 'v1', over = {}) => ({
  version, id, name: id, state: 'question', kind: 'choices', notesOk: true,
  questions: [{ n: 1, text: 'Один?', options: abc }, { n: 2, text: 'Два?', options: abc }],
  waiting: [{ id: 's1' }, { id: 's2' }], ...over,
});
const review = (id = 's2', version = 'r1', over = {}) => ({
  version, id, name: id, state: 'idle', kind: 'review', text: 'Готово.', notesOk: true,
  waiting: [{ id: 's1' }, { id: 's2' }], ...over,
});
const plain = v => JSON.parse(JSON.stringify(v));

// ── чистые функции ──────────────────────────────────────────────────────────

test('выборы восстанавливаются только при той же версии кадра', () => {
  const draft = { version: 'v1', picks: [{ n: 1, letter: 'b' }], current: 2 };
  const same = restoreDraft(initialState(choices()), draft);
  assert.deepStrictEqual(same.picks, draft.picks);
  assert.strictEqual(same.current, 2);
  const other = restoreDraft(initialState(choices('s1', 'v2')), draft);
  assert.deepStrictEqual(other.picks, [], 'вопросы сменились — 1b ушёл бы на чужой');
  assert.strictEqual(other.current, 1);
});

test('черновик review виден в подсказке при любой версии, поле само не открывается', () => {
  const st = restoreDraft(initialState(review('s2', 'r9')), undefined, 'черновик');
  assert.strictEqual(st.reply, null);
  assert.ok(render(st).includes('Enter or r reply (draft)'), render(st));
  for (const k of ['Enter', 'r']) assert.deepStrictEqual(onKey(st, k).state.reply, { text: 'черновик' }, k);
  for (const none of [
    restoreDraft(initialState(review()), undefined, ''),
    restoreDraft(initialState(review('s2', 'r1', { notesOk: false })), undefined, 'черновик'),
    restoreDraft(initialState(choices()), undefined, 'черновик'),
  ]) assert.ok(!render(none).includes('(draft)'));
});

test('свой ответ идёт в notes первым и без « - », комментарии — по порядку', () => {
  const notes = [
    { quote: 'раз', comment: 'один' },
    { quote: '', comment: 'свой ответ' },
    { quote: 'два', comment: 'второй' },
  ];
  assert.strictEqual(notesText(notes), 'свой ответ\n\nраз - один\n\nдва - второй');
});

test('r в choices открывает свой ответ и вариантом не выбирается', () => {
  const out = onKey(initialState(choices()), 'r');
  assert.strictEqual(out.write, true);
  assert.deepStrictEqual(out.state.picks, []);
  assert.strictEqual(onKey(initialState(choices()), { key: 'r', shift: true }).write, undefined);
});

test('r без notesOk — подсказка, как у комментария', () => {
  for (const f of [choices('s1', 'v1', { notesOk: false }), review('s2', 'r1', { notesOk: false })]) {
    const out = onKey(initialState(f), 'r');
    assert.strictEqual(out.write, undefined);
    assert.strictEqual(out.state.reply, null);
    assert.strictEqual(out.state.hint, 'update windows11-manager');
  }
});

test('r в review — то же, что Enter; в dialog, none и Loading молчит; в открытом поле — ввод', () => {
  assert.deepStrictEqual(onKey(initialState(review()), 'r').state.reply, { text: '' });
  const dialog = { kind: 'dialog', id: 's1', version: 'd', dialog: { options: [{ n: 1, text: 'x' }] } };
  for (const st of [initialState(dialog), initialState({ kind: 'none', id: 's1' }), loadingState(choices(), 's2')]) {
    const out = onKey(st, 'r');
    assert.strictEqual(out.state, st);
    assert.strictEqual(out.write, undefined);
    assert.strictEqual(out.send, undefined);
  }
  assert.strictEqual(onKey(setReply(initialState(review()), 'о'), 'r').handled, false);
});

test('клик по варианту q, w, e, r выбирает его, а не делает действие клавиши', () => {
  const options = ['q', 'w', 'e', 'r'].map(letter => ({ letter, text: letter }));
  const st = initialState(choices('s1', 'v1', { questions: [{ n: 1, text: 'x', options }, { n: 2, text: 'y', options }] }));
  for (const { letter } of options) {
    const out = PickerAnswers.onClick(st, { q: 1, letter });
    assert.deepStrictEqual(out.state.picks, [{ n: 1, letter }], letter);
    for (const act of ['seen', 'end', 'go', 'write', 'send']) assert.strictEqual(out[act], undefined, `${letter}: ${act}`);
  }
});

test('у строки комментария кнопка правки перед крестиком, свой ответ — без цитаты', () => {
  const html = render(initialState(choices()), 0, { notes: [{ quote: '', comment: 'свой' }], noteKey: 'Alt+Q' });
  assert.ok(/<button type="button" class="ans-edit" data-note="0" title="Edit comment" aria-label="Edit comment">✎<\/button><button[^>]*class="ans-del"/.test(html), html);
  assert.ok(!html.includes('ans-quote'), html);
  assert.ok(html.includes('<div class="ans-anntext">свой</div>'), html);
  assert.ok(html.includes('+ 1 comment'), html);
});

test('подсказка r reply — в choices при notesOk и в review', () => {
  assert.ok(keysOf(render(initialState(choices()))).includes(' · r reply'));
  assert.ok(!render(initialState(choices('s1', 'v1', { notesOk: false }))).includes('r reply'));
  assert.ok(render(initialState(review())).includes('Enter or r reply'));
});

// ── страница ────────────────────────────────────────────────────────────────

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

function key(code, k, mods = {}) {
  const e = { code, key: k, prevented: false, ...mods };
  e.preventDefault = () => { e.prevented = true; };
  return e;
}

const flush = () => new Promise(resolve => setImmediate(resolve));
const rect = () => ({ top: 0, bottom: 10 });

/** Страница на кадре s1; `frames` — что «менеджер» отдаёт по id, `press` — на отправку. */
function page(frames = { s1: choices(), s2: review() }) {
  const sent = [];
  const timers = [];
  const box = () => ({ value: '', hidden: true, style: {}, focus: () => {}, scrollIntoView: () => {} });
  const ctx = {
    window: { PickerAnswers, ActionHotkey, UiState, AnswersLog, getSelection: () => ({ removeAllRanges: () => {}, toString: () => '' }) },
    document: { activeElement: null },
    CONFIG: { annotateKey: 'Alt+Q', answersAfterSend: 'stay' },
    answersState: initialState(frames.s1),
    answersByHotkey: false,
    answersSeq: 0,
    answersLog: null, answersBusy: false, answersReopening: new Set(), answersEnding: false,
    answersDone: new Set(), falseCallFailed: '',
    answersNotes: new Map(),
    answersPicks: new Map(),
    answersReplies: new Map(),
    answersCarry: new Set(),
    answersAsks: new Map(), answersAllowed: new Map(),
    answersDrafts: [],
    answersDirty: new Set(),
    answersSaveTimer: 0,
    setTimeout: fn => timers.push(fn),
    clearTimeout: n => { if (n) timers[n - 1] = null; },
    // То, что save_ui положил в ui.json, — после дороги через JSON.
    disk: {},
    ROLE: 'answers',
    sortMode: 'recent', uiToggles: {}, fullscreen: false, collapsed: {}, order: {}, hidden: {}, tree: false, cards: false,
    wideSplit: 'equal', answersZoom: 100, pin: 'off', askUi: {}, childRows: 'full', phonePrefs: {},
    answersDraft: null,
    answersLastOpt: null,
    replyShown: false,
    answersBox: box(),
    answersReply: box(),
    answersBody: { querySelector: () => ({ getBoundingClientRect: rect, scrollIntoView: () => {} }) },
    answersPanel: { querySelector: () => null, getBoundingClientRect: rect, scrollTop: 0 },
    shownQuestions: () => ({ querySelector: sel => (sel === '.ans-line' ? { getBoundingClientRect: rect, scrollIntoView: () => {} } : null) }),
    placeQuoted: () => {}, paintNotes: () => {},
    focusSearch: () => {},
    leaveAnswers: () => {},
    showNotice: () => {},
    shownModeAndQuery: () => ({ mode: 'answers' }),
    frames,
    press: { result: 'sent', frame: { kind: 'none', id: 's1', waiting: [] } },
    invoke: async (cmd, args) => {
      if (cmd === 'answers_frame') return ctx.frames[args.id];
      if (cmd === 'save_ui') { ctx.disk = { ...ctx.disk, ...plain(args.ui) }; return null; }
      if (cmd === 'answers_press') sent.push(plain(args.body));
      return ctx.press;
    },
  };
  vm.createContext(ctx);
  ctx.showLast = () => {};
  vm.runInContext(['notesNow', 'sendingThis', 'openDraft', 'placeBox', 'writeReply', 'editNote', 'closeDraft', 'finishDraft', 'draftKeydown',
    'guardFieldKeys', 'replyKeydown', 'dropNote', 'typeReply', 'withDrafts', 'answersPaged', 'loadAnswers', 'revealReply', 'sendAnswers',
    'applyAnswers', 'answersKeydown', 'answersClick', 'syncReplyBox', 'goToNeighbour', 'lastInQueue', 'refreshAnswers',
    'withOpenNote', 'carriedKeys', 'moveDraftText', 'notesShown', 'flushAnswersDrafts', 'keepDraft', 'keepDraftSoon', 'typeNote', 'restoreAnswersDrafts', 'saveUi'].map(sourceOf).join('\n')
    + '\nfunction render() { syncReplyBox(); }\nfunction annotateSelection() {}' + NO_SUGGEST, ctx, { filename: 'sessions.html' });
  const press = (code, k, mods) => ctx.answersKeydown(key(code, k, mods));
  const load = async id => { await ctx.loadAnswers(id); };
  const type = text => { ctx.answersReply.value = text; ctx.typeReply(); };
  const click = (cls, note) => {
    const el = { classList: { contains: c => c === cls }, dataset: { note: String(note) }, getBoundingClientRect: rect };
    ctx.answersClick({ detail: 1, target: { closest: s => (s.includes(`.${cls}`) ? el : null) } });
  };
  const notes = (id = 's1') => plain(ctx.answersNotes.get(id) || []).map(n => [n.quote, n.comment]);
  const write = text => { ctx.answersBox.value = text; ctx.typeNote(); };
  // Пауза в наборе: отложенная запись случилась.
  const pause = () => timers.splice(0).forEach(fn => fn && fn());
  return { ctx, sent, press, load, type, click, notes, write, pause };
}

test('выборы переживают уход на другую сессию и новый показ', async () => {
  const { ctx, press, load } = page();
  press('KeyB', 'b');
  await load('s2');
  await load('s1');
  assert.deepStrictEqual(plain(ctx.answersState.picks), [{ n: 1, letter: 'b' }]);
  assert.strictEqual(ctx.answersState.current, 2);
});

test('вопросы сменились — выборы не восстанавливаются', async () => {
  const { ctx, press, load } = page();
  press('KeyB', 'b');
  ctx.frames.s1 = choices('s1', 'v2');
  await load('s1');
  assert.deepStrictEqual(plain(ctx.answersState.picks), []);
});

test('sent и stale убирают черновик выборов', async () => {
  for (const reply of [
    { result: 'sent', frame: { kind: 'none', id: 's1', waiting: [] } },
    { error: 'stale', frame: choices('s1', 'v2') },
  ]) {
    const { ctx, press } = page();
    ctx.press = reply;
    press('KeyA', 'a');
    press('Enter', 'Enter');
    await flush();
    assert.strictEqual(ctx.answersPicks.has('s1'), false, JSON.stringify(reply));
  }
});

test('отказ и unclear выборы не трогают — ни на экране, ни в черновике', async () => {
  for (const result of ['refused', 'unclear']) {
    const { ctx, press } = page();
    ctx.press = { result, reason: 'окна нет' };
    press('KeyA', 'a');
    press('Enter', 'Enter');
    await flush();
    assert.deepStrictEqual(plain(ctx.answersState.picks), [{ n: 1, letter: 'a' }], result);
    assert.strictEqual(ctx.answersState.hint, 'the session has no window');
    assert.ok(ctx.answersPicks.has('s1'));
  }
});

test('черновик review: кадр без поля, Esc в кадре не стирает, Enter открывает с текстом', async () => {
  const { ctx, press, load, type } = page();
  await load('s2');
  press('Enter', 'Enter');
  type('черновик');
  await load('s1');
  await load('s2');
  assert.strictEqual(ctx.answersState.reply, null);
  assert.strictEqual(ctx.answersReply.hidden, true);
  press('Escape', 'Escape');
  assert.strictEqual(ctx.answersReplies.get('s2'), 'черновик');
  press('Enter', 'Enter');
  assert.strictEqual(ctx.answersReply.hidden, false);
  assert.strictEqual(ctx.answersReply.value, 'черновик');
});

test('Tab и Shift+Tab в поле ответа уходят к соседней и сохраняют черновик', async () => {
  for (const mods of [{}, { shiftKey: true }]) {
    const { ctx, press, load, type } = page();
    await load('s2');
    press('Enter', 'Enter');
    type('черновик');
    press('Tab', 'Tab', mods);
    await flush();
    assert.strictEqual(ctx.answersState.frame.id, 's1');
    assert.strictEqual(ctx.answersReply.hidden, true);
    await load('s2');
    press('KeyR', 'r');
    assert.strictEqual(ctx.answersReply.value, 'черновик');
  }
});

test('из открытого поля в другую review с черновиком — Enter открывает её текст, а не прежний', async () => {
  const { ctx, press, load, type } = page({ s1: choices(), s2: review(), s3: review('s3') });
  ctx.answersReplies.set('s3', 'третьей');
  await load('s2');
  press('Enter', 'Enter');
  type('второй');
  await load('s3');
  press('Enter', 'Enter');
  assert.strictEqual(ctx.answersReply.value, 'третьей');
});

test('Esc в открытом поле ответа убирает черновик', async () => {
  const { ctx, press, load, type } = page();
  await load('s2');
  press('KeyR', 'r');
  type('черновик');
  await load('s2');
  press('Enter', 'Enter');
  press('Escape', 'Escape');
  press('Enter', 'Enter');
  assert.strictEqual(ctx.answersReply.value, '', 'и на том же кадре он не воскресает');
  press('Escape', 'Escape');
  await load('s2');
  assert.strictEqual(ctx.answersReplies.has('s2'), false);
});

test('stale, refused и unclear оставляют набранное в открытом поле', async () => {
  for (const reply of [
    { error: 'stale', frame: review('s2', 'r2') },
    { result: 'refused', reason: 'x' },
    { result: 'unclear', reason: 'x' },
  ]) {
    const { ctx, press, load, type } = page();
    await load('s2');
    press('Enter', 'Enter');
    type('шли');
    ctx.press = reply;
    press('Enter', 'Enter');
    await flush();
    assert.deepStrictEqual(plain(ctx.answersState.reply), { text: 'шли' }, JSON.stringify(reply));
    assert.strictEqual(ctx.answersReply.hidden, false);
    assert.strictEqual(ctx.answersReply.value, 'шли');
    assert.strictEqual(ctx.answersReplies.get('s2'), 'шли');
  }
});

test('отправленный ответ review из черновиков убран', async () => {
  const { ctx, press, load, type, sent } = page();
  await load('s2');
  press('Enter', 'Enter');
  type('шли');
  ctx.press = { result: 'sent', frame: { kind: 'none', id: 's2', waiting: [] } };
  press('Enter', 'Enter');
  await flush();
  assert.strictEqual(sent[0].notes, 'шли');
  assert.strictEqual(ctx.answersReplies.has('s2'), false);
});

test('r: поле без цитаты, Enter сохраняет, ответ уходит вместе с выборами', async () => {
  const { ctx, press, sent, notes } = page();
  press('KeyR', 'r');
  assert.strictEqual(ctx.answersBox.hidden, false);
  ctx.answersBox.value = 'и ещё одно';
  press('Enter', 'Enter');
  assert.deepStrictEqual(notes(), [['', 'и ещё одно']]);
  assert.strictEqual(ctx.answersBox.hidden, true);
  assert.deepStrictEqual(sent, [], 'Enter в поле только сохраняет');
  press('KeyA', 'a');
  press('Enter', 'Enter');
  await flush();
  assert.deepStrictEqual(sent, [{ id: 's1', version: 'v1', picks: [{ n: 1, letter: 'a' }], notes: 'и ещё одно' }]);
  assert.deepStrictEqual(notes(), []);
});

test('r, затем Esc — ничего не добавлено', () => {
  const { ctx, press, notes } = page();
  press('KeyR', 'r');
  ctx.answersBox.value = 'передумал';
  press('Escape', 'Escape');
  assert.deepStrictEqual(notes(), []);
});

test('✎: Enter меняет текст на месте, Esc оставляет прежний, пустой Enter удаляет', () => {
  const { ctx, press, click, notes } = page();
  const two = [{ quote: 'раз', comment: 'один', at: 0 }, { quote: 'два', comment: 'второй', at: 3 }];
  ctx.answersNotes.set('s1', two);

  click('ans-edit', 0);
  assert.strictEqual(ctx.answersBox.value, 'один');
  ctx.answersBox.value = 'правленый';
  press('Enter', 'Enter');
  assert.deepStrictEqual(notes(), [['раз', 'правленый'], ['два', 'второй']]);
  assert.strictEqual(ctx.answersNotes.get('s1')[0].at, 0);

  click('ans-edit', 1);
  ctx.answersBox.value = 'не то';
  press('Escape', 'Escape');
  assert.deepStrictEqual(notes()[1], ['два', 'второй']);

  click('ans-edit', 1);
  ctx.answersBox.value = '  ';
  press('Enter', 'Enter');
  assert.deepStrictEqual(notes(), [['раз', 'правленый']]);
});

test('✎ не открывается, пока кадр отправляется', () => {
  const { ctx, click } = page();
  ctx.answersNotes.set('s1', [{ quote: 'раз', comment: 'один' }]);
  ctx.answersBusy = { id: 's1', version: 'v1' };
  click('ans-edit', 0);
  assert.strictEqual(ctx.answersDraft, null);
  assert.strictEqual(ctx.answersBox.hidden, true);
});

test('страница: ввод в поле ответа идёт в typeReply, у кнопки правки есть стиль', () => {
  assert.ok(SESSIONS_HTML.includes("answersReply.addEventListener('input', typeReply)"));
  assert.ok(/#answers \.ans-edit/.test(SESSIONS_HTML));
});

test('Alt+стрелки в режиме ответов уходят к размеру рамы и на автоповторе, прочие повторы гасятся', () => {
  const { ctx } = page();
  for (const repeat of [false, true]) {
    const e = key('ArrowLeft', 'ArrowLeft', { altKey: true, repeat });
    assert.strictEqual(ctx.answersKeydown(e), false, `repeat=${repeat}: клавиша не наша, её берёт ветка размера`);
    assert.strictEqual(e.prevented, false);
  }
  // Повтор цифры по-прежнему съедается: иначе ответил бы тем же пунктом и на следующий вопрос.
  const digit = key('Digit1', '1', { repeat: true });
  assert.strictEqual(ctx.answersKeydown(digit), true);
  assert.ok(digit.prevented);
});

// ── скрытие и новый показ ───────────────────────────────────────────────────

/** Настоящие `picker-hidden`, `beginShow` и сброс режима из `render()` на странице теста. */
function hideAndShow(p) {
  const { ctx } = p;
  const hidden = SESSIONS_HTML.match(/await listen\('picker-hidden', (\(\) => \{[\s\S]*?\n {4}\})\);/);
  // Из render — только разбор режима ответов: список ниже него здесь не нужен.
  const render = sourceOf('render');
  const cut = render.indexOf('answersRoot.style.display = \'none\';');
  assert.ok(hidden && cut > 0, 'picker-hidden или render изменились — тест сторожит не то');
  const noop = () => {};
  Object.assign(ctx, {
    answersRoot: { style: {}, querySelector: () => null },
    pin: 'off', answersEnding: false, reloadUi: noop, answersHtml: '', active: 0, selectionReset: false,
    activePanel: '', hoverProjectCwd: '', projectRows: [], hotkeysTaken: [], fullscreen: false, error: '', rows: [], message: {}, ansStatus: { textContent: '', hidden: true },
    closeAsk: noop, closeMenu: noop, closeInfo: noop, lettersFeed: { refresh: noop, stop: noop }, lettersPop: { leave: noop }, closeKeys: noop, paintToggles: noop, renderAnswers: noop,
    advanceSnoozeNow: () => false, resendWindowSets: noop, regroup: noop, applyUsage: noop, paintUsage: noop,
    refreshBell: noop, selectionSync: { reset: noop }, transcriptSearch: { reset: noop },
    search: { value: '/a ', focus: noop, select: noop },
    shownModeAndQuery: () => ({ mode: ctx.search.value.startsWith('/a') ? 'answers' : 'sessions' }),
    showMode: () => { ctx.search.value = '/a '; ctx.render(); },
    onSearchInput: () => ctx.render(), focusSearch: noop, followSelection: () => noop,
  });
  ctx.window.ProjectList = { markHotkeysTaken: noop };
  ctx.window.PickerMode = { stripPrefix: v => v.replace(/^\/a\s*/, '') };
  ctx.document.body = { classList: { remove: noop } };
  const invoke = ctx.invoke;
  ctx.invoke = async (cmd, args) => (['claude_usage', 'poll_now'].includes(cmd) ? {} : invoke(cmd, args));
  vm.runInContext(`${render.slice(0, cut)}}\nfunction renderAll() { render(); syncReplyBox(); }\n`
    + `${sourceOf('beginShow')}\n${sourceOf('openAnswers')}\n${sourceOf('leaveAnswers')}\nvar onHidden = ${hidden[1]};`, ctx);
  ctx.onHidden();
  ctx.beginShow();
  ctx.openAnswers(null, { byHotkey: false });
}

test('скрытие и новый показ не теряют комментарии и открытое поле', async () => {
  const p = page({ s1: choices(), s2: review(), null: choices() });
  p.ctx.answersNotes.set('s1', [{ quote: 'раз', comment: 'один', at: 0 }]);
  p.ctx.writeReply();
  p.ctx.answersBox.value = 'набранное, Enter не нажат';
  hideAndShow(p);
  await flush();
  assert.deepStrictEqual(p.notes(), [['раз', 'один'], ['', 'набранное, Enter не нажат']]);
  assert.strictEqual(p.ctx.answersBox.hidden, true);
});

test('скрытие и новый показ не теряют выборы и текст поля ответа review', async () => {
  const p = page({ s1: choices(), s2: review(), null: review() });
  p.press('KeyB', 'b');
  await p.load('s2');
  p.press('Enter', 'Enter');
  p.type('черновик');
  hideAndShow(p);
  await flush();
  assert.strictEqual(p.ctx.answersState.draft, 'черновик');
  assert.deepStrictEqual(plain(p.ctx.answersPicks.get('s1').picks), [{ n: 1, letter: 'b' }]);
});

test('выход из Answer очищает строку статуса', async () => {
  const p = page({ s1: choices(), s2: review(), null: choices() });
  hideAndShow(p);
  await flush();
  Object.assign(p.ctx.ansStatus, { textContent: 'sending…', hidden: false });
  p.ctx.search.value = '';
  p.ctx.render();
  assert.strictEqual(p.ctx.answersState, null);
  assert.deepStrictEqual(plain(p.ctx.ansStatus), { textContent: '', hidden: true });
});

// ── черновики на диске ──────────────────────────────────────────────────────

/** Новая страница из ui.json прежней: перезапуск пикера. */
async function restart(p, frames) {
  const next = page(frames);
  next.ctx.disk = p.ctx.disk;
  next.ctx.restoreAnswersDrafts(UiState.normalizeUiState(plain(p.ctx.disk), {}).answersDrafts);
  await next.load('s1');
  return next;
}
const comment = (p, text) => { p.ctx.writeReply(); p.write(text); p.ctx.draftKeydown(key('Enter', 'Enter')); };

test('комментарии, выборы и текст ответа переживают перезапуск', async () => {
  const p = page();
  comment(p, 'свой');
  p.press('KeyB', 'b');
  await p.load('s2');
  p.press('Enter', 'Enter');
  p.type('черновик');
  p.pause();
  const next = await restart(p);
  assert.deepStrictEqual(next.notes(), [['', 'свой']]);
  assert.deepStrictEqual(plain(next.ctx.answersState.picks), [{ n: 1, letter: 'b' }]);
  await next.load('s2');
  assert.strictEqual(next.ctx.answersState.draft, 'черновик');
});

test('открытое поле комментария после перезапуска — обычный комментарий, один раз', async () => {
  const p = page();
  p.ctx.writeReply();
  p.write('не нажат Enter');
  assert.deepStrictEqual(p.ctx.disk, {}, 'набор пишется с задержкой, а не на каждую букву');
  p.pause();
  const next = await restart(p);
  assert.deepStrictEqual(next.notes(), [['', 'не нажат Enter']]);
});

test('правка ✎ на диске заменяет комментарий, а не дублирует; Esc возвращает прежний', async () => {
  const p = page();
  comment(p, 'первый');
  comment(p, 'второй');
  p.click('ans-edit', 0);
  p.write('переписан');
  p.pause();
  assert.deepStrictEqual((await restart(p)).notes(), [['', 'переписан'], ['', 'второй']]);
  p.write('');
  p.pause();
  assert.deepStrictEqual((await restart(p)).notes(), [['', 'первый'], ['', 'второй']],
    'пустое поле — ещё не удаление: удаляет только Enter');
  p.write('переписан');
  p.pause();
  p.ctx.draftKeydown(key('Escape', 'Escape'));
  assert.deepStrictEqual((await restart(p)).notes(), [['', 'первый'], ['', 'второй']]);
});

test('отменённое, удалённое, отправленное и stale после перезапуска не возвращаются', async () => {
  const cancelled = page();
  cancelled.ctx.writeReply();
  cancelled.write('зря');
  cancelled.pause();
  cancelled.ctx.draftKeydown(key('Escape', 'Escape'));
  assert.deepStrictEqual((await restart(cancelled)).notes(), []);

  const deleted = page();
  comment(deleted, 'лишний');
  deleted.click('ans-del', 0);
  assert.deepStrictEqual((await restart(deleted)).notes(), []);

  const escaped = page();
  await escaped.load('s2');
  escaped.press('Enter', 'Enter');
  escaped.type('черновик');
  escaped.pause();
  escaped.press('Escape', 'Escape');
  assert.deepStrictEqual(escaped.ctx.disk.answersDrafts, []);

  for (const press of [
    { result: 'sent', frame: { kind: 'none', id: 's1', waiting: [] } },
    { error: 'stale', frame: choices('s1', 'v2') },
  ]) {
    const p = page();
    p.ctx.press = press;
    p.press('KeyA', 'a');
    assert.strictEqual(p.ctx.disk.answersDrafts.length, 1);
    p.press('Enter', 'Enter');
    await flush();
    assert.strictEqual(p.sent.length, 1);
    const next = await restart(p);
    assert.deepStrictEqual(plain(next.ctx.answersState.picks), [], press.result || press.error);
  }
});

test('отправленный ответ review после перезапуска не возвращается', async () => {
  const p = page();
  await p.load('s2');
  p.press('Enter', 'Enter');
  p.type('готово');
  p.press('Enter', 'Enter');
  await flush();
  p.pause();
  assert.strictEqual(p.sent.length, 1);
  assert.deepStrictEqual(p.ctx.disk.answersDrafts, []);
});

test('страница читает черновики на старте, пишет набор из полей и сбрасывает его при гашении', () => {
  assert.ok(/restoreAnswersDrafts\(ui\.answersDrafts\)/.test(sourceOf('start')));
  assert.ok(SESSIONS_HTML.includes("answersBox.addEventListener('input', typeNote)"));
  assert.ok(/await listen\('picker-hidden', \(\) => \{[\s\S]*?flushAnswersDrafts\(\);/.test(SESSIONS_HTML));
  // Окно настроек файл пишет, а черновики страницы свежее — по ui-changed не перечитываются.
  const changed = SESSIONS_HTML.match(/\n {2}async function reloadUi\([\s\S]*?\n {2}\}\n/);
  assert.ok(changed && !changed[0].includes('answersDrafts'));
});

test('черновик хранит номер вопроса своего ответа, прежние записи поля q не получают', () => {
  const draft = UiState.normalizeUiState({ answersDrafts: [{ key: 's1', notes: [
    { quote: '', comment: 'свой', at: 0, q: 2, qv: 'v1', qt: 'Два?', qk: 'key' }, { quote: 'раз', comment: 'один', at: 1 },
    { quote: '', comment: 'общий', at: 0, q: 'x' },
  ] }] }, {}).answersDrafts[0];
  assert.deepStrictEqual(draft.notes, [
    { quote: '', comment: 'свой', at: 0, q: 2, qv: 'v1', qt: 'Два?', qk: 'key' }, { quote: 'раз', comment: 'один', at: 1 }, { quote: '', comment: 'общий', at: 0 },
  ]);
  // После перезапуска ответ снова у своего вопроса, а не в общем списке.
  const html = render(initialState(choices()), 0, { notes: [{ quote: '', comment: 'свой', at: 0, q: 2 }], noteKey: 'Alt+Q' });
  assert.ok(html.includes('<span class="ans-own" data-q="2">свой</span>') && !html.includes('ans-anns'), html);
});

test('перезапуск пикера: свой ответ из ui.json возвращается к своему вопросу, а не к сменившемуся', async () => {
  const p = page();
  const note = { ...PickerAnswers.ownDraft(choices(), 1), comment: 'свой\n\nответ' };
  p.ctx.answersNotes.set('s1', [note]);
  p.ctx.keepDraft('s1');
  await flush();
  const shown = next => render(next.ctx.answersState, 0, { notes: next.ctx.notesNow(), noteKey: 'Alt+Q' });
  const same = shown(await restart(p, { s1: choices('s1', 'v2'), s2: review() }));
  assert.ok(same.includes('<span class="ans-own" data-q="1">свой\n\nответ</span>') && same.includes('answer: 1+ 2_ <'), same);
  const questions = [{ n: 1, text: 'Три?', options: abc }, { n: 2, text: 'Два?', options: abc }];
  const next = await restart(p, { s1: choices('s1', 'v3', { questions }), s2: review() });
  const moved = shown(next);
  assert.ok(moved.includes('<span class="ans-quote">Один?</span> - свой') && moved.includes('answer: 1_ 2_ + 1 comment <'), moved);
  next.press('Enter', 'Enter');
  assert.strictEqual(next.sent[0].notes, 'Один? - свой\n\nответ');
});

// ── ответ работающей сессии и перенос после отказа ──────────────────────────

/** Вопросы сообщения `id` сессии s1: ключ черновика — `s1 <id>`. */
const item = (id, over = {}) => choices('s1', `v-${id}`, { entry: 'live', history: { id, index: 1, total: 1 }, ...over });
/** Кадр работающей сессии Claude Code (контракт менеджера). */
const working = (over = {}) => ({
  version: 'w1', id: 's1', name: 's1', state: 'active', kind: 'none', reason: 'агент работает', notesOk: true,
  waiting: [{ id: 's1' }, { id: 's2' }], ...over,
});
/** Свой ответ по `r`: поле, Enter. */
const reply = (p, text) => { p.press('KeyR', 'r'); p.write(text); p.press('Enter', 'Enter'); };
/** Что нарисовано на кадре. */
const shown = p => render(p.ctx.answersState, 0, { notes: p.ctx.notesShown() });
const send = async (p, answer) => { p.ctx.press = answer; p.press('Enter', 'Enter'); await flush(); };

test('отказ «агент работает»: набранное по r видно на этом кадре и переходит к следующему сообщению', async () => {
  const p = page({ s1: item('a1'), s2: review() });
  reply(p, 'мой ответ');
  await send(p, { result: 'refused', reason: 'агент работает', frame: working({ notesOk: false }) });
  assert.ok(shown(p).includes('мой ответ'), shown(p));
  p.ctx.frames.s1 = item('a2');
  await p.load('s1');
  assert.deepStrictEqual(p.notes('s1 a2'), [['', 'мой ответ']]);
  assert.strictEqual(p.ctx.answersNotes.has('s1 a1'), false, 'из-под старого ключа ушло');
});

const saved = p => Object.fromEntries((p.ctx.disk.answersDrafts || []).map(d => [d.key, d]));

test('409 с новым сообщением: комментарии переезжают, набранное там дополняется, выборы — нет', async () => {
  const p = page({ s1: item('a1'), s2: review() });
  p.press('KeyB', 'b');
  reply(p, 'старый');
  p.ctx.answersNotes.set('s1 a2', [{ quote: '', comment: 'новый', at: 0 }]);
  await send(p, { error: 'stale', frame: item('a2') });
  assert.deepStrictEqual(p.notes('s1 a2'), [['', 'новый'], ['', 'старый']]);
  assert.deepStrictEqual(plain(p.ctx.answersState.picks), [], '1b на чужие вопросы не переносится');
  assert.strictEqual(p.ctx.answersNotes.has('s1 a1'), false);
  assert.strictEqual(saved(p)['s1 a1'], undefined);
  assert.strictEqual(saved(p)['s1 a2'].notes.length, 2);
  assert.strictEqual(saved(p)['s1 a2'].carry, true);
});

test('свой ответ на вопрос, под номером которого теперь другой, уходит с цитатой прежнего', async () => {
  const p = page({ s1: item('a1'), s2: review() });
  const own = PickerAnswers.ownDraft(item('a1'), 1);
  p.ctx.answersNotes.set('s1 a1', [{ ...own, comment: 'да' }]);
  const next = item('a2', { questions: [{ n: 1, text: 'Другой?', options: abc }] });
  await send(p, { error: 'stale', frame: next });
  assert.ok(shown(p).includes('Один?'), shown(p));
  await send(p, { result: 'sent', frame: working() });
  assert.strictEqual(p.sent.at(-1).notes, 'Один? - да');
});

test('текст поля review: на none + notesOk поле остаётся открытым, на choices — общий комментарий', async () => {
  const p = page({ s1: review('s1'), s2: review() });
  p.press('KeyR', 'r');
  p.type('шли');
  await send(p, { result: 'refused', reason: 'агент работает', frame: working() });
  assert.strictEqual(p.ctx.answersReply.hidden, false);
  assert.strictEqual(p.ctx.answersReply.value, 'шли');
  assert.strictEqual(p.ctx.answersReplies.get('s1'), 'шли');
  p.press('Escape', 'Escape');
  p.press('KeyR', 'r');
  p.type('ещё раз');
  p.ctx.frames.s1 = item('a2');
  await p.load('s1');
  assert.deepStrictEqual(p.notes('s1 a2'), [['', 'ещё раз']]);
  assert.strictEqual(p.ctx.answersReplies.size, 0);
});

test('открытое поле после отказа забирает и то, что ждало на новом кадре', async () => {
  const p = page({ s1: review('s1', 'r1', { history: { id: 'a1' } }), s2: review() });
  p.ctx.answersReplies.set('s1 a2', 'уже там');
  p.press('KeyR', 'r');
  p.type('шли');
  await send(p, { error: 'stale', frame: review('s1', 'r2', { history: { id: 'a2' } }) });
  assert.strictEqual(p.ctx.answersReply.value, 'уже там\n\nшли');
  assert.deepStrictEqual(plain(p.ctx.answersState.reply), { text: 'уже там\n\nшли' });
});

test('кадр без ответа: сохранённое видно строками без кнопок', async () => {
  for (const frame of [
    working({ notesOk: false }),
    { kind: 'dialog', id: 's1', version: 'd', dialog: { options: [{ n: 1, text: 'x' }] } },
  ]) {
    const p = page({ s1: review('s1', 'r1', { history: { id: 'a1' } }), s2: review() });
    p.ctx.answersNotes.set('s1 a1', [{ quote: 'Готово', comment: 'цитата', at: 0 }]);
    p.press('KeyR', 'r');
    p.type('текст поля');
    await send(p, { result: 'refused', reason: 'x', frame });
    const html = shown(p);
    assert.ok(html.includes('цитата') && html.includes('текст поля'), html);
    assert.ok(!html.includes('ans-del'), html);
  }
});

test('refused на readOnly того же пункта: текст поля виден строкой', async () => {
  const at = over => review('s1', 'r1', { history: { id: 'a1' }, ...over });
  const p = page({ s1: at(), s2: review() });
  p.press('KeyR', 'r');
  p.type('не потеряй');
  await send(p, { result: 'refused', reason: 'есть вопросы новее', frame: at({ readOnly: true, reason: 'есть вопросы новее' }) });
  assert.ok(shown(p).includes('не потеряй'), shown(p));
  p.ctx.frames.s1 = review('s1', 'r2', { history: { id: 'a2' } });
  await p.load('s1');
  assert.strictEqual(p.ctx.answersReplies.get('s1 a2'), 'не потеряй');
});

test('два отказа подряд текст не дублируют, sent убирает его и с диска', async () => {
  const p = page({ s1: item('a1'), s2: review() });
  reply(p, 'раз');
  await send(p, { result: 'refused', reason: 'x', frame: working() });
  p.press('KeyR', 'r');
  await send(p, { result: 'unclear', reason: 'x', frame: working() });
  assert.strictEqual(p.sent.length, 2);
  assert.deepStrictEqual(p.notes(), [['', 'раз']]);
  assert.strictEqual(p.ctx.answersReply.value, '');
  await send(p, { result: 'sent', queued: true, frame: working({ version: 'w2' }) });
  assert.strictEqual(p.sent.at(-1).notes, 'раз');
  assert.strictEqual(p.ctx.answersState.hint, 'queued');
  assert.deepStrictEqual(p.notes(), []);
  assert.deepStrictEqual(saved(p), {});
});

test('отказ с тем же сообщением оставляет всё на месте, но следующему текст переходит', async () => {
  const p = page({ s1: item('a1'), s2: review() });
  reply(p, 'раз');
  await send(p, { result: 'refused', reason: 'поле ввода не пустое', frame: item('a1') });
  assert.deepStrictEqual(p.notes('s1 a1'), [['', 'раз']]);
  p.ctx.frames.s1 = item('a2');
  await p.load('s1');
  assert.deepStrictEqual(p.notes('s1 a2'), [['', 'раз']]);
});

test('отказ транспорта (400, таймаут) тоже не привязывает текст к сообщению', async () => {
  const p = page({ s1: item('a1'), s2: review() });
  reply(p, 'раз');
  const invoke = p.ctx.invoke;
  p.ctx.invoke = async (cmd, args) => { if (cmd === 'answers_press') throw new Error('400'); return invoke(cmd, args); };
  await send(p);
  p.ctx.frames.s1 = item('a2');
  await p.load('s1');
  assert.deepStrictEqual(p.notes('s1 a2'), [['', 'раз']]);
});

test('без отказа набранное остаётся у своего сообщения, уточнения не переезжают', async () => {
  const p = page({ s1: item('a1'), s2: review() });
  reply(p, 'раз');
  p.ctx.answersAsks.set('s1 a1', [{ q: 1, at: 1, ask: '', text: 'подробнее' }]);
  p.ctx.frames.s1 = item('a2');
  await p.load('s1');
  assert.deepStrictEqual(p.notes('s1 a2'), []);
  p.ctx.frames.s1 = item('a1');
  await p.load('s1');
  await send(p, { error: 'stale', frame: item('a2') });
  assert.ok(p.ctx.answersAsks.has('s1 a1'));
  assert.strictEqual(p.ctx.answersAsks.has('s1 a2'), false);
});

test('набранное на кадре работающей сессии достаётся следующему сообщению', async () => {
  const p = page({ s1: working(), s2: review() });
  p.press('Enter', 'Enter');
  p.type('пока работаешь');
  p.ctx.frames.s1 = item('a2');
  await p.load('s1');
  assert.deepStrictEqual(p.notes('s1 a2'), [['', 'пока работаешь']]);
});

test('ответ пришёл после ухода: чужой кадр не тронут, при возврате текст на месте, диск переписан', async () => {
  const p = page({ s1: item('a1'), s2: review() });
  reply(p, 'раз');
  p.ctx.press = { result: 'refused', reason: 'x', frame: working() };
  p.press('Enter', 'Enter');
  const left = p.load('s2');
  await flush();
  await left;
  assert.strictEqual(p.ctx.answersState.frame.id, 's2');
  assert.deepStrictEqual(p.notes('s2'), []);
  assert.strictEqual(saved(p)['s1 a1'], undefined);
  assert.strictEqual(saved(p).s1.carry, true);
  p.ctx.frames.s1 = working();
  await p.load('s1');
  assert.ok(shown(p).includes('раз'), shown(p));
});

test('пока ответ уходит, вернувшийся на сессию текст не переносит', async () => {
  const p = page({ s1: item('a1'), s2: review() });
  reply(p, 'раз');
  let done;
  const invoke = p.ctx.invoke;
  p.ctx.invoke = (cmd, args) => (cmd === 'answers_press' ? new Promise(r => { done = r; }) : invoke(cmd, args));
  p.press('Enter', 'Enter');
  p.ctx.answersCarry.add('s1 a1');
  p.ctx.frames.s1 = item('a2');
  await p.load('s1');
  assert.deepStrictEqual(p.notes('s1 a2'), []);
  done({ result: 'sent', frame: working() });
  await flush();
  assert.deepStrictEqual(p.notes('s1 a1'), []);
  assert.deepStrictEqual(p.notes('s1 a2'), [], 'отправленное не воскресает');
});

test('отказ пришёл, когда вернулись на новое сообщение той же сессии: текст уже на нём', async () => {
  const p = page({ s1: item('a1'), s2: review() });
  reply(p, 'раз');
  let done;
  const invoke = p.ctx.invoke;
  p.ctx.invoke = (cmd, args) => (cmd === 'answers_press' ? new Promise(r => { done = r; }) : invoke(cmd, args));
  p.press('Enter', 'Enter');
  p.ctx.frames.s1 = item('a2');
  await p.load('s1');
  done({ result: 'refused', reason: 'x', frame: item('a2') });
  await flush();
  assert.deepStrictEqual(p.notes('s1 a2'), [['', 'раз']]);
});

test('перенесённое переживает перезапуск и идёт за следующим сообщением', async () => {
  const p = page({ s1: item('a1'), s2: review() });
  reply(p, 'раз');
  await send(p, { error: 'stale', frame: item('a2') });
  const after = page({ s1: item('a3'), s2: review() });
  after.ctx.restoreAnswersDrafts(UiState.normalizeUiState(p.ctx.disk, {}).answersDrafts);
  await after.load('s1');
  assert.deepStrictEqual(after.notes('s1 a3'), [['', 'раз']]);
});

test('свой ответ на тот же вопрос дописывается, а не прячется вторым', () => {
  const own = PickerAnswers.ownDraft(item('a1'), 1);
  const out = PickerAnswers.moveText(
    { notes: [{ ...own, comment: 'старый' }], reply: 'поле' },
    { notes: [{ ...own, comment: 'тут' }], reply: 'уже' },
    { kind: 'review' },
  );
  assert.deepStrictEqual(out.notes.map(n => n.comment), ['тут\nстарый']);
  assert.strictEqual(out.reply, 'уже\n\nполе');
});

test('кадр работающей сессии: r и Enter открывают поле, клавиши и подсказка как у review', () => {
  for (const k of ['r', 'Enter']) assert.deepStrictEqual(onKey(initialState(working()), k).state.reply, { text: '' }, k);
  const open = setReply(initialState(working()), 'привет');
  assert.deepStrictEqual(onKey(open, 'Enter').send, { id: 's1', version: 'w1', picks: [], notes: 'привет' });
  assert.strictEqual(onKey(open, { key: 'Enter', shift: true }).handled, false);
  assert.strictEqual(onKey(open, 'Escape').state.reply, null);
  assert.strictEqual(onKey(open, 'Tab').go, 'next');
  const keys = f => keysOf(render(initialState(f)));
  assert.strictEqual(keys(working()), keys(review('s1')));
  const silent = initialState(working({ notesOk: undefined }));
  for (const k of ['r', 'Enter']) assert.strictEqual(onKey(silent, k).state.reply, null, k);
  assert.ok(!keys(working({ notesOk: undefined })).includes('reply'));
});

test('черновик виден в подсказке кадра работающей сессии', () => {
  assert.ok(render(restoreDraft(initialState(working()), undefined, 'шли')).includes('Enter or r reply (draft)'));
});

test('queued: подсказка кадра, переход по answersAfterSend', () => {
  const st = initialState(working());
  const answer = { result: 'sent', queued: true, frame: working() };
  assert.strictEqual(PickerAnswers.onResult(st, answer, 'stay').state.hint, 'queued');
  assert.strictEqual(PickerAnswers.onResult(st, answer, 'next').go, 'next');
  assert.strictEqual(PickerAnswers.onResult(st, answer, 'close').go, 'close');
  assert.strictEqual(PickerAnswers.onResult(st, { ...answer, queued: undefined }, 'stay').state.hint, '');
});

test('на «Loading…» сохранённое не мелькает', () => {
  const p = page();
  p.ctx.answersNotes.set('s2', [{ quote: '', comment: 'чужое', at: 0 }]);
  p.ctx.answersState = loadingState(choices(), 's2');
  assert.deepStrictEqual(plain(p.ctx.notesShown()), []);
});

/** Отправка повисла: вернуть функции, которыми она кончится. */
function hang(p) {
  const out = {};
  const invoke = p.ctx.invoke;
  p.ctx.invoke = (cmd, args) => (cmd === 'answers_press'
    ? new Promise((resolve, reject) => Object.assign(out, { resolve, reject })) : invoke(cmd, args));
  p.press('Enter', 'Enter');
  p.ctx.invoke = invoke;
  return out;
}

test('readOnly без ответа: ждущий текст виден строками и после возврата на прежний пункт', async () => {
  for (const make of [item, id => review('s1', 'r', { history: { id } })]) {
    const p = page({ s1: make('a1'), s2: review() });
    p.press('KeyR', 'r');
    if (make === item) p.write('не теряй'); else p.type('не теряй');
    if (make === item) p.press('Enter', 'Enter');
    await send(p, { result: 'refused', reason: 'окна нет', frame: working({ notesOk: false }) });
    p.ctx.frames.s1 = { ...make('a1'), readOnly: true, reason: 'окна нет' };
    await p.load('s1');
    assert.ok(shown(p).includes('не теряй'), shown(p));
  }
});

test('свой ответ, ждущий под другим ключом, на readOnly стоит строкой, а не под чужим вопросом', async () => {
  const p = page({ s1: item('a1', { readOnly: true }), s2: review() });
  p.ctx.answersNotes.set('s1', [{ ...PickerAnswers.ownDraft(item('a1'), 1), comment: 'ждёт' }]);
  p.ctx.answersCarry.add('s1');
  await p.load('s1');
  const html = shown(p);
  assert.ok(html.includes('1 - ждёт') && !html.includes('ans-ownrow') && !html.includes('ans-del'), html);
});

test('поздний отказ при открытом поле той же сессии: прежний текст — в поле, а не под ним', async () => {
  const p = page({ s1: review('s1', 'r1', { history: { id: 'a1' } }), s2: review() });
  p.press('KeyR', 'r');
  p.type('первый');
  const pending = hang(p);
  p.ctx.frames.s1 = working();
  await p.load('s2');
  await p.load('s1');
  p.press('KeyR', 'r');
  p.type('второй');
  pending.resolve({ result: 'unclear', reason: 'x', frame: working() });
  await flush();
  assert.strictEqual(p.ctx.answersReply.value, 'второй\n\nпервый');
  assert.deepStrictEqual(plain(p.ctx.answersState.reply), { text: 'второй\n\nпервый' });
});

test('неотказанное на live без пункта не уезжает на другой пункт', async () => {
  const live = review('s1', 'r1', { entry: 'live' });
  const p = page({ s1: item('a1'), s2: review() });
  p.ctx.answersState = initialState(live);
  p.ctx.answersNotes.set('s1', [{ quote: 'Готово', comment: 'к этому', at: 0 }]);
  await p.load('s1');
  assert.deepStrictEqual(p.notes('s1 a1'), []);
  assert.deepStrictEqual(p.notes(), [['Готово', 'к этому']]);
});

test('таймаут после ухода: текст сразу на кадре, а второй отказ не бросает первый', async () => {
  const p = page({ s1: item('a1'), s2: review() });
  reply(p, 'первый');
  const pending = hang(p);
  p.ctx.frames.s1 = item('a2');
  await p.load('s1');
  pending.reject(new Error('timeout'));
  await flush();
  assert.deepStrictEqual(p.notes('s1 a2'), [['', 'первый']]);
  reply(p, 'второй');
  await send(p, { result: 'refused', reason: 'x', frame: item('a2') });
  p.ctx.frames.s1 = item('a3');
  await p.load('s1');
  assert.deepStrictEqual(p.notes('s1 a3'), [['', 'первый'], ['', 'второй']]);
});

test('выбор пункта диалога не отвязывает ждущий текст от сессии', async () => {
  const dialog = { kind: 'dialog', id: 's1', version: 'd', dialog: { options: [{ n: 1, text: 'x' }] }, waiting: [{ id: 's1' }] };
  const p = page({ s1: item('a1'), s2: review() });
  reply(p, 'раз');
  await send(p, { result: 'refused', reason: 'x', frame: dialog });
  p.ctx.press = { result: 'sent', frame: working({ notesOk: false }) };
  p.press('Digit1', '1');
  await flush();
  assert.strictEqual(p.sent.length, 2);
  p.ctx.frames.s1 = item('a2');
  await p.load('s1');
  assert.deepStrictEqual(p.notes('s1 a2'), [['', 'раз']]);
});

/** Что страница подтянула в окно панели, по порядку. */
function watchScroll(p) {
  const seen = [];
  p.ctx.answersReply.scrollIntoView = o => seen.push(['field', o.block]);
  return seen;
}

test('отказ при открытом поле подтягивает поле; причина — в строке статуса', async () => {
  const next = review('s1', 'r2', { history: { id: 'a2' } });
  for (const answer of [
    { error: 'stale', frame: next },
    { result: 'refused', reason: 'x', frame: next },
    { result: 'unclear', reason: 'x', frame: next },
    { error: 'stale', frame: working() },
    { result: 'refused', reason: 'поле ввода не пустое' },
  ]) {
    const p = page({ s1: review('s1', 'r1', { history: { id: 'a1' } }), s2: review() });
    p.press('KeyR', 'r');
    p.type('шли');
    const seen = watchScroll(p);
    await send(p, answer);
    assert.deepStrictEqual(seen, [['field', 'nearest']], JSON.stringify(answer));
  }
});

test('поздний отказ и отправленное прокрутку не трогают', async () => {
  const p = page({ s1: review('s1'), s2: review() });
  p.press('KeyR', 'r');
  p.type('шли');
  const pending = hang(p);
  await p.load('s2');
  p.press('KeyR', 'r');
  const seen = watchScroll(p);
  pending.resolve({ result: 'refused', reason: 'x' });
  await flush();
  assert.deepStrictEqual(seen, []);
  p.type('дошло');
  await send(p, { result: 'sent', frame: working({ id: 's2' }) });
  assert.deepStrictEqual(seen, []);
});

// ── фокус на Send (Стас 25.12) ──────────────────────────────────────────────

test('onSend едет с выборами черновика, без поля — false', () => {
  const draft = { version: 'v1', picks: [{ n: 1, letter: 'b' }], current: 2 };
  assert.strictEqual(restoreDraft(initialState(choices()), { ...draft, onSend: true }).onSend, true);
  assert.strictEqual(restoreDraft(initialState(choices()), draft).onSend, false);
});

test('фокус на Send переживает перезапуск и тянет строку Send в вид с вопроса из середины', async () => {
  const p = page();
  const seen = [];
  p.ctx.shownQuestions = () => ({ querySelector: sel => ({ scrollIntoView: () => seen.push(sel) }) });
  p.press('ArrowDown', 'ArrowDown');
  p.press('KeyA', 'a'); // вопрос 2
  seen.length = 0;
  p.press('KeyA', 'a'); // вопрос 1 — последним по счёту
  assert.strictEqual(p.ctx.answersState.onSend, true);
  assert.ok(seen.includes('.ans-line'), String(seen));
  const q = page();
  q.ctx.restoreAnswersDrafts(UiState.normalizeUiState(p.ctx.disk, {}).answersDrafts);
  await q.load('s1');
  assert.strictEqual(q.ctx.answersState.onSend, true);
});

test('resumable: после unclear и отказа текст и выбор целы и возвращаются с кадром resumable', async () => {
  // Как у менеджера: пока идёт запуск — `none` без поля, без `history`.
  const launching = { id: 's1', version: 'n1', kind: 'none', reason: 'сессия запускается', entry: 'live', history: null, waiting: [] };
  const back = choices('s1', 'v1', { resumable: true, notesOk: true, closed: true, entry: 'live', history: { id: 'h1', index: 1, total: 1 } });
  for (const result of ['unclear', 'refused']) {
    const p = page({ s1: back, s2: review() });
    p.press('KeyB', 'b');
    p.ctx.answersState = { ...p.ctx.answersState, reply: null };
    p.ctx.answersNotes.set('s1 h1', [{ quote: '', comment: 'go on', at: 0 }]);
    p.ctx.press = { result, reason: 'сессия запускается', frame: launching };
    await p.ctx.sendAnswers({ id: 's1', version: back.version, entry: 'live', picks: plain(p.ctx.answersState.picks), notes: 'go on' });
    // Кадр под набранным прежний.
    assert.deepStrictEqual([p.ctx.answersState.frame.kind, p.ctx.answersState.hint], ['choices', 'the session is starting'], result);
    assert.deepStrictEqual(plain(p.ctx.answersState.picks), [{ n: 1, letter: 'b' }], result);
    assert.deepStrictEqual(p.notes('s1 h1'), [['', 'go on']], result);
    // `^R` или Tab и обратно, пока запуск идёт, потом снова resumable.
    p.ctx.frames.s1 = launching;
    await p.load('s1');
    p.ctx.frames.s1 = back;
    await p.load('s1');
    assert.deepStrictEqual(plain(p.ctx.answersState.picks), [{ n: 1, letter: 'b' }], result);
    assert.deepStrictEqual(p.notes('s1 h1'), [['', 'go on']], result);
  }
});

/** Отправка закрытой сессии, ответ менеджера придержан до `reply(...)`. */
async function reopening(over = {}) {
  const back = review('s2', 'r1', { resumable: true, closed: true, ...over });
  const p = page({ s1: choices(), s2: back });
  const notices = [];
  p.ctx.showNotice = text => notices.push(text);
  await p.load('s2');
  let reply;
  const invoke = p.ctx.invoke;
  p.ctx.invoke = (cmd, args) => (cmd === 'answers_press' ? new Promise(resolve => { reply = resolve; }) : invoke(cmd, args));
  const done = p.ctx.sendAnswers({ id: 's2', version: 'r1', picks: [], notes: 'go on' });
  return { ...p, notices, back, reply: async value => { reply(value); await done; } };
}

const STARTING = { id: 's2', version: 'n1', kind: 'none', reason: 'сессия запускается', entry: 'live', history: null, waiting: [] };

test('resumable: поле ответа на время подъёма только для чтения', async () => {
  const p = await reopening();
  p.press('Enter', 'Enter');
  assert.strictEqual(p.ctx.answersReply.readOnly, true);
  await p.reply({ result: 'unclear', reason: 'x', frame: STARTING });
  assert.strictEqual(p.ctx.answersReply.readOnly, false);
});

test('resumable: неудача после ухода с кадра называет сессию', async () => {
  const away = await reopening();
  await away.load('s1');
  await away.reply({ result: 'refused', reason: 'сессия запускается', frame: STARTING });
  assert.deepStrictEqual(away.notices, ['s2: the session is starting']);
  // Окно погашено: скажет следующий показ.
  const closed = await reopening();
  closed.ctx.answersState = null;
  await closed.reply({ result: 'unclear', reason: 'сессия запускается', frame: STARTING });
  assert.strictEqual(closed.ctx.falseCallFailed, 's2: the session is starting');
});

test('resumable: вернулись на поднимающуюся — после sent кадр перечитан', async () => {
  const p = await reopening();
  p.ctx.frames.s2 = STARTING;
  await p.load('s2');
  p.ctx.frames.s2 = review('s2', 'r2');
  await p.reply({ result: 'sent', resumed: true, frame: STARTING });
  assert.strictEqual(p.ctx.answersState.frame.version, 'r2');
});
