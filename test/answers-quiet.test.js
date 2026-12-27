// Тихий кадр раз в 5 с: что из него берётся в показанный. Чистые функции
// `mergeQuiet` и `forgetDone`, по тесту на строку таблицы дизайна.
const { test } = require('node:test');
const assert = require('node:assert');

const A = require('../frontend-src/picker-answers.js');

const QUESTIONS = [{ n: 1, text: 'q', options: [{ letter: 'a', text: 'x' }, { letter: 'b', text: 'y' }] }];
const W1 = [{ id: 's1' }];
const W2 = [{ id: 's1' }, { id: 's2' }];
const frameOf = (over = {}) => ({ kind: 'choices', id: 's1', version: 'v1', waiting: W1, questions: QUESTIONS, notesOk: true, ...over });
const noneOf = (over = {}) => ({ kind: 'none', id: 's1', version: 'v1', waiting: W1, reason: 'агент работает', state: 'active', notesOk: true, ...over });
const merge = (frame, next, opts, over = {}) => A.mergeQuiet({ ...A.initialState(frame), ...over }, next, opts);

test('на ошибке и на «Loading…» ничего не меняется', () => {
  for (const state of [A.errorState('down'), A.loadingState(frameOf(), 's1')]) {
    const out = A.mergeQuiet(state, frameOf({ waiting: W2 }));
    assert.strictEqual(out.state, state);
    assert.strictEqual(out.took, false);
  }
});

test('«никто не ждёт» сменяется пришедшим вопросом', () => {
  const nobody = { kind: 'none', id: null, version: 'v0', waiting: [], reason: 'никто не ждёт' };
  const out = merge(nobody, frameOf());
  assert.strictEqual(out.took, true);
  assert.strictEqual(out.state.frame.id, 's1');
  assert.strictEqual(out.state.current, 1);
});

test('кадр другой сессии даёт только очередь', () => {
  const out = merge(frameOf(), frameOf({ id: 's9', waiting: W2, closed: true }));
  assert.strictEqual(out.took, false);
  assert.strictEqual(out.state.frame.id, 's1');
  assert.strictEqual(out.state.frame.closed, undefined);
  assert.deepStrictEqual(out.state.frame.waiting, W2);
});

test('то же видимое: весь кадр новый, выбор и поле на месте, newer снят', () => {
  const out = merge(frameOf({ last: { text: 'l' }, newer: true }), frameOf({ version: 'v2', waiting: W2 }), {},
    { picks: [{ n: 1, letter: 'b' }], current: 1, reply: { text: 'r' }, draft: 'd', hint: 'h' });
  const { state } = out;
  assert.strictEqual(out.took, false);
  assert.strictEqual(state.frame.version, 'v2');
  assert.deepStrictEqual(state.frame.waiting, W2);
  assert.deepStrictEqual(state.frame.last, { text: 'l' });
  assert.strictEqual(state.frame.newer, undefined);
  assert.deepStrictEqual([state.picks, state.reply, state.draft, state.hint], [[{ n: 1, letter: 'b' }], { text: 'r' }, 'd', 'h']);
});

test('нечего терять (none, поле закрыто, ничего не набрано) — тело берётся', () => {
  const out = merge(noneOf(), frameOf({ version: 'v2' }));
  assert.strictEqual(out.took, true);
  assert.strictEqual(out.state.frame.kind, 'choices');
});

test('none с набранным или открытым полем — тело прежнее, newer', () => {
  for (const [opts, over] of [[{ typed: true }, {}], [{}, { reply: { text: '' } }]]) {
    const out = merge(noneOf(), frameOf({ version: 'v2', waiting: W2 }), opts, over);
    assert.strictEqual(out.took, false);
    assert.strictEqual(out.state.frame.kind, 'none');
    assert.strictEqual(out.state.frame.version, 'v1');
    assert.strictEqual(out.state.frame.newer, true);
    assert.deepStrictEqual(out.state.frame.waiting, W2);
  }
});

