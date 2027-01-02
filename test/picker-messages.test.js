// Карточка сообщения человеку (блок `message` в ответе агента): разбор, состояние
// и тело отправки. Здесь только чистые функции `picker-messages.js`; страница —
// в answers-message-page.test.js и answers-message-send.test.js.
const { test } = require('node:test');
const assert = require('node:assert');

const PickerAnswers = require('../frontend-src/picker-answers.js');
const M = require('../frontend-src/picker-messages.js');

const block = text => '```message\n' + text + '\n```';
const review = (text, over = {}) => ({ kind: 'review', id: 's1', version: 'r1', notesOk: true, text, ...over });
const choices = (message, over = {}) => ({
  kind: 'choices', id: 's1', version: 'v1', notesOk: true, message,
  questions: [{ n: 1, text: 'Один?', options: [{ letter: 'a', text: 'x' }] }], ...over,
});
const CHAT = { title: 'Team chat', chat: '@team', topic: null, chatId: -100500 };

/** Карточка первого блока кадра. */
const cardOf = (frame = review(block('Hello')), stored = []) => M.cardsOf(frame, stored)[0];

// ── разбор ──────────────────────────────────────────────────────────────────

test('закрытый блок message верхнего уровня — карточка, текст буквальный', () => {
  const text = 'Привет **всем** 👋\n\n__init__ [a](b) <i>x</i> &amp;\n  отступ';
  const found = M.messagesOf(review(`Черновик:\n\n${block(text)}\n\nОтправить?`));
  assert.deepStrictEqual(found.map(f => [f.block, f.original]), [[0, text]]);
});

test('незакрытый, в цитате, в пункте списка, другой метки и внутри другого блока — не карточка', () => {
  for (const text of [
    '```message\nобрезано',
    '> ```message\n> в цитате\n> ```',
    '- пункт\n  ```message\n  в пункте\n  ```',
    '```text\nне то\n```',
    '```\nбез метки\n```',
    '```messages\nне то\n```',
    '````md\n```message\nпример\n```\n````',
  ]) assert.deepStrictEqual(M.messagesOf(review(text)), [], text);
});

test('два блока — две карточки по порядку', () => {
  const found = M.messagesOf(review(`${block('Раз')}\n\n~~~message\nДва\n~~~`));
  assert.deepStrictEqual(found.map(f => [f.block, f.original]), [[0, 'Раз'], [1, 'Два']]);
});

test('текст берётся с того поля кадра, что рисуется: message у choices и dialog, last у none', () => {
  for (const frame of [
    choices(block('Hi')),
    { kind: 'dialog', id: 's1', message: block('Hi'), dialog: { options: [] } },
    { kind: 'none', id: 's1', last: { text: block('Hi'), at: 1 } },
  ]) assert.deepStrictEqual(M.messagesOf(frame).map(f => f.original), ['Hi'], frame.kind);
  assert.deepStrictEqual(M.messagesOf(null), []);
});

test('source — хеш исходного сообщения: choices и review одного хода совпадают, новое сообщение другое', () => {
  const body = `Черновик:\n\n${block('Hi')}`;
  const [a] = M.messagesOf(choices(body));
  const [b] = M.messagesOf(review(`${body}\n\n**1.** Отправить?\n- a) Да`));
  const [c] = M.messagesOf(review(`Ещё раз:\n\n${block('Hi')}`));
  assert.ok(a.source, 'source пуст');
  assert.strictEqual(a.source, b.source);
  assert.notStrictEqual(a.source, c.source);
});

test('source различает сообщения, которые отличаются строками вроде вариантов и отступами', () => {
  const source = text => M.messagesOf({ kind: 'review', id: 's1', text: '```message\n' + text + '\n```' })[0].source;
  assert.notStrictEqual(source('- a) one'), source('- a) two'));
  assert.notStrictEqual(source('**1.** one'), source('**1.** two'));
  assert.notStrictEqual(source('a\nb'), source('a\n\n  b'));
});

