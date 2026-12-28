// Loaded twice: as a <script> in chat.html and as a module in the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ChatPage = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  /**
   * Окно переписки сессий: чистые функции страницы `chat.html`. Имена, задачи и
   * тексты писали агенты — в разметку они идут только экранированными.
   */
  const answersApi = typeof module === 'object' && module.exports
    ? require('./picker-answers')
    : globalThis.PickerAnswers;

  const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const two = n => String(n).padStart(2, '0');
  const day = at => { const d = new Date(at * 1000); return `${two(d.getDate())}.${two(d.getMonth() + 1)}`; };
  const clock = at => { const d = new Date(at * 1000); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
  /** В списке пар: сегодняшнее — временем, прежнее — датой. */
  const when = (at, now) => (new Date(at * 1000).toDateString() === new Date(now * 1000).toDateString() ? clock(at) : day(at));

  /** Цвет имени — от id: переименованная сессия цвета не меняет. */
  const colorOf = id => `c${[...String(id)].reduce((sum, ch) => (sum * 31 + ch.charCodeAt(0)) % 997, 0) % 6}`;

  const pairKey = pair => `${pair.a.id}|${pair.b.id}`;

  function pairsHtml(pairs, selected, now = Date.now() / 1000) {
    const name = s => `<span class="who ${colorOf(s.id)}">${esc(s.name)}</span>`;
    const task = text => (text ? `<div class="task" title="${esc(text)}">${esc(text)}</div>` : '');
    return pairs.map((p) => {
      const key = pairKey(p);
      const shared = p.a.task && p.a.task === p.b.task;
      return `<div class="pair${key === selected ? ' sel' : ''}" data-key="${esc(key)}">`
        + `<div class="line">${name(p.a)}<span class="at">${when(p.at, now)}</span></div>`
        + (shared ? '' : task(p.a.task))
        + `<div class="line">${name(p.b)}<span class="count">${Number(p.count)}</span></div>`
        + task(p.b.task)
        + `<div class="snippet">${esc(p.snippet)}</div></div>`;
    }).join('');
  }

  /**
   * Слова поиска в готовой разметке: только между тегами и сущностями, иначе
   * `<mark>` разрезал бы тег, адрес ссылки или `&amp;`. `е` и `ё` — одна буква.
   */
  function highlight(html, words) {
    const found = (words || []).filter(Boolean)
      .map(w => esc(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[её]/giu, '[её]'));
    if (!found.length) return html;
    const re = new RegExp(found.join('|'), 'giu');
    return html.split(/(<[^>]*>|&[a-z]+;|&#\d+;)/i)
      .map((part, i) => (i % 2 ? part : part.replace(re, '<mark>$&</mark>')))
      .join('');
  }

  /** Имя в переписке: живую сессию по клику поднимают, закрытая — просто текст. */
  function nameHtml(side) {
    const live = side.live ? ` live" data-session="${esc(side.id)}" title="focus ${esc(side.name)}` : '';
    return `<span class="who ${colorOf(side.id)}${live}">${esc(side.name)}</span>`;
  }

  function threadHtml(pair, messages, words) {
    let date = '';
    const letters = messages.map((m) => {
      const [side, from] = m.from === pair.b.id ? ['from-b', pair.b] : ['from-a', pair.a];
      const separator = day(m.at) === date ? '' : `<div class="day">${date = day(m.at)}</div>`;
      return `${separator}<div class="msg ${side}${m.hit ? ' hit' : ''}">`
        + `<div class="msg-top">${nameHtml(from)} <span class="at">${clock(m.at)}</span></div>`
        + `<div class="md">${highlight(answersApi.markdown(m.text), words)}</div></div>`;
    }).join('');
    return `<div class="thread-head">${nameHtml(pair.a)} ↔ ${nameHtml(pair.b)}</div>${letters}`;
  }

  /** Ключ пары на `dir` от выбранной; выбранной нет в списке — первая. */
  function nextPair(pairs, selected, dir) {
    if (!pairs.length) return null;
    const at = pairs.findIndex(p => pairKey(p) === selected);
    if (at < 0) return pairKey(pairs[0]);
    return pairKey(pairs[Math.min(pairs.length - 1, Math.max(0, at + dir))]);
  }

  /** Читают у конца — новое письмо прокручивает; выше — место не сбивается. */
  const stickToEnd = (scrollTop, clientHeight, scrollHeight) => scrollHeight - scrollTop - clientHeight < 24;

  /**
   * Что сказать вместо списка пар; пусто — говорить нечего, `null` — ответа ещё
   * нет. Прежний `ccfzf`
   * принимает `--messages` за имя проекта и выходит с кодом 2 — Rust называет это
   * `update ccfzf`.
   */
  function statusText(reply, { query, host }) {
    if (!reply) return 'Loading…';
    if (reply.error !== undefined) {
      return /update ccfzf|unknown option/i.test(reply.error)
        ? `Update ccfzf on ${host}: it has no --messages`
        : reply.error;
    }
    if (reply.data.pairs.length) return '';
    return query ? 'Nothing found' : 'No messages';
  }

  /** Письма лежат там, где работают сессии: на `sshHost`, без него — здесь. */
  const sourceOf = config => String(config?.sshHost || '').trim() || 'local';

  function requestOf({ related, query, selected, limit }) {
    return { related, query: query.trim(), limit, ...(selected && { pair: selected.split('|') }) };
  }

  /**
   * Опрос: следующий — через `every` после ответа, в полёте всегда один.
   * `refresh` — спросить сейчас (сменили пару, поиск, переключатель): ответ на
   * прежний вопрос уже в пути, он отбрасывается, и за ним идёт новый. `stop` —
   * окно погашено.
   */
  function feed(load, show, every, timers = globalThis) {
    let on = false;
    let running = false;
    let stale = false;
    let timer = null;
    async function run() {
      running = true;
      stale = false;
      let reply;
      try { reply = { data: await load() }; } catch (e) { reply = { error: String(e) }; }
      running = false;
      if (!on) return;
      if (stale) { run(); return; }
      // Таймер раньше показа: `show` вправе тут же позвать `refresh`.
      timer = timers.setTimeout(run, every);
      show(reply);
    }
    return {
      refresh() {
        on = true;
        timers.clearTimeout(timer);
        if (running) stale = true;
        else run();
      },
      stop() {
        on = false;
        timers.clearTimeout(timer);
      },
    };
  }

  return { when, pairKey, pairsHtml, threadHtml, nextPair, stickToEnd, statusText, sourceOf, requestOf, feed };
});
