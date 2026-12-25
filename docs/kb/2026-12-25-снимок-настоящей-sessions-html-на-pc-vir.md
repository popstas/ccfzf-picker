---
kind: fact
tags: [test, frontend]
by: 1ecfff02-9749-477b-bf15-4e92398d26f4
date: 2026-12-25
source: feat/send-focus
---
Снимок настоящей sessions.html на pc-virt: скопировать sessions.html и frontend-src/*.{js,css} в один каталог (из корня репо скрипты не грузятся), chrome-headless-shell из ~/.cache/ms-playwright с --no-sandbox (только локальный файл), подменить window.__TAURI__ и navigator.platform=Win32, кадр открыть обработчиком listen("answers-open") при label окна answers.
