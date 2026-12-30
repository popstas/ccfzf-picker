# Auto extend на выбранное время — Implementation Plan

> **For agentic workers:** Follow task-by-task in isolated git worktrees (one executor per repo). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add per-session timed `Auto extend` (`1h`–`8h` + `Custom…`) after `Auto-compact` in `ccfzf-picker`, support `--force` in `ccfzf`'s `claude-wt session extend`, and suppress red cache-expiry highlighting in `windows11-manager` dashboard and StreamDock for all `autoExtend` sessions (both manual and parent-child).

**Architecture:** `ccfzf-picker` remains the single source of truth for which sessions are auto-extended (`auto_compact::extend_candidates`, combining automatic child/parent extend with local `~/.config/ccfzf-picker/auto-extend.json`). `ccfzf` adds `--force` to `session extend` so manual extend works even with `Auto-compact: off`. `ccfzf-picker` includes `autoExtend: string[]` in existing `POST /claude-wt/cache-warn` payloads to `windows11-manager`, which stores them per sender and suppresses `cacheRed` in both dashboard and StreamDock.

**Tech Stack:** Node ESM (`ccfzf`, `windows11-manager`), Vitest (`windows11-manager`), `node --test` + Tauri 2 Rust (`ccfzf-picker`).

**Spec:** `docs/superpowers/specs/2026-12-31-auto-extend-design.md`.

## Global Constraints

- User-facing UI text in `ccfzf-picker` is English; developer comments/docs/tests are Russian (`ccfzf-picker/docs/rules/language.md`).
- Never use `;` in remote SSH commands (`ccfzf-picker/AGENTS.md`).
- Never run `cargo` directly on the sessions host; always use the remote cargo runner script.
- Never put machine hostnames or private patterns in public repos (`test/no-private-data.test.js`).
- Backwards-compatible wire format for `POST /claude-wt/cache-warn`: missing `autoExtend` treated as empty set; unknown `autoExtend` ignored by old managers.
- Update user docs in the same PR: `ccfzf` (`USAGE`, `README.md`, `docs/claude-wt.md`); `windows11-manager` (`src/claude-wt/dashboard/AGENTS.md`, `src/claude-wt/dock/AGENTS.md`); `ccfzf-picker` (`README.md`, `README_ru.md`, `docs/interface.md`, `docs/settings.md`, `docs/rules/hotkeys-and-tray.md`).

## Review Focus

1. **`Auto-compact: off` + manual `Auto extend`:** when `autoCompact: false` AND manual `Auto extend` is active, `auto_compact.rs` must still emit `Action::Extend { force: true }` and NEVER fall back to `Action::Compact`, and `claude-wt session extend --force` must accept it while `session compact --force` must reject `--force`.
2. **`cacheWarnMinutes === 0` in picker:** `sessions.html` and `cacheWarnSets` must still send `autoExtend` to `windows11-manager` even when `cacheWarnMinutes === 0` and `wakes` is empty, and send an empty set when the last `autoExtend` clears.
3. **Manual `Auto extend` without `contextPct` or below `extendThreshold`:** a live Claude session with `cacheAt` and `contextPct: 3` (or missing `contextPct`) with active manual `Auto extend` must still be in `extend_candidates` and get `Action::Extend { force: true }`.
4. **Menu / row live sync and small window (900×640):** activating or stopping `Auto extend` must immediately update the row badge, `^K` menu (`Stop auto extend` + `Auto extend…`), and `poller` `mark_extend` without waiting 30s; row badge must not overflow or break layout at 900×640.
5. **Multi-sender & restart safety in `windows11-manager`:** two pickers (`from: "host-a"` and `from: "host-b"`) sending different `autoExtend` arrays must merge by union without overwriting each other, and `windows11-manager` must restore `autoExtend` from `data/auto-extend.json` on restart.

---

## Repo 1: `ccfzf` (branch `feat/session-extend-force`)

### Task 1.1: Add `--force` flag to `claude-wt session extend`

**Files:**
- Modify: `cli/lib/commands/session-compact.mjs`
- Modify: `cli/lib/commands/session-extend.mjs`
- Modify: `cli/claude-wt.mjs` (USAGE line for `session extend`, verify `--force` option parsing)
- Modify: `README.md`, `docs/claude-wt.md`
- Test: existing test file for `session-extend` / `session-compact` under `tests/`

