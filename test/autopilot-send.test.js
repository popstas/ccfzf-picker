// Пункт `Autopilot on / off`: фраза печатается в сессию тем же путём, что щит
// Answer. Функции — из sessions.html в vm, разбор кадра настоящий.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const PickerAnswers = require('../frontend-src/picker-answers.js');
const { runActionCalls } = require('./run-action');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');
const sourceOf = name => {
  const found = HTML.match(new RegExp(`\\n {2}(async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`));
  assert.ok(found, `${name} не найдена`);
  return found[0];
};

// Работающая сессия Claude Code: фраза встаёт в её очередь.
const WORKING = { id: 's1', version: 'v1', kind: 'none', state: 'active', reason: 'агент работает', notesOk: true };

function page({ frame = WORKING, reply = () => ({ result: 'sent' }) } = {}) {
  const sent = [], notices = [];
  const ctx = {
    window: { PickerAnswers },
    CONFIG: {},
    autopilotSending: new Set(),
    showNotice: text => notices.push(text),
    invoke: async (cmd, args) => {
      if (cmd === 'answers_frame') return frame;
      sent.push(args.body);
      return reply();
    },
  };
  vm.createContext(ctx);
  vm.runInContext(['typeAllowed', 'sendAutopilot'].map(sourceOf).join('\n'), ctx);
  return { send: row => ctx.sendAutopilot(row), sent, notices };
}

const off = { id: 's1', autopilot: false };

test('меню зовёт sendAutopilot', () => {
  const calls = [];
  runActionCalls(off, 'autopilot', { sendAutopilot: row => calls.push(row.id) });
  assert.deepStrictEqual(calls, ['s1']);
});

test('работающей сессии уходит autopilot on, включённой — autopilot off', async () => {
  for (const [autopilot, command] of [[false, 'autopilot on'], [true, 'autopilot off']]) {
    const p = page();
    const row = { id: 's1', autopilot };
    await p.send(row);
    assert.deepStrictEqual(p.sent.map(b => [b.id, b.notes]), [['s1', command]]);
    assert.deepStrictEqual(p.notices, [`${command} sent`]);
    assert.strictEqual(row.autopilot, autopilot, 'значок меняет только --state');
  }
});

test('открытый диалог разрешения: ничего не печатается, причина в подсказке', async () => {
  const p = page({ frame: { id: 's1', kind: 'dialog' } });
  await p.send(off);
  assert.deepStrictEqual(p.sent, []);
  assert.deepStrictEqual(p.notices, ['a dialog is open']);
});

test('исход неясен: повтора нет, подсказка просит посмотреть окно', async () => {
  const p = page({ reply: () => { throw new Error('status 500'); } });
  await p.send(off);
  assert.strictEqual(p.sent.length, 1);
  assert.deepStrictEqual(p.notices, ['check its window - the command may have been sent']);
});

test('второй выбор пункта, пока фраза уходит, не печатает дважды', async () => {
  const p = page();
  await Promise.all([p.send(off), p.send(off)]);
  assert.strictEqual(p.sent.length, 1);
  await p.send(off);
  assert.strictEqual(p.sent.length, 2, 'после ответа пункт снова работает');
});
