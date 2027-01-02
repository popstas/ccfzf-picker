// Закрытие сессии из списка пикера: хоткей `closeSessionKey`, наведение мышью
// (`mousemove` двигает `active`) и `closeFromList`. Куски кода вычитываются из
// `sessions.html` и прогоняются в `vm`, чтобы проверять настоящее поведение
// страницы без дублирования логики.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ActionHotkey = require('../frontend-src/action-hotkey');
const PickerAnswers = require('../frontend-src/picker-answers');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function functionSource(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

function mainKeydownSource() {
  const re = /\n {2}document\.addEventListener\('keydown', \(e\) => \{[\s\S]*?\n {2}\}\);\n/g;
  const found = [...SESSIONS_HTML.matchAll(re)].map(m => m[0]).find(s => s.includes('if (keysOpen)'));
  assert.ok(found, 'основной обработчик document.addEventListener(keydown) не найден в sessions.html');
  return found;
}

const flush = () => new Promise(resolve => setImmediate(resolve));

// ── mousemove переносит выделение `active` ───────────────────────────────────

function mousemoveSource() {
  const re = /\n {2}list\.addEventListener\('mousemove', \(e\) => \{[\s\S]*?\n {2}\}\);\n/;
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, 'обработчик list.addEventListener(mousemove) не найден в sessions.html');
  return found[0];
}

function mouseleaveSource() {
  const re = /\n {2}list\.addEventListener\('mouseleave', \(\) => \{[\s\S]*?\n {2}\}\);\n/;
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, 'обработчик list.addEventListener(mouseleave) не найден в sessions.html');
  return found[0];
}

const HEADER_KINDS_SOURCE = SESSIONS_HTML.match(/const HEADER_KINDS = new Set\(\[[^\]]*\]\);/)[0];

function makeHoverPage(overrides = {}) {
  const listeners = {};
  const log = { paints: 0, renders: 0, scrolls: 0 };
  const ctx = {
    phoneList: () => false,
    cards: false,
    list: {
      addEventListener: (name, fn) => { listeners[name] = fn; },
    },
    rows: [
      { id: 's0', kind: 'interactive' },
      { id: 's1', kind: 'interactive' },
      { id: 's2', kind: 'interactive' },
    ],
    active: 0,
    selectionReset: true,
    lastMouseX: null,
    lastMouseY: null,
    menuOpen: false,
    infoOpen: false,
    keysOpen: false,
    commentOpen: false,
    answersState: null,
    drag: null,
    hoverProjectCwd: '',
    paintProjectDim: () => {},
    paint: () => { log.paints++; },
    render: () => { log.renders++; },
    scrollActiveIntoView: () => { log.scrolls++; },
    ...overrides,
  };
  vm.createContext(ctx);
  vm.runInContext(HEADER_KINDS_SOURCE + functionSource('dropHeaderSelection')
    + functionSource('isCard') + mousemoveSource() + mouseleaveSource(), ctx, { filename: 'sessions.html' });
  const rowNode = (index) => ({ dataset: { index: String(index) } });
  const move = (x, y, selectorMap = {}) => {
    listeners.mousemove({
      clientX: x,
      clientY: y,
      target: { closest: (sel) => selectorMap[sel] || null },
    });
  };
  const leave = () => listeners.mouseleave();
  return { ctx, log, rowNode, move, leave };
}

test('mousemove переносит active на .row при смене координат, сбрасывает selectionReset и зовёт только paint', () => {
  const { ctx, log, rowNode, move } = makeHoverPage();
  move(100, 50, { '.row': rowNode(2) });
  assert.strictEqual(ctx.active, 2);
  assert.strictEqual(ctx.selectionReset, false);
  assert.strictEqual(log.paints, 1);
  assert.strictEqual(log.renders, 0, 'наведение не должно перерисовывать список целиком');
  assert.strictEqual(log.scrolls, 0, 'наведение не должно прокручивать список');
});

