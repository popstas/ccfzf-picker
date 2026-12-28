// Достижимость машины считается по адресату просьбы, а не по машине
// менеджера. До этой правки три гейта (`trackerIsHere`, `rowCanFocus`,
// `markUnread`) спрашивали `managerReachable()` — а она отвечает про машину
// **менеджера**, не про ту, которой в итоге уходит просьба. На маке
// (`openSession: false`) `openManager` называет чужую, Windows-машину, и её
// достижимость включала бы Enter там, где у самого мака http-адреса нет:
// просьба уходила бы в `focus_window` с пустым `http` и кончалась отказом —
// там, где раньше Enter просто не подсвечивался. Тот же перекос гасил бы отметку «непросмотрено» на
// строке без окон красной строкой вместо тихого выхода.
//
// Проверяется настоящий код страницы: функции вычитываются из sessions.html
// и исполняются в vm с настоящим `SessionWindows` — тот же приём, что и в
// hide-before-request.test.js и restore-branches.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SessionWindows = require('../frontend-src/session-windows.js');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

// Ровно конфигурация, ради которой всё и делается: http есть у Windows-
// менеджера, а у мака его нет. Мак трекер снимков держит
// (`canFocus: true`), но менеджера не объявляет (`openSession: false`).
const MAC_AND_REACHABLE_WINDOWS = {
  windowHosts: [
    { host: 'mac', pid: 11, canFocus: true, openSession: false },
    { host: 'pc-win', pid: 22, canFocus: true, http: { port: 9722 } },
  ],
};

const HELPERS = ['machineReachable', 'managerReachable', 'managerHttpHere', 'focusHttp']
  .map(sourceOf).join('\n');

function run(fnNames, script, ctx) {
  vm.createContext(ctx);
  vm.runInContext(`${HELPERS}\n${fnNames.map(sourceOf).join('\n')}\n${script}`, ctx);
  return ctx.result;
}

test('managerReachable достижим через чужого Windows-менеджера, trackerIsHere на маке — нет', () => {
  const ctx = { CONFIG: { windowHost: 'mac' }, window: { SessionWindows },
    lastState: MAC_AND_REACHABLE_WINDOWS };
  assert.strictEqual(run(['trackerIsHere'], 'result = managerReachable();', ctx), true,
    'менеджер на pc-win достижим напрямую');
  assert.strictEqual(run(['trackerIsHere'], 'result = trackerIsHere();', ctx), false,
    'у мака нет своего http — чужая достижимость не должна включать режим снимков');
});

test('свой http делает trackerIsHere истинным сам по себе', () => {
  const ctx = {
    CONFIG: { windowHost: 'mac' },
    window: { SessionWindows },
    lastState: {
      windowHosts: [{ host: 'mac', pid: 11, canFocus: true, http: { port: 9001 } }],
    },
  };
  assert.strictEqual(run(['trackerIsHere'], 'result = trackerIsHere();', ctx), true);
});

test('rowCanFocus не включается достижимостью чужого менеджера', () => {
  // Окно строки стоит на маке — там же, где сама страница.
  const row = { id: 'a', windows: [{ host: 'mac', pid: 11, canFocus: true }] };
  const ctx = { CONFIG: { windowHost: 'mac' }, window: { SessionWindows },
    lastState: MAC_AND_REACHABLE_WINDOWS, row };
  assert.strictEqual(
    run(['rowCanFocus'], 'result = rowCanFocus(row);', ctx), false,
    'мак недостижим — Enter не должен уходить в focus_window вслепую',
  );
});

test('rowCanFocus включается своим http', () => {
  const row = { id: 'a', windows: [{ host: 'mac', pid: 11, canFocus: true }] };
  const ctx = {
    CONFIG: { windowHost: 'mac' },
    window: { SessionWindows },
    lastState: {
      windowHosts: [{ host: 'mac', pid: 11, canFocus: true, http: { port: 9001 } }],
    },
    row,
  };
  assert.strictEqual(run(['rowCanFocus'], 'result = rowCanFocus(row);', ctx), true);
});

test('страница зовёт свою машину по loopback: отметки и владелец снимка', () => {
  const calls = [];
  const row = { id: 'a', sessionWindows: [{ host: 'pc-win' }] };
  const ctx = {
    CONFIG: { windowHost: 'pc-win' },
    window: { SessionWindows },
    lastState: MAC_AND_REACHABLE_WINDOWS,
    row,
    snapshotById: () => ({}),
    invoke: (cmd, args) => { calls.push([cmd, args]); return Promise.resolve(); },
    error: '',
    render: () => {},
  };
  run(['sendMark'], "sendMark('seen_session', row);", ctx);
  assert.strictEqual(calls[0][1].targets[0].http, '127.0.0.1:9722');
  assert.strictEqual(run(['snapshotOwner'], "result = snapshotOwner('s');", ctx).http, '127.0.0.1:9722');
});