test('markdown отдаёт странице только карточки верхнего уровня, прочее рисует блоком кода', () => {
  const seen = [];
  const html = PickerAnswers.markdown(`${block('<b>')}\n\n\`\`\`js\n1\n\`\`\``, undefined, undefined, undefined, undefined, undefined,
    text => { seen.push(text); return '<div class="card"></div>'; });
  assert.deepStrictEqual(seen, ['<b>'], 'сырой текст: экранирует сама карточка');
  assert.ok(html.startsWith('<div class="card"></div>'), html);
  assert.ok(html.includes('<pre>'), html);
  assert.ok(PickerAnswers.markdown(block('x')).includes('<pre>'), 'без обработчика — обычный блок кода');
});

// ── карточка ────────────────────────────────────────────────────────────────

test('свежая карточка — из блока, не отмечена; сохранённая берётся по блоку и source', () => {
  const frame = review(`${block('Раз')}\n\n${block('Два')}`);
  const [first, second] = M.cardsOf(frame, []);
  assert.deepStrictEqual(
    { ...first, source: 'x' },
    { block: 0, source: 'x', session: 's1', text: 'Раз', checked: false, state: 'idle', attempt: 0 });
  const stored = [{ ...second, text: 'Правка' }, { ...first, source: 'другое', text: 'старое' }];
  assert.deepStrictEqual(M.cardsOf(frame, stored).map(c => c.text), ['Раз', 'Правка']);
});

test('любая правка снимает галочку; undo возвращает на один шаг', () => {
  const checked = M.mark(cardOf(), CHAT);
  assert.strictEqual(checked.checked, true);
  const edited = M.edit(checked, 'Bye', 'Hello');
  assert.deepStrictEqual([edited.text, edited.prev, edited.checked, edited.edited], ['Bye', 'Hello', false, true]);
  assert.strictEqual(M.edit(checked, 'Hello', 'Hello'), checked, 'без изменения — та же карточка');
  const back = M.undo(M.mark(edited, CHAT), 'Hello');
  assert.deepStrictEqual([back.text, back.prev, back.checked, back.edited], ['Hello', undefined, false, undefined]);
  assert.strictEqual(M.undo(back, 'Hello'), back);
});

test('отметка запоминает чат, который видел человек; повторная снимает', () => {
  const on = M.mark(cardOf(), { ...CHAT, topic: 7 });
  assert.deepStrictEqual([on.checked, on.chatId, on.topic, on.title], [true, -100500, 7, 'Team chat']);
  assert.strictEqual(M.mark(on, { ...CHAT, topic: 7 }).checked, false);
});

test('запертую карточку не отметить и не править', () => {
  for (const state of ['rewriting', 'sending', 'unknown', 'sent']) {
    const card = { ...cardOf(), state };
    assert.strictEqual(M.mark(card, CHAT), card, state);
    assert.strictEqual(M.edit(card, 'x', 'Hello'), card, state);
    assert.strictEqual(M.undo({ ...card, prev: 'y' }, 'Hello').text, 'Hello', state);
    assert.ok(M.canSend(card, CHAT), state);
  }
});

test('canSend называет причину', () => {
  const card = cardOf();
  assert.strictEqual(M.canSend(card, CHAT), '');
  assert.strictEqual(M.canSend(card, null), 'no chat connected');
  assert.match(M.canSend(card, { ...CHAT, chatId: null }), /chat id is unknown/);
  assert.strictEqual(M.canSend({ ...card, text: '  \n ' }, CHAT), 'empty message');
  assert.match(M.canSend({ ...card, text: 'x'.repeat(4097) }, CHAT), /too long \(4097 of 4096\)/);
  assert.strictEqual(M.canSend({ ...card, text: 'x'.repeat(4096) }, CHAT), '');
});

test('чат сменился после отметки — отказ chat-changed', () => {
  const card = M.mark(cardOf(), CHAT);
  for (const telegram of [{ ...CHAT, chatId: -200 }, { ...CHAT, topic: 3 }]) {
    assert.match(M.canSend(card, telegram), /another chat/);
  }
  assert.strictEqual(M.canSend(card, CHAT), '');
});

test('тело отправки — по контракту claude-wt, текст без изменений', () => {
  const text = '**a** __init__ [b](c) 👋\n\nxx';
  const card = M.starting(M.mark(cardOf(review(block(text))), CHAT), 1000);
  assert.deepStrictEqual([card.state, card.startedAt], ['sending', 1000]);
  assert.deepStrictEqual(M.sendBody(card, 's1 h1'), {
    v: 1, key: 's1 h1', block: 0, source: card.source, attempt: 0, chatId: -100500, topic: null, text,
  });
  assert.strictEqual(M.sendBody(card, 's1', true).startedAt, 1000, '--check требует startedAt');
});

