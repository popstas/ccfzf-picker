// Черновики режима ответов, правка комментария и свой ответ по `r` (Стас
// 10.12). Чистые функции — напрямую, страница — функциями из sessions.html в
// vm, тем же приёмом, что в answers-page.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PickerAnswers = require('../frontend-src/picker-answers.js');
const ActionHotkey = require('../frontend-src/action-hotkey.js');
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
  assert.ok(render(initialState(choices())).includes(' · r reply'));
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
  const box = () => ({ value: '', hidden: true, style: {}, focus: () => {}, scrollIntoView: () => {} });
  const ctx = {
    window: { PickerAnswers, ActionHotkey, getSelection: () => ({ removeAllRanges: () => {}, toString: () => '' }) },
    document: { activeElement: null },
    CONFIG: { annotateKey: 'Alt+Q', answersAfterSend: 'stay' },
    answersState: initialState(frames.s1),
    answersByHotkey: false,
    answersSeq: 0,
    answersBusy: false,
    answersDone: new Set(),
    answersNotes: new Map(),
    answersPicks: new Map(),
    answersReplies: new Map(),
    answersDraft: null,
    answersLastOpt: null,
    replyShown: false,
    answersBox: box(),
    answersReply: box(),
    answersBody: { querySelector: () => ({ getBoundingClientRect: rect }) },
    answersPanel: { querySelector: () => null, getBoundingClientRect: rect, scrollTop: 0 },
    shownQuestions: () => ({ querySelector: sel => (sel === '.ans-line' ? { getBoundingClientRect: rect } : null) }),
    paintNotes: () => {},
    focusSearch: () => {},
    leaveAnswers: () => {},
    showNotice: () => {},
    shownModeAndQuery: () => ({ mode: 'answers' }),
    frames,
    press: { result: 'sent', frame: { kind: 'none', id: 's1', waiting: [] } },
    invoke: async (cmd, args) => {
      if (cmd === 'answers_frame') return ctx.frames[args.id];
      if (cmd === 'answers_press') sent.push(plain(args.body));
      return ctx.press;
    },
  };
  vm.createContext(ctx);
  vm.runInContext(['notesNow', 'sendingThis', 'openDraft', 'writeReply', 'editNote', 'closeDraft', 'draftKeydown',
    'guardFieldKeys', 'replyKeydown', 'dropNote', 'typeReply', 'withDrafts', 'loadAnswers', 'sendAnswers',
    'applyAnswers', 'answersKeydown', 'answersClick', 'syncReplyBox', 'goToNeighbour'].map(sourceOf).join('\n')
    + '\nfunction render() { syncReplyBox(); }\nfunction annotateSelection() {}', ctx, { filename: 'sessions.html' });
  const press = (code, k, mods) => ctx.answersKeydown(key(code, k, mods));
  const load = async id => { await ctx.loadAnswers(id); };
  const type = text => { ctx.answersReply.value = text; ctx.typeReply(); };
  const click = (cls, note) => {
    const el = { classList: { contains: c => c === cls }, dataset: { note: String(note) }, getBoundingClientRect: rect };
    ctx.answersClick({ detail: 1, target: { closest: s => (s.includes(`.${cls}`) ? el : null) } });
  };
  const notes = (id = 's1') => plain(ctx.answersNotes.get(id) || []).map(n => [n.quote, n.comment]);
  return { ctx, sent, press, load, type, click, notes };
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
