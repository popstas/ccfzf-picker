// Клавиши snooze: `s` режима ответов и `^S` списка открывают тот же экран
// сроков, что `^K`; отложенная сессия становится просмотренной. Функции и
// обработчик клавиш вычитываются из sessions.html и исполняются в vm, как у
// соседей.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const A = require('../frontend-src/picker-answers.js');
const ActionHotkey = require('../frontend-src/action-hotkey.js');
const SessionSnooze = require('../frontend-src/session-snooze.js');
const SessionWindows = require('../frontend-src/session-windows.js');
const SessionActions = require('../frontend-src/session-actions.js');
const Vendors = require('../frontend-src/vendors.js');
const keysOf = require('./keys-of');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

const KEYDOWN = SESSIONS_HTML.match(/\n {2}document\.addEventListener\('keydown', \(e\) => \{\n {4}\/\/ \^S — snooze[\s\S]*?\n {2}\}\);\n/);

const CODE_TO_ACTION = SESSIONS_HTML.match(/\n {2}const CODE_TO_ACTION = [\s\S]*?\n {2}\);\n/);

const live = (id, extra) => ({ id, kind: 'session', label: `${id} row`, cwd: '/p', live: true, ...extra });

const waiting = [{ id: 's1', name: 'one' }, { id: 's2', name: 'two' }];
const base = { version: 'v1', id: 's1', name: 'one', state: 'idle', at: 1000, waiting };
const FRAMES = {
  review: { ...base, kind: 'review', text: 'Готово.', notesOk: true },
  choices: { ...base, kind: 'choices', questions: [{ n: 1, text: 'q', options: ['a', 'b'].map(letter => ({ letter, text: letter })) }] },
  dialog: { ...base, kind: 'dialog', dialog: { question: 'q', options: [{ n: 1, text: 'x' }] } },
  none: { ...base, kind: 'none', reason: 'ответ отправлен' },
  readOnly: { ...base, kind: 'choices', readOnly: true, questions: [] },
};

// ── onKey ───────────────────────────────────────────────────────────────────

test('s в каждом кадре с id просит экран сроков и ничего больше', () => {
  for (const [kind, f] of Object.entries(FRAMES)) {
    const st = A.initialState(f);
    const out = A.onKey(st, 's');
    assert.strictEqual(out.snooze, 's1', kind);
    assert.strictEqual(out.handled, true, kind);
    assert.strictEqual(out.state, st, kind);
    assert.deepStrictEqual([out.go, out.seen, out.send], [undefined, undefined, undefined], kind);
  }
});

test('s без кадра, на «Loading…», с Shift и с Ctrl — ничего; в поле ответа — ввод', () => {
  const st = A.initialState(FRAMES.review);
  for (const out of [
    A.onKey(A.errorState('x'), 's'),
    A.onKey(A.loadingState(st, 's2'), 's'),
    A.onKey(st, { key: 's', shift: true }),
  ]) {
    assert.strictEqual(out.snooze, undefined);
    assert.strictEqual(out.handled, true);
  }
  assert.strictEqual(A.onKey(st, { key: 's', ctrl: true }).handled, false);
  const typing = A.onKey({ ...st, reply: { text: '' } }, 's');
  assert.deepStrictEqual([typing.snooze, typing.handled], [undefined, false]);
});

test('ы — та же s: keyOfEvent берёт букву по code', () => {
  assert.strictEqual(A.keyOfEvent({ code: 'KeyS', key: 'ы' }), 's');
});

test('подсказки: s snooze во всех кадрах с id, без id — нет', () => {
  for (const [kind, f] of Object.entries(FRAMES)) {
    assert.ok(keysOf(A.render(A.initialState(f), 0)).includes('e window · s snooze · ^R refresh'), kind);
  }
  assert.ok(!A.render(A.errorState('x'), 0).includes('s snooze'));
});

// ── страница ────────────────────────────────────────────────────────────────

