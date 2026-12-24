---
kind: fact
tags: [answers, screenshot, test-stand]
by: af12c55c-aaee-4ffc-87ba-330b5b285c14
date: 2026-12-24
source: PR #215
---
Снимок окна Answer без Windows: копия sessions.html рядом с frontend-src/* и скриптом-заглушкой window.__TAURI__ (label answers, answers_frame, poll_now), открыть file:// в chrome-headless-shell из ~/.cache/ms-playwright (--no-sandbox) и по CDP из Node подменить платформу на Win32 (Emulation.setUserAgentOverride) - иначе режим ответов не открывается. Сессиям в заглушке нужны mtime, kind и pid, не то poll отбрасывается. chrome-devtools MCP здесь для этого не годится: его браузер не видит ни /tmp, ни 127.0.0.1.
