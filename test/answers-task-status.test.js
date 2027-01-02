// Строка статуса задачи в окне Answer, страница: функции sessions.html в vm,
// тем же приёмом, что в answers-clarify.test.js. Разметка самой строки — task-status.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const NO_SUGGEST = require('./no-suggest');

const PickerAnswers = require('../frontend-src/picker-answers.js');
const TaskStatus = require('../frontend-src/task-status.js');
const ActionHotkey = require('../frontend-src/action-hotkey.js');
const Vendors = require('../frontend-src/vendors.js');
const UiState = require('../frontend-src/ui-state.js');
const { initialState } = PickerAnswers;

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

const FUNCTIONS = ['notesNow', 'sendingThis', 'closeDraft', 'carriedKeys', 'moveDraftText', 'withDrafts', 'answersPaged',
  'loadAnswers', 'revealReply', 'sendAnswers', 'applyAnswers', 'answersKeydown', 'replyKeydown', 'guardFieldKeys', 'typeReply', 'answersClick',
  'syncReplyBox', 'goToNeighbour', 'lastInQueue', 'withOpenNote', 'keepDraft', 'keepDraftSoon', 'flushAnswersDrafts', 'saveUi', 'answersRow',
  'notesShown', 'renderAnswers', 'paintAnswersUpdate', 'renderKeeping', 'hasLog', 'clarifyRefusal',
  'taskStatusKey', 'taskStatusSource', 'loadTaskStatusList', 'freshTaskStatusMin', 'taskStatusView', 'autoTaskStatus', 'runTaskStatus', 'taskStatusT', 'taskStatusClick', 'closeTask'];

const ids = ['s1', 's2', 's3', 's4', 's5'];
const review = (id, version = 'v1', over = {}) => ({
  id, version, name: id, state: 'idle', kind: 'review', text: `Ответ ${id}.`, notesOk: true, waiting: ids.map(i => ({ id: i })), ...over,
});
const answer = (id, over = {}) => ({
  ok: true, session: id, task: { title: `Задача ${id}`, vault: 'home', status: { name: 'В работе', turn: 'agent', detail: id } },
  taskWhy: null, detected: null, written: false, canUndo: false, previous: null, ...over,
});
const done = id => answer(id, { detected: { name: 'Готово', turn: 'done', confidence: 0.9, manual: false, top: [] } });

const flush = () => new Promise(resolve => setImmediate(resolve));
const settle = async () => { await flush(); await flush(); };

