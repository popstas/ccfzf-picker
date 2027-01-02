// Правка сообщения рукой и поле указания переписать открыты вместе (Стас,
// 02.01.2027). Нажатия — полной последовательностью: живая клавиатура шлёт
// отдельный keydown самого `Alt` раньше `Alt+Q`, и он не должен трогать фокус.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { page, review, block, node, key, deferred, flush } = require('./message-page-harness');

const nothing = () => ({ anchorNode: null, focusNode: null, toString: () => '', removeAllRanges: () => {} });

/**
 * Страница с фокусом, как в браузере: переход в поле снимает выделение
 * страницы, уход из поля правки шлёт ему `blur`.
 */
function live(frame = review()) {
  const t = page(frame);
  const { ctx } = t;
  const search = { name: 'search' };
  const to = (el, options) => {
    t.focused.push({ el, options });
    const was = ctx.document.activeElement;
    if (was === el) return;
    ctx.document.activeElement = el;
    ctx.window.getSelection = nothing;
    if (was === ctx.answersMedit) ctx.cardBlurred({ relatedTarget: el });
  };
  t.focused = [];
  ctx.answersBox.focus = options => to(ctx.answersBox, options);
  ctx.answersMedit.focus = options => to(ctx.answersMedit, options);
  ctx.answersReply.focus = options => to(ctx.answersReply, options);
  ctx.focusSearch = () => to(search);
  ctx.answersMedit.setSelectionRange = (from, end) => Object.assign(ctx.answersMedit, { selectionStart: from, selectionEnd: end });
  t.cards = [0, 1].map(n => {
    const el = { dataset: { block: String(n) }, style: {}, getBoundingClientRect: () => ({ top: 0, bottom: el.bottom, left: 0, width: 10 }), bottom: 10 };
    el.closest = sel => (sel === '.ans-mcard' ? el : null);
    return el;
  });
  ctx.answersBody.querySelector = sel => t.cards[Number(sel.match(/data-block="(\d)"/)?.[1] || 0)];
  /** Узел текста карточки `n`, на нём клик и выделение. */
  t.text = (n = 0) => {
    const el = { closest: sel => (sel === '.ans-mcard' ? t.cards[n] : sel === '.ans-mtext' ? el : null) };
    return el;
  };
  /** Мышью выделено `quote` в карточке `n`, начиная с `from`; фокус уходит из полей. */
  t.select = (quote, n = 0, from = 0) => {
    const was = ctx.document.activeElement;
    ctx.document.activeElement = null;
    if (was === ctx.answersMedit) ctx.cardBlurred({ relatedTarget: null });
    const text = t.text(n);
    ctx.window.getSelection = () => ({
      anchorNode: text, focusNode: text, anchorOffset: from, focusOffset: from + quote.length, toString: () => quote, removeAllRanges: () => {},
    });
  };
  t.dblclick = (quote, n = 0, from = 0) => {
    t.select(quote, n, from);
    ctx.cardDblClick({ target: t.text(n) });
  };
  /** `Alt+Q` двумя нажатиями, как с клавиатуры. */
  t.altQ = (letter = 'q') => {
    t.press('AltLeft', 'Alt', { altKey: true });
    t.press('KeyQ', letter, { altKey: true });
  };
  t.type = text => { ctx.answersMedit.value = text; ctx.typeCardEdit(); };
  /** Набор в поле указания. */
  t.ask = text => { ctx.answersBox.value = text; ctx.typeNote(); };
  t.focus = () => (ctx.document.activeElement === ctx.answersBox ? 'box' : ctx.document.activeElement === ctx.answersMedit ? 'edit' : 'other');
  t.rewrites = () => t.calls.filter(c => c.cmd === 'rewrite_message');
  return t;
}

const TWO = () => review(`${block('Hello world')}\n\n${block('Second one')}`);
const one = () => review(block('Hello world'));

/** Поле указания по карточке 0 открыто с цитатой `Hello` и набранным `short`. */
function opened(frame = one()) {
  const t = live(frame);
  t.select('Hello');
  t.altQ();
  t.ask('> Hello\nshort');
  return t;
}

// ── одиночный модификатор фокус не уводит ───────────────────────────────────

const MODIFIERS = [
  ['AltLeft', 'Alt', { altKey: true }], ['AltRight', 'AltGraph', {}], ['ControlLeft', 'Control', { ctrlKey: true }],
  ['ShiftLeft', 'Shift', { shiftKey: true }], ['MetaLeft', 'Meta', { metaKey: true }], ['CapsLock', 'CapsLock', {}],
];

