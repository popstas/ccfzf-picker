# Доводка кадра review — план

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (задача маленькая, одна сессия). Шаги — чекбоксы.

**Goal:** `q` на последней закрывает пикер, `й` = `q`, `w`/`ц` закрывает сессию, шапка кадра — первая строка из списка.

**Architecture:** Чистая логика (`onKey`, `neighbour`, `render`) — в `frontend-src/picker-answers.js`; страница `sessions.html` держит набор «уже разобранных» id, зовёт закрытие и собирает HTML шапки кодом строки списка. Закрытие — новая команда ccfzf `claude-wt session end`, вызов по ssh из Rust по образцу `run_compact`.

**Tech Stack:** JS (UMD-модуль + `sessions.html`), `node --test` через `npm test`, Rust/Tauri (`cargo test`).

**Spec:** `/home/popstas/projects/text/obsidian/home/Notes/claude-wt/Кадр review - доводка - дизайн.md`, пункты 1–4 (п. 5 спеки — хук ccfzf, не здесь). Правила режима — `docs/rules/answers-mode.md`.

## Global Constraints

- Всё видимое человеку — по-английски; комментарии, названия тестов и `assert`-сообщения — по-русски (CLAUDE.md, «Язык»).
- В удалённой команде нет `;` (Windows Terminal); `ssh host cmd` — неинтерактивный шелл.
- `w`/`ц` и `q` с Ctrl не работают (Ctrl-буквы — хоткеи пикера); при открытом поле ответа/комментария `w` — ввод.
- Закрытие пикера — тот же `leaveAnswers(); invoke('hide_picker')`, что после `sent` при `close`.
- Менеджер windows11-manager и правила отбора `waiting` не трогаются.
- Тесты — `npm test` (не `node --test test/`), `cd src-tauri && cargo test`.
- Мерж и выкатка — не здесь, ждать команды coord.
- Контракт `claude-wt session end` — черновой (см. Task 3); вызов не писать, пока coord/A не пришлют окончательный.

## Review Focus

- Две готовые сессии, `q`, `q`: второй `q` закрывает пикер, хотя следующий кадр ещё несёт первую (набор `done`).
- `q` на сессии, которой нет в `waiting` (запрос по `id`): «последняя» тогда считается по остальным ждущим, а не закрывает сразу при непустом списке.
- Tab на последней — по-прежнему подсказка `nobody else is waiting`, пикер не закрывается.
- `w` на `active` — только подсказка `busy`; на кадре «Loading…» и без `id` — ничего.
- Ошибка/timeout закрытия — подсказка с причиной, переход не делается, id в набор не попадает.
- Сессии нет в списке (`rowsOf` её не знает) — запасная шапка без `?`.
- Повторное `w` во время закрытия не шлёт вторую команду.

---

### Task 1: `й`, `w` и набор «разобранных» в чистом модуле

**Files:**
- Modify: `frontend-src/picker-answers.js` (`neighbour`, `onKey`, подсказки `KEYS_*`)
- Test: `test/picker-answers.test.js`, `test/picker-answers-review.test.js` (подсказки)

**Interfaces:**
- Produces: `neighbour(frame, currentId, dir, skip = [])` — `skip` массив или `Set` id, пропускаемых при переходе; текущая и `skip` в «остальных» не считаются, `null` если остальных нет.
- Produces: `onKey` на `w` (без Shift/Ctrl, не в открытом поле) возвращает `{ state, handled: true, end: <id> }`; `active` → `{ state: {…hint: 'busy - the session is working'}, handled: true }`; нет `id` или `frame.loading` → `same`.
- Produces: `endReasonText(reply): string` — `{ok:false, error, why}` и `timeout` → короткая английская причина (`busy`, `not running`, `pid mismatch`, `unknown session`, `timed out`, иначе `why || error`).
- Produces: подсказки: `q seen · w close` во всех кадрах, где сейчас `q seen`.