**Interfaces:**
- Produces CLI: `claude-wt session extend <session> [--min-idle <min>] [--force] [--dry-run] [--json]`
- Behavior: `--force` skips only the `row.autoCompact === false` check in `idleType` when `spec.allowForce === true`; adds `force: true` to `typed.jsonl` entry. `session compact --force` refuses with `reason: 'usage'`.

- [ ] **Step 1: Locate existing `session-extend` / `session-compact` CLI tests and check `--force` arg parsing in `cli/claude-wt.mjs`**
- [ ] **Step 2: Write failing tests** asserting:
  - `session extend <id> --force --dry-run` succeeds on a session with `autoCompact: false` and records `force: true` in the typed entry
  - `session extend <id> --dry-run` (without `--force`) still refuses with `reason: 'disabled'` on `autoCompact: false`
  - `session extend <id> --force --dry-run` still refuses `not-claude` for `codex`/`agy` and `min-idle` when idle < minIdle
  - `session compact <id> --force` refuses with `reason: 'usage'`
- [ ] **Step 3: Implement `--force` in `session-compact.mjs` (`idleType` checks `spec.allowForce` and skips `autoCompact === false` when `opts.force === true`, rejects `force` in `FOREIGN` when `!spec.allowForce`) and pass `allowForce: true` in `session-extend.mjs`**
- [ ] **Step 4: Update `USAGE` in `cli/claude-wt.mjs`, `README.md`, and `docs/claude-wt.md`**
- [ ] **Step 5: Run tests (`tests/run.sh cli`) and verify all pass; commit and open PR**

---

## Repo 2: `windows11-manager` (branch `feat/dashboard-auto-extend`)

### Task 2.1: Parse and store `autoExtend` from `claude-cache-warn`

**Files:**
- Modify: `src/claude-wt/taskbar-helpers.js` (`parseCacheWarn`)
- Modify: `src/mqtt/taskbar.js` (`startTaskbarState`: `autoExtendBy`, `autoExtendIds()`, optional persistence `autoExtendFile`, `onAutoExtendChange`)
- Modify: `src/mqtt/service.js` (wire `autoExtendFile`, `onAutoExtendChange: () => slotsWait?.poke()`, pass `autoExtendIds: () => taskbar.autoExtendIds()` to `createDashboard` and `createDock`)
- Test: `src/claude-wt/taskbar-helpers.test.js`, `src/mqtt/taskbar.test.js`, `src/mqtt/service.test.js`

**Interfaces:**
- Consumes HTTP payload: `POST /claude-wt/cache-warn` `{ from?, warnMin, sessions: [{id, cacheAt}], wakes?: [...], autoExtend?: string[] }`
- Produces: `parseCacheWarn(body) -> { from, warnSec, warns, wakes, autoExtend: Set<string> }`; `taskbar.autoExtendIds() -> Set<string>`

- [ ] **Step 1: Write failing tests** for `parseCacheWarn` (parses `autoExtend`, filters non-strings/empty, works when `warnMin: 0`, defaults to empty Set when absent) and `startTaskbarState` (merges `autoExtend` across multiple `from` senders, clears sender on empty payload, persists/reloads `autoExtendFile`, invokes `onAutoExtendChange`).
- [ ] **Step 2: Implement in `taskbar-helpers.js` and `taskbar.js`**
- [ ] **Step 3: Run `npx vitest run src/claude-wt/taskbar-helpers.test.js src/mqtt/taskbar.test.js`** — verify PASS.

### Task 2.2: Suppress `cacheRed` for `autoExtend` sessions in dashboard and StreamDock

**Files:**
- Modify: `src/claude-wt/cache-red-helpers.js` (`cacheRed(session, status, nowSec, redMin, autoExtendIds)`)
- Modify: `src/claude-wt/dashboard/index.js` (`createDashboard({ ..., autoExtendIds = () => new Set() })`)
- Modify: `src/claude-wt/dashboard/render.js` (`dashboardHtml(roots, { ..., autoExtendIds })`)
- Modify: `src/claude-wt/dock/slots.js` (`createDock({ ..., autoExtendIds = () => new Set() })`, `withMarks`)
- Modify: `src/claude-wt/dashboard/AGENTS.md`, `src/claude-wt/dock/AGENTS.md`
- Test: `src/claude-wt/cache-red-helpers.test.js`, `src/claude-wt/dashboard/render.test.js`, `src/claude-wt/dashboard/index.test.js`, `src/claude-wt/dock/slots.test.js`

