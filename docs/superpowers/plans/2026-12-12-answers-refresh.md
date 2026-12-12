# Обновление кадра и повтор вопросов в режиме ответов — план

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ctrl+R перечитывает открытый кадр на месте; под длинным текстом вопросы повторяются.

**Architecture:** только фронтенд. `picker-answers.js` рисует блок вопросов один раз строкой и кладёт её вторично последним узлом `.ans-again`. `sessions.html` меряет, нужен ли повтор, выбирает копию для прокрутки и поля и перечитывает кадр.

**Tech Stack:** vanilla JS (UMD), `node --test` через `npm test`, без зависимостей.

**Spec:** `docs/superpowers/specs/2026-12-12-answers-refresh-design.md`

## Global Constraints

- Видимое человеку — по-английски; комментарии, названия тестов, `assert` — по-русски.
- Цвета — только токены `frontend-src/theme.css`.
- `frontend/` — вывод сборки, править `frontend-src/` и `sessions.html`.
- До правки прочитать `docs/rules/answers-mode.md` целиком.
- Правка минимальная: ни настроек, ни новых модулей.

## Review Focus

1. Выбор клавишей внизу длинного текста: панель перерисовалась, прокрутка осталась внизу (Task 2).
2. Открыл поле комментария, пока кадр обновлялся: поле и набранное целы (Task 1).
3. Нажал Enter во время обновления: исход отправки показан, а не потерян (Task 1).
4. Окно сузили или увеличили текст: повтор появился или пропал без новой перерисовки (Task 2).
5. Tab во время обновления: поздний кадр прежней сессии не затирает новую (Task 1).

---

### Task 1: Ctrl+R обновляет кадр

**Files:**
- Modify: `sessions.html` (`answersKeydown`, новая `refreshAnswers` рядом с `loadAnswers`)
- Modify: `frontend-src/picker-answers.js` (`KEYS_ACT`), `frontend-src/action-hotkey.js` (подпись `KeyR`)
- Modify: `docs/rules/answers-mode.md`, `docs/rules/hotkeys-and-tray.md`, `AGENTS.md`
- Test: `test/answers-refresh.test.js` (новый), правка `test/picker-answers-review.test.js`, `test/key-reference.test.js`

**Interfaces:**
- Produces: `async function refreshAnswers()`.

- [ ] **Step 1: падающие тесты** в `test/answers-refresh.test.js`, приём `sourceOf` + `vm` из `test/answers-page.test.js`, `invoke` отдаёт управляемый промис:
  - «перечитывает ту же сессию, разобранные целы»: вызван `answers_frame` с `id: 's1'`, `answersDone` прежний, `kind` кадра до ответа — `choices`, `hint === 'refreshing…'`; после ответа `hint === ''`.
  - «та же версия — выборы и прокрутка на месте; другая — выборы пусты, `answersPanel.scrollTop === 0`, `answersNotes` целы».
  - «кадр отброшен, если за время запроса»: (а) `answersDraft` открыт, (б) `answersState.reply` открыт, (в) `answersBusy` стоит, (г) `answersEnding` стоит, (д) `answersSeq` сдвинут. Во всех `answersState.frame` прежний объект; в (а) и (б) `hint` больше не `refreshing…`.
  - «при `answersBusy` или `answersEnding` запрос не уходит».
  - «ошибка запроса — в `hint`, кадр прежний».
  - «`answersKeydown` с Ctrl+KeyR: `preventDefault`, вернул `true`, `refreshAnswers` вызвана раз; с `repeat: true` — ни разу; с Shift или Alt — не вызвана».
- [ ] **Step 2:** `npm test` — новые красные.
- [ ] **Step 3: `refreshAnswers()`.** Отказ при `answersBusy || answersEnding`. `const seq = ++answersSeq`, `hint: 'refreshing…'`, `render()`, запрос `answers_frame` через `frameArgs(id, CONFIG.answersIncludeSeen)`. `seq` сдвинут или состояния нет — выйти. Открыто поле, уходит ответ или закрытие — кадр отбросить, снять только свой `refreshing…`. Иначе `withDrafts(initialState(frame))`, `render()`, при смене `id` или `version` — `answersPanel.scrollTop = 0`. `loadingState` и `closeDraft` не звать.
- [ ] **Step 4: ветка в `answersKeydown`** после веток `answersDraft` и `reply`: один Ctrl или Cmd плюс `KeyR`, по `e.code`. Общая ветка `KeyR` ниже не меняется (сторож — `test/waiting-line.test.js`).
- [ ] **Step 5: подсказки.** `KEYS_ACT = 'q seen · w close · e window · ^R refresh'`; подпись `KeyR` — `Waiting sessions, refresh in answers`. Поправить тесты, сверяющиеся с этими строками.
- [ ] **Step 6: правило** в `answers-mode.md` (почему не `openAnswers` и не «Loading…», когда кадр отбрасывается), строка в `hotkeys-and-tray.md` у `^R`, счёт правил и «обновление по `^R`» в указателе `AGENTS.md`.
- [ ] **Step 7:** `npm test` зелёный. Коммит `feat(answers): Ctrl+R обновляет открытый кадр`.

