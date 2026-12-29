// Loaded twice: as a <script> in sessions.html and as a module in the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SessionSteps = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const { COLORS } = typeof module === 'object' && module.exports
    ? require('./turn-colors')
    : globalThis.TurnColors;
  /**
   * Шаги задачи сессии (`claude-wt steps`): поля `steps` и `stepsTime` из
   * `ccfzf --state`, полоса и строка текущего шага в списке, названия в Answer. Названия писали агенты —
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
      // Цвет типа шага; старый ccfzf его не шлёт — тогда полоса голубая.
      ...(COLORS.includes(s.color) && { color: s.color }),
    }));
  }

  const segments = (steps, named) => steps.map((s, i) =>
    `<i class="step ${s.state}${s.color ? ` turn-c-${s.color}` : ''}" style="flex-grow: ${s.percent}" title="${i + 1}. ${esc(s.name)} · ${s.percent}% · ${s.state}">`
    + `${named ? esc(s.name) : ''}</i>`).join('');

  /** Полоса по низу строки списка и карточки. */
  const stripHtml = steps => (steps?.length ? `<span class="step-strip">${segments(steps, false)}</span>` : '');
  /** Сегменты с названиями — содержимое `.ans-steps` в Answer. */
  const barHtml = steps => (steps?.length ? segments(steps, true) : '');

  const seconds = v => (Number.isInteger(v) && v > 0 ? v : 0);

  /** Время списка шагов (`stepsTime`): без годного `startedAt` — `null`. */
  function timeOf(raw) {
    const startedAt = seconds(raw?.startedAt);
    if (!startedAt) return null;
    return { startedAt, forecastMin: seconds(raw.forecastMin), finishedAt: seconds(raw.finishedAt) };
  }

  /** `0:07`, `12:34`, `1:12:34`; меньше нуля (часы пикера отстают) — `0:00`. */
  function clock(sec) {
    const all = Math.max(0, Math.floor(sec));
    const two = n => String(n).padStart(2, '0');
    const h = Math.floor(all / 3600);
    const m = Math.floor(all / 60) % 60;
    return `${h ? `${h}:${two(m)}` : m}:${two(all % 60)}`;
  }

  /** Прошедшее и прогноз; `late` — прошло больше прогноза. `finishedAt` останавливает счёт. */
  function timeText({ startedAt, forecastMin, finishedAt }, nowSec) {
    const passed = (finishedAt || nowSec) - startedAt;
    return {
      text: clock(passed) + (forecastMin ? ` из ${clock(forecastMin * 60)}` : ''),
      late: Boolean(forecastMin) && passed > forecastMin * 60,
    };
  }

  /**
   * Строка текущего шага под именем сессии. Самого времени в ней нет — только
   * пустое место с тремя числами, которое раз в секунду заполняет страница:
   * иначе разметка строки менялась бы каждую секунду.
   */
  function lineHtml(steps, time) {
    if (!steps?.length) return '';
    const now = steps.findIndex(s => !s.done);
    const all = steps.length;
    const label = now < 0 ? `Готово ${all} из ${all}` : `Шаг ${now + 1} из ${all}: ${esc(steps[now].name)}`;
    // Доли ccfzf приводит к сотне, но округлением: всё сделано — ровно 100.
    const percent = now < 0 ? 100 : Math.round(steps.reduce((sum, s) => sum + (s.done ? s.percent : 0), 0));
    const span = time
      // Слово — своим span: в узкой строке стиль прячет только его.
      ? `, <span class="word">время: </span><span class="t" data-start="${time.startedAt}" data-forecast="${time.forecastMin}"`
        + ` data-end="${time.finishedAt}"></span>`
      : '';
    return `<div class="step-line"><span class="nm">${label}</span><span class="tm">, ${percent}%${span}</span></div>`;
  }

  return { stepsOf, stripHtml, barHtml, timeOf, clock, timeText, lineHtml };
});
