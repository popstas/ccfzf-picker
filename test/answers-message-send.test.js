// Отправка сообщения людям из Answer: отмеченные карточки уходят по `claude-wt
// telegram send` раньше ответа агенту. Цена ошибки — сообщение не тому, не то
// или дважды, поэтому случаи из «На что смотреть в ревью» плана названы здесь
// по номерам.
const { test } = require('node:test');
const assert = require('node:assert');
const { page, review, choices, block, node, deferred, flush, plain, CHAT, SID } = require('./message-page-harness');

const LINE = '[sent to Telegram: Team chat, id 1] as drafted';

test('отмеченная карточка уходит раньше ответа, в notes — строка об отправке', async () => {
  const { press, mark, enter, calls, sends, presses, card } = page(choices());
  mark();
  press('KeyA', 'a');
  enter();
  await flush();
  assert.deepStrictEqual(calls.map(c => c.cmd).filter(c => c === 'telegram_send' || c === 'answers_press'), ['telegram_send', 'answers_press']);
  const [send] = sends();
  assert.deepStrictEqual([send.id, send.source, send.check], [SID, 'agg', false]);
  assert.deepStrictEqual(send.body, {
    v: 1, key: SID, block: 0, source: card().source, attempt: 0, chatId: -100500, topic: null, text: 'Hello',
  });
  assert.deepStrictEqual(presses()[0].body.picks, [{ n: 1, letter: 'a' }]);
  assert.strictEqual(presses()[0].body.notes, LINE);
  assert.deepStrictEqual([card().state, card().reported], ['sent', true]);
});

test('до вызова ssh попытка уже на диске: после убитого пикера это unknown, а не чистая карточка', async () => {
  const { mark, enter, sends } = page();
  mark();
  enter();
  await flush();
  const [stored] = sends()[0].disk.answersDrafts[0].messages;
  assert.deepStrictEqual([stored.state, stored.chatId, stored.text, stored.checked], ['unknown', -100500, 'Hello', false]);
  assert.ok(stored.startedAt > 0);
});

test('диск не записался — людям не шлём', async () => {
  const t = page();
  const invoke = t.ctx.invoke;
  t.ctx.invoke = (cmd, args) => (cmd === 'save_ui' ? Promise.reject(new Error('disk full')) : invoke(cmd, args));
  t.mark();
  t.enter();
  await flush();
  assert.deepStrictEqual([t.sends().length, t.presses().length], [0, 0]);
  assert.strictEqual(t.card().state, 'idle');
});

// ── 1. двойное нажатие ──────────────────────────────────────────────────────

test('два Enter подряд при медленном ssh — одна отправка', async () => {
  const slow = deferred();
  const { ctx, mark, enter, sends, presses } = page();
  ctx.telegram = () => slow.promise;
  mark();
  enter();
  enter();
  await flush();
  enter();
  mark();
  slow.resolve({ ok: true, messageId: 1, title: 'Team chat' });
  await flush();
  enter();
  await flush();
  assert.deepStrictEqual([sends().length, presses().length], [1, 1]);
});

test('два Enter в поле ответа с отмеченной карточкой — тоже одна отправка', async () => {
  const slow = deferred();
  const { ctx, mark, press, enter, sends, presses } = page();
  ctx.telegram = () => slow.promise;
  mark();
  press('KeyR', 'r');
  ctx.answersReply.value = 'и ещё';
  ctx.typeReply();
  enter();
  enter();
  await flush();
  slow.resolve({ ok: true, messageId: 1, title: 'Team chat' });
  await flush();
  assert.deepStrictEqual([sends().length, presses().length], [1, 1]);
  assert.strictEqual(presses()[0].body.notes, `и ещё\n\n${LINE}`);
});

// ── 2. чат переподключили ───────────────────────────────────────────────────

