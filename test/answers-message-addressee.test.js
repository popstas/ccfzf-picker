// Карточка с адресатом в метке блока (`message to=… reply=…`): один запрос
// `telegram resolve` на кадр, вид и отправка. Чистые функции — в
// picker-messages.test.js. Цена ошибки — сообщение не тому человеку.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { page, review, choices, node, deferred, flush, CHAT, SID } = require('./message-page-harness');
const UiState = require('../frontend-src/ui-state.js');

const tagged = (tag, text = 'Hello') => '```message' + (tag ? ` ${tag}` : '') + '\n' + text + '\n```';
const frameOf = (tags, over) => review(tags.map((tag, n) => tagged(tag, n ? `Hello ${n}` : 'Hello')).join('\n\n'), over);
const QUOTE = { id: 12, author: 'Марина', date: '2026-12-23T14:05:00', text: 'Можно срок?' };
const item = over => ({
  ok: true, chatId: 555, topic: null, title: 'Марина Иванова', username: 'marina', kind: 'user', members: null, reply: null, ...over,
});
const answer = (...items) => ({ ok: true, items });
const OTHER_SID = 'aaaaaaaa-0000-4000-8000-000000000001';

/** Нарисовать кадр, дождаться ответа и отдать разметку с ним. */
async function draw(t) {
  t.html();
  await flush();
  return t.html();
}

// ── запрос ──────────────────────────────────────────────────────────────────

test('один запрос на кадр со всеми карточками с параметрами; перерисовка и возврат второго не делают', async () => {
  const frame = frameOf(['', 'to=@marina reply=12', 'to=Марина', 'topic=3']);
  const t = page(frame);
  t.html();
  await draw(t);
  assert.deepStrictEqual(t.lookups().map(c => [c.source, c.id, c.body]), [['agg', SID, {
    v: 1, items: [{ to: '@marina', reply: 12, topic: null }, { to: null, reply: null, topic: 3 }],
  }]]);
  await t.load(frameOf(['to=@other'], { id: OTHER_SID, waiting: [{ id: OTHER_SID }] }));
  await draw(t);
  await t.load(frame);
  await draw(t);
  assert.strictEqual(t.lookups().length, 2);
});

test('без параметров запроса нет', async () => {
  const t = page();
  await draw(t);
  assert.strictEqual(t.lookups().length, 0);
});

test('поздний ответ прежнего кадра на новый не ложится', async () => {
  const slow = deferred();
  const t = page(frameOf(['to=@old']));
  t.ctx.resolve = () => slow.promise;
  t.html();
  t.ctx.resolve = answer(item({ title: 'New person' }));
  await t.load(review(tagged('to=@new', 'Other text'), { version: 'r2' }));
  await draw(t);
  slow.resolve(answer(item({ title: 'Old person' })));
  await flush();
  const html = t.html();
  assert.ok(html.includes('New person') && !html.includes('Old person'), html);
});

for (const [name, over, ctx, source] of [
  ['телефон', {}, { phone: true }],
  ['прошлый ответ', { history: { index: 1, total: 2 } }, {}],
  ['только чтение', { readOnly: true }, {}],
  ['местный источник', {}, {}, 'local'],
]) {
  test(`${name}: запроса нет, адресат и reply — как в метке`, async () => {
    const t = page(frameOf(['to=@marina reply=12'], over), ctx);
    if (source) t.ctx.row.source = source;
    const html = await draw(t);
    assert.strictEqual(t.lookups().length, 0);
    assert.ok(html.includes('@marina') && html.includes('reply to 12'), html);
  });
}

test('сбой запроса — причина и retry, сам не повторяет', async () => {
  for (const [reply, why] of [
    [{ ok: false, error: 'busy', why: 'session locked' }, 'busy: session locked'],
    [{ ok: false, error: 'failed', why: 'update ccfzf' }, 'update ccfzf'],
    [() => Promise.reject(new Error('no answer in 45 s')), 'no answer in 45 s'],
    [answer({ ok: false, error: 'not-found', why: 'no such login' }), 'not-found: no such login'],
  ]) {
    const t = page(frameOf(['to=@marina']));
    const working = t.ctx.resolve;
    t.ctx.resolve = reply;
    await draw(t);
    const html = await draw(t);
    assert.strictEqual(t.lookups().length, 1, why);
    assert.ok(html.includes(why) && html.includes('data-act="retry"'), html);
    assert.ok(!html.includes('data-act="mark"'), html);
    t.ctx.resolve = working;
    t.act('retry');
    await flush();
    assert.strictEqual(t.lookups().length, 2, why);
    assert.ok(t.html().includes('data-act="mark"'), t.html());
  }
});

