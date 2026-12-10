# Строка «N sessions waiting» и pin — план

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** панель-строка ждущих ответа сессий (клик/`Ctrl+R` → режим ответов) и трёхпозиционный pin окна (`Ctrl+G`, кнопка справа от wide).

**Architecture:** две независимые дорожки, две ветки. A — только фронтенд: чистые функции счёта и подписи, панель `waiting` в секциях, клавиша. B — фронтенд + Rust: позиция pin живёт в Rust (blur, scrim, сброс `once` в `hide_window`), страница рисует кнопку и помнит `always` в `ui.json`. Общая точка — таблица клавиш `frontend-src/action-hotkey.js` (по одной строке у каждой дорожки); вторая по мержу ребейзится.

**Tech Stack:** vanilla JS (UMD-модули, `node --test` через `npm test`), Tauri 2 / Rust (`cargo test`).

**Spec:** `docs/superpowers/specs/2026-12-11-waiting-line-and-pin-design.md` — читать целиком до первой задачи.

## Global Constraints

- Видимое человеку — по-английски; комментарии, названия тестов, `assert` — по-русски (CLAUDE.md, «Язык»).
- Цвета в стилях — только токены `frontend-src/theme.css`, сырые цвета запрещены сторожем `test/theme.test.js`.
- Правила подсистемы — открыть файл `docs/rules/<тема>.md` до правки; новое правило — туда же, счёт — в указателе CLAUDE.md.
- `frontend/` — вывод `scripts/prepare-frontend.js`, правится `frontend-src/` и `sessions.html`.
- Тесты: `npm test` и `cd src-tauri && cargo test`; `node --test test/` не работает.
- Строка ждущих и `Ctrl+R` — только Windows (`answersHere()`); pin — на обеих системах.

## Review Focus

1. Строка ждущих при спрятанной панели `waiting` (галка hidden в Panels) не рисуется и `Ctrl+R` всё равно входит в ответы — клавиша от видимости панели не зависит. Тест — A3.
2. Режим с префиксом (`/h`, `/p`, `/a`) — строки ждущих нет: это панель списка сессий, а не всех режимов. Тест — A3.
3. Конфиг с действием `hotkey: Ctrl+R` или `Ctrl+G` — отклоняется как занятый, а не молча съедается встроенной веткой. Тест — A1, B1.
4. `once` + закрытие хоткеем вызова (не Esc) — тоже сброс: гашение идёт через `hide_window`, страница узнаёт по `picker-hidden`. Тест — B3 (Rust), B4 (страница).
5. `ui.json` со старым содержимым (без `pin`) или с `pin: "once"`/мусором — читается как `off`. Тест — B2.

---

## Дорожка A — строка ждущих (Sonnet)

### Task A1: `Ctrl+R` у строки ждущих

**Files:**
- Modify: `frontend-src/action-hotkey.js` (`BUILTIN_ACTION_KEYS`, `BUILTIN_MODE_KEYS`)
- Modify: `sessions.html` (ветка `plainCtrl && e.code === 'KeyR'` рядом с `KeyS`; справочник клавиш, где фильтруется `needsTracker`)
- Test: `test/action-hotkey.test.js`, `test/key-reference.test.js`

**Interfaces:**
- Produces: запись `{ code: 'KeyR', label: 'Waiting sessions', needsAnswers: true }` в `BUILTIN_MODE_KEYS`; `attach` без буквы в `BUILTIN_ACTION_KEYS`.

- [ ] **Step 1: тесты** — `r` больше не буква `attach` (`menuKeys` для `[{id:'attach'}]` не даёт `'r'`); `KeyR` в `BUILTIN_SHORTCUTS` с label `Waiting sessions`; разбор конфига отклоняет действие с `Ctrl+R` как занятое; справочник без менеджера (`needsAnswers` и не Windows) строки `KeyR` не показывает — по образцу теста `needsTracker`.
- [ ] **Step 2:** `npm test` — новые тесты красные.
- [ ] **Step 3:** убрать `attach: 'r'`, добавить запись `KeyR`; в `sessions.html` — `if (plainCtrl && e.code === 'KeyR') { e.preventDefault(); if (!answersHere()) return; openAnswers(); return; }`; фильтр справочника понимает `needsAnswers` так же, как `needsTracker`.
- [ ] **Step 4:** `npm test` — зелёный.
- [ ] **Step 5:** коммит `feat(keys): Ctrl+R — режим ответов, reptyr только в ^K`.

