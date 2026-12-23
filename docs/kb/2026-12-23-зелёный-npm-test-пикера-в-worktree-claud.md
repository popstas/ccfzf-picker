---
kind: fact
tags: [tests, worktree]
by: 91eb8e0c-730a-4a35-8ee9-c94440094185
date: 2026-12-23
source: ccfzf-picker#203
---
Зелёный `npm test` пикера в worktree `.claude/worktrees/<имя>` - с тремя пропусками: сторож путей менеджера (test/manager-routes.test.js) ищет windows11-manager в `../../windows11-manager`, то есть в `.claude/worktrees/`. Для skipped 0 - временная ссылка `ln -s ~/projects/js/windows11-manager .claude/worktrees/windows11-manager` на время прогона, потом убрать.
