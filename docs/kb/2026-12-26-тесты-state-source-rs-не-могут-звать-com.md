---
kind: fact
tags: [test, rust]
by: dc092510-9427-47b7-a89d-5f346ab61610
date: 2026-12-26
source: aa43089
---
Тесты state_source.rs не могут звать Command::new даже в mod tests: сторож tests::state_poll_spawns_ssh_without_console в main.rs ищет эту подстроку по всему файлу. Бери crate::proc::hidden_command. Прогон cargo test с фильтром по модулю (state_source) сторожа не запускает, он виден только в полном cargo test.
