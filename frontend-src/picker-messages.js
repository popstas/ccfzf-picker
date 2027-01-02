// Loaded twice: as a <script> in sessions.html and as a module in the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./picker-answers'));
  else root.PickerMessages = factory(root.PickerAnswers);
})(typeof self !== 'undefined' ? self : this, function (A) {
  /**
   * Карточка сообщения человеку: блок `message` в тексте агента, который
   * человек вычитывает в Answer и отпускает в чат Telegram, подключённый к
   * сессии (`claude-wt telegram send`). Здесь только чистые функции: разбор,
   * переходы состояния, тело отправки и разметка. Сеть и диск — у страницы.
   *
   * Цена ошибки — сообщение не тому, не то или дважды, поэтому всё неясное
   * запирает карточку (`unknown`), а отпирает только `found:false` от `check`.
   *
   * Карточка: `{block, source, session, text, params?, prev?, edited?, checked,
   * state, attempt, chatId?, topic?, title?, username?, to?, reply?, startedAt?,
   * messageId?, sentAt?, why?, reported?}`, `state` — idle | rewriting | sending
   * | unknown | sent. `params` — из метки блока; без них адресат — чат сессии.
   * `source` — хеш исходного сообщения агента: ключ черновика без истории равен
   * id сессии, и тот же текст в новом сообщении иначе считался бы отправленным.
   */

  /** Предел сообщения Telegram, длина JS-строки. */
  const TEXT_MAX = 4096;

  /** Название чата в строке агенту: под эту длину страница считает предел `notes` до отправки. */
  const TITLE_MAX = 120;

  /**
   * Раньше этого от начала попытки `found:false` карточку не отпирает: сама
   * отправка живёт до 40 с и переживает обрыв ssh, и вторая попытка ушла бы
   * вторым сообщением. Считается от `startedAt`, а он лежит на диске.
   */
  const CHECK_GUARD_MS = 60000;

  /** Отказы, при которых сообщение точно не ушло (контракт claude-wt). */
  const NOT_SENT = new Set(['usage', 'from-agent', 'not-connected', 'chat-changed', 'denied', 'busy', 'flood', 'reply-gone', 'lookup']);

  /** Поле кадра, из которого `render` рисует текст агента. */
  function textOf(frame) {
    const t = frame?.kind === 'review' ? frame.text : frame?.kind === 'none' ? frame.last?.text : frame?.message;
    return typeof t === 'string' ? t : '';
  }

  /** FNV-1a двумя затравками: нужен синхронный хеш, а не стойкость. */
  function hash(text) {
    return [0x811c9dc5, 0x01000193].map((seed) => {
      let h = seed;
      for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
      return (h >>> 0).toString(16).padStart(8, '0');
    }).join('');
  }

  /**
   * Адрес в `to=`: логин, ссылка на него или числовой id. Имя не принимается:
   * тёзки. Пределы — как у `messages lookup`: один кривой пункт он отвергает
   * вместе со всем списком, и погасли бы все карточки.
   */
  const ADDRESS = /^(@|(https:\/\/)?t\.me\/)[A-Za-z][A-Za-z0-9_]{2,31}$|^-?[1-9]\d{0,18}$/;
  const ID = /^[1-9]\d*$/;
  /** Id сообщения в Telegram — int32. */
  const REPLY_MAX = 2147483647;

  /**
   * Параметры метки блока `message to=… reply=… topic=…`: без них — `{}`. Всё
   * незнакомое и кривое — `{error}`: такую карточку отметить нельзя.
   */
  function paramsOf(tag) {
    const params = {};
    for (const word of String(tag).trim().split(/\s+/).slice(1)) {
      const [, name, value] = word.match(/^([^=]*)=?(.*)$/);
      if (!['to', 'reply', 'topic'].includes(name)) return { error: `bad block: unknown parameter "${name}"` };
      if (Object.hasOwn(params, name)) return { error: `bad block: "${name}" is repeated` };
      const max = name === 'reply' ? REPLY_MAX : Number.MAX_SAFE_INTEGER;
      if (name === 'to' ? !ADDRESS.test(value) : !(ID.test(value) && Number(value) <= max)) {
        return { error: `bad block: bad ${name} "${value}"` };
      }
      params[name] = name === 'to' ? value : Number(value);
    }
    return params;
  }

  // Последний разбор: кадр рисуется поблочно, и каждый блок спрашивает весь список.
  let parsed = { text: '', list: [] };

  /** Закрытые блоки `message` верхнего уровня: `[{block, source, original, params}]`. */
  function messagesOf(frame) {
    const text = textOf(frame);
    if (text === parsed.text) return parsed.list;
    const found = [];
    const params = [];
    // Тем же разбором, что рисует кадр: иначе номера блоков разошлись бы с экраном.
    A.markdown(text, undefined, undefined, undefined, undefined, undefined, (raw, tag) => {
      found.push(raw);
      params.push(paramsOf(tag));
      return '';
    });
    // Строки вопросов выкинуты ради `choices` и `review`, но внутри блока они — текст
    // сообщения: блоки идут в хеш ещё и буквально. Метка с адресатом в хеш входит строкой хода.
    const source = hash(JSON.stringify([A.bodyLines(text), found]));
    parsed = { text, list: found.map((original, block) => ({ block, source, original, params: params[block] })) };
    return parsed.list;
  }

  /** Карточки кадра: сохранённая по блоку и сообщению, иначе свежая из блока. */
  function cardsOf(frame, stored = []) {
    return messagesOf(frame).map(({ block, source, original, params }) => {
      const card = stored.find(c => c.block === block && c.source === source)
        || { block, source, session: frame.id, text: original, checked: false, state: 'idle', attempt: 0 };
      // Параметры — из метки, а не с диска: они часть `source`.
      return Object.keys(params).length ? { ...card, params } : card;
    });
  }

  /** Карточку нечем отличить от свежей — хранить нечего. */
  const pristine = c => c.state === 'idle' && !c.checked && c.prev === undefined && !c.edited && !c.attempt && !c.why;

  /**
   * Живая — только на последнем ответе сессии в `choices` и `review`. В истории,
   * на телефоне, у работающей и закрытой сессии — чтение и копия.
   */
  function isLive(frame, phone = false) {
    if (phone || !frame || (frame.kind !== 'choices' && frame.kind !== 'review')) return false;
    if (frame.readOnly || frame.closed || frame.resumable || frame.loading) return false;
    return !(frame.history && frame.history.index < frame.history.total);
  }

  const locked = card => card.state !== 'idle';

  const sameChat = (card, telegram) => card.chatId === telegram.chatId && (card.topic ?? null) === (telegram.topic ?? null);

  const MOVED = 'the session is connected to another chat now';
  const AGAIN = ': mark it again';

  /** Адресат назван меткой блока: уходит `v:2`, а имя — то, что человек видел. */
  const addressed = card => !!(card.params || card.to || card.reply);

  /** Адрес карточки без `to` — чат, подключённый к сессии. */
  const subscribed = card => !card.params?.to;

  /**
   * Почему `at` (`{chatId, topic}`) — не подключённый чат, или пусто. Топик
   * сверяется, только когда он есть у подписки: подписка на весь форум пускает
   * ответ в любой топик.
   */
  function movedWhy(at, telegram) {
    if (at.chatId !== telegram.chatId) return MOVED;
    return telegram.topic != null && (at.topic ?? null) !== telegram.topic
      ? `the session is connected to topic ${telegram.topic}, not topic ${at.topic}` : '';
  }

  /** Про эту карточку спрашивают Telegram: параметры есть и они не кривые. */
  const askable = card => !!card.params && !card.params.error;

  /** `items` для `claude-wt telegram resolve` — по карточкам с параметрами, по порядку. */
  const resolveItems = cards => cards.filter(askable)
    .map(({ params }) => ({ to: params.to ?? null, reply: params.reply ?? null, topic: params.topic ?? null }));

  /** Причина отказа `telegram resolve` — всего запроса или одного пункта. */
  function lookupWhy(reply) {
    const why = oneLine(reply.why);
    if (!reply.error || reply.error === 'failed') return why || 'lookup failed';
    return why ? `${reply.error}: ${why}` : reply.error;
  }

  /**
   * Кому уйдёт карточка: `{chatId, topic, title, …}`, `{error}` или null, пока
   * `telegram resolve` не ответил. `found` — его пункт этой карточки; без
   * параметров адресат — подписка, и Telegram не спрашивают.
   */
  function targetOf(card, { telegram, found } = {}) {
    const { params } = card;
    if (params?.error) return { error: params.error };
    if (subscribed(card) && !telegram) return { error: 'no chat connected' };
    if (!params) return { chatId: telegram.chatId, topic: telegram.topic ?? null, title: telegram.title };
    if (!found) return null;
    if (found.ok !== true) return { error: lookupWhy(found) };
    if (!Number.isSafeInteger(found.chatId)) return { error: 'the chat id is unknown: update ccfzf' };
    // Без цитаты человек не увидел бы, на что отвечает.
    if (params.reply !== undefined && !found.reply) return { error: 'reply-gone: the message to reply to is not found' };
    if (params.reply !== undefined && found.reply.id !== params.reply) return { error: 'Telegram returned another message, not the one to reply to' };
    if (params.topic !== undefined && found.topic !== params.topic) return { error: 'Telegram answered with another topic' };
    const target = {
      chatId: found.chatId, topic: found.topic ?? null, title: oneLine(found.title), username: oneLine(found.username),
      kind: found.kind, members: found.members ?? null, reply: found.reply ?? null,
    };
    const moved = subscribed(card) && movedWhy(target, telegram);
    return moved ? { error: moved } : target;
  }

  /** Пусто — отправить можно, иначе причина для человека. */
  function canSend(card, telegram, found) {
    if (locked(card)) return card.state === 'sent' ? 'already sent' : card.state === 'unknown' ? 'check it first' : `${card.state}…`;
    // Подписку переподключили: это видно сразу, не дожидаясь нового ответа Telegram.
    const moved = card.params && card.checked && subscribed(card) && telegram ? movedWhy(card, telegram) : '';
    if (moved) return `${moved}${AGAIN}`;
    const target = targetOf(card, { telegram, found });
    if (!target) return 'looking up…';
    if (target.error) return target.error;
    if (!Number.isSafeInteger(target.chatId)) return 'the chat id is unknown: reconnect the chat or update ccfzf';
    if (!card.text.trim()) return 'empty message';
    if (card.text.length > TEXT_MAX) return `too long (${card.text.length} of ${TEXT_MAX})`;
    if (card.checked && !sameChat(card, target)) return `${card.params?.to ? 'the addressee changed' : MOVED}${AGAIN}`;
    return '';
  }

  /**
   * Поставить или снять галочку. Чат запоминается тот, что человек видел:
   * переподключили после отметки — отправка его не подменит.
   */
  function mark(card, telegram, found) {
    if (locked(card)) return card;
    const off = () => ({ ...card, checked: false, why: undefined });
    if (card.checked && !canSend(card, telegram, found)) return off();
    // Отметить заново нечем (чат отключён) — отметка только снимается.
    if (canSend({ ...card, checked: false }, telegram, found)) return card.checked ? off() : card;
    const { chatId, topic, title, username } = targetOf(card, { telegram, found });
    return {
      ...card, checked: true, chatId, topic: topic ?? null, title, why: undefined,
      ...(card.params && { to: card.params.to, reply: card.params.reply, username: username || undefined }),
    };
  }

  /** Новый текст: галочка снимается, прежний остаётся для `undo`. */
  function edit(card, text, original) {
    if (locked(card) || text === card.text) return card;
    return { ...card, text, prev: card.text, edited: text !== original || undefined, checked: false, why: undefined };
  }

  function undo(card, original) {
    if (locked(card) || card.prev === undefined) return card;
    return { ...card, text: card.prev, prev: undefined, edited: card.prev !== original || undefined, checked: false, why: undefined };
  }

  /** Начало попытки: на диск это ложится до вызова ssh. */
  const starting = (card, now) => ({ ...card, state: 'sending', startedAt: now, why: undefined });

  /**
   * stdin `claude-wt telegram send`; `check` ищет то, что было в попытке. С
   * параметрами — `v:2`: старый ccfzf его отвергнет, а не отправит без ответа.
   */
  function sendBody(card, key, check = false) {
    return {
      v: addressed(card) ? 2 : 1, key, block: card.block, source: card.source, attempt: card.attempt,
      chatId: card.chatId, topic: card.topic ?? null, text: card.text,
      ...(addressed(card) && { to: card.to ?? null, reply: card.reply ?? null }),
      ...(check && { startedAt: card.startedAt }),
    };
  }

  const oneLine = s => String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, ' ').trim();

  const sentCard = (card, reply, now) => ({
    ...card, state: 'sent', checked: false, why: undefined, prev: undefined,
    messageId: Number.isSafeInteger(reply.messageId) ? reply.messageId : undefined,
    title: (addressed(card) && card.title) || oneLine(reply.title) || card.title, sentAt: now,
  });

  const whyOf = (reply, fallback) => oneLine(reply?.why || reply?.error) || fallback;

  /** Ответ команды отправки. Всё, что не «ушло» и не «точно не ушло», — `unknown`. */
  function afterSend(card, reply, now) {
    if (reply?.ok === true) return sentCard(card, reply, now);
    const old = reply?.error === 'failed' && reply.why === 'update ccfzf';
    if (reply?.ok === false && (old || NOT_SENT.has(reply.error))) {
      // Галочка на месте: причину прочли, поправили — и тот же Enter шлёт снова.
      return { ...card, state: 'idle', checked: true, why: old ? reply.why : `${reply.error}: ${whyOf(reply, 'refused')}` };
    }
    return { ...card, state: 'unknown', checked: false, why: whyOf(reply, 'no answer') };
  }

  /** Ответ `--check`. Отпирает только `found:false`, и не раньше `CHECK_GUARD_MS`. */
  function afterCheck(card, reply, now) {
    // Имя чата — то, что человек видел при отметке: после переподключения `--check` отдаёт номер.
    if (reply?.ok === true && reply.found === true) return sentCard(card, { ...reply, title: card.title || reply.title }, now);
    if (reply?.ok !== true || reply.found !== false) return { ...card, why: whyOf(reply, 'check failed') };
    if (!(now - card.startedAt >= CHECK_GUARD_MS)) {
      return { ...card, why: 'not found yet, it may still be on its way: check again in a minute' };
    }
    return { ...card, state: 'idle', checked: false, attempt: card.attempt + 1, why: 'not found in the chat' };
  }

  /** Ответ `session rewrite-message`: новый текст или прежний с причиной. */
  function afterRewrite(card, reply, original) {
    const idle = { ...card, state: 'idle' };
    const text = reply?.ok === true && typeof reply.text === 'string' ? reply.text : '';
    return text.trim() ? edit(idle, text, original) : { ...idle, why: whyOf(reply, 'rewrite failed') };
  }

  /** Цитата строками `> `: в строке агенту об ушедшем и в указании переписать. */
  const quoteLines = text => A.cleanText(text).split('\n').map(line => (line ? `> ${line}` : '>')).join('\n');

  const isQuote = line => line.startsWith('>');

  /** В указании одни цитаты: что с ними делать, человек ещё не написал. */
  const onlyQuotes = ask => !!ask && ask.split('\n').every(line => !line.trim() || isQuote(line));

  /** Вводная перед указанием с цитатами: промпт форка у ccfzf про `> ` не знает. */
  const QUOTE_INTRO = 'Строки с «> » — фрагменты сообщения: текст под фрагментом — указание к нему, '
    + 'текст до первого — ко всему сообщению. Сообщение после цитаты могли поправить руками: если такого '
    + 'фрагмента уже нет, указание относится к тому, что стоит на его месте. Чего указания не касаются, оставь дословно.';

  /** `ask` для `session rewrite-message` из набранного в поле. */
  const rewriteAsk = ask => (ask.split('\n').some(isQuote) ? `${QUOTE_INTRO}\n\n${ask}` : ask);

  /** Строка агенту об ушедшем сообщении; правленый текст — цитатой под ней. */
  function sentLine(card) {
    const login = card.username ? ` @${card.username}` : '';
    const id = card.messageId === undefined ? '' : `, id ${card.messageId}`;
    const reply = card.reply ? `, reply to ${card.reply}` : '';
    const head = `[sent to Telegram: ${oneLine(card.title).slice(0, TITLE_MAX) || 'chat'}${login}${id}${reply}]`;
    if (!card.edited) return `${head} as drafted`;
    return `${head}\n${quoteLines(card.text)}`;
  }

  /** Ушедшее, о чём агенту ещё не сказано: `[[ключ черновика, карточка]]`. */
  function unreported(cards, session) {
    return [...cards].flatMap(([key, list]) => list
      .filter(c => c.session === session && c.state === 'sent' && !c.reported)
      .map(c => [key, c]));
  }

  /** Кнопка карточки: страница разбирает клик по `.ans-mact`, `data-act` и `data-block`. */
  const button = (card, act, label, text) => `<button type="button" class="ans-mact" data-act="${act}" data-block="${card.block}" title="${label}" aria-label="${label}">${text}</button>`;

  /** `DD.MM HH:MM` даты сообщения из Telegram: строка ISO или секунды. */
  function when(date) {
    const at = new Date(typeof date === 'number' ? date * 1000 : date ?? NaN);
    if (Number.isNaN(at.getTime())) return '';
    const two = n => String(n).padStart(2, '0');
    return `${two(at.getDate())}.${two(at.getMonth() + 1)} ${A.clock(at.getTime() / 1000)}`;
  }

  const span = (cls, text) => (text ? ` <span class="${cls}">${A.esc(text)}</span>` : '');

  /**
   * Шапка карточки с параметрами: имя из Telegram, после отправки — то, что видели
   * при галочке. Пока имени нет (ищем, отказ, история, телефон) — как в метке.
   */
  function addresseeHtml(card, { telegram, found }) {
    const target = gone(card) ? card : targetOf(card, { telegram, found });
    if (target && !target.error && target.chatId !== undefined) {
      const kind = target.kind === 'channel' ? 'channel'
        : target.kind === 'group' ? `group${Number.isInteger(target.members) ? `, ${target.members} members` : ''}` : '';
      const meta = [kind, target.topic && `topic ${target.topic}`].filter(Boolean).join(', ');
      return `<span class="ans-mto ans-maddr">Message → <span class="ans-mname">${A.esc(target.title || target.username || String(target.chatId))}</span>`
        + `${span('ans-mlogin', target.username && `@${target.username}`)}${span('ans-mkind', meta)}</span>`;
    }
    const { to, topic, reply } = card.params;
    const tag = [to ?? telegram?.title, topic && `topic ${topic}`, reply && `reply to ${reply}`].filter(Boolean).join(', ');
    return `<span class="ans-mto">${tag ? `Message → ${A.esc(tag)} (Telegram)` : 'Message (Telegram)'}</span>`;
  }

  /** Попытка была: адресат карточки — тот, что сохранён при галочке, а не из нового ответа. */
  const gone = card => card.state === 'sending' || card.state === 'unknown' || card.state === 'sent';

  /** Цитата сообщения, на которое отвечаем, — как его отдал Telegram. */
  function replyHtml(card, { telegram, found }) {
    const target = card.params && targetOf(card, { telegram, found });
    const reply = target && !target.error && target.reply;
    // Подписку переподключили после отправки: тот же номер в другом чате — чужое сообщение.
    if (!reply || (gone(card) && !sameChat(card, target))) return '';
    const head = [oneLine(reply.author), when(reply.date)].filter(Boolean).join(', ');
    return `<div class="ans-mreply"><div class="ans-mreply-head">${A.esc(head)}</div>`
      + `<div class="ans-mreply-text">${A.esc(A.cleanText(reply.text || '') || '(no text)')}</div></div>`;
  }

  /** Низ карточки: галочка, причина, ход отправки. */
  function footHtml(card, { live, phone, telegram, found, refusal, single, checking }) {
    if (card.state === 'sending') return 'sending…';
    if (card.state === 'rewriting') return 'rewriting…';
    if (card.state === 'sent') return `sent${card.sentAt ? ` ${A.clock(card.sentAt / 1000)}` : ''}`;
    if (card.state === 'unknown') {
      const check = checking ? 'checking…' : phone ? '' : button(card, 'check', 'Look for it in the chat', 'check');
      return `unknown whether it was sent ${check}`;
    }
    if (!live) return '';
    const reason = refusal || canSend(card, telegram, found);
    // Отказ по ответу Telegram сам не повторяется: спросить заново просит человек.
    const retry = found && askable(card) && targetOf(card, { telegram, found })?.error
      ? ` ${button(card, 'retry', 'Ask Telegram again', 'retry')}` : '';
    // Отмеченная с причиной остаётся с галочкой на вид снятой: иначе причину нечем исправить.
    if (reason && !card.checked) return `${A.esc(reason)}${retry}`;
    const on = card.checked && !reason;
    return `<button type="button" class="ans-mact ans-mcheck" data-act="mark" data-block="${card.block}" role="checkbox" aria-checked="${on}">`
      + `<span class="ans-mbox">${on ? '✓' : ''}</span>Send with the answer</button>${single ? ' <span class="ans-mkey">(m)</span>' : ''}`
      + `${reason ? ` <span class="ans-merr">${A.esc(reason)}</span>` : ''}${retry}`;
  }

  /**
   * Разметка карточки. Текст буквальный: `**` и `[a](b)` видны и уходят как есть.
   * Кнопка копирования берёт следующий за ней узел (`copyCode`).
   */
  function cardHtml(card, ctx = {}) {
    const open = !!ctx.live && card.state === 'idle';
    // До отправки — подключённый чат, после — тот, куда ушло. Тема видна: группа одна, а адресат другой.
    const pending = card.state === 'idle' || card.state === 'rewriting';
    const chat = pending ? ctx.telegram : card;
    const to = chat?.title && (chat.topic ? `${chat.title}, topic ${chat.topic}` : chat.title);
    const acts = (open && card.prev !== undefined ? button(card, 'undo', 'Undo the last change', 'undo') : '')
      + (open ? button(card, 'edit', 'Edit the message', A.OWN_ICON) : '');
    const cls = `ans-mcard ${card.state}${card.checked ? ' checked' : ''}`;
    const head = askable(card) ? addresseeHtml(card, ctx)
      : `<span class="ans-mto">${to && !card.params ? `Message → ${A.esc(to)} (Telegram)` : 'Message (Telegram)'}</span>`;
    return `<div class="${cls}" data-block="${card.block}">`
      + `<div class="ans-mhead">${head}<span class="ans-macts">${acts}</span></div>`
      + `${replyHtml(card, ctx)}<div class="ans-mbody">${A.COPY_BUTTON}<div class="ans-mtext">${A.esc(card.text)}</div></div>`
      + `<div class="ans-mfoot">${footHtml(card, ctx)}</div>`
      + `${card.why ? `<div class="ans-merr">${A.esc(card.why)}</div>` : ''}</div>`;
  }

  return {
    TEXT_MAX, TITLE_MAX, CHECK_GUARD_MS, paramsOf, messagesOf, cardsOf, pristine, isLive, askable, resolveItems, targetOf, canSend, mark, edit, undo, starting, sendBody,
    afterSend, afterCheck, afterRewrite, quoteLines, onlyQuotes, rewriteAsk, sentLine, unreported, cardHtml,
  };
});
