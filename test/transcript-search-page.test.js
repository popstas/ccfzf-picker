// Поиск по транскриптам на странице: функции берутся из sessions.html, как в
// row-contract.test.js, и проводка к ним сторожится по тексту.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { buildSections } = require('../frontend-src/picker-sections');
const { ageText } = require('../frontend-src/session-glyph');
const { availableActions } = require('../frontend-src/session-actions');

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
    listStays: () => false,
  };
  vm.createContext(context);
  vm.runInContext(pageFunction('showGone') + pageFunction('openSession'), context);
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

test('у находки вне --state нет Edit comment и Type: комментарий и каталог проекта неизвестны', () => {
  // Пустое поле комментария по Enter стёрло бы тот, что лежит на той стороне.
  const row = { id: 'a', cwd: '/home/user/x', projectCwd: '/home/user/x', kind: 'interactive', source: 'remote-host' };
  const ids = r => availableActions(r, {}, { projectTypes: ['work'] }).map(a => a.id)
    .filter(id => id === 'comment' || id.startsWith('type:'));
  assert.deepStrictEqual(ids(row), ['type:work', 'comment']);
  assert.deepStrictEqual(ids({ ...row, outside: true }), []);
});

test('клавиша комментария у такой находки называет причину, а не открывает пустое поле', () => {
  const seen = [];
  const context = { showNotice: text => seen.push(text) };
  vm.createContext(context);
  vm.runInContext(pageFunction('openComment'), context);
  context.openComment({ id: 'a', outside: true });
  assert.deepStrictEqual(seen, ['Comment is unavailable: this session is older than the list']);
});

test('Enter до ответа на новый запрос не открывает находку прошлого', () => {
  let answered = false;
  const context = { rows: [{ id: 'a', found: {} }, { id: 'b' }], active: 0, transcriptSearch: { state: () => ({ answered }) } };
  vm.createContext(context);
  vm.runInContext(pageFunction('staleFound'), context);
  assert.strictEqual(context.staleFound(), true);
  context.active = 1;
  assert.strictEqual(context.staleFound(), false, 'обычной строки это не касается');
  context.active = 0;
  answered = true;
  assert.strictEqual(context.staleFound(), false);
  // Проводка: спрашивает только клавиша, клик зовёт choose как звал.
  assert.match(HTML, /if \(!staleFound\(\)\) choose\(\{ noAutoplace/);
});

test('New session, Open terminal, Open on <host> и Open in Codex/Antigravity в удалённом каталоге тоже называют причину', () => {
  const run = (row, id, config = { actions: [] }) => {
    const seen = [];
    const context = {
      CONFIG: config, actionsFor: () => [{ id }], sessionName: r => r.label,
      showNotice: () => seen.push('gone'),
      newSessionHere: () => seen.push('new'), openTerminalHere: () => seen.push('terminal'),
      openViaManager: () => seen.push('open-remote'),
      launchThenLeave: (launch) => launch(),
      vendorNewHere: (r, vendor) => seen.push(`${vendor}-new`),
      invoke: () => { seen.push('configured'); return Promise.resolve(); },
      window: {
        Vendors: require('../frontend-src/vendors'),
        PathMap: { buildActionArgv: () => ['x'], mapRowPath: () => '' },
      },
    };
    vm.createContext(context);
    vm.runInContext(pageFunction('showGone') + pageFunction('runAction'), context);
    context.runAction(row, id);
    return seen;
  };
  for (const id of ['new', 'terminal', 'open-remote', 'codex-new', 'agy-new']) {
    assert.deepStrictEqual(run({ id: 'a', label: 'x', cwd: '/gone', missing: true }, id), ['gone'], id);
    assert.deepStrictEqual(run({ id: 'a', label: 'x', cwd: '/here' }, id), [id], id);
  }
  // Настроенное действие с тем же id главнее встроенного и тут.
  const own = { actions: [{ id: 'codex-new' }] };
  assert.deepStrictEqual(run({ id: 'a', label: 'x', cwd: '/gone', missing: true }, 'codex-new', own), ['configured']);
});
