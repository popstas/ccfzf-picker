# Прогрев кеша родителя Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** idle-head получает `.` вместо `/compact`, пока на любой глубине под ней работает дочерняя сессия.

**Architecture:** новый предикат `over_working_descendant` рядом с `under_live_ancestor` в `place_order.rs`; `extend_candidates` объединяет два множества по двум независимым галкам. Таймер, отправка и метка `autoExtend` уже ходят через `extend_candidates` и не меняются.

**Tech Stack:** Rust (Tauri 2), JS без зависимостей, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-27-warm-parents-design.md`

## Global Constraints

- Ключ `autoCompact.extendParents`, умолчание `false`, включает только явное `true`.
- Подпись: `Keep parent sessions warm while their children are working`; подсказка - дословно из спеки.
- Интерфейс по-английски, комментарии и `docs/rules/` по-русски. Имён машин в репо нет.
- Новых минут и порогов нет. Копию отбора на JS не заводить.

## Review Focus

Каждая строка закреплена тестом в задаче 1 или 2.

- Окно работающего ребёнка свёрнуто (режим background) - head всё равно греется.
- Забытая фоновая команда (`shell: true`, тишина 2 ч) - head не греется.
- Ребёнок ждёт ответа человека (`question`) - не работа.
- Работает внук, координатор посередине простаивает или мёртв - head греется.
- Включена только новая галка - простаивающий ребёнок `.` не получает.

### Task 1: Предикат и таймер

**Files:** Modify `src-tauri/src/place_order.rs` (`Row`, `all_rows`, рядом с `under_live_ancestor`), `src-tauri/src/auto_compact.rs` (`Settings`, `settings_from`, `extend_candidates`, шапка модуля). Тесты - в тех же файлах.

**Interfaces:**
- Consumes: `all_rows`, `parent_index`, `snoozed_in_tree`, `Stale::is_stale`.
- Produces: `pub fn over_working_descendant(state: &Value, config_host: &str, stale: &Stale) -> HashSet<String>`; поле `Row.working: bool`; поле `Settings.extend_parents: bool`.

- [ ] **Step 1: Тесты предиката** в `place_order.rs`, на заготовках `kin`/`under` (сделать парную `over(sessions) -> Vec<String>`). `kid` ниже - ребёнок `head`:

| Тест | Ребёнок (или цепочка) | Ожидание |
|---|---|---|
| `rabotayushchiy_rebyonok` | `state: "active"` | `["head"]` |
| `fonovaya_komanda` | `state: "idle"`, `shell: true` | `["head"]` |
| `ne_rabota` | по одному: `idle`; `review`; `question`; `active` с `live: false` | пусто |
| `tishina_dva_chasa` | `shell: true`, `updated: KIN_NOW - 7200` | пусто; с `KIN_NOW - 7199` - `["head"]` |
| `svyornutyy_i_szhatyy` | `active`, окно `minimized: true`, `compactAt: KIN_NOW - 660` при `updated: KIN_NOW - 700` | `["head"]` |
| `vnuk_cherez_koordinatora` | `grand` ← `head` ← `kid(active)`; второй раз `head` с `live: false` | `["grand", "head"]` оба раза |
| `otlozhennaya_vetka` | `active`; отложена `head`, затем отложен сам `kid` (`with_snooze`) | пусто оба раза |

- [ ] **Step 2:** прогнать `cargo test over_working` и новые имена - не собирается, функции нет.
- [ ] **Step 3: Реализация.** `working` = `active.agent.state == "active"` или `shell == true` у сессии либо её `worker`. Держит строка, у которой `live && working && !stale.is_stale(false, 0.0, r.last_activity, snoozed_set.contains(&r.id), 0.0)`; от неё подняться по `parent_index` до корня и положить всех предков. В комментарии - почему не `dim`: свёрнутое окно ребёнка работе не мешает.
- [ ] **Step 4: Тесты таймера** в `auto_compact.rs`:
  - `settings_from`: `extendParents` по умолчанию `false`, `"true"` строкой - `false`, `true` - `true`.
  - head (`contextPct` 16, `cacheAt` 52 минуты назад) с `active`-ребёнком: `{extend: false, extend_parents: true}` - `[Extend]` для head; `{extend: true, extend_parents: false}` - head не кандидат, на 58-й `[Compact]`.
  - `{extend: false, extend_parents: true}`, живая head и простаивающий ребёнок на 52-й минуте - пусто, на 58-й у ребёнка `[Compact]`.
  - ребёнок закончил (`idle`, `shell` нет): head на 58-й - `[Compact]`.
  - `mark_extend` с `extendParents: true` ставит head `autoExtend`.
- [ ] **Step 5: Реализация.** `extend_candidates`: выход при `!enabled` или обеих выключенных галках; `held` - объединение `under_live_ancestor` (если `extend`) и `over_working_descendant` (если `extend_parents`). Остальной отбор не трогать.
- [ ] **Step 6:** полный `cargo test` зелёный, предупреждений нет. Коммит `feat(auto-compact): прогрев кеша родителя, пока работает ребёнок`.

### Task 2: Настройка и доки

**Files:** Modify `frontend-src/config-shape.js` (умолчания, `normalizeAutoCompact`, комментарий), `frontend-src/settings-form.js`, `frontend-src/features.js` (`CONFIG_FLAGS`), `README.md`, `README_ru.md`, `docs/settings.md`, `docs/rules/state-sources.md`. Test: `test/config-shape.test.js`, `test/settings-form.test.js`.

**Interfaces:** Consumes: ключ `autoCompact.extendParents` из задачи 1.

- [ ] **Step 1: Тесты.** Порядок полей вкладки: `enabled`, `threshold`, `after`, `extend`, `extendParents`, `extendAfter`, `extendThreshold`; умолчание формы равно `normalizeConfig({}).autoCompact.extendParents` (`false`); `'yes'` - `false`; отмеченная галка уходит патчем `{ autoCompact: { extendParents: true } }`. Дополнить существующие `deepStrictEqual` по `autoCompact`.
- [ ] **Step 2:** `npm test` красный на новых проверках.
- [ ] **Step 3: Реализация.** Поле типа `bool` после `autoCompact.extend`; подпись и подсказка из спеки. В подсказке `extendThreshold` заменить `a child` на `a session`: порог теперь общий.
- [ ] **Step 4: Доки.** В четырёх файлах - новая галка, что считается работой, предел 2 часа, независимость от `extend`. В `state-sources.md` ещё причина, почему не `dim`, и даты решений.
- [ ] **Step 5:** `npm test` зелёный. Снимок вкладки Auto-compact в окне 900×640: подпись не обрезана. Коммит `feat(settings): галка прогрева родительских сессий`.
