const { test } = require('node:test');
const assert = require('node:assert');
const { request, unknownSessions, rows, snippetHtml } = require('../frontend-src/transcript-search');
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
  { id: 'a', title: 'старая', cwd: '/home/u/a', at: 100, role: 'user', snippet: 's1', missing: true },
  { id: 'b', title: 'из индекса', cwd: '/home/u/b', at: 50, role: 'agent', snippet: 's2' },
];

test('сессии вне --state достраиваются из ответа в форме --state', () => {
  assert.deepStrictEqual(unknownSessions(RESULTS, [{ id: 'b' }], 'remote-host'), [
    { id: 'a', title: 'старая', cwd: '/home/u/a', mtime: 100, live: false, kind: '', source: 'remote-host' },
  ]);
});

test('строки идут в порядке ответа, известная сессия берёт свою строку из --state', () => {
  const state = [{ id: 'b', title: 'живая', cwd: '/home/u/b', mtime: 60, live: true, pid: 7, kind: '' }];
  const built = buildSessionList({
    sessions: [...state, ...unknownSessions(RESULTS, state, 'remote-host')], state: {},
  });
  const out = rows(RESULTS, built);
  assert.deepStrictEqual(out.map(r => r.id), ['a', 'b']);
  assert.strictEqual(out[0].cwd, '/home/u/a');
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