for (const [name, open] of [
  ['поле указания', t => { t.select('Hello'); t.altQ(); }],
  ['поле комментария', t => t.ctx.openDraft({ key: 'k', quote: 'x', at: 0 }, t.cards[0])],
  ['поле правки', t => t.act('edit')],
  ['поле ответа', t => t.press('KeyR', 'r')],
]) {
  test(`${name}: одиночный модификатор фокус не уводит, выделение на месте`, () => {
    const t = live();
    open(t);
    // Выделено на странице, фокус не в поле. `select` увёл бы фокус и закрыл правку.
    t.ctx.document.activeElement = null;
    t.ctx.window.getSelection = () => ({ ...nothing(), toString: () => 'world' });
    const before = t.focused.length;
    for (const [code, k, mods] of MODIFIERS) t.press(code, k, mods);
    assert.strictEqual(t.focused.length, before);
    assert.strictEqual(String(t.ctx.window.getSelection()), 'world');
  });
}

test('второй Alt+Q настоящей последовательностью дописывает цитату — и в русской раскладке, и с Option', () => {
  for (const letter of ['q', 'й', 'œ']) {
    const t = opened();
    t.select('world');
    t.altQ(letter);
    assert.strictEqual(t.ctx.answersBox.value, '> Hello\nshort\n> world\n', letter);
    assert.strictEqual(t.focus(), 'box');
  }
});

test('Shift со стрелкой и Ctrl+C по выделенному — как раньше', () => {
  const t = opened();
  t.select('world');
  t.press('KeyC', 'c', { ctrlKey: true });
  assert.strictEqual(String(t.ctx.window.getSelection()), 'world', 'копирование не сбивается');
  t.press('ArrowLeft', 'ArrowLeft', { shiftKey: true });
  assert.strictEqual(t.focus(), 'box');
});

// ── правка и указание вместе ────────────────────────────────────────────────

test('карандаш открывает правку, набранное в поле указания остаётся и видно', () => {
  const t = opened();
  t.act('edit');
  assert.deepStrictEqual([t.ctx.answersMedit.hidden, t.ctx.answersBox.hidden, t.ctx.answersBox.value], [false, false, '> Hello\nshort']);
  assert.strictEqual(t.focus(), 'edit');
});

test('комментарий по вопросу правка по-прежнему закрывает и сохраняет', () => {
  const t = live();
  t.ctx.openDraft({ key: 'b5a54ce3-a022-4c9a-aa91-e306d75bdc76', quote: 'x', at: 0 }, t.cards[0]);
  t.ask('note');
  t.act('edit');
  assert.strictEqual(t.ctx.answersDraft, null);
});

test('двойной клик открывает правку с выделенным словом — с rewrite и без него', () => {
  for (const t of [live(one()), opened()]) {
    // Windows отдаёт двойным кликом слово с пробелом после него.
    t.dblclick('Hello ', 0, 0);
    assert.ok(t.ctx.answersCardEdit, 'правка открыта');
    assert.deepStrictEqual([t.ctx.answersMedit.selectionStart, t.ctx.answersMedit.selectionEnd], [0, 5]);
    assert.strictEqual(t.focus(), 'edit');
  }
});

test('двойной клик и Alt+Q: слово уходит цитатой в открытое указание', () => {
  const t = opened();
  t.dblclick('world', 0, 6);
  t.altQ();
  assert.strictEqual(t.ctx.answersCardEdit, null);
  assert.strictEqual(t.ctx.answersBox.value, '> Hello\nshort\n> world\n');
  assert.strictEqual(t.focus(), 'box');
});

test('Alt+Q в поле правки сохраняет правку и дописывает выделенное', () => {
  const t = opened();
  t.act('edit');
  t.type('Bye world');
  Object.assign(t.ctx.answersMedit, { selectionStart: 0, selectionEnd: 3 });
  t.altQ();
  assert.strictEqual(t.card().text, 'Bye world');
  assert.strictEqual(t.ctx.answersBox.value, '> Hello\nshort\n> Bye\n');
});

test('Alt+Q в поле правки без открытого указания открывает его', () => {
  const t = live(one());
  t.act('edit');
  t.type('Bye world');
  Object.assign(t.ctx.answersMedit, { selectionStart: 0, selectionEnd: 3 });
  t.altQ();
  assert.deepStrictEqual([t.card().text, t.ctx.answersBox.value], ['Bye world', '> Bye\n']);
});