### Task A2: счёт и подпись

**Files:**
- Modify: `frontend-src/session-actions.js` (рядом с `canAnswerRow`, экспорт)
- Test: `test/session-actions.test.js`

**Interfaces:**
- Produces: `waitsForAnswer(row, {includeSeen, dimmed: Set<id>}) -> boolean`, `countWaiting(rows, opts) -> number` (уникальные id), `waitingLabel(n: number) -> string`.

- [ ] **Step 1: тесты** (правило исправлено head 11.12 — спека, раздел «Строка ждущих»)
  - `waitingLabel(1) === '1 session waiting'`, `waitingLabel(3) === '3 sessions waiting'`, `waitingLabel(21) === '21 sessions waiting'`.
  - Просмотренная с вопросами — `true` только с `includeSeen`; просмотренная готовая без вопросов — `false` всегда.
  - Без окна на этой машине, не `live` — `false`.
  - Дети head и погашенные — только диалог; `agentMarkedUnread` сильнее.
  - Две карточки одной сессии — одна. `canAnswerRow` не меняется (его тесты остаются как есть).
- [ ] **Step 2:** `npm test` — красные.
- [ ] **Step 3:** `waitsForAnswer` — `canAnswerRow(row) && (includeSeen || !row.agentSeen)` минус то, что отбрасывает менеджер (окно, дети, погашенные).
- [ ] **Step 4:** `npm test` — зелёный. **Step 5:** коммит.

### Task A3: панель `waiting`

**Files:**
- Modify: `frontend-src/picker-panels.js` (`KNOWN_PANELS`, первой: `{ key: 'waiting', label: 'Waiting sessions' }`)
- Modify: `frontend-src/picker-sections.js` (`buildSections`: секция `{ key: 'waiting', kind: 'waiting', count, rows: [] }` первой, в широкой — `column: COLUMN_NEAR`; `opts.waitingCount` — число, 0 или отсутствие → секции нет; только в режиме `sessions`)
- Modify: `sessions.html` (рисунок секции `kind: 'waiting'` — одна строка без заголовка и сворачивания: `waitingLabel(n)` + подсказка `^R` справа; клик → `openAnswers()`; `waitingCount` считается `countWaiting` по всем строкам ответа до отсевов и передаётся только при `answersHere()`); стиль — токены `theme.css`
- Modify: `docs/rules/layouts.md`, `docs/rules/answers-mode.md` (новый вход), `docs/rules/hotkeys-and-tray.md` (`Ctrl+R`), счёт в CLAUDE.md
- Test: `test/picker-sections.test.js`, `test/picker-panels.test.js`

**Interfaces:**
- Consumes: `countWaiting`, `waitingLabel` (A2).

- [ ] **Step 1: тесты** — `buildSections({..., waitingCount: 3})` даёт первой секцию `waiting` с `count: 3`; `waitingCount: 0` и без него — секции нет; режим `history` с `waitingCount: 3` — нет; `hidden: {waiting: true}` (как прячутся остальные) — нет; `order`, где `waiting` после `live`, — уважается; широкая раскладка — `column` первой колонки; `KNOWN_PANELS` содержит `waiting`.
- [ ] **Step 2:** `npm test` — красные. **Step 3:** реализация. **Step 4:** `npm test` — зелёный.
- [ ] **Step 5:** правила и счёт в CLAUDE.md; коммит; пуш; PR.

---

## Дорожка B — pin (Opus)

### Task B1: `Ctrl+G` у pin

**Files:** `frontend-src/action-hotkey.js`; test `test/action-hotkey.test.js`, `test/key-reference.test.js`

**Interfaces:** Produces: `{ code: 'KeyG', label: 'Pin window' }` в `BUILTIN_MODE_KEYS`; `pr` без буквы.