test('чат сменился после отметки — отказ, ни отправки, ни ответа; повторная отметка берёт новый', async () => {
  const { ctx, mark, enter, sends, presses, card, html } = page();
  mark();
  ctx.row.telegram = { ...CHAT, title: 'Other', chatId: -200 };
  assert.match(html(), /aria-checked="false"/);
  enter();
  await flush();
  assert.deepStrictEqual([sends().length, presses().length], [0, 0]);
  assert.deepStrictEqual([card().checked, card().state], [false, 'idle']);
  assert.match(card().why, /another chat/);
  mark();
  enter();
  await flush();
  assert.strictEqual(sends()[0].body.chatId, -200);
});

test('отказ chat-changed от команды — ответ не печатается, галочка и причина на месте', async () => {
  const { ctx, mark, enter, sends, presses, card } = page();
  ctx.telegram = { ok: false, error: 'chat-changed', why: 'the session is connected to another chat now' };
  mark();
  enter();
  await flush();
  assert.deepStrictEqual([sends().length, presses().length], [1, 0]);
  assert.deepStrictEqual([card().state, card().checked], ['idle', true]);
  assert.match(card().why, /^chat-changed/);
});

// ── 3. буквальный текст ─────────────────────────────────────────────────────

test('**, __init__, [a](b), эмодзи и пустые строки доходят без изменений', async () => {
  const text = '**жирный** __init__ [a](b) <tag> & "q" 👋\n\n\n  отступ';
  const { mark, enter, sends } = page(review(block(text)));
  mark();
  enter();
  await flush();
  assert.strictEqual(sends()[0].body.text, text);
});

// ── 4. пикер закрыли посреди отправки ───────────────────────────────────────

test('после запуска — unknown и check, а не чистая карточка; Enter и галочка её не шлют', async () => {
  const first = page();
  first.ctx.telegram = () => new Promise(() => {});
  first.mark();
  first.enter();
  await flush();

  const next = page(review());
  next.ctx.restoreAnswersDrafts(UiState.normalizeUiState(first.ctx.disk, {}).answersDrafts);
  await next.load();
  assert.strictEqual(next.card().state, 'unknown');
  const shown = next.html();
  assert.ok(shown.includes('data-act="check"'), shown);
  assert.ok(!shown.includes('role="checkbox"') && !shown.includes('data-act="edit"'), shown);
  next.mark();
  next.enter();
  next.press('KeyM', 'm');
  await flush();
  assert.deepStrictEqual([next.sends().length, next.presses().length], [0, 0]);
  next.ctx.telegram = { ok: true, found: true, messageId: 9, title: 'Team chat' };
  next.act('check');
  await flush();
  const [check] = next.sends();
  assert.deepStrictEqual([check.check, check.body.chatId, check.body.text], [true, -100500, 'Hello']);
  assert.ok(check.body.startedAt > 0);
  assert.strictEqual(next.card().state, 'sent');
});

const UiState = require('../frontend-src/ui-state.js');

// ── 5. вторая из двух не ушла ───────────────────────────────────────────────

test('вторая не ушла — первая sent и второй раз не уходит, ответ агенту не напечатан', async () => {
  const { ctx, mark, enter, sends, presses, card } = page(review(`${block('Раз')}\n\n${block('Два')}`));
  ctx.telegram = call => (call.body.block === 0 ? { ok: true, messageId: 1, title: 'Team chat' } : { ok: false, error: 'busy', why: 'session locked' });
  mark(0);
  mark(1);
  enter();
  await flush();
  assert.deepStrictEqual(sends().map(s => s.body.text), ['Раз', 'Два']);
  assert.strictEqual(presses().length, 0);
  assert.deepStrictEqual([card(0).state, card(1).state, card(1).checked], ['sent', 'idle', true]);
  assert.match(card(1).why, /busy/);

  ctx.telegram = { ok: true, messageId: 2, title: 'Team chat' };
  enter();
  await flush();
  assert.deepStrictEqual(sends().map(s => s.body.text), ['Раз', 'Два', 'Два']);
  assert.strictEqual(presses()[0].body.notes, `${LINE}\n\n[sent to Telegram: Team chat, id 2] as drafted`);
});

