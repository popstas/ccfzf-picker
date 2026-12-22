// Поиск по транскриптам на странице: функции берутся из sessions.html, как в
// row-contract.test.js, и проводка к ним сторожится по тексту.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { buildSections } = require('../frontend-src/picker-sections');
const { ageText } = require('../frontend-src/session-glyph');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function pageFunction(head) {
  const source = HTML.match(new RegExp(`\\n {2}(async )?function ${head}\\([\\s\\S]*?\\n {2}\\}\\n`));
  assert.ok(source, `${head} не найден в sessions.html`);
  return source[0];
}

test('в режиме `*` на экране одна секция из выдачи, в порядке ответа', () => {
  const found = [{ id: 'b', label: 'zzz' }, { id: 'a', label: 'aaa' }];
  const sections = buildSections({
    mode: 'transcripts', query: 'парсер', found,
    groups: [{ key: 'live', label: 'Active sessions', sessions: [{ id: 'x', label: 'парсер', cwd: '/x' }] }],
    projects: [{ label: 'парсер', cwd: '/p' }], trackerHere: true, waitingCount: 2,
    hidden: { live: true }, collapsed: { transcripts: true },
  });
  assert.deepStrictEqual(sections.map(s => s.key), ['transcripts']);
  assert.deepStrictEqual(sections[0].rows, found);
  assert.strictEqual(sections[0].collapsed, false);
  assert.strictEqual(sections[0].foldable, false);
  assert.deepStrictEqual(buildSections({ mode: 'transcripts', query: 'парсер', found: [] }), []);
});

test('возраст строки выдачи — возраст найденной реплики', () => {
  const session = { lastActivity: 1000, agentState: 'active', agentTurnAt: 990, found: { at: 700 } };
  assert.strictEqual(ageText(session, 1000), '5m');
});

async function enter(row) {
  const seen = { notices: [], focused: 0, invoked: [] };
  const context = {
    window: {
      OpenStrategy: require('../frontend-src/open-strategy'),
      OpenTransport: require('../frontend-src/open-transport'),
      Vendors: require('../frontend-src/vendors'),
    },
    CONFIG: { caps: {}, windowHost: 'win', sshHost: 'remote-host' },
    rowCanFocus: r => Boolean(r.window),
    openManagerHere: () => null,
    managerReachable: () => false,
    sessionName: r => r.label,
    showNotice: text => seen.notices.push(text),
    focusSession: async () => { seen.focused++; },
    noSources: () => { seen.invoked.push('open'); return true; },
  };
  vm.createContext(context);
  vm.runInContext(pageFunction('openSession'), context);
  await context.openSession(row);
  return seen;
}

test('Enter на сессии без каталога называет причину и ничего не запускает', async () => {
  const row = { id: 'a', label: 'парсер', cwd: '/home/user/gone', kind: 'interactive', missing: true };
  const seen = await enter(row);
  assert.deepStrictEqual(seen.notices, ['Cannot open "парсер": its directory is gone (/home/user/gone)']);
  assert.deepStrictEqual(seen.invoked, []);
});

test('живая сессия с окном и без каталога поднимается как обычно', async () => {
  const seen = await enter({
    id: 'a', label: 'x', cwd: '/gone', kind: 'interactive', live: true, window: {}, missing: true,
  });
  assert.strictEqual(seen.focused, 1);
  assert.deepStrictEqual(seen.notices, []);
});

test('страница зовёт поиск из ввода и снимает его вне режима', () => {
  assert.match(pageFunction('onSearchInput'), /transcriptSearch\.input\(/);
  assert.match(pageFunction('render'), /mode !== 'transcripts'\) transcriptSearch\.reset\(\)/);
  assert.match(pageFunction('render'), /TranscriptSearch\.status\(/);
  assert.match(HTML, /invoke\('search_transcripts', \{ source: CONFIG\.sshHost, query: ask\.query, alt: ask\.alt \}\)/);
});
