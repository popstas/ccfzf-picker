// Loaded twice: as a <script> in sessions.html and as a module in the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./picker-answers.js'));
  else root.Deck = factory(root.PickerAnswers);
})(typeof self !== 'undefined' ? self : this, function (A) {
  /**
   * Доска OpenDeck в окне Answer: что сообщить менеджеру о кадре (`POST
   * /claude-wt/answer-window` windows11-manager) и что сделать по нажатию.
   * Тексты вопросов, ответов и комментариев в вид не попадают.
   */

  /** `id: null` — Answer закрыт. */
  const CLOSED = { id: null, view: 'none', letters: [], n: null, ready: false, last: null, field: '' };

  function viewOf(state, { field = '', notes = [] } = {}) {
    const f = state?.frame;
    if (!f?.id) return CLOSED;
    const view = !f.readOnly && (f.kind === 'choices' || f.kind === 'dialog') ? f.kind : 'none';
    const out = { ...CLOSED, id: f.id, view, field };
    // Клавиши, которые `onKey` у закрытой отклоняет, менеджер с доски убирает.
    if (f.closed || f.resumable) {
      out.sessionClosed = true;
      out.canSnooze = A.canSnoozeFrame(f);
    }
    // Прошлый ответ: статус задачи (`t`) там отклоняется.
    if (f.readOnly) out.readOnly = true;
    if (view === 'dialog') out.letters = (f.dialog?.options || []).map(o => String(o.n));
    if (view === 'choices') {
      const questions = f.questions || [];
      const q = questions.find(x => x.n === state.current);
      out.letters = (q?.options || []).map(o => String(o.letter).toLowerCase());
      out.n = q?.n ?? null;
      out.ready = A.allAnswered(questions, state.picks, A.notesFor(notes, f));
      out.last = state.picks.at(-1)?.letter ?? null;
    }
    return out;
  }

  const KEYS = {
    enter: 'Enter', esc: 'Escape', seen: 'q', end: 'w', open: 'e', snooze: 's', status: 't',
    next: 'Tab', prev: { key: 'Tab', shift: true },
  };

  /**
   * Нажатие → то же, что вернули бы клавиша или клик (`onKey`, `onClick`), плюс
   * `own` — номер вопроса, у которого открыть комментарий.
   */
  function step(state, { do: what, arg } = {}, notes = []) {
    const q = state.current;
    const letter = String(arg ?? '').toLowerCase();
    // Клик, а не клавиша: вариантом тогда служат и `q`, `w`, `e`, `s`.
    if (what === 'pick') return A.onClick(state, { q, letter }, notes);
    // Только номер: пункт диалога `onClick` отдаёт в `onKey`, где `w` закрыл бы сессию.
    if (what === 'option') return /^\d+$/.test(letter) ? A.onClick(state, { option: letter }, notes) : { state, handled: false };
    if (what === 'comment') {
      // Без прежней пары этого вопроса: повтор последнего выбора отправил бы
      // ответ, а удержание не шлёт ничего.
      const out = A.onClick({ ...state, picks: state.picks.filter(p => p.n !== q) }, { q, letter }, notes);
      if (!out.state.picks.some(p => p.n === q && p.letter === letter)) {
        return { state: { ...state, hint: out.state.hint }, handled: out.handled };
      }
      return { state: { ...out.state, current: q, onSend: false }, handled: true, own: q };
    }
    return Object.hasOwn(KEYS, what) ? A.onKey(state, KEYS[what], notes) : { state, handled: false };
  }

  return { viewOf, step };
});
