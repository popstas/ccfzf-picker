# Task Status (ccfzf-picker) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Окно Answer показывает строку со статусом задачи под шапкой, определяет его по `t` или само, а вкладка настроек Task status правит список статусов и ключ.

**Architecture:** Чистая логика строки - новый модуль `frontend-src/task-status.js`; `sessions.html` только зовёт Rust и рисует. Rust - три тонкие команды поверх `claude-wt task ...` по ssh, как `clarify_question`.

**Tech Stack:** Tauri 2, Rust, фронтенд без зависимостей, `node --test`.

**Spec:** `Notes/claude-wt/Статус задачи из Answer - head.md`, раздел «Дизайн, версия 3»; контракт команд - `Статус задачи из Answer - план ccfzf.md`, задачи 1 и 4. Вид: `~/tmp/claude/answer-status-1-открыл.png` … `-6-нет-задачи.png` (вариант B) и `~/tmp/claude/answer-status-7-настройки.png`. Копию плана - в `docs/superpowers/plans/2026-12-26-task-status.md`.

**Начинать** после мержа открытых PR по Answer (#228, #230, #231) и PR ccfzf с Task 1-4.

## Global Constraints

- Всё, что видит человек, - по-английски; названия статусов - как в списке.
- `;` в удалённой команде не ставить; запуск - `exec $SHELL -ic 'claude-wt task ...'`.
- Текст ответа, название статуса и ключ едут только через stdin. Ключ не попадает в `config.yaml`, лог и ответ команды.
- Ключи `config.yaml`: `taskStatusShow` true, `taskStatusAuto` false, `taskStatusSkipQuestions` true, `taskStatusAutoWrite` false, `taskStatusMinConfidence` 0.6 (от 0 до 1).
- Цвета: `you` - `--warn`, `agent` и `done` - `--ok`, `nobody` - `--shell`, остальное - `--idle`. Обе темы.
- Доки в той же PR: `README.md`, `README_ru.md`, `docs/interface.md`, `docs/settings.md`, `docs/rules/answers-mode.md`, `config.example.yml`.

## Review Focus

- Ответ пришёл, когда человек уже перешёл по `Tab` на другую сессию или сообщение обновилось - к чужому сообщению не рисуется. Задача 3.
- На ssh-машине старый ccfzf без `task` - в строке `update ccfzf`, остальной Answer работает. Задача 1.
- Окно 900×640, длинные название и подробность - строка не переносится, кнопки видны. Задача 3.
- `t` при открытом поле ответа или комментария - буква, а не команда. Задача 2.
- Настройки открыты без связи с ssh-машиной - галочки работают, список и ключ показывают причину и не сохраняют пустой список поверх настоящего. Задача 4.

---

### Task 1: Rust-команды

**Files:** Modify `src-tauri/src/state_source.rs`, `src-tauri/src/main.rs` (команды и `generate_handler`); тесты там же.

**Produces** (для страницы, все `async`, в пуле, ответ - JSON команды как есть):
- `task_status(source: String, id: String, mode: String, write: bool, force: bool, min_confidence: f64, body: String)`; `mode` - `read`, `detect`, `set`, `undo`, иной - отказ; таймаут 20 с
- `task_statuses(source: String, action: String, body: String)`; `action` - `load`, `save`, `reset`
- `task_jev_key(source: String, action: String, key: String)`; `action` - `save`, `test`

`run_bounded` требует id сессии: вынести из неё часть без проверки id, а не копировать.

- [ ] **Step 1: тесты**: строка команды для каждого режима (`exec $SHELL -ic 'claude-wt task status --session-id <id> --detect --write --min-confidence 0.6'`); `min_confidence` вне 0..1 и NaN - отказ; незнакомый `mode` и чужой id - отказ до ssh; `Source::Local` - отказ; старый `claude-wt` → `why: "update ccfzf"` (как `clarify_outcome`).
- [ ] **Step 2-4:** `cargo test` падает, реализация, зелёный. **Step 5:** коммит `feat: команды статуса задачи для окна Answer`.

### Task 2: Модуль строки

**Files:** Create `frontend-src/task-status.js`; Modify `frontend-src/picker-answers.js` (клавиша `t`, подсказка `t status` в `KEYS_ACT`), `sessions.html` (подключение); Test `test/task-status.test.js`.

**Produces** (`window.TaskStatus`):
- `messageText(frame) -> string`: весь текст сообщения - `text` у `review`, у `choices` `message` и вопросы с вариантами; нет текста - `''`
- `canDetect(frame) -> boolean`: есть текст, не `readOnly`, кадр не из прошлых ответов
- `autoMode(frame, config) -> 'read'|'detect'|null`: `null` при выключенной `taskStatusShow`; `detect` при `taskStatusAuto`, `canDetect` и (кадр не `choices` и не `dialog` или `taskStatusSkipQuestions` выключена); иначе `read`
- `keyAction(view) -> 'save'|'detect'`: `save`, если показан определённый статус, он не ниже порога, не `done` и отличается от файла; иначе `detect` с `force` и `write`
- `render({reply, busy, error, config}) -> string` - html строки; всё из ответа экранируется
- `onKey` в `picker-answers.js` на `t` возвращает `{...same, status: true}` в `choices`, `review`, `none` с текстом; не в `dialog`, `readOnly` и при открытом поле

Состояния `render`: читаем (пустая строка той же высоты); есть статус; думает (`detecting…`); не записан (`<новый> <0.93>`, `in file: <прежний>`, кнопка `Save t`); записан (`was: <прежний>`, `undo`, `t`); ниже порога (`not sure, pick:` и три кнопки); `done` (`Close task`); задачи нет или их две (`no task is signed with this session` / `two tasks are signed with this session`, без кнопок записи); ошибка (`why`, кнопка `t`). Клик по названию статуса - список всех, кроме `done`.

- [ ] **Step 1: тесты**: по одному на каждое состояние и строку выше; `autoMode` - таблица из восьми сочетаний `taskStatusAuto` × `taskStatusSkipQuestions` × есть вопросы; `t` в раскладке ЙЦУКЕН (`KeyT`); `<img onerror>` в названии задачи экранирован.
- [ ] **Step 2-4:** `npm test` падает, реализация, зелёный. **Step 5:** коммит `feat(answers): строка статуса задачи`.

### Task 3: Окно Answer

**Files:** Modify `sessions.html` (стили `.ans-status`, вызовы в `loadAnswers`, `refreshAnswers`, клики), `frontend-src/picker-answers.js` (место строки после `.ans-head`); Test `test/answers-task-status.test.js` (функции страницы в `vm`, как `test/answers-clarify.test.js`).

**Поведение:** кадр открыт → через 300 мс `task_status` в режиме `autoMode`, `write` = `taskStatusAutoWrite`. Ответ прикладывается только к кадру с теми же `id` и `version`. Последний ответ на кадр помнится на странице: возврат по `Tab` рисует его сразу, без вызова. Ошибка автовызова на этом кадре не повторяется, `t` повторяет. `Close task` отправляет `/close-task` тем же путём, что ответ `r`, с `allowCommands: true` в этой одной отправке; настройку `answersAllowCommands` не трогает.

- [ ] **Step 1: тесты**: `ответ на прежний кадр отброшен`; `Tab туда и обратно - один вызов на кадр`; `быстрые Tab через пять сессий - вызов только для последней`; `автовызов: write по taskStatusAutoWrite, t - всегда write`; `taskStatusShow false - ни вызова, ни строки, ни t в подсказке`; `Close task шлёт /close-task один раз, повторный клик во время отправки ничего не шлёт`; `обновление строки не меняет scrollTop и не сносит набранный ответ`.
- [ ] **Step 2-4:** падает, реализация, `npm test` зелёный. **Step 5:** снимки 900×640 в тёмной и светлой теме для каждого состояния в `~/tmp/claude/task-status-*.png`; коммит `feat(answers): статус задачи при открытии и по t`.

### Task 4: Вкладка Task status

**Files:** Modify `frontend-src/config-shape.js`, `frontend-src/settings-form.js` (страница `taskStatus` после `answers`, пять полей; подписи - из таблицы спеки), `settings.html` (ключ и список), `config.example.yml`; Test `test/config-shape.test.js`, `test/settings-form.test.js`, `test/settings-page.test.js`.

**Поведение:** пять полей сохраняются как соседние. Поле ключа - `type=password`, подсказка `saved, ends with …<keyTail>`; уходит в `task_jev_key` по Enter или уходу с поля, после ответа очищается; кнопка Test показывает `ok, <ms> ms` или `why`. Над списком - поле `Your name in agent messages` (`owner`; подсказка: `Agents address you by this name; detection is noticeably worse without it.`). Список - раскрываемые строки по макету: название, чей ход (`You`, `Agent`, `Nobody`, `Unclear`), порядок стрелками, `Delete`, `When this status fits (sent to Jev)`, `What to write after the dash (for agents)`; у `done` нет `Delete` и выбора хода. `+ Add status`; `Reset to defaults` - с подтверждением. Список сохраняется кнопкой `Save statuses`, не автосохранением: половина названия не должна уехать агентам. `id` и `date` статуса возвращаются как пришли. Есть `orphans` - строка `<n> open tasks still use "<name>"`.

- [ ] **Step 1: тесты**: умолчания и мусор в пяти ключах; `taskStatusMinConfidence` 1.5 - ошибка проверки; ключ не попадает в `save_config`; отказ `load` - список скрыт, `Save statuses` нет; `save` сохраняет `id` и `date`; отказ `save` показывает `why`, набранное на месте; `Reset` без подтверждения не зовёт команду.
- [ ] **Step 2-4:** падает, реализация, `npm test` и `cargo test` зелёные. **Step 5:** снимки вкладки `~/tmp/claude/task-status-settings-*.png`, доки из Global Constraints, коммит `feat(settings): вкладка Task status`.
