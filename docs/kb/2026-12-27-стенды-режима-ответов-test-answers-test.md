---
kind: fact
tags: [answers, test]
by: 682561d7-7689-411c-b0f3-0d98c22ad7d6
date: 2026-12-27
source: ccfzf-picker#285
---
Стенды режима ответов (test/answers-*.test.js) вырезают функции из sessions.html по списку имён: новый помощник, объявленный в странице, роняет десятки тестов с ReferenceError. Чистую функцию без DOM класть в frontend-src/picker-answers.js - стенды берут модуль целиком.
