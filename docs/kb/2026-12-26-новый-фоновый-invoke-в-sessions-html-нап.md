---
kind: fact
tags: [test]
by: 8509105a-1348-4df7-8dc0-69b83f9bb50a
date: 2026-12-26
source: ccfzf-picker#253
---
Новый фоновый invoke в sessions.html (например poll_now после отправки) роняет чужие тесты test/answers-*.test.js: заглушки invoke там синхронно бросают на незнакомую команду (assert или plain(args) от undefined), а настоящий Tauri отдаёт отклонённый промис. Добавить в заглушку ветку на эту команду.
