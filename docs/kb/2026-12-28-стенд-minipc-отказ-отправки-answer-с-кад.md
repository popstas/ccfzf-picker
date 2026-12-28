---
kind: fact
tags: []
by: bab0b8d4-337a-410d-b55a-2bd717ba76d7
date: 2026-12-28
source: PR #301
---
Стенд minipc, отказ отправки Answer с кадра entry=live: открыть Answer при пустом поле, занять поле claude-wt session type через stand.sh и сразу жать Send - тихий такт (5 с) переводит кадр на пункт истории. Очистить поле: wezterm cli send-text Ctrl+U с WEZTERM_UNIX_SOCKET=gui-sock-<pid>. Тело вида для доски видно по CDP Network (ipc answer_window); /claude-wt/slots на стенде 404.
