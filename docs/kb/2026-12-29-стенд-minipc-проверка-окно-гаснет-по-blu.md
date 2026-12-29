---
kind: fact
tags: [stand, blur, focus]
by: f36ae606-a036-4595-9a91-fdb9977d48df
date: 2026-12-29
source: ccfzf-picker#320
---
Стенд minipc, проверка «окно гаснет по blur»: не уводить фокус связкой одиночный Alt + SetForegroundWindow из своего скрипта - у окна, открытого без фокуса (focus: false) и поднятого хоткеем, оно так гаснет через раз. Брать настоящее действие: клик мышью мимо (SetCursorPos + mouse_event) или Alt+Tab - гаснет всегда. Зон FancyZones на minipc нет: /claude-wt/zone-rect отвечает ENOENT editor-parameters.json.
