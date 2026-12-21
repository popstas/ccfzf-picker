# Сборка

## Сборка и тесты

```
npm test                      # фронтенд, node --test, без зависимостей
cd src-tauri && cargo test    # оболочка
```

`vendor/ccfzf` — сабмодуль: `local_ccfzf.rs` вшивает его `include_str!`-ом
в бинарь, и без `git clone --recurse-submodules` (или `git submodule update
--init` в уже склонированном каталоге) сборка не доходит до этой строчки —
падает весь крейт, а не только местный источник.

`node --test test/` на этих версиях Node не работает — только `npm test`.
Образец в нём (`node --test "test/**/*.test.js"`) назван явно не ради
красоты: голый `node --test` ищет `*.test.*` по всему дереву и прихватывал
41 файл `vendor/ccfzf/tests/cli` — 67 с из 78 уходило на тесты, которые и так
гоняет собственный репозиторий ccfzf. Кавычки двойные: на Windows npm зовёт cmd.exe, и одинарные
доехали бы до node буквально.
