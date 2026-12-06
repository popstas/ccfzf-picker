# Режим ответов в пикере — план

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Режим пикера, в котором видны вопросы сессии целиком и на них можно ответить клавишами, не поднимая окно сессии; вход по Alt+Win+F10, кнопкой в строке сессии и пунктом `^K`.

**Architecture:** Пикер только рисует кадр и шлёт выбор: кадр и печать делает windows11-manager своей машины по маршрутам `/claude-wt/session-answers` (парный план). Rust-команды ходят к менеджеру по `127.0.0.1` с портом из `windowHosts[].http` и разбирают ответ. Логика клавиш и вида — чистый модуль `frontend-src/picker-answers.js`, подключение — в `sessions.html`.

**Tech Stack:** Tauri 2 (Rust, `ureq`, `tauri_plugin_global_shortcut`), JS без сборщика, тесты `node --test` и `cargo test`.

**Spec:** нота «Режим ответов в пикере - дизайн» в Obsidian-вольте владельца (`Notes/claude-wt/`). Парный план менеджера (контракт маршрутов — там, раздел «Контракт»): `docs/superpowers/plans/2026-12-06-session-answers.md` в репозитории windows11-manager. Выполнять после его выкатки на nb.

## Global Constraints

- Только Windows (nb): на маке хоткей не регистрируется, кнопки и пункта `^K` нет.
- Хоткей по умолчанию `Alt+Super+F10`, ключ конфига `answersHotkey`; умолчание живёт только в Rust, в `config-shape.js` пустая строка (правило `docs/rules/hotkeys-and-tray.md`).
- Ключ `answersAfterSend`: `next` (умолчание) | `close` | `stay`, выбирается в окне настроек.
- Транспорт режима — только http к менеджеру своей машины, адрес `127.0.0.1:<порт из managerHttp>`; MQTT не годится (у публикации нет ответа). Нет http у своей машины → режим показывает «менеджер этой машины недоступен по http».
- Кнопка в строке и пункт `^K` — у сессии с `agent.asks` или с открытым диалогом AskUserQuestion: `agent.question` непустой и `agent.state` — `active` или `question`.
- Показ кадра не отмечает сессию просмотренной.
- Выкатка: ветка на nb (`deploy-win.sh`) и мак (`deploy-mac.sh`) параллельно → живая проверка на nb → мерж → обе машины на master.

## Review Focus

- Менеджер прежней версии (маршрута нет, 404): режим пишет «менеджер не знает режим ответов — обновите windows11-manager», а не пустой экран — тест в Task 1.
- Кадр устарел, пока человек выбирал буквы (409): пикер рисует пришедший новый кадр и сбрасывает набранные пары, ничего не шлёт повторно — тест в Task 3.
- Enter без выбранных пар: ничего не отправляется, подсказка «выберите ответ» — тест в Task 3.
- Отвеченная сессия ещё держит «?» (около 3 с): `next` и Tab идут по `waiting` из кадра менеджера, где её уже нет, а не по списку пикера — тест в Task 3.
- Хоткей при скрытом пикере и никого ждущего: режим открывается с «никто не ждёт», Esc возвращает обычный список — тест в Task 4.

---

### Task 1: Rust-команды `answers_frame` и `answers_press`

**Files:**
- Create: `src-tauri/src/manager_answers.rs`
- Modify: `src-tauri/src/main.rs` (`mod`, `invoke_handler`)
- Test: юнит-тесты в `manager_answers.rs`

**Interfaces:**
- Produces:
  - `#[tauri::command] fn answers_frame(http: String, id: Option<String>) -> Result<serde_json::Value, String>` — `GET http://127.0.0.1:<port>/claude-wt/session-answers[?id=]`.
  - `#[tauri::command] fn answers_press(http: String, body: serde_json::Value) -> Result<serde_json::Value, String>` — `POST .../press`; тела ответов 200 и 409 возвращаются как `Ok(value)` (у 409 в значении `error: "stale"` и `frame`).
  - `fn loopback_endpoint(http: &str) -> Option<(String, u16)>` — порт из `"host:port"`, хост всегда `127.0.0.1`.
- Таймаут 5 с, как `manager_http.rs`. 404 → `Err("менеджер не знает режим ответов — обновите windows11-manager")`; прочие отказы — текст с причиной из `{"error": ...}` (как `refusal` в `manager_http.rs`).