function page(frame, { rows = [{ id: 's1', label: 'row one', cwd: '/p' }], seenFails = '' } = {}) {
  // `sent` — отметки «просмотрено» на момент каждой отправки набора окон.
  const log = { loaded: [], invoked: [], seen: [], sent: [], menus: [], modes: [], notices: [], custom: null };
  let onKeydown;
  const node = () => ({ classList: { add: () => {}, remove: () => {} }, setAttribute: () => {} });
  const ctx = {
    phoneList: () => false,
    searchShown: () => true,
    listStays: () => false,
    window: {
      PickerAnswers: A, ActionHotkey, SessionSnooze, SessionWindows, Vendors,
      ActionIcons: { actionIcon: () => ({ kind: 'glyph', text: 'z' }) },
    },
    document: { addEventListener: (_, fn) => { onKeydown = fn; }, activeElement: null },
    CONFIG: { annotateKey: 'Alt+Q', closeSessionKey: 'Control+W', actions: [] },
    ACTION_KEYS: ActionHotkey.BUILTIN_ACTION_KEYS,
    matchesHotkey: ActionHotkey.matchesHotkey,
    actionsFor: row => SessionActions.availableActions(row, { actions: [] }, {}),
    isKeysHotkey: () => false,
    showMode: mode => log.modes.push(mode),
    active: 0,
    seen: {},
    localUnread: {},
    error: '',
    managerReachable: () => true,
    managerHttpHere: () => 'http://127.0.0.1:9722',
    showNotice: text => log.notices.push(text),
    answersState: frame && A.initialState(frame),
    answersBusy: false, answersReopening: new Set(),
    answersDone: new Set(),
    answersPicks: new Map(),
    answersReplies: new Map(),
    answersNotes: new Map(),
    answersDraft: null,
    keepDraft: () => {},
    ROLE: 'picker', tellMarks: () => {},
    lastState: { sessions: rows },
    rowsOf: () => rows,
    rows: [],
    rowKey: r => `s:${r.id}`,
    snoozeState: { active: {}, woken: {} },
    saveSnoozeState: () => {},
    scheduleSnoozeTimer: () => {},
    regroup: () => {},
    resendWindowSets: () => log.sent.push(Object.keys(ctx.seen)),
    loadAnswers: id => log.loaded.push(id),
    leaveAnswers: () => {},
    invoke: (cmd, args) => {
      log.invoked.push(cmd);
      if (cmd !== 'seen_session') return Promise.resolve();
      log.seen.push(args.id);
      return seenFails ? Promise.reject(new Error(seenFails)) : Promise.resolve();
    },
    render: () => {},
    shownModeAndQuery: () => ({ mode: 'answers' }),
    askKeydown: () => false,
    keysOpen: false, commentOpen: false, infoOpen: false,
    menuOpen: false, menuSubmenu: null, menuMainData: null, menuKey: null,
    menuActions: [], menuKeysShown: [], menuActive: 0,
    actionsTitle: { textContent: '' },
    actionsEmpty: { style: {} },
    actionsList: {
      innerHTML: '',
      querySelector: () => log.custom,
      // Строка меню для `openSnoozeCustom`: поле появляется, когда в подпись пишут разметку.
      querySelectorAll: () => ctx.menuActions.map(() => ({
        querySelector: (s) => {
          if (s === '#snooze-custom-input') return log.custom;
          if (s !== '.action-label') return { textContent: '' };
          return { set innerHTML(_) { log.custom = { value: '', focus: () => {}, addEventListener: () => {} }; } };
        },
      })),
    },
    actionsBackdrop: node(),
    actionIcons: {},
    resolvedTheme: () => 'dark',
    search: { blur: () => {}, focus: () => {} },
    escapeHtml: s => String(s),
    sessionName: s => s.title || s.label || String(s.id ?? ''),
    shortPath: p => p,
    renderMenu: data => log.menus.push(data),
    paintMenu: () => {},
    paintSnoozeCustom: () => {},
  };
  vm.createContext(ctx);
  assert.ok(KEYDOWN, 'обработчик keydown не найден в sessions.html');
  assert.ok(CODE_TO_ACTION, 'CODE_TO_ACTION не найден в sessions.html');
  vm.runInContext(CODE_TO_ACTION[0] + ['markSeen', 'markSeenNow', 'sendMark', 'actionIconHtml', 'showMenu', 'menuBack', 'runAction', 'notesNow', 'sendingThis', 'answersRow', 'goToNeighbour', 'lastInQueue', 'applyAnswers', 'answersKeydown',
    'snoozeRow', 'closeMenu', 'renderSnoozeMenu', 'openAnswersSnooze', 'snoozeFromMenu', 'nextAfterSnooze',
    'openSnoozeCustom', 'runMenuAction', 'moveMenu'].map(sourceOf).join('\n') + KEYDOWN[0], ctx, { filename: 'sessions.html' });
  const press = (code, k = code, mods = {}) => {
    const e = { code, key: k, ...mods, prevented: false };
    e.preventDefault = () => { e.prevented = true; };
    onKeydown(e);
    return e;
  };
  const ctrlS = mods => press('KeyS', 's', { ctrlKey: true, ...mods });
  const snoozed = () => Object.keys(ctx.snoozeState.active);
  const hidden = () => log.invoked.filter(c => c === 'hide_picker').length;
  return { ctx, log, press, ctrlS, snoozed, hidden };
}

