// Стенд режима ответов с карточками сообщений: функции из sessions.html в vm,
// тем же приёмом, что в answers-drafts.test.js. Им пользуются
// answers-message-send.test.js и answers-message-page.test.js.
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const NO_SUGGEST = require('./no-suggest');

const PickerAnswers = require('../frontend-src/picker-answers.js');
const PickerMessages = require('../frontend-src/picker-messages.js');
const UiState = require('../frontend-src/ui-state.js');
const ActionHotkey = require('../frontend-src/action-hotkey.js');
const AnswersLog = require('../frontend-src/answers-log.js');
const Deck = require('../frontend-src/deck.js');
const Features = require('../frontend-src/features.js');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

const FUNCTIONS = [
  'notesNow', 'sendingThis', 'openDraft', 'placeBox', 'writeReply', 'closeDraft', 'finishDraft', 'draftKeydown',
  'guardFieldKeys', 'replyKeydown', 'typeReply', 'withDrafts', 'answersPaged', 'loadAnswers', 'revealReply', 'sendAnswers',
  'applyAnswers', 'answersKeydown', 'answersClick', 'answersMouseDown', 'syncReplyBox', 'goToNeighbour', 'lastInQueue',
  'refreshAnswers', 'withOpenNote', 'carriedKeys', 'moveDraftText', 'flushAnswersDrafts', 'keepDraft', 'keepDraftSoon',
  'typeNote', 'restoreAnswersDrafts', 'saveUi', 'annotateSelection', 'selectedQuote', 'openOwn', 'deckField', 'onDeck',
  // Карточки сообщений.
  'cardChat', 'flightOf', 'cardHost', 'cardRefusal', 'cardsNow', 'originalOf', 'findCard', 'setCard', 'putCard', 'cardCounts',
  'recountCards', 'messageCardHtml', 'openCardEdit', 'typeCardEdit', 'editedCard', 'closeCardEdit', 'cardEditKeydown', 'cardBlurred',
  'placeCardEdit', 'targetsAsk', 'foundOf', 'retireMarks', 'lookupTargets',
  'cardClick', 'cardDblClick', 'cardAct', 'cardSelection', 'cardKey', 'addQuote', 'pickedWord', 'placeRewriteBox', 'growBox', 'editSlot', 'rewriteCard', 'checkCard', 'sendCard',
  'notesWith', 'cardOutbox', 'markReported', 'followDrafts',
];

const plain = v => JSON.parse(JSON.stringify(v));
const flush = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise(resolve => setImmediate(resolve)); };
const rect = () => ({ top: 0, bottom: 10, left: 0, width: 100 });

const CHAT = { title: 'Team chat', chat: '@team', topic: null, chatId: -100500 };
const block = text => '```message\n' + text + '\n```';
const SID = 'b5a54ce3-a022-4c9a-aa91-e306d75bdc76';
const review = (text = `Черновик:\n\n${block('Hello')}`, over = {}) => ({
  version: 'r1', id: SID, name: 's', state: 'idle', kind: 'review', text, notesOk: true, waiting: [{ id: SID }], ...over,
});
const choices = (message = `Черновик:\n\n${block('Hello')}`, over = {}) => ({
  version: 'v1', id: SID, name: 's', state: 'question', kind: 'choices', notesOk: true, message, waiting: [{ id: SID }],
  questions: [{ n: 1, text: 'Отправить? (ок)', options: [{ letter: 'a', text: 'Да' }, { letter: 'b', text: 'Нет' }] }], ...over,
});

const key = (code, k, mods = {}) => {
  const e = { code, key: k, prevented: false, ...mods };
  e.preventDefault = () => { e.prevented = true; };
  return e;
};

/** Узел, как его увидит обработчик: `closest` отвечает на свой класс. */
const node = (cls, dataset = {}) => {
  const el = { dataset, style: {}, classList: { contains: c => c === cls }, getBoundingClientRect: rect };
  el.closest = sel => (sel.split(', ').includes(`.${cls}`) ? el : null);
  return el;
};

/** Ушедшее по ssh без ответа: тест отпускает его сам. */
function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

