# Answer header Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Управление историей и текущей сессией из первой строки Answer.
**Architecture:** Переиспользовать команды Answer, меню списка и действия доски. ID брать из текущего кадра.
**Tech Stack:** Tauri, JavaScript, node:test.

## Task 1: Навигация
- [x] В test/picker-answers.test.js и test/answers-page.test.js проверить «10 of 11» без answer, клики 10/11 как Ctrl+↑/↓, 1/2 в [1 of 2 waiting] как Shift+Tab/Tab и new answer как Ctrl+R. Проверить границы, одиночный счётчик и тихое обновление с черновиком.
- [x] node --test test/{picker-answers,answers-page}.test.js должен показать падения новых проверок.
- [x] В frontend-src/picker-answers.js разделить числа на цели клика, в sessions.html обновлять очередь отдельно от тела и вызвать существующие команды. Сохранить исходный вид, при наведении только pointer.
- [x] Повторить тесты до зелёного результата, закоммитить по путям.

## Task 2: Действия сессии
- [x] В test/answers-page.test.js и тестах ui-state проверить разные ID списка и ответа, Ctrl+K и контекстный клик по имени, прежний левый клик, независимое скрытие обеих иконок, штатное подтверждение закрытия. Убедиться в падении новых тестов через npm test.
- [x] В sessions.html адаптировать openMenu для конкретной сессии, в answersHeadHtml подключить иконки прочитано и закрыть с доски. В frontend-src/ui-state.js и настройках Columns для Answer поддержать обе включённые по умолчанию кнопки.
- [x] Обновить документацию по AGENTS.md, npm test, git diff --check, коммит по путям и PR.
- [ ] После команды head мерж и выкатка через claude-wt deploy. Проверить живое окно со снимком, не закрывать чужие сессии.
