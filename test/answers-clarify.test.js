// Уточнение вопроса в режиме ответов (`?`, Стас 23.12): фоновый форк сессии
// поясняет вопрос, блок встаёт под ним. Чистые функции — напрямую, страница —
// функциями из sessions.html в vm, тем же приёмом, что в answers-drafts.test.js.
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
const { initialState, onKey, render, keyOfEvent, asksFor, askRecord } = PickerAnswers;

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

const opts = [{ letter: 'a', text: 'первый' }, { letter: 'b', text: 'второй' }];
const choices = (id = 's1', version = 'v1', over = {}) => ({
  version, id, name: id, state: 'question', kind: 'choices', notesOk: true,
  questions: [{ n: 1, text: 'Один?', options: opts }, { n: 2, text: 'Два?', options: opts }],
  waiting: [{ id: 's1' }, { id: 's2' }], ...over,
});
const review = (id = 's2') => ({ version: 'r1', id, name: id, state: 'idle', kind: 'review', text: 'Готово.', notesOk: true, waiting: [{ id: 's1' }, { id: 's2' }] });
const plain = v => JSON.parse(JSON.stringify(v));
const rec = (frame, n, ask, over = {}) => ({ ...askRecord(frame, n, ask), ...over });

// ── чистые функции ──────────────────────────────────────────────────────────

test('? в любой раскладке: US, русская (Shift+7 и клавиша у правого Shift)', () => {
  assert.strictEqual(keyOfEvent({ code: 'Slash', key: '?', shiftKey: true }), '?');
  assert.strictEqual(keyOfEvent({ code: 'Digit7', key: '?', shiftKey: true }), '?');
  assert.strictEqual(keyOfEvent({ code: 'Slash', key: ',', shiftKey: true }), '?');
  assert.strictEqual(keyOfEvent({ code: 'Digit7', key: '&', shiftKey: true }), '7');
  assert.strictEqual(keyOfEvent({ code: 'Slash', key: '.', shiftKey: false }), '.');
});

test('? в choices просит уточнение текущего вопроса, в review — без вопроса; в readOnly и dialog — нет', () => {
  const out = onKey(initialState(choices()), { key: '?', shift: true });
  assert.strictEqual(out.clarify, 1);
  assert.deepStrictEqual(out.state.picks, []);
  for (const frame of [
    choices('s1', 'v1', { readOnly: true }), { kind: 'dialog', id: 's1', version: 'd', dialog: { options: [] } },
    { kind: 'none', id: 's1' },
  ]) assert.strictEqual(onKey(initialState(frame), { key: '?', shift: true }).clarify, undefined, frame.kind);
  assert.strictEqual(onKey(initialState(review()), { key: '?', shift: true }).clarify, null);
});

test('чужой вопрос под тем же номером уточнения не получает', () => {
  const list = [rec(choices(), 1, 'что', { text: 'ответ' })];
  assert.strictEqual(asksFor(list, choices()).length, 1);
  assert.strictEqual(asksFor(list, choices('s1', 'v2')).length, 1, 'тот же вопрос в новом кадре');
  const other = choices('s1', 'v2', { questions: [{ n: 1, text: 'Другой?', options: opts }] });
  assert.deepStrictEqual(asksFor(list, other), []);
  assert.ok(!render(initialState(other), 0, { asks: list, canClarify: true }).includes('ans-detail'));
});

test('кнопка ? — за ✎, без текстового узла, остаётся и при своём ответе; без canClarify и в readOnly её нет', () => {
  const button = '<button type="button" class="ans-ask" data-q="1" title="Ask for details (?)" aria-label="Ask for details">';
  const html = render(initialState(choices()), 0, { canClarify: true });
  assert.ok(new RegExp(`class="ans-own"[^>]*><svg[^>]*>(<path[^>]*/>)+</svg></button>${button.replace(/[()?]/g, '\\$&')}`).test(html), html);
  assert.ok(html.includes('? details'), 'подсказка клавиш');
  const own = render(initialState(choices()), 0, { canClarify: true, notes: [{ quote: '', q: 1, qv: 'v1', comment: 'свой' }] });
  assert.ok(own.includes(button), own);
  for (const none of [
    render(initialState(choices())),
    render(initialState(choices('s1', 'v1', { readOnly: true })), 0, { canClarify: true }),
  ]) assert.ok(!none.includes('ans-ask') && !none.includes('? details'), none);
});

test('блок: заголовок, ответ markdown, asking…, причина с retry, по порядку и с экранированием', () => {
  const frame = choices();
  const asks = [
    rec(frame, 1, '<script>a</script>', { at: 1, text: '**жирно** <script>b</script>' }),
    rec(frame, 1, '', { at: 2 }),
    rec(frame, 2, 'x', { at: 3, error: 'no answer in 120 s <b>' }),
  ];
  const html = render(initialState(frame), 0, { asks, canClarify: true });
  assert.ok(!html.includes('<script>') && !html.includes('<b>'), html);
  assert.ok(html.includes('Details: &lt;script&gt;a&lt;/script&gt;'), html);
  assert.ok(html.includes('<strong>жирно</strong>'), html);
  assert.ok(html.includes('asking…'), html);
  assert.match(html, /Details</);
  assert.ok(html.includes('class="ans-retry" data-at="3"'), html);
  assert.ok(html.includes('<button type="button" class="ans-dhead" data-at="1" aria-expanded="true">▾ Details: '), html);
  assert.ok(!html.includes('ans-drop'), html);
  assert.ok(html.indexOf('data-at="1"') < html.indexOf('data-at="2"'), 'по порядку');
  // Блок — после вариантов своего вопроса и до следующего вопроса.
  const q2 = html.indexOf('class="ans-q" data-q="2"');
  assert.ok(html.indexOf('data-letter="b"') < html.indexOf('ans-detail') && html.indexOf('data-at="2"') < q2, html);
});

