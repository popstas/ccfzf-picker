/**
 * Карточка итогов закрытой задачи под текстом поста в окне Answer. Чистые
 * функции: команду `claude-wt task summary` зовёт и помнит ответы
 * sessions.html. Форма ответа — docs/claude-wt.md в ccfzf.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TaskSummary = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);

  const num = v => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  /** Целое больше нуля: счётчик, ради которого стоит писать часть строки. */
  const some = v => num(v) && Math.round(v) > 0;

  /** `44m`, `1h 20m`; меньше полминуты — `<1m`. */
  function duration(seconds) {
    const min = Math.round(seconds / 60);
    if (!min) return '<1m';
    const h = Math.floor(min / 60);
    const m = min % 60;
    return !h ? `${m}m` : m ? `${h}h ${m}m` : `${h}h`;
  }

  const money = usd => `$${usd.toFixed(1)}`;
  const family = s => {
    const name = String(s ?? '');
    return name.charAt(0).toUpperCase() + name.slice(1);
  };
  const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

  /** Прогноз до часа — в минутах, как его заявили (`60m`), больше — как прошедшее (`1h 30m`). */
  const planText = min => (Math.round(min) > 60 ? duration(Math.round(min) * 60) : `${Math.round(min)}m`);
  /** Прошедшее — вниз, как таймер шагов в списке. */
  const factText = sec => duration(Math.floor(sec / 60) * 60);

  /** `1.7× faster`: формула `ratio` из `claude-wt steps`; меньше 1.1 — `on forecast`, нечего сравнивать — пусто. */
  function offText(planMin, factSec) {
    if (!some(planMin) || !num(factSec)) return '';
    const plan = planMin * 60;
    const r = Math.max(plan, factSec) / Math.max(60, Math.min(plan, factSec));
    return r < 1.1 ? 'on forecast' : `${r.toFixed(1)}× ${factSec < plan ? 'faster' : 'slower'}`;
  }

  /** Хвост заголовка: `4 steps · 34m of 60m forecast, 1.7× faster`. */
  function stepsText(steps) {
    if (!steps || !some(steps.count)) return '';
    const parts = [plural(Math.round(steps.count), 'step')];
    if (num(steps.seconds)) {
      const off = offText(steps.forecastMin, steps.seconds);
      const forecast = some(steps.forecastMin) ? ` of ${planText(steps.forecastMin)} forecast` : '';
      parts.push(factText(steps.seconds) + forecast + (off && `, ${off}`));
    }
    return parts.join(' · ');
  }

  /** Таблица «план — факт» по кускам шагов; названия писали агенты. Кусков нет — пусто. */
  function piecesHtml(pieces) {
    const rows = (Array.isArray(pieces) ? pieces : []).filter(p => Array.isArray(p?.names) && p.names.length)
      .map(p => `<tr><td>${esc(p.names.join(' + '))}${p.added ? ' <i>added</i>' : ''}</td>`
        + `<td>${some(p.planMin) ? planText(p.planMin) : ''}</td><td>${num(p.factSec) ? factText(p.factSec) : ''}</td>`
        + `<td>${offText(p.planMin, p.factSec)}</td></tr>`)
      .join('');
    return rows && `<table class="tsum-table"><tr><th>Step</th><th>Plan</th><th>Fact</th><th></th></tr>${rows}</table>`;
  }

  function timeText(time) {
    if (!time || !num(time.span_s)) return '';
    // Часть, округлившаяся до нуля минут, строку только засоряет.
    const parts = [[time.work_s, 'of work'], [time.wait_s, 'waited for you'], [time.idle_s, 'idle']]
      .filter(([s]) => num(s) && Math.round(s / 60) > 0)
      .map(([s, label]) => `${duration(s)} ${label}`);
    // Очередь выкатки пересекается с простоем и работой, поэтому не часть перечня.
    const queue = num(time.queue_s) && time.queue_s >= 60 ? ` · ${duration(time.queue_s)} lost in deploy queue` : '';
    return duration(time.span_s) + (parts.length ? `: ${parts.join(', ')}` : '') + queue;
  }

  function costText(cost) {
    if (!cost || !num(cost.totalUsd)) return '';
    const split = num(cost.headUsd) && num(cost.childrenUsd)
      ? ` (${money(cost.headUsd)} + ${money(cost.childrenUsd)})` : '';
    return `${cost.lowerBound ? '≥' : ''}${money(cost.totalUsd)}${split}`;
  }

  /** Ссылки — тем же `.md-link`, что в тексте поста; не http(s) остаётся текстом. */
  function prsHtml(prs) {
    return (Array.isArray(prs) ? prs : []).filter(p => p && p.number != null).map(p => {
      const repo = String(p.repo ?? '').split('/').pop();
      const label = esc(`${repo} #${p.number}`.trim());
      const url = String(p.url ?? '');
      return /^https?:\/\//i.test(url)
        ? `<span class="md-link" data-url="${esc(url)}" title="${esc(url)}">${label}</span>`
        : label;
    }).join(', ');
  }

  function decisionsText(d) {
    if (!d) return '';
    return [[d.agents, d.by === 'head' ? 'head' : 'autopilot'], [d.stas, 'you']]
      .filter(([n]) => some(n))
      .map(([n, who]) => `${who} ${Math.round(n)}`)
      .join(', ');
  }

  const reviewText = r => (r && some(r.rounds) ? `codex, ${plural(Math.round(r.rounds), 'round')}` : '');

  function modelsText(models) {
    if (!models?.head) return '';
    const children = (Array.isArray(models.children) ? models.children : []).filter(c => c?.model)
      .map(c => (c.count > 1 ? `${c.count} × ${family(c.model)}` : family(c.model)));
    return family(models.head) + (children.length ? ` → ${children.join(', ')}` : '');
  }

  /**
   * Звать ли команду: кадр `review` с последним ответом сессии (не прошлым и не
   * из лога) при закрытой задаче строки списка.
   */
  function wanted(frame, task, config) {
    const h = frame?.history;
    return !!config?.answersTaskSummary && frame?.kind === 'review' && task?.done === true
      && !h?.next && h?.kind !== 'log';
  }

  /** Разметка карточки; ответ не `ok` — пусто. Нет данных — нет строки. */
  function render(summary) {
    if (summary?.ok !== true) return '';
    const rows = [
      ['Time', esc(timeText(summary.time))],
      ['Cost', esc(costText(summary.cost))],
      ['PRs', prsHtml(summary.prs)],
      ['Decisions', esc(decisionsText(summary.decisions))],
      ['Review', esc(reviewText(summary.reviews))],
      ['Models', esc(modelsText(summary.models))],
    ].filter(([, html]) => html)
      .map(([label, html]) => `<div class="tsum-k">${label}</div><div class="tsum-v">${html}</div>`)
      .join('');
    const steps = stepsText(summary.steps);
    // Таблицу показывает поповер писем страницы: узел с `data-pair` — на что наводить.
    const table = piecesHtml(summary.steps?.pieces);
    const hover = table ? ' tsum-more" data-pair="tsum" data-session="tsum' : '';
    return `<div class="tsum-head${hover}"><span class="tsum-mark"></span><b>Done</b>${steps ? `<span class="tsum-steps">${esc(steps)}</span>` : ''}</div>`
      + (table && `<div class="tsum-pieces" hidden>${table}</div>`)
      + (rows ? `<div class="tsum-card">${rows}</div>` : '');
  }

  return { duration, wanted, render };
});
