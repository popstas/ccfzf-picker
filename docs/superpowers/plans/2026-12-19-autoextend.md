# Autoextend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Дочерняя сессия, у которой жив и не погас хотя бы один предок, получает на 52-й минуте простоя `.` вместо `/compact` на 58-й.

**Architecture:** Кандидата на продление решает одна чистая функция в Rust (`auto_compact::extend_candidates`). Ею пользуются и таймер (что слать), и поток опроса: он помечает строки ответа полем `autoExtend`, а страница по этому полю не кладёт сессию в набор `cache-warn`. Второго предиката в JS нет, поэтому общая фикстура не нужна.

**Tech Stack:** Rust (Tauri 2), чистый JS без зависимостей, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-19-autoextend-design.md`

## Global Constraints

- Команда: `exec $SHELL -ic 'claude-wt session extend <id> --min-idle <extendAfter> --json'`, без `;`; подставляются только id после `looks_like_session_id` и целое число.
- Настройки: `autoCompact.extend` (по умолчанию `false`, включает только явное `true`), `autoCompact.extendAfter` (52, целое 1..55). Продление работает только при `autoCompact.enabled`.
- Пороги dimmed: `stale.sessionHours` (2), `stale.compactMinutes` (10) и свёрнутое на этой машине окно; галка «dim stale» не читается.
- codex и agy не продлеваются.
- Видимый человеку текст — по-английски, комментарии, названия тестов и сообщения `assert` — по-русски. Имён машин в репозитории нет.
- `vendor/ccfzf` не бампать.

## Review Focus

- Мёртвый head при живом деде: ребёнок продлевается (цепочка не рвётся) — тест в задаче 1.
- `after` меньше `extendAfter` (30 и 52): `/compact` не уходит раньше `.` — тест в задаче 2.
- Старый claude-wt (ответ без JSON): `.` не повторяется, `/compact` на `after` уходит — тесты задач 2 и 3.
- Несколько отправок в один такт: `.` раньше `/compact`, иначе очередь ssh утащит `.` за 56-ю минуту — тест в задаче 2.
- Успешный `.`, а `cacheAt` ещё старый при `after` < `extendAfter`: `/compact` не идёт следом тем же тактом — тест в задаче 2.

---

### Task 0: База после #164

- [ ] **Step 1:** дождаться мержа #164, `git fetch && git rebase origin/master`.
- [ ] **Step 2:** `git submodule update --init && npm test && (cd src-tauri && cargo test)` — всё зелёное. `data/private-patterns.txt` в worktree на месте.

Из #164 здесь важно: в `auto_compact.rs` отсев вендора стал `!matches!(vendor, "" | "claude")` (с `trim`) — `eligible` из задачи 2 берёт эту форму; `settings-form.js` получил `vendorsApi`; в `AGENTS.md` и `docs/rules/state-sources.md` правлены соседние строки.

### Task 1: Живой непогасший предок (`place_order.rs`)

**Files:**
- Modify: `src-tauri/src/place_order.rs` (`Stale`, `Row`, `sorted_rows`, тесты), `src-tauri/src/main.rs` (сборка `Stale` в `tile_press`)

**Interfaces:**
- Produces: `impl Stale { pub fn from_config(config: &Value, enabled: bool, now_s: f64) -> Stale }`; `Stale: PartialEq`
- Produces: `pub fn under_live_ancestor(state: &Value, config_host: &str, stale: &Stale) -> HashSet<String>` — id строк, у которых выше по дереву есть хотя бы один живой и не `stale.hides(...)` предок.

- [ ] **Step 1: Падающие тесты.** Общий помощник: `HEAD`, `KID` (`headId = HEAD`), при нужде `GRAND`; `NOW = 1_800_000_000`; `Stale { enabled: true, session_hours: 2.0, compact_minutes: 10.0, now_s: NOW }`; хост `this-host`.

| Тест | Вход | `under_live_ancestor` |
|---|---|---|
| `zhivoy_svezhiy_predok` | head live, `agent.updated = NOW-60` | `{KID}` |
| `predok_pogas_po_vozrastu` | `updated = NOW-3*3600` | пусто |
| `szhatyy_predok` | `updated = NOW-4000`, `compactAt = NOW-660` / `NOW-540` | пусто / `{KID}` |
| `svyornutoe_okno_predka` | окно head `minimized: true` на `this-host` / только на `other-host` | пусто / `{KID}` |
| `predok_bez_okna` | у head нет `window` | `{KID}` |
| `myortvyy_head_zhivoy_ded` | head `live: false`, дед live свежий / деда нет | содержит `KID` / пусто |
| `roditel_po_imeni` | `head: "boss"` без `headId` | `{KID}` |
| `tusklost_rebyonka_ne_vazhna` | сам ребёнок `updated = NOW-9*3600` | `{KID}` |
| `porogi_iz_konfiga` | `from_config({})` и `from_config({"stale":{"sessionHours":3,"compactMinutes":-1}})` | 2.0/10.0 и 3.0/10.0 |

- [ ] **Step 2:** `cargo test place_order` — FAIL (функций нет).
- [ ] **Step 3: Реализация.** Из `sorted_rows` выделить `all_rows(state, mine, sort) -> Vec<Row>`: все не-`background` сессии, в `Row` добавить `own_window`, `minimized`, `compact_at`; `sorted_rows` становится фильтром `own_window && !stale.hides(..)` поверх него — поведение плитки и групп не меняется. `under_live_ancestor` зовёт `parent_index(&all_rows(.., "recent"))` и идёт от строки вверх до корня. `tile_press` переходит на `Stale::from_config`.
- [ ] **Step 4:** `cargo test` — PASS, в том числе прежние тесты `place_order` и фикстура `head-groups.json`.
- [ ] **Step 5:** commit `refactor(place-order): строки всех сессий и живой непогасший предок`.

### Task 2: Настройки, кандидат и решение такта (`auto_compact.rs`, чистая часть)

**Files:**
- Modify: `src-tauri/src/auto_compact.rs`

**Interfaces:**
- Consumes: `Stale::from_config`, `under_live_ancestor`.
- Produces:
  - `Settings { enabled, threshold, after, extend: bool, extend_after: i64, stale: Stale }`; `stale` — `Stale::from_config(config, true, 0.0)`, `now_s` подставляется при расчёте.
  - `fn eligible<'a>(session: &'a Value, s: &Settings) -> Option<(&'a str, f64)>` — живость, id, вендор, idle/review, контекст (общее у `plan` и кандидатов).
  - `pub fn extend_candidates(state: &Value, s: &Settings, window_host: &str, now: i64) -> HashSet<String>` — пусто без `enabled && extend`; иначе `eligible` + `autoCompact != false` + `skip_reason(..).is_none()` + `under_live_ancestor`. Времени простоя и `cacheAt` не смотрит.
  - `enum Action { Compact, Extend }`; `Step::Send { action: Action, .. }`.
  - `Memory::settle_extend(&mut self, id: &str, cache_at: i64, closed: bool, now: i64)`; `const EXTEND_HOLD_SEC: i64 = 120`.
  - Сигнатура `Memory::plan(state, s, window_host, now)` не меняется.

Решение для кандидата (`idle = now - cacheAt`, при `idle >= CACHE_TTL_SEC` или уже закрытом `/compact` этого `cacheAt` — ничего):

| Память `.` за этот `cacheAt` | Шаг |
|---|---|
| не было | `idle >= extendAfter` → `Extend`; иначе ничего (`/compact` придержан и при `idle >= after`) |
| не ушла (`closed: false`) | `idle >= after` → обычный путь `Compact`; иначе `idle >= extendAfter` → `Extend` |
| закрыта (`closed: true`) | `idle >= after` и прошло `EXTEND_HOLD_SEC` от отправки → `Compact`; иначе ничего |

Не кандидат — прежний путь без изменений. Шаги `Extend` стоят в ответе `plan` раньше `Compact`.

- [ ] **Step 1: Падающие тесты.** `family(kid_patch)` — head (свежий, `contextPct: 5`) плюс ребёнок на базе `session()`; `on_extend()` = `on()` с `extend: true, extend_after: 52`.
  - `nastroyki_prodleniya`: `settings_from(null)` → `extend false, extend_after 52`; `extendAfter` из `[0, 56, 52.5]` → 52; `"50"` → 50; `extend: "true"` → `false`.
  - `rebyonok_poluchaet_tochku_na_52`: `idle 52*60-1` → `[]`; `52*60` → `Send{action: Extend, idle_min: 52}`.
  - `vyklyuchennoe_prodlenie`: `extend: false` → на 52-й `[]`, на 58-й `Compact`.
  - `ne_kandidat_idyot_prezhnim_putyom`: head погас; `contextPct 15`; `autoCompact: false`; окно на `other-host`; `vendor: "codex"` — `extend_candidates` пуст, на 52-й нет `Extend`.
  - `compact_ne_operezhaet_tochku`: `after: 30` → на 30-й и 51-й `[]`, на 52-й `Extend`.
  - `ne_ushla_povtor_potom_compact`: `settle_extend(.., false, ..)`; на 53-й снова `Extend`, на 58-й `Compact`; при `after: 30` на 53-й сразу `Compact`.
  - `ushla_zakryvaet_prodlenie`: `settle_extend(.., true, t)`; на 53-й `[]`, на 58-й того же `cacheAt` — `Compact`; при `after: 30` на `t+60` `[]`, на `t+120` `Compact`.
  - `novyy_cache_at_novyy_period`: новый `cacheAt` → на 52-й снова `Extend`.
  - `zakrytyy_compact_glushit_i_tochku`: `settle` → `[]` у кандидата.
  - `tochki_ranshe_compact`: сессия под `/compact` стоит в ответе агрегатора первой, ребёнок вторым → `[Extend, Compact]`.
- [ ] **Step 2:** `cargo test auto_compact` — FAIL.
- [ ] **Step 3: Реализация** по интерфейсам и таблице. Память `.` — `HashMap<String, (i64 /*cache_at*/, Option<i64> /*придержать compact до*/)>`, чистится тем же TTL, что `done`. `match` в `tick` пока шлёт только `Compact`.
- [ ] **Step 4:** `cargo test` — PASS; прежние тесты меняются только литералом `on()` и полем `action`.
- [ ] **Step 5:** commit `feat(auto-compact): кандидат на продление и порядок . перед /compact`.

### Task 3: Отправка и исход

**Files:**
- Modify: `src-tauri/src/state_source.rs` (рядом с `compact_remote`), `src-tauri/src/auto_compact.rs` (`outcome`, `tick`)

**Interfaces:**
- Produces: `fn extend_remote(id: &str, min_idle: i64) -> String`; `pub fn run_extend(source: &Source, id: &str, min_idle: i64) -> Result<(Option<i32>, String), String>` (тело с `run_compact` общее); `pub fn extend_outcome(name, id, code: Option<i32>, output: &str, detail: &str) -> Outcome` (разбор JSON-строки общий с `outcome`).

`settled` у `extend_outcome`: код 0, код 3 и ответ без JSON — `true` (`.` не повторять); JSON с кодом 1/2 и любым `reason` — `false`. `Err` от `run_extend` (ssh не запустился) — `false`.

Строки журнала (`what` с префиксом `extend-`, чтобы не глушить строки `/compact`):
- `auto-compact: sent . to {who}{detail}` (`extend-sent`)
- `auto-compact: {who}: extend outcome unknown, not retrying: {why}{detail}` (`extend-unknown`)
- `auto-compact: {who} refused extend: {why}{detail}; will retry` (`extend-<reason>`)
- `auto-compact: {who}: {status}, no answer from claude-wt session extend: {tail}{detail}` (`extend-no-answer`)

- [ ] **Step 1: Падающие тесты.** `extend_remote_idyot_cherez_interaktivnyy_shell`: строка равна `exec $SHELL -ic 'claude-wt session extend b5a54ce3-a022-4c9a-aa91-e306d75bdc76 --min-idle 52 --json'` и без `;`. `run_extend_ne_hodit_s_krivym_id_i_mestnym_istochnikom`. `iskhod_prodleniya`: коды 0; 3; 1 с `min-idle`, `input-busy`, `disabled`; 2 с `no-window`; 1 без JSON (старый claude-wt); 255 пусто — `settled`, `what` и подстрока строки по таблице выше.
- [ ] **Step 2:** `cargo test` — FAIL.
- [ ] **Step 3: Реализация.** В `tick` ветка по `action`: `Extend` зовёт `run_extend(.., s.extend_after)` и `settle_extend(id, cache_at, o.settled, now_sec())`; проверка «the cache expired before its turn» общая.
- [ ] **Step 4:** `cargo test` — PASS, `cargo build` без предупреждений.
- [ ] **Step 5:** commit `feat(auto-compact): слать . через claude-wt session extend`.

### Task 4: Продлеваемый ребёнок не мигает

**Files:**
- Modify: `src-tauri/src/auto_compact.rs`, `src-tauri/src/poller.rs` (ветка `Some(state)` цикла), `frontend-src/session-list.js` (рядом с `autoCompact:`), `frontend-src/cache-warn.js` (`cacheWarnSets`)
- Test: `test/session-list.test.js`, `test/cache-warn.test.js`

**Interfaces:**
- Produces: `pub fn mark_extend(state: &mut Value, config: &Value, now: i64)` — ставит `"autoExtend": true` строкам из `extend_candidates` (`windowHost` — из конфига); поле строки `autoExtend: boolean`.

- [ ] **Step 1: Падающие тесты.** Rust `metka_tolko_u_kandidata`: после `mark_extend` поле есть у ребёнка и нет у head; при `extend: false` — ни у кого. Rust `poller_stavit_metku`: `include_str!("poller.rs")` содержит `auto_compact::mark_extend` (забытый вызов молчит). JS: `buildSessionList` отдаёт `autoExtend === true` только для `s.autoExtend === true`; `cacheWarnSets` пропускает строку с `autoExtend`, а соседнюю берёт, и `blinkingIds` её не называет.
- [ ] **Step 2:** `npm test`, `cargo test` — FAIL.
- [ ] **Step 3: Реализация.** В `poller.rs` метка ставится после `fingerprint` (меняющаяся со временем метка не должна сбивать бэкофф) и до записи в кэш; конфиг — `crate::load_config()`, при ошибке без меток. `cacheWarnSets`: добавить `row.autoExtend` в условие пропуска.
- [ ] **Step 4:** `npm test`, `cargo test` — PASS.
- [ ] **Step 5:** commit `feat(cache-warn): продлеваемая сессия не мигает`.

### Task 5: Страница настроек, доки, правило

**Files:**
- Modify: `frontend-src/config-shape.js` (`DEFAULTS.autoCompact`, `normalizeAutoCompact`), `frontend-src/settings-form.js` (вкладка `autocompact`, проверки), `docs/settings.md` (пункт Auto-compact), `docs/rules/state-sources.md` (новое правило после правила про автокомпакт), `AGENTS.md` (счёт 14 → 15, «о чём» — «продление кеша»)
- Test: `test/config-shape.test.js`, `test/settings-form.test.js`

**Interfaces:**
- Produces: поля `autoCompact.extend` (bool, `false`), `autoCompact.extendAfter` (number, 52).

Тексты формы:
- `extend`: label `Keep child sessions warm instead of compacting them`; hint `While a parent session up the head tree is live and not dimmed, types "." into the idle child session to refresh its prompt cache. Needs Auto-compact on.`
- `extendAfter`: label `Send "." after idle for, minutes`; hint `From 1 to 55: Claude Code compacts on its own at minute 56.`
- ошибка: `must be from 1 to 55`

- [ ] **Step 1: Падающие тесты.** config-shape: умолчания `extend: false, extendAfter: 52`; `extendAfter` из `[0, 56, 52.5, 'x']` → 52; `extend: 'yes'` → `false`. settings-form: список полей вкладки из пяти id, умолчания совпадают; `extendAfter` `'1'` и `'55'` годятся, `'0'`, `'56'`, `'52.5'` — нет; включение `extend` уходит патчем `{ autoCompact: { extend: true } }`.
- [ ] **Step 2:** `npm test` — FAIL.
- [ ] **Step 3: Реализация** и тексты доков. Правило в `state-sources.md`: кто кандидат; галка «dim stale» не читается и почему; `/compact` не опережает `.` и таблица исходов; метка `autoExtend` как единственный предикат для `cache-warn`; цена — свой `updated` у предка `.` не двигает.
- [ ] **Step 4:** `npm test` (с `no-private-data`), `cargo test` — PASS.
- [ ] **Step 5:** commit `feat(settings): autoCompact.extend и extendAfter`.

---

После задач: push и PR по команде head; мерж и выкатка — не в этой ветке задач. Живая проверка (ребёнок получает `.` на 52-й минуте, `wait` на месте, кнопка не мигает) — после выкатки ccfzf, затем пикера.
