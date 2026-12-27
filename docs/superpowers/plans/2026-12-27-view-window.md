# View Window Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** картинки и markdown открываются в своём окне пикера вместо PowerToys Peek.

**Architecture:** `Win::View` — четвёртый член `enum Win`, поэтому гашение, фокус, pin и подложка достаются ему даром.
Окно создаётся по требованию и уничтожается через 10 минут скрытым. Страница `view.html` просит байты файла одной
командой Rust. Вторая копия с `--view` отдаёт путь первой через именованный канал.

**Tech Stack:** Tauri 2, Rust, JS без сборщика, `node --test`. Новых крейтов нет; у `windows` добавляется feature `Win32_System_Pipes`.

**Spec:** `docs/superpowers/specs/2026-12-27-view-window-design.md`

## Global Constraints

- Всё, что видит человек, — по-английски; комментарии и доки разработчика — по-русски.
- Имён машин и домашних каталогов в репо нет (`test/no-private-data.test.js`); в примерах `x:\`.
- Срок скрытого окна — 10 минут. Умолчание размера — 70% × 85%. Предел файла — 64 МБ.
- Расширения без учёта регистра: `png jpg jpeg gif webp svg bmp`, `md markdown`.
- До правки прочитать `docs/rules/windows-and-focus.md`, `answers-mode.md`, `settings-and-ui-state.md`, `usage-log.md`.
- cargo — скиллом `rust-popstas-pc`.

## Review Focus

- Быстро кликнули два файла подряд: виден второй, даже если первый (сетевой диск) прочитался позже (Task 2).
- Повторное открытие: прошлый файл не мелькает (Task 2).
- Таймер прошлого скрытия не уничтожает окно, которое снова открыли или которое видно (Task 1).
- Файла нет или он пуст: текст в окне, а не пустое окно; md не в UTF-8 читается с заменой символов (Task 2).
- Путь с пробелами, кириллицей, `#` и `%` открывается и из Answer, и через `--view` (Task 2, Task 4).

---

### Task 1: окно View в Rust

**Files:** Modify `src-tauri/src/main.rs`, `src-tauri/tauri.conf.json`, `src-tauri/capabilities/default.json`, `src-tauri/src/local_path.rs`. Create `src-tauri/src/view.rs`.

**Interfaces — Produces:**
- `Win::View`, метка `view`, последний в `Win::ALL`; массивы `[_; 3]` становятся `[_; 4]`.
- `view.rs`: `enum Kind { Image, Markdown }`, `fn kind(path: &str) -> Option<Kind>`; `fn wants_view(kind: Kind, config: &Value) -> bool` (`view.images` / `view.markdown`; всё, кроме строки `"peek"`, — View); `fn expired(hidden_gen: u64, now_gen: u64, visible: bool) -> bool`.
- Команды: `view_current() -> Option<String>` (последний запрошенный путь), `view_file(path) -> tauri::ipc::Response` (сырые байты), `view_preload()`.
- Событие `view-open` окну `view`, тело — путь.
- `pub(crate) fn open_view(app, path: String)`; `PickerScale.view: (f64, f64)`.

- [ ] **Тесты.** `kind("x:\\a b.PNG") == Some(Image)`, `kind("/a/b.md") == Some(Markdown)`, `kind("x:\\a.md.exe") == None`, `kind("x:\\png") == None`. `wants_view`: пустой конфиг — true, `{"view":{"images":"peek"}}` — картинка false, md true. `expired(3,3,false)`; `!expired(3,4,false)`; `!expired(3,3,true)`. `picker_scale({}).view == (70.0, 85.0)`; `resize_step(.., Win::View, ..)` пишет только `pickerSize.view`. Дополнить `win_labels_round_trip` и `hidden_windows_give_memory_back` (окно View после `hide` тоже на Low).
- [ ] Прогнать, увидеть падение.
- [ ] **Реализация.**
  - Тело цикла создания окон из `setup` вынести в `fn build_window(app: &AppHandle, win: Win) -> tauri::Result<WebviewWindow>`; цикл пропускает `Win::View`. В `tauri.conf.json` окно `view`: `"url": "view.html"`, `create: false`, `visible: false`, без рамки, `alwaysOnTop`, title `claude view`. Только что созданному окну при нужде поставить `set_always_on_top(on_top(pin))`: `apply_on_top` его не застал.
  - `open_view`: запомнить путь, поднять поколение, создать окно, если его нет (не на главном потоке, как `open_settings`), `emit_to("view", "view-open", path)`, `show_window(View, focus = true)`. Страница свежего окна событие пропустит и возьмёт путь через `view_current`.
  - `hide_window` для View: поколение +1, поток спит 10 минут, на главном потоке `expired` → `window.destroy()`; `Focused`/`LastHidden` уничтоженного окна не мешают следующему. `view_preload` создаёт скрытое окно и заводит тот же отсчёт; у видимого ничего не делает.
  - `local_path::open` для `preview`: файл с `kind` и `wants_view` → `open_view`, иначе прежняя дорога. Проверки `check_path` и `metadata` остаются до развилки.
  - `view_file`: `check_path`, `kind` обязателен, `metadata().len() <= 64 МБ`, чтение через `blocking`. Отвечает только окну `view`.
  - `poller`, `apply_scrim`, `place_window`: View не должен запускать опрос списка (`poll_visible` считать без него) и берёт раму `pickerSize.view` с полом ширины, как у `answers`.
