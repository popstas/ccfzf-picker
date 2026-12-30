// Loaded twice: as a <script> in sessions.html and as a module in the tests.
// The project has no bundler, and duplicating this logic to make it testable
// would be worse than this shim.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    // В Node: требуем зависимость из соседнего модуля.
    module.exports = factory(require('./session-glyph'), require('./session-list'));
  } else {
    // В браузере: получаем зависимость из глобального объекта SessionGlyph,
    // который был загружен раньше как <script>.
    root.SessionInfo = factory(root.SessionGlyph, root.SessionList);
  }
})(typeof self !== 'undefined' ? self : this, function (SessionGlyph, desktopApi) {
  /**
   * Контекст: `243k · 61% to auto-compact`; доли до автокомпакта нет — одни
   * токены; токенов нет (старый ccfzf) — процент, как раньше.
   */
  function contextCell(s) {
    const tokens = desktopApi.wholeCount(s.agentContextTokens);
    if (!tokens) return `${s.agentContextPct || 0}%`;
    const compact = desktopApi.wholeCount(s.agentCompactPct);
    return compact ? `${desktopApi.formatTokens(tokens)} · ${compact}% to auto-compact`
      : desktopApi.formatTokens(tokens);
  }

  /**
   * Отметка времени — часы плюс возраст: «14:32 · 5m» или «14:32 · 31s».
   *
   * Формат совпадает с тем, что показывает правая колонка списка, благодаря
   * переиспользованию formatAge из session-glyph.js. Одних часов мало
   * (вчерашние 14:32 выглядят как сегодняшние), одного возраста тоже (по нему
   * не сопоставить с историей терминала).
   */
  function stamp(epochSec, nowSec) {
    if (!epochSec) return '';
    const d = new Date(epochSec * 1000);
    const p = n => String(n).padStart(2, '0');
    const age = SessionGlyph.formatAge(epochSec, nowSec);
    return `${p(d.getHours())}:${p(d.getMinutes())} · ${age}`;
  }

  // session-snooze.js стоит в sessions.html ниже этого файла: берём при вызове.
  const snoozeApi = () => (typeof module === 'object' && module.exports
    ? require('./session-snooze')
    : globalThis.SessionSnooze);

  function cacheCell(s, nowSec) {
    const left = SessionGlyph.cacheRemainingSec(s, nowSec);
    return left === null ? '' : SessionGlyph.cacheText(left);
  }

  function autoExtendCell(nowSec, opts) {
    const until = Number(opts && opts.autoExtendUntil) || 0;
    if (!(until > 0) || typeof nowSec !== 'number' || !Number.isFinite(nowSec) || until <= nowSec) return '';
    const api = snoozeApi();
    if (!api) return '';
    const rem = api.formatSnoozeRemaining(until, nowSec);
    if (!rem) return '';
    const clock = api.formatUntilClock(until);
    return clock ? `${rem} (${clock})` : rem;
  }

  /** Задача вольта одной строкой карточки: «✓ текст · вольт · +N more». */
  function taskLine(task) {
    const text = typeof task?.text === 'string' ? task.text.trim() : '';
    if (!text) return '';
    return [
      `${task.done === true ? '✓ ' : ''}${text}`,
      typeof task.vault === 'string' ? task.vault : '',
      Number.isInteger(task.more) && task.more > 0 ? `+${task.more} more` : '',
    ].filter(Boolean).join(' · ');
  }

  /**
   * Все поля сессии, которые есть в строке списка, — таблицей.
   *
   * Пустые пропускаются: пустая строка в таблице выглядит как поломка, а не как
   * «данных нет». Порядок — от опознания сессии к подробностям агента.
   */
  function buildSessionInfoRows(session, nowSec, opts) {
    const s = session ?? {};
    const rows = [
      ['id', s.id ?? ''],
      ['name', s.label ?? ''],
      ['cwd', s.cwd ?? ''],
      ['process', s.live ? 'live' : 'not running'],
      ['state', s.agentState ?? ''],
      ['event', s.agentEvent ?? ''],
      ['message', s.agentMessage ?? ''],
      ['seen', s.agentState ? (s.agentSeen ? 'yes' : 'no') : ''],
      ['prompt', s.agentPrompt ?? ''],
      ['summary', s.agentDescription ?? ''],
      // Задача вольта — целиком, с вольтом и счётом остальных: в строке она
      // подписью и режется многоточием, а здесь места хватает.
      ['task', taskLine(s.task)],
      ['task status', SessionGlyph.taskStatusParts(s)?.hint || ''],
      // Ноль печатается, как и в строке списка (usageHtml в session-glyph.js):
      // пустая клетка там читалась как поломка, а не как «данных нет».
      ['cost', `$${s.agentCostUsd || 0}`],
      // Доли контекста у сессии приложения не бывает вовсе — считает её
      // перехват статуслайна, а статуслайна у Claude Desktop нет. Пустая
      // клетка здесь выпадает из карточки целиком (см. фильтр ниже), и это то
      // же решение, что и в строке списка: показанный ноль был бы
      // единственным числом карточки, которое врёт.
      ['context', desktopApi.knowsContext(s) ? contextCell(s) : ''],
      // Остаток кеша промпта — тем же текстом, что и в строке списка. Нет
      // таймера там — нет и здесь: пустая клетка выпадает фильтром ниже.
      ['cache', cacheCell(s, nowSec)],
      ['auto extend', autoExtendCell(nowSec, opts)],
      ['branch', s.branch ?? ''],
      ['pr_url', s.pr_url ?? ''],
      // Цели выкатки, которые держит сессия, — по строке на захват: одна
      // сессия держит сразу nb и мак. У имени это один кружок (deployNameHtml),
      // здесь — что именно и с какой ветки. Нет захвата — строки нет.
      ...(Array.isArray(s.deploy) ? s.deploy : [])
        .map(d => ['deploy', SessionGlyph.deployText(d)]),
      ['agent', s.agentBackground && s.agentSessionId ? `background · ${s.agentSessionId}` : ''],
      ['started', stamp(s.agentStarted ?? 0, nowSec)],
      // Три отметки времени отвечают на три разных вопроса: когда сессия
      // поднялась, сколько идёт текущий ход, когда она в последний раз
      // дёрнулась. Без средней колонка возраста в строке необъяснима — у
      // работающей сессии она не совпадает ни с одной строкой карточки.
      ['turn', stamp(s.agentTurnAt ?? 0, nowSec)],
      ['last activity', stamp(s.lastActivity ?? 0, nowSec)],
      ['focused', stamp(s.focusedAt ?? 0, nowSec)],
      ['marked unread', stamp(s.unreadAt ?? 0, nowSec)],
    ];
    return rows
      .filter(([, value]) => value !== '' && value !== null && value !== undefined)
      .map(([label, value]) => ({ label, value: String(value) }));
  }

  return { buildSessionInfoRows };
});