test('кривая метка: причина bad block, галочки и retry нет', async () => {
  const t = page(frameOf(['to=Марина']));
  const html = await draw(t);
  assert.ok(html.includes('bad block: bad to &quot;Марина&quot;'), html);
  assert.ok(!html.includes('data-act="mark"') && !html.includes('data-act="retry"'), html);
  assert.strictEqual(t.lookups().length, 0);
});

// ── вид ─────────────────────────────────────────────────────────────────────

test('пока Telegram не ответил — looking up… без галочки, потом имя, @login и цитата', async () => {
  const slow = deferred();
  const t = page(frameOf(['to=@marina reply=12']));
  t.ctx.resolve = () => slow.promise;
  const before = t.html();
  assert.ok(before.includes('looking up…') && !before.includes('data-act="mark"'), before);
  assert.ok(before.includes('@marina') && before.includes('reply to 12'), before);
  t.mark();
  assert.strictEqual(t.card().checked, false);
  slow.resolve(answer(item({ reply: QUOTE })));
  await flush();
  const html = t.html();
  assert.ok(html.includes('<span class="ans-mname">Марина Иванова</span>'), html);
  assert.ok(html.includes('<span class="ans-mlogin">@marina</span>'), html);
  assert.ok(html.includes('<div class="ans-mreply-head">Марина, 23.12 14:05</div>'), html);
  assert.ok(html.includes('<div class="ans-mreply-text">Можно срок?</div>'), html);
  assert.ok(html.indexOf('ans-mreply') < html.indexOf('ans-mtext'), 'цитата над текстом');
  assert.ok(html.includes('data-act="mark"') && !html.includes('looking up'), html);
});

test('группа и канал подписаны: читать будет не один человек', async () => {
  for (const [over, label] of [
    [{ kind: 'group', members: 34, username: null }, 'group, 34 members'],
    [{ kind: 'group', members: null }, 'group'],
    [{ kind: 'channel', members: 5000 }, 'channel'],
  ]) {
    const t = page(frameOf(['to=555']));
    t.ctx.resolve = answer(item(over));
    const html = await draw(t);
    assert.ok(html.includes(`<span class="ans-mkind">${label}</span>`), html);
  }
});

test('имя, автор и цитата из Telegram экранированы', async () => {
  const t = page(frameOf(['to=@marina reply=12']));
  t.ctx.resolve = answer(item({
    title: '<img src=x>', username: '<u>', reply: { ...QUOTE, author: '<b>a</b>', text: '<script>1</script>' },
  }));
  const html = await draw(t);
  assert.ok(!/<img|<script|<b>|<u>/.test(html), html);
  assert.ok(html.includes('&lt;img src=x&gt;') && html.includes('&lt;script&gt;'), html);
});

test('вид: имя крупнее текста и обрезается, логин приглушён, цитата с полоской и до трёх строк', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');
  const rule = name => (css.match(new RegExp(`#answers \\.${name} \\{([^}]*)\\}`)) || [])[1] || '';
  for (const part of ['font-size: 1.15em', 'font-weight: 600', 'text-overflow: ellipsis']) assert.ok(rule('ans-mname').includes(part), part);
  assert.ok(rule('ans-mlogin').includes('color: var(--fg-dim)'), rule('ans-mlogin'));
  assert.ok(rule('ans-mreply').includes('border-left: 3px solid var(--fg-dimmer)'), rule('ans-mreply'));
  assert.ok(rule('ans-mreply-text').includes('-webkit-line-clamp: 3'), rule('ans-mreply-text'));
});

// ── отправка ────────────────────────────────────────────────────────────────

const two = () => choices(`${tagged('to=@one', 'A')}\n\n${tagged('to=@two', 'B')}`);