// ── исход отправки ──────────────────────────────────────────────────────────

const sending = () => M.starting(M.mark(cardOf(), CHAT), 1000);

test('удача — sent с id и названием чата', () => {
  const sent = M.afterSend(sending(), { ok: true, messageId: 42, title: 'Team\nchat ', replayed: false }, 2000);
  assert.deepStrictEqual(
    [sent.state, sent.messageId, sent.title, sent.sentAt, sent.checked, sent.why], ['sent', 42, 'Team chat', 2000, false, undefined]);
});

test('точно не ушло — карточка свободна, галочка и причина на месте, попытка та же', () => {
  for (const error of ['usage', 'from-agent', 'not-connected', 'chat-changed', 'denied', 'busy', 'flood']) {
    const card = M.afterSend(sending(), { ok: false, error, why: 'why it failed' }, 2000);
    assert.deepStrictEqual([card.state, card.checked, card.attempt, card.why], ['idle', true, 0, `${error}: why it failed`], error);
  }
  const old = M.afterSend(sending(), { ok: false, error: 'failed', why: 'update ccfzf' }, 2000);
  assert.deepStrictEqual([old.state, old.why], ['idle', 'update ccfzf']);
});

test('всё прочее — unknown: таймаут, обрыв, мусор вместо ответа', () => {
  for (const reply of [
    { ok: false, error: 'unknown', why: 'timed out' },
    { ok: false, error: 'no-answer', why: 'code 255' },
    { ok: false, error: 'failed', why: 'boom' },
    { ok: false }, null, 'text',
  ]) {
    const card = M.afterSend(sending(), reply, 2000);
    assert.deepStrictEqual([card.state, card.checked], ['unknown', false], JSON.stringify(reply));
    assert.ok(card.why, JSON.stringify(reply));
  }
});

// ── check ───────────────────────────────────────────────────────────────────

const unknown = () => M.afterSend(sending(), { ok: false, error: 'unknown', why: 'timed out' }, 2000);

test('check нашёл — sent', () => {
  const card = M.afterCheck(unknown(), { ok: true, found: true, messageId: 7, title: 'Team chat' }, 100000);
  assert.deepStrictEqual([card.state, card.messageId], ['sent', 7]);
});

test('check нашёл после переподключения — остаётся имя чата, запомненное при отметке, а не id', () => {
  // Чат сессии уже другой: вместо названия команда отдаёт номер того, куда ушло.
  const card = M.afterCheck({ ...unknown(), title: 'Team chat' }, { ok: true, found: true, messageId: 7, title: '-100500' }, 100000);
  assert.strictEqual(card.title, 'Team chat');
  assert.strictEqual(M.sentLine(card), '[sent to Telegram: Team chat, id 7] as drafted');
});

test('found:false отпирает карточку следующей попыткой, галочка снята', () => {
  const card = M.afterCheck(unknown(), { ok: true, found: false }, 1000 + 60000);
  assert.deepStrictEqual([card.state, card.attempt, card.checked, card.why], ['idle', 1, false, 'not found in the chat']);
});

test('found:false раньше минуты от попытки не отпирает: отправка может ещё идти', () => {
  const card = M.afterCheck(unknown(), { ok: true, found: false }, 1000 + 59999);
  assert.deepStrictEqual([card.state, card.attempt], ['unknown', 0]);
  assert.match(card.why, /check again/);
});

test('любой ok:false и ответ без found — карточка остаётся unknown', () => {
  for (const reply of [
    { ok: false, error: 'unknown', why: 'read failed' }, { ok: false, error: 'denied', why: 'x' },
    { ok: false, error: 'failed', why: 'update ccfzf' }, { ok: true }, null,
  ]) {
    const card = M.afterCheck(unknown(), reply, 100000);
    assert.deepStrictEqual([card.state, card.attempt], ['unknown', 0], JSON.stringify(reply));
    assert.ok(card.why);
  }
});

// ── переписывание ───────────────────────────────────────────────────────────

