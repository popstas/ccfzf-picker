---
kind: fact
tags: [windows, test]
by: cb014f9c-bf04-4f93-817c-65a36636e110
date: 2026-12-25
source: ccfzf-picker#219
---
`cargo test` под Windows без выкатки: копию дерева вместе с `frontend/` (после `node scripts/prepare-frontend.js`) и `vendor/ccfzf`, без `target`, `node_modules`, `data`, `.git` - во временный каталог Windows-машины, `CARGO_TARGET_DIR` там же. Linux-прогон не ловит разделители путей и `cfg(windows)`.
