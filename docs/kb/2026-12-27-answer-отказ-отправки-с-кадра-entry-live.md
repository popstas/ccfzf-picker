---
kind: fact
tags: [answers, status, minipc]
by: bab0b8d4-337a-410d-b55a-2bd717ba76d7
date: 2026-12-28
source: PR #301
---
Answer: отказ отправки с кадра entry=live («поле ввода не пустое») приходит вместе с кадром kind=none, панель коротка и браузер прижимает прокрутку к началу; тихий кадр через ~0,3-1 с возвращает вопросы уже пунктом истории (entry = id, не live). Место чтения держит failed.top (sendAnswers), возвращает quietAnswers; причину переносит метка failed из onResult.