test('в ui.json идут только уточнения с ответом', () => {
  const frame = choices();
  const done = rec(frame, 1, '', { at: 1, text: 'ответ' });
  const list = UiState.keepAnswersDraft([], { key: 's1', asks: [done, rec(frame, 2, 'x', { at: 2 }), rec(frame, 2, 'y', { at: 3, error: 'e' })] });
  assert.deepStrictEqual(list, [{ key: 's1', asks: [done] }]);
  assert.deepStrictEqual(UiState.normalizeUiState({ answersDrafts: plain(list) }).answersDrafts, list);
  assert.deepStrictEqual(UiState.keepAnswersDraft(list, { key: 's1', asks: [] }), []);
});

test('блок уточнения не цитируется: его узлы в тексты комментариев не идут', () => {
  const area = (inDetail, text) => ({ text, closest: sel => (sel === '.ans-detail' && inDetail ? {} : null) });
  const ctx = {
    answersBody: { querySelectorAll: () => [area(false, 'вопрос'), area(true, 'из блока')] },
    NodeFilter: { SHOW_TEXT: 4 },
    document: { createTreeWalker: a => { let done = false; return { nextNode: () => (done ? null : (done = true, a.text)) }; } },
  };
  vm.createContext(ctx);
  vm.runInContext(sourceOf('answersTextNodes'), ctx);
  assert.deepStrictEqual(plain(ctx.answersTextNodes()), ['вопрос']);
});

// ── страница ────────────────────────────────────────────────────────────────

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

const flush = () => new Promise(resolve => setImmediate(resolve));
const settle = async () => { await flush(); await flush(); };

/**
 * Страница на кадре s1. `clarify_question` не отвечает, пока тест не назовёт
 * ответ: `reply(i, value)` — i-му запросу. Вёрстка подставная: блок уточнения
 * добавляет своему вопросу 50 px.
 */