- [ ] **Step 1: тесты** — `g` не буква `pr`; `KeyG` в справочнике; конфиг с `Ctrl+G` у действия отклоняется.
- [ ] **Step 2–4:** красный → убрать `pr: 'g'`, добавить `KeyG` → зелёный. Комментарий над таблицей про букву `pr` исправить. **Step 5:** коммит.

### Task B2: позиция pin в `ui.json`

**Files:** `frontend-src/ui-state.js`; test `test/ui-state.test.js`

**Interfaces:** Produces: `PIN_MODES = ['off', 'once', 'always']`; `nextPin(mode) -> mode` (по кругу); поле `pin` в разобранном состоянии (`'off'|'always'`); `uiStateToSave(..., answersZoom, pin)` — новый последний параметр, пишет `pin` только как `'always'`, иначе `'off'`.

- [ ] **Step 1: тесты** — `nextPin('off')==='once'`, `nextPin('once')==='always'`, `nextPin('always')==='off'`, мусор → `'once'`; разбор `{}` → `pin:'off'`, `{pin:'always'}` → `'always'`, `{pin:'once'}`/`{pin:5}` → `'off'`; `uiStateToSave` с `'once'` пишет `'off'`.
- [ ] **Step 2–4.** Все вызовы `uiStateToSave` в `sessions.html` получают аргумент (пока `'off'`, B4 подставит настоящий). **Step 5:** коммит.

### Task B3: pin в Rust

**Files:** `src-tauri/src/main.rs` (рядом с `HideOnBlur`/`ScrimFlags`), при желании `src-tauri/src/scrim.rs`

**Interfaces:**
- Produces: `#[tauri::command] fn set_pin(app, mode: String) -> Result<(), String>` (`off|once|always`, иное — ошибка); состояние `PinMode` под `Mutex`; чистые `fn pin_after_hide(mode) -> mode` (`once`→`off`, прочие как есть) и `fn scrim_shown(wanted: bool, pinned: bool) -> bool`.
- Поведение: blur гасит окно только при `hide_on_blur_now && !pinned`; `apply_scrim` показывает подложку только при `scrim_shown(...)`; `set_pin` на видимом окне сразу зовёт `apply_scrim` с текущей раскладкой; `hide_window` применяет `pin_after_hide` **до** `emit("picker-hidden")`. Команда — в `invoke_handler`.

- [ ] **Step 1: тесты** (`cargo test`) — `pin_after_hide(Once)==Off`, `Always`→`Always`, `Off`→`Off`; `scrim_shown(true,true)==false`, `(true,false)==true`, `(false,_)==false`; разбор строки `"once"` и отказ на `"x"`.
- [ ] **Step 2–4.** Прочитать `docs/rules/windows-and-focus.md` до правки blur. **Step 5:** коммит.

### Task B4: кнопка, клавиша, страница

**Files:** `sessions.html` (кнопка справа от `wideButton`, по её образцу: `title` — `Pin: off (Ctrl+G)` / `Pin until closed (Ctrl+G)` / `Pin always (Ctrl+G)`, класс `on` у `once` и `always`, отличие `always` — на усмотрение, токенами); ветка `plainCtrl && e.code === 'KeyG'`; на загрузке и при смене — `invoke('set_pin', { mode })`; на `picker-hidden` — `once`→`off` и перерисовка; `saveUi` передаёт `pin`. Правила: `windows-and-focus.md`, `settings-and-ui-state.md` (поле `ui.json`, счёт полей), `hotkeys-and-tray.md`; счёт в CLAUDE.md.
Test: новый `test/pin-button.test.js` по образцу `test/wide-button.test.js`.

**Interfaces:** Consumes: `nextPin`, `uiStateToSave(..., pin)` (B2), `set_pin` (B3), `KeyG` (B1).

- [ ] **Step 1: тесты** — кнопка стоит после `wideButton`; `^G` и клик зовут `nextPin` и `set_pin`; обработчик `picker-hidden` сбрасывает `once`; `saveUi` передаёт `pin`.
- [ ] **Step 2–4.** **Step 5:** коммит; пуш; PR.

## Проверка вживую (после выкатки, nb и мак)

Спека, раздел «Проверка». Глазами Стаса — вид кнопки pin и строки ждущих.
