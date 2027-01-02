// Карточка сообщения на странице: правка руками, переписывание по Alt+Q,
// undo, где она только для чтения. Отправка — в answers-message-send.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const { page, review, choices, block, node, key, deferred, flush, plain, CHAT, SID } = require('./message-page-harness');

/** Выделение внутри карточки блока `n`: пустое — курсор в тексте. */
function selectIn(t, quote = '', n = 0) {
  const card = { dataset: { block: String(n) }, getBoundingClientRect: () => ({ top: 0, bottom: 10, left: 0, width: 10 }) };
  card.closest = sel => (sel === '.ans-mcard' ? card : null);
  const text = { closest: sel => (sel === '.ans-mcard' ? card : sel === '.ans-mtext' ? text : null) };
  t.ctx.window.getSelection = () => ({ anchorNode: text, focusNode: text, toString: () => quote, removeAllRanges: () => {} });
  t.ctx.answersBody.querySelector = () => card;
}

const altQ = t => t.press('KeyQ', 'q', { altKey: true });

/** Вводная строка указания с цитатами: форк читает её вместе с ними. */
const INTRO = 'Строки с «> » — фрагменты сообщения: текст под фрагментом — указание к нему, текст до первого — ко всему сообщению. Сообщение после цитаты могли поправить руками: если такого фрагмента уже нет, указание относится к тому, что стоит на его месте. Чего указания не касаются, оставь дословно.';

const type = (t, text) => { t.ctx.answersMedit.value = text; t.ctx.typeCardEdit(); };

test('карандаш открывает поле с текстом, Ctrl+Enter сохраняет и снимает галочку', () => {
  const t = page();
  t.mark();
  t.act('edit');
  assert.deepStrictEqual([t.ctx.answersMedit.value, t.ctx.answersMedit.hidden], ['Hello', false]);
  type(t, 'Bye');
  assert.strictEqual(t.press('Enter', 'Enter', { ctrlKey: true }), true);
  assert.strictEqual(t.ctx.answersCardEdit, null);
  assert.strictEqual(t.ctx.answersMedit.hidden, true);
  assert.deepStrictEqual([t.card().text, t.card().prev, t.card().checked], ['Bye', 'Hello', false]);
});

test('Enter в поле сохраняет, Shift+Enter — новая строка; ничего не отправляется', async () => {
  const t = page();
  t.mark();
  t.act('edit');
  const e = key('Enter', 'Enter', { shiftKey: true });
  t.ctx.answersKeydown(e);
  assert.strictEqual(e.prevented, false, 'перенос строки делает само поле');
  assert.ok(t.ctx.answersCardEdit);
  type(t, 'Bye');
  assert.strictEqual(t.press('Enter', 'Enter'), true);
  await flush();
  assert.strictEqual(t.ctx.answersCardEdit, null);
  assert.deepStrictEqual([t.card().text, t.card().checked], ['Bye', false]);
  assert.deepStrictEqual([t.sends().length, t.presses().length], [0, 0]);
});

test('Esc отменяет и галочку не трогает', () => {
  const t = page();
  t.mark();
  t.act('edit');
  type(t, 'другое');
  t.press('Escape', 'Escape');
  assert.deepStrictEqual([t.card().text, t.card().checked], ['Hello', true]);
});

// Разметка после отмены та же, `render` панель не переписывает: спрятанный под полем текст
// вернуть может только само закрытие.
test('закрытая правка возвращает текст карточки', () => {
  const ways = {
    'Esc без правки': t => t.press('Escape', 'Escape'),
    'Esc после правки': (t) => { type(t, 'другое'); t.press('Escape', 'Escape'); },
    'Enter без изменений': t => t.press('Enter', 'Enter'),
    'уход фокуса': t => t.ctx.cardBlurred(),
    'клик мимо': t => t.click('ans-title'),
  };
  for (const [name, close] of Object.entries(ways)) {
    const t = page();
    const slot = { clientWidth: 100, style: {}, getBoundingClientRect: () => ({ top: 0, left: 0 }) };
    t.ctx.answersBody.querySelector = () => slot;
    t.act('edit');
    t.ctx.placeCardEdit();
    assert.strictEqual(slot.style.visibility, 'hidden', name);
    close(t);
    assert.strictEqual(t.ctx.answersCardEdit, null, name);
    assert.deepStrictEqual([slot.style.visibility, slot.style.height], ['', ''], name);
  }
});