function page({ rows = [], frames = { s1: choices(), s2: review() }, ui, hidden = [] } = {}) {
  const calls = [];
  const sent = [];
  const timers = [];
  const box = () => ({ value: '', hidden: true, style: {}, offsetHeight: 40, focused: 0, focus() { this.focused++; }, scrollIntoView: () => {} });
  // Сколько блоков нарисовано выше конца вопроса `q` — по разметке, а не по памяти страницы.
  const blocks = q => {
    const drawn = ctx.answersBody.innerHTML.split(new RegExp(`<div class="ans-q(?: current)?" data-q="${q + 1}"`))[0];
    return drawn.split('class="ans-detail"').length - 1;
  };
  const rectAt = bottom => ({ getBoundingClientRect: () => ({ top: 0, bottom: bottom() }) });
  // Узлы текста для сторожа прокрутки: первый вопрос на месте, строка ответа ниже всех блоков.
  const node = offsetTop => ({ offsetTop, offsetHeight: 10, closest: () => null });
  const ctx = {
    window: { PickerAnswers, ActionHotkey, UiState, Vendors, PathMap: { mapTextPath: () => null, vaultOf: () => '' }, getSelection: () => ({ removeAllRanges: () => {}, toString: () => '' }) },
    document: { activeElement: null },
    CONFIG: { annotateKey: 'Alt+Q', answersAfterSend: 'stay', sshHost: 'agg' },
    answersState: initialState(frames.s1),
    answersByHotkey: false, answersSeq: 0, answersLog: null, answersBusy: false, answersReopening: new Set(), answersEnding: false,
    answersDone: new Set(),
    answersNotes: new Map(), answersPicks: new Map(), answersReplies: new Map(), answersCarry: new Set(), answersAsks: new Map(), answersAllowed: new Map(), obsidianVaults: [],
    answersDrafts: [], answersDirty: new Set(), answersSaveTimer: 0,
    answersHtml: '',
    setTimeout: fn => timers.push(fn),
    clearTimeout: n => { if (n) timers[n - 1] = null; },
    disk: {},
    ROLE: 'answers',
    sortMode: 'recent', uiToggles: {}, fullscreen: false, collapsed: {}, order: {}, hidden: {}, tree: false, cards: false,
    wideSplit: 'equal', answersZoom: 100, pin: 'off', askUi: {}, childRows: 'full', phonePrefs: {},
    answersDraft: null, answersLastOpt: null, replyShown: false,
    answersBox: box(),
    answersReply: box(),
    paintAnswersSteps: () => {}, paintAnswersStepText: () => {},
    paintAnswersLetters: () => {},
    answersBody: { innerHTML: '', querySelector: sel => (sel.startsWith('.ans-head ') ? null : rectAt(() => 10)), querySelectorAll: () => [node(0), node(100 + 50 * blocks(9)), ...hidden] },
    answersRoot: { style: {}, prepend() {}, querySelector: () => null },
    answersPanel: { querySelector: () => null, ...rectAt(() => 10), scrollTop: 0, clientHeight: 600, style: {} },
    shownQuestions: () => ({
      querySelector: sel => {
        const q = /\.ans-q\[data-q="(\d+)"\]/.exec(sel);
        // Как настоящий getBoundingClientRect: от видимого края, а не от начала текста.
        if (q) return rectAt(() => 40 * Number(q[1]) + 50 * blocks(Number(q[1])) - ctx.answersPanel.scrollTop);
        return { ...rectAt(() => 10), scrollIntoView: () => {} };
      },
    }),
    ansStatus: { textContent: '', hidden: true }, selectionSync: { sync: () => {} },
    list: { style: {} },
    message: { style: {} },
    notice: '',
    lastState: { sessions: rows },
    rowsOf: state => state.sessions,
    answersHeadHtml: () => '',
    taskTitleHtml: require('../frontend-src/session-glyph.js').taskTitleHtml,
    answersSessionOf: () => null,
    syncAgain: () => {}, paintNotes: () => {}, focusSearch: () => {}, leaveAnswers: () => {}, showNotice: () => {},
    shownModeAndQuery: () => ({ mode: 'answers' }),
    frames,
    press: { result: 'sent', frame: { kind: 'none', id: 's1', waiting: [] } },
    invoke: (cmd, args) => {
      if (cmd === 'answers_frame') return Promise.resolve(ctx.frames[args.id]);
      if (cmd === 'save_ui') { ctx.disk = { ...ctx.disk, ...plain(args.ui) }; return Promise.resolve(null); }
      if (cmd === 'poll_now') return Promise.resolve({});
      if (cmd === 'answers_press') { sent.push(plain(args.body)); return Promise.resolve(ctx.press); }
      assert.strictEqual(cmd, 'clarify_question');
      return new Promise((resolve, reject) => calls.push({ source: args.source, id: args.id, body: JSON.parse(args.body), resolve, reject }));
    },
  };
  vm.createContext(ctx);
  ctx.showLast = () => {};
  vm.runInContext(['notesNow', 'sendingThis', 'openDraft', 'placeBox', 'openOwn', 'closeDraft', 'draftKeydown',
    'guardFieldKeys', 'finishDraft', 'replyKeydown', 'dropNote', 'carriedKeys', 'moveDraftText', 'withDrafts', 'answersPaged', 'loadAnswers', 'revealReply', 'sendAnswers', 'applyAnswers',
    'answersKeydown', 'answersClick', 'syncReplyBox', 'goToNeighbour', 'lastInQueue', 'withOpenNote', 'flushAnswersDrafts',
    'keepDraft', 'keepDraftSoon', 'typeNote', 'restoreAnswersDrafts', 'saveUi', 'answersRow', 'notesShown', 'renderAnswers', 'paintAnswersUpdate', 'hasLog',
    'clarifyRefusal', 'sameAsk', 'askable', 'openClarify', 'selectedQuote', 'askKey', 'askDetails', 'settleAsk', 'retryAsk', 'foldAsk', 'renderKeeping',
    'quotedNow', 'quotedPlaces', 'placeQuoted'].map(sourceOf).join('\n')
    + '\nfunction render() { renderAnswers(); }\nfunction annotateSelection() {}\nfunction answersTextNodes() { return []; }' + NO_SUGGEST, ctx, { filename: 'sessions.html' });
  if (ui) ctx.restoreAnswersDrafts(UiState.normalizeUiState(ui).answersDrafts);
  ctx.render();
  const key = (code, k, mods = {}) => ctx.answersKeydown({ code, key: k, preventDefault: () => {}, ...mods });
  const question = () => key('Slash', '?', { shiftKey: true });
  const enter = () => key('Enter', 'Enter');
  const esc = () => key('Escape', 'Escape');
  const click = (cls, dataset = {}, detail = 1) => {
    const el = { classList: { contains: c => c === cls }, dataset, ...rectAt(() => 10) };
    ctx.answersClick({ detail, target: { closest: s => (s.split(', ').includes(`.${cls}`) ? el : null) } });
  };
  const type = text => { ctx.answersBox.value = text; ctx.typeNote(); };
  const ask = text => { question(); type(text); enter(); };
  const reply = async (i, value) => { calls[i].resolve(value); await settle(); };
  const pause = () => timers.splice(0).forEach(fn => fn && fn());
  const html = () => ctx.answersBody.innerHTML;
  const onDisk = () => JSON.stringify(ctx.disk.answersDrafts || []);
  return { ctx, calls, sent, key, question, enter, esc, click, type, ask, reply, pause, html, onDisk };
}

const OK = { ok: true, text: 'Пояснение', costUsd: 0.01, cacheRead: 1, cacheWrite: 0, ms: 5 };

test('? открывает поле под вопросом, Enter с текстом зовёт команду и рисует asking…', () => {
  const p = page();
  p.question();
  assert.strictEqual(p.ctx.answersBox.hidden, false);
  assert.strictEqual(p.ctx.answersBox.placeholder, 'Ask for details on 1 - Enter asks, Shift+Enter new line, Esc cancels');
  p.type('что такое первый');
  p.pause();
  assert.strictEqual(p.onDisk(), '[]', 'набранное для уточнения — не свой ответ');
  p.enter();
  assert.strictEqual(p.ctx.answersBox.hidden, true);
  assert.strictEqual(p.calls.length, 1);
  assert.strictEqual(p.calls[0].source, 'agg');
  assert.strictEqual(p.calls[0].id, 's1');
  assert.deepStrictEqual(p.calls[0].body, { n: 1, question: 'Один?', options: opts, ask: 'что такое первый', earlier: [] });
  assert.ok(p.html().includes('asking…'), p.html());
  assert.ok(!p.onDisk().includes('что такое'), 'asking… на диск не идёт');
  assert.deepStrictEqual(plain(p.ctx.answersState.picks), []);
});