### Task 2: повтор вопросов под длинным текстом

**Files:**
- Modify: `frontend-src/picker-answers.js` (`render`)
- Modify: `sessions.html` (CSS, `renderAnswers`, `applyAnswers`, `writeReply`)
- Modify: `docs/rules/answers-mode.md`, `AGENTS.md`
- Test: `test/picker-answers.test.js`, `test/answers-again.test.js` (новый), мок в `test/answers-page.test.js`

**Interfaces:**
- Produces: узел `<div class="ans-again">…</div>`; `function syncAgain()`; `function shownQuestions()` → элемент, в котором искать `.ans-q.current` и `.ans-line`.

- [ ] **Step 1: падающие тесты `render`:**
  - `choices` с `message`: `.ans-again` ровно один, стоит после `ans-msg` и после `ans-anns`; внутри те же `data-q`/`data-letter`, `ans-line` с `ans-send` и `hint`; `ans-keys` внутри нет; выбранный вариант `picked` в обеих копиях.
  - `dialog` с `message`: в `.ans-again` есть `data-option`.
  - без `message`, с пустым, в `review` и `none` — `ans-again` нет.
- [ ] **Step 2: падающие тесты страницы** (`vm`, узлы-заглушки с `offsetTop`, `clientHeight`, `scrollTop`):
  - `syncAgain`: верх вопросов 30, верх повтора 900, высота панели 600 → `hidden === false`; верх повтора 620 → `hidden === true`; спрятанный повтор меряется заново (перед чтением `offsetTop` снят `hidden`).
  - `shownQuestions`: `scrollTop` 0 → `answersBody`, даже если начало повтора уже видно; `scrollTop` 400, верх повтора 900, высота 600 → повтор; `scrollTop` 100 при том же → `answersBody`; повтор спрятан → `answersBody`.
  - `applyAnswers` и `writeReply` берут `.ans-q.current` и `.ans-line` из `shownQuestions()`.
- [ ] **Step 3:** `npm test` — новые красные.
- [ ] **Step 4: `render`.** Вопросы и строка ответа собираются в одну строку и идут на прежнее место и в `.ans-again`; `hint` в повторе последним. Порядок прежних узлов не меняется.
- [ ] **Step 5: `syncAgain()`.** Условие показа: `again.offsetTop - answersPanel.clientHeight > first.offsetTop`, где `first` — первый `.ans-q` в `answersBody`. Узел рисуется **видимым** и прячется после замера: спрятанный при каждой перерисовке укоротил бы панель, и браузер сдвинул бы прокрутку вверх. Звать в `renderAnswers` сразу после записи разметки и из `ResizeObserver` на `answersPanel` и `answersBody` (размер окна, Ctrl+=).
- [ ] **Step 6: `shownQuestions()`.** Повтор — если он не спрятан, `first.offsetTop < answersPanel.scrollTop` и его верх выше нижнего края панели; иначе `answersBody`.
- [ ] **Step 7: CSS** `#answers .ans-again`: отступ и верхняя граница, как у `.ans-msg`. В `answersTextNodes` ничего не менять: повтор стоит последним, смещений цитат не двигает, и Alt+Q работает и в нём.
- [ ] **Step 8: правило** в `answers-mode.md` (условие показа, почему рисуется видимым, какая копия главная), счёт правил и «повтор вопросов» в `AGENTS.md`.
- [ ] **Step 9:** `npm test` зелёный. Коммит `feat(answers): вопросы повторяются под длинным текстом`.

### Проверка

- [ ] В браузере (chrome-devtools) на `sessions.html` с заглушкой `invoke` и кадром `choices` с текстом в 3 экрана: повтор внизу; `a` внизу не сдвигает прокрутку; Ctrl+= и смена высоты окна показывают и прячут повтор; `r` внизу открывает поле под нижней строкой ответа; короткий текст — повтора нет.
