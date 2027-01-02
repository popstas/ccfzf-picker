// Роли страницы: одна sessions.html на три окна (picker, ask, answers).
// Функции вычитываются из страницы и исполняются в vm, как в
// hide-before-request.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

function run(ctx, ...names) {
  ctx.phoneList ||= () => false;
  vm.createContext(ctx);
  vm.runInContext(names.map(sourceOf).join('\n'), ctx);
  return ctx;
}

test('отметки соседнего окна заменяют карты, и следующая запись их несёт', async () => {
  const saved = [];
  const ctx = run({
    ROLE: 'picker', seen: {}, localUnread: {}, snoozeState: null,
    window: { SessionSnooze: { normalizeSnoozeState: (s) => s }, __TAURI__: null },
    invoke: (cmd, args) => { saved.push([cmd, args]); return Promise.resolve(); },
    scheduleSnoozeTimer: () => {}, regroup: () => {}, resendWindowSets: () => {},
  }, 'applyMarks', 'markSeen', 'tellMarks');
  ctx.applyMarks({ from: 'answers', seen: { s1: 100 }, localUnread: {}, snooze: {} });
  await ctx.markSeen('s2', 200);
  assert.deepStrictEqual({ ...saved[0][1].seen }, { s1: 100, s2: 200 });
});

test('своё событие отметок пропускается', () => {
  const ctx = run({
    ROLE: 'picker', seen: { s1: 1 }, localUnread: {}, snoozeState: null,
    window: { SessionSnooze: { normalizeSnoozeState: (s) => s } },
    scheduleSnoozeTimer: () => {}, regroup: () => {}, resendWindowSets: () => {},
  }, 'applyMarks');
  ctx.applyMarks({ from: 'picker', seen: {}, localUnread: {}, snooze: {} });
  assert.deepStrictEqual(ctx.seen, { s1: 1 });
});

test('отложенные по часам пишет только окно списка', () => {
  const written = [];
  const ctx = (role) => run({
    ROLE: role, CONFIG: { stale: {} }, snoozeState: {}, lastState: {},
    window: { SessionSnooze: {
      SNOOZE_BLINK_TTL_SEC: 60, advanceSnooze: () => ({ changed: true, state: {} }),
      wakeByEvents: state => ({ state, changed: false }),
      applyRequests: state => ({ state, changed: false, appliedIds: [] }),
    } },
    saveSnoozeState: () => written.push(role), scheduleSnoozeTimer: () => {},
    regroup: () => {}, resendWindowSets: () => {},
  }, 'advanceSnoozeNow', 'onPhone').advanceSnoozeNow({ silent: true });
  ctx('picker'); ctx('answers'); ctx('ask');
  assert.deepStrictEqual(written, ['picker']);
});

const PickerAnswers = require('../frontend-src/picker-answers.js');
const flush = () => new Promise(resolve => setImmediate(resolve));
const calls = () => {
  const list = [];
  const invoke = (cmd, args) => { list.push([cmd, args && JSON.parse(JSON.stringify(args))]); return Promise.resolve(); };
  return { list, invoke };
};

test('Answer из списка: просьба открыть окно, кадр список не спрашивает', () => {
  const { list, invoke } = calls();
  const ctx = run({ ROLE: 'picker', invoke }, 'openAnswers');
  ctx.openAnswers('s1');
  ctx.openAnswers();
  assert.deepStrictEqual(list, [['open_answers', { id: 's1' }], ['open_answers', { id: null }]]);
});

test('`/a` в поиске списка: окно Answer и пустая строка поиска', () => {
  const { list, invoke } = calls();
  const ctx = run({
    ROLE: 'picker', invoke, active: 3, selectionReset: false, searchHides: () => true, paintSearch: () => {}, CONFIG: {}, search: { value: '/a ' },
    shownModeAndQuery: () => ({ mode: ctx.search.value.startsWith('/a') ? 'answers' : 'sessions', query: '' }),
    regroup: () => {},
  }, 'onSearchInput', 'openAnswers');
  ctx.onSearchInput();
  assert.deepStrictEqual(list, [['open_answers', { id: null, focusOnly: true }]]);
  assert.strictEqual(ctx.search.value, '');
});

