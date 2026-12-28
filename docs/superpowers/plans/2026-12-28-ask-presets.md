# Пресеты в окне ask Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** пресеты в окне ask, которые одним кликом или клавишей ставят кнопки, промпт, модель и effort; скрытый старт становится настройкой.

**Architecture:** разбор и чистая логика пресетов - в `picker-ask.js` рядом с модификаторами, окно в `sessions.html` хранит имя выбранного. Effort идёт тем же путём, что модель: `new_session` → `/claude-wt/session-open` → `claude --effort`. Настройки получают свою вкладку и новый тип поля `presets`.

**Tech Stack:** JS без зависимостей (`node --test`), Rust (Tauri 2), windows11-manager - Node ESM, vitest.

**Spec:** `docs/superpowers/specs/2026-12-28-ask-presets-design.md`

## Global Constraints

- Два репозитория: windows11-manager, ветка `feat/session-effort` (задача 1); ccfzf-picker, ветка `feat/ask-presets`, worktree `~/projects/js/ccfzf-picker-ask-presets` (задачи 2-6).
- Встроенные пресеты - дословно таблица спеки, в её порядке.
- Effort: ровно `low`, `medium`, `high`, `xhigh`, `max`. Пусто - ключа в теле запроса нет.
- `ask.background` по умолчанию `true`, выключает только явное `false`.
- Интерфейс по-английски, комментарии и `docs/rules/` по-русски. Имён машин в репо нет.
- В worktree нет `node_modules` и `data/`: тестам нужен модуль - ссылка на `node_modules` основной копии.
- Rust собирать только скриптом скилла `rust-popstas-pc`: `bash ~/.claude/skills/rust-popstas-pc/scripts/rust-pc.sh test`.
- Меняется видимое - в той же PR `README.md`, `README_ru.md`, `docs/interface.md`, `docs/settings.md`.

## Review Focus

- `new-task` в репозитории без create-task: пресета нет ни кнопкой, ни клавишей, задача на Sonnet не уходит (задачи 2, 4).
- В тексте задачи есть `$&` или `<text>`: в промпт router попадает дословно (задача 2).
- Двойной клик по пресету при пустом поле или во время отправки: новой сессии нет, вторая не открывается (задача 4).
- Проект сменили, а выбранного пресета там нет: выбран default, модель прежнего не остаётся (задача 4).
- Кривая запись в `ask.presets` руками: выпадает она одна, причина в Log, остальные работают (задача 2).

---

### Task 1: Effort в windows11-manager

**Files:** Modify `src/claude-wt/project-helpers.js` (`modelLaunch`, `promptLaunch`, экспорт), `src/claude-wt/project.js` (`openClaudeProject`), `src/commands/claude-commands.js` (ветка `terminal-prompt`), `src/claude-wt/AGENTS.md` (раздел «Модель новой сессии»). Test: `model-launch.test.js`, `prompt-launch.test.js` в `src/claude-wt/`, `src/commands/claude-commands.test.js`.

**Interfaces - Produces:**
- `effortFromRequest(raw): { effort: string } | { error: string }`
- `modelLaunch(cfg, model, effort = '')`, `promptLaunch(cfg, model = '', effort = '')`: флаги в порядке `--model X --effort Y`, пустой не пишется.
- `openClaudeProject({ …, effort = '' })`; тело `terminal-prompt` принимает `effort`.

- [ ] **Step 1: Тесты**

