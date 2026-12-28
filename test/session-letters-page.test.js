// Переписка на странице списка: запрос `ccfzf --messages`, клик по конверту и
// проводка подсказки. Сами разметка и подсказка — session-letters.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const UiState = require('../frontend-src/ui-state');
const ChatPage = require('../frontend-src/chat-page');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const found = SESSIONS_HTML.match(new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`));
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

const AXES = {
  showLetters: { list: true, statusline: false, answer: true },
  showLastLetter: { list: true, statusline: false, answer: true },
};

function page(extra = {}) {
  const calls = [];
  const renders = { count: 0 };
  const ctx = {
    window: { UiState, ChatPage },
    CONFIG: { sshHost: 'box', letters: { keepMinutes: 60 } },
    ROLE: 'picker', chatHere: () => true,
    uiToggles: AXES, toggles: UiState.listColumns(AXES),
    letterPairs: [{ old: true }], drag: null,
    invoke: (cmd, args) => { calls.push({ cmd, args }); return Promise.resolve({ pairs: [] }); },
    render: () => { renders.count++; },
    ...extra,
  };
  vm.createContext(ctx);
  vm.runInContext(['letterKeep', 'lettersWanted', 'loadLetters', 'showLetters'].map(sourceOf).join('\n'),
    ctx, { filename: 'sessions.html' });
  return { ctx, calls, renders };
}

const off = { list: false, statusline: false, answer: false };

test('запрос переписки: только свежие несвязанные пары у машины с сессиями', async () => {
  const p = page();
  await p.ctx.loadLetters();
  assert.deepStrictEqual(JSON.parse(JSON.stringify(p.calls)),
    [{ cmd: 'chat_messages', args: { source: 'box', request: { related: false, recent: 3600 } } }]);
});

test('обе галки обеих осей сняты — chat_messages не зовётся; одна любая — зовётся', async () => {
  const all = { showLetters: off, showLastLetter: off };
  const none = page({ uiToggles: all, toggles: UiState.listColumns(all) });
  await none.ctx.loadLetters();
  assert.strictEqual(none.calls.length, 0);
  for (const key of ['showLetters', 'showLastLetter']) {
    for (const axis of ['list', 'answer']) {
      const axes = { ...all, [key]: { ...off, [axis]: true } };
      const one = page({ uiToggles: axes, toggles: UiState.listColumns(axes) });
      await one.ctx.loadLetters();
      assert.strictEqual(one.calls.length, 1, `${key}.${axis}`);
    }
  }
});

test('на маке, на телефоне и в окне ввода задачи chat_messages не зовётся', async () => {
  for (const extra of [{ chatHere: () => false }, { ROLE: 'ask' }]) {
    const p = page(extra);
    await p.ctx.loadLetters();
    assert.strictEqual(p.calls.length, 0, JSON.stringify(Object.keys(extra)));
  }
});

test('ответ с ошибкой прежних пар не снимает, но список перерисовывает: так гаснут по сроку', () => {
  const p = page();
  p.ctx.showLetters({ error: 'ssh: timeout' });
  assert.deepStrictEqual(p.ctx.letterPairs, [{ old: true }]);
  assert.strictEqual(p.renders.count, 1);
  p.ctx.showLetters({ data: { pairs: [{ fresh: true }] } });
  assert.deepStrictEqual(p.ctx.letterPairs, [{ fresh: true }]);
  p.ctx.showLetters({ data: {} });
  assert.deepStrictEqual(Array.from(p.ctx.letterPairs), [], 'ответ без пар список не роняет');
  p.ctx.drag = {};
  p.ctx.showLetters({ data: { pairs: [] } });
  assert.strictEqual(p.renders.count, 3, 'во время перетаскивания список не трогают');
});

function click(target, button = 0) {
  const calls = [];
  const used = [];
  const done = { prevented: false, stopped: false, left: 0 };
  const ctx = {
    lettersPop: { leave: () => { done.left++; } },
    invoke: (cmd, args) => { calls.push({ cmd, args }); return Promise.resolve(); },
    showNotice: () => {},
    used: id => used.push(id),
  };
  vm.createContext(ctx);
  vm.runInContext(sourceOf('onLetterClick'), ctx, { filename: 'sessions.html' });
  ctx.onLetterClick({
    button,
    target: { closest: sel => (sel === '.env, .last-letter' ? target : null) },
    preventDefault: () => { done.prevented = true; },
    stopPropagation: () => { done.stopped = true; },
  });
  return { calls: JSON.parse(JSON.stringify(calls)), used, ...done };
}

test('клик и средняя кнопка по конверту открывают переписку пары и дальше не идут', () => {
  for (const button of [0, 1]) {
    const got = click({ dataset: { pair: 'a|b' } }, button);
    assert.deepStrictEqual(got.calls, [{ cmd: 'chat_open', args: { pair: 'a|b' } }], `button ${button}`);
    assert.deepStrictEqual([got.prevented, got.stopped, got.left], [true, true, 1]);
    assert.deepStrictEqual(got.used, ['letters.open']);
  }
});

test('правая кнопка по конверту и клик мимо идут своей дорогой', () => {
  for (const got of [click({ dataset: { pair: 'a|b' } }, 2), click(null)]) {
    assert.deepStrictEqual(got.calls, []);
    assert.strictEqual(got.stopped, false);
  }
});

test('клик по конверту перехватывается раньше обработчиков списка и Answer', () => {
  // Слушатель на document с `capture`: строка сессии клика не получает.
  assert.match(SESSIONS_HTML, /document\.addEventListener\('click', onLetterClick, true\)/);
  assert.match(SESSIONS_HTML, /document\.addEventListener\('auxclick', onLetterClick, true\)/);
});

test('опрос переписки стоит на показе окна и гаснет со скрытием', () => {
  assert.match(SESSIONS_HTML, /ChatPage\.feed\(loadLetters, showLetters, 15000\)/);
  assert.match(sourceOf('beginShow'), /lettersFeed\.refresh\(\)/);
  const hidden = SESSIONS_HTML.match(/listen\('picker-hidden', \(\) => \{[\s\S]*?\n {4}\}\);/)[0];
  assert.match(hidden, /lettersFeed\.stop\(\)/);
  assert.match(hidden, /lettersPop\.leave\(\)/);
});

test('перерисовка списка и Answer сверяет подсказку со строками', () => {
  assert.match(SESSIONS_HTML, /new MutationObserver\(\(\) => lettersPop\.sync\(\)\)/);
  assert.match(SESSIONS_HTML, /\[list, answersPanel\][\s\S]{0,80}childList: true, subtree: true/);
});

test('с телефона chat_messages не зовётся ни из списка, ни из Answer', async () => {
  for (const ROLE of ['picker', 'answers']) {
    const p = page({ ROLE, PICKER_OS: 'windows', document: { body: { classList: { contains: c => c === 'phone' } } } });
    vm.runInContext(['onPhone', 'phoneList', 'chatHere'].map(sourceOf).join('\n'), p.ctx);
    await p.ctx.loadLetters();
    assert.strictEqual(p.calls.length, 0, ROLE);
  }
});
