---
kind: fact
tags: [stand, minipc]
by: 01e5cf58-c1e7-4be0-981e-e72b7fc7d1ac
date: 2026-12-26
source: ccfzf-picker#269
---
Стенд minipc: Win+D в проверке сворачивает дашборд сессий на первом виртуальном столе, а T/home.ps1 свёрнутый Chrome не разворачивает (пишет 'chrome not touched: 1 windows'). Не жать Win+D; свернул - ShowWindow(hwnd, 9) и проверить свежим снимком, что 'обновлено' идёт.
