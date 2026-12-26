---
kind: fact
tags: [stand, minipc]
by: 01e5cf58-c1e7-4be0-981e-e72b7fc7d1ac
date: 2026-12-26
source: ccfzf-picker#269
---
Стенд minipc: из скрипта T/it.sh не запускать пикер через Start-Process -RedirectStandardError - он наследует stand\it.log, держит его занятым, и следующие T/it.sh молча не выполняются. Пикер с переменной окружения или логом (CDP, stderr) запускать своей задачей планировщика (schtasks /create /tn stand-debug /tr <cmd-файл> /it /ru popstas), после проверки удалить.