test('две карточки разным людям, вторая отказана: первая sent, ответ агенту не ушёл', async () => {
  const t = page(two());
  await draw(t);
  t.mark(0);
  t.mark(1);
  t.ctx.telegram = call => (call.body.to === '@two'
    ? { ok: false, error: 'denied', why: 'no rights' } : { ok: true, messageId: 1, title: '@one' });
  t.press('KeyA', 'a');
  t.enter();
  await flush();
  assert.deepStrictEqual(t.sends().map(c => [c.body.v, c.body.to, c.body.chatId, c.body.text]), [[2, '@one', 555, 'A'], [2, '@two', 556, 'B']]);
  assert.strictEqual(t.presses().length, 0);
  assert.deepStrictEqual([t.card(0).state, t.card(1).state, t.card(1).why], ['sent', 'idle', 'denied: no rights']);
  assert.ok(t.html().includes('<span class="ans-mname">Person 0</span>'), 'у отправленной — имя, которое видели');
});

test('ответ агенту несёт строку с именем, логином и reply', async () => {
  const t = page(choices(tagged('to=@marina reply=12')));
  await draw(t);
  t.mark();
  t.press('KeyA', 'a');
  t.enter();
  await flush();
  assert.strictEqual(t.presses()[0].body.notes, '[sent to Telegram: Person 0 @marina, id 1, reply to 12] as drafted');
});

test('m — только при одной карточке', async () => {
  const many = page(two());
  await draw(many);
  many.press('KeyM', 'm');
  assert.deepStrictEqual([many.card(0).checked, many.card(1).checked], [false, false]);
  const one = page(frameOf(['to=@marina']));
  await draw(one);
  one.press('KeyM', 'm');
  assert.strictEqual(one.card().checked, true);
});

test('повторный запрос дал другой id — галочка снята с причиной (ревью 5)', async () => {
  const t = page(frameOf(['to=@marina', 'to=@gone']));
  t.ctx.resolve = answer(item(), { ok: false, error: 'not-found', why: 'w' });
  await draw(t);
  t.mark(0);
  t.ctx.resolve = answer(item({ chatId: 777 }), item());
  t.act('retry', 1);
  await flush();
  assert.deepStrictEqual([t.card(0).checked, t.card(0).why], [false, 'the addressee changed: mark it again']);
});

test('без to: подписку переподключили — причина, новый запрос и отказ по Enter', async () => {
  const t = page(frameOf(['reply=12']));
  await draw(t);
  t.mark();
  assert.strictEqual(t.card().checked, true);
  t.ctx.row.telegram = { ...CHAT, title: 'Other', chatId: -200 };
  const html = await draw(t);
  assert.strictEqual(t.lookups().length, 2);
  assert.ok(html.includes('another chat'), html);
  t.enter();
  await flush();
  assert.deepStrictEqual([t.sends().length, t.presses().length], [0, 0]);
});

test('без to, подписка на весь форум: reply в топике 12 отмечается и уходит с topic=12', async () => {
  const t = page(frameOf(['reply=12']));
  t.ctx.resolve = answer(item({ chatId: CHAT.chatId, topic: 12, title: 'Team chat', username: null, kind: 'group', reply: QUOTE }));
  await draw(t);
  t.mark();
  t.enter();
  await flush();
  assert.deepStrictEqual(t.sends().map(c => [c.body.v, c.body.to, c.body.reply, c.body.topic]), [[2, null, 12, 12]]);
});

test('после перезапуска unknown с to проверяется check тем же адресатом', async () => {
  const frame = frameOf(['to=@marina']);
  const t = page(frame);
  await draw(t);
  t.mark();
  t.ctx.telegram = { ok: false, error: 'unknown', why: 'lost' };
  t.enter();
  await flush();
  const again = page(frame);
  again.ctx.restoreAnswersDrafts(UiState.normalizeUiState(t.ctx.disk, {}).answersDrafts);
  again.ctx.telegram = { ok: true, found: true, messageId: 9, title: '@marina' };
  again.act('check');
  await flush();
  assert.deepStrictEqual(again.sends().map(c => [c.check, c.body.v, c.body.to, c.body.chatId]), [[true, 2, '@marina', 555]]);
  assert.strictEqual(again.card().title, 'Person 0');
});

// ── правка и переписывание на карточке с адресатом ──────────────────────────