test('пришёл переписанный текст — в карточке, с undo и без галочки; ошибка — прежний', () => {
  const busy = { ...M.mark(cardOf(), CHAT), state: 'rewriting', checked: false };
  const done = M.afterRewrite(busy, { ok: true, text: 'Hi' }, 'Hello');
  assert.deepStrictEqual([done.state, done.text, done.prev, done.checked], ['idle', 'Hi', 'Hello', false]);
  for (const reply of [{ ok: false, error: 'timeout', why: 'no answer' }, { ok: true, text: '' }, null]) {
    const card = M.afterRewrite(busy, reply, 'Hello');
    assert.deepStrictEqual([card.state, card.text, card.prev], ['idle', 'Hello', undefined], JSON.stringify(reply));
    assert.ok(card.why);
  }
});

// ── строка агенту ───────────────────────────────────────────────────────────

test('строка об отправке: as drafted или итоговый текст цитатой', () => {
  const card = { ...cardOf(), state: 'sent', messageId: 42, title: 'Team chat' };
  assert.strictEqual(M.sentLine(card), '[sent to Telegram: Team chat, id 42] as drafted');
  assert.strictEqual(
    M.sentLine({ ...card, edited: true, text: 'Раз\n\nДва\u0007' }),
    '[sent to Telegram: Team chat, id 42]\n> Раз\n>\n> Два');
});

test('название чата в строке об отправке не длиннее заложенного в предел', () => {
  const line = M.sentLine({ title: 'n'.repeat(500), messageId: 1 });
  assert.strictEqual(line, `[sent to Telegram: ${'n'.repeat(M.TITLE_MAX)}, id 1] as drafted`);
});

test('неотчитанные отправки — по сессии и по всем её сообщениям', () => {
  const sent = { ...cardOf(), state: 'sent', messageId: 1 };
  const cards = new Map([
    ['s1 a', [sent, { ...sent, block: 1, reported: true }]],
    ['s1', [{ ...sent, block: 2 }, { ...sent, block: 3, state: 'unknown' }]],
    ['s2', [{ ...sent, session: 's2' }]],
  ]);
  assert.deepStrictEqual(M.unreported(cards, 's1').map(([key, c]) => [key, c.block]), [['s1 a', 0], ['s1', 2]]);
});

// ── где живая и что на экране ───────────────────────────────────────────────

test('карточка живая только на последнем ответе choices и review', () => {
  assert.strictEqual(M.isLive(review('x')), true);
  assert.strictEqual(M.isLive(choices('x', { history: { index: 2, total: 2 } })), true);
  for (const frame of [
    review('x', { readOnly: true }), review('x', { closed: true }), review('x', { resumable: true }),
    review('x', { history: { index: 1, total: 2 } }), review('x', { loading: true }),
    { kind: 'none', id: 's1', notesOk: true }, { kind: 'dialog', id: 's1' }, null,
  ]) assert.strictEqual(M.isLive(frame), false, JSON.stringify(frame));
  assert.strictEqual(M.isLive(review('x'), true), false, 'телефон');
});

const html = (card, ctx = {}) => M.cardHtml(card, { live: true, telegram: CHAT, ...ctx });

test('живая карточка: получатель, экранированный текст, карандаш, галочка и копия', () => {
  const out = html({ ...cardOf(), text: '<img src=x onerror=1> & "q"' }, { single: true });
  assert.ok(out.includes('Message → Team chat (Telegram)'), out);
  assert.ok(out.includes('&lt;img src=x onerror=1&gt; &amp; &quot;q&quot;'), out);
  assert.ok(!out.includes('<img'), out);
  assert.match(out, /data-act="check-box"[^>]*aria-checked="false"|role="checkbox"[^>]*aria-checked="false"/);
  assert.ok(out.includes('Send with the answer'), out);
  assert.ok(out.includes('(m)'), out);
  assert.ok(out.includes('data-act="edit"'), out);
  assert.ok(out.includes('ans-copy'), out);
  assert.ok(!html(cardOf()).includes('(m)'), 'две карточки — клавиши m нет');
  assert.match(html(M.mark(cardOf(), CHAT)), /aria-checked="true"/);
});