test('mousemove с теми же координатами не отбирает выделение у клавиатуры', () => {
  const { ctx, log, rowNode, move } = makeHoverPage();
  move(100, 50, { '.row': rowNode(1) });
  assert.strictEqual(ctx.active, 1);
  // Пользователь переместил выделение стрелкой вниз, курсор остался неподвижен.
  ctx.active = 2;
  move(100, 50, { '.row': rowNode(1) });
  assert.strictEqual(ctx.active, 2, 'повторные координаты не должны перебивать стрелку');
  assert.strictEqual(log.paints, 1);
  // Реальный сдвиг мыши возвращает выделение под курсор.
  move(101, 50, { '.row': rowNode(1) });
  assert.strictEqual(ctx.active, 1);
  assert.strictEqual(log.paints, 2);
});

test('mousemove на строке субагента (.subagent-row) не меняет выделение родителя', () => {
  const { ctx, log, move } = makeHoverPage();
  // closest('.row') на .subagent-row возвращает null.
  move(120, 80, { '.subagent-row': { dataset: { index: '1' } } });
  assert.strictEqual(ctx.active, 0);
  assert.strictEqual(ctx.selectionReset, true);
  assert.strictEqual(log.paints, 0);
});

test('mousemove не трогает выделение при открытых оверлеях и перетаскивании секций', () => {
  const blockers = [
    { menuOpen: true },
    { infoOpen: true },
    { keysOpen: true },
    { commentOpen: true },
    { answersState: { frame: {} } },
    { drag: { key: 'live' } },
  ];
  for (const blocker of blockers) {
    const { ctx, log, rowNode, move } = makeHoverPage(blocker);
    move(200, 90, { '.row': rowNode(2) });
    assert.strictEqual(ctx.active, 0, `блокер ${JSON.stringify(blocker)} не должен пропускать hover`);
    assert.strictEqual(log.paints, 0);
    // Координаты при этом запомнены — снятие оверлея без сдвига мыши не перепрыгнет.
    assert.strictEqual(ctx.lastMouseX, 200);
    assert.strictEqual(ctx.lastMouseY, 90);
  }
});

// ── уход мыши с заголовка группы снимает выделение ────────────────────────────

const headerRows = (kind) => [{ id: 's0', kind: 'interactive' }, { kind }];
const LEAVES = {
  'на пустое место': (page) => page.move(10, 500),
  'из списка': (page) => page.leave(),
};

test('уход мыши с заголовка группы снимает выделение', () => {
  for (const kind of ['section', 'snapshot-day', 'sublist-group']) {
    for (const [where, go] of Object.entries(LEAVES)) {
      const page = makeHoverPage({ rows: headerRows(kind), active: 1 });
      go(page);
      assert.strictEqual(page.ctx.active, -1, `${kind}, ${where}`);
      assert.strictEqual(page.log.paints, 1, `${kind}, ${where}`);
    }
  }
});

test('уход мыши со строки сессии выделение не трогает', () => {
  for (const [where, go] of Object.entries(LEAVES)) {
    const page = makeHoverPage({ rows: headerRows('section'), active: 0 });
    go(page);
    assert.strictEqual(page.ctx.active, 0, where);
    assert.strictEqual(page.log.paints, 0, where);
  }
});

test('уход мыши с заголовка при открытых оверлеях и перетаскивании ничего не снимает', () => {
  for (const blocker of [{ menuOpen: true }, { infoOpen: true }, { keysOpen: true },
    { commentOpen: true }, { answersState: { frame: {} } }, { drag: { key: 'live' } }]) {
    for (const [where, go] of Object.entries(LEAVES)) {
      const page = makeHoverPage({ rows: headerRows('section'), active: 1, ...blocker });
      go(page);
      assert.strictEqual(page.ctx.active, 1, `${JSON.stringify(blocker)}, ${where}`);
    }
  }
});