test('клик по кнопке ?, Enter с пустым полем — «объясни подробнее»; Esc ничего не шлёт', () => {
  const p = page();
  p.click('ans-ask', { q: '2' });
  assert.match(p.ctx.answersBox.placeholder, /details on 2/);
  p.enter();
  assert.strictEqual(p.calls[0].body.n, 2);
  assert.strictEqual(p.calls[0].body.ask, '');
  p.click('ans-ask', { q: '1' });
  p.type('передумал');
  p.esc();
  assert.strictEqual(p.ctx.answersBox.hidden, true);
  assert.strictEqual(p.calls.length, 1);
  p.pause();
  assert.strictEqual(p.ctx.answersNotes.get('s1'), undefined, 'набранное не стало своим ответом');
});

test('уход с кадра с открытым полем уточнения не делает из него свой ответ', async () => {
  const p = page();
  p.question();
  p.type('вопрос форку');
  await p.ctx.loadAnswers('s2');
  p.pause();
  assert.strictEqual(p.ctx.answersDraft, null);
  assert.deepStrictEqual(plain(p.ctx.answersNotes.get('s1') || []), []);
});

test('ответ встаёт под вопросом и переживает перезапуск; повторное уточнение несёт прошлое', async () => {
  const p = page();
  p.ask('что это');
  await p.reply(0, OK);
  assert.ok(p.html().includes('Details: что это') && p.html().includes('Пояснение'), p.html());
  assert.ok(!p.html().includes('asking…'));
  const again = page({ ui: p.ctx.disk });
  assert.ok(again.html().includes('Пояснение'), again.html());
  p.click('ans-ask', { q: '1' });
  p.enter();
  assert.deepStrictEqual(p.calls[1].body.earlier, [{ ask: 'что это', text: 'Пояснение' }]);
});

test('пока ждём ответа, второй запрос по тому же вопросу не уходит; по другому — уходит', () => {
  const p = page();
  p.ask('раз');
  p.click('ans-ask', { q: '1' });
  assert.strictEqual(p.ctx.answersDraft, null);
  assert.strictEqual(p.ctx.answersState.hint, 'already asking');
  p.click('ans-ask', { q: '2' });
  p.enter();
  assert.deepStrictEqual(p.calls.map(c => c.body.n), [1, 2]);
});

test('ответ пришёл, пока открыто поле своего ответа: набранное и фокус на месте, поле под своим вопросом', async () => {
  const p = page();
  p.ask('x');
  p.ctx.openOwn(2);
  p.type('набираю');
  const before = parseFloat(p.ctx.answersBox.style.top);
  const focused = p.ctx.answersBox.focused;
  // Ещё один блок над вторым вопросом: поле обязано уехать вместе с ним.
  p.ctx.answersAsks.get('s1').push({ ...askRecord(choices(), 1, 'y'), at: 1, text: 'раньше' });
  await p.reply(0, OK);
  assert.strictEqual(p.ctx.answersBox.value, 'набираю');
  assert.strictEqual(p.ctx.answersBox.hidden, false);
  assert.strictEqual(p.ctx.answersBox.focused, focused, 'фокус не уводили и не брали заново');
  assert.strictEqual(parseFloat(p.ctx.answersBox.style.top), before + 50);
});

test('открытое поле остаётся на том же месте экрана, когда над ним приходит ответ', async () => {
  const p = page();
  p.ask('x');
  p.ctx.openOwn(2);
  const onScreen = () => parseFloat(p.ctx.answersBox.style.top) - p.ctx.answersPanel.scrollTop;
  const before = onScreen();
  // Читаемое (верх панели) блок не двигает, а поле под ним — двигает.
  p.ctx.answersAsks.get('s1').push({ ...askRecord(choices(), 1, 'y'), at: 1, text: 'раньше' });
  await p.reply(0, OK);
  assert.strictEqual(p.ctx.answersPanel.scrollTop, 50);
  assert.strictEqual(onScreen(), before);
});

test('от открытого поля отмотали: читаемое выше него не сдвигается', async () => {
  const p = page();
  p.ask('x');
  p.ctx.openOwn(2);
  p.ctx.answersPanel.clientHeight = 100; // поле на 134px — ниже видимого
  p.ctx.answersAsks.get('s1').push({ ...askRecord(choices(), 1, 'y'), at: 1, text: 'раньше' });
  await p.reply(0, OK);
  assert.strictEqual(p.ctx.answersPanel.scrollTop, 0);
});

test('прокрутка не прыгает: читаемое сдвигается вместе с блоком над ним', async () => {
  const p = page();
  p.ask('x');
  p.ctx.answersPanel.scrollTop = 120;
  p.ctx.answersAsks.get('s1').push({ ...askRecord(choices(), 1, 'y'), at: 1, text: 'раньше' });
  await p.reply(0, OK);
  assert.strictEqual(p.ctx.answersPanel.scrollTop, 170);
});

test('ответ пришёл, когда на экране другая сессия: чужой кадр не меняется, при возврате блок у вопроса', async () => {
  const p = page();
  p.ask('x');
  await p.ctx.loadAnswers('s2');
  const shown = p.html();
  await p.reply(0, OK);
  assert.strictEqual(p.html(), shown);
  await p.ctx.loadAnswers('s1');
  assert.ok(p.html().includes('Пояснение'), p.html());
});

