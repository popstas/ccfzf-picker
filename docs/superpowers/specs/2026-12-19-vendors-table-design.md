# Таблица вендоров: Claude, Codex, Antigravity — одной записью каждый

## Зачем

Сейчас различия агентов размазаны по коду двумя способами:

- **копии под codex и agy**: `codexNewAction`/`agyNewAction`,
  `codexNewCommand`/`agyNewCommand`, `codexNewHere`/`agyNewHere`,
  `codex_new_mqtt`/`agy_new_mqtt`, `mqtt::codex_new`/`agy_new`,
  `manager_http::codex_new`/`agy_new`, пункты `codex-continue`/`agy-continue`;
- **один предикат «не Claude»** (`isExternalVendorRow`) на все границы разом:
  перехват, reptyr, attach, автокомпакт, `none` у живой без окна, проверки
  `state-shape`.

Цель Стаса (19.12, 1a): **третий внешний агент добавляется одной записью
таблицы**, а не правкой десятка мест. Claude — тоже запись таблицы (2b): его
отличия становятся флагами возможностей, а не «всё, что не codex и не agy».

Соседняя сессия делает то же в windows11-manager (`src/claude-wt/vendors.js`);
провод между нами не меняется (см. «Провод»).

## Цели

- Одна таблица `frontend-src/vendors.js`: записи `claude`, `codex`, `agy`.
- Каждое место, где сейчас решает вендор, читает **флаг записи** — один флаг
  на одного читателя, без флагов про запас.
- Дубли codex/agy во фронтенде и в Rust сведены к одной функции с аргументом
  `vendor`.
- Неизвестный вендор (ccfzf новее пикера) получает явную запись по умолчанию,
  а не падает в ветку Claude (решение 19.12, 2a).

## Не цели

- Провод не меняется: топики `/claude-codex-new`, `/claude-agy-new`, пути
  `/claude-wt/codex-new`, `/claude-wt/agy-new`, тело `{cwd, cursor?,
  noAutoplace?}`, значения `vendor` в `ccfzf --state`.
- Id пунктов меню (`codex-new`, `agy-new`, `codex-continue`,
  `agy-continue`) и видимые строки («Open in Codex», «Continue in
  Antigravity», «Codex window not found…») — байт в байт прежние.
- Поведение codex, agy и Claude не меняется. Меняется только неизвестный
  вендор.
- «New session» (`^N`, `new`) остаётся своим потоком Claude (имя, модель,
  промпт) и в «Open in …» не превращается.

## Анти-цели

- Таблица, которую читают через `agentOf(row)` там, где вопрос не про строку:
  «Open in Codex» стоит у **любой** ssh-строки с каталогом, чей бы вендор ни
  был, — его решает список запускаемых, а не вендор строки.
- Сторож провода, сверяющий строку с выводом того же форматтера: тесты
  `mqtt.rs` и `manager_http.rs` продолжают сверять литералы.

## Подходы

- **A. Таблица данных с флагами (выбран 19.12, 1a).** Записи — данные: имя,
  флаги возможностей строки, признак «запускается в каталоге». Модули
  по-прежнему сами собирают команды, но решают по флагам.
  Плюс: модули знают ровно то, что знают сейчас; порядок загрузки почти тот
  же. Минус: логика открытия остаётся разложенной по `open-strategy` и
  `sessions.html`, таблица говорит только «можно или нельзя».
- **B. Вендор как объект с методами** (`resumeCommand`, `newCommand`,
  `menuActions`). Плюс: всё про вендора в одном месте. Минус: `vendors.js`
  понадобились бы `inDir`/`q` из `open-strategy`, которой нужна таблица, —
  круг в порядке загрузки; Claude-запись вобрала бы большую часть
  `buildOpenCommand`. Отвергнут как намного больший сдвиг.

## Устройство

### `frontend-src/vendors.js`

UMD-шим, как у соседей. Грузится **первым** из участников: раньше
`state-shape.js` и в `sessions.html`, и в `scripts/prepare-frontend.js`
(`test/frontend-load.test.js` сверяет списки). Ни от кого не зависит.

Запись (все поля обязательны; «нет» — явные `false`/`null`, не пропуск):

