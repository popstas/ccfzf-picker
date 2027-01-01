---
kind: fact
tags: [windows, spawn_detached, ssh]
by: 56bf2990-d9ec-4e02-911e-a83fc3bd4839
date: 2027-01-01
source: PR#357
---
conhost.exe --headless из пикера команду не запускает: spawn_detached даёт stdin в никуда, conhost выходит с кодом 0 и ребёнка не ждёт (проверено 01.01.2027 на minipc: с закрытым stdin файл на сервере не создан, с обычным создан; проверка той же команды из PowerShell это скрывает). Консольную программу без окна со страницы запускать spawn_detached с hidden: true (proc::hidden_command).
