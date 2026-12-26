// Ctrl+R в режиме ответов перечитывает открытый кадр на месте. Функции
// вычитываются из sessions.html и исполняются в vm — приёмом answers-page.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PickerAnswers = require('../frontend-src/picker-answers.js');
const ActionHotkey = require('../frontend-src/action-hotkey.js');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

const QUESTIONS = [{ n: 1, text: 'q', options: [{ letter: 'a', text: 'x' }, { letter: 'b', text: 'y' }] }];
const frameOf = (over = {}) => ({ kind: 'choices', id: 's1', version: 'v1', waiting: [], questions: QUESTIONS, ...over });

/** Страница с управляемым `invoke`: промис кадра отдаётся тесту. */
function page(frame = frameOf()) {
  const calls = [];
  const pending = [];
  const ctx = {
    window: { PickerAnswers, ActionHotkey, AnswersLog: require('../frontend-src/answers-log.js') },
    answersState: PickerAnswers.initialState(frame),
    answersLog: null, answersBusy: false, answersReopening: new Set(),
    answersEnding: false,
    answersSeq: 0,
    answersDraft: null,
    answersDone: new Set(['gone']),
    answersNotes: new Map([['s1', [{ quote: 'q', comment: 'c', at: 0 }]]]),
    answersPicks: new Map(),
    answersReplies: new Map(), answersCarry: new Set(),
    answersPanel: { scrollTop: 250 },
    CONFIG: { answersIncludeSeen: true, annotateKey: 'Alt+Q' },
    invoke: (cmd, args) => {
      calls.push({ cmd, args });
      return new Promise((resolve, reject) => pending.push({ resolve, reject }));
    },
    render: () => {},
  };
  vm.createContext(ctx);
  ctx.showLast = () => {};
  vm.runInContext(['carriedKeys', 'moveDraftText', 'withDrafts', 'answersPaged', 'refreshAnswers'].map(sourceOf).join('\n'), ctx, { filename: 'sessions.html' });
  return { ctx, calls, pending };
}

test('перечитывает ту же сессию, разобранные целы', async () => {
  const { ctx, calls, pending } = page();
  const run = ctx.refreshAnswers();
  assert.deepStrictEqual(calls, [{ cmd: 'answers_frame', args: { id: 's1', includeSeen: true, active: false } }]);
  assert.strictEqual(ctx.answersState.frame.kind, 'choices', 'прежний кадр остаётся, без «Loading…»');
  assert.strictEqual(ctx.answersState.hint, 'refreshing…');
  pending[0].resolve(frameOf());
  await run;
  assert.strictEqual(ctx.answersState.hint, '');
  assert.deepStrictEqual([...ctx.answersDone], ['gone']);
});

test('та же версия — выборы и прокрутка на месте; другая — выборы пусты, прокрутка в начале', async () => {
  const same = page();
  same.ctx.answersPicks.set('s1', { version: 'v1', picks: [{ n: 1, letter: 'b' }], current: 1 });
  const run = same.ctx.refreshAnswers();
  same.pending[0].resolve(frameOf());
  await run;
  assert.strictEqual(same.ctx.answersState.picks[0].letter, 'b');
  assert.strictEqual(same.ctx.answersPanel.scrollTop, 250);

  const other = page();
  other.ctx.answersPicks.set('s1', { version: 'v1', picks: [{ n: 1, letter: 'b' }], current: 1 });
  const run2 = other.ctx.refreshAnswers();
  other.pending[0].resolve(frameOf({ version: 'v2' }));
  await run2;
  assert.deepStrictEqual(other.ctx.answersState.picks, []);
  assert.strictEqual(other.ctx.answersPanel.scrollTop, 0);
  assert.strictEqual(other.ctx.answersNotes.get('s1').length, 1, 'комментарии целы');
});