// ── сбои ────────────────────────────────────────────────────────────────────

for (const result of [{ result: 'refused', reason: 'поле ввода не пустое' }, { error: 'stale', frame: review() }]) {
  test(`сообщение ушло, а менеджер ответил ${result.result || result.error} — строка уходит со следующим ответом один раз`, async () => {
    const { ctx, mark, enter, sends, presses, html } = page();
    ctx.press = result;
    mark();
    enter();
    await flush();
    assert.strictEqual(presses().length, 1);
    assert.ok(html().includes('ans-send'), 'строку есть чем отправить');
    ctx.press = { result: 'sent', frame: review(undefined, { version: 'r2' }) };
    enter();
    await flush();
    assert.strictEqual(presses()[1].body.notes, LINE);
    enter();
    await flush();
    assert.strictEqual(sends().length, 1, 'второй раз сообщение не уходит');
    assert.strictEqual(presses().length, 2, 'и строка — тоже');
  });
}

test('строка об отправке переживает новое сообщение сессии и идёт с её следующим ответом', async () => {
  const { ctx, mark, enter, load, press, presses } = page();
  ctx.press = { result: 'refused', reason: 'x' };
  mark();
  enter();
  await flush();
  ctx.press = { result: 'sent', frame: { kind: 'none', id: SID, waiting: [] } };
  await load(choices('Новое', { version: 'v2', history: { id: 'h2', index: 1, total: 1 } }));
  press('KeyB', 'b');
  enter();
  await flush();
  assert.strictEqual(presses()[1].body.notes, LINE);
});

test('исход неизвестен (код 3, таймаут, обрыв) — карточка заперта, ответ не печатается', async () => {
  for (const telegram of [
    { ok: false, error: 'unknown', why: 'timed out' },
    () => Promise.reject(new Error('no answer in 60 s')),
    { ok: false, error: 'no-answer', why: 'code 255' },
  ]) {
    const { ctx, mark, enter, sends, presses, card, html, notices } = page();
    ctx.telegram = telegram;
    mark();
    enter();
    await flush();
    assert.deepStrictEqual([card().state, card().checked, presses().length], ['unknown', false, 0]);
    assert.ok(html().includes('data-act="check"'));
    // «not sent» здесь было бы неправдой: человек отправил бы то же руками второй раз.
    assert.strictEqual(ctx.answersState.hint, 'unknown whether the message was sent: see the card');
    mark();
    enter();
    await flush();
    assert.strictEqual(sends().length, 1);
  }
});

test('found:false отпирает карточку, новая отметка шлёт следующей попыткой', async () => {
  const { ctx, mark, act, enter, sends, card } = page();
  ctx.telegram = { ok: false, error: 'unknown', why: 'timed out' };
  mark();
  enter();
  await flush();
  // Минута от попытки прошла.
  ctx.answersCards.get(SID)[0].startedAt -= 61000;
  ctx.telegram = { ok: true, found: false };
  act('check');
  await flush();
  assert.deepStrictEqual([card().state, card().attempt, card().checked, card().why], ['idle', 1, false, 'not found in the chat']);
  ctx.telegram = { ok: true, messageId: 5, title: 'Team chat' };
  mark();
  enter();
  await flush();
  assert.strictEqual(sends().at(-1).body.attempt, 1);
});

test('found:false раньше минуты — карточка заперта, и после перезапуска тоже', async () => {
  const first = page();
  first.ctx.telegram = { ok: false, error: 'unknown', why: 'timed out' };
  first.mark();
  first.enter();
  await flush();
  const next = page(review());
  next.ctx.restoreAnswersDrafts(UiState.normalizeUiState(first.ctx.disk, {}).answersDrafts);
  await next.load();
  next.ctx.telegram = { ok: true, found: false };
  next.act('check');
  await flush();
  assert.deepStrictEqual([next.card().state, next.card().attempt], ['unknown', 0]);
});

