// Загружается дважды: как <script> в sessions.html и как модуль в тестах.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.StaleItems = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // Виды строк, у которых вообще есть смысл «возраста»: снимки и Zellij сюда
  // не входят — множество, а не множитель часов, чтобы читающий не принял
  // его за секунды в дне и не восстановил удалённый дневной порог.
  const AGE_KINDS = new Set(['session', 'project']);

  /**
   * Достигла ли обычная сессия или проект своего порога старости.
   *
   * Нулевое и будущее время — неизвестное, а не старое. Неизвестный вид строки
   * тоже не затемняется: снимки и Zellij имеют другой смысл возраста.
   *
   * `minimized` — второй повод, кроме возраста: окно сессии свёрнуто на этой
   * машине. Считает его зовущий (`SessionWindows.minimizedHere`), потому что
   * знание про машину живёт там, а не здесь. Возраст при этом не спрашивается
   * вовсе: свёрнутое окно — не догадка по времени, а факт, и свежая сессия со
   * свёрнутым окном гасится наравне со старой.
   *
   * Выключателю `stale.enabled` свёрнутость подчиняется так же, как возраст:
   * галка «dim stale» — единственное, чем человек гасит затемнение целиком, и
   * строка, тускнеющая вопреки снятой галке, читалась бы как поломка.
   *
   * Сжатая и не продолженная сессия (`agentCompactAt` не старше
   * `lastActivity`; метку ставит агрегатор, пока после сжатия не было ни
   * реплики, ни ответа) гаснет своим порогом `stale.compactMinutes` от
   * сжатия, а не `sessionHours`. Решение Стаса 18.12.2026 заменило решение
   * 24.11 («сжатие — активность, дальше обычный порог»): контекст такой
   * сессии пуст и продолжения нет, ждать часами нечего — и с галкой `hide
   * dimmed windows` кнопка на панели задач уходит через те же десять минут.
   * Продолженная (`lastActivity` новее сжатия) живёт по обычному порогу.
   * Только у сессии: у проекта своего сжатия нет.
   */
  /**
   * `snoozeOpts` — необязательный шестой довод `{ snoozed, wakeAt }` для строк
   * сессий:
   * - `snoozed: true` гасит отложенную сессию и всех её потомков;
   * - `wakeAt > 0` сдвигает точку отсчёта свежести (не ниже `wakeAt`), снимая
   *   возрастной и compact-`dimmed` с проснувшейся главной сессии, не трогая
   *   `minimized`.
   */
  function isStale(row, nowSec, stale, kind, minimized, snoozeOpts) {
    if (!stale || stale.enabled !== true || !AGE_KINDS.has(kind)) return false;
    if (minimized === true) return true;
    const snooze = kind === 'session' && snoozeOpts && typeof snoozeOpts === 'object' ? snoozeOpts : null;
    if (snooze && snooze.snoozed === true) return true;
    // Под сессией работает потомок (`place_order::mark_working_below`):
    // молчание head — ожидание, а не заброшенность (Стас 27.12).
    if (row && row.workingBelow === true) return false;
    const compactAt = kind === 'session' ? Number(row && row.agentCompactAt) : 0;
    const rawActivity = row && row.lastActivity;
    const baseActivity = typeof rawActivity === 'number' && Number.isFinite(rawActivity) ? rawActivity : 0;
    const rawWake = snooze ? Number(snooze.wakeAt) : 0;
    const wakeAt = Number.isFinite(rawWake) && rawWake > 0 ? rawWake : 0;
    const activity = wakeAt > 0 ? Math.max(baseActivity, wakeAt) : baseActivity;
    const compacted = Number.isFinite(compactAt) && compactAt > 0 && compactAt >= activity;
    const since = compacted ? compactAt : activity;
    const now = Number(nowSec);
    // Порог — не ранняя граница по числу из конфига: только произведение
    // способно переполниться до Infinity (1e308 часов), и ловит это только
    // проверка threshold ниже.
    const threshold = compacted
      ? Number(stale.compactMinutes) * 60
      : Number(kind === 'project' ? stale.projectHours : stale.sessionHours) * 3600;
    return since > 0
      && Number.isFinite(now)
      && now >= since
      && Number.isFinite(threshold)
      && threshold > 0
      && now - since >= threshold;
  }

  function staleClass(row, nowSec, stale, kind, minimized, snoozeOpts) {
    return isStale(row, nowSec, stale, kind, minimized, snoozeOpts) ? ' stale' : '';
  }

  return { isStale, staleClass };
});
