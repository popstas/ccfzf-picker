# Кнопка «разрешить» в Answer - план

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** В один клик отправить команду из вопроса в названную сессию и ответить `a`.

**Architecture:** Чистые функции и разметка - `frontend-src/picker-answers.js`; два вызова менеджера и состояние кнопки - `sessions.html`. Rust и менеджер не меняются.

**Tech Stack:** JS без зависимостей, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-25-answer-allow-design.md`

## Global Constraints

- Видимое человеку - по-английски, комментарии и доки - по-русски (`docs/rules/language.md`).
- В `.ans-qtext` нет новых текстовых узлов: их читают цитаты Alt+Q. Текст подсказки - атрибутами и `attr()` в CSS.
- Всё из текста агента в разметку - через `esc`.
- Неясная отправка не повторяется (`docs/rules/answers-mode.md`).
- Прочитать `docs/rules/answers-mode.md` до правки.

## Review Focus

- Блок кода с `<`, `&`, кавычками и переводами строк уходит ровно таким, каким написан (задача 1).
- Два вопроса и два блока: команда каждого - в свою сессию (задача 1).
- Двойной клик и клик после `sent` не печатают команду второй раз (задача 2).
- Человек ушёл Tab'ом, пока команда отправлялась: чужой кадр не отвечен, есть уведомление (задача 2).
- Цель показывает диалог, занята не Claude Code или закрыта: ничего не отправлено, `a` не выбрана (задача 2).

### Task 1: Кто получает кнопку и как она выглядит

**Files:**
- Modify: `frontend-src/picker-answers.js` (рядом с `namesHtml`, `render`, экспорт), `sessions.html:50-57,132-136`
- Test: `test/answers-allow.test.js` (новый); поправить ожидания `ans-own`/`ans-ask` в `test/picker-answers.test.js`, `test/answers-clarify.test.js`, `test/answers-page.test.js`

**Interfaces - Produces:**
- `allowsOf(frame, sessionOf) -> [{ n, name, target, command }]`, `target` - id сессии.
- `allowRefusal(frame, target) -> string` - `''`, если в кадр цели можно печатать.
- `allowAnswered(state, n, notes) -> { state, handled, send? }`, `notes` - как у `onClick`, до `notesFor`.
- `render(..., { allowed })`: `allowed(allow) -> '' | 'busy' | 'done' | 'fail' | 'unclear'`, умолчание - `() => ''`.

- [ ] **Step 1: Тесты `allowsOf`**

```js
const live = { x: 'id-x', y: 'id-y' };
const sessionOf = n => live[n] || null;
const q = (n, name, over = {}) => ({ n, text: `Вставить строку ниже в окно @${name}? (ок)`, options: [{ letter: 'a', text: 'Да' }, { letter: 'b', text: 'Нет' }], ...over });
const frame = (questions, message, over = {}) => ({ kind: 'choices', id: 's1', version: 'v1', notesOk: true, questions, message, ...over });
const block = s => '```\n' + s + '\n```';

test('один вопрос и один блок', () => assert.deepStrictEqual(
  allowsOf(frame([q(248, 'x')], `Вопросы 1-1\n\n${block('a <b> & "c"\nвторая')}\n\nРазрешаешь?`), sessionOf),
  [{ n: 248, name: 'x', target: 'id-x', command: 'a <b> & "c"\nвторая' }]));
