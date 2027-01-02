// Доводка кадра review на самой странице: `q` на последней закрывает пикер,
// `w` закрывает сессию. Функции вычитываются из sessions.html и исполняются в
// vm — тем же приёмом, что в answers-review-page.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const NO_SUGGEST = require('./no-suggest');

const PickerAnswers = require('../frontend-src/picker-answers.js');
const ActionHotkey = require('../frontend-src/action-hotkey.js');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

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
const waiting = ids => ids.map(id => ({ id, name: id }));
const review = (id, ids, over = {}) => ({
  version: `v-${id}`, id, name: id, state: 'idle', at: 1000, kind: 'review',
  text: 'Готово.', notesOk: true, waiting: waiting(ids), ...over,
});

/**
 * Страница на кадре review. `endReply` — что ответит закрытие сессии (функция
 * или значение); `frames` — кадры, которые «менеджер» отдаёт по id.
 */
function page({ frame = review('s1', ['s1', 's2']), endReply = { ok: true } } = {}) {
  const log = { seen: [], hidden: 0, ended: [], loaded: [], notices: [], left: 0 };
  const ctx = {
    window: { PickerAnswers, ActionHotkey, getSelection: () => ({ removeAllRanges: () => {}, toString: () => '' }) },
    document: { activeElement: null },
    CONFIG: { annotateKey: 'Alt+Q', answersAfterSend: 'next' },
    answersState: PickerAnswers.initialState(frame),
    answersBusy: false, answersReopening: new Set(),
    answersEnding: false,
    answersDone: new Set(),
    answersNotes: new Map(),
    answersPicks: new Map(),
    answersReplies: new Map(),
    keepDraft: () => {},
    answersDraft: null,
    answersBox: { value: '', hidden: true, focus: () => {} },
    answersReply: { value: '', hidden: true, focus: () => {} },
    answersPanel: { querySelector: () => null },
    shownQuestions: () => ctx.answersPanel,
    answersZoom: 100,
    lastState: { sessions: [] },
    rowsOf: () => [],
    markSeenNow: row => { log.seen.push(row.id); return Promise.resolve(''); },
    showNotice: m => log.notices.push(m),
    endSession: id => { log.ended.push(id); return Promise.resolve(typeof endReply === 'function' ? endReply(id) : endReply); },
    invoke: async (cmd) => { if (cmd === 'hide_picker') log.hidden++; },
    loadAnswers: id => log.loaded.push(id),
    render: () => {},
    leaveAnswers: () => { log.left++; },
    focusSearch: () => {},
    shownModeAndQuery: () => ({ mode: 'answers' }),
  };
  vm.createContext(ctx);
  vm.runInContext(['notesNow', 'sendingThis', 'withOpenNote', 'closeDraft', 'finishDraft', 'draftKeydown', 'guardFieldKeys', 'replyKeydown',
    'answersRow', 'seenFromAnswers', 'goToNeighbour', 'lastInQueue', 'endFromAnswers', 'applyAnswers', 'answersKeydown'].map(sourceOf).join('\n')
    + '\nfunction annotateSelection() {}' + NO_SUGGEST, ctx, { filename: 'sessions.html' });
  /** Показать кадр сессии `id` так, как это делает loadAnswers после перехода. */
  ctx.show = f => { ctx.answersState = PickerAnswers.initialState(f); };
  return { ctx, log };
}

// ── q на последней ──────────────────────────────────────────────────────────

test('две готовые сессии: q, q — пикер скрыт, хотя второй кадр ещё несёт первую', () => {
  const { ctx, log } = page();
  ctx.answersKeydown(key('KeyQ', 'q'));
  assert.deepStrictEqual(log.loaded, ['s2']);
  assert.strictEqual(log.hidden, 0);
  ctx.show(review('s2', ['s1', 's2']));
  ctx.answersKeydown(key('KeyQ', 'q'));
  assert.deepStrictEqual(log.seen, ['s1', 's2']);
  assert.deepStrictEqual(log.loaded, ['s2'], 'дальше идти некуда');
  assert.strictEqual(log.hidden, 1);
  assert.strictEqual(log.left, 1);
});

test('q на единственной ждущей — пикер скрыт', () => {
  const { ctx, log } = page({ frame: review('s1', ['s1']) });
  ctx.answersKeydown(key('KeyQ', 'q'));
  assert.strictEqual(log.hidden, 1);
});

