---
kind: fact
tags: [test, ui-state]
by: acab74a0-5d31-4b19-9d2f-a59f4c4e3fed
date: 2026-12-28
source: ccfzf-picker feat/card-view
---
Новое верхнее поле ui.json: в test/ui-state.test.js список UI_KEYS позиционный (новый ключ - только в конец), а стендам saveUi/regroup в row-contract и answers-*.test.js поле нужно добавить в ctx - иначе ReferenceError в десятках тестов.