test('answers-open по другой сессии грузит её, комментарий прежней остаётся', async () => {
  const { list } = calls();
  const review = id => ({ version: 'v', id, name: id, state: 'idle', at: 1, kind: 'review', text: 't', notesOk: true, waiting: [] });
  const ctx = run({
    ROLE: 'answers', CONFIG: { answersIncludeSeen: false }, window: { PickerAnswers, getSelection: () => ({ removeAllRanges() {} }) },
    answersState: PickerAnswers.initialState(review('s1')), answersSeq: 0, answersLog: null, answersBusy: false, answersReopening: new Set(), answersDone: new Set(), falseCallFailed: '',
    answersDraft: { key: 's1', note: null, quote: 'q', at: 0 }, answersBox: { value: 'мой', hidden: false },
    answersNotes: new Map(), answersPicks: new Map(), answersReplies: new Map(), answersCarry: new Set(),
    keepDraft: () => {}, focusSearch: () => {}, syncReplyBox: () => {}, render: () => {}, showMode: () => {}, showLast: () => {},
    shownModeAndQuery: () => ({ mode: 'answers' }),
    invoke: (cmd, args) => { list.push([cmd, args.id, args.active]); return Promise.resolve(review(args.id)); },
  }, 'onAnswersOpen', 'openAnswers', 'loadAnswers', 'carriedKeys', 'moveDraftText', 'withDrafts', 'answersPaged', 'closeDraft', 'withOpenNote');
  ctx.onAnswersOpen({ id: 's2', byHotkey: false });
  await flush();
  assert.deepStrictEqual(list, [['answers_frame', 's2', false]]);
  assert.strictEqual(ctx.answersState.frame.id, 's2');
  assert.strictEqual(ctx.answersNotes.get('s1')[0].comment, 'мой');
});

test('в окнах ask и answers наборы окон, проектный хоткей и Reopen не шлют ничего', async () => {
  for (const role of ['ask', 'answers']) {
    // Пустой контекст: любой шаг дальше проверки роли — ReferenceError.
    const ctx = run({ ROLE: role }, 'sendWindowSets', 'openProjectHotkey', 'requestReopenDisconnected');
    ctx.sendWindowSets({});
    await ctx.openProjectHotkey({});
    ctx.requestReopenDisconnected();
  }
});

test('pin-changed красит кнопку в каждом окне, файл пишет только список', () => {
  for (const role of ['picker', 'ask', 'answers']) {
    const done = [];
    const ctx = run({
      ROLE: role, pin: 'once', paintToggles: () => done.push('paint'), saveUi: () => done.push('save'),
    }, 'onPinChanged');
    ctx.onPinChanged('off');
    assert.strictEqual(ctx.pin, 'off');
    assert.deepStrictEqual(done, role === 'picker' ? ['paint', 'save'] : ['paint'], role);
  }
});

test('в окнах ask и answers render список не рисует', () => {
  const ctx = run({
    ROLE: 'ask', window: { ProjectList: { markHotkeysTaken() {} } }, rows: [], projectRows: [], hotkeysTaken: [],
    CONFIG: {}, transcriptSearch: { reset() {} }, answersState: null, notice: '', error: 'boom', followSelection: () => () => {},
    shownModeAndQuery: () => ({ mode: 'sessions', query: '' }),
    answersRoot: { querySelector: () => null, style: {} }, list: { style: {} }, message: { style: {} },
  }, 'render');
  ctx.render();
  assert.strictEqual(ctx.list.style.display, 'none');
  assert.strictEqual(ctx.message.textContent, 'boom');
});

test('показ: список начинает с чистой строки, ask и answers своё не трогают и перечитывают ui.json', () => {
  const shown = (role) => {
    const done = [];
    const noop = () => {};
    const ctx = run({
      ROLE: role, openTails: new Set(), search: { value: '/a ', focus: noop, select: noop }, rows: [1], error: '',
      active: 5, selectionReset: false, activePanel: 'x', hoverProjectCwd: 'x', message: {},
      document: { body: { classList: { remove: noop } } },
      invoke: () => Promise.resolve(), applyUsage: noop, paintUsage: noop, closeMenu: noop, closeInfo: noop, lettersFeed: { refresh: noop, stop: noop }, lettersPop: { leave: noop },
      closeKeys: noop, advanceSnoozeNow: () => false, render: noop, refreshBell: noop, paintSearch: noop,
      reloadUi: () => done.push('ui'),
    }, 'beginShow');
    ctx.beginShow();
    return [ctx.search.value, done.length];
  };
  assert.deepStrictEqual(shown('picker'), ['', 0]);
  assert.deepStrictEqual(shown('answers'), ['/a ', 1]);
  assert.deepStrictEqual(shown('ask'), ['/a ', 1]);
});

