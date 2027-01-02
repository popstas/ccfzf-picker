// Подсказка в Answer: сессия после вопроса ушла дальше и объявила, чего ждёт.
// Все сессии и тексты выдуманы.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PickerAnswers = require('../frontend-src/picker-answers.js');
const { buildSessionList } = require('../frontend-src/session-list');

const frame = {
  kind: 'choices', id: 's1', version: 'v1', waiting: [], history: { index: 1, total: 1, at: 1798691455 },
  questions: [{ n: 1, text: 'Send the draft?', options: [{ letter: 'a', text: 'yes' }] }],
};
const row = {
  id: 's1', live: true, agentState: 'idle', agentAnswer: 'Question 1 is withdrawn.',
  waitKind: 'external', waitAsk: 'reply from Ann', waitAt: 1798717747,
};

test('waitKind и waitAt доезжают до строки, мусор — пустая строка и ноль', () => {
  const [asked, bare, junk] = buildSessionList({ sessions: [
    { id: 'a', title: 'a', live: true, wait: { kind: 'external', ask: 'ждём', setAt: 1798717747 } },
    { id: 'b', title: 'b', live: true },
    { id: 'c', title: 'c', live: true, wait: { kind: 7, setAt: 'soon' } },
  ], seen: {} });
  assert.deepStrictEqual([asked.waitKind, asked.waitAt], ['external', 1798717747]);
  assert.deepStrictEqual([bare.waitKind, bare.waitAt], ['', 0]);
  assert.deepStrictEqual([junk.waitKind, junk.waitAt], ['', 0]);
});

test('сессия объявила ожидание после вопроса — подсказка с тем, чего ждёт, и началом ответа', () => {
  assert.deepStrictEqual(PickerAnswers.updateOf(frame, row),
    { at: 1798717747, ask: 'reply from Ann', text: 'Question 1 is withdrawn.' });
});

test('подсказки нет', () => {
  for (const [why, f, r] of [
    ['кадр не choices', { ...frame, kind: 'review' }, row],
    ['диалог', { ...frame, kind: 'dialog' }, row],
    ['листают назад', { ...frame, readOnly: true }, row],
    ['сессия закрыта', { ...frame, closed: true }, row],
    ['ответ закрытой сессии', { ...frame, resumable: true }, row],
    ['нет истории', { ...frame, history: undefined }, row],
    ['нет времени ответа', { ...frame, history: { index: 1, total: 1 } }, row],
    ['нет строки сессии', frame, null],
    ['строка пропала', frame, undefined],
    ['нет кадра', null, row],
    ['ждёт решения человека', frame, { ...row, waitKind: 'decision' }],
    ['ничего не ждёт', frame, { ...row, waitKind: '', waitAsk: '', waitAt: 0 }],
    ['пустой ask', frame, { ...row, waitAsk: '' }],
    ['ask — прочерк', frame, { ...row, waitAsk: '-' }],
    ['объявлено до вопроса', frame, { ...row, waitAt: 1798691454 }],
    ['объявлено в ту же секунду', frame, { ...row, waitAt: 1798691455 }],
  ]) assert.strictEqual(PickerAnswers.updateOf(f, r), null, why);
});

test('идущий ход и пустая сводка — без второй строки', () => {
  assert.strictEqual(PickerAnswers.updateOf(frame, { ...row, agentState: 'active' }).text, '');
  assert.strictEqual(PickerAnswers.updateOf(frame, { ...row, agentAnswer: undefined }).text, '');
});

test('разметка: время объявления, ask и сводка текстом, без HTML', () => {
  const at = new Date(2026, 11, 31, 12, 49).getTime() / 1000;
  const html = PickerAnswers.updateHtml({ at, ask: '<b>"A" & B</b>', text: '<i>done</i>' });
  assert.strictEqual(html, '<div><b>12:49</b> · waiting for: &lt;b&gt;&quot;A&quot; &amp; B&lt;/b&gt;</div>'
    + '<div class="ans-update-text">&lt;i&gt;done&lt;/i&gt;</div>');
  assert.ok(!PickerAnswers.updateHtml({ at, ask: 'x', text: '' }).includes('ans-update-text'));
  assert.strictEqual(PickerAnswers.updateHtml(null), '');
});

