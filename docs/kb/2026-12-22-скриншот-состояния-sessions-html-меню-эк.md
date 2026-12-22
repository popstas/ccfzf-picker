---
kind: fact
tags: []
by: 12b465ef-9962-4f06-9b1e-3728f48b9569
date: 2026-12-22
source: popstas/ccfzf-picker#190
---
Скриншот состояния sessions.html (меню, экран после клавиш) можно снять без CDP и http-сервера: в копии frontend/ mock.js первым скриптом сам зовёт слушателя 'state' и шлёт keydown по таймерам, дальше chrome-headless-shell --no-sandbox --window-size=900,640 --virtual-time-budget=6000 --screenshot=x.png file://.../index.html. Живой строке состояния нужны kind 'session', live и числовой pid; перед Ctrl+S - ArrowDown, иначе выделен заголовок секции.