/** Список, а не Answer: `^S` по строке `rows[active]`, на неё её ставит мышь. */
function listPage(rows, opts) {
  const p = page(null, { rows: rows.filter(Boolean), ...opts });
  p.ctx.rows = rows;
  return p;
}

test('s → экран сроков с именем сессии, цифра откладывает её и ведёт к следующей', () => {
  for (const [kind, f] of Object.entries(FRAMES)) {
    const { ctx, log, press, snoozed } = page(f);
    press('KeyS', 's');
    assert.strictEqual(ctx.menuOpen, true, kind);
    assert.strictEqual(ctx.actionsTitle.textContent, 'row one — Snooze', kind);
    assert.deepStrictEqual(snoozed(), [], `${kind}: до выбора срока не отложена`);
    const before = Math.floor(Date.now() / 1000);
    press('Digit1', '1');
    assert.deepStrictEqual(snoozed(), ['s1'], kind);
    const sec = ctx.snoozeState.active.s1 - before;
    assert.ok(sec >= 3600 && sec < 3660, `${kind}: срок 1h`);
    assert.strictEqual(ctx.menuOpen, false, kind);
    assert.ok(ctx.answersDone.has('s1'), kind);
    assert.deepStrictEqual(log.loaded, ['s2'], kind);
    assert.deepStrictEqual(log.seen, ['s1'], `${kind}: отложенная просмотрена`);
    assert.deepStrictEqual(log.sent, [['s1']], `${kind}: набор окон уходит уже с отметкой`);
  }
});

test('стрелка и Enter выбирают срок так же', () => {
  const { log, press, snoozed } = page(FRAMES.review);
  press('KeyS', 's');
  press('ArrowDown');
  press('Enter');
  assert.deepStrictEqual(snoozed(), ['s1']);
  assert.deepStrictEqual(log.loaded, ['s2']);
});

test('отложена последняя ждущая — пикер закрывается', () => {
  const { log, press, hidden } = page({ ...FRAMES.review, waiting: [waiting[0]] });
  press('KeyS', 's');
  press('Digit1', '1');
  assert.deepStrictEqual(log.loaded, []);
  assert.strictEqual(hidden(), 1);
});

test('Esc, ←, Backspace и «← Back» возвращают тот же кадр Answer с набранным', () => {
  const picked = A.onKey(A.initialState(FRAMES.choices), 'a').state;
  for (const back of ['Escape', 'ArrowLeft', 'Backspace', 'click']) {
    const { ctx, log, press, snoozed } = page(FRAMES.choices);
    ctx.answersState = picked;
    press('KeyS', 's');
    if (back === 'click') {
      ctx.menuActive = ctx.menuActions.length - 1;
      ctx.runMenuAction();
    } else press(back);
    assert.strictEqual(ctx.menuOpen, false, back);
    assert.strictEqual(ctx.answersState, picked, back);
    assert.deepStrictEqual([snoozed(), log.loaded, log.menus], [[], [], []], `${back}: главного меню нет`);
    assert.deepStrictEqual(log.seen, [], `${back}: отмена отметку не шлёт`);
  }
});