- [ ] **Step 1: Тесты:** `loopback_endpoint("192.168.18.24:9722") == Some(("127.0.0.1".into(), 9722))`; `loopback_endpoint("bad") == None`; `loopback_endpoint("") == None`; текст 404 — точная строка выше (через функцию разбора ошибки, без сети).
- [ ] **Step 2:** `cd src-tauri && cargo test manager_answers` — FAIL.
- [ ] **Step 3:** реализовать.
- [ ] **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(answers): команды кадра и ответа к менеджеру своей машины`.

### Task 2: Хоткей `answersHotkey`

**Files:**
- Modify: `src-tauri/src/main.rs` (рядом с `history_hotkey` `:2962`, `register_history_hotkey` `:1945`, `apply_config` `:2093-2156`, отчёт `save_config` `:1816-1826`, тесты `:~4377`)
- Modify: `frontend-src/config-shape.js` (`answersHotkey: ''`, нормализация как у `historyHotkey`)

**Interfaces:**
- Produces: `fn answers_hotkey(config) -> Option<(Shortcut, String)>` — на Windows `Alt+Super+F10` по умолчанию или ключ конфига; на остальных системах `None`. Нажатие — `toggle_window(app, Some("answers"))`; страница получает режим `answers` событием `picker-mode`.

- [ ] **Step 1: Тесты** по образцу `history_hotkey_shows_what_is_listened_to`: умолчание на Windows — `"Alt+Super+F10"`; свой ключ из конфига; кривой ключ → умолчание; `#[cfg(not(windows))]` → `None`. Сторож правила «умолчание только в Rust»: в `config-shape.js` `answersHotkey === ''`.
- [ ] **Step 2:** FAIL. **Step 3:** реализовать. **Step 4:** `cargo test` и `npm test` — PASS.
- [ ] **Step 5:** Commit `feat(answers): хоткей режима ответов Alt+Win+F10`.

### Task 3: Модуль `picker-answers.js` — клавиши и вид

**Files:**
- Create: `frontend-src/picker-answers.js` (глобал `window.PickerAnswers`, как соседние модули)
- Test: `test/picker-answers.test.js`

**Interfaces:**
- Consumes: кадр из «Контракта» плана менеджера.
- Produces:
  - `initialState(frame) -> { frame, picks: [], current: <n первого вопроса>|null, hint: '' }`
  - `onKey(state, key) -> { state, send?: {id, version, picks}, go?: 'next'|'prev'|'back' }`:
    - `choices`: буква из вариантов текущего вопроса → пара `{n, letter}` (заменяет прежнюю для этого `n`), `current` → следующий вопрос без ответа; цифра с таким `n` → `current = n`; Backspace снимает последнюю пару; Enter при парах → `send` (пары в порядке `n`), без пар → `hint: 'выберите ответ'`;
    - `dialog`: цифра из `dialog.options` → `send` с `[{option: n}]`;
    - Tab → `go: 'next'`, Shift+Tab → `go: 'prev'`, Esc → `go: 'back'`.
  - `onResult(state, reply, afterSend) -> { state, go?: 'next'|'close'|'stay' }`: `sent` → `go` по `afterSend` (`next` без других ждущих → `close`); `stale` → `initialState(reply.frame)` с `hint: 'вопросы изменились'`; `refused|unclear` → тот же кадр из ответа, `hint: reason`.
  - `neighbour(frame, currentId, dir: 1|-1) -> id|null` — по `frame.waiting`, по кругу, без `currentId`.
  - `render(state) -> string` (HTML): шапка «`?` имя · состояние · возраст» и «N из M ждут» (позиция в `waiting`), вопросы с вариантами целиком, рекомендованный помечен «(рекомендую)», у `textMissing` — «текст не разобран», строка ответа `ответ: 1a 2_`, подсказка клавиш; у `none` — причина.

- [ ] **Step 1: Тесты** (имена — утверждения):
  - `буква отвечает на текущий вопрос и переводит к следующему`
  - `повторная буква того же вопроса заменяет пару`
  - `цифра выбирает вопрос, Backspace снимает последнюю пару`
  - `Enter без пар — подсказка, без отправки`
  - `Enter шлёт пары по порядку n с версией кадра`
  - `в диалоге цифра шлёт пункт сразу`
  - `stale сбрасывает пары и рисует новый кадр`
  - `sent при next без других ждущих — close`
  - `neighbour идёт по waiting по кругу и пропускает текущую`
  - `render экранирует текст вопроса и показывает «текст не разобран»`
