// Loaded twice: as a <script> in sessions.html and as a module in the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ConfigShape = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // globalThis, а не `root`: тот виден только внешней функции шима, а внутрь
  // factory не передаётся.
  const hotkeyApi = typeof module === 'object' && module.exports
    ? require('./action-hotkey')
    : globalThis.ActionHotkey;
  const askApi = typeof module === 'object' && module.exports
    ? require('./picker-ask')
    : globalThis.PickerAsk;
  const strategyApi = typeof module === 'object' && module.exports
    ? require('./open-strategy')
    : globalThis.OpenStrategy;

  const DEFAULTS = {
    // Умолчания нет намеренно: любое значение здесь — либо чужое имя машины,
    // либо ложь. Пустой хост пикер показывает как ненастроенный конфиг.
    sshHost: '',
    // Второй источник списка: `ccfzf` на этой машине, без ssh. Включён по
    // умолчанию: свои сессии человек ждёт в списке, ничего не настраивая, а
    // забытая галка выглядит не настройкой, а пропажей сессий — так и вышло на
    // макбуке, где работающая местная сессия не показывалась вовсе, притом что
    // на соседнем маке тот же пикер её показывал.
    //
    // Цена известна: на нативном Windows местного источника нет вовсе —
    // `ccfzf` это bash-обёртка вокруг встроенной python-программы, а `bash.exe`
    // там ведёт в WSL, к чужому домашнему каталогу. Такой машине ключ пишется в
    // конфиг явным `false`; забытый оборачивается строкой об отказе источника в
    // статуслайне — видной, а не молчащей.
    localSource: true,
    hotkey: 'Cmd+Shift+C',
    // Пусто, а не комбинация: у второго хоткея умолчание своё на каждой
    // системе (`Win+Shift+F10` против `Option+Cmd+Shift+C`), и одной строкой,
    // как `Super` у первого, они не сходятся. Умолчание живёт в Rust, где
    // видно систему; пустое поле здесь значит «взять встроенное». Запиши сюда
    // одну из двух комбинаций — и окно настроек, сохранившись на другой
    // системе, увезло бы в конфиг чужую клавишу.
    projectsHotkey: '',
    // Пусто по той же причине, что и у соседа выше: умолчание плитки своё на
    // каждой системе (`Ctrl+Win+F10` против `Ctrl+Option+Cmd+C`) и живёт в
    // Rust. Здесь пустое поле значит «взять встроенное», а не «выключить».
    tileHotkey: '',
    groupTileHotkey: '',
    // Пусто по той же причине: у хоткея истории умолчание своё на каждой
    // системе (`Ctrl+Win+Shift+F10` против `Ctrl+Option+Cmd+Shift+C`) и живёт в Rust.
    historyHotkey: '',
    // Пусто по той же причине: умолчание хоткея ответов (`Alt+Win+F10`) и
    // то, что он есть только на Windows, живут в Rust (`answers_hotkey`).
    answersHotkey: '',
    // Комментарий к выделенному в режиме ответов — клавиша окна, не глобальная.
    annotateKey: hotkeyApi.DEFAULT_ANNOTATE_KEY,
    // Закрытие выделенной живой ssh-сессии из списка — клавиша окна, не глобальная.
    closeSessionKey: hotkeyApi.DEFAULT_CLOSE_SESSION_KEY,
    // Что делать после отправленного ответа в режиме ответов: `next` —
    // следующая ждущая (нет других — закрыть пикер), `close` — закрыть,
    // `stay` — остаться на сессии (решение Стаса 05.12, выбор в окне настроек).
    answersAfterSend: 'next',
    // Держать ли окно Answer открытым, когда разбирать больше нечего (Стас 28.12).
    answersPersistent: false,
    // Открыть окно снова после перезапуска, если было открыто; только с
    // persistent-галкой своего окна. Читает Rust (`reopen.rs`).
    answersReopen: false,
    // Ходит ли режим ответов и по тем сессиям с вопросом, на которые уже
    // смотрели (решение Стаса 07.12 — по умолчанию да). Ждущих отбирает
    // менеджер, пикер только просит его флагом `includeSeen`.
    answersIncludeSeen: true,
    // Затемнять отвеченные вопросы, кроме текущего: пропущенный виден сразу
    // (решение Стаса 23.12 — по умолчанию да).
    answersDimAnswered: true,
    // Карточка итогов под последним постом сессии с закрытой задачей
    // (решение Стаса 29.12). Выключена — `claude-wt task summary` не зовётся.
    answersTaskSummary: true,
    // Ответ с `/` в начале без выбранных вариантов Claude Code выполнит
    // командой. Менеджер такое отвергает, пока пикер не попросит флагом
    // `allowCommands` (Стас 22.12, умолчание — нет).
    answersAllowCommands: false,
    // Межстрочный интервал текста в режиме ответов: любое число 0.8…3
    // (решение Стаса 12.12). Второй читатель тех же границ — окно настроек.
    answersLineHeight: 1.5,
    // Отступ между абзацами того же текста, в em; перед заголовком — вдвое
    // больше. 0…4.
    answersParagraphSpacing: 1.2,
    // Строка статуса задачи в окне Answer: показывать ли, определять ли при
    // открытии (кроме сообщений с вопросами), писать ли в файл самой и с какой
    // уверенности. Список статусов и ключ — не здесь, а на машине сессий.
    taskStatusShow: true,
    taskStatusAuto: false,
    taskStatusList: 'name',
    // Красить полосу шагов по типу шага. Сами типы — на машине сессий.
    stepTypeColors: true,
    // Прямой запуск бинаря, а не `open -na kitty --args`. Обе формы доводят
    // команду до kitty (проверено), но `open -n` каждый раз поднимает новый
    // экземпляр приложения, а --single-instance отдаёт окно уже запущенному
    // процессу и сразу выходит. Так же kitty зовёт hammerspoon на этой машине.
    terminal: { file: '/opt/homebrew/bin/kitty', args: ['--single-instance'] },
    // Оба false: умолчания отвечают на вопрос «что делать, когда про ту
    // сторону ничего не известно». Без конфига хост может быть любым, `reptyr`
    // там может быть не установлен, а перехват — это чужой процесс под
    // сигналом, и делать такое по умолчанию нельзя. Незнание ведёт к resume:
    // он в худшем случае откроет сессию рядом со своей же копией.
    caps: { reptyr: false, takeover: false },
    // Список из одних работающих сессий. «Работает прямо сейчас» — то, что
    // агрегатор знает наверняка: он видит живые процессы, а не окна
    // терминалов.
    onlyLive: true,
    // Ищутся ли сессии Claude Desktop. Отдельно от галки списка `claude
    // desktop`: они мешают в поиске и в `/h` (Стас 22.11), а в обычном списке их
    // можно и оставить. Умолчание — сегодняшнее поведение: кто ключа не трогал,
    // разницы не заметит.
    searchDesktop: true,
    // Как делить живые сессии: по машинам, секциями по типу проекта (`work`,
    // `home`, …, `untyped`) или по статусу («чей ход», status-groups.js).
    groupSessions: 'machine',
    // Клик мимо окна закрывает пикер. Читает это поле Rust — окно прячет он;
    // здесь оно описано затем же, зачем и остальные: чтобы форма конфига была
    // в одном месте и проверялась одним тестом.
    hideOnBlur: true,
    // Открытое из списка его не гасит: ни Enter и прочие открытия (решает
    // страница), ни Answer, настройки и хоткеи раскладок и проектов (Rust,
    // `leave_picker`). Esc и свой хоткей закрывают как обычно.
    listPersistent: false,
    listReopen: false,
    // Открывать список и Answer в закреплённой зоне FancyZones — только Windows,
    // прямоугольник считает менеджер, читает эти ключи Rust (`window_zones.rs`).
    listZoneOpen: false,
    listZone: '1-1',
    answersZoneOpen: false,
    answersZone: '1-2',
    // Опрос продолжается при закрытом окне. Он не только держит список тёплым
    // к следующему открытию: `ccfzf --state` переписывает свой дамп, а с того
    // дампа живёт экспорт в Home Assistant и панель openHASP. Закрытый пикер,
    // который перестал спрашивать, останавливает и панель.
    //
    // Выключать это стоит там, где панели нет: на маке фон — ssh раз в минуту
    // без выгоды.
    backgroundRefresh: true,
    // Имя машины, на которой работает этот пикер. Сверяется с `windowHost` из
    // ответа агрегатора и отвечает ровно на один вопрос: окна, о которых он
    // рассказал, — на этом экране или на чужом. Совпало — Enter поднимает окно;
    // не совпало — Enter открывает терминал, как раньше, а пометка об окне всё
    // равно видна.
    //
    // Умолчания нет по той же причине, что и у sshHost: любое значение здесь
    // было бы чужим именем машины. Пусто — фокуса не бывает.
    windowHost: '',
    // Одно дерево каталогов, видное с двух сторон: слева путь на удалённом
    // хосте, справа — как та же папка примонтирована здесь. Умолчания нет и
    // быть не может: примонтировано у всех по-своему, а угаданный корень увёл
    // бы действия открытия не туда молча. Пусто — действий открытия нет вовсе.
    pathMap: { remote: '', local: '' },
    // Чем открывать папку сессии. Пикер не знает ни одного приложения по
    // имени: он подставляет путь в argv и запускает. Знание «чем открыть
    // папку» принадлежит машине, а не программе — пикер работает и на маке, и
    // на Windows, а конфиг всё равно свой на каждой из них.
    actions: [],
    // Чем открывать папку сессии (`^O`), её спеку и план. Пусто — умолчание:
    // первый установленный из Zed, VS Code, Cursor, и ищет его Rust
    // (editor.rs) — что стоит на машине, страница не знает. `zed`, `vscode`,
    // `cursor` — этот редактор, где бы он ни лежал. Всё прочее — свой вариант:
    // имя приложения (на маке уходит в `open -a`) или полный путь.
    //
    // Одно слово, а не argv: как именно звать редактор, зависит от системы.
    // Кому нужна форма посложнее — заводит своё действие в `actions`, там argv
    // свой.
    editor: '',
    // Открывать папку удалённой сессии в Zed по ssh (`ssh://<sshHost>/<cwd>`),
    // а не через сетевой диск из pathMap. Сетевой диск не сообщает Zed о
    // правках с той машины, а при сохранении Zed с диском не сверяется — и
    // файл, поправленный агентом, молча затирался (2026-11-05). Выключено по
    // умолчанию: включённое меняет, куда ведёт `^O`. Работает только с Zed и
    // только у чужих строк — решает `editorFolderTarget` (path-map.js).
    editorSshRemote: false,
    // Размер окна долями экрана, по стороне на каждую раскладку. Ноль — «взять
    // встроенный размер», и он же умолчание: у большинства ключа нет вовсе.
    //
    // Проценты, а не пиксели: вопрос у человека не «сколько точек», а «сколько
    // сессий влезет», и число, верное на одном экране, на втором значит другое.
    // Ноль, а не отсутствие ключа: удалять ключи `merge_patch` не умеет, он
    // только вставляет, — то есть выбор «Default» после выбора «80%» нечем
    // было бы записать. Считает размер Rust (`wanted_size` в main.rs); здесь
    // ключ описан затем же, зачем и `hideOnBlur`, — чтобы форма конфига была в
    // одном месте и проверялась одним тестом.
    pickerSize: {
      narrow: { width: 0, height: 0 },
      wide: { width: 0, height: 0 },
      // Ширина и границы рамы ответов: тот же формат; Default (ноль) — у
      // ширины и min 1080 точек, у max «границы нет». Подставляет их Rust
      // (`picker_scale`), здесь он остаётся нулём.
      answers: { width: 0, height: 0, minWidth: 0, maxWidth: 0 },
      // Окно быстрого ввода задачи: та же ширина с границами, что у ответов,
      // с теми же умолчаниями; высоты нет — она растёт с текстом.
      ask: { width: 0, minWidth: 0, maxWidth: 0 },
      // Окно View; Default (ноль) — 70% × 85% экрана, подставляет Rust.
      view: { width: 0, height: 0 },
    },
    // Чем открывать картинки и markdown: своим окном (`view`) или PowerToys
    // Peek. Решает Rust (`wants_view`): всё, кроме `peek`, — своё окно.
    view: { images: 'view', markdown: 'view', keepMinutes: 10 },
    // Модификаторы и пресеты окна быстрого ввода задачи; разбор и встроенные
    // списки — picker-ask.js. `null` значит «ключа нет». `background` —
    // стартовать ли сессию с промптом скрытой.
    ask: { modifiers: null, presets: null, background: true },
    // Конверты переписки в списке: сколько минут после последнего письма.
    letters: { keepMinutes: 60 },
    // Пороги показа и подсветки колонки prompts (`🗨︎N`). Ноль в `showFrom`
    // показывает все сессии включая 0; ноль в `warn`/`hot` выключает ступень.
    // Те же числа — `PROMPT_LEVELS` в session-glyph.js.
    prompts: { showFrom: 10, warn: 30, hot: 50 },
    // Визуальное приглушение старых строк выключено, пока человек сам его не
    // попросил. Пороги остаются в конфиге и при выключенной галке.
    stale: { enabled: false, sessionHours: 2, compactMinutes: 10, projectHours: 24, opacity: 0.5 },
    // Пороги подсветки процента контекста в колонке usage, в процентах:
    // светлый шрифт, жёлтый, красный. Ноль выключает ступень. Те же числа —
    // `CONTEXT_LEVELS` в session-glyph.js: страница без конфига (тесты, первая
    // отрисовка) красит так же, как с пустым config.yaml.
    contextLevels: { bright: 15, warn: 20, hot: 30 },
    // Основные пороги — в тысячах токенов (`CONTEXT_TOKEN_LEVELS` в
    // session-glyph.js), и единица цифры: `tokens` (243k) или `percent` (24%).
    // Цвет от единицы не зависит.
    contextTokenLevels: { bright: 150, warn: 200, hot: 300 },
    contextUnit: 'tokens',
    // За сколько минут до конца кеша промпта кнопка окна сессии мигает жёлтым
    // (мигает служба windows11-manager, набор шлёт пикер). Ноль выключает.
    // Умолчание — решение Стаса 21.11.2026.
    cacheWarnMinutes: 10,
    // Автокомпакт: `/compact` idle-сессии с контекстом от `threshold`
    // процентов, когда с последнего ответа прошло `after` минут, — пока кэш
    // ещё тёплый. Шлёт таймер в Rust (`auto_compact.rs`), и правила разбора у
    // него те же, что у `normalizeAutoCompact` ниже. Выключен, пока человек
    // сам не попросил: режим печатает в чужие окна. Умолчания — решение Стаса
    // 27.11.2026. `extend` — вместо сжатия слать `.` ребёнку живого head на
    // `extendAfter` минутах простоя (решение 19.12.2026), с контекстом от
    // `extendThreshold` (решение 26.12.2026). `extendParents` — та же `.`
    // head, под которой работает дочерняя сессия (решение 27.12.2026).
    autoCompact: {
      enabled: false, threshold: 16, after: 58, extend: false, extendParents: false, extendAll: false, extendAfter: 52,
      extendThreshold: 10,
      // Compact перед выполнением плана: от скольких токенов контекста ответ
      // «да» на план из Answer сперва шлёт `/compact` (решение Стаса 29.12.2026).
      // Ноль выключает. От `enabled` не зависит, читает только страница.
      beforeRun: 250000,
    },
    // Блоки слева в статуслайне — переключатель сортировки и подсказка про
    // меню строки. Оба показаны, пока человек не выключил: так статуслайн
    // выглядел до выключателей. Здесь, а не в ui.json, сознательно (coord
    // 27.11.2026): `toggles` там — поколоночные галки с двумя осями, а не
    // показ блоков, и девятое поле верхнего уровня тронуло бы дословно
    // сторожимую арность `uiStateToSave`. На месте их меняет `config-changed`.
    statusline: { sortControl: true, menuHint: true },
    // Адрес json с лимитами Claude (`fiveHour`/`weekly`). Пусто — блока usage
    // в статуслайне нет. Качает Rust (`claude_usage.rs`): страницу держит CSP.
    claudeUsageUrl: '',
    // Прежняя опция «прятать с панели задач кнопки погашенных». Её заменила
    // галка `hide dimmed windows` в ui.json (Стас 25.11), и окно настроек
    // ключ больше не пишет. Читается только ради миграции: `true` здесь —
    // умолчание галки, пока её ключа в ui.json нет (toggleDefaults в
    // sessions.html, UI_DEFAULTS в settings.html).
    hideDimmedFromTaskbar: false,
    // Подложка позади пикера — своя половинка на каждую раскладку, обе
    // выключены по умолчанию: затемнение стола позади списка меняет то, что
    // человек видит на всём экране, а не только в самом пикере, и включать
    // такое без спроса нельзя. Ставит саму подложку нативное окно (`scrim.rs`
    // в Rust), а не страница — здесь только два флага, решающих, звать ли её.
    scrim: { narrow: false, wide: false },
    // На каком мониторе открывать пикер. Ложь — всегда на главном, и это
    // умолчание: место окна должно быть одним и тем же, чтобы рука сама вела
    // глаз туда, где список появится. Истина — на том экране, где сейчас
    // курсор. Считает это Rust (`target_monitor` в main.rs), здесь ключ
    // описан затем же, зачем `pickerSize`, — чтобы форма конфига была в одном
    // месте и проверялась одним тестом.
    showOnActiveDisplay: false,
    // На каком мониторе открывать окно **сессии**. Галка соседняя, но не
    // связанная: место списка и место терминала — два разных вопроса, и
    // человек волен хотеть постоянное одно и подвижное другое.
    //
    // Само окно ставит не пикер: терминал открывает менеджер той машины
    // (`claude-session-open`), а пикер лишь прикладывает к просьбе точку
    // курсора. Точку, а не номер экрана: у менеджера три разные нумерации
    // мониторов, а `findMonitorByPoint` у него уже написан. Читает курсор
    // Rust (`cursor_hint` в main.rs) — ту же просьбу шлёт проектный хоткей,
    // а у скрытого пикера webview усыплён.
    openOnActiveDisplay: false,
    // Что делает выбор проекта в списке: `new` — всегда заводить новую
    // сессию, `focus` — сперва искать открытое окно этого каталога и поднимать
    // его (так пикер вёл себя раньше). Умолчание `new`: строку проекта
    // выбирают глазами, уже открыв пикер, и просят ею начать работу — вернуться
    // же в идущую есть чем и без того, у неё своя строка в списке.
    //
    // У проектного хоткея своё умолчание (`focus`) и свой ключ
    // (`projectHotkeyAction`), который читает Rust: клавишу жмут вслепую и при
    // скрытом пикере, а у скрытого окна webview усыплён целиком. Здесь его нет
    // намеренно — страница про него не спрашивает никогда.
    projectOpenAction: 'new',
    // Тема обоих окон: `dark`, `light` или `system` — идти за темой системы.
    // Умолчание `system`, а не сегодняшняя `dark`: спрошено было именно про
    // это, и `system` — единственное значение, при котором первая отрисовка
    // страницы верна без всякого JS (палитра стоит на медиазапросе, см.
    // `frontend-src/theme.css`).
    theme: 'system',
    // Чем строка списка называет сессию codex и agy: `icon` — знаком вендора,
    // `text` — словом `codex`/`agy`. Читает только страница (vendorNameHtml).
    vendorMark: 'icon',
    // Где значок автопилота в строке списка; шапки Answer настройка не касается.
    autopilotMark: 'always',
    // Кому значок: `autopilot` — сессиям на автопилоте, `manual` — без него.
    autopilotMarkFor: 'autopilot',
    // Где в строке списка полоса шагов задачи; показывать ли её — галка `steps`.
    stepStrip: 'bottom',
    // Что делает клик и Ctrl+клик по строке сессии. `answer` действует только
    // там, где у строки есть пункт Answer.
    sessionClick: 'terminal',
    sessionCtrlClick: 'terminal',
  };

  /**
   * Значение из известного списка — или умолчание.
   *
   * Регистр и пробелы по краям прощаются: человек правит `config.yaml` руками,
   * и `New` там столь же вероятно, сколько `new`. То же самое и теми же
   * словами делает `config_choice` в `src-tauri/src/main.rs` — второй разбор
   * тут неизбежен (одно значение читает страница, другое Rust), и сторож
   * `test/project-open-actions.test.js` держит их вместе.
   */
  function choice(raw, allowed, fallback) {
    const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    // Сравнение без регистра с обеих сторон, ответ — в написании списка: `projectType`.
    return allowed.find(a => a.toLowerCase() === value) ?? fallback;
  }

  const PROJECT_OPEN_ACTIONS = ['new', 'focus'];

  /**
   * Зона FancyZones «монитор-позиция»: `1-1`, `1:1`, `1,1` → `1-1`; прочее —
   * умолчание. Тот же разбор — `parse_zone` в `window_zones.rs` и `zoneOf` в
   * `settings-form.js`.
   */
  function zoneOr(raw, fallback) {
    const m = typeof raw === 'string' && raw.match(/^\s*([1-9]\d*)\s*[-:,]\s*([1-9]\d*)\s*$/);
    return m ? `${m[1]}-${m[2]}` : fallback;
  }

  /** `1,4` — то же, что `1.4`; пустое, нечисло и вне границ — умолчание. */
  function decimalIn(raw, min, max, fallback) {
    const text = String(raw ?? '').trim().replace(',', '.');
    const n = text ? Number(text) : NaN;
    return n >= min && n <= max ? n : fallback;
  }

  // Порядок тот же, что в выпадашке окна настроек (`THEMES` в
  // `settings-form.js`), и сверяет их `test/theme.test.js` вместе с
  // подписями. Третий читатель тех же слов — `theme_script` в `main.rs`:
  // атрибут страницы он ставит сам, до загрузки страницы.
  const THEMES = ['system', 'dark', 'light'];
  const CONTEXT_UNITS = ['tokens', 'percent'];
  const GROUP_SESSIONS = ['machine', 'projectType', 'status'];
  const VENDOR_MARKS = ['icon', 'text'];
  const AUTOPILOT_MARKS = ['always', 'hoverName', 'hoverTime', 'never'];
  const AUTOPILOT_MARK_FOR = ['autopilot', 'manual'];
  const STEP_STRIPS = ['top', 'left', 'right', 'line', 'bottom'];
  const SESSION_CLICKS = ['terminal', 'answer'];

  /**
   * Конфиг с проставленными умолчаниями.
   *
   * Правило одно: испорченная запись выбрасывается, а не роняет весь файл.
   * Пикер без одного проектного хоткея работает; пикер, который не открылся
   * из-за опечатки в yaml, — нет.
   */
  function nonEmpty(value) {
    return typeof value === 'string' && value.trim() !== '';
  }

  /** Маппинг годен только целиком: половина пары ведёт в никуда. */
  function normalizePathMap(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    if (!nonEmpty(src.remote) || !nonEmpty(src.local)) return { ...DEFAULTS.pathMap };
    return { remote: src.remote.trim(), local: src.local.trim() };
  }

  /**
   * Действия открытия из конфига.
   *
   * Правило то же, что и у проектных хоткеев: испорченная запись выбрасывается,
   * а не роняет весь файл. Действие без `id` не отличить от соседнего, без
   * `argv` — нечего запускать; такую запись пропускаем целиком.
   *
   * Клавиша — дело отдельное: неразобранная комбинация обнуляется, но само
   * действие остаётся в меню. Опечатка в хоткее не повод прятать пункт, до
   * которого человек и так дойдёт через ^K.
   *
   * Столкновения решаются в одну сторону и всегда одинаково: встроенная
   * клавиша окна выигрывает у настроенной, а из двух настроенных — первая по
   * порядку. Иначе комбинация досталась бы тому, кто ниже в файле, и подпись в
   * меню обещала бы клавишу, которая ведёт в другое место.
   */
  function normalizeActions(raw) {
    const seenIds = new Set();
    const seenHotkeys = new Set();
    const out = [];
    for (const item of Array.isArray(raw) ? raw : []) {
      if (!item || typeof item !== 'object') continue;
      if (!nonEmpty(item.id) || seenIds.has(item.id.trim())) continue;
      const argv = Array.isArray(item.argv) ? item.argv.filter(a => typeof a === 'string') : [];
      if (!argv.length || argv.length !== (item.argv || []).length) continue;

      const id = item.id.trim();
      seenIds.add(id);
      const parsed = hotkeyApi.parseHotkey(item.hotkey);
      // Сверяются разобранные комбинации, а не строки из файла: `Ctrl+Shift+E`
      // и `Shift+Ctrl+E` — одна и та же клавиша, записанная двумя способами.
      const combo = parsed && `${parsed.code}/${parsed.ctrl}${parsed.meta}${parsed.alt}${parsed.shift}`;
      const taken = !parsed || hotkeyApi.isReserved(parsed) || seenHotkeys.has(combo);
      if (!taken) seenHotkeys.add(combo);
      out.push({
        id,
        label: nonEmpty(item.label) ? item.label.trim() : id,
        hotkey: taken ? '' : item.hotkey.trim(),
        parsedHotkey: taken ? null : parsed,
        // Откуда брать иконку пункта. Пусто — берётся argv[0]; ключ нужен
        // там, где argv[0] не приложение: `cmd /c start` у проводника.
        icon: nonEmpty(item.icon) ? item.icon.trim() : '',
        // Буква пункта в меню ^K, без Ctrl. Пусто — пункт буквы не получает;
        // годность (одна латинская буква, никем не занятая) решает menuKeys в
        // action-hotkey.js, в одном месте на встроенные и настроенные.
        menuKey: nonEmpty(item.menuKey) ? item.menuKey.trim().toLowerCase() : '',
        argv,
      });
    }
    return out;
  }

  /**
   * Размер окна долями экрана — или пикселями, для того, что ни одна доля не
   * называет.
   *
   * Правило то же, что и у соседей: испорченное выбрасывается, а не роняет
   * файл. Ноль — «взять встроенный размер»; `1..=100` — доля экрана;
   * `≥101` — пиксели без верхней границы (её, как и раньше долевую, ставит
   * только экран — `wanted_size`/`fit_to_screen` в Rust). Три случая мимо
   * этих трёх правил читаются тем же нулём: дробное меньше единицы (не доля
   * и не пиксели), `(100..101)` — зазор между долей и пикселями, ни то ни
   * другое, — и `Infinity`/`NaN`/не-число, которые `Number.isFinite` отсеивает
   * раньше остальных проверок. Дробное **внутри** рабочих диапазонов (`65.5`,
   * `1400.5`) принимается как есть — округлять его незачем, экран всё равно
   * зажимает `wanted_size` в Rust.
   *
   * Две проверки тут неизбежны (размер ставит Rust, показывает выбор
   * страница), и они обязаны сходиться на каждом числе, а не только на
   * тексте диапазона: разошедшийся диапазон читался бы формой как принятое
   * значение, а Rust'ом — как отвергнутое, и окно вышло бы не того размера
   * без единого объяснения на экране. Сторож —
   * «таблица граничных значений размера совпадает с Rust» в
   * `test/config-shape.test.js`, гоняющая один и тот же список чисел через
   * `normalizePickerSize` здесь и через `scale_axis` в `main.rs`.
   */
  function normalizePickerSize(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const axis = (half, side) => {
      const value = Number(((src[half] || {}) || {})[side]);
      if (!Number.isFinite(value) || value < 0) return 0;
      if (value === 0) return 0;
      if (value >= 1 && value <= 100) return value; // доля экрана, в процентах
      if (value >= 101) return value; // пиксели, без верхней границы
      return 0; // дробное меньше единицы или зазор между долей и пикселями
    };
    return {
      narrow: { width: axis('narrow', 'width'), height: axis('narrow', 'height') },
      wide: { width: axis('wide', 'width'), height: axis('wide', 'height') },
      answers: {
        width: axis('answers', 'width'), height: axis('answers', 'height'),
        minWidth: axis('answers', 'minWidth'), maxWidth: axis('answers', 'maxWidth'),
      },
      ask: {
        width: axis('ask', 'width'), minWidth: axis('ask', 'minWidth'), maxWidth: axis('ask', 'maxWidth'),
      },
      view: { width: axis('view', 'width'), height: axis('view', 'height') },
    };
  }

  /**
   * Пороги старых строк и их прозрачность.
   *
   * Каждое поле нормализуется отдельно: опечатка в opacity не должна стирать
   * выбранный человеком часовой порог проектов.
   */
  function normalizeStale(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const asNumber = (value) => {
      if (typeof value === 'number') return value;
      if (typeof value === 'string' && value.trim()) return Number(value);
      return NaN;
    };
    const positive = (value, fallback) => {
      const number = asNumber(value);
      return Number.isFinite(number) && number > 0 ? number : fallback;
    };
    const opacity = asNumber(src.opacity);
    // Старый `projectDays` не читается вовсе: единственный поддерживаемый
    // ключ — `projectHours`, и опечатка или отсутствие поля сбрасывает его на
    // умолчание, а не откатывает к дням.
    return {
      enabled: typeof src.enabled === 'boolean' ? src.enabled : DEFAULTS.stale.enabled,
      sessionHours: positive(src.sessionHours, DEFAULTS.stale.sessionHours),
      compactMinutes: positive(src.compactMinutes, DEFAULTS.stale.compactMinutes),
      projectHours: positive(src.projectHours, DEFAULTS.stale.projectHours),
      opacity: Number.isFinite(opacity) && opacity >= 0.1 && opacity <= 1
        ? opacity
        : DEFAULTS.stale.opacity,
    };
  }

  /**
   * Пороги подсветки контекста. Каждый — отдельно, тем же правилом, что у
   * `normalizeStale`: опечатка в одном не сбрасывает остальные. Допустимо
   * 0–100; ноль значит «ступени нет», всё прочее — умолчание.
   */
  function normalizeContextLevels(raw, defaults = DEFAULTS.contextLevels, max = 100) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const bounded = (value, fallback) => {
      const number = typeof value === 'number' ? value
        : typeof value === 'string' && value.trim() ? Number(value) : NaN;
      return Number.isFinite(number) && number >= 0 && number <= max ? number : fallback;
    };
    const out = {};
    for (const key of Object.keys(defaults)) out[key] = bounded(src[key], defaults[key]);
    return out;
  }

  /**
   * Пороги показа и подсветки колонки prompts. Каждый ключ нормализуется
   * отдельно: негодное значение одного откатывает только его к умолчанию.
   * Целое 0..100000; ноль выключает порог показа или ступень подсветки.
   */
  function normalizePrompts(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const d = DEFAULTS.prompts;
    return {
      showFrom: wholeIn(src.showFrom, 0, 100000, d.showFrom),
      warn: wholeIn(src.warn, 0, 100000, d.warn),
      hot: wholeIn(src.hot, 0, 100000, d.hot),
    };
  }

  /**
   * Минуты до конца кеша, с которых мигает кнопка окна. Целое 0…59: ноль
   * значит «выключено» и потому не подменяется умолчанием (как это сделал бы
   * `positive()` у stale), а при 60 и больше мигала бы каждая ждущая сессия
   * весь час. Всё прочее — умолчание.
   */
  function normalizeCacheWarnMinutes(value) {
    return wholeIn(value, 0, 59, DEFAULTS.cacheWarnMinutes);
  }

  /** Целое в границах, иначе умолчание; строка с числом — тоже число. */
  function wholeIn(value, min, max, fallback) {
    const number = typeof value === 'number' ? value
      : typeof value === 'string' && value.trim() ? Number(value) : NaN;
    return Number.isInteger(number) && number >= min && number <= max ? number : fallback;
  }

  /**
   * Ключ `autoCompact`. Копия `settings_from` в `src-tauri/src/auto_compact.rs`:
   * таймер живёт по Rust, а форма показывает по этому разбору. Минут не больше
   * 59 — после часа кэш мёртв, и окно отправки пустое.
   */
  function normalizeAutoCompact(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const d = DEFAULTS.autoCompact;
    return {
      enabled: src.enabled === true,
      threshold: wholeIn(src.threshold, 1, 100, d.threshold),
      after: wholeIn(src.after, 1, 59, d.after),
      extend: src.extend === true,
      extendParents: src.extendParents === true,
      extendAll: src.extendAll === true,
      extendAfter: wholeIn(src.extendAfter, 1, 55, d.extendAfter),
      extendThreshold: wholeIn(src.extendThreshold, 1, 100, d.extendThreshold),
      beforeRun: wholeIn(src.beforeRun, 0, Number.MAX_SAFE_INTEGER, d.beforeRun),
    };
  }

  /**
   * Флаги подложки — по одному на раскладку, независимо друг от друга: порча
   * одного не должна гасить другой, тем же правилом, что и у `normalizeStale`.
   */
  function normalizeScrim(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      narrow: typeof src.narrow === 'boolean' ? src.narrow : DEFAULTS.scrim.narrow,
      wide: typeof src.wide === 'boolean' ? src.wide : DEFAULTS.scrim.wide,
    };
  }

  /** Выключатели блоков статуслайна — каждый сам по себе, мусор — показан. */
  function normalizeStatusline(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const out = {};
    for (const key of Object.keys(DEFAULTS.statusline)) {
      out[key] = typeof src[key] === 'boolean' ? src[key] : DEFAULTS.statusline[key];
    }
    return out;
  }

  /**
   * Клавиша самого окна из конфига. `none` — клавиши нет (Clear в окне
   * настроек): пустая строка ничем не нажимается, а откат к умолчанию вернул бы
   * снятую клавишу.
   */
  function windowKey(raw, parse, fallback) {
    if (String(raw ?? '').trim().toLowerCase() === 'none') return '';
    return parse(raw) ? raw : fallback;
  }

  /** Имя модели из конфига; негодную называет в журнале Rust (`config_model`). */
  const modelName = v => (typeof v === 'string' && !strategyApi.modelProblem(v) ? v.trim() : '');

  /** Раздел `ask`: модификаторы и пресеты окна ввода, скрытый старт и модель Ctrl+Shift+Enter. */
  function normalizeAsk(raw) {
    const src = raw || {};
    const { modifiers, problems } = askApi.normalizeModifiers(src.modifiers);
    const { presets, problems: presetProblems } = askApi.normalizePresets(src.presets, v => modelName(v) !== '');
    const strongModel = modelName(src.strongModel);
    const bad = !strongModel && String(src.strongModel ?? '').trim() !== '';
    return {
      modifiers, presets, strongModel,
      background: typeof src.background === 'boolean' ? src.background : DEFAULTS.ask.background,
      problems: [
        ...problems, ...presetProblems,
        ...(bad ? [`ask.strongModel ${src.strongModel} is not a model name, ignored`] : []),
      ],
    };
  }

  function normalizeConfig(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};

    return {
      sshHost: typeof src.sshHost === 'string' && src.sshHost ? src.sshHost : DEFAULTS.sshHost,
      localSource: typeof src.localSource === 'boolean' ? src.localSource : DEFAULTS.localSource,
      hotkey: typeof src.hotkey === 'string' && src.hotkey ? src.hotkey : DEFAULTS.hotkey,
      projectsHotkey: typeof src.projectsHotkey === 'string'
        ? src.projectsHotkey : DEFAULTS.projectsHotkey,
      tileHotkey: typeof src.tileHotkey === 'string'
        ? src.tileHotkey : DEFAULTS.tileHotkey,
      groupTileHotkey: typeof src.groupTileHotkey === 'string'
        ? src.groupTileHotkey : DEFAULTS.groupTileHotkey,
      historyHotkey: typeof src.historyHotkey === 'string'
        ? src.historyHotkey : DEFAULTS.historyHotkey,
      answersHotkey: typeof src.answersHotkey === 'string'
        ? src.answersHotkey : DEFAULTS.answersHotkey,
      annotateKey: windowKey(src.annotateKey, hotkeyApi.parseAnnotateKey, DEFAULTS.annotateKey),
      closeSessionKey: windowKey(src.closeSessionKey, hotkeyApi.parseCloseSessionKey, DEFAULTS.closeSessionKey).trim(),
      answersAfterSend: ['next', 'close', 'stay'].includes(src.answersAfterSend)
        ? src.answersAfterSend : DEFAULTS.answersAfterSend,
      answersPersistent: src.answersPersistent === true,
      answersReopen: src.answersReopen === true,
      answersIncludeSeen: typeof src.answersIncludeSeen === 'boolean'
        ? src.answersIncludeSeen : DEFAULTS.answersIncludeSeen,
      answersDimAnswered: typeof src.answersDimAnswered === 'boolean'
        ? src.answersDimAnswered : DEFAULTS.answersDimAnswered,
      answersTaskSummary: src.answersTaskSummary !== false,
      answersAllowCommands: src.answersAllowCommands === true,
      answersLineHeight: decimalIn(src.answersLineHeight, 0.8, 3, DEFAULTS.answersLineHeight),
      answersParagraphSpacing: decimalIn(src.answersParagraphSpacing, 0, 4, DEFAULTS.answersParagraphSpacing),
      taskStatusShow: src.taskStatusShow !== false,
      taskStatusAuto: src.taskStatusAuto === true,
      taskStatusList: ['name', 'answer', 'bar'].includes(src.taskStatusList)
        ? src.taskStatusList : DEFAULTS.taskStatusList,
      stepTypeColors: src.stepTypeColors !== false,
      terminal: src.terminal && typeof src.terminal === 'object' && src.terminal.file
        ? { file: src.terminal.file, args: Array.isArray(src.terminal.args) ? src.terminal.args : [] }
        : DEFAULTS.terminal,
      caps: {
        reptyr: Boolean((src.caps || {}).reptyr),
        takeover: Boolean((src.caps || {}).takeover),
      },
      // Единственное поле, где умолчание true: отсутствие ключа значит «как
      // договорились», а не «показывай две сотни транскриптов».
      onlyLive: typeof src.onlyLive === 'boolean' ? src.onlyLive : DEFAULTS.onlyLive,
      searchDesktop: typeof src.searchDesktop === 'boolean' ? src.searchDesktop : DEFAULTS.searchDesktop,
      // `groupByProjectType: true` — прежняя галка; новый ключ главнее.
      groupSessions: choice(src.groupSessions, GROUP_SESSIONS,
        src.groupByProjectType === true ? 'projectType' : DEFAULTS.groupSessions),
      hideOnBlur: typeof src.hideOnBlur === 'boolean' ? src.hideOnBlur : DEFAULTS.hideOnBlur,
      listPersistent: src.listPersistent === true,
      listReopen: src.listReopen === true,
      listZoneOpen: src.listZoneOpen === true,
      listZone: zoneOr(src.listZone, DEFAULTS.listZone),
      answersZoneOpen: src.answersZoneOpen === true,
      answersZone: zoneOr(src.answersZone, DEFAULTS.answersZone),
      backgroundRefresh: typeof src.backgroundRefresh === 'boolean'
        ? src.backgroundRefresh
        : DEFAULTS.backgroundRefresh,
      windowHost: typeof src.windowHost === 'string'
        ? src.windowHost.trim()
        : DEFAULTS.windowHost,
      pathMap: normalizePathMap(src.pathMap),
      actions: normalizeActions(src.actions),
      editor: nonEmpty(src.editor) ? src.editor.trim() : DEFAULTS.editor,
      editorSshRemote: src.editorSshRemote === true,
      pickerSize: normalizePickerSize(src.pickerSize),
      view: {
        images: src.view?.images === 'peek' ? 'peek' : 'view',
        markdown: src.view?.markdown === 'peek' ? 'peek' : 'view',
        // Границы те же, что у `keep_hidden` в `view.rs`: от 6 секунд до недели.
        keepMinutes: decimalIn(src.view?.keepMinutes, 0.1, 10080, DEFAULTS.view.keepMinutes),
      },
      ask: normalizeAsk(src.ask),
      letters: { keepMinutes: decimalIn(src.letters?.keepMinutes, 1, 1440, DEFAULTS.letters.keepMinutes) },
      prompts: normalizePrompts(src.prompts),
      // Модель Ctrl+Enter окна ввода и запасная на случай, когда она совпала с основной.
      projectHotkeyShiftModel: modelName(src.projectHotkeyShiftModel),
      projectHotkeyBackupModel: modelName(src.projectHotkeyBackupModel),
      stale: normalizeStale(src.stale),
      contextLevels: normalizeContextLevels(src.contextLevels),
      // Тысячи токенов; потолок — 10M токенов.
      contextTokenLevels: normalizeContextLevels(
        src.contextTokenLevels, DEFAULTS.contextTokenLevels, 10000),
      contextUnit: choice(src.contextUnit, CONTEXT_UNITS, DEFAULTS.contextUnit),
      cacheWarnMinutes: normalizeCacheWarnMinutes(src.cacheWarnMinutes),
      autoCompact: normalizeAutoCompact(src.autoCompact),
      statusline: normalizeStatusline(src.statusline),
      claudeUsageUrl: typeof src.claudeUsageUrl === 'string'
        ? src.claudeUsageUrl.trim() : DEFAULTS.claudeUsageUrl,
      hideDimmedFromTaskbar: src.hideDimmedFromTaskbar === true,
      scrim: normalizeScrim(src.scrim),
      showOnActiveDisplay: typeof src.showOnActiveDisplay === 'boolean'
        ? src.showOnActiveDisplay
        : DEFAULTS.showOnActiveDisplay,
      openOnActiveDisplay: typeof src.openOnActiveDisplay === 'boolean'
        ? src.openOnActiveDisplay
        : DEFAULTS.openOnActiveDisplay,
      projectOpenAction: choice(
        src.projectOpenAction, PROJECT_OPEN_ACTIONS, DEFAULTS.projectOpenAction,
      ),
      theme: choice(src.theme, THEMES, DEFAULTS.theme),
      vendorMark: choice(src.vendorMark, VENDOR_MARKS, DEFAULTS.vendorMark),
      // Не `choice`: тот приводит к нижнему регистру и `hoverName` не узнал бы.
      autopilotMark: AUTOPILOT_MARKS.includes(src.autopilotMark) ? src.autopilotMark : DEFAULTS.autopilotMark,
      autopilotMarkFor: AUTOPILOT_MARK_FOR.includes(src.autopilotMarkFor) ? src.autopilotMarkFor : DEFAULTS.autopilotMarkFor,
      stepStrip: choice(src.stepStrip, STEP_STRIPS, DEFAULTS.stepStrip),
      sessionClick: choice(src.sessionClick, SESSION_CLICKS, DEFAULTS.sessionClick),
      sessionCtrlClick: choice(src.sessionCtrlClick, SESSION_CLICKS, DEFAULTS.sessionCtrlClick),
    };
  }

  return { DEFAULTS, THEMES, VENDOR_MARKS, AUTOPILOT_MARKS, AUTOPILOT_MARK_FOR, STEP_STRIPS, SESSION_CLICKS, normalizeConfig };
});
