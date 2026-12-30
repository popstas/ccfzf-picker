---
kind: fact
tags: [snooze, web]
by: 0a1a08e0-4047-48a7-a290-ba180dfbf262
date: 2026-12-30
source: ccfzf-picker PR #344
---
advanceSnoozeNow в sessions.html бежит и на телефоне (web/), где snooze.json нет: shim.js отдаёт load_snooze {}, save_snooze - пустышка, а seen_session/unread_session уходят менеджеру по-настоящему. Всё новое там, что шлёт отметки по состоянию snooze, отсекать через onPhone(). И ещё: поле строки ccfzf --state видно странице только после проброса в buildSessionList (frontend-src/session-list.js), строки собираются по списку полей.
