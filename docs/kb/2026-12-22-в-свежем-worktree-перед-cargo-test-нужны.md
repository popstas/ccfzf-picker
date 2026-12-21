---
kind: fact
tags: [test, build]
by: f6bc756c-4096-4475-8e79-aea24e7271dc
date: 2026-12-22
source: ccfzf-picker#176
---
В свежем worktree перед cargo test нужны два шага: git submodule update --init и node scripts/prepare-frontend.js. Без второго tauri::generate_context! падает с «proc macro panicked» в main.rs: каталога frontend/ (frontendDist) ещё нет.