/** Страница на кадре s1; `task_status` не отвечает, пока тест не назовёт ответ. */
function page({ config = {}, frames } = {}) {
  const calls = [];
  const sent = [];
  const polls = [];
  const timers = [];
  const box = () => ({ value: '', hidden: true, style: {}, offsetHeight: 40, offsetTop: 0, focus() {}, scrollIntoView() {} });
  const rect = { getBoundingClientRect: () => ({ top: 0, bottom: 10 }) };
  const all = frames || Object.fromEntries(ids.map(id => [id, review(id)]));
  const ctx = {
    window: { PickerAnswers, TaskStatus, ActionHotkey, Vendors, UiState, PathMap: { mapTextPath: () => null, vaultOf: () => '' }, getSelection: () => ({ toString: () => '' }) },
    document: { activeElement: null },
    CONFIG: {
      annotateKey: 'Alt+Q', answersAfterSend: 'stay', sshHost: 'agg', answersAllowCommands: false,
      taskStatusShow: true, taskStatusAuto: false, ...config,
    },
    answersState: initialState(all.s1),
    answersSeq: 0, answersLog: null, answersBusy: false, answersReopening: new Set(), answersEnding: false, answersDone: new Set(),
    answersNotes: new Map(), answersPicks: new Map(), answersReplies: new Map(), answersCarry: new Set(), answersAsks: new Map(), answersAllowed: new Map(), obsidianVaults: [],
    answersDrafts: [], answersDirty: new Set(), answersSaveTimer: 0, answersHtml: '', answersDraft: null, answersLastOpt: null, replyShown: false,
    taskStatusMemory: new Map(), taskStatusBusy: new Map(), taskStatusTimer: 0, taskStatusTimerKey: '', taskStatusList: null, taskStatusMenu: '',
    taskStatusMin: 0.6, taskStatusMinAt: Date.now(), taskStatusMinLoad: null,
    setTimeout: fn => timers.push(fn),
    clearTimeout: n => { if (n) timers[n - 1] = null; },
    ROLE: 'answers', sortMode: 'recent', uiToggles: {}, fullscreen: false, collapsed: {}, order: {}, hidden: {}, tree: false, cards: false,
    wideSplit: 'equal', answersZoom: 100, pin: 'off', askUi: {}, childRows: 'full', phonePrefs: {},
    answersBox: box(), answersReply: box(),
    paintAnswersSteps: () => {}, paintAnswersStepText: () => {},
    paintAnswersLetters: () => {},
    answersBody: { innerHTML: '', querySelector: sel => (sel.startsWith('.ans-head ') ? null : rect), querySelectorAll: () => [] },
    answersRoot: { style: {}, prepend() {}, querySelector: () => null },
    answersPanel: { querySelector: () => null, ...rect, scrollTop: 0, clientHeight: 600, style: {} },
    shownQuestions: () => ({ querySelector: () => ({ ...rect, scrollIntoView() {} }) }),
    ansStatus: { textContent: '', hidden: true }, selectionSync: { sync: () => {} }, list: { style: {} }, message: { style: {} }, notice: '',
    lastState: { sessions: [] }, rowsOf: state => state.sessions,
    answersHeadHtml: () => '', taskTitleHtml: require('../frontend-src/session-glyph.js').taskTitleHtml, answersSessionOf: () => null,
    syncAgain: () => {}, placeQuoted: () => {}, paintNotes: () => {}, focusSearch: () => {}, leaveAnswers: () => {}, showNotice: () => {},
    shownModeAndQuery: () => ({ mode: 'answers' }),
    frames: all,
    pressed: null,
    invoke: (cmd, args) => {
      if (cmd === 'answers_frame') return Promise.resolve(ctx.frames[args.id]);
      if (cmd === 'save_ui') return Promise.resolve(null);
      if (cmd === 'poll_now') { polls.push(cmd); return Promise.resolve({}); }
      if (cmd === 'answers_press') { sent.push(plain(args.body)); return new Promise(resolve => { ctx.pressed = resolve; }); }
      return new Promise((resolve, reject) => calls.push({ cmd, ...plain(args), resolve, reject }));
    },
  };
  vm.createContext(ctx);
  ctx.showLast = () => {};
  vm.runInContext(FUNCTIONS.map(sourceOf).join('\n') + '\nfunction render() { renderAnswers(); }\nfunction annotateSelection() {}' + NO_SUGGEST,
    ctx, { filename: 'sessions.html' });
  ctx.render();
  const key = (code, k, mods = {}) => ctx.answersKeydown({ code, key: k, preventDefault: () => {}, ...mods });
  const t = () => key('KeyT', 'е');
  const tab = async (shift = false) => { key('Tab', 'Tab', { shiftKey: shift }); await settle(); };
  const click = (cls, dataset = {}) => {
    const el = { classList: { contains: c => c === cls }, dataset, ...rect };
    ctx.answersClick({ detail: 1, target: { closest: s => (s.split(', ').includes(`.${cls}`) ? el : null) } });
  };
  const reply = async (i, value) => { calls[i].resolve(value); await settle(); };
  const pause = async () => { timers.splice(0).forEach(fn => fn && fn()); await settle(); };
  const html = () => ctx.answersBody.innerHTML;
  return { ctx, calls, sent, polls, key, t, tab, click, reply, pause, html };
}
const plain = v => JSON.parse(JSON.stringify(v));

