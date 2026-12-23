---
kind: fact
tags: []
by: 9b9f4950-57be-4f5b-b9d5-57c9b2b02178
date: 2026-12-23
source: ccfzf-picker#199
---
Скриншот sessions.html без сервера и CDP: chrome-headless-shell из ~/.cache/ms-playwright с --no-sandbox --virtual-time-budget=4000 --window-size=900,760 --screenshot=out.png снимает file://.../index.html?theme=light&wide=1 прямо из копии frontend/; mock.js первым скриптом берёт тему и вид из location.search, состояние отдаёт слушателю 'state' через setTimeout.
