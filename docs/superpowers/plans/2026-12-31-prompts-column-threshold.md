# Prompts Column Thresholds Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hide the `prompts` (`🗨︎N`) column below a configurable `Show from` threshold (default `10`) and highlight high message counts in yellow (`>= 30`) and red (`>= 50`) in both the session list and the Answer header, with all three thresholds configurable in `Settings → Columns` (`config.yaml`).

**Architecture:** Mirror the existing `contextLevels` / `contextTokenLevels` pattern end-to-end in the frontend (Rust does not read these keys): `config-shape.js` normalizes `prompts: { showFrom, warn, hot }`; `session-glyph.js` exports `PROMPT_LEVELS`, `promptLevel()`, and extends `promptsHtml(session, show, levels)` to hide below `showFrom` and apply `warn`/`hot` classes; `sessions.html` passes `CONFIG.prompts` through the shared `sizeAgeHtml()` (covering narrow/wide list, cards, and Answer header) and styles `.prompts.warn` (`--attention`) / `.prompts.hot` (`--danger`); `settings-form.js` and `settings.html` expose and validate the three fields under the `Columns` tab table and persist them to `config.yaml`.

**Tech Stack:** Vanilla JS (UMD modules in `frontend-src/`), Tauri 2 HTML/CSS (`sessions.html`, `settings.html`), `node --test` (`npm test`), Rust shell (`cargo test` via `rust-popstas-pc` skill).

**Spec:** [2026-12-31-prompts-column-threshold-design.md](../specs/2026-12-31-prompts-column-threshold-design.md) (approved 2026-12-31, `1a`).

## Global Constraints

- **Defaults:** `prompts: { showFrom: 10, warn: 30, hot: 50 }` in both `config-shape.js` (`DEFAULTS.prompts`) and `session-glyph.js` (`PROMPT_LEVELS`).
- **Scope:** Applies identically to session list rows (narrow, wide, cards) and Answer header via shared `sizeAgeHtml()`; phone Answer automatically inherits defaults (`10 / 30 / 50`); phone list does not render `prompts`.
- **Zero semantics:** `showFrom: 0` shows every session including `🗨︎0`; `warn: 0` disables yellow; `hot: 0` disables red.
- **Colors:** Normal `var(--fg-dim)`, yellow `.prompts.warn { color: var(--attention); }` (same pure yellow as `.usage .ctx.warn`), red `.prompts.hot { color: var(--danger); }` (true red, same as `.usage .cache.hot`).
- **UI language:** All user-facing labels, hints, validation messages, and user docs (`README.md`, `docs/interface.md`, `docs/settings.md`, `docs/configuration.md`) in English; `README_ru.md` updated in lockstep with `README.md`; developer comments and `docs/rules/` in Russian.
- **Existing field indices:** `PAGES.find(p => p.id === 'columns').fields[0..3]` (`autopilotMark`, `letters.keepMinutes`, `autopilotMarkFor`, `stepStrip`) keep their positions; new `prompts.*` fields are appended at `[4..6]`.
- **No Rust changes required:** `config_file::merge_patch` passes unknown nested objects in `config.yaml` transparently; run `cargo test` via `rust-popstas-pc` only as a regression check if needed.

## Review Focus

1. **`showFrom >= warn` (e.g. `showFrom: 30, warn: 30, hot: 50`):** A user who only wants to see the counter once it is already yellow must be allowed to save this; `validate()` enforces `hot > warn` (when both `> 0`), NOT `warn > showFrom`, and `promptsHtml` hides `< 30` and paints `30` with `.prompts.warn`.
2. **`showFrom: 0` backward-compatibility:** Shows `🗨︎0` for `promptCount: 0` and non-numeric/missing `promptCount`, while default `showFrom: 10` returns `''` (no empty `<div class="prompts">`) for `0..9` or missing `promptCount`.
3. **Partially disabled highlights (`warn: 0, hot: 50`; `warn: 30, hot: 0`; `warn: 0, hot: 0`):** `validate()` accepts each; `promptLevel` skips `0` steps and checks `hot` before `warn` so `hot` always wins if both are reached.
4. **Independent normalization of bad `config.yaml` entries:** Non-integer (`10.5`), negative (`-1`), out-of-range (`> 100000`), or non-numeric (`"abc"`) values in one key fall back to that key's default without clobbering valid sibling keys; `validate()` rejects floats and out-of-range values with clear messages.
5. **Saving `Columns` tab when only a `prompts.*` field changed:** `persistOnce()` in `settings.html` detects the change even with zero checkbox toggles touched, sends `{ prompts: { <changedKey>: <number> } }` to `save_config`, and `config-changed` repaints both the list and open Answer header immediately without restart.

