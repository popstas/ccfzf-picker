const { test } = require('node:test');
const assert = require('node:assert');
const { request, foldForks, unknownSessions, rows, snippetHtml, lineHtml, createSearch, status } = require('../frontend-src/transcript-search');
const { buildSessionList } = require('../frontend-src/session-list');

test('запрос уходит только от трёх знаков', () => {
  assert.strictEqual(request('аб'), null);
  assert.strictEqual(request('  ab  '), null);
  assert.strictEqual(request(''), null);
  assert.strictEqual(request('абв').query, 'абв');
});

test('вторая строка запроса — другая раскладка, слово в слово', () => {
  assert.deepStrictEqual(request('gfhcth'), { query: 'gfhcth', alt: 'парсер' });
  assert.deepStrictEqual(request('Ашч ,fu'), { query: 'Ашч ,fu', alt: 'fix баг' });
  assert.strictEqual(request('парсер gfhcth').alt, 'gfhcth парсер');
  assert.strictEqual(request('123 456').alt, '');
});

const RESULTS = [
  { id: 'a', title: 'старая', cwd: '/home/user/a', at: 100, role: 'user', snippet: 's1', missing: true },
  { id: 'b', title: 'из индекса', cwd: '/home/user/b', at: 50, role: 'agent', snippet: 's2' },
];

test('сессии вне --state достраиваются из ответа в форме --state', () => {
  assert.deepStrictEqual(unknownSessions(RESULTS, [{ id: 'b' }], 'remote-host'), [
    { id: 'a', title: 'старая', cwd: '/home/user/a', mtime: 100, live: false, kind: '', source: 'remote-host' },
  ]);
});

test('строки идут в порядке ответа, известная сессия берёт свою строку из --state', () => {
  const state = [{ id: 'b', title: 'живая', cwd: '/home/user/b', mtime: 60, live: true, pid: 7, kind: '' }];
  const built = buildSessionList({
    sessions: [...state, ...unknownSessions(RESULTS, state, 'remote-host')], state: {},
  });
  const out = rows(RESULTS, built, unknownSessions(RESULTS, state, 'remote-host'));
  assert.deepStrictEqual(out.map(r => r.outside), [true, false]);
  assert.deepStrictEqual(out.map(r => r.id), ['a', 'b']);
  assert.strictEqual(out[0].cwd, '/home/user/a');
  assert.strictEqual(out[0].source, 'remote-host');
  assert.strictEqual(out[0].live, false);
  assert.strictEqual(out[0].missing, true);
  assert.deepStrictEqual(out[0].found, { at: 100, role: 'user', snippet: 's1' });
  assert.strictEqual(out[1].title, 'живая');
  assert.strictEqual(out[1].live, true);
  assert.strictEqual(out[1].missing, false);
  assert.strictEqual(built[0].found, undefined, 'строка списка не меняется на месте');
});

test('<script> и & во фрагменте показываются текстом', () => {
  assert.strictEqual(snippetHtml('<b>&\u0002x\u0003'), '&lt;b&gt;&amp;<mark>x</mark>');
  assert.strictEqual(
    snippetHtml('<script>alert("a&amp;b")</script>'),
    '&lt;script&gt;alert(&quot;a&amp;amp;b&quot;)&lt;/script&gt;',
  );
});

test('строка под именем называет, чья реплика, и не пропускает разметку', () => {
  assert.strictEqual(
    lineHtml({ role: 'user', snippet: '<i>\u0002x\u0003' }),
    '<div class="found"><span class="found-who">you:</span> &lt;i&gt;<mark>x</mark></div>',
  );
  assert.match(lineHtml({ role: 'agent', snippet: '' }), />agent:</);
});

/** Поиск с подставным ssh: каждый вызов send ждёт, пока тест его разрешит. */
function harness(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = [];
  let changes = 0;
  const search = createSearch({
    send: ask => new Promise((resolve, reject) => calls.push({ ask, resolve, reject })),
    changed: () => { changes++; },
  });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  return { search, calls, settle, tick: ms => t.mock.timers.tick(ms), changes: () => changes };
}

const answer = id => ({ results: [{ id }], more: false });

test('запрос уходит через 400 мс после последней буквы', (t) => {
  const h = harness(t);
  h.search.input('пар');
  h.tick(399);
  h.search.input('парс');
  h.tick(399);
  assert.strictEqual(h.calls.length, 0);
  h.tick(1);
  assert.deepStrictEqual(h.calls.map(c => c.ask.query), ['парс']);
});