// markUnread: строка без окон не должна уехать без адреса.
test('markUnread на строке без окон подставляет цель с адресом менеджера, а не пустой список', () => {
  const calls = [];
  const row = { id: 'no-windows', lastActivity: 1000 };
  const ctx = {
    CONFIG: { windowHost: 'mac' },
    window: { SessionWindows },
    lastState: MAC_AND_REACHABLE_WINDOWS,
    row,
    invoke: (cmd, args) => { calls.push([cmd, args]); return Promise.resolve(); },
    localUnread: {},
    markSeen: () => Promise.resolve(),
    regroup: () => {},
    render: () => {},
    error: '',
  };
  run(['markUnread', 'sendMark'], 'markUnread(row);', ctx);
  assert.strictEqual(calls.length, 1, 'unread_session обязана уйти — менеджер достижим');
  const [cmd, args] = calls[0];
  assert.strictEqual(cmd, 'unread_session');
  // Пустой unreadTargets() (строка без окон) не должен уехать пустым списком:
  // Rust на пустом списке отвечает отказом даже там, где просьбе есть куда
  // пойти. `deepStrictEqual` тут не годится: объект собран в vm,
  // и его конструктор — из другого реалма, сравнение падало бы на этом одном.
  assert.strictEqual(args.targets.length, 1);
  assert.strictEqual(args.targets[0].http, 'pc-win:9722');
});

test('markUnread молчит, если менеджер недостижим', () => {
  const calls = [];
  const row = { id: 'no-windows', lastActivity: 1000 };
  const ctx = {
    CONFIG: { windowHost: 'mac' },
    window: { SessionWindows },
    lastState: {},
    row,
    invoke: (cmd, args) => { calls.push([cmd, args]); return Promise.resolve(); },
    localUnread: {},
    markSeen: () => Promise.resolve(),
    regroup: () => {},
    render: () => {},
    error: '',
  };
  run(['markUnread', 'sendMark'], 'markUnread(row);', ctx);
  assert.deepStrictEqual(calls, [], 'без адреса просьба не должна уходить вовсе');
});

// Мак объявляет `openSession: false`: менеджера, открывающего терминалы, без
// Windows-машины у него нет вовсе, а свой трекер по http достижим. Отметки
// идут трекерам окон строки, и спрашивать о менеджере тут нечего.
test('отметки своему трекеру уходят и без достижимого менеджера', () => {
  const calls = [];
  const row = { id: 'a', sessionWindows: [{ host: 'mac' }] };
  const ctx = {
    CONFIG: { windowHost: 'mac' },
    window: { SessionWindows },
    lastState: {
      windowHosts: [{ host: 'mac', pid: 11, openSession: false, http: { port: 9722 } }],
    },
    row,
    invoke: (cmd, args) => { calls.push([cmd, args]); return Promise.resolve(); },
    error: '',
    render: () => {},
  };
  run(['sendMark'], "sendMark('unread_session', row);", ctx);
  assert.deepStrictEqual(
    calls.map(([cmd, args]) => [cmd, Array.from(args.targets, (t) => t.http)]),
    [['unread_session', ['127.0.0.1:9722']]],
  );
});

// placeWindows: `http` обязан называть машину раскладываемых окон
// (`focusHttp(row)`), а не машину менеджера (`managerHttpHere()`) — иначе на
// маке (`openSession: false`) просьба `place` с маковскими id уехала бы
// Windows-менеджеру: свои окна не разложились бы, а на чужом экране могла бы
// случиться лишняя перестановка. Тот же адрес, что берёт для той же просьбы
// Rust-сторона хоткея плитки — `place_order::tracker_http`.
test('placeWindows шлёт адрес машины окон, а не адрес менеджера', () => {
  const calls = [];
  const row = { id: 'a' };
  const ctx = {
    invoke: (cmd, args) => { calls.push([cmd, args]); return Promise.resolve(); },
    window: { SessionWindows: { placeIds: () => ['a'] } },
    rows: [row],
    lastState: {},
    CONFIG: { windowHost: 'mac' },
    staleSettings: () => ({ enabled: false }),
    snoozeOptsFor: () => undefined,
    makeWay: async () => async () => {},
    // Разные значения — чтобы тест ловил именно подмену помощника, а не
    // случайное совпадение адресов.
    focusHttp: () => 'mac:9001',
    managerHttpHere: () => 'pc-win:9722',
    error: '',
    render: () => {},
    row,
  };
  vm.createContext(ctx);
  vm.runInContext(
    `${sourceOf('placeWindows')}\nresult = placeWindows(row, 'tile');`, ctx,
  );
  return ctx.result.then(() => {
    const call = calls.find(([cmd]) => cmd === 'place_windows');
    assert.ok(call, `place_windows не отправлена: ${calls.map(c => c[0]).join(', ')}`);
    assert.strictEqual(call[1].http, 'mac:9001',
      'http обязан называть машину окон (focusHttp), а не менеджера (managerHttpHere)');
  });
});

