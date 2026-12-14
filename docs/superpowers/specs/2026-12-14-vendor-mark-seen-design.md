# Mark seen / Mark unread у codex и agy

Решение Стаса 2026-12-14: отметки нужны и у сессий codex и agy, не только у Claude.

## Сейчас

Пункты «Mark seen» / «Mark unread» в `^K`, Shift+клик и клавиша `d` спрашивают `agentUpdated` (`session-actions.js`, `availableActions`). `frontend-src/session-list.js` обнуляет его у любой записи агента с непустым `source`. Правило писалось под записи Claude, собранные из хвоста транскрипта (`source: "transcript"`). Codex всегда приезжает с `source: "codex"`, agy без файла хука - с `source: "agy"`, и пунктов у них нет.

## Что делаем

- `agentUpdated` равен нулю только у `source: "transcript"` и у записи без `updated`. У остальных - `updated`.
- У codex и agy без хука `updated` - время журнала сессии. Отматывать есть что: кружок у них уже гаснет по этому времени (`agentSeen`).
- Claude из транскрипта не меняется: пунктов по-прежнему нет.
- Строка без времени (`updated` 0 или нет `agent`) пунктов не получает.

## Не делаем

- windows11-manager и ccfzf не трогаем: `markSessionUnread` берёт запись codex и agy из дампа (`withVendorAgents`). Вживую это проверяется после выкатки.

## Подходы

1. **Выбран:** обнулять только `transcript`. Одно условие, тот же признак, что у `knowsContext`.
2. Хук-файл состояния для codex в ccfzf: второй источник состояния ради пункта меню.
3. Пункты всем, и Claude из транскрипта: отменяет прежнее решение, об этом не просили.