test('ответ на старый запрос, пришедший позже нового, отбрасывается', async (t) => {
  const h = harness(t);
  h.search.input('старый');
  h.tick(400);
  h.search.input('новый');
  h.tick(400);
  h.calls[1].resolve(answer('new'));
  await h.settle();
  h.calls[0].resolve(answer('old'));
  await h.settle();
  assert.deepStrictEqual(h.search.state().results, [{ id: 'new' }]);
  assert.strictEqual(h.changes(), 1);
});

test('прежние строки стоят до нового ответа', async (t) => {
  const h = harness(t);
  h.search.input('первый');
  h.tick(400);
  h.calls[0].resolve(answer('a'));
  await h.settle();
  h.search.input('второй');
  assert.deepStrictEqual(h.search.state().results, [{ id: 'a' }]);
  assert.strictEqual(h.search.state().answered, false);
});

test('выход из режима и короткий запрос снимают таймер и чужой ответ', async (t) => {
  const h = harness(t);
  h.search.input('первый');
  h.search.reset();
  h.tick(400);
  assert.strictEqual(h.calls.length, 0);
  h.search.input('второй');
  h.tick(400);
  h.search.input('вт');
  h.calls[0].resolve(answer('a'));
  await h.settle();
  assert.deepStrictEqual(h.search.state().results, []);
  assert.strictEqual(h.changes(), 0);
});

test('отказ поиска убирает прежние строки и называется', async (t) => {
  const h = harness(t);
  h.search.input('первый');
  h.tick(400);
  h.calls[0].reject('ccfzf exited with 1: boom');
  await h.settle();
  assert.deepStrictEqual(h.search.state().results, []);
  assert.strictEqual(status('remote-host', h.search.state(), 'первый'), 'ccfzf exited with 1: boom');
});

test('подпись под списком', () => {
  const idle = { results: [], more: false, answered: false, error: '' };
  const done = { ...idle, answered: true, results: [{ id: 'a' }] };
  assert.strictEqual(status('', done, 'abc'), 'Transcript search needs a remote source');
  assert.strictEqual(status('h', done, 'ab'), 'Type at least 3 characters');
  assert.strictEqual(status('h', idle, 'abc'), 'Searching transcripts…');
  assert.strictEqual(status('h', { ...done, results: [] }, 'abc'), 'Nothing found in transcripts.');
  assert.strictEqual(status('h', { ...done, more: true }, 'abc'), 'More than 50 sessions, add a word');
  assert.strictEqual(status('h', done, 'abc'), '');
});

test('сессия с окнами на двух машинах отдаёт обе карточки, как в списке', () => {
  // Одна из двух — та, чьё окно здесь: потеряй её, и Enter завёл бы второй процесс.
  const cards = [{ id: 'b', windowHost: 'mac' }, { id: 'b', windowHost: 'win' }];
  assert.deepStrictEqual(rows(RESULTS, cards).map(r => r.windowHost), ['mac', 'win']);
});

test('отдельно стоящий знак не становится словом другой раскладки', () => {
  assert.strictEqual(request('rows [ active ]').alt, 'кщцы [ фсешму ]');
  assert.strictEqual(request('[ ] ;').alt, '');
});

test('находка фонового форка — строка его родителя с фрагментом форка', () => {
  const state = [
    { id: 'p', title: 'родитель', cwd: '/home/user/p', mtime: 10, live: false, kind: '' },
    { id: 'f', title: 'форк', cwd: '/home/user/p', mtime: 90, live: true, pid: 7, kind: 'background',
      parent: 'p', agent: { state: 'active', updated: 90 } },
  ];
  const results = foldForks([
    { id: 'f', title: 'форк', cwd: '/home/user/p', at: 90, role: 'agent', snippet: 'из форка' },
    { id: 'p', title: 'родитель', cwd: '/home/user/p', at: 10, role: 'user', snippet: 'из родителя' },
  ], state);
  const unknown = unknownSessions(results, state, 'remote-host');
  const out = rows(results, buildSessionList({ sessions: [...state, ...unknown], state: {} }), unknown);
  assert.deepStrictEqual(out.map(r => [r.id, r.found.snippet, r.live, r.outside]), [['p', 'из форка', true, false]]);
});

test('родителя форка нет в --state — строка всё равно его, а не форка', () => {
  const state = [{ id: 'f', title: 'форк', cwd: '/home/user/p', mtime: 90, live: true, pid: 7,
    kind: 'background', parent: 'p', agent: { state: 'active', updated: 90 } }];
  const results = foldForks([{ id: 'f', title: 'форк', cwd: '/home/user/p', at: 90, role: 'user', snippet: 's' }], state);
  const unknown = unknownSessions(results, state, 'remote-host');
  const out = rows(results, buildSessionList({ sessions: [...state, ...unknown], state: {} }), unknown);
  assert.deepStrictEqual(out.map(r => [r.id, r.live]), [['p', true]]);
});