test('открытие: место строки сразу, через паузу - чтение с текстом ответа', async () => {
  const p = page();
  assert.match(p.html(), /ans-status/);
  assert.strictEqual(p.calls.length, 0);
  await p.pause();
  const { resolve, reject, ...call } = p.calls[0];
  assert.deepStrictEqual(call, {
    cmd: 'task_status', source: 'agg', id: 's1', mode: 'read', write: false, force: false, minConfidence: 0.6, body: '{"text":"Ответ s1."}',
  });
  await p.reply(0, answer('s1'));
  assert.match(p.html(), /Задача s1/);
  assert.match(p.html(), /t status/);
});

test('ответ на прежний кадр отброшен', async () => {
  const p = page();
  await p.pause();
  await p.tab();
  await p.reply(0, answer('s1'));
  assert.doesNotMatch(p.html(), /Задача s1/);
});

test('Tab туда и обратно - один вызов на кадр', async () => {
  const p = page();
  await p.pause();
  await p.reply(0, answer('s1'));
  await p.tab();
  await p.pause();
  await p.reply(1, answer('s2'));
  await p.tab(true);
  assert.match(p.html(), /Задача s1/, 'прошлый результат - сразу');
  await p.pause();
  assert.strictEqual(p.calls.length, 2);
});

test('быстрые Tab через пять сессий - вызов только для последней', async () => {
  const p = page();
  for (let i = 0; i < 4; i++) await p.tab();
  await p.pause();
  assert.deepStrictEqual(p.calls.map(c => c.id), ['s5']);
});

test('автовызов - режим auto с признаком вопросов, t - всегда write и force', async () => {
  const p = page({ config: { taskStatusAuto: true } });
  await p.pause();
  assert.deepStrictEqual([p.calls[0].mode, p.calls[0].write, p.calls[0].force, p.calls[0].body],
    ['auto', false, false, '{"text":"Ответ s1.","questions":false}']);
  assert.match(p.html(), /detecting…/);
  await p.reply(0, answer('s1'));
  p.t();
  await settle();
  assert.deepStrictEqual([p.calls[1].mode, p.calls[1].write, p.calls[1].force], ['detect', true, true]);
});

test('порог строки и t - из settings машины сессий', async () => {
  const p = page();
  p.ctx.taskStatusMinAt = 0;
  await p.pause();
  assert.deepStrictEqual(p.calls.map(c => c.cmd), ['task_statuses', 'task_status']);
  await p.reply(1, answer('s1', { detected: { name: 'Решить', turn: 'you', confidence: 0.7, manual: false, top: [] } }));
  assert.match(p.html(), /in file/);
  await p.reply(0, { ok: true, statuses: [], settings: { minConfidence: 0.8 } });
  assert.match(p.html(), /not sure, pick/);
  p.t();
  await settle();
  assert.strictEqual(p.calls[2].minConfidence, 0.8);
});

test('до ответа по ssh строка берётся из taskStatus строки списка', async () => {
  const p = page();
  p.ctx.lastState.sessions = [{ id: 's1', task: { text: 'Задача s1' }, taskStatus: { name: 'Отложена', turn: 'nobody', confidence: 0.8 } }];
  p.ctx.render();
  assert.match(p.html(), /Отложена/);
});

test('сессия без задачи: строки нет, t остаётся и показывает её', async () => {
  const p = page();
  const none = { task: null, taskWhy: 'none' };
  p.ctx.lastState.sessions = [{ id: 's1', task: { text: 'Готовая', done: true } }];
  p.ctx.render();
  assert.doesNotMatch(p.html(), /ans-status/, 'места до ответа не занимает');
  await p.pause();
  await p.reply(0, answer('s1', none));
  assert.doesNotMatch(p.html(), /ans-status/);
  assert.match(p.html(), /t status/);
  p.t();
  await settle();
  assert.match(p.html(), /detecting…/);
  await p.reply(1, answer('s1', { ...none, detected: { name: 'Решить', turn: 'you', confidence: 0.9, manual: false, top: [] } }));
  assert.match(p.html(), /Решить.*no task is signed/);
});

test('t на показанном статусе, которого нет в файле, сохраняет его', async () => {
  const p = page({ config: { taskStatusAuto: true } });
  await p.pause();
  await p.reply(0, answer('s1', { detected: { name: 'Решить', turn: 'you', confidence: 0.9, manual: false, top: [] } }));
  p.t();
  await settle();
  assert.deepStrictEqual([p.calls[1].mode, p.calls[1].body], ['set', '{"text":"Ответ s1.","name":"Решить"}']);
});

