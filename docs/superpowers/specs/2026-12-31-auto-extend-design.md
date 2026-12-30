# Auto extend на выбранное время (ccfzf-picker + ccfzf + windows11-manager)

## Зачем

Когда конкретная Claude-сессия нужна несколько часов, её кеш промпта нужно принудительно продлевать точкой `.` на выбранное время — независимо от пары родитель-ребёнок, статуса тусклости, порога контекста `extendThreshold` и флага `Auto-compact: off`. За такими сессиями (как и за сессиями с автоматическим прогревом родитель-ребёнок) не нужно следить, поэтому они не должны загораться красным в `windows11-manager` dashboard и на кнопках доски.

Решения владельца:
- 30.12 (задача в `tasks.md`): сценарий — сессия нужна несколько часов, force autoextend на время, выбор времени как у `Snooze…`; работает независимо от пары родитель-ребёнок.
- 31.12 (промпт): пункт в `^K` пикера после `Auto-compact`, название `Auto extend`, время от 1 до 8 часов + custom.
- 31.12 (`1b` → `1a`, ок на дизайн): сессии с `autoextend` (и ручным на время, и автоматическим родитель-ребёнок) не должны загораться красным в `windows11-manager` dashboard.
- Консультант `.consult` (`fable`, 31.12, K1–K3, приняты в `1a`):
  - K1: ручной `Auto extend` работает даже при `Auto-compact: off` (`--force` в `claude-wt session extend`).
  - K2: компактная метка остатка времени в строке списка (как у `Snooze`, с подсказкой `Auto extend until HH:MM`), в `^K` — `Stop auto extend` + `Auto extend…` (как `Unsnooze` + `Snooze…`), и строка в `Session info`.
  - K3: ручной force `Auto extend` игнорирует `extendThreshold` (10%) — греет любую живую Claude-сессию с `cacheAt`.

## Подходы

- **A (выбран):** локальный `~/.config/ccfzf-picker/auto-extend.json` (`{ active: { [id]: untilSec }, last?: sec }`), как `snooze.json`; флаг `--force` в `claude-wt session extend` (`ccfzf`); поле `autoExtend: string[]` в существующем `POST /claude-wt/cache-warn` из пикера в `windows11-manager`.
  - Мгновенный отклик в UI, переживает перезапуск пикера, минимум правок в `ccfzf` (~15 строк кода), один источник истины (`auto_compact::extend_candidates`) для пикера, дашборда и доски.
- **B (отвергнут):** хранить сроки в `~/.ccfzf.autoextend.json` на машине агрегатора и возить в `--state`. Таймер всё равно работает только для локальных WezTerm-окон (`windowHost`); хранение на сервере добавит SSH-круги на каждый клик и лишнюю схему `--state`.
- **C (отвергнут):** только пикер без `--force` в `ccfzf`. Ломает сценарий `Auto-compact: off` + `Auto extend` (K1): `claude-wt session extend` отказывает с `reason: "disabled"`.

## Дизайн

### 1. `ccfzf`: флаг `--force` в `claude-wt session extend`
- `claude-wt session extend <session> [--min-idle <min>] [--force] [--dry-run]`.
- В `idleType` (`cli/lib/commands/session-compact.mjs`): только `session extend` (через `spec.allowForce: true`) принимает `--force`; при `opts.force === true` пропускается проверка `row.autoCompact === false`. `session compact` флаг `--force` отвергает (как чужой).
- Остальные проверки (живая Claude-сессия, WezTerm, пустое поле `❯`, `--min-idle`, тихий хук `wt-progress.sh`) без изменений.
- В лог `~/.ccfzf/typed.jsonl` при `--force` пишется `force: true` (удобно видеть ручной прогрев).

### 2. `ccfzf-picker`: ручной `Auto extend` и передача `autoExtend` в `windows11-manager`
- **Хранилище:** `~/.config/ccfzf-picker/auto-extend.json` (`{ active: { [id]: untilSec }, last?: sec }`), команды Tauri `load_auto_extend` / `save_auto_extend` (`src-tauri/src/main.rs`). После `save_auto_extend` поллер пересчитывает метки (`mark_extend`), чтобы `autoExtend` и `cache-warn` обновились сразу без 30-секундной паузы.
- **Чистый JS-модуль:** `frontend-src/session-auto-extend.js` (UMD, как `session-snooze.js`):
  - `AUTO_EXTEND_DURATIONS`: `1h`..`8h` с клавишами `'1'`..`'8'` (`3600`..`28800` сек).
  - `normalizeAutoExtendState(raw)`, `setAutoExtend(state, id, durationSec, nowSec)`, `stopAutoExtend(state, id)`, `pruneAutoExtend(state, nowSec, closedIds)`, `activeUntil(state, id, nowSec)`.
  - Для парсинга и форматирования переиспользуются `parseSnoozeDuration`, `formatSnoozeRemaining`, `formatUntilClock` из `SessionSnooze`.