test('карандаш карточки — та же иконка, что у вопроса', () => {
  const card = M.cardsOf({ kind: 'review', id: 's1', text: '```message\nhi\n```' })[0];
  const html = M.cardHtml(card, { live: true, telegram: { title: 'Team', chat: '@team', topic: null, chatId: -1 } });
  assert.match(PickerAnswers.OWN_ICON, /^<svg /);
  assert.ok(html.includes(`aria-label="Edit the message">${PickerAnswers.OWN_ICON}</button>`), html);
});

test('тема чата видна на карточке: до отправки — подключённая, после — та, куда ушло', () => {
  const card = M.cardsOf({ kind: 'review', id: 's1', text: '```message\nhi\n```' })[0];
  const telegram = { title: 'Team', chat: '@team', topic: 7, chatId: -1 };
  assert.ok(M.cardHtml(card, { live: true, telegram }).includes('Message → Team, topic 7 (Telegram)'));
  const sent = { ...card, state: 'sent', title: 'Team', topic: 3 };
  assert.ok(M.cardHtml(sent, { live: true, telegram }).includes('Message → Team, topic 3 (Telegram)'));
  assert.ok(M.cardHtml(card, { live: true, telegram: { ...telegram, topic: null } }).includes('Message → Team (Telegram)'));
});

test('без чата — no chat connected, правка и копия работают', () => {
  const out = html(cardOf(), { telegram: null });
  assert.ok(out.includes('no chat connected'), out);
  assert.ok(!out.includes('role="checkbox"'), out);
  assert.ok(out.includes('data-act="edit"') && out.includes('ans-copy'), out);
});

test('только чтение: без галочки и правки, копия на месте', () => {
  const out = html(cardOf(), { live: false });
  assert.ok(!out.includes('role="checkbox"') && !out.includes('data-act="edit"'), out);
  assert.ok(out.includes('ans-copy'), out);
});

test('состояния: sending, rewriting, sent, unknown', () => {
  const at = new Date(2027, 0, 1, 23, 10).getTime();
  assert.ok(html({ ...cardOf(), state: 'sending' }).includes('sending…'));
  assert.ok(html({ ...cardOf(), state: 'rewriting' }).includes('rewriting…'));
  const sent = html({ ...cardOf(), state: 'sent', sentAt: at, title: 'Old chat' });
  assert.ok(sent.includes('sent 23:10') && sent.includes('Message → Old chat (Telegram)'), sent);
  const lost = html({ ...cardOf(), state: 'unknown', why: 'timed out' }, { live: false });
  assert.ok(lost.includes('data-act="check"') && lost.includes('timed out'), 'check и на неживом кадре');
  assert.ok(!html({ ...cardOf(), state: 'unknown' }, { phone: true, live: false }).includes('data-act="check"'), 'с телефона команды нет');
  assert.ok(html({ ...cardOf(), state: 'unknown' }, { checking: true }).includes('checking…'));
  for (const state of ['sending', 'rewriting', 'sent', 'unknown']) {
    const out = html({ ...cardOf(), state });
    assert.ok(!out.includes('role="checkbox"') && !out.includes('data-act="edit"'), state);
  }
});

test('после правки и переписывания рядом undo; отмеченная при сменившемся чате не выглядит отмеченной', () => {
  assert.ok(html({ ...cardOf(), prev: 'x' }).includes('data-act="undo"'));
  assert.ok(!html(cardOf()).includes('data-act="undo"'));
  const out = html(M.mark(cardOf(), CHAT), { telegram: { ...CHAT, chatId: -2 } });
  assert.match(out, /aria-checked="false"/);
  assert.ok(out.includes('another chat'), out);
});

// ── адресат в метке блока ───────────────────────────────────────────────────

const tagged = (tag, text = 'Hello') => '```message' + (tag ? ` ${tag}` : '') + '\n' + text + '\n```';
const paramsOfBlock = tag => M.messagesOf(review(tagged(tag)))[0]?.params;

test('метка: message без параметров — прежняя карточка, to, reply и topic разбираются', () => {
  assert.deepStrictEqual(paramsOfBlock(''), {});
  assert.deepStrictEqual(paramsOfBlock('to=@login reply=12345 topic=12'), { to: '@login', reply: 12345, topic: 12 });
  for (const to of ['https://t.me/login', 't.me/login', '555', '-100500']) assert.deepStrictEqual(paramsOfBlock(`to=${to}`), { to }, to);
  assert.deepStrictEqual(M.paramsOf('message reply=7'), { reply: 7 });
  assert.strictEqual('params' in cardOf(review(tagged(''))), false, 'у карточки без параметров поля нет');
  assert.deepStrictEqual(cardOf(review(tagged('to=@login'))).params, { to: '@login' });
});