test('ошибка ssh, отказ команды и retry: причина на месте asking…, повтор с тем же вопросом', async () => {
  const p = page();
  p.ask('непонятно');
  p.calls[0].reject('ssh failed: Connection reset');
  await settle();
  assert.ok(p.html().includes('Connection reset') && !p.html().includes('asking…'), p.html());
  const at = () => /class="ans-retry" data-at="(\d+)"/.exec(p.html())[1];
  p.click('ans-retry', { at: at() });
  assert.strictEqual(p.calls.length, 2);
  assert.strictEqual(p.calls[1].body.ask, 'непонятно');
  assert.ok(p.html().includes('asking…') && !p.html().includes('Connection reset'));
  await p.reply(1, { ok: false, error: 'timeout', why: 'no answer in 120 s' });
  assert.ok(p.html().includes('no answer in 120 s'), p.html());
  p.click('ans-retry', { at: at() });
  await p.reply(2, { ok: false, error: 'empty' });
  assert.ok(p.html().includes('empty'), p.html());
});

/** Заголовок первого блока уточнения: `at`, развёрнут ли, подпись. */
function dhead(p) {
  const found = /class="ans-dhead" data-at="(\d+)" aria-expanded="(true|false)">([^<]*)<\/button>/.exec(p.html());
  assert.ok(found, p.html());
  return { at: found[1], open: found[2], title: found[3] };
}

test('заголовок блока сворачивает и разворачивает; второй клик двойного назад не переключает', async () => {
  const p = page();
  p.ask('x');
  await p.reply(0, OK);
  const { at, open, title } = dhead(p);
  assert.deepStrictEqual([open, title], ['true', '▾ Details: x']);
  p.click('ans-dhead', { at });
  p.click('ans-dhead', { at }, 2);
  assert.deepStrictEqual(dhead(p), { at, open: 'false', title: '▸ Details: x' });
  assert.ok(!p.html().includes('Пояснение'), p.html());
  p.click('ans-dhead', { at });
  assert.strictEqual(dhead(p).open, 'true');
  assert.ok(p.html().includes('Пояснение'), p.html());
});

test('свёрнутый asking… получает ответ и остаётся свёрнутым; свёрнутость в запрос не идёт', async () => {
  const p = page();
  p.ask('x');
  const { at } = dhead(p);
  p.click('ans-dhead', { at });
  assert.ok(!p.html().includes('asking…'), p.html());
  await p.reply(0, OK);
  assert.strictEqual(dhead(p).open, 'false');
  assert.ok(!p.html().includes('Пояснение'), p.html());
  assert.ok(p.onDisk().includes('Пояснение'), 'платный ответ не потерян');
  p.click('ans-dhead', { at });
  assert.ok(p.html().includes('Пояснение'), p.html());
  p.click('ans-dhead', { at });
  p.ask('ещё');
  assert.deepStrictEqual(p.calls[1].body.earlier, [{ ask: 'x', text: 'Пояснение' }]);
});

test('свёрнутая ошибка прячет причину и retry, развёрнутая — показывает', async () => {
  const p = page();
  p.ask('x');
  await p.reply(0, { ok: false, error: 'empty' });
  const { at } = dhead(p);
  p.click('ans-dhead', { at });
  assert.ok(!p.html().includes('ans-retry') && !p.html().includes('empty'), p.html());
  p.click('ans-dhead', { at });
  assert.ok(p.html().includes('ans-retry'), p.html());
});

test('свёрнутость переживает перезапуск; мусор в folded на диске — развёрнут', async () => {
  const p = page();
  p.ask('x');
  await p.reply(0, OK);
  const { at } = dhead(p);
  p.click('ans-dhead', { at });
  assert.strictEqual(dhead(page({ ui: p.ctx.disk })).open, 'false');
  p.click('ans-dhead', { at });
  assert.ok(!p.onDisk().includes('folded'), p.onDisk());
  assert.strictEqual(dhead(page({ ui: p.ctx.disk })).open, 'true');
  const junk = { q: 1, at: 1, qv: 'v1', ask: '', text: 'ответ', folded: 'yes' };
  const [draft] = UiState.normalizeUiState({ answersDrafts: [{ key: 's1', asks: [junk] }] }).answersDrafts;
  assert.ok(!('folded' in draft.asks[0]));
});

test('второй клик по ? того же вопроса отправляет: пустое поле — пустой ask, набранное — с ним', () => {
  const p = page();
  p.click('ans-ask', { q: '1' });
  p.click('ans-ask', { q: '1' });
  assert.deepStrictEqual(p.calls.map(c => c.body.ask), ['']);
  assert.strictEqual(p.ctx.answersDraft, null);
  assert.strictEqual(p.ctx.answersBox.hidden, true);
  p.click('ans-ask', { q: '2' });
  p.type(' что тут ');
  p.click('ans-ask', { q: '2' });
  assert.strictEqual(p.calls[1].body.ask, 'что тут');
});

test('двойной клик по ? открывает поле и сразу отправляет', () => {
  const p = page();
  p.click('ans-ask', { q: '1' });
  p.click('ans-ask', { q: '1' }, 2);
  assert.strictEqual(p.calls.length, 1);
  assert.strictEqual(p.ctx.answersDraft, null);
});