- [ ] Тесты зелёные, коммит `feat(view): окно View - создание по требованию, уничтожение через 10 минут`.

### Task 2: страница view.html

**Files:** Create `view.html`, `frontend-src/view-page.js`, `test/view-page.test.js`. Modify `scripts/prepare-frontend.js`, `frontend-src/picker-answers.js`, `frontend-src/ui-state.js`, `sessions.html`.

**Interfaces**
- Consumes: команды и событие Task 1, `markdown(text, pathOf, sessionOf, vault)`, `zoomOfEvent`, `normalizeZoom`, `theme.css`.
- Produces: `markdown(..., vault, imageOf)`: `imageOf(src, alt) -> html | null`; без него вывод прежний байт в байт. `ViewPage` (UMD, как соседи): `kindOf(path)`, `splitFrontmatter(text) -> {front, body}`, `resolveRelative(mdPath, src) -> string | null`, `zoomStep(percent, dir)`. В `ui.json` ключ `view: { zoom }`, `OWNED_UI.view = ['view']`, `ownedUi('picker', …)` его не шлёт.

- [ ] **Тесты.** `resolveRelative('x:\\d\\n.md', 'img/a b.png') === 'x:\\d\\img\\a b.png'`; `'../a.png'` → `x:\\a.png`; `'%D0%B0.png'` раскодируется; `null` для `http://h/a.png`, `//h/a.png`, `\\\\h\\a.png`, `data:…`, `a.exe`, выхода выше корня. `splitFrontmatter('---\na: 1\n---\nТекст')` → `{front: 'a: 1', body: 'Текст'}`; `---` не в первой строке — не frontmatter. `markdown('<img src=x onerror=1>')` не содержит `<img`. `markdown('![a](b.png)')` без `imageOf` — как до правки. Гонка: функция загрузки, чей `view_file` первого пути отвечает позже второго, оставляет на экране второй.
- [ ] Прогнать, увидеть падение.
- [ ] **Реализация.**
  - Загрузка: номер просьбы растёт на каждом `view-open`; ответ с чужим номером отбрасывается. Картинка — `Blob` с типом по расширению и `URL.createObjectURL`, прежний адрес отзывается. md — `TextDecoder('utf-8')`.
  - `picker-hidden` очищает страницу и масштаб картинки. Ошибка (`not found`, `too large`) и пустой файл (`Empty file`) — текстом в окне.
  - Сверху строка с именем файла; полный путь — в `title`. Она же `data-tauri-drag-region`.
  - Клавиши: Esc → `hide_picker`; Alt+стрелки → `resize_picker`; Ctrl+колесо (`passive: false`, `preventDefault`), `Ctrl =`/`-`/`0`. Стрелки, PgUp/PgDn, пробел листают md: контейнеру дать фокус.
  - Ссылки: `data-url` → `open_url`, `data-path` → `open_local_path` (`preview`, с Shift — `obsidian`). Относительный путь в `[x](y.md)` — через `resolveRelative` без требования картинки.
  - Тема — как у окна настроек. Стили md взять из `sessions.html` (`.md-*`, `pre`, таблицы), кнопка копирования кода работает.
  - `sessions.html`: `pointerover` на `.md-link[data-path]` с подходящим расширением → `view_preload`, не чаще раза на ссылку.
- [ ] Тесты зелёные, коммит `feat(view): страница просмотра картинок и markdown`.

### Task 3: настройки, журнал, доки

