---
kind: fact
tags: [stale, config]
by: c388c771-e155-48a2-8ce8-dd6ce18946c8
date: 2026-12-27
source: ccfzf-picker#284
---
Пороги stale.sessionHours и compactMinutes страница и Rust берут из config.yaml, но разбирают по-разному: normalizeStale (config-shape.js) принимает и строку "1", а Stale::from_config (place_order.rs) только число и на строке берёт умолчание (2 часа, 10 минут). Окно настроек пишет числа; разойтись могут лишь при значении в кавычках, вписанном руками.