test('минута считается до начала check: поздно пришедший found:false ранней проверки не отпирает', async () => {
  const slow = deferred();
  let now = 1_000_000;
  const t = page(review(), { Date: { now: () => now } });
  t.ctx.telegram = { ok: false, error: 'unknown', why: 'timed out' };
  t.mark();
  t.enter();
  await flush();
  now += 39_000;
  t.ctx.telegram = () => slow.promise;
  t.act('check');
  now += 30_000;
  slow.resolve({ ok: true, found: false });
  await flush();
  assert.deepStrictEqual([t.card().state, t.card().attempt], ['unknown', 0]);
});

test('отмеченную карточку без чата снять можно, и с новым чатом отметка не возвращается', async () => {
  const t = page();
  t.mark();
  t.ctx.row = { telegram: null };
  t.mark();
  assert.strictEqual(t.card().checked, false);
  // То же при вышедшем новом ответе: причина вместо отметки, клик снимает.
  t.ctx.row = { telegram: { ...CHAT, chatId: -2 } };
  t.mark();
  t.ctx.answersState = { ...t.ctx.answersState, frame: { ...t.ctx.answersState.frame, newer: true } };
  t.mark();
  assert.strictEqual(t.card().checked, false);
});

test('строка, появившаяся пока шло по ssh, в этот ответ не добавляется: предел считали без неё', async () => {
  const slow = deferred();
  const t = page();
  t.ctx.telegram = () => slow.promise;
  t.mark();
  t.enter();
  await flush();
  // Так ложится подтверждённый `check` карточки из прошлого сообщения.
  t.ctx.setCard(`${SID} old`, { block: 0, source: 'old', session: SID, text: 'Old', state: 'sent', checked: false, attempt: 0, messageId: 555, title: 'Team chat' });
  slow.resolve({ ok: true, messageId: 1, title: 'Team chat' });
  await flush();
  const { notes } = t.presses()[0].body;
  assert.ok(notes.includes('id 1]'), notes);
  assert.ok(!notes.includes('id 555'), notes);
  assert.strictEqual(t.ctx.answersCards.get(`${SID} old`)[0].reported, undefined, 'уедет со следующим ответом');
});

test('накопившиеся строки сверх предела едут по частям и ответ не запирают', async () => {
  const t = page();
  for (const id of [1, 2]) {
    t.ctx.setCard(`${SID} old${id}`, { block: 0, source: `old${id}`, session: SID, text: 'y'.repeat(4090), edited: true, state: 'sent', checked: false, attempt: 0, messageId: id, title: 'Team chat' });
  }
  t.ctx.recountCards();
  for (const n of [1, 2]) {
    t.enter();
    await flush();
    const { notes } = t.presses()[n - 1].body;
    assert.ok(notes.length <= 8000 && notes.includes(`id ${n}]`) && !notes.includes(`id ${3 - n}]`), `ответ ${n}: ${notes.slice(0, 80)}`);
  }
});

test('смена ключа черновика пишется одной записью: на диске карточка есть всегда', async () => {
  const t = page();
  t.ctx.telegram = { ok: false, error: 'unknown', why: 'x' };
  t.mark();
  t.enter();
  await flush();
  const written = [];
  const { invoke } = t.ctx;
  t.ctx.invoke = (cmd, args) => {
    if (cmd === 'save_ui') written.push(plain(args.ui.answersDrafts));
    return invoke(cmd, args);
  };
  const was = t.ctx.answersState.frame;
  t.ctx.followDrafts(was, { ...was, version: 'r2', history: { id: 'h1', index: 1, total: 1 } });
  assert.ok(written.length > 0);
  for (const drafts of written) assert.ok(drafts.some(d => d.messages?.[0].state === 'unknown'), JSON.stringify(drafts));
});

