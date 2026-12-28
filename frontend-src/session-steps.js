// Loaded twice: as a <script> in sessions.html and as a module in the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SessionSteps = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  /**
   * Шаги задачи сессии (`claude-wt steps`): поле `steps` из `ccfzf --state`,
   * полоса в списке и строка с названиями в Answer. Названия писали агенты —
   * в разметку они идут только экранированными.
   */
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const valid = s => typeof s?.name === 'string' && s.name !== '' && Number.isFinite(s.percent) && s.percent > 0;

  /**
   * Список с состоянием каждого шага: `done`, `now` (первый несделанный) или
   * `next`. Любой негодный шаг отбрасывает весь список, как у ccfzf: полоса
   * без одного сегмента врала бы о том, сколько осталось.
   */
  function stepsOf(raw) {
    if (!Array.isArray(raw) || !raw.every(valid)) return [];
    const now = raw.findIndex(s => s.done !== true);
    return raw.map((s, i) => ({
      name: s.name,
      percent: s.percent,
      done: s.done === true,
      state: s.done === true ? 'done' : i === now ? 'now' : 'next',
    }));
  }

  const segments = (steps, named) => steps.map((s, i) =>
    `<i class="step ${s.state}" style="flex-grow: ${s.percent}" title="${i + 1}. ${esc(s.name)} · ${s.percent}% · ${s.state}">`
    + `${named ? esc(s.name) : ''}</i>`).join('');

  /** Полоса по низу строки списка и карточки. */
  const stripHtml = steps => (steps?.length ? `<span class="step-strip">${segments(steps, false)}</span>` : '');
  /** Сегменты с названиями — содержимое `.ans-steps` в Answer. */
  const barHtml = steps => (steps?.length ? segments(steps, true) : '');

  return { stepsOf, stripHtml, barHtml };
});