function page(frame = review(), over = {}) {
  const calls = [];
  const notices = [];
  const timers = [];
  const box = () => ({ value: '', hidden: true, style: {}, focus: () => {}, scrollIntoView: () => {} });
  let messageId = 0;
  const ctx = {
    window: {
      PickerAnswers, PickerMessages, ActionHotkey, UiState, AnswersLog, Deck, Features,
      getSelection: () => ({ removeAllRanges: () => {}, toString: () => '' }),
    },
    document: { activeElement: null },
    CONFIG: { annotateKey: 'Alt+Q', answersAfterSend: 'stay', sshHost: 'agg', autoCompact: {} },
    answersState: PickerAnswers.initialState(frame),
    answersByHotkey: false, answersSeq: 0, answersLog: null, answersBusy: false, answersReopening: new Set(),
    answersEnding: false, answersDone: new Set(), falseCallFailed: '',
    answersNotes: new Map(), answersPicks: new Map(), answersReplies: new Map(), answersCarry: new Set(),
    answersAsks: new Map(), answersAllowed: new Map(), answersCompacted: new Map(),
    answersCards: new Map(), answersCardEdit: null, answersFlights: new Set(),
    answersDeckPress: false,
    answersDrafts: [], answersDirty: new Set(), answersSaveTimer: 0,
    setTimeout: fn => timers.push(fn),
    clearTimeout: n => { if (n) timers[n - 1] = null; },
    disk: {},
    ROLE: 'answers', sortMode: 'recent', uiToggles: {}, fullscreen: false, collapsed: {}, order: {}, hidden: {}, tree: false,
    cards: false, wideSplit: 'equal', answersZoom: 100, pin: 'off', askUi: {}, childRows: 'full', phonePrefs: {},
    answersDraft: null, answersLastOpt: null,
    answersBox: box(), answersReply: box(), answersMedit: box(), answersRoom: { textContent: '' },
    answersBody: { querySelector: () => node('ans-q') },
    answersPanel: { querySelector: () => null, getBoundingClientRect: rect, scrollTop: 0 },
    shownQuestions: () => ({ querySelector: () => ({ getBoundingClientRect: rect, scrollIntoView: () => {} }) }),
    placeQuoted: () => {}, paintNotes: () => {}, focusSearch: () => {}, leaveAnswers: () => {},
    showNotice: msg => notices.push(msg),
    shownModeAndQuery: () => ({ mode: 'answers' }),
    answersRow: () => ctx.row,
    row: { telegram: { ...CHAT } },
    phone: false,
    onPhone: () => ctx.phone,
    deckReport: () => {}, renderKeeping: () => {},
    deckSeq: 0, menuOpen: false, infoOpen: false, keysOpen: false, commentOpen: false, taskStatusMenu: '', taskStatusKey: () => 'task',
    frames: { [frame.id]: frame },
    // Кадр после отправки тот же: по нему тесты смотрят на карточку.
    press: { result: 'sent', frame },
    // Ответы команд: значение или функция от тела.
    telegram: () => ({ ok: true, messageId: ++messageId, title: ctx.row?.telegram?.title, replayed: false }),
    rewrite: { ok: true, text: 'Hi' },
    answersTargets: new Map(),
    // `telegram resolve`: `to: null` — подключённый чат, прочим — свой id на пункт.
    resolve: call => ({
      ok: true,
      items: call.body.items.map((i, n) => ({
        ok: true, chatId: i.to === null ? ctx.row.telegram.chatId : 555 + n, topic: i.topic ?? null,
        title: i.to === null ? ctx.row.telegram.title : `Person ${n}`, username: i.to ? i.to.replace('@', '') : null,
        kind: 'user', members: null,
        reply: i.reply && { id: i.reply, author: 'Марина', date: '2026-12-23T14:05:00', text: 'Можно срок?' },
      })),
    }),
    invoke: async (cmd, args) => {
      if (cmd === 'answers_frame') return ctx.frames[args.id];
      if (cmd === 'save_ui') { ctx.disk = { ...ctx.disk, ...plain(args.ui) }; return null; }
      const call = { cmd, ...plain(args || {}) };
      if (typeof call.body === 'string') call.body = JSON.parse(call.body);
      // Что лежало на диске в миг вызова.
      call.disk = plain(ctx.disk);
      calls.push(call);
      if (cmd === 'telegram_send') return typeof ctx.telegram === 'function' ? ctx.telegram(call) : ctx.telegram;
      if (cmd === 'rewrite_message') return typeof ctx.rewrite === 'function' ? ctx.rewrite(call) : ctx.rewrite;
      if (cmd === 'telegram_resolve') return typeof ctx.resolve === 'function' ? ctx.resolve(call) : ctx.resolve;
      return ctx.press;
    },
    ...over,
  };
  vm.createContext(ctx);
  ctx.showLast = () => {};
  vm.runInContext(FUNCTIONS.map(sourceOf).join('\n') + '\nfunction render() { syncReplyBox(); placeRewriteBox(); }' + NO_SUGGEST, ctx, { filename: 'sessions.html' });
  ctx.answersState = ctx.withDrafts(ctx.answersState);

  const press = (code, k, mods) => ctx.answersKeydown(key(code, k, mods));
  const enter = mods => press('Enter', 'Enter', mods);
  const click = (cls, dataset = {}, detail = 1) => ctx.answersClick({ detail, target: node(cls, dataset) });
  /** Кнопка карточки `act` блока `n`. */
  const act = (name, n = 0) => click('ans-mact', { act: name, block: String(n) });
  const mark = n => act('mark', n);
  const sends = () => calls.filter(c => c.cmd === 'telegram_send');
  const presses = () => calls.filter(c => c.cmd === 'answers_press');
  const lookups = () => calls.filter(c => c.cmd === 'telegram_resolve');
  const card = (n = 0) => plain(ctx.cardsNow()[n]);
  /** Тот же кадр заново, как после `answers_frame`. */
  const load = async (next = frame) => { ctx.frames[next.id] = next; await ctx.loadAnswers(next.id); };
  const html = () => PickerAnswers.render(ctx.answersState, 0, { messageCard: ctx.messageCardHtml });
  const pause = () => timers.splice(0).forEach(fn => fn && fn());
  return { ctx, calls, notices, press, enter, click, act, mark, sends, presses, lookups, card, load, html, pause };
}

module.exports = { page, review, choices, block, node, key, deferred, flush, plain, CHAT, SID };
