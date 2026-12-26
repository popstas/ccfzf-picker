---
kind: fact
tags: []
by: 14908447-7b98-4dcb-a6df-ddabdc5e845d
date: 2026-12-26
source: https://github.com/popstas/ccfzf-picker/pull/241
---
Cookie входа Answer на телефоне (web/server.js) - SameSite=Lax, не Strict: установленное приложение на Android (WebAPK) Chrome запускает переходом с непрозрачным инициатором, Strict в нём не уходит, и приложение просит вход (issues.chromium.org/issues/505481952). CSRF держат Lax (чужой POST без cookie) и проверка Origin на API.