test('? другого вопроса и ? при поле своего ответа только возвращают фокус', () => {
  const p = page();
  for (const [open, q] of [[() => p.ctx.openClarify(1), '2'], [() => p.ctx.openOwn(1), '1']]) {
    open();
    p.type('не уходи');
    const focused = p.ctx.answersBox.focused;
    p.click('ans-ask', { q });
    assert.strictEqual(p.ctx.answersBox.focused, focused + 1);
    assert.strictEqual(p.ctx.answersBox.value, 'не уходи');
    assert.strictEqual(p.ctx.answersDraft.q, 1);
    p.esc();
  }
  assert.strictEqual(p.calls.length, 0);
});

test('ответ отправлен — уточнения уходят с черновиком, пришедшее позже молча отбрасывается', async () => {
  const p = page();
  p.ask('x');
  await p.reply(0, OK);
  p.ctx.openClarify(2);
  p.enter();
  p.key('KeyA', 'a');
  p.enter();
  await settle();
  assert.strictEqual(p.sent.length, 1);
  await p.reply(1, OK);
  assert.deepStrictEqual(plain(p.ctx.answersAsks.get('s1') || []), []);
  assert.strictEqual(p.onDisk(), '[]');
});

test('send.notes и send.picks с уточнениями и без них одинаковы', async () => {
  const run = async withAsk => {
    const p = page();
    if (withAsk) { p.ask('x'); await p.reply(0, OK); }
    p.key('KeyA', 'a');
    p.ctx.openOwn(2);
    p.type('свой');
    p.enter();
    p.enter();
    await settle();
    return p.sent;
  };
  const without = await run(false);
  assert.strictEqual(without.length, 1);
  assert.deepStrictEqual(await run(true), without);
});

test('не Claude и местный источник — подсказка вместо поля и кнопки', () => {
  for (const [row, hint] of [
    [{ id: 's1', vendor: 'codex', source: 'agg' }, 'details work with Claude Code sessions only'],
    [{ id: 's1', source: 'local' }, 'details need a session on the ssh server'],
  ]) {
    const p = page({ rows: [row] });
    assert.ok(!p.html().includes('ans-ask'), hint);
    p.question();
    assert.strictEqual(p.ctx.answersDraft, null);
    assert.strictEqual(p.ctx.answersState.hint, hint);
    assert.strictEqual(p.calls.length, 0);
  }
});

test('вопрос без разобранного текста спрашивать нечем', () => {
  const p = page({ frames: { s1: choices('s1', 'v1', { questions: [{ n: 1, options: opts }] }) } });
  p.question();
  assert.strictEqual(p.ctx.answersDraft, null);
  assert.strictEqual(p.ctx.answersState.hint, 'text not parsed - nothing to explain');
});

test('поле комментария к цитате уезжает за блоком и при скрытой копии вопросов внизу', async () => {
  // Узлы скрытой `.ans-again` стоят последними и меряются нулями.
  const p = page({ hidden: [{ offsetTop: 0, offsetHeight: 0, closest: () => null }] });
  p.ask('x');
  p.ctx.answersDraft = { key: 's1', quote: 'Один', at: 0 };
  p.ctx.answersBox.hidden = false;
  p.ctx.answersBox.style.top = '154px';
  p.ctx.answersAsks.get('s1').push({ ...askRecord(choices(), 1, 'y'), at: 1, text: 'раньше' });
  await p.reply(0, OK);
  assert.strictEqual(p.ctx.answersBox.style.top, '204px');
});

test('retry не шлёт второй запрос, пока по вопросу ждут, и молчит на отвеченном кадре', async () => {
  const p = page();
  p.ask('раз');
  await p.reply(0, { ok: false, error: 'timeout', why: 'no answer in 120 s' });
  const at = /class="ans-retry" data-at="(\d+)"/.exec(p.html())[1];
  p.ask('два');
  p.click('ans-retry', { at });
  assert.strictEqual(p.calls.length, 2);
  assert.strictEqual(p.ctx.answersState.hint, 'already asking');
  await p.reply(1, OK);
  p.ctx.answersState = initialState(choices('s1', 'v1', { readOnly: true }));
  p.click('ans-retry', { at });
  assert.strictEqual(p.calls.length, 2);
});

test('✎ и ? уводят фокус с Send на вопрос', () => {
  for (const name of ['openOwn', 'openClarify']) {
    const p = page();
    p.key('KeyA', 'a');
    p.key('KeyA', 'a');
    assert.strictEqual(p.ctx.answersState.onSend, true, name);
    p.ctx[name](1);
    assert.deepStrictEqual([p.ctx.answersState.current, p.ctx.answersState.onSend], [1, false], name);
  }
});

// ── уточнение выделенного (`?` по цитате) ───────────────────────────────────

const cited = (frame, quote, over = {}, near = 0) => ({ ...askRecord(frame, null, '', { quote, near }), ...over });
const shown = (list, frame) => asksFor(list, frame).length;

test('цитата держится за сообщение: version и имя сессии её не прячут, чужой текст — прячет', () => {
  const frame = choices('s1', 'v1', { message: 'Первое сообщение' });
  const bare = [cited(frame, 'Первое')];
  assert.strictEqual(shown(bare, { ...frame, version: 'v9', name: 'переименована', state: 'idle' }), 1);
  assert.strictEqual(shown(bare, { ...frame, message: 'Другое сообщение' }), 0);
  // С пунктом истории сообщение называет ключ черновика: текст мог догрузиться целиком.
  const item = { ...frame, history: { id: 'h1' } };
  assert.strictEqual(shown([cited(item, 'Первое')], { ...item, version: 'v9', message: 'Первое сообщение целиком' }), 1);
  for (const kind of [{ kind: 'dialog' }, { kind: 'none' }]) assert.strictEqual(shown(bare, { ...frame, ...kind }), 0);
});

