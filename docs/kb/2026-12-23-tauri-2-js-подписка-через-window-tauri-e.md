---
kind: fact
tags: [tauri, emit_to, multiwindow]
by: 8f3f7a2e-a32e-4680-9a2c-7def9cdf376c
date: 2026-12-23
source: ccfzf-picker#200, tauri 2.11.5 src/event/listener.rs match_any_or_filter
---
Tauri 2: JS-подписка через `window.__TAURI__.event.listen` (цель Any) получает и события `emit_to`, посланные другому окну. Чтобы окно слышало только своё, подписываться через `getCurrentWebviewWindow().listen`; общий `emit` при этом доходит.
