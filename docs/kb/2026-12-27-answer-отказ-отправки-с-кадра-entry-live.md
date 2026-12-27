---
kind: fact
tags: [answers, status, minipc]
by: 5d2dbc81-b3b0-4771-b3bd-12c3d141176e
date: 2026-12-27
source: ccfzf-picker#296
---
Answer: отказ отправки с кадра entry=live приходит вместе с кадром kind=none, и тихий кадр через ~1 с берёт вопросы заново (mergeQuiet: терять нечего). Подсказку переносит только метка failed из onResult (та же сессия, нет нового ответа); прокрутка на этом пути прыгает в начало — так было и раньше.
