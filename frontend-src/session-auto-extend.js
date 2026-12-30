// Загружается дважды: как <script> в sessions.html и как модуль в тестах.
// Чистый модуль без ввода-вывода: состояние хранится в auto-extend.json (Rust),
// а нормализация, сроки и очистка истёкших/закрытых записей живут здесь.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SessionAutoExtend = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  /**
   * Периоды ручного auto extend (1h–8h), выбранные владельцем (31.12.2026).
   * `key` — клавиша пункта меню: число часов.
   */
  const AUTO_EXTEND_DURATIONS = Object.freeze([
    Object.freeze({ id: '1h', label: '1h', sec: 3600, key: '1' }),
    Object.freeze({ id: '2h', label: '2h', sec: 7200, key: '2' }),
    Object.freeze({ id: '3h', label: '3h', sec: 10800, key: '3' }),
    Object.freeze({ id: '4h', label: '4h', sec: 14400, key: '4' }),
    Object.freeze({ id: '5h', label: '5h', sec: 18000, key: '5' }),
    Object.freeze({ id: '6h', label: '6h', sec: 21600, key: '6' }),
    Object.freeze({ id: '7h', label: '7h', sec: 25200, key: '7' }),
    Object.freeze({ id: '8h', label: '8h', sec: 28800, key: '8' }),
  ]);

  function positiveFinite(v) {
    return typeof v === 'number' && Number.isFinite(v) && v > 0;
  }

  /**
   * Привести сырой объект из `auto-extend.json` к чистой форме `{ active, last? }`:
   * - `active[id]` — epoch-секунды, до которых принудительно продлевать кеш сессии;
   * - `last` — последний выбранный срок в секундах (для строки `<срок> (last)`).
   * Нечисловые, неположительные и пустые записи отбрасываются.
   */
  function normalizeAutoExtendState(raw) {
    const active = {};
    const src = raw && typeof raw === 'object' ? raw : {};
    if (src.active && typeof src.active === 'object' && !Array.isArray(src.active)) {
      for (const [id, until] of Object.entries(src.active)) {
        if (typeof id === 'string' && id.trim() && positiveFinite(until)) {
          active[id] = until;
        }
      }
    }
    const out = { active };
    if (positiveFinite(src.last)) out.last = src.last;
    return out;
  }

  /** Поставить ручной auto extend для сессии `id` на `durationSec` секунд от `nowSec`. */
  function setAutoExtend(state, id, durationSec, nowSec) {
    const next = normalizeAutoExtendState(state);
    if (typeof id !== 'string' || !id.trim()) return next;
    if (!positiveFinite(durationSec) || typeof nowSec !== 'number' || !Number.isFinite(nowSec) || nowSec < 0) {
      return next;
    }
    const until = nowSec + durationSec;
    if (!positiveFinite(until)) return next;
    next.active[id] = until;
    next.last = durationSec;
    return normalizeAutoExtendState(next);
  }

  /** Снять ручной auto extend с сессии `id`, сохранив `last` и остальные записи. */
  function stopAutoExtend(state, id) {
    const next = normalizeAutoExtendState(state);
    if (typeof id !== 'string' || !id.trim()) return next;
    delete next.active[id];
    return normalizeAutoExtendState(next);
  }

  /**
   * Вычистить истёкшие (`until <= nowSec`) и ушедшие (`closedIds`) записи.
   * Возвращает `{ state, changed }`.
   */
  function pruneAutoExtend(state, nowSec, closedIds) {
    const next = normalizeAutoExtendState(state);
    const closed = closedIds
      ? (closedIds instanceof Set ? closedIds : new Set(closedIds))
      : null;
    const now = typeof nowSec === 'number' && Number.isFinite(nowSec) ? nowSec : 0;
    let changed = false;
    for (const [id, until] of Object.entries(next.active)) {
      if ((closed && closed.has(id)) || (now > 0 && until <= now)) {
        delete next.active[id];
        changed = true;
      }
    }
    return { state: normalizeAutoExtendState(next), changed };
  }

  /** Epoch-секунды окончания активного auto extend для `id`, либо `0`. */
  function activeUntil(state, id, nowSec) {
    if (typeof id !== 'string' || !id.trim()) return 0;
    const active = state && typeof state === 'object' && state.active && typeof state.active === 'object'
      ? state.active
      : null;
    if (!active || !Object.prototype.hasOwnProperty.call(active, id)) return 0;
    const until = active[id];
    const now = typeof nowSec === 'number' && Number.isFinite(nowSec) ? nowSec : 0;
    return positiveFinite(until) && until > now ? until : 0;
  }

  return {
    AUTO_EXTEND_DURATIONS,
    normalizeAutoExtendState,
    setAutoExtend,
    stopAutoExtend,
    pruneAutoExtend,
    activeUntil,
  };
});