- [ ] **Step 1: тесты (красные)**
  - `neighbour(frame, 'a', 1, ['b'])` при `waiting [a,b,c]` → `'c'`; `neighbour(frame,'a',1,new Set(['b','c']))` → `null`; назад (`-1`) тоже пропускает.
  - `onKey(review-состояние, 'w')` → `end === 's1'`; для `choices` с вариантом `w` — тоже `end`, `picks` пуст; `dialog` и `none` с `id` — `end`; `state: 'active'` → `hint` с `busy`, `end` нет; `loading`/без `id` → без `end`; `Shift+w` и `ctrl` — не `end`; при `state.reply` (поле открыто) → `handled: false`.
  - `keyOfEvent({code:'KeyW', key:'ц'})` → `'w'`, `keyOfEvent({code:'KeyQ', key:'й'})` → `'q'`.
  - `endReasonText` по таблице выше.
  - Подсказки `render` содержат `w close` (review, choices, dialog, none с id) и не содержат на `loading`/без `id`; существующие `q seen · Tab next · Enter reply` обновить в тестах на `q seen · w close · Tab next · Enter reply`.
- [ ] **Step 2:** `npm test` — падает ровно на новом.
- [ ] **Step 3: реализация** в `picker-answers.js`: `neighbour` фильтрует `skip` (но не `currentId` — его индекс нужен для кольца), `w` стоит рядом с `q` в `onKey`, `endReasonText` экспортируется, константы `KEYS_*` получают `w close` сразу после `q seen`.
- [ ] **Step 4:** `npm test` зелёный.
- [ ] **Step 5: коммит** `feat(answers): w закрывает сессию, neighbour пропускает разобранные`.

### Task 2: страница — набор `done`, `q` на последней, `w` (за подменяемой функцией)

**Files:**
- Modify: `sessions.html` (`goToNeighbour`, `applyAnswers`, `openAnswers`, выход из режима в `render()`, новая `endFromAnswers`, `endSession`-заглушка)
- Test: `test/answers-review-page.test.js` (образец — `reviewPage()` с `vm`), новый `test/answers-done-page.test.js` при необходимости

**Interfaces:**
- Consumes: `neighbour(…, skip)`, `onKey` → `out.end`, `endReasonText` (Task 1).
- Produces: `let answersDone = new Set()` — id, отмеченные `q` или закрытые `w` в этом заходе; сбрасывается в `openAnswers` и при выходе из режима (ветка `if (answersState)` в `render()`).
- Produces: `goToNeighbour(frame, fromId, dir, { closeOnLast = false } = {})` — берёт `neighbour(frame, fromId, dir, answersDone)`; нет соседа: `closeOnLast` → `leaveAnswers(); invoke('hide_picker')`, иначе прежняя подсказка `nobody else is waiting`.
- Produces: `endSession(id): Promise<{ok, error?, why?}>` — тонкая функция над вызовом по ssh; в тестах подменяется. До контракта (Task 3) возвращает `{ ok: false, error: 'usage', why: 'not wired yet' }`.
- Produces: `endFromAnswers(id)` — флаг `answersEnding` против повтора; подсказка `closing…` на время вызова; успех → `answersDone.add(id)` и `goToNeighbour(frame, id, 1, { closeOnLast: true })`; отказ/исключение → подсказка `endReasonText` (`could not close: <причина>`) и `showNotice`, без перехода и без добавления в `answersDone`.

- [ ] **Step 1: тесты страницы (красные):** `q` на первой из двух (`waiting [s1,s2]`) → загрузка `s2`; затем кадр `s2` с `waiting [s1,s2]` (всё ещё несёт `s1`) и `q` → `hide_picker`, `seen` дважды. Tab на последней — подсказка, `hide_picker` не звали. `w` на `idle` → `endSession` вызвана с id, затем переход; на последней — `hide_picker`; `endSession` вернула `{ok:false,error:'busy'}` → подсказка с `busy`, `loadAnswers`/`hide_picker` не звали, `answersDone` пуст; два `w` подряд при незавершённом вызове → одна команда.
- [ ] **Step 2:** `npm test` — красные только новые.
- [ ] **Step 3: реализация.** `applyAnswers`: `out.seen` → `answersDone.add`; для `go === 'next'|'prev'` с `out.seen` — `closeOnLast: true`; `out.end` → `endFromAnswers(out.end)`. Функции вычитываются в тестах из `sessions.html` по имени (`sourceOf`) — держать их верхнеуровневыми `function` с двумя пробелами отступа.
- [ ] **Step 4:** `npm test` зелёный.
- [ ] **Step 5: коммит** `feat(answers): q на последней закрывает пикер, w закрывает сессию`.

### Task 3: вызов `claude-wt session end` по ssh (ждёт контракт A)