test('check не запускается вторым, пока идёт первый', async () => {
  const slow = deferred();
  const { ctx, mark, act, enter, sends, html } = page();
  ctx.telegram = { ok: false, error: 'unknown', why: 'x' };
  mark();
  enter();
  await flush();
  ctx.telegram = () => slow.promise;
  act('check');
  act('check');
  await flush();
  assert.ok(html().includes('checking…'));
  assert.strictEqual(sends().length, 2);
  slow.resolve({ ok: false, error: 'unknown', why: 'read failed' });
  await flush();
});

test('notes вместе со строками длиннее 8000 — отказ до отправки людям', async () => {
  const { ctx, mark, enter, sends, presses, card } = page(choices());
  ctx.answersNotes.set(SID, [{ quote: '', comment: 'x'.repeat(7900), at: 0 }]);
  mark();
  enter();
  await flush();
  assert.deepStrictEqual([sends().length, presses().length], [0, 0]);
  assert.match(ctx.answersState.hint, /too long \(\d+ of 8000\)/);
  assert.strictEqual(card().checked, true);
});

test('правленый текст уходит правленым и едет агенту цитатой', async () => {
  const { ctx, act, mark, enter, sends, presses, press } = page();
  act('edit');
  ctx.answersMedit.value = 'Bye\n\nnow';
  ctx.typeCardEdit();
  press('Enter', 'Enter', { ctrlKey: true });
  mark();
  enter();
  await flush();
  assert.strictEqual(sends()[0].body.text, 'Bye\n\nnow');
  assert.strictEqual(presses()[0].body.notes, '[sent to Telegram: Team chat, id 1]\n> Bye\n>\n> now');
});

// ── review и клавиша m ──────────────────────────────────────────────────────

test('review: отмечена карточка — видна Send, Enter шлёт picks: []', async () => {
  const { mark, enter, html, presses } = page();
  assert.ok(!html().includes('class="ans-send"'));
  mark();
  assert.ok(html().includes('class="ans-send"'));
  enter();
  await flush();
  assert.deepStrictEqual(presses()[0].body.picks, []);
});

test('review: кнопка Send шлёт так же, как Enter', async () => {
  const { mark, click, sends, presses } = page();
  mark();
  click('ans-send');
  await flush();
  assert.deepStrictEqual([sends().length, presses().length], [1, 1]);
});

test('review без отметки: Enter открывает поле, как раньше, и ничего не шлёт', async () => {
  const { ctx, enter, sends } = page();
  enter();
  await flush();
  assert.ok(ctx.answersState.reply);
  assert.strictEqual(sends().length, 0);
});

test('на кадре закрытой сессии строка об отправке сама не уходит: ни Enter, ни Send', async () => {
  for (const over of [{ resumable: true }, { closed: true }]) {
    const t = page();
    t.ctx.press = { result: 'refused', reason: 'x' };
    t.mark();
    t.enter();
    await flush();
    await t.load(review(undefined, { version: 'r2', ...over }));
    assert.ok(!t.html().includes('class="ans-send"'), JSON.stringify(over));
    t.enter();
    await flush();
    assert.strictEqual(t.presses().length, 1, 'Enter не поднимает сессию одной строкой');
  }
});

test('пока карточка читалась, вышел новый ответ: ни сообщение, ни ответ не уходят, отметить нельзя', async () => {
  const { ctx, mark, enter, sends, presses, card } = page(choices());
  mark();
  // Так помечает кадр тихое обновление: старое на экране, новое по `^R`.
  ctx.answersState = { ...ctx.answersState, frame: { ...ctx.answersState.frame, newer: true } };
  ctx.answersKeydown({ code: 'Digit1', key: '1', preventDefault: () => {} });
  enter();
  await flush();
  assert.deepStrictEqual([sends().length, presses().length], [0, 0]);
  assert.deepStrictEqual([card().checked, card().why], [false, 'a newer answer arrived: press ^R first']);
  mark();
  assert.strictEqual(card().checked, false);
});