test('правка туда и обратно к тому же тексту галочку снимает; Esc — возвращает как было', () => {
  const t = page();
  t.mark();
  t.act('edit');
  type(t, 'Hello!');
  type(t, 'Hello');
  assert.strictEqual(t.card().checked, false, 'уже во время набора');
  t.press('Enter', 'Enter', { ctrlKey: true });
  assert.deepStrictEqual([t.card().text, t.card().checked], ['Hello', false]);
  t.mark();
  t.act('edit');
  type(t, 'Bye');
  t.press('Escape', 'Escape');
  assert.deepStrictEqual([t.card().text, t.card().checked], ['Hello', true]);
});

test('правка без изменений галочку не снимает', () => {
  const t = page();
  t.mark();
  t.act('edit');
  t.press('Enter', 'Enter', { ctrlKey: true });
  assert.strictEqual(t.card().checked, true);
});

test('двойной клик по тексту открывает поле, клик мимо — сохраняет', () => {
  const t = page();
  const card = node('ans-mcard', { block: '0' });
  const text = { closest: sel => (sel === '.ans-mtext' ? text : sel === '.ans-mcard' ? card : null) };
  t.ctx.cardDblClick({ target: text });
  assert.ok(t.ctx.answersCardEdit);
  type(t, 'Yo');
  t.click('ans-title');
  assert.strictEqual(t.ctx.answersCardEdit, null);
  assert.strictEqual(t.card().text, 'Yo');
});

test('уход фокуса сохраняет; уход окна из фокуса — пишет и поле не закрывает', () => {
  const t = page();
  t.act('edit');
  type(t, 'Yo');
  t.ctx.document.activeElement = t.ctx.answersMedit;
  t.ctx.cardBlurred();
  assert.ok(t.ctx.answersCardEdit, 'окно потеряло фокус — поле открыто');
  assert.strictEqual(t.ctx.disk.answersDrafts[0].messages[0].text, 'Yo');
  t.ctx.document.activeElement = null;
  t.ctx.cardBlurred();
  assert.strictEqual(t.ctx.answersCardEdit, null);
});

test('клик по Send при открытом поле с правкой отмеченной: поле сохраняется, ничего не уходит', async () => {
  const t = page();
  t.mark();
  t.act('edit');
  type(t, 'Yo');
  t.click('ans-send');
  await flush();
  assert.deepStrictEqual([t.sends().length, t.presses().length], [0, 0]);
  assert.match(t.ctx.answersState.hint, /mark the message again/);
  assert.deepStrictEqual([t.card().text, t.card().checked], ['Yo', false]);
});

test('уход с кадра правку сохраняет', async () => {
  const t = page();
  t.act('edit');
  type(t, 'Yo');
  await t.load();
  assert.strictEqual(t.ctx.answersCardEdit, null);
  assert.strictEqual(t.card().text, 'Yo');
});

test('правка переживает перезапуск, undo возвращает на шаг', () => {
  const t = page();
  t.act('edit');
  type(t, 'Yo');
  t.press('Enter', 'Enter', { ctrlKey: true });
  assert.ok(t.html().includes('data-act="undo"'));
  assert.strictEqual(t.ctx.disk.answersDrafts[0].messages[0].text, 'Yo');
  t.act('undo');
  assert.strictEqual(t.card().text, 'Hello');
  assert.strictEqual(t.ctx.answersCards.size, 0, 'вернулся к исходному — хранить нечего');
});

