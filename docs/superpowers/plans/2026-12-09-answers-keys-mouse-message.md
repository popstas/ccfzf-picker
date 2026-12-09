# Режим ответов: цифры, мышь, последний комментарий — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** В режиме ответов отвечать цифрами и мышью и видеть под вопросами весь последний комментарий агента.

**Architecture:** Вся логика — чистые функции в `frontend-src/picker-answers.js` (клавиша и клик сходятся в `onKey`, markdown — свой маленький рендер там же). Страница `sessions.html` только переводит клик в `onClick`, рисует и скроллит.

**Tech Stack:** простые `<script>`-модули без зависимостей, `node --test` (`npm test`).

**Spec:** нота вольта `Notes/claude-wt/Хвосты claude-wt - head.md`, «Дизайн», пункты 1 и 1b; `docs/rules/answers-mode.md`.

## Global Constraints

- Видимые строки — по-английски, комментарии и названия тестов — по-русски.
- Цвета в `<style>` — только токенами `theme.css`.
- Зависимостей не добавлять.
- Markdown: **сначала** экранирование HTML, потом подмножество — абзацы, заголовки, жирный/курсив, `код`, блоки кода, списки, ссылки текстом без перехода.
- Контракт: `frame.message` — строка в кадре `choices` или поля нет. Нет поля — ничего не рисуется.
- Мерж и деплой не делать.

## Review Focus

- HTML из сообщения агента (`<script>`, `<img onerror>`, кавычки в адресе ссылки) не становится разметкой — CSP у окна выключен.
- Двойной клик по пункту диалога не отвечает на следующий вопрос.
- Тик опроса не переписывает панель ради возраста в шапке: клик и выделение переживают его.
- Незакрытый блок кода (сообщение обрезано по размеру) не теряет хвост.
- `*.js and *.ts`, `__init__`, `a_b_c` не превращаются в курсив.

---

### Task 1: Клавиши и клик (`picker-answers.js`)

**Files:** Modify `frontend-src/picker-answers.js`; Test `test/picker-answers.test.js`.

**Interfaces — Produces:**
- `onKey(state, raw)` — в `choices` `1`–`9` = варианты `a`–`i` текущего вопроса; `ArrowUp`/`ArrowDown` — соседний вопрос по кругу; поле `digits` убрано. В `dialog`/`none` стрелки съедаются (списка под панелью не видно).
- `onClick(state, {send, q, letter, option}) -> {state, handled, send?}` — вариант: `q` + `letter`; вопрос: `q`; пункт диалога: `option`; кнопка: `send: true`.
- `render` — `.ans-q[data-q]`, `.ans-opt[data-q][data-letter]`, в диалоге `.ans-opt[data-option]`, `button.ans-send`, `span.ans-age`.

- [ ] Тесты: цифра = буква и автопереход; цифра без варианта — `no option 3 in question 1`; стрелки по кругу; `onClick` по всем четырём целям; `none` и устаревшая цель ничего не шлют; атрибуты и новые подсказки в `render`. Тесты набора номера вопроса переписать.
- [ ] `npm test` — новые падают.
- [ ] Реализовать; подсказки: `1-9 or letter choose · ↑↓ question · Backspace undo · Enter send · Tab next · Esc back`, диалог — `digit or click choose · Tab next · Esc back`.
- [ ] `npm test` — зелено; коммит.

### Task 2: Markdown и `frame.message`

**Files:** Modify `frontend-src/picker-answers.js`; Test `test/picker-answers.test.js`.

**Interfaces — Produces:** `markdown(text) -> html`; `render` кладёт `<div class="ans-msg">` последним блоком кадра `choices`, когда `message` — непустая строка.

- [ ] Тесты: экранирование (`<script>`, `<img onerror>`, `"` в адресе); абзацы, заголовок, жирный, курсив, код, блок кода (в том числе незакрытый), списки с вложенностью и номерами, ссылка без `<a`; ложные курсивы; нет поля — нет `.ans-msg`; в `dialog` не рисуется.
- [ ] `npm test` — падают.
- [ ] Реализовать: построчный разбор блоков по экранированной строке; код и ссылки прячутся в заглушки до разбора жирного и курсива.
- [ ] `npm test` — зелено; коммит.

### Task 3: Страница, стили, документы

**Files:** Modify `sessions.html`, `docs/rules/answers-mode.md`, `CLAUDE.md` (счёт правил), `README.md`; Create `test/answers-page.test.js`.

**Interfaces — Consumes:** `onClick`, атрибуты из Task 1, `.ans-msg` из Task 2. **Produces:** `applyAnswers(out)`, `answersClick(e)`.

- [ ] Тест (приём `vm` из `answers-include-seen.test.js`): клик по варианту выбирает; `detail > 1` и непустое выделение игнорируются; клик по пункту диалога шлёт `answers_press`; `renderAnswers` при смене одного возраста не трогает `innerHTML`.
- [ ] Реализовать: общий для клавиши и клика `applyAnswers` со скроллом текущего вопроса в видимое; `leaveAnswers` возвращает фокус в поиск (клик по панели его уводит); стили `.ans-send`, `.ans-msg`, `md-*`.
- [ ] Правило в `answers-mode.md`, счёт в указателе, абзац README.
- [ ] `npm test` — зелено; коммит.
- [ ] Глазами: рендер фикстуры в браузере, обе темы; длинный `message` скроллится вместе с панелью.
- [ ] `claude-wt review`, правки, пуш, PR. Без мержа и деплоя.
