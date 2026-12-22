// Loaded twice: as a <script> in sessions.html and as a module in the tests.
// The project has no bundler, and duplicating the filter to make it testable
// would be worse than this shim.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PickerFilter = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // globalThis, а не `root`: тот виден только внешней функции шима.
  const { vendorOf } = typeof module === 'object' && module.exports
    ? require('./vendors')
    : globalThis.Vendors;

  /**
   * Слова вендора для стога поиска: id и имя (`agy antigravity`), у вендора
   * без метки — пусто.
   */
  function vendorWords(row) {
    const v = vendorOf(row);
    return v.mark ? `${v.id} ${v.name.toLowerCase()}` : '';
  }

  // Префикс домашней директории Linux не участвует в поиске: иначе «home»
  // совпадает с каждой сессией под /home/<user>/.... Сам каталог проекта
  // `.../home` и ярлык с именем home по-прежнему находятся.
  function searchableCwd(cwd) {
    return String(cwd ?? '').replace(/^\/home(?=\/|$)/i, '');
  }

  /** Слова запроса: найтись обязано каждое, в любом порядке. */
  function words(q) {
    return q.split(/\s+/);
  }

  // Id участвует в отборе только началом, в отличие от имени и пути: он
  // длинный и случайный, и вхождение посередине давало бы ложные попадания.
  function matchesId(id, q) {
    return String(id ?? '').toLowerCase().startsWith(q);
  }

  /**
   * Раскладка ЙЦУКЕН → QWERTY, по позиции клавиши.
   *
   * Только буквы: знаки препинания сюда не входят намеренно. `.` → `/`
   * выглядит полезным для путей, но запрос из одной точки превратился бы в
   * запрос из одной косой черты — то есть нашёл бы каждый путь разом.
   */
  const PUNTO_RU = {
    й: 'q', ц: 'w', у: 'e', к: 'r', е: 't', н: 'y', г: 'u', ш: 'i', щ: 'o', з: 'p',
    ф: 'a', ы: 's', в: 'd', а: 'f', п: 'g', р: 'h', о: 'j', л: 'k', д: 'l',
    я: 'z', ч: 'x', с: 'c', м: 'v', и: 'b', т: 'n', ь: 'm',
    ё: '`', ж: ';', э: "'", б: ',', ю: '.', х: '[', ъ: ']',
  };

  /**
   * Запрос, переложенный из русской раскладки в латинскую, — или пустая
   * строка, если кириллицы в нём нет вовсе.
   *
   * Переводится **запрос**, а не строки списка: запрос один, строк сотни, и
   * перевод обратим. Обратной половины (латиница → кириллица) нет: кириллицы
   * в именах сессий и путях не бывает, а заведённая «на всякий случай» она
   * давала бы ложные попадания.
   */
  function puntoRu(q) {
    let has = false;
    let out = '';
    for (const ch of String(q ?? '')) {
      const mapped = PUNTO_RU[ch];
      if (mapped) has = true;
      out += mapped || ch;
    }
    return has ? out : '';
  }

  const PUNTO_EN = Object.fromEntries(Object.entries(PUNTO_RU).map(([ru, en]) => [en, ru]));

  /**
   * Запрос в другой раскладке, в обе стороны, посимвольно, — или пустая строка,
   * если переложить нечего. Только для поиска по транскриптам: в репликах есть
   * кириллица, поэтому там нужна и обратная половина, которой нет у puntoRu.
   * Пробелы не трогаются — число слов то же.
   */
  function swapLayout(q) {
    const low = String(q ?? '').toLowerCase();
    const out = Array.from(low, ch => PUNTO_RU[ch] || PUNTO_EN[ch] || ch).join('');
    return out === low ? '' : out;
  }

  function foldYo(text) {
    return text.replace(/ё/g, 'е');
  }

  /**
   * Единственный отбор по тексту на весь пикер: сессии, проекты и снимки.
   *
   * Запрос делится на слова по пробелам, и совпадение — когда найдено каждое.
   * Слово совпадает по «исходное ИЛИ переложенное» — иначе `home`, набранное
   * верно, перестало бы находить само себя. Три копии `includes(q)` тут и
   * были причиной завести общую функцию: перевод, положенный в две из трёх,
   * дал бы поиск, который работает в сессиях и молчит в снимках.
   *
   * `q` приходит уже приведённым к нижнему регистру и обрезанным — так его
   * готовят все три звонящих.
   *
   * «ё» сводится к «е» и в стогу, и в слове. Слово — после puntoRu: клавиша «ё»
   * это `` ` ``, и сведённое до перекладки легло бы в `t`.
   */
  function matchesText(text, q) {
    if (!q) return true;
    const hay = foldYo(String(text ?? '').toLowerCase());
    return words(q).every((word) => {
      if (hay.includes(foldYo(word))) return true;
      const punto = puntoRu(word);
      return Boolean(punto) && hay.includes(punto);
    });
  }

  function filterSessions(groups, query) {
    const q = String(query ?? '').trim().toLowerCase();
    if (!q) return groups;
    return groups
      // Имя окна в стоге третьим: `label` приходит из заголовка транскрипта, а
      // человек ищет сессию по тому имени, которым сам её завёл, — и оно живёт
      // только в заголовке окна (см. windowNameHtml). Комментарий — четвёртым,
      // и по той же причине, только сильнее: его человек пишет сам, своими
      // словами, то есть ровно теми, по которым потом и ищет.
      //
      // Имя zellij-сессии — пятым: оно стоит в строке подписью (zellijNameHtml),
      // а показанное обязано и находиться.
      //
      // Имя head-сессии — шестым и тем же текстом, каким оно стоит в подписи
      // (headNameHtml): `head:<имя>`. Запрос `head:` находит тогда всех детей
      // разом, а имя родителя — детей одного родителя. Без префикса у строки
      // без родителя: голое `head:` в стоге нашлось бы у каждой.
      //
      // Текст задачи вольта — седьмым: он стоит подписью после имени
      // (taskNameHtml), а показанное обязано и находиться.
      //
      // Каталог основного проекта у сессии из git worktree — восьмым: подпись
      // каталога у неё называет его, а не worktree (projectLine), а сам
      // worktree может лежать где угодно, и имени проекта в его пути нет.
      // Метка вендора — девятой и тем же словом, каким нарисована
      // (vendorNameHtml): запрос `codex` находит все codex-сессии разом. У
      // Claude в стоге пусто — метки у неё нет.
      //
      // Последний запрос человека и ответ агента — десятым и одиннадцатым: оба
      // стоят в строке и в её подсказке (rowTitle), а показанное обязано и
      // находиться. Выключенные колонки поиск не сужают: подсказка есть всегда.
      //
      // `?? ''` обязателен у всех: ни окна, ни комментария, ни zellij у строки
      // может не быть вовсе, и undefined уехало бы в стог словом, которое нашло бы
      // разом всю историю.
      .map(g => ({ ...g, sessions: g.sessions.filter((s) => {
        const hay = `${s.label} ${searchableCwd(s.cwd)} ${s.windowTitle ?? ''} ${s.comment ?? ''} ${s.zellij ?? ''} ${s.head ? `head:${s.head}` : ''} ${s.task?.text ?? ''} ${s.worktree ? searchableCwd(s.projectCwd) : ''} ${vendorWords(s)} ${s.agentPrompt ?? ''} ${s.agentDescription ?? ''}`;
        // По словам, а не всем запросом: одно слово может быть началом id,
        // остальные — из стога.
        return words(q).every(word => matchesText(hay, word) || matchesId(s.id, word));
      }) }))
      .filter(g => g.sessions.length > 0);
  }

  /**
   * Отбор проектов. Тот же searchableCwd, что и у сессий: `/home` из пути
   * выброшен, иначе «home» совпадает со всем сразу.
   *
   * Плоский список, а не группы: у проектов группировки нет — их порядок задаёт
   * агрегатор (свежие сверху), и переставлять его здесь незачем.
   */
  function filterProjects(rows, query) {
    const list = Array.isArray(rows) ? rows : [];
    const q = String(query ?? '').trim().toLowerCase();
    if (!q) return list;
    return list.filter(r => matchesText(`${r.label} ${searchableCwd(r.cwd)}`, q));
  }

  return { filterSessions, filterProjects, searchableCwd, matchesText, swapLayout };
});