- **Меню `^K` (`session-actions.js`, `sessions.html`, `action-icons.js`, `features.js`):**
  - Условия показа — те же, что у `auto-compact`: `row && row.id && row.live && !winLocal && row.source !== 'local' && vendor.autoCompact && (cfg.autoCompact || {}).enabled === true` (галки `extend` / `extendParents` НЕ требуются).
  - Расположение — сразу после пункта `auto-compact`.
  - Если ручной `Auto extend` активен (`opts.autoExtendUntil > 0`): сначала `Stop auto extend` (`id: 'auto-extend-stop'`), затем `Auto extend…` (`id: 'auto-extend'`). Иначе только `Auto extend…`.
  - Подменю `<имя> — Auto extend` (`menuSubmenu = 'auto-extend'`):
    - Если есть `last`: `<last> (last)` на клавише `e`, справа `until HH:MM · e`.
    - Периоды `1h`..`8h` на клавишах `1`..`8`, справа `until HH:MM · <key>`.
    - `Custom…` на клавише `c` — инлайн-ввод тем же парсером `parseSnoozeDuration` с живым `until HH:MM` и проверкой ошибок `use 2h 30m`.
    - Разделитель и `← Back` (`Esc`).
  - Иконка в `action-icons.js` (монохромный inline SVG по теме для `auto-extend` и `auto-extend-stop`). Записи фич `auto-extend` и `auto-extend-stop` в `features.js`.
- **Индикация:**
  - В строке списка (и в карточках) рядом с именем (как `snoozeBadgeHtml` / `.snooze-until`): компактная метка `<span class="extend-until" title="Auto extend until HH:MM">...</span>` с простым SVG-значком прогрева и остатком `3h 40m` (табличные цифры, `--fg-dim`). Для автоматического родитель-ребёнок метка срока не рисуется — только для ручного `Auto extend` со сроком.
  - В `Session info` (`session-info.js`): строка `auto extend: 3h 40m (until HH:MM)`.
- **Таймер и маркировка в Rust (`auto_compact.rs`, `poller.rs`, `state_source.rs`):**
  - `load_json("auto-extend.json")` читает активные записи (`until > now`) и в `tick()`, и в `poller.rs` (`mark_extend`).
  - В `extend_candidates`: два источника кандидатов:
    1. Автоматические (как раньше): `s.enabled && (s.extend || s.extend_parents)`, `!flag_off`, `context >= s.extend_threshold`, `held.contains(id)`.
    2. Ручные (`manual_extend_ids`, где `active[id] > now`): при `s.enabled`, **независимо от** `s.extend`/`s.extend_parents`, родства, `stale`/`snooze`, `extend_threshold` и `flag_off` (`Auto-compact: off`). Требуется только живая Claude-сессия в `idle`/`review` с окном WezTerm на `windowHost` (проверка `contextPct` для ручного не обязательна — используется `unwrap_or(0.0)`).
  - В `Memory::plan`: для ручной сессии не проверять `flag_off` (только для автоматической ветки и `/compact`!). Если точка не ушла и `flag_off` — `/compact` не слать (ниже `threshold` или `flag_off` — только повтор `.` пока жив кеш). `Action::Extend { force: bool }`: при `force: true` `state_source::run_extend` добавляет `--force` к `claude-wt session extend`.
  - `mark_extend` ставит `session["autoExtend"] = true` для всех кандидатов из `extend_candidates` (автоматических + ручных).
- **Передача в `windows11-manager` (`frontend-src/cache-warn.js`, `sessions.html`):**
  - `cacheWarnSets(rows, state, warnMin, wakes = [], from = '')` собирает уникальный отсортированный список `autoExtend` (все `row.id` с `row.autoExtend === true`) и кладёт его полем `autoExtend: [...]` (если не пуст) в `body` для всех трекеров из `state.windowHosts` — точно так же, как `wakes` (включая случай `warnMin === 0`).
  - В `sessions.html`: `rows` для `cacheWarnSets` строятся, если `CONFIG.cacheWarnMinutes > 0 || wakes.length > 0 || hideOn || hasAutoExtend`.
  - Когда `autoExtend` пустеет, отправитель шлёт пустой набор без `autoExtend`, и `windows11-manager` снимает список для этого `from`.

### 3. `windows11-manager`: гашение красного в dashboard и на доске
- `parseCacheWarn` (`src/claude-wt/taskbar-helpers.js`): дополнительно парсит `autoExtend` (массив непустых строк → `Set<string>`), в том числе при `warnMin: 0`.
- `startTaskbarState` (`src/mqtt/taskbar.js`): хранит `autoExtendBy` по `from` (объединение `autoExtendIds()`), сохраняет в `data/auto-extend.json` (рядом с `snooze-wakes.json`, опциональный путь `autoExtendFile`), при изменении зовёт `onAutoExtendChange` → `slotsWait?.poke()`.
- `cacheRed(session, status, nowSec, redMin, autoExtendIds)` (`src/claude-wt/cache-red-helpers.js`): если `autoExtendIds?.has(session?.id)` → возвращает `false`.
- `createDashboard` (`src/claude-wt/dashboard/index.js`, `render.js`) и `createDock` (`src/claude-wt/dock/slots.js`): получают `autoExtendIds: () => taskbar.autoExtendIds()` из `src/mqtt/service.js` и передают в `cacheRed`.

## Вне скоупа
- Синхронизация ручного `Auto extend` между машинами и телефонное меню.
- Codex и `agy` (`session extend` только для Claude Code).
- Новые настройки на вкладке Auto-compact.
