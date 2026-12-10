# Запись хоткея без срабатывания — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** на записи «Press keys…» хоткеи пикера не срабатывают; занятая
комбинация спрашивает Replace/Cancel; в поле видна действующая клавиша;
Clear = `none`, Reset = встроенная; подсказки кончаются `Default: <клавиша>`.

**Architecture:** Rust получает три команды (`suspend_hotkeys`,
`resume_hotkeys`, `hotkey_defaults`) и общую функцию регистрации всех
клавиш, которую зовут `apply_config` и `resume_hotkeys`. Основной хоткей,
projects и history учатся `none`. Форма настроек считает повторы по
действующим комбинациям (своя → встроенная → нет), нормализуя строку новым
`comboKey`.

**Tech Stack:** Tauri 2, `tauri-plugin-global-shortcut`, ванильный JS,
`node --test` (`npm test`), `cargo test`.

**Spec:** `docs/superpowers/specs/2026-12-09-hotkey-capture-design.md`

## Global Constraints

- Видимые строки — по-английски; комментарии, имена тестов, `assert`-сообщения — по-русски (CLAUDE.md «Язык»).
- Исходник страницы настроек — `settings.html` в корне; `frontend/` — копия от `scripts/prepare-frontend.js`, руками не править.
- `none` — «выключено» по формуле `layout_hotkeys::is_off` / `isOff` в `settings-form.js`; пустая строка — «встроенная».
- Встроенные клавиши глобальных полей живут только в Rust; во фронтенде второго списка нет. Умолчание `annotateKey` — одно, `'Alt+Q'`, в `action-hotkey.js`.
- Тесты фронтенда — только `npm test`; Rust — `cd src-tauri && cargo test`.
- Ветка `feat/hotkey-capture`; выкатка после пуша на обе машины (`BRANCH=feat/hotkey-capture ./data/scripts/deploy-win.sh` и `deploy-mac.sh`, параллельно, в фоне).

## Review Focus

1. Окно настроек закрыли посреди записи → глобальные хоткеи вернулись (resume на `Destroyed` окна `settings`).
2. Поллер прислал новый список проектов во время записи → проектные хоткеи не повешены до `resume_hotkeys`.
3. Одна комбинация разными словами (`Win`/`Super`/`Cmd`, `Ctrl`/`Control`, другой порядок, регистр) → считается повтором.
4. Нажата комбинация, равная текущему значению самого поля (или его встроенной при пустом поле) → без подтверждения, просто остаётся.
5. Повтор с пустым полем (встроенная) → ловится; с полем `none` → не ловится.

---

### Task 1: `none` у основного хоткея, projects и history (Rust)

**Files:**
- Modify: `src-tauri/src/main.rs` — `picker_hotkey` (~2928), `projects_hotkey` (~2951), `history_hotkey` (~3002), `register_picker_hotkey`/`register_projects_hotkey`/`register_history_hotkey` (~1850–1975), `HotkeyOutcome` (~2110), `update_show_item` (~2075), `show_item_label`/`projects_item_label`/`history_item_label` (~3562–3600), `setup` (~3727), тесты (~4455–4770)
- Modify: `src-tauri/src/project_hotkeys.rs:765`

**Interfaces:**
- Produces: `picker_hotkey(&Value) -> Option<(Shortcut, String)>`, `projects_hotkey(...)` и `history_hotkey(...)` — то же; `None` ⇔ строка `is_off`. Пустая/кривая строка — встроенная, как сейчас. `register_{picker,projects,history}_hotkey -> (Option<bool>, String)` — как у answers. `*_item_label(Option<bool>)` — отказ только на `Some(false)` (как `tile_item_label`). Поля `HotkeyOutcome.{picker,projects,history}_registered: Option<bool>`.

- [ ] **Step 0:** `git checkout -b feat/hotkey-capture`; закоммитить spec и этот план.
- [ ] **Step 1: падающие тесты** в `main.rs`:
  - `picker_hotkey_none_turns_it_off` — `picker_hotkey(&json!({"hotkey":"none"}))`, `" NONE "` → `None`; `json!({})` → `Some` с `DEFAULT_HOTKEY_ACCELERATOR`.
  - `projects_and_history_hotkeys_none_turn_off` — то же для `projectsHotkey`, `historyHotkey`; пустая строка → встроенная.
  - Существующие тесты на `(sc, accel) = picker_hotkey(...)` переписать через `.unwrap()`/`expect`.
