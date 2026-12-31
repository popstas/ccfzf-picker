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
   * Срок, набранный руками: `2h30m`, `2h 30m`, `90m`, `3H` — в секунды, голое
   * целое число — часы. Всё прочее (дни, дроби, ноль) — `0`, то есть ошибка ввода.
   */
  function parseSnoozeDuration(text) {
    const raw = String(text ?? '').trim();
    const m = (/^\d+$/.test(raw) ? `${raw}h` : raw).match(/^(?:(\d+)h)?\s*(?:(\d+)m)?$/i);
    if (!m) return 0;
    const sec = Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60;
    return positiveFinite(sec) ? sec : 0;
  }

  /**
   * Привести сырой объект из `snooze.json` к чистой форме
   * `{ active, woken, snoozedAt?, closed?, returnUnread?, requested?, last? }`:
   * - `last` — последний выбранный срок в секундах;
   * - `snoozedAt[id]` — когда отложили (только у id из `active`; нет записи —
   *   событиями не будится, см. `wakeByEvents`);
   * - `closed[id]: true` — отложенная непрочитанная самозакрытая сессия (только у id из `active`);
   * - `returnUnread[id]: true` — живая ждущая/непрочитанная сессия, которую вернуть
   *   в непрочитанные при пробуждении (только у id из `active`, без `closed[id]`);
   * - `woken[id].unread?: true` — флаг возврата в непрочитанные для проснувшейся живой;
   * - `requested[id]: { at, until }` — последняя применённая просьба агента
   *   (`applyRequests`); живёт и без `active[id]`, пока не выйдет её срок.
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
          woken[id] = {
            at: entry.at,
            blink: entry.blink === true,
            ...(entry.unread === true ? { unread: true } : {}),
          };
        }
      }
    }
    const out = { active, woken };
    const snoozedAt = Object.entries(Object(src.snoozedAt))
      .filter(([id, at]) => Object.prototype.hasOwnProperty.call(active, id) && positiveFinite(at));
    if (snoozedAt.length) out.snoozedAt = Object.fromEntries(snoozedAt);
    const closed = Object.entries(Object(src.closed))
      .filter(([id, flag]) => Object.prototype.hasOwnProperty.call(active, id) && flag === true);
    if (closed.length) out.closed = Object.fromEntries(closed);
    const returnUnread = Object.entries(Object(src.returnUnread))
      .filter(([id, flag]) => Object.prototype.hasOwnProperty.call(active, id)
        && flag === true && !(out.closed && out.closed[id]));
    if (returnUnread.length) out.returnUnread = Object.fromEntries(returnUnread);
    const requested = Object.entries(Object(src.requested))
      .filter(([id, req]) => id.trim() && positiveFinite(req?.at) && positiveFinite(req?.until))
      .map(([id, req]) => [id, { at: req.at, until: req.until }]);
    if (requested.length) out.requested = Object.fromEntries(requested);
    if (positiveFinite(src.last)) out.last = src.last;
    return out;
  }

  /**
   * Отложить сессию `id` на `durationSec` секунд от `nowSec`.
   * Прошлая запись пробуждения (`woken[id]`) снимается: повторный snooze
   * начинает новый срок и гасит прежний сигнал.
   *
   * `generatedSec` — время ответа агрегатора на экране. Отметки событий ставит
   * его машина, а `nowSec` — часы пикера, и берётся позднее из двух: отстали
   * часы пикера — увиденное в ответе не будит; устарел ответ — не будит и свой
   * промпт, отправленный перед откладыванием.
   *
   * `opts`: `{ closed = false, returnUnread = false }` — при переоткладывании
   * того же id не указанные явно флаги сохраняются из прошлого состояния.
   */
  function snoozeSession(state, id, durationSec, nowSec, generatedSec, opts = {}) {
    const next = normalizeSnoozeState(state);
    if (typeof id !== 'string' || !id.trim()) return next;
    if (!positiveFinite(durationSec) || typeof nowSec !== 'number' || !Number.isFinite(nowSec) || nowSec < 0) {
      return next;
    }
    const until = nowSec + durationSec;
    if (!positiveFinite(until)) return next;
    const o = opts && typeof opts === 'object' ? opts : {};
    const isClosed = o.closed !== undefined ? o.closed === true : Boolean(next.closed && next.closed[id]);
    const wantUnread = !isClosed && (
      o.returnUnread !== undefined ? o.returnUnread === true : Boolean(next.returnUnread && next.returnUnread[id])
    );
    next.active[id] = until;
    next.snoozedAt = { ...next.snoozedAt, [id]: Math.max(nowSec, Number(generatedSec) || 0) };
    if (isClosed) {
      next.closed = { ...next.closed, [id]: true };
      if (next.returnUnread) delete next.returnUnread[id];
    } else {
      if (next.closed) delete next.closed[id];
      if (wantUnread) next.returnUnread = { ...next.returnUnread, [id]: true };
      else if (next.returnUnread) delete next.returnUnread[id];
    }
    next.last = durationSec;
    delete next.woken[id];
    return normalizeSnoozeState(next);
  }

  /**
   * Полностью убрать `id` из всех словарей snooze без записи в `woken` и без
   * жёлтого мигания (для `q` / Mark seen закрытой или её повторного открытия).
   */
  function dropSnooze(state, id) {
    const next = normalizeSnoozeState(state);
    if (typeof id !== 'string' || !id.trim()) return next;
    delete next.active[id];
    delete next.woken[id];
    if (next.snoozedAt) delete next.snoozedAt[id];
    if (next.closed) delete next.closed[id];
    if (next.returnUnread) delete next.returnUnread[id];
    return normalizeSnoozeState(next);
  }

  /**
   * Разбудить сессию вручную: для закрытой — полностью убрать (`dropSnooze`,
   * окна и возрастного `dimmed` у неё нет); для живой — снять `active[id]` и
   * записать `woken[id]` с `blink: false`, чтобы снять `dimmed` без мигания.
   */
  function unsnoozeSession(state, id, nowSec) {
    const next = normalizeSnoozeState(state);
    if (typeof id !== 'string' || !id.trim()) return next;
    if (next.closed && next.closed[id]) return dropSnooze(next, id);
    delete next.active[id];
    if (positiveFinite(nowSec)) {
      next.woken[id] = { at: nowSec, blink: false };
    }
    // Заодно уходят `snoozedAt` и `returnUnread` снятой записи.
    return normalizeSnoozeState(next);
  }

  /**
   * Продвинуть часы snooze до `nowSec`:
   * - ушедшие из слежения (`closedIds`) убираются из обоих словарей без пробуждения;
   * - истёкшие `closed`-записи (`active[id] <= nowSec`) убираются без `woken` и
   *   возвращаются в `expiredClosedIds`;
   * - истёкшие живые `active[id] <= nowSec` переходят в `woken[id] = { at: until, blink: true }`
   *   (с `unread: true`, если стоял `returnUnread[id]`, и попадают в `expiredLiveUnreadIds`);
   * - старые `woken` (`nowSec - at >= pruneAfterSec`) вычищаются.
   */
  function advanceSnooze(state, nowSec, opts = {}) {
    const norm = normalizeSnoozeState(state);
    const { active, woken, ...rest } = norm;
    const closedMap = norm.closed || {};
    const returnUnreadMap = norm.returnUnread || {};
    const closed = opts && opts.closedIds
      ? (opts.closedIds instanceof Set ? opts.closedIds : new Set(opts.closedIds))
      : null;
    const pruneAfterSec = opts && positiveFinite(opts.pruneAfterSec) ? opts.pruneAfterSec : 0;
    const now = typeof nowSec === 'number' && Number.isFinite(nowSec) ? nowSec : 0;

    let changed = false;
    const expiredLiveUnreadIds = [];
    const expiredClosedIds = [];

    for (const [id, until] of Object.entries(active)) {
      if (closed && closed.has(id)) {
        delete active[id];
        changed = true;
        continue;
      }
      if (now > 0 && until <= now) {
        delete active[id];
        if (closedMap[id]) {
          expiredClosedIds.push(id);
        } else {
          const wasReturnUnread = returnUnreadMap[id] === true;
          woken[id] = { at: until, blink: true, ...(wasReturnUnread ? { unread: true } : {}) };
          if (wasReturnUnread) expiredLiveUnreadIds.push(id);
        }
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

    return {
      state: normalizeSnoozeState({ active, woken, ...rest }),
      changed,
      expiredLiveUnreadIds,
      expiredClosedIds,
    };
  }

  /**
   * Самое позднее событие агента, которое будит отложенное (дизайн 29.12: что
   * зовёт кнопкой, то и будит): промпт или ответ человека (`humanAt` двигает и
   * промпт head, поэтому смотрится `turnFrom`), письмо извне, новый вопрос или
   * запрос разрешения; у самой отложенной (`own`) — ещё и громкий итог хода.
   * `0` — будить нечем.
   */
  function wakeEventAt(agent, own) {
    return Math.max(
      agent.turnFrom === 'human' ? Number(agent.humanAt) || 0 : 0,
      Number(agent.mailAt) || 0,
      Number(agent.askedAt) || 0,
      own ? Number(agent.loudAt) || 0 : 0,
    );
  }

  /**
   * Разбудить отложенное событиями ответа. Событие позже `snoozedAt` записи у
   * самой сессии или потомка снимает её и мигает, как по истечении срока.
   * `rows` — строки списка (по ним дерево), `sessions` — сырые сессии ответа
   * (по ним поля `agent`; фоновый форк идёт за родителя, своей строки у него нет).
   */
  function wakeByEvents(state, rows, sessions, nowSec) {
    const next = normalizeSnoozeState(state);
    const since = next.snoozedAt;
    if (!since) return { state: next, changed: false };

    const agents = new Map();
    for (const s of sessions) {
      if (!s || !s.agent) continue;
      const id = s.kind === 'background' ? s.parent : s.id;
      agents.set(id, [...(agents.get(id) || []), s.agent]);
    }

    const woke = new Set();
    for (const node of treeApi.linkNodes(rows)) {
      for (const agent of agents.get(node.row.id) || []) {
        for (let cur = node; cur; cur = cur.parent) {
          const curId = cur.row.id;
          if (next.closed && next.closed[curId]) continue;
          const at = since[curId];
          if (at && wakeEventAt(agent, cur === node) > at) woke.add(curId);
        }
      }
    }

    for (const id of woke) {
      delete next.active[id];
      next.woken[id] = { at: nowSec, blink: true };
    }
    return { state: normalizeSnoozeState(next), changed: woke.size > 0 };
  }

  /**
   * Применить просьбы агента об откладывании (`claude-wt session snooze`): поле
   * `snooze: { until, at }` живой строки. Просьба с одним `at` берётся один раз,
   * так что снятое руками обратно не откладывается. `until: 0` снимает только
   * отложенное самой просьбой — срок, выбранный человеком, остаётся. Snooze,
   * поставленный между просьбой и опросом, она не переписывает.
   *
   * `snoozedAt` — время просьбы, а не опроса: события между ними будят. `last`
   * не меняется — это срок, выбранный руками. `appliedIds` — отложенные этим
   * вызовом: странице отмечать их просмотренными.
   */
  function applyRequests(state, rows, nowSec) {
    let next = normalizeSnoozeState(state);
    const now = typeof nowSec === 'number' && Number.isFinite(nowSec) ? nowSec : 0;
    const appliedIds = [];
    let changed = false;

    for (const row of rows) {
      const req = row.live ? row.snooze : null;
      if (!req || !positiveFinite(req.at)) continue;
      const { id } = row;
      const done = next.requested?.[id];
      if (done && done.at >= req.at) continue;
      if (positiveFinite(req.until) && req.until > now) {
        next.requested = { ...next.requested, [id]: { at: req.at, until: req.until } };
        changed = true;
        // Snooze, поставленный не раньше просьбы, — более позднее слово: остаётся.
        if (next.snoozedAt?.[id] >= req.at) continue;
        next.active[id] = req.until;
        next.snoozedAt = { ...next.snoozedAt, [id]: req.at };
        next.returnUnread = { ...next.returnUnread, [id]: true };
        if (next.closed) delete next.closed[id];
        delete next.woken[id];
        appliedIds.push(id);
      } else if (done && req.until <= now && next.active[id] === done.until) {
        next = unsnoozeSession(next, id, now);
        delete next.requested[id];
        changed = true;
      }
    }

    // После строк: снятию по `until: 0` нужна запись прошлой просьбы.
    for (const [id, done] of Object.entries(next.requested || {})) {
      if (done.until > now) continue;
      delete next.requested[id];
      changed = true;
    }

    return { state: normalizeSnoozeState(next), changed, appliedIds };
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
      // Закрытые строки не наследуют snooze живого head-предка: в Snoozed попадают
      // только закрытые, отложенные напрямую (засеяны выше).
      if (node.row.live === false) continue;
      let topRoot = '';
      let maxUntil = 0;
      for (let cur = node; cur; cur = cur.parent) {
        const curId = cur.row && typeof cur.row.id === 'string' ? cur.row.id : '';
        // Отложенная закрытая гасит только себя: её живые потомки уже сами по себе.
        const until = norm.closed?.[curId] ? 0 : isActiveAt(curId);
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
   * Сроки пробуждения для `claude-cache-warn` (`wakes: [{ id, at, unread?: true }]`):
   * все активные snooze (`at = until`) и все проснувшиеся с `blink: true` в
   * пределах `SNOOZE_BLINK_TTL_SEC`, отсортировано по `id`.
   */
  function activeWakes(state, nowSec) {
    const norm = normalizeSnoozeState(state);
    const now = typeof nowSec === 'number' && Number.isFinite(nowSec) ? nowSec : 0;
    const out = [];
    for (const [id, until] of Object.entries(norm.active)) {
      const unread = Boolean(norm.returnUnread && norm.returnUnread[id]);
      out.push({ id, at: until, ...(unread ? { unread: true } : {}) });
    }
    for (const [id, entry] of Object.entries(norm.woken)) {
      if (entry.blink === true && now < entry.at + SNOOZE_BLINK_TTL_SEC) {
        out.push({ id, at: entry.at, ...(entry.unread === true ? { unread: true } : {}) });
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
    dropSnooze,
    unsnoozeSession,
    advanceSnooze,
    wakeByEvents,
    applyRequests,
    resolveSnoozed,
    activeWakes,
    nextDeadlineSec,
    formatSnoozeRemaining,
    formatUntilClock,
  };
});