---

## Proposed Changes

### Component 1: Config Schema (`config-shape.js`)

#### [MODIFY] [config-shape.js](../../../frontend-src/config-shape.js)
- Add `prompts: { showFrom: 10, warn: 30, hot: 50 }` to `DEFAULTS`.
- Add `normalizePrompts(raw)` using `wholeIn(src[key], 0, 100000, d[key])` independently for `showFrom`, `warn`, `hot`.
- Wire `prompts: normalizePrompts(src.prompts)` in `normalizeConfig(raw)`.

---

### Component 2: Rendering & Colors (`session-glyph.js`, `sessions.html`)

#### [MODIFY] [session-glyph.js](../../../frontend-src/session-glyph.js)
- Define and export `PROMPT_LEVELS = Object.freeze({ showFrom: 10, warn: 30, hot: 50 })`.
- Add `promptLevel(count, levels = PROMPT_LEVELS)`: checks `hot` then `warn` (skipping `<= 0` / non-positive); returns `'hot'`, `'warn'`, or `''`.
- Update `promptsHtml(session, show = true, levels = PROMPT_LEVELS)`:
  - If `!show` return `''`.
  - Parse `n = Number.isFinite((session || {}).promptCount) ? session.promptCount : 0`.
  - Parse `showFrom = Number(levels?.showFrom)` (`Number.isFinite(showFrom) && showFrom > 0 ? showFrom : 0`).
  - If `showFrom > 0 && n < showFrom` return `''`.
  - Compute `level = promptLevel(n, levels)`.
  - Return `` `<div class="prompts${level ? ` ${level}` : ''}">🗨︎${n}</div>` ``.

#### [MODIFY] [sessions.html](../../../sessions.html)
- Add CSS right after `.prompts`:
  ```css
  .prompts.warn { color: var(--attention); }
  .prompts.hot { color: var(--danger); }
  ```
- In `sizeAgeHtml(session, nowSec, shown = toggles)`: pass `CONFIG.prompts` to `promptsHtml(session, shown.showPrompts, CONFIG.prompts)`.

---

### Component 3: Settings Form & Columns Tab (`settings-form.js`, `settings.html`)

#### [MODIFY] [settings-form.js](../../../frontend-src/settings-form.js)
- Append three fields to the `columns` page in `PAGES` (indices `[4]`, `[5]`, `[6]`):
  - `{ id: 'prompts.showFrom', label: 'Show prompts from', type: 'number', default: 10, hint: 'Hide the message count below this number in the list and Answer. 0 shows every session.' }`
  - `{ id: 'prompts.warn', label: 'Prompts yellow from', type: 'number', default: 30, hint: '0 turns yellow highlight off.' }`
  - `{ id: 'prompts.hot', label: 'Prompts red from', type: 'number', default: 50, hint: '0 turns red highlight off. Must be higher than yellow when both are set.' }`
- In `validate(fields)`:
  - For each of `['prompts.showFrom', 'prompts.warn', 'prompts.hot']`: `validNumber(id, 0, 100000, 'must be from 0 to 100000')` and `wholeNumber(id)`.
  - Ordering check on `['prompts.warn', 'prompts.hot']` (same loop as `LEVELS`/`TOKEN_LEVELS`): if both `> 0` and `hot <= warn`, push `'prompts.hot must be higher than prompts.warn'`.

#### [MODIFY] [settings.html](../../../settings.html)
- In `renderPage()` (`current === 'columns'`): render `axesTableHtml() + lettersFieldHtml() + def.fields.slice(2).map(fieldHtml).join('')` (renders `autopilotMarkFor`, `stepStrip`, and the three `prompts.*` fields cleanly).
- In `persistOnce()` (`current === 'columns'`): replace the hardcoded array `['autopilotMark', 'autopilotMarkFor', 'stepStrip', 'letters.keepMinutes']` with `PAGES.find(p => p.id === 'columns').fields.map(f => f.id)` so every `columns` config field (including `prompts.*`) triggers `save_config` when modified.

