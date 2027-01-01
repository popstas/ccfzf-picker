# Reopen для живого codex и agy без окна - план

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Один исполнитель, один PR.

**Goal:** живую сессию codex или agy, у которой нет окна, можно вернуть пунктом `^K` «Reopen session»: после подтверждения процесс завершается и сессия продолжается в новом терминале.

**Architecture:** дорога уже есть у Claude: `openSession(row, { reopen: true })` → `takeoverPrefix(pid)` (SIGHUP, ждать выхода до 10 с) `&&` `resumeCommand` (для codex и agy это `ccfzf --session <id> --kiosk`). Включаем её для codex и agy и добавляем условие «живая без окна». ccfzf не меняется: к запуску `--session` процесса уже нет.

**Spec:** решение Стаса 2027-01-01 (1b): только «Reopen session» с подтверждением; `reptyr` для codex и agy не делать.

**Изменение после живой проверки (01.01, head):** окно codex из местного терминала трекер не привязывает, поэтому Reopen у codex и agy не `takeover` с resume, а SIGHUP, ожидание выхода по списку и дорога Enter на закрытой. Итоговое поведение — `docs/rules/opening-sessions.md`.

## Global Constraints

- Enter на живой без окна по-прежнему ничего не запускает (стратегия `none`).
- Второй процесс на той же сессии не поднимать: процесс не вышел - resume не идёт (уже держит `takeoverPrefix`).
- Поведение строк Claude не меняется.
- В командах нет `;` (Windows Terminal).

## Review Focus

- Пункт трея «Reopen disconnected sessions» берёт строки через `reopenableRows`, то есть по наличию `reopen`. Codex без окна, но с целой связью, туда попасть не должен: трей завершил бы рабочие процессы пачкой.
- У codex есть окно на другой машине: пункта нет.
- Нет pid или каталога: пункта нет.
- Неизвестный вендор: перехвата нет.
- Закрытая сессия: пункта нет, остаётся «Continue in ...».

### Task 1: Reopen у codex и agy без окна

**Files:** `frontend-src/vendors.js`, `frontend-src/session-actions.js`, `sessions.html` (`openSession`), `docs/rules/opening-sessions.md`; тесты `test/vendors.test.js`, `test/codex-sessions.test.js`, `test/agy-sessions.test.js`, `test/window-roles.test.js`.

- [ ] **Step 1: тесты (сначала красные).** Прежние проверки «перехвата у codex и agy нет» переписать под новое решение, `reptyr` и `attach` в них остаются запрещены.
  - таблица: `takeover` - `true` у `codex` и `agy`, `false` у неизвестного вендора;
  - `chooseOpenStrategy(codexRow({ live: true, pid: 4242 }), caps, {})` - `'none'` при всех `ALL_CAPS`, то же для agy;
  - `buildOpenCommand(codexRow({ live: true, pid: 4242 }), 'takeover', opts)`: `destructive === true`, в команде `ccfzf --session`, нет `claude --resume` и `;`; `'reptyr'` - `null`; `vendor: 'gemini'` - `null`;
  - `availableActions`: `reopen` есть у живой codex и agy с pid, cwd и без окна; нет при `window: { host: 'win-host' }` без `disconnected`, при `pid: 0`, при `cwd: ''`, при `live: false`, у своей строки под Windows;
  - Claude живая без окна и без `disconnected`: `reopen` нет;
  - `reopenableRows([codex без окна, disconnected: false], {})` - `[]`; с `disconnected: true` - эта строка.
- [ ] **Step 2:** `node --test test/vendors.test.js test/codex-sessions.test.js test/agy-sessions.test.js` - новые проверки падают.
- [ ] **Step 3: `vendors.js`.** `external(id, name, { launch, takeover = false, ... })`; `takeover: true` у `codex` и `agy`. Строку таблицы в комментарии обновить.
- [ ] **Step 4: `session-actions.js`.** Условие `reopen`: вместо `row.disconnected === true` - `disconnected === true` или (`!vendor.secondProcess` и окна нет). «Окна нет» - той же меркой, что секция «Live without window» (`hasWindow` в `session-groups.js`). `reopenableRows` дополнительно требует `disconnected === true`.
- [ ] **Step 5: `sessions.html`, `openSession`.** Текст подтверждения у строки без `disconnected`:
  ```
  Reopen session "<имя>"?

  Process <pid> on <машина> will get SIGHUP and exit, and its current turn will be cut off.
  The session will be resumed in a new terminal.
  ```
  Отказ Enter (`action === 'none'`) у строки, которой доступен `reopen`, получает хвост `. Use ^K → Reopen session`.
- [ ] **Step 6: доки.** `docs/rules/opening-sessions.md`: абзацы «Reopen - это takeover» и «Codex и Antigravity продолжает ccfzf, перехвата у них нет» - под новое поведение, со ссылкой на решение Стаса 2027-01-01. Устаревшие комментарии рядом с правкой тоже.
- [ ] **Step 7:** полный `npm test` зелёный, коммит, PR.

### Task 2: живая проверка

- [ ] На стенде (`claude-wt deploy claim --stand ccfzf-picker`) с тестовой сессией codex, потом agy: окно закрыть так, чтобы процесс остался жив (остановить ssh-клиент или порвать связь), дождаться «Live without window», `^K` → «Reopen session» → подтвердить.
- [ ] Доказательства: старый pid вышел, новый один, id сессии прежний, прошлая переписка видна, снимок нового окна. Отмена в подтверждении процесс не трогает.
