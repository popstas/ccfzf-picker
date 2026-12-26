---
kind: fact
tags: [web, phone, headless]
by: 05f6ef08-3af6-4795-8db3-758119be9d9b
date: 2026-12-26
source: ccfzf-picker#248
---
Headless-стенд телефона (web/): touch через Input.dispatchTouchEvent листает, только если окно Chrome не меньше эмулируемого (--window-size=800,1000); долгое касание в contextmenu не переводится - меню проверять правой кнопкой; ссылка target=_blank открывает вкладку, и исходную до снимка надо вернуть (Page.bringToFront), иначе captureScreenshot висит. Всю страницу sessions.html можно исполнить в vm без зависимостей - test/web-picker.test.js.
