---
kind: fact
tags: [answers, test-stand]
by: 0758fad9-f189-46ae-8488-eb74bfe06d97
date: 2026-12-28
source: ccfzf-picker#304
---
Headless-стенд Answer без разбора путей: вывод node scripts/prepare-frontend.js (плоский frontend/) плюс mock.js перед первым <script>. Если window.__TAURI__.window.getCurrentWindow() отдаёт label answers и isVisible() true, страница открывает Answer сама, событие answers-open слать не нужно. Мышь и клавиши с Shift — CDP Input.dispatch*Event с modifiers: 8.
