---
kind: fact
tags: [test, frontend]
by: 71b52266-8918-4536-9953-9514014a77aa
date: 2027-01-01
source: ccfzf-picker#360
---
Снимок списка sessions.html с заглушкой __TAURI__: состояние слушается событием state-<ROLE> (state-picker), не state; у state обязательны generated числом и pid числом у live-строки Claude (ccfzf шлёт 0), иначе весь ответ отброшен с текстом в статуслайне; неизвестные команды отдавать null, а /chat|message|letter/ - {error}. Функция из session-glyph.js, не внесённая в список const {...} = window.SessionGlyph, роняет отрисовку только в окне - тесты строк подставляют функции сами.
