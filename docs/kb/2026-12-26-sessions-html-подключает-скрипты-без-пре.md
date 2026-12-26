---
kind: fact
tags: [test, frontend]
by: f4db1da5-9515-4c93-adc8-34113e51e354
date: 2026-12-26
source: ccfzf-picker#262
---
sessions.html подключает скрипты без префикса frontend-src/: копия страницы для headless-проверки по file:// требует <base href=".../frontend-src/"> и флаг --allow-file-access-from-files. Локальный браузер - ~/.cache/ms-playwright/chromium_headless_shell-*; браузер chrome-devtools MCP удалённый и локальных файлов не видит.
