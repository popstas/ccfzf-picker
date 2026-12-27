---
kind: fact
tags: [minipc, answers, test]
by: 682561d7-7689-411c-b0f3-0d98c22ad7d6
date: 2026-12-27
source: ccfzf-picker#285
---
Стенд minipc, тестовая сессия для Answer: кадр с вариантами получается, только если в ответе есть строка не короче 20 букв и цифр перед вопросом (метки для узнавания ответа на экране, hooks/choices.py), иначе это review. Дочерняя haiku не выполняет задание, пока head не назовёт свой sessionId и не скажет, что это её задача. Ответ Answer замерять по CDP: кадр - answersState.frame, конец хода - mtime <id>.state.json на машине сессий.
