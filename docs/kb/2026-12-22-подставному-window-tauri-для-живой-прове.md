---
kind: fact
tags: [test, frontend]
by: 78982788-bfc0-4821-931f-d8576d5a9146
date: 2026-12-22
source: ccfzf-picker#178
---
Подставному window.__TAURI__ для живой проверки sessions.html в headless-Chrome мало core.invoke и event.listen: без window.getCurrentWindow() (удобно Proxy, где каждый метод отдаёт resolved Promise) start() падает на деструктуризации и список остаётся пустым.