test('Enter в правке сохраняет, Esc отменяет только правку — фокус возвращается в указание', () => {
  for (const [code, k, text] of [['Enter', 'Enter', 'Bye'], ['Escape', 'Escape', 'Hello world']]) {
    const t = opened();
    t.act('edit');
    t.type('Bye');
    t.press(code, k);
    assert.deepStrictEqual([t.card().text, t.ctx.answersCardEdit], [text, null], k);
    assert.deepStrictEqual([t.ctx.answersBox.hidden, t.ctx.answersBox.value], [false, '> Hello\nshort'], k);
    assert.strictEqual(t.focus(), 'box', k);
  }
});

test('клик из правки в поле указания сохраняет правку, а курсор остаётся там, куда кликнули', () => {
  const t = opened();
  t.act('edit');
  t.type('Bye');
  const down = { target: t.ctx.answersBox, detail: 1, prevented: false, preventDefault() { this.prevented = true; } };
  t.ctx.answersBox.closest = () => null;
  t.ctx.answersMouseDown(down);
  assert.strictEqual(down.prevented, false, 'клик в поле не гасится');
  const before = t.focused.length;
  // Браузер сам переводит фокус по клику: страница своим focus() курсор не трогает.
  t.ctx.document.activeElement = t.ctx.answersBox;
  t.ctx.cardBlurred({ relatedTarget: t.ctx.answersBox });
  assert.deepStrictEqual([t.card().text, t.ctx.answersCardEdit, t.focused.length], ['Bye', null, before]);
});

test('Enter в указании переписывает текущий текст, а не тот, что был при открытии', async () => {
  const t = opened();
  t.act('edit');
  t.type('Bye world');
  t.press('Enter', 'Enter');
  t.ask('> Hello\nshorter');
  t.press('Enter', 'Enter');
  await flush();
  assert.deepStrictEqual(t.rewrites().map(c => c.body.text), ['Bye world']);
  assert.ok(t.rewrites()[0].body.ask.includes('> Hello\nshorter'));
  assert.strictEqual(t.card().text, 'Hi');
});

test('Enter в указании при открытой правке сначала сохраняет её', async () => {
  const t = opened();
  t.act('edit');
  t.type('Bye world');
  t.ctx.finishDraft(true);
  await flush();
  assert.strictEqual(t.ctx.answersCardEdit, null);
  assert.deepStrictEqual(t.rewrites().map(c => c.body.text), ['Bye world']);
});

test('undo указание не закрывает; после переписывания возвращает текст с ручной правкой', async () => {
  const t = opened();
  t.act('edit');
  t.type('Bye world');
  t.press('Enter', 'Enter');
  t.act('undo');
  assert.deepStrictEqual([t.card().text, t.ctx.answersBox.value], ['Hello world', '> Hello\nshort']);
  t.act('edit');
  t.type('Mine');
  t.press('Enter', 'Enter');
  t.press('Enter', 'Enter');
  await flush();
  assert.strictEqual(t.card().text, 'Hi');
  t.act('undo');
  assert.strictEqual(t.card().text, 'Mine');
});

test('цитата могла устареть после правки — форку об этом сказано', async () => {
  const t = opened();
  t.press('Enter', 'Enter');
  await flush();
  assert.match(t.rewrites()[0].body.ask, /уже нет/);
});

// ── другая карточка ─────────────────────────────────────────────────────────

test('правка другой карточки набранное указание не трогает', () => {
  const t = opened(TWO());
  t.dblclick('Second', 1, 0);
  assert.strictEqual(t.ctx.answersCardEdit.card.block, 1);
  assert.deepStrictEqual([t.ctx.answersDraft.rewrite.card.block, t.ctx.answersBox.value], [0, '> Hello\nshort']);
  t.press('Enter', 'Enter');
  assert.strictEqual(t.focus(), 'box');
});

test('Alt+Q на другой карточке при набранном указании — подсказка, набранное на месте', () => {
  for (const from of ['страница', 'правка']) {
    const t = opened(TWO());
    if (from === 'правка') {
      t.dblclick('Second', 1, 0);
    } else t.select('Second', 1);
    t.altQ();
    assert.strictEqual(t.ctx.answersState.hint, 'finish the open rewrite first', from);
    assert.deepStrictEqual([t.ctx.answersDraft.rewrite.card.block, t.ctx.answersBox.value], [0, '> Hello\nshort'], from);
    assert.strictEqual(!!t.ctx.answersCardEdit, from === 'правка', from);
  }
});