```js
expect(effortFromRequest(undefined)).toEqual({ effort: '' });
expect(effortFromRequest('')).toEqual({ effort: '' });
for (const ok of ['low', 'medium', 'high', 'xhigh', 'max']) expect(effortFromRequest(ok)).toEqual({ effort: ok });
for (const bad of ['LOW', 'low; rm', '--resume', 3, {}]) expect(effortFromRequest(bad).error).toMatch(/effort/);

// LIVE - живой launchNew, как в соседних тестах
expect(promptLaunch({ launchNew: LIVE }, 'sonnet', 'medium').args[4]).toContain(`--session-id "$3" --model sonnet --effort medium -- "$(printf`);
expect(promptLaunch({ launchNew: LIVE }, '', 'low').args[4]).toContain(`--session-id "$3" --effort low -- "$(printf`);
expect(promptLaunch({ launchNew: LIVE, launchPrompt: own }, '', 'low')).toBeNull();
```

  В `claude-commands.test.js`, по образцу теста `terminal-prompt с model…`: `effort: 'low'` доходит до `openClaudeProject`; `effort: 'low; rm'` - 400, окно не открыто; тело без `effort` вызывает `openClaudeProject` с прежними полями.
- [ ] **Step 2:** `npx vitest run src/claude-wt/model-launch.test.js src/claude-wt/prompt-launch.test.js src/commands/claude-commands.test.js` - новые падают.
- [ ] **Step 3: Код.** `effort` попадает в командную строку шелла без авторизации http, поэтому список значений закрытый. Текст отказа `openClaudeProject` называет и модель, и effort.
- [ ] **Step 4:** `npm test` - всё проходит.
- [ ] **Step 5:** Поле `effort` в `AGENTS.md`; коммит `feat(claude-wt): effort новой сессии с промптом`.

### Task 2: Логика пресетов и конфиг

**Files:** Modify `frontend-src/picker-ask.js`, `frontend-src/config-shape.js` (`DEFAULTS.ask`, `normalizeAsk`), `config.example.yml`. Test: `test/picker-ask.test.js`, тест разбора конфига рядом с проверками `ask.strongModel`.

**Interfaces - Produces** (всё в `PickerAsk`):
- `EFFORTS: string[]`, `DEFAULT_PRESETS: Preset[]`, где `Preset = { name, key, toggles: string[] | 'default', prompt, model, effort, projects: string[] | null }`; строки без значения - `''`.
- `normalizePresets(raw, validModel: string => boolean): { presets: Preset[], problems: string[] }`
- `visiblePresets(presets, cwd): Preset[]` - правило `projects` то же, что у `visibleModifiers`.
- `presetOn(modifiers, preset): Record<string, boolean>`
- `presetByCode(presets, code): Preset | null`
- `buildPrompt(text, modifiers, on, { prompt = '', background = false } = {})`
- `CONFIG.ask = { modifiers, presets, background, strongModel, problems }`
- Удаляются `preset` и `PRESETS`; из `DEFAULT_MODIFIERS` - `background` (клавиша `Alt+5` свободна, `answer` остаётся на `Alt+6`). `isBackground` и поле `background` у своих модификаторов остаются.
- `normalizeDrafts`, `setDraft`, `normalizePending`, `takePending` проносят `preset`, если это непустая строка; без него ключа нет.

- [ ] **Step 1: Тесты**

```js
const all = A.visibleModifiers(DEFAULTS, '/p/home');
const by = name => A.DEFAULT_PRESETS.find(p => p.name === name);
assert.deepStrictEqual(A.DEFAULT_PRESETS.map(p => [p.name, p.key]),
  [['quick', 'Ctrl+O'], ['router', 'Ctrl+R'], ['new-task', 'Ctrl+N'], ['full', 'Ctrl+F'], ['default', 'Ctrl+D']]);
assert.deepStrictEqual(A.presetOn(all, by('quick')), on('autoclose', 'answer'));
assert.deepStrictEqual(A.presetOn(all, by('full')), on('create-task', 'brainstorming', 'autopilot', 'autoclose'));
assert.deepStrictEqual(A.presetOn(all, by('default')), A.defaultsOn(all));
assert.ok(!A.visiblePresets(A.DEFAULT_PRESETS, '/p/js/ccfzf-picker').some(p => p.name === 'new-task'));

const opts = { prompt: '/router-sessions <text>' };
assert.strictEqual(A.buildPrompt(' кто держит стенд ', all, on('answer'), opts), '/router-sessions кто держит стенд');
assert.strictEqual(A.buildPrompt('a $& <text>', all, on(), opts), '/router-sessions a $& <text>');

