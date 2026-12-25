---
kind: fact
tags: [memory, state]
by: 54105924-80eb-4184-b2f3-6b9381a72ae9
date: 2026-12-25
source: ccfzf-picker#227
---
Память renderer от событий state меряется на Linux-стенде (headless Chromium, mock __TAURI__, private_* из smaps_rollup до сборки мусора): Ask за 400 обновлений на 585 сессиях 112 МБ против 42 без рассылки. Время показа Ask и Answer определяет regroup (30-50 мс на вызов с группировкой), а не разбор JSON снимка (2-3 мс); с 25.12 в этих окнах regroup список не группирует.
