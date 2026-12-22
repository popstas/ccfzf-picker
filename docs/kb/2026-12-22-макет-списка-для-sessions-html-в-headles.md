---
kind: fact
tags: [test, frontend]
by: d04a601c-ef15-4255-a4fc-7b63d4774193
date: 2026-12-22
source: ccfzf-picker#189
---
Макет списка для sessions.html в headless: poll_now -> {state:{generated, sessions}}, у живой сессии Claude нужны id, kind, live, pid - без любого validateState отбрасывает весь опрос и список пуст без ошибки в консоли (причина в переменной страницы error).
