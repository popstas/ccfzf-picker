/** Справочник клавиш: то, что показывает модалка по кнопке `?` и по F1. */
// Loaded twice: as a <script> in sessions.html and as a module in the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.KeyReference = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // globalThis, а не `root`: тот виден только внешней функции шима, а внутрь
  // factory не передаётся.
  const hotkeyApi = typeof module === 'object' && module.exports
    ? require('./action-hotkey')
    : globalThis.ActionHotkey;

  const { BUILTIN_SHORTCUTS, CHAT_KEY, builtinGlyph, formatHotkey } = hotkeyApi;

  /**
   * Клавиши, которых нет и не может быть в `RESERVED_CODES`.
   *
   * Стрелки, Enter и Escape настроенному действию не достаются никогда:
   * `parseHotkey` принимает только буквы и цифры, и комбинации с этими
   * клавишами из конфига прийти не может вовсе. Поэтому список здесь второму
   * источнику правды не равен — разойтись ему не с чем.
   *
   * Мышь описана тут же, а не отдельной секцией: человек, открывший
   * справочник, ищет «как это сделать», а не «чем именно».
   */
  const NAVIGATION = [
    { key: '↑ / ↓', label: 'Move between rows' },
    { key: '← / →', label: 'Move between blocks (wide view)' },
    { key: 'Alt+← / Alt+→', label: 'Narrower / wider window (wide view, answers mode)' },
    { key: 'Alt+↑ / Alt+↓', label: 'Taller / shorter window (wide view, answers mode)' },
    { key: 'Enter', label: 'Open the selected row' },
    // Одной строкой на два входа: дело у них одно, а «клавиша — что делает»
    // с двумя записями читалось бы как два разных умения. Про Ctrl+клик на
    // macOS оговорки нет намеренно — там он уходит в контекстное меню, но
    // менеджера на маке нет вовсе, то есть строка эта верна ровно там, где
    // работает.
    { key: '^Enter or ^click', label: 'Open where the mouse is, no autoplacement' },
    // Tab и Enter одной строкой: Tab сам по себе только пишет `/p <проект> `,
    // а дело — новая сессия с промптом — делает Enter после набранного текста.
    // Предел промпта назван здесь же: обрезать его молча нельзя, а узнать о
    // нём человеку больше негде до первой отправки.
    { key: 'Tab, then Enter', label: 'Project row: type a prompt, start a new session with it (up to 8 KB)' },
    // Две роли на одной клавише названы одной строкой, а не двумя: строки
    // справочника читаются как «клавиша — что делает», и две записи про Esc
    // выглядели бы двумя разными клавишами. Порядок в строке — порядок
    // срабатывания.
    { key: 'Esc', label: 'Clear the search, then hide the picker' },
    // Оговорка «when it is not focused» не для полноты: без неё строка
    // обещала бы, что `/` — команда всегда, а в поле поиска это обычный знак,
    // с которого начинаются префиксы режимов.
    { key: '/', label: 'Back to the search box (when it is not focused)' },
    { key: '*words', label: 'Search what was said in Claude sessions (3+ characters)' },
    { key: 'F1 or ^?', label: 'This list' },
    { key: 'Shift+click', label: 'Mark seen or unread' },
    { key: 'Right click', label: 'Session menu' },
  ];

  /** Строка справочника. `taken` рисуется зачёркнутой. */
  function row(key, label, taken) {
    return { key, label, taken: taken === true };
  }

  /** Клавиши самого окна ввода: раздел справочника и подсказка знака «?» в нём. */
  function askKeys(model, modifiers, strongModel) {
    // Без кнопки (мак, телефон, свой `ask.modifiers`) пресеты про неё молчат.
    const answer = (modifiers || []).some(m => m.answer);
    return [
      row('Enter', 'Start a session with the task'),
      ...(model ? [row('Ctrl+Enter', `Start it on ${model}`)] : []),
      ...(strongModel ? [row('Ctrl+Shift+Enter', `Start it on ${strongModel}`)] : []),
      row('Shift+Enter', 'New line'),
      row('/', 'Suggest a skill of the project (Tab or Enter inserts)'),
      row('@', 'Mention a live session (Tab or Enter inserts)'),
      row('Esc', 'Close the open list, then hide (the text is kept)'),
      row('Alt+P', 'Change the project'),
      ...(modifiers || []).filter(m => m.key).map(m => row(m.key, m.name)),
      row('Ctrl+N', 'Only create-task'),
      row('Ctrl+B', answer ? 'Only background and answer' : 'Only background'),
      row('Ctrl+F', answer ? 'All toggles except answer' : 'All toggles'),
      row('Ctrl+D', 'Default toggles'),
      row('Ctrl+O', answer ? 'Only autoclose, background and answer' : 'Only autoclose and background'),
    ];
  }

  /** Задана ли клавиша: пусто — встроенная (её отсюда не видно), `none` — выключена. */
  function bound(value) {
    return typeof value === 'string' && value.trim() !== '' && value.trim().toLowerCase() !== 'none';
  }

  /**
   * Секции справочника.
   *
   * Встроенные клавиши берутся из `BUILTIN_SHORTCUTS` и только оттуда:
   * переписанные здесь заново, они разошлись бы с обработчиком молча — окно
   * обещало бы клавишу, которую никто не слушает. По этой же причине условие
   * показа `^R` приезжает в таблице признаком (`needsAnswers`), а не
   * пересказывается тут своими словами.
   *
   * Пустая секция не возвращается вовсе: заголовок без строк обещает то,
   * чего нет.
   */
  function buildKeyReference(opts) {
    const o = opts || {};
    const actions = Array.isArray(o.actions) ? o.actions : [];
    const projects = Array.isArray(o.projects) ? o.projects : [];
    const taken = Array.isArray(o.hotkeysTaken) ? o.hotkeysTaken : [];
    // Признак «клавиша не встала» приезжает по каталогу проекта — тем же
    // ключом, каким его метит markHotkeysTaken.
    // Как в markHotkeysTaken: запись с клавишей метит только её — отказ по
    // паре с Shift или Win не перечёркивает рабочую клавишу проекта.
    const isTaken = p => taken.some(e => (e || {}).cwd && e.cwd === p.cwd
      && (!e.hotkey || e.hotkey === p.hotkey));

    const shown = BUILTIN_SHORTCUTS.filter(s => !s.needsAnswers || o.answersHere === true);
    const sections = [
      {
        title: 'Session',
        rows: [
          ...shown.filter(s => s.action).map(s => row(builtinGlyph(s.code), s.label)),
          ...(bound(o.closeSessionKey) ? [row(formatHotkey(o.closeSessionKey), 'Close session')] : []),
        ],
      },
      {
        title: 'Modes',
        rows: shown.filter(s => !s.action).map(s => row(builtinGlyph(s.code), s.label)),
      },
      // С `sessionCtrlClick: answer` Ctrl+клик ведёт в Answer — строка остаётся про Ctrl+Enter.
      { title: 'Navigation', rows: NAVIGATION.map(n => row(o.ctrlClickAnswer && n.key === '^Enter or ^click' ? '^Enter' : n.key, n.label)) },
      {
        // Только там, где режим есть (Windows).
        title: 'Answers mode',
        rows: o.answersHere === true ? [
          ...(o.annotateKey ? [row(formatHotkey(o.annotateKey), 'Comment on selection / own answer')] : []),
          row('^Enter', 'Send and wait for the reply here'),
          row('^= / ^-', 'Text size'),
          row('^0', 'Default text size'),
          row('^↑ / ^↓', 'Older / newer answer of the session'),
          row('?', 'Ask for details on the current question or selected text'),
          row('⇧Q', 'False call: mark seen and save the text'),
          row('⇧ + choice', 'Mark the answer: the agent should have decided it'),
          ...(o.taskStatus ? [row('t', 'Task status: detect or save it')] : []),
        ] : [],
      },
      {
        // Окно картинок и markdown: открывается кликом по пути в Answer.
        title: 'View window',
        rows: o.answersHere === true ? [
          row('^= / ^- / ^wheel', 'Zoom: text size or picture'),
          row('^0', 'Default zoom'),
          row('Alt+arrows', 'Resize the window'),
          row('Esc', 'Close'),
        ] : [],
      },
      {
        // Переписка сессий: на маке и телефоне окна нет.
        title: 'Messages window',
        rows: o.chatHere === true ? [
          ...(o.chatKeyFree ? [row(formatHotkey(CHAT_KEY), 'Open (from the list)')] : []),
          row('↑ / ↓', 'Previous / next pair'),
          row('^F', 'Search'),
          row('^= / ^- / ^wheel', 'Text size'),
          row('^0', 'Default text size'),
          row('Alt+arrows', 'Resize the window'),
          row('Esc', 'Clear search, then close'),
        ] : [],
      },
      {
        // Окно быстрого ввода задачи — пара Win проектного хоткея, только Windows.
        title: 'Task window',
        rows: o.answersHere === true ? [
          row('Win+project hotkey', 'Open the task window of that project; press again to hide'),
          ...askKeys(o.askModel, o.askModifiers, o.askStrongModel),
        ] : [],
      },
      {
        // Действие без клавиши живёт только пунктом меню `^K`: строка о нём в
        // справочнике клавиш обещала бы клавишу, которой нет.
        title: 'Custom actions',
        rows: actions
          .filter(a => a && typeof a.hotkey === 'string' && a.hotkey.trim())
          .map(a => row(formatHotkey(a.hotkey), a.label || a.id || '')),
      },
      {
        // Отдельной секцией, потому что отличие настоящее: эти работают и
        // тогда, когда окна на экране нет вовсе.
        title: 'Global (work while the picker is hidden)',
        rows: [
          // Пустое поле значит «взять встроенное», а встроенное живёт в Rust,
          // где видно систему, и отсюда его не назвать. Показать пустую
          // клавишу — соврать точнее, чем промолчать. `none` — клавиша
          // выключена: строки про неё нет, как и про пустую.
          ...(bound(o.hotkey)
            ? [row(formatHotkey(o.hotkey), 'Show the picker')] : []),
          ...(bound(o.projectsHotkey)
            ? [row(formatHotkey(o.projectsHotkey), 'Show the picker on projects')] : []),
          ...(bound(o.tileHotkey)
            ? [row(formatHotkey(o.tileHotkey), 'Tile the windows on this machine')] : []),
          ...(bound(o.groupTileHotkey)
            ? [row(formatHotkey(o.groupTileHotkey), 'Lay out the head session group')] : []),
          ...(bound(o.historyHotkey)
            ? [row(formatHotkey(o.historyHotkey), 'Show the picker on history')] : []),
          ...(bound(o.answersHotkey)
            ? [row(formatHotkey(o.answersHotkey), 'Show the picker on answers')] : []),
          // Проектные хоткеи приезжают ответом агрегатора, а не из конфига:
          // список живёт у windows11-manager. Не вставшая клавиша остаётся в
          // списке зачёркнутой — убери её, и человек не отличит «не
          // настроено» от «отобрал сосед по системе», а это расследование
          // однажды заняло полдня.
          ...projects
            .filter(p => p && typeof p.hotkey === 'string' && p.hotkey.trim())
            .map(p => row(formatHotkey(p.hotkey), p.label || p.cwd || '', isTaken(p))),
        ],
      },
    ];
    return sections.filter(s => s.rows.length);
  }

  return { buildKeyReference, askKeys };
});