test('Custom: Enter откладывает, Esc возвращает на экран сроков', () => {
  const { ctx, log, press, snoozed } = page(FRAMES.review);
  press('KeyS', 's');
  log.custom = { value: '2h' };
  press('Escape');
  assert.strictEqual(ctx.menuOpen, true);
  assert.strictEqual(ctx.menuSubmenu, 'snooze');
  press('Enter');
  assert.deepStrictEqual(snoozed(), ['s1']);
  assert.deepStrictEqual(log.loaded, ['s2']);
});

test('кадр сменился под открытым экраном — откладывается та, для которой открыли', () => {
  const { ctx, log, press, snoozed, hidden } = page(FRAMES.review);
  press('KeyS', 's');
  ctx.answersState = A.initialState({ ...FRAMES.review, id: 's2', name: 'two' });
  press('Digit1', '1');
  assert.deepStrictEqual(snoozed(), ['s1']);
  assert.deepStrictEqual(log.seen, ['s1']);
  assert.deepStrictEqual([log.loaded, hidden()], [[], 0], 'чужой кадр не трогаем');
});

test('сессии нет в списке: имя из кадра, откладывается по id', () => {
  const { ctx, press, snoozed } = page(FRAMES.review, { rows: [] });
  press('KeyS', 's');
  assert.strictEqual(ctx.actionsTitle.textContent, 'one — Snooze');
  press('Digit1', '1');
  assert.deepStrictEqual(snoozed(), ['s1']);
});

test('из ^K прежнее: строка берётся из rows, «назад» ведёт в главное меню', () => {
  const { ctx, log, press, snoozed } = page(FRAMES.review);
  ctx.answersState = null;
  ctx.rows = [{ id: 'k1' }];
  const data = { key: 's:k1', label: 'k', actions: [{ id: 'snooze' }] };
  ctx.renderSnoozeMenu(data);
  press('Escape');
  assert.deepStrictEqual(log.menus, [data]);
  ctx.renderSnoozeMenu(data);
  press('Digit1', '1');
  assert.deepStrictEqual(snoozed(), ['k1']);
  assert.deepStrictEqual(log.seen, ['k1']);
  assert.deepStrictEqual(log.loaded, []);
});

// ── клавиши сроков ──────────────────────────────────────────────────────────

test('клавиша срока равна числу часов, ` и ё — полчаса', () => {
  const keys = [['Backquote', '`', 1800], ['Backquote', 'ё', 1800],
    ...[1, 2, 3, 4, 6, 8].map(h => [`Digit${h}`, String(h), h * 3600])];
  for (const [code, key, sec] of keys) {
    const { ctx, press, ctrlS } = listPage([live('a1')]);
    ctrlS();
    const before = Math.floor(Date.now() / 1000);
    assert.ok(press(code, key).prevented, key);
    const got = ctx.snoozeState.active.a1 - before;
    assert.ok(got >= sec && got < sec + 60, `${key}: ${got}`);
    assert.strictEqual(ctx.menuOpen, false, key);
  }
});

// ── последний срок ──────────────────────────────────────────────────────────

test('до первого выбора строки last нет, s гасится и ничего не откладывает', () => {
  const { ctx, press, ctrlS, snoozed } = listPage([live('a1')]);
  ctrlS();
  assert.strictEqual(ctx.menuActions[0].id, 'snooze:30m');
  assert.ok(press('KeyS', 's').prevented);
  assert.deepStrictEqual([ctx.menuOpen, snoozed()], [true, []]);
});

