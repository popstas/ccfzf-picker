---
kind: fact
tags: [stand, codex, reopen]
by: 74589e26-a784-4cef-871a-b40710f8254b
date: 2027-01-01
source: PR#359
---
Живая проверка Reopen session: живую codex-сессию без окна даёт свой tmux-сокет на сервере с сессиями (tmux -L <имя> new-session -d -c <cwd из claudeWt.projects стенда> 'claude-wt agent codex --name <имя>', перед этим снять CLAUDE_CODE_SESSION_ID и CLAUDECODE) - строка придёт без tmux и без window. Убрать: claude-wt session end --session-id <id>.
