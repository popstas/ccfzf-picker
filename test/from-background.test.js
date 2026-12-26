'use strict';
// `^B` по странице целиком: actionsFor → runAction → toggleBackground →
// focusSession, функции вырезаны из sessions.html.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const SessionActions = require('../frontend-src/session-actions');
const SessionWindows = require('../frontend-src/session-windows');
const Vendors = require('../frontend-src/vendors');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

const flush = () => new Promise(resolve => setImmediate(resolve));

/** `window` строки: `{}` — окно без поля, как от старых менеджера и ccfzf. */
function page(windowFields = {}) {
  const log = [];
  const ctx = {
    phoneList: () => false,
    CONFIG: { windowHost: 'box', actions: [], mqtt: { configured: true } },
    PICKER_OS: 'windows',
    window: {
      SessionActions,
      SessionWindows,
      OpenTransport: { canOpenRemote: () => false },
      Vendors,
    },
    lastState: {},
    editorInfo: null,
    projectRows: [],
    snoozeResolved: { untilOf: new Map() },
    refuse: '',
    error: '',
    pin: 'off',
    ROLE: 'picker',
    rowCanFocus: () => true,
    managerReachable: () => false,
    openManagerHere: () => null,
    focusBase: () => 'b',
    focusHttp: () => 'h',
    markSeen: async () => {},
    showNotice: () => {},
    render: () => {},
    invoke: async (cmd, args) => {
      log.push(cmd === 'window_background' ? `background:${args.on}` : cmd);
      if (cmd === ctx.refuse) throw new Error('no manager');
    },
  };
  vm.createContext(ctx);
  const consts = HTML.match(/\n {2}const localBackground = \{\};[\s\S]*?const LOCAL_BACKGROUND_MS = [\d_]+;\n/);
  assert.ok(consts, 'местная отметка фона не найдена в sessions.html');
  vm.runInContext(consts[0] + ['inBackground', 'markBackground', 'toggleBackground', 'actionsFor',
    'runAction', 'openFailed', 'focusSession'].map(sourceOf).join('\n'), ctx, { filename: 'sessions.html' });
  const row = { id: 's1', live: true, window: { host: 'box', pid: 7, ...windowFields } };
  const label = () => ctx.actionsFor(row).find(a => a.id === 'background').label;
  const press = async () => { ctx.runAction(row, 'background'); await flush(); };
  return { ctx, row, log, label, press };
}

test('подпись и действие берутся из поля background', async () => {
  const p = page({ background: true });
  assert.strictEqual(p.label(), 'From background');
  await p.press();
  // Отметка снимается раньше подъёма; пикер не гаснет, blur держит pin `once`.
  assert.deepStrictEqual(p.log, ['background:false', 'set_pin', 'focus_window_mqtt']);
  assert.strictEqual(p.label(), 'To background');
});

test('второй ^B до прихода состояния достаёт окно из фона', async () => {
  const p = page({ background: false });
  await p.press();
  assert.deepStrictEqual(p.log, ['background:true']);
  assert.strictEqual(p.label(), 'From background');
  await p.press();
  assert.deepStrictEqual(p.log.slice(1), ['background:false', 'set_pin', 'focus_window_mqtt']);
  // Состояние ещё старое — третье нажатие снова уводит.
  assert.strictEqual(p.label(), 'To background');
});

test('отказ просьбы снимает местную отметку и не поднимает окно', async () => {
  const to = page({ background: false });
  to.ctx.refuse = 'window_background';
  await to.press();
  assert.strictEqual(to.label(), 'To background');
  assert.match(to.ctx.error, /no manager/);

  const from = page({ background: true });
  from.ctx.refuse = 'window_background';
  await from.press();
  assert.strictEqual(from.label(), 'From background');
  assert.deepStrictEqual(from.log, ['background:false']);
  assert.match(from.ctx.error, /no manager/);
});

test('свой pin подъём из фона не трогает', async () => {
  const p = page({ background: true });
  p.ctx.pin = 'always';
  await p.press();
  assert.deepStrictEqual(p.log, ['background:false', 'focus_window_mqtt']);
});

test('отказ подъёма показан, поставленный pin снят, пикер на месте', async () => {
  const p = page({ background: true });
  const notices = [];
  p.ctx.showNotice = text => notices.push(text);
  p.ctx.refuse = 'focus_window_mqtt';
  await p.press();
  assert.deepStrictEqual(p.log, ['background:false', 'set_pin', 'focus_window_mqtt', 'set_pin']);
  assert.match(notices.join(), /no manager/);
});

test('старое состояние без поля — To background, как раньше', async () => {
  const p = page();
  assert.strictEqual(p.label(), 'To background');
  await p.press();
  assert.deepStrictEqual(p.log, ['background:true']);
});

test('Enter по фоновому окну: следующий ^B снова уводит, хотя список старый', async () => {
  const p = page({ background: true });
  await p.ctx.focusSession(p.row);
  assert.strictEqual(p.label(), 'To background');
});