test('после выбора из списка и из Custom строка last первой, s и ы откладывают на тот же срок', () => {
  const cases = [
    ['Digit8', null, 28800, '8h (last)'],
    [null, '2h 30m', 9000, '2h 30m (last)'],
    [null, '24', 86400, '24h (last)'],
    [null, '18', 64800, '18h (last)'],
  ];
  for (const [code, custom, sec, label] of cases) {
    for (const k of ['s', 'ы']) {
      const { ctx, log, press, ctrlS } = listPage([live('a1'), live('a2')]);
      ctrlS();
      if (code) press(code, code.slice(5));
      else {
        log.custom = { value: custom };
        press('Enter');
        log.custom = null;
      }
      ctx.active = 1;
      ctrlS();
      const first = ctx.menuActions[0];
      assert.deepStrictEqual([first.id, first.label, first.durationSec, ctx.menuActive], ['snooze:last', label, sec, 0]);
      assert.ok(ctx.actionsList.innerHTML.includes(`${first.until} · s`), label);
      const before = Math.floor(Date.now() / 1000);
      assert.ok(press('KeyS', k).prevented, k);
      const got = ctx.snoozeState.active.a2 - before;
      assert.ok(got >= sec && got < sec + 60, `${label} ${k}: ${got}`);
      assert.strictEqual(ctx.menuOpen, false);
    }
  }
});

test('совпавший с готовым пунктом срок всё равно стоит строкой, Enter берёт её', () => {
  const { ctx, press, ctrlS, snoozed } = listPage([live('a1')]);
  ctx.snoozeState = { active: {}, woken: {}, last: 7200 };
  ctrlS();
  assert.deepStrictEqual([...ctx.menuActions.slice(0, 2).map(a => a.id)], ['snooze:last', 'snooze:30m']);
  assert.ok(ctx.menuActions.some(a => a.id === 'snooze:2h'));
  press('Enter');
  assert.deepStrictEqual(snoozed(), ['a1']);
});

test('s, s в Answer откладывает и ведёт к следующей, автоповтор — нет', () => {
  const { ctx, log, press, snoozed } = page(FRAMES.review);
  ctx.snoozeState = { active: {}, woken: {}, last: 3600 };
  press('KeyS', 's');
  assert.ok(press('KeyS', 's', { repeat: true }).prevented);
  assert.deepStrictEqual([ctx.menuOpen, snoozed()], [true, []]);
  press('KeyS', 's');
  assert.deepStrictEqual(snoozed(), ['s1']);
  assert.deepStrictEqual(log.loaded, ['s2']);
});

test('при открытом поле Custom s достаётся полю', () => {
  const { ctx, press, ctrlS, snoozed } = listPage([live('a1')]);
  ctx.snoozeState = { active: {}, woken: {}, last: 3600 };
  ctrlS();
  press('KeyC', 'c');
  assert.ok(!press('KeyS', 's').prevented);
  assert.deepStrictEqual([ctx.menuOpen, snoozed()], [true, []]);
});

test('цифры без срока и прочие буквы гасятся, экран остаётся', () => {
  const { ctx, press, ctrlS, snoozed, log } = listPage([live('a1')]);
  ctrlS();
  for (const [code, k] of [['Digit0', '0'], ['Digit5', '5'], ['Digit7', '7'], ['Digit9', '9'], ['KeyB', 'b']]) {
    assert.ok(press(code, k).prevented, code);
  }
  assert.deepStrictEqual([ctx.menuOpen, ctx.menuSubmenu, snoozed(), log.custom], [true, 'snooze', [], null]);
});

test('c открывает поле Custom и в него не печатается, в том числе в русской раскладке', () => {
  for (const k of ['c', 'с']) {
    const { ctx, press, ctrlS, snoozed, log } = listPage([live('a1')]);
    ctrlS();
    assert.ok(press('KeyC', k).prevented, k);
    assert.ok(log.custom, k);
    assert.strictEqual(ctx.menuActions[ctx.menuActive].id, 'snooze:custom', k);
    assert.deepStrictEqual([ctx.menuOpen, snoozed()], [true, []], k);
  }
});

test('при открытом поле цифры и c достаются полю', () => {
  const { ctx, press, ctrlS, snoozed } = listPage([live('a1')]);
  ctrlS();
  press('KeyC', 'c');
  for (const k of '0123456789') assert.ok(!press(`Digit${k}`, k).prevented, k);
  for (const k of '`ё') assert.ok(!press('Backquote', k).prevented, k);
  assert.ok(!press('KeyC', 'c').prevented, 'c');
  assert.deepStrictEqual([ctx.menuOpen, snoozed()], [true, []]);
});