test('й на физической Q — то же, что q', () => {
  const { ctx, log } = page({ frame: review('s1', ['s1']) });
  assert.strictEqual(ctx.answersKeydown(key('KeyQ', 'й')), true);
  assert.deepStrictEqual(log.seen, ['s1']);
  assert.strictEqual(log.hidden, 1);
});

test('Tab на последней — подсказка, пикер не закрывается, в набор ничего не попадает', () => {
  const { ctx, log } = page({ frame: review('s1', ['s1']) });
  ctx.answersKeydown(key('Tab', 'Tab'));
  assert.strictEqual(log.hidden, 0);
  assert.strictEqual(ctx.answersState.hint, 'nobody else is waiting');
  assert.strictEqual(ctx.answersDone.size, 0);
});

test('Tab и Shift+Tab обходят разобранные', () => {
  const { ctx, log } = page({ frame: review('s2', ['s1', 's2', 's3']) });
  ctx.answersDone.add('s3');
  ctx.answersKeydown(key('Tab', 'Tab'));
  ctx.answersKeydown(key('Tab', 'Tab', { shiftKey: true }));
  assert.deepStrictEqual(log.loaded, ['s1', 's1']);
});

test('q на сессии не из waiting при непустом списке — идёт к первой ждущей, не закрывает', () => {
  const { ctx, log } = page({ frame: review('gone', ['s1', 's2']) });
  ctx.answersKeydown(key('KeyQ', 'q'));
  assert.deepStrictEqual(log.loaded, ['s1']);
  assert.strictEqual(log.hidden, 0);
});

// ── w ───────────────────────────────────────────────────────────────────────

test('w на idle: закрыть, пометить разобранной, перейти к следующей', async () => {
  const { ctx, log } = page();
  assert.strictEqual(ctx.answersKeydown(key('KeyW', 'ц')), true);
  await flush();
  assert.deepStrictEqual(log.ended, ['s1']);
  assert.ok(ctx.answersDone.has('s1'));
  assert.deepStrictEqual(log.loaded, ['s2']);
  assert.strictEqual(log.hidden, 0);
});

test('w на последней закрывает сессию и пикер', async () => {
  const { ctx, log } = page({ frame: review('s1', ['s1']) });
  ctx.answersKeydown(key('KeyW', 'w'));
  await flush();
  assert.strictEqual(log.hidden, 1);
});

test('w: not-running — «уже закрыта», как успех', async () => {
  const { ctx, log } = page({ endReply: { ok: false, error: 'not-running', why: 'no process' } });
  ctx.answersKeydown(key('KeyW', 'w'));
  await flush();
  assert.ok(ctx.answersDone.has('s1'));
  assert.deepStrictEqual(log.loaded, ['s2']);
});

test('w: отказ — подсказка с причиной, дальше не идём, в набор не попадает', async () => {
  for (const [reply, text] of [
    [{ ok: false, error: 'pid-mismatch', why: 'x' }, 'pid mismatch'],
    [{ ok: false, error: 'timeout', why: 'x' }, 'timed out'],
    [{ ok: false, error: 'unavailable', why: 'claude agents did not answer' }, 'claude is not answering'],
  ]) {
    const { ctx, log } = page({ endReply: reply });
    ctx.answersKeydown(key('KeyW', 'w'));
    await flush();
    assert.ok(ctx.answersState.hint.includes(text), ctx.answersState.hint);
    assert.ok(log.notices.some(n => n.includes(text)), JSON.stringify(log.notices));
    assert.deepStrictEqual(log.loaded, []);
    assert.strictEqual(log.hidden, 0);
    assert.strictEqual(ctx.answersDone.size, 0);
  }
});

test('w: исключение транспорта (ssh) — тоже подсказка, без перехода', async () => {
  const { ctx, log } = page({ endReply: () => { throw new Error('ssh: connection refused'); } });
  ctx.endSession = async () => { throw new Error('ssh: connection refused'); };
  ctx.answersKeydown(key('KeyW', 'w'));
  await flush();
  assert.ok(ctx.answersState.hint.includes('connection refused'), ctx.answersState.hint);
  assert.deepStrictEqual(log.loaded, []);
  assert.strictEqual(ctx.answersDone.size, 0);
});

test('w на работающей — подсказка busy, команда не уходит', async () => {
  const { ctx, log } = page({ frame: review('s1', ['s1', 's2'], { state: 'active' }) });
  ctx.answersKeydown(key('KeyW', 'w'));
  await flush();
  assert.deepStrictEqual(log.ended, []);
  assert.ok(ctx.answersState.hint.includes('busy'));
});

