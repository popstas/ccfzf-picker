---
kind: fact
tags: []
by: a9c670fc-25c3-4ac5-a405-f8d26ee15448
date: 2026-12-27
source: ccfzf-picker#291
---
Chrome/WebView2: window.getSelection() отдаёт и выделенное внутри textarea в фокусе. Сторож «протяжка, а не клик» после textarea.focus() проглатывает клик, если в поле что-то выделено - читать выделение до возврата фокуса.
