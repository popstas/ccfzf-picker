---
kind: fact
tags: [answers, test]
by: 6d0b8a73-306e-4b1e-907e-c81276451d8c
date: 2026-12-26
source: ccfzf-picker#237
---
Стенды режима ответов (test/answers-suggest.test.js и соседи) вырезают разводку полей из sessions.html куском от answersReply.addEventListener(input) до первого закрытия на отступе 2: новый слушатель ставить выше answersPanel.addEventListener, иначе он попадёт в их vm и упадёт на document.getElementById.
