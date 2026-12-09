# Кадр `review` в пикере и клавиша `q` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Пикер рисует кадр `review` (готовая сессия без вопросов), отмечает просмотренной по `q` во всех кадрах и отправляет короткий ответ из поля.

**Architecture:** Кадр и печать — у windows11-manager (задача B), пикер только рисует и шлёт. Вся логика клавиш — чистые функции `picker-answers.js` (`onKey`, `onResult`, `render`), страница `sessions.html` исполняет их итог (`send`, `seen`, `go`). Rust не меняется: тело и ответ идут как `serde_json::Value`.

**Tech Stack:** vanilla JS (UMD-модули + `sessions.html`), `node --test` через `npm test`.

**Spec:** нота «Проверка готовых сессий в пикере - дизайн» в вольте (`Notes/claude-wt/`), раздел «ccfzf-picker»; общий контракт — файл задания координатора. Парные задачи: A `.answer-hook` (ccfzf, `<id>.answer.json`), B `.review-frame` (windows11-manager, кадр).

## Global Constraints

- Всё видимое человеку — по-английски, комментарии и названия тестов — по-русски (CLAUDE.md, «Язык»).
- Подсказка кадра `review` ровно `q seen · Tab next · Enter reply`.
- `q` — без модификаторов; в поле ввода и в поле комментария — обычная буква.
- Tab и показ кадра просмотренной сессию не делают (решение 5b и Стаса 09.12).
- Мак: режима ответов нет, так и остаётся (`answersHere()`).
- Ошибка `session-seen` — подсказкой, переход к следующей всё равно делается.
- `picks: []` уходит только при непустой `notes`; предел `NOTES_LIMIT` = 8000.

## Review Focus

- `q` на кадре «Loading…» (id целевой, кадра человек не видел) — не отмечает просмотренной.
- `q` при открытом поле ответа или комментария — буква, не seen.
- Повторный Enter во время отправки и после `sent` — второго ответа нет (`answersBusy`, кадр `none`).
- 409 `stale` при открытом поле — набранное не теряется, повтор — только по новому Enter.
- Текст `review` — чужой markdown: HTML экранируется до разбора (тот же `markdown`), `<script>` в `text` безопасен.
- `textFrom: 'summary'` — пометка, что полного ответа нет; пустой `text` — не пустая панель.

---

**Контракт B↔C.** `GET /claude-wt/session-answers` для готовой сессии без вопросов:
`{version, id, name, state, at, kind: 'review', text: <markdown>, textFrom: 'answer'|'summary', notesOk: true, waiting}`,
без `questions`. Ответ — существующий `POST /claude-wt/session-answers/press`:
`{id, version, picks: [], notes: <текст>}`. Результаты — как у `choices`: `sent`, `stale`
(409, в теле новый кадр), `none` «ответ отправлен», `refused`/`unclear` с причиной.
Менять Rust не нужно: `answers_frame`/`answers_press` шлют тело как `serde_json::Value`
(проверить в Задаче 5, не править).

**Решения Стаса 09.12 (не менять молча).** `q` отмечает просмотренной везде, Tab только
листает и просмотренной не делает; `q` в поле ввода — буква; мак без режима ответов.

**Допущения, о которых скажу координатору, а не решу молча.**
- «Вне выделения» для `q` понимаю как «вне открытого поля комментария» (оно уже ест все
  клавиши, `draftKeydown`). Голое выделение текста `q` не глушит: иначе после протяжки
  мышью `q` молчала бы.
- На кадре «Loading…» `q` ничего не отмечает: id там уже целевой, а кадра человек не видел.

## Файлы

- `frontend-src/picker-answers.js` — чистая логика: `reply` в состоянии, `onKey`, `onResult`, `render`.
- `frontend-src/session-actions.js` — `canAnswerRow`.
- `sessions.html` — поле ответа `#ans-reply`, `q` → «Mark seen», подсветка/аннотации в `review`.
- `docs/rules/answers-mode.md` (+ счёт правил в `CLAUDE.md`) — правило.
- `test/picker-answers.test.js`, `test/session-actions.test.js`, `test/answers-page.test.js`.

## Задача 1. `canAnswerRow` и «?» у готовых сессий (TDD)

