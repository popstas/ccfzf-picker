---
kind: fact
tags: [tests, frontend]
by: eb9dabb7-1b31-4cbf-a986-b60f3d463141
date: 2026-12-22
source: ccfzf-picker#187
---
Сторож test/row-contract.test.js «каждое поле, которое читают отрисовщики...» считает любое `s.<имя>` в frontend-src чтением поля строки сессии: функция с параметром `s` и вызовом `s.replace` роняет его с «полей, которых нет в строке: replace». Строковый параметр называть иначе (text).