test('w дважды, пока команда идёт, — одна команда', async () => {
  let release;
  const { ctx, log } = page({ endReply: () => new Promise(r => { release = r; }) });
  ctx.answersKeydown(key('KeyW', 'w'));
  ctx.answersKeydown(key('KeyW', 'w'));
  assert.deepStrictEqual(log.ended, ['s1']);
  release({ ok: true });
  await flush();
  assert.deepStrictEqual(log.loaded, ['s2']);
});

test('w: человек ушёл Tab-ом, пока шла команда, — сессия в наборе, чужой кадр не трогаем', async () => {
  let release;
  const { ctx, log } = page({ endReply: () => new Promise(r => { release = r; }) });
  ctx.answersKeydown(key('KeyW', 'w'));
  ctx.show(review('s2', ['s1', 's2']));
  release({ ok: true });
  await flush();
  assert.ok(ctx.answersDone.has('s1'));
  assert.deepStrictEqual(log.loaded, []);
  assert.strictEqual(log.hidden, 0);
});

test('w в открытом поле ответа — ввод, ничего не закрывает', async () => {
  const { ctx, log } = page();
  ctx.answersState = PickerAnswers.setReply({ ...ctx.answersState, reply: { text: '' } }, '');
  const e = key('KeyW', 'w');
  ctx.answersKeydown(e);
  assert.strictEqual(e.prevented, false);
  assert.deepStrictEqual(log.ended, []);
});

test('w в choices — не буква варианта', async () => {
  const f = { ...review('s1', ['s1', 's2']), kind: 'choices', questions: [{ n: 1, text: 'x', options: [{ letter: 'w', text: 'Да' }] }] };
  const { ctx, log } = page({ frame: f });
  ctx.answersKeydown(key('KeyW', 'w'));
  await flush();
  assert.deepStrictEqual(log.ended, ['s1']);
  assert.deepStrictEqual(ctx.answersState.picks, []);
});

// ── сброс набора ────────────────────────────────────────────────────────────

test('набор сбрасывается при показе режима и при выходе из него', () => {
  assert.ok(sourceOf('openAnswers').includes('answersDone.clear()'), 'openAnswers обязана чистить набор');
  assert.ok(/answersState = null;[\s\S]{0,200}answersDone\.clear\(\)|answersDone\.clear\(\)[\s\S]{0,200}answersState = null;/.test(sourceOf('render')),
    'выход из режима (render) обязан чистить набор');
});

test('отправка ответа передаёт набор в onResult: после неё последняя закрывает пикер', () => {
  assert.ok(/onResult\([^)]*answersDone/.test(sourceOf('sendAnswers')), 'sendAnswers должна отдать onResult набор разобранных');
});

// ── шапка ───────────────────────────────────────────────────────────────────

function headPage(rows) {
  const ctx = {
    ...require('../frontend-src/session-glyph'), CONFIG: { sshHost: 'remote' },
    window: { PickerAnswers: require('../frontend-src/picker-answers'), SessionGroups: { labelSessions: list => list.map(r => ({ ...r, label: r.label ?? r.title })) }, UiState: require('../frontend-src/ui-state.js') },
    uiToggles: {},
    lastState: { sessions: [] },
    bellMode: null,
    rowsOf: () => rows,
    statusDotHtml: row => `<div class="dot ${row.state}"></div>`,
    sessionNameHtml: (row, depth) => `<span class="label">${row.label}</span>[d${depth}]`,
  };
  vm.createContext(ctx);
  vm.runInContext(sourceOf('answersHeadHtml'), ctx, { filename: 'sessions.html' });
  return ctx;
}

test('шапка: точка и имя строки списка — тем же кодом, что строка списка', () => {
  const ctx = headPage([{ id: 's1', label: 'sign-pdf', state: 'idle' }]);
  assert.strictEqual(
    ctx.answersHeadHtml({ id: 's1' }),
    '<div class="dot idle"></div><div class="text"><div class="name"><span class="label ans-name" title="Show in the list">sign-pdf</span>[d0]'
      + '<span class="ans-kids" hidden><span class="child-dots"></span><span class="child-more"></span></span></div></div><div class="meta"></div>',
  );
});

