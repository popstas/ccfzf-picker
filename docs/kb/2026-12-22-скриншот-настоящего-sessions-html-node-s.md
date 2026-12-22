---
kind: fact
tags: []
by: fa7a0f6f-7809-45bd-a4a6-9b692fe5204b
date: 2026-12-22
source: ccfzf-picker#183, ccfzf-picker#184
---
Скриншот настоящего sessions.html: node scripts/prepare-frontend.js, копия frontend/ в scratchpad, mock.js (подставной __TAURI__) первым скриптом в head index.html, раздать python3 -m http.server --bind 127.0.0.1 - браузер chrome-devtools не видит file:// этой машины. ERR_CONNECTION_REFUSED на 127.0.0.1 (chrome-devtools ходит в браузер по --browser-url, не в местный) - сеть не открывать, в состоянии живые сессии: взять ~/.cache/ms-playwright/chromium_headless_shell-*/*/chrome-headless-shell с --no-sandbox и --remote-debugging-port, управлять по CDP из node (WebSocket встроен). Состояние подать вызовом слушателя 'state' с {payload:{state}}; в нём нужен generated (число), иначе список пуст с 'generated is not a number'; тему отдавать ключом theme из load_config, одного window.__THEME__ мало.