test('t во время чтения не ждёт его, а опоздавшее чтение не затирает ответ', async () => {
  const p = page();
  await p.pause();
  p.t();
  await settle();
  assert.strictEqual(p.calls[1].mode, 'detect');
  p.t();
  await settle();
  assert.strictEqual(p.calls.length, 2, 'второй t во время запроса молчит');
  await p.reply(1, answer('s1', { task: { title: 'свежее', status: null } }));
  await p.reply(0, answer('s1', { task: { title: 'старое', status: null } }));
  assert.match(p.html(), /свежее/);
});

test('ошибка автовызова на кадре не повторяется, t повторяет', async () => {
  const p = page();
  await p.pause();
  p.calls[0].reject('no answer in 20 s');
  await settle();
  assert.match(p.html(), /no answer in 20 s/);
  await p.pause();
  await p.tab();
  await p.tab(true);
  await p.pause();
  assert.strictEqual(p.calls.filter(c => c.id === 's1').length, 1);
  p.t();
  await settle();
  assert.strictEqual(p.calls.at(-1).mode, 'detect');
});

test('окно погашено за время паузы - вызова нет', async () => {
  const p = page({ config: { taskStatusAuto: true } });
  p.ctx.answersState = null;
  await p.pause();
  assert.strictEqual(p.calls.length, 0);
});

test('taskStatusShow false - ни вызова, ни строки, ни t в подсказке', async () => {
  const p = page({ config: { taskStatusShow: false, taskStatusAuto: true } });
  await p.pause();
  p.t();
  assert.strictEqual(p.calls.length, 0);
  assert.doesNotMatch(p.html(), /ans-status|t status/);
});

test('местный источник: claude-wt там нет, строки нет', async () => {
  const p = page();
  p.ctx.lastState = { sessions: [{ id: 's1', source: 'local' }] };
  p.ctx.render();
  await p.pause();
  p.t();
  assert.strictEqual(p.calls.length, 0);
  assert.doesNotMatch(p.html(), /ans-status/);
});

test('Close task шлёт текст с задачей один раз, без разрешения команд; черновики не теряются', async () => {
  const p = page();
  const notes = [{ quote: 'Ответ', comment: 'мой комментарий', at: 0 }];
  p.ctx.answersNotes.set('s1', notes);
  await p.pause();
  await p.reply(0, done('s1'));
  p.click('ts-btn', { act: 'close' });
  p.click('ts-btn', { act: 'close' });
  assert.deepStrictEqual(p.sent, [{
    id: 's1', version: 'v1', picks: [], notes: 'Закрой задачу в tasks.md вольта home (скилл close-task): Задача s1',
  }]);
  p.ctx.pressed({ result: 'sent', frame: { kind: 'none', id: 's1', version: 'v2', waiting: [] } });
  await settle();
  assert.deepStrictEqual(plain(p.ctx.answersNotes.get('s1')), notes, 'набранное в эту отправку не ушло и не пропало');
});

test('обновление строки не меняет scrollTop и не сносит набранный ответ', async () => {
  const p = page();
  await p.pause();
  p.key('Enter', 'Enter');
  p.ctx.answersReply.value = 'набираю';
  p.ctx.typeReply();
  p.ctx.answersPanel.scrollTop = 120;
  await p.reply(0, answer('s1'));
  assert.match(p.html(), /Задача s1/);
  assert.strictEqual(p.ctx.answersPanel.scrollTop, 120);
  assert.strictEqual(p.ctx.answersReply.value, 'набираю');
});

