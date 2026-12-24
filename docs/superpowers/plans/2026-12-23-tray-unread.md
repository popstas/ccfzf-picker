# Непрочитанные в иконке трея: план

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** иконка трея показывает число непрочитанных сессий, клик при них открывает Answer.

**Architecture:** новый модуль `src-tauri/src/tray_unread.rs` держит чистые функции (разбор кадра, рисунок, выбор окна) и поток опроса менеджера. Иконку и подсказку ставит одно место (`TrayLook`), которому сообщают свои половины и сторож MQTT, и поток непрочитанных.

**Tech Stack:** Rust, Tauri 2; менеджер — `manager_answers::frame` по loopback. Новых зависимостей нет.

**Spec:** `docs/superpowers/specs/2026-12-23-tray-unread-design.md`

## Global Constraints

- Подписи для человека — по-английски, комментарии и имена тестов — по-русски (`docs/rules/language.md`).
- Опрос раз в 5 секунд, только на Windows; человек отошёл (`user_idle::away(poller::AWAY_AFTER)`) — такт пропускается.
- Сеть только из фонового потока: клик по иконке берёт запомненные id и запроса не ждёт.
- windows11-manager, его маршруты и настройки пикера не меняются.
- Цвета: оранжевый `FF9800`, цифра `201400`, красный `E53935` (как сейчас).

## Review Focus

- Менеджер не отвечает или перезапускается: число пропадает, а не висит старым; в журнал — одна строка, не строка каждые 5 секунд.
- Клик по иконке, когда Answer открыт и ответили на последнюю: окно закрывается, а не открывается список.
- Быстрый двойной клик: окно открылось и осталось, а не открылось и погасло.
- Число и обрыв MQTT меняются одновременно из двух потоков: ни одна метка не стирает другую.
- Непрочитанных 10 и больше: `9+`, а не выход за границы картинки.

---

### Task 1: рисунок и подсказка

**Files:**
- Create: `src-tauri/src/tray_unread.rs` (и `mod tray_unread;` в `main.rs`)
- Modify: `src-tauri/src/mqtt_status.rs` (`badge`, `Link::tooltip` и их тесты)
- Modify: `src-tauri/src/main.rs` (`spawn_mqtt_watch`)

**Interfaces:**
- Produces:
  - `tray_unread::badge(rgba: &[u8], width: u32, height: u32, count: usize) -> Vec<u8>`; `count == 0` — картинка без изменений
  - `tray_unread::tooltip(count: usize, link: &mqtt_status::Link) -> String`
  - `struct TrayLook` (управляемое состояние или `Arc`): `set_link(&self, Link)`, `set_count(&self, usize)`; обе под одним `Mutex` и обе перерисовывают иконку целиком: обычная → `tray_unread::badge` → `mqtt_status::badge` при `link.badged()`

Геометрия в долях от сетки 16×16; пиксель картинки другого размера берёт клетку `x * 16 / width`, `y * 16 / height`:

- оранжевый диск: центр (9.5, 9.5), радиус 6.5, вокруг прозрачное кольцо 1;
- красный диск: центр (13.5, 2.5), радиус 2.5, кольцо 0.7; рисуется после оранжевого;
- расстояние — от центра клетки (`x + 0.5`, `y + 0.5`).

Цифры, левый верхний угол (7, 6), у `9+` — (5, 6):

```
1: 00110 01110 00110 00110 00110 00110 01111
2: 11110 00011 00011 01110 11000 11000 11111
3: 11110 00011 00011 01110 00011 00011 11110
4: 11011 11011 11011 11111 00011 00011 00011
5: 11111 11000 11000 11110 00011 00011 11110
6: 01110 11000 11000 11110 11011 11011 01110
7: 11111 00011 00011 00110 00110 01100 01100
8: 01110 11011 11011 01110 11011 11011 01110
9: 01110 11011 11011 01111 00011 00011 01110
9+: 01100000 10010000 10010010 01110111 00010010 00010000 01100000
```

- [ ] **Step 1: тесты.** В `tray_unread.rs` (картинка — белая 16×16):
  - `no_unread_leaves_the_icon_alone`: `badge(.., 0) == вход`
  - `badge_puts_an_orange_disc_in_the_lower_right_corner`: пиксель (9, 14) — `[0xFF, 0x98, 0x00, 0xFF]`, (1, 1) — белый
  - `badge_draws_the_digit`: для `count = 1` пиксель (9, 6) — `[0x20, 0x14, 0x00, 0xFF]`, (7, 6) — оранжевый
  - `ten_and_more_read_as_nine_plus`: `badge(.., 10) == badge(.., 250)`, и `badge(.., 9) != badge(.., 10)`
  - `badge_scales_with_the_icon`: на 32×32 пиксель (18, 28) оранжевый
  - `tooltip_names_the_count`: `0` и `Connected` → `ccfzf-picker`; `1` → `ccfzf-picker — 1 unread session`; `3` → `ccfzf-picker — 3 unread sessions`; `3` и `Down("timeout")` → `ccfzf-picker — 3 unread sessions — MQTT disconnected: timeout`; `0` и `Down("timeout")` → `ccfzf-picker — MQTT disconnected: timeout`

  В `mqtt_status.rs` тесты точки переписать на правый верхний угол: (13, 2) красный, (12, 12) белый, кольцо есть в строке 2.
