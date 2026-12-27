// Хоткей ответов, нажатый в окне сессии: кадр этой сессии приходит с
// `active: true`, пикер сначала ставит ей «непросмотрено», а потом перечитывает
// кадр — `waiting` уже с ней.
//
// Функции страницы вычитываются из sessions.html и исполняются в vm — тем же
// приёмом, что в answers-include-seen.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PickerAnswers = require('../frontend-src/picker-answers.js');
const SessionWindows = require('../frontend-src/session-windows.js');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

const plain = v => JSON.parse(JSON.stringify(v));
const frame = (extra = {}) => ({
  version: 'v1', id: 's1', kind: 'review', text: 'Готово.', notesOk: true, waiting: [], ...extra,
});
const SEEN = { id: 's1', agentSeen: true, lastActivity: 1000 };

/** Страница с настоящими loadAnswers, unreadActive, refreshAnswers и markUnread. */
function page({ first = frame({ active: true }), rows = [SEEN], unreadError = null } = {}) {
  const log = { calls: [], notices: [] };
  const ctx = {
    window: { PickerAnswers, SessionWindows, AnswersLog: require('../frontend-src/answers-log.js') },
    CONFIG: { answersIncludeSeen: true, windowHost: 'win' },
    answersState: PickerAnswers.errorState('Loading…'),
    answersSeq: 0,
    answersLog: null, askingFull: null, answersBusy: false, answersReopening: new Set(),
    answersEnding: false,
    answersDraft: null,
    answersPicks: new Map(),
    answersReplies: new Map(), answersCarry: new Set(),
    answersPanel: { scrollTop: 0 },
    lastState: { sessions: [] },
    rowsOf: () => rows,
    localUnread: {},
    markSeen: () => Promise.resolve(),
    regroup: () => {},
    managerReachable: () => true,
    managerHttpHere: () => 'win:9722',
    syncReplyBox: () => {},
    closeDraft: () => {},
    render: () => {},
    showNotice: text => log.notices.push(text),
    error: '',
    invoke: async (cmd, args) => {
      log.calls.push([cmd, plain(args)]);
      if (cmd === 'unread_session') {
        if (unreadError) throw unreadError;
        return null;
      }
      return args.id ? frame() : first;
    },
  };
  vm.createContext(ctx);
  ctx.showLast = () => {};
  vm.runInContext(['loadAnswers', 'unreadActive', 'refreshAnswers', 'carriedKeys', 'moveDraftText', 'withDrafts', 'answersPaged', 'markUnread', 'sendMark', 'answersRow']
    .map(sourceOf).join('\n'), ctx, { filename: 'sessions.html' });
  const commands = () => log.calls.map(([cmd]) => cmd);
  return { ctx, log, commands };
}

test('frameArgs несёт active только по просьбе', () => {
  assert.deepStrictEqual(PickerAnswers.frameArgs(null, true, true), { id: null, includeSeen: true, active: true });
  assert.deepStrictEqual(PickerAnswers.frameArgs(null, true), { id: null, includeSeen: true, active: false });
});

// «Просмотрено» строки не спрашивается: она из последнего опроса и отстаёт —
// `focusedAt` сигнал трекера не будит. Прочитал ответ в окне, сразу нажал
// хоткей: строка ещё говорит «не видел», а менеджер уже в ждущие не берёт.
test('wantsUnread: кадр окна и строка есть, что бы она ни помнила о взгляде', () => {
  assert.strictEqual(PickerAnswers.wantsUnread(frame({ active: true }), SEEN), true);
  assert.strictEqual(PickerAnswers.wantsUnread(frame(), SEEN), false);
  assert.strictEqual(PickerAnswers.wantsUnread(frame({ active: true }), undefined), false);
  assert.strictEqual(PickerAnswers.wantsUnread(frame({ active: true }), { id: 's1', agentSeen: false }), true);
  assert.strictEqual(PickerAnswers.wantsUnread(null, SEEN), false);
  // Кадр работающей сессии (`none`) «непросмотрено» не ставит.
  assert.strictEqual(PickerAnswers.wantsUnread(frame({ active: true, kind: 'none' }), SEEN), false);
  assert.strictEqual(PickerAnswers.wantsUnread(frame({ active: true, kind: 'choices' }), SEEN), true);
});