test('новое сообщение агента — чистая карточка, старая правка не переходит', async () => {
  const t = page();
  t.act('edit');
  type(t, 'Yo');
  await t.load(review(`Ещё раз:\n\n${block('Hello')}`, { version: 'r2' }));
  assert.deepStrictEqual([t.card().text, t.card().prev], ['Hello', undefined]);
});

// ── Alt+Q ───────────────────────────────────────────────────────────────────

test('Alt+Q в карточке зовёт переписывание и комментарием не становится', async () => {
  const slow = deferred();
  const t = page();
  t.ctx.rewrite = () => slow.promise;
  t.mark();
  selectIn(t, 'Hell');
  altQ(t);
  assert.strictEqual(t.ctx.answersBox.hidden, false);
  assert.match(t.ctx.answersBox.placeholder, /Rewrite/);
  assert.strictEqual(t.ctx.answersBox.value, '> Hell\n', 'поле открыто уже с цитатой');
  t.ctx.answersBox.value += 'короче';
  t.press('Enter', 'Enter');
  await flush();
  const call = t.calls.find(c => c.cmd === 'rewrite_message');
  assert.deepStrictEqual([call.id, call.source, call.body], [SID, 'agg', { text: 'Hello', ask: `${INTRO}\n\n> Hell\nкороче` }]);
  assert.ok(t.html().includes('rewriting…'));
  assert.deepStrictEqual([t.card().state, t.card().checked], ['rewriting', false]);
  t.act('edit');
  assert.strictEqual(t.ctx.answersCardEdit, null, 'заперта');
  slow.resolve({ ok: true, text: 'Hi' });
  await flush();
  assert.deepStrictEqual([t.card().state, t.card().text, t.card().prev, t.card().checked], ['idle', 'Hi', 'Hello', false]);
  assert.strictEqual(t.ctx.answersNotes.get(SID), undefined);
});

test('Alt+Q без выделенного куска правит весь текст; Esc в поле ничего не зовёт', async () => {
  const t = page();
  selectIn(t, '');
  altQ(t);
  t.ctx.answersBox.value = 'короче';
  t.press('Escape', 'Escape');
  await flush();
  assert.strictEqual(t.calls.length, 0);
  altQ(t);
  t.ctx.answersBox.value = 'короче';
  t.press('Enter', 'Enter');
  await flush();
  assert.deepStrictEqual(t.calls[0].body, { text: 'Hello', ask: 'короче' });
});

test('Alt+Q в поле правки кладёт выделенное в поле цитатой', async () => {
  const t = page();
  t.act('edit');
  Object.assign(t.ctx.answersMedit, { selectionStart: 0, selectionEnd: 4 });
  altQ(t);
  assert.strictEqual(t.ctx.answersCardEdit, null);
  assert.strictEqual(t.ctx.answersBox.value, '> Hell\n');
});

test('выделенные несколько строк — каждая своей цитатой', () => {
  const t = page();
  selectIn(t, 'Hel\n\nlo');
  altQ(t);
  assert.strictEqual(t.ctx.answersBox.value, '> Hel\n>\n> lo\n');
});

/** Поле указания открыто, набрано `typed`, выделено `quote` в карточке `n`; фокус поля выделение снимает. */
function again(t, typed, quote, n = 0) {
  t.ctx.answersBox.value = typed;
  selectIn(t, quote, n);
  const selected = t.ctx.window.getSelection;
  t.ctx.answersBox.focus = () => {
    t.ctx.window.getSelection = () => ({ anchorNode: null, focusNode: null, toString: () => '', removeAllRanges: () => {} });
  };
  t.ctx.window.getSelection = selected;
  altQ(t);
}

test('Alt+Q при открытом поле дописывает цитату в конец, набранное на месте', () => {
  const t = page();
  selectIn(t, 'He');
  altQ(t);
  const draft = t.ctx.answersDraft;
  again(t, '> He\nкороче', 'lo');
  assert.strictEqual(t.ctx.answersBox.value, '> He\nкороче\n> lo\n');
  assert.strictEqual(t.ctx.answersDraft, draft, 'поле не переоткрывается');
  again(t, '> He\n', 'lo');
  assert.strictEqual(t.ctx.answersBox.value, '> He\n> lo\n', 'пустой строки перед цитатой не добавляется');
  again(t, '', 'lo');
  assert.strictEqual(t.ctx.answersBox.value, '> lo\n');
});

