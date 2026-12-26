---
kind: fact
tags: [answers]
by: 322a85bb-9358-4400-a676-cd5605740a5d
date: 2026-12-26
source: popstas/ccfzf-picker#238
---
Страницу Answer из лога сессии (Ctrl+Up) кадром строит сама страница: frontend-src/answers-log.js logFrame переносит из кадра менеджера только перечисленные поля. Новый признак кадра (как closed) без правки logFrame на таких страницах пропадает, и клавиши ведут себя как у обычной сессии.
