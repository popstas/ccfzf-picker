---
kind: fact
tags: [snooze, windows11-manager]
by: a016cad4-00b2-489a-a46d-23230cb32529
date: 2026-12-29
source: ccfzf-picker#325
---
wakes в claude-cache-warn и прошедший at: windows11-manager мигает кнопкой сразу и до at + 3600 с (snoozeWakeDue в src/claude-wt/taskbar-helpers.js), focusedAt не проверяет; отложенной считает только запись с at в будущем (snoozedIds в src/mqtt/taskbar.js). Поэтому досрочное пробуждение - это тот же id с at = сейчас, отдельного сигнала не нужно. Проверено чтением кода 29.12.