**Interfaces:**
- `cacheRed(session, status, nowSec, redMin, autoExtendIds)` returns `false` when `autoExtendIds?.has(session?.id)`.

- [ ] **Step 1: Write failing tests** asserting:
  - `cacheRed` returns `false` when `session.id` is in `autoExtendIds`, and `true` for other expiring sessions
  - `dashboardHtml` / `createDashboard` renders expiring `autoExtend` session (root or child) with normal status color instead of `BG_CACHE` (`class="s cache"`)
  - `createDock` does not set `cacheRed: true` on slots whose `id` is in `autoExtendIds`
  - `service.test.js` end-to-end: `POST /claude-wt/cache-warn` with `autoExtend: ['s1']` suppresses red on `GET /claude-wt/dashboard` and `GET /claude-wt/slots`
- [ ] **Step 2: Implement in `cache-red-helpers.js`, `dashboard/index.js`, `dashboard/render.js`, `dock/slots.js`, `service.js`**
- [ ] **Step 3: Update `dashboard/AGENTS.md` and `dock/AGENTS.md`**
- [ ] **Step 4: Run full `npm test` (vitest), verify 100% pass; commit and open PR**

---

## Repo 3: `ccfzf-picker` (branch `feat/auto-extend`)

### Task 3.1: Commit spec & plan + pure JS module `frontend-src/session-auto-extend.js`

**Files:**
- Create: `docs/superpowers/specs/2026-12-31-auto-extend-design.md`
- Create: `docs/superpowers/plans/2026-12-31-auto-extend.md`
- Create: `frontend-src/session-auto-extend.js`
- Modify: `scripts/prepare-frontend.js` (register `session-auto-extend.js` after `session-snooze.js`)
- Test: `test/session-auto-extend.test.js`

**Interfaces:**
- Produces `SessionAutoExtend`:
  - `AUTO_EXTEND_DURATIONS`: `1h`..`8h` (`key: '1'`..`'8'`, `sec: 3600`..`28800`)
  - `normalizeAutoExtendState(raw) -> { active: Record<string, number>, last?: number }`
  - `setAutoExtend(state, id, durationSec, nowSec) -> state`
  - `stopAutoExtend(state, id) -> state`
  - `pruneAutoExtend(state, nowSec, closedIds?) -> { state, changed }`
  - `activeUntil(state, id, nowSec) -> number` (0 if inactive/expired)

- [ ] **Step 1: Write failing tests in `test/session-auto-extend.test.js`** covering `AUTO_EXTEND_DURATIONS` (1h–8h), normalize (drops invalid/non-positive), set (updates `active[id]` and `last`), stop, prune (expired and closedIds), `activeUntil`.
- [ ] **Step 2: Implement `frontend-src/session-auto-extend.js` and add to `scripts/prepare-frontend.js`**
- [ ] **Step 3: Run `npm test` — verify PASS; commit**

### Task 3.2: Rust storage, `auto_compact.rs` force-extend logic, `state_source.rs --force`, and `poller.rs` refresh

**Files:**
- Modify: `src-tauri/src/state_source.rs` (`extend_remote(id, min_idle, force)`, `run_extend(source, id, min_idle, force)`)
- Modify: `src-tauri/src/auto_compact.rs` (`manual_extend_ids(val, now)`, `extend_candidates`, `mark_extend`, `Memory::plan`, `Action::Extend { force: bool }`, `tick` loading `auto-extend.json`)
- Modify: `src-tauri/src/poller.rs` (load `auto-extend.json` next to `snooze.json` in `accept()` and pass to `mark_extend`; expose `refresh_marks` / trigger mark refresh on `save_auto_extend`)
- Modify: `src-tauri/src/main.rs` (`load_auto_extend`, `save_auto_extend` Tauri commands registered in `invoke_handler`)

**Interfaces:**
- Rust commands: `load_auto_extend() -> Result<Value, String>`, `save_auto_extend(state: Value, poller: State<Poller>) -> Result<(), String>`
- `extend_remote(id, min_idle, true)` produces `exec $SHELL -ic 'claude-wt session extend <id> --min-idle <m> --force --json'` (no `;`).
- `auto_compact::mark_extend(state, config, snooze, auto_extend, now)` marks `session["autoExtend"] = true` for both automatic and manual candidates.

