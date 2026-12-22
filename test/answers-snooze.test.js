// Клавиша `s` режима ответов — отложить сессию кадра тем же экраном сроков, что
// в `^K`. Функции и обработчик клавиш вычитываются из sessions.html и
// исполняются в vm, как у соседей.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const A = require('../frontend-src/picker-answers.js');
const ActionHotkey = require('../frontend-src/action-hotkey.js');
const SessionSnooze = require('../frontend-src/session-snooze.js');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

const KEYDOWN = SESSIONS_HTML.match(/\n {2}document\.addEventListener\('keydown', \(e\) => \{\n {4}\/\/ Окно ввода задачи[\s\S]*?\n {2}\}\);\n/);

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
    assert.ok(A.render(A.initialState(f), 0).includes('e window · s snooze · ^R refresh'), kind);
  }
  assert.ok(!A.render(A.errorState('x'), 0).includes('s snooze'));
});

// ── страница ────────────────────────────────────────────────────────────────

function page(frame, { rows = [{ id: 's1', label: 'row one', cwd: '/p' }] } = {}) {
  const log = { loaded: [], invoked: [], seen: [], menus: [], custom: null };
  let onKeydown;
  const node = () => ({ classList: { add: () => {}, remove: () => {} }, setAttribute: () => {} });
  const ctx = {
    window: {
      PickerAnswers: A, ActionHotkey, SessionSnooze,
      ActionIcons: { actionIcon: () => ({ kind: 'glyph', text: 'z' }) },
    },
    document: { addEventListener: (_, fn) => { onKeydown = fn; }, activeElement: null },
    CONFIG: { annotateKey: 'Alt+Q' },
    answersState: A.initialState(frame),
    answersBusy: false,
    answersDone: new Set(),
    answersPicks: new Map(),
    answersReplies: new Map(),
    answersNotes: new Map(),
    answersDraft: null,
    keepDraft: () => {},
    lastState: { sessions: rows },
    rowsOf: () => rows,
    rows: [],
    rowKey: r => `s:${r.id}`,
    snoozeState: { active: {}, woken: {} },
    saveSnoozeState: () => {},
    scheduleSnoozeTimer: () => {},
    regroup: () => {},
    resendWindowSets: () => {},
    markSeenNow: row => { log.seen.push(row.id); return Promise.resolve(''); },
    loadAnswers: id => log.loaded.push(id),
    leaveAnswers: () => {},
    invoke: cmd => log.invoked.push(cmd),
    render: () => {},
    shownModeAndQuery: () => ({ mode: 'answers' }),
    askKeydown: () => false,
    keysOpen: false, commentOpen: false, infoOpen: false,
    menuOpen: false, menuSubmenu: null, menuMainData: null, menuKey: null,
    menuActions: [], menuKeysShown: [], menuActive: 0,
    actionsTitle: { textContent: '' },
    actionsEmpty: { style: {} },
    actionsList: { innerHTML: '', querySelector: () => log.custom },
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
  vm.runInContext(['notesNow', 'sendingThis', 'answersRow', 'goToNeighbour', 'applyAnswers', 'answersKeydown',
    'snoozeRow', 'closeMenu', 'renderSnoozeMenu', 'openAnswersSnooze', 'snoozeFromMenu', 'snoozeFromAnswers',
    'openSnoozeCustom', 'runMenuAction', 'moveMenu'].map(sourceOf).join('\n') + KEYDOWN[0], ctx, { filename: 'sessions.html' });
  const press = (code, k = code) => onKeydown({ code, key: k, preventDefault: () => {} });
  const snoozed = () => Object.keys(ctx.snoozeState.active);
  return { ctx, log, press, snoozed };
}

test('s → экран сроков с именем сессии, цифра откладывает её и ведёт к следующей', () => {
  for (const [kind, f] of Object.entries(FRAMES)) {
    const { ctx, log, press, snoozed } = page(f);
    press('KeyS', 's');
    assert.strictEqual(ctx.menuOpen, true, kind);
    assert.strictEqual(ctx.actionsTitle.textContent, 'row one — Snooze', kind);
    assert.deepStrictEqual(snoozed(), [], `${kind}: до выбора срока не отложена`);
    const before = Math.floor(Date.now() / 1000);
    press('Digit2', '2');
    assert.deepStrictEqual(snoozed(), ['s1'], kind);
    assert.ok(ctx.snoozeState.active.s1 >= before + 3600, `${kind}: срок 1h`);
    assert.strictEqual(ctx.menuOpen, false, kind);
    assert.ok(ctx.answersDone.has('s1'), kind);
    assert.deepStrictEqual(log.loaded, ['s2'], kind);
    assert.deepStrictEqual(log.seen, [], `${kind}: просмотренной не помечается`);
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
  const { log, press } = page({ ...FRAMES.review, waiting: [waiting[0]] });
  press('KeyS', 's');
  press('Digit1', '1');
  assert.deepStrictEqual(log.loaded, []);
  assert.deepStrictEqual(log.invoked, ['hide_picker']);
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
  const { ctx, log, press, snoozed } = page(FRAMES.review);
  press('KeyS', 's');
  ctx.answersState = A.initialState({ ...FRAMES.review, id: 's2', name: 'two' });
  press('Digit1', '1');
  assert.deepStrictEqual(snoozed(), ['s1']);
  assert.deepStrictEqual([log.loaded, log.invoked], [[], []], 'чужой кадр не трогаем');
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
  assert.deepStrictEqual([log.loaded, log.invoked], [[], []]);
});