- [ ] **Step 2:** `cd src-tauri && cargo test tray_unread mqtt_status` — падают (фильтр у `cargo test` один: гонять двумя командами).
- [ ] **Step 3:** реализовать; `Link::tooltip` заменить на `tray_unread::tooltip`, `spawn_mqtt_watch` — на `TrayLook::set_link`. Пункт меню MQTT остаётся как был.
- [ ] **Step 4:** `cargo test` — зелёный, без предупреждений.
- [ ] **Step 5:** коммит `feat(tray): рисунок числа непрочитанных, точка MQTT сверху`.

### Task 2: опрос менеджера

**Files:**
- Modify: `src-tauri/src/tray_unread.rs`, `src-tauri/src/manager_answers.rs` (`endpoint_now` → `pub(crate)`), `src-tauri/src/main.rs` (запуск в `setup` после сборки трея)

**Interfaces:**
- Consumes: `TrayLook::set_count`, `manager_answers::endpoint_now`, `manager_answers::frame(http, None, false, None, None)`
- Produces:
  - `tray_unread::ids_of(frame: &serde_json::Value) -> Vec<String>`: порядок менеджера (самая давняя первая)
  - `struct Unread(Mutex<Vec<String>>)` в `app.manage`, `fn oldest(&self) -> Option<String>`
  - `tray_unread::spawn(app: tauri::AppHandle)`; на не-Windows не зовётся

- [ ] **Step 1: тесты** на `ids_of`:
  - `{"waiting":[{"id":"a","name":"x"},{"id":"b","name":"y"}]}` → `["a","b"]`
  - нет `waiting`, `waiting` не массив, `null` → пусто
  - запись без `id` или с пустым `id` пропущена
- [ ] **Step 2:** `cargo test ids_of` — падает.
- [ ] **Step 3:** реализовать. Отказ (`Err`) — пустой список; в журнал (`ccfzf_log!`) — только на смену «отвечает ↔ не отвечает». Первый опрос — сразу, без ожидания такта. `set_count` зовётся только на смену числа, id запоминаются каждый раз.
- [ ] **Step 4:** `cargo test` — зелёный.
- [ ] **Step 5:** коммит `feat(tray): число непрочитанных от менеджера раз в 5 секунд`.

### Task 3: клик и доки

**Files:**
- Modify: `src-tauri/src/main.rs` (`run_tray_action`, ветка `"sessions"`), `src-tauri/src/tray_unread.rs`
- Modify: `README.md`, `README_ru.md`, `docs/interface.md`, `docs/settings.md`, `docs/rules/hotkeys-and-tray.md`

**Interfaces:**
- Produces: `enum TrayTarget { Picker, CloseAnswers, Answers(String) }` и чистая `tray_unread::target(picker_active: bool, answers_active: bool, oldest: Option<String>) -> TrayTarget`

«Активно» для окна — погашено только что (`LastHidden` в пределах `DEBOUNCE`: клик по трею сначала уводит фокус) или видно и в фокусе (`window_focused`).

- [ ] **Step 1: тесты** на `target`:
  - `(false, false, Some("a"))` → `Answers("a")`
  - `(false, false, None)` → `Picker`
  - `(true, false, Some("a"))` → `Picker` (повторный клик гасит список)
  - `(false, true, None)` и `(false, true, Some("a"))` → `CloseAnswers`
- [ ] **Step 2:** `cargo test target` — падает.
- [ ] **Step 3:** реализовать. `Picker` → `toggle_picker`; `CloseAnswers` → `toggle_window(app, Win::Answers, None)`; `Answers(id)` → `open_answers` с этим id. Перед `open_answers` проверить и записать `LastToggle[Win::Answers]` тем же `DEBOUNCE`, что `toggle_window`: второй клик двойного щелчка окно не гасит. Сторож `every_tray_click_action_is_handled` и `test/tray-actions.test.js` остаются зелёными без правок таблицы.
- [ ] **Step 4:** доки: значок, что считается непрочитанным, клик, место красной точки. В `hotkeys-and-tray.md` — правило: рисует одно место (`TrayLook`), число — из менеджера без `includeSeen`, поэтому Answer открывается с id (кадр без id при `answersIncludeSeen` начал бы с уже просмотренной).
- [ ] **Step 5:** `npm test` и `cargo test` — зелёные. Коммит `feat(tray): клик при непрочитанных открывает Answer`.

### Task 4: выкатка и живая проверка

- [ ] PR в `master`, ветка выкачена на nb и мак скриптами `data/scripts/` (захват `claude-wt deploy`).
- [ ] Цена опроса на nb: 10 запросов `http://127.0.0.1:9722/claude-wt/session-answers` подряд, медиана времени — в описание PR. Больше 300 мс — не мержить, написать head.
- [ ] Живьём на nb (после 30 секунд простоя): снимок трея с числом; клик открывает Answer на самой давней непрочитанной; повторный клик закрывает; без непрочитанных клик открывает список; число в трее совпадает с `waiting` маршрута.
- [ ] Обрыв MQTT вживую не ломать: метка покрыта тестом.
- [ ] Мерж через `claude-wt deploy merge`, затем цели обратно на `master`.