**Files:**
- Modify: `src-tauri/src/state_source.rs` (по образцу `run_compact`), `src-tauri/src/main.rs` (команда Tauri `answers_end`), `sessions.html` (`endSession`)
- Test: `cargo test` — разбор ответа и сборка argv, без ssh.

**Interfaces:**
- Consumes: окончательный контракт от исполнителя A / coord. Черновой: `claude-wt session end --session-id <uuid>`, одна строка JSON; успех `{ok:true, sessionId, pid, ended:true, waitedMs}` (exit 0); отказ `{ok:false, error, why}` (exit 1; `error` ∈ `busy`, `not-running`, `pid-mismatch`, `unknown-session`, `usage`); `timeout` — exit 3.
- Produces: `answers_end(id) -> {ok, error?, why?}`; `endSession(id)` = `invoke('answers_end', { id })`.

- [ ] **Шаги:** тест разбора (успех, каждый `error`, exit 3, мусор вместо JSON, обрыв ssh) → реализация → `cargo test` → коммит. Id перед подстановкой в команду — проверка формата uuid (в команду уходит строка в шелл). **Не начинать до прихода контракта.**

### Task 4: шапка кадра — первая строка из списка

**Files:**
- Modify: `frontend-src/picker-answers.js` (`render`), `sessions.html` (`sessionItem` → общая `sessionNameHtml`, `answersHeadHtml`, `renderAnswers`, CSS `.ans-title`)
- Test: `test/picker-answers.test.js`, `test/answers-page.test.js`

**Interfaces:**
- Produces: `render(state, nowMs, { notes, noteKey, headHtml = '' })`: непустой `headHtml` — готовая разметка внутри `<span class="ans-title">…</span>`; пустой — запасная шапка `<name> · <state>` из кадра, без `?` и без возраста. Справа остаётся `[N of M waiting]`.
- Produces: `sessionNameHtml(session, depth)` — содержимое `.name` (иконка окна, имя, `?`, выкатка, vendor, worktree, имя окна, zellij, head, задача, PR, docs, id) из `sessionItem`, без побочных эффектов (`rows.push` остаётся в `sessionItem`).
- Produces: `answersHeadHtml(frame)` — `statusDotHtml(row, bellMode)` + `<div class="name">${sessionNameHtml(row, 0)}</div>` для строки из `rowsOf(lastState)` с `id` кадра; нет строки — `''`.

- [ ] **Step 1: тесты (красные):** `render` с `headHtml: '<b>X</b>'` кладёт его в шапку, `[1 of 2 waiting]` остаётся; без `headHtml` — имя и `state`, нет `? ` в начале и нет `ans-age`; страница: `answersHeadHtml` для известной сессии содержит `class="dot` и `class="label"` имени, для неизвестной — `''`; `sessionItem` даёт прежнюю разметку (существующие тесты списка зелёные).
- [ ] **Step 2:** `npm test` — красные только новые.
- [ ] **Step 3: реализация.** Убрать из `renderAnswers` обработку `.ans-age` (возраста в шапке больше нет) и вызывать `render(…, { …, headHtml: answersHeadHtml(answersState.frame) })`; стили `.ans-title` — flex, точка и имя в строку (`.dot`/`.name` глобальные, `.row` не нужен).
- [ ] **Step 4:** `npm test` зелёный; визуально — сборка и запуск без выкатки невозможны, на живую проверку coord.
- [ ] **Step 5: коммит** `feat(answers): шапка кадра — строка списка`.

### Task 5: правило и README

**Files:**
- Modify: `docs/rules/answers-mode.md` (правило про `q`/`w`, набор `done`, шапку; счёт правил в `CLAUDE.md` — указатель, 19 → новое число), `README.md`/`README_ru.md` если там перечислены клавиши режима (`grep "q seen\|Mark seen"`).

- [ ] Дописать правила (одно на `q` на последней + `w`; одно на шапку), поправить счёт в `CLAUDE.md`, прогнать `npm test` и `cd src-tauri && cargo test`, коммит `docs(answers): правила q на последней, w close, шапка`.

### Task 6: `й` вживую

- [ ] Поднять отладочный порт WebView2 по ноте «Шрифт и аннотации в пикере - head», нажать `й` в кадре; если событие теряется до `keyOfEvent` — найти где и починить там + тест. Если нет доступа к живому пикеру без выкатки — оставить coord одной строкой в отчёте.