test('клик по названию открывает список, выбор пишет его', async () => {
  const p = page();
  await p.pause();
  await p.reply(0, answer('s1'));
  p.click('ts-name', { act: 'menu' });
  assert.deepStrictEqual([p.calls[1].cmd, p.calls[1].action, p.calls[1].source], ['task_statuses', 'load', 'agg']);
  await p.reply(1, { ok: true, statuses: [{ name: 'Решить', turn: 'you' }, { name: 'Готово', turn: 'done' }] });
  assert.match(p.html(), /ts-menu/);
  p.click('ts-name', { act: 'set', name: 'Решить' });
  assert.deepStrictEqual([p.calls[2].mode, p.calls[2].body], ['set', '{"text":"Ответ s1.","name":"Решить"}']);
  assert.doesNotMatch(p.html(), /ts-menu/);
});

test('undo зовёт команду этим же кадром', async () => {
  const p = page();
  await p.pause();
  await p.reply(0, answer('s1', { canUndo: true, previous: 'Решить' }));
  p.click('ts-btn', { act: 'undo' });
  assert.deepStrictEqual([p.calls[1].mode, p.calls[1].id], ['undo', 's1']);
});

test('Close task есть у всех агентов', async () => {
  for (const vendor of ['claude', 'codex', 'agy']) {
    const p = page();
    p.ctx.lastState = { sessions: [{ id: 's1', vendor }] };
    await p.pause();
    await p.reply(0, done('s1'));
    assert.match(p.html(), /data-act="close"/, vendor);
  }
});

test('t ждёт свежий порог, а не решает по прежнему', async () => {
  const p = page();
  p.ctx.taskStatusMinAt = 0;
  await p.pause();
  await p.reply(1, answer('s1', { detected: { name: 'Решить', turn: 'you', confidence: 0.7, manual: false, top: [] } }));
  p.t();
  await settle();
  assert.strictEqual(p.calls.length, 2, 'порог ещё не пришёл - записи нет');
  await p.reply(0, { ok: true, statuses: [], settings: { minConfidence: 0.8 } });
  assert.deepStrictEqual([p.calls[2].mode, p.calls[2].minConfidence], ['detect', 0.8]);
});

test('пока ждали порог, открыт другой кадр - t молчит', async () => {
  const p = page();
  p.ctx.taskStatusMinAt = 0;
  await p.pause();
  p.t();
  await p.tab();
  await p.reply(0, { ok: true, statuses: [], settings: { minConfidence: 0.8 } });
  assert.deepStrictEqual(p.calls.map(c => c.cmd), ['task_statuses', 'task_status']);
});

test('отказ чтения порога не держит минуту: следующий вызов читает снова', async () => {
  const p = page();
  p.ctx.taskStatusMinAt = 0;
  await p.pause();
  await p.reply(0, { ok: false, why: 'no route to host' });
  await p.tab();
  await p.pause();
  assert.strictEqual(p.calls.filter(c => c.cmd === 'task_statuses').length, 2);
});

// Такт опроса у одного Answer — 10 с, а значок статуса и точка в шапке берутся из списка.
test('записанный статус задачи просит свежий опрос, чтение и отказ - нет', async () => {
  const p = page();
  await p.pause();
  await p.reply(0, answer('s1', { written: false }));
  assert.strictEqual(p.polls.length, 0, 'автоматическое чтение');
  p.t();
  await settle();
  await p.reply(1, { ok: false, why: 'busy' });
  assert.strictEqual(p.polls.length, 0, 'отказ команды');
  p.click('ts-btn', { act: 'set', name: 'Решить' });
  p.calls[2].reject('ssh: timeout');
  await settle();
  assert.strictEqual(p.polls.length, 0, 'отказ вызова');
  p.click('ts-btn', { act: 'set', name: 'Решить' });
  await settle();
  await p.reply(3, answer('s1', { written: true }));
  assert.strictEqual(p.polls.length, 1);
});

test('удачная отправка ответа просит свежий опрос, отказ - нет', async () => {
  for (const [result, polls] of [[{ result: 'refused', reason: 'busy' }, 0], [{ error: 'stale' }, 0], [{ result: 'sent' }, 1]]) {
    const p = page();
    p.ctx.sendAnswers({ id: 's1', version: 'v1', picks: [], notes: 'ок' });
    p.ctx.pressed(result);
    await settle();
    assert.strictEqual(p.polls.length, polls, JSON.stringify(result));
  }
});