test('два вопроса - блоки по порядку; закрытая сессия пары не сдвигает', () => {
  const two = [q(1, 'x'), q(2, 'y')];
  const text = `${block('one')}\n${block('two')}`;
  assert.deepStrictEqual(allowsOf(frame(two, text), sessionOf).map(a => [a.target, a.command]), [['id-x', 'one'], ['id-y', 'two']]);
  assert.deepStrictEqual(allowsOf(frame(two, text), n => (n === 'y' ? 'id-y' : null)).map(a => [a.n, a.command]), [[2, 'two']]);
});
test('кнопки нет', () => {
  const none = (qs, msg = block('cmd'), over) => assert.deepStrictEqual(allowsOf(frame(qs, msg, over), sessionOf), []);
  none([q(1, 'x', { text: 'Вставить в @x?' })]);                       // нет (ок)
  none([q(1, 'x', { text: 'Закрыть @x? (ок)' })]);                     // не про вставку
  none([q(1, 'x', { text: 'Вставить в @x или @y? (ок)' })]);           // две сессии
  none([q(1, 'x', { options: [{ letter: 'b', text: 'Нет' }] })]);      // нет варианта a
  none([q(1, 'x')], `${block('1')}\n${block('2')}`);                   // блоков больше
  none([q(1, 'x')], 'без блока, только `код`');
  none([q(1, 'x')], '```\nобрезано…');
  none([q(1, 'x')], block('cmd'), { readOnly: true });
  none([q(1, 'x')], block('cmd'), { id: 'id-x' });                     // сама себе
  none([q(1, 'x')], block('  '));                                      // пустая команда
});
```

- [ ] **Step 2: Прогон - падает** (`node --test test/answers-allow.test.js`, `allowsOf is not a function`)
- [ ] **Step 3: Реализовать `allowsOf`.** Имена - по `QUESTION_RE` и `splitTail`, как в `namesHtml` (общий код вынести, а не скопировать). Блоки - из готовой разметки, чтобы ушло то, что показано: `markdown(message)`, `/<code>([^<]*)<\/code><\/pre>/g`, `unesc`, `trim`.
- [ ] **Step 4: Тесты `allowRefusal` и `allowAnswered`**

```js
test('allowRefusal', () => {
  const ok = [{ kind: 'review', notesOk: true }, { kind: 'none', reason: 'агент работает', notesOk: true }, { kind: 'choices', notesOk: true }];
  for (const f of ok) assert.strictEqual(allowRefusal({ id: 't', ...f }, 't'), '');
  assert.strictEqual(allowRefusal({ id: 't', kind: 'dialog' }, 't'), 'a dialog is open');
  assert.ok(allowRefusal({ id: 't', kind: 'none', reason: 'окна нет' }, 't'));
  assert.ok(allowRefusal({ id: 't', kind: 'review', notesOk: true, readOnly: true, reason: 'окна нет' }, 't'));
  assert.ok(allowRefusal({ id: 'other', kind: 'review', notesOk: true }, 't'));
});
test('allowAnswered: последний вопрос - отправка, иначе отметка и следующий', () => {
  const one = allowAnswered(initialState(frame([q(248, 'x')], '')), 248, []);
  assert.deepStrictEqual(one.send.picks, [{ n: 248, letter: 'a' }]);
  const two = allowAnswered(initialState(frame([q(1, 'x'), q(2, 'y')], '')), 1, []);
  assert.strictEqual(two.send, undefined);
  assert.deepStrictEqual([two.state.picks, two.state.current], [[{ n: 1, letter: 'a' }], 2]);
  const again = allowAnswered({ ...initialState(frame([q(1, 'x')], '')), picks: [{ n: 1, letter: 'b' }] }, 1, []);
  assert.deepStrictEqual(again.send.picks, [{ n: 1, letter: 'a' }], 'прежний b заменён');
});
```

- [ ] **Step 5: Реализовать обе** через `choose`, `onKey(…, 'Enter')`, `reasonText`.
- [ ] **Step 6: Тест разметки:** в `.ans-qtext` порядок `.ans-allow`, `.ans-own`, `.ans-ask` внутри одного `<span class="ans-acts">`; у кнопки `data-q="248"`, `aria-label="Send the command to @x and answer 248a"`, у подсказки `data-to="Send to @x, then answer 248a"` и `data-command` с экранированной командой; состояние `allowed` - классом кнопки; текст `.ans-qtext` без тегов равен тексту вопроса; без кандидатов `ans-allow` в разметке нет; нет ни одной кнопки - нет и `ans-acts`.
- [ ] **Step 7: Разметка и CSS.** Три SVG, `fill="none" stroke="currentColor" stroke-width="1.5"`, концы и стыки `round`, высота `1em`, ширина - ширина viewBox / 16 em:

```
щит      viewBox "1.75 0 12.5 16"  M8 2 13.5 4V8c0 3.1-2.3 5.1-5.5 6C4.8 13.1 2.5 11.1 2.5 8V4Z  +  m5.6 8 1.7 1.7 3.1-3.3
карандаш viewBox "1.25 0 13.5 16"  M2 14l.9-3.7 7.8-7.8a1.7 1.7 0 0 1 2.4 0l.4.4a1.7 1.7 0 0 1 0 2.4L5.7 13.1Z  +  m9.5 3.7 2.8 2.8
вопрос   viewBox "3.75 0 8.5 16"   M4.5 5.5a3.5 3.5 0 1 1 5.3 3C8.6 9.2 8 9.8 8 10.9  +  M8 14v0
```

`.ans-acts`: `inline-flex`, `gap: .7em`, `align-items: center`, `margin-left: .6em`, `vertical-align: -.15em`, `line-height: 0`; у кнопок внутри `padding: 0; margin: 0`. Правила видимости ✎ и `?` прежние, `::before` убрать. Щит: `--fg-dim`, `:hover` `--fg-strong`, `.busy` opacity .45, `.done` `--ok`, `.fail` и `.unclear` `--danger`.
Подсказка: `position: absolute` от `.ans-qtext`, `left: 0; top: 100%`, ширина до 620px и `max-width: 100%`, `max-height: 50vh` с прокруткой, `white-space: pre-wrap`, фон `--surface`, рамка `--border`; видна, пока мышь на кнопке или на ней самой, и при `:focus-visible`; в `.ans-again` - над вопросом (`bottom: 100%`).
- [ ] **Step 8: `npm test` зелёный, коммит** `feat: кнопка «разрешить» в вопросе Answer - разметка`

### Task 2: Клик

**Files:**
- Modify: `sessions.html` (`answersClick`, рядом с `sendAnswers`, `renderAnswers`)
- Test: `test/answers-allow.test.js`, стенд - как в `test/answers-clarify.test.js` (функции страницы в `vm`)

**Interfaces:**
- Consumes: всё из Task 1; `invoke('answers_frame', frameArgs(target, includeSeen))`, `invoke('answers_press', { body: pressBody({ id, version, entry?, picks: [], notes: command }, …) })`.
- Produces: `async function allowFromAnswers(n)`; `answersAllowed: Map`, ключ - `draftKey` кадра, `n`, `target` и `command`.

- [ ] **Step 1: Тесты страницы** (подменный `invoke` пишет вызовы):
  - `sent` → вызовы по порядку: `answers_frame` цели, `answers_press` цели с `notes: command, picks: []` и её `version`, `answers_press` исходной с `picks: [{ n: 248, letter: 'a' }]`.
  - два вопроса → третьего вызова нет, `a` отмечена, текущий - второй; кнопка первого `done`.
  - `refused`, `error: 'stale'`, отказ `allowRefusal`, ошибка `answers_frame` → `picks` пусты, подсказка `@x: <причина> - nothing sent`, состояние `fail`, повторный клик шлёт заново.
  - `unclear` и таймаут `answers_press` → `picks` пусты, состояние `unclear`, подсказка `@x: check its window - the command may have been sent`; повторный клик ничего не шлёт.
  - ошибка `answers_press` с `status <код>` в тексте → как отказ.
  - второй клик двойного (`detail: 2`) и клик при `answersBusy` → ничего не шлют; клик по `done` → только ответ `a`, команда не уходит.
  - пока шёл `answers_press` цели, кадр сменился → исходной ничего не ушло, `showNotice('sent to @x; 248a is not answered')`.
  - открыто поле комментария (`answersDraft`) → клик ничего не шлёт.
- [ ] **Step 2: Прогон - падает**
- [ ] **Step 3: Реализовать `allowFromAnswers`.** На время отправки `answersBusy = { id, version, entry }` исходного кадра (держит выборы и `sendAnswers`), снять до `applyAnswers(allowAnswered(…))`. Пара берётся из `allowsOf` по кадру на экране в момент клика.
- [ ] **Step 4: `npm test` зелёный**
- [ ] **Step 5: Доки:** `README.md` и `README_ru.md` (парой), `docs/interface.md`, правило в `docs/rules/answers-mode.md` (условия, порядок «сначала команда, потом ответ», запрет повтора, почему подсказка без текстового узла).
- [ ] **Step 6: Снимок** в headless-стенде (`claude-wt kb search снимок Answer`), 900×640: ряд кнопок ровный, подсказка внутри окна в обеих копиях вопросов.
- [ ] **Step 7: Коммит** `feat: щит в Answer отправляет команду и отвечает a`, пуш, PR

### Task 3: Деплой на Windows и мак

- [ ] Выкатить ветку на nb и мак (скилл claude-wt, «Деплой после правок»).
- [ ] Вживую на nb, после 30 с простоя Стаса: тестовая сессия задаёт вопрос с `@другая-тестовая` и безобидной командой; клик - команда пришла в неё одним сообщением, в исходную пришло `1a`. То же с целью посреди хода. То же с непустым полем цели: ничего не ушло, `a` не выбрана.
- [ ] Мерж `claude-wt deploy merge`, цели обратно на `master`.