test('блоки цитат — контейнером в конце: заголовок с цитатой до 60 знаков, экранирован', () => {
  const frame = choices('s1', 'v1', { message: 'текст' });
  const quote = `a <b> & "c"\n${'я'.repeat(80)}`;
  const html = render(initialState(frame), 0, { asks: [cited(frame, quote, { ask: 'что <i>', text: 'ответ' })], canClarify: true });
  assert.ok(html.indexOf('class="ans-quoted"') > html.indexOf('class="ans-again"'), html);
  assert.ok(html.includes(`▾ Details: «a &lt;b&gt; &amp; &quot;c&quot; ${'я'.repeat(48)}…» - что &lt;i&gt;</button>`), html);
  assert.match(html, /<div class="ans-detail" data-at="\d+">/);
  assert.ok(!render(initialState(frame), 0, { canClarify: true }).includes('ans-quoted'));
});

test('подсказка select text, ? ask — в choices и review, где можно спросить', () => {
  for (const frame of [choices(), review()]) {
    assert.ok(render(initialState(frame), 0, { canClarify: true }).includes('select text, ? ask'), frame.kind);
    assert.ok(!render(initialState(frame), 0, {}).includes('? ask'), frame.kind);
    assert.ok(!render(initialState({ ...frame, readOnly: true }), 0, { canClarify: true }).includes('? ask'), frame.kind);
  }
});

test('одинаковые слова дважды — берётся выделенное; выделенное в копии вопросов — в обеих', () => {
  const places = PickerAnswers.quotePlaces;
  // Два вопроса, текст хода; копия вопросов — те же два узла с конца.
  const texts = ['слово тут', 'ещё', 'слово там', 'слово тут', 'ещё'];
  const from = (quote, near, copy = 3) => places(texts, copy, quote, near).map(p => p.from);
  assert.deepStrictEqual(from('слово', 11), [[2, 0]], 'в тексте хода');
  assert.deepStrictEqual(from('слово', 0), [[0, 0], [3, 0]], 'в вопросе — и в копии');
  // Выделено в копии: перед «ещё» стоит весь основной текст (19) и первый узел копии (8).
  assert.deepStrictEqual(from('ещё', 19 + 8), [[1, 0], [4, 0]]);
  assert.deepStrictEqual(from('нет такого', 0), []);
  assert.deepStrictEqual(from('слово', 11, texts.length), [[2, 0]], 'копии нет');
});

/** Узел ровно с тем DOM, что спрашивает `placeQuoted`: классы и теги, соседи, вставка. */
function el(name, ...kids) {
  const node = {
    name, children: [], parentElement: null,
    is: sel => (sel.startsWith('.') ? name.split('.').slice(1).includes(sel.slice(1)) : name.split('.')[0] === sel),
    closest(list) {
      for (let n = this; n; n = n.parentElement) if (list.split(', ').some(n.is)) return n;
      return null;
    },
    classList: { contains: c => name.split('.').slice(1).includes(c) },
    get lastElementChild() { return this.children.at(-1) || null; },
    get nextElementSibling() {
      const all = this.parentElement.children;
      return all[all.indexOf(this) + 1] || null;
    },
    detach() {
      if (this.parentElement) this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1);
    },
    append(kid) { kid.detach(); kid.parentElement = this; this.children.push(kid); },
    after(other) {
      other.detach();
      other.parentElement = this.parentElement;
      const all = this.parentElement.children;
      all.splice(all.indexOf(this) + 1, 0, other);
    },
    cloneNode() { return el(name); },
  };
  kids.forEach(k => node.append(k));
  return node;
}

test('блок встаёт под место цитаты: пункт списка, абзац, код, таблица, вариант; не нашлась — в конце', () => {
  const span = el('span');
  const item = el('div.md-li', el('span.md-m'), span);
  const code = el('code');
  const pre = el('pre', code);
  const cell = el('td');
  const table = el('div.md-table', el('table', cell));
  const p = el('p');
  const opt = el('div.ans-opt');
  const question = el('div.ans-q', opt, el('div.ans-opt'));
  const copyOpt = el('div.ans-opt');
  const again = el('div.ans-again', el('div.ans-q', copyOpt));
  const message = el('div.ans-msg', p, pre, table, item);
  const nodes = [['вариант', opt], ['абзац', p], ['второй', p], ['код', code], ['ячейка', cell], ['пункт', span], ['вариант', copyOpt]]
    .map(([data, parentElement]) => ({ data, parentElement }));
  const quotes = ['вариант', 'абзац', 'абзацвторой', 'код', 'ячейка', 'пункт', 'пропавшее'];
  const asks = quotes.map((quote, i) => ({ at: i + 1, quote, near: 0 }));
  const box = el('div.ans-quoted', ...asks.map(() => el('div.ans-detail')));
  const blocks = [...box.children];
  const root = el('div', question, message, again, box);
  const ctx = {
    window: { PickerAnswers },
    quotedNow: () => asks,
    answersTextNodes: () => nodes,
    answersBody: { querySelector: sel => blocks[Number(/data-at="(\d+)"/.exec(sel)[1]) - 1] },
  };
  vm.createContext(ctx);
  vm.runInContext(['quotedPlaces', 'placeQuoted'].map(sourceOf).join('\n'), ctx);
  ctx.placeQuoted();
  const names = node => node.children.map(n => (blocks.includes(n) ? blocks.indexOf(n) + 1 : n.name));
  assert.deepStrictEqual(names(question), ['div.ans-opt', 1, 'div.ans-opt']);
  // Два куска одного абзаца — по порядку, выделение через два куска — по его концу.
  assert.deepStrictEqual(names(message), ['p', 2, 3, 'pre', 4, 'div.md-table', 5, 'div.md-li']);
  assert.deepStrictEqual(names(span), [6]);
  assert.deepStrictEqual(names(box), [7]);
  assert.deepStrictEqual(again.children[0].children.map(n => n.name), ['div.ans-opt', 'div.ans-detail'], 'и в копии вопросов');
  assert.strictEqual(root.children.length, 4);
});