Правило: живая, `agentState` — `review` или `idle` с `agentEvent: 'attention'`
(то же, что `needsAttention` в session-glyph), и `!agentSeen`. К прежним `agentAsks`/`agentDialog`
добавляется третьей ветвью. Тесты: готовая непросмотренная — да; просмотренная — нет;
`active` — нет; закрытая — нет; прежние ветви не тронуты.

## Задача 2. Логика кадра (TDD, `picker-answers.js`)

- `initialState`: поле `reply: null` (закрыто) | `{ text }` (открыто).
- `onKey`, поле закрыто:
  - `q` без модификаторов, **во всех кадрах** → `{ handled, seen: true, go: 'next' }`;
    на «Loading…» (`frame.loading`) и без `id` — съедена без действия; буква `q`
    вариантом больше не выбирается (`choices`).
  - `review`: `Enter` открывает поле (`reply: {text: ''}`); цифры/буквы съедены без действия;
    `Tab`/`Esc` — как раньше.
- `onKey`, поле открыто (`state.reply`):
  - `Enter` без Shift → отправка `{id, version, picks: [], notes}`; `notes` = текст поля +
    пустая строка + `notesText(notes)`; пусто — подсказка; > `NOTES_LIMIT` — подсказка.
  - `Shift+Enter`, `q`, `Tab`, цифры, буквы → `handled: false` (поле печатает само);
  - `Esc` → закрыть без отправки (не `back`).
  - `onKey` текст поля сам не копит: страница кладёт его в `state.reply.text` (`setReply`).
- `annotateRefusal`: `review` — как `choices` (`notesOk`).
- `onResult`: `sent` → поле закрыто (`initialState`); `stale` и `refused` внутри `review` текст
  поля сохраняют (не терять набранное), `unclear` — нет (повтор напечатал бы дважды).
- `render` для `review`: шапка как у других; `<div class="ans-msg ans-review">` с `markdown(f.text)`;
  при `textFrom === 'summary'` пометка «summary only - the full answer was not saved»;
  подсказка `q seen · Tab next · Enter reply` (+ `· select text, <noteKey> comment` при `notesOk`),
  при открытом поле — `Enter send · Shift+Enter new line · Esc cancel`; список комментариев под текстом.
  Для `choices`/`dialog`/`none` к подсказке добавляется `q seen`.
- `loadingState`: `frame.loading = true`.

## Задача 3. Страница (`sessions.html`)

- `<textarea id="ans-reply" hidden>` под панелью; показ — по `answersState.reply`, текст ↔ `setReply`
  на `input`; фокус при открытии; Shift+Enter переносит строку сам.
- `answersKeydown`: поле ответа открыто → `onKey`; не `handled` — отдать полю (без `preventDefault`).
- `applyAnswers`: `out.seen` → `markSeenNow({id} или строка списка)` с возвратом промиса;
  ошибка — подсказка (`hint`), переход к соседней **всё равно**. Нет соседа — «marked seen · nobody else is waiting».
- `markSeenNow` возвращает промис с текстом ошибки (прежние вызовы его не читают).
- Подсветка/аннотации (`paintNotes`, `annotateSelection`, `answersTextNodes`) — и в `review`.
- Закрытие поля при уходе с кадра: набранное остаётся в `state.reply`, поле прячется (как `closeDraft(true)`).
- Стили `#answers .ans-review` (без верхней границы: это содержимое кадра, а не хвост).

## Задача 4. Правило и счёт

`docs/rules/answers-mode.md`: пункты про `q` (где, чем отмечает, что не отмечает Tab, ошибка не
мешает переходу) и про кадр `review` (поле, `picks: []`, `notes`, `canAnswerRow`). Счёт правил в
указателе `CLAUDE.md` (сейчас 16) править вместе.

## Задача 5. Проверки

- `grep` по `src-tauri/src/manager_answers.rs`: тело и ответ идут как `serde_json::Value` — Rust не трогаем.
- Строки подсказок в старых тестах (`KEYS_*`) обновить вместе с кодом.
- `npm test` целиком зелёный; `cargo test` не нужен, если Rust не менялся (так и скажу в отчёте).
- Живая сверка с настоящим менеджером — после выкатки B, по команде координатора.

## Не делаем

Кадр `review` на доске StreamDock; мак; историю прошлых ходов; пересортировку `waiting`.
