/**
 * Группы живых по статусу — «чей ход» (`groupSessions: status`).
 */
// Loaded twice: as a <script> in sessions.html and as a module in the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.StatusGroups = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // Соседи берутся лениво, при вызове: в sessions.html они грузятся позже этого
  // файла.
  const need = (name, file) => (typeof module === 'object' && module.exports
    ? require(file) : globalThis[name]);
  const glyphApi = () => need('SessionGlyph', './session-glyph');

  /** Порядок по умолчанию; человек меняет его перетаскиванием (`order.statuses`). */
  const STATUS_GROUPS = [
    { id: 'you', label: 'Needs you' },
    { id: 'other', label: 'Waiting for someone' },
    { id: 'nobody', label: 'Later' },
    { id: 'done', label: 'Done' },
    { id: 'working', label: 'Working' },
    { id: 'idle', label: 'Idle' },
  ];
  const IDS = STATUS_GROUPS.map(g => g.id);

  /** Ход из статуса задачи → группа; `unclear`, незнакомый и пустой — `idle`. */
  const BY_TURN = { you: 'you', other: 'other', nobody: 'nobody', done: 'done', agent: 'working' };

  function statusGroupOf(session, bellMode = null) {
    const dot = glyphApi().dotState(session, bellMode);
    // Агент работает — всегда Working, что бы ни говорил прошлый ответ.
    if (dot === 'active' || dot === 'shell') return 'working';
    if (dot === 'question' || dot === 'review') return 'you';
    const turn = session.taskStatus?.turn;
    return Object.hasOwn(BY_TURN, turn) ? BY_TURN[turn] : 'idle';
  }

  /** Все шесть id: сохранённые — в своём порядке, недостающие — на местах по умолчанию. */
  function statusOrder(saved) {
    const named = [...new Set(Array.isArray(saved) ? saved : [])].filter(id => IDS.includes(id));
    return need('PickerSections', './picker-sections').mergeOrder(IDS, named);
  }

  /**
   * Группа всего дерева head — как у группировки по типу, дерево не рвётся.
   * Спросил ребёнок — всё дерево в Needs you, работает кто-то — в Working.
   * Непросмотренный итог ребёнка дерево не поднимает: он адресован head.
   */
  function treeGroup(root, rows, bellMode) {
    const own = statusGroupOf(root, bellMode);
    if (own === 'you' || rows.some(s => glyphApi().dotState(s, bellMode) === 'question')) return 'you';
    return rows.some(s => statusGroupOf(s, bellMode) === 'working') ? 'working' : own;
  }

  /** Секции `status:<id>` из живых, пустые не заводятся. Порядок строк сохраняется. */
  function statusGroups(open, saved, bellMode = null) {
    const roots = need('SessionTree', './session-tree').rootRowOf(open);
    const trees = new Map();
    for (const s of open) {
      const root = roots.get(s) || s;
      if (!trees.has(root)) trees.set(root, []);
      trees.get(root).push(s);
    }
    const groupOf = new Map();
    for (const [root, rows] of trees) groupOf.set(root, treeGroup(root, rows, bellMode));
    return statusOrder(saved).map(id => ({
      desktop: null, key: `status:${id}`, label: STATUS_GROUPS[IDS.indexOf(id)].label,
      sessions: open.filter(s => groupOf.get(roots.get(s) || s) === id),
      remote: false, host: '', typeBlock: true,
    })).filter(g => g.sessions.length);
  }

  /**
   * Вторая строка карточки: метка, её подсказка и класс цвета, тон фона
   * (`you`, `review` или пусто) и текст.
   */
  function cardState(session, bellMode = null) {
    const { dotState, taskStatusParts } = glyphApi();
    const dot = dotState(session, bellMode);
    const working = dot === 'active' || dot === 'shell';
    const status = !working && taskStatusParts(session);
    const [label, cls] = working ? ['Working', 'turn-c-green']
      : status ? [status.label, status.cls]
      : dot === 'question' ? ['Question', 'turn-c-amber']
      : dot === 'review' ? ['Unseen', 'turn-c-orange']
      : ['Idle', 'turn-c-grey'];
    const tone = dot === 'question' || (!working && session.taskStatus?.turn === 'you') ? 'you'
      : dot === 'review' ? 'review' : '';
    // Стоящий на вопросе говорит вопросом: он и есть agentDescription, когда
    // отличается от ответа без вопроса (agentAnswer). Вопроса без текста нет.
    const text = (session.agentState === 'question' && session.agentDescription !== session.agentAnswer
      && session.agentDescription)
      || session.waitAsk || session.agentDescription || '';
    return { label, hint: status ? status.hint : '', cls, tone, text };
  }

  return { cardState, STATUS_GROUPS, statusGroupOf, statusOrder, statusGroups };
});
