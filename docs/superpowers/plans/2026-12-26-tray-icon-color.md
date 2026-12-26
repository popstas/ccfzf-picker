# Цвет иконки трея: план

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans.

**Goal:** иконка трея видна на светлой панели Windows, её цвет выбирается отдельно от темы.

**Architecture:** `TrayLook` (`src-tauri/src/tray_unread.rs`) остаётся единственным местом, где рисуется значок: к числу и связи добавляются выбор цвета и цвет панели. Выбор приходит из `apply_config` и на старте, цвет панели — из такта `tray_unread::spawn`.

**Tech Stack:** Rust (Tauri 2, крейт `windows` 0.61), JS-форма настроек, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-26-tray-icon-color-design.md`

## Global Constraints

- Ключ `trayIconColor`; значения `system`, `white`, `black`; умолчание `system`; подписи `As system`, `White`, `Black`.
- Чёрный `[0x1F, 0x1F, 0x1F]`, белый `[0xFF, 0xFF, 0xFF]`.
- Новых крейтов нет, только feature `Win32_System_Registry` у `windows`.
- `TrayLook` не держит `TrayIcon` (сторож `tray_look_keeps_no_icon_handle`).

## Review Focus

- Опечатка в `trayIconColor`: иконка как при `system`, строка в журнале (даёт `config_choice`).
- Значения `SystemUsesLightTheme` нет: иконка белая.
- Тема сменилась, пока человек отошёл или список ещё не опрошен: иконка всё равно перекрашивается.
- Выбран `white` или `black`: смена темы Windows иконку не трогает.
- Перекраска не задевает кружок, цифру и красную точку.

### Task 1: Цвет в TrayLook

**Files:** `src-tauri/src/tray_unread.rs`, `src-tauri/src/main.rs`, `src-tauri/Cargo.toml` (тесты в тех же `.rs`)

**Produces:** `const TRAY_ICON_COLORS: [(&str, &str); 3]` в `main.rs` рядом с `THEMES`; `TrayLook::set_color(&self, color: &'static str)`, `TrayLook::set_light_panel(&self, light: bool)`.

- [ ] Тесты в `tray_unread.rs`:

```rust
#[test]
fn icon_color_follows_the_choice_then_the_panel() {
    assert_eq!(ink("system", false), WHITE);
    assert_eq!(ink("system", true), BLACK);
    for light in [false, true] {
        assert_eq!(ink("white", light), WHITE);
        assert_eq!(ink("black", light), BLACK);
    }
}

#[test]
fn tint_keeps_transparency() {
    assert_eq!(tint(&[255, 255, 255, 255, 0, 0, 0, 0], BLACK), [0x1F, 0x1F, 0x1F, 255, 0x1F, 0x1F, 0x1F, 0]);
}

#[test]
fn marks_keep_their_colors_on_a_black_icon() {
    let out = compose(&white(16), 16, 16, BLACK, 3, &Link::Down("timeout".into()));
    assert_eq!(pixel(&out, 16, 1, 1), [0x1F, 0x1F, 0x1F, 0xFF]);
    assert_eq!(pixel(&out, 16, 9, 15), ORANGE);
    assert_eq!(pixel(&out, 16, 13, 2), [0xE5, 0x39, 0x35, 0xFF]);
}
```

  В `main.rs` — тест, что `config_choice(&config, "trayIconColor", "system", &TRAY_ICON_COLORS)` даёт `system` на пустом конфиге и на `"pink"`, `black` на `" Black "`.
- [ ] Прогнать: не собирается, `ink` и `tint` не определены.
- [ ] `fn ink(color: &str, light_panel: bool) -> [u8; 3]`, `fn tint(rgba: &[u8], ink: [u8; 3]) -> Vec<u8>` (меняет только RGB), `compose` получает `ink` четвёртым аргументом и красит до кружка и точки. Старые вызовы `compose` в тестах — с `WHITE`.
- [ ] Состояние `TrayLook` — структура с именованными полями вместо пары: `count`, `link`, `color` (`"system"`), `light_panel` (`false`). `draw` ставит шаблонность `color == "system"` (на Windows флаг не действует); комментарий рядом поправить.
- [ ] `fn light_panel() -> bool`: на Windows `RegGetValueW` с `RRF_RT_REG_DWORD`, любая ошибка — `false`; на остальных `false`.
- [ ] `spawn`: в начале каждого оборота, до проверок опроса и `user_idle`, читать `light_panel()` и на смене звать `set_light_panel`.
- [ ] `main.rs`: одна функция ставит цвет из конфига через `config_choice`; зовут её `apply_config` (через `try_state`) и `setup` сразу после `app.manage(TrayLook…)`.
- [ ] Тесты Rust зелёные, коммит `feat: цвет иконки трея по панели задач и из конфига`.

### Task 2: Поле в настройках и доки

**Files:** `frontend-src/settings-form.js`, `test/theme.test.js`, `config.example.yml`, `docs/settings.md`, `docs/interface.md`, `docs/rules/theme.md`

- [ ] Тест в `test/theme.test.js`: `TRAY_ICON_COLORS` в `settings-form.js` и в `main.rs` совпадают значениями и подписями (`system/As system`, `white/White`, `black/Black`); поле `trayIconColor` стоит сразу после `theme`, умолчание `system` в форме и в Rust.
- [ ] Прогнать: падает.
- [ ] Поле `{ id: 'trayIconColor', label: 'Tray icon', type: 'choice', default: 'system', options: TRAY_ICON_COLORS, hint: 'As system follows the taskbar (the menu bar on a Mac), not the theme above.' }`.
- [ ] `config.example.yml`: `trayIconColor: system` после `theme` с комментарием. `docs/settings.md` (Window popup), `docs/interface.md` (пункт про иконку трея), `docs/rules/theme.md` (короткое правило: цвет иконки от `theme` не зависит, `system` — `SystemUsesLightTheme`, а не `AppsUseLightTheme`).
- [ ] `npm test` зелёный, коммит `feat: настройка Tray icon отдельно от темы`.