test('новый ответ показанной сессии — текст прежний, newer', () => {
  for (const latest of [{}, { history: { next: 'live' }, latest: true }, { history: { next: null } }]) {
    const out = merge(frameOf(latest), frameOf({ version: 'v2', message: 'new' }));
    assert.strictEqual(out.took, false);
    assert.strictEqual(out.state.frame.message, undefined);
    assert.strictEqual(out.state.frame.newer, true);
  }
});

test('на прошлом ответе меняется только очередь', () => {
  const past = frameOf({ history: { next: 'live', index: 1, total: 2 }, readOnly: true, reason: 'x' });
  const out = merge(past, frameOf({ version: 'v2', message: 'new', waiting: W2 }));
  assert.strictEqual(out.state.frame.newer, undefined);
  assert.strictEqual(out.state.frame.version, 'v1');
  assert.deepStrictEqual(out.state.frame.waiting, W2);
});

test('сессия начала работать поверх ответа — newer нет и снят прежний, текст прежний', () => {
  const out = merge(frameOf({ newer: true }), noneOf({ version: 'v2' }));
  assert.strictEqual(out.state.frame.kind, 'choices');
  assert.strictEqual(out.state.frame.newer, undefined);
});

test('сессия закрылась — метка и клавиши закрытой, текст прежний; открылась снова — метки нет', () => {
  const shut = frameOf({ kind: 'review', version: 'v2', text: 't', questions: undefined, closed: true, readOnly: true, reason: 'сессия закрыта', notesOk: undefined });
  const out = merge(frameOf(), shut);
  const f = out.state.frame;
  assert.strictEqual(f.kind, 'choices');
  assert.deepStrictEqual([f.closed, f.readOnly, f.reason, f.notesOk], [true, true, 'сессия закрыта', undefined]);
  const back = merge(f, noneOf({ version: 'v3' }));
  assert.deepStrictEqual([back.state.frame.closed, back.state.frame.readOnly], [undefined, undefined]);
});

test('прошлому ответу закрытой сессии — только метка: права ответить кадр не даёт', () => {
  const past = frameOf({ history: { next: 'live' }, readOnly: true, reason: 'x' });
  const f = merge(past, frameOf({ version: 'v2', resumable: true, message: 'new' })).state.frame;
  assert.deepStrictEqual([f.closed, f.resumable, f.readOnly, f.reason], [true, undefined, true, 'x']);
});

test('forgetDone забывает ушедшие из очереди', () => {
  const done = new Set(['a', 'b']);
  A.forgetDone(done, [{ id: 'a' }]);
  assert.deepStrictEqual([...done], ['a']);
});

test('работающая сессия, та же причина, новая версия — новое сообщение: тело берётся, прежнее сообщение пока на месте', () => {
  const was = noneOf({ last: { text: 'old' } });
  const out = merge(was, noneOf({ version: 'v2' }), {}, { hint: 'queued' });
  assert.strictEqual(out.took, true);
  assert.deepStrictEqual([out.state.frame.version, out.state.frame.last, out.state.hint], ['v2', { text: 'old' }, 'queued']);
  for (const [next, opts, over] of [[noneOf(), {}, {}], [noneOf({ version: 'v2' }), { typed: true }, {}], [noneOf({ version: 'v2' }), {}, { reply: { text: '' } }]]) {
    assert.strictEqual(merge(was, next, opts, over).took, false);
  }
});

test('окно пропало: тот же вопрос с причиной «окна нет» — не новый ответ', () => {
  const out = merge(frameOf(), frameOf({ version: 'v2', readOnly: true, reason: 'окна нет', notesOk: undefined, waiting: W2 }));
  assert.strictEqual(out.state.frame.newer, undefined);
  assert.deepStrictEqual([out.state.frame.reason, out.state.frame.version, out.state.frame.waiting], [undefined, 'v1', W2]);
});