test('шапка на телефоне: имя не кликается', () => {
  const ctx = headPage([{ id: 's1', label: 'sign-pdf', state: 'idle' }]);
  ctx.document = { body: { classList: { contains: c => c === 'phone' } } };
  assert.ok(ctx.answersHeadHtml({ id: 's1' }).includes('<span class="label">sign-pdf</span>'));
});

test('без строки имя и кнопки берутся из кадра с учётом Columns', () => {
  const ctx = headPage([]);
  ctx.uiToggles = { showAnswerSeen: { answer: true }, showAnswerClose: { answer: true }, showId: { answer: true } };
  const frame = { id: 's9999', name: '<head>', state: 'review' };
  const render = f => {
    const actions = [];
    const headHtml = ctx.answersHeadHtml(f, actions);
    return ctx.window.PickerAnswers.render({ frame: f }, Date.now(), { headHtml, actionsHtml: actions.join('') });
  };
  const html = render({ ...frame, history: { kind: 'log', index: 6, total: 6, at: 100 } });
  assert.match(html, /log · .*6.* of .*6.* · \d+:\d+.*ans-queue.*data-key="q".*data-key="w"/);
  assert.match(html, /ans-name.*&lt;head&gt;.*review/);
  assert.match(html, /class="sid">s999</);
  assert.match(html, /data-key="w"/);
  for (const extra of [{ closed: true }, { resumable: true }, { state: 'active' }]) {
    const limited = render({ ...frame, ...extra });
    assert.match(limited, /data-key="q"/);
    assert.doesNotMatch(limited, /data-key="w"/);
  }
  ctx.uiToggles.showAnswerSeen.answer = false;
  assert.doesNotMatch(render(frame), /data-key="q"/);
  ctx.uiToggles.showAnswerClose.answer = false;
  assert.doesNotMatch(render(frame), /ans-action/);
  assert.strictEqual(headPage([{ id: 's1', label: 'x', state: 'idle' }]).answersHeadHtml({ id: null }), '');
});

test('имя строки списка и шапки собирает одна функция sessionNameHtml', () => {
  assert.ok(sourceOf('sessionItem').includes('sessionNameHtml(session, depth,'), 'sessionItem должна звать общую функцию');
  assert.ok(sourceOf('answersHeadHtml').includes('sessionNameHtml('), 'шапка должна звать её же');
});

// Настоящий путь: сырой ответ агрегатора → rowsOf (buildSessionList) → labelSessions.
// Фикстура с готовым `label` скрыла бы дыру, из-за которой имя рисовалось undefined.
test('шапка: имя берётся из сырого ответа через настоящий rowsOf и labelSessions, а не из готового label', () => {
  const SessionList = require('../frontend-src/session-list.js');
  const SessionGroups = require('../frontend-src/session-groups.js');
  const state = {
    ok: true,
    sessions: [
      { id: 'f381b515-0000-0000-0000-000000000000', title: 'settings', cwd: '/home/user/p', live: true },
      { id: 'b4ed3029-0000-0000-0000-000000000000', title: 'settings', cwd: '/home/user/p', live: true },
      { id: 'c0ffee00-0000-0000-0000-000000000000', title: 'sign-pdf', cwd: '/home/user/q', live: true },
    ],
  };
  const ctx = {
    window: { SessionGroups, UiState: require('../frontend-src/ui-state.js') },
    uiToggles: {},
    lastState: state,
    bellMode: null,
    seen: {},
    localUnread: {},
    CONFIG: { windowHost: '' },
    statusDotHtml: () => '',
    sessionNameHtml: row => `<span class="label">${row.label}</span>`,
  };
  ctx.window.SessionList = SessionList;
  vm.createContext(ctx);
  vm.runInContext(['rowsOf', 'answersHeadHtml'].map(sourceOf).join('\n'), ctx, { filename: 'sessions.html' });
  const head = id => ctx.answersHeadHtml({ id });
  assert.ok(head('c0ffee00-0000-0000-0000-000000000000').includes('>sign-pdf<'), head('c0ffee00-0000-0000-0000-000000000000'));
  assert.ok(!head('c0ffee00-0000-0000-0000-000000000000').includes('undefined'));
  // Тёзки — с теми же пометками, что в списке (хвост id).
  assert.ok(head('f381b515-0000-0000-0000-000000000000').includes('settings · f381'));
  assert.ok(head('b4ed3029-0000-0000-0000-000000000000').includes('settings · b4ed'));
});