const bg = { background: true };
assert.strictEqual(A.buildPrompt('t', all, on('autopilot', 'autoclose'), bg), 't\n\n/head-session autopilot autoclose background');
assert.strictEqual(A.buildPrompt('t', all, on('autoclose'), bg), 't\n\n/session-close autoclose');
assert.strictEqual(A.buildPrompt('t', all, on(), bg), 't');
```

  `normalizePresets`: `null` и отсутствие - встроенные без problems; не список - встроенные и одна problem; `[]` - пусто. Запись выбрасывается с причиной, соседи остаются: нет имени; повтор имени; клавиша не `Ctrl+<буква>` либо `Ctrl+A/C/V/X/Y/Z`; повтор клавиши; `toggles` не список и не `default`; промпт без `<text>`; негодная модель; effort не из `EFFORTS`. Клавиша необязательна.
  Конфиг: `normalizeConfig({}).ask.background === true`, `{ask: {background: false}}` → `false`, `{ask: {background: 'no'}}` → `true`; problems пресетов попадают в `CONFIG.ask.problems`.
- [ ] **Step 2:** `node --test test/picker-ask.test.js` - новые падают.
- [ ] **Step 3: Код.** `<text>` заменять функцией, а не строкой. `background: true` в `buildPrompt` - это невидимый модификатор `{ text: '/head-session background', alone: '' }` в конце списка включённых: склейка и правило `alone` уже дают нужное. Старые тесты пресетов и умолчаний с `background` переписать под спеку.
- [ ] **Step 4:** `node --test test/picker-ask.test.js` и тест конфига проходят. `ask-page.test.js` до задачи 4 падает - это ожидаемо.
- [ ] **Step 5:** `ask.background` и `ask.presets` в `config.example.yml`; коммит `feat(ask): пресеты с промптом, моделью и effort`.

### Task 3: Effort в Rust и веб-сервере

**Files:** Modify `src-tauri/src/main.rs` (`new_session`, рядом с `session_model`), `src-tauri/src/manager_http.rs` (`open_prompt`), `src-tauri/src/requests.rs` (`open_prompt_payload`), `web/commands.js` (`new_session`). Test: в тех же `.rs`, `test/web-server.test.js`.

**Interfaces - Produces:** команда `new_session` принимает `effort: Option<String>`; `fn session_effort(effort: Option<String>) -> Result<String, String>`; `open_prompt_payload(cwd, name, prompt, model, effort, place, background)`.

- [ ] **Step 1: Тесты.** `session_effort(None)` → `Ok("")`, `Some("low")` → `Ok("low")`, `Some("low; rm")` → ошибка со словом `effort`. Тело с `effort` `"low"` содержит `"effort":"low"`, с `""` ключа нет. Веб: `new_session` с `model: 'opus', effort: 'low'` кладёт оба в тело, без них ключей нет.
- [ ] **Step 2: Код.** Веб-сервер сейчас теряет и `model`: передавать непустые строки, проверяет их менеджер.
- [ ] **Step 3:** `rust-pc.sh test` и `node --test test/web-server.test.js` проходят.
- [ ] **Step 4:** Коммит `feat(ask): effort новой сессии до менеджера`.

### Task 4: Окно ask

**Files:** Modify `sessions.html` (разметка и стили `#ask`, `openAsk`, `returnLostTask`, `flushAskDraft`, `submitAsk`, `askKeydown`, `paintAsk`, `fitAsk`), `web/phone.css`, `frontend-src/key-reference.js` (`askKeys`). Test: `test/ask-page.test.js`, `test/key-reference.test.js`.

**Interfaces:**
- Consumes: всё из задачи 2; `new_session({ …, model?, effort?, background })` из задачи 3.
- Produces: `askKeys(model, modifiers, strongModel, presets)`; состояние `askPreset: string`; кнопки `[data-preset]` внутри `#ask-presets`.

Разметка: нынешние дети `#ask` уходят в `<div id="ask-main">` (колонка, `#ask-bar` прижат вниз), рядом `<div id="ask-presets">`. До 640 px и на `body.phone` `#ask-presets` стоит строкой с переносом под `#ask-main`; кнопка на телефоне не ниже 44 px. Вид колонки - макет B: `.superpowers/brainstorm/1784713-1798477238/content/ask-presets-v2.html` в основной копии пикера.

- [ ] **Step 1: Тесты** в `ask-page.test.js`:
  - `Ctrl+R` в русской раскладке, текст `кто`, Enter → один `new_session` с `prompt: '/router-sessions кто'`, `model: 'opus'`, `effort: 'low'`, `openAnswer: true`, `background: true`;
  - при пресете `new-task` `Ctrl+Enter` шлёт модель `altModel()` и `effort: 'medium'`;
  - quick и default ключей `model` и `effort` не шлют;
  - клик по `[data-preset]` (`detail: 1`) только выбирает; второй клик (`detail: 2`) отправляет один раз; при пустом поле и при `askSending` - ни одного нового `new_session`;
  - кнопка, нажатая после пресета, меняет только `askOn`;
  - черновик с `preset: 'router'` при открытии возвращает пресет и кнопки; после успешного запуска выбран `default`;
  - переход из `/p/home` с `new-task` в `/p/js/ccfzf-picker`: выбран `default`, `model` не уходит; `Ctrl+N` там ничего не меняет;
  - `ask.background: false` → `background: false` и нет слова `background` в промпте;
  - `Ctrl+B` ничего не меняет, но `preventDefault` вызван;
  - высота, ушедшая в `set_ask_height`, не меньше высоты `#ask-presets`.
  - `askKeys` называет пресеты их клавишами (`Ctrl+R` - `Preset router`) и строку `Double click` - `Start with the preset`; строк прежних пресетов нет.
- [ ] **Step 2:** `node --test test/ask-page.test.js test/key-reference.test.js` - новые падают.
- [ ] **Step 3: Код.** Двойной клик ловить в `click` по `e.detail >= 2` и совпадению имени с `askPreset`: перерисовка меняет узел между кликами. `mousedown` на колонке гасить, как у `askBar`. Кнопки при открытии: `presetOn` выбранного пресета, поверх - `on` черновика. Пресет без видимой записи - `default`, нет и его - `''` и `defaultsOn`. `background` в запрос: `CONFIG.ask.background || isBackground(...)`.
- [ ] **Step 4:** `npm test` - всё проходит.
- [ ] **Step 5:** Коммит `feat(ask): колонка пресетов, двойной клик отправляет`.

