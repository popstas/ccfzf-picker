---
kind: fact
tags: [test-stand, headless]
by: 3f312412-93e7-44fb-a58a-bb1a9b280040
date: 2026-12-28
source: ccfzf-picker#308
---
Статический стенд под chrome-devtools MCP: страницу он всё же открывает, если отдать её локальным http-сервером на внешнем интерфейсе и идти по сетевому имени машины, а не по localhost. В подставном invoke poll_now отвечает {rev, state}, а chat_messages - {pairs: []}: с голым state или null список сессий и подсказки в Answer молча пустые.