test('метка: messages и message-x — обычный блок кода', () => {
  for (const text of ['```messages to=@login\nx\n```', '```message-x\nx\n```']) {
    assert.deepStrictEqual(M.messagesOf(review(text)), [], text);
  }
});

test('метка: незнакомый ключ, повтор, кривое значение и имя вместо адреса — bad block', () => {
  for (const tag of [
    'cc=@login', 'to=@login to=@other', 'reply=abc', 'reply=0', 'reply=99999999999999999999', 'topic=-1', 'to=Марина',
    'to=Marina', 'to=+79990000000', 'to=https://t.me/+abc', 'to=https://t.me/c/1/2', 'to=https://t.me/login/12', 'to=', 'reply',
  ]) {
    const params = paramsOfBlock(tag);
    assert.match(params?.error || '', /^bad block: /, tag);
    assert.deepStrictEqual(Object.keys(params), ['error'], tag);
  }
});

test('метка: значения за пределом, который принимает lookup, — bad block: иначе отказ на весь список', () => {
  assert.deepStrictEqual(paramsOfBlock('to=-1234567890123456789 reply=2147483647'), { to: '-1234567890123456789', reply: 2147483647 });
  for (const tag of ['to=12345678901234567890', 'to=-12345678901234567890', 'reply=2147483648']) {
    assert.match(paramsOfBlock(tag).error || '', /^bad block: bad /, tag);
  }
});

test('source: у блока без параметров хеш прежний, другой to или reply — другой', () => {
  const source = tag => M.messagesOf(review(`Черновик:\n\n${tagged(tag)}\n\n**1.** Отправить? (ок)\n- a) Да`))[0].source;
  // Значение снято с master до появления параметров: отправленные карточки остаются `sent`.
  assert.strictEqual(source(''), '626a0ae70de522b9');
  assert.strictEqual(new Set(['', 'to=@login', 'to=@other', 'to=@login reply=1', 'to=@login reply=2'].map(source)).size, 5);
});

// ── адресат: targetOf, галочка, тело отправки ───────────────────────────────

const named = (tag, over = {}) => ({ ...cardOf(review(tagged(tag))), ...over });
const found = (over = {}) => ({
  ok: true, chatId: 555, topic: null, title: 'Марина Иванова', username: 'marina', kind: 'user', members: null, reply: null, ...over,
});
const QUOTE = { id: 12345, author: 'Марина', date: '2026-12-23T14:05:00+00:00', text: 'Можно срок?' };
const TOPIC_CHAT = { ...CHAT, topic: 5 };

test('targetOf: с to подписка не нужна, null — ещё ищем, отказ Telegram — ошибка', () => {
  const card = named('to=@login');
  assert.strictEqual(M.targetOf(card, {}), null);
  assert.deepStrictEqual(M.targetOf(card, { found: found() }), {
    chatId: 555, topic: null, title: 'Марина Иванова', username: 'marina', kind: 'user', members: null, reply: null,
  });
  assert.deepStrictEqual(M.targetOf(card, { found: { ok: false, error: 'not-found', why: 'no such login' } }),
    { error: 'not-found: no such login' });
  assert.deepStrictEqual(M.targetOf(card, { found: { ok: false, error: 'failed', why: 'update ccfzf' } }), { error: 'update ccfzf' });
  assert.deepStrictEqual(M.targetOf(named('cc=1'), { found: found(), telegram: CHAT }), { error: 'bad block: unknown parameter "cc"' });
  assert.match(M.targetOf(card, { found: found({ chatId: undefined }) }).error, /chat id/);
});

test('targetOf: reply без сообщения в ответе Telegram — отказ: цитаты перед галочкой не было бы', () => {
  const card = named('to=@login reply=12345');
  assert.match(M.targetOf(card, { found: found() }).error, /^reply-gone/);
  assert.deepStrictEqual(M.targetOf(card, { found: found({ reply: QUOTE }) }).reply, QUOTE);
});