### Task 5: Вкладка настроек и доки

**Files:** Modify `frontend-src/settings-form.js` (`PAGES`, `toField`, `fromField`, `validate`), `settings.html` (`fieldHtml`, ввод таблицы), `README.md`, `README_ru.md`, `docs/interface.md` (Task window), `docs/settings.md` (Task window), `docs/rules/hotkeys-and-tray.md`. Test: `test/settings-form.test.js`, `test/settings-page.test.js`.

**Interfaces - Consumes:** `DEFAULT_PRESETS`, `normalizePresets`, `EFFORTS`.

Страница `{ id: 'ask', title: 'Task window' }` после `answers`: `ask.background` (`bool`, `default: true`, подпись `Start sessions in the background`) и `ask.presets` (новый тип `presets`). Значение поля - массив записей или `null` (встроенные).

- [ ] **Step 1: Тесты**
  - нет ключа → поле `null`, `fieldsToPatch` пуст;
  - правка одной ячейки → `patch.ask.presets` - весь список в виде YAML-записей без пустых ключей, `ask.modifiers` и `ask.strongModel` в патч не попали;
  - `Reset to built-in` → `patch.ask.presets === null`;
  - `validate` с effort `lowest` или промптом без `<text>` возвращает строку с именем пресета, сохранения нет;
  - таблица рисует строку на пресет, экранирует значения, столбцы `Preset, Key, Toggles, Prompt, Model, Effort, Projects`; Toggles и Projects - через запятую, `default` - слово; Effort - список с `default` и `EFFORTS`.
- [ ] **Step 2:** `node --test test/settings-form.test.js test/settings-page.test.js` - новые падают.
- [ ] **Step 3: Код.** `validate` зовёт `normalizePresets` и отдаёт её problems, своих проверок не заводит. Поле ввода во время набора не перерисовывать: курсор уйдёт.
- [ ] **Step 4: Доки.** Таблица пресетов и двойной клик в `interface.md`; `ask.background` и `ask.presets` с примером в `settings.md`; из всех перечисленных файлов убрать кнопку `background`, `Alt+5` и `Ctrl+B` окна ask. Проверка: `grep -n "Alt+5\|Ctrl+B" README*.md docs/interface.md docs/settings.md` - остаётся только `Ctrl+B` списка.
- [ ] **Step 5:** `npm test` проходит; коммит `feat(settings): вкладка Task window с пресетами`.

### Task 6: create-task при autoclose

**Files:** Modify раздел `## create-task` в `.workspace/skill-overrides.md` вольтов `~/projects/text/obsidian/home` и `~/projects/text/obsidian/ExpertizeMe`.

- [ ] **Step 1:** Добавить строку: «Во входе есть `/session-close autoclose` - предложение разбора, формулировки и проекта (п. 2 и 3 раздела «Ответить») не печатай: открытый вопрос не даст сессии закрыться. Нашёлся дубль - спроси как обычно и не закрывайся.»
- [ ] **Step 2:** Коммит только этих файлов, в каждом вольте свой. Живая проверка - в задаче 7.

### Task 7: Деплой на Windows

- [ ] **Step 1: PR.** Пуш обеих веток, PR в каждом репо, ревью. Перед выкаткой - `git log --oneline HEAD..origin/master` в обоих, не пусто - влить и прогнать тесты.
- [ ] **Step 2: Стенд**, первым менеджер: `TARGET_HOST=<стенд> BRANCH=feat/session-effort ./data/scripts/deploy-pc.sh --no-build`, потом пикер: `TARGET_HOST=<стенд> BRANCH=feat/ask-presets ./data/scripts/deploy-win.sh`. Скрипты лежат вне git: запускать из основных копий репозиториев, в worktree их нет.
- [ ] **Step 3: Проверить на стенде:**
  - снимок окна ask: колонка, выбранный default, узкое окно; снимок вкладки `Task window`;
  - `Ctrl+R` с вопросом: в процессе сессии `--model opus --effort low`, Answer открылся сам;
  - `Ctrl+N` с тестовой задачей в home: процесс с `--model sonnet --effort medium`, задача появилась, сессия закрылась сама; тестовую задачу удалить;
  - двойной клик по quick: одна сессия, окна на экране нет;
  - default: дети head открываются скрытыми.
- [ ] **Step 4:** Снимки - в `~/tmp/claude/`, показать Стасу и ждать ока на вид: UI без его взгляда не мержить.
- [ ] **Step 5:** После ока мерж через `claude-wt deploy merge` для каждой цели, менеджер первым; master на рабочую машину, пикер и на мак, веб-версия - `deploy-web.sh`. Проверить там версии и живые процессы, отпустить захваты.