| Поле | claude | codex | agy | Читатель |
|---|---|---|---|---|
| `id` | `'claude'` | `'codex'` | `'agy'` | ключ, id пунктов меню, флаг ccfzf, топик |
| `name` | `'Claude'` | `'Codex'` | `'Antigravity'` | подписи для человека |
| `resume` | `'claude'` | `'ccfzf'` | `'ccfzf'` | `resumeCommand`: `claude --resume` или `ccfzf --session <id> --kiosk`; windows-ветка `buildOpenCommand` (голый `claude --resume` только при `'claude'`) |
| `attach` | `true` | `false` | `false` | `chooseOpenStrategy`: tmux/zellij |
| `takeover` | `true` | `false` | `false` | стратегия `takeover`, отказ навязанного takeover в `buildOpenCommand`, пункт `reopen` |
| `reptyr` | `true` | `false` | `false` | стратегия `reptyr`, отказ в `buildOpenCommand`, пункт `attach` («Copy reptyr command») |
| `secondProcess` | `true` | `false` | `false` | `false` → живая, чьё окно отсюда не поднять (нет окна или оно не на этой машине), получает стратегию `none` (`chooseOpenStrategy`), а живая без окна — ещё и не получает «Open on <host>» (`canOpenRemote`). Ровно как сейчас |
| `autoCompact` | `true` | `false` | `false` | пункт `auto-compact`; Rust `auto_compact.rs` (см. ниже) |
| `strictState` | `true` | `false` | `false` | `state-shape.js`: проверки `pid` у живой и `agent` |
| `continueItem` | `false` | `true` | `true` | пункт `<id>-continue` «Continue in <name>» у закрытой |
| `mark` | `false` | `true` | `true` | метка вендора у имени (`vendorNameHtml`), слово в стоге поиска |
| `launch` | `false` | `true` | `true` | пункт `<id>-new` «Open in <name>» у ssh-строк с каталогом; `ccfzf --<id>-new`; `vendor_new_mqtt` |

Экспорт:

- `VENDORS` — массив записей в порядке таблицы (порядок пунктов «Open in …»
  в меню: codex, затем agy — как сейчас).
- `vendorOf(rowOrVendor)` — запись по полю `vendor` строки (или по строке
  `vendor`). `''`/отсутствие → `claude`. Значение берётся через `trim()` —
  `state-shape` читает сырой ответ, до нормализации в `session-list.js`.
  Поиск — по `Map` (или `Object.hasOwn`): `vendor: "constructor"` не должен
  найти прототип.
- Неизвестный вендор → запись, собранная на лету: `id` и `name` = само
  значение, если оно проходит `/^[a-z][a-z0-9-]*$/`, иначе `'other'` (чужая
  строка не попадает ни в HTML, ни в id пунктов), `resume: 'ccfzf'`, `continueItem: true`, `mark: true`, остальные
  флаги `false`. Такая строка не теряет опрос (`strictState: false`),
  продолжается через ccfzf, меткой показывает своё слово (текстом — знака у
  неё нет), перехвата и автокомпакта не получает.
- `launchers()` — `VENDORS.filter(v => v.launch)`.

`isCodexRow`, `isAgyRow`, `isExternalVendorRow` из `session-list.js` уходят;
читатели переходят на `vendorOf`.

### Читатели во фронтенде

- `session-actions.js`: `codexNewAction`/`agyNewAction` → цикл по
  `launchers()` (одна функция, обе ветки — проект и сессия). Пункты
  `-continue` — по `vendorOf(row).continueItem`. `reopen` — `takeover`,
  `attach` — `reptyr`, `auto-compact` — `autoCompact`. «Close session» —
  без изменений (вендора не спрашивает).
- `open-strategy.js`: `chooseOpenStrategy` раскладывает ранний возврат на
  флаги (`secondProcess`, `attach`, `takeover`, `reptyr`); `resumeCommand`
  принимает вендора и решает по `resume`; хвост takeover зовёт его с
  вендором строки (сейчас без — работает, потому что takeover у не-Claude
  отрезан раньше; с флагом это должно оставаться так). `codexNewCommand` и
  `agyNewCommand` → `vendorNewCommand(vendor, cwd)` → `ccfzf --<id>-new
  <dir> --kiosk`.
- `open-transport.js`: `canOpenRemote` — по `secondProcess`.
- `state-shape.js`: `externalVendor` → `!vendorOf(s).strictState`.
- `session-glyph.js`: `vendorNameHtml` по `mark`; слово — `id`, подсказка —
  `` `${name} session` ``; знак — `imagesFor(theme)[`${id}-new`]`, а если его
  нет — текстовый вид. Слово и подсказка экранируются: у неизвестного вендора
  они пришли из чужого репозитория.
- `picker-filter.js`: стог поиска берёт `id` и `name` из записи с `mark`
  (сейчас — `codex`, `agy`, `antigravity`; поведение то же).
- `action-icons.js`: знаки остаются здесь (это картинки, а не данные
  вендора), ключи `${id}-new`/`${id}-continue`.
- `settings-form.js`: подпись `vendorMark` («Mark Codex and Antigravity
  sessions with») собирается из `name` записей с `mark`, подпись варианта
  `'Word (codex, agy)'` — из их `id`. Текст для текущей таблицы байт в байт
  тот же. Моё решение: иначе четвёртый вендор оставил бы подписи
  устаревшими.
