---
kind: fact
tags: [answers, screenshot, test-stand]
by: d64c6d09-c7f5-477b-a8b9-c6ab50591e7e
date: 2026-12-25
source: ccfzf-picker#221
---
Снимок окна Answer в headless-стенде: чтобы в шапке была строка сессии с величинами (а не запасная «имя · state»), poll_now должен отдать state с числовым generated; тема задаётся эмуляцией prefers-color-scheme (Emulation.setEmulatedMedia), а не window.__THEME__ - конфиг theme: system его перекрывает.