test('галочка: пока адресата нет или ошибка — не ставится; запоминает то, что видели', () => {
  const card = named('to=@login reply=12345');
  assert.strictEqual(M.canSend(card, CHAT, null), 'looking up…');
  assert.strictEqual(M.mark(card, CHAT, null).checked, false);
  const gone = { ok: false, error: 'reply-gone', why: 'deleted' };
  assert.strictEqual(M.canSend(card, CHAT, gone), 'reply-gone: deleted');
  assert.strictEqual(M.mark(card, CHAT, gone).checked, false);
  assert.strictEqual(M.mark(named('to=Марина'), CHAT, found()).checked, false);
  const marked = M.mark(card, null, found({ reply: QUOTE }));
  assert.deepStrictEqual(
    [marked.checked, marked.chatId, marked.topic, marked.to, marked.reply, marked.title, marked.username],
    [true, 555, null, '@login', 12345, 'Марина Иванова', 'marina']);
  assert.strictEqual(M.canSend(marked, null, found({ reply: QUOTE })), '');
  assert.strictEqual(M.mark(marked, null, found({ reply: QUOTE })).checked, false);
});

test('галочка: Telegram ответил другим id или топиком — причина, а не отправка (ревью 5)', () => {
  const marked = M.mark(named('to=@login'), null, found());
  for (const other of [found({ chatId: 777 }), found({ topic: 3 })]) {
    assert.strictEqual(M.canSend(marked, null, other), 'the addressee changed: mark it again');
  }
});

test('подписка сменилась: карточка с to не меняется, без to — прежняя причина', () => {
  const OTHER = { ...CHAT, chatId: -200 };
  const withTo = M.mark(named('to=@login'), CHAT, found());
  assert.strictEqual(M.canSend(withTo, OTHER, found()), '');
  assert.strictEqual(M.canSend(withTo, null, found()), '');
  const here = found({ chatId: CHAT.chatId, reply: QUOTE });
  const noTo = M.mark(named('reply=12345'), CHAT, here);
  assert.strictEqual(noTo.checked, true);
  // Пока новый ответ не пришёл, причина уже видна: прежний к этой подписке не относится.
  for (const seen of [null, here]) {
    assert.match(M.canSend(noTo, OTHER, seen), /^the session is connected to another chat now/);
  }
  assert.strictEqual(M.canSend(named('reply=12345'), null, here), 'no chat connected');
  assert.match(M.canSend(named('reply=12345'), OTHER, here), /^the session is connected to another chat now/);
});

test('без to, подписка на весь форум: reply в топике 12 — не смена подписки, уходит topic=12', () => {
  const inTopic = found({ chatId: CHAT.chatId, topic: 12, reply: QUOTE });
  const marked = M.mark(named('reply=12345'), CHAT, inTopic);
  assert.deepStrictEqual([marked.checked, marked.topic], [true, 12]);
  assert.strictEqual(M.canSend(marked, CHAT, inTopic), '');
  assert.strictEqual(M.sendBody(marked, 'k').topic, 12);
});

test('без to, подписка на топик: чужой топик в ответе или смена топика — не галочка', () => {
  const wrong = found({ chatId: CHAT.chatId, topic: 12, reply: QUOTE });
  assert.strictEqual(M.canSend(named('reply=12345'), TOPIC_CHAT, wrong), 'the session is connected to topic 5, not topic 12');
  const mine = found({ chatId: CHAT.chatId, topic: 5, reply: QUOTE });
  const marked = M.mark(named('reply=12345'), TOPIC_CHAT, mine);
  assert.strictEqual(marked.checked, true);
  assert.strictEqual(M.canSend(marked, { ...CHAT, topic: 6 }, null), 'the session is connected to topic 6, not topic 5: mark it again');
});

