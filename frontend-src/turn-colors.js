/**
 * Палитра статусов задач и типов шагов (`claude-wt steps types`).
 *
 * Цвет статуса задачи — по ответственному (`turn`). ccfzf отдаёт `color` рядом
 * с `turn`; без него (старый ccfzf, файл статусов без `turns`) — умолчание.
 * Ключ красится классом `turn-c-<ключ>` из theme.css.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TurnColors = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  /** Порядок — тот же, что в палитре настроек. */
  const COLORS = ['project', 'grey', 'amber', 'orange', 'red', 'crimson', 'green', 'cyan', 'blue', 'purple'];
  const DEFAULTS = { you: 'amber', agent: 'project', other: 'purple', nobody: 'cyan', unclear: 'grey', done: 'green' };
  const colorOf = (turn, color) => (COLORS.includes(color) ? color
    : Object.hasOwn(DEFAULTS, turn) ? DEFAULTS[turn] : 'grey');
  const turnClass = (turn, color) => `turn-c-${colorOf(turn, color)}`;
  return { COLORS, colorOf, turnClass };
});