const NODE = '<div class="ans-update" hidden></div>';
const render = (f, extra) => PickerAnswers.render(PickerAnswers.initialState(f), Date.now(), extra);
const nodes = html => html.split(NODE).length - 1;

test('узел первым в блоке вопросов: в обеих копиях, на телефоне — в одной под текстом', () => {
  const long = { ...frame, message: 'Long text' };
  const wide = render(long);
  assert.strictEqual(nodes(wide), 2, wide);
  assert.ok(wide.includes(`${NODE}<div class="ans-q current"`), wide);
  assert.ok(wide.includes(`<div class="ans-again">${NODE}`), wide);
  const phone = render(long, { askLast: true });
  assert.strictEqual(nodes(phone), 1, phone);
  assert.ok(phone.includes(`<div class="ans-bottom">${NODE}`), phone);
  assert.ok(phone.indexOf('Long text') < phone.indexOf(NODE), phone);
  for (const other of [
    { kind: 'review', id: 's1', text: 'done', waiting: [] },
    { kind: 'dialog', id: 's1', dialog: { question: 'Run?', options: [{ n: 1, text: 'yes' }] }, waiting: [] },
    { kind: 'none', id: 's1', reason: 'x', waiting: [] },
  ]) assert.strictEqual(nodes(render(other)), 0, other.kind);
});

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const found = SESSIONS_HTML.match(new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`));
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

/** Страница с настоящими renderAnswers и paintAnswersUpdate; узлы новые после каждой записи панели. */
function page() {
  let writes = 0;
  let boxes = [];
  let written = '';
  let kept = 0;
  let seenOf = null;
  /** Сколько узлов уже было наполнено, когда панель начали мерить: пустые укоротили бы её. */
  const atMeasure = [];
  const ctx = {
    window: { PickerAnswers, PathMap: { vaultOf: () => '' } },
    CONFIG: {},
    answersState: PickerAnswers.initialState({ ...frame, message: 'Long text' }),
    answersHtml: '',
    answersBody: {
      set innerHTML(v) {
        writes++;
        written = v;
        boxes = Array.from({ length: nodes(v) }, () => ({ innerHTML: '', hidden: true }));
      },
      get innerHTML() { return written; },
      querySelector: sel => (sel === '.ans-update' && boxes[0]) || null,
      querySelectorAll: sel => (sel === '.ans-update' ? boxes : []),
    },
    lastState: { sessions: [] },
    taskTitleHtml: () => '',
    answersRow: () => ctx.row,
    row,
    renderKeeping: (change, seen) => { kept++; seenOf = seen; change(); },
    head: '',
    answersHeadHtml: () => ctx.head,
    answersSessionOf: () => null,
    hasLog: () => false,
    answersRoot: { style: {}, prepend() {}, querySelector: () => null },
    answersPanel: { style: {} }, list: { style: {} }, message: { style: {} }, notice: '',
    ansStatus: { textContent: '', hidden: true }, selectionSync: { sync: () => {} },
    answersAsks: new Map(), answersAllowed: new Map(), obsidianVaults: [],
    notesShown: () => [], clarifyRefusal: () => '', syncAgain: () => {},
    placeQuoted: () => { atMeasure.push(boxes.map(b => !b.hidden)); },
    paintNotes: () => {}, syncReplyBox: () => {}, paintAnswersSuggest: () => {}, requestWindowIcons: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(['paintAnswersUpdate', 'renderAnswers'].map(sourceOf).join('\n'), ctx, { filename: 'sessions.html' });
  return { ctx, boxes: () => boxes, writes: () => writes, kept: () => kept, seenOf: () => seenOf, atMeasure };
}

test('страница наполняет все копии, а смена wait не переписывает панель', () => {
  const p = page();
  p.ctx.row = { ...row, waitKind: '', waitAsk: '', waitAt: 0 };
  p.ctx.renderAnswers();
  const before = p.boxes();
  assert.deepStrictEqual(before.map(b => b.hidden), [true, true]);

  p.ctx.row = row;
  p.ctx.renderAnswers();
  const want = PickerAnswers.updateHtml(PickerAnswers.updateOf(frame, row));
  assert.strictEqual(p.writes(), 1, 'answersBody.innerHTML не тронут');
  assert.strictEqual(p.boxes(), before, 'узлы те же');
  assert.deepStrictEqual(before.map(b => [b.hidden, b.innerHTML]), [[false, want], [false, want]]);
  assert.strictEqual(p.kept(), 1, 'появление не сдвигает читаемое');

  p.ctx.renderAnswers();
  assert.strictEqual(p.kept(), 1, 'тот же текст заново не пишется');

  // Ответ ушёл и wait снят, или строки сессии в состоянии больше нет.
  for (const gone of [{ ...row, waitKind: '', waitAsk: '' }, undefined]) {
    p.ctx.row = row;
    p.ctx.renderAnswers();
    p.ctx.row = gone;
    p.ctx.renderAnswers();
    assert.deepStrictEqual(before.map(b => [b.hidden, b.innerHTML]), [[true, ''], [true, '']]);
  }
  assert.strictEqual(p.writes(), 1);
});

test('новая разметка панели получает подсказку до первого замера', () => {
  const p = page();
  p.ctx.renderAnswers();
  assert.deepStrictEqual(p.atMeasure, [[true, true]]);
});

test('панель переписана вместе с подсказкой (конец хода) — высота меняется на прежних узлах, где читаемое держится', () => {
  const p = page();
  p.ctx.row = { ...row, agentState: 'active' };
  p.ctx.head = 'active';
  p.ctx.renderAnswers();
  const old = p.boxes();
  p.ctx.row = row;
  p.ctx.head = 'idle';
  p.ctx.renderAnswers();
  const want = PickerAnswers.updateHtml(PickerAnswers.updateOf(frame, row));
  assert.strictEqual(p.writes(), 2);
  assert.strictEqual(p.kept(), 1);
  assert.deepStrictEqual(old.map(b => b.innerHTML), [want, want], 'прежние узлы получили новую высоту до записи');
  assert.deepStrictEqual(p.boxes().map(b => b.innerHTML), [want, want]);
});

test('пришёл другой кадр — прежние узлы не трогаются', () => {
  const p = page();
  p.ctx.row = { ...row, waitKind: '', waitAsk: '', waitAt: 0 };
  p.ctx.renderAnswers();
  const old = p.boxes();
  p.ctx.row = row;
  p.ctx.answersState = PickerAnswers.initialState({ ...frame, id: 's2', message: 'Long text' });
  p.ctx.renderAnswers();
  assert.strictEqual(p.kept(), 0);
  assert.deepStrictEqual(old.map(b => b.innerHTML), ['', '']);
});

test('за что держаться при появлении: пока начало вопросов на виду, ни за что — подсказка встаёт над ними', () => {
  const p = page();
  p.ctx.row = { ...row, waitKind: '', waitAsk: '', waitAt: 0 };
  p.ctx.renderAnswers();
  p.ctx.row = row;
  p.ctx.renderAnswers();
  const seen = p.seenOf();
  const node = (cls, offsetTop, bottom = false) => ({
    offsetTop, offsetHeight: 20,
    matches: sel => sel.split(', ').includes(`.${cls}`),
    closest: sel => (bottom && sel === '.ans-bottom' ? {} : null),
  });
  const panel = p.ctx.answersPanel;
  panel.clientHeight = 600;
  // edge = scrollTop + высота шапки (40).
  const top = [node('ans-qtext', 60), node('ans-opt', 80)];
  panel.scrollTop = 0;
  assert.strictEqual(seen(top, 40), -1);
  panel.scrollTop = 10;
  assert.strictEqual(seen(top, 50), -1, 'чуть прокручено: иначе подсказка уехала бы под шапку');
  panel.scrollTop = 500;
  const long = [...top, node('ans-msg', 520), node('ans-qtext', 900), node('ans-opt', 920)];
  assert.strictEqual(seen(long, 540), 3, 'нижняя копия на экране');
  assert.strictEqual(seen([node('ans-msg', 520), node('ans-qtext', 900, true)], 540), 1, 'телефон');
  assert.strictEqual(seen([node('ans-qtext', 600, true)], 540), 0, 'телефон: вопросы под текстом держатся всегда');
});