test('Alt+Q при открытом поле без выделения в своей карточке текст не трогает', () => {
  const t = page(review(`${block('Hello')}\n\n${block('Second')}`));
  selectIn(t, '');
  altQ(t);
  again(t, 'короче', '');
  again(t, 'короче', 'Sec', 1);
  t.ctx.answersBox.value = 'короче';
  t.ctx.window.getSelection = () => ({ anchorNode: null, focusNode: null, toString: () => 'мимо', removeAllRanges: () => {} });
  altQ(t);
  assert.strictEqual(t.ctx.answersBox.value, 'короче');
  assert.strictEqual(t.ctx.answersDraft.rewrite.card.block, 0);
});

test('одни цитаты без указаний не отправляются: подсказка внизу, поле открыто', async () => {
  const t = page();
  selectIn(t, 'Hell');
  altQ(t);
  t.press('Enter', 'Enter');
  await flush();
  assert.strictEqual(t.calls.length, 0);
  assert.strictEqual(t.ctx.answersBox.hidden, false);
  assert.strictEqual(t.ctx.answersBox.value, '> Hell\n');
  assert.match(t.ctx.answersState.hint, /instruction/);
  t.ctx.answersBox.value += 'короче';
  t.press('Enter', 'Enter');
  await flush();
  assert.strictEqual(t.calls.filter(c => c.cmd === 'rewrite_message').length, 1);
  assert.strictEqual(t.ctx.answersState.hint, '');
});

test('набор убирает подсказку о пустом указании', () => {
  const t = page();
  selectIn(t, 'Hell');
  altQ(t);
  t.press('Enter', 'Enter');
  t.ctx.answersBox.value += 'к';
  t.ctx.typeNote();
  assert.strictEqual(t.ctx.answersState.hint, '');
});

test('поле указания растёт под цитаты и после закрытия возвращается', () => {
  const t = page();
  Object.assign(t.ctx.answersBox, { scrollHeight: 120, clientHeight: 60, offsetHeight: 62 });
  selectIn(t, 'Hell');
  altQ(t);
  assert.strictEqual(t.ctx.answersBox.style.height, '122px');
  Object.assign(t.ctx.answersBox, { scrollHeight: 140, clientHeight: 120, offsetHeight: 122 });
  t.ctx.typeNote();
  assert.strictEqual(t.ctx.answersBox.style.height, '142px', 'и от набора');
  Object.assign(t.ctx.answersBox, { scrollHeight: 2000, clientHeight: 140, offsetHeight: 142 });
  t.ctx.typeNote();
  assert.strictEqual(t.ctx.answersBox.style.height, '320px', 'не выше половины окна');
  t.press('Escape', 'Escape');
  assert.strictEqual(t.ctx.answersBox.style.height, '', 'комментариям поле прежнее');
});

test('двойной клик по слову своей карточки открывает правку, поле указания не сносит', () => {
  const t = page();
  selectIn(t, 'He');
  altQ(t);
  t.ctx.answersBox.value += 'короче';
  const card = node('ans-mcard', { block: '0' });
  const text = { closest: sel => (sel === '.ans-mtext' ? text : sel === '.ans-mcard' ? card : null) };
  t.ctx.cardDblClick({ target: text });
  assert.ok(t.ctx.answersCardEdit);
  assert.strictEqual(t.ctx.answersBox.value, '> He\nкороче');
});

test('из поля правки указание встаёт под уже перерисованную карточку', () => {
  const t = page();
  t.act('edit');
  const order = [];
  t.ctx.render = () => order.push('render');
  t.ctx.answersBody.querySelector = () => { order.push('anchor'); return node('ans-mcard'); };
  altQ(t);
  assert.deepStrictEqual(order.slice(-3), ['render', 'anchor', 'render']);
});