test('страница подписана только на события своего окна и выбор строки шлёт только из списка', () => {
  // `event.listen` получает и `emit_to` соседних окон (цель Any).
  assert.doesNotMatch(SESSIONS_HTML, /const \{ listen \} = window\.__TAURI__\.event/);
  assert.match(SESSIONS_HTML, /getCurrentWebviewWindow\(\);\s*const listen = \(name, handler\) => own\.listen\(name, handler\);/);
  assert.match(SESSIONS_HTML, /createSelectionSync\(\s*id => \(ROLE === 'picker' \? invoke\('set_picker_selection'/);
});

test('клавиши списка в окнах ask и answers не работают', () => {
  assert.match(SESSIONS_HTML, /ROLE !== 'picker' && plainCtrl && \/\^Key\[PLHFJ\]\$\/\.test\(e\.code\)/);
});

test('выданное имя и его снятие доходят до соседних окон', () => {
  const sent = [];
  const page = (role) => run({
    ROLE: role, issuedNames: new Map(), ISSUED_TTL_MS: 60_000, lastSessions: [],
    window: {
      SessionName: { liveSessionNames: () => [] },
      __TAURI__: { event: { emit: (name, payload) => { sent.push([name, JSON.parse(JSON.stringify(payload))]); return Promise.resolve(); } } },
    },
  }, 'issueName', 'applyIssuedName', 'takenSessionNames');
  const ask = page('ask');
  const picker = page('picker');
  const taken = () => [...picker.takenSessionNames()];
  ask.issueName('picker-snooze');
  assert.strictEqual(sent[0][0], 'name-issued');
  picker.applyIssuedName(sent[0][1]);
  assert.deepStrictEqual(taken(), ['picker-snooze']);
  ask.issueName('picker-snooze', false);
  picker.applyIssuedName(sent[1][1]);
  assert.deepStrictEqual(taken(), []);
  // Своё эхо не воскрешает только что снятое имя.
  ask.applyIssuedName(sent[0][1]);
  assert.deepStrictEqual([...ask.takenSessionNames()], []);
  assert.match(SESSIONS_HTML, /await listen\('name-issued', \(event\) => applyIssuedName\(event\.payload\)\);/);
  assert.strictEqual(SESSIONS_HTML.match(/issuedNames\.set\(/g).length, 2, 'имя занято мимо issueName — соседи не узнают');
});

/** `e` окна Answer: настоящие openFromAnswers, openSession и дороги открытия. */
function opening({ role = 'answers', action = 'local', command = { argv: ['t'], destructive: false }, fail = '', ssh = 'host', row = {}, pin = 'off', menu = [], vendor = { name: 'Codex' }, ok = false, polls = [], spawnError = '' } = {}) {
  const log = { invoked: [], notices: [], asked: [], entered: [], left: 0 };
  const session = { id: 's1', kind: 'session', cwd: '/x', ...row };
  const ctx = run({
    ROLE: role, pin, CONFIG: { sshHost: ssh, caps: {} }, PICKER_OS: 'windows', error: '',
    window: {
      OpenStrategy: {
        chooseOpenStrategy: () => 'takeover', buildOpenCommand: () => command,
        pathProblem: () => 'path with ; is refused',
        killCommand: r => ['kill', r.pid],
      },
      OpenTransport: { chooseEnterAction: (r) => { log.entered.push(r); return action; }, rowProjectDir: r => r.cwd, chooseOpenTransport: () => 'manager' },
      Vendors: { vendorOf: () => vendor },
      SessionActions: { availableActions: () => menu },
    },
    answersRow: () => session,
    leaveAnswers: () => { log.left++; },
    rowCanFocus: () => true, openManagerHere: () => ({}), managerReachable: () => true,
    managerBase: () => 'b', managerHttpHere: () => 'h', focusBase: () => 'b', focusHttp: () => 'h',
    sessionName: r => r.id, sourceLabel: () => 'host',
    currentTerminal: async () => ({}), helperPath: async () => '', helperNeeded: () => false, helperError: '',
    confirm: text => { log.asked.push(text); return ok; },
    closingSessions: new Set(), setTimeout: fn => fn(),
    markSeen: async () => {}, render: () => {}, inBackground: () => false,
    answersReopening: new Set(),
    showNotice: text => log.notices.push(text),
    invoke: async (cmd, args) => {
      log.invoked.push([cmd, args && JSON.parse(JSON.stringify(args))]);
      if (cmd === fail) throw new Error('boom');
      // Опросы по очереди; последний повторяется.
      if (cmd === 'spawn_detached' && spawnError) throw new Error(spawnError);
      if (cmd === 'poll_now') return polls.length > 1 ? polls.shift() : polls[0];
    },
  }, 'openFromAnswers', 'openSession', 'focusSession', 'openViaManager', 'openInDesktopApp', 'showGone',
  'noSources', 'openFailed', 'listStays', 'makeWay', 'reopenClosed', 'sessionExited');
  const commands = () => log.invoked.map(([cmd]) => cmd);
  return { ctx, log, commands, go: async () => { ctx.openFromAnswers('s1'); await flush(); await flush(); } };
}

test('отказ от перехвата оставляет окно Answer с кадром', async () => {
  const p = opening({ command: { argv: ['t'], destructive: true } });
  await p.go();
  assert.deepStrictEqual(p.commands(), []);
  assert.strictEqual(p.log.left, 0, 'кадр забыт, а окно осталось');
});

test('причина отказа открытия видна в кадре', async () => {
  const cases = {
    'окно не-Claude не поднять': [{ action: 'none' }, /window not found/],
    'каталога нет': [{ row: { missing: true } }, /directory is gone/],
    'источник не настроен': [{ ssh: '' }, /no source/],
    'путь отвергнут': [{ command: null }, /path with ;/],
    'запуск не вышел': [{ fail: 'spawn_detached' }, /boom/],
  };
  for (const [name, [opts, text]] of Object.entries(cases)) {
    const p = opening(opts);
    await p.go();
    assert.strictEqual(p.log.notices.length, 1, name);
    assert.match(p.log.notices[0], text, name);
    assert.strictEqual(p.log.left, 0, name);
    assert.ok(!p.commands().includes('hide_picker'), name);
  }
});

// Дорога открытия → команда, которой она поднимает окно.
const ROADS = [['focus', 'focus_window'], ['manager', 'open_session'],
  ['desktop', 'open_desktop_session'], ['local', 'spawn_detached']];

test('`e` не гасит Answer ни на одной дороге: при pin off ставится once, своё не трогается', async () => {
  for (const [action, cmd] of ROADS) {
    for (const [pin, before] of [['off', [['set_pin', { mode: 'once' }]]], ['once', []], ['always', []]]) {
      const p = opening({ action, pin });
      await p.go();
      const at = p.commands().indexOf(cmd);
      assert.ok(at >= 0, `${action}: ${p.commands()}`);
      assert.deepStrictEqual(p.log.invoked.slice(0, at), before, `${action} ${pin}`);
      assert.ok(!p.commands().includes('hide_picker'), `${action} ${pin}`);
      assert.strictEqual(p.log.left, 0);
    }
  }
});

test('`e` на сессии из waiting без строки поднимает окно по id, не гася Answer', async () => {
  const p = opening();
  p.ctx.answersRow = () => undefined;
  p.ctx.answersState = { frame: {} };
  await p.go();
  assert.deepStrictEqual(p.commands(), ['set_pin', 'focus_window']);
  // `raiseOnly` не едет: закрытое окно менеджер по `e` восстанавливает.
  assert.ok(!('raiseOnly' in p.log.invoked[1][1]), JSON.stringify(p.log.invoked[1]));
});

test('отказ после `e`: причина в кадре, поставленный pin снят, окно заново не открывается', async () => {
  for (const [action, fail] of ROADS) {
    const p = opening({ action, fail });
    await p.go();
    assert.deepStrictEqual(p.log.invoked.at(-1), ['set_pin', { mode: 'off' }], action);
    assert.match(p.log.notices[0], /boom/, action);
    assert.ok(!p.commands().includes('open_answers') && !p.commands().includes('hide_picker'), action);
    const mine = opening({ action, fail, pin: 'always' });
    await mine.go();
    assert.ok(!mine.commands().includes('set_pin'), action);
  }
});

test('Enter на живой без окна подсказывает Reopen session, только если пункт есть', async () => {
  for (const [menu, hint] of [[[{ id: 'reopen' }], true], [[], false]]) {
    const p = opening({ role: 'picker', action: 'none', menu });
    await p.ctx.openSession({ id: 's1', cwd: '/x' });
    assert.match(p.ctx.error, /window not found/);
    assert.strictEqual(/Use \^K → Reopen session/.test(p.ctx.error), hint, p.ctx.error);
    assert.deepStrictEqual(p.commands(), []);
  }
});

const CODEX = { name: 'Codex', reopenClosed: true };
const STRANDED = { id: 's1', cwd: '/x', pid: 42, live: true, source: 'src', window: { host: 'w' }, disconnected: true };
const poll = (live, error = '') => ({ state: { sessions: [{ id: 's1', source: 'src', live }] }, error });
// Источник строки не ответил: в слитом документе её нет.
const lost = { state: { sessions: [] }, error: 'src: ssh down' };
const opened = p => p.commands().filter(c => c === 'open_session' || c === 'spawn_detached');

test('Reopen у codex: отмена процесс не трогает', async () => {
  const p = opening({ role: 'picker', vendor: CODEX });
  await p.ctx.openSession(STRANDED, { reopen: true });
  assert.deepStrictEqual(p.commands(), []);
  assert.match(p.log.asked[0], /Process 42 on host will get SIGHUP and exit, and its current turn will be cut off\.\nThe session will be resumed in a new terminal\./);
});

test('Reopen у codex, и занятого: SIGHUP, дождаться выхода, открыть дорогой Enter на закрытой', async () => {
  const p = opening({ role: 'picker', vendor: CODEX, ok: true, action: 'manager', polls: [poll(true), lost, poll(false)] });
  await p.ctx.openSession({ ...STRANDED, agentState: 'active' }, { reopen: true });
  assert.deepStrictEqual(p.log.invoked[0], ['spawn_detached', { argv: ['kill', 42], hidden: true }]);
  // Строки нет из-за отказа источника — это не выход: до менеджера три опроса.
  assert.deepStrictEqual(p.commands().filter(c => c === 'poll_now').length, 3);
  assert.deepStrictEqual(opened(p), ['spawn_detached', 'open_session']);
  const closed = p.log.entered[0];
  assert.deepStrictEqual([closed.live, closed.pid, closed.window, closed.disconnected], [false, 0, null, false]);
});

test('Reopen у codex: отказ чужого источника не прячет, что строка уже не live', async () => {
  const p = opening({ role: 'picker', vendor: CODEX, ok: true, action: 'manager', polls: [poll(false, 'local: ccfzf not found')] });
  await p.ctx.openSession(STRANDED, { reopen: true });
  assert.deepStrictEqual(opened(p), ['spawn_detached', 'open_session']);
});

test('Reopen у codex: строку той же сессии отдал другой источник — решает её live', async () => {
  const other = (live, error = '') => ({ state: { sessions: [{ id: 's1', source: 'local', live }] }, error });
  // Живая под чужой меткой и чужая закрытая при отказе своего — ещё не выход.
  const p = opening({ role: 'picker', vendor: CODEX, ok: true, action: 'manager', polls: [other(true), other(false, 'src: ssh down'), poll(false)] });
  await p.ctx.openSession(STRANDED, { reopen: true });
  assert.deepStrictEqual(p.commands().filter(c => c === 'poll_now').length, 3);
  assert.deepStrictEqual(opened(p), ['spawn_detached', 'open_session']);
});

test('Reopen у codex: открыть нечем — ни вопроса, ни SIGHUP', async () => {
  const p = opening({ role: 'picker', vendor: CODEX, ok: true, action: 'local', command: null });
  await p.ctx.openSession(STRANDED, { reopen: true });
  assert.deepStrictEqual(p.commands(), []);
  assert.deepStrictEqual(p.log.asked, []);
  assert.match(p.ctx.error, /path with ;/);
  assert.strictEqual(p.ctx.closingSessions.size, 0);
});

test('Reopen у codex: процесс не вышел — менеджер не зван', async () => {
  const p = opening({ role: 'picker', vendor: CODEX, ok: true, action: 'manager', polls: [poll(true)] });
  await p.ctx.openSession(STRANDED, { reopen: true });
  assert.deepStrictEqual(opened(p), ['spawn_detached']);
  // Не в `error`: его стирает следующий же опрос.
  assert.match(p.log.notices.at(-1), /Cannot reopen "s1": process 42 is still running/);
  assert.strictEqual(p.ctx.error, '');
});

test('Reopen у codex: команда не запустилась — отказ сразу, списка не ждут', async () => {
  const p = opening({ role: 'picker', vendor: CODEX, ok: true, action: 'manager', spawnError: 'no ssh' });
  await p.ctx.openSession(STRANDED, { reopen: true });
  assert.deepStrictEqual(p.commands(), ['spawn_detached']);
  assert.match(p.log.notices.at(-1), /Cannot reopen "s1": .*no ssh/);
});

test('Reopen у codex: двойное нажатие — один SIGHUP и одно открытие', async () => {
  const p = opening({ role: 'picker', vendor: CODEX, ok: true, action: 'manager', polls: [poll(false)] });
  await Promise.all([p.ctx.openSession(STRANDED, { reopen: true }), p.ctx.openSession(STRANDED, { reopen: true })]);
  assert.deepStrictEqual(opened(p), ['spawn_detached', 'open_session']);
});

test('Reopen у codex из трея без менеджера: без второго вопроса, местный терминал', async () => {
  const p = opening({ role: 'picker', vendor: CODEX, action: 'local', polls: [poll(false)] });
  await p.ctx.openSession(STRANDED, { reopen: true, confirmed: true, keepShown: true });
  assert.deepStrictEqual(p.log.asked, []);
  assert.deepStrictEqual(opened(p), ['spawn_detached', 'spawn_detached']);
  assert.deepStrictEqual(p.log.invoked.at(-1)[1].argv, ['t']);
});

test('Reopen у Claude — прежний перехват и прежний вопрос', async () => {
  const p = opening({ role: 'picker', command: { argv: ['t'], destructive: true } });
  await p.ctx.openSession({ id: 's1', cwd: '/x', pid: 42, disconnected: true }, { reopen: true });
  assert.deepStrictEqual(p.commands(), []);
  assert.match(p.log.asked[0], /will get SIGHUP and exit; the session will be resumed[\s\S]*Its old window stays as it is\./);
});

test('пункт трея с keepShown pin не ставит и пикер сам не гасит', async () => {
  const p = opening({ role: 'picker' });
  await p.ctx.openSession({ id: 's1', cwd: '/x' }, { reopen: true, confirmed: true, keepShown: true });
  assert.deepStrictEqual(p.commands(), ['spawn_detached']);
});

test('Enter в списке гасит пикер до просьбы, pin не трогая', async () => {
  for (const [action, cmd] of ROADS.slice(0, 3)) {
    const p = opening({ role: 'picker', action });
    await p.ctx.openSession({ id: 's1', cwd: '/x' });
    assert.deepStrictEqual(p.commands(), ['hide_picker', cmd], action);
  }
});

test('в списке отказ открытия идёт прежней дорогой — строкой отказа', async () => {
  const p = opening({ role: 'picker', action: 'focus', fail: 'focus_window' });
  await p.ctx.openSession({ id: 's1', cwd: '/x' });
  assert.match(p.ctx.error, /boom/);
  assert.deepStrictEqual(p.log.notices, []);
  assert.ok(!p.commands().includes('open_answers'));
});

test('клик по кружку ребёнка в шапке поднимает его окно, Answer остаётся', async () => {
  const p = opening({ action: 'focus' });
  const asked = [];
  Object.assign(p.ctx, {
    answersState: { frame: { id: 's1' } }, answersLastOpt: null, answersDraft: null,
    answersRow: id => { asked.push(id); return { id, kind: 'session', cwd: '/x' }; },
  });
  vm.runInContext(sourceOf('answersClick'), p.ctx);
  const dot = { dataset: { child: '0', id: 'kid' }, classList: { contains: c => c === 'child-dot' } };
  p.ctx.answersClick({ detail: 1, target: { closest: s => (s.split(', ').includes('.child-dot') ? dot : null) } });
  await flush();
  assert.deepStrictEqual(asked, ['kid']);
  assert.deepStrictEqual(p.commands(), ['set_pin', 'focus_window']);
  assert.strictEqual(p.log.invoked[1][1].id, 'kid');
});

test('клик по имени в шапке просит список на этой сессии; с выделенным текстом — нет', async () => {
  const p = opening();
  let selected = '';
  p.ctx.window.getSelection = () => selected;
  Object.assign(p.ctx, { answersState: { frame: { id: 's1' } }, answersLastOpt: null, answersDraft: null });
  vm.runInContext(sourceOf('answersClick'), p.ctx);
  const name = { dataset: {}, classList: { contains: c => c === 'ans-name' } };
  const click = () => p.ctx.answersClick({ detail: 1, target: { closest: s => (s.split(', ').includes('.ans-name') ? name : null) } });
  click();
  selected = 'выделено';
  click();
  await flush();
  assert.deepStrictEqual(p.log.invoked, [['open_list', { id: 's1' }]]);
});

test('на телефоне кружок ребёнка только показывает: касание ничего не шлёт', async () => {
  const p = opening({ action: 'focus' });
  Object.assign(p.ctx, {
    answersState: { frame: { id: 's1' } }, answersLastOpt: null, answersDraft: null,
    document: { body: { classList: { contains: c => c === 'phone' } } },
  });
  vm.runInContext(sourceOf('answersClick'), p.ctx);
  const dot = { dataset: { id: 'kid' }, classList: { contains: c => c === 'child-dot' } };
  p.ctx.answersClick({ detail: 1, target: { closest: s => (s.split(', ').includes('.child-dot') ? dot : null) } });
  await flush();
  assert.deepStrictEqual(p.commands(), []);
});

const ActionHotkey = require('../frontend-src/action-hotkey');
const chatPress = { code: 'KeyM', ctrlKey: true, shiftKey: true, altKey: false, metaKey: false };

/** Прогнать `chatShortcut` страницы: что ушло в Rust и погашено ли событие. */
function pressChat({ role = 'picker', os = 'windows', phone = false, event = chatPress } = {}) {
  const { list, invoke } = calls();
  let prevented = false;
  const ctx = run({
    ROLE: role, PICKER_OS: os, onPhone: () => phone, invoke, showNotice: () => {},
    window: { ActionHotkey },
  }, 'chatHere', 'openChat', 'chatShortcut');
  const taken = ctx.chatShortcut({ ...event, preventDefault: () => { prevented = true; } });
  return { list, taken, prevented };
}

test('клавиша окна переписки названа один раз', () => {
  assert.strictEqual(ActionHotkey.CHAT_KEY, 'Ctrl+Shift+M');
  assert.ok(!SESSIONS_HTML.includes("'Ctrl+Shift+M'"), 'страница берёт клавишу из CHAT_KEY');
});

test('клавиша открывает окно переписки только из списка на компьютере, где оно есть', () => {
  const open = [['chat_open', undefined]];
  assert.deepStrictEqual(pressChat(), { list: open, taken: true, prevented: true });
  assert.deepStrictEqual(pressChat({ os: 'linux' }).list, open);
  for (const off of [{ role: 'answers' }, { role: 'ask' }, { os: 'macos' }, { phone: true }, { event: { ...chatPress, shiftKey: false } }]) {
    assert.deepStrictEqual(pressChat(off), { list: [], taken: false, prevented: false }, JSON.stringify(off));
  }
  assert.deepStrictEqual(pressChat({ event: { ...chatPress, repeat: true } }).list, [], 'автоповтор');
});

test('свой хоткей человека на той же комбинации важнее клавиши переписки', () => {
  const at = text => { const i = SESSIONS_HTML.indexOf(text); assert.ok(i > 0, text); return i; };
  const chat = at('if (chatShortcut(e)) return;');
  assert.ok(at('CONFIG.actions.find(a => matchesHotkey(e, a.parsedHotkey))') < chat);
  assert.ok(at('if (closeKey && matchesHotkey(e, closeKey))') < chat);
  // Занятая комбинация не обещается ни подсказкой кнопки, ни справочником.
  assert.strictEqual(ActionHotkey.chatKeyFree([], 'Control+W'), true);
  assert.strictEqual(ActionHotkey.chatKeyFree([{ hotkey: 'Shift+Ctrl+M' }], 'Control+W'), false);
  assert.strictEqual(ActionHotkey.chatKeyFree([], 'Control+Shift+M'), false);
});

test('кнопка переписки: подсказка с клавишей, на маке и телефоне её нет', () => {
  const paint = (os, actions = [], phone = false) => {
    const chatButton = {};
    run({
      PICKER_OS: os, ROLE: 'picker', onPhone: () => phone, chatButton,
      CONFIG: { actions, closeSessionKey: 'Control+W' }, window: { ActionHotkey },
    }, 'chatHere', 'paintChatButton').paintChatButton();
    return chatButton;
  };
  assert.deepStrictEqual(paint('windows'), { hidden: false, title: 'Messages (Ctrl+Shift+M)' });
  assert.deepStrictEqual(paint('windows', [{ hotkey: 'Ctrl+Shift+M' }]), { hidden: false, title: 'Messages' });
  assert.strictEqual(paint('macos').hidden, true);
  assert.strictEqual(paint('windows', [], true).hidden, true);
  assert.match(SESSIONS_HTML, /chatButton\.addEventListener\('click'[\s\S]{0,120}?openChat\(\)/);
  const [button, cards] = ['<span id="chat-button"', '<span id="cards-button"'].map(t => SESSIONS_HTML.indexOf(t));
  assert.ok(button > 0 && button < cards, 'кнопка стоит слева от карточек');
  assert.strictEqual(SESSIONS_HTML.slice(button, cards).match(/<span id="/g).length, 1);
  assert.match(SESSIONS_HTML, /body\.answers-window :is\([^)]*#chat-button[^)]*\)/);
});

test('клик по имени в переписке поднимает окно тем же кодом, что имя в Answer', () => {
  const raised = [];
  const ctx = run({
    askLiveRows: () => [{ id: 's1', far: true }, { id: 's1', here: true }],
    rowCanFocus: row => Boolean(row.here),
    focusSession: (row, raiseOnly) => raised.push([{ ...row }, raiseOnly]),
  }, 'raiseNamed');
  ctx.raiseNamed('s1');
  ctx.raiseNamed('s2');
  assert.deepStrictEqual(raised, [[{ id: 's1', here: true }, true], [{ id: 's2' }, true]]);
  assert.match(SESSIONS_HTML, /listen\('chat-focus', \(event\) => raiseNamed\(event\.payload\)\)/);
  assert.match(SESSIONS_HTML, /if \(session\) \{[\s\S]{0,300}?raiseNamed\(session\);/);
});

// Reopen у `lost`: окно осталось, процесса нет — снимать и спрашивать нечего.
const LOST = { id: 's1', cwd: '/x', pid: 0, live: true, source: 'src', window: { host: 'w' }, disconnected: true, lost: true };
const LOST_VENDORS = [{ name: 'Claude', takeover: true }, CODEX, { name: 'Antigravity', reopenClosed: true }];

test('Reopen у lost с менеджером: open_session с reopen, без вопроса и SIGHUP', async () => {
  for (const vendor of LOST_VENDORS) {
    const p = opening({ role: 'picker', vendor });
    await p.ctx.openSession(LOST, { reopen: true });
    assert.deepStrictEqual(opened(p), ['open_session'], vendor.name);
    assert.strictEqual(p.log.invoked.find(([cmd]) => cmd === 'open_session')[1].reopen, true, vendor.name);
    assert.deepStrictEqual(p.log.asked, [], vendor.name);
  }
});

test('Reopen у lost без менеджера: местный терминал командой resume, без вопроса и SIGHUP', async () => {
  for (const vendor of LOST_VENDORS) {
    const p = opening({ role: 'picker', vendor });
    const built = [];
    p.ctx.window.OpenStrategy.buildOpenCommand = (row, strategy) => { built.push(strategy); return { argv: ['t'], destructive: false }; };
    p.ctx.window.OpenStrategy.killCommand = () => { throw new Error('SIGHUP мёртвой сессии'); };
    p.ctx.window.OpenTransport.chooseOpenTransport = () => 'local';
    await p.ctx.openSession(LOST, { reopen: true });
    assert.deepStrictEqual(built, ['resume'], vendor.name);
    assert.deepStrictEqual(opened(p), ['spawn_detached'], vendor.name);
    assert.deepStrictEqual(p.log.asked, [], vendor.name);
    assert.ok(!p.commands().includes('poll_now'), vendor.name);
  }
});

test('Enter на lost не просит reopen', async () => {
  const p = opening({ role: 'picker', action: 'manager' });
  await p.ctx.openSession(LOST);
  assert.strictEqual(p.log.invoked.find(([cmd]) => cmd === 'open_session')[1].reopen, false);
});
