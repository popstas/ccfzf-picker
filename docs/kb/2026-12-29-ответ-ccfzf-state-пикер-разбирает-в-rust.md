---
kind: fact
tags: [state, ccfzf]
by: b376616e-5416-497b-9040-c65ab0a7d9e7
date: 2026-12-29
source: ccfzf-picker#314
---
Ответ `ccfzf --state` пикер разбирает в Rust (serde_json, state_source.rs и state_stream.rs): одиночный суррогат `\ud800` в любой строке отвергает весь JSON, и пропадает весь список, а не одна строка. Тексты, которые пишут чужие люди (названия чатов), ccfzf обязан чистить до вывода.
