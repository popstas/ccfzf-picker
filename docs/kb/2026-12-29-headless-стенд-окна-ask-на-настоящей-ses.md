---
kind: fact
tags: [headless, test-stand]
by: daeb0fcd-b4c6-4866-96c9-90d38577760c
date: 2026-12-29
source: ccfzf-picker#318
---
Headless-стенд окна ask на настоящей sessions.html: подставному getCurrentWebviewWindow() дать label ask, после load позвать слушатель picker-ask с {payload:{cwd}}, list_skills вернуть {skills, mentions}, поле - #ask-text плюс событие input. В mock не объявлять const self: он затеняет window.self, и все модули frontend-src падают на деструктуризации.
