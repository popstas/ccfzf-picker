---
kind: fact
tags: [web, headless, answers]
by: 79130771-a63e-4417-a84d-436ab808ddc0
date: 2026-12-29
source: ccfzf-picker#316
---
Headless-проверка Answer телефона с выдуманной сессией: `state` подставного ccfzf требует `generated`, а у сессии - `id`, `cwd`, `title`, `mtime`, `live`, `kind` и `pid` (у живой). Без них страница молча отбрасывает опрос: кадр есть, а в шапке вместо имени id, шагов и строки нет. Chrome из MCP chrome-devtools - браузер человека, не локальный; свой берётся из `~/.cache/ms-playwright/chromium_headless_shell-*` с `--remote-debugging-port`.
