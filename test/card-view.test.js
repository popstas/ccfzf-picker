// Вид карточками (`^J`): состояние второй строки, переключатель и его следы.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { cardState } = require('../frontend-src/status-groups');
const { buildSessionList } = require('../frontend-src/session-list');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const found = SESSIONS_HTML.match(new RegExp(`\\n {2}function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`));
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

const row = extra => ({ live: true, agentState: 'idle', agentDescription: 'ответ', waitAsk: '', ...extra });
const task = (turn, color) => ({ taskStatus: { name: 'Решить', turn, color, confidence: null, manual: true } });

test('метка: работает — Working, иначе статус задачи, без него по кружку', () => {
  const label = extra => cardState(row(extra)).label;
  assert.strictEqual(label({ agentState: 'active', ...task('you') }), 'Working');
  assert.strictEqual(label({ shell: true }), 'Working');
  assert.strictEqual(label({ agentState: 'question', ...task('you') }), 'Решить');
  assert.strictEqual(label({ agentState: 'question' }), 'Question');
  assert.strictEqual(label({ agentState: 'review' }), 'Unseen');
  assert.strictEqual(label({}), 'Idle');
});

test('цвет метки — токен палитры: статус задачи по ходу, остальные по состоянию', () => {
  const cls = extra => cardState(row(extra)).cls;
  assert.strictEqual(cls(task('other')), 'turn-c-purple');
  assert.strictEqual(cls({ agentState: 'active' }), 'turn-c-green');
  assert.strictEqual(cls({ agentState: 'question' }), 'turn-c-amber');
  assert.strictEqual(cls({ agentState: 'review' }), 'turn-c-orange');
  assert.strictEqual(cls({}), 'turn-c-grey');
});

test('тон: вопрос и ход you без работы — you, непросмотренный итог — review', () => {
  const tone = extra => cardState(row(extra)).tone;
  assert.strictEqual(tone({ agentState: 'question' }), 'you');
  assert.strictEqual(tone(task('you')), 'you');
  assert.strictEqual(tone({ agentState: 'review', ...task('you') }), 'you');
  assert.strictEqual(tone({ agentState: 'active', ...task('you') }), '');
  assert.strictEqual(tone({ agentState: 'review' }), 'review');
  assert.strictEqual(tone(task('done')), '');
});

test('текст: вопрос, стоя на вопросе; иначе wait.ask; иначе ответ', () => {
  const text = extra => cardState(row(extra)).text;
  assert.strictEqual(text({ agentState: 'question', agentDescription: 'Что ставить?', waitAsk: 'ждём' }), 'Что ставить?');
  assert.strictEqual(text({ agentState: 'question', agentDescription: '', waitAsk: 'ждём' }), 'ждём');
  assert.strictEqual(text({ waitAsk: 'Юля до пятницы' }), 'Юля до пятницы');
  assert.strictEqual(text({}), 'ответ');
  // Стоит на вопросе без его текста (разрешение): ответ прошлого хода не вопрос.
  assert.strictEqual(text({ agentState: 'question', agentDescription: 'сделал', agentAnswer: 'сделал', waitAsk: 'ждём' }), 'ждём');
});

test('waitAsk и agentAnswer доезжают до строки, мусор — пустая строка', () => {
  const [asked, bare] = buildSessionList({ sessions: [
    { id: 'a', title: 'a', live: true, wait: { kind: 'other', ask: ' ждём Юлю ' },
      agent: { state: 'question', question: 'Что?', summary: 'Сделал' } },
    { id: 'b', title: 'b', live: true, wait: { ask: 7 } },
  ], seen: {} });
  assert.strictEqual(asked.waitAsk, 'ждём Юлю');
  assert.strictEqual(asked.agentDescription, 'Что?');
  assert.strictEqual(asked.agentAnswer, 'Сделал');
  assert.strictEqual(bare.waitAsk, '');
  assert.strictEqual(bare.agentAnswer, '');
});

// ── переключатель ────────────────────────────────────────────────────────
function toggled(from) {
  const calls = [];
  const ctx = { cards: from, saveUi: () => calls.push('saveUi'), regroup: () => calls.push('regroup') };
  vm.createContext(ctx);
  vm.runInContext(`${sourceOf('toggleCards')}\ntoggleCards()`, ctx);
  return { ctx, calls };
}

test('toggleCards переворачивает вид, запоминает и пересобирает', () => {
  const on = toggled(false);
  assert.strictEqual(on.ctx.cards, true);
  assert.deepStrictEqual(on.calls, ['saveUi', 'regroup']);
  assert.strictEqual(toggled(true).ctx.cards, false);
});

test('в карточках переключатель сортировки скрыт, выключили — решает конфиг', () => {
  // Одним правилом, без второго писателя `hidden`: applyStatusline не трогали.
  assert.match(SESSIONS_HTML, /#statusline:has\(#cards-button\.on\) #sort-control \{ display: none; \}/);
});

test('кнопка стоит перед шестерёнкой, Ctrl+J и клик зовут toggleCards', () => {
  const cards = SESSIONS_HTML.indexOf('<span id="cards-button"');
  const child = SESSIONS_HTML.indexOf('<span id="child-rows-button"');
  const settings = SESSIONS_HTML.indexOf('<span id="settings-button"');
  assert.ok(cards > child && cards < settings, 'кнопка карточек не перед ⚙');
  assert.match(SESSIONS_HTML, /cardsButton\.addEventListener\('click'[\s\S]{0,120}?toggleCards\(\)/);
  assert.match(SESSIONS_HTML, /e\.code === 'KeyJ'[\s\S]{0,200}?toggleCards\(\)/);
  assert.match(SESSIONS_HTML, /body\.answers-window :is\([^)]*#cards-button[^)]*\)/);
  assert.match(sourceOf('paintToggles'), /'List view \(Ctrl\+J\)' : 'Card view \(Ctrl\+J\)'/);
});

test('loadUi читает cards, saveUi отдаёт его', () => {
  assert.match(SESSIONS_HTML, /cards = ui\.cards;/);
  assert.match(sourceOf('saveUi'), /\bcards,/);
});