// ── ^S в списке ─────────────────────────────────────────────────────────────

test('^S открывает экран для строки под мышью, цифра откладывает её и отмечает', () => {
  const { ctx, log, press, ctrlS, snoozed, hidden } = listPage([live('a1'), live('a2')]);
  ctx.active = 1;
  assert.ok(ctrlS().prevented);
  assert.strictEqual(ctx.actionsTitle.textContent, 'a2 row — Snooze');
  press('Digit2', '2');
  assert.deepStrictEqual(snoozed(), ['a2']);
  assert.deepStrictEqual(log.seen, ['a2']);
  assert.deepStrictEqual(log.sent, [['a2']]);
  assert.deepStrictEqual([ctx.menuOpen, hidden(), log.modes], [false, 0, []], 'пикер остаётся, снимки не открыты');
});

test('^S и Custom: отметка та же', () => {
  const { log, press, ctrlS, snoozed } = listPage([live('a1')]);
  ctrlS();
  log.custom = { value: '45m' };
  press('Enter');
  assert.deepStrictEqual(snoozed(), ['a1']);
  assert.deepStrictEqual(log.seen, ['a1']);
});

test('^S по отложенной продлевает срок', () => {
  const { ctx, log, press, ctrlS } = listPage([live('a1')]);
  ctx.snoozeState = SessionSnooze.snoozeSession(ctx.snoozeState, 'a1', 60, Math.floor(Date.now() / 1000));
  const was = ctx.snoozeState.active.a1;
  ctrlS();
  press('Digit2', '2');
  assert.ok(ctx.snoozeState.active.a1 > was);
  assert.deepStrictEqual(log.seen, ['a1']);
});

test('экран от ^S: Esc, ←, Backspace и «← Back» возвращают в список', () => {
  for (const back of ['Escape', 'ArrowLeft', 'Backspace', 'click']) {
    const { ctx, log, press, ctrlS, snoozed } = listPage([live('a1')]);
    ctrlS();
    if (back === 'click') {
      ctx.menuActive = ctx.menuActions.length - 1;
      ctx.runMenuAction();
    } else press(back);
    assert.strictEqual(ctx.menuOpen, false, back);
    assert.deepStrictEqual([snoozed(), log.seen, log.menus], [[], [], []], back);
  }
});

test('^S молчит не на живой сессии этой машины, но webview его не получает', () => {
  const cases = {
    история: live('h', { live: false }),
    сосед: live('n', { windowHost: 'other' }),
    проект: { kind: 'project', label: 'p', cwd: '/p' },
    заголовок: { kind: 'section', label: 'Active' },
    'строка детей': { kind: 'child-strip', id: 'c', cwd: '/p', live: true },
    пусто: undefined,
  };
  for (const [name, row] of Object.entries(cases)) {
    const { ctx, log, ctrlS } = listPage([row]);
    assert.ok(ctrlS().prevented, name);
    assert.deepStrictEqual([ctx.menuOpen, log.modes], [false, []], name);
  }
});

test('^S: автоповтор второй раз не открывает, поверх открытого экрана гасится', () => {
  const { ctx, press, ctrlS } = listPage([live('a1')]);
  assert.ok(ctrlS({ repeat: true }).prevented);
  assert.strictEqual(ctx.menuOpen, false);
  ctrlS();
  press('ArrowDown');
  assert.ok(ctrlS({ repeat: true }).prevented);
  assert.strictEqual(ctx.menuActive, 1, 'экран не открыт заново');
});

test('^S в режиме ответов ничего не делает и в снимки не уводит', () => {
  const { ctx, log, ctrlS } = page(FRAMES.review);
  ctx.rows = [live('a1')];
  assert.ok(ctrlS().prevented);
  assert.deepStrictEqual([ctx.menuOpen, log.modes], [false, []]);
});

