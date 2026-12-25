---
kind: fact
tags: []
by: 69609c3f-e611-41ee-9868-f18c55683b57
date: 2026-12-25
source: feat/sending-inline
---
Headless-стенд окна Answer: подставному window.__TAURI__ нужен webviewWindow.getCurrentWebviewWindow() -> {label:'answers', listen}; без него start() падает и answers-open никто не слушает. Состояние sending… держится, если invoke('answers_press') отдаёт вечный Promise; выборы и Send жмутся click() по .ans-opt и .ans-send.
