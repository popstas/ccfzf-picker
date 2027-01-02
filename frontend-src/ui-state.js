// Loaded twice: as a <script> in sessions.html and as a module in the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.UiState = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // globalThis, а не `root`: тот виден только внешней функции шима, а внутрь
  // factory не передаётся.
  const groupsApi = typeof module === 'object' && module.exports
    ? require('./session-groups')
    : globalThis.SessionGroups;
  const askApi = typeof module === 'object' && module.exports
    ? require('./picker-ask')
    : globalThis.PickerAsk;

  /**
   * Вид списка, прочитанный из ~/.config/ccfzf-picker/ui.json.
   *
   * Файл пишет сам пикер, но правит его кто угодно и чем угодно, а испорченный
   * вид списка — это пикер, который открывается пустым или без нужных колонок,
   * и починить его изнутри уже нечем. Поэтому здесь не доверяется ничего:
   * незнакомая сортировка заменяется умолчанием, чужие ключи чекбоксов
   * выбрасываются, нелогические значения заменяются умолчанием своего ключа.
   *
   * Набор чекбоксов задаётся `defaults.toggles`: он же и определяет, какие
   * ключи вообще существуют. Так пропавший из интерфейса чекбокс не остаётся
   * жить в файле, а новый получает своё умолчание, а не `false`.
   */

  /**
   * Умолчания одной галки в двух осях.
   *
   * `list` — показывать ли колонку в строке списка (это и значила старая
   * плоская галка). `statusline` — выносить ли галку в статуслайн: место там
   * кончилось, и решать, что туда попадёт, стал человек.
   */
  function axesOf(fallback) {
    if (typeof fallback === 'boolean') return { list: fallback, statusline: false };
    const base = fallback && typeof fallback === 'object' ? fallback : {};
    const axes = { list: Boolean(base.list), statusline: Boolean(base.statusline) };
    if (base.answer !== undefined) axes.answer = base.answer;
    return axes;
  }

  /** Группировки списка на телефоне; первая — умолчание. */
  const PHONE_GROUPS = ['status', 'projectType', 'machine'];

  /**
   * Одна галка из файла.
   *
   * Булево значение — это старая форма ui.json, и понимать её обязательно:
   * иначе первый же запуск после обновления сбросил бы человеку все колонки, и
   * выглядело бы это потерей настроек, а не сменой формата. Значение старой
   * галки кладётся в `list` — она ровно это и значила.
   */
  function normalizeToggle(saved, fallback) {
    const def = axesOf(fallback);
    const src = typeof saved === 'boolean' ? { list: saved }
      : saved && typeof saved === 'object' ? saved : {};
    const pick = (value, other) => (typeof value === 'boolean' ? value : other);
    // Кнопки шапки не имеют галок списка и статуслайна.
    if (fallback?.answer !== undefined && fallback.list === undefined && fallback.statusline === undefined) {
      return { answer: pick(src.answer, def.answer) };
    }
    const out = { list: pick(src.list, def.list), statusline: pick(src.statusline, def.statusline) };
    // Ось `answer` (шапка Answer) есть только у ключей, у чьего умолчания она
    // названа; `'list'` в умолчании — «как list из файла», чтобы у прежнего
    // ui.json шапка не изменилась.
    if (def.answer !== undefined) {
      out.answer = pick(src.answer, def.answer === 'list' ? out.list : def.answer);
    }
    return out;
  }

  // Раскладок две, и умолчания свёрнутости у них разные и по разным причинам:
  // в узкой история оттесняет живые сессии вниз, в широкой у неё своя колонка
  // и она никому не мешает. Один список на обе значил бы, что свёрнутая в
  // узком история опустошает колонку в широком.
  const COLLAPSE_LAYOUTS = ['narrow', 'wide'];

  /**
   * Свёрнутые секции из файла: только то, что человек трогал руками.
   *
   * Отсутствие ключа — не «развёрнута», а «как по умолчанию»: умолчание живёт
   * в коде (picker-sections.js), и так его можно менять, не переписывая людям
   * ui.json. Нелогические значения выбрасываются вместе с чужими раскладками —
   * файл правят чем угодно, а испорченный вид списка чинить изнутри нечем.
   */
  function normalizeFlagMap(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const out = {};
    for (const layout of COLLAPSE_LAYOUTS) {
      const saved = src[layout] && typeof src[layout] === 'object' ? src[layout] : {};
      const one = {};
      for (const key of Object.keys(saved)) {
        if (typeof saved[key] === 'boolean') one[key] = saved[key];
      }
      out[layout] = one;
    }
    return out;
  }

  const normalizeCollapsed = normalizeFlagMap;

  /**
   * Спрятанные панели: та же форма, что у свёрнутости, и то же правило про
   * отсутствующий ключ — «как по умолчанию», то есть показывать.
   *
   * Отдельное поле, а не третье состояние свёрнутости: свернуть и спрятать —
   * разные просьбы. Свёрнутая панель остаётся строкой, по которой видно, что
   * она есть и сколько в ней; спрятанной на экране нет вовсе, и вернуть её
   * можно только из окна настроек. Поэтому же прячут её оттуда, а не
   * клавишей: случайно нажатая клавиша убрала бы панель без следа.
   */
  const normalizeHidden = normalizeFlagMap;

  // Колонок в широкой раскладке пять, и это свойство раскладки, а не файла:
  // прочитай пикер длину из ui.json — номер колонки стал бы зависеть от
  // содержимого файла, который правят чем угодно.
  //
  // Умолчание при этом прежнее: buildSections раскладывает секции по смыслу в
  // первые три, а пустая колонка не рисуется вовсе. Четвёртая и пятая
  // появляются на экране только после того, как человек сам перетащил туда
  // панель, — и видны в момент перетаскивания, когда addDropZones дорисовывает
  // пустые колонки.
  const WIDE_COLUMNS = 5;

  // Доли ширины широкой раскладки: поровну или 2/3 у первой колонки рядом с
  // третьей (правило — `wideColumnGrow` в picker-sections.js). Слова, а не
  // булево: переключатель назван человеком «поровну или 2/3», и третья доля,
  // если появится, встанет сюда же, не меняя формы файла. Первое слово —
  // умолчание: у того, кто переключатель не трогал, ширина прежняя.
  const WIDE_SPLITS = ['equal', 'twoThirds'];

  /**
   * Масштаб текста панели ответов в процентах: 70–200 с шагом 10. Целые
   * проценты, а не множитель: дробный шаг накапливал бы хвосты в файле.
   */
  function normalizeZoom(raw) {
    const n = typeof raw === 'number' && Number.isFinite(raw) ? raw : 100;
    return Math.min(200, Math.max(70, Math.round(n / 10) * 10));
  }

  /**
   * Позиции pin окна по кругу: выключен, до закрытия окна, всегда. Первое —
   * умолчание. В файл из них попадает только `always`: `once` по смыслу живёт
   * до гашения окна, и после перезапуска он обязан быть `off`.
   */
  const PIN_MODES = ['off', 'once', 'always'];

  /** Следующее по кругу; незнакомое считается первым. */
  const nextOf = (list, value) => list[(Math.max(list.indexOf(value), 0) + 1) % list.length];

  /** Следующая позиция pin; незнакомое считается `off`. */
  const nextPin = mode => nextOf(PIN_MODES, mode);

  /**
   * Строки детей head по кругу кнопки: как у всех, сжатые, все дети head одной
   * строкой кружков. Первое — умолчание.
   */
  const CHILD_ROWS = ['full', 'compact', 'minimal'];

  /** Следующее положение; незнакомое считается `full`. */
  const nextChildRows = mode => nextOf(CHILD_ROWS, mode);

  /**
   * Положение из файла. Поля нет — это файл до кнопки: включённая галка
   * `compact children rows` читается как `compact`.
   */
  function normalizeChildRows(saved, legacy) {
    if (saved !== undefined) return CHILD_ROWS.includes(saved) ? saved : CHILD_ROWS[0];
    return normalizeToggle(legacy, false).list ? 'compact' : CHILD_ROWS[0];
  }

  /**
   * Ключи секций из файла: строки, и каждая ровно один раз.
   *
   * Задвоенный ключ — это спор о том, где стоит секция, а не две секции:
   * разрешается он в пользу первой записи, потому что список читается сверху
   * вниз и первое упоминание и есть то место, куда человек её перетащил.
   */
  function normalizeKeys(raw, seen) {
    const src = Array.isArray(raw) ? raw : [];
    const out = [];
    for (const key of src) {
      if (typeof key !== 'string') continue;
      const name = key.trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      out.push(name);
    }
    return out;
  }

  /**
   * Порядок секций из файла: своя половинка у каждой раскладки.
   *
   * Формы у половинок разные, и это не оплошность. В узком списке секции идут
   * одним потоком, и порядок — просто последовательность ключей. В широком
   * секцию можно перенести и в соседнюю колонку, поэтому порядок там —
   * последовательность на каждую колонку: так и колонка, и место внутри
   * неё записаны одной структурой, а разворот её колонка за колонкой даёт
   * ровно тот порядок чтения, по которому ходят `←/→`. Разъедься эти два
   * порядка — стрелка уводила бы не туда, куда смотрит глаз, и поймать это
   * тестом на одну функцию нельзя: врут они согласованно.
   *
   * Пустой список значит «как по умолчанию», а не «секций нет»: умолчание
   * живёт в коде (`buildSections`), и так его можно менять, не переписывая
   * людям ui.json. То же правило, что у `normalizeCollapsed`.
   *
   * Ключ, которого пикер не знает, здесь не выбрасывается — знать про набор
   * секций этот разбор не может вовсе: `past:<N>` приходят и уходят вместе с
   * рабочими столами, и выброси мы ключ опустевшего, его место забылось бы за
   * один опрос. Незнакомое отсеивает уже `buildSections`, где виден настоящий
   * набор.
   */
  function normalizeOrder(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const wideSeen = new Set();
    const wide = [];
    const savedWide = Array.isArray(src.wide) ? src.wide : [];
    for (let i = 0; i < WIDE_COLUMNS; i++) {
      // Общий `wideSeen` на все колонки: одна секция не может стоять в двух
      // колонках сразу, и вторая запись про неё — спор, а не вторая секция.
      wide.push(normalizeKeys(savedWide[i], wideSeen));
    }
    // `types` — порядок типовых секций внутри блока типов проекта, общий для
    // обеих раскладок: блок в них один и тот же. Имена типов, а не ключи
    // `type:*` — в `narrow`/`wide` блок и так стоит одним ключом `live`.
    // `statuses` — то же для групп по статусу.
    return {
      narrow: normalizeKeys(src.narrow, new Set()), wide,
      types: normalizeKeys(src.types, new Set()), statuses: normalizeKeys(src.statuses, new Set()),
    };
  }

  /** Окно быстрого ввода задачи: свой масштаб, черновики проектов, отправленное. */
  function normalizeAsk(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      zoom: normalizeZoom(src.zoom),
      drafts: askApi.normalizeDrafts(src.drafts),
      pending: askApi.normalizePending(src.pending),
    };
  }

  const ANSWERS_DRAFTS_LIMIT = 50;
  // Черновики с попыткой отправки человеку считаются отдельно: вытесненная
  // карточка вернулась бы чистой, и то же сообщение ушло бы второй раз.
  const ANSWERS_SENDS_LIMIT = 200;
  const isFilled = v => typeof v === 'string' && v !== '';

  /** Выборы `1a 2b`; кривые вопросы отбрасываются: на них `restoreDraft` уронил бы отрисовку. */
  function normalizePicks(raw) {
    if (!raw || !isFilled(raw.version) || !Array.isArray(raw.picks)) return null;
    const picks = raw.picks.filter(p => p && Number.isFinite(p.n) && isFilled(p.letter));
    // Без букв черновик нужен только фокусу на Send: всё отвечено своим текстом.
    if (!picks.length && raw.onSend !== true) return null;
    const qs = raw.questions;
    const whole = Array.isArray(qs) && qs.every(q => q
      && (q.options === undefined || (Array.isArray(q.options) && q.options.every(Boolean))));
    return {
      version: raw.version, current: Number.isFinite(raw.current) ? raw.current : null, picks,
      ...(raw.onSend === true && { onSend: true }),
      ...(whole && { questions: qs }),
    };
  }

  /** Черновик ответа одного сообщения; пустой — null. */
  function normalizeAnswersDraft(raw) {
    if (!raw || !isFilled(raw.key)) return null;
    const notes = (Array.isArray(raw.notes) ? raw.notes : [])
      .filter(n => n && isFilled(n.comment))
      .map(n => ({
        quote: isFilled(n.quote) ? n.quote : '', comment: n.comment, at: Number.isFinite(n.at) ? n.at : 0,
        // Номер вопроса и сам вопрос — только у своего ответа на вопрос.
        ...(Number.isFinite(n.q) && { q: n.q }),
        ...boundTo(n),
      }));
    const picks = normalizePicks(raw.picks);
    const reply = isFilled(raw.reply) ? raw.reply : '';
    // Уточнения вопросов и цитат (`?`) — только с ответом: ожидающие и ошибки живут в памяти страницы.
    const asks = (Array.isArray(raw.asks) ? raw.asks : [])
      .filter(a => a && (Number.isFinite(a.q) || isFilled(a.quote)) && Number.isFinite(a.at) && isFilled(a.text))
      .map(a => ({
        ...(Number.isFinite(a.q) ? { q: a.q } : { quote: a.quote, near: Number.isFinite(a.near) ? a.near : 0 }),
        ...boundTo(a),
        ask: typeof a.ask === 'string' ? a.ask : '',
        at: a.at,
        text: a.text,
        ...(a.folded === true && { folded: true }),
      }));
    const messages = (Array.isArray(raw.messages) ? raw.messages : []).map(normalizeMessage).filter(Boolean);
    if (!notes.length && !picks && !reply && !asks.length && !messages.length) return null;
    // `carry` — набранное не привязано к сообщению: идёт за сессией, пока не отправлено.
    const carry = raw.carry === true && (notes.length > 0 || reply !== '');
    return { key: raw.key, ...(notes.length && { notes }), ...(picks && { picks }), ...(reply && { reply }), ...(asks.length && { asks }), ...(messages.length && { messages }), ...(carry && { carry }) };
  }

  const MESSAGE_STATES = new Set(['idle', 'rewriting', 'sending', 'unknown', 'sent']);

  /**
   * Карточка сообщения человеку (`picker-messages.js`) на диске. Галочка сюда не
   * пишется — иначе Enter после перезапуска отправил бы забытое. `sending`
   * читается как `unknown`: исход неизвестен, и проверяет его `check`.
   * `rewriting` — прежний текст: ответ форка уже некому отдать. Карточка,
   * неотличимая от свежей, не хранится.
   */
  function normalizeMessage(m) {
    if (!m || !Number.isInteger(m.block) || m.block < 0 || !isFilled(m.source) || !isFilled(m.session)
      || typeof m.text !== 'string' || !MESSAGE_STATES.has(m.state)) return null;
    const state = m.state === 'sending' ? 'unknown' : m.state === 'rewriting' ? 'idle' : m.state;
    const attempt = Number.isInteger(m.attempt) && m.attempt > 0 ? m.attempt : 0;
    const why = m.state === 'sending' ? 'the picker was closed while sending' : isFilled(m.why) ? m.why : '';
    const prev = typeof m.prev === 'string' ? m.prev : undefined;
    if (state === 'idle' && prev === undefined && m.edited !== true && !attempt && !why) return null;
    const numbers = ['chatId', 'topic', 'reply', 'startedAt', 'messageId', 'sentAt']
      .filter(k => Number.isFinite(m[k])).map(k => [k, m[k]]);
    return {
      block: m.block, source: m.source, session: m.session, text: m.text, state, attempt, checked: false,
      ...Object.fromEntries(numbers),
      ...(isFilled(m.title) && { title: m.title }),
      // Адресат из метки блока — то, что человек видел при галочке: по нему идёт `check`.
      ...(isFilled(m.to) && { to: m.to }),
      ...(isFilled(m.username) && { username: m.username }),
      ...(prev !== undefined && { prev }),
      ...(m.edited === true && { edited: true }),
      ...(why && { why }),
      ...(m.reported === true && { reported: true }),
    };
  }

  /** Привязка комментария или уточнения к вопросу — только заполненные поля. */
  const boundTo = r => ({
    ...(isFilled(r.qv) && { qv: r.qv }),
    ...(isFilled(r.qt) && { qt: r.qt }),
    ...(isFilled(r.qk) && { qk: r.qk }),
  });

  const holdsSend = d => !!d.messages?.some(m => m.state !== 'idle' && m.state !== 'rewriting' || m.attempt > 0);

  /** Неясный исход не вытесняется вовсе: карточка вернулась бы чистой, без `check`. */
  const inDoubt = d => !!d.messages?.some(m => m.state === 'unknown');

  /** Последние по порядку, у каждого из двух родов свой предел. */
  function capDrafts(list) {
    let sends = 0;
    let plain = 0;
    return list.slice().reverse()
      .filter(d => inDoubt(d) || (holdsSend(d) ? ++sends <= ANSWERS_SENDS_LIMIT : ++plain <= ANSWERS_DRAFTS_LIMIT))
      .reverse();
  }

  /**
   * Черновики режима ответов — массивом, а не объектом: Rust переписывает ключи
   * объекта по алфавиту, а по порядку здесь отсекаются давние.
   */
  function normalizeAnswersDrafts(raw) {
    return capDrafts((Array.isArray(raw) ? raw : []).map(normalizeAnswersDraft).filter(Boolean));
  }

  /**
   * Список черновиков с новым состоянием одного: изменённый уходит в конец,
   * пустой убирается. Не изменился — возвращается тот же список, писать нечего.
   */
  function keepAnswersDraft(list, draft) {
    const next = normalizeAnswersDraft(draft);
    const was = list.find(d => d.key === draft.key);
    if (JSON.stringify(was || null) === JSON.stringify(next)) return list;
    const rest = list.filter(d => d !== was);
    return capDrafts(next ? [...rest, next] : rest);
  }

  function normalizeUiState(raw, defaults) {
    const base = defaults || {};
    const baseToggles = base.toggles || {};
    const src = raw && typeof raw === 'object' ? raw : {};
    const srcToggles = src.toggles && typeof src.toggles === 'object' ? src.toggles : {};

    const toggles = {};
    for (const key of Object.keys(baseToggles)) {
      toggles[key] = normalizeToggle(srcToggles[key], baseToggles[key]);
    }
    return {
      sort: groupsApi.normalizeSort(src.sort),
      toggles,
      // Третье поле верхнего уровня, а не запись в toggles: у галки две оси
      // и чекбокс в статуслайне, а режим окна — не колонка. Нелогичное
      // значение читается как узкое окно: испорченный файл не должен
      // открывать окно, которого человек не просил.
      fullscreen: src.fullscreen === true,
      // Четвёртое поле верхнего уровня, рядом с sort/toggles/fullscreen.
      collapsed: normalizeCollapsed(src.collapsed),
      // Пятое, рядом с ними же: порядок секций, свой у каждой раскладки.
      order: normalizeOrder(src.order),
      // Шестое: спрятанные панели, той же формы, что и свёрнутость.
      hidden: normalizeHidden(src.hidden),
      // Седьмое: режим иерархии head-сессий — кнопка рядом с `^F`, и по той
      // же причине поле своё, а не галка: это режим списка, а не колонка, и
      // ни второй оси, ни чекбокса в статуслайне у него нет. Нелогичное
      // значение читается как выключенный режим — испорченный файл не должен
      // переставлять человеку список.
      tree: src.tree === true,
      // Восьмое: доли ширины широкой раскладки. Незнакомое слово читается
      // как «поровну» — испорченный файл не должен менять человеку ширину.
      wideSplit: WIDE_SPLITS.includes(src.wideSplit) ? src.wideSplit : WIDE_SPLITS[0],
      // Девятое: размер текста панели ответов (Ctrl+= / Ctrl+-).
      answersZoom: normalizeZoom(src.answersZoom),
      // Десятое: pin окна. Помнится только `always` — `once`, мусор и
      // отсутствие поля читаются как `off`.
      pin: src.pin === 'always' ? 'always' : 'off',
      // Одиннадцатое: окно `ask`. Черновики пишет только пикер, но окно
      // настроек обязано вернуть их в файл целыми.
      ask: normalizeAsk(src.ask),
      // Двенадцатое: строки детей head (кнопка рядом с режимом иерархии).
      childRows: normalizeChildRows(src.childRows, srcToggles.compactChildren),
      // Тринадцатое: черновики режима ответов, по той же схеме, что `ask`.
      answersDrafts: normalizeAnswersDrafts(src.answersDrafts),
      // Четырнадцатое: окно View — размер шрифта markdown (масштаб картинки
      // не помнится).
      view: { zoom: normalizeZoom(src.view?.zoom) },
      // Пятнадцатое: список карточками (`^J`), пишет окно списка.
      cards: src.cards === true,
      // Шестнадцатое: окно переписки — «All / Unrelated only» и размер шрифта.
      chat: { related: src.chat?.related === true, zoom: normalizeZoom(src.chat?.zoom) },
      // Семнадцатое: вид списка на телефоне (кнопка View); окна пикера его не читают.
      phone: {
        group: PHONE_GROUPS.includes(src.phone?.group) ? src.phone.group : PHONE_GROUPS[0],
        title: src.phone?.title !== false,
      },
    };
  }

  /**
   * Что уходит в файл. Ровно то же, что читается: лишнего в ui.json пикер не
   * пишет — файл маленький и человекочитаемый, и заглянувший в него не должен
   * гадать, что из этого пикер и правда помнит.
   */
  function uiStateToSave(ui) {
    return normalizeUiState(ui, { toggles: ui.toggles || {} });
  }

  /**
   * Ключи ui.json по окнам. `ui.json` пишут шесть страниц, а Rust сливает по
   * ключам верхнего уровня (`merge_ui`), поэтому каждая шлёт только своё —
   * иначе одна затирала бы черновики другой своим старым снимком. `picker` —
   * всё, чего нет у `ask` и `answers`.
   */
  const OWNED_UI = {
    ask: ['ask'],
    answers: ['answersZoom', 'answersDrafts'],
    view: ['view'],
    chat: ['chat'],
    settings: ['toggles', 'collapsed', 'order', 'hidden', 'wideSplit'],
  };

  function ownedUi(role, ui) {
    const others = [...OWNED_UI.ask, ...OWNED_UI.answers, ...OWNED_UI.view, ...OWNED_UI.chat];
    const keys = role === 'picker' ? Object.keys(ui).filter(k => !others.includes(k)) : OWNED_UI[role];
    return Object.fromEntries(keys.map(k => [k, ui[k]]));
  }

  /**
   * Плоская карта «показывать ли колонку» для рисовальщиков строк.
   *
   * Отдельная функция, а не второе поле состояния: рисовальщикам
   * (session-glyph) про статуслайн знать незачем, а держать две карты в
   * рассинхроне — вернейший способ показать колонку, которую выключили.
   */
  function listColumns(toggles) {
    const out = {};
    for (const key of Object.keys(toggles || {})) out[key] = Boolean((toggles[key] || {}).list);
    return out;
  }

  /** Что показывает шапка окна Answer: ключ галки → ось `answer`. */
  function answerColumns(toggles) {
    return Object.fromEntries(Object.entries(toggles || {})
      .filter(([, axes]) => axes && axes.answer !== undefined)
      // `'list'` дожить досюда может только без загрузки ui.json.
      .map(([key, axes]) => [key, axes.answer === 'list' ? Boolean(axes.list) : Boolean(axes.answer)]));
  }

  return { answerColumns, normalizeUiState, uiStateToSave, ownedUi, keepAnswersDraft, listColumns, normalizeZoom, nextPin, PIN_MODES, nextChildRows, WIDE_COLUMNS, WIDE_SPLITS };
});
