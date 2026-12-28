---
kind: fact
tags: [windows, focus]
by: 69a86998-3c1a-4daf-9823-88d75db6a589
date: 2026-12-29
source: ccfzf-picker#310
---
Свёрнутое окно Tauri на Windows остаётся is_visible=true, а set_focus в tao его не поднимает (фокусирует только несвёрнутое) и ShowWindow из повторного show() не зовётся. Перед set_focus звать unminimize: он возвращает прежние место и размер.
