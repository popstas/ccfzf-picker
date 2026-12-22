// Loaded twice: as a <script> in sessions.html and as a module in the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TranscriptSearch = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // Поиск по транскриптам (`*слова`): что спросить у `ccfzf --search` и что
  // нарисовать из ответа. Сам вызов и таймер — в sessions.html.

  // globalThis, а не `root`: тот виден только внешней функции шима.
  const filterApi = typeof module === 'object' && module.exports
    ? require('./picker-filter')
    : globalThis.PickerFilter;

  const MIN_LENGTH = 3;

  function request(query) {
    const q = String(query ?? '').trim();
    if (q.length < MIN_LENGTH) return null;
    return { query: q, alt: filterApi.swapLayout(q) };
  }

  const list = results => (Array.isArray(results) ? results : []);

  /**
   * Сессии из ответа, которых в `--state` нет, — а таких большинство, он отдаёт
   * только 500 новейших, — в его же форме. Строку из них собирает тот же
   * сборщик, что и из опроса. `source` — машина, у которой спрашивали: на ней
   * такую сессию и открывать.
   */
  function unknownSessions(results, stateSessions, source) {
    const known = new Set((stateSessions || []).map(s => s.id));
    return list(results)
      .filter(r => !known.has(r.id))
      .map(r => ({
        id: r.id, title: r.title || String(r.id).slice(0, 8), cwd: r.cwd || '',
        mtime: r.at || 0, live: false, kind: '', source,
      }));
  }

  /** Строки выдачи: в порядке ответа, с фрагментом и пометкой каталога. */
  function rows(results, sessionRows) {
    const byId = new Map((sessionRows || []).map(s => [s.id, s]));
    return list(results)
      .filter(r => byId.has(r.id))
      .map(r => ({
        ...byId.get(r.id),
        found: { at: r.at, role: r.role, snippet: r.snippet },
        missing: r.missing === true,
      }));
  }

  const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

  /** Фрагмент как текст; `\u0002…\u0003` — место совпадения. */
  function snippetHtml(snippet) {
    return String(snippet ?? '')
      .replace(/[&<>"']/g, ch => ESCAPES[ch])
      .replace(/\u0002/g, '<mark>')
      .replace(/\u0003/g, '</mark>');
  }

  /** Вторая строка результата: чья реплика и фрагмент. */
  function lineHtml(found) {
    const who = found.role === 'user' ? 'you' : 'agent';
    return `<div class="found"><span class="found-who">${who}:</span> ${snippetHtml(found.snippet)}</div>`;
  }

  const DELAY_MS = 400;

  /**
   * Запросы одной строки поиска: таймер и номер. Ответ с чужим номером
   * отбрасывается, прежние результаты стоят до нового ответа. `send` — вызов
   * команды, `changed` — перерисовать.
   */
  function createSearch({ send, changed }) {
    const empty = () => ({ results: [], more: false, answered: false, error: '' });
    let state = empty();
    let seq = 0;
    let timer = null;
    const cancel = () => {
      seq++;
      clearTimeout(timer);
    };
    return {
      state: () => state,
      input(query) {
        cancel();
        const ask = request(query);
        if (!ask) {
          state = empty();
          return;
        }
        state = { ...state, answered: false, error: '' };
        const mine = seq;
        timer = setTimeout(async () => {
          let answer;
          try {
            const res = await send(ask);
            answer = { results: list(res.results), more: res.more === true, error: '' };
          } catch (e) {
            answer = { results: [], more: false, error: String(e) };
          }
          if (mine !== seq) return;
          state = { ...answer, answered: true };
          changed();
        }, DELAY_MS);
      },
      reset() {
        cancel();
        state = empty();
      },
    };
  }

  /** Подпись под списком в режиме поиска; пустая — сказать нечего. */
  function status(source, state, query) {
    if (!source) return 'Transcript search needs a remote source';
    if (!request(query)) return 'Type at least 3 characters';
    if (!state.answered) return 'Searching transcripts…';
    if (state.error) return state.error;
    if (!state.results.length) return 'Nothing found in transcripts.';
    return state.more ? 'More than 50 sessions, add a word' : '';
  }

  return { request, unknownSessions, rows, snippetHtml, lineHtml, createSearch, status };
});
