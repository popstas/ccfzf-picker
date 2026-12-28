// Прогон `runAction` из sessions.html с подставными соседями: какой функцией
// страницы кончается пункт меню. Не `*.test.js` — тестом сам не запускается.
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Vendors = require('../frontend-src/vendors');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function runActionCalls(row, id, extra = {}) {
  const source = SESSIONS_HTML.match(/\n {2}function runAction\(row, id\) \{[\s\S]*?\n {2}\}\n/);
  assert.ok(source, 'runAction не найден');
  const calls = [];
  // Местный запуск идёт настоящей launchThenLeave; без галки `launch` зовётся сразу.
  const launch = SESSIONS_HTML.match(/\n {2}async function launchThenLeave\([\s\S]*?\n {2}\}\n/);
  assert.ok(launch, 'launchThenLeave не найдена');
  const ctx = {
    listStays: () => false,
    openFailed: () => {},
    actionsFor: () => [{ id }],
    CONFIG: { actions: [] },
    window: { Vendors },
    vendorNewHere: (r, vendor) => calls.push(['vendorNewHere', vendor]),
    openSession: () => calls.push(['openSession']),
    phoneList: () => false,
    focusSession: () => calls.push(['focusSession']),
    invoke: (cmd) => { calls.push([cmd]); return Promise.resolve(); },
    row,
    ...extra,
  };
  ctx.window.PathMap ||= { buildActionArgv: () => ['x'], mapRowPath: () => '' };
  vm.createContext(ctx);
  vm.runInContext(`${launch[0]}\n${source[0]}\nrunAction(row, ${JSON.stringify(id)});`, ctx, { filename: 'sessions.html' });
  // Массивы из vm-контекста несут чужие прототипы, а deepStrictEqual их сверяет.
  return JSON.parse(JSON.stringify(calls));
}

module.exports = { runActionCalls };
