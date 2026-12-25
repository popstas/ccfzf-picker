---
kind: fact
tags: [answers, test-stand]
by: 65fcf310-ff2b-4742-aecd-271edb63b13f
date: 2026-12-25
source: ccfzf-picker#223
---
Проверка кликов Answer в headless-стенде: поле комментария (Alt+Q) открывается только с notesOk: true в кадре; клавиши жать CDP Input.dispatchKeyEvent (синтетический keydown на document поле ответа не открывает); буфер читать после Browser.grantPermissions clipboardReadWrite; в заглушке не объявлять top-level const invoke - страница падает на дубле объявления
