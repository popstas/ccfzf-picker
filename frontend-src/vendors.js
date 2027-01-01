// UMD-шим, как у соседей: модуль грузится и тегом в окне, и require в тестах.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Vendors = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  /**
   * Таблица вендоров: чем агенты друг от друга отличаются для пикера.
   *
   * Одна запись на агента, один флаг на одного читателя — флагов про запас
   * здесь нет. Все поля обязательны: «нет» пишется явным `false`, а не
   * пропуском, иначе новая запись молча получила бы отсутствие возможности,
   * о которой никто не подумал.
   *
   * | поле          | кто читает                                              |
   * |---------------|---------------------------------------------------------|
   * | id            | ключ, id пунктов меню, флаг ccfzf, путь http           |
   * | name          | подписи для человека                                    |
   * | resume        | `resumeCommand` и windows-ветка `buildOpenCommand`      |
   * | attach        | `chooseOpenStrategy`: tmux и zellij                     |
   * | takeover      | стратегия `takeover` и пункт `reopen`                   |
   * | reopenClosed  | пункт `reopen`: снять и открыть как закрытую            |
   * | reptyr        | стратегия `reptyr` и пункт `attach`                     |
   * | secondProcess | `false` — живой сессии без своего окна не открывать     |
   * |               | вторую копию (`chooseOpenStrategy`, `canOpenRemote`)    |
   * | autoCompact   | пункт `auto-compact`                                    |
   * | strictState   | проверки `pid` и `agent` в `state-shape.js`             |
   * | continueItem  | пункт «Continue in …» у закрытой сессии                 |
   * | mark          | метка вендора у имени и слово в стоге поиска            |
   * | launch        | пункт «Open in …», `ccfzf --<id>-new`, `vendor_new`     |
   * | skillSign     | чем агент зовёт скилл: команды окна ask (`buildPrompt`) |
   * | skillNames    | скиллы, которые у агента зовутся иначе: имя → его имя    |
   *
   * Запись с `launch: true` требует строки в `ROUTES` (manager_http.rs) —
   * сторожит `test/vendors.test.js`.
   */
  const VENDORS = [
    {
      id: 'claude',
      name: 'Claude',
      resume: 'claude',
      attach: true,
      takeover: true,
      reopenClosed: false,
      reptyr: true,
      secondProcess: true,
      autoCompact: true,
      strictState: true,
      continueItem: false,
      mark: false,
      launch: false,
      skillSign: '/',
      skillNames: {},
    },
    // У codex скиллы плагина — только с его именем: на `$brainstorming` вставки нет.
    external('codex', 'Codex', { launch: true, reopenClosed: true, skillSign: '$', skillNames: { brainstorming: 'superpowers:brainstorming' } }),
    external('agy', 'Antigravity', { launch: true, reopenClosed: true }),
  ].map(Object.freeze);

  /**
   * Запись агента, который не Claude: продолжается через `ccfzf`, помечается в
   * строке и возможностей Claude не имеет. Общая у codex, agy и у вендора,
   * которого пикер ещё не знает.
   */
  function external(id, name, { launch, reopenClosed = false, skillSign = '/', skillNames = {} }) {
    return {
      id,
      name,
      resume: 'ccfzf',
      attach: false,
      takeover: false,
      reopenClosed,
      reptyr: false,
      secondProcess: false,
      autoCompact: false,
      strictState: false,
      continueItem: true,
      mark: true,
      launch,
      skillSign,
      skillNames,
    };
  }

  // Map, а не объект: `vendor: "constructor"` не должен найти прототип.
  const BY_ID = new Map(VENDORS.map(v => [v.id, v]));

  /**
   * Запись вендора по строке списка или по самому значению `vendor`.
   *
   * Пустое и отсутствующее значение — Claude: его строки ccfzf отдаёт без
   * поля. `trim` здесь, потому что `state-shape.js` читает сырой ответ, до
   * нормализации в `session-list.js`. Значение не строкой читается пустым —
   * так же, как там и в `auto_compact.rs`.
   *
   * Неизвестный вендор (ccfzf новее пикера) Claude'ом не считается: он
   * получает запись по умолчанию. Значение приехало из чужого репозитория и
   * идёт в HTML и в id пунктов меню, поэтому не похожее на id заменяется на
   * `other`.
   */
  function vendorOf(rowOrVendor) {
    const raw = typeof rowOrVendor === 'string' ? rowOrVendor : (rowOrVendor || {}).vendor;
    const value = typeof raw === 'string' ? raw.trim() : '';
    if (!value) return BY_ID.get('claude');
    const known = BY_ID.get(value);
    if (known) return known;
    const id = /^[a-z][a-z0-9-]*$/.test(value) ? value : 'other';
    return Object.freeze(external(id, id, { launch: false }));
  }

  /** Кого пикер умеет запустить в каталоге — в порядке пунктов меню. */
  function launchers() {
    return VENDORS.filter(v => v.launch);
  }

  /** Кому окно ask отдаёт задачу: Claude и все, кого пикер умеет запустить. */
  function askAgents() {
    return [BY_ID.get('claude'), ...launchers()];
  }

  /** Чьи строки помечаются у имени. */
  function marked() {
    return VENDORS.filter(v => v.mark);
  }

  return { VENDORS, vendorOf, launchers, askAgents, marked };
});
