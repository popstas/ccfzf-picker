# Размер шрифта и аннотации в режиме ответов — план

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** в панели ответов менять размер текста по Ctrl+= / Ctrl+- / Ctrl+0 и комментировать выделенное по Alt+Q, комментарии уходят вместе с ответом.

**Architecture:** чистая логика (сборка `notes`, поиск цитаты, вид) — `frontend-src/picker-answers.js`; DOM (поле, подсветка, хранение по сессии) — `sessions.html`. Подсветка через CSS Custom Highlight API: DOM и `markdown()` не трогаются вовсе. Rust не меняется: `answers_press` шлёт тело как есть.

**Tech Stack:** JS без зависимостей, `node --test`, Tauri 2 / WebView2.

**Spec:** нота вольта «Шрифт и аннотации в пикере - head» (`Notes/claude-wt/`), разделы «Дизайн» и «Решения Стаса»; уточнения coord 09.12.

## Global Constraints

- Всё видимое человеку — по-английски; комментарии и названия тестов — по-русски.
- Цвета — токенами из `theme.css`, пара dark/light обязательна.
- `POST …/press`: `notes` необязательна, `<выделенное> - <комментарий>` по порядку добавления, между ними пустая строка; `picks: []` только при непустой `notes`; длина ≤ 8000 (JS-строка); управляющие символы кроме `\n`, `\t` вычищены, `\r\n` → `\n`.
- Клавиша аннотации — только в кадре `choices` с `notesOk: true`; без него надпись `update windows11-manager`.
- Масштаб 70–200 %, шаг 10 %, умолчание 100 %.
- Версию не бампать, не мержить, не выкатывать.

## Review Focus

- Цитата из нескольких блоков (абзац + пункт списка): подсветка находит место, в `notes` маркер стоит на строке с текстом.
- Одинаковые куски в тексте: подсвечивается выделенное вхождение, а не первое.
- `sent` по сессии, с которой уже ушли: комментарии очищаются у неё, а не у текущей.
- Поле открыто и пикер гаснет / открывается на другой сессии: набранное не теряется (сохраняется комментарием).
- Enter в поле и зажатый Enter: ответ не уходит.

---

### Task 1: Размер текста

**Files:** `frontend-src/ui-state.js`, `frontend-src/picker-answers.js`, `sessions.html`, `settings.html`, тесты `ui-state`, `picker-answers`, `settings-page`, `answers-page`.

**Produces:** `UiState.normalizeZoom(v) → 70..200`; девятое поле `ui.json` `answersZoom` и девятый аргумент `uiStateToSave`; `PickerAnswers.zoomOfEvent(e) → 1 | -1 | 0 | null`; CSS-переменная `--ans-zoom` на `#answers`.

- [ ] Тесты: `normalizeZoom` (мусор → 100, 65 → 70, 999 → 200, 114 → 110); `zoomOfEvent` (Ctrl+Equal, Ctrl+Shift+Equal → 1; Ctrl+Minus → -1; Ctrl+Digit0 → 0; с Alt, без Ctrl, Ctrl+Shift+Digit0 → null); списки аргументов `uiStateToSave` в `settings-page.test.js` — девять.
- [ ] Реализация: перехват в `answersKeydown` первым, `saveUi()`, применение при загрузке и на `ui-changed`.
- [ ] `npm test` зелёный; коммит `feat(answers): размер текста панели по Ctrl+=/-/0`.

### Task 2: Чистая часть аннотаций

**Files:** `frontend-src/picker-answers.js`, `test/picker-answers.test.js`.

**Produces:**
- `NOTES_LIMIT = 8000`, `notesText(notes) → string` (`notes: {quote, comment, at}[]`);
- `quoteText(selected) → string` — обрезка краёв и склейка маркера списка с его строкой;
- `findQuote(texts: string[], quote, near) → {from:[i,o], to:[i,o]} | null` — поиск без учёта пробелов, ближайшее к `near`;
- `annotateRefusal(frame) → null (клавиша молчит) | '' (можно) | 'update windows11-manager'`;
- `onKey(state, key, notes = [])`, `onClick(state, target, notes = [])`; `render(state, nowMs, {notes, noteKey})`.

- [ ] Тесты: формат двух аннотаций с переносами; `\r\n` и `\u0007`; Enter только с комментариями шлёт `picks: []` и `notes`; без того и другого — `choose an answer`; без комментариев ключа `notes` нет; длиннее 8000 — подсказка, отправки нет; комментарии без `notesOk` не шлются; `<script>` и `<img onerror>` в цитате и комментарии экранированы; `findQuote` через границы узлов и по ближайшему вхождению; в `dialog` списка нет.
- [ ] Реализация, `npm test`, коммит `feat(answers): сборка и вид комментариев`.

### Task 3: Настройка `annotateKey`

**Files:** `frontend-src/action-hotkey.js`, `config-shape.js`, `settings-form.js`, `key-reference.js`, их тесты.

**Produces:** `ActionHotkey.parseAnnotateKey(str) → parsed | null` (буква/цифра с модификатором, не занятая окном и не Ctrl+0); `CONFIG.annotateKey` (умолчание `Alt+Q`); поле на странице Hotkeys; секция `Answers mode` в справочнике F1.

- [ ] Тесты: разбор; `normalizeConfig` откатывает непригодное на `Alt+Q`; `validate` называет непригодное; справочник показывает секцию только где режим есть.
- [ ] Реализация, `npm test`, коммит `feat(answers): настройка annotateKey`.

### Task 4: Страница

**Files:** `sessions.html`, `frontend-src/theme.css` (`--note-mark`), `test/answers-page.test.js`.

**Consumes:** всё из задач 2 и 3.

Хранение `Map<sessionId, notes>`; `#answers-body` (переписывается) и `textarea#ans-box` (переживает перерисовку); Enter — сохранить, Shift+Enter — перенос, Esc — отмена, Tab гасится; уход с кадра сохраняет непустой черновик; крестик удаляет; `sent` с `notes` убирает отправленные у `body.id`; пока кадр уходит, комментарии не меняются.

- [ ] Тесты в vm: `sent` чистит отправленное у своей сессии, `stale` не трогает; крестик; клики при открытом поле не отвечают; Enter в поле не шлёт; клавиши в поле не выбирают вариант.
- [ ] Реализация, `npm test`, коммит `feat(answers): комментарии к выделенному`.

### Task 5: Документы, живая проверка страницы, ревью, PR

- [ ] `docs/rules/answers-mode.md`, `settings-and-ui-state.md` (девять полей), указатель в `CLAUDE.md`, `README.md`.
- [ ] Headless-браузер с подставным кадром: выделение → Alt+Q → поле → подсветка → отправляемое тело; Ctrl+=/-; обе темы.
- [ ] `npm test`, `cargo test`; пуш; `claude-wt review`; PR. Мерж и деплой — по команде coord.