**Files:** Modify `frontend-src/settings-form.js`, `frontend-src/config-shape.js`, `config.example.yml`, `frontend-src/features.js`, `frontend-src/key-reference.js`, `README.md`, `README_ru.md`, `docs/interface.md`, `docs/settings.md`, `docs/rules/windows-and-focus.md`, `docs/rules/answers-mode.md`, их тесты.

- [ ] **Тесты.** Вкладка `view` (`View`, после `answers`) с полями `view.images`, `view.markdown` (`choice`: `view` — `View window`, `peek` — `PowerToys Peek`, default `view`), `pickerSize.view.width`, `pickerSize.view.height` (`SIZE_CHOICES`). Неизвестное значение нормализуется в `view`. Сохранение вкладки не теряет `pickerSize.answers`.
- [ ] Реализация; `features.js`: `view.open`, `view.zoom`. Форма перечитывает размер по `config-changed`, как у Answers.
- [ ] Доки: где сказано «PowerToys Peek» и «три окна» — поправить (`grep -rn 'Peek\|три окна\|Окон три' README* docs/*.md docs/rules`).
- [ ] `npm test` и `cargo test` зелёные, коммит `feat(view): вкладка View в настройках, доки`.

### Task 4: `--view <путь>` и терминал

**Files:** Create `src-tauri/src/view_pipe.rs`. Modify `src-tauri/src/main.rs`, `src-tauri/Cargo.toml`. Вне репо: `TerminalPeek.ahk` на ноутбуке — только после выкатки master, правит coord.

**Interfaces — Produces:** `view_pipe::arg(args: &[String]) -> Option<&str>`; `view_pipe::send(path) -> bool`; `view_pipe::serve(app)`.

- [ ] **Тесты.** `arg(["exe","--view","x:\\a b#%.md"]) == Some("x:\\a b#%.md")`; `arg(["exe"]) == None`; `arg(["exe","--view"]) == None`. На Windows: сервер на тестовом имени получает отправленную строку с кириллицей целиком; `send` без сервера — `false`. Страж `guard_stands_before_tauri`: разбор `--view` стоит в `main` раньше `already_running`.
- [ ] **Реализация.** Канал `\\.\pipe\ccfzf-picker-view-<номер сеанса Windows>`, сервер `PIPE_ACCESS_INBOUND | PIPE_REJECT_REMOTE_CLIENTS`, `FILE_FLAG_FIRST_PIPE_INSTANCE`, сообщение до 8 КБ UTF-8, дальше `local_path::open(path, "preview")` — все проверки там же. Клиент перед записью зовёт `AllowSetForegroundWindow(ASFW_ANY)`, иначе окно не выйдет вперёд; ждёт занятый канал до 500 мс. Код выхода 0 — отдано, 1 — нет. На маке `--view` — код 1.
- [ ] Тесты зелёные, коммит `feat(view): --view отдаёт путь работающему пикеру`.
- [ ] **После выкатки master** `TerminalPeek()`: для картинок и md `RunWait('"<exe пикера>" --view "<путь>"')`; код 0 — готово, `TerminalPeek_Zoom` не звать; иначе прежняя дорога. Exe — `%LOCALAPPDATA%\ccfzf-picker\ccfzf-picker.exe`; нет файла — прежняя дорога. В файле лежат чужие незакоммиченные правки: бэкап рядом, менять только эту функцию, не коммитить, перечитать скрипт в AutoHotkey.

### Task 5: выкатка и живая проверка

- [ ] Стенд: `TARGET_HOST=<стенд> BRANCH=feat/view-window ./data/scripts/deploy-win.sh`.
- [ ] Клик по png, svg, gif, md (таблица, код, картинка, frontmatter) в Answer; Esc — View закрыт, Answer в фокусе, черновик цел.
- [ ] Alt+стрелки и Ctrl+колесо, закрыть и открыть: размер и шрифт те же; перезапуск пикера — те же.
- [ ] Настройка `PowerToys Peek` — открывается Peek (нет на стенде — папка файла).
- [ ] Через 10 минут скрытым — процесса webview окна нет; следующее открытие работает.
- [ ] `--view` из `cmd`: окно впереди и в фокусе. Два файла подряд, файл с `#` и кириллицей, несуществующий файл.
- [ ] Замеры: тёплое, холодное, с наведением, Peek. Снимки окна — в `~/tmp/claude/view-window/`.
- [ ] Мак: сборка и тесты проходят, пикер работает как раньше.