- [ ] **Step 2:** `cd src-tauri && cargo test hotkey` — FAIL (не компилируется/не тот тип).
- [ ] **Step 3:** реализовать. Основному хоткею пустая строка теперь тоже «встроенная» (фильтр `!s.trim().is_empty()`, как у соседей). `project_hotkeys::apply_once`: `reserved` — `Option<Shortcut>`, в `plan(&wanted, reserved.as_ref())`. Пункты трея при `None` — рабочая подпись без акселератора (пустая строка в `update_menu_item`).
- [ ] **Step 4:** `cd src-tauri && cargo test` — PASS.
- [ ] **Step 5:** коммит `feat(hotkeys): none выключает основной хоткей, projects и history`.

### Task 2: пауза хоткеев и встроенные клавиши (Rust)

**Files:**
- Modify: `src-tauri/src/main.rs` — блок регистрации в `apply_config` (~2187–2219), `open_settings` (~2292), `generate_handler!` (~3627)
- Modify: `src-tauri/src/project_hotkeys.rs` — `apply` (~740)

**Interfaces:**
- Consumes: функции Task 1.
- Produces:
  - `fn register_hotkeys(app: &AppHandle, config: &Value) -> HotkeyOutcome` — `unregister_all()`, все шесть регистраций, `project_hotkeys::reapply`, правка пунктов трея. `apply_config` зовёт её вместо своего блока.
  - `#[tauri::command] fn suspend_hotkeys(app)` — ставит `project_hotkeys::SUSPENDED` (`AtomicBool`, `pub static`) в `true`, `unregister_all()`.
  - `#[tauri::command] fn resume_hotkeys(app)` — если `SUSPENDED` был `true`: сбросить и `register_hotkeys(app, &load_config().unwrap_or(Null))`. Повтор — без действия.
  - `#[tauri::command] fn hotkey_defaults() -> Value` — `{"hotkey","projectsHotkey","tileHotkey","groupTileHotkey","historyHotkey","answersHotkey"}` → встроенный акселератор текущей ОС строкой или `null`.
  - Окно `settings`: на `WindowEvent::Destroyed` — `resume_hotkeys`.

- [ ] **Step 1: падающие тесты:**
  - `hotkey_defaults_match_what_is_registered` — для каждого ключа значение `hotkey_defaults()` равно акселератору соответствующей функции на пустом конфиге (`picker_hotkey(&json!({})).map(|h| h.1)`, `layout_hotkeys(&json!({})).tile`, `answers_hotkey(&json!({}))` …), `None` ⇔ `null`.
  - В `project_hotkeys.rs`: `suspended_apply_keeps_wanted_without_plugin` — чистая функция решения `fn apply_allowed(suspended: bool) -> bool` или эквивалент, которым `apply` выходит, записав `wanted` в `RegisteredState` (чтобы `reapply` после resume его повесил).
- [ ] **Step 2:** `cd src-tauri && cargo test` — FAIL.
- [ ] **Step 3:** реализовать. Команды синхронные, как `save_config` (тот же поток и те же вызовы плагина). Обработчик окна вешать на построенное окно в `open_settings`.
- [ ] **Step 4:** `cd src-tauri && cargo test` — PASS.
- [ ] **Step 5:** коммит `feat(hotkeys): пауза глобальных клавиш на записи, hotkey_defaults`.

### Task 3: поиск повтора по действующим комбинациям (JS)

**Files:**
- Modify: `frontend-src/action-hotkey.js` (экспорт ~372), `frontend-src/config-shape.js:48,475`, `frontend-src/settings-form.js` (поля ~296–330, `validate` ~652, экспорт ~765), `sessions.html` (места `annotateKey`)
- Test: `test/action-hotkey.test.js`, `test/settings-form.test.js`, `test/config-shape.test.js`

