---
kind: fact
tags: []
by: 60c86be5-badc-467e-b9a5-a2a99d1c7b3d
date: 2026-12-26
source: ccfzf-picker#254
---
`cargo fmt` в `src-tauri` не запускать: репозиторий не отформатирован rustfmt (сотни расхождений в `cargo fmt --check`), одна команда перепишет весь Rust и утопит диф правки.
