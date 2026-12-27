/** Заплатка состояния от Rust (`state_patch.rs`) поверх прошлого документа. Чистая функция. */
// Loaded twice: as a <script> in sessions.html and as a module in the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.StatePatch = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  /**
   * Новый документ. Вход не меняется, а нетронутые строки — те же объекты: по
   * ссылке на документ страница кеширует построенные строки (`askLiveRows`).
   */
  function apply(state, patch) {
    const gone = new Set([...patch.removed, ...patch.rows.map(([, row]) => row.id)]);
    const sessions = state.sessions.filter(row => !gone.has(row.id));
    // Места — в новом списке и по возрастанию: вставка по порядку их и даёт.
    for (const [at, row] of patch.rows) sessions.splice(at, 0, row);
    const next = { ...state, ...patch.fields, sessions, generated: patch.generated };
    for (const key of patch.dropped) delete next[key];
    return next;
  }

  return { apply };
});
