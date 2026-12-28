// Loaded twice: as a <script> in sessions.html and as a module in the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SessionLetters = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  /**
   * Конверты переписки в списке и Answer: чистые функции поверх ответа
   * `ccfzf --messages` с полем `recent`. Имена, задачи и тексты писали агенты —
   * в разметку они идут только экранированными.
   */
  const chat = typeof module === 'object' && module.exports
    ? require('./chat-page')
    : globalThis.ChatPage;

  const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const ICON = '<svg viewBox="0 0 16 12" aria-hidden="true"><path d="M1.5 1.5h13v9h-13z M2 2l6 4.8L14 2"/></svg>';
  const SHOWN = 3;
  const arrowOf = dir => (dir === 'out' ? '↑' : '↓');
  /** Старый ccfzf поля `recent` не знает и писем не даёт: такая пара — ничего. */
  const lettered = pairs => (Array.isArray(pairs) ? pairs : []).filter(p => p?.letters?.length);

  /**
   * Цвет — у переписки, а не у сессии: у обеих сторон пары он один. Занятый
   * цвет уступается следующему свободному, пока пар не больше шести.
   */
  function pairColors(pairs) {
    const colors = new Map();
    const used = new Set();
    for (const key of lettered(pairs).map(chat.pairKey).sort()) {
      let color = [...key].reduce((sum, ch) => (sum * 31 + ch.charCodeAt(0)) % 997, 0) % 6;
      while (used.size < 6 && used.has(color)) color = (color + 1) % 6;
      used.add(color);
      colors.set(key, color);
    }
    return colors;
  }

  /** Переписки сессии не старше `keepSec`, свежие первыми. */
  function lettersOf(pairs, sessionId, nowSec, keepSec) {
    const colors = pairColors(pairs);
    return lettered(pairs)
      .filter(p => (p.a.id === sessionId || p.b.id === sessionId) && nowSec - p.letters.at(-1).at <= keepSec)
      .map((p) => {
        const [self, peer] = p.a.id === sessionId ? [p.a, p.b] : [p.b, p.a];
        const last = p.letters.at(-1);
        const key = chat.pairKey(p);
        return {
          key, sid: sessionId, self, peer, at: last.at, dir: last.from === sessionId ? 'out' : 'in',
          letters: p.letters, color: colors.get(key),
        };
      })
      .sort((x, y) => y.at - x.at);
  }

  /** Конверт на собеседника. Пустой `title` перебивает подсказку строки. */
  function envelopesHtml(items) {
    const shown = items.slice(0, SHOWN).map(i =>
      `<span class="env c${i.color}" data-pair="${esc(i.key)}" data-session="${esc(i.sid)}" title="">`
      + `${ICON}<span class="arr">${arrowOf(i.dir)}</span></span>`).join('');
    const rest = items.length - SHOWN;
    return shown + (rest > 0 ? `<span class="env-more">+${rest}</span>` : '');
  }

  /** Самое свежее письмо сессии. `arrow` гасят, когда стрелки стоят на конвертах рядом. */
  function lastLetterHtml(items, nowSec = Date.now() / 1000, arrow = true) {
    const [item] = items;
    if (!item) return '';
    return `<div class="last-letter" data-pair="${esc(item.key)}">`
      + (arrow ? `<span class="arr c${item.color}">${arrowOf(item.dir)}</span> ` : '')
      + `<span class="who c${item.color}">${esc(item.peer.name)}</span> `
      + `<span class="at">${chat.when(item.at, nowSec)}</span> ${esc(item.letters.at(-1).text)}</div>`;
  }

  /** Подсказка конверта: кто с кем, задача собеседника и последние письма. */
  function popHtml(item, nowSec = Date.now() / 1000) {
    const task = item.peer.task ? ` · ${esc(item.peer.task)}` : '';
    return `<div class="lp-head">${esc(item.self.name)} ↔ ${esc(item.peer.name)}${task}</div>`
      + item.letters.map(l =>
        `<div class="lp-row"><span class="at">${chat.when(l.at, nowSec)}</span>`
        + `<span class="arr c${item.color}">${arrowOf(l.from === item.sid ? 'out' : 'in')}</span>`
        + `<span>${esc(l.text)}</span></div>`).join('');
  }

  return { pairColors, lettersOf, envelopesHtml, lastLetterHtml, popHtml };
});