- [ ] **Step 2:** `node --test test/picker-answers.test.js` — FAIL.
- [ ] **Step 3:** реализовать. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(answers): клавиши и вид режима ответов`.

### Task 4: Режим в `sessions.html`

**Files:**
- Modify: `frontend-src/picker-mode.js` (`PREFIXES` + `{ mode: 'answers', text: '/a ', re: /^\s*\/(answers|a)(\s+|$)/i }`)
- Modify: `frontend-src/session-actions.js` (`availableActions`: пункт `Answer` по правилу из Global Constraints, только Windows)
- Modify: `sessions.html` (подключить модуль; панель режима вместо списка; кнопка в строке по правилам `docs/rules/list-rows.md`; обработка `picker-mode: answers`; клавиши режима перехватываются раньше поиска; статуслайн показывает `hint` и отказы)
- Test: `test/picker-mode.test.js`, `test/session-actions.test.js` (соседние)

**Interfaces:**
- Consumes: Task 1 (`invoke('answers_frame', {http, id})`, `invoke('answers_press', {http, body})`), Task 3, `managerHttpHere()` (`sessions.html:2681`), `CONFIG.answersAfterSend`.
- Produces: `openAnswers(id|null)` в `sessions.html` — показать режим на сессии или самой давней ждущей.

- [ ] **Step 1: Тесты:** `parseQuery('/a ')` → `mode: 'answers'`; `availableActions` даёт `Answer` у `agent.asks`, у `state:'active'` с непустым `question`, и не даёт у `state:'question'` с пустым `question` (диалог разрешения) и не на маке.
- [ ] **Step 2:** FAIL. **Step 3:** реализовать; `go: 'close'` прячет пикер тем же путём, что Esc на пустом поиске; `go: 'back'` — обычный список. **Step 4:** `npm test` — PASS.
- [ ] **Step 5:** Commit `feat(answers): режим ответов в пикере — вход хоткеем, кнопкой и ^K`.

### Task 5: Настройки и документация

**Files:**
- Modify: `frontend-src/config-shape.js` (`answersAfterSend: 'next'`, нормализация к одному из трёх)
- Modify: `settings.html` (выбор `answersAfterSend`, поле `answersHotkey` рядом с прочими хоткеями)
- Modify: `config.example.yml`, `docs/interface.md`, `docs/settings.md`, `README_ru.md`, `README.md`
- Create: `docs/rules/answers-mode.md` (кто строит кадр, почему loopback, правило кнопки, ждущие по `waiting` менеджера)
- Test: `test/config-shape.test.js`

- [ ] **Step 1: Тест:** `answersAfterSend: 'bogus'` → `'next'`; `'stay'` сохраняется.
- [ ] **Step 2:** FAIL. **Step 3:** реализовать. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(answers): настройки режима ответов и правила`.

### Task 6: Выкатка на nb и мак, живая проверка

**Files:** нет.

- [ ] **Step 1:** Менеджер на nb уже с маршрутами (парный план, Task 6): `Invoke-RestMethod http://127.0.0.1:9722/claude-wt/session-answers` из сессии 1 отвечает.
- [ ] **Step 2:** `git push -u origin <ветка>`; параллельно в фоне `BRANCH=<ветка> ./data/scripts/deploy-win.sh` и `BRANCH=<ветка> ./data/scripts/deploy-mac.sh` (захваты целей берут скрипты; отказ — к держателю).
- [ ] **Step 3:** На nb: сессия с вопросами `1.`/`a)` → Alt+Win+F10 открывает режим на ней, вопросы целиком; `1a`, Enter → в окне сессии ушло `1a`, окно не поднялось; при `next` пикер перешёл к следующей ждущей или закрылся. AskUserQuestion → цифра выбирает пункт. Снимок пикера — схемой из скилла claude-wt (сессия 1).
- [ ] **Step 4:** На маке: пикер стартует, хоткея и кнопки нет.
- [ ] **Step 5:** `claude-wt deploy check --target nb:ccfzf-picker --branch <ветка>` и то же для `mac:ccfzf-picker` (`headVerified`), мерж PR, обе машины на master (`git checkout master && git pull --ff-only`, выкатить master, если сдвинулся).