---

### Component 4: Documentation & Example Config

#### [MODIFY] [config.example.yml](../../../config.example.yml)
- Document `prompts:` (`showFrom: 10`, `warn: 30`, `hot: 50`) next to `letters:` / `contextTokenLevels:`.

#### [MODIFY] [docs/settings.md](../../settings.md), [docs/configuration.md](../../configuration.md), [docs/interface.md](../../interface.md)
- Document `Show prompts from`, `Prompts yellow from`, `Prompts red from` (`prompts.showFrom`, `prompts.warn`, `prompts.hot`) under `Columns` in `docs/settings.md`, in `docs/configuration.md`, and in the session row / Answer header sections of `docs/interface.md`.

#### [MODIFY] [README.md](../../../README.md) & [README_ru.md](../../../README_ru.md)
- Update both in lockstep if the session row / Answer header or columns description mentions `prompts` (verify with `grep -n` and note in PR description if neither mentions it).

#### [MODIFY] [docs/rules/list-rows.md](../../rules/list-rows.md) & [docs/rules/settings-and-ui-state.md](../../rules/settings-and-ui-state.md)
- Add rule note for `prompts` column thresholds (`showFrom` / `warn` / `hot`, `--attention` / `--danger`) and update the list of `Columns` tab `config.yaml` fields in `settings-and-ui-state.md`.

---

## Bite-Sized Tasks

### Task 1: Save approved spec & plan into repo + Config normalization (`config-shape.js`)
- [x] Save approved spec and plan files in `docs/superpowers/`.
- [ ] Write failing tests in `test/config-shape.test.js`.
- [ ] Run `node --test test/config-shape.test.js` and verify the new tests fail.
- [ ] Add `DEFAULTS.prompts`, `normalizePrompts(raw)`, and `prompts: normalizePrompts(src.prompts)` in `frontend-src/config-shape.js`.
- [ ] Run `node --test test/config-shape.test.js` and verify PASS.
- [ ] Commit (`feat(config): add prompts threshold defaults and normalization`).

### Task 2: Threshold hiding and color classes in `promptsHtml` & `sessions.html`
- [ ] Write/update tests in `test/session-glyph.test.js`, `test/row-contract.test.js`, `test/answers-head-meta.test.js`.
- [ ] Run tests and verify failures.
- [ ] Implement `PROMPT_LEVELS`, `promptLevel`, and updated `promptsHtml` in `frontend-src/session-glyph.js`; add `.prompts.warn` / `.prompts.hot` CSS and pass `CONFIG.prompts` in `sizeAgeHtml` in `sessions.html`.
- [ ] Run tests and verify PASS.
- [ ] Commit (`feat(prompts): hide below showFrom and highlight warn/hot levels`).

### Task 3: Settings → Columns fields, validation, and saving (`settings-form.js`, `settings.html`)
- [ ] Write/update tests in `test/settings-form.test.js` and `test/settings-page.test.js`.
- [ ] Run tests and verify failures.
- [ ] Add the three `prompts.*` fields and validation to `frontend-src/settings-form.js`; update `renderPage()` and `persistOnce()` in `settings.html`.
- [ ] Run full frontend test suite `npm test` and verify every test passes.
- [ ] Commit (`feat(settings): add prompts threshold fields to Columns tab`).

### Task 4: User & developer documentation
- [ ] Update `config.example.yml`, `docs/configuration.md`, `docs/settings.md`, `docs/interface.md`, `README.md`, `README_ru.md`, `docs/rules/list-rows.md`, `docs/rules/settings-and-ui-state.md`.
- [ ] Run `npm test` and verify PASS.
- [ ] Commit (`docs: document prompts column thresholds and settings`).

### Task 5: Live verification on stand, merge, and deploy
- [ ] Fetch `origin/master`, push branch, open PR with summary and diff stats.
- [ ] Claim a test stand via `claude-wt deploy claim --stand ccfzf-picker --branch <branch>`.
- [ ] Deploy branch to the claimed stand and verify live (list, Answer header, Settings → Columns).
- [ ] Merge PR and deploy `master` to Windows and macOS targets.