test('переписывание и check переживают смену ключа черновика: ответ ложится на переехавшую карточку', async () => {
  const withHistory = frame => ({ ...frame, version: 'r2', history: { id: 'h1', index: 1, total: 1 } });
  const move = (ctx) => {
    const was = ctx.answersState.frame;
    const now = withHistory(was);
    ctx.followDrafts(was, now);
    ctx.answersState = { ...ctx.answersState, frame: now };
  };
  const slow = deferred();
  const rewriting = page();
  rewriting.ctx.rewrite = () => slow.promise;
  rewriting.ctx.rewriteCard(`${SID}`, { ...rewriting.card(), original: 'Hello' }, '', 'короче');
  move(rewriting.ctx);
  slow.resolve({ ok: true, text: 'Hi' });
  await flush();
  assert.deepStrictEqual([rewriting.card().state, rewriting.card().text], ['idle', 'Hi']);

  const found = deferred();
  const checking = page();
  checking.ctx.telegram = call => (call.check ? found.promise : { ok: false, error: 'unknown', why: 'timed out' });
  checking.mark();
  checking.enter();
  await flush();
  checking.act('check');
  move(checking.ctx);
  checking.act('check');
  found.resolve({ ok: true, found: true, messageId: 7, title: 'Team chat' });
  await flush();
  assert.deepStrictEqual([checking.card().state, checking.sends().filter(c => c.check).length], ['sent', 1]);
});

test('review с непоказанным черновиком ответа: Enter сперва открывает поле', async () => {
  const { ctx, mark, enter, sends, presses } = page();
  ctx.answersReplies.set(SID, 'черновик');
  await ctx.loadAnswers(SID);
  mark();
  enter();
  await flush();
  assert.deepStrictEqual(plain(ctx.answersState.reply), { text: 'черновик' });
  assert.strictEqual(sends().length, 0);
  enter();
  await flush();
  assert.strictEqual(presses()[0].body.notes, `черновик\n\n${LINE}`);
});

test('m отмечает и снимает единственную карточку; при двух — нет', () => {
  const one = page();
  one.press('KeyM', 'ь');
  assert.strictEqual(one.card().checked, true);
  one.press('KeyM', 'm');
  assert.strictEqual(one.card().checked, false);
  const two = page(review(`${block('a')}\n\n${block('b')}`));
  two.press('KeyM', 'm');
  assert.deepStrictEqual([two.card(0).checked, two.card(1).checked], [false, false]);
});

test('m при варианте m в текущем вопросе — выбор варианта, а не отметка', () => {
  const options = 'abcdefghijklm'.split('').map(letter => ({ letter, text: letter }));
  const t = page(choices(undefined, { questions: [{ n: 1, text: 'q', options }] }));
  t.press('KeyM', 'm');
  assert.strictEqual(t.card().checked, false);
  assert.strictEqual(t.ctx.answersState.picks[0].letter, 'm');
});

// ── без галочки не уходит и сама не отмечается ──────────────────────────────

test('Enter, кнопка Send и двойной клик по варианту неотмеченную карточку не шлют и не отмечают', async () => {
  const { press, enter, click, sends, presses, card } = page(choices());
  press('KeyA', 'a');
  enter();
  await flush();
  click('ans-opt', { q: '1', letter: 'a' });
  click('ans-opt', { q: '1', letter: 'a' }, 2);
  await flush();
  click('ans-send');
  await flush();
  assert.strictEqual(sends().length, 0);
  assert.ok(presses().length >= 1);
  assert.strictEqual(card().checked, false);
  assert.strictEqual(presses()[0].body.notes, undefined);
});