test('без выделения ↓ ведёт на первую строку, ↑ — на последнюю', () => {
  for (const [delta, want] of [[1, 0], [-1, 2]]) {
    const ctx = {
      phoneList: () => false,
      rows: [{}, {}, {}], active: -1, fullscreen: false,
      paint: () => {}, scrollActiveIntoView: () => {},
    };
    vm.createContext(ctx);
    vm.runInContext(functionSource('move') + `\nmove(${delta});`, ctx);
    assert.strictEqual(ctx.active, want, `delta ${delta}`);
  }
});

test('снятое выделение не забывает панель: paint не затирает activePanel', () => {
  const synced = [];
  const ctx = {
    phoneList: () => false,
    list: { querySelectorAll: () => [] },
    rows: [{ id: 's0', panel: 'live' }], active: -1, activePanel: 'history',
    selectionSync: { sync: (id) => synced.push(id) },
    paintProjectDim: () => {},
    paintCardFrames: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(functionSource('paint') + '\npaint();', ctx);
  assert.strictEqual(ctx.activePanel, 'history');
  assert.deepStrictEqual(synced, [undefined]);
});

// ── endSession и closeFromList ───────────────────────────────────────────────

function makeClosePage({ invokeImpl, answersRowImpl, sessionNameImpl } = {}) {
  const log = { invokes: [], notices: [], applied: [], hidden: 0 };
  const ctx = {
    phoneList: () => false,
    window: { PickerAnswers },
    CONFIG: { sshHost: 'agg-host' },
    closingSessions: new Set(),
    answersRow: answersRowImpl || (() => null),
    sessionName: sessionNameImpl || (row => row.label || ''),
    showNotice: msg => log.notices.push(msg),
    applyState: state => log.applied.push(state),
    invoke: (cmd, args) => {
      log.invokes.push({ cmd, args: args === undefined ? undefined : { ...args } });
      if (cmd === 'hide_picker') log.hidden++;
      if (invokeImpl) return invokeImpl(cmd, args);
      if (cmd === 'poll_now') return Promise.resolve({ polled: true });
      return Promise.resolve({ ok: true });
    },
  };
  vm.createContext(ctx);
  vm.runInContext(
    functionSource('endSession') + '\n' + functionSource('closeFromList'),
    ctx,
    { filename: 'sessions.html' },
  );
  return { ctx, log };
}

test('endSession: берёт переданный source, иначе строку из answersRow, иначе CONFIG.sshHost', async () => {
  const { ctx, log } = makeClosePage({
    answersRowImpl: id => (id === 'from-row' ? { id, source: 'row-host' } : null),
  });
  await ctx.endSession('s1', 'explicit-host');
  await ctx.endSession('from-row');
  await ctx.endSession('from-cfg');
  assert.deepStrictEqual(log.invokes, [
    { cmd: 'answers_end', args: { source: 'explicit-host', id: 's1' } },
    { cmd: 'answers_end', args: { source: 'row-host', id: 'from-row' } },
    { cmd: 'answers_end', args: { source: 'agg-host', id: 'from-cfg' } },
  ]);
});

test('closeFromList: работающую сессию (active) отклоняет локально без запуска ssh', async () => {
  const { ctx, log } = makeClosePage();
  await ctx.closeFromList({
    id: 'abcdef123456', label: 'my-sess', source: 'remote-host', live: true, agentState: 'active',
  });
  assert.deepStrictEqual(log.invokes, []);
  assert.deepStrictEqual(log.notices, ['Could not close my-sess: busy']);
  assert.strictEqual(log.hidden, 0);
});

test('closeFromList: успех (ok: true) и not-running обновляют список через poll_now и не прячут пикер', async () => {
  for (const reply of [{ ok: true }, { ok: false, error: 'not-running' }]) {
    const { ctx, log } = makeClosePage({
      invokeImpl: (cmd) => (cmd === 'answers_end' ? Promise.resolve(reply) : Promise.resolve({ fresh: true })),
    });
    await ctx.closeFromList({ id: 'sid-12345678', label: 'demo', source: 'remote-host', live: true });
    await flush();
    assert.deepStrictEqual(log.notices, ['Closing demo…', 'Closed demo']);
    assert.deepStrictEqual(log.invokes, [
      { cmd: 'answers_end', args: { source: 'remote-host', id: 'sid-12345678' } },
      { cmd: 'poll_now', args: undefined },
    ]);
    assert.deepStrictEqual(log.applied, [{ fresh: true }]);
    assert.strictEqual(log.hidden, 0, 'пикер после закрытия обязан остаться открытым');
    assert.strictEqual(ctx.closingSessions.size, 0);
  }
});

test('closeFromList: ошибка ответа и исключение показывают причину и не зовут poll_now', async () => {
  const { ctx, log } = makeClosePage({
    invokeImpl: () => Promise.resolve({ ok: false, error: 'busy' }),
  });
  // Без label берётся короткий id.
  await ctx.closeFromList({ id: '1234567890ab', source: 'remote-host', live: true });
  assert.deepStrictEqual(log.notices, ['Closing 12345678…', 'Could not close 12345678: busy']);
  assert.strictEqual(log.invokes.length, 1);
  assert.strictEqual(log.hidden, 0);

  const errPage = makeClosePage({
    invokeImpl: () => Promise.reject(new Error('ssh timeout')),
  });
  await errPage.ctx.closeFromList({ id: 'sid-2', label: 'broken', source: 'remote-host', live: true });
  assert.deepStrictEqual(errPage.log.notices, [
    'Closing broken…',
    'Could not close broken: Error: ssh timeout',
  ]);
  assert.strictEqual(errPage.ctx.closingSessions.size, 0, 'finally обязан снять замок даже на ошибке');
});

test('closeFromList: защита от дубля на один id разрешает параллельное закрытие разных id', async () => {
  const resolvers = new Map();
  const { ctx, log } = makeClosePage({
    invokeImpl: (cmd, args) => {
      if (cmd !== 'answers_end') return Promise.resolve({ polled: true });
      return new Promise(resolve => resolvers.set(args.id, resolve));
    },
  });
  const p1 = ctx.closeFromList({ id: 's1', label: 'one', source: 'h', live: true });
  // Повторный вызов по тому же id игнорируется, пока первый не закончился.
  const p1Dup = ctx.closeFromList({ id: 's1', label: 'one', source: 'h', live: true });
  // Другой id стартует сразу, не дожидаясь первого.
  const p2 = ctx.closeFromList({ id: 's2', label: 'two', source: 'h', live: true });
  assert.strictEqual(log.invokes.filter(i => i.cmd === 'answers_end').length, 2);
  assert.deepStrictEqual([...ctx.closingSessions], ['s1', 's2']);

  resolvers.get('s1')({ ok: true });
  resolvers.get('s2')({ ok: true });
  await Promise.all([p1, p1Dup, p2]);
  assert.strictEqual(ctx.closingSessions.size, 0);
});

// ── closeDeadWindow (`Close window` у lost) ──────────────────────────────────

function makeCloseWindowPage(invokeImpl) {
  const log = { invokes: [], notices: [], applied: [] };
  const ctx = {
    closingSessions: new Set(),
    closeHttp: () => '127.0.0.1:9722',
    showNotice: msg => log.notices.push(msg),
    applyState: state => log.applied.push(state),
    invoke: (cmd, args) => {
      log.invokes.push({ cmd, args: args === undefined ? undefined : { ...args } });
      if (cmd === 'poll_now') return Promise.resolve({ fresh: true });
      return invokeImpl ? invokeImpl() : Promise.resolve(null);
    },
  };
  vm.createContext(ctx);
  vm.runInContext(functionSource('closeDeadWindow'), ctx, { filename: 'sessions.html' });
  return { ctx, log };
}

const DEAD = { id: 'sid-12345678', label: 'demo', lost: true };

test('closeDeadWindow: успех зовёт менеджера машины окна, пишет Closed и переспрашивает список', async () => {
  const { ctx, log } = makeCloseWindowPage();
  await ctx.closeDeadWindow(DEAD);
  await flush();
  assert.deepStrictEqual(log.notices, ['Closing demo…', 'Closed demo']);
  assert.deepStrictEqual(log.invokes, [
    { cmd: 'close_window', args: { id: 'sid-12345678', http: '127.0.0.1:9722' } },
    { cmd: 'poll_now', args: undefined },
  ]);
  assert.deepStrictEqual(log.applied, [{ fresh: true }]);
  assert.strictEqual(ctx.closingSessions.size, 0);
});

test('closeDeadWindow: отказ виден словами менеджера, список не переспрашивается', async () => {
  const at = 'manager at nb:9722 refused /claude-wt/close-window: ';
  const cases = [
    [`${at}status 500: close-window: live ssh inside`, 'live ssh inside'],
    [`${at}status 409: close-window: not lost`, 'not lost'],
    [`${at}status 404: Not found`, `update windows11-manager (${at}status 404: Not found)`],
    [`${at}timed out: os error`, `${at}timed out: os error`],
    ["no http address for this machine's window manager", "no http address for this machine's window manager"],
  ];
  for (const [error, why] of cases) {
    const { ctx, log } = makeCloseWindowPage(() => Promise.reject(error));
    await ctx.closeDeadWindow(DEAD);
    assert.deepStrictEqual(log.notices, ['Closing demo…', `Could not close demo: ${why}`]);
    assert.strictEqual(log.invokes.length, 1);
    assert.strictEqual(ctx.closingSessions.size, 0, 'замок снят и на отказе');
  }
});

test('closeDeadWindow: имя — title или label, иначе имя окна, иначе короткий id', async () => {
  const id = 'dbb0fb73-e729-4dcb-a303-96892e0aacec';
  const cases = [
    [{ title: 'from-title', label: 'from-label', windowTitle: 'win' }, 'from-title'],
    [{ title: '', label: 'from-label', windowTitle: 'win' }, 'from-label'],
    // Пустой транскрипт: имя в списке видно только из окна.
    [{ title: '', label: '', windowTitle: ' from-window ' }, 'from-window'],
    [{ title: '', label: '', windowTitle: '' }, 'dbb0fb73'],
  ];
  for (const [fields, name] of cases) {
    const ok = makeCloseWindowPage();
    await ok.ctx.closeDeadWindow({ id, lost: true, ...fields });
    assert.deepStrictEqual(ok.log.notices, [`Closing ${name}…`, `Closed ${name}`]);
    const no = makeCloseWindowPage(() => Promise.reject('boom'));
    await no.ctx.closeDeadWindow({ id, lost: true, ...fields });
    assert.deepStrictEqual(no.log.notices, [`Closing ${name}…`, `Could not close ${name}: boom`]);
  }
});

test('closeDeadWindow: повторное нажатие не шлёт второй запрос', async () => {
  let resolve;
  const { ctx, log } = makeCloseWindowPage(() => new Promise(r => { resolve = r; }));
  const first = ctx.closeDeadWindow(DEAD);
  const again = ctx.closeDeadWindow(DEAD);
  assert.strictEqual(log.invokes.length, 1);
  resolve();
  await Promise.all([first, again]);
});

// ── keydown: closeSessionKey ─────────────────────────────────────────────────

function makeKeydownPage(overrides = {}) {
  const listeners = {};
  const log = { actions: [] };
  const ctx = {
    phoneList: () => false,
    ROLE: 'picker',
    window: {
      ActionHotkey,
      OpenTransport: { noAutoplaceWanted: () => false },
    },
    document: {
      activeElement: null,
      addEventListener: (name, fn) => { listeners[name] = fn; },
    },
    search: {},
    searchShown: () => true,
    CONFIG: { closeSessionKey: 'Control+W', actions: [] },
    CODE_TO_ACTION: {},
    matchesHotkey: ActionHotkey.matchesHotkey,
    rows: [{ id: 's1', label: 'sess', source: 'remote-host', live: true }],
    active: 0,
    fullscreen: false,
    answersFrame: false,
    commentOpen: false,
    keysOpen: false,
    infoOpen: false,
    menuOpen: false,
    answersState: null,
    askKeydown: () => false,
    chatShortcut: () => false,
    answersKeydown: () => false,
    isKeysHotkey: () => false,
    runAction: (row, id) => log.actions.push({ row, id }),
    move: () => {},
    moveBlock: () => {},
    atQueryEdge: () => false,
    choose: () => {},
    onEscape: () => {},
    tabToProject: () => {},
    ...overrides,
  };
  vm.createContext(ctx);
  vm.runInContext(mainKeydownSource(), ctx, { filename: 'sessions.html' });
  const press = (code, key, opts = {}) => {
    const e = {
      code,
      key,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      repeat: false,
      prevented: false,
      ...opts,
    };
    e.preventDefault = () => { e.prevented = true; };
    listeners.keydown(e);
    return e;
  };
  return { ctx, log, press };
}

test('keydown: closeSessionKey закрывает активную строку, работает в русской раскладке и гасит Ctrl+W', () => {
  const { log, press } = makeKeydownPage();
  // Русская раскладка: e.key === 'ц', но физическая клавиша e.code === 'KeyW'.
  const ev = press('KeyW', 'ц', { ctrlKey: true });
  assert.strictEqual(ev.prevented, true, 'Ctrl+W обязан вызывать preventDefault');
  assert.strictEqual(log.actions.length, 1);
  assert.strictEqual(log.actions[0].id, 'close');
  assert.strictEqual(log.actions[0].row.id, 's1');
});

test('keydown: e.repeat и открытый answersState гасят Ctrl+W, но не вызывают close', () => {
  const p1 = makeKeydownPage();
  const rep = p1.press('KeyW', 'w', { ctrlKey: true, repeat: true });
  assert.strictEqual(rep.prevented, true);
  assert.deepStrictEqual(p1.log.actions, []);

  const p2 = makeKeydownPage({ answersState: { frame: { id: 's1' } } });
  const inAnswers = p2.press('KeyW', 'w', { ctrlKey: true });
  assert.strictEqual(inAnswers.prevented, true, 'в режиме ответов Ctrl+W тоже не должен закрывать окно webview');
  assert.deepStrictEqual(p2.log.actions, []);
});

test('keydown: выключенный closeSessionKey не перехватывает Ctrl+W, а переназначенный слушает новую клавишу', () => {
  const off = makeKeydownPage({ CONFIG: { closeSessionKey: '', actions: [] } });
  const evOff = off.press('KeyW', 'w', { ctrlKey: true });
  assert.strictEqual(evOff.prevented, false);
  assert.deepStrictEqual(off.log.actions, []);

  const custom = makeKeydownPage({ CONFIG: { closeSessionKey: 'Alt+Shift+W', actions: [] } });
  assert.strictEqual(custom.press('KeyW', 'w', { ctrlKey: true }).prevented, false);
  const evCustom = custom.press('KeyW', 'W', { altKey: true, shiftKey: true });
  assert.strictEqual(evCustom.prevented, true);
  assert.strictEqual(custom.log.actions.length, 1);
  assert.strictEqual(custom.log.actions[0].id, 'close');
});

test('openKeys передаёт closeSessionKey в buildKeyReference', () => {
  const src = functionSource('openKeys');
  assert.match(src, /closeSessionKey:\s*CONFIG\.closeSessionKey/);
});

test('фон списка снимает выбор карточки один раз, субагент и выход из списка сохраняют', () => {
  const { ctx, log, move, leave } = makeHoverPage({ cards: true });
  ctx.rows[0].live = true;
  move(10, 20, { '.subagent-row': {}, '.card-part': {} });
  leave();
  assert.equal(ctx.active, 0);
  move(10, 30);
  assert.equal(ctx.active, -1);
  move(10, 40);
  assert.equal(log.paints, 1);
});