test('Alt+Q в поле указания символ не печатает и без выделения', () => {
  const t = page();
  selectIn(t, '');
  altQ(t);
  const e = key('KeyQ', 'œ', { altKey: true });
  t.ctx.answersKeydown(e);
  assert.strictEqual(e.prevented, true);
});

test('annotateKey = Ctrl+C: без цитаты копирование в поле указания цело, с цитатой клавиша наша', () => {
  const t = page();
  t.ctx.CONFIG.annotateKey = 'Ctrl+C';
  const press = () => {
    const e = key('KeyC', 'c', { ctrlKey: true });
    t.ctx.answersKeydown(e);
    return e.prevented;
  };
  selectIn(t, '');
  press();
  assert.ok(t.ctx.answersDraft.rewrite, 'поле указания открыто');
  assert.strictEqual(press(), false);
  selectIn(t, 'Hel');
  assert.strictEqual(press(), true);
  assert.match(t.ctx.answersBox.value, /> Hel/);
});

test('выросшее под цитату поле видно целиком', () => {
  const t = page();
  const seen = [];
  Object.assign(t.ctx.answersBox, { scrollHeight: 120, clientHeight: 60, offsetHeight: 62 });
  t.ctx.answersBox.scrollIntoView = () => seen.push(t.ctx.answersBox.style.height);
  selectIn(t, 'Hell');
  altQ(t);
  assert.strictEqual(seen.at(-1), '122px');
});

test('подсказка о пустом указании уходит вместе с полем', () => {
  for (const close of [t => t.press('Escape', 'Escape'), t => t.ctx.closeDraft(true)]) {
    const t = page();
    t.act('edit');
    type(t, 'Hello!');
    t.press('Enter', 'Enter');
    selectIn(t, 'Hell');
    altQ(t);
    t.press('Enter', 'Enter');
    assert.ok(t.ctx.answersState.hint);
    t.ctx.answersBody.querySelector = () => node('ans-mcard');
    close(t);
    assert.deepStrictEqual([t.ctx.answersDraft, t.ctx.answersState.hint], [null, '']);
  }
});

test('Esc в поле с одними цитатами закрывает его', () => {
  const t = page();
  selectIn(t, 'Hell');
  altQ(t);
  t.press('Enter', 'Enter');
  t.press('Escape', 'Escape');
  assert.deepStrictEqual([t.ctx.answersDraft, t.ctx.answersState.hint], [null, '']);
});

test('ошибка переписывания — прежний текст и причина', async () => {
  const t = page();
  t.ctx.rewrite = { ok: false, error: 'failed', why: 'update ccfzf' };
  selectIn(t);
  altQ(t);
  t.ctx.answersBox.value = 'x';
  t.press('Enter', 'Enter');
  await flush();
  assert.deepStrictEqual([t.card().state, t.card().text, t.card().why], ['idle', 'Hello', 'update ccfzf']);
});

test('поздний ответ переписывания после смены сообщения отброшен', async () => {
  const slow = deferred();
  const t = page();
  t.ctx.rewrite = () => slow.promise;
  selectIn(t);
  altQ(t);
  t.ctx.answersBox.value = 'x';
  t.press('Enter', 'Enter');
  await t.load(review(`Новое:\n\n${block('Hello')}`, { version: 'r2' }));
  slow.resolve({ ok: true, text: 'Hi' });
  await flush();
  assert.deepStrictEqual([t.card().text, t.card().state], ['Hello', 'idle']);
  await t.load(review());
  assert.deepStrictEqual([t.card().text, t.card().state], ['Hello', 'idle']);
});

