// Loaded twice: as a <script> in settings.html and as a module in the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SettingsForm = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // globalThis, а не `root`: тот виден только внешней функции шима, а внутрь
  // factory не передаётся.
  const hotkeyApi = typeof module === 'object' && module.exports
    ? require('./action-hotkey')
    : globalThis.ActionHotkey;
  const vendorsApi = typeof module === 'object' && module.exports
    ? require('./vendors')
    : globalThis.Vendors;
  const askApi = typeof module === 'object' && module.exports
    ? require('./picker-ask')
    : globalThis.PickerAsk;

  const ZONE_HINT = 'The window opens in this FancyZones zone, and Alt+arrows do not resize it. '
    + 'Needs windows11-manager on this machine.';

  /** Копия `zoneOr` из config-shape.js, которую окно настроек не грузит; `null` — не зона. */
  function zoneOf(raw) {
    const m = typeof raw === 'string' && raw.match(/^\s*([1-9]\d*)\s*[-:,]\s*([1-9]\d*)\s*$/);
    return m ? `${m[1]}-${m[2]}` : null;
  }

  /** «A», «A and B», «A, B and C». */
  function joinNames(names) {
    return names.length < 2
      ? names.join('')
      : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  }

  /**
   * Страницы настроек и поля на них.
   *
   * Одна таблица на всё: по ней страница рисуется, по ней же собирается патч.
   * Поле, попавшее на две страницы, означало бы два источника правды для
   * одного ключа — сохранив одну страницу, человек молча откатил бы вторую;
   * это сторожит тест.
   *
   * `id` поля — это путь в конфиге через точку. Разбор пути тут же, ниже:
   * заводить ради двух уровней вложенности схему было бы дороже.
   *
   * Страница `columns` полей не имеет: она правит ui.json, а не config.yaml, и
   * рисуется своим кодом в settings.html — таблицей галок по двум осям.
   */
  /**
   * Размеры окна на выбор, одним списком на все четыре стороны.
   *
   * Ноль — «встроенный размер», то есть 900×640 из `tauri.conf.json` в узкой
   * раскладке и зажатые по экрану 1400×900 в широкой. Он первым и он же
   * умолчание: ключа в `config.yaml` у большинства нет вовсе, и список,
   * начинающийся с доли экрана, обещал бы, что размер уже настроен.
   *
   * Доли считаются от экрана, а не от встроенного размера: вопрос у человека
   * не «во сколько раз больше», а «сколько сессий влезет», и на разных
   * машинах ответ разный. Считает их Rust (`wanted_size` в main.rs) — у окна
   * нет декораций, и `window.resizeTo` на нём не работает вовсе.
   *
   * Пять долей, а не десять: список, по которому надо водить глазами, хуже
   * короткого, а разницу между 80% и 85% на глаз не увидеть. 100 — тоже доля
   * экрана (`scale_axis` в Rust), а не `set_fullscreen`: панель задач и вырез
   * у Mac никуда не деваются, окно просто занимает весь оставшийся прямоугольник.
   *
   * Значение вне этого списка — пиксели, ≥101 (см. `normalizePickerSize` в
   * config-shape.js) — задаются не радиокнопкой, а соседним числовым полем;
   * это уже не выбор из перечисленных долей, и лишнего пункта список ради
   * него не заводит.
   */
  const SIZE_CHOICES = [
    { value: 0, label: 'Default' },
    { value: 50, label: '50%' },
    { value: 65, label: '65%' },
    { value: 80, label: '80%' },
    { value: 95, label: '95%' },
    { value: 100, label: '100%' },
  ];

  /**
   * Выбор нижней границы ширины ответов: `SIZE_CHOICES` плюс «No limit» сразу
   * после Default. Её умолчание — 1080 пикселей, а «нет» в конфиге пишут как
   * 1 (долей), и поле пикселей числа 1-100 не принимает вовсе, так что без
   * своей радиокнопки снять границу из окна настроек было бы нечем. У верхней
   * границы своей кнопки нет: её Default и есть «границы нет», а `100%` —
   * обычная доля.
   */
  const BOUND_CHOICES = limit => [
    SIZE_CHOICES[0],
    { value: limit, label: 'No limit' },
    ...SIZE_CHOICES.slice(1).filter(o => o.value !== limit),
  ];

  /** Чем открывать картинку или md из Answer и по `--view` (Rust, `wants_view`). */
  const VIEW_WITH = [
    { value: 'view', label: 'View window' },
    { value: 'peek', label: 'PowerToys Peek' },
  ];

  /**
   * Что умеет клик по иконке трея.
   *
   * Вторая половина таблицы `TRAY_CLICK_ACTIONS` из `src-tauri/src/main.rs`:
   * решает по значению Rust, а показывает список окно настроек, и общего кода
   * между ними нет. Согласие держит `test/tray-actions.test.js` — тем же
   * приёмом, что у `MODE_MENU`/`PREFIXES` и у `terminal_name`.
   *
   * Разойдись они — окно предложило бы действие, которого Rust не знает, и
   * клик молча делал бы умолчание. Ни ошибки, ни следа: ответа у нажатия нет.
   */
  /**
   * Что делает выбор проекта — список для двух выпадашек.
   *
   * Вторая половина таблицы `PROJECT_OPEN_ACTIONS` из `src-tauri/src/main.rs`:
   * там она же решает по значению, здесь — показывает человеку. Согласие
   * держит `test/project-open-actions.test.js`, тем же приёмом, что и у
   * действий трея: общего кода между двумя языками нет.
   *
   * Умолчания у двух полей разные и живут у самих полей, а не здесь: строку
   * проекта выбирают глазами и просят ею начать работу (`new`), хоткей жмут
   * вслепую, чтобы вернуться туда, где работа идёт (`focus`).
   */
  /** Что делать после отправленного ответа (`answersAfterSend`). */
  const ANSWERS_AFTER_SEND = [
    { value: 'next', label: 'Go to the next waiting session' },
    { value: 'close', label: 'Close the window' },
    { value: 'stay', label: 'Stay on this session' },
  ];

  /** Как статус задачи виден в строке списка (`taskStatusList`). */
  const TASK_STATUS_LIST = [
    { value: 'name', label: 'Label after the name' },
    { value: 'answer', label: 'After the project name' },
    { value: 'bar', label: 'Colour bar only' },
  ];

  const PROJECT_OPEN_ACTIONS = [
    { value: 'new', label: 'Always start a new session' },
    { value: 'focus', label: 'Raise the last session of the project if it is open' },
  ];

  /**
   * Тема обоих окон.
   *
   * Вторая половина списка `THEMES` из `frontend-src/config-shape.js`;
   * сверяет их вместе с подписями `test/theme.test.js`. `system` стоит
   * первым не по алфавиту, а потому что это умолчание.
   */
  const CONTEXT_UNITS = [
    { value: 'tokens', label: 'Tokens (243k)' },
    { value: 'percent', label: 'Percent (24%)' },
  ];

  const THEMES = [
    { value: 'system', label: 'As system' },
    { value: 'dark', label: 'Dark' },
    { value: 'light', label: 'Light' },
  ];

  // Вторая половина `TRAY_ICON_COLORS` из main.rs; сверяет `test/theme.test.js`.
  const TRAY_ICON_COLORS = [
    { value: 'system', label: 'As system' },
    { value: 'white', label: 'White' },
    { value: 'black', label: 'Black' },
  ];

  // Вторые половины `AUTOPILOT_MARKS`, `AUTOPILOT_MARK_FOR`, `STEP_STRIPS` и `SESSION_CLICKS`
  // из config-shape.js.
  const AUTOPILOT_MARKS = [
    { value: 'always', label: 'Always, after the name' },
    { value: 'hoverName', label: 'On hover, after the name' },
    { value: 'hoverTime', label: 'On hover, after the time' },
    { value: 'never', label: 'Never' },
  ];
  const AUTOPILOT_MARK_FOR = [
    { value: 'autopilot', label: 'Sessions on autopilot (crossed-out person)' },
    { value: 'manual', label: 'Sessions without autopilot (person)' },
  ];
  const STEP_STRIPS = [
    { value: 'top', label: 'Top edge' },
    { value: 'left', label: 'Left edge' },
    { value: 'right', label: 'Right edge' },
    { value: 'line', label: 'Under the step line' },
    { value: 'bottom', label: 'Bottom edge' },
  ];
  const SESSION_CLICKS = [
    { value: 'terminal', label: 'Show the session' },
    { value: 'answer', label: 'Open Answer' },
  ];

  // Вторая половина `GROUP_SESSIONS` из config-shape.js.
  const GROUP_SESSIONS = [
    { value: 'machine', label: 'By machine' },
    { value: 'projectType', label: 'By project type' },
    { value: 'status', label: 'By status' },
  ];

  // Вторая половина `VENDOR_MARKS` из config-shape.js.
  const VENDOR_MARKS = [
    { value: 'icon', label: 'Vendor icon' },
    { value: 'text', label: `Word (${vendorsApi.marked().map(v => v.id).join(', ')})` },
  ];

  /**
   * Редакторы, которые пикер знает по имени, — в порядке автовыбора.
   *
   * Список и порядок — у `KNOWN` в editor.rs, он и ищет их на машине; здесь
   * только подписи для выпадашки. Сверяет их test/settings-form.test.js:
   * разойдись списки, выпадашка предлагала бы редактор, которого Rust не
   * знает, и выбор молча уходил бы в «other».
   */
  const EDITORS = [
    { value: 'zed', label: 'Zed' },
    { value: 'vscode', label: 'VS Code' },
    { value: 'cursor', label: 'Cursor' },
  ];

  /**
   * Какой пункт выпадашки редакторов отвечает значению `editor`: `auto`,
   * один из `EDITORS` или `other`. Считается по значению, а не хранится
   * рядом — то же правило, что у пресетов терминала (`matchPreset`).
   * `code` — имя CLI у VS Code, Rust читает его так же.
   */
  function matchEditor(value) {
    const v = String(value == null ? '' : value).trim().toLowerCase();
    if (!v) return 'auto';
    const id = v === 'code' ? 'vscode' : v;
    return EDITORS.some(e => e.value === id) ? id : 'other';
  }

  const TRAY_ACTIONS = [
    { value: 'sessions', label: 'Show the picker' },
    { value: 'projects', label: 'Show the picker on projects' },
    { value: 'tile', label: 'Tile the windows on this machine' },
  ];

  const PAGES = [
    {
      id: 'general',
      title: 'General',
      fields: [
        { id: 'sshHost', label: 'Host with sessions', type: 'text',
          hint: 'Any form ssh understands. Without it there is nowhere to get the list from.' },
        { id: 'localSource', label: 'Also show sessions from this machine', type: 'bool',
          default: true,
          hint: 'Runs ccfzf here, without ssh. On by default. Linux and macOS only: turn it off on Windows.' },
        // Не поле конфига, а помощник к двум следующим: подставляет в них
        // путь и аргументы разом. Своего ключа у него нет намеренно — второй
        // источник правды разошёлся бы с полями, которые правят руками, и
        // выпадашка обещала бы iTerm2 там, где в поле стоит kitty. Что выбрано,
        // считается обратно по содержимому полей (`matchPreset`).
        { id: 'terminalPreset', label: 'Terminal preset', type: 'preset',
          hint: 'Fills in the path and the arguments below. '
            + 'The arguments differ per terminal, so pick one before editing by hand. '
            + 'On Windows, claude-wt sessions are opened by windows11-manager: '
            + 'its terminal is set by claudeWt.terminal in its config.' },
        { id: 'terminal.file', label: 'Terminal', type: 'text' },
        { id: 'terminal.args', label: 'Terminal arguments', type: 'lines',
          hint: 'One per line — a comma occurs inside the arguments themselves.' },
        { id: 'projectOpenAction', label: 'Enter on a project', type: 'choice',
          default: 'new', options: PROJECT_OPEN_ACTIONS,
          hint: 'Raising needs an open window of that project on this machine; '
            + 'without one the picker starts a new session.' },
        { id: 'onlyLive', label: 'Only running sessions', type: 'bool', default: true },
        { id: 'searchDesktop', label: 'Search Claude Desktop sessions', type: 'bool', default: true,
          hint: 'Off: searching and modes like /h skip Claude Desktop sessions; '
            + 'the list itself follows the "claude desktop" toggle.' },
        { id: 'groupSessions', label: 'Group active sessions', type: 'choice',
          default: 'machine', options: GROUP_SESSIONS,
          hint: 'By project type: work, home, other types and untyped; types live in claudeWt.projects of '
            + 'windows11-manager, set them with Type in the ^K menu. By status: whose turn it is. '
            + 'Drag a group header to change the order of the groups.' },
        { id: 'hideOnBlur', label: 'Hide the window when it loses focus', type: 'bool', default: true },
        { id: 'listPersistent', label: 'Keep the list open after opening a session', type: 'bool', default: false,
          hint: 'Esc and the hotkey still close it.' },
        { id: 'listReopen', label: 'Reopen after restart', type: 'bool', default: false,
          hint: 'Opens the list again without taking focus, if it was open. '
            + 'Needs “Keep the list open after opening a session”.' },
        { id: 'listZoneOpen', label: 'Open in a fixed zone', type: 'bool', default: false, os: 'windows',
          hint: ZONE_HINT },
        { id: 'listZone', label: 'Zone (monitor-position)', type: 'text', zone: true, default: '1-1', os: 'windows' },
        { id: 'backgroundRefresh', label: 'Keep polling while the window is closed', type: 'bool',
          default: true,
          hint: 'Keeps the aggregator dump fresh: the openHASP panel lives off it.' },
        { id: 'caps.reptyr', label: 'Allow moving the process (reptyr)', type: 'bool' },
        { id: 'caps.takeover', label: 'Allow taking a session over', type: 'bool' },
        { id: 'windowHost', label: 'Name of this machine', type: 'text',
          hint: 'Matches the host on a session window — Enter raises it.' },
      ],
    },
    {
      id: 'stale',
      title: 'Dim stale sessions',
      fields: [
        { id: 'stale.enabled', label: 'Dim stale sessions and projects',
          type: 'bool', default: false },
        { id: 'stale.sessionHours', label: 'Sessions become stale after, hours',
          type: 'number', default: 2 },
        { id: 'stale.compactMinutes', label: 'Compacted sessions become stale after, minutes',
          type: 'number', default: 10,
          hint: 'Counted from /compact, for a session nobody has continued since.' },
        { id: 'stale.projectHours', label: 'Projects become stale after, hours',
          type: 'number', default: 24 },
        { id: 'stale.opacity', label: 'Stale opacity', type: 'range', default: 0.5,
          min: 0.1, max: 1, step: 0.1,
          hint: 'From 0.1 (very dim) to 1.0 (fully opaque).' },
      ],
    },
    // Пороги подсветки процента контекста в колонке usage. Своя вкладка по
    // примеру `stale`: Columns рисуется таблицей ui.json и полей не носит, а
    // здесь правится config.yaml. Умолчания — те же, что в config-shape.js.
    {
      id: 'context',
      title: 'Context highlight',
      fields: [
        { id: 'contextUnit', label: 'Show context as', type: 'choice', default: 'tokens',
          options: CONTEXT_UNITS,
          hint: 'The colour follows tokens either way.' },
        { id: 'contextTokenLevels.bright', label: 'Light text from, k tokens', type: 'number',
          default: 150, hint: 'Context in thousands of tokens. 0 turns the step off.' },
        { id: 'contextTokenLevels.warn', label: 'Yellow from, k tokens', type: 'number', default: 200 },
        { id: 'contextTokenLevels.hot', label: 'Orange from, k tokens', type: 'number', default: 300,
          hint: 'Each step must be higher than the one before it.' },
        { id: 'contextLevels.bright', label: 'Light text from, %', type: 'number', default: 15,
          hint: 'Only for sessions without a token count (an older ccfzf). Percent of the window.' },
        { id: 'contextLevels.warn', label: 'Yellow from, %', type: 'number', default: 20 },
        { id: 'contextLevels.hot', label: 'Orange from, %', type: 'number', default: 30,
          hint: 'Each step must be higher than the one before it.' },
        // Не порог контекста, а соседний вопрос той же колонки usage — таймер
        // кеша. Своей вкладки на одно поле не заводим.
        { id: 'cacheWarnMinutes',
          label: 'Blink the taskbar button before the cache expires, minutes',
          type: 'number', default: 10,
          hint: '0 turns it off. WezTerm windows on machines running windows11-manager.' },
      ],
    },
    // Автокомпакт — своей вкладкой: поля об одном режиме, и сам режим
    // шлёт текст в окна сессий, то есть искать его выключатель должно быть
    // легко. Умолчания — те же, что в config-shape.js и auto_compact.rs.
    {
      id: 'autocompact',
      title: 'Auto-compact',
      fields: [
        { id: 'autoCompact.enabled', label: 'Compact idle sessions before the prompt cache expires',
          type: 'bool', default: false,
          hint: 'Sends /compact once per idle to a session in a WezTerm window on this machine, '
            + 'so the compaction reads a warm cache. Turn it off for one session with '
            + 'Auto-compact in the ^K menu.' },
        { id: 'autoCompact.threshold', label: 'Context used at least, %', type: 'number', default: 16 },
        { id: 'autoCompact.after', label: 'Idle for, minutes', type: 'number', default: 58,
          hint: 'From 1 to 59: after an hour the cache is gone and compacting saves nothing.' },
        { id: 'autoCompact.extend', label: 'Keep child sessions warm instead of compacting them',
          type: 'bool', default: false,
          hint: 'While a parent session up the head tree is live and not dimmed, types "." '
            + 'into the idle child session to refresh its prompt cache. Needs Auto-compact on.' },
        { id: 'autoCompact.extendParents', label: 'Keep parent sessions warm while their children are working',
          type: 'bool', default: false,
          hint: 'While a session down the head tree is running a turn or a background command, types "." '
            + 'into the idle parent session to refresh its prompt cache. Stops when that child has been '
            + 'silent for the "dim stale" hours. Needs Auto-compact on.' },
        { id: 'autoCompact.extendAll', label: 'Global Auto extend', type: 'bool', default: false,
          hint: 'Send "." after 52 idle minutes to remote Claude Code sessions except snoozed or dimmed ones. '
            + 'Needs Auto-compact on. Without your input, Telegram alerts you after 3 hours '
            + 'and Global Auto extend stops after 12 hours.' },
        { id: 'autoCompact.extendAfter', label: 'Send "." after idle for, minutes', type: 'number', default: 52,
          hint: 'From 1 to 55 for manual, child and parent timers. Global Auto extend always uses 52.' },
        { id: 'autoCompact.extendThreshold', label: 'Send "." from context used, %', type: 'number', default: 10,
          hint: 'Below the compact threshold a session only gets "." and is never compacted.' },
        { id: 'autoCompact.beforeRun', label: 'Compact before running a plan, from (tokens)', type: 'number', default: 250000,
          hint: 'When you answer yes to a plan in Answer and it carries a prompt to continue after compacting, '
            + '/compact goes first. 0 turns this off; Auto-compact above need not be on.' },
      ],
    },
    // Строка внизу пикера: блоки слева и usage лимитов Claude. Выключатели
    // лежат в config.yaml, а не в ui.json, сознательно — см. `statusline` в
    // config-shape.js; меняются на месте по `config-changed`.
    {
      id: 'statusline',
      title: 'Statusline',
      fields: [
        { id: 'statusline.sortControl', label: 'Show the sort switch', type: 'bool', default: true },
        { id: 'statusline.menuHint', label: 'Show the session menu hint', type: 'bool', default: true },
        { id: 'claudeUsageUrl', label: 'Claude usage URL', type: 'text',
          hint: 'A JSON with fiveHour and weekly limits, fetched every minute. '
            + 'Shown on the left: 5h used, pace offset, time to reset; week used and pace offset in days. '
            + 'Empty — no usage block.' },
      ],
    },
    {
      id: 'window',
      title: 'Window popup',
      fields: [
        // Первым полем вкладки: вопрос «каким видеть окно» начинается с
        // темы, а не с размера. Правит она обе страницы разом — и пикер, и
        // это самое окно настроек.
        { id: 'theme', label: 'Theme', type: 'choice', default: 'system',
          options: THEMES,
          hint: 'As system follows the desktop theme.' },
        { id: 'trayIconColor', label: 'Tray icon', type: 'choice', default: 'system',
          options: TRAY_ICON_COLORS,
          hint: 'As system follows the taskbar (the menu bar on a Mac), not the theme above.' },
        { id: 'vendorMark', label: `Mark ${joinNames(vendorsApi.marked().map(v => v.name))} sessions with`, type: 'choice',
          default: 'icon', options: VENDOR_MARKS,
          hint: 'The mark stands after the session name in the list.' },
        { id: 'sessionClick', label: 'Click on a session', type: 'choice',
          default: 'terminal', options: SESSION_CLICKS,
          hint: 'Answer is Windows only; a row without it opens as before.' },
        { id: 'sessionCtrlClick', label: 'Ctrl+click on a session', type: 'choice',
          default: 'terminal', options: SESSION_CLICKS,
          hint: '“Show the session” here opens it on the display under the mouse.' },
        { id: 'pickerSize.narrow.width', label: 'List width', type: 'size',
          options: SIZE_CHOICES },
        { id: 'pickerSize.narrow.height', label: 'List height', type: 'size',
          options: SIZE_CHOICES,
          hint: 'A share of the screen fits more sessions on a big display. '
            + 'Default is the built-in size, the same on every screen.' },
        { id: 'pickerSize.wide.width', label: 'Wide mode width', type: 'size',
          options: SIZE_CHOICES },
        { id: 'pickerSize.wide.height', label: 'Wide mode height', type: 'size',
          options: SIZE_CHOICES,
          hint: 'Wide mode is the one Ctrl+F switches to.' },
        // После полей размера, не на отдельной странице: подложка отвечает
        // на тот же вопрос «каким видеть окно», что и сам размер. Ставит её
        // нативное окно (`scrim.rs`), а не страница — эти два поля решают
        // только, звать ли его, порознь для каждой раскладки.
        { id: 'scrim.narrow', label: 'Dim the desktop behind the list', type: 'bool' },
        { id: 'scrim.wide', label: 'Dim the desktop behind the wide view', type: 'bool' },
        { id: 'showOnActiveDisplay', label: 'Show on active display', type: 'bool',
          hint: 'Off — the picker always opens on the main display. '
            + 'On — on the display where the mouse pointer is.' },
        // Соседняя галка, но не половинка предыдущей: та про окно списка, эта
        // про окно терминала. Независимы намеренно — вопросы разные.
        { id: 'openOnActiveDisplay', label: 'Open sessions on active display', type: 'bool',
          hint: 'On — a session opened from the list lands on the display where '
            + 'the mouse pointer is. The window manager on that machine places it, '
            + 'so this needs one: on a Mac the picker opens the terminal itself '
            + 'and cannot move its window.' },
      ],
    },
    { id: 'columns', title: 'Columns', fields: [
      // Рисует его строка autopilot таблицы (axesTableHtml), а не fieldHtml.
      { id: 'autopilotMark', label: 'Autopilot mark in the list', type: 'choice',
        default: 'always', options: AUTOPILOT_MARKS },
      // Под таблицей. Вторым: первое поле берёт строка autopilot.
      { id: 'letters.keepMinutes', label: 'Show letters in the list for, minutes', type: 'number', default: 60,
        hint: 'How long envelopes and the last letter stay after a session wrote or got a letter. 1 to 1440.' },
      // Тоже под таблицей и третьим: первые два берутся по номеру.
      { id: 'autopilotMarkFor', label: 'Show the autopilot mark on', type: 'choice',
        default: 'autopilot', options: AUTOPILOT_MARK_FOR },
      // Четвёртым, под таблицей.
      { id: 'stepStrip', label: 'Step progress bar', type: 'choice', default: 'bottom', options: STEP_STRIPS,
        hint: 'Where the list shows the bar of task steps. The steps column turns it on and off.' },
      // Пятым–седьмым, под таблицей: пороги показа и подсветки колонки prompts.
      { id: 'prompts.showFrom', label: 'Show prompts from', type: 'number', default: 10,
        hint: 'Hide the message count below this number in the list and Answer. 0 shows every session.' },
      { id: 'prompts.warn', label: 'Prompts yellow from', type: 'number', default: 30,
        hint: '0 turns yellow highlight off.' },
      { id: 'prompts.hot', label: 'Prompts red from', type: 'number', default: 50,
        hint: '0 turns red highlight off. Must be higher than yellow when both are set.' },
    ] },
    // Полей у неё нет по той же причине, что и у `columns`: правит она
    // ui.json, а не config.yaml, и рисуется своим кодом в settings.html —
    // таблицей панелей широкого режима.
    { id: 'panels', title: 'Layout panels', fields: [] },
    {
      id: 'hotkeys',
      title: 'Hotkeys',
      fields: [
        // Подсказки — только про то, что клавиша делает: «Default: …» дописывает
        // страница по ответу `hotkey_defaults`, своё на каждой системе.
        { id: 'hotkey', label: 'Show the picker', type: 'hotkey',
          hint: 'Click the field and press the combination.' },
        { id: 'projectsHotkey', label: 'Show the picker on projects', type: 'hotkey',
          hint: 'Opens the picker on the projects list.' },
        { id: 'tileHotkey', label: 'Tile the windows on this machine', type: 'hotkey',
          hint: 'Asks the window tracker for the tile layout, in the order of this list.' },
        { id: 'groupTileHotkey', label: 'Lay out the head session group', type: 'hotkey',
          hint: 'Asks the window manager to put a head session and its children into their zones. '
            + 'Not supported on a Mac.' },
        { id: 'historyHotkey', label: 'Show the picker on history', type: 'hotkey',
          hint: 'Opens the picker on the session history.' },
        // Режим ответов живёт на windows11-manager своей машины, поэтому клавиша
        // только на Windows.
        { id: 'answersHotkey', label: 'Show the picker on answers', type: 'hotkey',
          hint: 'Answer a session\'s questions without raising its window. Not supported on a Mac.' },
        // Не глобальная: слушает её само окно в режиме ответов.
        { id: 'annotateKey', label: 'Comment or own answer in answers', type: 'hotkey',
          hint: 'Works inside the picker only: in answers mode, comments on the selected text, or writes your own answer when nothing is selected.' },
        // Не глобальная: слушает её само окно списка пикера.
        { id: 'closeSessionKey', label: 'Close the selected session', type: 'hotkey',
          hint: 'Works inside the picker list: closes the highlighted session (including under the mouse).' },
        // Действие проектных клавиш стоит здесь, а не рядом с «Enter on a
        // project» на General, по тому же правилу, по какому здесь же живут
        // жесты мыши: действие принадлежит тому, чем его вызывают. Сами
        // клавиши задаются не тут — их называет `claudeWt.projects` у
        // windows11-manager, и пикер только вешает присланный список.
        { id: 'projectHotkeyAction', label: 'Per-project hotkey', type: 'choice',
          default: 'new', options: PROJECT_OPEN_ACTIONS,
          hint: 'The keys themselves come from the window manager config.' },
        // Текстом, а не списком: ключ принимает и полные имена вроде
        // `claude-sonnet-5-5`. Типа `hotkey` у поля нет намеренно —
        // `GLOBAL_HOTKEYS` отбирает по типу, а это не комбинация клавиш.
        { id: 'projectHotkeyShiftModel', label: 'Model for Shift + per-project hotkey', type: 'text',
          hint: 'E.g. sonnet. Shift + a project key opens a new session on this model. '
            + 'On Windows, Ctrl+Enter in the task window starts the task on it. Empty — no such keys.' },
        { id: 'projectHotkeyBackupModel', label: 'Backup model', type: 'text',
          hint: 'Used instead of the model above when that one is already the default on the session host '
            + '(model in ~/.claude/settings.json). E.g. sonnet. Empty — no replacement.' },
        // Мышь стоит рядом с клавишами намеренно: вкладка отвечает на вопрос
        // «чем вызвать пикер», и клик по иконке — тот же вопрос. Полями типа
        // `hotkey` они при этом не являются, и `GLOBAL_HOTKEYS` отбирает
        // список по типу — иначе форма проверяла бы `tile` на занятую
        // комбинацию и на совпадение с хоткеем.
        { id: 'trayClickAction', label: 'Click on the tray icon', type: 'choice',
          default: 'sessions', options: TRAY_ACTIONS },
        { id: 'trayMiddleClickAction', label: 'Middle click on the tray icon', type: 'choice',
          default: 'tile', options: TRAY_ACTIONS,
          hint: 'Right click opens the tray menu and cannot be reassigned.' },
      ],
    },
    // Как ведёт себя и выглядит режим ответов (решение Стаса 12.12), включая
    // размер его рамы (11.12 — переехал сюда из Window popup). Клавиши режима
    // остаются в Hotkeys.
    {
      id: 'answers',
      title: 'Answers',
      fields: [
        // Своя рама режима ответов (решение Стаса 11.12: размер — на Answers).
        // Alt+стрелки в нём пишут эти поля, и без них autosave формы ничего не
        // знал бы о половине `answers`.
        { id: 'pickerSize.answers.width', label: 'Answers width', type: 'size',
          options: SIZE_CHOICES,
          hint: 'Answers mode width; Default is 1080 px (the whole screen if it is narrower). '
            + 'Alt+Left/Right there change it. '
            + 'The result is kept between the min and max width below.' },
        // Границы ширины (Rust, `picker_scale`): у min Default — 1080 точек, а
        // `No limit` (1) — «границы нет»; у max Default — «границы нет».
        { id: 'pickerSize.answers.minWidth', label: 'Answers min width', type: 'size',
          options: BOUND_CHOICES(1),
          hint: 'Default is 1080 px: answers mode is never narrower. No limit removes the minimum.' },
        { id: 'pickerSize.answers.maxWidth', label: 'Answers max width', type: 'size',
          options: SIZE_CHOICES,
          hint: 'Default is no limit: Alt+Left/Right can widen answers mode. '
            + 'A max below the min does nothing, the min wins: '
            + 'to go narrower than 1080 px, lower the min too.' },
        { id: 'pickerSize.answers.height', label: 'Answers height', type: 'size',
          options: SIZE_CHOICES,
          hint: 'Answers mode height; Alt+Up/Down there change it. '
            + 'Default keeps the height of the list.' },
        { id: 'answersAfterSend', label: 'After an answer is sent', type: 'choice',
          default: 'next', options: ANSWERS_AFTER_SEND },
        { id: 'answersPersistent', label: 'Keep the window open when nobody is waiting', type: 'bool',
          default: false,
          hint: 'Answers mode stays on a “nobody is waiting” panel and shows a new question by itself; '
            + 'Esc closes it. “Close the window” after sending still closes.' },
        { id: 'answersReopen', label: 'Reopen after restart', type: 'bool', default: false,
          hint: 'Opens the window again without taking focus, if it was open. '
            + 'Needs “Keep the window open when nobody is waiting”.' },
        { id: 'answersZoneOpen', label: 'Open in a fixed zone', type: 'bool', default: false, os: 'windows',
          hint: ZONE_HINT },
        { id: 'answersZone', label: 'Zone (monitor-position)', type: 'text', zone: true, default: '1-2', os: 'windows' },
        { id: 'answersIncludeSeen', label: 'Include already seen sessions', type: 'bool',
          default: true,
          hint: 'Answers mode also offers sessions whose questions you have already looked at.' },
        { id: 'answersDimAnswered', label: 'Dim answered questions', type: 'bool',
          default: true,
          hint: 'Questions you have already answered fade, so the ones left stand out. '
            + 'The current question never fades.' },
        { id: 'answersTaskSummary', label: 'Task summary', type: 'bool',
          default: true,
          hint: 'When the task of a session is done, a card under its last answer shows time, cost, PRs and models.' },
        { id: 'answersAllowCommands', label: 'Allow replies starting with /', type: 'bool',
          default: false,
          hint: 'Claude Code runs such a reply as a command, as if you typed it in the session '
            + 'window. Claude Code sessions only; a reply starting with ! is always refused.' },
        { id: 'answersLineHeight', label: 'Review text line height', type: 'text',
          decimal: true, default: 1.5,
          hint: 'Line spacing of the text in answers mode: a number from 0.8 to 3.' },
        { id: 'answersParagraphSpacing', label: 'Paragraph spacing', type: 'text',
          decimal: true, default: 1.2,
          hint: 'Space between paragraphs in em, from 0 to 4. Headings get twice as much above.' },
      ],
    },
    {
      id: 'ask',
      title: 'Task window',
      fields: [
        { id: 'ask.background', label: 'Start sessions in the background', type: 'bool', default: true,
          hint: 'A session started with a prompt from the task window does not take the front. '
            + 'A prompt that calls /head-session also gets the word background.' },
        // Значение — список записей или `null`, то есть встроенный список.
        { id: 'ask.presets', label: 'Presets', type: 'presets',
          hint: 'Key: Ctrl+<letter>, not A, C, V, X, Y or Z. Toggles: names from ask.modifiers, '
            + 'comma-separated, or default. Prompt: empty, or a template with <text> where the task goes. '
            + 'Empty model and effort are the defaults of the session host. Projects: folder names or '
            + 'full paths, comma-separated; empty shows the preset everywhere.' },
      ],
    },
    // Окно View: картинки и markdown вместо PowerToys Peek. Только Windows.
    {
      id: 'view',
      title: 'View',
      fields: [
        { id: 'view.images', label: 'Open images in', type: 'choice', default: 'view', options: VIEW_WITH },
        { id: 'view.markdown', label: 'Open markdown in', type: 'choice', default: 'view', options: VIEW_WITH },
        { id: 'view.keepMinutes', label: 'Destroy the hidden View window after, minutes', type: 'number', default: 10,
          hint: 'Frees its memory; the next file then opens a little slower.' },
        { id: 'pickerSize.view.width', label: 'View width', type: 'size', options: SIZE_CHOICES,
          hint: 'Default is 70% of the screen. Alt+Left/Right in the View window change it.' },
        { id: 'pickerSize.view.height', label: 'View height', type: 'size', options: SIZE_CHOICES,
          hint: 'Default is 85% of the screen. Alt+Up/Down in the View window change it.' },
      ],
    },
    // Строка статуса задачи в Answer. Здесь только ключи config.yaml; список
    // статусов и ключ TypeSafe вкладка держит мимо формы (settings.html).
    {
      id: 'taskStatus',
      title: 'Task status',
      fields: [
        { id: 'taskStatusShow', label: 'Show the task status in Answer', type: 'bool', default: true,
          hint: 'A line under the header names the task of the session and whose move it is. '
            + 'Off: no line, no t key, no calls.' },
        { id: 'taskStatusList', label: 'Status in the session list', type: 'choice',
          default: 'name', options: TASK_STATUS_LIST },
        { id: 'taskStatusAuto', label: 'Detect when a message opens', type: 'bool', default: false,
          hint: 'Once per message. Off: only the t key detects.' },
      ],
    },
    // Список типов шагов вкладка держит мимо формы (settings.html): он на
    // машине сессий, здесь только галка.
    {
      id: 'stepTypes',
      title: 'Step types',
      fields: [
        { id: 'stepTypeColors', label: 'Colour steps by type', type: 'bool', default: true,
          hint: 'The step bar in the list and in Answer takes the colour of the step type. Off: the bar is blue.' },
      ],
    },
    {
      id: 'paths',
      title: 'Paths',
      fields: [
        { id: 'pathMap.remote', label: 'Directory on the remote host', type: 'text' },
        { id: 'pathMap.local', label: 'The same one here', type: 'text' },
        // Стоит на этой вкладке, а не на своей: `^O`, «Open plan» и «Open
        // spec» работают только вместе с картой путей — папка и файлы лежат
        // на удалённой машине, и без перевода открывать нечего. Рядом человек
        // и увидит, почему поле есть, а пункты не появляются.
        //
        // Выпадашка — помощник, как пресет терминала: своего ключа у неё нет,
        // она пишет в `editor` под ней.
        { id: 'editorPreset', label: 'Editor', type: 'editorPreset',
          hint: 'Opens the session folder (Ctrl+O), its spec and plan. '
            + 'Auto takes the first installed of Zed, VS Code, Cursor.' },
        { id: 'editor', label: 'Editor command', type: 'text',
          hint: 'Filled by the choice above. For Other, write an application name '
            + '(on macOS it opens the matching application) or a full path.' },
        // Под редактором: галка меняет, чем он открывает удалённую папку.
        // Зачем она — в config-shape.js у `editorSshRemote`.
        { id: 'editorSshRemote', label: 'Use SSH Remote', type: 'bool',
          hint: 'Zed only. Sessions from the remote host open over SSH '
            + '(ssh://host/path) instead of through the folder above, so Zed sees '
            + 'what agents change there and warns before overwriting. '
            + 'Needs no path mapping.' },
      ],
    },
    // Полей у неё нет по той же причине, что у `columns` и `panels`: она
    // ничего не правит в config.yaml, а показывает буфер строк лога, и
    // рисуется своим кодом в settings.html.
    //
    // Заведена затем, что запущенный из ярлыка (или из `.app`) пикер stderr
    // отдаёт некуда, и на вопрос «почему пикер притих» смотреть было не во
    // что: ни файла лога, ни буфера в памяти.
    { id: 'log', title: 'Log', fields: [] },
  ];

  // Помощники (`preset`, `editorPreset`) в список полей не входят: своего
  // ключа в конфиге у них нет, и `configToFields`/`fieldsToPatch` полезли бы
  // за значением, которого не существует, а патч унёс бы в config.yaml
  // выдуманный ключ.
  const FIELDS = PAGES.flatMap(page => page.fields)
    .filter(field => field.type !== 'preset' && field.type !== 'editorPreset');

  // Глобальные хоткеи — те три, что вешает Rust. Список считается из самой
  // страницы, а не пишется вторым рядом: разойдись он с полями, проверка на
  // занятую комбинацию молча пропустила бы одну из клавиш, а молчащий хоткей
  // читается как сломанный конфиг — здесь за это уже заплачено полднём
  // расследования (`Ctrl+F11` в `project_hotkeys.rs`).
  //
  // Отбор по типу, а не «все поля вкладки»: рядом с клавишами на ней стоят
  // выпадашки действий мыши, и попади они сюда, форма проверяла бы `tile` на
  // занятую комбинацию и на совпадение с хоткеем.
  const GLOBAL_HOTKEYS = (PAGES.find(page => page.id === 'hotkeys') || { fields: [] })
    .fields.filter(field => field.type === 'hotkey').map(field => field.id);

  /**
   * Действующая клавиша поля: своя, при пустом поле — встроенная из
   * `defaults` (ответ `hotkey_defaults`), при `none` — никакой (`null`).
   */
  function effectiveHotkey(id, fields, defaults = {}) {
    const value = String((fields || {})[id] ?? '').trim();
    if (isOff(value)) return null;
    return value || defaults[id] || null;
  }

  /** Другое поле хоткея, чья действующая клавиша совпала с `combo`, — или `null`. */
  function findHotkeyConflict(id, combo, fields, defaults = {}) {
    const key = hotkeyApi.comboKey(combo);
    if (!key) return null;
    return GLOBAL_HOTKEYS.find(other => other !== id
      && hotkeyApi.comboKey(effectiveHotkey(other, fields, defaults)) === key) || null;
  }

  /** `none` в поле хоткея — «выключить». */
  function isOff(value) {
    return String(value ?? '').trim().toLowerCase() === 'none';
  }

  function at(source, path) {
    return path.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), source);
  }

  function put(target, path, value) {
    const keys = path.split('.');
    let node = target;
    for (const key of keys.slice(0, -1)) {
      if (!node[key] || typeof node[key] !== 'object') node[key] = {};
      node = node[key];
    }
    node[keys[keys.length - 1]] = value;
  }

  /**
   * Чем поле заполняется, когда ключа в конфиге нет.
   *
   * У `bool` это `field.default`, а не `false`: `onlyLive`, `hideOnBlur` и
   * `backgroundRefresh` при отсутствии ключа считаются включёнными — так их
   * читают и `DEFAULTS` в config-shape.js, и Rust через `unwrap_or(true)`.
   * Пустая галка показывала бы выключенным то, что работает включённым, и
   * проверить это можно было бы только по поведению пикера.
   *
   * Умолчание объявлено здесь, а не взято из `normalizeConfig`: та подставила
   * бы заодно и остальные — писанные под macOS (`terminal.file` — kitty), — и
   * первое же сохранение вписало бы их человеку в config.yaml.
   */
  function emptyFor(field) {
    if (field.type === 'bool') return Boolean(field.default);
    if (field.type === 'number' || field.type === 'range') {
      return field.default === undefined ? '' : field.default;
    }
    // Ноль, а не пустая строка: у выбора нет состояния «не заполнено» — первый
    // пункт списка и есть умолчание, и отсутствующий ключ обязан показать
    // именно его. Отступление для высоты (65 вместо 0) не отсюда — оно
    // приписывается только в экспортируемой `configToFields`, см. её
    // комментарий: эта же функция служит базой для `fieldsToPatch`.
    if (field.type === 'size') return 0;
    if (field.decimal || field.zone) return field.default;
    // У выпадашки нет состояния «не заполнено»: отсутствующий ключ обязан
    // показать то самое действие, которое Rust и сделает. Пустая строка не
    // отметила бы ни одного пункта, и список врал бы про умолчание.
    if (field.type === 'choice') return field.default;
    if (field.type === 'presets') return null;
    return '';
  }

  /** Значение конфига в том виде, в каком его держит поле формы. */
  function toField(field, value) {
    if (value === undefined || value === null) return emptyFor(field);
    if (field.type === 'bool') {
      // Здесь Rust читает не bool как умолчание — галка обязана показать то же.
      if (field.id === 'stale.enabled') {
        return typeof value === 'boolean' ? value : emptyFor(field);
      }
      return Boolean(value);
    }
    if (field.type === 'lines') return (Array.isArray(value) ? value : []).join('\n');
    // Не список пикер заменяет встроенным — то же показывает и таблица.
    if (field.type === 'presets') return Array.isArray(value) ? value : null;
    if (field.zone) return zoneOf(value) ?? field.default;
    // Число, а не строка: значение из конфига сравнивается с тем, что отдаёт
    // радиокнопка или числовое поле пикселей (оба всегда строка), и оба конца
    // приводит `fromField` — но показанный выбор ищется по этому значению, и
    // `'80' !== 80` не отметил бы совпавшую радиокнопку.
    if (field.type === 'size') {
      const n = Number(value);
      return Number.isFinite(n) ? n : 0;
    }
    return value;
  }

  function decimal(value) {
    return String(value ?? '').replace(',', '.');
  }

  /**
   * Строка таблицы пресетов в запись config.yaml: набранное в Toggles и
   * Projects через запятую — списком, `default` у Toggles — словом, пустые
   * ключи не пишутся.
   */
  function presetRecord(row) {
    const record = {};
    for (const [key, raw] of Object.entries(row && typeof row === 'object' ? row : {})) {
      let value = typeof raw === 'string' ? raw.trim() : raw;
      const listed = key === 'projects' || (key === 'toggles' && value !== 'default');
      if (listed && typeof value === 'string') value = value.split(',').map(s => s.trim()).filter(Boolean);
      const empty = value === undefined || value === null || value === ''
        || (Array.isArray(value) && !value.length);
      if (!empty) record[key] = value;
    }
    return record;
  }

  /** Значение поля формы в том виде, в каком оно ложится в конфиг. */
  function fromField(field, value) {
    if (field.type === 'presets') {
      // `null` — это Reset: ключ в файле становится пустым, список — встроенным.
      if (value === undefined) return undefined;
      return Array.isArray(value) ? value.map(presetRecord) : null;
    }
    if (field.type === 'lines') {
      return String(value == null ? '' : value)
        .split('\n')
        .map(s => s.trim())
        .filter(Boolean);
    }
    if (field.type === 'number' || field.type === 'range') {
      // Пустая (или из пробелов) строка — это «не трогали», а не число 0:
      // `Number('')` даёт 0, и без этой проверки стёртое поле порта тихо
      // сохранилось бы нулём, которого человек не набирал.
      const trimmed = String(value == null ? '' : value).trim();
      if (!trimmed) return undefined;
      const n = Number(trimmed);
      return Number.isFinite(n) ? n : undefined;
    }
    if (field.type === 'bool') return Boolean(value);
    // Не зона (в том числе недописанная) — «не трогали», как у числа.
    if (field.zone) return zoneOf(value) ?? undefined;
    // Дробь, набранная текстом: запятая — та же точка.
    if (field.decimal) {
      const n = Number(decimal(value));
      return String(value ?? '').trim() && Number.isFinite(n) ? n : undefined;
    }
    // Размер ложится в конфиг числом — долей экрана или пикселями, граница
    // между ними (0, 1–100, ≥101) не здесь, её сторожит `validate`. Нечисло —
    // «не трогали»: значило бы вписать человеку в config.yaml то, чего он не
    // набирал. Значения 1–100, набранные в поле пикселей, форма сюда не
    // доводит вовсе — их отсекает сама разметка страницы (fieldHtml), не
    // давая записать `fields[id]`; сравнивать их здесь было бы нечем — та же
    // строка "50" приходит что от радиокнопки, что от поля пикселей.
    if (field.type === 'size') {
      const n = Number(value);
      return Number.isFinite(n) ? n : undefined;
    }
    return String(value == null ? '' : value);
  }

  /**
   * База конфига в полях формы, без единого отступления: отсутствующий ключ
   * всегда читается через `toField`/`emptyFor`, то есть нулём у размера.
   *
   * Не экспортируется и не зовётся страницей напрямую — это только опора для
   * сравнения в `fieldsToPatch` (см. её комментарий) и для подмены высоты в
   * `configToFields` ниже. Показанная человеку форма подмену уже несёт, а
   * база не должна: сверься `fieldsToPatch` с уже подменённым значением, обе
   * стороны сравнения читали бы одно и то же 65, патч выходил бы пустым, и
   * высота никогда не попала бы в config.yaml, — то есть подмена, задуманная
   * ради видимости, тихо выключила бы саму себя.
   */
  function baselineFields(config) {
    const src = config && typeof config === 'object' ? config : {};
    const fields = {};
    for (const field of FIELDS) fields[field.id] = toField(field, at(src, field.id));
    // Прежняя галка `groupByProjectType`, пока нового ключа в файле нет.
    if (src.groupSessions === undefined && src.groupByProjectType === true) fields.groupSessions = 'projectType';
    return fields;
  }

  /**
   * Поля формы из конфига — с одним отступлением: отсутствующая высота
   * узкого и широкого режима показывается как 65% (`SIZE_CHOICES`), а не как
   * Default.
   *
   * Это подсказанное значение, а не то, чем пикер живёт прямо сейчас: при
   * отсутствующем ключе `wanted_size` в main.rs берёт встроенный размер
   * (900×640 узкого, 1400×900 широкого, зажатый по экрану) — не 65% экрана.
   * Показывай форма тут «Default», это выглядело бы честно и было бы
   * неудобно: единственный пункт списка без единого выделенного значения.
   * 65 — рекомендация, которая при этом ведёт себя как настоящее значение
   * поля и потому доезжает до config.yaml вместе с первым же настоящим
   * autosave или Save (см. хвост загрузки в settings.html) — не раньше и не
   * сама по себе. Явный `height: 0` в файле — это Default, записанный
   * намеренно (в том числе самой формой при возврате человеком к встроенному
   * размеру), и превращать его обратно в 65 нельзя. Ширины отступление не
   * касается: «сколько сессий влезет» и «насколько окно широкое» — разные
   * вопросы.
   *
   * Подмена — только тут, а не в `toField`/`baselineFields`: та же логика
   * служит базой для патча, и подставь она 65 туда тоже, сравнение перестало
   * бы что-либо замечать (см. `baselineFields`).
   */
  function configToFields(config) {
    const src = config && typeof config === 'object' ? config : {};
    const fields = baselineFields(config);
    if (at(src, 'pickerSize.narrow.height') === undefined) fields['pickerSize.narrow.height'] = 65;
    if (at(src, 'pickerSize.wide.height') === undefined) fields['pickerSize.wide.height'] = 65;
    return fields;
  }

  /**
   * Патч: только то, что человек и правда поменял.
   *
   * Не весь конфиг, потому что окно знает не про все ключи: чего в форме нет,
   * то остаётся в файле как было.
   *
   * Договор по типам: `fields` может нести значения в любом виде, какой
   * отдаёт вызывающая сторона, — «родном» (число, bool, массив, как из
   * `configToFields`) или строковом (как `value` у любого элемента формы в
   * DOM, включая `<input type="number">` — там оно строка всегда). Функции
   * это безразлично, потому что и текущее значение, и то, с чем оно
   * сравнивается, пропускаются через один и тот же `fromField` — сравнение
   * идёт по итогу приведения, а не по сырым типам. Без этого `"1883"` от
   * DOM и сохранённое число `1883` считались бы разным значением, и
   * нетронутое поле каждый раз попадало бы в патч.
   *
   * База сравнения — `baselineFields`, а не экспортируемая `configToFields`:
   * последняя показывает отсутствующую высоту как 65, и сверься патч с ней
   * же, отсутствующий ключ и показанные 65 читались бы одинаково — патч на
   * реальную запись 65 в файл никогда бы не собрался.
   */
  function fieldsToPatch(fields, original) {
    const before = baselineFields(original);
    const patch = {};
    for (const field of FIELDS) {
      const value = fields[field.id];
      const converted = fromField(field, value);
      if (converted === undefined) continue;
      const convertedBefore = fromField(field, before[field.id]);
      if (JSON.stringify(converted) === JSON.stringify(convertedBefore)) continue;
      put(patch, field.id, converted);
    }
    return patch;
  }

  /**
   * Что не даст сохранить.
   *
   * Проверки те же, что уже стоят на пути конфига, и переписывать их здесь
   * нельзя: разойдясь, форма разрешила бы то, что пикер потом молча выбросит.
   * Отсюда и список — два случая, каждый из которых иначе виден только
   * пальцами: неработающий список, неотзывающаяся клавиша.
   */
  // Образец имени модели — копия `MODEL_PATTERN` из open-strategy.js и
  // `valid_model` из project_hotkeys.rs: окно настроек open-strategy.js не
  // грузит. Сверяет копии тест «образец имени модели совпадает с open-strategy».
  const MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

  function validate(fields, defaults = {}) {
    const problems = [];
    // Rust на негодном имени молча, строкой в журнал, снимает пары с Shift,
    // и клавиша просто перестаёт работать, — сказать об этом надо здесь.
    for (const key of ['projectHotkeyShiftModel', 'projectHotkeyBackupModel']) {
      const model = String(fields[key] == null ? '' : fields[key]).trim();
      if (model && !MODEL_PATTERN.test(model)) problems.push(`${key} is not a model name: ${model}`);
    }
    // Пресеты проверяет тот же разбор, что читает их в пикере, — своих проверок нет.
    problems.push(...askApi.normalizePresets(
      fromField({ type: 'presets' }, fields['ask.presets']),
      model => typeof model === 'string' && MODEL_PATTERN.test(model),
    ).problems);
    if (!String(fields.sshHost || '').trim() && !fields.localSource) {
      // Текст дословно тот же, что и в poller.rs и sessions.html, —
      // намеренно: разная формулировка одной и той же беды читалась бы как
      // две разных.
      problems.push('no source: set the host with sessions, or turn on sessions from this machine');
    }
    // Три глобальных хоткея проверяются одним проходом, а не тремя копиями
    // подряд: копий было две, и с третьей клавишей забыть одну из них стало
    // делом времени — а забытая молчит.
    // `none` — «без клавиши», а не комбинация: ни занятой, ни дублем она
    // быть не может. Та же формула, что `is_off` в `layout_hotkeys.rs`.
    const globals = GLOBAL_HOTKEYS.map(id => String(fields[id] || '').trim())
      .map(combo => (isOff(combo) ? '' : combo));
    for (const combo of globals) {
      // isReserved, а не свой разбор строки: комбинации, которые окно пикера
      // забирает себе, перечислены там, и второй список разошёлся бы с первым.
      if (combo && hotkeyApi.isReserved(hotkeyApi.parseHotkey(combo))) {
        problems.push(`${combo} is taken by the picker window itself — inside it, it will not respond`);
      }
    }
    // Непригодную клавишу комментария или закрытия сессии страница молча
    // заменила бы на умолчание (Alt+Q, Control+W).
    for (const [field, parse, what] of [
      ['annotateKey', hotkeyApi.parseAnnotateKey, 'comment'],
      ['closeSessionKey', hotkeyApi.parseCloseSessionKey, 'close session'],
    ]) {
      const key = String(fields[field] || '').trim();
      if (key && !isOff(key) && !parse(key) && !hotkeyApi.isReserved(hotkeyApi.parseHotkey(key))) {
        problems.push(`${key} cannot be the ${what} key — use a letter or a digit with Ctrl, Alt or Win`);
      }
    }
    // Две одинаковые комбинации — это молчащая вторая: система отдаёт
    // сочетание одному слушателю, и второй регистрируется отказом. Отказ
    // виден в трее, но сказать о нём здесь дешевле, чем отправлять человека
    // туда искать.
    // По действующим клавишам и `comboKey`: пустое поле — это встроенная, и
    // `Shift+Win+F10` — та же клавиша, что `Super+Shift+F10`.
    const effective = GLOBAL_HOTKEYS.map(id => effectiveHotkey(id, fields, defaults));
    for (let i = 0; i < effective.length; i += 1) {
      for (let j = i + 1; j < effective.length; j += 1) {
        const key = hotkeyApi.comboKey(effective[i]);
        if (!key || key !== hotkeyApi.comboKey(effective[j])) continue;
        problems.push(`${effective[i]} is set for two hotkeys — only one of them will work`);
      }
    }
    const validNumber = (id, min, max, message, raw = fields[id]) => {
      // Частичные вызовы validate в тестах старых полей не обязаны знать про
      // новое поле; настоящая форма всегда передаёт все stale-ключи.
      if (fields[id] === undefined) return;
      const numeric = typeof raw === 'number'
        || (typeof raw === 'string' && raw.trim());
      const value = numeric ? Number(raw) : NaN;
      if (!Number.isFinite(value) || value < min || value > max) {
        problems.push(`${id} ${message}`);
      }
    };
    // Дробь в поле, которое берёт только целые. Отдельно от `validNumber`, а не
    // его флагом: порядок жалоб в списке тот же, что был до выноса.
    const wholeNumber = (id) => {
      if (fields[id] !== undefined && String(fields[id]).trim() && !Number.isInteger(Number(fields[id]))) {
        problems.push(`${id} must be a whole number`);
      }
    };
    validNumber('letters.keepMinutes', 1, 1440, 'must be from 1 to 1440',
      decimal(fields['letters.keepMinutes']));
    validNumber('stale.sessionHours', Number.MIN_VALUE, Infinity, 'must be greater than 0');
    validNumber('stale.compactMinutes', Number.MIN_VALUE, Infinity, 'must be greater than 0');
    validNumber('stale.projectHours', Number.MIN_VALUE, Infinity, 'must be greater than 0');
    validNumber('stale.opacity', 0.1, 1, 'must be between 0.1 and 1.0');
    validNumber('answersLineHeight', 0.8, 3, 'must be between 0.8 and 3',
      decimal(fields.answersLineHeight));
    validNumber('answersParagraphSpacing', 0, 4, 'must be between 0 and 4',
      decimal(fields.answersParagraphSpacing));
    const LEVELS = ['contextLevels.bright', 'contextLevels.warn', 'contextLevels.hot'];
    const TOKEN_LEVELS = ['contextTokenLevels.bright', 'contextTokenLevels.warn', 'contextTokenLevels.hot'];
    const PROMPT_LEVELS = ['prompts.warn', 'prompts.hot'];
    for (const id of LEVELS) validNumber(id, 0, 100, 'must be between 0 and 100');
    for (const id of TOKEN_LEVELS) validNumber(id, 0, 10000, 'must be between 0 and 10000');
    for (const id of ['prompts.showFrom', ...PROMPT_LEVELS]) {
      validNumber(id, 0, 100000, 'must be from 0 to 100000');
      wholeNumber(id);
    }
    // Целое: служба windows11-manager принимает только целые минуты 0…59, а
    // дробь, пропущенная формой, молча обернулась бы умолчанием.
    validNumber('cacheWarnMinutes', 0, 59, 'must be from 0 to 59');
    wholeNumber('cacheWarnMinutes');
    // Автокомпакт: целые, иначе Rust молча взял бы умолчание (`settings_from`).
    validNumber('autoCompact.threshold', 1, 100, 'must be from 1 to 100');
    validNumber('autoCompact.after', 1, 59, 'must be from 1 to 59');
    validNumber('autoCompact.extendAfter', 1, 55, 'must be from 1 to 55');
    validNumber('autoCompact.extendThreshold', 1, 100, 'must be from 1 to 100');
    validNumber('autoCompact.beforeRun', 0, Infinity, 'must be 0 or more');
    for (const id of ['autoCompact.threshold', 'autoCompact.after', 'autoCompact.extendAfter', 'autoCompact.extendThreshold', 'autoCompact.beforeRun']) {
      wholeNumber(id);
    }
    // Ступени идут вверх. Перепутанные не ломают отрисовку (`contextLevel`
    // берёт самую тревожную из достигнутых), но младшая тогда не показалась
    // бы никогда — а человек, ставивший её, ждёт обратного. Выключенные
    // (ноль) в сравнении не участвуют.
    for (const ids of [LEVELS, TOKEN_LEVELS, PROMPT_LEVELS]) {
      const set = ids
        .filter(id => fields[id] !== undefined)
        .map(id => ({ id, value: Number(fields[id]) }))
        .filter(l => Number.isFinite(l.value) && l.value > 0);
      for (let i = 1; i < set.length; i++) {
        if (set[i].value <= set[i - 1].value) {
          problems.push(`${set[i].id} must be higher than ${set[i - 1].id}`);
        }
      }
    }
    // Размер: 0 (Default), 1–100 (доля экрана) или ≥101 (пиксели) — тот же
    // диапазон, что и у `normalizePickerSize` в config-shape.js, и он же
    // обязан совпасть с тем, что принимает `scale_axis` в Rust (иначе форма
    // пропустила бы значение, которое Rust молча отклонит, — окно вышло бы
    // не того размера без единого объяснения на экране). Своя, не
    // `validNumber`: у той один сплошной [min, max], а здесь две дыры —
    // дробная доля меньше единицы (не значит ничего ни как процент, ни как
    // пиксели) и зазор `(100..101)` между долей и пикселями (не дотягивает
    // ни до сотни процентов, ни до сотни первого пикселя).
    for (const field of FIELDS) {
      if (field.type !== 'size') continue;
      if (fields[field.id] === undefined) continue;
      const raw = fields[field.id];
      const numeric = typeof raw === 'number' || (typeof raw === 'string' && raw.trim());
      const value = numeric ? Number(raw) : NaN;
      const inGap = value > 100 && value < 101;
      if (!Number.isFinite(value) || (value !== 0 && value < 1) || inGap) {
        problems.push(`${field.id} must be 0 (Default), 1-100 (percent of screen), or 101 or more (pixels)`);
      }
    }
    return problems;
  }

  return {
    PAGES, EDITORS, matchEditor, configToFields, fieldsToPatch, validate, isOff,
    HOTKEY_FIELDS: GLOBAL_HOTKEYS, effectiveHotkey, findHotkeyConflict,
  };
});
