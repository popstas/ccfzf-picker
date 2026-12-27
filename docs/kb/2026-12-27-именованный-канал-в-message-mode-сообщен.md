---
kind: fact
tags: [windows, pipe]
by: 09d976e2-b3ad-478a-9337-e4b3a5a2a5be
date: 2026-12-27
source: ccfzf-picker feat/view-window
---
Именованный канал в message mode: сообщение длиннее буфера читается ошибкой, а клиент ещё пишет остаток. Сервер, ответивший и ждущий FlushFileBuffers, и клиент запирают друг друга - надо сразу DisconnectNamedPipe. cfg(windows)-тесты гоняются только на Windows (minipc): popstas-pc это WSL, зависание там не видно.
