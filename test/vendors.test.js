const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { VENDORS, vendorOf, launchers, marked } = require('../frontend-src/vendors');
const { validateState } = require('../frontend-src/state-shape');
const { runActionCalls } = require('./run-action');

const SESSIONS_HTML = fs.readFileSync(path.resolve(__dirname, '..', 'sessions.html'), 'utf8');
const MANAGER_HTTP_RS = path.resolve(__dirname, '..', 'src-tauri', 'src', 'manager_http.rs');

test('у каждой записи заполнены все поля, «нет» — явное значение', () => {
  const KEYS = ['id', 'name', 'resume', 'attach', 'takeover', 'reopenClosed', 'reptyr', 'secondProcess',
    'autoCompact', 'strictState', 'continueItem', 'mark', 'launch', 'skillSign', 'skillNames'];
  for (const v of VENDORS) {
    for (const k of KEYS) assert.ok(Object.hasOwn(v, k) && v[k] !== undefined, `${v.id}.${k}`);
    assert.ok(Object.isFrozen(v), `${v.id} заморожена`);
  }
  assert.deepStrictEqual(VENDORS.map(v => v.id), ['claude', 'codex', 'agy']);
});

test('значения таблицы — те, что в спеке', () => {
  const claude = {
    id: 'claude', name: 'Claude', resume: 'claude', attach: true, takeover: true, reopenClosed: false, reptyr: true,
    secondProcess: true, autoCompact: true, strictState: true, continueItem: false, mark: false, launch: false,
    skillSign: '/', skillNames: {},
  };
  const external = {
    resume: 'ccfzf', attach: false, takeover: false, reopenClosed: true, reptyr: false, secondProcess: false,
    autoCompact: false, strictState: false, continueItem: true, mark: true, launch: true,
  };
  assert.deepStrictEqual(VENDORS.map(v => ({ ...v })), [
    claude,
    { id: 'codex', name: 'Codex', ...external, skillSign: '$', skillNames: { brainstorming: 'superpowers:brainstorming' } },
    { id: 'agy', name: 'Antigravity', ...external, skillSign: '/', skillNames: {} },
  ]);
});

test('vendorOf: пусто и отсутствие — claude, пробелы обрезаются', () => {
  assert.strictEqual(vendorOf({}).id, 'claude');
  assert.strictEqual(vendorOf({ vendor: '' }).id, 'claude');
  assert.strictEqual(vendorOf(null).id, 'claude');
  assert.strictEqual(vendorOf(undefined).id, 'claude');
  assert.strictEqual(vendorOf({ vendor: ' codex ' }).id, 'codex');
  assert.strictEqual(vendorOf('agy').name, 'Antigravity');
});

test('неизвестный вендор — запись без возможностей Claude, продолжение через ccfzf', () => {
  const v = vendorOf({ vendor: 'gemini' });
  assert.strictEqual(v.id, 'gemini');
  assert.strictEqual(v.name, 'gemini');
  assert.strictEqual(v.resume, 'ccfzf');
  for (const k of ['attach', 'takeover', 'reopenClosed', 'reptyr', 'secondProcess', 'autoCompact', 'strictState', 'launch']) {
    assert.strictEqual(v[k], false, k);
  }
  assert.strictEqual(v.continueItem, true);
  assert.strictEqual(v.mark, true);
});

test('чужая строка не находит прототип и не несёт HTML', () => {
  for (const raw of ['constructor', '__proto__', '<img src=x>', 'Codex']) {
    const v = vendorOf({ vendor: raw });
    assert.strictEqual(v.resume, 'ccfzf', raw);
    assert.match(v.id, /^[a-z][a-z0-9-]*$/, raw);
  }
  assert.strictEqual(vendorOf({ vendor: '<img src=x>' }).id, 'other');
  assert.strictEqual(vendorOf({ vendor: '<img src=x>' }).name, 'other');
});

test('launchers и marked — codex и agy по порядку', () => {
  assert.deepStrictEqual(launchers().map(v => v.id), ['codex', 'agy']);
  assert.deepStrictEqual(marked().map(v => v.id), ['codex', 'agy']);
});