test('хоткей просит кадр окна, остальные входы — нет', () => {
  const asked = [];
  const ctx = {
    ROLE: 'answers',
    window: { PickerAnswers },
    answersByHotkey: false,
    answersState: null,
    answersDone: new Set(), falseCallFailed: '',
    search: { value: '/a ' },
    shownModeAndQuery: () => ({ mode: 'answers' }),
    showMode: () => {},
    loadAnswers: (id, opts) => asked.push(plain([id, opts])),
  };
  vm.createContext(ctx);
  vm.runInContext(sourceOf('openAnswers'), ctx, { filename: 'sessions.html' });
  vm.runInContext('openAnswers(null, { byHotkey: true }); openAnswers(null); openAnswers("s2")', ctx);
  assert.deepStrictEqual(asked, [
    [null, { active: true }], [null, { active: false }], ['s2', { active: false }],
  ]);
});

test('сессии окна — «непросмотрено», затем кадр по id', async () => {
  const p = page();
  await p.ctx.loadAnswers(null, { active: true });
  assert.deepStrictEqual(p.commands(), ['answers_frame', 'unread_session', 'answers_frame']);
  assert.deepStrictEqual(p.log.calls[0][1], { id: null, includeSeen: true, active: true });
  assert.strictEqual(p.log.calls[1][1].id, 's1');
  assert.deepStrictEqual(p.log.calls[2][1], { id: 's1', includeSeen: true, active: false });
  assert.strictEqual(p.ctx.answersState.frame.id, 's1');
  assert.strictEqual(p.ctx.answersState.hint, '');
});

// При показе окна список ещё едет (`full` → `state_now`): по прежней строке не решать.
test('unread ждёт полный список и берёт строку из него', async () => {
  const rows = [];
  const p = page({ rows });
  let arrive;
  p.ctx.askingFull = new Promise((resolve) => { arrive = () => { rows.push(SEEN); resolve(); }; });
  const done = p.ctx.loadAnswers(null, { active: true });
  await new Promise(setImmediate);
  assert.deepStrictEqual(p.commands(), ['answers_frame']);
  arrive();
  await done;
  assert.deepStrictEqual(p.commands(), ['answers_frame', 'unread_session', 'answers_frame']);
});

// Версия кадра от `active` и отметки не зависит: перечитывание по id приносит
// ту же, а `waiting` — уже с этой сессией. По нему ходит Tab.
test('после unread waiting обновляется и при той же версии кадра', async () => {
  const p = page({ first: frame({ active: true, waiting: [{ id: 's2' }] }) });
  const send = p.ctx.invoke;
  p.ctx.invoke = async (cmd, args) => (cmd === 'answers_frame' && args.id
    ? frame({ waiting: [{ id: 's2' }, { id: 's1' }] })
    : send(cmd, args));
  await p.ctx.loadAnswers(null, { active: true });
  assert.deepStrictEqual(plain(p.ctx.answersState.frame.waiting), [{ id: 's2' }, { id: 's1' }]);
});

test('строки у сессии нет — unread не шлётся, кадр показан', async () => {
  const p = page({ rows: [] });
  await p.ctx.loadAnswers(null, { active: true });
  assert.deepStrictEqual(p.commands(), ['answers_frame']);
  assert.strictEqual(p.ctx.answersState.frame.id, 's1');
});

test('отставшая строка «не просмотрено» unread не отменяет', async () => {
  const p = page({ rows: [{ ...SEEN, agentSeen: false }] });
  await p.ctx.loadAnswers(null, { active: true });
  assert.deepStrictEqual(p.commands(), ['answers_frame', 'unread_session', 'answers_frame']);
});

test('отказ unread — в статус, кадр остаётся и не перечитывается', async () => {
  const p = page({ unreadError: 'manager is down' });
  await p.ctx.loadAnswers(null, { active: true });
  assert.deepStrictEqual(p.commands(), ['answers_frame', 'unread_session']);
  assert.deepStrictEqual(p.log.notices, ['Mark unread failed: manager is down']);
  assert.strictEqual(p.ctx.answersState.frame.id, 's1');
});

test('ушли с кадра, пока шёл unread, — чужой кадр не перечитывается', async () => {
  const p = page();
  const send = p.ctx.invoke;
  p.ctx.invoke = async (cmd, args) => {
    // Tab во время отправки: следующий запрос кадра увёл номер вперёд.
    if (cmd === 'unread_session') p.ctx.answersSeq++;
    return send(cmd, args);
  };
  await p.ctx.loadAnswers(null, { active: true });
  assert.deepStrictEqual(p.commands(), ['answers_frame', 'unread_session']);
});