- [ ] **Step 1: Write failing Rust unit tests in `auto_compact.rs` and `state_source.rs`** covering:
  - manual `auto-extend.json` session (`until > now`) is in `extend_candidates` even when `extend: false`, `extend_parents: false`, `autoCompact: false`, `contextPct: 3` (or missing `contextPct`), and session is stale/snoozed
  - expired manual entry (`until <= now`) is ignored
  - `Memory::plan` emits `Action::Extend { force: true }` for manual session even with `autoCompact: false`, and never falls back to `Action::Compact` when `autoCompact: false`
  - automatic extend emits `Action::Extend { force: false }` and still respects `extendThreshold` and `autoCompact: false`
  - `extend_remote(..., true)` includes `--force` and contains no `;`
- [ ] **Step 2: Implement in `state_source.rs`, `auto_compact.rs`, `poller.rs`, `main.rs`**
- [ ] **Step 3: Run Rust tests** — verify all Rust tests pass with zero warnings; commit.

### Task 3.3: `cache-warn.js` sends `autoExtend` IDs to `windows11-manager`

**Files:**
- Modify: `frontend-src/cache-warn.js` (`cacheWarnSets`)
- Test: `test/cache-warn.test.js`

**Interfaces:**
- `cacheWarnSets(rows, state, warnMin, wakes = [], from = '')` includes `autoExtend: string[]` (sorted unique `row.id` where `row.autoExtend === true`, when non-empty) on every tracker from `state.windowHosts`, even if `warnMin === 0` and `wakes` is empty.

- [ ] **Step 1: Write failing tests in `test/cache-warn.test.js`** asserting:
  - `autoExtend` sessions are excluded from `body.sessions` AND included in `body.autoExtend` (sorted, deduplicated)
  - sent to all `windowHosts` trackers even when `warnMin === 0` and `wakes` is empty
  - omitted when no rows have `autoExtend: true`; sender sends empty payload when last `autoExtend` clears
- [ ] **Step 2: Implement in `frontend-src/cache-warn.js`**
- [ ] **Step 3: Run `npm test` — verify PASS; commit**

### Task 3.4: `^K` menu (`Stop auto extend` + `Auto extend…`), submenu (`1h`–`8h` + `Custom…`), row badge, `Session info`, icons, features, and docs

**Files:**
- Modify: `frontend-src/session-actions.js` (add `auto-extend-stop` and `auto-extend` right after `auto-compact`)
- Modify: `frontend-src/action-icons.js` (monochrome inline SVG icons for `auto-extend` and `auto-extend-stop`)
- Modify: `frontend-src/features.js` (register `auto-extend` and `auto-extend-stop`)
- Modify: `frontend-src/session-info.js` (show `auto extend: 3h 40m (until HH:MM)` when active)
- Modify: `sessions.html` (load/save `autoExtendState`, prune on tick/state, `renderAutoExtendMenu`, `openAutoExtendCustom`, `setAutoExtendFromMenu`, `stopAutoExtendRow`, `autoExtendBadgeHtml` + `.extend-until` CSS in list & cards, pass `autoExtendUntil` to `availableActions`, build `rows` in `syncCacheWarn` when `hasAutoExtend`)
- Modify: `README.md`, `README_ru.md`, `docs/interface.md`, `docs/settings.md`, `docs/rules/hotkeys-and-tray.md`
- Test: `test/session-actions.test.js`, `test/session-info.test.js`, `test/row-contract.test.js`, `test/action-icons.test.js`, `test/features.test.js` (check all guard tests!)

- [ ] **Step 1: Write failing tests** for:
  - `availableActions` places `auto-extend` right after `auto-compact` (and `auto-extend-stop` before `auto-extend` when `opts.autoExtendUntil > 0`); works when `autoCompact.enabled: true` regardless of `extend`/`extendParents` or `row.autoCompact === false`; absent for Codex/`agy`/local/non-live
  - `action-icons` covers `auto-extend` and `auto-extend-stop`
  - `features` covers `auto-extend` and `auto-extend-stop`
  - `session-info` renders `auto extend` row when `autoExtendUntil` is active
  - `sessions.html` guard test: every built-in action handled in `runAction` / `runMenuAction`
- [ ] **Step 2: Implement UI, menu, submenu, custom input, row badge, `Session info`, and `syncCacheWarn` update**
- [ ] **Step 3: Update all 4 user docs (`README.md`, `README_ru.md`, `docs/interface.md`, `docs/settings.md`) + `docs/rules/hotkeys-and-tray.md`**
- [ ] **Step 4: Run `npm test` and Rust tests — verify 100% pass; render screenshot at 900×640 to verify badge & submenu; commit and open PR**