test('каждому launch-вендору есть строка ROUTES, и каждая -new строка — launch-вендора', () => {
  const src = fs.readFileSync(MANAGER_HTTP_RS, 'utf8');
  const table = src.match(/pub const ROUTES[^=]*=\s*\[([\s\S]*?)\];/);
  assert.ok(table, 'таблица ROUTES не найдена в manager_http.rs');
  const routes = [...table[1].matchAll(/"([^"]+)"/g)]
    .map(m => m[1])
    .filter(route => route.endsWith('-new'))
    .sort();
  assert.deepStrictEqual(routes, launchers().map(v => `/claude-wt/${v.id}-new`).sort());
});

test('validateState не отбрасывает живую строку неизвестного вендора без pid', () => {
  const state = {
    generated: 1,
    projects: [],
    snapshots: [],
    sessions: [{ id: 'a', cwd: '/p', title: 't', mtime: 1, live: true, kind: 'session', vendor: 'gemini' }],
  };
  assert.deepStrictEqual(validateState(state), []);
});

test('сырой vendor с пробелами в ответе агрегатора — codex: pid у живой не требуется', () => {
  const state = {
    generated: 1,
    sessions: [{ id: 'a', cwd: '/p', title: 't', mtime: 1, live: true, kind: 'session', vendor: ' codex ' }],
  };
  assert.deepStrictEqual(validateState(state), []);
});

test('пункты вендоров в runAction: Open in — по launchers, Continue — по вендору строки', () => {
  const row = vendor => ({ id: 'a', cwd: '/p', vendor });
  assert.deepStrictEqual(runActionCalls(row(''), 'codex-new'), [['vendorNewHere', 'codex']]);
  assert.deepStrictEqual(runActionCalls(row('gemini'), 'agy-new'), [['vendorNewHere', 'agy']]);
  assert.deepStrictEqual(runActionCalls(row('codex'), 'codex-continue'), [['openSession']]);
  assert.deepStrictEqual(runActionCalls(row('gemini'), 'gemini-continue'), [['openSession']]);
});

test('отказ менеджера в новом агенте называет его по имени из таблицы', async () => {
  const source = SESSIONS_HTML.match(/\n {2}async function vendorNewHere\([\s\S]*?\n {2}\}\n/);
  assert.ok(source, 'vendorNewHere не найдена в sessions.html');
  for (const [vendor, name] of [['codex', 'Codex'], ['agy', 'Antigravity']]) {
    const ctx = {
      invoke: cmd => (cmd === 'vendor_new' ? Promise.reject('404 Not Found') : Promise.resolve()),
      CONFIG: { windowHost: 'pc-win' },
      window: {
        Vendors: require('../frontend-src/vendors'),
        OpenTransport: { rowProjectDir: row => row.cwd, chooseProjectOpenAction: () => 'manager' },
      },
      openManagerHere: () => ({ host: 'pc-win' }),
      managerReachable: () => true,
      managerBase: () => 'windows/pc-win',
      managerHttpHere: () => '',
      render: () => {},
      makeWay: async () => async (text) => { ctx.error = text; },
      error: '',
      row: { cwd: '/p' },
    };
    vm.createContext(ctx);
    vm.runInContext(`${source[0]}\nresult = vendorNewHere(row, ${JSON.stringify(vendor)});`, ctx);
    await ctx.result;
    assert.strictEqual(ctx.error, `The manager cannot open ${name} yet — update windows11-manager: 404 Not Found`);
  }
});

test('vendor не строкой — Claude, как в session-list и auto_compact', () => {
  // Поле пишет чужой репозиторий: не строка читается пустым везде одинаково,
  // иначе строка показывалась бы Claude, а проверки state-shape с неё снимались.
  for (const vendor of [5, true, {}, ['codex']]) {
    assert.strictEqual(vendorOf({ vendor }).id, 'claude', JSON.stringify(vendor));
  }
  const state = {
    generated: 1,
    sessions: [{ id: 'a', cwd: '/p', title: 't', mtime: 1, live: true, kind: 'session', vendor: 5 }],
  };
  assert.deepStrictEqual(validateState(state), ['sessions[0].pid is not a number']);
});

test('askAgents: кому окно ask отдаёт задачу - Claude первым, дальше запускаемые', () => {
  assert.deepStrictEqual(require('../frontend-src/vendors').askAgents().map(v => v.id), ['claude', 'codex', 'agy']);
});