// Плитка под фильтром, где остались только тусклые строки (или ни одного окна
// этой машины): тело без `ids` трекер читает как «все открытые окна» и
// раскладывает всё — поймано на nb 2026-12-26.
for (const [mode, note] of [['tile', 'nothing to tile'], ['cascade', 'nothing to cascade']]) {
  test(`placeWindows с пустым списком (${mode}) не просит и не прячет пикер`, async () => {
    const calls = [];
    const notices = [];
    const ctx = {
      invoke: (cmd) => { calls.push(cmd); return Promise.resolve(); },
      window: { SessionWindows: { placeIds: () => [] } },
      rows: [],
      lastState: {},
      CONFIG: { windowHost: 'pc-win' },
      staleSettings: () => ({ enabled: true }),
      snoozeOptsFor: () => undefined,
      focusHttp: () => '127.0.0.1:9722',
      showNotice: (text) => notices.push(text),
      error: '',
      render: () => {},
      row: { id: 'a' },
    };
    vm.createContext(ctx);
    await vm.runInContext(`${sourceOf('placeWindows')}\nplaceWindows(row, '${mode}');`, ctx);
    assert.deepStrictEqual(calls, []);
    assert.deepStrictEqual(notices, [note]);
  });
}

// Shift+клик и «Mark seen» (Стас 16.11.2026): местной отметки мало — оранжевую
// кнопку окна в панели задач держит служба windows11-manager. Просьба уходит
// тем же путём, что у markUnread: те же цели, тот же откат на адрес менеджера.
test('markSeenNow просит трекер погасить кнопку окна — теми же целями, что markUnread', () => {
  const calls = [];
  const seen = [];
  const row = { id: 'no-windows', lastActivity: 1000 };
  const ctx = {
    CONFIG: { windowHost: 'mac' },
    window: { SessionWindows },
    lastState: MAC_AND_REACHABLE_WINDOWS,
    row,
    invoke: (cmd, args) => { calls.push([cmd, args]); return Promise.resolve(); },
    localUnread: {},
    markSeen: (id, at) => { seen.push([id, at]); return Promise.resolve(); },
    regroup: () => {},
    render: () => {},
    error: '',
  };
  run(['markSeenNow', 'sendMark'], 'markSeenNow(row);', ctx);
  assert.strictEqual(seen.length, 1, 'местная отметка ставится по-прежнему');
  assert.ok(seen[0][1] > row.lastActivity, 'местная отметка — «сейчас»');
  assert.strictEqual(calls.length, 1, 'seen_session обязана уйти — менеджер достижим');
  const [cmd, args] = calls[0];
  assert.strictEqual(cmd, 'seen_session');
  assert.strictEqual(args.id, 'no-windows');
  assert.strictEqual(args.targets.length, 1);
  assert.strictEqual(args.targets[0].http, 'pc-win:9722');
});

test('markSeenNow без адреса менеджера ставит только местную отметку и молчит', () => {
  const calls = [];
  let seen = 0;
  const ctx = {
    CONFIG: { windowHost: 'mac' },
    window: { SessionWindows },
    lastState: {},
    row: { id: 'no-windows', lastActivity: 1000 },
    invoke: (cmd, args) => { calls.push([cmd, args]); return Promise.resolve(); },
    localUnread: {},
    markSeen: () => { seen += 1; return Promise.resolve(); },
    regroup: () => {},
    render: () => {},
    error: '',
  };
  run(['markSeenNow', 'sendMark'], 'markSeenNow(row);', ctx);
  assert.strictEqual(seen, 1);
  assert.strictEqual(calls.length, 0, 'без транспорта просьбу слать некуда');
});
