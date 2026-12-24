// Загружается дважды: как <script> в sessions.html и как модуль в тестах.
// Чистый модуль без ввода-вывода: состояние хранится в snooze.json (Rust),
// а расчёт сроков, дерева потомков и сигналов пробуждения живёт здесь.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SessionSnooze = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // session-tree.js стоит в sessions.html перед этим файлом (см. prepare-frontend.js).
  const treeApi = typeof module === 'object' && module.exports
    ? require('./session-tree')
    : globalThis.SessionTree;

  /**
   * Периоды snooze, выбранные владельцем (22.12.2026).
   * Подписи короткие и английские — они же идут в пункты второго экрана меню.
   * `key` — клавиша пункта: число часов, `` ` `` (`ё`) — полчаса.
   */
  const SNOOZE_DURATIONS = Object.freeze([
    Object.freeze({ id: '30m', label: '30m', sec: 1800, key: '`' }),
    Object.freeze({ id: '1h', label: '1h', sec: 3600, key: '1' }),
    Object.freeze({ id: '2h', label: '2h', sec: 7200, key: '2' }),
    Object.freeze({ id: '3h', label: '3h', sec: 10800, key: '3' }),
    Object.freeze({ id: '4h', label: '4h', sec: 14400, key: '4' }),
    Object.freeze({ id: '6h', label: '6h', sec: 21600, key: '6' }),
    Object.freeze({ id: '8h', label: '8h', sec: 28800, key: '8' }),
  ]);

  /** Сколько секунд после окончания snooze кнопка окна мигает жёлтым. */
  const SNOOZE_BLINK_TTL_SEC = 3600;

  function positiveFinite(v) {
    return typeof v === 'number' && Number.isFinite(v) && v > 0;
  }

  /**
   * Срок, набранный руками: `2h30m`, `2h 30m`, `90m`, `3H` — в секунды.
   * Всё прочее (голое число, дни, дроби, ноль) — `0`, то есть ошибка ввода.
   */
  function parseSnoozeDuration(text) {
    const m = String(text ?? '').trim().match(/^(?:(\d+)h)?\s*(?:(\d+)m)?$/i);
    if (!m) return 0;
    const sec = Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60;
    return positiveFinite(sec) ? sec : 0;
  }

  /**
   * Привести сырой объект из `snooze.json` к чистой форме `{ active, woken }`.
   *
   * Отбрасываются любые нечисловые, неположительные и невалидные записи: файл
   * живёт на диске и может быть правлен руками или оборван старой версией.
   * Если id одновременно оказался в обоих словарях, `active` побеждает.
   */
  function normalizeSnoozeState(raw) {
    const active = {};
    const woken = {};
    const src = raw && typeof raw === 'object' ? raw : {};
    if (src.active && typeof src.active === 'object' && !Array.isArray(src.active)) {
      for (const [id, until] of Object.entries(src.active)) {
        if (typeof id === 'string' && id.trim() && positiveFinite(until)) {
          active[id] = until;
        }
      }
    }
    if (src.woken && typeof src.woken === 'object' && !Array.isArray(src.woken)) {
      for (const [id, entry] of Object.entries(src.woken)) {
        if (typeof id !== 'string' || !id.trim() || Object.prototype.hasOwnProperty.call(active, id)) continue;
        if (entry && typeof entry === 'object' && positiveFinite(entry.at)) {
          woken[id] = { at: entry.at, blink: entry.blink === true };
        }
      }
    }
    return { active, woken };
  }

  /**
   * Отложить сессию `id` на `durationSec` секунд от `nowSec`.
   * Прошлая запись пробуждения (`woken[id]`) снимается: повторный snooze
   * начинает новый срок и гасит прежний сигнал.
   */
  function snoozeSession(state, id, durationSec, nowSec) {
    const next = normalizeSnoozeState(state);
    if (typeof id !== 'string' || !id.trim()) return next;
    if (!positiveFinite(durationSec) || typeof nowSec !== 'number' || !Number.isFinite(nowSec) || nowSec < 0) {
      return next;
    }
    const until = nowSec + durationSec;
    if (!positiveFinite(until)) return next;
    next.active[id] = until;
    delete next.woken[id];
    return next;
  }

  /**
   * Разбудить сессию вручную: снять `active[id]` и записать `woken[id]` с
   * `blink: false`, чтобы снять `dimmed` с главной сессии без жёлтого мигания.
   */
  function unsnoozeSession(state, id, nowSec) {
    const next = normalizeSnoozeState(state);
    if (typeof id !== 'string' || !id.trim()) return next;
    delete next.active[id];
    if (positiveFinite(nowSec)) {
      next.woken[id] = { at: nowSec, blink: false };
    }
    return next;
  }

  /**
   * Продвинуть часы snooze до `nowSec`:
   * - закрытые сессии (`closedIds`) убираются из обоих словарей без пробуждения;
   * - истёкшие `active[id] <= nowSec` переходят в `woken[id] = { at: until, blink: true }`;
   * - старые `woken` (`nowSec - at >= pruneAfterSec`) вычищаются.
   */
  function advanceSnooze(state, nowSec, opts = {}) {
    const src = normalizeSnoozeState(state);
    const active = { ...src.active };
    const woken = {};
    for (const [id, entry] of Object.entries(src.woken)) woken[id] = { ...entry };
    const closed = opts && opts.closedIds
      ? (opts.closedIds instanceof Set ? opts.closedIds : new Set(opts.closedIds))
      : null;
    const pruneAfterSec = opts && positiveFinite(opts.pruneAfterSec) ? opts.pruneAfterSec : 0;
    const now = typeof nowSec === 'number' && Number.isFinite(nowSec) ? nowSec : 0;

    let changed = false;
    const expiredIds = [];

    for (const [id, until] of Object.entries(active)) {
      if (closed && closed.has(id)) {
        delete active[id];
        changed = true;
        continue;
      }
      if (now > 0 && until <= now) {
        delete active[id];
        woken[id] = { at: until, blink: true };
        expiredIds.push(id);
        changed = true;
      }
    }

    for (const [id, entry] of Object.entries(woken)) {
      if (closed && closed.has(id)) {
        delete woken[id];
        changed = true;
        continue;
      }
      if (pruneAfterSec > 0 && now > 0 && now - entry.at >= pruneAfterSec) {
        delete woken[id];
        changed = true;
      }
    }

    expiredIds.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return { state: { active, woken }, changed, expiredIds };
  }

  /**
   * Развернуть состояние snooze на список строк с учётом дерева head-сессий.
   *
   * Правила родства берутся напрямую из `SessionTree.linkNodes`: вторая копия
   * разошлась бы с деревом списка молча.
   *
   * Потомки любой активно отложенной сессии на произвольной глубине попадают в
   * `snoozedIds` с `rootOf` на самую верхнюю отложенную сессию цепочки и
   * `untilOf` = максимум `until` по цепочке предков.
   *
   * `wakeAtOf` заполняется **только** для записей из `state.woken` — снятие
   * возрастного `dimmed` действует на главную сессию, не на её детей.
   */
  function resolveSnoozed(rows, state, nowSec) {
    const norm = normalizeSnoozeState(state);
    const now = typeof nowSec === 'number' && Number.isFinite(nowSec) ? nowSec : 0;
    const snoozedIds = new Set();
    const rootOf = new Map();
    const untilOf = new Map();
    const wakeAtOf = new Map();

    for (const [id, entry] of Object.entries(norm.woken)) {
      wakeAtOf.set(id, entry.at);
    }

    const isActiveAt = (id) => {
      if (!id || !Object.prototype.hasOwnProperty.call(norm.active, id)) return 0;
      const until = norm.active[id];
      return until > now ? until : 0;
    };

    // Засеиваем напрямую отложенные id: даже если строка временно не попала в
    // `rows`, знание о её snooze не теряется.
    for (const [id, until] of Object.entries(norm.active)) {
      if (until > now) {
        snoozedIds.add(id);
        rootOf.set(id, id);
        untilOf.set(id, until);
      }
    }

    const nodes = treeApi.linkNodes(Array.isArray(rows) ? rows : []);
    for (const node of nodes) {
      const id = node && node.row && typeof node.row.id === 'string' ? node.row.id : '';
      if (!id) continue;
      let topRoot = '';
      let maxUntil = 0;
      for (let cur = node; cur; cur = cur.parent) {
        const curId = cur.row && typeof cur.row.id === 'string' ? cur.row.id : '';
        const until = isActiveAt(curId);
        if (until > 0) {
          topRoot = curId;
          if (until > maxUntil) maxUntil = until;
        }
      }
      if (topRoot) {
        snoozedIds.add(id);
        rootOf.set(id, topRoot);
        untilOf.set(id, maxUntil);
      }
    }

    return { snoozedIds, rootOf, untilOf, wakeAtOf };
  }

  /**
   * Сроки пробуждения для `claude-cache-warn` (`wakes: [{ id, at }]`):
   * все активные snooze (`at = until`) и все проснувшиеся с `blink: true` в
   * пределах `SNOOZE_BLINK_TTL_SEC`, отсортировано по `id`.
   */
  function activeWakes(state, nowSec) {
    const norm = normalizeSnoozeState(state);
    const now = typeof nowSec === 'number' && Number.isFinite(nowSec) ? nowSec : 0;
    const out = [];
    for (const [id, until] of Object.entries(norm.active)) {
      out.push({ id, at: until });
    }
    for (const [id, entry] of Object.entries(norm.woken)) {
      if (entry.blink === true && now < entry.at + SNOOZE_BLINK_TTL_SEC) {
        out.push({ id, at: entry.at });
      }
    }
    out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return out;
  }

  /** Ближайший дедлайн (`until > nowSec`) среди активных snooze, либо `0`. */
  function nextDeadlineSec(state, nowSec) {
    const norm = normalizeSnoozeState(state);
    const now = typeof nowSec === 'number' && Number.isFinite(nowSec) ? nowSec : 0;
    let best = 0;
    for (const until of Object.values(norm.active)) {
      if (until > now && (best === 0 || until < best)) best = until;
    }
    return best;
  }

  /**
   * Сколько осталось до окончания snooze: `1h 45m`, `25m`, `2h`.
   * Минуты округляются вверх — последняя минута читается как `1m`, а не `0m`.
   */
  function formatSnoozeRemaining(untilSec, nowSec) {
    if (!positiveFinite(untilSec) || typeof nowSec !== 'number' || !Number.isFinite(nowSec)) return '';
    const rem = untilSec - nowSec;
    if (rem <= 0) return '';
    const totalMin = Math.max(1, Math.ceil(rem / 60));
    const hours = Math.floor(totalMin / 60);
    const mins = totalMin % 60;
    if (hours === 0) return `${mins}m`;
    if (mins === 0) return `${hours}h`;
    return `${hours}h ${mins}m`;
  }

  /** Местное время окончания snooze для меню и подсказки: `until 03:20`. */
  function formatUntilClock(untilSec) {
    if (!positiveFinite(untilSec)) return '';
    const d = new Date(untilSec * 1000);
    if (Number.isNaN(d.getTime())) return '';
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `until ${hh}:${mm}`;
  }

  return {
    SNOOZE_DURATIONS,
    SNOOZE_BLINK_TTL_SEC,
    parseSnoozeDuration,
    normalizeSnoozeState,
    snoozeSession,
    unsnoozeSession,
    advanceSnooze,
    resolveSnoozed,
    activeWakes,
    nextDeadlineSec,
    formatSnoozeRemaining,
    formatUntilClock,
  };
});