test('двойной клик по варианту — обычная отправка: отмеченная мышью карточка идёт с ответом', async () => {
  const { mark, click, sends, presses } = page(choices());
  mark();
  click('ans-opt', { q: '1', letter: 'a' });
  click('ans-opt', { q: '1', letter: 'a' }, 2);
  await flush();
  assert.deepStrictEqual([sends().length, presses().length], [1, 1]);
});

test('кнопки доски неотмеченную карточку не отмечают и не шлют', async () => {
  const { ctx, sends, presses, card } = page(choices());
  ctx.onDeck({ do: 'pick', arg: 'a', seq: 0 });
  ctx.onDeck({ do: 'pick', arg: 'a', seq: 0 });
  await flush();
  assert.strictEqual(presses().length, 1, 'сам ответ с доски уходит');
  assert.strictEqual(sends().length, 0);
  assert.strictEqual(card().checked, false);
});

test('с доски отмеченная карточка не уходит вовсе: ответ тоже, выбор остаётся', async () => {
  const { ctx, mark, sends, presses, card } = page(choices());
  mark();
  ctx.onDeck({ do: 'pick', arg: 'a', seq: 0 });
  ctx.onDeck({ do: 'pick', arg: 'a', seq: 0 });
  await flush();
  assert.deepStrictEqual([sends().length, presses().length], [0, 0]);
  assert.deepStrictEqual(plain(ctx.answersState.picks), [{ n: 1, letter: 'a' }]);
  assert.match(ctx.answersState.hint, /send it from the window/);
  assert.strictEqual(card().checked, true);
});

const PLAN = `${block('Hello')}\n\nПромпт после compact:\n\n\`\`\`\nпродолжай\n\`\`\``;

test('compact перед планом карточку не отмечает и не шлёт', async () => {
  const t = page(choices(PLAN, { compactOk: true }));
  t.ctx.CONFIG.autoCompact = { beforeRun: 1000 };
  t.ctx.row.agentContextTokens = 5000;
  const compacted = [];
  t.ctx.sendCompacted = body => compacted.push(body);
  t.press('KeyA', 'a');
  t.enter();
  await flush();
  assert.strictEqual(compacted.length, 1, 'без отметки compact работает как раньше');
  assert.deepStrictEqual([t.sends().length, t.card().checked], [0, false]);
});

test('compact перед планом при отмеченной карточке не срабатывает: обычная отправка со строкой', async () => {
  const t = page(choices(PLAN, { compactOk: true }));
  t.ctx.CONFIG.autoCompact = { beforeRun: 1000 };
  t.ctx.row.agentContextTokens = 5000;
  const compacted = [];
  t.ctx.sendCompacted = body => compacted.push(body);
  t.mark();
  t.press('KeyA', 'a');
  t.enter();
  await flush();
  assert.strictEqual(compacted.length, 0);
  assert.deepStrictEqual([t.sends().length, t.presses()[0].body.notes], [1, LINE]);
});

test('галочка не переживает перезапуск', async () => {
  const first = page();
  first.mark();
  first.ctx.keepDraft(SID);
  const next = page(review());
  next.ctx.restoreAnswersDrafts(UiState.normalizeUiState(first.ctx.disk, {}).answersDrafts);
  await next.load();
  assert.strictEqual(next.card().checked, false);
  next.enter();
  await flush();
  assert.strictEqual(next.sends().length, 0);
});

test('прошлое сообщение истории, dialog и телефон карточку не шлют', async () => {
  const old = page();
  old.mark();
  old.ctx.answersState = { ...old.ctx.answersState, frame: { ...review(), history: { index: 1, total: 2 } } };
  old.enter();
  await flush();
  assert.strictEqual(old.sends().length, 0);

  const phone = page(choices(), { phone: true });
  phone.mark();
  assert.strictEqual(phone.card().checked, false);
  phone.press('KeyA', 'a');
  phone.enter();
  await flush();
  assert.strictEqual(phone.sends().length, 0);
});