test('в указании одни цитаты или пусто — Alt+Q на другой карточке переносит его туда', () => {
  for (const typed of ['> Hello\n', '']) {
    const t = opened(TWO());
    t.ask(typed);
    t.select('Second', 1);
    t.altQ();
    assert.deepStrictEqual([t.ctx.answersDraft.rewrite.card.block, t.ctx.answersBox.value], [1, '> Second\n'], typed);
  }
});

test('Alt+Q на занятой карточке не стирает собранные цитаты', () => {
  for (const state of ['rewriting', 'sent', 'unknown']) {
    const t = opened(TWO());
    t.ask('> Hello\n');
    const key = t.ctx.answersDraft.rewrite.key;
    t.ctx.setCard(key, { ...t.ctx.cardsNow()[1], state });
    t.select('Second', 1);
    t.altQ();
    assert.deepStrictEqual([t.ctx.answersDraft?.rewrite.card.block, t.ctx.answersBox.value], [0, '> Hello\n'], state);
  }
});

// ── место поля и клики ──────────────────────────────────────────────────────

test('карточка выросла от правки — поле указания переезжает под неё', () => {
  const t = opened();
  assert.strictEqual(t.ctx.answersBox.style.top, '14px');
  t.act('edit');
  t.cards[0].bottom = 90;
  t.ctx.placeRewriteBox();
  assert.strictEqual(t.ctx.answersBox.style.top, '94px');
  const page = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');
  const render = page.match(/\n {2}function renderAnswers\(\) \{[\s\S]*?\n {2}\}\n/)[0];
  assert.match(render, /placeRewriteBox\(\)/, 'после перерисовки');
  assert.match(page, /answersMedit\.addEventListener\('input', [^\n]*placeRewriteBox\(\)/, 'по набору в правке');
});

test('клик по тексту карточки при открытом указании не прокручивает: второй клик попал бы мимо', () => {
  const t = opened();
  t.select('', 0);
  t.ctx.answersClick({ detail: 1, target: t.text(0) });
  assert.strictEqual(t.focused.at(-1).options?.preventScroll, true);
});

test('уход с кадра закрывает и правку, и указание', () => {
  const t = opened();
  t.act('edit');
  t.type('Bye');
  t.ctx.closeDraft(true);
  assert.deepStrictEqual([t.ctx.answersDraft, t.ctx.answersCardEdit, t.card().text], [null, null, 'Bye']);
});

// ── место под поле: соседняя карточка не накрыта ─────────────────────────────

const ROOM = height => `#answers .ans-mcard[data-block="0"] { margin-bottom: ${height}px; }`;

test('под карточкой с открытым указанием освобождается место на высоту поля', () => {
  const t = live(TWO());
  t.ctx.answersBox.offsetHeight = 40;
  t.select('Hello');
  t.altQ();
  assert.strictEqual(t.ctx.answersRoom.textContent, ROOM(52));
  t.ctx.answersBox.offsetHeight = 100;
  t.ctx.placeRewriteBox();
  assert.strictEqual(t.ctx.answersRoom.textContent, ROOM(112));
  const source = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');
  assert.match(source, /new ResizeObserver\(\(\) => placeRewriteBox\(\)\)\.observe\(answersBox\)/,
    'высоту меняют набор, цитаты, уголок поля и ширина окна');
});

test('поле закрыли — отступ снят: Esc, отправка, уход с кадра', () => {
  for (const [how, close] of [
    ['Esc', t => t.press('Escape', 'Escape')],
    ['Enter', t => t.press('Enter', 'Enter')],
    ['уход с кадра', t => t.ctx.closeDraft(true)],
  ]) {
    const t = opened(TWO());
    assert.notStrictEqual(t.ctx.answersRoom.textContent, '', how);
    close(t);
    assert.strictEqual(t.ctx.answersRoom.textContent, '', how);
  }
});

test('комментарию и своему ответу место не освобождается', () => {
  const t = live();
  t.ctx.openDraft({ key: 'b5a54ce3-a022-4c9a-aa91-e306d75bdc76', quote: 'x', at: 0 }, t.cards[0]);
  t.ctx.placeRewriteBox();
  assert.strictEqual(t.ctx.answersRoom.textContent, '');
});