test('ключ черновика сменился, пока писали указание: переписанное ложится на переехавшую карточку', async () => {
  const t = page();
  selectIn(t);
  altQ(t);
  const was = t.ctx.answersState.frame;
  const now = { ...was, version: 'r2', history: { id: 'h1', index: 1, total: 1 } };
  t.ctx.followDrafts(was, now);
  t.ctx.answersState = { ...t.ctx.answersState, frame: now };
  t.ctx.answersBox.value = 'короче';
  t.press('Enter', 'Enter');
  await flush();
  assert.deepStrictEqual([t.card().text, t.card().state], ['Hi', 'idle']);
});

test('пока писали указание, карточку откатили: переписывается то, что на ней сейчас', async () => {
  const t = page();
  t.act('edit');
  type(t, 'Bye');
  t.press('Enter', 'Enter', { ctrlKey: true });
  selectIn(t);
  altQ(t);
  t.act('undo');
  t.ctx.answersBox.value = 'короче';
  t.press('Enter', 'Enter');
  await flush();
  assert.deepStrictEqual(t.calls.filter(c => c.cmd === 'rewrite_message').map(c => c.body.text), ['Hello']);
  assert.strictEqual(t.card().text, 'Hi');
});

test('переписывание по устаревшему снимку отправленную карточку не отпирает', async () => {
  const t = page();
  const stale = { ...t.card(), original: 'Hello' };
  t.mark();
  t.enter();
  await flush();
  assert.strictEqual(t.card().state, 'sent');
  t.ctx.rewriteCard(SID, stale, 'короче');
  await flush();
  assert.deepStrictEqual([t.card().state, t.card().text], ['sent', 'Hello']);
  assert.strictEqual(t.calls.filter(c => c.cmd === 'rewrite_message').length, 0);
});

test('Alt+Q вне карточки — прежнее поведение', () => {
  const t = page(choices());
  t.ctx.window.getSelection = () => ({ anchorNode: null, focusNode: null, toString: () => '', removeAllRanges: () => {} });
  altQ(t);
  assert.strictEqual(t.ctx.answersDraft.q, 1, 'свой ответ на текущий вопрос');
});

// ── только чтение ───────────────────────────────────────────────────────────

const readOnly = (name, frame, over) => test(`${name}: без галочки и правки, копия на месте`, async () => {
  const t = page(frame, over);
  const out = t.html();
  assert.ok(out.includes('ans-mcard') && out.includes('ans-copy'), out);
  assert.ok(!out.includes('role="checkbox"') && !out.includes('data-act="edit"'), out);
  t.mark();
  t.act('edit');
  t.press('KeyM', 'm');
  assert.strictEqual(t.ctx.answersCardEdit, null);
  assert.strictEqual(t.ctx.answersCards.size, 0);
});

readOnly('телефон', review(), { phone: true });
readOnly('readOnly', review(undefined, { readOnly: true, reason: 'есть вопросы новее' }));
readOnly('closed', review(undefined, { closed: true }));
readOnly('resumable', review(undefined, { resumable: true }));
readOnly('история', review(undefined, { history: { index: 1, total: 2 } }));
readOnly('работающая сессия', { kind: 'none', id: SID, version: 'n', notesOk: true, last: { text: block('Hello'), at: 1 } });

test('без чата — no chat connected, правка работает', () => {
  const t = page();
  t.ctx.row.telegram = null;
  const out = t.html();
  assert.ok(out.includes('no chat connected') && out.includes('data-act="edit"'), out);
  t.mark();
  assert.strictEqual(t.card().checked, false);
});

test('местный источник и старый менеджер — причина вместо галочки', () => {
  const local = page();
  local.ctx.row.source = 'local';
  assert.ok(local.html().includes('needs a session on the ssh server'));
  const old = page(review(undefined, { notesOk: false }));
  assert.ok(old.html().includes('update windows11-manager'));
});

test('карточка стоит и в choices под вопросами; прочий блок кода остаётся блоком кода', () => {
  const t = page(choices(`${block('Hello')}\n\n\`\`\`\ncode\n\`\`\``));
  const out = t.html();
  assert.ok(out.includes('ans-mcard') && out.includes('<pre>'), out);
});