test('текст блока, перенесённого в ход, в цитируемое не идёт', () => {
  const area = el('div.ans-msg');
  const inBlock = el('div.ans-detail');
  area.append(inBlock);
  const texts = [{ data: 'ход', parentElement: area }, { data: 'уточнение', parentElement: inBlock }];
  let i = 0;
  const ctx = {
    answersBody: { querySelectorAll: () => [area] },
    NodeFilter: { SHOW_TEXT: 4 },
    document: { createTreeWalker: () => ({ nextNode: () => texts[i++] || null }) },
  };
  vm.createContext(ctx);
  vm.runInContext(sourceOf('answersTextNodes'), ctx);
  assert.deepStrictEqual(plain(ctx.answersTextNodes().map(n => n.data)), ['ход']);
});

/** «Выделить» на странице: вёрстка подставная, поэтому подменяется сам `selectedQuote`. */
const select = (p, quote, at = 0) => {
  p.ctx.selectedQuote = () => (quote ? { quote, at, range: { getBoundingClientRect: () => ({ top: 0, bottom: 20 }) } } : null);
};

test('? с выделением: то же поле, в команду идёт цитата без номера и вариантов', async () => {
  const p = page();
  select(p, 'один <кусок>', 3);
  p.question();
  assert.strictEqual(p.ctx.answersBox.placeholder, 'Ask about the selected text - Enter asks, Shift+Enter new line, Esc cancels');
  assert.strictEqual(p.ctx.answersBox.ariaLabel, 'Ask about the selected text');
  p.type('что это');
  p.pause();
  assert.strictEqual(p.onDisk(), '[]', 'набранное — не комментарий');
  p.enter();
  assert.deepStrictEqual(p.calls[0].body, { question: 'Человек читает твоё сообщение и выделил в нём:\n«один <кусок>»', ask: 'что это', earlier: [] });
  assert.deepStrictEqual(plain(p.ctx.answersState.picks), []);
  assert.ok(p.html().includes('Details: «один &lt;кусок&gt;» - что это') && p.html().includes('asking…'), p.html());
  await p.reply(0, OK);
  assert.ok(p.html().includes('Пояснение'), p.html());
  assert.deepStrictEqual(plain(p.ctx.answersNotes.get('s1') || []), []);
});

test('? без выделения: в choices — вопрос, в review — подсказка; с выделением review спрашивает', async () => {
  const p = page();
  select(p, '');
  p.question();
  assert.match(p.ctx.answersBox.placeholder, /details on 1/);
  p.esc();
  await p.ctx.loadAnswers('s2');
  p.question();
  assert.strictEqual(p.ctx.answersDraft, null);
  assert.strictEqual(p.ctx.answersState.hint, 'select text first');
  select(p, 'Готово');
  p.question();
  assert.strictEqual(p.ctx.answersState.hint, '', 'подсказка снята');
  p.enter();
  assert.strictEqual(p.calls[0].id, 's2');
  assert.strictEqual(p.calls[0].body.ask, '');
});

test('две цитаты и повторный вопрос: earlier только свой, вопрос его не видит', async () => {
  const p = page();
  const about = async (quote, ask, i) => { select(p, quote); p.ask(ask); await p.reply(i, { ...OK, text: `про ${ask}` }); };
  await about('первая', 'раз', 0);
  await about('вторая', 'два', 1);
  select(p, 'первая');
  p.ask('три');
  assert.deepStrictEqual(p.calls[2].body.earlier, [{ ask: 'раз', text: 'про раз' }]);
  p.question();
  assert.strictEqual(p.ctx.answersDraft, null);
  assert.strictEqual(p.ctx.answersState.hint, 'already asking');
  select(p, '');
  p.ask('по вопросу');
  assert.deepStrictEqual(p.calls[3].body.earlier, []);
});

test('цитата: перезапуск и свёрнутость, retry, отправка без неё', async () => {
  const p = page();
  select(p, 'кусок', 5);
  p.ask('x');
  await p.reply(0, { ok: false, error: 'empty' });
  p.click('ans-retry', { at: /class="ans-retry" data-at="(\d+)"/.exec(p.html())[1] });
  assert.deepStrictEqual(p.calls[1].body, p.calls[0].body);
  await p.reply(1, OK);
  const { at } = dhead(p);
  p.click('ans-dhead', { at });
  const again = page({ ui: p.ctx.disk });
  assert.deepStrictEqual(dhead(again), { at, open: 'false', title: '▸ Details: «кусок» - x' });
  assert.strictEqual(again.ctx.answersAsks.get('s1')[0].near, 5);
  select(p, '');
  p.key('KeyA', 'a');
  p.key('KeyA', 'a');
  p.enter();
  await settle();
  assert.deepStrictEqual(Object.keys(p.sent[0]).sort(), ['id', 'picks', 'version']);
  assert.strictEqual(p.onDisk(), '[]');
});
