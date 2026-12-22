---
kind: fact
tags: [test, frontend]
by: 9ad4ff79-f8f6-41cb-bcb4-dae898e904b9
date: 2026-12-22
source: ccfzf-picker#177
---
Режим ответов в headless-проверке (chrome-headless-shell по CDP) включается только с userAgent и platform Windows: Emulation.setUserAgentOverride с platform Win32, иначе answersHere() ложно и picker-mode answers ничего не рисует. Кадры даёт подставной invoke('answers_frame'), вход - вызов обработчика listen('picker-mode') с payload answers; клавиши - dispatchEvent keydown на #search.