test('список перестроился под экраном — откладывается та, на которой открыли', () => {
  const { ctx, log, press, ctrlS, snoozed } = listPage([live('a1'), live('a2')]);
  ctx.lastState.sessions.push(live('a3'));
  ctx.active = 1;
  ctrlS();
  ctx.rows = [live('a3')];
  ctx.active = 0;
  press('Digit1', '1');
  assert.deepStrictEqual(snoozed(), ['a2']);
  assert.deepStrictEqual(log.seen, ['a2']);
});

test('отказ просьбы об отметке виден человеку', async () => {
  const { log, press, ctrlS, snoozed } = listPage([live('a1')], { seenFails: 'no manager' });
  ctrlS();
  press('Digit1', '1');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepStrictEqual(snoozed(), ['a1']);
  assert.deepStrictEqual(log.notices, ['Mark seen failed: Error: no manager']);
});

// ── кнопка на панели задач ──────────────────────────────────────────────────

test('отложенная с непросмотренным итогом уходит с таскбара первой же отправкой', () => {
  const now = Math.floor(Date.now() / 1000);
  const state = {
    generated: now,
    windowHosts: [{ host: 'nb', http: { port: 9722 } }],
    sessions: [{
      id: 't1', title: 'one', cwd: '/p', live: true, mtime: now - 60,
      agent: { state: 'idle', event: 'attention', updated: now - 60 },
      windows: [{ host: 'nb', focusedAt: now - 3600 }],
    }],
  };
  const sent = [];
  const ctx = {
    phoneList: () => false,
    window: {
      SessionList: require('../frontend-src/session-list.js'),
      SessionSnooze, SessionWindows,
      StaleItems: require('../frontend-src/stale-items.js'),
      CacheWarn: require('../frontend-src/cache-warn.js'),
      TaskbarHide: require('../frontend-src/taskbar-hide.js'),
    },
    PICKER_OS: 'windows',
    CONFIG: { windowHost: 'nb', cacheWarnMinutes: 0, stale: { sessionHours: 2 } },
    toggles: { hideDimmedWindows: true, dimStale: true },
    lastState: state,
    seen: {}, localUnread: {}, error: '',
    snoozeState: { active: {}, woken: {} },
    snoozeResolved: null, dimmedSent: new Set(),
    ROLE: 'picker', tellMarks: () => {},
    saveSnoozeState: () => {}, scheduleSnoozeTimer: () => {}, regroup: () => {}, render: () => {},
    managerReachable: () => true,
    managerHttpHere: () => 'nb:9722',
    showNotice: () => {},
    invoke: () => Promise.resolve(),
    cacheWarn: { update: () => {} },
    taskbarHide: { update: sets => sent.push([...sets.values()].flatMap(set => set.body.sessions)) },
  };
  vm.createContext(ctx);
  vm.runInContext(['rowsOf', 'staleSettings', 'snoozeOptsFor', 'dimmedAt', 'refreshSnoozeResolved',
    'taskbarHideEnabled', 'sendWindowSets', 'resendWindowSets', 'markSeen', 'markSeenNow', 'sendMark', 'snoozeRow']
    .map(sourceOf).join('\n'), ctx, { filename: 'sessions.html' });
  ctx.resendWindowSets();
  ctx.snoozeRow(ctx.rowsOf(state)[0], 3600);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(sent)), [[], ['t1']]);
});

test('отказ записи snooze при открытом Answer виден уведомлением, в списке — прежней строкой ошибки', async () => {
  const run = async (answersState) => {
    const notices = [];
    const ctx = {
      error: '', answersState, snoozeState: {}, tellMarks: () => {}, render: () => {},
      showNotice: text => notices.push(text),
      invoke: () => Promise.reject(new Error('disk full')),
    };
    vm.createContext(ctx);
    vm.runInContext(sourceOf('saveSnoozeState'), ctx);
    await ctx.saveSnoozeState();
    return { notices, error: ctx.error };
  };
  assert.deepStrictEqual(await run({}), { notices: ['Snooze not saved: Error: disk full'], error: 'Error: disk full' });
  assert.deepStrictEqual(await run(null), { notices: [], error: 'Error: disk full' });
});
