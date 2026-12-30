// Loaded twice: as a <script> in sessions.html and as a module in the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CacheWarn = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // globalThis, а не `root`: тот виден только внешней функции шима, а внутрь
  // factory не передаётся. Та же дорога, что у session-windows.js.
  const windowsApi = typeof module === 'object' && module.exports
    ? require('./session-windows')
    : globalThis.SessionWindows;
  // Соседи берутся в момент вызова, а не загрузки: session-glyph.js и
  // session-snooze.js стоят в sessions.html ниже этого файла.
  const glyphApi = () => (typeof module === 'object' && module.exports
    ? require('./session-glyph')
    : globalThis.SessionGlyph);
  const snoozeApi = () => (typeof module === 'object' && module.exports
    ? require('./session-snooze')
    : globalThis.SessionSnooze);

  /*
   * Мигание кнопки окна перед остыванием кеша промпта (спека
   * docs/superpowers/specs/2026-11-21-cache-warn-design.md).
   *
   * Мигает служба windows11-manager — она хозяин кнопки окна WezTerm, — а
   * знает метку кеша только пикер: `cacheAt` считает ccfzf по хвосту
   * транскрипта. Поэтому пикер отдаёт каждому трекеру **весь набор**
   * `{warnMin, sessions: [{id, cacheAt}]}`, а служба заменяет им свой и сама
   * отсчитывает сроки. Отмена при таком устройстве бесплатна: сессия, которая
   * заработала или сжалась, просто пропадает из набора.
   */

  // Служба держит набор в памяти, и любая выкатка её перезапускает: повтор
  // раз в пять минут возвращает ей набор без участия человека.
  const CACHE_WARN_HEARTBEAT_MS = 5 * 60 * 1000;
  // Пауза после отказа. Трекер со старым менеджером отвечает 404, лежащий —
  // таймаутом; повтор на каждом опросе (раз в секунду) мигал бы ошибкой в
  // статуслайне без конца и перебивал бы ею отказ ssh.
  const CACHE_WARN_RETRY_MS = 60 * 1000;

  const targetKey = t => t.http;

  /**
   * Наборы по трекерам: ключ — http-адрес → `{target, body}`.
   *
   * `rows` — строки buildSessionList **до** отсевов списка: мигать должно и
   * то, что человек сейчас не показывает. В набор идёт сессия с меткой кеша,
   * не работающая (работающей кеш освежает каждый вызов) и с окном у этого
   * трекера — без окна мигать нечем. Продлеваемая (`autoExtend`) не идёт: кеш
   * ей освежит таймер пикера. Карточки одной сессии (по окну на
   * карточку) схлопываются по id, сессии упорядочены по id: иначе одинаковый
   * набор в другом порядке считался бы изменившимся.
   *
   * `wakes` (`[{ id, at }]`) — сроки пробуждения snooze: уходят целиком
   * **всем** трекерам из `state.windowHosts`, а не только тем, где у сессии
   * окно, — в том числе при `warnMin === 0`. По ним менеджер прячет отложенное
   * с дашборда, а отложенная head без окна на его машине тоже прячет детей.
   * Поле `wakes` попадает в `body` только когда не пусто, отсортировано по `id`.
   *
   * `autoExtend` (`string[]`) — все уникальные `row.id` с `row.autoExtend === true`
   * (ручные и автоматические родитель-ребёнок), отсортированные по `id`: уходят
   * всем трекерам из `state.windowHosts` тем же путём, что `wakes` (включая
   * `warnMin === 0`), чтобы дашборд и доска не красили их красным. Когда список
   * пуст, ключа `autoExtend` в `body` нет.
   *
   * `from` — имя этой машины (`windowHost`): служба хранит `wakes` и
   * `autoExtend` по отправителям, и набор без них не стирает чужие. Пустое — поля нет.
   *
   * `warnMin` 0 без `wakes` и без `autoExtend` — пустая карта: погасить уже
   * мигающее и снять старые списки — дело отправителя, он шлёт пустой список
   * целям, которых в карте не стало.
   *
   * `from` — `windowHost` отправителя: им же своей машине выбирается loopback.
   */
  function cacheWarnSets(rows, state, warnMin, wakes = [], from = '') {
    const out = new Map();
    const warnOn = warnMin > 0;
    const list = Array.isArray(rows) ? rows : [];
    const autoExtendSet = new Set();
    for (const row of list) {
      if (row && row.id && row.autoExtend === true) autoExtendSet.add(row.id);
    }
    const autoExtend = [...autoExtendSet].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    if (!warnOn && !wakes.length && !autoExtend.length) return out;
    const normalizedWarnMin = warnOn ? warnMin : 0;
    const sender = from ? { from } : {};
    const ensure = (target) => {
      const key = targetKey(target);
      if (!out.has(key)) out.set(key, { target, body: { warnMin: normalizedWarnMin, sessions: [], ...sender } });
      return out.get(key);
    };
    const seen = new Set();
    for (const row of list) {
      if (!row || !row.id) continue;
      if (warnOn) {
        const at = Number(row.agentCacheAt) || 0;
        if (at && !row.autoExtend && row.agentState !== 'active' && !seen.has(row.id)) {
          seen.add(row.id);
          for (const target of windowsApi.unreadTargets(row, state, from)) {
            ensure(target).body.sessions.push({ id: row.id, cacheAt: at });
          }
        }
      }
    }
    if (wakes.length || autoExtend.length) {
      // Запись машины называет host так же, как окно, и адрес выходит тот же:
      // ключ совпадает с целью строк, второго набора тому же трекеру нет.
      const hosts = { sessionWindows: (state || {}).windowHosts || [] };
      const allWakes = wakes.length
        ? [...wakes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        : null;
      for (const target of windowsApi.unreadTargets(hosts, state, from)) {
        const entry = ensure(target);
        if (allWakes) entry.body.wakes = allWakes;
        if (autoExtend.length) entry.body.autoExtend = autoExtend;
      }
    }
    for (const set of out.values()) {
      set.body.sessions.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    }
    return out;
  }

  /**
   * Id сессий набора, чья кнопка мигает **сейчас**.
   *
   * Набор `cacheWarnSets` — не «мигающие», а «могущие мигать»: метка кеша —
   * время последнего ответа, и с остыванием кеша она не пропадает. То есть в
   * наборе стоит почти всякая неработающая сессия, а мигает из них та, у
   * которой до конца часа осталось не больше `warnMin` минут, — то же окно
   * `cacheAt + 3595 − warnMin·60 ≤ now < cacheAt + 3595`, что у службы.
   * Остаток считает `cacheRemainingSec` из session-glyph.js — тот, по которому
   * рисуется таймер строки: свой запас в пять секунд здесь разошёлся бы с ним.
   *
   * Сюда же входят проснувшиеся snooze-сессии (`body.wakes`): кнопка мигает
   * жёлтым в окне `[w.at, w.at + SNOOZE_BLINK_TTL_SEC)`.
   *
   * Служба вдобавок снимает мигание по фокусу и «Mark seen», то есть здесь —
   * надмножество мигающего. Для того, кто спрашивает (набор панели задач
   * держит по нему кнопку), это безопасная сторона.
   */
  function blinkingIds(sets, nowSec) {
    const out = new Set();
    const blinkTtl = snoozeApi().SNOOZE_BLINK_TTL_SEC;
    for (const { body } of sets.values()) {
      const limit = (Number(body.warnMin) || 0) * 60;
      if (limit > 0) {
        for (const s of body.sessions) {
          const left = glyphApi().cacheRemainingSec({ agentCacheAt: s.cacheAt }, nowSec);
          if (left !== null && left <= limit) out.add(s.id);
        }
      }
      for (const { id, at } of body.wakes || []) {
        if (nowSec >= at && nowSec < at + blinkTtl) out.add(id);
      }
    }
    return out;
  }

  /**
   * Отправитель наборов. `update(sets)` зовётся на каждом ответе опроса (раз в
   * секунду при показанном окне) и шлёт цели только изменившийся набор либо
   * повтор после `heartbeatMs`. Цель, пропавшая из `sets`, один раз получает
   * пустой список — так гаснет мигание у сессии, которой больше нет, и у всех
   * разом при `warnMin` 0.
   *
   * Отказ отправки не запоминается как отправленное: повтор — не раньше
   * `retryMs`, для набора и для пустого списка одинаково. Отправка,
   * которая ещё идёт, второй раз не уходит — http-просьба ждёт до пяти секунд,
   * а ответы опроса приходят каждую.
   *
   * `emptyOf(body)` — что получает пропавшая цель, по последнему ушедшему ей
   * телу. Умолчание — `{warnMin, sessions: []}` мигания (плюс его `from`: без
   * него ручной Unsnooze не снял бы срок у службы); тем же отправителем
   * ездит набор для панели задач, и его пустое тело — `{sessions: []}`.
   */
  function createCacheWarnSender({
    send, onError = () => {}, nowMs = Date.now, heartbeatMs = CACHE_WARN_HEARTBEAT_MS,
    retryMs = CACHE_WARN_RETRY_MS,
    emptyOf = body => ({ warnMin: body.warnMin, sessions: [], ...(body.from ? { from: body.from } : {}) }),
  }) {
    const sent = new Map();
    const pending = new Set();
    // ключ → время последнего отказа; удачная отправка его снимает.
    const failedAt = new Map();

    function push(key, target, body, done, now) {
      pending.add(key);
      return Promise.resolve()
        .then(() => send(target, body))
        .then(() => { failedAt.delete(key); done(); }, (e) => { failedAt.set(key, now); onError(e); })
        .finally(() => pending.delete(key));
    }

    function update(sets) {
      const now = nowMs();
      const jobs = [];
      const resting = key => pending.has(key) || (failedAt.has(key) && now - failedAt.get(key) < retryMs);
      for (const [key, { target, body }] of sets) {
        if (resting(key)) continue;
        const json = JSON.stringify(body);
        const prev = sent.get(key);
        if (prev && prev.json === json && now - prev.at < heartbeatMs) continue;
        jobs.push(push(key, target, body, () => {
          sent.set(key, { json, at: now, target, body });
        }, now));
      }
      for (const [key, prev] of sent) {
        if (sets.has(key) || resting(key)) continue;
        jobs.push(push(key, prev.target, emptyOf(prev.body), () => {
          sent.delete(key);
        }, now));
      }
      return Promise.all(jobs);
    }

    return { update };
  }

  return {
    cacheWarnSets, blinkingIds, createCacheWarnSender, CACHE_WARN_HEARTBEAT_MS, CACHE_WARN_RETRY_MS,
  };
});
