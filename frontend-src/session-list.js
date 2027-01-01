(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SessionList = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // globalThis, а не `root`: тот виден только внешней функции шима, а внутрь
  // factory не передаётся.
  const agentApi = typeof module === 'object' && module.exports
    ? require('./session-agent')
    : globalThis.SessionAgent;
  const windowApi = typeof module === 'object' && module.exports
    ? require('./session-windows')
    : globalThis.SessionWindows;
  const stepsApi = typeof module === 'object' && module.exports
    ? require('./session-steps')
    : globalThis.SessionSteps;

  /**
   * Строки списка из ответа агрегатора.
   *
   * Фоновый агент своей строки не получает: он форкнут от родителя и работает
   * вместо него. Его поля подставляются в строку родителя, а сам он из списка
   * исключается — иначе форк отобрал бы у родителя его же окно.
   *
   * Подставляются при этом не только поля агента: окно и живость — тоже.
   * Терминал у форка бывает: фоновое задание занимает собой то самое окно, из
   * которого его завели, и трекер привязывает окно к его id.
   *
   * Имена полей здесь — те же, что читают отрисовщики (session-glyph.js,
   * session-info.js, session-groups.js, picker-filter.js): всё, что пришло из
   * записи агента, носит префикс `agent`, а `pr_url` и `lastActivity` названы
   * так же, как у них. Один словарь на весь проект — иначе строка собирается
   * под одними именами, а рисуется по другим, и половина колонок молча пустеет.
   * Единственное поле, которое строка не отдаёт наружу, — `label`: его
   * приписывает labelSessions (session-groups.js) уже над готовым списком.
   */
  /**
   * Имя машины окна этой карточки, если оно чужое, и пустота, если своё.
   *
   * Своё имя тут шум: у большинства карточек окно там же, где пикер, и поле
   * из повторяющегося имени машины не сообщало бы ничего. Наружу — имя как
   * его написал трекер, а не приведённое к нижнему регистру: сравнивают
   * машины без учёта регистра (`windowApi.normHost`), а показывают как есть.
   *
   * Раньше это была функция `foreignHosts`, отдававшая список: одна строка
   * несла все окна сессии разом, и чужих машин у неё могло быть несколько.
   * Теперь окон в строке одно (карточка — по одной на окно), и вопрос всегда
   * «эта машина своя или чужая», а не «какие из них чужие».
   */
  function windowHostOf(win, configHost) {
    const raw = win && win.host;
    const host = windowApi.normHost(raw);
    if (!host) return '';
    const mine = windowApi.normHost(configHost);
    if (host === mine) return '';
    return String(raw).trim();
  }

  /**
   * Путь к иконке окна — только у окна **этой** машины, иначе пустая строка.
   *
   * Путь абсолютный и живёт на машине трекера (диск той Windows): у
   * окна соседней машины он здесь не прочитается, а на одноимённом пути мог бы
   * лежать совсем другой файл. Поэтому вопрос задаётся тем же сравнением имён,
   * каким `windowHostOf` решает «чужая ли это машина», — второе правило о том
   * же самом разошлось бы с первым. Имя своей машины не названо — тоже пусто:
   * своё окно тогда не отличить от чужого.
   *
   * Пустая строка, а не отсутствие поля — то же правило, что у `windowTitle`:
   * поля строки склеиваются в стог поиска, и `undefined` уехал бы туда словом.
   * Путь пишет чужой процесс, поэтому просеивается по типу.
   */
  function windowIconOf(win, configHost) {
    const host = windowApi.normHost(win && win.host);
    const mine = windowApi.normHost(configHost);
    if (!host || !mine || host !== mine) return '';
    return typeof win.icon === 'string' ? win.icon.trim() : '';
  }

  /**
   * Машина, названная источником строки.
   *
   * Ответ на вопрос «чья это сессия» у строки без окна: раньше его давало
   * отсутствие окна («нет окна — значит своя»), и при одном источнике это было
   * верно. С двумя источниками так соврёшь: удалённая сессия без окна встала бы
   * в блок местных. Зовётся только когда источников в ответе больше одного
   * (см. `ambiguous` в `buildSessionList`) — при одном сравнивать нечего, и
   * прежнее «нет окна — значит своя» остаётся верным.
   *
   * **Но отвечает так только машина, у которой есть свой оконный трекер.**
   * На машине без трекера окна не видит никто: сессии там живут в терминалах,
   * открытых с других машин по ssh, и «записи окна нет» значит на ней «никто
   * не смотрит», а не «окно там». Блок `Active on <host>` собирался из таких
   * строк не по машине, а по удаче привязки: сессия, заведённая `claude -n`,
   * попадала в местный блок (заголовок окна совпал с именем, трекер привязал),
   * а её соседка из того же терминала — в «чужой». Терминал у обеих один и тот
   * же, и Enter у обеих делает одно и то же — открывает его здесь.
   *
   * Список живых трекеров тот же, каким живут снимки и подъём окна
   * (`trackerHosts`): протухший файл агрегатор выбрасывает сам. Имя источника
   * при этом бывает в форме `user@host` — сравнивается хвост, а наружу поле
   * отдаётся дословно, как записан `sshHost`: этой же строкой адресуются
   * действия, и «красивое» имя машины увело бы ssh не туда.
   */
  function sourceHostOf(source, trackedHosts) {
    const label = String(source || '').trim();
    if (!label || label === 'local') return '';
    const host = windowApi.normHost(label.slice(label.lastIndexOf('@') + 1));
    if (!host || !trackedHosts.has(host)) return '';
    return label;
  }

  /**
   * Живёт ли сессия в приложении Claude Desktop.
   *
   * Общая на двоих: по ней рисуется глиф `c` в колонке окна
   * (`windowHtml` в session-glyph.js) и по ней же фильтр «only windowed»
   * считает такую строку оконной (`buildSessionsPayload` в
   * session-groups.js). Два правила про одно разошлись бы молча — и уже
   * разошлись: пометка окна в строке стояла, а отсев «покажи то, что сейчас
   * на экране» строку выбрасывал.
   *
   * Своей машины предикат не спрашивает, в отличие от `isDesktopRow`
   * (open-transport.js): та решает, куда вести Enter, и ссылка работает
   * только у себя, — а пометка честна и у чужой строки. Сессия в приложении
   * соседней машины на экране всё-таки открыта.
   */
  function inDesktopApp(row) {
    return (row || {}).entrypoint === 'claude-desktop';
  }

  /**
   * Знает ли строка свою долю контекста.
   *
   * Считает её перехват статуслайна (`claude-wt-statusline.sh`), а стоит он не
   * везде. У Claude Desktop статуслайна нет вовсе. На машине без хуков — ни на
   * Windows, ни на маке — его тоже нет, и состояние такой строке собирает сам
   * агрегатор из хвоста транскрипта; узнаётся такая запись по `source`. В
   * обоих случаях `contextPct` приходит нулём, и показанный ноль был бы
   * единственным числом строки, которое врёт.
   *
   * Оговорка к правилу «ноль честнее пустоты», а не отмена его: то правило
   * написано про случай, где «данных нет» и «правда ноль» неразличимы, —
   * здесь признак прямой.
   *
   * Общая на строку и карточку (`usageHtml` и `session-info.js`): два места об
   * одном факте разошлись бы молча. До появления второго случая правило и
   * стояло двумя выражениями — сойтись им помогало только то, что случай был
   * один.
   */
  function knowsContext(row) {
    return !inDesktopApp(row) && (row || {}).agentSource !== 'transcript';
  }

  /**
   * Целое ≥ 0 из поля агрегатора; всё прочее (строка, минус, null, NaN) — 0.
   * Ноль у обоих полей и значит «не знаем»: старый ccfzf их не пишет, а
   * мусор в записи не должен показаться числом на экране.
   */
  function wholeCount(value) {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
  }

  /**
   * Токены короткой записью: `243k`, от 999 500 — `1.2M`, ноль — `0k`.
   * Граница миллиона не 1000k: 999 500 округлилось бы в «1000k».
   */
  function formatTokens(n) {
    const count = wholeCount(n);
    return count >= 999500 ? `${(count / 1e6).toFixed(1)}M` : `${Math.round(count / 1000)}k`;
  }

  /** `taskStatus` из `--state` белым списком: чей ход по последнему ответу. Без названия — null. */
  function taskStatusOf(status) {
    const name = typeof status?.name === 'string' ? status.name.trim() : '';
    if (!name) return null;
    return {
      name,
      turn: typeof status.turn === 'string' ? status.turn : '',
      // Цвет ответственного; старый ccfzf и файл без `turns` его не шлют.
      color: typeof status.color === 'string' ? status.color : '',
      // `null` — статус вопросам, поставленный без модели.
      confidence: typeof status.confidence === 'number' ? status.confidence : null,
      manual: status.manual === true,
    };
  }

  /**
   * Задача вольта из поля `task` агрегатора: {text, done, vault, more} или null.
   *
   * Белый список, как у остальных полей ответа: агрегатор — отдельная
   * программа и выкатывается отдельно. Старый ccfzf поля не отдаёт вовсе, у
   * чужой версии оно может оказаться чем угодно — и в обоих случаях подписи
   * просто нет, а строка остаётся строкой. Пустой текст — тоже `null`: подпись
   * без слов была бы одной галкой ✓ ни о чём.
   *
   * `done` — только строгое `true`: ✓ у открытой задачи сказал бы неправду
   * ровно о том, ради чего подпись и заведена, — заметить живую сессию с уже
   * закрытой задачей. `more` — целое больше нуля, иначе ноль.
   */
  function taskOf(task) {
    if (!task || typeof task !== 'object' || Array.isArray(task)) return null;
    const text = typeof task.text === 'string' ? task.text.trim() : '';
    if (!text) return null;
    return {
      text,
      done: task.done === true,
      vault: typeof task.vault === 'string' ? task.vault : '',
      more: Number.isInteger(task.more) && task.more > 0 ? task.more : 0,
    };
  }

  /**
   * Сессия из git worktree — путь worktree и его ветка, либо `null`.
   *
   * Распознаёт worktree агрегатор (ccfzf читает `.git` у себя, рядом с
   * каталогами), он же отдаёт сессии тип и владельца основного проекта
   * (`projectType`/`projectCwd`). Здесь — только разбор белым списком: поле
   * рисуется значком у имени (worktreeNameHtml) и переключает подпись
   * каталога на основной проект (projectLine). Ветка пустая у отделённого
   * HEAD; `null`, а не пустой объект, — у сессии не из worktree значка нет.
   */
  function worktreeOf(worktree) {
    if (!worktree || typeof worktree !== 'object' || Array.isArray(worktree)) return null;
    const path = typeof worktree.path === 'string' ? worktree.path.trim() : '';
    if (!path) return null;
    return { path, branch: typeof worktree.branch === 'string' ? worktree.branch.trim() : '' };
  }

  /**
   * Подключённый к сессии чат Telegram (`telegram-connect`) — `{title, chat,
   * topic, chatId?}` или `null`. Файлы обмена с telegram-resender читает агрегатор,
   * здесь только разбор белым списком. Название пишут чужие люди: переводы
   * строк и пробелы схлопываются, иначе подсказка значка рвётся на строки.
   */
  function telegramOf(telegram) {
    if (!telegram || typeof telegram !== 'object' || Array.isArray(telegram)) return null;
    const title = typeof telegram.title === 'string' ? telegram.title.replace(/\s+/g, ' ').trim() : '';
    if (!title) return null;
    return {
      title,
      chat: typeof telegram.chat === 'string' ? telegram.chat.trim() : '',
      topic: Number.isInteger(telegram.topic) && telegram.topic > 0 ? telegram.topic : null,
      // Числовой адресат: по нему Answer шлёт сообщение. `chat` у `connect last` — буквально `last`.
      ...(Number.isSafeInteger(telegram.chatId) && telegram.chatId !== 0 && { chatId: telegram.chatId }),
    };
  }

  /**
   * Сумма стоимости по дереву head — `{usd, lowerBound}` либо `null`.
   *
   * Считает агрегатор (`treeCostUsd` у строки head в `--state`): он обходит
   * `~/.ccfzf/children/` и `status.json` напрямую, поэтому в сумму входят и
   * закрытые исполнители, и те, кого нет среди 500 строк `--state`. Пикер сам
   * не складывает: видимое дерево теряет закрытых, а ради них сумма и заведена.
   *
   * Нижняя граница — у кого-то из потомков стоимость неизвестна (файл снесла
   * чистка, codex, сессия с другой машины). Тихо заниженная цифра — главная
   * анти-цель задачи, поэтому признак едет до строки, а рисуется `Σ≥`. Имя
   * признака держит одна константа — `TREE_COST_LOWER_BOUND`, — чтобы смена
   * имени в ccfzf правилась одной строкой. Только строгое `true`: поле пишет
   * чужой репозиторий.
   *
   * Не число или отрицательное — `null`, и строка рисуется как прежде:
   * агрегатор старый, или у сессии нет потомков.
   */
  const TREE_COST_LOWER_BOUND = 'treeCostLowerBound';
  function treeCostOf(s) {
    const usd = s ? s.treeCostUsd : undefined;
    if (typeof usd !== 'number' || !Number.isFinite(usd) || usd < 0) return null;
    return { usd, lowerBound: s[TREE_COST_LOWER_BOUND] === true };
  }

  /**
   * Цели выкатки, которые держит сессия, — список `{target, branch, pr,
   * since}`, либо пустой список.
   *
   * Захват ставит `claude-wt deploy` (ADR 0002 в ccfzf), а читает его только
   * агрегатор: поле приезжает готовым, `~/.ccfzf/deploy/` пикер не открывает,
   * как и с `headId`. Список, а не одно значение: одна сессия держит сразу
   * `nb:ccfzf-picker` и `mac:ccfzf-picker`. Держатель — только живая сессия,
   * но это забота агрегатора; здесь только разбор белым списком. Запись без
   * цели выпадает — печатать в карточке было бы нечего. `pr` — целое больше
   * нуля или `null`: номер без PR в карточке сказал бы неправду. `since` —
   * как в записи захвата, ISO-строка (`2026-12-05T04:00:00.000Z`), а не
   * epoch: не строка — пустая строка, как у ветки.
   */
  function deployOf(deploy) {
    if (!Array.isArray(deploy)) return [];
    const out = [];
    for (const d of deploy) {
      if (!d || typeof d !== 'object' || Array.isArray(d)) continue;
      const target = typeof d.target === 'string' ? d.target.trim() : '';
      if (!target) continue;
      out.push({
        target,
        branch: typeof d.branch === 'string' ? d.branch.trim() : '',
        pr: Number.isInteger(d.pr) && d.pr > 0 ? d.pr : null,
        since: typeof d.since === 'string' ? d.since.trim() : '',
      });
    }
    return out;
  }

  /**
   * Субагенты хода — вложенное поле `subagents` записи `--state`, только у живой
   * сессии Claude Code. Отдельными сессиями они не становятся нигде: деньги их
   * уже внутри стоимости родителя и ни в какие суммы здесь не идут. Поле пишет
   * чужой репозиторий, поэтому просеивается по типу, а запись без строкового
   * `id` выпадает — по нему строится ключ строки.
   */
  function subagentsOf(list) {
    if (!Array.isArray(list)) return [];
    const text = v => (typeof v === 'string' ? v.trim() : '');
    return list
      .filter(a => a && typeof a === 'object' && text(a.id))
      .map(a => ({
        id: text(a.id),
        description: text(a.description),
        agentType: text(a.agentType),
        model: text(a.model),
        // Всё, что не `done`, — работает: другого конца агрегатор не называет.
        state: a.state === 'done' ? 'done' : 'active',
        status: text(a.status),
        // `null`, а не ноль: модели нет в таблице цен — числа нет вовсе.
        costUsd: Number.isFinite(a.costUsd) && a.costUsd > 0 ? a.costUsd : null,
      }));
  }

  function buildSessionList({ sessions, seen, unread, state, configHost, icons: givenIcons } = {}) {
    const list = Array.isArray(sessions) ? sessions : [];
    const byId = {};
    for (const s of list) if (s && s.id) byId[s.id] = s;
    // `activeAgent` перебирает всё переданное на каждую строку: ему — только фоновые.
    const forks = Object.fromEntries(Object.entries(byId).filter(([, s]) => s.kind === 'background'));
    const marks = seen || {};
    // Местное «непросмотрено» страницы (Mark unread), id → epoch-секунды: в
    // памяти, на диск не пишется. См. unreadAt ниже.
    const localUnread = unread || {};

    // Различать машины по источнику имеет смысл только тогда, когда в
    // ответе их несколько: с одним источником отличать нечего, все строки
    // приехали оттуда же, и старое умолчание («нет окна — значит своя»)
    // верно по-прежнему. Обычная установка (один `sshHost`, без
    // `localSource`) от этого правила не меняется ни на бит: сессии без
    // окна остаются в «Active sessions», как и всегда.
    const distinctSources = new Set(
      list.map(s => String((s || {}).source || '').trim()).filter(Boolean),
    );
    const ambiguous = distinctSources.size > 1;
    // Машины, у которых есть свой оконный трекер: только они могут ответить
    // на вопрос «где окно» отсутствием записи (см. `sourceHostOf`).
    const trackedHosts = new Set(
      windowApi.trackerHosts(state).map(e => windowApi.normHost((e || {}).host)).filter(Boolean),
    );

    // Иконки строк без окна (история): проекта по каталогу и корона head. С
    // трекера своей машины — см. trackerIcons. Head — та, на кого ссылается
    // `headId` хоть одной строки: метку head самой сессии агрегатор не везёт,
    // а реестр детей — везёт.
    //
    // Карту можно передать готовой (`icons`), и страница так и делает. Завелось
    // это, когда regroup в sessions.html пересобирал ответ из четырёх полей и ни
    // `projects`, ни `windowHosts` в нём не было — иконок у истории не было
    // вовсе (Стас 16.11.2026). Теперь ответ доезжает целиком (payloadSource),
    // и своя сборка ниже дала бы ту же карту.
    const icons = givenIcons && givenIcons.projects instanceof Map
      ? givenIcons
      : windowApi.trackerIcons(state, configHost);
    const headIds = new Set(list.map(x => String((x || {}).headId || '').trim()).filter(Boolean));
    // Агрегатор считает проект-владельца сессии (см. `projectCwd` ниже).
    const ownersKnown = Boolean(state && state.projectOwners === true);

    const rows = [];
    for (const s of list) {
      if (!s || !s.id || s.kind === 'background') continue;
      const active = agentApi.activeAgent(s, forks);
      const agent = active.agent;
      // Сессия, у которой спрашивают про окно и про живость, — та, что на
      // самом деле работает. Обычно это она сама; у фонового форка — он.
      const worker = active.background ? (byId[active.id] || s) : s;
      // Все окна сессии: её открывают и на двух машинах сразу. Список
      // приезжает готовым от агрегатора, порядок — «свежайший взгляд
      // первым», и здесь он не пересчитывается.
      //
      // Своих окон нет — берутся окна форка. Правило это продолжает то, по
      // которому форк не получает своей строки: раз его поля подставляются в
      // строку родителя, то и окно с живостью — тоже. Фоновое задание
      // занимает собой терминал, и трекер привязывает окно к **его** id (id
      // называют хуки, а пишет их с этого момента форк); родитель при этом
      // перестаёт быть живым — процесс ушёл. Без этой подстановки строка
      // уезжала в историю, форка в списке не было вовсе, и живое
      // отслеживаемое окно не показывал никто.
      //
      // Не складываются, а замещают: у обычного `claude agents` окно остаётся
      // за родителем, а одно и то же окно, привязанное разными трекерами к
      // разным id, дало бы на одной машине две карточки.
      const own = windowApi.windowsOf(s, state);
      const sessionWindows = own.length ? own : windowApi.windowsOf(worker, state);
      // Живость складывается, а не подменяется: форк кончился, а родитель
      // работает — строка обязана остаться живой.
      // `lost` — окно осталось, а процесса агента нет (ccfzf). codex и agy там
      // остаются `live: false`, а в списке стоят среди живых, как Claude.
      const lost = s.lost === true;
      const live = Boolean(s.live) || lost || (active.background && Boolean(worker.live));
      const mark = marks[s.id] || 0;

      // Сессия с N окнами даёт N карточек — по одной на окно, — а сессия без
      // окон одну, как и раньше. Общие для сессии поля (работа агента,
      // стоимость, контекст) при этом повторяются на каждой карточке: агент
      // один, и ждёт он человека через любое из окон.
      const perCard = sessionWindows.length ? sessionWindows : [null];
      for (const w of perCard) {
        // Отметок о просмотре две, и обе настоящие. Своя — от открытия сессии
        // из списка; она единственная там, где оконного трекера нет вовсе (на
        // маке). Чужая приезжает от трекера **этого** окна: он видит переход
        // взгляда именно на него, а пикер об этом не узнаёт ниоткуда.
        //
        // Побеждает поздняя: «посмотрел» верно с той секунды, когда
        // посмотрели, чем бы это ни было. Обратный ход — «Mark unread» —
        // поэтому и не может быть только местным: отмотанную здесь отметку
        // трекерная перебила бы на следующем же опросе, и её отматывают у
        // трекера, причём у **всех** окон сессии разом (см. unreadTargets в
        // session-windows.js и markUnread в sessions.html) — иначе сосед,
        // которого не тронули, вернул бы «просмотрено» на первой же карточке.
        const focusedAt = Math.max(mark, (w || {}).focusedAt || 0, 0);
        // Явное «непросмотрено» от трекера этого окна (session-unread): пока
        // оно новее отметки взгляда карточки, сессия непросмотрена — даже
        // если пикер сам отметил её просмотренной. Своё у каждой карточки, как
        // и focusedAt: «Mark unread» и `claude-wt session unread` ставят его у
        // всех трекеров сессии, а снимает его взгляд на конкретное окно.
        //
        // Рядом — местная отметка пикера, побеждает поздняя. Без неё явное
        // «непросмотрено» держалось бы только на трекере, а трекер мака
        // `unreadAt` не пишет: у ребёнка в тихом режиме звонка, где отмотка
        // взгляда ничего не красит (`quietUnseen`), Mark unread не делал бы
        // ничего видимого (решение head 05.12). Снимается так же — взглядом
        // новее её или Mark seen.
        const trackerUnread = Number.isFinite((w || {}).unreadAt) ? w.unreadAt : 0;
        const ownUnread = Number(localUnread[s.id]);
        const unreadAt = Math.max(trackerUnread, Number.isFinite(ownUnread) ? ownUnread : 0);
        rows.push({
          id: s.id,
          title: s.title || '',
          cwd: s.cwd || '',
          live,
          frozen: Boolean(s.frozen),
          pid: s.pid || 0,
          tty: s.tty || '',
          tmux: s.tmux || null,
          // Зелийная сессия, в которой живёт процесс. Того же рода, что и
          // `tmux`, и читает её то же место (chooseOpenStrategy): отсоединённая
          // зелийная сессия — единственный случай, когда терминал сессии
          // существует, но не открыт нигде, и без этого поля найти его нечем.
          zellij: s.zellij || null,
          // Агент жив, а его ssh разорван — считает агрегатор (застрявшая
          // очередь сокета). Страница признак только несёт: своё правило про
          // «окна нет, значит разорвана» разошлось бы с правилом трекера про
          // то, где стоит терминал. Строго `true`: поле пишет чужой репозиторий.
          disconnected: s.disconnected === true,
          lost,
          kind: s.kind || 'interactive',
          // Имя head-сессии, открывшей эту под свою задачу. Ключ ставит ccfzf
          // по реестру `~/.ccfzf/children/<id>.json`, и только у дочерних;
          // `parent` рядом занят другим — там id родителя фонового форка, —
          // поэтому имя своё. Пустая строка, а не отсутствие поля: оно уходит
          // в стог поиска (picker-filter.js), и `undefined` нашёлся бы там
          // словом. Просеивается по типу: поле пишет чужой репозиторий.
          head: typeof s.head === 'string' ? s.head.trim() : '',
          // id той же head-сессии: по нему режим иерархии находит родителя
          // (nestByHead в session-tree.js) — переименование его не сбивает.
          headId: typeof s.headId === 'string' ? s.headId.trim() : '',
          // Прямого родителя в ответе нет или он закрыт; ставится после цикла.
          headGone: false,
          // У сессии нет ни детей, ни метки head — то есть она исполнитель,
          // а не тот, кто раздаёт задачи (`leaf` в ccfzf). По нему и `headId`
          // метка модели решает, кому она положена (modelNameHtml). Строго
          // `true`: старый агрегатор поля не знает, и угадывать тогда нельзя.
          leaf: s.leaf === true,
          // Строки под этой в списке (subagentItems в sessions.html).
          subagents: subagentsOf(s.subagents),
          // Клиент, которым сессию открывали в последний раз: `cli` у
          // терминального, `claude-desktop` у приложения. Приезжает полем
          // ответа агрегатора, а тот берёт его из транскрипта — больше этой
          // разницы не видно нигде: файл, каталог и формат у обеих сессий
          // одинаковые.
          //
          // Читателей двое: Enter (`chooseEnterAction` — сессию приложения он
          // возвращает в приложение) и глиф `c` в колонке окна. Пустая строка,
          // а не отсутствие поля: у прежнего агрегатора поля нет вовсе, и
          // `undefined` уехал бы в стог поиска словом — то же правило, что у
          // `windowTitle` ниже.
          entrypoint: String(s.entrypoint || ''),
          // Вендор агента: `codex`, `agy` у участников шины claude-wt, которых
          // ccfzf показывает третьим источником; у сессий Claude поля нет вовсе.
          // Пустая строка, а не отсутствие — правило то же, что у
          // `entrypoint`. Просеивается по типу: поле пишет чужой репозиторий.
          // Читатель — `vendorOf` в vendors.js.
          vendor: typeof s.vendor === 'string' ? s.vendor.trim() : '',
          mtime: s.mtime || 0,
          gist: s.gist || '',
          // Своё окно этой карточки — то же самое, что и единственный элемент
          // `windows` ниже. `null`, а не отсутствие поля: у отрисовщика не
          // должно быть третьего случая «поля нет вовсе». «Окна нет» и «про
          // окна ничего не известно» сознательно неразличимы — разница видна
          // только в конфиге, а по строке списка её не показать.
          window: w,
          // Своё окно карточки, одним элементом. Отсюда получится и один
          // глиф на карточке, и верный Enter: `focusWindowOf` ходит через
          // `windowsOf`, а та читает именно это поле.
          windows: w ? [w] : [],
          source: String(s.source || ''),
          // Запись окна ответ на вопрос: окно называет машину, на экране которой
          // сессия видна, и этот ответ полный — включая когда ответ «своя машина».
          // Источник спрашивается только если записи окна нет вовсе.
          windowHost: w ? windowHostOf(w, configHost) : (ambiguous ? sourceHostOf(s.source, trackedHosts) : ''),
          // Заголовок своего окна — то самое имя, которым сессию завёл человек
          // (`claude -n tray-build-time`): по нему её и опознают. `title`
          // строки приезжает из транскрипта (custom-title/ai-title) и с ним
          // расходится — у долгой сессии он остаётся от той работы, ради
          // которой её когда-то завели. Поле отдельное, потому что читателей у
          // него двое: поиск (picker-filter.js) и подпись рядом с именем
          // (windowNameHtml). Пустая строка, а не отсутствие поля: стог поиска
          // склеивается из полей, и недостающее уехало бы туда словом
          // `undefined`.
          windowTitle: (w || {}).title || '',
          // Иконка окна (поле `icon` записи окна от трекера) — путь, а не
          // картинка: читает её Rust (`window_icons`), страница рисует.
          // Только у своего окна — см. windowIconOf.
          //
          // Нет её — иконка, которую трекер поставил бы окну этой сессии: у
          // head корона, у прочих иконка проекта по каталогу. Так закрытая
          // сессия в истории выглядит так же, как выглядела с окном.
          //
          // Каталог — проекта-владельца (`projectCwd` от агрегатора), а не
          // `cwd`: менеджер ставит окну иконку по `projectCwd || cwd`, и
          // сессия из git worktree или подкаталога иначе теряла бы иконку
          // ровно тогда, когда закрывала окно.
          windowIcon: windowIconOf(w, configHost)
            || (headIds.has(s.id) ? icons.head : '')
            || icons.projects.get((typeof s.projectCwd === 'string' && s.projectCwd) || s.cwd || '') || '',
          // Все окна сессии целиком, без урезания до «своего». Единственный
          // потребитель — unreadTargets (session-windows.js): отмотка
          // «просмотрено» обязана уйти каждому трекеру сессии, а не только
          // трекеру окна этой карточки, — поэтому поле отдельное от `windows`,
          // а не общее с ним.
          sessionWindows,
          branch: (agent || {}).branch || '',
          pr_url: (agent || {}).pr_url || '',
          // Спека и план — поля самой сессии, а не записи агента: их находит
          // агрегатор в хвосте транскрипта, а не хук. Префикса `agent` у них
          // поэтому нет.
          //
          // Пути относительные, внутри `cwd`: файл лежит на машине
          // агрегатора, а открывает его пикер у себя, переведя каталог через
          // свой pathMap. Пустая строка, а не undefined, — то же правило, что
          // у `pr_url` рядом.
          // Счётчики списка задач каталога сессии — те же, что у строки её
          // проекта: файл один на обе строки. Пустой список значит «считать
          // нечего», как и отсутствие ключа в ответе.
          todo: Array.isArray(s.todo) ? s.todo : [],
          // Комментарий человека к сессии. Единственное поле строки, которого
          // не сказал ни агент, ни трекер: человек пишет его сам, а живёт оно
          // общим списком на машине агрегатора. Пустая строка, а не undefined,
          // — она уходит в стог поиска, и недостающее поле нашлось бы там
          // словом `undefined`.
          comment: typeof s.comment === 'string' ? s.comment : '',
          // Автокомпакт сессии. Агрегатор пишет поле, только когда его
          // выключили (`ccfzf --auto-compact <id> off`): нет поля — включён.
          autoCompact: s.autoCompact !== false,
          // Кеш этой сессии таймер продлевает точкой вместо сжатия. Ставит
          // поле не агрегатор, а Rust (`auto_compact::mark_extend`).
          autoExtend: s.autoExtend === true,
          // Под сессией работает потомок: возраст и сжатие её не гасят
          // (`isStale`). Ставит Rust (`place_order::mark_working_below`).
          workingBelow: s.workingBelow === true,
          // Задача вольта, под которой сессию записал sess2task. Ищет её
          // агрегатор по имени сессии в tasks.md вольтов своей машины; здесь —
          // только разбор белым списком (taskOf). `null`, а не пустой объект:
          // подписи и строки карточки у такой сессии нет вовсе.
          task: taskOf(s.task),
          // Чей ход по последнему ответу (`claude-wt task status`). Пока агент
          // работает, агрегатор поля не шлёт.
          taskStatus: taskStatusOf(s.taskStatus),
          // Сессия из git worktree — см. worktreeOf.
          worktree: worktreeOf(s.worktree),
          // Чат Telegram, подключённый к сессии, — см. telegramOf.
          telegram: telegramOf(s.telegram),
          // Автопилот head-сессии; `null` — поля нет (старый ccfzf, не head),
          // и тогда нет ни значка, ни пункта меню.
          autopilot: typeof s.autopilot === 'boolean' ? s.autopilot : null,
          // Цели выкатки, которые сессия держит захватом, — см. deployOf.
          // Поле самой сессии, а не записи агента: захват ставит человек или
          // скрипт выкатки, а не хук.
          deploy: deployOf(s.deploy),
          // Тип проекта-владельца — группировка живых по типу и отметка в ^K.
          // Считает его агрегатор (project_owner): сессия из worktree лежит в
          // подкаталоге проекта, а здесь есть только точное совпадение cwd.
          projectType: typeof s.projectType === 'string' ? s.projectType.trim().toLowerCase() : '',
          // Проект-владелец — куда пункт `Type` в ^K ставит тип. Агрегатор
          // пишет поле только при отличии от `cwd`, а что владельцев он считает
          // вообще, говорит верхний `projectOwners`: флаг есть, поля нет —
          // владелец сам `cwd`; флага нет — агрегатор старый, и пустая строка
          // значит «пункта Type нет». При двух источниках верхние поля берутся
          // у первого (merge_states) — флаг общий на ответ.
          projectCwd: typeof s.projectCwd === 'string' && s.projectCwd
            ? s.projectCwd
            : (ownersKnown ? String(s.cwd || '') : ''),
          // Размер сессии — число реплик человека. Поле самой сессии, не
          // записи агента: считает его агрегатор по транскрипту, а не хук, —
          // поэтому и без префикса `agent`.
          promptCount: Number(s.prompts) || 0,
          spec: typeof s.spec === 'string' ? s.spec : '',
          plan: typeof s.plan === 'string' ? s.plan : '',
          // Ход закончен, а фоновая команда агента идёт. Поле самой сессии,
          // не записи агента: агрегатор берёт его из реестра процесса
          // (`~/.claude/sessions/<pid>.json`), а не из хука. Только строгое
          // `true` — ccfzf без этого поля значит «как раньше».
          shell: s.shell === true,
          shellCmd: typeof s.shellCmd === 'string' ? s.shellCmd : '',
          agentState: (agent || {}).state || '',
          agentEvent: (agent || {}).event || '',
          // Уведомление агента. Непусто только на attention; у сессии, ждущей
          // разрешения, это единственное, что о ней известно — текста самого
          // вопроса там нет нигде.
          agentMessage: (agent || {}).message || '',
          // В последнем ответе сессии есть вопросы (`asks` в ccfzf). Это
          // факт об ответе: живость проверяет `canAnswerRow`. Запись —
          // самой сессии (`s.agent`), а не фонового агента: кнопки доски
          // отвечают на её вопросы. Строго `true`: поле пишет чужой
          // репозиторий, а старый ccfzf его не знает.
          agentAsks: (s.agent || {}).asks === true,
          // Открыт диалог AskUserQuestion: хук держит текст в `question` между
          // PreToolUse и концом вызова, и `state` при этом бывает `active`. У
          // диалога разрешения текста нет — так их и различают (правило
          // `awaitsDialog` доски). Запись — самой сессии, как у `agentAsks`:
          // отвечают в её окно.
          agentDialog: typeof (s.agent || {}).question === 'string'
            && s.agent.question.trim() !== ''
            && (s.agent.state === 'active' || s.agent.state === 'question'),
          // Модель, на которой идёт сессия: сырой id (`claude-opus-5-5[1m]`)
          // и семья (`opus`, `sonnet`, …) — оба кладёт ccfzf из статуслайна.
          // Запись — самой сессии, как у `agentAsks`: запись фонового форка
          // бывает свежее, но модели в ней может не быть. Пустая строка —
          // модель неизвестна (старый агрегатор или статуслайн ещё не
          // перерисовывался), и метки тогда нет. Просеивается по типу: поле
          // пишет чужой репозиторий.
          agentModel: typeof (s.agent || {}).model === 'string' ? s.agent.model.trim() : '',
          agentModelFamily: typeof (s.agent || {}).modelFamily === 'string'
            ? s.agent.modelFamily.trim() : '',
          agentDescription: agentApi.sessionDescription(agent),
          // Ответ без вопроса: карточка показывает его отдельной строкой, когда
          // вторую занял вопрос.
          agentAnswer: agentApi.sessionDescription(agent && { ...agent, question: '' }),
          // Чего ждёт сессия (`claude-wt wait set`) — вторая строка карточки.
          waitAsk: typeof s.wait?.ask === 'string' ? s.wait.ask.trim() : '',
          // Вид ожидания и когда объявлено (секунды) — подсказка об обновлении в Answer.
          waitKind: typeof s.wait?.kind === 'string' ? s.wait.kind : '',
          waitAt: Number(s.wait?.setAt) || 0,
          // Просьба агента отложить себя (`claude-wt session snooze`); применяет
          // и проверяет `SessionSnooze.applyRequests`.
          snooze: s.snooze,
          // Шаги задачи (`claude-wt steps`): полоса и строка шага в списке, названия
          // в Answer; `stepsTime` — начало и прогноз для времени в той строке.
          steps: stepsApi.stepsOf(s.steps),
          stepsTime: stepsApi.timeOf(s.stepsTime),
          agentPrompt: (agent || {}).prompt || '',
          agentCostUsd: (agent || {}).costUsd || 0,
          // Сумма по дереву head (treeCostOf) — поле самой строки `--state`,
          // а не записи агента: считает её агрегатор, а не хук. `null` — суммы
          // нет, и колонка usage рисуется как прежде.
          treeCost: treeCostOf(s),
          agentContextPct: (agent || {}).contextPct || 0,
          // Токены контекста и доля до автокомпакта (ccfzf пишет оба поля;
          // старый — нет, и тогда оба нули: потребитель идёт по проценту).
          agentContextTokens: wholeCount((agent || {}).contextTokens),
          agentCompactPct: wholeCount((agent || {}).compactPct),
          // Время последнего ответа ассистента — от него идёт таймер кеша
          // промпта. Находит его агрегатор в хвосте транскрипта (`cacheAt` в
          // ccfzf), и ключа нет, когда в хвосте такого ответа нет. Ноль здесь
          // и значит «не знаем»: таймер у такой строки не рисуется.
          agentCacheAt: (agent || {}).cacheAt || 0,
          // Сессию сжали (`/compact`) и не продолжили: агрегатор ставит метку,
          // только когда после границы сжатия нет ни реплики, ни ответа
          // агента (`compactAt` в ccfzf). Такую строку StaleItems гасит через
          // `stale.compactMinutes` после сжатия.
          // Ноль — «не сжата» или агрегатор старый.
          agentCompactAt: (agent || {}).compactAt || 0,
          // Откуда взялась запись агента: `transcript` — собрана агрегатором
          // из хвоста, пустая строка — написана хуком. Прежде этот же вопрос
          // задавали самому наличию записи, и на машине без хуков её не было
          // вовсе; теперь есть, и спрашивать надо прямо.
          agentSource: (agent || {}).source || '',
          // Начало текущего хода и старт всей сессии. Ноль — «сессия старше
          // появления поля»: колонка возраста тогда откатывается на
          // lastActivity, а строки карточки не печатаются.
          agentTurnAt: (agent || {}).turnAt || 0,
          // started — не про то, кто сейчас работает, а про саму строку: она
          // принадлежит сессии, а не форку, который её на время увёл. Поэтому
          // здесь `s.agent`, а не активный `agent` — единственное поле из
          // четырёх, взятое не у него.
          agentStarted: (s.agent || {}).started || 0,
          // Когда сессию создали — ключ FIFO в карточках. `started` хук переписывает
          // на `/compact` и resume, поэтому он только запасной (старый ccfzf).
          createdAt: Number(s.createdAt) || Number((s.agent || {}).started) || 0,
          // Когда сессия последний раз подавала признаки жизни. Записи агента
          // мало: её пишет хук, а хуков не бывает на Windows вовсе и не бывает
          // у сессии приложения. Такая строка получала ноль, `missingLast`
          // топил её в конец под сортировкой `recent`, а колонка возраста,
          // затемнение старых и карточка молчали — при том что время известно:
          // `mtime` транскрипта агрегатор отдаёт каждой сессии, и строка его
          // уже несёт.
          //
          // Откат, а не замена: у сессии с хуком `updated` точнее — он про
          // событие агента, а не про всякую запись в файле.
          //
          // Чинить это в агрегаторе нельзя: там ноль в `activityAt` значит
          // «хук про сессию не писал», и на этом значении держится выбор между
          // сессиями-тёзками у оконного трекера (`byActivityThen`) — подмени
          // ноль временем файла, и тёзки стали бы сравниваться по нему молча.
          // Ту же подстановку делает у себя `place_order.rs`, и сторожит их
          // общая фикстура.
          lastActivity: agentApi.lastActivityAt(agent) || Number(s.mtime) || 0,
          // Время, от которого работают пункты «Mark seen»/«Mark unread»:
          // отматывать есть что там, где у записи агента известно время.
          //
          // Ноль — только у записи, собранной из хвоста транскрипта Claude
          // (`source: "transcript"`) и у записи без `updated`. У той `updated` —
          // время файла, а не отметка хука, и пункты включились бы там, где
          // отматывать по-прежнему нечего. У codex (`source: "codex"`) и agy без
          // файла хука (`source: "agy"`) `updated` — время журнала сессии:
          // кружок у них и так гаснет по нему (`agentSeen`), так что и отметка
          // взгляда работает от него (решение Стаса 14.12.2026).
          agentUpdated: (agent || {}).source === 'transcript' ? 0 : ((agent || {}).updated || 0),
          // «Человек это видел», а не «не видел»: отрисовщики спрашивают именно
          // так (dotState гасит кружок по agentSeen, карточка печатает
          // «seen: yes»). У сессии без записи агента видеть нечего — там false,
          // и звать она всё равно не будет: и кружок, и текст статуса завязаны
          // на пустой agentState.
          //
          // У записи из хвоста `updated` — время транскрипта, и гашение по нему
          // работает как надо: отметка взгляда, поставленная после последней
          // записи файла, и значит «видел то, что там сейчас». Ноль здесь
          // оставил бы жёлтый вопрос гореть и после захода в сессию.
          agentSeen: agentApi.seenSinceUpdate(agent, focusedAt, unreadAt),
          // Явное «непросмотрено» (`unreadAt` новее взгляда) отдельно от
          // `agentSeen`: кружок дочерней сессии в тихом режиме звонка гасит
          // только «не смотрели после записи», а эту отметку оставляет гореть
          // (решение Стаса 05.12, `dotState`). `agentSeen` при этом прежний —
          // его читают меню Mark seen/unread, `seen:` карточки и taskbar-hide.
          agentMarkedUnread: agentApi.markedUnread(focusedAt, unreadAt),
          agentBackground: active.background,
          agentSessionId: active.id,
          // Отметка открытия/взгляда, epoch-секунды: максимум своей (из
          // seen.json) и focusedAt именно этого окна — не всех окон сессии.
          // У карточки с двумя окнами это время своё для каждой.
          focusedAt: focusedAt || 0,
          // Отметка «непросмотрено» трекера этого окна, epoch-секунды; ноль —
          // её нет. Для карточки сведений: без неё «seen: no» при свежем
          // focused было бы необъяснимо.
          unreadAt,
        });
      }
    }
    // Осиротевший ребёнок не глушится в тихом режиме (`quietUnseen`, Стас
    // 22.12). Считается здесь, по всему ответу: отсевы списка стоят позже, и
    // спрятанный родитель не мёртвый. Строки берутся вместе с сырым списком —
    // у них живость родителя учитывает фонового форка. Без поля `live` в
    // ответе данных нет, и никто не сирота.
    if (list.some(x => x && 'live' in x)) {
      const liveIds = new Set([...list.filter(x => x && x.live), ...rows.filter(r => r.live)].map(x => x.id));
      for (const row of rows) row.headGone = Boolean(row.headId) && !liveIds.has(row.headId);
    }

    return rows;
  }

  return {
    buildSessionList, inDesktopApp, knowsContext, wholeCount, formatTokens, treeCostOf, windowIconOf,
    TREE_COST_LOWER_BOUND,
  };
});