- `sessions.html`:
  - `codexNewHere`/`agyNewHere` → `vendorNewHere(row, vendor)`; ошибка
    `The manager cannot open ${name} yet — update windows11-manager`.
  - Разбор пунктов меню: `<id>-new` по списку `launchers()`,
    `<id>-continue` → `openSession(row)`.
  - Статус `none`: `${vendorOf(row).name} window not found: …`.
  - У неизвестного вендора `name` и `id` — чужая строка: в HTML (статус,
    метка, подсказка) — только экранированными. С id встроенных пунктов
    `<id>-continue` совпасть не может: известные id разбираются раньше.

### Rust

- `main.rs`: `codex_new_mqtt`/`agy_new_mqtt` → одна команда
  `vendor_new_mqtt(vendor, cwd, base, http, no_autoplace)`. Вендор
  проверяется по `manager_http::ROUTES`: топик `/claude-<vendor>-new` обязан
  там быть, иначе отказ до запроса. Тело — бывший `codex_new`.
- `mqtt.rs`: `codex_new`/`agy_new` → `vendor_new(broker, base, vendor, cwd,
  place)`; `codex_new_payload`/`agy_new_payload` → `vendor_new_payload`
  (тело одно и раньше было). Константы топиков уходят, топик —
  `format!("/claude-{vendor}-new")`.
- `manager_http.rs`: `codex_new`/`agy_new` → `vendor_new(endpoint, vendor,
  cwd, place)`; `ROUTES` остаётся статической таблицей с обеими строками —
  она одна же и список допустимых вендоров для Rust, и предмет сторожа
  `test/manager-routes.test.js` (сверка с менеджером).
- `auto_compact.rs`: «кандидат только у Claude» — `vendor` после `trim`
  пустой или `claude`. Неизвестный вендор не кандидат.

Почему `ROUTES`, а не проверка формы id: статическая таблица — то, что
сверяет `manager-routes.test.js` с приёмником в windows11-manager. Динамический
маршрут из формы id этот сторож обошёл бы, и рассинхрон снова давал бы тихий
404.

### Что добавление четвёртого вендора всё ещё трогает

Честно, вне одной строки:

1. запись в `vendors.js`;
2. строка `("/claude-<id>-new", "/claude-wt/<id>-new")` в `ROUTES`
   (`manager_http.rs`) — если `launch: true`;
3. знак в `action-icons.js` — по желанию, без него метка текстовая;
4. поддержка в ccfzf (`vendor` в `--state`, `--<id>-new`, `--session`) и в
   windows11-manager — их репозитории.

Пункт 2 сторожит новый тест: каждый `launch`-вендор таблицы имеет строку в
`ROUTES`, и каждая `-new`-строка `ROUTES` — вендора с `launch`.

## Провод

Договорено с сессией windows11-manager 19.12: топик и путь выводятся из id
по образцу `/claude-<id>-new` ↔ `/claude-wt/<id>-new`, тело
`{cwd, cursor?, noAutoplace?}`, ключ записи = значение `vendor` из ccfzf,
`''` = Claude, неизвестный вендор — запись по умолчанию без возможностей
Claude. Отклонение от образца — сначала сообщение соседу.

## Сторожа и тесты

- Новый `test/vendors.test.js`: у каждой записи заполнены все поля (явные
  `false`/`null`); `vendorOf('')`, `vendorOf(' codex ')`,
  `vendorOf('constructor')`, неизвестный вендор; согласие `launchers()` с
  `ROUTES` в `manager_http.rs`.
- Перенацелить, а не удалить: `hide-before-request.test.js` и
  `no-autoplace.test.js` (пары `codexNewHere`/`codex_new_mqtt` →
  `vendorNewHere`/`vendor_new_mqtt`), список команд в тесте
  `every_branch_that_ends_in_a_terminal_starts_a_burst` (`main.rs`).
- `mqtt.rs` и `manager_http.rs`: тесты тела и пути по-прежнему сверяют
  литералы `/claude-codex-new`, `/claude-wt/agy-new`.
- `codex-sessions`, `agy-sessions`, `agy-open`, `session-actions`,
  `action-icons`, `row-contract`: правятся под `vendorOf` без смены
  ожидаемого поведения. Новые случаи — неизвестный вендор: метка словом,
  Enter → `ccfzf --session`, нет перехвата, автокомпакта и «Open on <host>»
  у живой без окна, опрос не отброшен.

## Документация

- `docs/rules/opening-sessions.md` (правила про codex и «Open in …») и
  `docs/rules/list-rows.md` (метка вендора) — переписать под таблицу:
  ссылки на `vendors.js` и флаги вместо `isCodexRow`/`codexNewAction`.
  Новое правило — неизвестный вендор. Счёт правил в указателе `AGENTS.md`.

## Оставлено исполнителю

- Точная раскладка ранних возвратов `chooseOpenStrategy` по флагам — при
  условии, что результат для трёх записей прежний.
- Порядок аргументов команды Tauri `vendor_new_mqtt`.