/** Выделение в карточке: `where` — класс узла, в котором оно стоит. */
function selectIn(t, quote, where = 'ans-mtext') {
  const card = { dataset: { block: '0' }, style: {}, getBoundingClientRect: () => ({ top: 0, bottom: 10, left: 0, width: 10 }) };
  card.closest = sel => (sel === '.ans-mcard' ? card : null);
  const text = { closest: sel => (sel === '.ans-mcard' ? card : sel === `.${where}` ? text : null) };
  t.ctx.window.getSelection = () => ({ anchorNode: text, focusNode: text, toString: () => quote, removeAllRanges: () => {} });
  t.ctx.answersBody.querySelector = () => card;
  return card;
}
const altQ = t => t.press('KeyQ', 'q', { altKey: true });
const type = (t, text) => { t.ctx.answersMedit.value = text; t.ctx.typeCardEdit(); };

test('Alt+Q, правка, Esc и Enter работают и на карточке с адресатом', async () => {
  const t = page(frameOf(['to=@marina reply=12']));
  await draw(t);
  t.act('edit');
  type(t, 'Bye');
  t.press('Escape', 'Escape');
  assert.strictEqual(t.card().text, 'Hello');
  t.act('edit');
  type(t, 'Bye');
  t.press('Enter', 'Enter');
  assert.deepStrictEqual([t.card().text, t.card().params.to], ['Bye', '@marina']);
  selectIn(t, 'By');
  altQ(t);
  assert.strictEqual(t.ctx.answersBox.value, '> By\n');
  // Двойной клик по тексту открывает правку, поле указания остаётся.
  const inCard = { dataset: { block: '0' } };
  t.ctx.cardDblClick({ target: { closest: sel => (sel === '.ans-mcard' ? inCard : {}) } });
  assert.ok(t.ctx.answersCardEdit && t.ctx.answersDraft);
  t.press('Escape', 'Escape');
  t.ctx.answersBox.value = '> By\nкороче';
  t.press('Enter', 'Enter');
  await flush();
  assert.strictEqual(t.card().text, 'Hi');
  assert.strictEqual(t.lookups().length, 1, 'правка адресата не меняет');
});

test('выделение в цитате исходного сообщения карточку не правит и в указание не идёт', async () => {
  const t = page(frameOf(['to=@marina reply=12']));
  await draw(t);
  selectIn(t, 'срок', 'ans-mreply');
  altQ(t);
  assert.strictEqual(t.ctx.answersBox.value, '');
  t.ctx.answersBox.value = 'короче';
  altQ(t);
  assert.deepStrictEqual([t.ctx.answersBox.value, t.card().text], ['короче', 'Hello']);
  t.ctx.cardDblClick({ target: node('ans-mreply') });
  assert.strictEqual(t.ctx.answersCardEdit, null);
});

test('ответ Telegram пришёл при открытом поле указания — поле переезжает под выросшую карточку', async () => {
  const slow = deferred();
  const t = page(frameOf(['to=@marina reply=12']));
  t.ctx.resolve = () => slow.promise;
  t.html();
  const card = selectIn(t, '');
  altQ(t);
  assert.strictEqual(t.ctx.answersBox.style.top, '14px');
  card.getBoundingClientRect = () => ({ top: 0, bottom: 90, left: 0, width: 10 });
  slow.resolve(answer(item({ reply: QUOTE })));
  await flush();
  assert.strictEqual(t.ctx.answersBox.style.top, '94px');
});

test('ответ на retry пришёл, когда смотрят другой кадр: галочка прежнего всё равно снята (ревью 5)', async () => {
  const frame = frameOf(['to=@marina', 'to=@gone']);
  const t = page(frame);
  t.ctx.resolve = answer(item(), { ok: false, error: 'not-found', why: 'w' });
  await draw(t);
  t.mark(0);
  const slow = deferred();
  t.ctx.resolve = () => slow.promise;
  t.act('retry', 1);
  await t.load(review(tagged('', 'Other'), { id: OTHER_SID, waiting: [{ id: OTHER_SID }] }));
  slow.resolve(answer(item({ chatId: 777 }), item()));
  await flush();
  await t.load(frame);
  assert.deepStrictEqual([t.card(0).checked, t.card(0).why], [false, 'the addressee changed: mark it again']);
});

test('тот же блок в новом ходе спрашивается заново: логин мог перейти другому', async () => {
  const turn = id => frameOf(['to=@marina'], { history: { id, index: 1, total: 1 } });
  const t = page(turn('h1'));
  await draw(t);
  t.ctx.resolve = answer(item({ title: 'Someone else' }));
  await t.load(turn('h2'));
  assert.ok((await draw(t)).includes('Someone else'));
  assert.strictEqual(t.lookups().length, 2);
});
