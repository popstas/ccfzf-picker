---
kind: fact
tags: []
by: 96fd057d-8075-4fac-98c5-c67c3b17ad3e
date: 2026-12-26
source: feat/task-status-list
---
Снимок списка сессий sessions.html без Windows: заглушка invoke отвечает на poll_now объектом {state: {ok, generated: <epoch>, sessions}}. Без обёртки state или без generated строк нет (validateState), а окно пишет No local sessions.
