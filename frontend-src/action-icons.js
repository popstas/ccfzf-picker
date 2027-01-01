// Loaded twice: as a <script> in sessions.html and as a module in the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ActionIcons = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  /**
   * Значки пунктов, у которых приложения нет.
   *
   * Два знака взяты из строки списка не для красоты: `▣` там помечает
   * открытое окно. `●` — не тот же знак, что в списке (там непросмотренная
   * сессия горит кружком `.dot.review`, крашенным CSS), а тот же цвет и та же
   * круглая форма: совпадение достаточное, чтобы знак читался как то же самое
   * дело.
   */
  const GLYPHS = {
    new: { text: '+' },
    // Приглашение шелла: пункт открывает терминал в том же каталоге, а `+`
    // рядом заводит в нём сессию агента. Пара читается формой — знак нового
    // отвечает «ещё одна», этот «сюда руками».
    terminal: { text: '❯' },
    info: { text: 'ⓘ' },
    editor: { text: '✎' },
    unread: { text: '●', cls: 'unread' },
    // Пустой кружок против залитого у `unread`: пара читается формой, а не
    // цветом — цвет у «просмотрено» был бы нейтральным и пропал бы в меню.
    seen: { text: '○' },
    attach: { text: '⧉' },
    'open-remote': { text: '▣' },
    // Стрелка по кругу, а не `▣`: восстановление снимка — «вернуть как было»,
    // а не «открыть окно». Знак открытого окна занят соседним пунктом, и
    // повтори мы его здесь, два разных дела читались бы одинаково.
    restore: { text: '⟲' },
    // Раскладки рисуются собой: сетка из четвертей — плитка, две сдвинутые
    // рамки — каскад. Пара читается формой, как `unread`/`seen`: вопрос у
    // человека не «раскладка ли это», а «какая именно».
    tile: { text: '▦' },
    cascade: { text: '❐' },
    close: { text: '×' },
    'close-window': { text: '×' },
  };

  /**
   * Октикон `mark-github`, 16×16, вшитый строкой.
   *
   * Картинка тут не от exe, а своя: у PR приложения нет вовсе — есть служба, и
   * узнают её по значку, а не по стрелке `↗`, которая стояла тут раньше и
   * значила «уедет наружу», а не «GitHub». Файлом рядом класть нельзя: статику
   * собирает `scripts/prepare-frontend.js` перечислением, и картинка приехала
   * бы в бинарь только вместе с правкой того списка. Цвет прибит гвоздями
   * (`fill`), а не взят из `currentColor`: внутрь `<img>` каскад страницы не
   * попадает.
   */
  /**
   * Заливка монохромных знаков (GitHub, OpenAI) — по теме, а не одна на обе.
   *
   * Внутрь `<img>` каскад страницы не попадает, поэтому `currentColor` тут не
   * работает и цвет обязан быть вшит в сам `data:`-URI. Отсюда две заливки:
   * светлая на тёмном фоне и тёмная на светлом — иначе на светлой теме знак
   * исчез бы с экрана. Пересобирает картинку `loadActionIcons` на странице,
   * та же дорога, какой значки перечитываются на `config-changed`.
   */
  const MONO_FILL = { dark: '#e6edf3', light: '#1f2328' };
  const fill = (theme) => MONO_FILL[theme] || MONO_FILL.dark;

  /** Квадратный знак 16×16 с сеткой `box` как `data:`-URI; `attrs` — добавка к `<svg>`. */
  const svgUri = (box, body, attrs = '') => 'data:image/svg+xml;utf8,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${box} ${box}" width="16" height="16"${attrs}>${body}</svg>`,
  );

  const githubMark = (theme) => svgUri(16,
    `<path fill="${fill(theme)}" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38`
    + ' 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53'
    + '.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95'
    + ' 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27'
    + 'c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95'
    + '.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/>',
  );

  /**
   * Логотип OpenAI для пунктов Codex (`codex-new`, `codex-continue`).
   *
   * Вшит строкой, как `githubMark`: агент запускается на удалённом хосте по
   * ssh, локального exe на машине пикера может не быть, а на маке иконки exe
   * не достаются вовсе.
   */
  const openaiMark = (theme) => svgUri(24,
    `<path fill="${fill(theme)}" d="M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z"/>`,
  );

  /**
   * Арка Google Antigravity для пунктов `agy-new` и `agy-continue`.
   *
   * Четырёхцветный градиент читается на обоих фонах, поэтому знак один на
   * тёмную и светлую тему.
   */
  const ANTIGRAVITY_MARK = svgUri(24,
    '<defs><linearGradient id="ag" x1="15%" y1="10%" x2="85%" y2="90%">'
    + '<stop offset="0%" stop-color="#3186FF"/>'
    + '<stop offset="38%" stop-color="#00B95C"/>'
    + '<stop offset="70%" stop-color="#F4B400"/>'
    + '<stop offset="100%" stop-color="#EA4335"/>'
    + '</linearGradient></defs>'
    + '<path fill="url(#ag)" d="M4.6 20.5c-.9 0-1.4-.9-.9-1.7l6.6-14c.7-1.4 2.7-1.4 3.4 0l6.6 14c.5.8 0 1.7-.9 1.7h-2.8c-.5 0-.9-.3-1.1-.7-1.2-2.6-2.2-4.6-3.5-4.6s-2.3 2-3.5 4.6c-.2.4-.6.7-1.1.7H4.6Z"/>',
  );

  /** Полумесяц для пункта `snooze` («Snooze…») — монохромный по теме. */
  const snoozeMark = (theme) => svgUri(16,
    `<path fill="${fill(theme)}" d="M6.2 1.5a6.5 6.5 0 1 0 8.3 8.3 5 5 0 0 1-8.3-8.3Z"/>`,
  );

  // Перечёркнутый глаз — тот же знак, что у модификатора `background` окна ask.
  const askApi = typeof module === 'object' && module.exports
    ? require('./picker-ask')
    : globalThis.PickerAsk;
  const strokeMark = (theme, body) => svgUri(24, body,
    ` fill="none" stroke="${fill(theme)}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"`);

  // Тот же человек, что в строке. Залитая часть рисунка берёт `currentColor`,
  // а внутрь `<img>` цвет страницы не попадает — он задан атрибутом `color`.
  const autopilotMark = (theme) => svgUri(16, askApi.AUTOPILOT_SHAPE,
    ` color="${fill(theme)}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"`);

  // Простое окно для `Show`: `▣` занят пунктом `open-remote`.
  const WINDOW_SHAPE = '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18"/>';

  /** Колокольчик для пункта `unsnooze` («Unsnooze») — монохромный по теме. */
  const unsnoozeMark = (theme) => svgUri(16,
    `<path fill="${fill(theme)}" d="M8 1.5a4.5 4.5 0 0 0-4.5 4.5v2.6L2 10.8v.7h12v-.7l-1.5-2.2V6A4.5 4.5 0 0 0 8 1.5Zm0 13a1.8 1.8 0 0 0 1.7-1.3H6.3A1.8 1.8 0 0 0 8 14.5Z"/>`,
  );

  /** Пламя для пункта `auto-extend` («Auto extend…») — монохромный по теме. */
  const autoExtendMark = (theme) => svgUri(16,
    `<path fill="${fill(theme)}" d="M8.7 1.3c.2 2.2-1.2 3.6-2.3 4.8C5.1 7.4 4.2 8.7 4.2 10.3a3.8 3.8 0 0 0 7.6 0c0-2-1-3.5-2.1-4.8-.1 1-.6 1.7-1.4 2.1.4-1.7.8-3.7.4-6.3Z"/>`,
  );

  /** Перечёркнутое пламя для пункта `auto-extend-stop` («Stop auto extend») — монохромный по теме. */
  const autoExtendStopMark = (theme) => svgUri(16,
    `<path fill="${fill(theme)}" d="M8.7 1.3c.2 2.2-1.2 3.6-2.3 4.8-.4.4-.8.9-1.1 1.4l5.8 5.8a3.8 3.8 0 0 0 .7-3c0-2-1-3.5-2.1-4.8-.1 1-.6 1.7-1.4 2.1.4-1.7.8-3.7.4-6.3ZM4.2 10.3a3.8 3.8 0 0 0 5.3 3.5l-5-5a3.7 3.7 0 0 0-.3 1.5Z"/>`
    + `<path stroke="${fill(theme)}" stroke-width="1.6" stroke-linecap="round" d="M2.2 2.2l11.6 11.6"/>`,
  );

  /** Знак Claude для окна ask — звёздочка своим рисунком, в цвете агента. */
  const CLAUDE_MARK = svgUri(24, '<path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6L5.6 18.4"/>',
    ' fill="none" stroke="#d97757" stroke-width="2.6" stroke-linecap="round"');

  /** Картинки, которые не нужно ни у кого спрашивать. */
  const imagesFor = (theme) => {
    const openai = openaiMark(theme);
    return {
      pr: githubMark(theme),
      'claude-new': CLAUDE_MARK,
      'codex-new': openai,
      'codex-continue': openai,
      'agy-new': ANTIGRAVITY_MARK,
      'agy-continue': ANTIGRAVITY_MARK,
      snooze: snoozeMark(theme),
      unsnooze: unsnoozeMark(theme),
      'auto-extend': autoExtendMark(theme),
      'auto-extend-stop': autoExtendStopMark(theme),
      background: strokeMark(theme, askApi.ICONS.background),
      autopilot: autopilotMark(theme),
      answer: strokeMark(theme, askApi.ICONS.answer),
      show: strokeMark(theme, WINDOW_SHAPE),
    };
  };

  /** Настроенное действие, чей exe не нашёлся: нейтральное «запустить». */
  const FALLBACK = { text: '▸' };

  /**
   * Где искать агента ради значка пункта `new`.
   *
   * Кандидатов два, и второй не от жадности: своей строки в `PATH` у агента на
   * Windows может не быть вовсе — установщик кладёт его в каталог с версией
   * внутри имени. Версия меняется с каждым обновлением, поэтому в пути стоит
   * `*`: жёсткий путь протух бы молча, значок просто исчез бы. Разбирает `*`
   * Rust (`icons.rs`), он же берёт первого кандидата, который дал иконку.
   */
  const NEW_ICON_PATHS = ['claude.exe', '%APPDATA%\\Claude\\claude-code\\*\\claude.exe'];

  /**
   * Что спросить у Rust.
   *
   * Список собирает страница, а не Rust: тот умеет ровно «дай иконку этого
   * файла» и про меню не знает ничего. `icon` перевешивает `argv[0]` — он и
   * заведён ради случая, когда argv[0] не приложение (`cmd /c start` у
   * проводника). Пункт `new` в конфиге не описан, но иконку у него взять
   * есть откуда — у агента; нет агента на машине — встанет глиф.
   */
  function iconSpecs(config, editorIcon) {
    const specs = NEW_ICON_PATHS.map(path => ({ id: 'new', path }));
    // Файл редактора нашёл Rust (`editor_info`) — он один знает, что стоит
    // на машине. Нет файла (мак, свой вариант, не найден) — встанет глиф.
    if (editorIcon) specs.push({ id: 'editor', path: editorIcon });
    for (const action of (config && config.actions) || []) {
      const path = action.icon || (action.argv || [])[0] || '';
      if (path) specs.push({ id: action.id, path });
    }
    return specs;
  }

  /**
   * Значок строки меню: картинка, если она есть, иначе глиф.
   *
   * Иконка приложения главнее вшитой картинки: `IMAGES` — про пункты, у
   * которых приложения нет, и настроенный exe на том же id значил бы, что
   * приложение всё-таки появилось.
   *
   * Возвращается описание, а не готовый HTML: экранирование живёт на
   * странице, вместе с остальной сборкой строки, — второй escapeHtml здесь
   * разошёлся бы с ним молча.
   */
  function actionIcon(action, icons, theme) {
    const id = (action || {}).id;
    // Пункт-выбор (меню View на телефоне): галка у выбранного, у прочих пусто.
    if (String(id).startsWith('view:')) return { kind: 'glyph', text: action.checked ? '✓' : '' };
    const src = (icons || {})[id] || imagesFor(theme)[id];
    if (src) return { kind: 'img', src };
    const glyph = GLYPHS[id] || FALLBACK;
    return { kind: 'glyph', text: glyph.text, cls: glyph.cls || '' };
  }

  return { GLYPHS, imagesFor, iconSpecs, actionIcon };
});