test('sendBody: без параметров v:1, с любым параметром v:2 с to и reply', () => {
  const plain = M.mark(cardOf(), CHAT);
  assert.deepStrictEqual(Object.keys(M.sendBody(plain, 'k')), ['v', 'key', 'block', 'source', 'attempt', 'chatId', 'topic', 'text']);
  assert.strictEqual(M.sendBody(plain, 'k').v, 1);
  const marked = M.mark(named('to=@login reply=12345'), null, found({ reply: QUOTE }));
  const body = M.sendBody(marked, 'k');
  assert.deepStrictEqual([body.v, body.to, body.reply, body.chatId, body.topic], [2, '@login', 12345, 555, null]);
  const topicOnly = M.mark(named('topic=12'), CHAT, found({ chatId: CHAT.chatId, topic: 12 }));
  assert.deepStrictEqual([M.sendBody(topicOnly, 'k').v, M.sendBody(topicOnly, 'k').to, M.sendBody(topicOnly, 'k').reply], [2, null, null]);
});

// ── адресат: исход и строка агенту ──────────────────────────────────────────

const sentTo = (tag, seen = found({ reply: QUOTE }), over = {}) => ({
  ...M.starting(M.mark(named(tag), CHAT, seen), 1000), ...over,
});

test('reply-gone и lookup — точно не ушло: галочка на месте, причина видна', () => {
  for (const error of ['reply-gone', 'lookup']) {
    const after = M.afterSend(sentTo('to=@login reply=12345'), { ok: false, error, why: 'w' }, 2000);
    assert.deepStrictEqual([after.state, after.checked, after.why], ['idle', true, `${error}: w`]);
  }
});

test('ушло с адресатом: имя — то, что человек видел, а не из ответа отправки', () => {
  const card = sentTo('to=@login');
  for (const done of [
    M.afterSend(card, { ok: true, messageId: 555, title: '@login' }, 2000),
    M.afterCheck({ ...card, state: 'unknown' }, { ok: true, found: true, messageId: 555, title: '555' }, 90000),
  ]) assert.strictEqual(done.title, 'Марина Иванова');
});

test('строка агенту: имя, логин, id и reply; без параметров — прежняя', () => {
  const sent = (tag, seen) => M.afterSend(sentTo(tag, seen), { ok: true, messageId: 555, title: 'Team chat' }, 2000);
  assert.strictEqual(M.sentLine(sent('to=@login reply=12345')), '[sent to Telegram: Марина Иванова @marina, id 555, reply to 12345] as drafted');
  assert.strictEqual(M.sentLine(sent('to=555', found({ username: null }))), '[sent to Telegram: Марина Иванова, id 555] as drafted');
  assert.strictEqual(M.sentLine({ ...sent('to=@login'), edited: true, text: 'Привет' }),
    '[sent to Telegram: Марина Иванова @marina, id 555]\n> Привет');
  const plain = M.afterSend(M.starting(M.mark(cardOf(), CHAT), 1000), { ok: true, messageId: 7, title: 'Team chat' }, 2000);
  assert.strictEqual(M.sentLine(plain), '[sent to Telegram: Team chat, id 7] as drafted');
});

test('targetOf: Telegram вернул не то сообщение, что в метке, — отказ: ответ ушёл бы на другое', () => {
  const card = named('to=@login reply=12345');
  const other = found({ reply: { ...QUOTE, id: 7 } });
  assert.match(M.targetOf(card, { found: other }).error, /another message/);
  assert.strictEqual(M.mark(card, CHAT, other).checked, false);
});

test('у ушедшей цитата только из того чата, куда ушло: после переподключения чужую под прежним именем не показать', () => {
  const here = found({ chatId: CHAT.chatId, reply: QUOTE });
  const sent = M.afterSend(M.starting(M.mark(named('reply=12345'), CHAT, here), 1), { ok: true, messageId: 1 }, 2);
  const html = (telegram, seen) => M.cardHtml(sent, { live: true, telegram, found: seen });
  assert.ok(html(CHAT, here).includes('ans-mreply'));
  assert.ok(!html({ ...CHAT, chatId: -200 }, found({ chatId: -200, reply: QUOTE })).includes('ans-mreply'));
});

test('targetOf: топик из метки и топик в ответе Telegram разные — отказ', () => {
  const card = named('to=@login topic=12');
  for (const topic of [13, null]) {
    assert.match(M.targetOf(card, { found: found({ topic }) }).error, /topic/, String(topic));
    assert.strictEqual(M.mark(card, CHAT, found({ topic })).checked, false);
  }
  assert.strictEqual(M.mark(card, CHAT, found({ topic: 12 })).checked, true);
});
