// Loaded twice: as a <script> in sessions.html and as a module in the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SessionActions = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // globalThis, а не `root`: тот виден только внешней функции шима, а внутрь
  // factory не передаётся.
  const glyphApi = typeof module === 'object' && module.exports
    ? require('./session-glyph')
    : globalThis.SessionGlyph;
  const openApi = typeof module === 'object' && module.exports
    ? require('./open-strategy')
    : globalThis.OpenStrategy;
  const pathApi = typeof module === 'object' && module.exports
    ? require('./path-map')
    : globalThis.PathMap;
  // Признак сессии Claude Desktop берётся у развилки Enter, а не пишется
  // здесь вторым условием: пункт «Resume in terminal» существует ровно
  // потому, что Enter у такой строки уводит в приложение. Разойдись правила —
  // в меню стоял бы пункт про дорогу, которой Enter не ходит, или наоборот.
  // Загрузка это выдерживает: open-transport.js стоит раньше и в
  // sessions.html, и в prepare-frontend.js.
  const transportApi = typeof module === 'object' && module.exports
    ? require('./open-transport')
    : globalThis.OpenTransport;
  // «Окна нет» — той же меркой, что секция «Live without window».
  const groupsApi = typeof module === 'object' && module.exports
    ? require('./session-groups')
    : globalThis.SessionGroups;
  // Что вендору можно — та же таблица, по которой рисуется метка и выбирается
  // стратегия открытия. vendors.js стоит раньше всех в обоих списках загрузки.
  const { vendorOf, launchers } = typeof module === 'object' && module.exports
    ? require('./vendors')
    : globalThis.Vendors;

  /**
   * Пункты «Open in Codex» и «Open in Antigravity» — новый агент в каталоге
   * строки, без контекста (решение Стаса 02.12, 3a). Кого можно запустить,
   * решает `launchers()` таблицы вендоров, а не вендор самой строки.
   *
   * Только у строк с ssh-источника (`isSshRow`, решение head 02.12): шина
   * claude-wt, обёртка `claude-wt agent codex` и `ccfzf --<id>-new` живут на
   * машине агрегатора, у местного источника их нет. Без каталога звать
   * нечего — то же правило, что у `New session`. Показываются у проектов и у
   * всех ssh-сессий с каталогом — Claude, Codex и Antigravity, живых и
   * закрытых (решение Стаса 16.12, 1a).
   */
  function launcherActions(row) {
    const r = row || {};
    if (!r.cwd || !transportApi.isSshRow(r)) return [];
    return launchers().map(v => ({ id: `${v.id}-new`, label: `Open in ${v.name}` }));
  }

  // Номер PR берётся у отрисовщика строки, а не разбирается здесь вторым
  // регэкспом. Два разбора одной ссылки разъезжаются молча: строка показала бы
  // бейдж «↗ #3» там, где меню не даёт пункта, или наоборот. Заодно это
  // единственное место, где проверяется форма ссылки перед тем, как она уйдёт
  // в аргумент команды открытия браузера, — дублировать такую проверку опасно.
  const prNumber = glyphApi.prNumber;

  /** Типы, которые предлагаются всегда и первыми (решение Стаса 22.11). */
  const BASE_TYPES = ['work', 'home'];
  /** Имена, которые менеджер не принимает: `untyped` — подпись секции, `none` — «снять». */
  const RESERVED_TYPES = ['untyped', 'none'];

  /**
   * Выбор типов для пункта `Type`: `work`, `home` и все типы, встреченные у
   * проектов (`projectType` строк `buildProjectList`), прочие по алфавиту.
   * Ввода нового имени в пикере нет (не цель дизайна): свой тип появляется в
   * меню, как только он есть хоть у одного проекта.
   */
  function projectTypeChoices(projects) {
    const seen = new Set(BASE_TYPES);
    const extra = [];
    for (const p of Array.isArray(projects) ? projects : []) {
      const t = p && typeof p.projectType === 'string' ? p.projectType : '';
      if (!t || seen.has(t) || RESERVED_TYPES.includes(t)) continue;
      seen.add(t);
      extra.push(t);
    }
    return [...BASE_TYPES, ...extra.sort((a, b) => a.localeCompare(b))];
  }

  /**
   * Каталог, которому пункт `Type` ставит тип: у строки проекта — её `cwd`, у
   * сессии — проект-владелец `projectCwd` (сессия из worktree получает тип
   * проекта-предка). Пусто — пункта нет: у сессии от старого агрегатора
   * владельца не знает никто, а путь не POSIX (Windows) менеджер отвергнет —
   * пункт, который всегда даёт отказ, хуже отсутствующего.
   */
  function projectTypeTarget(row) {
    const r = row || {};
    // `outside` — находка поиска вне `--state`: каталог проекта не известен, а
    // cwd у сессии из git worktree — не он.
    if (r.kind === 'zellij' || r.kind === 'snapshot' || r.outside) return '';
    const cwd = r.kind === 'project' ? r.cwd : r.projectCwd;
    return typeof cwd === 'string' && cwd.startsWith('/') ? cwd : '';
  }

  /**
   * Пункты `Type: <имя>` — по одному на тип, текущий отмечен (`checked`),
   * плюс `Type: none` у строки, где тип есть. `opts.projectTypes` — выбор
   * (`projectTypeChoices`); страница подаёт его, только когда до менеджера
   * своей машины есть дорога (`managerReachable`). Нет выбора — нет пунктов.
   */
  function projectTypeActions(row, opts) {
    const choices = (opts || {}).projectTypes;
    if (!Array.isArray(choices) || !choices.length || !projectTypeTarget(row)) return [];
    const current = typeof (row || {}).projectType === 'string' ? row.projectType : '';
    const out = choices.map(t => ({
      id: `type:${t}`, label: t === current ? `Type: ${t} ✓` : `Type: ${t}`, checked: t === current,
    }));
    if (current) out.push({ id: 'type:none', label: 'Type: none' });
    return out;
  }

  /**
   * Что пикер может предложить для этой строки.
   *
   * Информация есть всегда: она рисуется из той же строки и ничего не
   * запрашивает. Возврат в непрочитанное бессмыслен и без записи агента
   * (`agentUpdated === 0` — нечего отматывать), и у строки, которую и так не
   * читали: на маке «читал» — это `agentSeen`, отметку ставит открытие сессии.
   *
   * Спрашивается именно `agentUpdated`, а не `lastActivity`: у второго
   * появился откат на время транскрипта, и он ненулевой теперь у всякой
   * сессии — в том числе у той, про которую хук не писал ни разу. Оба пункта
   * там были бы обещанием: отметка легла бы в `seen.json`, а показать её
   * нечем — и кружок, и текст статуса завязаны на пустой `agentState`.
   *
   * У строки сессии первыми стоят `Show` (то же, что Enter) и `Answer`, под ними
   * разделитель — решение Стаса 27.12: клик по строке настраивается и может
   * вести в Answer. У прочих видов строк открытие по-прежнему висит на Enter.
   *
   * Дальше действия открытия папки: они самые частые, а встроенные —
   * про случай (есть PR, есть pid). Первым из них — встроенный `editor`
   * (`^O`, папка в редакторе по умолчанию), следом настроенные. Появляются
   * они только там, где путь сессии удалось перевести на эту машину: пункт,
   * открывающий несуществующую папку, хуже отсутствующего.
   *
   * `config` необязателен — без него список прежний. Так вызов остаётся годным
   * и там, где конфига под рукой нет (тесты формы строки).
   *
   * `opts.os` — система самого пикера, той же меркой, что у
   * `buildOpenCommand`. Необязательна по той же причине: не назвали — правило
   * про Windows выключено, и список прежний. Читает её единственная проверка
   * `isWindowsLocalRow` (open-transport.js), и все пять мест ниже спрашивают
   * именно её, а не пишут по второму условию: факт один, последствий у него
   * два — нет шелла и некому писать комментарий, — и разъехались бы они молча.
   *
   * `opts.editorLabel` — имя редактора, который нашёл Rust (`editor_info`),
   * для подписи «Open in Zed». Не назвали — подпись общая. `opts.editorId` —
   * его же id (`zed`, `vscode`, `cursor`, у своего варианта пусто): по нему
   * решается, открывать ли по ssh (SSH Remote понимает только Zed).
   */
  function availableActions(row, config, opts) {
    const actions = [];
    const cfg = config || {};
    // Один список действий папки на все три ветки ниже: встроенный пункт
    // редактора и настроенные следом. Три копии разошлись бы — так уже
    // терялся `menuKey` при пересборке пункта, во всех трёх ветках разом.
    //
    // Условия у двух половин разные. Встроенный пункт спрашивает
    // `editorFolderTarget`: при SSH Remote Zed открывает папку по ssh, и карта
    // путей ему не нужна. Настроенные действия подставляют `{localPath}` и без
    // карты открывать им нечего.
    const editorId = (opts || {}).editorId;
    const folderActions = () => {
      const out = [];
      if (pathApi.editorFolderTarget(row, cfg, editorId) !== null) {
        const editorLabel = (opts || {}).editorLabel || 'editor';
        out.push({ id: 'editor', label: `Open in ${editorLabel}` });
      }
      if (pathApi.mapRowPath(row, cfg.pathMap) !== null) {
        out.push(...(cfg.actions || []).map(a => ({ id: a.id, label: a.label, hotkey: a.hotkey, menuKey: a.menuKey })));
      }
      return out;
    };
    // Своя машина на Windows: местная команда пошла бы через `/bin/sh -c`,
    // которого там нет, а `--comment` некому разобрать. Причина у каждого
    // места своя и написана на месте; мерка — одна.
    const winLocal = transportApi.isWindowsLocalRow(row, (opts || {}).os);
    // Строка проекта — это каталог, и всё, что держится за сессию, ей не
    // подходит: у неё нет ни записи агента, ни pid, ни истории. Ветка стоит
    // до всего остального, чтобы это правило было видно одним куском.
    if ((row || {}).kind === 'project') {
      // Оба пункта кончаются шеллом: `New session` откатывается в местную
      // `newSession`, а `Open terminal` уходит в неё всегда — менеджера он не
      // просит вовсе. На Windows у своей строки это `/bin/sh -c`, то есть
      // чужая ошибка разбора вместо окна. Enter у такой строки тоже меняет
      // дело — см. `openProjectRow` в sessions.html.
      const forProject = winLocal ? [] : [
        { id: 'new', label: 'New session' },
        // Шелл в том же каталоге, без агента: «зайти руками» — обычный ход
        // рядом с «начать сессию». Каталог у строки проекта есть всегда, так
        // что условия ему, в отличие от общей ветки, не нужно.
        { id: 'terminal', label: 'Open terminal' },
      ];
      forProject.push(...folderActions());
      // Местную строку под Windows isSshRow и так не пропустит: мерка у
      // пункта своя, по источнику, и шелл здесь не нужен вовсе. Стоят сразу
      // после действий папки, чтобы порядок всех «Open in ...» совпадал между
      // проектами и сессиями.
      forProject.push(...launcherActions(row));
      forProject.push(...projectTypeActions(row, opts));
      return forProject;
    }
    // Зелийная сессия — терминал, а не работа агента: записи агента, pid и
    // истории у неё нет, а каталог у её панелей может быть разный. Сейчас её
    // отсеял бы и пустой cwd, но держаться на этом нельзя: первое же действие,
    // не спрашивающее каталога, утекло бы в строку, которой оно ничего не
    // сделает. `Show` здесь нет намеренно: открытие такой строки висит на Enter.
    if ((row || {}).kind === 'zellij') return [{ id: 'info', label: 'Session info' }];
    // Заголовок снимка — не сессия, а запись о раскладке: ни каталога, ни
    // записи агента, ни pid у него нет вовсе. Общая ветка предлагала ему одну
    // «Session info», и карточка та рисовалась по строке, в которой сессии
    // нет, — то есть пустой.
    //
    // Восстановление стоит в меню вопреки правилу «открытие висит на Enter, в
    // меню его нет»: другого дела у заголовка не бывает, и без этого пункта
    // меню оказалось бы пустым. Пустое меню на строке, у которой действие есть,
    // читается как поломка.
    if ((row || {}).kind === 'snapshot') return [{ id: 'restore', label: 'Restore snapshot' }];
    // Заголовок дня — переключатель, и ничего кроме: под ним снимков
    // несколько, и «восстанови их все» никто не просил, а всё сессионное
    // нарисовало бы по нему ту же пустоту, что и по заголовку снимка. Меню
    // выходит пустым, и такое openMenu не открывает вовсе — то же, что у
    // строки снимка без каталога.
    if ((row || {}).kind === 'snapshot-day') return [];
    // Заголовки секции и подсписка — тоже переключатели: `^I` открывал по ним пустую карточку.
    if (['section', 'sublist-group'].includes((row || {}).kind)) return [];
    // Строка внутри снимка несёт настоящий id сессии и настоящий каталог, но
    // ни одного поля самой сессии: живости, записи агента, pid и ссылки на PR
    // в ней нет. Каталог честен — на нём и держатся оба пункта; всё
    // сессионное нарисовало бы по такой строке пустоту.
    //
    // Восстановления здесь нет намеренно, в отличие от заголовка: Enter на
    // этой строке уже восстанавливает её окно (а у открытого — поднимает), и
    // дубль в меню был бы тем самым «открытием в меню», которого правило не
    // велит. Заголовку исключение сделано пустотой, а у этой строки меню не
    // пустое. Пустым оно всё же бывает — у строки без каталога; такое меню
    // не открывается вовсе, см. openMenu в sessions.html.
    //
    // Пункт «Open on <host>» сюда не входит и входить не должен: его
    // добавляет страница (`actionsFor`), и он честен — id настоящий, менеджер
    // найдёт сессию по нему.
    if ((row || {}).kind === 'snapshot-session') {
      const forSnapshot = folderActions();
      // Та же мерка, что у строки проекта и у общей ветки: копий у этих двух
      // пунктов три, и правило обязано стоять при каждой — иначе оно
      // работало бы через строку.
      if (row.cwd && !winLocal) {
        forSnapshot.push({ id: 'new', label: 'New session' });
        forSnapshot.push({ id: 'terminal', label: 'Open terminal' });
      }
      return forSnapshot;
    }
    // Открыть и ответить — первыми двумя. `Answer` — ответить на вопросы, не
    // поднимая окна (режим ответов). Только Windows: кадр и печать делает
    // windows11-manager своей машины, а он есть только там. У каждой строки
    // сессии, в любом статусе (решение Стаса 27.12): что показать, решает
    // менеджер — без ответа это `none` с причиной и история. Тем же пунктом
    // решают `^R`, клик с `sessionClick: answer` и касание строки на телефоне.
    actions.push({ id: 'show', label: 'Show' });
    if ((opts || {}).os === 'windows' && row && row.id) actions.push({ id: 'answer', label: 'Answer' });
    actions.push(...folderActions());
    // Внешние агенты в каталоге сессии — сразу после действий папки (Open in
    // <editor> и пользовательских Open in ...), до Open PR / plan / spec.
    actions.push(...launcherActions(row));
    // У закрытого не-Claude (`continueItem`) после «Open in ...» идёт продолжение.
    // Заказано дизайном: пункт называет по имени то, что сделают Enter и `Show`,
    // а не заменяет «Open in Codex» / «Open in Antigravity». Только у закрытого (решение
    // coord 02.12): живой процесс Enter поднимает или не трогает, а
    // продолжение подняло бы второй процесс.
    const vendor = vendorOf(row);
    if (row && vendor.continueItem && !row.live && row.id && row.cwd && !winLocal) {
      actions.push({ id: `${vendor.id}-continue`, label: `Continue in ${vendor.name}` });
    }
    const num = prNumber((row || {}).pr_url);
    if (num) actions.push({ id: 'pr', label: `Open PR #${num}` });
    // Спека и план открываются только там, где их есть чем открыть: то же
    // правило, что у пункта редактора выше. Без pathMap (и без SSH Remote) пункт
    // вёл бы в никуда. Решает editorDocTarget — у бумаги, записанной в чужой
    // каталог, путь абсолютный и от `cwd` строки не зависит.
    //
    // План первым: спека отвечает «что решили», план — «где сейчас», и из
    // списка приходят за вторым. Тот же порядок, что и у значка в строке
    // (docKindOf в session-glyph.js).
    for (const [id, label] of [['plan', 'Open plan'], ['spec', 'Open spec']]) {
      if (pathApi.editorDocTarget(row, (row || {})[id], cfg, editorId) !== null) actions.push({ id, label });
    }
    if (row && row.agentUpdated && row.agentSeen) actions.push({ id: 'unread', label: 'Mark unread' });
    // Зеркало предыдущего, и условие у него зеркальное же: отмечать
    // просмотренным нечего у строки без записи агента и незачем у той, что уже
    // просмотрена. Оба пункта разом не появляются никогда — это сторожит тест.
    if (row && row.agentUpdated && !row.agentSeen) actions.push({ id: 'seen', label: 'Mark seen' });
    // Отложить живую локальную сессию или непрочитанную/уже отложенную закрытую
    // (второй экран контекстного меню; `^S` открывает его же). Обычная история
    // и прочитанные закрытые не откладываются. У уже отложенной сначала стоит
    // `Unsnooze`, затем `Snooze…` для продления срока.
    const canSnoozeRow = Boolean(row && row.id && (
      (row.live && !row.windowHost)
      || (!row.live && ((opts || {}).closedWaiting === true || Number((opts || {}).snoozedUntil) > 0))
    ));
    if (canSnoozeRow) {
      if (Number((opts || {}).snoozedUntil) > 0) actions.push({ id: 'unsnooze', label: 'Unsnooze' });
      actions.push({ id: 'snooze', label: 'Snooze…' });
    }
    // Свернуть окно и убрать его кнопку с панели задач (`window-taskbar
    // background` менеджера). `windowHere` — `rowCanFocus` страницы: окно строки
    // стоит на этой машине и есть кому сказать; без него сворачивать нечего.
    // Окно уже в фоне (`inBackground`) — пункт обратный, на том же месте и под
    // той же буквой; `restore` читает `runAction`, так что подпись и действие
    // решаются здесь вместе.
    if ((opts || {}).os === 'windows' && (opts || {}).windowHere && row && row.id) {
      actions.push((opts || {}).inBackground
        ? { id: 'background', label: 'From background', restore: true }
        : { id: 'background', label: 'To background' });
    }
    // Автопилот: пункт печатает фразу в саму head-сессию путём ответов, поэтому
    // только Windows, живая строка с окном здесь и поле от агрегатора.
    if ((opts || {}).os === 'windows' && (opts || {}).windowHere && row && row.live
      && typeof row.autopilot === 'boolean') {
      actions.push({ id: 'autopilot', label: row.autopilot ? 'Autopilot off' : 'Autopilot on' });
    }
    // Тип проекта-владельца — рядом с отметками: тоже просьба к менеджеру
    // своей машины, а не действие над сессией.
    actions.push(...projectTypeActions(row, opts));
    // Разорванную сессию (агент жив, его ssh мёртв — признак агрегатора)
    // поднимает перехват: SIGHUP сироте и `--resume` в новом терминале. Окно-
    // труп здесь не трогается: привязка окна к сессии у трекера по заголовку, и
    // закрытие могло бы унести живых соседей по вкладкам. Условия — те, без
    // которых перехвату не из чего собраться: pid (кого снимать) и каталог
    // (где поднимать). На Windows у своей строки и у сессии приложения пункта
    // нет по тем же причинам, что у переклейки ниже.
    // Codex и agy без окна тоже здесь, и с целой связью: Enter их не открывает
    // (второй процесс), и другой дороги вернуть такую нет (решение Стаса
    // 01.01.2027).
    // У `lost` окно есть, а процесса нет: снимать некого, pid и live не нужны,
    // мёртвое окно закрывает менеджер.
    const lost = row?.lost === true;
    const stranded = row && (row.disconnected === true || (!vendor.secondProcess && !groupsApi.hasWindow(row)));
    if ((lost || (stranded && row.live && Number(row.pid) > 0)) && row.cwd
      && !winLocal && !transportApi.isDesktopRow(row) && (vendor.takeover || vendor.reopenClosed)) {
      actions.push({ id: 'reopen', label: 'Reopen session' });
    }
    // Мёртвое окно без подъёма сессии: Reopen есть не всегда к чему (пустой
    // транскрипт), а другого способа убрать строку нет (решение Стаса
    // 02.01.2027). Умеет ли это менеджер машины окна — `canCloseWindow`
    // страницы (`SessionWindows.closeHttp`).
    if (lost && (opts || {}).canCloseWindow && !winLocal && !transportApi.isDesktopRow(row)) {
      actions.push({ id: 'close-window', label: 'Close window' });
    }
    // Переклейка предлагается только там, где ей есть за что тянуть: живая
    // сессия с известным pid. Пикер эту команду не выполняет — отдаёт человеку,
    // см. buildAttachCommand.
    //
    // Сессии приложения пункт не достаётся ни на одной системе, и это не
    // осторожность: reptyr перевешивает процесс на **другой** терминал, а у
    // сессии Claude Desktop терминала нет вовсе — перехватывать нечего. pid у
    // неё при этом настоящий (агрегатор находит процесс), то есть без этой
    // оговорки пункт стоял бы в меню и давал команду, которой не за что
    // взяться.
    //
    // На Windows у своей строки его нет по второй причине: команда уходит
    // через `/bin/sh -c`, а `reptyr` — про POSIX-машину.
    //
    // Codex и agy `reptyr` не получают (решение head 02.12 и Стаса 01.01.2027),
    // даже с настоящим pid процесса: у них есть только Reopen выше.
    if (row && row.live && !lost && !transportApi.isDesktopRow(row) && !winLocal
      && vendor.reptyr && openApi.buildAttachCommand(row)) {
      actions.push({ id: 'attach', label: 'Copy reptyr command' });
    }
    // Сессию приложения Enter возвращает в приложение (`chooseEnterAction`),
    // и дорога в терминал остаётся только здесь: это ровно то, чего Enter (и
    // `Show`) у такой строки больше не делает.
    //
    // Буква своя (`menuKey`), а не запись в BUILTIN_ACTION_KEYS: та даёт не
    // только букву в меню, но и глобальный Ctrl-хоткей, а `Ctrl+E` у человека
    // уже занят настроенным действием — встроенная ветка съедала бы у него
    // событие молча. Совпади буква с чужой, `menuKeys` оставит пункт без неё,
    // и это правильный отказ: пункт остаётся, клавиша нет.
    //
    // На Windows пункта нет: у **живой** сессии `chooseOpenStrategy` даёт не
    // `resume`, а `takeover`/`attach`, и windows-ветка `buildOpenCommand`,
    // которая одна и умеет обойтись без шелла, их не покрывает — команда
    // уходит через `/bin/sh -c`, и терминал отвечает разбором своей командной
    // строки. Дорога у такой строки остаётся одна, Enter в приложение.
    if (transportApi.isDesktopRow(row) && !winLocal) {
      actions.push({ id: 'resume', label: 'Resume in terminal', menuKey: 'e' });
    }
    // Новая сессия в том же каталоге: «начать заново рядом» — обычный ход,
    // когда в текущей сессии кончился контекст. Только там, где каталог
    // известен: пункт, который ничего не сделает, хуже отсутствующего — то же
    // правило, что и у действий папки выше.
    //
    // На Windows у своей строки пункта нет всегда — в том числе там, где
    // просьбу принял бы менеджер: `chooseProjectOpenAction` решает транспорт
    // уже после того, как пункт нарисован, а меню не может обещать через
    // строку. Решение владельца: под Windows новую сессию заводят не отсюда.
    if (row && row.cwd && !winLocal) actions.push({ id: 'new', label: 'New session' });
    // Тот же каталог, но без агента. Условие то же, что у соседа выше:
    // терминал открывают в каталоге, и пункт, которому каталога не назвали,
    // ничего бы не сделал. pathMap здесь ни при чём — терминал уходит на
    // машину источника через ssh, а не открывает путь на этой.
    // Менеджера этот пункт не просит вовсе, то есть на Windows у своей строки
    // он кончается `/bin/sh -c` без всяких развилок.
    if (row && row.cwd && !winLocal) actions.push({ id: 'terminal', label: 'Open terminal' });
    // Комментарий — у любой строки с настоящим id: он про сессию, а не про её
    // окно, живость или каталог. Живёт общим списком на машине агрегатора, и
    // потому же не спрашивает ни pathMap, ни трекера.
    //
    // На Windows у своей строки писать его некому: местный агрегатор зовётся
    // там как `python ccfzf.py`, а ветку `--comment` разбирает bash-обёртка,
    // которой на этой машине нет вовсе. `mode` становится `"--comment"`, ни
    // одна ветка блока не совпадает, текст со stdin пропадает, и блок выходит
    // с нулём — то есть пикер отказа не видит и рисует комментарий
    // сохранённым. Через ssh пункт по-прежнему работает, поэтому мерка по
    // строке, а не по системе.
    // У находки поиска вне `--state` (`outside`) комментарий не известен, а
    // пустое поле по Enter стёрло бы его.
    if (row && row.id && !winLocal && !row.outside) actions.push({ id: 'comment', label: 'Edit comment' });
    // Автокомпакт одной сессии: подпись — текущее состояние, нажатие его
    // переворачивает. Флаг живёт там же, где комментарий, и мерка у пункта та
    // же; сверху — включённый режим (без таймера флаг ничего не значит) и
    // живая сессия (неживой слать `/compact` некому). Местному источнику — ни
    // на какой системе: таймер ему не шлёт (`claude-wt` живёт на машине
    // агрегатора), и флаг там ничего бы не выключал.
    // Codex — тоже нет: таймер шлёт `/compact` через claude-wt, а это команда
    // Claude Code.
    if (row && row.id && row.live && !winLocal && row.source !== 'local'
      && vendor.autoCompact && (cfg.autoCompact || {}).enabled === true) {
      actions.push({
        id: 'auto-compact',
        label: row.autoCompact === false ? 'Auto-compact: off' : 'Auto-compact: on',
      });
      // Ручной force Auto extend на выбранное время — сразу после Auto-compact,
      // независимо от галок extend/extendParents и флага autoCompact: false.
      if (Number((opts || {}).autoExtendUntil) > 0) {
        actions.push({ id: 'auto-extend-stop', label: 'Stop auto extend' });
      }
      actions.push({ id: 'auto-extend', label: 'Auto extend…' });
    }
    // Закрыть живую ssh-сессию (`claude-wt session end`). Работает для Claude,
    // Codex и agy на машине агрегатора; локальный источник и Claude Desktop
    // `run_end` не закрывает.
    // У `lost` процесса нет: «Closed» ответил бы, а строка и окно остались бы.
    // Его окно закрывает `Close window` выше.
    if (row && row.id && row.live && !lost && transportApi.isSshRow(row) && !transportApi.isDesktopRow(row)) {
      const item = { id: 'close', label: 'Close session' };
      if (cfg.closeSessionKey) item.hotkey = cfg.closeSessionKey;
      actions.push(item);
    }
    actions.push({ id: 'info', label: 'Session info' });
    return actions;
  }

  function isTypeAction(action) {
    return Boolean(action && typeof action.id === 'string' && action.id.startsWith('type:'));
  }

  /** Группа пункта для разделителей: открытие, блок `type:*` или всё прочее. */
  function menuGroup(action) {
    if (action && (action.id === 'show' || action.id === 'answer')) return 'open';
    return isTypeAction(action) ? 'type' : '';
  }

  /**
   * Записи для отрисовки меню `^K`: реальные действия с их исходными индексами
   * и тонкие разделители под `Show`/`Answer` и вокруг непрерывного блока `type:*`.
   *
   * `availableActions` намеренно остаётся плоским списком действий: на него
   * завязаны `menuKeys`, `moveMenu`, `paintMenu` и клики по `data-index`.
   * Смена группы при `i > 0` ставит ровно по одному разделителю на входе и на
   * выходе из блока — без ведущих и хвостовых линий, когда блок стоит в начале
   * или в конце списка.
   */
  function menuEntries(actions) {
    const list = Array.isArray(actions) ? actions : [];
    const out = [];
    for (let i = 0; i < list.length; i++) {
      if (i > 0 && menuGroup(list[i]) !== menuGroup(list[i - 1])) out.push({ kind: 'separator' });
      out.push({ kind: 'action', action: list[i], index: i });
    }
    return out;
  }

  /**
   * Строки, которые поднимет пункт трея «Reopen disconnected sessions».
   *
   * Мерка — сам пункт `reopen` у строки, а не вторая копия его условий:
   * трей и `^K` обязаны соглашаться, какую сессию можно снять и поднять.
   * Сверх пункта — только разорванные: codex без окна с целой связью пачкой не
   * снимают. По сессии — одна строка: карточек у неё столько же, сколько окон,
   * и вторая подняла бы тот же id ещё раз.
   */
  function reopenableRows(rows, config, opts) {
    const taken = new Set();
    return (Array.isArray(rows) ? rows : [])
      .filter(r => r?.disconnected === true
        && availableActions(r, config, opts).some(a => a.id === 'reopen')
        && !taken.has(r.id) && taken.add(r.id));
  }

  /**
   * Есть ли у строки на что ответить в режиме ответов: вопросы в последнем
   * ответе (`agentAsks`) или открытый диалог AskUserQuestion (`agentDialog`).
   * Только живая: закрытая сессия ответа не ждёт. Ждёт ли она
   * именно сейчас (окно, экран, поле ввода), решает менеджер, строя кадр.
   *
   * Третья ветвь — готовая сессия без вопросов (кадр `review`): `review` или
   * `idle` после `attention` (как `needsAttention` в session-glyph.js), которую
   * пикер считает непросмотренной. Детей, погашенных и тихие ходы пикер может
   * не знать: тогда менеджер вернёт `none`, и причина покажется как сейчас.
   */
  function canAnswerRow(row) {
    if (!row || !row.live) return false;
    if (row.agentAsks === true || row.agentDialog === true) return true;
    const ready = row.agentState === 'review' || (row.agentState === 'idle' && row.agentEvent === 'attention');
    return ready && !row.agentSeen;
  }

  /**
   * Попадёт ли строка в `waiting` режима ответов — для счёта «N sessions
   * waiting». Это правило менеджера (`dock/waiting.js` в windows11-manager) по
   * тому, что уже есть в строке, чтобы число совпадало с `M` в `[N of M]`.
   *
   * `includeSeen` снимает «просмотрено» только у сессий с вопросами: готовую
   * без вопросов просмотренной отсеивает уже `canAnswerRow`. Диалог зовёт
   * всегда; остальное у детей head с живым родителем (`headGone` ложь) и
   * погашенных (`dimmed` — id из набора, ушедшего менеджеру) не зовёт, пока не
   * помечено «непросмотрено» руками.
   * Тихий ход, не-WezTerm и экран диалога строке не видны — тут расхождение
   * остаётся.
   */
  function waitsForAnswer(row, { includeSeen, dimmed, snoozed } = {}) {
    if (snoozed?.has(row?.id)) return false;
    const unread = row?.agentMarkedUnread === true;
    const ready = row?.agentState === 'review'
      || (row?.agentState === 'idle' && (unread || row.agentEvent === 'attention'));
    // «Непросмотрено» руками менеджер зовёт и без уведомления — canAnswerRow
    // такую не берёт.
    if (!canAnswerRow(row) && !(unread && ready && row.live)) return false;
    if (row.agentSeen && !includeSeen) return false;
    // Печатают в окно на этой машине; без него отвечать некуда.
    if (!row.window || row.windowHost) return false;
    if (row.agentDialog === true || row.agentState === 'question') return true;
    return ready && (unread || !((row.headId && !row.headGone) || dimmed?.has(row.id)));
  }

  /** Сколько сессий ждут: по id, потому что у сессии бывает несколько карточек. */
  function countWaiting(rows, opts) {
    return new Set(rows.filter(r => waitsForAnswer(r, opts)).map(r => r.id)).size;
  }

  function waitingLabel(n) {
    return `${n} session${n === 1 ? '' : 's'} waiting`;
  }

  /** Что из готового меню строки можно с телефона; `raise` — только если окно поднимается. */
  function phoneActions(actions, { canRaise } = {}) {
    const out = actions.filter(a => ['answer', 'seen', 'unread', 'info'].includes(a.id));
    const at = out.findIndex(a => a.id === 'info');
    if (canRaise) out.splice(at < 0 ? out.length : at, 0, { id: 'raise', label: 'Raise window on the PC' });
    return out;
  }

  return {
    phoneActions, prNumber, availableActions, menuEntries, reopenableRows, projectTypeChoices, projectTypeTarget, canAnswerRow,
    waitsForAnswer, countWaiting, waitingLabel,
  };
});
