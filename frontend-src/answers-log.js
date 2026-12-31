/**
 * Прошлые ответы из лога сессии (`ccfzf --answers <sessionId>`): порядок страниц
 * режима ответов и кадр ответа, которого у менеджера нет. Чистые функции:
 * список просит и хранит sessions.html.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AnswersLog = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  /**
   * Кадр последней страницы: `live`, а у самозакрытой — последний пункт: страницы
   * `live` у неё нет, и на `entry=live` менеджер отдаёт его же.
   */
  function isTail(frame) {
    // Без `entry` — тоже `live`: так приходит `none` без запомненных пунктов.
    return (frame?.entry || 'live') === 'live' || (frame.closed === true && !frame.history?.next);
  }

  /**
   * Последняя страница самозакрытой по списку лога — последний запомненный пункт.
   * Нужна, когда её кадра под рукой нет: `^R` на прошлой странице сбросил список.
   */
  function closedTail(items) {
    const item = items.findLast(i => i.stored);
    return item && { closed: true, entry: item.id };
  }

  /**
   * Страницы от старых к новым. `frame` — последний виденный кадр последней
   * страницы (`isTail`): она и идёт в конец, а пункт, который повторяет `live`,
   * отдельной страницей не идёт. Последний
   * ход лога (`last`) — страница, только когда в `live` ответа нет (`none`) и ход
   * не идёт.
   */
  function pagesOf(items, frame) {
    const tail = frame?.closed && isTail(frame) ? frame.entry || 'live' : 'live';
    const repeated = tail !== 'live' ? tail : frame?.entry === 'live' ? frame.history?.id : null;
    const bare = frame?.kind === 'none' && !['active', 'question'].includes(frame.state);
    const pages = (items || []).filter(i => (!i.last || bare) && (!repeated || i.id !== repeated))
      // Показанный под причиной кадра ответ второй страницей не нужен; запомненный остаётся — на него отвечают.
      .filter(i => i.stored || i.id !== frame?.last?.entry)
      .map(i => ({ entry: i.id, at: i.at, ...(i.text != null && { text: i.text }) }));
    return [...pages, { entry: tail }];
  }

  /** Кадр работающей сессии Claude Code: под причиной — её последнее сообщение из лога. */
  function wantsLast(frame) {
    return frame?.kind === 'none' && frame.state === 'active' && frame.notesOk === true && !!frame.id;
  }

  /** Последний пункт лога; у запомненного (`stored`) текста здесь нет. */
  function lastOf(items) {
    const item = items?.at(-1);
    return item ? { entry: item.id, at: item.at, text: item.text ?? null } : null;
  }

  /** Соседняя страница или null; незнакомый `entry` ведёт к концу списка. */
  function stepOf(pages, entry, older) {
    const at = pages.findIndex(p => p.entry === entry);
    if (at < 0) return (older ? pages.at(-2) : pages.at(-1)) || null;
    return pages[at + (older ? -1 : 1)] || null;
  }

  /** `history` кадра по страницам: `Ctrl+↑/↓` дальше идут по ним. */
  function withPages(frame, pages) {
    // Менеджер прежней версии не называет `entry` — это его `live`.
    const at = pages.findIndex(p => p.entry === (frame.entry || 'live'));
    if (at < 0) return frame;
    const history = { ...frame.history, index: at + 1, total: pages.length, prev: pages[at - 1]?.entry || null, next: pages[at + 1]?.entry || null };
    return { ...frame, history };
  }

  /** Кадр ответа из лога: только чтение, сессия и ждущие — от кадра `base`. */
  function logFrame(page, base, pages) {
    const { id, name, state, waiting, closed } = base;
    return withPages({
      kind: 'review', id, name, state, waiting, ...(closed && { closed }), text: page.text, notesOk: false, readOnly: true,
      reason: 'from the session log', entry: page.entry, version: page.entry, history: { at: page.at, kind: 'log' },
    }, pages);
  }

  return { isTail, closedTail, pagesOf, wantsLast, lastOf, stepOf, withPages, logFrame };
});
