// `rowsOf` строит строки всех сессий один раз на ответ и отметки, а не на
// каждого читателя. Функции вычитываются из sessions.html и исполняются в vm —
// тем же приёмом, что в tick.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SessionList = require('../frontend-src/session-list.js');
const SessionGroups = require('../frontend-src/session-groups.js');
const TranscriptSearch = require('../frontend-src/transcript-search.js');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const found = SESSIONS_HTML.match(new RegExp(`\\n {2}function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`));
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

const doc = () => ({ sessions: [{ id: 'a', title: 't', mtime: 100 }] });

function page(over = {}) {
  const ctx = {
    builds: 0,
    seen: {},
    localUnread: {},
    CONFIG: { windowHost: 'one' },
    window: {
      SessionList: {
        buildSessionList: (args) => { ctx.builds += 1; return SessionList.buildSessionList(args); },
      },
      SessionGroups,
      TranscriptSearch,
    },
    invoke: () => Promise.resolve(),
    tellMarks: () => {},
    regroup: () => {},
    sendMark: () => Promise.resolve(''),
    ...over,
  };
  vm.createContext(ctx);
  for (const name of ['rowsOf', 'markSeen', 'markUnread', 'markSeenNow', 'transcriptRows']) {
    vm.runInContext(sourceOf(name), ctx, { filename: 'sessions.html' });
  }
  return ctx;
}

test('rowsOf: тот же документ и отметки — строки строятся один раз', () => {
  const ctx = page();
  const state = doc();
  const first = ctx.rowsOf(state);
  assert.strictEqual(ctx.rowsOf(state), first);
  assert.strictEqual(ctx.builds, 1);
});

test('rowsOf: новый документ, отметки или windowHost — строит заново', () => {
  const ctx = page();
  let state = doc();
  const changes = [
    () => { state = doc(); },
    () => { ctx.seen = {}; },
    () => { ctx.localUnread = {}; },
    () => { ctx.CONFIG = { windowHost: 'two' }; },
  ];
  ctx.rowsOf(state);
  changes.forEach((change, i) => {
    change();
    ctx.rowsOf(state);
    ctx.rowsOf(state);
    assert.strictEqual(ctx.builds, i + 2, `изменение ${i}`);
  });
  ctx.CONFIG = { windowHost: 'two' };
  ctx.rowsOf(state);
  assert.strictEqual(ctx.builds, 5, 'перечитанный конфиг с тем же windowHost строк не сбрасывает');
});

test('отметки меняют карту целиком, и следующая rowsOf их видит', () => {
  const ctx = page();
  const state = doc();
  const [row] = ctx.rowsOf(state);

  const seen = ctx.seen;
  ctx.markSeen('a', 50);
  assert.notStrictEqual(ctx.seen, seen);
  assert.strictEqual(ctx.rowsOf(state)[0].focusedAt, 50);

  let unread = ctx.localUnread;
  ctx.markUnread(row);
  assert.notStrictEqual(ctx.localUnread, unread);
  assert.ok(ctx.rowsOf(state)[0].unreadAt > 0);

  unread = ctx.localUnread;
  ctx.markSeenNow(row);
  assert.notStrictEqual(ctx.localUnread, unread);
  assert.strictEqual(ctx.rowsOf(state)[0].unreadAt, 0);
});

// В строку списка страница пишет на месте (`row.comment`, `row.autoCompact`
// до ответа сервера), а выдача поиска по транскриптам берёт строки из rowsOf.
test('комментарий на строке выдачи поиска не доезжает до строк rowsOf', () => {
  const state = doc();
  const ctx = page({
    lastState: state,
    transcriptSearch: { state: () => ({ results: [{ id: 'a' }] }) },
  });
  let built;
  const rowsOf = ctx.rowsOf;
  ctx.rowsOf = (s) => { built = rowsOf(s); return built; };
  const [shown] = ctx.transcriptRows();
  shown.comment = 'x';
  shown.autoCompact = false;
  assert.strictEqual(built[0].comment, '');
  assert.strictEqual(built[0].autoCompact, true);
});