**Interfaces:**
- Produces:
  - `ActionHotkey.comboKey(str: string) -> string | null` — нормальная форма для сравнения: модификаторы через `modifierFlag` (≥1 обязателен), клавиша — последняя часть, любая (`F10`, `Q`), в верхнем регистре. Пример: `comboKey('Shift+Win+f10') === comboKey('Super+Shift+F10')`. Мусор/без модификаторов → `null`.
  - `ActionHotkey.DEFAULT_ANNOTATE_KEY = 'Alt+Q'`; `config-shape.js` берёт умолчание отсюда.
  - `SettingsForm.HOTKEY_FIELDS: string[]` — id всех полей `type: 'hotkey'` (с `annotateKey`).
  - `SettingsForm.effectiveHotkey(id, fields, defaults) -> string | null` — `isOff` → `null`; пусто → `defaults[id] ?? null`; иначе значение.
  - `SettingsForm.findHotkeyConflict(id, combo, fields, defaults) -> string | null` — id другого поля из `HOTKEY_FIELDS` с тем же `comboKey` действующей комбинации, иначе `null`.
  - `validate(fields, defaults = {})` — проверка «is set for two hotkeys» идёт по `effectiveHotkey` и `comboKey` (сравнение строк убрать).
  - Поля хоткеев: `allowOff` убрать; `hint` — описание без «Leave empty…» и без перечня встроенных клавиш («Default:» дописывает страница). Тексты — на усмотрение исполнителя, по-английски.

- [ ] **Step 1: падающие тесты:**
  - `comboKey не различает написание модификаторов и порядок` — `Win/Super/Cmd/Meta`, `Ctrl/Control`, `Alt/Option`, регистр клавиши; `comboKey('Q')`, `comboKey('')`, `comboKey('Foo+Q')` → `null`.
  - `effectiveHotkey: пусто — встроенная, none — нет клавиши`.
  - `findHotkeyConflict ловит пустое поле со встроенной` — `fields={projectsHotkey:'', answersHotkey:''}`, `defaults={projectsHotkey:'Super+Shift+F10', answersHotkey:'Alt+Super+F10'}`: `findHotkeyConflict('answersHotkey','Shift+Win+F10',…) === 'projectsHotkey'`.
  - `findHotkeyConflict не видит поле none и само поле` — `projectsHotkey:'none'` → `null`; `findHotkeyConflict('projectsHotkey', <его же встроенная>, …) === null`.
  - `validate видит повтор встроенной` — при тех же `defaults` и `answersHotkey:'Super+Shift+F10'` в проблемах есть `is set for two hotkeys`.
  - В `settings-form.test.js:233` тест про `allowOff` заменить: ни у одного поля `allowOff` нет.
  - `annotateKey none — клавиши комментария нет` (`test/config-shape.test.js`): `normalizeConfig({annotateKey:'none'}).annotateKey === ''`; кривая строка по-прежнему → `'Alt+Q'`. Сейчас `config-shape.js:475` отдал бы на `none` умолчание. В `sessions.html` (~3716, ~3856, ~4849) пустая клавиша не матчится и не попадает в подсказки.
- [ ] **Step 2:** `npm test` — FAIL.
- [ ] **Step 3:** реализовать.
- [ ] **Step 4:** `npm test` — PASS.
- [ ] **Step 5:** коммит `feat(settings): повтор хоткея по действующей комбинации`.

### Task 4: поле хоткея, подтверждение, пауза на странице

**Files:**
- Modify: `settings.html` — `fieldHtml` ветка `hotkey` (~384), `setHotkey` (~898), `wireHotkeyCapture` (~925), обработчики кнопок в `renderPage` (~1021–1035), загрузка (~1427), сохранение (~1358)
- Modify: `docs/rules/hotkeys-and-tray.md`, `CLAUDE.md` (счёт в указателе)
- Test: `test/settings-page.test.js` (~713–731)

