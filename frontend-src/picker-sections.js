// Loaded twice: as a <script> in sessions.html and as a module in the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PickerSections = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // globalThis, а не `root`: тот виден только внешней функции шима, а внутрь
  // factory не передаётся.
  const filterApi = typeof module === 'object' && module.exports
    ? require('./picker-filter')
    : globalThis.PickerFilter;
  // Счёт снимков берётся у соседа, а не пишется здесь второй раз: считать его
  // надо по заголовкам дней (строки свёрнутого дня в список не попадают), и
  // разойдись копии — заголовок секции показывал бы одно число, а режим `/s`
  // другое. Загрузка это выдерживает: picker-snapshots.js стоит в sessions.html
  // раньше (606 против 610) и в prepare-frontend.js тоже.
  const snapshotsApi = typeof module === 'object' && module.exports
    ? require('./picker-snapshots')
    : globalThis.PickerSnapshots;
  // Разбор `/p <проект> <промпт>` — у режимов: тот же файл, что знает
  // префиксы. picker-mode.js стоит в sessions.html выше этого файла.
  const modeApi = typeof module === 'object' && module.exports
    ? require('./picker-mode')
    : globalThis.PickerMode;

  // Колонки широкого режима. Раскладка задана человеком и держится на смысле
  // строк, а не на их числе:
  //
  //   1 — свои живые сессии, под ними живые без окна (и зелий): главный
  //       список, ему отдана вся высота;
  //   2 — чужие живые сессии, под ними проекты;
  //   3 — история, под ней снимки.
  //
  // Номер живёт здесь, а не в CSS: колонку выбирают по тому же признаку, по
  // которому секция собрана (`group.remote`, `group.past`), а разбор заголовка
  // сделал бы видимую человеку строку форматом.
  const COLUMN_LIVE = 1;
  const COLUMN_NEAR = 2;
  const COLUMN_PAST = 3;

  /**
   * Доли ширины нарисованных колонок широкой раскладки — веса `flex-grow`.
   *
   * На входе номера колонок, которые и правда на экране (пустая колонка не
   * рисуется), по возрастанию; на выходе вес каждой, той же длины. Правило
   * одно, и названо оно владельцем (2026-11-12): при доле `twoThirds` и ровно
   * колонках 1 и 3 первая получает 2/3 ширины, третья 1/3. Во всех прочих
   * наборах поровну — и при трёх колонках у третьей та же треть, первая лишь
   * делит свою долю со второй.
   *
   * Считается по нарисованным колонкам, а не по записям `ui.json`: «default» в
   * окне настроек значит «колонку назначает смысл секции», и откуда взялся
   * номер, рисовальщик не знает и знать не должен. Свои живые по смыслу
   * стоят в первой — их и имел в виду человек, говоря «default + 3».
   */
  function wideColumnGrow(columns, split) {
    const list = Array.isArray(columns) ? columns : [];
    const pair = split === 'twoThirds' && list.length === 2
      && list[0] === COLUMN_LIVE && list[1] === COLUMN_PAST;
    return list.map((_, i) => (pair && i === 0 ? 2 : 1));
  }

  /**
   * Заголовок секции: подпись и счёт.
   *
   * Одна функция на обе раскладки. Счёт приписывается здесь, а не в
   * `groupSessions`: там он попадал бы в `label`, а по `label` считался ключ —
   * и уснувшая сессия сбрасывала бы свёрнутость секции.
   *
   * Даты последней сессии в заголовке больше нет. Свёрнутая история носила
   * хвост `· last Aug 12`, и обещал он больше, чем стоил: у истории сотни
   * строк за все времена, и дата самой свежей из них не отвечает ни на один
   * вопрос, с которым в историю приходят, — а место в узком заголовке
   * занимала. Сама `lastActivity` никуда не делась, она видна у каждой строки.
   */
  function sectionHeaderText(section) {
    return `${section.label} - ${section.count}`;
  }

  // Заголовок склеенной секции: тот же, каким чужие сессии назывались до
  // деления по машинам. Имени машины в нём быть не может — секция одна на все.
  const REMOTE_LABEL = 'Active remote sessions';
  // Ключ склеенной секции не зависит от набора машин: по ключу помнится и
  // отрисовка, и свёрнутость, и считайся он от имён — уснувшая на соседней
  // машине сессия пересобирала бы колонку целиком.
  const REMOTE_KEY = 'remote';
  // Ключ своих живых сессий — тот же, что даёт им `activeGroups`. Здесь он
  // нужен затем, что пустую панель этой секции список заводит сам (см. ниже),
  // и написанный вторым литералом ключ разошёлся бы с первым молча: панель
  // помнила бы свёрнутость и колонку под чужим именем.
  const LIVE_KEY = 'live';
  // Живые без окна при «only windowed» — `windowlessGroup` в session-groups.js.
  const NOWINDOW_KEY = 'nowindow';
  // Ключи подсписков под своими живыми: секции в `groupByProjectType`,
  // переключатели внутри обычной `live`. Порядок — порядок показа.
  const SNOOZED_KEY = 'snoozed';
  const SUBLISTS = [['closed', 'Closed'], [SNOOZED_KEY, 'Snoozed']];
  const SUBLIST_KEYS = new Set(SUBLISTS.map(([key]) => key));
  // Строка «N sessions waiting» — панель без строк списка и без заголовка.
  const WAITING_KEY = 'waiting';

  /**
   * Подзаголовок машины внутри склеенной секции чужих сессий.
   *
   * Строка эта — подпись, а не строка списка: выбрать её нельзя, Enter на ней
   * не сработает, и в `rows` страницы она не попадает вовсе (см. `subheadItem`
   * в sessions.html). Поэтому же она не входит в `count`.
   */
  function subheadRow(group) {
    return {
      kind: 'block-subhead',
      key: `sub:${group.host}`,
      label: `${group.host} - ${group.sessions.length}`,
    };
  }

  /**
   * Свёрнута ли секция, если человек её не трогал.
   *
   * В узком списке история оттесняет вниз то, что работает сейчас, а проекты и
   * снимки — справочники, за которыми приходят намеренно. В широком у каждой
   * из них своя колонка, и оттеснять там некого: умолчание перевёрнуто вместе
   * с причиной.
   */
  function defaultCollapsed(section, layout) {
    if (section.key === SNOOZED_KEY) return true;
    if (layout !== 'narrow') return false;
    return section.past === true || section.kind === 'projects' || section.kind === 'snapshots';
  }

  /**
   * Входит ли группа сессий в названный режим.
   *
   * Зелий виден только в общем списке: `/l` — это «мои сессии агента», а зелий
   * справочник о том, что ещё открыто на машине.
   */
  function groupInMode(group, mode) {
    if (mode === 'sessions') return true;
    // Типовые группы — живые обеих машин; `/l` и `/r` отбирают их строки
    // по машине в buildSections, а группировка внутри остаётся по типу.
    if (group.typeBlock === true) return mode === 'local' || mode === 'remote';
    if (mode === 'local') return group.key === 'live';
    if (mode === 'remote') return group.remote === true;
    if (mode === 'history') return group.past === true;
    return false;
  }

  const SESSION_MODES = ['sessions', 'local', 'remote', 'history'];

  /**
   * Секции списка — одни и те же для обеих раскладок.
   *
   * Своего правила группировки у раскладки нет: секции приезжают из
   * groupSessions один в один, а чужие машины склеиваются в одну секцию в
   * обеих. От раскладки зависят ровно две вещи — номер колонки и умолчание
   * свёрнутости; обе перечислены ниже поимённо и больше нигде не решаются.
   *
   * Отбор идёт теми же filterSessions/filterProjects, что и раньше: запрос без
   * префикса отбирает строки во всех секциях сразу, и секция, где не нашлось
   * ничего, исчезает.
   *
   * `opts.collapsed` — карта «ключ секции → свёрнута ли», то, что человек
   * трогал руками. Отсутствие ключа значит «как по умолчанию», а не «развёрнута»:
   * так умолчание остаётся в коде и его можно менять, не переписывая людям
   * ui.json. В режиме с префиксом карта не спрашивается вовсе — названная
   * секция всегда развёрнута, иначе `/h` при свёрнутой истории показал бы один
   * заголовок, то есть ничего.
   */
  function buildSections(opts) {
    const o = opts || {};
    const mode = o.mode || 'sessions';
    const query = o.query || '';
    const wide = o.layout === 'wide';
    const searching = String(query).trim() !== '';
    const override = o.collapsed && typeof o.collapsed === 'object' ? o.collapsed : {};
    const sections = [];

    // Выдача поиска по транскриптам: уже отобрана и упорядочена той стороной,
    // поэтому ни filterSessions, ни группировка её не трогают.
    if (mode === 'transcripts' && (o.found || []).length) {
      sections.push({
        key: 'transcripts', label: 'Transcripts', kind: 'sessions',
        rows: o.found, count: o.found.length, past: false,
        ...(wide ? { column: COLUMN_LIVE } : {}),
      });
    }

    if (SESSION_MODES.includes(mode)) {
      let remote = null;
      for (const raw of o.groups || []) {
        if (!groupInMode(raw, mode)) continue;
        const matching = sessions => filterApi.filterSessions([{ ...raw, sessions }], query)[0]?.sessions || [];
        const matchedSessions = matching(Array.isArray(raw.sessions) ? raw.sessions : []);
        const subs = [];
        for (const [key, label] of SUBLISTS) {
          if (!Array.isArray(raw[key]) || !raw[key].length) continue;
          const matched = matching(raw[key]);
          if (matched.length) subs.push({ key, label, sessions: matched });
        }
        if (searching && !matchedSessions.length && !subs.length) continue;
        const found = { ...raw, sessions: matchedSessions };
        // `/l` — свои (`windowHost` пуст), `/r` — чужие: тот же признак, по
        // которому activeGroups делит живые по машинам.
        const byHost = found.typeBlock === true && (mode === 'local' || mode === 'remote');
        const group = byHost
          ? { ...found, sessions: found.sessions.filter(s => (mode === 'remote') === Boolean(s.windowHost)) }
          : found;
        if (byHost && !group.sessions.length) continue;
        // Чужие группы склеиваются в одну секцию — в обеих раскладках.
        // Узнаётся чужая группа по своей пометке (`group.remote`), а не по
        // заголовку: заголовок носит имя машины — данные с той стороны, — и
        // разбор текста сделал бы это имя форматом, который нельзя менять.
        //
        // Сперва склейка жила только в широкой: там секция занимает колонку, и
        // пять трекеров дали бы пять узких колонок, — а в узком списке строки
        // идут сверху вниз, и лишний заголовок ничего не стоит. Цена у деления
        // всё же нашлась, и не в заголовках: ключ `remote:<host>` непостоянен,
        // он приходит и уходит вместе с машиной. Панели с таким ключом нет в
        // `order`, пока её не перетащили, и после первого же перетаскивания
        // чего-нибудь другого она уезжает в конец узкого списка — под историю,
        // проекты и снимки, то есть с глаз. Постоянный `remote` этим не болеет,
        // а машины по-прежнему названы подзаголовками внутри блока.
        if (group.remote) {
          if (!remote) {
            remote = {
              key: REMOTE_KEY, label: REMOTE_LABEL, kind: 'sessions',
              rows: [], count: 0, past: false,
              ...(wide ? { column: COLUMN_NEAR } : {}),
            };
            sections.push(remote);
          }
          remote.rows = [...remote.rows, subheadRow(group), ...group.sessions];
          remote.count += group.sessions.length;
          continue;
        }
        let sectionRows = group.sessions;
        if (group.key === LIVE_KEY) {
          for (const sub of subs) {
            const folded = !searching
              && ((o.sublistCollapsed || {})[sub.key] ?? defaultCollapsed(sub, o.layout));
            sectionRows = [
              ...sectionRows,
              {
                kind: 'sublist-group',
                key: sub.key,
                label: sub.label,
                count: sub.sessions.length,
                collapsed: folded,
                foldable: !searching,
              },
              ...(folded ? [] : sub.sessions),
            ];
          }
        }
        sections.push({
          key: group.key, label: group.label, kind: 'sessions',
          rows: sectionRows, count: group.sessions.length,
          past: group.past === true,
          ...(group.typeBlock === true ? { typeBlock: true } : {}),
          ...(wide ? { column: group.past ? COLUMN_PAST : COLUMN_LIVE } : {}),
        });
      }
    }

    // Свои живые сессии показываются всегда — даже когда их нет ни одной.
    //
    // Это главная панель списка, и в широкой раскладке ей отдана первая
    // колонка. Пустая колонка не рисуется (иначе она отняла бы у соседей долю
    // ширины ради пустоты), и на машине без единой своей живой сессии первая
    // колонка исчезала целиком: три назначенных колонки давали на экране две,
    // и выглядело это потерянной настройкой, а не отсутствием сессий. Поймано
    // на маке, где своих сессий обычно и нет.
    //
    // Решение это про показ, а не про группировку, поэтому живёт здесь, а не в
    // `groupSessions`: та рассказывает, что приехало, и выдумывать группу,
    // которой в данных нет, ей не по чину.
    //
    // Только в режиме без префикса и только на пустом запросе. Под запросом
    // секция без совпадений исчезает у всех одинаково, и пустой блок посреди
    // найденного был бы шумом; под `/l` про пустоту прямо говорит подпись
    // «No sessions on this machine.», и заголовок с нулём рядом с ней —
    // второй раз одно и то же.
    //
    // Заголовок называется по тому же правилу, что и в `activeGroups`: без
    // чужих машин он «Active sessions», с ними — «Active local sessions».
    // Разойдись эти два имени, панель называлась бы по-разному в зависимости
    // от того, пуста она или нет.
    // Блок типов стоит на месте `live` и сам и есть своя живая панель:
    // пустая «Active sessions» над ним была бы второй.
    if (mode === 'sessions' && !String(query).trim()
      && !sections.some(s => s.key === LIVE_KEY || s.typeBlock === true)) {
      // Ключ один на все машины в обеих раскладках, поэтому и вопрос один.
      const hasRemote = sections.some(s => s.key === REMOTE_KEY);
      // При «only windowed» живые без окна стоят своей секцией ниже, и
      // «No local sessions.» над ней было бы неправдой: сессии есть, нет окон.
      const windowless = sections.some(s => s.key === NOWINDOW_KEY);
      sections.unshift({
        key: LIVE_KEY, label: hasRemote ? 'Active local sessions' : 'Active sessions',
        kind: 'sessions',
        // Подпись, а не строка списка: у `block-subhead` нет ни `data-index`,
        // ни класса `row`, поэтому ни стрелки, ни клик её не видят, и Enter на
        // ней невозможен. Тот же приём, что у подзаголовка машины внутри
        // склеенного блока, — и по той же причине она не входит в `count`.
        rows: [{
          kind: 'block-subhead', key: 'live:none',
          label: windowless ? 'No local sessions with a window.' : 'No local sessions.',
        }],
        count: 0, past: false,
        ...(wide ? { column: COLUMN_LIVE } : {}),
      });
    }

    // Проекты и снимки — секции того же списка, а не отдельные режимы: их
    // видно сразу, свёрнутыми, и префикс оставляет на экране одну из них.
    if (mode === 'sessions' || mode === 'projects') {
      // В режиме промпта (`/p <проект> <промпт>`) на экране ровно тот проект,
      // которому уйдёт промпт: Enter жмут по нему, и по нему же человек видит,
      // что слово разобралось. Хвост-промпт фильтром не служит — по нему не
      // нашлось бы ничего.
      const target = mode === 'projects' ? modeApi.projectPrompt(query, o.projects || []) : null;
      const rows = target ? [target.project] : filterApi.filterProjects(o.projects || [], query);
      if (rows.length) {
        sections.push({
          key: 'projects', label: 'Projects', kind: 'projects',
          rows, count: rows.length, past: false,
          ...(wide ? { column: COLUMN_NEAR } : {}),
        });
      }
    }
    // Снимки уже отобраны запросом на стороне buildSnapshotRows: у них своя
    // пара «заголовок раскладки и её сессии», и отбор строкой порознь порвал
    // бы её. Строками они идут только при `trackerHere` — то же условие, что
    // у `/s`: строка, чей Enter молчит, хуже отсутствующей.
    //
    // Счёт здесь — не длина списка строк, а число снимков: строки идут тремя
    // видами (день, снимок, сессия), и день можно свернуть — `rows.length`
    // менялся бы на каждое сворачивание, будто снимки исчезают.
    const snapshotRows = o.trackerHere ? (o.snapshots || []) : [];
    if ((mode === 'sessions' || mode === 'snapshots') && snapshotRows.length) {
      sections.push({
        key: 'snapshots', label: 'Snapshots', kind: 'snapshots',
        rows: snapshotRows, count: snapshotsApi.snapshotCount(snapshotRows), past: false,
        ...(wide ? { column: COLUMN_PAST } : {}),
      });
    } else if (mode === 'sessions' && !String(query).trim()) {
      // Пустая секция снимков стоит всё равно — с подписью, почему пусто.
      //
      // Пропадала она молча, и поломку от «снимков здесь не бывает» было не
      // отличить: 2026-11-13 на одной из машин не переподключился сетевой
      // диск, трекер перестал доносить свой файл до агрегатора, и секция
      // исчезла без единого слова.
      // Причин пустоты две, и называются они по-разному: «нет данных» — трекер
      // молчит или восстанавливать нечем, «0» — трекер отвечает, но снимков
      // ещё не снимал. Ноль на поломке врал бы так же, как пропажа.
      //
      // «Нет данных» — в самом заголовке, а не только подписью внутри: в узком
      // списке снимки по умолчанию свёрнуты (`defaultCollapsed`), и подпись под
      // свёрнутым заголовком никто не увидел бы.
      //
      // Подпись — `block-subhead`, как у пустой панели живых сессий выше, и по
      // той же причине: выбрать её нельзя, в `rows` страницы она не попадает.
      // Под запросом и под `/s` пустая секция не заводится — то же правило,
      // что у живых: под запросом пустое исчезает у всех, под `/s` про пустоту
      // говорит подпись страницы.
      const why = o.trackerHere ? null
        : (o.snapshotsUnavailable || { count: 'no data', note: 'No data from the window tracker.' });
      sections.push({
        key: 'snapshots', label: 'Snapshots', kind: 'snapshots',
        rows: [{
          kind: 'block-subhead', key: 'snapshots:none',
          label: why ? why.note : 'No snapshots yet.',
        }],
        count: why ? why.count : 0, past: false,
        ...(wide ? { column: COLUMN_PAST } : {}),
      });
    }

    // Строка ждущих — панель списка сессий: под префиксом и под запросом её
    // нет, как и при нуле.
    if (mode === 'sessions' && !String(query).trim() && o.waitingCount > 0) {
      sections.unshift({
        key: WAITING_KEY, label: 'Waiting sessions', kind: 'waiting',
        rows: [], count: o.waitingCount, past: false,
        ...(wide ? { column: COLUMN_LIVE } : {}),
      });
    }

    // Спрятанные панели уходят до всего остального: их нет на экране вовсе,
    // и ни счёта, ни заголовка от них не остаётся. Прятать — просьба сильнее
    // сворачивания, и потому она переживает непустой запрос: свернуть значит
    // «покажи одной строкой», спрятать — «убери». Живёт она только в окне
    // настроек, случайной клавишей её не поставить, так что и удивиться
    // пропаже неоткуда.
    //
    // Исключение одно — префикс, назвавший панель поимённо (`/h`, `/p`, `/s`).
    // Он спрашивает про неё прямо, и молчать в ответ значило бы то же, что
    // молчащий Enter. То же исключение уже сделано для свёрнутости.
    const hidden = o.hidden && typeof o.hidden === 'object' ? o.hidden : {};
    const named = mode !== 'sessions';
    // Блок типов прячется вместе с `live`: его место и есть место `live`.
    const shown = named ? sections : sections.filter(s => hidden[orderKeyOf(s)] !== true);

    // Непустой запрос разворачивает всё, и это сильнее любой памяти о
    // свёрнутости: секция, свёрнутая под запросом, прятала бы ровно то, что
    // человек только что искал, — а о том, что оно там, ему узнать неоткуда.
    // Причина та же, по которой разворачивает префикс.
    // Свернуть можно только ту секцию, чья свёрнутость не назначена сверху.
    // Под запросом и под префиксом она назначена, и Enter на заголовке не дал
    // бы ничего видимого: `collapsed: true` тут же затёрлось бы обратно.
    // Молчащий переключатель хуже отсутствующего, поэтому там заголовок —
    // подпись, а не строка списка (см. `sectionItem` в sessions.html), и в
    // `rows` он не попадает вовсе, как заголовок группы до всей этой затеи.
    const foldable = mode === 'sessions' && !searching;
    const shaped = shown.map(section => ({
      ...section,
      foldable: foldable && section.kind !== 'waiting',
      collapsed: !foldable || section.kind === 'waiting' ? false
        : (typeof override[section.key] === 'boolean'
          ? override[section.key]
          : defaultCollapsed(section, wide ? 'wide' : 'narrow')),
    }));

    // Порядок секций в узкой раскладке — порядок сборки: живые, живые без
    // окна, чужие, история, зелий, проекты, снимки. В широкой он пересчитывается по
    // колонкам: колонка за колонкой, сверху вниз внутри колонки. По этому же
    // порядку ходят `←/→` (moveBetweenBlocks), и разъедься он с видимым,
    // стрелка уводила бы не туда, куда смотрит глаз. Сортировка устойчива,
    // поэтому внутри колонки секции остаются в порядке сборки.
    //
    // Всё это — умолчание, поверх которого ложится порядок, назначенный
    // человеком перетаскиванием заголовка. Назначенный порядок применяется
    // всегда, в том числе под запросом и под префиксом, где перетаскивать
    // нельзя: иначе секции прыгали бы местами на первую же набранную букву.
    if (!wide) return applyNarrowOrder(shaped, o.order);
    return applyWideOrder(shaped, o.order);
  }

  // «Места не назначено» — не ноль и не бесконечность: на бесконечности
  // разность двух неназначенных даёт NaN, и сортировка молча перестаёт
  // сравнивать. Большое конечное число сравнивается честно и даёт ноль,
  // отправляя пару в запасное сравнение по порядку сборки.
  const UNPLACED = Number.MAX_SAFE_INTEGER;

  /**
   * Секции, которые без назначенного места идут следом за другой, а не в конец.
   *
   * `nowindow` появляется только при галке «only windowed» и только пока есть
   * живая сессия без окна, то есть в `order` из ui.json её почти никогда нет:
   * место секции, которой не было на экране при перетаскивании, не
   * записывается. По общему правилу она уезжала бы в конец узкого списка —
   * под историю, проекты и снимки, — и сессия, ждущая ответа, пропадала бы с
   * глаз ровно так же, как до появления секции. Названная в файле — стоит, где
   * назвали.
   */
  const FOLLOWS = { [NOWINDOW_KEY]: LIVE_KEY };

  /** Ключи порядка с неназванными ведомыми, вставленными сразу за ведущим. */
  function withFollowers(keys) {
    let out = keys.slice();
    for (const [follower, leader] of Object.entries(FOLLOWS)) {
      if (out.includes(follower)) continue;
      const at = out.indexOf(leader);
      if (at !== -1) out = [...out.slice(0, at + 1), follower, ...out.slice(at + 1)];
    }
    return out;
  }

  /**
   * То же для колонок широкой раскладки: ведомый, не названный ни в одной,
   * встаёт в колонку ведущего сразу за ним — туда, куда человек ведущего
   * перенёс.
   */
  function withFollowerColumns(columns) {
    const named = new Set(columns.flat());
    return columns.map(keys => withFollowers(keys).filter(k => keys.includes(k) || !named.has(k)));
  }

  // Секции блока: по типу проекта и по статусу. Вид разом один.
  const BLOCK_KEY = /^(type|status):/;

  /**
   * Ключ секции в порядке `order` из ui.json. Типовые секции (`type:<имя>`) и
   * группы статуса (`status:<id>`)
   * стоят одним блоком на месте `live`: ключ `type:*` в сохранённом порядке не
   * живёт — набор типов меняется вместе с данными, а неназванный ключ
   * уехал бы в конец (см. `typeGroups` в session-groups.js). Принимает секцию
   * или строку ключа: перетаскивание знает только ключ заголовка.
   */
  function orderKeyOf(section) {
    if (typeof section === 'string') return BLOCK_KEY.test(section) || SUBLIST_KEYS.has(section) ? LIVE_KEY : section;
    const s = section || {};
    return s.typeBlock === true || SUBLIST_KEYS.has(s.key) ? LIVE_KEY : s.key;
  }

  /**
   * Новый порядок ключей после переноса секции `key` на место `to`.
   *
   * `keys` и `to` — видимые заголовки (как их видит указатель), где типовые
   * идут подряд несколькими; результат — ключи `order`, где блок типов один
   * ключ `live`. Перенос любой типовой двигает весь блок. Без типовых — ровно
   * прежний moveKey: `to` считается по списку, где переносимая ещё стоит.
   */
  function moveBlockKey(keys, key, to) {
    const moving = orderKeyOf(key);
    const before = [];
    const rest = [];
    keys.forEach((raw, i) => {
      const k = orderKeyOf(raw);
      if (k === moving || rest.includes(k)) return;
      rest.push(k);
      if (i < to) before.push(k);
    });
    rest.splice(before.length, 0, moving);
    return rest;
  }

  /**
   * Перенос типовой секции или группы статуса внутри своего блока: новый
   * видимый порядок имён (без префикса) либо `null`, если это перенос блока
   * целиком.
   *
   * `keys` и `to` — те же, что у `moveBlockKey`: видимые заголовки и позиция
   * вставки. Внутри блока — позиция от первой типовой до места сразу под
   * последней включительно, причём только если блок есть среди `keys`: в
   * широкой раскладке это значит «в своей колонке». Края считаются внутренними
   * намеренно — бросить тип над первым или под последним значит поставить его
   * первым или последним, а блок при этом и так остался бы на месте.
   */
  function typeDrop(keys, key, to) {
    const prefix = BLOCK_KEY.exec(String(key))?.[0];
    if (!prefix) return null;
    const first = keys.findIndex(k => String(k).startsWith(prefix));
    if (first < 0) return null;
    let last = first;
    while (last + 1 < keys.length && String(keys[last + 1]).startsWith(prefix)) last++;
    if (to < first || to > last + 1) return null;
    const block = keys.slice(first, last + 1);
    const at = to - first;
    const rest = block.filter(k => k !== key);
    const before = block.slice(0, at).filter(k => k !== key).length;
    rest.splice(before, 0, key);
    return rest.map(k => String(k).slice(prefix.length));
  }

  /**
   * Новый сохранённый порядок: видимый после переноса, слитый со старым.
   *
   * `visible` — ключи, которые сейчас на экране, уже в новом порядке (вывод
   * `moveBlockKey`); `saved` — то, что лежало в файле. Видимые идут ровно так,
   * как их поставил человек, а ключ, которого на экране нет (лёг трекер чужой
   * машины, пусты снимки, панель спрятана), встаёт сразу за своим прежним
   * соседом сверху — ближайшим из видимых в старом порядке; соседа нет —
   * в начало. Отсутствующие обходятся в старом порядке, поэтому стоявшие
   * подряд остаются цепочкой.
   *
   * `moving` якорем не служит: переносили его, а не соседей, и уйди он в
   * конец — отсутствующий за ним уехал бы следом, хотя его никто не трогал.
   * По той же причине сам `moving` из старого порядка не берётся вовсе.
   *
   * Цена — в файле живут ключи, про которые не сказать, вернутся ли они:
   * `past:<N>` ушедшего рабочего стола остаётся в порядке и после следующих
   * перестановок. Это та же цена, что уже принята в `applyNarrowOrder` —
   * незнакомый ключ не выбрасывается, потому что место опустевшего
   * забылось бы за один опрос.
   */
  function mergeOrder(saved, visible, moving) {
    const out = Array.isArray(visible) ? visible.slice() : [];
    const shown = new Set(out);
    let anchor = null;
    // Сколько отсутствующих уже вставлено за каждым якорем: следующий
    // встаёт за ними, а не перед, — иначе цепочка развернулась бы.
    const after = new Map();
    for (const key of Array.isArray(saved) ? saved : []) {
      if (key === moving) continue;
      if (shown.has(key)) { anchor = key; continue; }
      if (out.includes(key)) continue;
      const tail = after.get(anchor) || 0;
      const at = anchor === null ? tail : out.indexOf(anchor) + 1 + tail;
      out.splice(at, 0, key);
      after.set(anchor, tail + 1);
    }
    return out;
  }

  /** Место ключа в списке; неназванный — в конец. */
  function placeOf(keys, key) {
    const at = keys.indexOf(key);
    return at === -1 ? UNPLACED : at;
  }

  /**
   * Узкий список в назначенном порядке.
   *
   * Названные секции идут в названном порядке, остальные — следом, в порядке
   * сборки. То же правило, что у `normalizeCollapsed`: чего в файле нет — то
   * по умолчанию, а умолчание для порядка и есть конец списка. Иначе новый
   * вид секции пришлось бы дописывать людям в ui.json.
   *
   * Незнакомый ключ отсеивается сам собой: `indexOf` его просто не находит у
   * секций, которых нет. Выбрасывать его из файла нельзя — `past:<N>` приходят
   * и уходят вместе с рабочими столами, и место опустевшего забылось бы за
   * один опрос. Тем же путём молча доживают свой век ключи `remote:<host>` из
   * времён, когда узкий список делил чужие машины по одной.
   */
  function applyNarrowOrder(sections, order) {
    let keys = withFollowers(Array.isArray(order) ? order : []);
    if (!keys.length) return sections;
    // Неназванная строка ждущих — сверху, а не в конце: в порядке,
    // сохранённом до неё, её нет.
    if (!keys.includes(WAITING_KEY)) keys = [WAITING_KEY, ...keys];
    return sections
      .map((section, at) => ({ section, at }))
      .sort((a, b) => (placeOf(keys, orderKeyOf(a.section)) - placeOf(keys, orderKeyOf(b.section)))
        || (a.at - b.at))
      .map(({ section }) => section);
  }

  /**
   * Широкая раскладка в назначенном порядке.
   *
   * Здесь порядок называет и колонку, и место внутри неё: человек волен
   * перенести секцию в соседнюю колонку, и умолчание «колонку задаёт смысл
   * секции» отступает перед этим выбором. Секция, которую не переносили,
   * остаётся в своей колонке по смыслу — иначе одно перетаскивание сгоняло бы
   * весь список в первую колонку.
   *
   * Порядок результата — колонка за колонкой, сверху вниз внутри колонки, то
   * есть ровно порядок чтения, по которому ходят `←/→`.
   */
  function applyWideOrder(sections, order) {
    const columns = withFollowerColumns(Array.isArray(order) ? order.filter(Array.isArray) : []);
    const placed = sections.map((section, at) => {
      // Колонка из файла главнее колонки по смыслу — но только для той
      // секции, которую в файле назвали.
      const key = orderKeyOf(section);
      const col = columns.length ? columns.findIndex(keys => keys.includes(key)) : -1;
      return {
        section: col === -1 ? section : { ...section, column: col + 1 },
        at,
        // Неназванная строка ждущих — вверху своей колонки (см. узкую).
        place: col !== -1 ? columns[col].indexOf(key) : key === WAITING_KEY ? -1 : UNPLACED,
        // Свёрнутая — в низ своей колонки, поверх любого назначенного места.
        // Свёрнутая секция это одна строка заголовка, а доля колонки ей
        // достаётся такая же, как развёрнутому соседу: измерено, свёрнутая
        // история занимала 260 пикселей из 417 при содержимом в 25, и в
        // WebKit то же — 347 из 504. Полколонки пустоты, а рядом сосед,
        // которому не хватило.
        //
        // Опускание живёт здесь, а не в CSS: по этому же списку считается
        // `rows` и порядок блоков, по которому ходят `←/→`. Подвинь мы блок
        // одним оформлением — стрелка уводила бы не туда, куда смотрит глаз.
        //
        // Типовые секции не опускаются: блок типов стоит одним куском на
        // месте `live`, и свёрнутая `home` под соседями порвала бы его.
        sunk: section.collapsed === true && section.typeBlock !== true ? 1 : 0,
      };
    });
    return placed
      .sort((a, b) => (a.section.column - b.section.column)
        || (a.sunk - b.sunk) || (a.place - b.place) || (a.at - b.at))
      .map(({ section }) => section);
  }

  /** Индексы строк одной секции, в порядке показа. */
  function blockIndexes(rows, block) {
    const out = [];
    for (let i = 0; i < rows.length; i++) if (rows[i].block === block) out.push(i);
    return out;
  }

  /**
   * `↑/↓` — внутри своей секции, с упором в края.
   *
   * Не по кругу, в отличие от узкого списка: там круг возвращает к началу
   * единственного списка, а здесь он гонял бы по одной колонке из шести, и на
   * глаз это неотличимо от «выбор застрял».
   */
  function moveInBlocks(rows, active, delta) {
    const list = Array.isArray(rows) ? rows : [];
    if (!list.length) return 0;
    const current = list[active];
    if (!current) return 0;
    const indexes = blockIndexes(list, current.block);
    const at = indexes.indexOf(active);
    const next = Math.min(indexes.length - 1, Math.max(0, at + delta));
    return indexes[next];
  }

  /**
   * `←/→` — в соседнюю секцию, на строку с тем же порядковым номером.
   *
   * Сосед короче — берётся его последняя строка: прыжок в начало сбивал бы
   * глаз, который держится за высоту строки, а не за её номер.
   */
  function moveBetweenBlocks(rows, active, delta) {
    const list = Array.isArray(rows) ? rows : [];
    if (!list.length) return 0;
    const current = list[active];
    if (!current) return 0;
    const blocks = [...new Set(list.map(r => r.block))];
    const at = blocks.indexOf(current.block);
    const target = blocks[at + delta];
    if (target === undefined) return active;
    const offset = blockIndexes(list, current.block).indexOf(active);
    const indexes = blockIndexes(list, target);
    return indexes[Math.min(offset, indexes.length - 1)];
  }

  /**
   * Куда встаёт выбор при сбросе: первая не-заголовок в названной панели.
   *
   * Панель называется ключом секции (`row.panel`), а не номером блока
   * (`row.block`): номер съезжает от появления и исчезновения соседей, а
   * помнить надо именно ту панель, в которой человек стоял. Не нашлось в ней
   * ничего — работает прежнее умолчание, первая не-заголовок во всём списке:
   * так же ведёт себя и свежепоказанное окно, где помнить нечего.
   */
  function firstRowInPanel(rows, panel, headerKinds) {
    const list = Array.isArray(rows) ? rows : [];
    const header = (row) => Boolean(headerKinds && headerKinds.has(row.kind));
    if (panel) {
      const inPanel = list.findIndex(row => row.panel === panel && !header(row));
      if (inPanel !== -1) return inPanel;
    }
    const first = list.findIndex(row => !header(row));
    return first === -1 ? 0 : first;
  }

  /**
   * Свёрнутые панели внизу колонки широкого списка — за одной строкой `⋯`.
   *
   * Перед ними встаёт псевдосекция `kind: 'tail'`, и пока колонка не в
   * `openColumns`, сами панели из списка уходят. Зовётся поверх готового
   * `buildSections`, где свёрнутые уже опущены в низ колонки (`sunk` в
   * `applyWideOrder`). Типовые не в счёт — они не опускаются. Одну панель прятать
   * незачем, а в колонке без раскрытой — экономить не для кого.
   */
  function foldTails(sections, openColumns) {
    const folds = s => s.collapsed && s.foldable && s.typeBlock !== true;
    const tails = new Map();
    for (const section of sections) {
      const { column } = section;
      if (tails.has(column)) continue;
      const inColumn = sections.filter(s => s.column === column);
      const tail = inColumn.filter(folds);
      if (tail.length < 2 || !inColumn.some(s => !s.collapsed && s.kind !== 'waiting')) continue;
      tails.set(column, tail);
    }
    return sections.flatMap(section => {
      const tail = tails.get(section.column);
      if (!tail || !tail.includes(section)) return [section];
      const { column } = section;
      const open = openColumns.has(column);
      const head = {
        key: `tail:${column}`, kind: 'tail', column,
        label: tail.map(s => `${s.label} ${s.count}`).join(' · '),
        // `folded` — ключи, которых сейчас нет на экране: перетаскиванию без них
        // не удержать их места. `collapsed` и `foldable` — как у свёрнутой панели.
        open, folded: open ? [] : tail.map(s => s.key), rows: [], count: 0, collapsed: true, foldable: true,
      };
      return [...(section === tail[0] ? [head] : []), ...(open ? [section] : [])];
    });
  }

  return {
    buildSections, sectionHeaderText, moveInBlocks, moveBetweenBlocks, firstRowInPanel,
    orderKeyOf, moveBlockKey, typeDrop, mergeOrder,
    wideColumnGrow, foldTails,
  };
});
