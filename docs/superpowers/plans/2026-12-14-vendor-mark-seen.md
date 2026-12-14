# Mark seen / Mark unread у codex и agy - Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** строки codex и agy получают пункты Mark seen / Mark unread, как строки Claude с хуком.

**Architecture:** `buildSessionList` обнуляет `agentUpdated` только у записи с `source: "transcript"`. Меню `^K`, Shift+клик и `d` читают это поле через `availableActions` и правки не требуют.

**Tech Stack:** JS, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-14-vendor-mark-seen-design.md`

## Global Constraints

- Claude с `source: "transcript"`: `agentUpdated === 0`, пунктов нет. Прежние тесты не ослаблять.
- windows11-manager, ccfzf и `vendor/ccfzf` не менять.
- `frontend/` в git не входит, править `frontend-src/`.

## Review Focus

- Строка codex без `agent` (только журнал участников): пунктов нет, ошибки нет.
- agy с `updated: 0` (пустая сессия): пунктов нет.
- agy с файлом хука (без `source`): пункты остаются, как сейчас.
- codex сделал новый ход после Mark seen: снова непросмотрен, предлагается Mark seen.
- Явное `unread` новее взгляда: предлагается Mark seen, а не Mark unread.

### Task 1: условие, тесты, правило

**Files:**
- Modify: `frontend-src/session-list.js` (поле `agentUpdated` и комментарий над ним)
- Modify: `docs/rules/state-sources.md` (абзац «Отличать собранную запись от хуковой»)
- Test: `test/codex-sessions.test.js`, `test/agy-sessions.test.js`

- [ ] **Step 1: тесты.** Строки собирать через `buildSessionList`, пункты - `availableActions(row).map(a => a.id)`, оставить из них только `seen` и `unread`. Одинаковый набор для codex (`vendor: 'codex'`, `agent.source: 'codex'`) и agy (`vendor: 'agy'`, `agent.source: 'agy'`), `agent: { state: 'review', updated: 500, source }`:

| seen | unread | agentUpdated | пункты |
|---|---|---|---|
| `{}` | - | 500 | `['seen']` |
| `{ <id>: 500 }` | - | 500 | `['unread']` |
| `{ <id>: 500 }`, `updated: 501` | - | 501 | `['seen']` |
| `{ <id>: 500 }` | `{ <id>: 600 }` | 500 | `['seen']` |
| `{}`, `updated: 0` | - | 0 | `[]` |
| `{}`, без `agent` | - | 0 | `[]` |

  Плюс agy без `source` с `updated: 500`: `agentUpdated` 500, пункты `['seen']`.

- [ ] **Step 2:** `node --test test/codex-sessions.test.js test/agy-sessions.test.js` - новые тесты с `updated` > 0 и `source` падают (`0 !== 500`).
- [ ] **Step 3:** в `session-list.js` обнулять `agentUpdated` только при `source === 'transcript'`. Комментарий над полем и абзац в `docs/rules/state-sources.md`: ноль только у записи из хвоста транскрипта Claude, у codex и agy `updated` - время журнала, отметки работают от него (решение Стаса 14.12.2026).
- [ ] **Step 4:** `npm test` - всё зелёное.
- [ ] **Step 5:** коммит `feat: mark seen/unread for codex and agy sessions`.

### Task 2: PR и выкатка ветки на Windows и мак

- [ ] **Step 1:** пуш ветки, PR в `master`. Не мержить.
- [ ] **Step 2:** `BRANCH=feat/vendor-mark-seen ./data/scripts/deploy-win.sh` и `BRANCH=feat/vendor-mark-seen ./data/scripts/deploy-mac.sh` из основного каталога `~/projects/js/ccfzf-picker` (скрипты вне git), параллельно в фоне. Захват цели скрипты берут сами.
- [ ] **Step 3:** доехало: `claude-wt deploy check --target nb:ccfzf-picker --branch feat/vendor-mark-seen` и то же для `mac:ccfzf-picker`, смотреть `headVerified`; процесс пикера на обеих машинах запущен после выкатки.
- [ ] **Step 4:** живая проверка Mark seen / Mark unread на codex и agy - делает head.