**Interfaces:**
- Consumes: `hotkey_defaults`, `suspend_hotkeys`, `resume_hotkeys` (Task 2); `effectiveHotkey`, `findHotkeyConflict`, `HOTKEY_FIELDS`, `validate(fields, defaults)`, `DEFAULT_ANNOTATE_KEY` (Task 3).
- Page state: `hotkeyDefaults = { ...(await invoke('hotkey_defaults')), annotateKey: ActionHotkey.DEFAULT_ANNOTATE_KEY }`, загружается до первого `renderPage`. Все вызовы `validate` получают его вторым аргументом.

Поведение:
- Кнопка показывает `effectiveHotkey(...)`, `null` → `None`. Слова `Built-in` и `Off` нет.
- Кнопки: `Clear` (`data-hotkey-clear`) → `setHotkey(id, 'none')`; `Reset` (`data-hotkey-reset`) → `setHotkey(id, '')`. У всех полей.
- Подсказка: `hint` + ` Default: ${hotkeyDefaults[id] ?? 'none'}`.
- Запись: клик, включающий запись → `invoke('suspend_hotkeys')`; `stop()` → `invoke('resume_hotkeys')`.
- На `keyup` с готовой комбинацией: `other = findHotkeyConflict(...)`. Нет → `setHotkey` как сейчас. Есть → под полем строка `<combo> is used by <label другого поля>.` и кнопки `Replace` / `Cancel`; Replace → `setHotkey(other, 'none')` и `setHotkey(id, combo)`; Cancel → строка исчезает, ничего не пишется.

- [ ] **Step 1: падающие тесты** (тем же способом `sourceOf`/`vm`, что существующий тест на `fieldHtml`; в контекст добавить `hotkeyDefaults` и `window.SettingsForm`/`ActionHotkey` по необходимости):
  - `поле хоткея показывает действующую клавишу` — пустое значение с `hotkeyDefaults.groupTileHotkey='Control+Super+F10'` → в разметке `>Control+Super+F10<`, нет `Built-in`; `'none'` → `>None<`.
  - `у всех полей хоткея есть Clear и Reset, Off нет` — для каждого `HOTKEY_FIELDS`: есть `data-hotkey-clear`, `data-hotkey-reset`, нет `data-hotkey-off`.
  - `подсказка кончается Default` — `Default: Control+Super+F10`; при `null` — `Default: none`.
  - `Clear пишет none, Reset — пустую строку` — проверка по исходнику обработчиков (`sourceOf` на блок кнопок в `renderPage`).
  - `запись снимает и возвращает хоткеи` — исходник `wireHotkeyCapture` содержит `suspend_hotkeys` и `resume_hotkeys`, последний — внутри `stop`.
  - Старый тест «выключенная клавиша показана словом Off» удалить.
- [ ] **Step 2:** `npm test` — FAIL.
- [ ] **Step 3:** реализовать; стиль строки подтверждения — токенами из `theme.css`, без сырых цветов (`test/theme.test.js`).
- [ ] **Step 4:** правило в `docs/rules/hotkeys-and-tray.md`: почему пауза — снятие регистрации, а не флаг (`RegisterHotKey` забирает нажатие у окна); `none` у всех полей; встроенные — из `hotkey_defaults`. Счёт правил в указателе `CLAUDE.md` +1.
- [ ] **Step 5:** `npm test` и `cd src-tauri && cargo test` — PASS.
- [ ] **Step 6:** коммит `feat(settings): Clear/Reset, Default в подсказке, подтверждение занятой клавиши`.

### Task 5: выкатка и живая проверка

- [ ] **Step 1:** `git push -u origin feat/hotkey-capture`.
- [ ] **Step 2:** параллельно в фоне `BRANCH=feat/hotkey-capture ./data/scripts/deploy-win.sh` и `BRANCH=feat/hotkey-capture ./data/scripts/deploy-mac.sh`; после — сверить процесс (`tasklist` на nb), скрипт врёт «готово».
- [ ] **Step 3:** попросить Стаса на nb: в Settings → Hotkeys нажать answers, набрать `Shift+Win+F10` — пикер не открывается, появляется `is used by Show the picker on projects`; Replace; затем projects → `Alt+Win+F10`. Обе клавиши работают после записи.
