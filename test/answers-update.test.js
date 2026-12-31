// Подсказка в Answer: сессия после вопроса ушла дальше и объявила, чего ждёт.
// Все сессии и тексты выдуманы.
const { test } = require('node:test');
const assert = require('node:assert');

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
