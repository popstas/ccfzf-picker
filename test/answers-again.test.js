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
function page({ first = 30, again = 900, height = 600, scroll = 0, hidden = false, withAgain = true, head = 0 } = {}) {
  const againNode = {
    hidden,
    get offsetTop() { return this.hidden ? 0 : again; },
  };
  const firstNode = { offsetTop: first };
  const ctx = {
    answersPanel: { clientHeight: height, scrollTop: scroll, style: {} },
    answersBody: {
      querySelector: sel => ({ '.ans-again': withAgain ? againNode : null, '.ans-q': firstNode, '.ans-head': { offsetHeight: head } })[sel] ?? null,
    },
  };
  vm.createContext(ctx);
  vm.runInContext(['headHeight', 'syncAgain', 'shownQuestions'].map(sourceOf).join('\n'), ctx, { filename: 'sessions.html' });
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

test('закреплённая шапка: прокрутка к выбору встаёт под неё, и видимое считается ниже неё', () => {
  // Кадр без повтора — отступ прокрутки ставится всё равно; style — обычный объект без setProperty.
  const bare = page({ withAgain: false, head: 40 });
  bare.ctx.syncAgain();
  assert.strictEqual(bare.ctx.answersPanel.style.scrollPaddingTop, '40px');
  // С setProperty записывается и CSS-переменная `--ans-head-h` для закреплённого `?`.
  const vars = {};
  const withVars = page({ withAgain: false, head: 40 });
  withVars.ctx.answersPanel.style.setProperty = (k, v) => { vars[k] = v; };
  withVars.ctx.syncAgain();
  assert.strictEqual(vars['--ans-head-h'], '40px');
  const hidden = page({ withAgain: false, head: 0 });
  hidden.ctx.answersPanel.style.setProperty = (k, v) => { vars[k] = v; };
  hidden.ctx.syncAgain();
  assert.strictEqual(vars['--ans-head-h'], '0px');
  // 620 - 600 + 40 = 60 > 50: у начала повтора верх вопросов уже под шапкой.
  const again = page({ first: 50, again: 620, height: 600, head: 40 });
  again.ctx.syncAgain();
  assert.strictEqual(again.againNode.hidden, false);
  // 100 < 80 + 40: верх вопросов закрыт шапкой — главная копия нижняя.
  const under = page({ first: 100, again: 600, height: 600, scroll: 80, head: 40 });
  assert.strictEqual(under.ctx.shownQuestions(), under.againNode);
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