test('кадр отброшен, если за время запроса открыто поле, уходит ответ или закрытие, или сменили сессию', async () => {
  const cases = {
    'открыто поле комментария': c => { c.answersDraft = { id: 's1', quote: 'q', at: 0 }; },
    'открыто поле ответа': c => { c.answersState = { ...c.answersState, reply: { text: 'x' } }; },
    'уходит ответ': c => { c.answersBusy = { id: 's1', version: 'v1' }; },
    'закрывается сессия': c => { c.answersEnding = true; },
    'сдвинут answersSeq': c => { c.answersSeq++; },
  };
  for (const [name, change] of Object.entries(cases)) {
    const { ctx, pending } = page();
    const before = ctx.answersState.frame;
    const run = ctx.refreshAnswers();
    change(ctx);
    pending[0].resolve(frameOf({ version: 'v2' }));
    await run;
    assert.strictEqual(ctx.answersState.frame, before, `${name}: кадр прежний`);
    if (name.startsWith('открыто')) {
      assert.notStrictEqual(ctx.answersState.hint, 'refreshing…', `${name}: свой «refreshing…» снят`);
    }
  }
});

test('при answersBusy или answersEnding запрос не уходит', async () => {
  for (const flag of ['answersBusy', 'answersEnding']) {
    const { ctx, calls } = page();
    ctx[flag] = flag === 'answersBusy' ? { id: 's1', version: 'v1' } : true;
    await ctx.refreshAnswers();
    assert.deepStrictEqual(calls, [], flag);
    assert.strictEqual(ctx.answersState.hint, '', flag);
  }
});

test('ошибка запроса — в hint, кадр прежний', async () => {
  const { ctx, pending } = page();
  const before = ctx.answersState.frame;
  const run = ctx.refreshAnswers();
  pending[0].reject('manager is down');
  await run;
  assert.strictEqual(ctx.answersState.frame, before);
  assert.strictEqual(ctx.answersState.hint, 'manager is down');
});

test('кадр без id — запрос первой ждущей', async () => {
  const { ctx, calls } = page(PickerAnswers.errorState('nobody').frame);
  ctx.refreshAnswers();
  assert.deepStrictEqual(calls[0].args, { id: null, includeSeen: true, active: false });
});

/** answersKeydown с заглушками всего, что стоит вокруг клавиши. */
function keydown(e) {
  const { ctx } = page();
  let refreshed = 0;
  ctx.refreshAnswers = () => { refreshed++; };
  ctx.shownModeAndQuery = () => ({ mode: 'answers' });
  ctx.applyAnswers = () => {};
  ctx.annotateSelection = () => {};
  ctx.notesNow = () => [];
  ctx.applyAnswersZoom = () => {};
  ctx.saveUi = () => {};
  vm.runInContext(sourceOf('answersKeydown'), ctx, { filename: 'sessions.html' });
  let prevented = 0;
  const event = { ctrlKey: true, code: 'KeyR', key: 'r', preventDefault: () => prevented++, ...e };
  const handled = ctx.answersKeydown(event);
  return { handled, prevented, refreshed };
}

test('Ctrl+R в режиме ответов: гасится, съедается, обновляет раз', () => {
  assert.deepStrictEqual(keydown({}), { handled: true, prevented: 1, refreshed: 1 });
  // Cmd на маке — та же клавиша, и русская раскладка (key = «к») не мешает.
  assert.strictEqual(keydown({ ctrlKey: false, metaKey: true, key: 'к' }).refreshed, 1);
});

test('Ctrl+R: автоповтор не обновляет, Shift и Alt — не наша клавиша', () => {
  const repeat = keydown({ repeat: true });
  assert.strictEqual(repeat.refreshed, 0);
  assert.strictEqual(repeat.handled, true, 'автоповтор съеден: страница не перезагружается');
  assert.strictEqual(repeat.prevented, 1);
  assert.strictEqual(keydown({ shiftKey: true }).refreshed, 0);
  assert.strictEqual(keydown({ altKey: true }).refreshed, 0);
});
