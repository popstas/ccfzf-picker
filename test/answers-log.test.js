// Порядок страниц режима ответов по логу сессии (`ccfzf --answers`): чистые
// функции frontend-src/answers-log.js. Листание страницей — answers-history.test.js.
const { test } = require('node:test');
const assert = require('node:assert');

const L = require('../frontend-src/answers-log.js');
const A = require('../frontend-src/picker-answers.js');

const ITEMS = [
  { id: 'log-1', at: 100, text: 'first' },
  { id: 'a1', at: 200, stored: true },
  { id: 'log-2', at: 300, text: 'second' },
  { id: 'b2', at: 400, stored: true },
];
const live = (over = {}) => ({
  kind: 'choices', id: 's1', version: 'v1', entry: 'live', questions: [],
  history: { index: 2, total: 2, prev: 'a1', next: null, at: 400, kind: 'choices', id: 'b2' }, ...over,
});
const entries = pages => pages.map(p => p.entry);

test('страницы — от старых к новым, последняя live; повтор живого кадра выброшен', () => {
  assert.deepStrictEqual(entries(L.pagesOf(ITEMS, live())), ['log-1', 'a1', 'log-2', 'live']);
  assert.strictEqual(L.pagesOf(ITEMS, live())[0].text, 'first');
  // Кадр пункта, старый менеджер и кадр без повтора — не выбрасывают ничего.
  for (const frame of [live({ entry: 'b2' }), live({ history: null }), null]) {
    assert.deepStrictEqual(entries(L.pagesOf(ITEMS, frame)), ['log-1', 'a1', 'log-2', 'b2', 'live']);
  }
  assert.deepStrictEqual(entries(L.pagesOf([], live())), ['live']);
});

test('последний ход лога (last) — страница, только когда в живом кадре ответа нет', () => {
  const items = [...ITEMS, { id: 'log-3', at: 500, text: 'last', last: true }];
  const bare = state => ({ kind: 'none', id: 's1', state, history: null });
  for (const state of ['review', 'idle', '']) {
    assert.strictEqual(entries(L.pagesOf(items, bare(state))).at(-2), 'log-3', state);
  }
  // Идёт ход или открыт диалог, ответ уже в кадре, живого кадра не видели.
  for (const frame of [bare('active'), bare('question'), live({ kind: 'review', history: null }), live(), null]) {
    assert.ok(!entries(L.pagesOf(items, frame)).includes('log-3'), JSON.stringify(frame));
  }
});

test('соседняя страница и края; незнакомый entry ведёт к последней перед live', () => {
  const pages = L.pagesOf(ITEMS, live());
  assert.strictEqual(L.stepOf(pages, 'live', true).entry, 'log-2');
  assert.strictEqual(L.stepOf(pages, 'a1', false).entry, 'log-2');
  assert.strictEqual(L.stepOf(pages, 'log-1', true), null);
  assert.strictEqual(L.stepOf(pages, 'live', false), null);
  assert.strictEqual(L.stepOf(pages, 'gone', true).entry, 'log-2');
  assert.strictEqual(L.stepOf(pages, 'gone', false).entry, 'live');
  assert.strictEqual(L.stepOf(L.pagesOf([], null), 'gone', true), null);
});

test('номера и соседи кадра менеджера — по страницам; at, kind, id прежние', () => {
  const pages = L.pagesOf(ITEMS, live());
  assert.deepStrictEqual(L.withPages(live(), pages).history,
    { index: 4, total: 4, prev: 'log-2', next: null, at: 400, kind: 'choices', id: 'b2' });
  assert.deepStrictEqual(L.withPages(live({ entry: 'a1' }), pages).history,
    { index: 2, total: 4, prev: 'log-1', next: 'log-2', at: 400, kind: 'choices', id: 'b2' });
  const bare = L.withPages(live({ history: null }), pages);
  assert.deepStrictEqual(bare.history, { index: 4, total: 4, prev: 'log-2', next: null });
  // Кадра нет в страницах — остаётся история менеджера.
  const other = live({ entry: 'gone' });
  assert.strictEqual(L.withPages(other, pages), other);
});

test('кадр из лога — только чтение, черновиков не берёт', () => {
  const pages = L.pagesOf(ITEMS, live());
  const base = live({ name: 'proj', state: 'idle', waiting: ['s1', 's2'], notesOk: true, message: 'x', active: true });
  const frame = L.logFrame(pages[2], base, pages);
  assert.deepStrictEqual(frame, {
    kind: 'review', id: 's1', name: 'proj', state: 'idle', waiting: ['s1', 's2'], text: 'second',
    notesOk: false, readOnly: true, reason: 'from the session log', entry: 'log-2', version: 'log-2',
    history: { at: 300, kind: 'log', index: 3, total: 4, prev: 'a1', next: 'live' },
  });
  assert.strictEqual(A.takesText(frame), false);
});

test('wantsLast: только кадр работающей сессии с notesOk', () => {
  const working = { kind: 'none', id: 's1', state: 'active', notesOk: true };
  assert.strictEqual(L.wantsLast(working), true);
  for (const over of [{ kind: 'review' }, { state: 'closed' }, { state: 'question' }, { notesOk: false }, { id: null }]) {
    assert.strictEqual(L.wantsLast({ ...working, ...over }), false, JSON.stringify(over));
  }
  assert.strictEqual(L.wantsLast(null), false);
});

test('lastOf: последний пункт списка; у запомненного текста нет; пусто — null', () => {
  const turn = { id: 'log-3', at: 500, text: 'now', last: true };
  assert.deepStrictEqual(L.lastOf([...ITEMS, turn]), { entry: 'log-3', at: 500, text: 'now' });
  // В текущем ходе текста нет — последний ответ прошлого.
  assert.deepStrictEqual(L.lastOf(ITEMS.slice(0, 3)), { entry: 'log-2', at: 300, text: 'second' });
  assert.deepStrictEqual(L.lastOf(ITEMS), { entry: 'b2', at: 400, text: null });
  assert.strictEqual(L.lastOf([]), null);
});

test('показанный под причиной ответ лога отдельной страницей не идёт, запомненный — идёт', () => {
  const bare = last => ({ kind: 'none', id: 's1', state: 'active', history: null, last });
  assert.deepStrictEqual(entries(L.pagesOf(ITEMS, bare({ entry: 'log-2' }))), ['log-1', 'a1', 'b2', 'live']);
  assert.deepStrictEqual(entries(L.pagesOf(ITEMS, bare({ entry: 'b2' }))), ['log-1', 'a1', 'log-2', 'b2', 'live']);
});
