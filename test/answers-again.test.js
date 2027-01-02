// Повтор вопросов под длинным текстом на самой странице: когда он виден и какая
// копия вопросов «главная». Функции вычитываются из sessions.html и исполняются
// в vm (приём answers-page.test.js); узлы — заглушки с геометрией.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

/**
 * Панель с геометрией: верх первых вопросов `first`, верх повтора `again`,
 * высота панели `height`, прокрутка `scroll`. У спрятанного повтора offsetTop
 * не читается (в браузере он отдал бы 0) — так тест ловит замер без `hidden = false`.
 */
function page({ first = 30, again = 900, height = 600, scroll = 0, hidden = false, withAgain = true } = {}) {
  const againNode = {
    hidden,
    get offsetTop() { return this.hidden ? 0 : again; },
  };
  const firstNode = { offsetTop: first };
  const ctx = {
    answersPanel: { clientHeight: height, scrollTop: scroll, style: {} },
    answersBody: {
      querySelector: sel => ({ '.ans-again': withAgain ? againNode : null, '.ans-q': firstNode })[sel] ?? null,
    },
  };
  vm.createContext(ctx);
  vm.runInContext(['syncAgain', 'shownQuestions'].map(sourceOf).join('\n'), ctx, { filename: 'sessions.html' });
  return { ctx, againNode };
}

test('syncAgain: повтор виден, когда к его началу верх вопросов уже ушёл за край панели', () => {
  const far = page({ first: 30, again: 900, height: 600 });
  far.ctx.syncAgain();
  assert.strictEqual(far.againNode.hidden, false);
  // 620 - 600 = 20 < 30: начало вопросов ещё на виду, повтор лишний.
  const near = page({ first: 30, again: 620, height: 600 });
  near.ctx.syncAgain();
  assert.strictEqual(near.againNode.hidden, true);
});

test('syncAgain: спрятанный повтор меряется заново', () => {
  // Окно сделали ниже: прежде спрятанный повтор обязан вернуться.
  const { ctx, againNode } = page({ first: 30, again: 900, height: 600, hidden: true });
  ctx.syncAgain();
  assert.strictEqual(againNode.hidden, false);
});

test('syncAgain: кадр без повтора — ничего не делает', () => {
  assert.doesNotThrow(() => page({ withAgain: false }).ctx.syncAgain());
});

test('shownQuestions: вверху — основные вопросы, внизу длинного текста — повтор', () => {
  // Начало повтора уже видно, но прокрутка в нуле — человек ещё у верхних вопросов.
  const top = page({ again: 900, height: 1000, scroll: 0 });
  assert.strictEqual(top.ctx.shownQuestions(), top.ctx.answersBody);
  const bottom = page({ again: 900, height: 600, scroll: 400 });
  assert.strictEqual(bottom.ctx.shownQuestions(), bottom.againNode);
  // Верх первых вопросов ещё не ушёл: повтор не главный (30 < 100, но повтор ниже края 700).
  const reading = page({ again: 900, height: 600, scroll: 100 });
  assert.strictEqual(reading.ctx.shownQuestions(), reading.ctx.answersBody);
  const hidden = page({ again: 900, height: 600, scroll: 400, hidden: true });
  assert.strictEqual(hidden.ctx.shownQuestions(), hidden.ctx.answersBody);
});

test('applyAnswers и writeReply берут вопросы и строку ответа из shownQuestions()', () => {
  assert.match(sourceOf('applyAnswers'), /const shown = shownQuestions\(\);[^]*shown\.querySelector\('\.ans-q\.current'\)/);
  assert.match(sourceOf('writeReply'), /shownQuestions\(\)\.querySelector\('\.ans-line'\)/);
  assert.doesNotMatch(sourceOf('applyAnswers'), /answersPanel\.querySelector\('\.ans-q\.current'\)/);
});

test('renderAnswers меряет повтор сразу после записи разметки', () => {
  assert.match(sourceOf('renderAnswers'), /answersHtml = html;[\s\S]*syncAgain\(\)/);
});

test('размер панели и тела следит ResizeObserver: окно и Ctrl+= меняют потребность в повторе', () => {
  assert.match(SESSIONS_HTML, /new ResizeObserver\(\(\) => syncAgain\(\)\)/);
});
