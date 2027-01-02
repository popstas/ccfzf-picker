#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use chrono::{Local, NaiveDate, NaiveDateTime, TimeZone};
use tauri::menu::{CheckMenuItem, Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager};
// GlobalShortcutExt — тот самый трейт, без которого `app.global_shortcut()`
// не резолвится.
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

mod chat;
mod claude_usage;
mod config_file;
mod desktop_store;
mod editor;
mod icons;
mod local_ccfzf;
mod local_path;
// `#[macro_use]`, а не `use` по файлам: `ccfzf_log!` зовут четыре модуля из
// пяти ниже, и все они объявлены после этой строки — макрос виден им всем.
#[macro_use]
mod log;
mod input_focus;
mod layout_hotkeys;
mod manager_answers;
mod manager_http;
mod merge_state;
mod place_order;
mod poller;
mod proc;
mod project_hotkeys;
mod reopen;
mod scrim;
mod session_name;
mod requests;
mod single_instance;
mod state_memo;
mod state_patch;
mod state_source;
mod state_stream;
mod tracker_signal;
mod tray_unread;
mod usage;
mod user_idle;
mod view;
mod view_pipe;
mod webview_memory;
mod wezterm_bell;
mod window_zones;
// После `mod log`: макрос `ccfzf_log!` виден модулю только ниже своего объявления.
mod auto_compact;
mod login;

/// Кнопка, снятая неровно, даёт две посылки подряд, и вторая закрывала бы
/// только что открытое окно. Тот же ограничитель стоит в соседнем пикере.
const DEBOUNCE: Duration = Duration::from_millis(400);

/// Окна пикера. Список, быстрый ввод задачи и ответы — одна страница
/// (`sessions.html`), роль она берёт из метки окна; у View и переписки свои.
/// Видимость, фокус и дребезг считаются на каждое окно отдельно.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Win {
    Picker,
    Ask,
    Answers,
    /// Картинка или md (`view.rs`).
    View,
    /// Переписка сессий (`chat.rs`). Последним: порядок — индексы массивов.
    Chat,
}

impl Win {
    pub(crate) const ALL: [Win; 5] = [Win::Picker, Win::Ask, Win::Answers, Win::View, Win::Chat];

    /// Метка окна в `tauri.conf.json` и в capabilities.
    pub(crate) fn label(self) -> &'static str {
        match self {
            Win::Picker => "picker",
            Win::Ask => "ask",
            Win::Answers => "answers",
            Win::View => "view",
            Win::Chat => "chat",
        }
    }

    /// Строится по требованию (`view::ensure`) и списка не показывает: опрос из-за
    /// него не идёт.
    pub(crate) fn on_demand(self) -> bool {
        matches!(self, Win::View | Win::Chat)
    }

    pub(crate) fn from_label(label: &str) -> Option<Win> {
        Win::ALL.into_iter().find(|w| w.label() == label)
    }

    fn window(self, app: &tauri::AppHandle) -> Option<tauri::WebviewWindow> {
        app.get_webview_window(self.label())
    }

    fn visible(self, app: &tauri::AppHandle) -> bool {
        self.window(app).is_some_and(|w| w.is_visible().unwrap_or(false))
    }
}

/// Видно ли хоть одно окно со списком — это нужно поллеру.
fn poll_visible(visible: [bool; 5]) -> bool {
    Win::ALL.into_iter().zip(visible).any(|(w, visible)| visible && !w.on_demand())
}

/// Видно ли хоть одно окно — подложке и pin «до закрытия» нужно это, а не
/// видимость какого-то одного.
fn any_visible(app: &tauri::AppHandle) -> bool {
    Win::ALL.into_iter().any(|w| w.visible(app))
}

/// Видимые окна пикера, окно в фокусе — последним: подложка поднимает их над
/// собой по очереди, и верхним остаётся то, с которым работают.
#[cfg(any(windows, target_os = "macos"))]
pub(crate) fn visible_windows(app: &tauri::AppHandle) -> Vec<tauri::WebviewWindow> {
    let focus = app.try_state::<PickerFocus>().map(|s| *s.0.lock().unwrap()).unwrap_or_default();
    let mut up: Vec<Win> = Win::ALL.into_iter().filter(|w| w.visible(app)).collect();
    up.sort_by_key(|w| focus[*w as usize].0);
    up.into_iter().filter_map(|w| w.window(app)).collect()
}

/// Дребезг хоткеев — по окну (`Win as usize`).
struct LastToggle(Mutex<[Option<Instant>; 5]>);

/// Когда окно погасло в последний раз. См. `picker_toggle`.
struct LastHidden(Mutex<[Option<Instant>; 5]>);

/// Подсвеченная строка пикера, как её прислала страница (`picker-selection.js`).
///
/// Нужна раскладке группы: клавишу обрабатывает Rust, а спросить страницу из
/// обработчика нельзя. Пусто, пока окно скрыто: `hide_window` выбор забывает,
/// и на скрытом пикере `selected` уходит `null` — активное окно менеджер
/// найдёт сам.
struct PickerSelection(Mutex<Option<String>>);

/// Id из выбора страницы: пустая строка — «ничего не выбрано».
fn selection_id(id: Option<String>) -> Option<String> {
    id.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

#[tauri::command]
fn set_picker_selection(app: tauri::AppHandle, id: Option<String>) {
    if let Some(state) = app.try_state::<PickerSelection>() {
        *state.0.lock().unwrap() = selection_id(id);
    }
}

/// Гасить ли пикер по потере фокуса — текущее значение `hideOnBlur`.
///
/// Живёт в разделяемом состоянии, а не в замыкании обработчика, потому что
/// снять уже зарегистрированный `on_window_event` в Tauri нечем. Обработчик
/// ставится один раз и навсегда, а решение принимает по этому флагу, который
/// переставляет `apply_config`. Регистрируй его по условию — и переключатель в
/// окне настроек молчал бы до перезапуска: выключение не сняло бы уже
/// поставленный обработчик, включение не добавило бы недостающий.
struct HideOnBlur(AtomicBool);

/// Значение `listPersistent`: список не гаснет от открытого из него
/// (`leave_picker`). Флаг — по той же причине, что `HideOnBlur`.
struct ListPersistent(AtomicBool);

/// Позиция pin окна: выключен, до закрытия окна, всегда.
///
/// Включённый pin (`Once` или `Always`) перекрывает два флага конфига сразу:
/// окно не гаснет по blur (`hideOnBlur`) и не рисует подложку (`scrim`).
/// Остальные гашения — Esc, хоткей вызова, Enter и прочие открытия — работают
/// как без него: pin спасает только от потери фокуса (решение Стаса 11.12).
/// Позицию ставит страница (`set_pin`), а `Once` снимает `hide_window`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
enum PinMode {
    Off = 0,
    Once = 1,
    Always = 2,
}

impl PinMode {
    fn parse(word: &str) -> Result<Self, String> {
        match word {
            "off" => Ok(Self::Off),
            "once" => Ok(Self::Once),
            "always" => Ok(Self::Always),
            other => Err(format!("unknown pin mode: {other:?}")),
        }
    }

    fn from_u8(v: u8) -> Self {
        match v {
            1 => Self::Once,
            2 => Self::Always,
            _ => Self::Off,
        }
    }
}

/// Текущая позиция pin. Атомик, а не `Mutex`: её читают `apply_scrim` и
/// обработчик blur, а `set_pin` пишет и тут же зовёт `apply_scrim` —
/// под замком это был бы дедлок, которого не поймает ни один тест.
struct Pin(AtomicU8);

fn pin_now(app: &tauri::AppHandle) -> PinMode {
    app.try_state::<Pin>()
        .map(|s| PinMode::from_u8(s.0.load(Ordering::Relaxed)))
        .unwrap_or(PinMode::Off)
}

fn store_pin(app: &tauri::AppHandle, mode: PinMode) {
    if let Some(state) = app.try_state::<Pin>() {
        state.0.store(mode as u8, Ordering::Relaxed);
    }
}

/// Позиция после гашения окна: «до закрытия» кончился с последним окном,
/// `Always` остаётся.
fn pin_after_hide(mode: PinMode, any_visible: bool) -> PinMode {
    if mode == PinMode::Once && !any_visible { PinMode::Off } else { mode }
}

/// Позиция, которую принимает `set_pin`. `Once` на скрытом окне — нажатие
/// `^G`, обогнанное гашением: окно уже закрыто, и «до закрытия» кончилось.
/// Прими его как есть — и следующий показ шёл бы без подложки и не гас по
/// blur, а страница после `picker-hidden` рисовала бы `off`.
fn pin_on_set(mode: PinMode, visible: bool) -> PinMode {
    if visible { mode } else { pin_after_hide(mode, false) }
}

/// Рисовать ли подложку: флаги конфига решают, пока pin выключен.
fn scrim_shown(wanted: bool, pinned: bool) -> bool {
    wanted && !pinned
}

/// Гасить ли окна по потере фокуса. `own_focused` — фокус у другого окна
/// пикера: переход между своими не гасит ничего.
fn blur_hides(hide_on_blur: bool, pin: PinMode, own_focused: bool) -> bool {
    hide_on_blur && pin == PinMode::Off && !own_focused
}

/// Слово позиции для страницы — обратное `PinMode::parse`.
fn pin_word(mode: PinMode) -> &'static str {
    match mode {
        PinMode::Off => "off",
        PinMode::Once => "once",
        PinMode::Always => "always",
    }
}

/// Держать ли окно поверх всех. Запиненное — нет (решение Стаса 12.12):
/// рядом с ним работают, и закрывать собой чужое окно оно не должно.
/// Без pin — как всегда, `alwaysOnTop` из `tauri.conf.json`.
fn on_top(pin: PinMode) -> bool {
    pin == PinMode::Off
}

/// Поставить всем окнам `alwaysOnTop` по текущему pin.
///
/// Topmost окнам возвращает ещё одна дорога — `reassert_windows_on_top` в
/// `scrim.rs` на Windows, — но только при показе подложки, а её при pin нет
/// (`scrim_shown`). Поэтому при снятии pin на видимом окне эта функция
/// обязана отработать **до** `apply_scrim`: подложка встаёт в полосу topmost
/// и поднимает окна над собой, а не-topmost окно осело бы под ней.
fn apply_on_top(app: &tauri::AppHandle) {
    let top = on_top(pin_now(app));
    for win in Win::ALL {
        let Some(window) = win.window(app) else { continue };
        if let Err(e) = window.set_always_on_top(top) {
            ccfzf_log!("cannot change always-on-top of {}: {e}", win.label());
        }
    }
}

/// Есть ли у окна фокус и когда оно его потеряло — по событиям `Focused`,
/// по записи на окно.
///
/// Свой учёт, а не `is_focused()`: на Windows tao считает фокус по
/// `WM_SETFOCUS`/`WM_KILLFOCUS` верхнего окна, а клавиатурный фокус живёт в
/// дочернем окне WebView2 — ответ там под вопросом. События же те самые, по
/// которым годами гаснет blur, то есть проверены живьём.
#[derive(Default)]
struct PickerFocus(Mutex<[(bool, Option<Instant>); 5]>);

/// Считать ли окно сфокусированным для хоткея вызова.
///
/// Фокус, потерянный в пределах `DEBOUNCE`, ещё свой: клик по иконке трея
/// уводит его раньше, чем доходит до обработчика, и без этой поправки клик
/// по трею поднимал бы запиненное окно, а не гасил. Тот же приём, что у
/// `just_hidden` в `picker_toggle`.
fn seen_focused(focused: bool, blurred_at: Option<Instant>, now: Instant) -> bool {
    focused || blurred_at.is_some_and(|t| now.duration_since(t) < DEBOUNCE)
}

/// Что делает хоткей вызова (и клик по трею).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Toggle {
    Show,
    Hide,
    /// Поднять и дать фокус, не гася.
    Raise,
}

/// Развилка хоткея окна: скрыто — открыть, видно без фокуса — поднять, в фокусе
/// — закрыть. Pin тут ни при чём: окон три, и без фокуса окно бывает без него.
fn toggle_action(visible: bool, just_hidden: bool, focused: bool) -> Toggle {
    if picker_toggle(visible, just_hidden) {
        Toggle::Show
    } else if visible && !focused {
        Toggle::Raise
    } else {
        Toggle::Hide
    }
}

/// Показывать ли окно по нажатию.
///
/// `just_hidden` — окно погасло только что, в пределах `DEBOUNCE`. Без этой
/// отметки иконка в трее перестаёт гасить пикер: клик по ней сначала уводит
/// фокус, окно гаснет по blur, и только потом до обработчика доходит
/// отпускание кнопки — которое видит уже скрытое окно и показывает его заново.
/// `DEBOUNCE` в `toggle_window` этот случай не ловит: он считает промежутки
/// между самими нажатиями и о гашении по blur ничего не знает.
///
/// Цена — своя: намеренное «Esc, сразу клик по иконке» в пределах `DEBOUNCE`
/// не покажет окно. Жест редкий, а обратный случай — иконка, которая не гасит,
/// — встречается на каждом клике.
fn picker_toggle(visible: bool, just_hidden: bool) -> bool {
    !visible && !just_hidden
}

/// `hideOnBlur` из конфига. Умолчание — «гасить»: так пикер вёл себя всегда, и
/// отсутствие ключа не должно оставлять окно висеть поверх чужой работы.
fn hide_on_blur(config: &serde_json::Value) -> bool {
    config
        .get("hideOnBlur")
        .and_then(|v| v.as_bool())
        .unwrap_or(true)
}

/// То же значение, но действующее прямо сейчас.
///
/// Спрашивается в обработчике потери фокуса, а не при его регистрации, потому
/// что снять уже поставленный `on_window_event` в Tauri нечем: решай при
/// регистрации — и переключатель в окне настроек молчал бы до перезапуска.
/// Обработчик поэтому стоит всегда и на каждое событие смотрит на флаг, который
/// переставляет `apply_config` (см. `HideOnBlur`).
///
/// Состояния может не быть только до конца `setup`; тогда действует то же
/// умолчание, что и у конфига, — «гасить».
fn hide_on_blur_now(app: &tauri::AppHandle) -> bool {
    app.try_state::<HideOnBlur>()
        .map(|s| s.0.load(Ordering::Relaxed))
        .unwrap_or(true)
}

/// `listPersistent` из конфига — ложью по умолчанию, включает только `true`.
fn list_persistent(config: &serde_json::Value) -> bool {
    config.get("listPersistent").and_then(|v| v.as_bool()).unwrap_or(false)
}

/// Постоянный список или Answer (`listPersistent`, `answersPersistent`) стоит
/// без системной тени: лежащее сверху затеняло бы соседнее под ним.
fn window_shadow(config: &serde_json::Value, win: Win) -> bool {
    let key = match win {
        Win::Picker => "listPersistent",
        Win::Answers => "answersPersistent",
        _ => return true,
    };
    config.get(key).and_then(|v| v.as_bool()) != Some(true)
}

fn apply_shadows(app: &tauri::AppHandle, config: &serde_json::Value) {
    for win in [Win::Picker, Win::Answers] {
        let Some(window) = app.get_webview_window(win.label()) else { continue };
        let before = window.inner_size().and_then(|s| window.inner_position().map(|p| (s, p)));
        let _ = window.set_shadow(window_shadow(config, win));
        // С тенью уходит и приходит невидимая рамка, а внешний прямоугольник
        // tao не трогает: клиент открытого окна вырос бы на неё, а стоящее на
        // месте окно заново не ставится (`stays_put`). Возвращаем клиент.
        if let Ok((size, pos)) = before {
            if window.inner_size().ok() != Some(size) {
                let _ = window.set_size(size);
                let (left, top) = frame_inset(&window);
                let _ = window.set_position(tauri::PhysicalPosition::new(pos.x - left, pos.y - top));
            }
        }
    }
}

fn list_persistent_now(app: &tauri::AppHandle) -> bool {
    app.try_state::<ListPersistent>()
        .map(|s| s.0.load(Ordering::Relaxed))
        .unwrap_or(false)
}

/// Список уступает открытому из него окну или раскладке: гаснет. С
/// `listPersistent` видимый список остаётся: pin `off` встаёт в `once` той же
/// дорогой, что `^G` (иначе он ушёл бы по blur и лежал бы поверх открытого), а
/// странице уходит `picker-kept` — пустой поиск и закрытое `^K`.
pub(crate) fn leave_picker(app: &tauri::AppHandle) {
    if !(list_persistent_now(app) && Win::Picker.visible(app)) {
        hide_window(app, Win::Picker);
        return;
    }
    if pin_now(app) == PinMode::Off {
        // Слово своё, разбор не откажет.
        let _ = set_pin(app.clone(), pin_word(PinMode::Once).into());
    }
    let _ = app.emit_to(Win::Picker.label(), "picker-kept", ());
}

/// Потеря фокуса: на Windows blur приходит раньше фокуса соседнего окна
/// пикера, поэтому решается через 50 мс на главном потоке. Окно, погашенное
/// нами самими (Esc, Enter, хоткей), остальные не гасит.
fn blur_later(app: &tauri::AppHandle, win: Win) {
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(50));
        // Свой уход на служебное окно — не потеря фокуса, ждём ещё раз после него.
        while input_focus::busy() {
            std::thread::sleep(Duration::from_millis(50));
        }
        let main = app.clone();
        let _ = app.run_on_main_thread(move || {
            if win.window(&main).is_some_and(|w| input_focus::is_front(&w)) {
                // Фокус на месте, а событие о нём не дошло: учёт поправить, не гасить.
                if let Some(state) = main.try_state::<PickerFocus>() {
                    state.0.lock().unwrap()[win as usize].0 = true;
                }
                return;
            }
            if win.visible(&main) && blur_hides(hide_on_blur_now(&main), pin_now(&main), own_focused(&main)) {
                hide_all(&main);
            }
        });
    });
}

/// Окно скрыто — сказать об этом фронтенду.
///
/// Опрос `ccfzf --state` идёт по ssh на другую машину и должен прекращаться
/// вместе с показом. Само по себе скрытое окно webview этого не сообщает:
/// `visibilitychange` на скрытом окне Tauri не приходит, так что единственный
/// надёжный сигнал — этот. Отсюда и требование звать `hide_window` вместо
/// голого `window.hide()` в каждой ветке.
///
/// Уже скрытое окно не гасится повторно: иначе Esc даёт две посылки
/// `picker-hidden` — сначала от явного скрытия, потом от потери фокуса, которая
/// заходит сюда же.
fn hide_window(app: &tauri::AppHandle, win: Win) {
    let Some(window) = win.window(app) else { return };
    if !window.is_visible().unwrap_or(false) {
        return;
    }
    input_focus::hiding(&window);
    let _ = window.hide();
    webview_memory::set_low(&window, true);
    // `once` снимается здесь, на единственной дороге гашения, и **до**
    // `picker-hidden`: страница по нему перерисует кнопку, и Rust к этому
    // моменту уже обязан быть в `off`. Снимай его на показе — и показ на миг
    // шёл бы со старым флагом: без подложки и без гашения по blur. Пока видно
    // другое окно, `once` держится.
    let up = any_visible(app);
    let was = pin_now(app);
    let now = pin_after_hide(was, up);
    store_pin(app, now);
    // Подложка пересчитывается, а не гасится: она нужна, пока видно хоть одно
    // окно. Снятый once — снова «поверх всех», и до подложки: см. `apply_on_top`.
    apply_on_top(app);
    apply_scrim(app, current_fullscreen(app));
    if was != now {
        let _ = app.emit("pin-changed", pin_word(now));
    }
    let _ = app.emit_to(win.label(), "picker-hidden", ());
    reopen::remember(app);
    if let Some(state) = app.try_state::<LastHidden>() {
        state.0.lock().unwrap()[win as usize] = Some(Instant::now());
    }
    if win == Win::Picker {
        if let Some(state) = app.try_state::<PickerSelection>() {
            *state.0.lock().unwrap() = None;
        }
    }
    match win {
        Win::View => view::hidden(app),
        Win::Chat => view::expire_later(app, win),
        _ => {}
    }
    if !poll_visible(Win::ALL.map(|w| w.visible(app))) {
        if let Some(poller) = app.try_state::<poller::Poller>() {
            poller.hidden();
        }
    }
}

fn hide_all(app: &tauri::AppHandle) {
    for win in Win::ALL {
        hide_window(app, win);
    }
}

/// Кому отдать фокус закрытого окна, по порядку. View открывают из Answer,
/// переписку — из списка: туда и назад.
fn focus_heirs(win: Win) -> [Win; 5] {
    match win {
        Win::View => [Win::Answers, Win::Picker, Win::Ask, Win::View, Win::Chat],
        _ => Win::ALL,
    }
}

/// Окно закрыл человек (Esc, свой хоткей, Alt+F4): фокус, бывший у него,
/// переходит соседнему своему окну — иначе следующий Esc ушёл бы в чужую
/// программу. Программные гашения (`open_answers`, плитка, настройки) фокус не
/// раздают: они знают, кому он достанется.
fn dismiss_window(app: &tauri::AppHandle, win: Win) {
    let had_focus = app
        .try_state::<PickerFocus>()
        .is_some_and(|s| s.0.lock().unwrap()[win as usize].0);
    hide_window(app, win);
    if !had_focus {
        return;
    }
    if let Some(next) = focus_heirs(win).into_iter().find(|w| *w != win && w.visible(app)).and_then(|w| w.window(app)) {
        let _ = next.set_focus();
    }
}

/// Фокус у какого-то из видимых окон пикера. Только видимых: у погашенного
/// флаг мог не успеть сняться.
fn own_focused(app: &tauri::AppHandle) -> bool {
    let Some(state) = app.try_state::<PickerFocus>() else { return false };
    let focus = *state.0.lock().unwrap();
    Win::ALL.into_iter().any(|w| focus[w as usize].0 && w.visible(app))
}

/// Есть ли у окна фокус сейчас или был только что (`seen_focused`).
fn window_focused(app: &tauri::AppHandle, win: Win) -> bool {
    app.try_state::<PickerFocus>()
        .map(|s| {
            let (focused, blurred_at) = s.0.lock().unwrap()[win as usize];
            seen_focused(focused, blurred_at, Instant::now())
        })
        .unwrap_or(true)
}

/// Погасло ли окно только что, в пределах `DEBOUNCE` (см. `picker_toggle`).
fn just_hidden(app: &tauri::AppHandle, win: Win) -> bool {
    app.try_state::<LastHidden>()
        .and_then(|s| s.0.lock().unwrap()[win as usize])
        .is_some_and(|t| Instant::now().duration_since(t) < DEBOUNCE)
}

/// Открыто ли окно в глазах человека: видно и в фокусе либо погасло только что —
/// клик по трею сначала уводит фокус.
fn window_active(app: &tauri::AppHandle, win: Win) -> bool {
    just_hidden(app, win) || (win.visible(app) && window_focused(app, win))
}

fn toggle_picker(app: &tauri::AppHandle) {
    toggle_window(app, Win::Picker, None);
}

/// Второй хоткей: то же переключение, но открывшееся окно встаёт в режим
/// проектов.
///
/// Переключение, а не «только показать»: повторное нажатие обязано погасить
/// окно — того же ждут от любого хоткея пикера, и второй, ведущий себя иначе,
/// был бы неожиданностью. Дребезг у обоих общий (`LastToggle`), поэтому два
/// хоткея подряд не откроют окно дважды.
fn toggle_projects(app: &tauri::AppHandle) {
    toggle_window(app, Win::Picker, Some(MODE_MENU[0].1));
}

/// Четвёртый хоткей: то же переключение, что у проектного, но в историю.
///
/// Режим берётся из `MODE_MENU` по id пункта, а не индексом: история стоит в
/// середине таблицы, и вставленный перед ней режим молча увёл бы клавишу в
/// чужой. Таблица без пункта `show-history` — та же ошибка, что и опечатка, и
/// ловит обе сторож `history_hotkey_toggles_into_history`.
fn toggle_history(app: &tauri::AppHandle) {
    toggle_window(app, Win::Picker, mode_for_menu_id(HISTORY_MENU_ID));
}

/// Режим, которым хоткей ответов отмечает показ окна `answers`: по нему кадр
/// просится с сессией переднего окна.
const ANSWERS_MODE: &str = "answers";

/// Пара с Win проектного хоткея. Скрытое окно показывается, видимое не
/// перепоказывается — показ чистит страницу, — а получает фокус. `wasVisible` —
/// то нажатие, на котором страница вправе окно скрыть: видимое и в фокусе (то
/// же правило, что у хоткея списка).
pub(crate) fn show_ask(app: &tauri::AppHandle, cwd: &str) {
    let Some(window) = Win::Ask.window(app) else { return };
    let visible = window.is_visible().unwrap_or(false);
    let was_visible = visible && toggle_action(true, false, window_focused(app, Win::Ask)) == Toggle::Hide;
    if visible {
        let _ = window.set_focus();
    } else {
        show_window(app, Win::Ask, None, true);
    }
    let _ = app.emit_to(Win::Ask.label(), "picker-ask", serde_json::json!({ "cwd": cwd, "wasVisible": was_visible }));
}

/// Пятый хоткей: окно ответов. Какую сессию показать, решает страница, спросив
/// менеджера, — Rust запоминает переднее окно (`AnswersForeground`, пишет
/// `toggle_window`): его сессия идёт первой.
fn toggle_answers(app: &tauri::AppHandle) {
    toggle_window(app, Win::Answers, Some(ANSWERS_MODE));
}

/// `^R`, `^K`, строка ждущих и `/a` из списка: окно ответов на названной
/// сессии, список закрывается (`leave_picker`). Порядок обязателен — сперва
/// показать, потом гасить: иначе пикер теряет право на передний план.
/// `keep_list` — у клика по трею: список там ни при чём. `focus_only` — у `/a`
/// и `^R` без сессии: открытый Answer получает фокус, а кадр, прокрутка,
/// черновик и пройденные в нём остаются.
#[tauri::command]
fn open_answers(app: tauri::AppHandle, id: Option<String>, keep_list: Option<bool>, focus_only: Option<bool>) {
    if focus_only == Some(true) && id.is_none() && Win::Answers.visible(&app) {
        if let Some(window) = Win::Answers.window(&app) {
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    } else {
        show_window(&app, Win::Answers, None, true);
        emit_answers_open(&app, id, false);
    }
    if keep_list != Some(true) {
        leave_picker(&app);
    }
}

/// Клик по имени сессии в Answer: список на этой сессии, Answer остаётся.
/// `picker-select` уходит после `show_window`, то есть после `picker-shown`,
/// по которому страница чистит поиск и выбор (тот же порядок, что у `emit_mode`).
#[tauri::command]
fn open_list(app: tauri::AppHandle, id: String) {
    show_window(&app, Win::Picker, None, true);
    let _ = app.emit_to(Win::Picker.label(), "picker-select", id);
}

/// Окна, открытые без фокуса и ещё не получавшие его, битами `Win`: Answer,
/// открытый сам (`open_first_answer`), и открытые после перезапуска (`reopen.rs`).
struct Quiet(AtomicU8);

fn is_quiet(app: &tauri::AppHandle, win: Win) -> bool {
    app.try_state::<Quiet>().is_some_and(|s| s.0.load(Ordering::Relaxed) & (1 << win as u8) != 0)
}

fn set_quiet(app: &tauri::AppHandle, win: Win, quiet: bool) {
    let Some(state) = app.try_state::<Quiet>() else { return };
    if quiet {
        state.0.fetch_or(1 << win as u8, Ordering::Relaxed);
    } else {
        state.0.fetch_and(!(1 << win as u8), Ordering::Relaxed);
    }
}

/// `show()` на маке — `makeKeyAndOrderFront`, то есть фокус ввода: тихий показ
/// только выводит окно вперёд. `false` — не мак, показывает `show()`.
#[cfg(target_os = "macos")]
fn order_front(window: &tauri::WebviewWindow) -> bool {
    let Ok(ptr) = window.ns_window() else { return false };
    // safety: живой NSWindow этого окна; показ идёт с главного потока.
    let Some(ns) = (unsafe { (ptr as *mut objc2_app_kit::NSWindow).as_ref() }) else { return false };
    ns.orderFrontRegardless();
    true
}

#[cfg(not(target_os = "macos"))]
fn order_front(_window: &tauri::WebviewWindow) -> bool {
    false
}

/// Такт опроса менеджера: первый ответ скрытой сессии открывает Answer — поверх
/// окон, без фокуса и подложки: человек в это время печатает в другом окне.
pub(crate) fn open_first_answer(app: &tauri::AppHandle, waiting: Option<&serde_json::Value>) {
    let open = Win::Answers.visible(app);
    let state = app.state::<tray_unread::FirstAnswers>();
    let mut pending = state.0.lock().unwrap();
    if pending.is_empty() {
        return;
    }
    let snapshot = app.state::<poller::Poller>().snapshot();
    let Some(id) = tray_unread::first_answer(&mut pending, &snapshot["state"]["sessions"], waiting, open) else {
        return;
    };
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        show_window(&handle, Win::Answers, None, false);
        emit_answers_open(&handle, Some(id), false);
    });
}

fn emit_answers_open(app: &tauri::AppHandle, id: Option<String>, by_hotkey: bool) {
    let _ = app.emit_to(
        Win::Answers.label(),
        "answers-open",
        serde_json::json!({ "id": id, "byHotkey": by_hotkey }),
    );
}

/// Окно, бывшее передним в момент нажатия хоткея ответов, — до ближайшего
/// кадра (`answers_frame` с `active`). Сессию по нему находит менеджер.
pub struct AnswersForeground(pub Mutex<Option<isize>>);

/// Что из переднего окна запомнить: только нажатие, дающее показ. Гасящее
/// приходит при открытом пикере, и передний там он сам.
fn remember_foreground(toggle: Toggle, hwnd: Option<isize>) -> Option<isize> {
    if toggle == Toggle::Hide { None } else { hwnd }
}

/// Переднее окно системы, кроме своих: пикер, настройки и подложка сессиями не
/// бывают. Спрашивается раз на нажатие, без фонового опроса.
#[cfg(windows)]
fn foreground_hwnd() -> Option<isize> {
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};
    let hwnd = unsafe { GetForegroundWindow() };
    if hwnd.0.is_null() {
        return None;
    }
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
    (pid != std::process::id()).then_some(hwnd.0 as isize)
}

/// Менеджера вне Windows нет, и хоткея ответов тоже.
#[cfg(not(windows))]
fn foreground_hwnd() -> Option<isize> {
    None
}

/// Показать список в названном режиме — без переключения.
///
/// Так ведут себя все четыре пункта-режима в трее, и это не то же, что хоткей.
/// Хоткей нажимают вслепую, поэтому он переключает: повторное нажатие обязано
/// погасить окно. В меню же режим выбирают глазами, уже открыв трей, — выбрав
/// `History`, ждут историю, а не гашения окна, которое ради этого выбора и
/// открыли.
fn show_in_mode(app: &tauri::AppHandle, mode: &str) {
    show_window(app, Win::Picker, Some(mode), true);
}

/// Сказать странице списка, с каким режимом открыться.
///
/// Режим живёт префиксом в строке поиска, а не флагом, и выставить его может
/// только страница — Rust про строку поиска не знает ничего. Отсюда два хода:
/// показать окно и назвать режим.
///
/// Событие одно на все режимы, с именем в теле, а не по событию на режим:
/// четыре имени событий на одной стороне и четыре подписки на другой — это
/// два списка, которые разошлись бы молча.
///
/// Уходит оно **после** `picker-shown`, и порядок этот обязателен: по
/// `picker-shown` страница чистит строку поиска (`beginShow`), и приди режим
/// раньше, префикс стёрло бы тем же показом, ради которого его и ставили.
fn emit_mode(app: &tauri::AppHandle, mode: &str) {
    let _ = app.emit_to(Win::Picker.label(), "picker-mode", mode);
}

fn toggle_window(app: &tauri::AppHandle, win: Win, mode: Option<&str>) {
    let state = app.state::<LastToggle>();
    {
        let mut last = state.0.lock().unwrap();
        let now = Instant::now();
        if let Some(prev) = last[win as usize] {
            if now.duration_since(prev) < DEBOUNCE {
                return;
            }
        }
        last[win as usize] = Some(now);
    }

    let Some(window) = win.window(app) else { return };
    let action = toggle_action(window.is_visible().unwrap_or(false), just_hidden(app, win), window_focused(app, win));
    // Переднее окно читается до показа: после `show()` впереди уже сам пикер.
    if mode == Some(ANSWERS_MODE) {
        if let Some(state) = app.try_state::<AnswersForeground>() {
            *state.0.lock().unwrap() = remember_foreground(action, foreground_hwnd());
        }
    }
    match action {
        Toggle::Show => show_window(app, win, mode, true),
        Toggle::Hide => dismiss_window(app, win),
        // Без режима — только фокус: строка поиска и выбор остаются, ради
        // этого окно и держат открытым. С режимом (проекты, история, ответы) —
        // показ в режиме, как у пунктов-режимов трея на видимом окне
        // (`show_in_mode`).
        // Открытому самим ответу нужен только фокус: показ в режиме спросил бы
        // кадр заново, и первый ответ сменился бы чужим.
        Toggle::Raise => match mode {
            Some(_) if !(win == Win::Answers && is_quiet(app, win)) => show_window(app, win, mode, true),
            _ => {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        },
    }
}

/// Показать окно, не спрашивая, показано ли оно уже, и назвать странице режим.
///
/// Отдельно от `toggle_window` ради пунктов трея: те открывают список сразу в
/// режиме, и переключение там было бы неверным — нажатие на уже открытом пикере
/// обязано сменить режим, а не погасить окно.
///
/// У каждого окна своя рама (`Win`): у `answers` — `pickerSize.answers`, у `ask`
/// — поле ввода. Режим `answers` значит «по хоткею»: кадр просится с сессией
/// переднего окна.
///
/// `focus: false` — у открытого самим Answer (`open_first_answer`) и у открытых
/// после перезапуска (`reopen.rs`). Окно `answers` создано с `focus: false`
/// (tauri.conf.json), а открываемое снова — так же из `build_window`, поэтому
/// `show()` их не активирует, и фокус обычному показу даёт `set_focus`.
fn show_window(app: &tauri::AppHandle, win: Win, mode: Option<&str>, focus: bool) {
    let Some(window) = win.window(app) else { return };
    // Раскладка на момент показа — та, что запомнена с прошлого раза
    // (`SizeRequest.fullscreen`); просьба о размере со страницы может её
    // сменить уже после показа, и тогда `set_picker_size` пересчитает и размер,
    // и подложку сам.
    let fullscreen = current_fullscreen(app);
    // Размер и место ставятся **до** `show()` и на каждом показе скрытого окна
    // — не только по отложенной просьбе, как было раньше. Видимые список и
    // Answer остаются там, где их оставили (`keeps_place`). Считать по скрытому окну теперь
    // можно: монитор называет приложение, а не окно (`target_monitor`), а
    // невозможность спросить экран у невыведенного окна и была единственной
    // причиной откладывать. До показа — потому что переезд на соседний экран
    // после `show()` человек видел бы рывком: окно появилось бы там, где
    // стояло, и прыгнуло.
    //
    // Отказ стоит строки в stderr, а не возврата: показ окна дороже размера, и
    // не показать его из-за неудавшейся центровки было бы хуже, чем показать не
    // той ширины.
    if !stays_put(&window, win) {
        if let Err(e) = apply_picker_size(app, &window, win, fullscreen) {
            ccfzf_log!("{e}");
        }
    }
    webview_memory::set_low(&window, false);
    // Свежий список — раньше показа и раньше событий, которые на него смотрят.
    let poller = app.try_state::<poller::Poller>().filter(|_| !win.on_demand());
    if let Some(poller) = &poller {
        poller.send_snapshot(app, win);
    }
    if focus || !order_front(&window) {
        let _ = window.show();
    }
    // До подложки: тихо открытому окну она не положена.
    set_quiet(app, win, !focus);
    // Подложка — после показа: монитор она берёт у самого окна пикера
    // (`scrim::monitor_rect`), а у скрытого его нет — та же слепота, из-за
    // которой геометрия считается выше по монитору приложения.
    apply_scrim(app, fullscreen);
    if focus {
        // Свёрнутое (Win+D, менеджер окон) остаётся видимым, а `set_focus` в tao
        // свёрнутое не поднимает. `unminimize` возвращает прежние место и размер.
        let _ = window.unminimize();
        let _ = window.set_focus();
        input_focus::active(&window);
    } else {
        // Под pin окна не topmost (`apply_on_top`), и тихий показ оставил бы
        // Answer под окном, в котором печатают. Заход в topmost и сразу обратно
        // по pin ставит его над обычными окнами без активации; клик в другое
        // окно дальше накрывает его, как любое запиненное.
        let _ = window.set_always_on_top(true);
        let _ = window.set_always_on_top(on_top(pin_now(app)));
    }
    // Список обновляется на показе: между открытиями он устаревает, а
    // опрашивать закрытый пикер незачем.
    let _ = app.emit_to(win.label(), "picker-shown", ());
    if let Some(poller) = &poller {
        poller.shown();
    }
    window_zones::shown(app, win);
    match (win, mode) {
        (Win::Answers, Some(ANSWERS_MODE)) => emit_answers_open(app, None, true),
        (Win::Picker, Some(mode)) => emit_mode(app, mode),
        _ => {}
    }
    reopen::remember(app);
}

#[tauri::command]
fn hide_picker(window: tauri::WebviewWindow) {
    if let Some(win) = Win::from_label(window.label()) {
        dismiss_window(window.app_handle(), win);
    }
}

/// Версия для шапки справочника клавиш (F1) на странице.
///
/// Номер уже читает пункт-подпись трея (`version_item_label` ниже) — здесь
/// та же константа компиляции, а не второе поле в конфиге: разошлась бы с
/// `Cargo.toml` при следующем релизе, и заметить это было бы нечем.
#[tauri::command]
fn app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/// Размеры окна пикера.
///
/// Узкий обязан совпадать с `tauri.conf.json` — с ним пикер открывается, к
/// нему же возвращается выход из широкого режима; сторожит это тест.
/// Широкий — не весь экран намеренно: окно `alwaysOnTop`, и под ним должно
/// остаться видно, что было. По той же причине он ещё и зажимается по экрану:
/// 1400×900 на тринадцатидюймовом маке (логические 1440×900) закрывают экран
/// целиком и залезают под строку меню, а отступить некуда — окно без декораций
/// и drag-region, мышью его не подвинуть вовсе. Отсюда `SCREEN_FILL`: желаемое
/// или доля экрана, что меньше.
const NARROW_SIZE: (f64, f64) = (900.0, 640.0);
const WIDE_SIZE: (f64, f64) = (1400.0, 900.0);

/// Доля экрана, больше которой широкое окно не берёт. Остаток — та самая
/// полоса, по которой видно, что было под пикером.
const SCREEN_FILL: f64 = 0.9;

/// Размер окна настроек.
///
/// Высота 720 подходит теперь: предыдущая задача распределила поля вкладки
/// General по новым вкладкам и свернула Terminal / Terminal arguments в
/// `<details>`, поэтому самая длинная вкладка теперь короче. 720 держит окно
/// под экраном 1080p с запасом, поэтому `fit_to_screen` ничего не зажимает.
const SETTINGS_SIZE: (f64, f64) = (820.0, 720.0);

/// Зажать желаемый размер по логическому размеру экрана.
///
/// Чистая и отдельная от команды намеренно: монитора в тестах нет, а
/// арифметику проверить и нужно, и можно.
fn fit_to_screen(want: (f64, f64), screen: (f64, f64)) -> (f64, f64) {
    (fit_axis(want.0, screen.0), fit_axis(want.1, screen.1))
}

/// Ноль, отрицательное и NaN значат «сторона экрана неизвестна»: зажимать не
/// по чему, и отдать здесь долю такого экрана значило бы схлопнуть окно в
/// точку. Желаемое в этом случае честнее.
fn fit_axis(want: f64, screen: f64) -> f64 {
    if screen <= 0.0 || screen.is_nan() {
        return want;
    }
    want.min(screen * SCREEN_FILL)
}

/// Стороны окна, названные человеком, — по стороне на каждую раскладку.
///
/// Ноль значит «взять встроенный размер», и он же — умолчание: ключа в
/// `config.yaml` может не быть вовсе. Число `1..=100` — доля экрана в
/// процентах, а не пиксели: вопрос у человека обычно не «сколько точек», а
/// «сколько сессий влезет», и число пикселей, верное на одной машине, на
/// второй с другим экраном значит другое. Но иногда точный размер и нужен —
/// например, под конкретный монитор или чтобы вплотную поместить окно рядом с
/// другим приложением, — и для этого случая `101` и выше читаются буквально,
/// пикселями (см. `scale_axis`).
#[derive(Default, Clone, Copy, PartialEq, Debug)]
struct PickerScale {
    narrow: (f64, f64),
    wide: (f64, f64),
    /// Рама режима ответов: ноль по стороне — сторона текущей раскладки (`^F`).
    answers: (f64, f64),
    /// Границы ширины рамы ответов (`pickerSize.answers.minWidth/maxWidth`),
    /// того же формата, что и стороны. Ноль здесь — «границы нет»: умолчания
    /// (`answers.width` и min — 1080 пикселей, max — без границы) подставляет
    /// `picker_scale`, а не `wanted_size`, иначе тесты с `..Default::default()`
    /// сменили бы смысл.
    answers_min: f64,
    answers_max: f64,
    /// Ширина окна ввода задачи и её границы (`pickerSize.ask`), те же форматы
    /// и умолчания, что у ответов. Высоты нет: она от текста.
    ask_width: f64,
    ask_min: f64,
    ask_max: f64,
    /// Рама окна View (`pickerSize.view`); нули подменены умолчанием.
    view: (f64, f64),
    /// Рама окна переписки (`pickerSize.chat`); нули — так же.
    chat: (f64, f64),
}

impl PickerScale {
    /// Рама View на месте широкой — чтобы размер и пол ширины считала
    /// `wanted_size`.
    fn as_view(self) -> PickerScale {
        PickerScale { wide: self.view, ..self }
    }

    /// Рама переписки — тем же приёмом.
    fn as_chat(self) -> PickerScale {
        PickerScale { wide: self.chat, ..self }
    }

    /// Рама ввода на месте рамы ответов — чтобы ширину считала одна формула.
    fn as_ask(self) -> PickerScale {
        PickerScale {
            answers: (self.ask_width, 0.0),
            answers_min: self.ask_min,
            answers_max: self.ask_max,
            ..self
        }
    }
}

/// Умолчание ширины рамы ответов и её нижней границы, точек (слово Стаса
/// 11.12: на узком мониторе 1080 — это вся ширина, на широком те же 1080, но
/// окно можно расширить). У верхней границы умолчания нет — «без границы»; у
/// нижней её человек пишет как `1`.
const ANSWERS_WIDTH_DEFAULT: f64 = 1080.0;

/// Умолчание рамы View, доли экрана.
const VIEW_SIZE_DEFAULT: (f64, f64) = (70.0, 85.0);

/// Одна сторона из конфига.
///
/// Принимается `0` (встроенный размер), `1..=100` (доля экрана в процентах)
/// или `101` и выше (пиксели — тот же счётчик без верхней границы). Зазор
/// между долей и пикселями, `(100..101)`, отрицательное, `Infinity`/`NaN` и
/// не-число читаются как мусор и откатываются на встроенный размер — со
/// строкой в stderr: правку руками надо либо исполнить, либо объяснить, а
/// молчаливый откат выглядит потерянной настройкой. Дробное внутри рабочих
/// диапазонов (`65.5`, `1400.5`) принимается как есть: округлять его не для
/// чего — экран в конце концов зажимает `wanted_size`, а точность выбора
/// человека дробность не портит.
///
/// Диапазон обязан совпадать с тем, что проверяет `normalizePickerSize` на
/// странице (`frontend-src/config-shape.js`): иначе форма показывала бы
/// значение, которое здесь молча отклоняется, и окно выходило бы не того
/// размера без единого объяснения на экране. Сторож —
/// «границы доли те же, по которым судит Rust» в `test/config-shape.test.js`.
fn scale_axis(node: Option<&serde_json::Value>, name: &str) -> f64 {
    let Some(value) = node else { return 0.0 };
    if value.is_null() {
        return 0.0;
    }
    let Some(pct) = value.as_f64() else {
        ccfzf_log!("pickerSize.{name} is not a number, using the built-in size");
        return 0.0;
    };
    if pct == 0.0 {
        return 0.0;
    }
    // `is_finite()` в самом условии, а не отдельной веткой раньше: `Infinity`
    // и `NaN` — тот же «не подошло ни под одно из трёх правил» случай, что и
    // зазор между долей и пикселями, и вторая строка в stderr для них ничего
    // не добавила бы. На практике сюда они и не доходят — serde_json не умеет
    // хранить нецелое число как `Number` вовсе (`Value::from(f64::INFINITY)`
    // становится `Null` и отсекается веткой выше), но проверка здесь — это
    // документированная гарантия правила, а не защита от конкретного пути.
    if pct.is_finite() && ((1.0..=100.0).contains(&pct) || pct >= 101.0) {
        return pct;
    }
    ccfzf_log!(
        "pickerSize.{name} = {pct} must be 0 (Default), 1-100 (percent of screen), or 101 or more (pixels); using the built-in size"
    );
    0.0
}

/// `pickerSize` из конфига.
fn picker_scale(config: &serde_json::Value) -> PickerScale {
    let axes = |half: &str| {
        let node = config.get("pickerSize").and_then(|v| v.get(half));
        (
            scale_axis(node.and_then(|v| v.get("width")), &format!("{half}.width")),
            scale_axis(node.and_then(|v| v.get("height")), &format!("{half}.height")),
        )
    };
    let side = |half: &str, key: &str| {
        let node = config.get("pickerSize").and_then(|v| v.get(half)).and_then(|v| v.get(key));
        scale_axis(node, &format!("{half}.{key}"))
    };
    // Ноль и мусор (`scale_axis` их не различает) у ширины и min — Default,
    // 1080 точек; у max ноль так и остаётся нулём — «границы нет». Высота
    // ответов по-прежнему берёт высоту раскладки.
    let or_default = |v: f64| if v > 0.0 { v } else { ANSWERS_WIDTH_DEFAULT };
    let mut answers = axes("answers");
    answers.0 = or_default(answers.0);
    // У View и переписки Default — своя доля экрана, по стороне.
    let framed = |half: &str| {
        let (width, height) = axes(half);
        let or = |v: f64, d: f64| if v == 0.0 { d } else { v };
        (or(width, VIEW_SIZE_DEFAULT.0), or(height, VIEW_SIZE_DEFAULT.1))
    };
    PickerScale {
        view: framed("view"),
        chat: framed("chat"),
        narrow: axes("narrow"),
        wide: axes("wide"),
        answers,
        answers_min: or_default(side("answers", "minWidth")),
        answers_max: side("answers", "maxWidth"),
        ask_width: or_default(side("ask", "width")),
        ask_min: or_default(side("ask", "minWidth")),
        ask_max: side("ask", "maxWidth"),
    }
}

/// Желаемый размер окна под режим списка.
///
/// Чистая и отдельная от `apply_picker_size` по той же причине, что и
/// `fit_to_screen`: монитора в тестах нет, а арифметику проверить и нужно, и
/// можно.
///
/// **Названная доля обходит `SCREEN_FILL`, а встроенный размер и пиксели —
/// нет**, и это не оплошность. Зажим защищает абсолютное число от маленького
/// экрана: 1400×900 закрывают тринадцатидюймовый мак целиком, и названные
/// человеком пиксели ничем не лучше — зажимаются они той же `fit_to_screen`,
/// что и встроенный широкий размер. Доля же в экран влезает по построению, и
/// зажми мы и её, выбранные человеком 95% молча стали бы 90% — пункт списка,
/// обещающий не то, что делает.
///
/// Экран неизвестен (`None`) — ни доли, ни пиксели не считаются вовсе:
/// `NaN * 0.8` уронил бы окно в точку, а зажать пиксели без экрана нечем.
/// Откат на встроенное, то есть на прежнее поведение.
///
/// Оси независимы: доля по высоте при встроенной ширине — обычный случай, за
/// которым задача и заводилась, а пиксели по одной стороне и доля по другой —
/// тот же случай для точного размера.
///
/// **Рама режима ответов** (`answers`): названная сторона `pickerSize.answers`
/// подменяет ту же сторону раскладки, в которой окно стоит; ноль оставляет
/// сторону раскладки.
///
/// **Доля ширины `wide` и `answers` не уже встроенного узкого окна** (900, но не
/// шире экрана) — слово Стаса 10.12: 50%, подогнанные на широком мониторе, на
/// высоком давали окно уже списка. В конфиге остаются проценты, пол — только
/// здесь. `narrow` и высоты пол не трогает.
///
/// **Границы ширины рамы ответов** (`answers_min`, `answers_max`) применяются
/// к итоговой ширине всегда, и когда `answers.width` — ноль, а ширина пришла от
/// раскладки; после пола. **Пиксели ширины рамы ответов (сама `answers.width` и
/// границы) зажимаются полной шириной экрана, без `SCREEN_FILL`** (слово Стаса
/// 11.12: на экране 1080 окно ответов — ровно 1080): рама стоит по центру, и
/// 90% только отняли бы у узкого монитора его последние точки. Пиксели высоты и
/// весь список по-прежнему идут через `fit_axis`. min > max — побеждает min,
/// как в CSS. Список (`answers == false`) границы не трогают.
fn wanted_size(
    fullscreen: bool,
    answers: bool,
    scale: PickerScale,
    screen: Option<(f64, f64)>,
) -> (f64, f64) {
    let (base, mut val) = if fullscreen {
        (WIDE_SIZE, scale.wide)
    } else {
        (NARROW_SIZE, scale.narrow)
    };
    let mut floored = fullscreen;
    if answers {
        if scale.answers.0 > 0.0 {
            val.0 = scale.answers.0;
            floored = true;
        }
        if scale.answers.1 > 0.0 {
            val.1 = scale.answers.1;
        }
    }
    let Some(screen) = screen else { return base };
    // Встроенный размер широкой раскладки зажимается по экрану, и зажимает его
    // всё та же `fit_to_screen`. Узкое окно встроенным размером не зажималось
    // никогда — оно заведомо меньше любого экрана, на котором пикер
    // запускают, — и менять это здесь незачем: сторож
    // `narrow_size_matches_the_window_config` держится за то, что при выборе
    // `Default` окно открывается ровно размером из `tauri.conf.json`.
    let fitted = if fullscreen { fit_to_screen(base, screen) } else { base };
    let axis = |fitted: f64, val: f64, screen: f64, full: bool| {
        if val >= 101.0 && screen > 0.0 && !screen.is_nan() {
            // Пиксели: абсолютное число зажимается так же, как встроенный
            // широкий размер, — иначе оно закрыло бы маленький экран целиком.
            // Ширина рамы ответов (`full`) — до края экрана, а не до 90%.
            return if full { val.min(screen) } else { fit_axis(val, screen) };
        }
        if val > 0.0 && val <= 100.0 && screen > 0.0 && !screen.is_nan() {
            // Доля: в экран влезает по построению, зажим тут только испортил
            // бы выбранное человеком число.
            return screen * val / 100.0;
        }
        fitted
    };
    let mut width = axis(fitted.0, val.0, screen.0, answers);
    if floored && val.0 > 0.0 && val.0 <= 100.0 && screen.0 > 0.0 {
        width = width.max(NARROW_SIZE.0).min(screen.0);
    }
    if answers {
        // Ноль — границы нет; `axis` с нулём вернул бы `fitted`, а он тут не нужен.
        let bound = |v: f64| (v > 0.0).then(|| axis(0.0, v, screen.0, true));
        if let Some(max) = bound(scale.answers_max) {
            width = width.min(max);
        }
        if let Some(min) = bound(scale.answers_min) {
            width = width.max(min);
        }
    }
    (width, axis(fitted.1, val.1, screen.1, false))
}

/// Верх окна ввода — доля высоты экрана: окно растёт вниз, верх стоит.
const ASK_TOP: f64 = 0.25;
/// Потолок высоты окна ввода, доля экрана; дальше прокручивается поле.
const ASK_MAX_HEIGHT: f64 = 0.7;
/// Высота до первой просьбы страницы: поле в одну строку и панель кнопок.
const ASK_HEIGHT_DEFAULT: f64 = 130.0;

fn ask_width(scale: PickerScale, screen: Option<(f64, f64)>) -> f64 {
    wanted_size(false, true, scale.as_ask(), screen).0
}

/// Высота окна ввода по просьбе страницы; `screen` — высота экрана, ноль —
/// неизвестна.
fn ask_height(want: f64, screen: f64) -> f64 {
    let want = if want > 0.0 { want } else { ASK_HEIGHT_DEFAULT };
    if screen > 0.0 { want.min(screen * ASK_MAX_HEIGHT) } else { want }
}

/// Шаг Alt+стрелки: новые доли и то, что дописать в `pickerSize` конфига.
/// Высота окна ввода — от текста, `dy` для него ничего не значит.
fn resize_step(
    mut scale: PickerScale,
    frame: Win,
    fullscreen: bool,
    size: (f64, f64),
    screen: (f64, f64),
    (dx, dy): (i8, i8),
) -> (PickerScale, serde_json::Value) {
    let (key, before, next) = match frame {
        Win::Picker => ("wide", scale.wide, resized_half(scale.wide, size, screen, (dx, dy))),
        Win::Answers => ("answers", scale.answers, resized_answers(scale, fullscreen, size, screen, (dx, dy))),
        Win::Ask => ("ask", (scale.ask_width, 0.0), resized_answers(scale.as_ask(), false, size, screen, (dx, 0))),
        Win::View => ("view", scale.view, resized_half(scale.view, size, screen, (dx, dy))),
        Win::Chat => ("chat", scale.chat, resized_half(scale.chat, size, screen, (dx, dy))),
    };
    let mut sides = serde_json::Map::new();
    // Ширину, которую шаг не сдвинул (границы её держат), в конфиг не пишем.
    if dx != 0 && next.0 != before.0 {
        sides.insert("width".into(), (next.0 as u32).into());
    }
    if dy != 0 && frame != Win::Ask {
        sides.insert("height".into(), (next.1 as u32).into());
    }
    match frame {
        Win::Picker => scale.wide = next,
        Win::Answers => scale.answers = next,
        Win::Ask => scale.ask_width = next.0,
        Win::View => scale.view = next,
        Win::Chat => scale.chat = next,
    }
    let mut halves = serde_json::Map::new();
    halves.insert(key.into(), sides.into());
    (scale, halves.into())
}

/// Шаг Alt+стрелок, процентов экрана.
const RESIZE_STEP: f64 = 5.0;

/// Потолок ширины для Alt+→, процентов. Не 100 по слову Стаса: окно во всю
/// ширину вплотную к соседнему монитору, и край его там читается как вылезший.
const RESIZE_MAX_WIDTH: f64 = 99.0;

/// Доля стороны после шага Alt+стрелки (`dir` — 1 или -1), целыми процентами.
///
/// `share` — названная доля; ноль и пиксели отсчётом не служат, тогда берётся
/// фактическая сторона окна `actual`. Сверху — `max` процентов экрана, снизу —
/// сторона `narrow` встроенного узкого окна; окно, уже меньшее её, порог не
/// растягивает.
fn resized_share(share: f64, actual: f64, narrow: f64, screen: f64, max: f64, dir: i8) -> f64 {
    let from = if (1.0..=100.0).contains(&share) { share } else { actual / screen * 100.0 };
    let floor = (narrow / screen * 100.0).ceil().min(from.round()).clamp(1.0, max);
    (from + RESIZE_STEP * f64::from(dir)).round().clamp(floor, max)
}

/// Доли половины `pickerSize` (широкой или режима ответов) после Alt+стрелки;
/// ось с нулевым шагом не трогается.
///
/// Пол — встроенный `NARROW_SIZE`, а не настроенный `pickerSize.narrow`: с узким
/// в 95% высоты широкое ходило бы только 95..100.
fn resized_half(
    mut half: (f64, f64),
    actual: (f64, f64),
    screen: (f64, f64),
    (dx, dy): (i8, i8),
) -> (f64, f64) {
    let floor = fit_to_screen(NARROW_SIZE, screen);
    if dx != 0 {
        // Доля уже пола показывается полом (`wanted_size`). Alt+→ шагает от пола,
        // иначе несколько нажатий не меняли бы ничего на экране; Alt+← долю не
        // трогает: окно и так на полу, а 50%, подогнанные на широком мониторе,
        // нажатие на высоком переписало бы в 84.
        let floor_pct = (floor.0 / screen.0 * 100.0).ceil().min(100.0);
        let below = (1.0..=100.0).contains(&half.0) && half.0 < floor_pct;
        if !(below && dx < 0) {
            let share = if below { floor_pct } else { half.0 };
            half.0 = resized_share(share, actual.0, floor.0, screen.0, RESIZE_MAX_WIDTH, dx.signum());
        }
    }
    if dy != 0 {
        half.1 = resized_share(half.1, actual.1, floor.1, screen.1, 100.0, dy.signum());
    }
    half
}

/// Alt+←/→ и Alt+↑/↓ в режиме ответов: половина `answers` после шага.
///
/// Границы ширины держат показанную ширину, и шаг, который её не меняет,
/// `answers.width` не переписывает: иначе на экране 1080 (где min 1080 держит
/// окно) клавиша молча уводила бы число до 99. Названная доля за границей отсчётом не служит — шаг идёт от
/// показанной ширины окна, иначе первые нажатия были бы холостыми. Высота — как
/// у `resized_half`.
fn resized_answers(
    scale: PickerScale,
    fullscreen: bool,
    actual: (f64, f64),
    screen: (f64, f64),
    step: (i8, i8),
) -> (f64, f64) {
    let shown = |s: PickerScale| wanted_size(fullscreen, true, s, Some(screen)).0;
    let free = PickerScale { answers_min: 0.0, answers_max: 0.0, ..scale };
    let mut half = scale.answers;
    if step.0 != 0 && (shown(scale) - shown(free)).abs() > 0.5 {
        half.0 = 0.0;
    }
    let mut next = resized_half(half, actual, screen, step);
    if step.0 != 0 && (shown(PickerScale { answers: next, ..scale }) - shown(scale)).abs() < 0.5 {
        next.0 = scale.answers.0;
    }
    next
}

/// Размер окна настроек, зажатый по экрану.
///
/// Монитор спрашивается у приложения, а не у окна: окна ещё нет вовсе, а у
/// пикера, только что погашенного, монитора на macOS не бывает — `current_monitor`
/// там `ns_window.screen()`, и у выведенного из показа окна он `nil`. Не
/// назвался и он — берётся желаемое: зажимать не по чему, а схлопывать окно в
/// точку хуже, чем отдать его высоким.
fn settings_size(app: &tauri::AppHandle) -> (f64, f64) {
    let Some(screen) = app
        .primary_monitor()
        .ok()
        .flatten()
        .as_ref()
        .and_then(monitor_logical_size)
    else {
        return SETTINGS_SIZE;
    };
    fit_to_screen(SETTINGS_SIZE, screen)
}

/// Монитор, на котором открывать пикер.
///
/// Спрашивается **у приложения**, а не у окна, и это условие всей затеи:
/// геометрия считается до `show()`, а у скрытого окна экрана нет — на macOS
/// `current_monitor` это `ns_window.screen()`, и у невыведенного окна он
/// `nil`. `primary_monitor` и `monitor_from_point` про окно не спрашивают
/// ничего.
///
/// Выключенная галка — главный монитор, и это умолчание: место окна должно
/// быть одним и тем же, чтобы рука вела глаз туда, где список появится.
/// Включённая — экран под курсором: хоткей жмут с клавиатуры, но мышь почти
/// всегда лежит на том экране, куда человек смотрит, а второго признака
/// «активного» экрана без платформенного кода нет (передним окном пришлось бы
/// спрашивать `GetForegroundWindow` на Windows и AX на macOS — две ветки под
/// `cfg`, ни одна из которых не собирается на машине разработки).
///
/// Откат на `current_monitor` окна оставлен последним ходом: не назвался ни
/// курсор, ни главный монитор — считаем по тому экрану, где окно уже стоит.
/// Это ровно то, как пикер вёл себя до появления галки, и хуже прежнего от
/// такого отката не станет.
fn target_monitor(
    app: &tauri::AppHandle,
    window: &tauri::WebviewWindow,
) -> Option<tauri::window::Monitor> {
    let by_cursor = || {
        let point = app.cursor_position().ok()?;
        app.monitor_from_point(point.x, point.y).ok().flatten()
    };
    let wanted = if show_on_active_display_now(app) { by_cursor() } else { None };
    wanted
        .or_else(|| app.primary_monitor().ok().flatten())
        .or_else(|| window.current_monitor().ok().flatten())
}

/// Монитор видимого окна; не ответила система — тот, где окно показали бы.
fn window_monitor(app: &tauri::AppHandle, window: &tauri::WebviewWindow) -> Option<tauri::window::Monitor> {
    window.current_monitor().ok().flatten().or_else(|| target_monitor(app, window))
}

/// Логический размер рабочей области монитора — без панели задач, строки меню
/// и Dock.
///
/// Не весь экран (решение Стаса 26.12): место считается по рабочей области, и
/// 99% полного экрана рядом с панелью задач сбоку уходили под неё — а
/// запиненное окно не topmost, поднять его над панелью нечем.
///
/// Размер физический, поэтому делится на `scale_factor()`: `set_size` ниже
/// принимает логический. Отрицательный, нулевой и NaN масштаб — это «монитор
/// не назвался»: делить на такое нельзя, а зажимать не по чему.
fn monitor_logical_size(monitor: &tauri::window::Monitor) -> Option<(f64, f64)> {
    let scale = monitor.scale_factor();
    if scale <= 0.0 || scale.is_nan() {
        return None;
    }
    let size = monitor.work_area().size;
    Some((size.width as f64 / scale, size.height as f64 / scale))
}

/// Левый верхний угол окна, поставленного посреди рабочей области, в
/// физических точках.
///
/// Считается сам, а не `center()`, и место здесь считается по каждой стороне
/// отдельно — как и зажим размера. Отрицательной доли не бывает: окно шире
/// рабочей области прижимается к её началу, а не уезжает за левый край, где
/// его не достать ни мышью, ни глазами.
///
/// Вырожденный масштаб (ноль, отрицательный, NaN) читается как единица:
/// `as i64` от NaN даёт нуль, и окно уехало бы в угол, будто оно нулевого
/// размера. Сравнение `scale > 0.0` ложно и для NaN — это и есть проверка.
fn center_axis(want: f64, scale: f64, area_pos: i32, area_len: u32) -> i32 {
    let scale = if scale > 0.0 { scale } else { 1.0 };
    let window = (want * scale).round() as i64;
    let free = (area_len as i64 - window).max(0) / 2;
    area_pos.saturating_add(free as i32)
}

/// Видимые список и Answer переход к ним не переставляет: человек держит их на
/// своих мониторах. Окно, монитор которого не назвался, ставится заново.
fn keeps_place(win: Win, visible: bool, on_monitor: bool) -> bool {
    matches!(win, Win::Picker | Win::Answers) && visible && on_monitor
}

fn stays_put(window: &tauri::WebviewWindow, win: Win) -> bool {
    keeps_place(
        win,
        window.is_visible().unwrap_or(false),
        window.current_monitor().ok().flatten().is_some(),
    )
}

/// Размер и место окна под режим списка.
///
/// Размер меняет Rust, а не страница: у окна нет декораций
/// (`decorations: false`), и `window.resizeTo` в webview на таком окне не
/// работает. Пересчёт места после смены размера обязателен — без него окно
/// растёт вправо и вниз от прежнего верхнего левого угла и уезжает за край
/// экрана.
///
/// **Место ставится своим `set_position`, а не `center()`, и это не вкусовщина
/// — на macOS `center()` в этой паре работать не может.** `set_size` у tao
/// уходит в `set_content_size_async` — `dispatch_async` на главную очередь, то
/// есть исполняется не сейчас, а следующим витком. `center()` же — это
/// `NSWindow.center()` (в tao функции `center` нет вовсе, вся реализация
/// платформенная), и зовётся он **сразу**: `send_user_message` в
/// tauri-runtime-wry, увидев главный поток, исполняет просьбу на месте, а
/// показ и хоткей идут ровно с главного потока. Порядок выходит обратный
/// написанному: окно центруется по **прежнему** размеру, и только потом
/// меняет размер — а `setContentSize` держит верхний левый угол, так что
/// разница уезжает вправо и вниз. На маке это и намеряно живьём: 1323×861 при
/// левом крае 312 = 55 + (1415 − 900) / 2, то есть центровка считала ширину
/// узкого окна.
///
/// Своё `set_position` от порядка не зависит вовсе: оно уходит в ту же
/// очередь, что и размер (`set_frame_top_left_point_async`), встаёт в ней
/// следом, а угол считается по новому размеру — какой бы из двух вызовов ни
/// исполнился первым, окно окажется там, где считано.
///
/// Считается по рабочей области, а не по всему экрану: строка меню и Dock на
/// маке, панель задач на Windows. Тем же считает место и сам Tauri при
/// создании окна с `center: true` — расходиться с ним на смене размера
/// незачем.
///
/// Зовётся и по скрытому окну — из `show_window`, до самого показа: монитор
/// называет приложение (`target_monitor`), а не окно, так что считать есть по
/// чему. `set_picker_size` и `resize_picker` зовут `place_window` сами, по
/// показанному окну и с его монитором (`current_monitor`): просьба со страницы
/// приходит и по скрытому, а ставить размер там нечему, см. `SizeRequest`.
fn apply_picker_size(
    app: &tauri::AppHandle,
    window: &tauri::WebviewWindow,
    win: Win,
    fullscreen: bool,
) -> Result<(), String> {
    place_window(app, window, win, target_monitor(app, window), fullscreen)
}

/// Рама окна по его метке: у `ask` своя, у `answers` — `pickerSize.answers`.
fn place_window(
    app: &tauri::AppHandle,
    window: &tauri::WebviewWindow,
    win: Win,
    monitor: Option<tauri::window::Monitor>,
    fullscreen: bool,
) -> Result<(), String> {
    // Закреплённая зона сильнее и размера из `pickerSize`, и «Show on active display».
    if let Some(rect) = window_zones::rect_for(app, win) {
        return window_zones::place(window, rect);
    }
    let scale = picker_scale_now(app);
    match win {
        Win::Ask => place_ask(window, monitor, scale, ask_height_now(app)),
        Win::View => place_picker(window, monitor, true, false, scale.as_view()),
        Win::Chat => place_picker(window, monitor, true, false, scale.as_chat()),
        _ => place_picker(window, monitor, fullscreen, win == Win::Answers, scale),
    }
}

/// Размер и место на названном мониторе — тело `apply_picker_size`.
fn place_picker(
    window: &tauri::WebviewWindow,
    monitor: Option<tauri::window::Monitor>,
    fullscreen: bool,
    answers: bool,
    scale: PickerScale,
) -> Result<(), String> {
    let (w, h) = wanted_size(
        fullscreen,
        answers,
        scale,
        monitor.as_ref().and_then(monitor_logical_size),
    );
    window
        .set_size(tauri::LogicalSize::new(w, h))
        .map_err(|e| format!("cannot resize picker: {e}"))?;
    // Монитор не назвался — просим систему сделать что может: место без
    // экрана не посчитать, а оставить окно там, где оно выросло, хуже.
    let Some(monitor) = monitor else {
        return window
            .center()
            .map_err(|e| format!("cannot center picker: {e}"));
    };
    let area = monitor.work_area();
    let scale = monitor.scale_factor();
    let (left, top) = frame_inset(window);
    let x = center_axis(w, scale, area.position.x, area.size.width) - left;
    let y = center_axis(h, scale, area.position.y, area.size.height) - top;
    window
        .set_position(tauri::PhysicalPosition::new(x, y))
        .map_err(|e| format!("cannot center picker: {e}"))
}

/// Окно ввода задачи: ширина из `pickerSize.ask`, высота от текста, по центру
/// по горизонтали и верхом на четверти экрана.
fn place_ask(
    window: &tauri::WebviewWindow,
    monitor: Option<tauri::window::Monitor>,
    scale: PickerScale,
    height: f64,
) -> Result<(), String> {
    let screen = monitor.as_ref().and_then(monitor_logical_size);
    let w = ask_width(scale, screen);
    let h = ask_height(height, screen.map_or(0.0, |s| s.1));
    window
        .set_size(tauri::LogicalSize::new(w, h))
        .map_err(|e| format!("cannot resize picker: {e}"))?;
    let Some(monitor) = monitor else {
        return window
            .center()
            .map_err(|e| format!("cannot center picker: {e}"));
    };
    let area = monitor.work_area();
    let (left, top) = frame_inset(window);
    let x = center_axis(w, monitor.scale_factor(), area.position.x, area.size.width) - left;
    let y = area.position.y + (f64::from(area.size.height) * ASK_TOP) as i32 - top;
    window
        .set_position(tauri::PhysicalPosition::new(x, y))
        .map_err(|e| format!("cannot place picker: {e}"))
}

/// Толщина невидимой рамки слева и сверху, физическими точками.
///
/// `set_position` ставит угол рамки окна, а `center_axis` центрует его клиент.
/// На Windows у окна без декораций с тенью tao оставляет рамку для
/// перетаскивания краёв (`WM_NCCALCSIZE`: при 96 dpi по 8 точек слева, справа и
/// снизу, 1 сверху), и без поправки клиент уезжал на 8 точек вправо — на 100%
/// ширины это заход на соседний монитор, намеренный на ноутбуке. Меряется у
/// самого окна, а не числом: толщина зависит от dpi монитора. На маке рамки
/// нет, и разница нулевая.
///
/// shortcut: рамка мерится на мониторе, где окно стоит сейчас; при переезде
/// на экран с другим масштабом сдвиг один показ будет от прежнего dpi. Чинить,
/// если на смешанных мониторах окно встанет криво.
fn frame_inset(window: &tauri::WebviewWindow) -> (i32, i32) {
    match (window.inner_position(), window.outer_position()) {
        (Ok(inner), Ok(outer)) => (inner.x - outer.x, inner.y - outer.y),
        _ => (0, 0),
    }
}

/// Раскладка, названная страницей последней, и судьба самой просьбы.
///
/// Скрытому окну размер не ставится вовсе. Окно пикера создаётся скрытым
/// (`visible: false` в `tauri.conf.json`), а страница просит размер при каждой
/// своей загрузке — то есть по окну, которого ещё нет на экране. Ставить его
/// там нечему: `set_size` у tao на macOS считает от левого нижнего угла, и
/// невыведенное окно осталось бы у прежнего угла, растянувшись вправо и вниз —
/// именно так это и выглядело живьём, узким окном в углу и широким за правым
/// краем экрана.
///
/// Отсюда разделение: `set_picker_size` применяет размер только по показанному
/// окну, а по скрытому лишь запоминает режим — геометрию поставит `show_window`
/// перед тем, как окно показать. Решает это Rust, а не страница: у скрытого
/// окна webview умеет усыплять её целиком, и «страница по событию
/// `picker-shown` перепросит размер» замолчала бы ровно в том случае, ради
/// которого затевалось.
///
/// Пометки «отложено» здесь больше нет, и это не упрощение ради краткости.
/// `show_window` ставит геометрию **на каждом** показе, а не только по
/// отложенной просьбе: монитор ему называет приложение (`target_monitor`), то
/// есть окно на каждом показе обязано ещё и приехать на нужный экран — с
/// галкой «Show on active display» тот меняется без всякой просьбы о размере.
/// Прежний довод против («второй показ подряд — лишний перескок на глазах»)
/// умер вместе с причиной: считается всё до `show()`, и человек видит уже
/// вставшее на место окно.
#[derive(Default, Clone, Copy, PartialEq, Eq, Debug)]
struct SizeRequest {
    /// Последний названный страницей режим списка.
    fullscreen: bool,
}

impl SizeRequest {
    /// Страница назвала режим. Отвечает режимом, если ставить размер надо
    /// сейчас, и `None`, если ставить его некуда — окно скрыто, и геометрию
    /// посчитает ближайший показ.
    ///
    /// Запоминается только названное списком: у `ask` и `answers` лежит копия с
    /// прошлого их показа. Им отвечают запомненным.
    ///
    /// `kept` — окно стоит на месте (`keeps_place`): его переставляет только
    /// настоящая смена раскладки списка (`^F`), а не повтор той же просьбы с
    /// загрузки страницы или `ui-changed`.
    fn asked(&mut self, win: Win, fullscreen: bool, visible: bool, kept: bool) -> Option<bool> {
        let changed = win == Win::Picker && self.fullscreen != fullscreen;
        if win == Win::Picker {
            self.fullscreen = fullscreen;
        }
        (visible && (changed || !kept)).then_some(self.fullscreen)
    }
}

/// Отложенная просьба о размере. См. `SizeRequest`.
#[derive(Default)]
struct PickerSize(Mutex<SizeRequest>);

/// Высота окна ввода, названная страницей последней; ноль — ещё не называла.
#[derive(Default)]
struct AskHeight(Mutex<f64>);

fn ask_height_now(app: &tauri::AppHandle) -> f64 {
    app.try_state::<AskHeight>()
        .map(|s| *s.0.lock().unwrap())
        .unwrap_or_default()
}

/// Страница померила поле: поставить окну высоту. По скрытому окну только
/// запоминается — поставит ближайший показ.
#[tauri::command]
fn set_ask_height(app: tauri::AppHandle, height: f64) -> Result<(), String> {
    if let Some(state) = app.try_state::<AskHeight>() {
        *state.0.lock().unwrap() = height;
    }
    let Some(window) = Win::Ask.window(&app) else {
        return Err("ask window is gone".into());
    };
    if !window.is_visible().unwrap_or(false) {
        return Ok(());
    }
    let monitor = window_monitor(&app, &window);
    place_ask(&window, monitor, picker_scale_now(&app), height)
}

/// Доли экрана, действующие прямо сейчас.
///
/// Живут отдельным состоянием ровно затем же, зачем `HideOnBlur`: конфиг
/// перечитывает `apply_config`, а размер ставится в другом месте и в другое
/// время. Читать `config.yaml` с диска на каждый показ окна незачем.
#[derive(Default)]
struct WindowScale(Mutex<PickerScale>);

/// Доли, действующие прямо сейчас.
///
/// Состояния может не быть только до конца `setup`; тогда действуют встроенные
/// размеры — то же умолчание, что и у пустого конфига.
fn picker_scale_now(app: &tauri::AppHandle) -> PickerScale {
    app.try_state::<WindowScale>()
        .map(|s| *s.0.lock().unwrap())
        .unwrap_or_default()
}

/// `scrim` из конфига — по флагу на каждую раскладку, оба ложью по умолчанию:
/// подложка — вещь, которую человек включает сам, а не то, чем пикер решил
/// его удивить после обновления.
fn scrim_flags(config: &serde_json::Value) -> (bool, bool) {
    let flag = |name: &str| {
        config
            .get("scrim")
            .and_then(|v| v.get(name))
            .and_then(|v| v.as_bool())
            .unwrap_or(false)
    };
    (flag("narrow"), flag("wide"))
}

/// Флаги подложки, действующие прямо сейчас — тем же приёмом и по той же
/// причине, что и `WindowScale`: конфиг перечитывает `apply_config`, а
/// подложку показывают в других местах и в другое время.
#[derive(Default)]
struct ScrimFlags(Mutex<(bool, bool)>);

fn scrim_flags_now(app: &tauri::AppHandle) -> (bool, bool) {
    app.try_state::<ScrimFlags>()
        .map(|s| *s.0.lock().unwrap())
        .unwrap_or_default()
}

/// `showOnActiveDisplay` из конфига — ложью по умолчанию.
///
/// Ложь значит «всегда на главном мониторе», и умолчание это, а не
/// отступление: место окна должно быть одним и тем же от открытия к открытию.
/// Не-булево читается как отсутствие ключа и молча: в отличие от `pickerSize`,
/// диапазона тут нет вовсе, а «галка стоит не в том положении» человек видит
/// в окне настроек сразу — объяснять в stderr нечего.
fn show_on_active_display(config: &serde_json::Value) -> bool {
    config
        .get("showOnActiveDisplay")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
}

/// `openOnActiveDisplay` из конфига — ложью по умолчанию.
///
/// Галка соседняя с `showOnActiveDisplay`, но не её половинка: та про окно
/// списка, эта про окно терминала, и связывать их нельзя — вопросы разные.
/// Умолчание ложь по той же причине, по какой оно ложь у соседки: пока человек
/// не попросил, окна ставит тот, кто их всегда ставил.
fn open_on_active_display(config: &serde_json::Value) -> bool {
    config
        .get("openOnActiveDisplay")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
}

/// Спрашивать ли курсор вообще: галка либо нажатый модификатор.
///
/// Чистой и отдельно от `cursor_hint` — ту не проверить вовсе, у неё в
/// аргументах живое приложение, а правило «Ctrl главнее выключенной галки»
/// сломать легко и молча: курсора не будет, окно уедет в запомненный слот, и
/// выглядеть это будет не отказом, а обычным открытием.
fn wants_cursor(config: &serde_json::Value, forced: bool) -> bool {
    forced || open_on_active_display(config)
}

/// Точка курсора для просьбы об открытии сессии — или `None`.
///
/// `None` значит «ключа в теле не будет», и это ровно то, чего мы хотим от
/// выключенной галки: приёмник поставит окно так, как ставил всегда.
///
/// `forced` — Ctrl на строке списка: «открой там, куда я смотрю, и не двигай
/// дальше». Галку он не спрашивает, и это не оплошность: она отвечает на
/// вопрос «как открывать всегда», а нажатый модификатор — на вопрос «как
/// открыть вот эту». Второй развилки по месту заводить нельзя — курсор
/// спрашивают четыре входа, и разошлись бы они молча.
///
/// Курсор спрашивается **у приложения**, тем же ходом, что и в
/// `target_monitor`, — и по той же причине, по какой имя терминала и порядок
/// плитки считает Rust, а не страница: ту же просьбу шлёт проектный хоткей, а
/// его жмут ровно тогда, когда пикер скрыт и webview усыплён.
///
/// На главный поток при этом не переходим намеренно. `run_on_main_thread`
/// отсюда звали бы и из потока поллера (`project_hotkeys::press`), а это тот
/// самый ход, на котором уже стояли: плагин хоткеев блокируется на ответе
/// главного потока, и приложение вставало насмерть. `cursor_position` у
/// приложения такого перехода не требует.
pub(crate) fn cursor_hint(
    app: &tauri::AppHandle,
    config: &serde_json::Value,
    forced: bool,
) -> Option<(f64, f64)> {
    if !wants_cursor(config, forced) {
        return None;
    }
    let point = app.cursor_position().ok()?;
    Some((point.x, point.y))
}

/// Куда ставить новое окно и кто им потом распоряжается — одним ответом.
///
/// `no_autoplace` приходит от Ctrl на строке списка, и без курсора он не
/// уезжает: пометку приёмник ставит на той же дороге, какой ставит окно по
/// курсору (`placeByCursor` в windows11-manager), и просьба «не двигай» без
/// «поставь сюда» молча не сделала бы ничего. Отказ курсора при этом
/// называется в журнале: менеджер ответит «ок» и на просьбу без пометки, и
/// промолчав, мы отдали бы человеку просьбу, выглядящую сработавшей.
pub(crate) fn placement(
    app: &tauri::AppHandle,
    config: &serde_json::Value,
    no_autoplace: bool,
) -> requests::Placement {
    let cursor = cursor_hint(app, config, no_autoplace);
    if no_autoplace && cursor.is_none() {
        ccfzf_log!("no cursor position: asking to open without the noAutoplace mark");
    }
    requests::Placement {
        cursor,
        no_autoplace: no_autoplace && cursor.is_some(),
    }
}

/// Галка «на активном экране», действующая прямо сейчас — тем же приёмом и по
/// той же причине, что `WindowScale` и `ScrimFlags`: конфиг перечитывает
/// `apply_config`, а монитор выбирают в другом месте и в другое время.
#[derive(Default)]
struct ActiveDisplay(Mutex<bool>);

fn show_on_active_display_now(app: &tauri::AppHandle) -> bool {
    app.try_state::<ActiveDisplay>()
        .map(|s| *s.0.lock().unwrap())
        .unwrap_or_default()
}

/// Режим списка, названный последним, — тот же, по которому `apply_picker_size`
/// считает размер (`SizeRequest.fullscreen`). Подложка обязана затемнять под
/// той же раскладкой, какую видит человек, а второй счётчик режима завёл бы
/// второй источник правды рядом с уже существующим.
fn current_fullscreen(app: &tauri::AppHandle) -> bool {
    app.try_state::<PickerSize>()
        .map(|s| s.0.lock().unwrap().fullscreen)
        .unwrap_or(false)
}

/// Показать или скрыть подложку под текущую раскладку.
///
/// Отказ не роняет вызывающего: показ и размер самого пикера дороже
/// затемнения стола позади него, та же расстановка приоритетов, что и у
/// `apply_picker_size` в `show_window`.
fn apply_scrim(app: &tauri::AppHandle, fullscreen: bool) {
    let (narrow, wide) = scrim_flags_now(app);
    // Pin спрашивается здесь, а не у вызывающих: подложку ставят показ,
    // `set_picker_size` и `set_pin`, и забудь один из них про pin — подложка
    // вернулась бы ровно на этой дороге.
    // Тихо открытое окно не в счёт: подложка накрыла бы чужое окно под ним.
    let show = scrim_shown(scrim::scrim_wanted(fullscreen, narrow, wide), pin_now(app) != PinMode::Off)
        && Win::ALL.into_iter().any(|w| !is_quiet(app, w) && w.visible(app));
    if let Err(e) = scrim::set_visible(app, show) {
        ccfzf_log!("{e}");
    }
}

/// Позиция pin со страницы: кнопка, `^G` и загрузка страницы (`always` из
/// `ui.json`). На видимом окне подложка снимается или возвращается сразу, на
/// скрытом — значение ждёт показа, `show_window` спросит его сам. Новая позиция
/// уходит всем окнам: кнопка есть в каждом.
#[tauri::command]
fn set_pin(app: tauri::AppHandle, mode: String) -> Result<(), String> {
    let mode = PinMode::parse(&mode)?;
    let visible = any_visible(&app);
    let mode = pin_on_set(mode, visible);
    store_pin(&app, mode);
    // До подложки: см. `apply_on_top`. И на скрытом окне тоже — `always` с
    // загрузки страницы обязан снять topmost до первого показа.
    apply_on_top(&app);
    if visible {
        apply_scrim(&app, current_fullscreen(&app));
    }
    let _ = app.emit("pin-changed", pin_word(mode));
    reopen::remember(&app);
    Ok(())
}

/// Раскладка списка сменилась (`^F`, загрузка страницы): рама окна, из которого
/// позвали.
#[tauri::command]
fn set_picker_size(window: tauri::WebviewWindow, fullscreen: bool) -> Result<(), String> {
    let app = window.app_handle().clone();
    let Some(win) = Win::from_label(window.label()) else {
        return Ok(());
    };
    // Не смогли спросить — считаем окно скрытым: отложенная просьба применится
    // на ближайшем показе, а применённая по скрытому окну не применится
    // никогда.
    let visible = window.is_visible().unwrap_or(false);
    let kept = stays_put(&window, win);
    let apply = match app.try_state::<PickerSize>() {
        Some(state) => state.0.lock().unwrap().asked(win, fullscreen, visible, kept),
        // Состояния нет только до конца `setup`, а страница до него не
        // загружается; правило при этом то же самое.
        None => visible.then_some(fullscreen),
    };
    match apply {
        Some(fullscreen) => {
            // Окно на экране — монитор его, а не `target_monitor`: тот с «Show on
            // active display» спрашивает курсор, и `^F` переносил бы окно на
            // экран, где мышь.
            let monitor = window_monitor(&app, &window);
            // В зоне `^F` меняет только раскладку: перетащенное руками окно стоит.
            let result = if window_zones::rect_for(&app, win).is_some() {
                Ok(())
            } else {
                place_window(&app, &window, win, monitor, fullscreen)
            };
            // Подложка пересчитывается тут же, а не ждёт следующего показа:
            // `^F` меняет раскладку у уже открытого окна, и без этого вызова
            // затемнение осталось бы от прежнего режима до следующего
            // закрытия-открытия пикера.
            apply_scrim(&app, fullscreen);
            result
        }
        None => Ok(()),
    }
}

/// Alt+стрелки широкого режима и режима ответов: шаг размера по оси (`dx`,
/// `dy` — -1, 0 или 1). Широкий список пишет `pickerSize.wide`, режим ответов —
/// `pickerSize.answers`, в какой бы раскладке тот ни стоял.
///
/// Доля пишется в `config.yaml`, иначе ближайший `show_window` вернул бы прежний
/// размер. Мимо `apply_config` намеренно: тот перерегистрирует глобальные
/// клавиши, а эту команду зовёт автоповтор зажатой клавиши.
///
/// `true` — размер держит зона: ничего не меняется и не пишется, а страница
/// говорит об этом в статуслайне.
#[tauri::command]
fn resize_picker(window: tauri::WebviewWindow, dx: i8, dy: i8) -> Result<bool, String> {
    let app = window.app_handle().clone();
    let Some(win) = Win::from_label(window.label()) else {
        return Ok(false);
    };
    let fullscreen = current_fullscreen(&app);
    if (win == Win::Picker && !fullscreen) || !window.is_visible().unwrap_or(false) {
        return Ok(false);
    }
    if window_zones::rect_for(&app, win).is_some() {
        return Ok(true);
    }
    let fail = |e: tauri::Error| format!("cannot resize picker: {e}");
    // Экран, на котором окно стоит, а не `target_monitor`: тот с «Show on active
    // display» спрашивает курсор, и окно прыгало бы на соседний экран.
    let monitor = window_monitor(&app, &window);
    let screen = monitor
        .as_ref()
        .and_then(monitor_logical_size)
        .ok_or("cannot resize picker: screen size is unknown")?;
    let actual = window
        .inner_size()
        .map_err(fail)?
        .to_logical::<f64>(window.scale_factor().map_err(fail)?);
    let size = (actual.width, actual.height);
    let (scale, halves) = resize_step(picker_scale_now(&app), win, fullscreen, size, screen, (dx, dy));
    write_config(&config_path()?, &serde_json::json!({ "pickerSize": halves }))?;
    if let Some(state) = app.try_state::<WindowScale>() {
        *state.0.lock().unwrap() = scale;
    }
    let result = place_window(&app, &window, win, monitor, fullscreen);
    // Тело называет, что сменилось: окно настроек перечитывает форму только по
    // нему, а странице пикера перечитывать нечего.
    let _ = app.emit("config-changed", "pickerSize");
    result.map(|()| false)
}

/// Иконка трея.
///
/// Отдельная от иконки приложения: `default_window_icon` — это `icon.png`
/// 512×512, и система ужимала его до размера строки меню, размазывая детали.
/// `favicon.png` нарисован сразу под 16×16. Вшивается в бинарь на компиляции,
/// а не читается с диска: иначе иконка зависела бы от рабочего каталога и
/// пропадала бы в собранном приложении.
fn tray_icon() -> tauri::image::Image<'static> {
    tauri::image::Image::from_bytes(include_bytes!("../icons/favicon.png"))
        .expect("icons/favicon.png does not parse as an image")
}

/// Блокирующая работа (ssh, http, диск) в стороне от главного потока; отказ
/// самой задачи — `"<what> task failed: …"`.
async fn blocking<T: Send + 'static>(
    what: &str,
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| format!("{what} task failed: {e}"))?
}

/// Записать комментарий к сессии на машине её источника.
///
/// Адрес называет строка, а не конфиг: с двумя источниками `CONFIG.sshHost`
/// перестал быть адресом чего бы то ни было — комментарий к местной сессии
/// уехал бы на удалённую машину, где такой сессии нет.
///
/// `async` обязателен: ssh идёт до пяти секунд (`ConnectTimeout`), а
/// синхронную команду Tauri выполняет в потоке цикла событий — окно замерло бы
/// на всё это время.
#[tauri::command]
async fn set_comment(
    app: tauri::AppHandle,
    source: String,
    id: String,
    text: String,
    from: String,
) -> Result<(), String> {
    let source = state_source::Source::from_label(&source);
    blocking("comment", move || {
        state_source::set_comment(&source, &id, &text, &from)
    }).await?;
    app.state::<poller::Poller>().acted();
    Ok(())
}

/// Поиск по транскриптам (`*слова` в строке поиска).
///
/// `async` — по той же причине, что у `set_comment`: первый запрос строит
/// индекс и идёт около минуты.
#[tauri::command]
async fn search_transcripts(source: String, query: String, alt: String) -> Result<serde_json::Value, String> {
    let source = state_source::Source::from_label(&source);
    blocking("search", move || state_source::search_transcripts(&source, &query, &alt)).await
}

/// Прошлые ответы из лога сессии для `Ctrl+↑` режима ответов. `async` — из-за ssh.
#[tauri::command]
async fn session_answers(source: String, id: String) -> Result<serde_json::Value, String> {
    let source = state_source::Source::from_label(&source);
    blocking("answers", move || state_source::session_answers(&source, &id)).await
}

/// Скиллы проекта для подсказки `/` в окне ask. `async` — из-за ssh.
#[tauri::command]
async fn list_skills(source: String, cwd: String) -> Result<serde_json::Value, String> {
    let source = state_source::Source::from_label(&source);
    blocking("skills", move || state_source::list_skills(&source, &cwd)).await
}

/// Имя новой сессии по задаче из окна ask. `async` — из-за ssh.
#[tauri::command]
async fn suggest_session_name(source: String, text: String, head: bool) -> Result<serde_json::Value, String> {
    let source = state_source::Source::from_label(&source);
    blocking("session name", move || state_source::suggest_session_name(&source, &text, head)).await
}

/// Включить или выключить автокомпакт одной сессии на машине её источника.
///
/// Флаг живёт рядом с комментарием (`ccfzf --auto-compact`) и приезжает в
/// `--state` полем `autoCompact: false`. `async` — по той же причине, что у
/// `set_comment`: ssh идёт до пяти секунд.
#[tauri::command]
async fn set_auto_compact(app: tauri::AppHandle, source: String, id: String, on: bool) -> Result<(), String> {
    let source = state_source::Source::from_label(&source);
    blocking("auto-compact", move || state_source::set_auto_compact(&source, &id, on)).await?;
    app.state::<poller::Poller>().acted();
    Ok(())
}

/// Закрыть сессию (`w` режима ответов): `claude-wt session end` на машине
/// источника, ответ команды — страницы как есть (`{ok}` или `{ok:false,error,why}`).
///
/// Источник называет строка, как у `set_comment`. `async` — ssh и ожидание
/// выхода claude идут до десятков секунд.
#[tauri::command]
async fn answers_end(source: String, id: String) -> Result<serde_json::Value, String> {
    let source = state_source::Source::from_label(&source);
    blocking("end", move || {
        state_source::run_end(&source, &id).map(|(code, output)| state_source::end_outcome(code, &output))
    }).await
}

/// Подробности по вопросу сессии (`?` режима ответов): `claude-wt session
/// clarify` на машине источника, `body` — JSON вопроса. Ответ — странице как есть.
///
/// `async` и пул — форк отвечает секунды, а то и минуты; страница не ждёт.
#[tauri::command]
async fn clarify_question(source: String, id: String, body: String) -> Result<serde_json::Value, String> {
    let source = state_source::Source::from_label(&source);
    blocking("clarify", move || state_source::clarify_question(&source, &id, &body)).await
}

/// Отправить сообщение человеку (`check` — поискать уже отправленное):
/// `claude-wt telegram send` на машине источника, `body` — JSON карточки.
#[tauri::command]
async fn telegram_send(source: String, id: String, body: String, check: bool) -> Result<serde_json::Value, String> {
    let source = state_source::Source::from_label(&source);
    blocking("telegram", move || state_source::telegram_send(&source, &id, &body, check)).await
}

/// Адресаты и цитаты карточек ответа: `claude-wt telegram resolve` на машине источника.
#[tauri::command]
async fn telegram_resolve(source: String, id: String, body: String) -> Result<serde_json::Value, String> {
    let source = state_source::Source::from_label(&source);
    blocking("resolve", move || state_source::telegram_resolve(&source, &id, &body)).await
}

/// Переписать сообщение по указанию (Alt+Q в карточке Answer).
#[tauri::command]
async fn rewrite_message(source: String, id: String, body: String) -> Result<serde_json::Value, String> {
    let source = state_source::Source::from_label(&source);
    blocking("rewrite", move || state_source::rewrite_message(&source, &id, &body)).await
}

/// Ложный вызов (`Shift+Q` режима ответов): `claude-wt session false-call` на
/// машине источника, `body` — JSON `{kind, text}`. Ответ — странице как есть.
#[tauri::command]
async fn session_false_call(source: String, id: String, body: String) -> Result<serde_json::Value, String> {
    let source = state_source::Source::from_label(&source);
    blocking("false call", move || state_source::session_false_call(&source, &id, &body)).await
}

/// Статус задачи сессии (строка под шапкой окна Answer): `claude-wt task
/// status` на машине источника. Ответ команды — странице как есть.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn task_status(
    source: String,
    id: String,
    mode: String,
    write: bool,
    force: bool,
    min_confidence: f64,
    body: String,
) -> Result<serde_json::Value, String> {
    let source = state_source::Source::from_label(&source);
    tauri::async_runtime::spawn_blocking(move || {
        state_source::task_status(&source, &id, &mode, write, force, min_confidence, &body)
    })
    .await
    .map_err(|e| format!("task status failed: {e}"))?
}

/// Итоги закрытой задачи (карточка Answer): `claude-wt task summary` на машине
/// источника. Ответ команды — странице как есть.
#[tauri::command]
async fn task_summary(source: String, id: String) -> Result<serde_json::Value, String> {
    let source = state_source::Source::from_label(&source);
    blocking("task summary", move || state_source::task_summary(&source, &id)).await
}

/// Список статусов для вкладки Task status: `claude-wt task statuses`.
#[tauri::command]
async fn task_statuses(source: String, action: String, body: String) -> Result<serde_json::Value, String> {
    let source = state_source::Source::from_label(&source);
    tauri::async_runtime::spawn_blocking(move || state_source::task_statuses(&source, &action, &body))
        .await
        .map_err(|e| format!("task statuses failed: {e}"))?
}

/// Список типов шагов для вкладки Step types: `claude-wt steps types`.
#[tauri::command]
async fn step_types(source: String, action: String, body: String) -> Result<serde_json::Value, String> {
    let source = state_source::Source::from_label(&source);
    blocking("step types", move || state_source::step_types(&source, &action, &body)).await
}

/// Ключ TypeSafe: `claude-wt task jev-key`. Ключ нигде здесь не хранится и не пишется в лог.
#[tauri::command]
async fn task_jev_key(source: String, action: String, key: String) -> Result<serde_json::Value, String> {
    let source = state_source::Source::from_label(&source);
    blocking("jev key", move || state_source::task_jev_key(&source, &action, &key)).await
}

/// Отдать фронтенду то, что уже известно, и подтолкнуть опрос.
///
/// Зовётся один раз, сразу после подписки на события о списке: поток мог
/// ответить раньше, чем фронтенд успел подписаться, и без этого толчка первый
/// кадр ждал бы целого такта.
#[tauri::command]
fn poll_now(poller: tauri::State<poller::Poller>) -> serde_json::Value {
    poller.nudge();
    poller.snapshot()
}

/// Документ по сигналу `full`: ответ команды идёт через `fetch`, а не скриптом.
/// Без `nudge` — тот публикует с `force`, и вышел бы круг из `full` и этой команды.
/// `async` и готовая строка — ради показа окна: сериализация не ждёт `show_window`.
#[tauri::command(async)]
fn state_now(poller: tauri::State<poller::Poller>) -> tauri::ipc::Response {
    tauri::ipc::Response::new(poller.snapshot_json())
}

/// Отдать право занять передний план тому, кто выполнит просьбу.
///
/// Windows позволяет вызвать `SetForegroundWindow` только процессу, который
/// передним планом уже владеет либо получил последнее событие ввода. Ни один из
/// тех, кто исполняет наши просьбы, не таков. Право передаёт пикер, и именно сейчас: нажатие, из-за которого мы
/// здесь, было последним событием ввода, и оно наше.
///
/// Право уходит всем (`ASFW_ANY`), а не названному pid, и это исправление, а не
/// послабление. Названный pid у нас был один — `windowPid` из ответа
/// агрегатора, — но кладёт его в файл трекера демон `claude-wt watch`, а окна
/// поднимает и терминал запускает служба: с переезда claude-wt в
/// windows11-manager это два разных дочерних процесса трея, и грамота по pid всё это время уходила не тому. Третьего же — только что
/// запущенный `wt.exe` — по pid не назвать вовсе: в момент выдачи его не
/// существует, а свернувшееся окно нового терминала было именно его отказом.
/// Правка действует до следующего ввода человека, то есть секунды.
///
/// Отказ не фатален и значит ровно то же, что и отсутствие грамоты, — окно не
/// поднимется само. Уже открытое окно менеджер поднимает и без неё:
/// `bringToTop()` в node-window-manager подцепляет свой ввод к потоку переднего
/// окна (`AttachThreadInput`), а такой подъём Windows не запрещает.
#[cfg(target_os = "windows")]
fn allow_any_foreground() {
    use windows::Win32::UI::WindowsAndMessaging::{AllowSetForegroundWindow, ASFW_ANY};
    if let Err(e) = unsafe { AllowSetForegroundWindow(ASFW_ANY) } {
        ccfzf_log!("cannot grant foreground: {e}");
    }
}

#[cfg(not(target_os = "windows"))]
fn allow_any_foreground() {}

/// Вывести вперёд себя — маковская половина того же вопроса, который на
/// Windows решает `allow_any_foreground`.
///
/// Пикер живёт в трее и объявлен `ActivationPolicy::Accessory`: у такого
/// приложения нет ни значка в доке, ни очереди на передний план, и показанное
/// им окно остаётся за тем, из которого человек полез в трей, — за терминалом.
/// `set_focus` тут не помогает: он двигает окно внутри приложения, а какое
/// приложение впереди, решает AppKit. Отсюда явная активация.
///
/// Набор параметров пустой: `NSApplicationActivationOptions::ActivateIgnoringOtherApps`
/// с macOS 14 объявлен ничего не делающим. Тем же приёмом и по той же причине
/// поднимает себя `ax::activate_self` у соседнего macos-windows-manager.
///
/// Отказ не фатален и в `Result` не уезжает: окно к этому моменту уже создано
/// и показано, и отвечать на это ошибкой значило бы пугать человека тем, что
/// он и так видит. Но и молчать нельзя — строка в журнал.
#[cfg(target_os = "macos")]
fn activate_self() {
    use objc2_app_kit::{NSApplicationActivationOptions, NSRunningApplication};
    let app = NSRunningApplication::currentApplication();
    if !app.activateWithOptions(NSApplicationActivationOptions::empty()) {
        ccfzf_log!("cannot bring the application forward");
    }
}

#[cfg(not(target_os = "macos"))]
fn activate_self() {}

/// Поднять окно сессии.
///
/// Зовётся вместо `spawn_detached` у стратегии `focus`: окно уже открыто, и
/// заводить рядом второй процесс на том же транскрипте незачем. Отказ доезжает
/// до статуслайна пикера.
#[tauri::command]
async fn focus_window(id: String, http: Option<String>, raise_only: Option<bool>) -> Result<(), String> {
    let raise_only = raise_only.unwrap_or(false);
    // До просьбы, а не после: право должно быть на той стороне к моменту,
    // когда там дойдут до подъёма окна.
    allow_any_foreground();
    let endpoint = http.unwrap_or_default();
    blocking("focus_window", move || manager_http::focus(&endpoint, &id, raise_only)).await
}

/// Вернуть сессию в непрочитанное у оконных трекеров.
///
/// Отметок о просмотре две: своя, в `seen.json`, и трекерная — она приезжает
/// полем `focusedAt` внутри `window` и в списке побеждает по максимуму. Отмотать
/// только свою бесполезно: у сессии с открытым окном трекерная почти всегда
/// свежее и вернула бы кружок в «просмотрено» на следующем же опросе.
///
/// Окон у сессии бывает несколько — её открывают на нескольких машинах сразу, —
/// и отмотать надо у каждого трекера: отмотай у одного, и второй вернёт
/// «просмотрено» тем же способом. Права на передний план здесь не выдаётся:
/// окно никто не поднимает. Пикер по этой команде не гаснет — список
/// перерисовывается раз в секунду, и кружок оранжевеет на глазах.
///
/// Цель одной просьбы — трекер одной машины: его http-адрес, или пусто, если
/// он такого не объявил (`manager_http` откажет).
#[derive(serde::Deserialize, Default)]
struct Target {
    http: String,
}

/// Какая просьба уходит всем трекерам сессии. Их две, и ход у них общий до
/// буквы — цели и первая ошибка после всех попыток; разнится только путь. Две
/// копии одного тела разошлись бы на первой правке.
#[derive(Clone, Copy, Debug, PartialEq)]
enum SessionAsk {
    /// «Mark unread»: отмотать отметку «просмотрено» у трекера.
    Unread,
    /// «Mark seen» и Shift+клик: погасить кнопку окна в панели задач.
    Seen,
}

impl SessionAsk {
    fn command(self) -> &'static str {
        match self {
            SessionAsk::Unread => "unread_session",
            SessionAsk::Seen => "seen_session",
        }
    }

    fn http(self, endpoint: &str, id: &str) -> Result<(), String> {
        match self {
            SessionAsk::Unread => manager_http::unread(endpoint, id),
            SessionAsk::Seen => manager_http::seen(endpoint, id),
        }
    }

}

/// Каждая цель получает свою попытку независимо от исхода предыдущих: ранний
/// выход на первой же ошибке оставлял бы вторую машину неотмотанной — ровно
/// половинчатую отмотку, ради ухода от которой список целей и завели. Наружу
/// уходит первая случившаяся ошибка, но только после того, как испробованы все.
async fn ask_session_trackers(ask: SessionAsk, id: String, targets: Vec<Target>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        // Пустой список — ни одна машина не названа: та же просьба без адреса,
        // то есть отказ словами, а не тихий успех.
        let targets = if targets.is_empty() { vec![Target::default()] } else { targets };
        let mut first_err: Option<String> = None;
        for t in &targets {
            if let Err(e) = ask.http(&t.http, &id) {
                first_err.get_or_insert(e);
            }
        }
        match first_err {
            Some(e) => Err(e),
            None => Ok(()),
        }
    })
    .await
    .map_err(|e| format!("{} task failed: {e}", ask.command()))?
}

#[tauri::command]
async fn unread_session(id: String, targets: Vec<Target>) -> Result<(), String> {
    ask_session_trackers(SessionAsk::Unread, id, targets).await
}

/// Отдать одному трекеру набор сессий для мигания кнопки окна перед
/// остыванием кеша (`frontend-src/cache-warn.js` собирает его и решает, когда
/// слать). Цель одна на вызов: набор у каждого трекера свой, и общего тела на
/// все цели, как у Mark seen, здесь нет.
#[tauri::command]
async fn cache_warn_send(
    app: tauri::AppHandle,
    target: Target,
    body: serde_json::Value,
) -> Result<(), String> {
    let res = send_to_target("cache_warn_send", target, body.to_string(), manager_http::cache_warn).await;
    // Изменённые `wakes` меняют очередь waiting (живые и закрытые) и счётчик трея.
    if res.is_ok() {
        if let Some(wake) = app.try_state::<tray_unread::Wake>() {
            wake.ring();
        }
    }
    res
}

/// Одно тело одному трекеру: общий ход команд, у которых цель одна на вызов.
async fn send_to_target(
    command: &'static str,
    target: Target,
    body: String,
    send: fn(&str, &str) -> Result<(), String>,
) -> Result<(), String> {
    blocking(command, move || send(&target.http, &body)).await
}

/// Отдать одному трекеру набор погашенных сессий, чьи кнопки прячутся с
/// панели задач (`frontend-src/taskbar-hide.js` собирает его, шлёт тот же
/// отправитель, что у мигания кеша). Цель одна на вызов: набор у каждого
/// трекера свой, и общего тела на все цели, как у Mark seen, здесь нет.
#[tauri::command]
async fn taskbar_hide_send(target: Target, body: serde_json::Value) -> Result<(), String> {
    send_to_target("taskbar_hide_send", target, body.to_string(), manager_http::taskbar_hide).await
}

/// «To background» (`^B`, пункт `^K`): менеджер машины окна сворачивает его и
/// прячет кнопку с панели задач. `on: false` — «From background»: отметка
/// снимается, а окно поднимает уже страница ходом Enter.
#[tauri::command]
async fn window_background(target: Target, id: String, on: bool) -> Result<(), String> {
    let body = requests::background_body(&id, on);
    send_to_target("window_background", target, body, manager_http::window_taskbar).await
}

/// Закрыть мёртвое окно строки `lost` (пункт `Close window` в `^K`) менеджеру
/// машины окна. Отказ уходит странице текстом.
#[tauri::command]
async fn close_window(id: String, http: String) -> Result<(), String> {
    blocking("close_window", move || manager_http::close_window(&http, &id)).await
}

/// Поставить тип проекта `cwd` (пункт `Type` в `^K`) менеджеру своей машины.
///
/// Цель одна — менеджер этой машины (`CONFIG.windowHost`): у строки проекта
/// окна нет, и рассылка по трекерам окна, как у отмотки, тут не годится.
/// `project_type: None` — снять тип.
#[tauri::command]
async fn project_type_set(target: Target, cwd: String, project_type: Option<String>) -> Result<(), String> {
    let body = requests::project_type_body(&cwd, project_type.as_deref());
    send_to_target("project_type_set", target, body, manager_http::project_type).await
}

/// Пометить сессию просмотренной у её трекеров — тем же ходом, что отмотка.
///
/// Местная отметка ставится страницей сама и менеджера не ждёт; эта просьба —
/// для кнопки окна в панели задач, которую держит служба windows11-manager.
/// Целей столько же, сколько у отмотки: окна сессии на всех машинах, и
/// подсветка гаснет у каждого — местная отметка тоже стоит на весь id.
#[tauri::command]
async fn seen_session(id: String, targets: Vec<Target>) -> Result<(), String> {
    ask_session_trackers(SessionAsk::Seen, id, targets).await
}

/// Попросить поднять раскладку снимка.
///
/// Пустой `session_ids` значит «весь снимок». Права на передний план здесь не
/// выдаётся: восстановление открывает новые окна, а не поднимает существующее,
/// и `AllowSetForegroundWindow` тут не при чём.
#[tauri::command]
async fn restore_snapshot(
    id: String,
    session_ids: Vec<String>,
    http: Option<String>,
    poller: tauri::State<'_, poller::Poller>,
) -> Result<(), String> {
    let endpoint = http.unwrap_or_default();
    let result = blocking("restore_snapshot", move || {
        manager_http::restore(&endpoint, &id, &session_ids)
    }).await;
    if result.is_ok() {
        // Расписание опроса, а не опрос: восстановленные окна поднимутся через
        // секунды, и список обязан узнать о них раньше, чем через минуту бэкоффа.
        poller.opened();
    }
    result
}

/// Попросить трекер разложить окна — плиткой или каскадом.
///
/// Единственная просьба, говорящая не об одной сессии, а обо всём экране
/// машины: что расставлять, трекер знает сам, а пикер называет порядок —
/// `ids` в том виде, в каком строки стоят у него в списке.
///
/// Право на передний план выдаётся, как у подъёма окна: разложенные окна
/// трекер выводит наверх (macos-windows-manager v0.4.0), то есть ветка
/// кончается окном. Выдаётся оно до просьбы, пока нажатие ещё наше, —
/// гашение пикера страница делает там же и по той же причине.
///
/// Незнакомую раскладку отвергает `manager_http::place`, а не эта команда:
/// приёмник такое тело отбрасывает молча, и отказ обязан случиться до запроса.
#[tauri::command]
async fn place_windows(mode: String, ids: Vec<String>, http: Option<String>) -> Result<(), String> {
    allow_any_foreground();
    let endpoint = http.unwrap_or_default();
    blocking("place_windows", move || manager_http::place(&endpoint, &mode, &ids)).await
}

/// Попросить трекер открыть сессию у себя.
///
/// Зовётся и с машины, которая не является трекером — пункт меню «Open on
/// <host>» появляется только там, где `canOpenRemote` разрешил, — и со своей же
/// машины, где Enter вызывает эту же команду напрямую, когда `chooseEnterAction`
/// отдал `manager`. Запрос уходит не из webview, а отсюда, из Rust
/// (`manager_http.rs`, `ureq`), и cross-origin здесь ни при чём: это
/// ограничение — про прямой запрос из страницы, которого тут нет и не было.
/// Отказ доезжает до статуслайна пикера.
///
/// Право на передний план выдаётся и здесь: просьба кончается либо подъёмом
/// окна, либо новым терминалом, и оба на той стороне упираются в одно и то же
/// разрешение Windows. Раньше его тут не выдавали, потому что выдавали по pid, а
/// pid эта команда не принимает; `allow_any_foreground` никакого pid и не ждёт.
/// Разводит подъём и открытие `chooseEnterAction` во фронтенде — по причинам,
/// которые с грамотой не связаны вовсе.
///
/// `cwd` — каталог проекта строки, и он необязателен только по форме: без него
/// менеджер умеет открыть лишь сессию, которую сам же и помнит слотом, а
/// список пикера приезжает от ccfzf с ssh-хоста и знает сессии, которых на
/// Windows не открывали ни разу. `Option` — чтобы непереданный ключ значил
/// «каталога нет», а не рушил вызов на мосту: у `String` его отсутствие стало
/// бы ошибкой разбора, и Enter отчитался бы человеку про аргументы команды.
/// `sameMachine` — та ли это машина, на которой стоит пикер. Единственный из
/// аргументов, который команда не пересылает, а которым решает: точку курсора
/// прикладывать можно только к просьбе, адресованной своей же машине. У этого
/// входа два повода (Enter здесь и пункт «Open on <host>» оттуда), и во втором
/// курсор мака уехал бы Windows-менеджеру координатой чужого стола. Считает
/// признак та же `chooseOpenTransport`, что выбирает транспорт, — второе
/// правило про то же самое разошлось бы с первым молча. Отсутствие ключа
/// читается как «не своя»: забытый аргумент обязан выключать оговорку, а не
/// включать её.
/// `noAutoplace` — Ctrl на строке: «открой там, куда я смотрю, и не двигай
/// дальше». Едет он той же оговоркой, что и курсор, и по той же причине:
/// просьба к чужой машине не знает ни нашего стола, ни того, куда там
/// смотрят.
#[tauri::command]
async fn open_session(
    app: tauri::AppHandle,
    id: String,
    cwd: Option<String>,
    http: Option<String>,
    same_machine: Option<bool>,
    no_autoplace: Option<bool>,
    reopen: Option<bool>,
    poller: tauri::State<'_, poller::Poller>,
) -> Result<(), String> {
    allow_any_foreground();
    let raw = load_config()?;
    let cwd = cwd.unwrap_or_default().trim().to_string();
    let place = if same_machine.unwrap_or(false) {
        placement(&app, &raw, no_autoplace.unwrap_or(false))
    } else {
        requests::Placement::default()
    };
    let endpoint = http.unwrap_or_default();
    let reopen = reopen.unwrap_or(false);
    let result = blocking("open_session", move || manager_http::open(&endpoint, &id, &cwd, place, reopen)).await;
    if result.is_ok() {
        // Расписание опроса, а не опрос: терминал поднимется через секунды, и
        // список обязан узнать о нём раньше, чем через минуту бэкоффа.
        poller.opened();
    }
    result
}

/// Попросить менеджера открыть проект по каталогу.
///
/// `id` в теле нет вовсе: у строки проекта сессии ещё не существует, есть
/// только каталог, и что с ним делать — поднять окно этого проекта или завести
/// сессию с его профилем — решает `openClaudeProject` на той стороне. Ту же
/// просьбу шлёт проектный хоткей из `project_hotkeys.rs`; здесь она нужна
/// затем, что у страницы своего входа к ней не было.
///
/// Грамота — как у хоткея, и по той же причине: оба исхода просьбы кончаются
/// окном, которому нужен передний план.
#[tauri::command]
async fn open_project(
    app: tauri::AppHandle,
    cwd: String,
    http: Option<String>,
    no_autoplace: Option<bool>,
    poller: tauri::State<'_, poller::Poller>,
) -> Result<(), String> {
    allow_any_foreground();
    let raw = load_config()?;
    // Оговорки «своя ли машина» здесь нет и не нужно: `chooseProjectOpenAction`
    // отдаёт ветку менеджера только на машине самого менеджера.
    let place = placement(&app, &raw, no_autoplace.unwrap_or(false));
    let endpoint = http.unwrap_or_default();
    let result = blocking("open_project", move || {
        manager_http::open_project(&endpoint, &cwd, place)
    }).await;
    if result.is_ok() {
        // Расписание опроса, а не опрос: терминал поднимется через секунды, и
        // список обязан узнать о нём раньше, чем через минуту бэкоффа.
        poller.opened();
    }
    result
}

/// Модель из просьбы окна ввода: пусто — без модели. Негодная — отказ, а не
/// сессия на модели по умолчанию.
fn session_model(model: Option<String>) -> Result<String, String> {
    let model = model.unwrap_or_default();
    if !model.is_empty() && !project_hotkeys::valid_model(&model) {
        return Err(format!("not a model name: {model}"));
    }
    Ok(model)
}

/// Effort из той же просьбы: пусто — без него, чужое слово — отказ, как у модели.
fn session_effort(effort: Option<String>) -> Result<String, String> {
    let effort = effort.unwrap_or_default();
    if !["", "low", "medium", "high", "xhigh", "max"].contains(&effort.as_str()) {
        return Err(format!("not an effort level: {effort}"));
    }
    Ok(effort)
}

/// Кому задача окна ввода: `None` — Claude, прежним путём; codex и agy — своим
/// действием менеджера и только с промптом, чужое слово — отказ.
fn session_agent(agent: Option<String>, has_prompt: bool) -> Result<Option<String>, String> {
    match agent.as_deref() {
        None | Some("" | "claude") => Ok(None),
        Some("codex" | "agy") if has_prompt => Ok(agent),
        Some("codex" | "agy") => Err("a prompt is required".to_string()),
        Some(other) => Err(format!("unknown agent: {other}")),
    }
}

/// Попросить менеджера завести новую сессию в каталоге.
///
/// Отдельная команда, а не флаг у `open_project`: на мосту в webview флаг
/// стал бы необязательным аргументом, а различает он две разные просьбы с
/// разными телами. Имя считает пикер и присылает готовым — менеджер списка
/// занятых имён не ведёт.
///
/// `prompt` — первый промпт новой сессии (`/p <проект> <промпт>`). Непустой
/// уводит просьбу в действие `terminal-prompt` (`open_prompt`).
///
/// `model` — модель Ctrl+Enter окна ввода (`session_model`), с промптом и без.
///
/// `effort` — уровень пресета (`session_effort`), только вместе с промптом.
///
/// `agent` — `codex` или `agy` из окна ввода (`session_agent`); `model` и `effort` у них не берутся.
#[tauri::command]
async fn new_session(
    app: tauri::AppHandle,
    cwd: String,
    name: String,
    prompt: Option<String>,
    model: Option<String>,
    effort: Option<String>,
    http: Option<String>,
    no_autoplace: Option<bool>,
    background: Option<bool>,
    open_answer: Option<bool>,
    agent: Option<String>,
    poller: tauri::State<'_, poller::Poller>,
    first: tauri::State<'_, tray_unread::FirstAnswers>,
) -> Result<(), String> {
    let model = session_model(model)?;
    let effort = session_effort(effort)?;
    allow_any_foreground();
    let raw = load_config()?;
    // Как и у `open_project`: до этой команды доходят только со своей
    // машины — ветку выбирает `chooseProjectOpenAction`.
    let place = placement(&app, &raw, no_autoplace.unwrap_or(false));
    let endpoint = http.unwrap_or_default();
    let prompt = prompt.map(|p| p.trim().to_string()).filter(|p| !p.is_empty());
    let agent = session_agent(agent, prompt.is_some())?;
    // Только вместе с промптом: скрытой открывают задачу из окна ввода.
    let background = background.unwrap_or(false);
    // Имя уходит в замыкание, а ждать ответа сессии нужно только после удачи.
    let awaited = open_answer.unwrap_or(false).then(|| tray_unread::FirstAnswer::new(&name));
    let result = blocking("new_session", move || match prompt {
        Some(prompt) => match agent {
            Some(agent) => manager_http::open_agent_prompt(&endpoint, &cwd, &name, &prompt, &agent, place, background),
            None => manager_http::open_prompt(&endpoint, &cwd, &name, &prompt, &model, &effort, place, background),
        },
        None => manager_http::open_new(&endpoint, &cwd, &name, &model, place),
    }).await;
    if result.is_ok() {
        // Расписание опроса, а не опрос: терминал поднимется через секунды, и
        // список обязан узнать о нём раньше, чем через минуту бэкоффа.
        poller.opened();
        first.0.lock().unwrap().extend(awaited);
    }
    result
}

/// Попросить менеджера открыть новый агент вендора в каталоге — «Open in
/// Codex», «Open in Antigravity».
///
/// Своя команда и свой путь на вендора (`/claude-wt/<vendor>-new`), а не
/// действие у `session-open`: тела просьб Claude не меняются. Менеджер
/// запускает `ccfzf --<vendor>-new <cwd> --kiosk`, имя и права выбирает ccfzf.
/// До этой команды доходят только со своей машины — ветку выбирает
/// `chooseProjectOpenAction`, как у `new_session`. Вендор без маршрута
/// отвергается до запроса.
#[tauri::command]
async fn vendor_new(
    app: tauri::AppHandle,
    vendor: String,
    cwd: String,
    http: Option<String>,
    no_autoplace: Option<bool>,
    poller: tauri::State<'_, poller::Poller>,
) -> Result<(), String> {
    allow_any_foreground();
    let raw = load_config()?;
    let place = placement(&app, &raw, no_autoplace.unwrap_or(false));
    let endpoint = http.unwrap_or_default();
    let result = blocking("vendor_new", move || {
        manager_http::vendor_new(&endpoint, &vendor, &cwd, place)
    }).await;
    if result.is_ok() {
        // Терминал поднимется через секунды — список обязан узнать о нём
        // раньше, чем через минуту бэкоффа.
        poller.opened();
    }
    result
}

/// Конфиг читается сырым и разбирается во фронтенде той же функцией, что и
/// тесты. Отсутствующий файл — не ошибка: умолчания рассчитаны на работу без
/// него.
/// Домашний каталог человека.
///
/// На Windows `HOME` обычно не выставлен — там эту роль играет `USERPROFILE`.
/// Без запасного варианта пикер на Windows не видел бы ни конфига, ни отметок
/// просмотра и молча жил бы на умолчаниях.
fn home_dir() -> Option<std::ffi::OsString> {
    std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"))
}

/// Путь к config.yaml.
///
/// Общий для чтения (`load_config`) и записи (`save_config`/`write_config`):
/// разойдись они в построении пути двумя копиями, один читал бы не тот файл,
/// что другой пишет.
fn config_path() -> Result<std::path::PathBuf, String> {
    let home = home_dir().ok_or("neither HOME nor USERPROFILE is set")?;
    Ok(std::path::Path::new(&home).join(".config/ccfzf-picker/config.yaml"))
}

#[tauri::command]
fn load_config() -> Result<serde_json::Value, String> {
    // Нет ни HOME, ни USERPROFILE — не ошибка, а работа на умолчаниях, как и
    // раньше: без этого предохранителя пикер на такой системе не поднялся бы
    // вовсе.
    let Ok(path) = config_path() else {
        return Ok(serde_json::Value::Null);
    };
    let text = match std::fs::read_to_string(&path) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(serde_json::Value::Null),
        Err(e) => return Err(format!("cannot read {}: {e}", path.display())),
    };
    serde_yaml::from_str(&text).map_err(|e| format!("bad yaml in {}: {e}", path.display()))
}

/// Патч, обнуляющий ключ, отклоняется явно — на любой глубине.
///
/// `merge_patch` вложенные отображения сливает по ключам, а `null` считает
/// «не отображением» и подменяет блок целиком — так пропало бы всё, чего
/// форма настроек не загружает и не присылает обратно: например, пароль старого
/// блока `mqtt:`, который пикер не читает и не трогает.
/// Сегодняшняя форма такого патча не пришлёт, но если пришлёт когда-нибудь —
/// лучше внятный отказ здесь, чем молча стёртый пароль.
///
/// Проверка рекурсивная именно из-за пароля: страшен не столько `mqtt: null`
/// на верхнем уровне, сколько `{"mqtt": {"password": null}}` — тот стирает
/// ровно тот ключ, ради которого всё слияние и написано.
///
/// Исключение одно — `ask.presets` (`Reset to built-in` вкладки Task window):
/// это список, который форма ведёт целиком, и `null` у него значит
/// «встроенный». `parents` — ключи, под которыми лежит `patch`.
fn reject_null_values(patch: &serde_json::Value, parents: &[&str]) -> Result<(), String> {
    if let Some(fields) = patch.as_object() {
        for (key, value) in fields {
            let path = [parents, &[key.as_str()]].concat();
            if value.is_null() && path != ["ask", "presets"] {
                return Err(format!(
                    "patch cannot null out key {key}: null would replace the whole block and wipe what the form did not send (the password of an old mqtt: block, for one)"
                ));
            }
            reject_null_values(value, &path)?;
        }
    }
    Ok(())
}

/// Закрыть файл от всех, кроме владельца.
///
/// В конфиге может лежать пароль (старый блок `mqtt:`), а заводит файл теперь не человек своими
/// руками, а окно настроек: с обычным umask пароль оказался бы читаем всей
/// машине. Отказ не фатален — сохранить настройки важнее, чем выставить
/// режим, — но и молчать о нём нельзя.
///
/// На Windows этого API нет, и права там устроены иначе: файл лежит в профиле
/// пользователя, куда посторонний и так не ходит.
#[cfg(unix)]
fn restrict_permissions(path: &std::path::Path) {
    use std::os::unix::fs::PermissionsExt;
    if let Err(e) = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600)) {
        ccfzf_log!("cannot restrict {}: {e}", path.display());
    }
}

#[cfg(not(unix))]
fn restrict_permissions(_path: &std::path::Path) {}

/// Слить патч в config.yaml на диске.
///
/// Отдельно от `save_config`: чистая файловая операция без `AppHandle`, её
/// можно накрыть тестами во временном каталоге, не поднимая Tauri.
///
/// Бэкап кладётся один раз, перед первой перезаписью: комментарии человека
/// после неё не восстановить ничем, а класть `.bak` на каждое сохранение
/// значило бы затирать его же вчерашним состоянием.
fn write_config(path: &std::path::Path, patch: &serde_json::Value) -> Result<(), String> {
    reject_null_values(patch, &[])?;

    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("cannot create {}: {e}", dir.display()))?;
    }
    let existing = match std::fs::read_to_string(path) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(format!("cannot read {}: {e}", path.display())),
    };

    let mut doc: serde_yaml::Value = if existing.trim().is_empty() {
        serde_yaml::Value::Null
    } else {
        serde_yaml::from_str(&existing).map_err(|e| format!("bad yaml in {}: {e}", path.display()))?
    };
    config_file::merge_patch(&mut doc, patch)?;

    // Тем же условием, что и разбор чуть выше: файл из одних пробелов и
    // переводов строки тоже «был пустым», и бэкапить в нём нечего — иначе он
    // занял бы единственный слот `.bak` навсегда.
    let backup = path.with_extension("yaml.bak");
    if !existing.trim().is_empty() && !backup.exists() {
        std::fs::write(&backup, &existing)
            .map_err(|e| format!("cannot write {}: {e}", backup.display()))?;
        restrict_permissions(&backup);
    }

    // Через временный файл и переименование, как save_json: читатель никогда
    // не видит половину файла.
    let text = format!("{}{}", config_file::HEADER, config_file::render(&doc)?);
    let tmp = path.with_extension("yaml.tmp");
    std::fs::write(&tmp, text).map_err(|e| format!("cannot write {}: {e}", tmp.display()))?;
    // До переименования, а не после: иначе у конфига был бы промежуток, в
    // который пароль уже на месте, а права ещё общие.
    restrict_permissions(&tmp);
    if let Err(e) = std::fs::rename(&tmp, path) {
        // Rename не удался — не оставлять временный файл валяться на диске.
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("cannot rename onto {}: {e}", path.display()));
    }
    Ok(())
}

/// Сохранить настройки, присланные окном настроек.
///
/// Патч, а не файл целиком: окно знает не про все ключи (`actions` оно только
/// показывает), и перезапись целиком стёрла бы остальное. Слияние — в
/// `config_file::merge_patch`, файловая часть — в `write_config`.
///
/// Возвращает, встал ли хоткей пикера после применения и на какой
/// комбинации: форма настроек (задача C6) обязана показать отказ на месте,
/// если новую комбинацию уже занял кто-то другой. Событие `config-changed`
/// этот факт нарочно не несёт — на его прежнее тело рассчитывает задача C7.
#[tauri::command]
fn save_config(app: tauri::AppHandle, patch: serde_json::Value) -> Result<serde_json::Value, String> {
    let path = config_path()?;
    write_config(&path, &patch)?;
    let out = apply_config(&app);
    Ok(serde_json::json!({
        "hotkeyRegistered": out.picker_registered,
        "hotkeyAccelerator": out.picker_accelerator,
        "projectsHotkeyRegistered": out.projects_registered,
        "projectsHotkeyAccelerator": out.projects_accelerator,
        "tileHotkeyRegistered": out.tile_registered,
        "tileHotkeyAccelerator": out.tile_accelerator,
        "tileHotkeyTakenByGroup": out.tile_lost,
        "groupTileHotkeyRegistered": out.group_registered,
        "groupTileHotkeyAccelerator": out.group_accelerator,
        "historyHotkeyRegistered": out.history_registered,
        "historyHotkeyAccelerator": out.history_accelerator,
        "answersHotkeyRegistered": out.answers_registered,
        "answersHotkeyAccelerator": out.answers_accelerator,
    }))
}

/// Повесить одну глобальную клавишу окна. `None` в отчёте — клавиши нет
/// (`none`, на этой системе не задана), и это не отказ: окно настроек отказом
/// считает только `false`. Отказ не фатален и обязан быть виден: молчащая
/// клавиша выглядит сломанным конфигом.
///
/// Общая для старта (`setup`) и для сохранения настроек (`apply_config`).
fn register_hotkey(
    app: &tauri::AppHandle,
    hotkey: Option<(Shortcut, String)>,
    what: &'static str,
    press: fn(&tauri::AppHandle),
) -> (Option<bool>, String) {
    let Some((shortcut, accelerator)) = hotkey else {
        return (None, String::new());
    };
    let registered = app
        .global_shortcut()
        .on_shortcut(shortcut, move |app, _sc, event| {
            if event.state() == ShortcutState::Pressed {
                usage::record(&format!("hotkey.{}", what.replace(' ', "-")), "global", "key");
                press(app);
            }
        })
        .map_err(|e| {
            ccfzf_log!("cannot register {what} hotkey: {e}");
        })
        .is_ok();
    (Some(registered), accelerator)
}

/// Обе клавиши раскладки по одному разрешению конфига: группа ставится
/// первой, а плитка, совпавшая с ней, значится не вставшей — с той строкой,
/// какую человек написал (`tile_lost`).
fn register_layout_hotkeys(
    app: &tauri::AppHandle,
    config: &serde_json::Value,
) -> ((Option<bool>, String), (Option<bool>, String), bool) {
    let hotkeys = layout_hotkeys::layout_hotkeys(config);
    let group = register_hotkey(app, hotkeys.group, "group layout", group_press);
    let lost = hotkeys.tile_lost.is_some();
    let tile = match hotkeys.tile_lost {
        Some(lost) => (Some(false), lost),
        None => register_hotkey(app, hotkeys.tile, "tile", tile_press),
    };
    (tile, group, lost)
}

/// Комбинация так, как её показывают человеку: `Super` — это `Win`.
///
/// Клавиша на клавиатуре подписана `Win`, а muda пишет её словом `Windows`, и
/// `Windows+Shift+C` длиннее самого пункта меню. Своё имя модификатора здесь
/// не выдумывается: `Cmd`, `Command` и `Meta` — те же имена, которые понимает
/// разбор хоткея, и человек мог написать в `config.yaml` любое из них.
///
/// Прочие части строки идут как есть, а не приводятся к какому-нибудь общему
/// виду: в колонке показывается ровно то, что человек написал в конфиге, — и
/// это лучше канонической формы, потому что искать глазами он будет своё.
#[cfg_attr(not(windows), allow(dead_code))]
fn accelerator_text(accelerator: &str) -> String {
    accelerator
        .split('+')
        .map(|part| {
            let part = part.trim();
            match part.to_ascii_lowercase().as_str() {
                "super" | "meta" | "cmd" | "command" | "win" | "windows" => "Win".to_string(),
                _ => part.to_string(),
            }
        })
        .collect::<Vec<_>>()
        .join("+")
}

/// Подпись пункта и то, что уходит в нативный слот акселератора.
///
/// На Windows слот не используется вовсе, и это единственный способ показать
/// `Win` вместо `Windows`: слово зашито в `Display` самого muda
/// (`platform_impl/windows/accelerator.rs`), и подменить его нечем. Взамен
/// комбинация пишется в подпись через `\t` — ровно тем приёмом, каким её
/// кладёт туда и сам muda (`format!("{text}\t{}", accelerator)`): выравнивание
/// по табуляции делает Win32, и колонка выходит та же самая. Без акселератора
/// muda отдаёт подпись в меню как есть, так что табуляция доезжает до Win32
/// нетронутой.
///
/// Цена — запись в таблице акселераторов меню, которую muda завёл бы рядом. Но
/// она и была украшением: работает настоящий хоткей, глобальный, а меню трея
/// клавиш не слушает вовсе. Ровно поэтому же отказ регистрации называет
/// подпись, а не колонка.
///
/// На маке ничего не меняется: NSMenuItem рисует ⌘⇧C сам, и табуляция в
/// заголовке была бы литеральной.
fn menu_item_parts(label: &str, accelerator: &str) -> (String, Option<String>) {
    // Клавиши нет — нет и колонки: на Windows пустая комбинация дала бы
    // подпись с хвостом из табуляции, на маке — отказ разбора у muda.
    if accelerator.trim().is_empty() {
        return (label.to_string(), None);
    }
    #[cfg(windows)]
    {
        (format!("{label}\t{}", accelerator_text(accelerator)), None)
    }
    #[cfg(not(windows))]
    {
        (label.to_string(), Some(accelerator.to_string()))
    }
}

/// Пункт трея «показать»: хранится в состоянии приложения, чтобы
/// `apply_config` мог поправить его подпись и акселератор после смены
/// хоткея из окна настроек. Без этого трей продолжал бы обещать комбинацию,
/// которая уже не слушается.
struct ShowMenuItem(MenuItem<tauri::Wry>);

/// Пункт трея «проекты» — по той же причине и с той же судьбой.
struct ProjectsMenuItem(MenuItem<tauri::Wry>);

/// Пункт трея «плитка» — туда же и затем же: смена `tileHotkey` в настройках
/// обязана переписать и правую колонку, и подпись об отказе.
struct TileMenuItem(MenuItem<tauri::Wry>);

/// Пункт трея «история» — единственный из трёх нижних режимов с хоткеем, и
/// потому единственный, чью подпись и колонку правит `apply_config`.
struct HistoryMenuItem(MenuItem<tauri::Wry>);

/// Подпись и акселератор пункта трея — по тому же правилу, что и на старте:
/// акселератор — украшение и показывается всегда, а работает ли клавиша на
/// самом деле, говорит подпись (`show_item_label`).
fn update_show_item(item: &MenuItem<tauri::Wry>, registered: Option<bool>, accelerator: &str) {
    update_menu_item(item, show_item_label(registered), accelerator);
}

/// Общая часть на два пункта трея: подпись и акселератор.
///
/// Отказ здесь не роняет ничего: акселератор — украшение, и строку, которую
/// не понял muda, пункт переживает без правой колонки.
///
/// Что именно уходит в подпись, а что в слот, решает `menu_item_parts`: на
/// Windows комбинация едет в подписи, и слот обязан быть очищен — иначе muda
/// приписал бы к нашей табуляции свою вторую, со словом `Windows`.
fn update_menu_item(item: &MenuItem<tauri::Wry>, label: &str, accelerator: &str) {
    let (text, accel) = menu_item_parts(label, accelerator);
    if let Err(e) = item.set_text(&text) {
        ccfzf_log!("cannot update tray label: {e}");
    }
    if let Err(e) = item.set_accelerator(accel.as_deref()) {
        ccfzf_log!("cannot show hotkey {accelerator} in tray menu: {e}");
    }
}

/// Что делает свежий конфиг действующим прямо сейчас.
///
/// Перезапуск ради настройки — плохая цена, а хоткеи и хост опроса меняются
/// без него. Хоткеи снимаются все разом: следить, какой именно из них поменял
/// человек, значило бы держать вторую копию списка рядом с конфигом.
///
/// Возвращает то же, что и `register_hotkey`: встал ли хоткей пикера
/// и на какой комбинации — этим отчитывается `save_config` перед формой
/// настроек.
/// Чем кончилась постановка глобальных хоткеев: по паре «встал ли» и «на какой
/// комбинации» на каждый. Структурой, а не четырьмя значениями в кортеже:
/// перепутать местами два `bool` и две строки — вопрос времени, а форма
/// настроек по этим полям красит отказ.
struct HotkeyOutcome {
    picker_registered: Option<bool>,
    picker_accelerator: String,
    projects_registered: Option<bool>,
    projects_accelerator: String,
    /// `None` — клавиши нет вовсе; в отчёте это `null`, и окно настроек не
    /// называет её не вставшей.
    tile_registered: Option<bool>,
    tile_accelerator: String,
    /// Клавишу плитки забрала группа: окно настроек называет причину, а не
    /// «занята другим приложением».
    tile_lost: bool,
    group_registered: Option<bool>,
    group_accelerator: String,
    history_registered: Option<bool>,
    history_accelerator: String,
    answers_registered: Option<bool>,
    answers_accelerator: String,
}

fn apply_config(app: &tauri::AppHandle) -> HotkeyOutcome {
    let config = match load_config() {
        Ok(c) => c,
        Err(e) => {
            // Прежде здесь молча подставлялся Null: пустой sshHost уводит
            // поток опроса в простой, а хоткеи откатываются на умолчания —
            // и без этой строки узнать о причине можно было бы только по
            // внезапно замолчавшему списку.
            ccfzf_log!("bad config.yaml, falling back to defaults: {e}");
            serde_json::Value::Null
        }
    };

    if let Some(poller) = app.try_state::<poller::Poller>() {
        let sources = state_source::sources_from(&config);
        let background = config
            .get("backgroundRefresh")
            .and_then(|v| v.as_bool())
            .unwrap_or(true);
        poller.set_config(sources, background);
    }

    // Гашение по потере фокуса — тоже без перезапуска: обработчик стоит всегда
    // и смотрит на этот флаг (см. `HideOnBlur`).
    if let Some(state) = app.try_state::<HideOnBlur>() {
        state.0.store(hide_on_blur(&config), Ordering::Relaxed);
    }
    if let Some(state) = app.try_state::<ListPersistent>() {
        state.0.store(list_persistent(&config), Ordering::Relaxed);
    }
    apply_shadows(app, &config);
    // Изменившаяся зона спрашивается сразу, и видимое окно переезжает с ответом.
    window_zones::configure(app, &config);

    // Размер — тоже без перезапуска, но применяется он не здесь, а на ближайшем
    // показе окна: пикер в этот момент скрыт (он гасит себя перед открытием
    // настроек), а скрытому окну размер не ставится вовсе, см. `SizeRequest`.
    // Помечать просьбу отложенной больше не нужно: геометрию `show_window`
    // считает на каждом показе, по свежим долям из этого самого состояния.
    //
    // Перепросить размер со страницы по событию `config-changed` нельзя по той
    // же причине, по какой опрос живёт в Rust: у скрытого окна WebView2 умеет
    // усыплять страницу целиком, и просьба замолчала бы ровно в том случае,
    // ради которого затевалась.
    if let Some(state) = app.try_state::<WindowScale>() {
        *state.0.lock().unwrap() = picker_scale(&config);
    }

    apply_tray_icon_color(app, &config);
    if let Some(item) = app.try_state::<CheckMenuItem<tauri::Wry>>() {
        if let Err(e) = item.set_checked(auto_compact::settings_from(&config).extend_all) {
            ccfzf_log!("cannot update Global Auto extend: {e}");
        }
    }

    // Подложка — тем же приёмом: флаги переставляются здесь, а видимость
    // трогает только показанное окно. Пикер в этот момент скрыт (см. выше про
    // размер), так что пересчитывать её сейчас нечего — она и так спрятана
    // вместе с окном.
    if let Some(state) = app.try_state::<ScrimFlags>() {
        *state.0.lock().unwrap() = scrim_flags(&config);
    }

    // Галка «на активном экране» — тем же приёмом: её переставляют здесь, а
    // читает `target_monitor` на ближайшем показе. Двигать окно сейчас
    // незачем — оно скрыто, и место ему посчитают перед тем, как показать.
    if let Some(state) = app.try_state::<ActiveDisplay>() {
        *state.0.lock().unwrap() = show_on_active_display(&config);
    }

    let out = register_hotkeys(app, &config);
    // Автосохранение может прийти посреди записи клавиши: отчёт о клавишах
    // нужен форме, но висеть им до `resume_hotkeys` нельзя.
    if project_hotkeys::SUSPENDED.load(std::sync::atomic::Ordering::SeqCst) {
        let _ = app.global_shortcut().unregister_all();
    }
    // Новый или стёртый адрес usage — сейчас, а не через минуту (см. `claude_usage.rs`).
    claude_usage::claude_usage_refresh();
    let _ = app.emit("config-changed", ());
    out
}

/// Снять все глобальные клавиши, пока окно настроек записывает новую.
///
/// Снятие, а не флаг «не выполнять»: `RegisterHotKey` забирает нажатие у
/// окна в фокусе, и при одном лишь флаге форма комбинацию так и не увидела бы.
#[tauri::command]
fn suspend_hotkeys(app: tauri::AppHandle) {
    project_hotkeys::SUSPENDED.store(true, std::sync::atomic::Ordering::SeqCst);
    let _ = app.global_shortcut().unregister_all();
}

/// Вернуть клавиши после записи. Без паузы — ничего: форма зовёт его на
/// каждом конце записи, а Rust ещё и на закрытии окна настроек.
#[tauri::command]
fn resume_hotkeys(app: tauri::AppHandle) {
    if !project_hotkeys::SUSPENDED.swap(false, std::sync::atomic::Ordering::SeqCst) {
        return;
    }
    register_hotkeys(&app, &load_config().unwrap_or(serde_json::Value::Null));
}

/// Встроенные клавиши этой системы — для окна настроек: текст в поле при
/// пустом значении, «Default:» в подсказке и поиск повтора. `null` — встроенной
/// на этой системе нет. Берётся разбором пустого конфига, то есть тем же
/// кодом, что клавиши вешает.
#[tauri::command]
fn hotkey_defaults() -> serde_json::Value {
    let empty = serde_json::json!({});
    let layout = layout_hotkeys::layout_hotkeys(&empty);
    let accel = |h: Option<(Shortcut, String)>| h.map(|h| h.1);
    serde_json::json!({
        "hotkey": accel(picker_hotkey(&empty)),
        "projectsHotkey": accel(projects_hotkey(&empty)),
        "tileHotkey": accel(layout.tile),
        "groupTileHotkey": accel(layout.group),
        "historyHotkey": accel(history_hotkey(&empty)),
        "answersHotkey": accel(answers_hotkey(&empty)),
    })
}

/// Повесить все глобальные клавиши по конфигу и переписать пункты трея.
///
/// Общая для `apply_config` и `resume_hotkeys`: возврат после записи клавиши
/// в окне настроек обязан повесить ровно то же, что сохранение конфига, —
/// вторая копия списка разошлась бы с первой на следующей же новой клавише.
/// Начинает со снятия всех, поэтому повторный вызов безвреден.
fn register_hotkeys(app: &tauri::AppHandle, config: &serde_json::Value) -> HotkeyOutcome {
    let _ = app.global_shortcut().unregister_all();
    let (registered, accelerator) = register_hotkey(app, picker_hotkey(config), "picker", toggle_picker);
    let (projects_registered, projects_accelerator) =
        register_hotkey(app, projects_hotkey(config), "projects", toggle_projects);
    let ((tile_registered, tile_accelerator), (group_registered, group_accelerator), tile_lost) =
        register_layout_hotkeys(app, config);
    let (history_registered, history_accelerator) =
        register_hotkey(app, history_hotkey(config), "history", toggle_history);
    let (answers_registered, answers_accelerator) =
        register_hotkey(app, answers_hotkey(config), "answers", toggle_answers);
    project_hotkeys::reapply(app);

    if let Some(item) = app.try_state::<ShowMenuItem>() {
        update_show_item(&item.0, registered, &accelerator);
    }
    if let Some(item) = app.try_state::<ProjectsMenuItem>() {
        update_menu_item(
            &item.0,
            projects_item_label(projects_registered),
            &projects_accelerator,
        );
    }
    if let Some(item) = app.try_state::<TileMenuItem>() {
        update_menu_item(&item.0, tile_item_label(tile_registered), &tile_accelerator);
    }
    if let Some(item) = app.try_state::<HistoryMenuItem>() {
        update_menu_item(
            &item.0,
            history_item_label(history_registered),
            &history_accelerator,
        );
    }

    HotkeyOutcome {
        picker_registered: registered,
        picker_accelerator: accelerator,
        projects_registered,
        projects_accelerator,
        tile_registered,
        tile_accelerator,
        tile_lost,
        group_registered,
        group_accelerator,
        history_registered,
        history_accelerator,
        answers_registered,
        answers_accelerator,
    }
}

/// Открыть окно настроек.
///
/// Создаётся лениво: второй webview на старте стоил бы памяти каждому, кто в
/// настройки не заходит. `hideOnBlur` к нему не привязан намеренно — в
/// настройках переключаются между окнами, и гаснущая форма теряла бы
/// незаписанное.
///
/// `async` здесь не украшение и не задел на будущее. Синхронную команду Tauri
/// выполняет прямо в потоке цикла событий, а создание webview на Windows этот
/// же цикл и ждёт: `build()` возвращает Ok, окно появляется, а страница в нём
/// Отдать вкладке Log то, что накопилось в буфере.
///
/// Не `Result`: читать тут нечего — буфер живёт в памяти этого же процесса, и
/// отказать он может разве что паникой соседнего потока, которую `log::lines`
/// и переживает молча. Отказ, который нельзя показать иначе как в том же
/// логе, показывать было бы негде.
#[tauri::command]
fn read_log() -> Vec<String> {
    log::lines()
}

/// Строка страницы в тот же журнал: консоли webview на Windows никто не видит.
#[tauri::command]
fn page_log(line: String) {
    ccfzf_log!("{line}");
}

/// Что известно про сигнал оконного трекера этой машины.
///
/// Диагностика, а не настройка: ни ключа в конфиге, ни сохранения. Путь и
/// формат сигнала живут в трёх репозиториях сразу, и разъехавшись, они не дают
/// ни ошибки, ни следа — пикер просто возвращается к прежнему бэкоффу. Строка
/// здесь единственное, чем человек отличит «трекер молчит» от «ничего не
/// менялось».
#[tauri::command]
fn tracker_signal_status() -> serde_json::Value {
    let path = state_path(tracker_signal::FILE).ok();
    // Возраст считает `Watcher`, а не эта команда: то же правило («сколько
    // назад трекер трогал файл») своей копией здесь разошлось бы с тем, по
    // которому живёт опрос, — и разошлось молча, потому что показывает оно
    // человеку, а не тесту.
    let age = tracker_signal::Watcher::new(path.clone()).age_secs();
    serde_json::json!({
        "path": path.map(|p| p.display().to_string()).unwrap_or_default(),
        "seen": age.is_some(),
        "ageSec": age,
    })
}

/// не загружается никогда — белый прямоугольник с рамкой и без содержимого.
/// `async` уводит команду в пул, цикл остаётся свободен, и webview
/// дозревает. Заодно это единственная причина, по которой команда не может
/// брать `&AppHandle`.
///
/// Пикер гасится первым и всегда. Он `alwaysOnTop` и центрирован, окно
/// настроек тоже центрируется и выходит уже него — то есть ложится ровно
/// под пикер и им закрывается: ни прочитать, ни нажать крестик.
/// Гашение идёт до создания окна, пока фокус ещё наш, — иначе система отдала
/// бы передний план не настройкам. К `hideOnBlur` это отношения не имеет: тот
/// про потерю фокуса, а здесь пикер уходит по своей же команде.
#[tauri::command]
async fn open_settings(app: tauri::AppHandle) -> Result<(), String> {
    leave_picker(&app);
    if let Some(window) = app.get_webview_window("settings") {
        // Свёрнутое окно один `show()` с `set_focus()` на Windows не
        // поднимает — надо явно снять минимизацию.
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    } else {
        let (width, height) = settings_size(&app);
        let mut builder = tauri::WebviewWindowBuilder::new(
            &app,
            "settings",
            tauri::WebviewUrl::App("settings.html".into()),
        )
        .title("ccfzf-picker Settings")
        .inner_size(width, height)
        .center()
        .resizable(true);
        // Тема — до загрузки страницы, иначе окно мигнёт тёмным. Нечитаемый
        // конфиг не отменяет открытия: окно без темы верно выглядит на тёмной
        // системе и всего лишь мигнёт на светлой.
        if let Some(script) = load_config().ok().as_ref().and_then(theme_script) {
            builder = builder.initialization_script(script);
        }
        let window = builder
            .build()
            .map_err(|e| format!("cannot open settings window: {e}"))?;
        // Окно закрыли посреди записи клавиши — `blur` страницы до Rust уже
        // не дошёл бы, и пикер остался бы без клавиш до перезапуска.
        let handle = app.clone();
        window.on_window_event(move |event| {
            if let tauri::WindowEvent::Destroyed = event {
                resume_hotkeys(handle.clone());
            }
        });
    }
    // Обе ветки проходят через активацию, и ветки объединены ради неё: с
    // прежним ранним `return` одна из двух дорог рано или поздно её потеряла
    // бы. На Windows это пустой вызов — там передний план пикер уже отдал себе
    // сам, погасив список; чинится маковская сторона, где показанное окно
    // Accessory-приложения остаётся за терминалом.
    activate_self();
    Ok(())
}

/// Запуск терминала — тело без грамоты опроса.
///
/// Отдельная от команды функция ради двух звонков, которым всплеск опроса не
/// нужен: `open_in_editor` открывает редактор, а не сессию, и существующий
/// юнит-тест зовёт её напрямую двумя аргументами — без `tauri::State`, которого
/// в юнит-тесте не собрать вовсе.
///
/// По умолчанию — сознательно мимо `proc::hidden_command`: здесь окно и есть
/// цель. Спрятать его значило бы открыть сессию, которую человек не увидит.
/// `hidden` — для команды без терминала (SIGHUP по ssh у «Reopen session»).
/// `conhost --headless` со страницы вместо него не годится: со stdin в никуда
/// он выходит, не запустив команду.
fn spawn_detached_argv(argv: Vec<String>, cwd: Option<String>, hidden: bool) -> Result<(), String> {
    let Some((file, args)) = argv.split_first() else {
        return Err("empty argv".into());
    };
    let mut command = if hidden { proc::hidden_command(file) } else { std::process::Command::new(file) };
    command.args(args);
    // Каталог ставится процессу, а не собирается в команду: у местной строки
    // на Windows шелла нет, и `cd` было бы негде выполнить.
    if let Some(dir) = cwd.as_deref().filter(|d| !d.is_empty()) {
        command.current_dir(dir);
    }
    command
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("failed to spawn {file}: {e}"))
}

/// Запуск терминала. Открепляется сразу: пикер не ждёт, пока человек
/// закончит работать в сессии, и не держит его вывод.
///
/// `terminal` — «этим argv открывается сессия». Умолчание `true`, и это
/// осознанный перекос: забытый `false` стоит трёх лишних опросов за двадцать
/// секунд, а забытый `true` — сессии, не появившейся в списке до конца
/// бэкоффа. Второе уже стоило живой отладки, первое не стоит ничего.
///
/// `false` ставят звонки, у которых терминала нет вовсе: ссылка на PR уходит
/// в браузер, а настроенные действия открывают папку. Настроенное действие,
/// которое всё-таки заведёт терминал, всплеска не получит — зато получит
/// сигнал от оконного трекера, вторая дорога ровно на этот случай и заведена.
#[tauri::command]
fn spawn_detached(
    argv: Vec<String>,
    cwd: Option<String>,
    terminal: Option<bool>,
    hidden: Option<bool>,
    poller: tauri::State<poller::Poller>,
) -> Result<(), String> {
    let result = spawn_detached_argv(argv, cwd, hidden.unwrap_or(false));
    if result.is_ok() && terminal.unwrap_or(true) {
        // Не запустилось — окна не будет, и всплеск гнал бы ssh впустую.
        poller.opened();
    }
    result
}

/// Ссылка, поднимающая сессию в приложении Claude Desktop.
///
/// Маршрут у приложения свой и единственный: `claude://resume?session=<id>`
/// — оно импортирует по нему транскрипт с **этой** машины и показывает
/// сессию у себя. Оговорку «с этой машины» держит страница (`isDesktopRow` в
/// open-transport.js): строка, приехавшая от `sshHost`, увела бы приложение в
/// ошибку «transcript is not on disk», о которой пикеру не узнать — ответа у
/// ссылки нет.
///
/// Форма id проверяется той же `looks_like_session_id`, что стоит на пути
/// ssh-команды, а не второй копией: строка уходит наружу, и разошедшиеся
/// проверки разошлись бы ровно там, где это дороже всего.
fn desktop_session_url(id: &str) -> Result<String, String> {
    if !state_source::looks_like_session_id(id) {
        return Err(format!("not a session id: {id}"));
    }
    // Маршрута два, и берётся тот, что не плодит двойников: `cowork` открывает
    // сессию, которую приложение уже завело, а `resume` **импортирует**
    // транскрипт — то есть для сессии самого приложения заводит рядом вторую,
    // безымянную. Своё имя сессии приложение держит у себя, и связь с нашим id
    // записана там же полем `cliSessionId` (см. desktop_store).
    let records = desktop_store::store_root()
        .map(|root| desktop_store::read_store(&root))
        .unwrap_or_default();
    Ok(desktop_store::session_url(id, desktop_store::pick_session(&records, id)))
}

/// Чем система открывает ссылку.
///
/// Развилка по системе, а не `cfg`: веток три, а собирается на машине
/// разработки одна — под `cfg` две остальные не проверил бы даже компилятор.
/// На Windows это `cmd /c start ""` — единственная форма, которой там
/// открывают и папки (см. `{localPathSlash}` в правилах проекта); пустая
/// кавычка обязательна, иначе `start` примет ссылку за заголовок окна.
fn url_opener(url: &str) -> Vec<String> {
    if cfg!(target_os = "macos") {
        vec!["open".into(), url.into()]
    } else if cfg!(target_os = "windows") {
        vec!["cmd".into(), "/c".into(), "start".into(), String::new(), url.into()]
    } else {
        vec!["xdg-open".into(), url.into()]
    }
}

/// Открыть сессию в приложении Claude Desktop.
#[tauri::command]
fn open_desktop_session(id: String) -> Result<(), String> {
    let url = desktop_session_url(&id)?;
    spawn_url(url_opener(&url))
}

/// Ссылка на PR, годная в аргумент открывашки, или отказ.
///
/// Форма — ровно та, которую показывает меню `^K` (`prNumber` в
/// session-glyph.js): `https://github.com/<owner>/<repo>/pull/<число>`. Строже,
/// чем там, и это не перестраховка: на Windows ссылку разбирает `cmd /c start`,
/// а он сам толкует `&`, `|`, `^` и кавычки, — лишний знак превращал бы ссылку
/// в команду. Поэтому в имени владельца и репозитория пропускаются только
/// буквы, цифры, `.`, `_` и `-`.
fn pr_url_target(url: &str) -> Result<String, String> {
    let rest = url
        .strip_prefix("https://github.com/")
        .ok_or_else(|| format!("not a GitHub PR link: {url}"))?;
    let parts: Vec<&str> = rest.split('/').collect();
    let name_ok = |p: &str| {
        !p.is_empty() && p.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
    };
    match parts.as_slice() {
        [owner, repo, "pull", num]
            if name_ok(owner)
                && name_ok(repo)
                && !num.is_empty()
                && num.chars().all(|c| c.is_ascii_digit()) =>
        {
            Ok(url.to_string())
        }
        _ => Err(format!("not a GitHub PR link: {url}")),
    }
}

/// Открыть PR в браузере.
///
/// Прежде пункт меню звал `spawn_detached` с argv `["open", url]` — а `open`
/// есть только на маке, и на Windows пункт молча не делал ничего: ошибку
/// запуска страница не ловила. Открывашку системы знает `url_opener`, и идёт
/// ссылка через `spawn_url` — без вспышки консоли `cmd`, как и у соседей.
#[tauri::command]
fn open_pr(url: String) -> Result<(), String> {
    spawn_url(url_opener(&pr_url_target(&url)?))
}

/// Веб-ссылка `http://` или `https://`, годная для открытия в браузере, или отказ.
fn http_url_target(url: &str) -> Result<String, String> {
    if url.is_empty()
        || url.len() > 8192
        || url.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        return Err(format!("not an http(s) link: {url}"));
    }
    let rest = if url.get(..8).is_some_and(|p| p.eq_ignore_ascii_case("https://")) {
        &url[8..]
    } else if url.get(..7).is_some_and(|p| p.eq_ignore_ascii_case("http://")) {
        &url[7..]
    } else {
        return Err(format!("not an http(s) link: {url}"));
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() {
        return Err(format!("not an http(s) link: {url}"));
    }
    Ok(url.to_string())
}

/// На Windows открываем URL напрямую через `ShellExecuteW`: мимо `cmd /c start`,
/// который режет `&` в query-параметрах и даёт инъекцию команд.
#[cfg(target_os = "windows")]
fn open_http_url(url: &str) -> Result<(), String> {
    use windows::core::PCWSTR;
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    struct Com(bool);
    impl Drop for Com {
        fn drop(&mut self) {
            if self.0 {
                unsafe { CoUninitialize() };
            }
        }
    }
    let _com = Com(unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) }.is_ok());
    let verb: Vec<u16> = "open".encode_utf16().chain(std::iter::once(0)).collect();
    let target: Vec<u16> = url.encode_utf16().chain(std::iter::once(0)).collect();
    let res = unsafe {
        ShellExecuteW(
            None,
            PCWSTR(verb.as_ptr()),
            PCWSTR(target.as_ptr()),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    let code = res.0 as isize;
    if code <= 32 {
        return Err(format!("failed to open url (ShellExecuteW code {code})"));
    }
    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn open_http_url(url: &str) -> Result<(), String> {
    spawn_url(url_opener(url))
}

/// Открыть проверенную веб-ссылку `http(s)` во внешнем браузере.
#[tauri::command]
async fn open_url(url: String) -> Result<(), String> {
    let target = http_url_target(&url)?;
    blocking("open_url", move || open_http_url(&target)).await
}

/// Открыть файл или папку по пути из текста хода (`local_path.rs`). В стороне
/// от главного потока: сетевой диск может не отвечать секундами.
#[tauri::command]
async fn open_local_path(handle: tauri::AppHandle, path: String, app: String) -> Result<(), String> {
    blocking("open_local_path", move || view::open_path(&handle, &path, &app)).await
}

/// Вольты Obsidian этой машины (`local_path.rs`): ссылки `[[…]]` в тексте хода.
#[tauri::command]
async fn obsidian_vaults() -> Vec<String> {
    local_path::tails()
}

#[tauri::command]
async fn open_note(vault: String, note: String) -> Result<(), String> {
    blocking("open_note", move || local_path::open_note(&vault, &note)).await
}

/// Путь папки в том виде, в каком его понимает открывашка этой системы.
///
/// На Windows папку открывают тем же `cmd /c start ""`, что и ссылку, а он
/// **съедает обратные слэши** и папку не открывает вовсе. Прямой запуск
/// `explorer.exe` там не сработал тоже — проверено ещё в прежней службе трея, и единственная работающая форма
/// осталась одна: прямые слэши. Тот же обход стоит в подстановке
/// `{localPathSlash}` для настроенных человеком действий; здесь он второй раз
/// не по недосмотру — там путь подставляют в чужой argv, а тут argv наш.
///
/// Признак системы аргументом, а не `cfg`: на машине разработки Windows-ветка
/// не собирается вовсе, а перепутанный слэш — самый тихий отказ из возможных
/// (папка просто не открывается, ошибки нет).
///
/// Пустой путь — названный отказ, а не тихое «ничего»: у `start` без пути
/// открылось бы окно консоли в домашнем каталоге.
fn folder_target(path: &str, windows: bool) -> Result<String, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("empty folder path".into());
    }
    Ok(if windows {
        trimmed.replace('\\', "/")
    } else {
        trimmed.to_string()
    })
}

/// Открыть каталог в проводнике.
///
/// Повод один: Enter на строке проекта под Windows, у которой не нашлось
/// открытого окна. Заводить там сессию нечем — местная дорога кончается
/// `/bin/sh -c`, которого на этой машине нет, — и папка честнее молчания.
///
/// Через `spawn_url`, а не `spawn_detached`: та сознательно идёт мимо
/// `hidden_command`, потому что у неё окно и есть цель, а здесь консоль
/// `cmd /c start` вспыхивала бы на каждом нажатии — ровно то, за что уже
/// заплачено открытием ссылки в приложение.
#[tauri::command]
fn open_folder(path: String) -> Result<(), String> {
    let target = folder_target(&path, cfg!(target_os = "windows"))?;
    spawn_url(url_opener(&target))
}

/// Запуск открывашки ссылки — **без своего окна**.
///
/// Мимо `spawn_detached`, и это не дублирование: та сознательно идёт мимо
/// `hidden_command`, потому что у неё окно и есть цель (она открывает
/// терминал). Здесь окно нужно чужое — приложения Claude Desktop, — а своё
/// вредно: на Windows ссылку открывает `cmd /c start`, и его консоль
/// вспыхивала на экране на долю секунды при каждом переходе в сессию. Поймано
/// глазами на живой машине; на маке и Linux ветка `hidden_command` пуста, то
/// есть поведение там прежнее.
fn spawn_url(argv: Vec<String>) -> Result<(), String> {
    let Some((file, args)) = argv.split_first() else {
        return Err("empty argv".into());
    };
    proc::hidden_command(file)
        .args(args)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("failed to spawn {file}: {e}"))
}

/// Как звать редактор, чтобы он открыл файл: что выбрать при этой настройке,
/// решает `editor::resolve`, здесь к его argv приклеивается путь.
///
/// На macOS всё, кроме названного пути, уходит в `open -a`, и это не удобство,
/// а единственная работающая дорога. Проверено на живом маке (2026-08-18): CLI
/// `cursor` там не установлен вовсе — `which cursor` пуст даже в логин-шелле, —
/// зато `/Applications/Cursor.app` на месте. Прямой запуск при этом падал
/// `unable to spawn cursor`, и правкой PATH это не лечится: программы, о
/// которой идёт речь, на диске нет.
///
/// Адрес `ssh://` (настройка SSH Remote, его собирает `editorFolderTarget` в
/// path-map.js) идёт своей дорогой — `editor::ssh_argv`: понимает его только
/// Zed, а на маке его надо звать не через `open -a`. Маковский CLI пускачом
/// (`editor_is_launcher`) не считается и запускается без ожидания: он ждёт,
/// пока Zed подключится по ssh, а синхронная команда держала бы всё это время
/// главный поток.
fn editor_argv(editor: &str, path: &str) -> Result<Vec<String>, String> {
    let resolved = editor::resolve_here(editor)
        .ok_or("no editor found: install Zed, VS Code or Cursor, or name one in Settings")?;
    if path.starts_with("ssh://") {
        return editor::ssh_argv(&resolved, editor::Os::current(), path);
    }
    let mut argv = resolved.argv;
    argv.push(path.to_string());
    Ok(argv)
}

/// Пускач ли это — то есть программа, которая сама сразу завершится.
///
/// Разница не косметическая: у `open -a` отказ приходит **кодом возврата**, а
/// не отказом запуска. «Приложение не найдено», «файл не открылся» — всё это
/// успешно запущенный `open`, который через миг вернёт единицу и напишет
/// причину в stderr. Не дождавшись его, пикер отвечает Ok на неудачу.
///
/// Прямой запуск редактора — противоположный случай: там процесс и есть
/// редактор, он живёт, пока человек работает, и ждать его значило бы
/// подвесить пикер до закрытия окна.
fn editor_is_launcher(argv: &[String]) -> bool {
    argv.first().map(String::as_str) == Some("open")
}

/// Открыть в редакторе спеку, план или папку сессии (`Ctrl+O`).
///
/// Отдельная команда, а не `spawn_detached` с готовым argv со страницы:
/// страница системы не знает и знать не должна — то же правило, по которому
/// умолчание второго хоткея живёт в Rust, а не в `config-shape.js`.
///
/// Отказ обязан быть виден. Прежде здесь стоял один `spawn_detached`, и он
/// отвечал Ok, едва процесс родился: страница по этому Ok гасила окно, а
/// человек оставался с закрытым пикером и не открывшимся редактором — то
/// есть с отказом, не сказавшим о себе ничего. Поймано на маке 2026-08-18
/// живьём.
#[tauri::command]
fn open_in_editor(editor: String, path: String) -> Result<(), String> {
    if path.trim().is_empty() {
        return Err("nothing to open".into());
    }
    let argv = editor_argv(&editor, &path)?;
    if !editor_is_launcher(&argv) {
        // spawn_detached_argv, а не команда: открытие спеки в редакторе
        // терминала за собой не оставляет, и всплеск опроса тут гнал бы ssh
        // впустую.
        return spawn_detached_argv(argv, None, false);
    }
    let (file, args) = argv.split_first().expect("argv пускача не бывает пустым");
    let out = std::process::Command::new(file)
        .args(args)
        .output()
        .map_err(|e| format!("failed to spawn {file}: {e}"))?;
    if out.status.success() {
        return Ok(());
    }
    // Причину называет сам пускач, и она короткая («Unable to find application
    // named …»). Пустой stderr бывает тоже — тогда остаётся код.
    let said = String::from_utf8_lossy(&out.stderr).trim().to_string();
    Err(if said.is_empty() {
        format!("{file} failed: {}", out.status)
    } else {
        said
    })
}

/// Какой редактор откроет `Ctrl+O`: подпись пункта («Open in Zed») и файл для
/// его иконки. `null` — автовыбор не нашёл ни одного редактора.
///
/// Спрашивает страница, а не считает сама: где что установлено, она не знает
/// и знать не должна — то же правило, что у `open_in_editor`. `async` — по той
/// же причине, что у `action_icons`: поход в файловую систему.
#[tauri::command]
async fn editor_info(editor: String) -> Result<Option<serde_json::Value>, String> {
    // `id` страница сверяет с `zed`: открывать ли удалённую папку по ssh.
    Ok(editor::resolve_here(&editor)
        .map(|r| serde_json::json!({ "label": r.label, "icon": r.icon, "id": r.id })))
}

/// Утилита, забирающая буфер обмена со стандартного ввода.
///
/// Своя на каждой системе, но обе есть из коробки: pbcopy в macOS, clip.exe в
/// Windows. Плагин ради одной строки с командой не за что тянуть.
#[cfg(target_os = "windows")]
const CLIPBOARD_TOOL: &str = "clip";
#[cfg(not(target_os = "windows"))]
const CLIPBOARD_TOOL: &str = "pbcopy";

/// Положить текст в буфер обмена.
///
/// Утилита поднимается через `proc::hidden_command`: `clip` — консольная
/// программа, и без флага она мигала бы своим окном на каждое копирование.
#[tauri::command]
fn copy_to_clipboard(text: String) -> Result<(), String> {
    use std::io::Write;
    let tool = CLIPBOARD_TOOL;
    let mut child = proc::hidden_command(tool)
        .stdin(std::process::Stdio::piped())
        .spawn()
        .map_err(|e| format!("failed to spawn {tool}: {e}"))?;
    child
        .stdin
        .as_mut()
        .ok_or_else(|| format!("{tool} has no stdin"))?
        .write_all(text.as_bytes())
        .map_err(|e| format!("cannot write to {tool}: {e}"))?;
    // Ждать обязательно: утилита забирает буфер, только закончив читать stdin, а
    // открепившийся процесс мог бы не успеть до того, как человек нажмёт Cmd+V.
    let status = child.wait().map_err(|e| format!("{tool} failed: {e}"))?;
    if !status.success() {
        return Err(format!("{tool} exited with {status}"));
    }
    Ok(())
}

pub(crate) fn state_path(name: &str) -> Result<std::path::PathBuf, String> {
    let home = home_dir().ok_or("neither HOME nor USERPROFILE is set")?;
    Ok(std::path::Path::new(&home).join(".config/ccfzf-picker").join(name))
}

/// Отсутствующий файл — пустой объект, а не отказ: до первого сохранения его и
/// не должно быть.
pub(crate) fn load_json(name: &str) -> Result<serde_json::Value, String> {
    let path = state_path(name)?;
    match std::fs::read_to_string(&path) {
        Ok(t) => serde_json::from_str(&t).map_err(|e| format!("bad json in {}: {e}", path.display())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(serde_json::json!({})),
        Err(e) => Err(format!("cannot read {}: {e}", path.display())),
    }
}

/// Запись через временный файл и переименование: читатель никогда не видит
/// половину файла.
pub(crate) fn save_json(name: &str, value: &serde_json::Value) -> Result<(), String> {
    let path = state_path(name)?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("cannot create {}: {e}", dir.display()))?;
    }
    let tmp = path.with_extension("json.tmp");
    let text = serde_json::to_string(value).map_err(|e| format!("cannot serialize {name}: {e}"))?;
    std::fs::write(&tmp, text).map_err(|e| format!("cannot write {}: {e}", tmp.display()))?;
    std::fs::rename(&tmp, &path).map_err(|e| format!("cannot rename onto {}: {e}", path.display()))
}

/// Помощник, разворачивающий команду на месте.
///
/// Заведён ради терминала, которому нельзя отдать ни одной кавычки: токенизатор
/// iTerm2 обрабатывает `\` и внутри одинарных кавычек, и `'\''` у него
/// рассыпается (разбор — в правиле про iTerm2 в CLAUDE.md). Поэтому терминал
/// получает два токена без единого опасного знака — путь этого файла и base64
/// команды, — а кавычки разбирает уже настоящий шелл, здесь.
///
/// `eval` не роскошь: развёрнутое — это готовая командная строка с кавычками
/// (`'ssh' '-t' 'host' '<команда>'`), и её надо именно разобрать, а не
/// выполнить как одно имя программы.
///
/// Хвост `exec $SHELL -i` держит окно открытым после сессии. Без него профиль
/// iTerm2 по умолчанию закрывает окно вместе с агентом, и чем тот кончился —
/// не прочитать: ровно та слепота, из-за которой поломку с токенизатором
/// искали дольше, чем следовало. Забота та же, что у kitty с `--hold`.
const TERMINAL_HELPER: &str = r#"#!/bin/sh
# Пишется пикером: правки здесь переживут ровно до следующего запуска.
eval "$(printf %s "$1" | base64 -d)"
exec "${SHELL:-/bin/sh}" -i
"#;

/// Адрес менеджера, у которого спрашивать терминал, — или пусто.
///
/// Только **своей** машины: `tracker_http` ищет запись по `windowHost` из
/// конфига, с живым pid и правом на подъём. Спроси пикер менеджер «машины,
/// которая открывает сессии» (`openManager` на странице), и на машине без
/// своего трекера он получил бы терминал чужой машины — тот самый промах, на
/// котором уже ловили `placeWindows`. Своего трекера нет — пусто, и терминал
/// берётся из пресета: это мак и любая машина без windows11-manager.
fn manager_terminal_endpoint(raw: &serde_json::Value, state: &serde_json::Value) -> String {
    let own = raw.get("windowHost").and_then(|v| v.as_str()).unwrap_or_default();
    place_order::tracker_http(state, own)
}

/// Терминал, выбранный у windows11-manager этой машины, или `null`.
///
/// Решение владельца 15.11.2026: на машине с менеджером переключатель
/// терминала один — `claudeWt.terminal`, — и пикер берёт его и для окон,
/// которые открывает сам (Open terminal, Resume in terminal, New session мимо
/// менеджера). `null` — «бери пресет»: своего трекера нет, менеджер не
/// ответил или терминала не назвал. Отказ сюда не доезжает ошибкой: окно
/// обязано открыться и без менеджера, — он уходит строкой в лог.
#[tauri::command]
async fn manager_terminal(
    poller: tauri::State<'_, poller::Poller>,
) -> Result<Option<manager_http::ManagerTerminal>, String> {
    let raw = load_config()?;
    let state = poller.snapshot().get("state").cloned().unwrap_or(serde_json::Value::Null);
    let endpoint = manager_terminal_endpoint(&raw, &state);
    if endpoint.is_empty() {
        return Ok(None);
    }
    let reply = tauri::async_runtime::spawn_blocking(move || manager_http::terminal(&endpoint))
        .await
        .map_err(|e| format!("manager_terminal task failed: {e}"))?;
    match reply {
        Ok(found) => Ok(found),
        Err(e) => {
            ccfzf_log!("{e}; using the picker's terminal preset");
            Ok(None)
        }
    }
}

/// Положить помощника на место и назвать путь.
///
/// Переписывается на каждый спрос, а не только при отсутствии: файл этот —
/// продолжение бинаря, и разойтись с ним он не должен. Дёшево: спрашивают его
/// лишь те терминалы, у которых в аргументах стоит `{helper}`.
#[tauri::command]
fn terminal_helper() -> Result<String, String> {
    let path = state_path("open-terminal.sh")?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("cannot create {}: {e}", dir.display()))?;
    }
    std::fs::write(&path, TERMINAL_HELPER)
        .map_err(|e| format!("cannot write {}: {e}", path.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755))
            .map_err(|e| format!("cannot chmod {}: {e}", path.display()))?;
    }
    Ok(path.to_string_lossy().into_owned())
}

/// Отметки «эту сессию человек уже видел», id -> epoch-секунды.
#[tauri::command]
fn load_seen() -> Result<serde_json::Value, String> {
    load_json("seen.json")
}

#[tauri::command]
fn save_seen(seen: serde_json::Value) -> Result<(), String> {
    save_json("seen.json", &seen)
}

/// Отложенные сессии (snooze), `~/.config/ccfzf-picker/snooze.json`.
#[tauri::command]
fn load_snooze() -> Result<serde_json::Value, String> {
    load_json("snooze.json")
}

#[tauri::command]
fn save_snooze(
    snooze: serde_json::Value,
    poller: tauri::State<'_, poller::Poller>,
) -> Result<(), String> {
    save_json("snooze.json", &snooze)?;
    let now = auto_compact::now_sec() as u64;
    poller.set_snooze_due(poller::next_snooze_due(&snooze, now));
    Ok(())
}

/// Ручное продление кеша (auto extend), `~/.config/ccfzf-picker/auto-extend.json`.
#[tauri::command]
fn load_auto_extend() -> Result<serde_json::Value, String> {
    load_json("auto-extend.json")
}

#[tauri::command]
fn save_auto_extend(
    state: serde_json::Value,
    poller: tauri::State<'_, poller::Poller>,
) -> Result<(), String> {
    save_json("auto-extend.json", &state)?;
    poller.refresh_marks();
    Ok(())
}

/// Какие проектные хоткеи не встали — то же тело, что несёт событие
/// `project-hotkeys`, но спрошенное один раз при загрузке страницы.
///
/// Клавиши вешаются в `setup()`, раньше, чем webview исполнил свой JS, а
/// `emit` не буферизуется для слушателя, который подпишется позже: без этой
/// команды первый отказ, случившийся до подписки, не показался бы никогда —
/// а следующий `project-hotkeys` придёт только при смене списка, то есть,
/// возможно, никогда за весь запуск. Пустое состояние (ничего ещё не
/// применялось) — пустой список, не ошибка: `Registered::default()` уже
/// такой.
///
/// `async` здесь по той же причине, что и у `open_settings`, но с обратной
/// стороны: синхронную команду Tauri исполняет прямо в потоке цикла событий, а
/// эта команда ждёт мьютекс, который в это же время может держать поток
/// поллера, вешающий клавиши. Плагин хоткеев вешает их через главный поток —
/// и цикл замкнулся бы: страница спросила бы «что не встало», главный поток
/// встал бы на мьютексе, а державший мьютекс — на главном потоке. Приложение
/// при этом не падает, а тихо перестаёт отвечать на что бы то ни было.
#[tauri::command]
async fn project_hotkeys_taken(
    state: tauri::State<'_, project_hotkeys::Registered>,
) -> Result<Vec<serde_json::Value>, String> {
    let taken = state.state.lock().unwrap().taken.clone();
    Ok(project_hotkeys::taken_json(&taken))
}

/// Иконки пунктов меню. Список собирает страница: Rust про меню не знает.
///
/// `async` — по той же причине, что и у `project_hotkeys_taken`: синхронная
/// команда выполняется в потоке цикла событий, а тут поход в файловую систему
/// за четырьмя иконками.
#[tauri::command]
async fn action_icons(
    specs: Vec<icons::IconSpec>,
    cache: tauri::State<'_, icons::Cache>,
) -> Result<std::collections::HashMap<String, String>, String> {
    Ok(icons::icons_for(&specs, &cache))
}

/// Иконки окон по путям, которые назвал трекер этой машины.
///
/// `async` и мимо цикла событий — по той же причине, что `action_icons`:
/// поход в файловую систему, и путей бывает столько, сколько открыто окон.
/// Какие пути спрашивать (только окна своей машины), решает страница: чужой
/// путь здесь просто не прочитался бы.
#[tauri::command]
async fn window_icons(
    paths: Vec<String>,
    cache: tauri::State<'_, icons::WindowCache>,
) -> Result<std::collections::HashMap<String, String>, String> {
    Ok(icons::window_icons(&paths, &cache))
}

/// Вид списка: сортировка и чекбоксы statusline.
///
/// Отдельным файлом, а не в config.yaml: конфиг пишет человек, а это пикер
/// меняет на каждый клик — переписывая чужой файл, он затирал бы комментарии.
/// На Windows то же самое помнит бэкенд соседнего пикера, здесь бэкенда нет.
#[tauri::command]
fn load_ui() -> Result<serde_json::Value, String> {
    load_json("ui.json")
}

/// Замена ключей верхнего уровня: окна шлют только своё, остальное — из файла.
fn merge_ui(old: serde_json::Value, patch: serde_json::Value) -> serde_json::Value {
    let mut out = match old {
        serde_json::Value::Object(map) => map,
        _ => serde_json::Map::new(),
    };
    if let serde_json::Value::Object(patch) = patch {
        out.extend(patch);
    }
    out.into()
}

/// Чтение, слияние и запись под одним замком: пишут четыре страницы. Нечитаемый
/// файл — как пустой.
#[tauri::command]
fn save_ui(ui: serde_json::Value) -> Result<(), String> {
    static LOCK: Mutex<()> = Mutex::new(());
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let old = load_json("ui.json").unwrap_or(serde_json::Value::Null);
    save_json("ui.json", &merge_ui(old, ui))
}

/// Хоткей пикера по умолчанию: `Cmd+Shift+C` на macOS, `Win+Shift+C` на Windows.
///
/// Умолчание живёт здесь, а не только в config-shape.js: без файла конфига
/// фронтенд его и не увидит, а окно поднимать всё равно чем-то надо.
///
/// Развилки по системам нет: `SUPER` — это Cmd на маке и Win на Windows, то
/// есть одна запись даёт обе комбинации. Прежнее умолчание с `T` так не могло:
/// `Win+Shift+T` система держит за собой (переключение окон в панели задач),
/// `RegisterHotKey` отвечал на него «already registered».
fn default_picker_shortcut() -> Shortcut {
    Shortcut::new(Some(Modifiers::SUPER | Modifiers::SHIFT), Code::KeyC)
}

/// То же умолчание в записи для меню трея.
///
/// Лежит рядом с `default_picker_shortcut`, потому что разойтись им нельзя:
/// меню обещало бы одну клавишу, а слушалась бы другая. Что это одна и та же
/// комбинация, сторожит тест.
const DEFAULT_HOTKEY_ACCELERATOR: &str = "Super+Shift+C";

/// Умолчание второго хоткея — открыть пикер сразу в режиме проектов.
///
/// Развилка по системам здесь есть, в отличие от первого хоткея: `SUPER`
/// объединяет Cmd и Win, но объединять тут нечего — комбинации выбраны разные
/// (`Win+Shift+F10` против `Option+Cmd+Shift+C`), и одной записью они не
/// сходятся. Что обе половины развилки не разъехались с записями для меню,
/// сторожит тест — но только на своей системе: другая ветка на ней не
/// собирается вовсе.
#[cfg(target_os = "macos")]
fn default_projects_shortcut() -> Shortcut {
    Shortcut::new(
        Some(Modifiers::ALT | Modifiers::SUPER | Modifiers::SHIFT),
        Code::KeyC,
    )
}

#[cfg(not(target_os = "macos"))]
fn default_projects_shortcut() -> Shortcut {
    Shortcut::new(Some(Modifiers::SUPER | Modifiers::SHIFT), Code::F10)
}

/// То же умолчание записью для меню трея — и по той же причине рядом:
/// разойдись они, меню обещало бы одну клавишу, а слушалась бы другая. Что
/// это одна и та же комбинация, сторожит тест.
#[cfg(target_os = "macos")]
const DEFAULT_PROJECTS_ACCELERATOR: &str = "Alt+Super+Shift+C";

#[cfg(not(target_os = "macos"))]
const DEFAULT_PROJECTS_ACCELERATOR: &str = "Super+Shift+F10";

/// Действующий хоткей пикера и запись, которой его показывать в меню.
///
/// Запись нельзя взять у самого `Shortcut`: его `Display` печатает
/// `shift+super+KeyC` — форма для разбора, а не для человека. Поэтому наружу
/// идёт строка из конфига как написана, а при откате к умолчанию — запись
/// умолчания. Показывается именно действующий хоткей: непонятая строка в меню
/// обещала бы клавишу, которой никто не слушает.
pub(crate) fn picker_hotkey(config: &serde_json::Value) -> Option<(Shortcut, String)> {
    configured_hotkey(config, "hotkey", default_picker_shortcut(), DEFAULT_HOTKEY_ACCELERATOR)
}

/// Действующие клавиши самого пикера: проектные и их пары им уступают.
pub(crate) fn picker_shortcuts(config: &serde_json::Value) -> Vec<Shortcut> {
    let layout = layout_hotkeys::layout_hotkeys(config);
    [
        picker_hotkey(config),
        projects_hotkey(config),
        history_hotkey(config),
        answers_hotkey(config),
        layout.tile,
        layout.group,
    ]
    .into_iter()
    .flatten()
    .map(|h| h.0)
    .collect()
}

/// Общее чтение клавиши с встроенным умолчанием: пусто — встроенная, `none`
/// (`layout_hotkeys::is_off`) — никакой, мусор — встроенная с записью в журнал.
fn configured_hotkey(
    config: &serde_json::Value,
    key: &str,
    default: Shortcut,
    default_accelerator: &str,
) -> Option<(Shortcut, String)> {
    layout_hotkeys::optional_hotkey(config, key, Some((default, default_accelerator.to_string())))
}

/// Действующий хоткей режима проектов и запись для меню.
///
/// Тем же устройством, что и `picker_hotkey`, и по тем же причинам: строка из
/// конфига идёт наружу как написана, непонятая — откатывается на умолчание,
/// а показывается всегда действующая.
/// Пустая строка читается как «ключа нет», а не как испорченная комбинация:
/// умолчание здесь своё на каждой системе и живёт только тут, поэтому в
/// `config.yaml` и в окне настроек пустое поле значит «взять встроенное»;
/// `none` — клавиши нет (Clear в окне настроек). Разбор общий у всех клавиш с
/// умолчанием — `configured_hotkey`.
pub(crate) fn projects_hotkey(config: &serde_json::Value) -> Option<(Shortcut, String)> {
    configured_hotkey(config, "projectsHotkey", default_projects_shortcut(), DEFAULT_PROJECTS_ACCELERATOR)
}

/// Умолчание четвёртого хоткея — открыть пикер сразу на истории.
///
/// Развилка по системам — как у проектного и у плитки, и замена та же: где на
/// Windows `F10`, на маке `Option+C`, остальные модификаторы как есть. Отсюда
/// `Ctrl+Win+Shift+F10` против `Ctrl+Option+Cmd+Shift+C`. От плитки
/// (`Ctrl+Win+F10`) отличается одним `Shift` — клавиши соседние и в пальцах
/// ложатся рядом.
#[cfg(target_os = "macos")]
fn default_history_shortcut() -> Shortcut {
    Shortcut::new(
        Some(Modifiers::CONTROL | Modifiers::ALT | Modifiers::SUPER | Modifiers::SHIFT),
        Code::KeyC,
    )
}

#[cfg(not(target_os = "macos"))]
fn default_history_shortcut() -> Shortcut {
    Shortcut::new(
        Some(Modifiers::CONTROL | Modifiers::SUPER | Modifiers::SHIFT),
        Code::F10,
    )
}

/// То же умолчание записью — рядом по той же причине, что у соседей. Порядок
/// модификаторов тот же, что пишет `comboFromEvent`, чтобы набранная заново
/// комбинация совпала строкой.
#[cfg(target_os = "macos")]
const DEFAULT_HISTORY_ACCELERATOR: &str = "Control+Alt+Super+Shift+C";

#[cfg(not(target_os = "macos"))]
const DEFAULT_HISTORY_ACCELERATOR: &str = "Control+Super+Shift+F10";

/// Действующий хоткей истории и запись для показа — устройством как
/// `projects_hotkey`, включая пустую строку («взять встроенное»).
pub(crate) fn history_hotkey(config: &serde_json::Value) -> Option<(Shortcut, String)> {
    configured_hotkey(config, "historyHotkey", default_history_shortcut(), DEFAULT_HISTORY_ACCELERATOR)
}

/// Встроенный хоткей режима ответов — `Alt+Win+F10` (решение Стаса 05.12).
/// Только Windows: на других системах `answers_hotkey` его не отдаёт вовсе.
fn default_answers_shortcut() -> Shortcut {
    Shortcut::new(Some(Modifiers::ALT | Modifiers::SUPER), Code::F10)
}

/// То же умолчание записью, в порядке модификаторов `comboFromEvent`.
const DEFAULT_ANSWERS_ACCELERATOR: &str = "Alt+Super+F10";

/// Хоткей режима ответов, или `None` — не ставить.
///
/// Режим держится на менеджере своей машины, а windows11-manager есть только
/// на Windows: на маке клавиша открывала бы режим, который всегда пишет
/// «менеджер недоступен». Пустая строка — «взять встроенное», `none` —
/// выключить (`layout_hotkeys::is_off`), кривая строка — встроенное с записью
/// в журнал, как у соседей.
fn answers_hotkey(config: &serde_json::Value) -> Option<(Shortcut, String)> {
    answers_hotkey_on(config, cfg!(windows))
}

/// Развилка по системе вынесена параметром ради теста: на Linux, где гоняют
/// `cargo test`, иначе не проверить ни одной Windows-ветки.
fn answers_hotkey_on(config: &serde_json::Value, windows: bool) -> Option<(Shortcut, String)> {
    if !windows {
        return None;
    }
    configured_hotkey(config, "answersHotkey", default_answers_shortcut(), DEFAULT_ANSWERS_ACCELERATOR)
}

/// Нажали хоткей плитки.
///
/// Живёт в Rust, а не на странице, по той же причине, по какой там же живут
/// опрос и проектный хоткей: клавишу жмут ровно тогда, когда пикер скрыт, а у
/// скрытого окна WebView2 умеет усыплять страницу целиком — просьба замолчала
/// бы именно в том случае, ради которого затевалась.
///
/// Гашение идёт **до** просьбы, как на пяти соседних ветках, кончающихся
/// окном: разложенные окна трекер выводит на передний план, и гашение после
/// отбирало бы у них фокус сразу после того, как они его получили. Оттуда же
/// и грамота на передний план — выдаётся, пока нажатие ещё наше.
///
/// Отметки «просмотрено» здесь нет намеренно, как и у пунктов `^K`: окна
/// встали по местам, но ни в одно из них человек не смотрел.
///
/// Ответ у просьбы есть, но попадает в лог, а не в статуслайн пикера, —
/// хоткей жмут при скрытом окне, показывать отказ там некому.
///
/// Адрес идёт мимо фронтенда — страница на скрытом окне усыплена целиком, —
/// берёт его `place_order::tracker_http`.
fn tile_press(app: &tauri::AppHandle) {
    // Идемпотентно: уже скрытое окно повторно не гасит.
    leave_picker(app);

    // Ответ агрегатора берётся у поллера — того же, что кормит страницу. На
    // скрытом окне он отстаёт до восьми минут (бэкофф в `poller.rs`), и это
    // приемлемо: окно, открытое минуту назад, разложится следующим нажатием,
    // а порядок в списке всё равно называет человек глазами.
    let state = app
        .try_state::<poller::Poller>()
        .map(|p| p.snapshot())
        .and_then(|s| s.get("state").cloned())
        .unwrap_or(serde_json::Value::Null);
    let Some(ctx) = place_context(state, "a tile layout") else { return };

    // Затемнение строк — то же, каким его видит страница (`staleSettings`):
    // галка `dim stale` из `ui.json`, а пороги — из конфига. Тусклые строки
    // раскладка пропускает, и правило это обязано совпадать с тем, по
    // которому человек видит их гашёными: клавиша, раскладывающая не то, что
    // показано, объяснению не поддаётся.
    //
    // Галки в `ui.json` может не быть вовсе — пикер ни разу не сохранял
    // состояние, — и тогда решает умолчание из конфига, ровно как
    // `toggleDefaults()` на странице.
    let stale_config = ctx.raw.get("stale").cloned().unwrap_or(serde_json::Value::Null);
    let stale_default = stale_config
        .get("enabled")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let dim_stale = load_json("ui.json")
        .ok()
        .and_then(|ui| {
            ui.get("toggles")
                .and_then(|t| t.get("dimStale"))
                .and_then(|t| t.get("list"))
                .and_then(|v| v.as_bool())
        })
        .unwrap_or(stale_default);
    let snooze = load_json("snooze.json").unwrap_or_else(|_| serde_json::json!({}));
    let stale = place_order::Stale::from_config(
        &ctx.raw,
        dim_stale,
        auto_compact::now_sec() as f64,
    )
    .with_snooze(&snooze);

    let ids = place_order::tile_ids(&ctx.state, &ctx.host, &ctx.sort, &stale);
    if ids.is_empty() {
        // Пустой `ids` приёмник читает как «все ведомые окна, порядком той
        // машины» — то самое поведение, ради ухода от которого хоткей и
        // забран у трекеров. Промолчать честнее: раскладывать нечего, а
        // просьба разложила бы всё чужим порядком.
        ccfzf_log!("no windows of this machine are known, not asking for a tile layout");
        return;
    }
    let body = match requests::place_payload("tile", &ids) {
        Ok(b) => b,
        Err(e) => {
            ccfzf_log!("cannot ask for a tile layout: {e}");
            return;
        }
    };

    // Грамота уходит до просьбы: нажатие хоткея — последнее событие ввода, и
    // оно наше. Кому именно — не выбираем, см. `allow_any_foreground`.
    allow_any_foreground();
    send_place(ctx, body, "a tile layout");
}

/// То, что нужно обеим раскладкам с хоткея: конфиг, своя машина, ответ
/// агрегатора и выбранная сортировка.
struct PlaceContext {
    raw: serde_json::Value,
    host: String,
    state: serde_json::Value,
    sort: String,
}

/// Собрать `PlaceContext` вокруг уже добытого ответа агрегатора. `None` —
/// конфиг не читается, и это уже сказано в журнале.
fn place_context(state: serde_json::Value, what: &str) -> Option<PlaceContext> {
    // Молчаливый откат на `Null` выглядел бы одинаково для битого конфига и
    // для настоящего отсутствия настройки. Та же строка, за которую уже
    // заплачено расследованием занятого `Ctrl+F11`.
    let raw = match load_config() {
        Ok(v) => v,
        Err(e) => {
            ccfzf_log!("cannot read config, not asking for {what}: {e}");
            return None;
        }
    };
    let host = raw
        .get("windowHost")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    // Режим сортировки — тот, что человек выбрал в пикере (клик по
    // статуслайну). Читается из `ui.json`, а не спрашивается у страницы:
    // страница на скрытом окне спит.
    let sort = load_json("ui.json")
        .ok()
        .and_then(|ui| ui.get("sort").and_then(|v| v.as_str()).map(str::to_string))
        .unwrap_or_default();
    Some(PlaceContext { raw, host, state, sort })
}

/// Отправить готовое тело просьбы о раскладке трекеру своей машины.
///
/// Адрес идёт мимо фронтенда — страница на скрытом окне усыплена целиком, —
/// берёт его `place_order::tracker_http`. Запасной дороги нет: разложить окна
/// сам пикер не умеет ни на одной системе. Отказ, в том числе «нет адреса»,
/// попадает в журнал — иначе он неотличим от сломанной клавиши.
fn send_place(ctx: PlaceContext, body: String, what: &'static str) {
    let endpoint = place_order::tracker_http(&ctx.state, &ctx.host);
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(e) = manager_http::place_body(&endpoint, body) {
            ccfzf_log!("cannot ask for {what}: {e}");
        }
    });
}

/// Нажали хоткей раскладки группы head.
///
/// Группы считает Rust (`place_order::group_ids`), а не страница, — по той же
/// причине, что у плитки: страница на скрытом окне спит. Какую из групп
/// раскладывать, решает менеджер: у него активное окно известно точно, а
/// снимок пикера на скрытом окне отстаёт. Пикер даёт ему все группы своей
/// машины и подсвеченную строку, если окно было открыто.
///
/// Видимость и выбор читаются **до** гашения: `hide_window` выбор забывает.
/// С `listPersistent` список остаётся (`leave_picker`).
fn group_press(app: &tauri::AppHandle) {
    let visible = Win::Picker.visible(app);
    let selected = if visible {
        app.try_state::<PickerSelection>()
            .and_then(|s| s.0.lock().unwrap().clone())
    } else {
        None
    };
    leave_picker(app);

    // `macos-windows-manager` незнакомый режим отбрасывает молча — без
    // журнала и без уведомления. Клавиша, заданная на маке явно, выглядела бы
    // мёртвой; пусть хотя бы журнал пикера скажет почему. Просьба уходит
    // трекеру своей машины, так что система окон — это система пикера.
    if cfg!(target_os = "macos") {
        ccfzf_log!("group layout is not supported on macOS");
        return;
    }

    // Грамота уходит, пока нажатие ещё наше: менеджер выводит окна группы
    // на передний план.
    allow_any_foreground();

    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        // Свежий опрос, а не снимок: главный случай — «head только что открыл
        // детей, жму клавишу», а снимок на скрытом окне отстаёт до восьми минут.
        let state = app
            .try_state::<poller::Poller>()
            .map(|p| p.fresh_state("the group layout"))
            .unwrap_or(serde_json::Value::Null);
        let Some(ctx) = place_context(state, "a group layout") else { return };
        let groups = place_order::group_ids(&ctx.state, &ctx.host, &ctx.sort);
        if groups.is_empty() {
            ccfzf_log!("no head session with live children on this machine, not asking for a group layout");
            return;
        }
        // Пикер открыт, а подсвечено не то, что входит в группу (заголовок,
        // проект, сессия другой машины): откат менеджера на активное окно
        // здесь врал бы — после гашения пикера активно случайное окно.
        if visible && !selected.as_ref().is_some_and(|id| groups.iter().any(|g| g.contains(id))) {
            ccfzf_log!("the highlighted row is not in a head group, not asking for a group layout");
            return;
        }
        let body = match requests::group_payload(&groups, selected.as_deref()) {
            Ok(b) => b,
            Err(e) => {
                ccfzf_log!("cannot ask for a group layout: {e}");
                return;
            }
        };
        ccfzf_log!(
            "asked for a group layout: {} group(s), selected {}",
            groups.len(),
            selected.as_deref().unwrap_or("none")
        );
        send_place(ctx, body, "a group layout");
    });
}

/// Время сборки этого бинаря, если оно в него вшито.
///
/// `None` у релизной сборки: её называет версия, а штамп там лишний. Ноль в
/// штампе значит именно это — см. `build.rs`.
fn build_time() -> Option<NaiveDateTime> {
    let secs: i64 = env!("CCFZF_BUILD_UNIX").parse().ok()?;
    if secs == 0 {
        return None;
    }
    Some(Local.timestamp_opt(secs, 0).single()?.naive_local())
}

/// Подпись неактивного пункта меню: какая сборка сейчас запущена.
///
/// Дата опускается, когда сборка сегодняшняя, — чаще всего так и есть, а
/// повторять сегодняшнее число в трее незачем. «Сегодня» считается от запуска
/// пикера, а не от открытия меню: меню строится один раз при старте, и у
/// процесса, прожившего в трее сутки, подпись устареет — покажет время без
/// даты у вчерашней сборки. Цена известна и принята: пикер, проживший сутки,
/// перезапускали не сегодня, и вопрос «то ли собралось» к нему не стоит.
fn version_item_label(version: &str, built: Option<NaiveDateTime>, today: NaiveDate) -> String {
    let Some(built) = built else {
        return format!("v{version}");
    };
    if built.date() == today {
        format!("v{version} · {}", built.format("%H:%M"))
    } else {
        format!("v{version} · {}", built.format("%Y-%m-%d %H:%M"))
    }
}

/// Пункты трея, открывающие пикер в названном режиме: id пункта, имя режима,
/// подпись.
///
/// Одна таблица на сборку меню и на разбор нажатия. Два списка разошлись бы
/// молча и самым тихим отказом из возможных: пункт в меню есть, нажатие
/// проходит через `on_menu_event` и не находит своей ветки — ни ошибки, ни
/// следа, просто ничего не происходит. Та же причина, по которой у пикера одна
/// таблица `PREFIXES` на разбор, снятие и вставку префикса.
///
/// Имена режимов здесь — те же, что в `PREFIXES` (`frontend-src/picker-mode.js`):
/// они уезжают на страницу телом события `picker-mode` и там ищутся в этой
/// таблице. Опечатка стоит молчащего пункта меню, и поймать её можно только
/// сверкой двух файлов — сторож `test/tray-modes.test.js`.
///
/// Слова `Show` в подписях нет намеренно: оно было бы одинаковым у всех пяти
/// пунктов и потому не различало бы ничего.
/// Что делает клик по иконке трея: значение конфига и подпись для настроек.
///
/// Одна таблица на всё — список в окне настроек, разбор значения из конфига и
/// развилка нажатия. Второй список разошёлся бы с первым самым тихим отказом
/// из возможных: клик проходит, ветки себе не находит, ни ошибки, ни следа.
///
/// Взять `MODE_MENU` целиком нельзя: `tile` — действие, а не режим, списка
/// оно не показывает вовсе. Поэтому режимы и действия перечислены здесь
/// вместе, а не собраны из соседней таблицы.
///
/// Жестов два: левая кнопка (умолчание `sessions` — сегодняшнее поведение) и
/// средняя (умолчание `tile`). Правая занята меню трея, и отдать её нельзя —
/// это единственная дорога к настройкам, выходу и режимам. Двойного клика
/// здесь нет намеренно: `TrayIconEvent::DoubleClick` эмитится только на
/// Windows (`platform_impl/windows/mod.rs` в крейте tray-icon), а на маке
/// такого события не бывает вовсе — поле в настройках обещало бы жест,
/// которого там не будет. Долгого нажатия в API нет ни на одной системе.
const TRAY_CLICK_ACTIONS: [(&str, &str); 3] = [
    ("sessions", "Show the picker"),
    ("projects", "Show the picker on projects"),
    ("tile", "Tile the windows on this machine"),
];

/// Что делает выбор проекта: значение конфига и подпись для настроек.
///
/// Таблица одна на всё, ровно как `TRAY_CLICK_ACTIONS`: список в окне
/// настроек, разбор значения из конфига и обе развилки — Enter на строке
/// проекта (страница) и проектный хоткей (Rust). Вторая половина живёт в
/// `frontend-src/settings-form.js`, а согласие держит
/// `test/project-open-actions.test.js`: общего кода между двумя языками нет.
///
/// Ключей два — `projectOpenAction` и `projectHotkeyAction`, — и умолчание у
/// обоих `new`. Умолчания названы у самих нажатий, а не здесь: таблица
/// отвечает на вопрос «что бывает», а не «что по умолчанию у этого входа», —
/// и разойтись им ничто не мешает, просто сегодня они совпали.
///
/// Ветку `focus` держит на той стороне `openClaudeProject` у
/// windows11-manager: он ищет открытое окно каталога и заводит новую сессию,
/// только если не нашёл. То есть `focus` — не «подними и всё», а «подними,
/// если есть».
const PROJECT_OPEN_ACTIONS: [(&str, &str); 2] = [
    ("new", "Always start a new session"),
    ("focus", "Raise the last session of the project if it is open"),
];

/// Тема обеих страниц: значение конфига и подпись для настроек.
///
/// Вторая половина списка `THEMES` из `frontend-src/config-shape.js`; сверяет
/// их вместе с подписями `test/theme.test.js`. Rust про темы знает ровно одно
/// — какое слово поставить странице до её загрузки, чтобы окно настроек не
/// мигало тёмным при `light`; сами цвета живут в `frontend-src/theme.css`.
const THEMES: [(&str, &str); 3] = [
    ("system", "As system"),
    ("dark", "Dark"),
    ("light", "Light"),
];

/// Цвет значка в трее: значение конфига и подпись для настроек. От темы окон не
/// зависит; вторая половина — `TRAY_ICON_COLORS` в `settings-form.js`.
const TRAY_ICON_COLORS: [(&str, &str); 3] = [
    ("system", "As system"),
    ("white", "White"),
    ("black", "Black"),
];

/// Общая для старта и сохранения настроек.
fn apply_tray_icon_color(app: &tauri::AppHandle, config: &serde_json::Value) {
    if let Some(tray) = app.try_state::<tray_unread::TrayLook>() {
        tray.set_color(config_choice(config, "trayIconColor", "system", &TRAY_ICON_COLORS));
    }
}

/// Скрипт, ставящий тему до первой отрисовки страницы.
///
/// Окно настроек создаётся сразу видимым, то есть при `theme: light` человек
/// увидел бы тёмную вспышку: конфиг страница спрашивает уже после загрузки.
/// Отсюда `initialization_script` — он отрабатывает раньше всего нашего.
///
/// `system` скрипта не получает вовсе, и это не экономия: атрибута при нём
/// быть не должно, светлую половину палитры включает медиазапрос
/// (`frontend-src/theme.css`). Просеивание тут и есть вся защита — значение
/// уезжает в исходный текст страницы, и чужое слово в нём было бы дырой.
fn theme_script(config: &serde_json::Value) -> Option<String> {
    match config_choice(config, "theme", "system", &THEMES) {
        "dark" => Some("window.__THEME__ = 'dark';".into()),
        "light" => Some("window.__THEME__ = 'light';".into()),
        _ => None,
    }
}

/// Значение конфига, приведённое к известному действию из таблицы.
///
/// Незнакомое, пустое и отсутствующее читаются как умолчание, а незнакомое
/// вдобавок пишет строку в журнал: молчать нельзя — мёртвая иконка выглядит
/// сломанным приложением, а не опечаткой в `config.yaml`.
///
/// Одна функция на две таблицы, а не по разбору на каждую: правило тут ровно
/// одно, и второй его экземпляр разошёлся бы с первым — например, перестав
/// прощать регистр, который человек правит руками.
fn config_choice(
    config: &serde_json::Value,
    key: &str,
    fallback: &'static str,
    table: &[(&'static str, &str)],
) -> &'static str {
    let raw = config
        .get(key)
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if raw.is_empty() {
        return fallback;
    }
    match table.iter().find(|(id, _)| id.eq_ignore_ascii_case(&raw)) {
        Some((id, _)) => id,
        None => {
            ccfzf_log!("unknown {key} {raw}, falling back to {fallback}");
            fallback
        }
    }
}

fn tray_action(config: &serde_json::Value, key: &str, fallback: &'static str) -> &'static str {
    config_choice(config, key, fallback, &TRAY_CLICK_ACTIONS)
}

/// Что делать с выбранным проектом: `new` | `focus`.
///
/// Зовётся из двух мест с разными ключами и разными умолчаниями — со страницы
/// её не спрашивают вовсе: `projectOpenAction` разбирает `config-shape.js`,
/// потому что Enter нажимают при показанном окне. Здесь ключ один,
/// `projectHotkeyAction`, и читается он на каждом нажатии — как и всё
/// остальное в этой дороге, чтобы смена настройки не требовала перезапуска.
pub fn project_open_action(
    config: &serde_json::Value,
    key: &str,
    fallback: &'static str,
) -> &'static str {
    config_choice(config, key, fallback, &PROJECT_OPEN_ACTIONS)
}

/// Сделать то, что назвал конфиг.
///
/// Ветка на каждое значение `TRAY_CLICK_ACTIONS`; сторож —
/// `every_tray_click_action_is_handled`. Значение без ветки нажатие бы
/// проглотило: ни ошибки, ни следа.
fn run_tray_action(app: &tauri::AppHandle, action: &str) {
    match action {
        "sessions" => toggle_picker(app),
        // Переключение, а не показ, — в отличие от пункта меню и по той же
        // причине, по какой переключает хоткей: клик по иконке делают не
        // глядя в список, и повторный обязан погасить окно. Сегодняшний клик
        // тоже переключает, и менять это заодно было бы второй правкой.
        "projects" => toggle_projects(app),
        "tile" => tile_press(app),
        other => {
            // Сюда не доезжает ничего: `tray_action` уже привела значение к
            // известному. Ветка всё равно обязана быть — `match` без неё не
            // собрался бы, а промолчать на клике нельзя.
            ccfzf_log!("unknown tray action {other}, showing the sessions list");
            toggle_picker(app);
        }
    }
}

/// Когда и на какой сессии клик по иконке открыл Answer — ради второго клика
/// двойного щелчка (`tray_unread::target`).
#[derive(Default)]
struct TrayOpened(Mutex<Option<(Instant, String)>>);

/// Левый клик по иконке при `sessions`: есть непрочитанные — Answer на самой
/// давней, открытое окно — погасить, иначе список.
fn tray_sessions(app: &tauri::AppHandle) {
    let state = app.state::<TrayOpened>();
    let just_opened = state.0.lock().unwrap().clone().filter(|(at, _)| at.elapsed() < DEBOUNCE);
    let oldest = match &just_opened {
        Some((_, id)) => Some(id.clone()),
        None => app.state::<tray_unread::Unread>().oldest(),
    };
    match tray_unread::target(
        just_opened.is_some(),
        window_active(app, Win::Picker),
        window_active(app, Win::Answers),
        oldest,
    ) {
        tray_unread::TrayTarget::Picker => toggle_picker(app),
        tray_unread::TrayTarget::CloseAnswers => toggle_window(app, Win::Answers, None),
        tray_unread::TrayTarget::Answers(id) => {
            *state.0.lock().unwrap() = Some((Instant::now(), id.clone()));
            // Открывают не из списка — закреплённый список остаётся на месте.
            open_answers(app.clone(), Some(id), Some(true), None);
        }
    }
}

/// Нажали кнопкой по иконке трея.
///
/// Конфиг читается на каждом нажатии, а не запоминается на старте: иначе
/// смена настройки требовала бы перезапуска пикера. Так же поступает и
/// `tile_press`. Нечитаемый конфиг откатывает на умолчание, а не роняет
/// нажатие: мёртвый клик по иконке — худший из ответов.
fn tray_press(app: &tauri::AppHandle, key: &str, fallback: &'static str) {
    let raw = match load_config() {
        Ok(v) => v,
        Err(e) => {
            ccfzf_log!("cannot read config, using the built-in tray action: {e}");
            serde_json::Value::Null
        }
    };
    let action = tray_action(&raw, key, fallback);
    // Непрочитанные ведут в Answer только с левой кнопки: средняя делает ровно
    // то, что ей назначено.
    if key == "trayClickAction" && action == "sessions" {
        tray_sessions(app);
    } else {
        run_tray_action(app, action);
    }
}

const MODE_MENU: [(&str, &str, &str); 4] = [
    ("show-projects", "projects", "Projects"),
    ("show-remote", "remote", "Remote"),
    ("show-history", "history", "History"),
    ("show-snapshots", "snapshots", "Snapshots"),
];

/// Id пункта-режима, у которого есть свой глобальный хоткей, кроме проектов.
const HISTORY_MENU_ID: &str = "show-history";

/// Режим, который открывает пункт меню с таким id.
fn mode_for_menu_id(id: &str) -> Option<&'static str> {
    MODE_MENU
        .iter()
        .find(|(item_id, _, _)| *item_id == id)
        .map(|(_, mode, _)| *mode)
}

/// Подпись пункта-режима по его id — из той же `MODE_MENU`, чтобы пункт с
/// хоткеем и без него назывался одинаково. Незнакомый id отдаёт сам себя:
/// подпись странная, но видная, а не пустая строка в меню.
fn mode_menu_label(id: &'static str) -> &'static str {
    MODE_MENU
        .iter()
        .find(|(item_id, _, _)| *item_id == id)
        .map(|(_, _, label)| *label)
        .unwrap_or(id)
}

/// Подпись пункта «показать» в меню трея.
///
/// Про занятый хоткей говорит подпись, а не правая колонка: колонка — нативный
/// слот акселератора, и произвольный текст туда не положить. Сама комбинация
/// при этом остаётся на месте — человеку надо видеть, какая именно клавиша не
/// сработала, а не только то, что что-то не сработало.
fn show_item_label(hotkey_registered: Option<bool>) -> &'static str {
    // `None` — клавиша выключена (`none`): это не отказ, подпись рабочая.
    if hotkey_registered != Some(false) {
        "Sessions"
    } else {
        "Hotkey is taken, click here"
    }
}

/// Подпись пункта «проекты» — по тому же правилу, что и у «показать»: отказ
/// регистрации называет подпись, а комбинация остаётся в правой колонке.
/// Своя строка, а не общая с `show_item_label`: у двух хоткеев отказ разный,
/// и «Hotkey is taken» под обоими пунктами не сказало бы, какой именно.
///
/// Рабочую подпись берёт из `MODE_MENU`, а не пишет вторично: пункт «проекты»
/// — такой же пункт-режим, как три соседних, и разойдись эти два написания,
/// меню называло бы один и тот же режим по-разному в зависимости от того,
/// встал ли хоткей.
fn projects_item_label(hotkey_registered: Option<bool>) -> &'static str {
    // `None` — клавиша выключена (`none`): это не отказ, подпись рабочая.
    if hotkey_registered != Some(false) {
        MODE_MENU[0].2
    } else {
        "Projects hotkey is taken, click here"
    }
}

/// Подпись пункта «история» — по тому же правилу, что у проектов: отказ
/// называет подпись, комбинация остаётся в правой колонке, рабочее имя — из
/// `MODE_MENU`.
fn history_item_label(hotkey_registered: Option<bool>) -> &'static str {
    // `None` — клавиша выключена (`none`): это не отказ, подпись рабочая.
    if hotkey_registered != Some(false) {
        mode_menu_label(HISTORY_MENU_ID)
    } else {
        "History hotkey is taken, click here"
    }
}

/// Подпись пункта трея «плитка» — и она же говорит, слушается ли хоткей.
///
/// Правило то же, что у двух соседей: комбинация показывается всегда (её рисует
/// правая колонка), а встала ли она на самом деле, колонка знать не может —
/// занять сочетание могло любое чужое приложение. Здесь это стоит дороже, чем у
/// соседей: клавишу пикер только что отобрал у оконного трекера, и «занята»
/// значит «трекер ещё не выкачен» — самый ожидаемый отказ из трёх.
///
/// Сам пункт от отказа не страдает: раскладку он просит по нажатию, а не по
/// клавише, — поэтому подпись говорит про хоткей, а не про пункт.
fn tile_item_label(hotkey_registered: Option<bool>) -> &'static str {
    if hotkey_registered == Some(false) {
        "Tile windows (hotkey is taken)"
    } else {
        "Tile windows"
    }
}

/// Окно из `tauri.conf.json` со своими обработчиками; `None` — такого там нет.
fn build_window(app: &tauri::AppHandle, win: Win) -> tauri::Result<Option<tauri::WebviewWindow>> {
    let conf = app.config().app.windows.iter().find(|c| c.label == win.label()).cloned();
    let Some(mut conf) = conf else { return Ok(None) };
    if reopen::wants(app, win) {
        conf.focus = false;
    }
    let mut builder = tauri::WebviewWindowBuilder::from_config(app, &conf)?
        .on_page_load(|window, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
                webview_memory::low_after_load(window);
            }
        });
    // Окно по требованию показывается сразу, как создано: тему ему называют до
    // первой отрисовки, как окну настроек.
    if win.on_demand() {
        if let Some(script) = theme_script(&load_config().unwrap_or_default()) {
            builder = builder.initialization_script(script);
        }
    }
    let window = builder.build()?;
    let handle = app.clone();
    window.on_window_event(move |event| match event {
        tauri::WindowEvent::Focused(focused) => {
            // Учёт фокуса для хоткея вызова — см. `PickerFocus`.
            // Замок отпущен до гашения.
            if let Some(state) = handle.try_state::<PickerFocus>() {
                let mut all = state.0.lock().unwrap();
                let f = &mut all[win as usize];
                f.0 = *focused;
                if !*focused {
                    f.1 = Some(Instant::now());
                }
            }
            if !*focused {
                blur_later(&handle, win);
            } else {
                set_quiet(&handle, win, false);
                if let Some(window) = win.window(&handle) {
                    input_focus::active(&window);
                }
            }
        }
        // Alt+F4 прячет окно, а не уничтожает: хоткей открывает его
        // снова.
        tauri::WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            dismiss_window(&handle, win);
        }
        _ => {}
    });
    Ok(Some(window))
}

fn main() {
    // `--view <путь>` — не запуск пикера, а просьба работающему (`view_pipe.rs`).
    let args: Vec<String> = std::env::args_os().map(|a| a.to_string_lossy().into_owned()).collect();
    if let Some(path) = view_pipe::arg(&args) {
        std::process::exit(if view_pipe::send(path) { 0 } else { 1 });
    }
    // До всего: значок в трее и хоткеи второго экземпляра появиться не должны.
    if single_instance::already_running() {
        ccfzf_log!("already running, exiting");
        return;
    }
    tauri::Builder::default()
        .manage(LastToggle(Mutex::new([None; 5])))
        .manage(LastHidden(Mutex::new([None; 5])))
        .manage(view::View::default())
        .manage(chat::Chat::default())
        .manage(TrayOpened::default())
        .manage(PickerSelection(Mutex::new(None)))
        .manage(AnswersForeground(Mutex::new(None)))
        .manage(manager_answers::AnswerWindow::default())
        .manage(login::window::Login::new())
        .manage(AskHeight::default())
        .plugin(tauri_plugin_shell::init())
        // Без общего with_handler: он зовётся на каждый зарегистрированный
        // хоткей, и одна ветка внутри него разбирала бы, чей это был. Здесь у
        // каждого хоткея свой обработчик — пикерный поднимает окно, проектный
        // шлёт событие, и перепутать их нечем.
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            usage::feature_used, hide_picker, open_answers, open_list, app_version, set_picker_size, set_ask_height, page_log, set_pin, resize_picker, poll_now, state_now, spawn_detached, open_pr, open_url, open_local_path, obsidian_vaults, open_note, view::view_file, view::view_current, view::view_preload, chat::chat_open, chat::chat_messages, chat::chat_focus, chat::chat_current, load_seen, save_seen, load_snooze, save_snooze, load_auto_extend, save_auto_extend, load_config,
            terminal_helper, manager_terminal, window_icons,
            copy_to_clipboard, load_ui, save_ui, focus_window, unread_session, seen_session, cache_warn_send, taskbar_hide_send, window_background, close_window, project_type_set,
            restore_snapshot, place_windows, set_picker_selection, open_session, open_project,
            new_session, vendor_new,
            save_config, suspend_hotkeys, resume_hotkeys, hotkey_defaults, open_settings, project_hotkeys_taken, action_icons,
            set_comment, set_auto_compact, search_transcripts, session_answers, list_skills, suggest_session_name, answers_end, clarify_question, telegram_send, telegram_resolve, rewrite_message, session_false_call, task_status, task_summary, task_statuses, step_types, task_jev_key, open_in_editor, editor_info, read_log, tracker_signal_status, open_desktop_session, open_folder,
            wezterm_bell::wezterm_bell, wezterm_bell::set_wezterm_bell,
            manager_answers::answers_frame, manager_answers::answers_press, manager_answers::answer_window,
            claude_usage::claude_usage, claude_usage::claude_usage_refresh,
            reopen::page_ready,
            login::window::login_view, login::window::login_sign_in, login::window::login_deny
        ])
        .setup(move |app| {
            // Пикер живёт в строке меню, а не в Dock: его вызывают хоткеем из
            // любого приложения, окно у него одно и то безрамочное. Иконка в
            // Dock обещала бы окно, которое можно найти мышью, — а найти его
            // можно только клавишей. Accessory снимает и иконку, и пункт в
            // переключателе задач.
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            // Испорченный конфиг не должен оставлять человека без пикера:
            // отказ читается как «конфига нет», и дальше идут умолчания. О
            // самой поломке фронтенд скажет отдельно — он читает тот же файл
            // и печатает ошибку в статуслайн.
            let config = load_config().unwrap_or(serde_json::Value::Null);

            // Опросом владеет Rust, а не страница: у скрытого окна webview
            // тормозит таймеры, а WebView2 у свёрнутого умеет усыплять
            // страницу целиком. Фон на setInterval замолчал бы, и узнать об
            // этом было бы неоткуда — панель просто перестала бы обновляться.
            let sources = state_source::sources_from(&config);
            let background = config
                .get("backgroundRefresh")
                .and_then(|v| v.as_bool())
                .unwrap_or(true);
            app.manage(poller::Poller::start(app.handle().clone(), sources, background));
            // Таймер автокомпакта — свой поток, а не такт поллера: на скрытом
            // окне поллер уходит в бэкофф до восьми минут, а окно отправки —
            // две. Включён ли режим, поток читает из конфига сам каждый такт.
            auto_compact::start(app.handle().clone());

            // Клик мимо окна закрывает пикер. Окно безрамочное и всегда
            // поверх: не закрывшись само, оно осталось бы висеть над той
            // работой, ради которой его и открывали. Ключ в конфиге на случай,
            // когда список нужен рядом с терминалом — например, чтобы читать
            // из него pid, пока набираешь команду в другом окне.
            //
            // Обработчик ставится всегда, а решает по флагу: см. `HideOnBlur`.
            app.manage(HideOnBlur(AtomicBool::new(hide_on_blur(&config))));
            app.manage(ListPersistent(AtomicBool::new(list_persistent(&config))));
            app.manage(window_zones::Zones::default());
            window_zones::configure(app.handle(), &config);
            // Pin до первой просьбы страницы — выключен: `always` из `ui.json`
            // приезжает со страницы на её загрузке (`set_pin`).
            app.manage(Pin(AtomicU8::new(PinMode::Off as u8)));
            app.manage(PickerFocus::default());
            app.manage(Quiet(AtomicU8::new(0)));
            app.manage(tray_unread::FirstAnswers::default());
            // Доли экрана — тем же приёмом и по той же причине: их
            // переставляет `apply_config`, а читает `apply_picker_size`.
            app.manage(WindowScale(Mutex::new(picker_scale(&config))));
            // Флаги подложки — тем же приёмом: их переставляет `apply_config`,
            // а читает `apply_scrim`.
            app.manage(ScrimFlags(Mutex::new(scrim_flags(&config))));
            // Галка «на активном экране» — тем же приёмом: её переставляет
            // `apply_config`, а читает `target_monitor`.
            app.manage(ActiveDisplay(Mutex::new(show_on_active_display(&config))));
            // Список хоткеев приезжает ответом агрегатора, а не из конфига:
            // единственный его источник — claudeWt.projects у
            // windows11-manager. До первого ответа висит список прошлого
            // запуска.
            app.manage(project_hotkeys::Registered::default());
            // Просьба о размере, пришедшая по скрытому окну, ждёт здесь до
            // показа: центровать окно, у которого нет экрана, нечем. См.
            // `SizeRequest`.
            app.manage(PickerSize::default());
            // Иконки меню читаются из exe на первый показ и держатся до
            // перезапуска: ключ кеша знает mtime, так что обновившийся exe
            // перечитается сам.
            app.manage(icons::Cache::default());
            app.manage(icons::WindowCache::default());
            // Окна создаются здесь, а не самим Tauri (`create: false`): он делает
            // это до `setup`, а WebView2 крутит очередь сообщений, пока создаётся
            // следующее окно. Страница первого успевала прислать `set_pin` и
            // `set_picker_size` раньше `manage` выше, и просьбы молча пропадали.
            // View и переписка — не здесь: они создаются по требованию (`view.rs`).
            reopen::init(app.handle(), &config);
            for win in Win::ALL.into_iter().filter(|w| !w.on_demand()) {
                build_window(app.handle(), win)?;
            }
            apply_shadows(app.handle(), &config);
            view_pipe::serve(app.handle().clone());
            login::window::start(app.handle());

            // Хоткей пикера ставится общей с `apply_config` функцией: раньше
            // здесь была вторая копия того же кода со своей обработкой
            // отказа, и любая будущая правка регистрации требовала бы двух
            // правок.
            //
            // Занятый хоткей — не повод не запуститься. Клавишу мог отобрать и
            // сосед по системе, и сама система (так Windows держит за собой
            // `Win+Shift+T`, прежнее умолчание пикера), а
            // окно всё это время можно поднять из трея. Падение на старте
            // отняло бы и трей.
            //
            // Ответ запоминается: меню трея ниже говорит им, работает клавиша
            // или окно осталось только на иконке. Сообщение в stderr эту
            // разницу тоже пишет, но stderr у приложения из Finder не читает
            // никто.
            let HotkeyOutcome {
                picker_registered: hotkey_registered,
                picker_accelerator: hotkey_accelerator,
                projects_registered,
                projects_accelerator,
                tile_registered,
                tile_accelerator,
                history_registered,
                history_accelerator,
                ..
            } = register_hotkeys(app.handle(), &config);

            // Меню трея строится здесь, а не в начале setup: ему нужны и
            // хоткей, и то, чем кончилась его регистрация.
            //
            // Акселератор — украшение, и разбирает его не тот код, что хоткей
            // (muda против global-hotkey). Строку, которую muda не понял,
            // `with_id` вернёт ошибкой, а `?` уронил бы приложение на старте —
            // из-за подписи в меню. Поэтому отказ означает пункт без правой
            // колонки, а не отсутствие трея.
            let (show_text, show_accel) =
                menu_item_parts(show_item_label(hotkey_registered), &hotkey_accelerator);
            let show_item = match MenuItem::with_id(
                app,
                "show",
                &show_text,
                true,
                show_accel.as_deref(),
            ) {
                Ok(item) => item,
                Err(e) => {
                    ccfzf_log!(
                        "cannot show hotkey {hotkey_accelerator} in tray menu: {e}"
                    );
                    MenuItem::with_id(app, "show", &show_text, true, None::<&str>)?
                }
            };
            // Сохраняется в состоянии, чтобы `apply_config` мог поправить эту
            // же подпись и акселератор после сохранения настроек — без
            // пересборки всего меню на каждое сохранение.
            app.manage(ShowMenuItem(show_item.clone()));
            // Второй пункт — вход в режим проектов, тем же устройством, что и
            // первый: подпись говорит об отказе, акселератор показывается
            // всегда, а строку, которую muda не понял, пункт переживает без
            // правой колонки.
            let (projects_text, projects_accel) = menu_item_parts(
                projects_item_label(projects_registered),
                &projects_accelerator,
            );
            let projects_item = match MenuItem::with_id(
                app,
                "show-projects",
                &projects_text,
                true,
                projects_accel.as_deref(),
            ) {
                Ok(item) => item,
                Err(e) => {
                    ccfzf_log!(
                        "cannot show hotkey {projects_accelerator} in tray menu: {e}"
                    );
                    MenuItem::with_id(app, "show-projects", &projects_text, true, None::<&str>)?
                }
            };
            app.manage(ProjectsMenuItem(projects_item.clone()));
            // Остальные пункты-режимы — из той же таблицы, что и проектный.
            // У истории свой хоткей, и её пункт строится тем же устройством,
            // что проектный: подпись говорит об отказе, колонка показывает
            // комбинацию. У двух прочих хоткея нет — ни колонки, ни подписи
            // об отказе. Циклом по таблице, а не вызовами подряд: порядок
            // пунктов — порядок `MODE_MENU`, и второй список, написанный
            // руками здесь, разошёлся бы с ним молча.
            let mut history_item = None;
            let mut mode_items = Vec::new();
            for (id, _, label) in &MODE_MENU[1..] {
                if *id != HISTORY_MENU_ID {
                    mode_items.push(MenuItem::with_id(app, *id, *label, true, None::<&str>)?);
                    continue;
                }
                let (text, accel) = menu_item_parts(
                    history_item_label(history_registered),
                    &history_accelerator,
                );
                let item = match MenuItem::with_id(app, *id, &text, true, accel.as_deref()) {
                    Ok(item) => item,
                    Err(e) => {
                        ccfzf_log!(
                            "cannot show hotkey {history_accelerator} in tray menu: {e}"
                        );
                        MenuItem::with_id(app, *id, &text, true, None::<&str>)?
                    }
                };
                history_item = Some(item.clone());
                mode_items.push(item);
            }
            if let Some(item) = history_item {
                app.manage(HistoryMenuItem(item));
            }
            // Плитка — действие, а не режим, поэтому она не в `MODE_MENU` и
            // стоит под пунктами-режимами: те открывают список, а этот трогает
            // окна на экране и списка не показывает вовсе. Комбинация здесь
            // тоже украшение — меню трея клавиш не слушает, — и едет она тем же
            // `menu_item_parts`: на Windows в подпись, на маке в слот.
            let (tile_text, tile_accel) =
                menu_item_parts(tile_item_label(tile_registered), &tile_accelerator);
            let tile_item = match MenuItem::with_id(
                app,
                "tile",
                &tile_text,
                true,
                tile_accel.as_deref(),
            ) {
                Ok(item) => item,
                Err(e) => {
                    ccfzf_log!("cannot show hotkey {tile_accelerator} in tray menu: {e}");
                    MenuItem::with_id(app, "tile", &tile_text, true, None::<&str>)?
                }
            };
            app.manage(TileMenuItem(tile_item.clone()));
            // Настройки — второй пункт, между показом и выходом. Из трея они
            // достижимы и тогда, когда до шестерёнки в статуслайне не добраться:
            // хоткей не встал, а пикер не открывается по той самой настройке,
            // которую надо и поправить.
            // Поднять разорванные сессии разом: агент жив, а ssh к нему умер
            // (`disconnected` от агрегатора). Пункт активен всегда: про
            // разорванные знает страница, а не трей, и спросить её скрытую
            // нечего — если поднимать некого, она так и скажет.
            let reopen_item = MenuItem::with_id(
                app,
                "reopen-disconnected",
                "Reopen disconnected sessions",
                true,
                None::<&str>,
            )?;
            let global_extend = CheckMenuItem::with_id(
                app, "global-extend", "Global Auto extend", true,
                auto_compact::settings_from(&config).extend_all, None::<&str>,
            )?;
            app.manage(global_extend.clone());
            let settings_item =
                MenuItem::with_id(app, "settings", "Settings…", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            // Неактивный пункт: он не действие, а подпись. Стоит последним,
            // под «Quit», — читают его редко, а два верхних пункта нажимают
            // каждый день, и сдвигать их ради подписи нельзя.
            let version_item = MenuItem::with_id(
                app,
                "version",
                version_item_label(
                    env!("CARGO_PKG_VERSION"),
                    build_time(),
                    Local::now().date_naive(),
                ),
                false,
                None::<&str>,
            )?;
            // Порядок пунктов — порядок `MODE_MENU`: сперва общий список, за
            // ним режимы, и лишь потом служебное. Пункты-режимы нажимают
            // каждый день, «Settings…» и «Quit» — редко.
            let mut items: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> =
                vec![&show_item, &projects_item];
            items.extend(
                mode_items
                    .iter()
                    .map(|item| item as &dyn tauri::menu::IsMenuItem<tauri::Wry>),
            );
            items.push(&tile_item);
            items.push(&reopen_item);
            items.push(&global_extend);
            items.push(&settings_item);
            items.push(&quit_item);
            items.push(&version_item);
            let tray_menu = Menu::with_items(app, &items)?;
            let tray = TrayIconBuilder::new()
                .icon(tray_icon())
                // Иконка одноцветная и просвечивает фоном: система сама красит
                // её под светлую и тёмную строку меню. Без template-режима
                // белый глиф пропадал бы на светлом фоне.
                .icon_as_template(true)
                .menu(&tray_menu)
                // Левая кнопка переключает окно, меню — под правой. Иначе
                // самый частый жест (показать список) требовал бы двух
                // движений вместо одного.
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match usage::tray(event.id.as_ref()) {
                    "show" => toggle_picker(app),
                    "global-extend" => {
                        let item = app.state::<CheckMenuItem<tauri::Wry>>();
                        let result = item.is_checked().map_err(|e| e.to_string()).and_then(|checked| {
                            save_config(app.clone(), serde_json::json!({"autoCompact":{"extendAll":checked}}))
                        });
                        if let Err(e) = result {
                            let saved = load_config().map(|c| auto_compact::settings_from(&c).extend_all)
                                .unwrap_or_else(|_| !item.is_checked().unwrap_or(true));
                            let _ = item.set_checked(saved);
                            show_window(app, Win::Picker, None, true);
                            let _ = app.emit_to(Win::Picker.label(), "global-extend-error",
                                format!("Cannot save Global Auto extend: {e}"));
                        } else {
                            let _ = app.emit_to("settings", "config-changed", "extendAll");
                        }
                    }
                    // Через spawn, а не вызовом на месте: обработчик меню
                    // крутится в потоке цикла событий, а webview на Windows
                    // дозревает через этот же цикл. Занятый цикл — то самое
                    // окно настроек, которое появляется белым прямоугольником и
                    // не загружает страницу никогда; ровно ради этого
                    // `open_settings` и сделан `async`.
                    "settings" => {
                        let app = app.clone();
                        tauri::async_runtime::spawn(async move {
                            if let Err(e) = open_settings(app).await {
                                ccfzf_log!("{e}");
                            }
                        });
                    }
                    // Та же работа, что и у хоткея, той же функцией: второй
                    // сбор просьбы разошёлся бы с первым молча — просьба
                    // прошла бы, а окна встали бы не в том порядке.
                    //
                    // Вызовом на месте, а не через spawn, в отличие от
                    // «Settings…»: окна эта ветка не создаёт, а гашение пикера
                    // и чтение конфига цикл событий не занимают. Просьба и
                    // так уходит в `spawn_blocking` внутри.
                    "tile" => tile_press(app),
                    // Сначала показ, потом просьба: у скрытого пикера WebView2
                    // усыпляет страницу, а перехват собирает она. Порядок тот
                    // же, что у режимов (`show_in_mode`).
                    "reopen-disconnected" => {
                        show_window(app, Win::Picker, None, true);
                        let _ = app.emit_to(Win::Picker.label(), "reopen-disconnected", ());
                    }
                    "quit" => app.exit(0),
                    // Пункты-режимы разбираются таблицей, а не веткой на
                    // каждый: ветка, забытая при заведении пятого режима, дала
                    // бы пункт меню, который молча ничего не делает.
                    id => {
                        if let Some(mode) = mode_for_menu_id(id) {
                            show_in_mode(app, mode);
                        }
                    }
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        // Правой кнопке действия не достаётся: под ней меню
                        // трея, и это единственная дорога к настройкам,
                        // выходу и режимам.
                        let (key, fallback) = match button {
                            MouseButton::Left => ("trayClickAction", "sessions"),
                            MouseButton::Middle => ("trayMiddleClickAction", "tile"),
                            MouseButton::Right => return,
                        };
                        let feature = if button == MouseButton::Left { "tray.click" } else { "tray.middle-click" };
                        usage::record(feature, "tray", "mouse");
                        tray_press(tray.app_handle(), key, fallback);
                    }
                })
                .build(app)?;
            app.manage(tray_unread::TrayLook::new(app.handle().clone(), tray.id().clone(), tray_icon()));
            apply_tray_icon_color(app.handle(), &config);
            app.manage(tray_unread::Unread::default());
            // Менеджер с режимом ответов есть только на Windows. Проверка в
            // рантайме, а не `#[cfg]`: код собирается везде и мёртвым не числится.
            if cfg!(windows) {
                tray_unread::spawn(app.handle().clone());
            }

            project_hotkeys::apply_cached(app.handle());

            // Usage лимитов Claude для статуслайна — свой поток, адрес читается
            // из конфига на каждом такте (см. `claude_usage.rs`).
            let usage_app = app.handle().clone();
            claude_usage::spawn(
                || load_config().map(|raw| claude_usage::config_url(&raw)).unwrap_or_default(),
                move |snapshot| {
                    let _ = usage_app.emit("claude-usage", snapshot);
                },
            );
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running ccfzf-picker");
}

#[cfg(test)]
mod tests {
    #[test]
    fn session_agent_takes_only_the_vendors_it_can_start_with_a_prompt() {
        for claude in [None, Some(""), Some("claude")] {
            assert_eq!(super::session_agent(claude.map(String::from), true), Ok(None));
        }
        assert_eq!(super::session_agent(Some("codex".into()), true), Ok(Some("codex".into())));
        assert_eq!(super::session_agent(Some("agy".into()), true), Ok(Some("agy".into())));
        assert!(super::session_agent(Some("gemini".into()), true).unwrap_err().contains("unknown agent"));
        assert!(super::session_agent(Some("codex".into()), false).unwrap_err().contains("prompt"));
        assert_eq!(super::session_agent(None, false), Ok(None));
    }

    /// Негодная модель из просьбы окна ввода — отказ, а не сессия на модели по
    /// умолчанию; без модели — пустая строка, и ключ в тело не попадает.
    #[test]
    fn session_model_refuses_what_is_not_a_model_name() {
        assert_eq!(super::session_model(None), Ok(String::new()));
        assert_eq!(super::session_model(Some("opus".into())), Ok("opus".into()));
        for bad in ["opus; rm", "--resume"] {
            assert!(super::session_model(Some(bad.into())).unwrap_err().contains("model"), "{bad}");
        }
    }

    /// Effort — одно из пяти слов; пусто и без него — пустая строка.
    #[test]
    fn session_effort_refuses_what_is_not_an_effort_level() {
        assert_eq!(super::session_effort(None), Ok(String::new()));
        assert_eq!(super::session_effort(Some(String::new())), Ok(String::new()));
        for good in ["low", "medium", "high", "xhigh", "max"] {
            assert_eq!(super::session_effort(Some(good.into())), Ok(good.into()));
        }
        for bad in ["low; rm", "--resume", "Low"] {
            assert!(super::session_effort(Some(bad.into())).unwrap_err().contains("effort"), "{bad}");
        }
    }

    /// Обратные слэши `cmd /c start` съедает, и папка не открывается вовсе —
    /// ни ошибки, ни следа. Ветка эта на машине разработки не собирается, а
    /// перепутанный слэш поведением не поймать: единственный сторож — здесь.
    #[test]
    fn folder_path_goes_to_windows_with_forward_slashes() {
        assert_eq!(
            super::folder_target("X:\\projects\\demo", true).unwrap(),
            "X:/projects/demo",
        );
    }

    /// На остальных системах путь не трогают: `open` и `xdg-open` берут его
    /// как есть, а замена сломала бы каталог с обратным слэшем в имени.
    #[test]
    fn elsewhere_the_folder_path_is_left_alone() {
        assert_eq!(
            super::folder_target("/home/user/projects/x", false).unwrap(),
            "/home/user/projects/x",
        );
    }

    /// Пустой путь — названный отказ: у `start` без пути открылось бы окно
    /// консоли в домашнем каталоге, и выглядело бы это сработавшей просьбой.
    #[test]
    fn an_empty_folder_path_is_a_named_failure() {
        assert!(super::folder_target("   ", true).is_err());
    }

    /// Каталог запуска — аргумент команды, а не `cd` внутри неё: у местной
    /// строки на Windows шелла нет вовсе, и склеивать команду было бы нечем.
    #[test]
    fn spawn_takes_a_working_directory() {
        let dir = std::env::temp_dir();
        let argv = if cfg!(target_os = "windows") {
            vec!["cmd".to_string(), "/c".to_string(), "cd".to_string()]
        } else {
            vec!["pwd".to_string()]
        };
        assert!(super::spawn_detached_argv(argv, Some(dir.to_string_lossy().into_owned()), false).is_ok());
    }

    /// Окно прячется только по просьбе: без `hidden` оно и есть цель.
    ///
    /// Текстовый: флаг создания у готового `Command` не прочитать.
    #[test]
    fn spawn_detached_hides_the_window_only_when_asked() {
        let src = include_str!("main.rs");
        let body = |name: &str| src.split_once(name).unwrap().1.split_once("\n}\n").unwrap().0;
        assert!(body("fn spawn_detached(").contains("hidden.unwrap_or(false)"));
        assert!(body("fn spawn_detached_argv(").contains("proc::hidden_command(file)"));
    }

    /// Каждая ветка, кончающаяся терминалом, заводит всплеск опроса.
    ///
    /// Текстовый, и иначе никак: забытая ветка не падает и не молчит — она
    /// работает ровно как раньше, то есть окно появляется, а список узнаёт о
    /// нём через минуту-восемь. Поймать это можно было бы только глазами и
    /// только на той ветке, которую забыли.
    #[test]
    fn every_branch_that_ends_in_a_terminal_starts_a_burst() {
        let src = include_str!("main.rs");
        for name in [
            "async fn restore_snapshot(",
            "async fn open_session(",
            "async fn open_project(",
            "async fn new_session(",
            "async fn vendor_new(",
            "fn spawn_detached(",
        ] {
            let body = src
                .split_once(name)
                .unwrap_or_else(|| panic!("{name} пропала — тест сторожит не то"))
                .1;
            let (body, _) = body.split_once("\n}\n").expect("команда не закрыта");
            assert!(
                body.contains("poller.opened()"),
                "{name} кончается терминалом и обязана завести всплеск опроса"
            );
        }
    }

    /// Ветки, которые нового окна не открывают, всплеска не заводят.
    #[test]
    fn branches_without_a_new_window_do_not_start_a_burst() {
        let src = include_str!("main.rs");
        let (_, body) = src.split_once("fn spawn_url(").expect("spawn_url пропала");
        let (body, _) = body.split_once("\n}\n").expect("команда не закрыта");
        assert!(
            !body.contains("poller.opened()"),
            "spawn_url открывает папку и ссылку claude:// — состава окон это не меняет"
        );
    }

    #[test]
    fn ssylka_na_sessiyu_sobiraetsya_marshrutom_prilozheniya() {
        // Форма обоих маршрутов снята с самого приложения: ветка `Resume`
        // читает `searchParams.get("session")` и проверяет id формой UUID, а
        // `Cowork` уходит путём `/cowork/<id>` в само окно. Проверено живьём
        // на маке — окно поднялось на нужной сессии.
        //
        // Здесь проверяется только то, что не зависит от машины: какой из двух
        // маршрутов чему соответствует. Выбор записи и чтение хранилища — в
        // `desktop_store`, там же и их тесты: на машине разработки приложения
        // нет вовсе, и `desktop_session_url` целиком отвечала бы тем, что
        // хранилища не нашлось.
        assert_eq!(
            super::desktop_store::session_url("8b84d15e-fce9-4847-b3d0-39b37a3c48c1", None),
            "claude://resume?session=8b84d15e-fce9-4847-b3d0-39b37a3c48c1".to_string(),
        );
    }

    #[test]
    fn ssylka_ne_sobiraetsya_iz_chego_popalo() {
        // Строка уходит наружу аргументом процесса, и на Windows её ещё и
        // разбирает `cmd`. Отказ — с сообщением: молчащий Enter человек
        // принял бы за поломку пикера.
        for bad in ["", "../../etc/passwd", "8b84d15e-fce9-4847-b3d0-39b37a3c48c1 x"] {
            assert!(super::desktop_session_url(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn ssylka_na_pr_prohodit_tolko_v_forme_github() {
        // Ссылка уходит аргументом `cmd /c start` на Windows, а `cmd` разбирает
        // `&`, `|`, `^` и кавычки сам. Пропускается ровно та форма, которую
        // показывает меню (`prNumber` в session-glyph.js), и ничего сверх.
        assert_eq!(
            super::pr_url_target("https://github.com/popstas/ccfzf/pull/20"),
            Ok("https://github.com/popstas/ccfzf/pull/20".to_string()),
        );
        for bad in [
            "",
            "http://github.com/o/r/pull/1",
            "https://evil.example/o/r/pull/1",
            "https://github.com/o/r/pull/1&calc",
            "https://github.com/o/r/pull/1\" x",
            "https://github.com/o/r/issues/1",
            "https://github.com/o/r/pull/",
        ] {
            assert!(super::pr_url_target(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn http_ssylka_prohodit_tolko_s_shemoj_http_i_nepustym_host() {
        for ok in [
            "http://example.com",
            "https://example.com/path?a=1&b=2|c^d%20e(f)",
            "HTTPS://EXAMPLE.COM/UPPER",
            "http://127.0.0.1:8080/test",
            "http://[::1]:8080/test",
            "https://example.com/документ",
        ] {
            assert_eq!(super::http_url_target(ok), Ok(ok.to_string()), "{ok}");
        }
        let too_long = format!("https://example.com/{}", "a".repeat(8192));
        for bad in [
            "",
            "https://example.com/with space",
            "https://example.com/with\nnewline",
            "https://example.com/with\u{0007}ctrl",
            "javascript:alert(1)",
            "file:///tmp/a",
            "claude://resume?session=x",
            "mailto:user@example.com",
            "ftp://example.com/file",
            r"\\host\share\file",
            "https://",
            "https:///path",
            "http://?a=1",
            "http://#hash",
            "привет://example.com",
            too_long.as_str(),
        ] {
            assert!(super::http_url_target(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn ssylku_otkryvaet_ta_programma_kotoruyu_znaet_sistema() {
        let argv = super::url_opener("claude://resume?session=x");
        if cfg!(target_os = "macos") {
            assert_eq!(argv, vec!["open", "claude://resume?session=x"]);
        } else if cfg!(target_os = "windows") {
            // Пустая кавычка перед ссылкой обязательна: без неё `start`
            // примет её за заголовок окна и не откроет ничего.
            assert_eq!(argv, vec!["cmd", "/c", "start", "", "claude://resume?session=x"]);
        } else {
            assert_eq!(argv, vec!["xdg-open", "claude://resume?session=x"]);
        }
    }

    #[test]
    fn otkaz_puskacha_dohodit_slovami_a_ne_teryaetsya() {
        // `open` завершается сразу, и отказ у него — код возврата, а не отказ
        // запуска. Не дождись его пикер, он ответил бы Ok на неудачу, страница
        // погасила бы окно, и человек остался бы без редактора и без слова о
        // причине. Ветка только для пускача: прямой запуск — это сам редактор,
        // и ждать его значило бы висеть до закрытия окна.
        assert!(super::editor_is_launcher(&[
            "open".to_string(),
            "-a".to_string(),
            "cursor".to_string(),
        ]));
        assert!(!super::editor_is_launcher(&[
            "/usr/local/bin/cursor".to_string(),
            "/x/plan.md".to_string(),
        ]));
        assert!(!super::editor_is_launcher(&[]));
        // Тот же вход, каким страница зовёт редактор на маке, — argv обязан
        // опознаваться пускачом, иначе ветка ожидания не включится вовсе.
        assert_eq!(
            super::editor_is_launcher(&super::editor_argv("cursor", "/x/plan.md").unwrap()),
            cfg!(target_os = "macos")
        );
    }

    #[test]
    fn pustoy_put_otkazyvaet_slovami() {
        // Пустой редактор — не отказ, а автовыбор (editor.rs). Пустой путь
        // открыл бы редактор ни на чём, а человек ждал конкретного файла.
        assert!(super::open_in_editor("cursor".into(), " ".into()).is_err());
    }
    use super::*;

    fn at(y: i32, m: u32, d: u32, hh: u32, mm: u32) -> NaiveDateTime {
        NaiveDate::from_ymd_opt(y, m, d)
            .unwrap()
            .and_hms_opt(hh, mm, 0)
            .unwrap()
    }

    /// Релизную сборку называет версия — штампа у неё нет вовсе.
    #[test]
    fn version_item_names_the_release_by_version_alone() {
        let today = NaiveDate::from_ymd_opt(2026, 8, 14).unwrap();
        assert_eq!(version_item_label("0.1.0", None, today), "v0.1.0");
    }

    /// Сегодняшняя сборка — без даты: повторять сегодняшнее число незачем.
    #[test]
    fn version_item_drops_todays_date() {
        let today = NaiveDate::from_ymd_opt(2026, 8, 14).unwrap();
        assert_eq!(
            version_item_label("0.1.0", Some(at(2026, 8, 14, 14, 32)), today),
            "v0.1.0 · 14:32"
        );
    }

    /// Вчерашняя — с датой: без неё «14:32» читалось бы как сегодняшнее время,
    /// то есть врало бы ровно в том случае, ради которого пункт и заведён.
    #[test]
    fn version_item_keeps_an_older_date() {
        let today = NaiveDate::from_ymd_opt(2026, 8, 14).unwrap();
        assert_eq!(
            version_item_label("0.1.0", Some(at(2026, 8, 13, 14, 32)), today),
            "v0.1.0 · 2026-08-13 14:32"
        );
    }

    /// Свой каталог во временной директории на каждый тест: `write_config`
    /// трогает реальную файловую систему, и тесты не должны видеть файлы друг
    /// друга при параллельном запуске.
    fn temp_config_path(tag: &str) -> std::path::PathBuf {
        static COUNTER: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let n = COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        std::env::temp_dir()
            .join(format!("ccfzf-picker-test-{}-{tag}-{n}", std::process::id()))
            .join("config.yaml")
    }

    /// Конфига нет вовсе — `write_config` создаёт и каталог, и файл, а не
    /// падает на отсутствующем `.config/ccfzf-picker`.
    #[test]
    fn write_config_creates_missing_directory_and_file() {
        let path = temp_config_path("missing-dir");
        assert!(!path.parent().unwrap().exists());
        write_config(&path, &serde_json::json!({"sshHost": "host"})).unwrap();
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(text.contains("host"), "{text}");
    }

    /// Нетронутое (в том числе `actions`, для которого редактора ещё нет)
    /// переживает запись через `write_config` — не только через голый
    /// `merge_patch`, который тестирует C3.
    #[test]
    fn write_config_keeps_untouched_keys() {
        let path = temp_config_path("untouched");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, "sshHost: old\nactions:\n  - id: finder\n    argv: ['open']\n").unwrap();
        write_config(&path, &serde_json::json!({"sshHost": "new"})).unwrap();
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(text.contains("new"), "{text}");
        assert!(!text.contains("old"), "{text}");
        assert!(text.contains("finder"), "чужой ключ пережил запись: {text}");
    }

    /// Бэкап кладётся один раз и не затирается вторым сохранением: иначе
    /// второе сохранение стёрло бы единственную копию исходного файла
    /// собственным, уже применённым, состоянием.
    #[test]
    fn write_config_backs_up_once() {
        let path = temp_config_path("backup-once");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, "sshHost: original\n").unwrap();

        write_config(&path, &serde_json::json!({"sshHost": "first"})).unwrap();
        let backup = path.with_extension("yaml.bak");
        let backup_text = std::fs::read_to_string(&backup).unwrap();
        assert!(backup_text.contains("original"), "{backup_text}");

        write_config(&path, &serde_json::json!({"sshHost": "second"})).unwrap();
        let backup_text = std::fs::read_to_string(&backup).unwrap();
        assert!(
            backup_text.contains("original"),
            "второе сохранение не должно тронуть бэкап: {backup_text}"
        );
    }

    /// Файл из одних пробелов — тоже «был пустым»: бэкап ему не полагается,
    /// как и файлу, которого нет вовсе.
    #[test]
    fn write_config_does_not_back_up_whitespace_only_file() {
        let path = temp_config_path("whitespace-only");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, "   \n\n").unwrap();
        write_config(&path, &serde_json::json!({"sshHost": "host"})).unwrap();
        assert!(!path.with_extension("yaml.bak").exists());
    }

    /// Старый блок `mqtt:` пикер не читает, но и не трогает: конфиг с ним
    /// читается как прежде, а сохранение настроек оставляет его ключ в ключ.
    #[test]
    fn an_old_mqtt_block_is_read_past_and_saved_as_it_was() {
        let path = temp_config_path("old-mqtt-block");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        let block = "mqtt:\n  enabled: false\n  host: mqtts://broker.example:8883\n  port: 8883\n  \
                     user: someone\n  password: secret\n  base: home/room/pc\n  ca: /etc/ca.pem\n";
        std::fs::write(&path, format!("sshHost: old\n{block}")).unwrap();
        let old: serde_yaml::Value = serde_yaml::from_str(block).unwrap();

        write_config(&path, &serde_json::json!({"sshHost": "new"})).unwrap();

        let saved: serde_yaml::Value = serde_yaml::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(saved["sshHost"], "new");
        assert_eq!(saved["mqtt"], old["mqtt"]);
    }

    /// `mqtt: null` в патче отклоняется, а не подменяет блок целиком — иначе
    /// `merge_patch` стёр бы `mqtt.password` молча.
    #[test]
    fn write_config_rejects_null_top_level_value() {
        let path = temp_config_path("null-patch");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, "mqtt:\n  host: broker\n  password: secret\n").unwrap();
        let err = write_config(&path, &serde_json::json!({"mqtt": null})).unwrap_err();
        assert!(err.contains("mqtt"), "{err}");
        // Файл не тронут отказавшимся патчем — пароль на месте.
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(text.contains("secret"), "{text}");
    }

    /// `null` во вложенном ключе отклоняется так же, как в верхнем.
    ///
    /// Проверка верхнего уровня пропускала `{"mqtt": {"password": null}}` —
    /// патч, который стирает ровно тот ключ, ради которого написано слияние по
    /// ключам. Сегодняшняя форма такого не собирает, но цена ошибки — пароль.
    #[test]
    fn write_config_rejects_null_at_any_depth() {
        let path = temp_config_path("null-nested");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, "mqtt:\n  host: broker\n  password: secret\n").unwrap();
        let err = write_config(&path, &serde_json::json!({"mqtt": {"password": null}})).unwrap_err();
        assert!(err.contains("password"), "{err}");
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(text.contains("secret"), "пароль пережил отказ: {text}");
    }

    /// `Reset to built-in` вкладки Task window шлёт `ask.presets: null`: список
    /// пресетов форма ведёт целиком, и `null` значит «встроенный». Соседи по
    /// `ask` при этом переживают.
    #[test]
    fn write_config_resets_ask_presets() {
        let path = temp_config_path("reset-presets");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        let text = "ask:\n  strongModel: fable\n  modifiers:\n    - name: answer\n      answer: true\n  \
                    presets:\n    - name: quick\n      toggles: [answer]\n";
        std::fs::write(&path, text).unwrap();
        let old: serde_yaml::Value = serde_yaml::from_str(text).unwrap();

        write_config(&path, &serde_json::json!({"ask": {"presets": null}})).unwrap();

        let saved: serde_yaml::Value = serde_yaml::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert!(saved["ask"]["presets"].is_null(), "{saved:?}");
        assert_eq!(saved["ask"]["strongModel"], "fable");
        assert_eq!(saved["ask"]["modifiers"], old["ask"]["modifiers"]);
    }

    /// Кроме `ask.presets`, обнулять нечего: ни сам `ask`, ни соседний ключ, ни
    /// одноимённый ключ в другом месте — и вместе с разрешённым тоже.
    #[test]
    fn write_config_rejects_other_nulls_around_ask_presets() {
        let path = temp_config_path("reset-presets-only");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        let text = "ask:\n  strongModel: fable\nmqtt:\n  password: secret\n";
        std::fs::write(&path, text).unwrap();
        for patch in [
            serde_json::json!({"ask": null}),
            serde_json::json!({"ask": {"modifiers": null}}),
            serde_json::json!({"presets": null}),
            serde_json::json!({"mqtt": {"ask": {"presets": null}}}),
            serde_json::json!({"ask.presets": null}),
            serde_json::json!({"ask": {"presets": null}, "mqtt": null}),
        ] {
            assert!(write_config(&path, &patch).is_err(), "{patch}");
            assert_eq!(std::fs::read_to_string(&path).unwrap(), text, "{patch}");
        }
    }

    /// Конфиг и его бэкап читает только владелец: в файле лежит
    /// `mqtt.password`, а заводит файл теперь окно настроек, а не человек.
    #[cfg(unix)]
    #[test]
    fn write_config_keeps_files_private() {
        use std::os::unix::fs::PermissionsExt;
        let path = temp_config_path("permissions");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        // Права нарочно шире нужных: сохранение обязано их сузить, а не
        // унаследовать.
        std::fs::write(&path, "mqtt:\n  password: secret\n").unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();

        write_config(&path, &serde_json::json!({"sshHost": "host"})).unwrap();
        let mode = |p: &std::path::Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&path), 0o600, "config.yaml");
        assert_eq!(mode(&path.with_extension("yaml.bak")), 0o600, "config.yaml.bak");
    }

    /// Клик по иконке в трее гасит пикер, а не мигает им.
    ///
    /// Порядок событий на этом клике: сначала окно теряет фокус и гаснет по
    /// blur, потом до обработчика доходит отпускание кнопки. Третья строка
    /// таблицы — про этот случай: окно уже скрыто, но скрыто **только что**,
    /// и показывать его заново нельзя. Проверка здесь потому, что руками это
    /// ловится только глазами и только на живом трее.
    #[test]
    fn tray_click_hides_instead_of_reopening() {
        assert!(picker_toggle(false, false), "скрытое окно открывается");
        assert!(!picker_toggle(true, false), "видимое окно гасится");
        assert!(!picker_toggle(false, true), "только что погасшее не всплывает");
        // Видимое окно, погасшее «только что», — состояние противоречивое
        // (гашение отмечается уже после hide), но решение то же: не показывать.
        assert!(!picker_toggle(true, true));
    }

    #[test]
    fn list_persistent_is_on_only_when_true() {
        assert!(!list_persistent(&serde_json::json!({})));
        assert!(!list_persistent(&serde_json::json!({"listPersistent": "true"})));
        assert!(!list_persistent(&serde_json::json!({"listPersistent": false})));
        assert!(list_persistent(&serde_json::json!({"listPersistent": true})));
    }

    #[test]
    fn a_persistent_window_has_no_shadow() {
        let none = serde_json::json!({});
        let list = serde_json::json!({"listPersistent": true});
        let answers = serde_json::json!({"answersPersistent": true});
        for win in Win::ALL {
            assert!(window_shadow(&none, win), "без галок тень на месте: {}", win.label());
            assert_eq!(window_shadow(&list, win), !matches!(win, Win::Picker), "{}", win.label());
            assert_eq!(window_shadow(&answers, win), !matches!(win, Win::Answers), "{}", win.label());
        }
    }

    #[test]
    fn a_visible_list_and_answer_keep_their_place() {
        for win in Win::ALL {
            let ours = matches!(win, Win::Picker | Win::Answers);
            assert_eq!(keeps_place(win, true, true), ours, "{}", win.label());
            assert!(!keeps_place(win, false, true), "скрытое ставится заново");
            assert!(!keeps_place(win, true, false), "монитор не назвался");
        }
    }

    /// Повтор той же раскладки видимое окно не переставляет, смена (`^F`) — да.
    #[test]
    fn a_kept_window_moves_only_on_a_new_layout() {
        let mut req = SizeRequest::default();
        assert_eq!(req.asked(Win::Picker, false, true, true), None);
        assert_eq!(req.asked(Win::Picker, true, true, true), Some(true));
        assert_eq!(req.asked(Win::Picker, true, true, true), None);
        assert_eq!(req.asked(Win::Answers, false, true, true), None);
    }

    /// `hideOnBlur` читается одной функцией — той же на старте и в
    /// `apply_config`.
    ///
    /// Раньше значение читалось только в `setup`, и переключатель в окне
    /// настроек молчал до перезапуска. Теперь его читают дважды, и разойтись
    /// эти чтения не должны: умолчание «гасить», а не «оставить окно висеть».
    #[test]
    fn hide_on_blur_defaults_to_hiding() {
        assert!(hide_on_blur(&serde_json::json!({})));
        assert!(hide_on_blur(&serde_json::Value::Null));
        assert!(hide_on_blur(&serde_json::json!({"hideOnBlur": "нет"})));
        assert!(hide_on_blur(&serde_json::json!({"hideOnBlur": true})));
        assert!(!hide_on_blur(&serde_json::json!({"hideOnBlur": false})));
    }

    /// Страницы зовут `set_pin` и `set_picker_size` сразу на загрузке, а WebView2
    /// крутит очередь сообщений, пока создаётся соседнее окно. Создай окна Tauri
    /// сам, до `setup`, — и просьба первой страницы пришла бы раньше `manage` и
    /// молча пропала: pin `always` не действовал, список открывался узким.
    #[test]
    fn windows_are_created_after_their_state() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        for w in conf["app"]["windows"].as_array().unwrap() {
            assert_eq!(w["create"], false, "{} создаёт сам Tauri, до setup", w["label"]);
        }
        let src = include_str!("main.rs");
        let setup = src.split_once(".setup(move |app| {").unwrap().1;
        let built = setup.find("build_window(").expect("окна никто не создаёт");
        assert!(src.contains("WebviewWindowBuilder::from_config("), "окна строятся из конфига");
        for state in ["poller::Poller::start(", "HideOnBlur(", "Pin(", "PickerFocus::", "WindowScale(", "ScrimFlags(",
            "ActiveDisplay(", "project_hotkeys::Registered::", "PickerSize::", "icons::Cache::", "icons::WindowCache::"] {
            let at = setup.find(&format!("app.manage({state}")).unwrap_or_else(|| panic!("{state} не найден"));
            assert!(at < built, "{state} появляется после окон");
        }
    }

    /// Тихий показ Answer держится на `focus: false` окна: с ним `show()` у tao не
    /// активирует, и без флага Answer забрал бы набор из чужого окна.
    #[test]
    fn answers_window_is_created_without_focus() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let windows = conf["app"]["windows"].as_array().unwrap();
        let answers = windows.iter().find(|w| w["label"] == "answers").unwrap();
        assert_eq!(answers["focus"], false);
    }

    /// Запиненные окна не topmost, и тихо открытый Answer без подъёма встал бы
    /// под окно, в котором печатают. Сторож текстовый: z-порядок без окна не проверить.
    #[test]
    fn quiet_show_raises_a_pinned_window() {
        let src = include_str!("main.rs").split_once("#[cfg(test)]\nmod tests {").unwrap().0;
        let show = src.split_once("fn show_window(").unwrap().1.split_once("\n}").unwrap().0;
        let quiet = show.split_once("input_focus::active(&window);\n    } else {").expect("нет ветки тихого показа").1;
        let up = quiet.find("set_always_on_top(true)").expect("окно не поднимается");
        let back = quiet.find("set_always_on_top(on_top(pin_now(app)))").expect("pin не возвращён");
        assert!(up < back);
    }

    /// Свёрнутое окно (Win+D, менеджер окон) остаётся видимым, а `set_focus` в
    /// tao свёрнутое не поднимает: каждая дорога подъёма сперва разворачивает.
    #[test]
    fn every_raise_unminimizes_first() {
        let src = include_str!("main.rs").split_once("#[cfg(test)]\nmod tests {").unwrap().0;
        for head in ["fn toggle_window(", "fn show_window(", "fn open_answers("] {
            let body = src.split_once(head).unwrap().1.split_once("\n}").unwrap().0;
            let up = body.find("window.unminimize()").unwrap_or_else(|| panic!("{head}: нет unminimize"));
            assert!(body[up..].contains("window.set_focus()"), "{head}");
        }
    }

    /// Скрытое окно отдаёт память (`webview_memory`), видимое на Low не остаётся:
    /// Normal — до `show()`, Low — после `hide()`, и других дорог у окон пикера нет.
    #[test]
    fn hidden_windows_give_memory_back() {
        let src = include_str!("main.rs").split_once("#[cfg(test)]\nmod tests {").unwrap().0;
        let body = |head: &str| src.split_once(head).unwrap().1.split_once("\n}").unwrap().0;
        let show = body("fn show_window(");
        assert!(show.find("set_low(&window, false)").unwrap() < show.find("window.show()").unwrap());
        let hide = body("fn hide_window(");
        assert!(hide.find("window.hide()").unwrap() < hide.find("set_low(&window, true)").unwrap());
        assert_eq!(src.matches("window.hide();").count(), 1, "гашение мимо hide_window");
        // Второй `show()` — окна настроек, оно не из `Win`.
        assert_eq!(src.matches("window.show();").count(), 2, "показ мимо show_window");
        assert!(body("fn build_window(").contains("webview_memory::low_after_load("), "скрытое с запуска окно");
        assert!(body(".setup(move |app| {").contains("build_window("), "окна запуска идут общей дорогой");
    }

    /// `state_now` с `nudge` дал бы круг: публикация с `force` → `full` → снова команда.
    #[test]
    fn state_now_does_not_nudge() {
        let src = include_str!("main.rs").split_once("#[cfg(test)]\nmod tests {").unwrap().0;
        let body = src.split_once("fn state_now(").expect("нет команды").1.split_once("\n}").unwrap().0;
        assert!(body.contains("snapshot_json()") && !body.contains("nudge"));
        assert!(src.contains("#[tauri::command(async)]\nfn state_now("), "тело не должно занимать главный поток");
        let handlers = src.split_once("generate_handler![").unwrap().1.split_once(']').unwrap().0;
        assert!(handlers.contains("state_now"));
    }

    /// Клик по имени сессии в Answer: список показывается раньше, чем ему
    /// называют сессию (`picker-shown` чистит поиск и выбор), и Answer не гасится.
    #[test]
    fn open_list_selects_after_show_and_keeps_answers() {
        let src = include_str!("main.rs").split_once("#[cfg(test)]\nmod tests {").unwrap().0;
        let body = src.split_once("fn open_list(").unwrap().1.split_once("\n}").unwrap().0;
        assert!(body.find("show_window(").unwrap() < body.find("\"picker-select\"").unwrap());
        assert!(!body.contains("hide_window") && !body.contains("dismiss_window"));
    }

    /// Позиция pin приходит со страницы строкой; незнакомое слово — отказ,
    /// а не молчаливое `off`: опечатка в вызове выглядела бы сломанной
    /// кнопкой, а не ошибкой.
    #[test]
    fn view_frame_has_its_own_half() {
        let scale = picker_scale(&serde_json::json!({}));
        assert_eq!(scale.view, (70.0, 85.0));
        let named = picker_scale(&serde_json::json!({ "pickerSize": { "view": { "width": 50 } } }));
        assert_eq!(named.view, (50.0, 85.0));
        let (next, halves) = resize_step(scale, Win::View, false, (1344.0, 918.0), (1920.0, 1080.0), (1, 0));
        assert!(next.view.0 > 70.0, "{:?}", next.view);
        assert_eq!(next.view.1, 85.0);
        assert_eq!((next.wide, next.answers, next.narrow), (scale.wide, scale.answers, scale.narrow));
        assert_eq!(halves.as_object().unwrap().keys().collect::<Vec<_>>(), ["view"], "{halves}");
        assert_eq!(wanted_size(true, false, scale.as_view(), Some((1920.0, 1080.0))), (1344.0, 918.0));
        // Пол ширины — узкое окно, как у ответов.
        let narrow = wanted_size(true, false, named.as_view(), Some((1280.0, 1024.0)));
        assert_eq!(narrow.0, NARROW_SIZE.0);
    }

    /// Спека: Esc в View гасит только его, а фокус возвращается в Answer —
    /// даже если открыт и список.
    #[test]
    fn closing_view_hands_focus_back_to_answers() {
        assert_eq!(focus_heirs(Win::View)[0], Win::Answers);
        assert_eq!(focus_heirs(Win::Ask), Win::ALL);
    }

    /// Окно переписки: последним (порядок — индексы массивов), списка не
    /// показывает, строится по требованию, закрытым отдаёт фокус списку.
    #[test]
    fn chat_is_an_on_demand_window_without_the_list() {
        assert_eq!(Win::from_label("chat"), Some(Win::Chat));
        assert_eq!(Win::ALL.last(), Some(&Win::Chat));
        assert!(Win::Chat.on_demand() && Win::View.on_demand());
        assert!(![Win::Picker, Win::Ask, Win::Answers].into_iter().any(Win::on_demand));
        assert!(!poll_visible([false, false, false, false, true]));
        assert_eq!(focus_heirs(Win::Chat)[0], Win::Picker);
    }

    #[test]
    fn chat_frame_has_its_own_half() {
        let scale = picker_scale(&serde_json::json!({ "pickerSize": { "chat": { "width": 50 } } }));
        assert_eq!((scale.chat, scale.view), ((50.0, 85.0), (70.0, 85.0)));
        let (next, halves) = resize_step(scale, Win::Chat, false, (960.0, 918.0), (1920.0, 1080.0), (1, 0));
        assert!(next.chat.0 > 50.0, "{:?}", next.chat);
        assert_eq!((next.view, next.wide, next.answers), (scale.view, scale.wide, scale.answers));
        assert_eq!(halves.as_object().unwrap().keys().collect::<Vec<_>>(), ["chat"], "{halves}");
    }

    /// Четыре окна — четыре метки: одна таблица на Rust, конфиг и права.
    #[test]
    fn win_labels_round_trip() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let caps: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
        for w in Win::ALL {
            assert_eq!(Win::from_label(w.label()), Some(w));
            let cfg = conf["app"]["windows"]
                .as_array()
                .unwrap()
                .iter()
                .find(|c| c["label"] == w.label())
                .unwrap_or_else(|| panic!("{} нет в tauri.conf.json", w.label()));
            assert_eq!(cfg["visible"], false, "{}", w.label());
            assert_eq!(cfg["decorations"], false, "{}", w.label());
            assert!(
                caps["windows"].as_array().unwrap().iter().any(|l| l == w.label()),
                "{} нет в capabilities",
                w.label()
            );
        }
        assert_eq!(Win::from_label("settings"), None);
    }

    /// Пикер виден поллеру и подложке, пока видно хоть одно окно.
    #[test]
    fn poller_sees_the_picker_while_any_window_is_up() {
        assert!(!poll_visible([false, false, false, false, false]));
        assert!(poll_visible([false, false, true, false, false]));
        assert!(poll_visible([true, false, false, false, false]));
        // Окно View списка не показывает: открытое из терминала одно, оно не
        // должно гонять ssh.
        assert!(!poll_visible([false, false, false, true, false]));
    }

    /// Окно шлёт только свои ключи: остальные из файла остаются как были.
    #[test]
    fn merge_ui_replaces_only_the_sent_keys() {
        use serde_json::json;
        assert_eq!(merge_ui(json!({"ask": 1, "sort": "a"}), json!({"sort": "b"})), json!({"ask": 1, "sort": "b"}));
        assert_eq!(merge_ui(serde_json::Value::Null, json!({"sort": "b"})), json!({"sort": "b"}));
    }

    #[test]
    fn pin_mode_parses_three_words() {
        assert_eq!(PinMode::parse("off"), Ok(PinMode::Off));
        assert_eq!(PinMode::parse("once"), Ok(PinMode::Once));
        assert_eq!(PinMode::parse("always"), Ok(PinMode::Always));
        assert!(PinMode::parse("x").is_err());
        assert!(PinMode::parse("").is_err());
    }

    /// `once` живёт до гашения окна, каким бы путём оно ни шло: Esc, хоткей
    /// вызова, Enter, клик по подложке — все сходятся в `hide_window`.
    #[test]
    fn pin_once_resets_on_hide() {
        // «До закрытия» держится, пока видно хоть одно окно.
        assert_eq!(pin_after_hide(PinMode::Once, true), PinMode::Once);
        assert_eq!(pin_after_hide(PinMode::Once, false), PinMode::Off);
        assert_eq!(pin_after_hide(PinMode::Always, true), PinMode::Always);
        assert_eq!(pin_after_hide(PinMode::Always, false), PinMode::Always);
        assert_eq!(pin_after_hide(PinMode::Off, false), PinMode::Off);
    }

    /// `once`, пришедший на скрытое окно, — это нажатие `^G`, обогнанное
    /// гашением: окно уже закрыто, и «до закрытия» кончилось. Без отсечки
    /// следующий показ открылся бы без подложки и не гас бы по blur, хотя
    /// страница после `picker-hidden` рисует `off`.
    #[test]
    fn pin_once_on_hidden_window_is_off() {
        assert_eq!(pin_on_set(PinMode::Once, false), PinMode::Off);
        assert_eq!(pin_on_set(PinMode::Once, true), PinMode::Once);
        // `always` со страницы приходит и на скрытое окно — на загрузке.
        assert_eq!(pin_on_set(PinMode::Always, false), PinMode::Always);
        assert_eq!(pin_on_set(PinMode::Off, true), PinMode::Off);
    }

    /// Включённый pin убирает подложку в любой раскладке, выключенный —
    /// оставляет решение флагам конфига.
    #[test]
    fn pin_hides_the_scrim() {
        assert!(!scrim_shown(true, true));
        assert!(scrim_shown(true, false));
        assert!(!scrim_shown(false, true));
        assert!(!scrim_shown(false, false));
    }

    /// Запиненное окно не поверх всех (решение Стаса 12.12): рядом с ним
    /// работают, и закрывать собой чужое окно оно не должно.
    #[test]
    fn pinned_window_is_not_on_top() {
        assert!(on_top(PinMode::Off));
        assert!(!on_top(PinMode::Once));
        assert!(!on_top(PinMode::Always));
        // Сброс once при гашении возвращает окну «поверх всех».
        assert!(on_top(pin_after_hide(PinMode::Once, false)));
    }

    /// Хоткей окна: скрыто — открыть, видно без фокуса — поднять, в фокусе —
    /// закрыть. Pin тут ни при чём: окон три, и без фокуса окно бывает и без него.
    #[test]
    fn hotkey_closes_only_a_focused_window() {
        use Toggle::*;
        assert_eq!(toggle_action(false, false, false), Show);
        assert_eq!(toggle_action(false, true, false), Hide);
        assert_eq!(toggle_action(true, false, false), Raise);
        assert_eq!(toggle_action(true, false, true), Hide);
    }

    /// Клик по иконке трея уводит фокус раньше, чем доходит до обработчика:
    /// фокус, потерянный в пределах `DEBOUNCE`, считается ещё своим — иначе
    /// клик по трею поднимал бы запиненное окно вместо гашения.
    #[test]
    fn focus_lost_just_now_still_counts() {
        let now = Instant::now();
        assert!(seen_focused(true, None, now));
        assert!(!seen_focused(false, None, now));
        assert!(seen_focused(false, Some(now - Duration::from_millis(100)), now));
        assert!(!seen_focused(false, Some(now - DEBOUNCE - Duration::from_millis(1)), now));
    }

    /// Pin перекрывает `hideOnBlur`: окно не гаснет по потере фокуса, пока
    /// pin включён, в любой из двух позиций.
    #[test]
    fn pin_stops_hiding_on_blur() {
        assert!(blur_hides(true, PinMode::Off, false));
        assert!(!blur_hides(true, PinMode::Off, true), "переход между своими окнами не гасит");
        assert!(!blur_hides(true, PinMode::Once, false));
        assert!(!blur_hides(true, PinMode::Always, false));
        assert!(!blur_hides(false, PinMode::Off, false));
    }

    /// Хоткеи из конфига разбираются той же строкой, какой их пишет человек.
    ///
    /// Проверка нужна потому, что в бою неразобранный хоткей только пишет в
    /// stderr и молча пропускается: приложение при этом работает, а клавиша
    /// не отзывается — заметить это можно лишь пальцами.
    #[test]
    fn config_hotkeys_parse() {
        for s in ["Cmd+Shift+C", "Cmd+Shift+1", "Cmd+Shift+2"] {
            assert!(s.parse::<Shortcut>().is_ok(), "не разобрался хоткей {s}");
        }
        assert_eq!("Cmd+Shift+C".parse::<Shortcut>().unwrap(), default_picker_shortcut());
        assert!("не хоткей".parse::<Shortcut>().is_err());
    }

    /// Запись умолчания для меню — та же клавиша, что и само умолчание.
    ///
    /// Два значения живут рядом и меняются порознь: поправив одно, легко забыть
    /// второе, и тогда меню обещает клавишу, которой никто не слушает.
    #[test]
    fn default_accelerator_matches_default_shortcut() {
        assert_eq!(
            DEFAULT_HOTKEY_ACCELERATOR.parse::<Shortcut>().unwrap(),
            default_picker_shortcut()
        );
    }

    /// То же про второй хоткей, и сторож нужен ему сильнее: у него умолчаний
    /// два, по одному на систему, и собирается на каждой из них только своё —
    /// разъехавшуюся пару увидит лишь та машина, где её и завели.
    #[test]
    fn default_projects_accelerator_matches_default_shortcut() {
        assert_eq!(
            DEFAULT_PROJECTS_ACCELERATOR.parse::<Shortcut>().unwrap(),
            default_projects_shortcut()
        );
    }

    /// Два умолчания не совпадают: второй хоткей открывает другой режим, и
    /// одна комбинация на оба означала бы, что один из них не работает вовсе.
    #[test]
    fn two_global_hotkeys_do_not_collide() {
        assert_ne!(default_projects_shortcut(), default_picker_shortcut());
    }

    /// Клавиши у плитки нет — это не отказ: на Windows так по умолчанию, и
    /// «hotkey is taken» отправил бы человека искать того, кто её занял.
    /// Правой колонки тоже нет: пустая комбинация на Windows дала бы хвост из
    /// табуляции.
    #[test]
    fn an_unbound_tile_key_is_not_a_taken_one() {
        assert_eq!(tile_item_label(None), "Tile windows");
        assert_eq!(tile_item_label(Some(true)), "Tile windows");
        assert_ne!(tile_item_label(Some(false)), "Tile windows");
        assert_eq!(menu_item_parts("Tile windows", ""), ("Tile windows".to_string(), None));
    }

    /// Выбор со страницы чистится: пустая строка — «ничего не выбрано».
    #[test]
    fn a_blank_selection_is_no_selection() {
        assert_eq!(selection_id(Some(" abc ".to_string())), Some("abc".to_string()));
        assert_eq!(selection_id(Some("  ".to_string())), None);
        assert_eq!(selection_id(None), None);
    }

    /// Клавиши раскладки не совпадают с клавишами окна: совпадение стоило бы
    /// молчащей клавиши — вторую регистрацию на ту же комбинацию плагин
    /// отвергает, а какая из двух функций досталась человеку, из отказа не
    /// видно. Встроенных у плитки и группы по одной на систему.
    #[test]
    fn layout_hotkeys_do_not_collide_with_the_window_ones() {
        let defaults = [layout_hotkeys::default_tile(), layout_hotkeys::default_group()];
        for (sc, _) in defaults.into_iter().flatten() {
            assert_ne!(sc, default_picker_shortcut());
            assert_ne!(sc, default_projects_shortcut());
            assert_ne!(sc, default_history_shortcut());
        }
    }

    /// То же про хоткей истории: умолчаний два, по одному на систему, и
    /// разъехавшуюся пару увидит лишь та машина, где её и завели.
    #[test]
    fn default_history_accelerator_matches_default_shortcut() {
        assert_eq!(
            DEFAULT_HISTORY_ACCELERATOR.parse::<Shortcut>().unwrap(),
            default_history_shortcut()
        );
    }

    /// Четыре умолчания попарно различны — по той же причине, что и три:
    /// вторую регистрацию на ту же комбинацию плагин отвергает молча для
    /// человека, и какая из функций ему досталась, из отказа не видно.
    #[test]
    fn four_global_hotkeys_do_not_collide() {
        let history = default_history_shortcut();
        assert_ne!(history, default_picker_shortcut());
        assert_ne!(history, default_projects_shortcut());
    }

    /// Хоткей истории читается из своего ключа и откатывается по тем же
    /// развилкам, что и соседи; пустая строка — «взять встроенное».
    #[test]
    fn history_hotkey_shows_what_is_listened_to() {
        let own = serde_json::json!({ "historyHotkey": "Cmd+Shift+T" });
        let (sc, accel) = history_hotkey(&own).expect("своя клавиша");
        assert_eq!(sc, "Cmd+Shift+T".parse::<Shortcut>().unwrap());
        assert_eq!(accel, "Cmd+Shift+T");

        for config in [
            serde_json::json!({ "historyHotkey": "не хоткей" }),
            serde_json::json!({}),
            serde_json::Value::Null,
            serde_json::json!({ "historyHotkey": "" }),
            serde_json::json!({ "historyHotkey": "   " }),
            // Ключи соседей хоткею истории не указ.
            serde_json::json!({ "hotkey": "Cmd+Shift+T" }),
            serde_json::json!({ "projectsHotkey": "Cmd+Shift+T" }),
            serde_json::json!({ "tileHotkey": "Cmd+Shift+T" }),
        ] {
            let (sc, accel) = history_hotkey(&config).expect("встроенная");
            assert_eq!(sc, default_history_shortcut(), "конфиг {config}");
            assert_eq!(accel, DEFAULT_HISTORY_ACCELERATOR, "конфиг {config}");
        }
    }

    /// Хоткей режима ответов — только на Windows (режим живёт на менеджере
    /// своей машины, а он есть только там). Умолчание `Alt+Super+F10` живёт
    /// здесь, в `config-shape.js` пустая строка; `none` — выключить.
    #[test]
    fn answers_hotkey_shows_what_is_listened_to() {
        let (sc, accel) = answers_hotkey_on(&serde_json::json!({}), true).expect("на Windows хоткей есть");
        assert_eq!(accel, "Alt+Super+F10");
        assert_eq!(sc, "Alt+Super+F10".parse::<Shortcut>().unwrap());
        assert_eq!(DEFAULT_ANSWERS_ACCELERATOR.parse::<Shortcut>().unwrap(), default_answers_shortcut());

        let (sc, accel) = answers_hotkey_on(&serde_json::json!({ "answersHotkey": "Ctrl+Alt+F9" }), true).unwrap();
        assert_eq!(sc, "Ctrl+Alt+F9".parse::<Shortcut>().unwrap());
        assert_eq!(accel, "Ctrl+Alt+F9");

        for config in [
            serde_json::json!({ "answersHotkey": "не хоткей" }),
            serde_json::json!({ "answersHotkey": "" }),
            serde_json::json!({ "answersHotkey": 42 }),
            serde_json::Value::Null,
            serde_json::json!({ "historyHotkey": "Ctrl+Alt+F9" }),
        ] {
            let (sc, accel) = answers_hotkey_on(&config, true).unwrap();
            assert_eq!(sc, default_answers_shortcut(), "конфиг {config}");
            assert_eq!(accel, DEFAULT_ANSWERS_ACCELERATOR, "конфиг {config}");
        }

        assert_eq!(answers_hotkey_on(&serde_json::json!({ "answersHotkey": "none" }), true), None);
        // Не Windows — хоткея нет, что бы ни стояло в конфиге.
        assert_eq!(answers_hotkey_on(&serde_json::json!({}), false), None);
        assert_eq!(answers_hotkey_on(&serde_json::json!({ "answersHotkey": "Ctrl+Alt+F9" }), false), None);
        assert_eq!(answers_hotkey(&serde_json::json!({})).is_some(), cfg!(windows));
    }

    /// Умолчание ответов не совпадает ни с одним соседним: плагин отверг бы
    /// вторую регистрацию, и не встала бы одна из клавиш.
    #[test]
    fn answers_hotkey_does_not_collide() {
        let answers = default_answers_shortcut();
        assert_ne!(answers, default_picker_shortcut());
        assert_ne!(answers, default_projects_shortcut());
        assert_ne!(answers, default_history_shortcut());
        for (sc, _) in [layout_hotkeys::default_tile(), layout_hotkeys::default_group()].into_iter().flatten() {
            assert_ne!(sc, answers);
        }
    }

    /// Нажатие открывает режим ответов: страница получает `answers` событием
    /// `picker-mode` — через общее переключение, как у истории.
    #[test]
    fn answers_hotkey_toggles_into_answers() {
        let src = include_str!("main.rs");
        let body = src
            .split_once("fn toggle_answers(app: &tauri::AppHandle) {")
            .expect("toggle_answers пропал — тест сторожит не то")
            .1;
        let (body, _) = body.split_once("\n}").expect("тело toggle_answers не закрыто");
        assert!(body.contains("toggle_window(app, Win::Answers, Some(ANSWERS_MODE))"));
        assert_eq!(ANSWERS_MODE, "answers");
    }

    /// Хоткей истории переключает окно, как и проектный, — и открывает
    /// именно историю: режим берётся из `MODE_MENU` по id пункта, а не
    /// индексом, и опечатка в id оставила бы клавишу без режима.
    #[test]
    fn history_hotkey_toggles_into_history() {
        let src = include_str!("main.rs");
        let body = src
            .split_once("fn toggle_history(app: &tauri::AppHandle) {")
            .expect("toggle_history пропал — тест сторожит не то")
            .1;
        let (body, _) = body.split_once("\n}").expect("тело toggle_history не закрыто");
        assert!(
            body.contains("toggle_window"),
            "хоткей истории обязан идти через общее переключение"
        );
        assert_eq!(mode_for_menu_id(HISTORY_MENU_ID), Some("history"));
        assert_eq!(mode_menu_label(HISTORY_MENU_ID), "History");
    }

    /// Подпись об отказе у истории своя: «hotkey is taken» без имени не
    /// сказало бы, какая из четырёх клавиш не встала.
    #[test]
    fn history_label_tells_when_the_hotkey_is_taken() {
        assert_eq!(history_item_label(Some(true)), "History");
        assert_ne!(history_item_label(Some(false)), history_item_label(Some(true)));
        assert_ne!(history_item_label(Some(false)), projects_item_label(Some(false)));
        assert_ne!(history_item_label(Some(false)), show_item_label(Some(false)));
    }

    /// Всё, что записывает контрол хоткея в окне настроек, разбирается здесь.
    ///
    /// Вторая половина сторожа над `test/fixtures/hotkey-codes.json`; первая —
    /// «каждый код фикстуры годится в комбинацию» в `test/action-hotkey.test.js`.
    /// Приём тот же, что у `terminal-name` и `place-order`, и по той же
    /// причине: расхождение поведением не поймать вовсе — окно настроек
    /// ответит «saved», строка ляжет в `config.yaml`, а `tile_hotkey` и
    /// соседи молча откатятся на встроенное умолчание. То есть записанная
    /// человеком клавиша просто не сработает, и объяснить это будет нечем.
    ///
    /// Имя клавиши идёт без приставки `Key`/`Digit` — ровно так его пишет
    /// `comboFromEvent`, и ровно так написаны сами `DEFAULT_*_ACCELERATOR`.
    #[test]
    fn hotkey_codes_all_parse() {
        const FIXTURE: &str = include_str!("../../test/fixtures/hotkey-codes.json");
        let doc: serde_json::Value = serde_json::from_str(FIXTURE).unwrap();
        let codes = doc["codes"].as_array().expect("в фикстуре нет codes");
        assert!(codes.len() > 50, "фикстура подозрительно короткая");
        for code in codes {
            let code = code.as_str().unwrap();
            let key = code
                .strip_prefix("Key")
                .or_else(|| code.strip_prefix("Digit"))
                .unwrap_or(code);
            let combo = format!("Control+Alt+Super+Shift+{key}");
            assert!(
                combo.parse::<Shortcut>().is_ok(),
                "код {code} записался бы строкой {combo}, которую разбор не понимает",
            );
        }
    }

    /// Про занятый второй хоткей меню тоже говорит подписью, и подпись эта
    /// своя: «Hotkey is taken» под обоими пунктами не сказало бы, какой из
    /// двух не встал.
    #[test]
    fn tray_label_tells_which_hotkey_is_taken() {
        assert_eq!(projects_item_label(Some(true)), "Projects");
        assert_ne!(projects_item_label(Some(false)), projects_item_label(Some(true)));
        assert_ne!(projects_item_label(Some(false)), show_item_label(Some(false)));
    }

    /// Нажатие на каждый пункт-режим доходит до режима.
    ///
    /// Сторож про таблицу, а не про поведение: пункт меню, чей id никуда не
    /// разбирается, — самый тихий отказ из возможных. Нажатие проходит, ветки
    /// себе не находит, и ни ошибки, ни следа не остаётся.
    #[test]
    fn every_mode_menu_item_resolves_to_a_mode() {
        for (id, mode, label) in MODE_MENU {
            assert_eq!(mode_for_menu_id(id), Some(mode), "пункт {id} без режима");
            assert!(!label.is_empty(), "пункт {id} без подписи");
        }
        assert_eq!(mode_for_menu_id("quit"), None);
        assert_eq!(mode_for_menu_id("show"), None);
    }

    /// Слова `Show` в подписях нет: одинаковое у всех пяти пунктов, оно не
    /// различало бы ничего. Проверяются и пункт «Sessions», и все режимы —
    /// правка одной подписи не должна тихо разъехаться с остальными.
    #[test]
    fn tray_labels_name_the_mode_without_show() {
        assert_eq!(show_item_label(Some(true)), "Sessions");
        for (_, _, label) in MODE_MENU {
            assert!(!label.contains("Show"), "подпись {label} со словом Show");
        }
    }

    /// Клавиша Win зовётся `Win`, как она и подписана на клавиатуре.
    ///
    /// muda пишет её словом `Windows` — хардкод в его `Display`, — и
    /// `Windows+Shift+C` длиннее самого пункта меню. Проверяются все имена
    /// модификатора, которые понимает разбор хоткея: человек мог написать в
    /// `config.yaml` любое из них, и колонка обязана называть клавишу одинаково
    /// независимо от того, какое он выбрал.
    #[test]
    fn the_super_key_is_shown_as_win() {
        for written in [
            "Super+Shift+C", "super+shift+c", "Cmd+Shift+C", "Command+Shift+C",
            "Meta+Shift+C", "Win+Shift+C", "Windows+Shift+C",
        ] {
            let shown = accelerator_text(written);
            assert!(shown.starts_with("Win+"), "{written} показан как {shown}");
            assert!(!shown.contains("Windows"), "{written} показан как {shown}");
        }
        assert_eq!(accelerator_text("Alt+Super+Shift+C"), "Alt+Win+Shift+C");
    }

    /// Прочие части строки идут как есть: в колонке человек ищет глазами то,
    /// что сам написал в конфиге, а не каноническую форму.
    #[test]
    fn other_parts_of_the_combination_are_left_alone() {
        assert_eq!(accelerator_text("Ctrl+Shift+F10"), "Ctrl+Shift+F10");
        assert_eq!(accelerator_text(""), "");
    }

    /// Комбинация уезжает либо в подпись, либо в нативный слот — но не в оба
    /// сразу и не в никуда.
    ///
    /// Оба разом означали бы две колонки в одной строке: свою через табуляцию и
    /// мудовскую поверх неё. Ни одного — пункт без комбинации вовсе, а человеку
    /// надо видеть, какая именно клавиша не сработала.
    #[test]
    fn the_combination_goes_to_exactly_one_place() {
        let (text, accel) = menu_item_parts("Sessions", "Super+Shift+C");
        let in_label = text.contains("Win+Shift+C");
        let in_slot = accel.is_some();
        assert!(in_label != in_slot, "подпись {text:?}, слот {accel:?}");
        // Подпись пункта остаётся первой частью до табуляции — по ней muda
        // читает её обратно (`text.split('\t').next()`).
        assert_eq!(text.split('\t').next(), Some("Sessions"));
    }

    /// Ни id, ни имена режимов не повторяются: одинаковый id означал бы, что
    /// один из двух пунктов недостижим, а `mode_for_menu_id` вернула бы для
    /// него чужой режим.
    #[test]
    fn mode_menu_ids_and_modes_are_unique() {
        for (i, (id, mode, _)) in MODE_MENU.iter().enumerate() {
            for (other_id, other_mode, _) in MODE_MENU.iter().skip(i + 1) {
                assert_ne!(id, other_id, "повторённый id {id}");
                assert_ne!(mode, other_mode, "повторённый режим {mode}");
            }
        }
    }

    /// Второй хоткей обязан переключать окно, а не только показывать.
    ///
    /// Сначала он был сделан показывающим, и на живом пикере это прочиталось
    /// поломкой: от хоткея пикера ждут, что повторное нажатие погасит окно.
    /// Поведением не поймать — нужен настоящий цикл событий и окно, — поэтому
    /// сторожится форма, как у `tray_opens_settings_off_the_event_loop`.
    #[test]
    fn projects_hotkey_toggles_the_window() {
        let src = include_str!("main.rs");
        let body = src
            .split_once("fn toggle_projects(app: &tauri::AppHandle) {")
            .expect("toggle_projects пропал — тест сторожит не то")
            .1;
        let (body, _) = body.split_once("\n}").expect("тело toggle_projects не закрыто");
        assert!(
            body.contains("toggle_window"),
            "второй хоткей обязан идти через общее переключение, а не показывать окно"
        );
    }

    /// Второй хоткей читается из своего ключа и откатывается по тем же трём
    /// развилкам, что и первый.
    #[test]
    fn projects_hotkey_shows_what_is_listened_to() {
        let own = serde_json::json!({ "projectsHotkey": "Cmd+Shift+T" });
        let (sc, accel) = projects_hotkey(&own).expect("своя клавиша");
        assert_eq!(sc, "Cmd+Shift+T".parse::<Shortcut>().unwrap());
        assert_eq!(accel, "Cmd+Shift+T");

        for config in [
            serde_json::json!({ "projectsHotkey": "не хоткей" }),
            serde_json::json!({}),
            serde_json::Value::Null,
            // Пустое поле в окне настроек значит «взять встроенное»: умолчание
            // здесь своё на каждой системе, и записать его строкой окно не
            // может — оно не знает, на какой системе окажется конфиг.
            serde_json::json!({ "projectsHotkey": "" }),
            serde_json::json!({ "projectsHotkey": "   " }),
            // Ключ соседа второму хоткею не указ: перепутай их местами — и оба
            // повисли бы на одной комбинации.
            serde_json::json!({ "hotkey": "Cmd+Shift+T" }),
        ] {
            let (sc, accel) = projects_hotkey(&config).expect("встроенная");
            assert_eq!(sc, default_projects_shortcut(), "конфиг {config}");
            assert_eq!(accel, DEFAULT_PROJECTS_ACCELERATOR, "конфиг {config}");
        }
    }

    /// В меню показывается тот хоткей, который слушается на самом деле.
    ///
    /// Развилок три, и врать нельзя ни в одной: своя строка из конфига, откат к
    /// умолчанию на мусоре и откат при отсутствии ключа. Непонятая строка,
    /// доехавшая до меню, обещала бы несуществующую клавишу.
    #[test]
    fn picker_hotkey_shows_what_is_listened_to() {
        let own = serde_json::json!({ "hotkey": "Cmd+Shift+T" });
        let (sc, accel) = picker_hotkey(&own).expect("своя клавиша");
        assert_eq!(sc, "Cmd+Shift+T".parse::<Shortcut>().unwrap());
        assert_eq!(accel, "Cmd+Shift+T");

        for config in [
            serde_json::json!({ "hotkey": "не хоткей" }),
            serde_json::json!({}),
            serde_json::Value::Null,
        ] {
            let (sc, accel) = picker_hotkey(&config).expect("встроенная");
            assert_eq!(sc, default_picker_shortcut(), "конфиг {config}");
            assert_eq!(accel, DEFAULT_HOTKEY_ACCELERATOR, "конфиг {config}");
        }
    }

    /// `none` выключает основной хоткей — как у плитки и ответов: Clear в
    /// окне настроек пишет его любому полю, и откат к встроенной молча
    /// вернул бы клавишу, которую человек снял.
    #[test]
    fn picker_hotkey_none_turns_it_off() {
        for value in ["none", " NONE "] {
            assert!(picker_hotkey(&serde_json::json!({ "hotkey": value })).is_none(), "{value}");
        }
        let (sc, accel) = picker_hotkey(&serde_json::json!({ "hotkey": "" })).expect("пусто — встроенная");
        assert_eq!(sc, default_picker_shortcut());
        assert_eq!(accel, DEFAULT_HOTKEY_ACCELERATOR);
    }

    /// То же правило у projects и history: `none` — нет клавиши, пусто — встроенная.
    #[test]
    fn projects_and_history_hotkeys_none_turn_off() {
        assert!(projects_hotkey(&serde_json::json!({ "projectsHotkey": "none" })).is_none());
        assert!(history_hotkey(&serde_json::json!({ "historyHotkey": " None" })).is_none());
        assert!(projects_hotkey(&serde_json::json!({ "projectsHotkey": "" })).is_some());
        assert!(history_hotkey(&serde_json::json!({ "historyHotkey": "" })).is_some());
    }

    /// Встроенные клавиши окну настроек отдаёт тот же код, что их вешает:
    /// разойдись `hotkey_defaults` с разбором пустого конфига — поле и
    /// «Default:» обещали бы клавишу, которой никто не слушает.
    #[test]
    fn hotkey_defaults_match_what_is_registered() {
        let empty = serde_json::json!({});
        let layout = layout_hotkeys::layout_hotkeys(&empty);
        let accel = |h: Option<(Shortcut, String)>| h.map(|h| h.1);
        let want = serde_json::json!({
            "hotkey": accel(picker_hotkey(&empty)),
            "projectsHotkey": accel(projects_hotkey(&empty)),
            "tileHotkey": accel(layout.tile),
            "groupTileHotkey": accel(layout.group),
            "historyHotkey": accel(history_hotkey(&empty)),
            "answersHotkey": accel(answers_hotkey(&empty)),
        });
        assert_eq!(hotkey_defaults(), want);
    }

    /// Пункт трея выключенной клавиши — рабочая подпись, а не «занята».
    #[test]
    fn tray_label_of_switched_off_hotkey_is_not_taken() {
        assert_eq!(show_item_label(None), show_item_label(Some(true)));
        assert_eq!(projects_item_label(None), projects_item_label(Some(true)));
        assert_eq!(history_item_label(None), history_item_label(Some(true)));
    }

    /// Про занятый хоткей меню говорит подписью, и подписи эти разные.
    #[test]
    fn tray_label_tells_when_hotkey_is_taken() {
        assert_eq!(show_item_label(Some(true)), "Sessions");
        assert_ne!(show_item_label(Some(false)), show_item_label(Some(true)));
    }

    /// Пункт «Настройки…» из трея не открывает окно в потоке цикла событий.
    ///
    /// `on_menu_event` вызывается из этого потока, а webview на Windows
    /// дозревает через него же: вызов `open_settings` на месте вернул бы белый
    /// прямоугольник без страницы — ровно ту поломку, ради которой команда и
    /// сделана `async`. Поведением это не поймать: окно есть только на Windows
    /// и только в настоящем цикле событий, а `build()` в обоих случаях
    /// отвечает `Ok`. Поэтому сторожится форма — как у `hidden_command` ниже.
    #[test]
    fn tray_opens_settings_off_the_event_loop() {
        let src = include_str!("main.rs");
        let handler = src
            .split_once("\"settings\" => {")
            .expect("пункт settings пропал из меню трея — тест сторожит не то")
            .1;
        let (handler, _) = handler.split_once("\"quit\" =>").expect("обработчик settings не закрыт");
        assert!(
            handler.contains("async_runtime::spawn"),
            "открытие настроек из трея должно уходить в пул, а не в цикл событий"
        );
    }

    /// Открытие настроек выводит вперёд само приложение.
    ///
    /// У `Accessory`-приложения показанное окно остаётся за тем, из которого
    /// человек полез в трей: `set_focus` двигает окно внутри приложения, а
    /// какое приложение впереди, решает AppKit. Веток у открытия две — окно
    /// уже есть и окна ещё нет, — и потерять активацию могла бы любая, поэтому
    /// сторож смотрит на всю команду целиком.
    ///
    /// Сторож текстовый: вызов уходит в AppKit, на машине разработки этой
    /// ветки нет вовсе, а `build()` отвечает `Ok` и с активацией, и без неё.
    #[test]
    fn opening_the_settings_window_brings_the_application_forward() {
        let src = include_str!("main.rs");
        let open = src
            .split_once("async fn open_settings(app: tauri::AppHandle)")
            .expect("команда открытия настроек пропала — тест сторожит не то")
            .1;
        let (open, _) = open.split_once("\n}\n").expect("команда не закрыта");
        assert!(
            open.contains("activate_self()"),
            "открытие настроек обязано выводить приложение вперёд"
        );
    }

    /// Пункт трея без своей ветки в `on_menu_event` — самый тихий отказ из
    /// возможных: нажатие проходит, ветки не находит, ни ошибки, ни следа. То
    /// же правило, за которое в `sessions.html` уже заплачено сторожем «каждый
    /// встроенный пункт меню обработан в runAction». Поведением не поймать
    /// вовсе — `build()` отвечает `Ok` и с пунктом, и без него.
    #[test]
    fn every_active_tray_item_is_handled() {
        let src = include_str!("main.rs");
        let handler = src
            .split_once(".on_menu_event(|app, event| match usage::tray(event.id.as_ref()) {")
            .expect("обработчик меню трея пропал — тест сторожит не то")
            .1;
        let (handler, _) = handler
            .split_once(".on_tray_icon_event")
            .expect("обработчик меню не закрыт");
        // `version` сюда не входит намеренно: он заведён неактивным (подпись,
        // а не действие), и ветки ему не полагается.
        for id in ["show", "show-projects", "tile", "reopen-disconnected", "global-extend", "settings", "quit"] {
            assert!(
                handler.contains(&format!("\"{id}\"")) || mode_for_menu_id(id).is_some(),
                "пункт трея {id} не разобран в on_menu_event — нажатие молча не сделает ничего"
            );
        }
    }

    /// У каждого значения таблицы есть своя ветка.
    ///
    /// Тот же приём и та же причина, что у `every_active_tray_item_is_handled`:
    /// значение без ветки — самый тихий отказ из возможных. Клик проходит,
    /// `tray_action` отдаёт его как известное, ветки оно себе не находит и
    /// уезжает в общую — ни ошибки, ни следа, просто не то действие.
    ///
    /// Значение уезжает в исходный текст страницы, и просеивание тут — вся
    /// защита. `system` скрипта не получает вовсе: атрибута при нём быть не
    /// должно, светлую половину палитры включает медиазапрос.
    #[test]
    fn theme_script_only_emits_known_words() {
        let of = |v: serde_json::Value| theme_script(&v);
        assert_eq!(of(serde_json::json!({})), None, "без ключа тема системная");
        assert_eq!(of(serde_json::json!({"theme": "system"})), None);
        assert_eq!(
            of(serde_json::json!({"theme": " Dark "})),
            Some("window.__THEME__ = 'dark';".to_string()),
            "регистр и пробелы прощаются — конфиг правят руками",
        );
        assert_eq!(
            of(serde_json::json!({"theme": "light"})),
            Some("window.__THEME__ = 'light';".to_string()),
        );
        assert_eq!(
            of(serde_json::json!({"theme": "'; alert(1); //"})),
            None,
            "незнакомое слово в страницу не уезжает",
        );
    }

    /// Незнакомый цвет значка читается как `system`, регистр и пробелы прощаются.
    #[test]
    fn tray_icon_color_falls_back_to_system() {
        let pick = |v: serde_json::Value| config_choice(&v, "trayIconColor", "system", &TRAY_ICON_COLORS);
        assert_eq!(pick(serde_json::json!({})), "system");
        assert_eq!(pick(serde_json::json!({ "trayIconColor": "pink" })), "system");
        assert_eq!(pick(serde_json::json!({ "trayIconColor": " Black " })), "black");
    }

    /// Сторож текстовый, потому что поведением его не поймать: настоящий
    /// вызов требует `AppHandle`, которого в тестах нет.
    #[test]
    fn every_tray_click_action_is_handled() {
        let src = include_str!("main.rs");
        let body = src
            .split_once("fn run_tray_action(app: &tauri::AppHandle, action: &str) {")
            .expect("развилка действий трея пропала — тест сторожит не то")
            .1;
        let (body, _) = body.split_once("\n}\n").expect("развилка не закрыта");
        for (id, _) in TRAY_CLICK_ACTIONS {
            assert!(
                body.contains(&format!("\"{id}\" =>")),
                "действие трея {id} не разобрано в run_tray_action — клик молча сделает не то"
            );
        }
    }

    /// Клик по иконке открывает Answer не из списка, поэтому закреплённый
    /// список он не гасит. Сторож текстовый: вызову нужен `AppHandle`.
    #[test]
    fn tray_click_keeps_the_list_open() {
        let src = include_str!("main.rs");
        let body = src
            .split_once("fn tray_sessions(app: &tauri::AppHandle) {")
            .expect("обработчик левого клика пропал — тест сторожит не то")
            .1;
        let (body, _) = body.split_once("\n}\n").expect("обработчик не закрыт");
        assert!(body.contains("open_answers(app.clone(), Some(id), Some(true), None)"), "клик по трею гасит список");
    }

    /// Проектный хоткей знает оба действия поимённо.
    ///
    /// Значение без ветки — самый тихий отказ из возможных: конфиг прочитан,
    /// нажатие прошло, `match` свалился в общую ветку, и клавиша сделала не
    /// то, что выбрано. Ни ошибки, ни следа.
    ///
    /// Сторож текстовый по той же причине, что и соседний: настоящий вызов
    /// требует `AppHandle`, которого в тестах нет.
    #[test]
    fn every_project_open_action_is_handled() {
        let src = include_str!("project_hotkeys.rs");
        let body = src
            .split_once("let name = match action {")
            .expect("развилка действия проектного хоткея пропала — тест сторожит не то")
            .1;
        let (body, _) = body.split_once("\n    };\n").expect("развилка не закрыта");
        for (id, _) in PROJECT_OPEN_ACTIONS {
            assert!(
                body.contains(&format!("\"{id}\" =>")),
                "действие {id} не разобрано в project_hotkeys::press — клавиша молча сделает не то"
            );
        }
    }

    /// Незнакомое, пустое и отсутствующее значение — это умолчание входа, а не
    /// мёртвая клавиша.
    ///
    /// Умолчания у входов разные (строка списка заводит новую сессию, хоткей
    /// поднимает открытое окно), и берутся они из места нажатия, а не из
    /// таблицы: та отвечает на вопрос «что бывает», а не «что по умолчанию у
    /// этого входа».
    #[test]
    fn unknown_project_open_action_falls_back_to_the_default() {
        for config in [
            serde_json::json!({ "projectHotkeyAction": "не действие" }),
            serde_json::json!({ "projectHotkeyAction": "" }),
            serde_json::json!({ "projectHotkeyAction": "   " }),
            serde_json::json!({}),
            serde_json::Value::Null,
            // Ключ соседнего входа этому не указ: перепутай их — и хоткей
            // делал бы то, что выбрано для строки списка.
            serde_json::json!({ "projectOpenAction": "new" }),
        ] {
            assert_eq!(
                project_open_action(&config, "projectHotkeyAction", "new"),
                "new",
                "конфиг {config} увёл хоткей с умолчания"
            );
        }
        // Названное действие берётся как есть, а регистр не важен: человек
        // правит `config.yaml` руками, и `New` там столь же вероятно, сколько
        // `new`.
        assert_eq!(
            project_open_action(
                &serde_json::json!({ "projectHotkeyAction": " Focus " }),
                "projectHotkeyAction",
                "new"
            ),
            "focus"
        );
    }

    /// Незнакомое, пустое и отсутствующее значение — это умолчание жеста, а
    /// не мёртвая иконка.
    ///
    /// Умолчания у жестов разные (левая кнопка показывает список, средняя
    /// раскладывает окна), и берутся они из места нажатия, а не из таблицы:
    /// таблица отвечает на вопрос «что бывает», а не «что по умолчанию у
    /// этой кнопки».
    #[test]
    fn unknown_tray_action_falls_back_to_the_gesture_default() {
        for config in [
            serde_json::json!({ "trayClickAction": "не действие" }),
            serde_json::json!({ "trayClickAction": "" }),
            serde_json::json!({ "trayClickAction": "   " }),
            serde_json::json!({}),
            serde_json::Value::Null,
            // Ключ соседнего жеста этому не указ: перепутай их — и обе
            // кнопки делали бы одно и то же.
            serde_json::json!({ "trayMiddleClickAction": "projects" }),
        ] {
            assert_eq!(
                tray_action(&config, "trayClickAction", "sessions"),
                "sessions",
                "конфиг {config}"
            );
        }
        assert_eq!(
            tray_action(&serde_json::json!({}), "trayMiddleClickAction", "tile"),
            "tile"
        );
    }

    /// Названное действие берётся как есть, а регистр значения не важен:
    /// человек правит `config.yaml` руками, и `Tile` там столь же вероятно,
    /// сколько `tile`.
    #[test]
    fn tray_action_reads_every_value_of_the_table() {
        for (id, _) in TRAY_CLICK_ACTIONS {
            let config = serde_json::json!({ "trayClickAction": id });
            assert_eq!(tray_action(&config, "trayClickAction", "sessions"), id);
            let config = serde_json::json!({ "trayClickAction": id.to_uppercase() });
            assert_eq!(tray_action(&config, "trayClickAction", "sessions"), id);
        }
    }

    /// Про занятый хоткей плитки говорит подпись пункта, а не правая колонка:
    /// колонка рисует комбинацию в обоих случаях и отличить их не может.
    ///
    /// Стоит это дороже, чем у соседей: клавишу пикер отобрал у оконного
    /// трекера, и «занята» здесь значит «трекер ещё не выкачен».
    #[test]
    fn tile_label_tells_when_the_hotkey_is_taken() {
        assert_eq!(tile_item_label(Some(true)), "Tile windows");
        assert_ne!(tile_item_label(Some(false)), tile_item_label(Some(true)));
    }

    /// Команда о занятых клавишах обязана быть `async`.
    ///
    /// Синхронную Tauri исполняет в потоке цикла событий, а она ждёт мьютекс
    /// проектных хоткеев — тот самый, который держит поток поллера, пока
    /// плагин вешает клавиши через главный поток. Синхронной она замыкала бы
    /// круг: страница спросила бы «что не встало», главный поток встал бы на
    /// мьютексе, державший мьютекс — на главном потоке, и приложение
    /// перестало бы отвечать целиком. Поведением это не поймать без живого
    /// приложения, поэтому сторожится форма.
    #[test]
    fn taken_command_runs_off_the_event_loop() {
        let src = include_str!("main.rs");
        // Иголка склеена по той же причине, что и у соседа ниже: литерал лежал
        // бы в файле, который `include_str!` и затягивает, и сторож находил бы
        // себя же. Проверено: с синхронной командой он оставался зелёным.
        let needle = format!("async fn {}", "project_hotkeys_taken");
        assert!(
            src.contains(&needle),
            "project_hotkeys_taken должна быть async — иначе взаимный замок с поллером"
        );
    }

    /// Извлечение иконок не должно ехать в потоке цикла событий: там же
    /// дозревает webview, и синхронная команда, полезшая в четыре exe за
    /// иконками, придержала бы отрисовку окна. Поведением это не поймать —
    /// на быстрой машине разницы не видно, — поэтому сторожится форма.
    #[test]
    fn action_icons_runs_off_the_event_loop() {
        let src = include_str!("main.rs");
        // Иголка склеена, а не написана литералом: `include_str!` затягивает и
        // сам этот файл, и сторож с литералом находил бы себя же — зелёный без
        // команды. Проверено: до появления `action_icons` он так и проходил.
        let needle = format!("async fn {}", "action_icons");
        assert!(
            src.contains(&needle),
            "action_icons должна быть async — иначе извлечение держит цикл событий"
        );
        let needle = format!("async fn {}", "window_icons");
        assert!(
            src.contains(&needle),
            "window_icons должна быть async — чтение иконок окон держало бы цикл событий"
        );
    }

    /// Опрос агрегатора не поднимает процессов мимо `proc::hidden_command`.
    ///
    /// Сторожит ту самую поломку, ради которой `proc.rs` и появился: на Windows
    /// `Command::new("ssh")` из GUI-процесса всплывал консольным окном на
    /// каждый опрос — раз в секунду, — уводил фокус, и `hideOnBlur` гасил
    /// пикер. Поймать это тестом поведения нельзя: флаги `Command` обратно не
    /// читаются, а окно есть только на Windows и только в release. Поэтому
    /// сторожится форма: в файле опроса не должно остаться голого
    /// `Command::new`.
    #[test]
    fn state_poll_spawns_ssh_without_console() {
        let src = include_str!("state_source.rs");
        assert!(
            src.contains("hidden_command(\"ssh\")"),
            "опрос должен поднимать ssh через proc::hidden_command"
        );
        // Ищется форма вызова, а не слово: `Command::new` упоминается в
        // тамошнем комментарии, и проверка на подстроку без скобки ловила бы
        // его же.
        assert!(
            !src.contains("Command::new("),
            "в state_source.rs остался голый Command::new( — вернётся консольное окно"
        );
    }

    /// Опрос агрегатора не виснет на ssh навсегда.
    ///
    /// С тех пор как опрос переехал в фоновый поток (`poller.rs`), это
    /// единственный поток, который его крутит: повисший `ssh` не просто
    /// задерживает кадр, а не даёт разобрать ни одного сигнала (показ,
    /// скрытие, смену настроек), пока сам не отвалится. Проверить таймаут
    /// поведением здесь дорого — пришлось бы правда вешать соединение;
    /// сторожится форма, как и у `hidden_command` выше.
    #[test]
    fn state_poll_has_ssh_timeouts() {
        let src = include_str!("state_source.rs");
        for opt in [
            "BatchMode=yes",
            "ConnectTimeout=5",
            "ServerAliveInterval=5",
            "ServerAliveCountMax=2",
        ] {
            assert!(src.contains(opt), "у ssh должна быть опция {opt}");
        }
    }

    /// Конфиг доезжает до фронтенда теми же типами, какими написан.
    ///
    /// Разбирает его serde_yaml, а решения по нему принимает normalizeConfig в
    /// JS, и между ними стоит перевод yaml -> json. Приедь `reptyr` строкой
    /// «true» или `args` не массивом — normalizeConfig молча вернул бы
    /// умолчания, и единственным следом была бы клавиша, которая не работает.
    #[test]
    fn config_yaml_keeps_its_types() {
        let text = r#"
sshHost: example-host
hotkey: Cmd+Shift+T
caps:
  reptyr: true
terminal:
  file: open
  args: ['-na', 'kitty', '--args']
actions:
  - label: Open folder
    hotkey: Ctrl+O
    file: open
"#;
        let v: serde_json::Value = serde_yaml::from_str(text).unwrap();
        assert_eq!(v["sshHost"].as_str(), Some("example-host"));
        assert_eq!(v["caps"]["reptyr"].as_bool(), Some(true));
        assert_eq!(v["terminal"]["file"].as_str(), Some("open"));
        assert_eq!(v["terminal"]["args"].as_array().unwrap().len(), 3);
        // Массив объектов — образцом взяты `actions`: проектные хоткеи из
        // конфига ушли к менеджеру, и ключа `projects` здесь больше нет.
        let actions = v["actions"].as_array().unwrap();
        assert_eq!(actions.len(), 1);
        assert_eq!(actions[0]["hotkey"].as_str(), Some("Ctrl+O"));
    }

    /// Каталог фронтенда обязан быть объявлен входом сборочного скрипта.
    ///
    /// Поймать это поведением нельзя: cargo решает про `build.rs` до того, как
    /// хоть что-то из нашего кода начнёт выполняться, — и сборка без этой
    /// строки проходит успешно, просто со штампом от прошлого раза. Полдня
    /// на «деплой прошёл, а подпись в трее прежняя» уже потрачены.
    #[test]
    fn build_script_watches_the_frontend() {
        let script = include_str!("../build.rs");
        assert!(
            script.contains("cargo:rerun-if-changed=../frontend"),
            "штамп сборки застынет на прошлой выкатке"
        );
        // Путь тот же, что в конфиге: разойдись они, скрипт следил бы за
        // каталогом, из которого статику никто не берёт.
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["build"]["frontendDist"].as_str().unwrap(), "../frontend");
    }

    /// Терминал спрашивается у менеджера **своей** машины и только у неё.
    ///
    /// На машине с трекером — его адрес; без своего трекера (мак, машина без
    /// windows11-manager) — пусто, и страница берёт пресет. Чужая машина с
    /// адресом в списке — тоже пусто: её терминал не наш, а просьба ушла бы
    /// туда так же тихо, как когда-то уходила `placeWindows`.
    #[test]
    fn manager_terminal_is_asked_only_of_this_machine() {
        let state = serde_json::json!({
            "windowHosts": [
                {"host": "windows-box", "pid": 42, "canFocus": true, "http": {"port": 9722}},
                {"host": "other-box", "pid": 7, "canFocus": true, "http": {"port": 9722}},
            ],
        });
        let here = serde_json::json!({"windowHost": "windows-box"});
        assert_eq!(manager_terminal_endpoint(&here, &state), "127.0.0.1:9722");

        let foreign = serde_json::json!({
            "windowHosts": [{"host": "other-box", "pid": 7, "canFocus": true, "http": {"port": 9722}}],
        });
        assert_eq!(manager_terminal_endpoint(&here, &foreign), "", "адрес чужой машины");

        let no_http = serde_json::json!({
            "windowHosts": [{"host": "windows-box", "pid": 42, "canFocus": true}],
        });
        assert_eq!(manager_terminal_endpoint(&here, &no_http), "", "трекер без http — пресет");

        assert_eq!(
            manager_terminal_endpoint(&serde_json::json!({}), &state), "",
            "своя машина не названа в конфиге",
        );
        assert_eq!(
            manager_terminal_endpoint(&here, &serde_json::Value::Null), "",
            "ответа поллера ещё не было",
        );
    }

    /// Помощник обязан разворачивать base64 и держать окно после сессии.
    ///
    /// Обе строки — плата за уже случившееся. Без разбора base64 терминалу
    /// пришлось бы отдавать кавычки, а их токенизатор iTerm2 понимает не так,
    /// как шелл. Без `exec $SHELL` профиль закрыл бы окно вместе с агентом, и
    /// причину отказа снова стало бы не прочитать — слепота, из-за которой
    /// поломку искали дольше, чем следовало.
    #[test]
    fn terminal_helper_decodes_and_holds_the_window() {
        assert!(TERMINAL_HELPER.contains("base64 -d"), "{TERMINAL_HELPER}");
        assert!(TERMINAL_HELPER.contains("eval "), "{TERMINAL_HELPER}");
        assert!(TERMINAL_HELPER.contains("exec \"${SHELL:-/bin/sh}\" -i"), "{TERMINAL_HELPER}");
        // Первой строкой — шебанг: файл зовут по пути, а не через `sh <файл>`.
        assert!(TERMINAL_HELPER.starts_with("#!/bin/sh\n"), "{TERMINAL_HELPER}");
    }

    /// Узкий размер обязан совпадать с тем, что стоит в tauri.conf.json:
    /// разойдись они, выход из режима давал бы окно не того размера, с
    /// которым пикер открылся, и поймать это можно было бы только глазами.
    #[test]
    fn narrow_size_matches_the_window_config() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let window = &conf["app"]["windows"][0];
        assert_eq!(window["width"].as_f64().unwrap(), NARROW_SIZE.0);
        assert_eq!(window["height"].as_f64().unwrap(), NARROW_SIZE.1);
    }

    /// Широкий шире узкого — иначе режим не делает того, ради чего заведён.
    #[test]
    fn wide_size_is_wider_than_narrow() {
        assert!(WIDE_SIZE.0 > NARROW_SIZE.0);
        assert!(WIDE_SIZE.1 > NARROW_SIZE.1);
    }

    /// На большом экране зажимать нечего: человек просил широкое окно, он его
    /// и получает. Зажми оно и здесь, широкий режим на внешнем мониторе стал
    /// бы меньше, чем задумано, без всякой на то причины.
    #[test]
    fn big_screen_gives_the_wanted_size() {
        assert_eq!(fit_to_screen(WIDE_SIZE, (2560.0, 1440.0)), WIDE_SIZE);
    }

    /// ≥101 — пиксели, а не доля: число едет как есть и зажимается только
    /// экраном, как встроенный размер. Смешанная сторона (ширина в пикселях,
    /// высота в процентах) — рабочий случай: оси считаются независимо.
    #[test]
    fn pixels_are_absolute_then_fitted() {
        let conf = serde_json::json!({"pickerSize": {"narrow": {"width": 1400.0, "height": 65.0}}});
        let scale = picker_scale(&conf);
        assert_eq!(scale.narrow.0, 1400.0);
        assert_eq!(scale.narrow.1, 65.0);
        let (w, h) = wanted_size(false, false, scale, Some((2560.0, 1440.0)));
        assert_eq!(w, 1400.0);
        assert_eq!(h, 1440.0 * 0.65);
    }

    /// 100% — это `scale_axis` = 100, доля экрана, а не `set_fullscreen`: окно
    /// встаёт вровень с экраном по числам, а не переходит в системный
    /// полноэкранный режим, который отобрал бы у Windows панель задач, а у
    /// мака — место под вырезом.
    #[test]
    fn hundred_percent_is_the_screen_not_fullscreen() {
        let conf = serde_json::json!({"pickerSize": {"narrow": {"width": 100.0, "height": 100.0}}});
        let (w, h) = wanted_size(false, false, picker_scale(&conf), Some((1920.0, 1080.0)));
        assert_eq!((w, h), (1920.0, 1080.0));
    }

    /// Тринадцатидюймовый мак: логические 1440×900 меньше желаемых 1400×900 по
    /// высоте и почти равны по ширине. Окно обязано выйти строго меньше экрана
    /// по обеим сторонам — иначе оно закроет экран целиком и залезет под
    /// строку меню, а подвинуть его нечем.
    #[test]
    fn small_screen_leaves_something_visible() {
        let screen = (1440.0, 900.0);
        let (w, h) = fit_to_screen(WIDE_SIZE, screen);
        assert!(w < screen.0, "ширина {w} не оставила полосы на экране {screen:?}");
        assert!(h < screen.1, "высота {h} не оставила полосы на экране {screen:?}");
        assert!(w > 0.0 && h > 0.0, "зажатое окно схлопнулось: {w}×{h}");
    }

    /// Окно настроек высокое, и ровно на распространённом экране 1920×1080 его
    /// высота совпадает с высотой экрана. Незажатым оно ушло бы под панель
    /// задач — вместе с кнопкой сохранения, которая в нём внизу.
    #[test]
    fn settings_window_fits_a_1080p_screen() {
        let screen = (1920.0, 1080.0);
        let (w, h) = fit_to_screen(SETTINGS_SIZE, screen);
        assert_eq!(w, SETTINGS_SIZE.0, "ширину зажимать не за что: {w}");
        assert!(h < screen.1, "высота {h} не оставила полосы на экране {screen:?}");
    }

    /// Размеры пустого конфига: сторон нет, ширина ответов и min — 1080, max нет.
    fn built_in_scale() -> PickerScale {
        picker_scale(&serde_json::json!({}))
    }

    /// Пустой конфиг — встроенные размеры, и это умолчание. Ключа `pickerSize`
    /// у большинства нет вовсе, и он не должен ничего менять.
    #[test]
    fn empty_config_keeps_the_built_in_size() {
        assert_eq!(picker_scale(&serde_json::json!({})), built_in_scale());
        assert_eq!(picker_scale(&serde_json::Value::Null), built_in_scale());
    }

    /// Ноль — это и есть «взять встроенный размер», и пишет его окно настроек:
    /// удалить ключ из `config.yaml` нечем — `merge_patch` только вставляет.
    #[test]
    fn zero_means_the_built_in_size() {
        let conf = serde_json::json!({"pickerSize": {"narrow": {"width": 0, "height": 0}}});
        assert_eq!(picker_scale(&conf), built_in_scale());
    }

    /// Испорченное и вышедшее из диапазона откатывается на встроенное, а не
    /// роняет запуск и не растягивает окно на десять экранов. 300 из этого
    /// списка ушёл: с приходом пикселей это больше не мусор, а валидный
    /// размер — см. `pixels_are_absolute_then_fitted` и тест ниже. Мусором
    /// остался только зазор между долей и пикселями, `(100..101)`.
    #[test]
    fn broken_scale_falls_back_to_the_built_in_size() {
        let scale = |v: serde_json::Value| {
            picker_scale(&serde_json::json!({"pickerSize": {"narrow": {"height": v}}})).narrow.1
        };
        assert_eq!(scale(serde_json::json!("восемьдесят")), 0.0);
        assert_eq!(scale(serde_json::json!(null)), 0.0);
        assert_eq!(scale(serde_json::json!(0)), 0.0);
        assert_eq!(scale(serde_json::json!(-10)), 0.0);
        assert_eq!(scale(serde_json::json!(100.5)), 0.0);
        // Границы диапазона — рабочие значения, а не отказ.
        assert_eq!(scale(serde_json::json!(1)), 1.0);
        assert_eq!(scale(serde_json::json!(100)), 100.0);
    }

    /// ≥101 — рабочие пиксели, не мусор: тот же счётчик без верхней границы,
    /// см. `pixels_are_absolute_then_fitted` для сборки размера целиком.
    #[test]
    fn pixels_above_100_are_accepted_by_scale_axis() {
        let scale = |v: serde_json::Value| {
            picker_scale(&serde_json::json!({"pickerSize": {"narrow": {"width": v}}})).narrow.0
        };
        assert_eq!(scale(serde_json::json!(101)), 101.0);
        assert_eq!(scale(serde_json::json!(1400)), 1400.0);
    }

    /// Список — источник истины для Rust; тот же список по смыслу живёт в
    /// JS (`SIZE_BOUNDARY_TABLE` в `test/config-shape.test.js`) и обязан
    /// давать те же ответы на каждое число. Прежний сторож на JS-стороне
    /// сверял только текст исходника (упоминание `101.0`) — этот список
    /// гоняет оба конца по одним числам и ловит расхождение в поведении, а
    /// не в тексте: разошедшийся диапазон читался бы формой как принятое
    /// значение, а Rust'ом — как отвергнутое, и окно вышло бы не того
    /// размера без единого объяснения на экране.
    #[test]
    fn scale_axis_boundary_table_matches_js() {
        let width = |v: serde_json::Value| {
            picker_scale(&serde_json::json!({"pickerSize": {"narrow": {"width": v}}})).narrow.0
        };
        let cases: &[(serde_json::Value, f64)] = &[
            (serde_json::json!(0), 0.0),               // встроенный размер
            (serde_json::json!(0.5), 0.0),              // дробное меньше единицы
            (serde_json::json!(1), 1.0),                // нижняя граница доли
            (serde_json::json!(100), 100.0),            // верхняя граница доли
            (serde_json::json!(100.5), 0.0),            // зазор между долей и пикселями
            (serde_json::json!(101), 101.0),            // нижняя граница пикселей
            (serde_json::json!(1400), 1400.0),          // рабочий размер в пикселях
            (serde_json::json!(-10), 0.0),              // отрицательное
            (serde_json::json!(f64::INFINITY), 0.0),    // не конечное
            (serde_json::json!(f64::NAN), 0.0),         // не число
        ];
        for (raw, expected) in cases {
            assert_eq!(width(raw.clone()), *expected, "{raw:?}");
        }
    }

    /// Половинки конфига свои у каждой раскладки и у каждой стороны: одна
    /// названная доля не должна утаскивать за собой три остальные.
    #[test]
    fn scale_halves_are_read_separately() {
        let conf = serde_json::json!({"pickerSize": {
            "narrow": {"height": 80},
            "wide": {"width": 95},
        }});
        let defaults = built_in_scale();
        assert_eq!(picker_scale(&conf), PickerScale { narrow: (0.0, 80.0), wide: (95.0, 0.0), ..defaults });
    }

    /// Названная доля считается от экрана, и считается по стороне: доля высоты
    /// при встроенной ширине — тот самый случай, ради которого всё затевалось
    /// (в узкий список на большом экране входит куда меньше сессий, чем могло).
    #[test]
    fn a_named_share_is_measured_off_the_screen() {
        let scale = PickerScale { narrow: (0.0, 80.0), ..Default::default() };
        let (w, h) = wanted_size(false, false, scale, Some((2560.0, 1440.0)));
        assert_eq!(w, NARROW_SIZE.0, "ширину не просили — она встроенная");
        assert_eq!(h, 1152.0, "80% от 1440");
    }

    /// **Доля обходит `SCREEN_FILL`, а встроенный размер — нет.** Зажим
    /// защищает абсолютное число от маленького экрана; доля в экран влезает по
    /// построению, и зажми мы её, выбранные человеком 95% молча стали бы 90% —
    /// пункт списка, обещающий не то, что делает.
    #[test]
    fn a_named_share_is_not_clamped_by_screen_fill() {
        let screen = (1440.0, 900.0);
        let scale = PickerScale { wide: (95.0, 95.0), ..Default::default() };
        assert_eq!(wanted_size(true, false, scale, Some(screen)), (1368.0, 855.0));
        // А встроенный размер на том же экране зажимается, как и прежде.
        assert_eq!(
            wanted_size(true, false, PickerScale::default(), Some(screen)),
            fit_to_screen(WIDE_SIZE, screen),
        );
    }

    /// Экран неизвестен — доли не считаются вовсе: `NaN * 0.8` уронил бы окно в
    /// точку, а «сколько это в пикселях» без экрана не ответить. Откат на
    /// встроенное, то есть на прежнее поведение.
    #[test]
    fn no_screen_means_the_built_in_size() {
        let scale = PickerScale { narrow: (50.0, 80.0), wide: (50.0, 80.0), ..Default::default() };
        assert_eq!(wanted_size(false, false, scale, None), NARROW_SIZE);
        assert_eq!(wanted_size(true, false, scale, None), WIDE_SIZE);
        // Вырожденная сторона экрана — то же самое, и по стороне отдельно.
        let (w, h) = wanted_size(false, false, scale, Some((0.0, 1440.0)));
        assert_eq!(w, NARROW_SIZE.0);
        assert_eq!(h, 1152.0);
    }

    /// Раскладки не путаются: доля, названная узкой, широкого окна не трогает.
    #[test]
    fn each_layout_takes_its_own_share() {
        let screen = (2560.0, 1440.0);
        let scale = PickerScale { narrow: (0.0, 80.0), wide: (0.0, 0.0), ..Default::default() };
        assert_eq!(wanted_size(true, false, scale, Some(screen)), fit_to_screen(WIDE_SIZE, screen));
    }

    /// Названная доля — точка отсчёта шага; фактический размер её не
    /// перебивает: на маке `set_size` асинхронный, и на автоповторе окно ещё
    /// отвечало бы прежним.
    #[test]
    fn resize_step_starts_from_the_set_share() {
        assert_eq!(resized_share(60.0, 999.0, 900.0, 2000.0, 100.0, 1), 65.0);
        assert_eq!(resized_share(60.0, 999.0, 900.0, 2000.0, 100.0, -1), 55.0);
    }

    /// Доля не названа (встроенный размер или пиксели) — отсчёт от того, что на
    /// экране, целыми процентами.
    #[test]
    fn resize_step_without_a_share_starts_from_the_window() {
        assert_eq!(resized_share(0.0, 1400.0, 900.0, 2000.0, 100.0, 1), 75.0);
        assert_eq!(resized_share(1600.0, 1400.0, 900.0, 2000.0, 100.0, -1), 65.0);
        assert_eq!(resized_share(0.0, 1400.0, 900.0, 2560.0, 100.0, 1), 60.0);
    }

    /// Пол — встроенный узкий размер (900×640), а не настроенный: с узким в 95%
    /// высоты широкое окно ходило бы только 95..100, и Alt+↓ не делала бы
    /// ничего.
    #[test]
    fn configured_narrow_size_does_not_floor_the_wide_window() {
        let screen = (2000.0, 1280.0);
        let scale = PickerScale { narrow: (95.0, 95.0), wide: (95.0, 95.0), ..Default::default() };
        assert_eq!(resized_half(scale.wide, (0.0, 0.0), screen, (0, -1)), (95.0, 90.0));
        assert_eq!(resized_half(scale.wide, (0.0, 0.0), screen, (-1, 0)), (90.0, 95.0));
        // 900×640 здесь — это 45% и 50% экрана.
        assert_eq!(resized_half((46.0, 52.0), (0.0, 0.0), screen, (-1, -1)), (45.0, 50.0));
    }

    /// Ширина Alt+→ не выше 99% (слово Стаса), высота — до 100%. Доля 100,
    /// набранная раньше, шагом вниз уходит на 95, а не застревает.
    #[test]
    fn resize_width_stops_at_99_and_height_at_100() {
        let screen = (2000.0, 1280.0);
        assert_eq!(resized_half((97.0, 97.0), (0.0, 0.0), screen, (1, 1)), (99.0, 100.0));
        assert_eq!(resized_half((99.0, 100.0), (0.0, 0.0), screen, (1, 1)), (99.0, 100.0));
        assert_eq!(resized_half((100.0, 100.0), (0.0, 0.0), screen, (1, 0)), (99.0, 100.0));
        assert_eq!(resized_half((100.0, 100.0), (0.0, 0.0), screen, (-1, 0)), (95.0, 100.0));
    }

    /// Рама режима ответов: названная сторона `answers` подменяет ту же сторону
    /// раскладки, в которой окно стоит, ноль оставляет сторону раскладки.
    #[test]
    fn answers_size_overrides_the_current_layout_side_by_side() {
        let screen = Some((2000.0, 1000.0));
        let scale = PickerScale { narrow: (0.0, 80.0), wide: (95.0, 90.0), answers: (60.0, 0.0), ..Default::default() };
        assert_eq!(wanted_size(true, true, scale, screen), (1200.0, 900.0));
        assert_eq!(wanted_size(false, true, scale, screen), (1200.0, 800.0));
        // Ноль по обеим сторонам — рама раскладки как есть.
        let none = PickerScale { answers: (0.0, 0.0), ..scale };
        assert_eq!(wanted_size(true, true, none, screen), wanted_size(true, false, none, screen));
        assert_eq!(wanted_size(false, true, none, screen), wanted_size(false, false, none, screen));
    }

    /// Доля ширины `wide` при показе не уже встроенного узкого окна (900), но и
    /// не шире экрана; высота и пиксели пола не знают.
    #[test]
    fn wide_share_width_never_goes_below_the_narrow_window() {
        let half = PickerScale { wide: (50.0, 50.0), ..Default::default() };
        assert_eq!(wanted_size(true, false, half, Some((1080.0, 1920.0))), (900.0, 960.0));
        assert_eq!(wanted_size(true, false, half, Some((2560.0, 1440.0))), (1280.0, 720.0));
        // Экран уже 900 — не шире экрана.
        assert_eq!(wanted_size(true, false, half, Some((800.0, 600.0))).0, 800.0);
        let px = PickerScale { wide: (500.0, 50.0), ..Default::default() };
        assert_eq!(wanted_size(true, false, px, Some((1080.0, 1920.0))).0, 500.0, "пиксели — как названы");
    }

    /// Доля ширины уже пола: Alt+→ шагает от пола (84% экрана 1080), а не от
    /// названных 50%, — иначе несколько нажатий не меняли бы ничего на экране.
    /// Alt+← долю не переписывает: окно и так на полу, а 50% подогнаны для
    /// широкого монитора.
    #[test]
    fn width_step_starts_from_the_floor_shown() {
        let screen = (1080.0, 1920.0);
        assert_eq!(resized_half((50.0, 50.0), (900.0, 960.0), screen, (1, 0)), (89.0, 50.0));
        assert_eq!(resized_half((50.0, 50.0), (900.0, 960.0), screen, (-1, 0)), (50.0, 50.0));
        assert_eq!(resized_half((50.0, 50.0), (900.0, 960.0), screen, (-1, -1)), (50.0, 45.0), "высота шагает");
        // Доля выше пола уходит на пол и дальше стоит.
        assert_eq!(resized_half((86.0, 50.0), (929.0, 960.0), screen, (-1, 0)), (84.0, 50.0));
        assert_eq!(resized_half((84.0, 50.0), (907.0, 960.0), screen, (-1, 0)), (84.0, 50.0));
        assert_eq!(resized_half((50.0, 50.0), (900.0, 960.0), screen, (0, -1)), (50.0, 45.0), "высота пола не знает");
    }

    /// Тот же пол у доли `answers` — и в узкой раме; узкая доля пола не знает.
    #[test]
    fn answers_share_width_has_the_floor_and_narrow_does_not() {
        let screen = Some((1080.0, 1920.0));
        let scale = PickerScale { narrow: (50.0, 0.0), answers: (50.0, 0.0), ..Default::default() };
        assert_eq!(wanted_size(false, true, scale, screen).0, 900.0);
        assert_eq!(wanted_size(true, true, scale, screen).0, 900.0);
        assert_eq!(wanted_size(false, false, scale, screen).0, 540.0, "pickerSize.narrow не трогается");
        // answers без ширины в узкой раме — ширина узкой, без пола.
        let no_width = PickerScale { answers: (0.0, 50.0), ..scale };
        assert_eq!(wanted_size(false, true, no_width, screen).0, 540.0);
    }

    /// Пустой конфиг: рама ответов 1080 точек на любом экране от 1080 и в обеих
    /// раскладках (а не 900 узкой и не 1400 широкой), слово Стаса 11.12.
    #[test]
    fn answers_width_is_1080_by_default_on_every_screen() {
        let scale = built_in_scale();
        assert_eq!((scale.answers, scale.answers_min, scale.answers_max), ((1080.0, 0.0), 1080.0, 0.0));
        for screen in [(1080.0, 1920.0), (1920.0, 1080.0), (2560.0, 1440.0)] {
            for fullscreen in [false, true] {
                assert_eq!(
                    wanted_size(fullscreen, true, scale, Some(screen)).0, 1080.0,
                    "экран {screen:?}, wide {fullscreen}"
                );
            }
        }
    }

    /// Пиксели ширины ответов зажимаются полным экраном, а не 90%: на экране
    /// 1080 окно ровно 1080 (раньше было 972), на меньшем — по экрану, шире
    /// экрана не бывает. Высота ответов и список по-прежнему идут через `fit_axis`.
    #[test]
    fn answers_pixel_width_fills_the_screen_but_the_height_and_list_keep_the_margin() {
        let scale = built_in_scale();
        assert_eq!(wanted_size(false, true, scale, Some((1080.0, 1920.0))).0, 1080.0);
        assert_eq!(wanted_size(false, true, scale, Some((1000.0, 1920.0))).0, 1000.0);
        // Границы-пиксели тоже: min 1500 на экране 1200 — 1200.
        let wide_min = PickerScale { answers_min: 1500.0, ..scale };
        assert_eq!(wanted_size(true, true, wide_min, Some((1200.0, 1920.0))).0, 1200.0);
        // Высота в пикселях — по-прежнему 90% экрана.
        let tall = PickerScale { answers: (1080.0, 3000.0), ..scale };
        assert_eq!(wanted_size(false, true, tall, Some((1920.0, 1000.0))).1, 900.0);
        // Список: пиксели `wide` зажаты 90%, как и были.
        let list = PickerScale { wide: (1500.0, 0.0), ..Default::default() };
        assert_eq!(wanted_size(true, false, list, Some((1080.0, 1920.0))).0, 972.0);
    }

    /// 1% и 100% снимают границы: ширина прежняя — от раскладки или доли.
    #[test]
    fn answers_bounds_one_and_hundred_mean_no_bound() {
        let free = PickerScale { answers_min: 1.0, answers_max: 100.0, ..Default::default() };
        let screen = Some((2560.0, 1440.0));
        assert_eq!(wanted_size(false, true, free, screen).0, 900.0);
        assert_eq!(wanted_size(true, true, free, screen).0, 1400.0);
        let share = PickerScale { answers: (95.0, 0.0), ..free };
        assert_eq!(wanted_size(true, true, share, screen).0, 2432.0);
    }

    /// Границы разные: ширина идёт между ними, и от раскладки, и по доле.
    #[test]
    fn answers_width_moves_between_the_bounds() {
        let scale = PickerScale { answers_min: 1000.0, answers_max: 1500.0, ..Default::default() };
        let screen = Some((2560.0, 1440.0));
        assert_eq!(wanted_size(false, true, scale, screen).0, 1000.0, "узкая 900 подтянута к min");
        assert_eq!(wanted_size(true, true, scale, screen).0, 1400.0, "широкая 1400 внутри");
        let wide = PickerScale { answers: (80.0, 0.0), ..scale };
        assert_eq!(wanted_size(true, true, wide, screen).0, 1500.0, "доля 2048 сжата до max");
        // Границы задаются и долей экрана: 50% от 2560 — 1280.
        let share = PickerScale { answers_min: 50.0, answers_max: 50.0, ..Default::default() };
        assert_eq!(wanted_size(true, true, share, screen).0, 1280.0);
    }

    /// min > max — побеждает min, как в CSS; `clamp` тут паниковал бы.
    #[test]
    fn answers_min_wins_over_max() {
        let scale = PickerScale { answers_min: 1500.0, answers_max: 1000.0, ..Default::default() };
        assert_eq!(wanted_size(true, true, scale, Some((2560.0, 1440.0))).0, 1500.0);
    }

    /// Границы — про раму ответов: список (`answers == false`) не меняется
    /// вовсе, в узкой и в широкой раскладке.
    #[test]
    fn answers_bounds_do_not_touch_the_list() {
        let screen = Some((2560.0, 1440.0));
        let bounded = built_in_scale();
        let plain = PickerScale::default();
        for fullscreen in [false, true] {
            assert_eq!(wanted_size(fullscreen, false, bounded, screen), wanted_size(fullscreen, false, plain, screen));
        }
    }

    /// Границы читаются из конфига тем же `scale_axis`; ноль и мусор — Default:
    /// у min 1080, у max «границы нет» (0).
    #[test]
    fn answers_bounds_are_read_from_the_config() {
        let conf = serde_json::json!({"pickerSize": {"answers": {"minWidth": 60, "maxWidth": 1400}}});
        let got = picker_scale(&conf);
        assert_eq!((got.answers_min, got.answers_max), (60.0, 1400.0));
        for junk in [serde_json::json!(0), serde_json::json!("x"), serde_json::json!(100.5), serde_json::json!(-5)] {
            let conf = serde_json::json!({"pickerSize": {"answers": {"minWidth": junk, "maxWidth": junk}}});
            let got = picker_scale(&conf);
            assert_eq!((got.answers_min, got.answers_max), (1080.0, 0.0), "{junk}");
        }
    }

    /// Умолчание (1080 точек, min 1080, max нет): Alt+→ на широком экране
    /// расширяет с первого нажатия — от показанной ширины, а не от названных
    /// 1080 пикселей — и пишет долю.
    #[test]
    fn alt_right_widens_the_default_answers_width_from_the_first_press() {
        let scale = built_in_scale();
        let at = |screen: (f64, f64)| resized_answers(scale, true, (1080.0, 900.0), screen, (1, 0)).0;
        assert_eq!(at((2560.0, 1440.0)), 47.0, "1080/2560 = 42% плюс шаг");
        assert_eq!(at((1920.0, 1080.0)), 61.0, "1080/1920 = 56% плюс шаг");
        // Потолок Alt+→ на широком по-прежнему 99%.
        let near = PickerScale { answers: (98.0, 0.0), ..scale };
        assert_eq!(resized_answers(near, true, (2509.0, 900.0), (2560.0, 1440.0), (1, 0)).0, 99.0);
    }

    /// Доля 70% на экране 1080 показана min-ом, 1080: Alt+→ ничего не меняет и в
    /// конфиг не пишет (возвращает прежнее число), Alt+← не уводит уже min.
    #[test]
    fn alt_arrows_leave_the_answers_width_at_min_alone() {
        let screen = (1080.0, 1920.0);
        let actual = (1080.0, 900.0);
        for width in [1080.0, 70.0, 30.0] {
            let scale = PickerScale { answers: (width, 0.0), ..built_in_scale() };
            for dx in [-1, 1] {
                assert_eq!(resized_answers(scale, true, actual, screen, (dx, 0)).0, width, "width {width}, dx {dx}");
            }
        }
        // На широком экране та же доля 70% читается как есть: 1792, и Alt+← её сдвигает.
        let scale = PickerScale { answers: (70.0, 0.0), ..built_in_scale() };
        assert_eq!(resized_answers(scale, true, (1792.0, 900.0), (2560.0, 1440.0), (-1, 0)).0, 65.0);
        // Названная доля, которую min показывает 1080, на широком — отсчёт от показанного.
        let low = PickerScale { answers: (30.0, 0.0), ..built_in_scale() };
        assert_eq!(resized_answers(low, true, (1080.0, 900.0), (2560.0, 1440.0), (1, 0)).0, 47.0);
        assert_eq!(resized_answers(low, true, (1080.0, 900.0), (2560.0, 1440.0), (-1, 0)).0, 30.0, "ниже min не уводит");
    }

    /// Границы раздвинуты — шаг меняет ширину с первого нажатия, даже когда
    /// названная доля лежит за границей и её отсчёт ничего не сдвинул бы.
    #[test]
    fn alt_arrows_step_from_the_first_press_when_the_bounds_are_wide() {
        let screen = (2560.0, 1440.0);
        // Доля 70% (1792) за max 1500: окно 1500, шаг от показанной ширины.
        let scale = PickerScale { answers: (70.0, 0.0), answers_min: 1000.0, answers_max: 1500.0, ..Default::default() };
        let left = resized_answers(scale, true, (1500.0, 900.0), screen, (-1, 0)).0;
        assert_eq!(left, 54.0, "от 1500/2560 = 59% минус шаг");
        // Вправо упирается в max — ничего не пишется.
        assert_eq!(resized_answers(scale, true, (1500.0, 900.0), screen, (1, 0)).0, 70.0);
        // Названной доли нет, ширина от раскладки подтянута min до 1000: шаг от неё.
        let none = PickerScale { answers: (0.0, 0.0), answers_min: 1000.0, answers_max: 1500.0, ..Default::default() };
        let right = resized_answers(none, false, (1000.0, 640.0), screen, (1, 0)).0;
        assert_eq!(right, 44.0, "1000/2560 = 39% плюс шаг, и это уже 1126 в границах");
        // Высота работает как раньше.
        assert_eq!(resized_answers(none, true, (1000.0, 720.0), screen, (0, 1)).1, 55.0);
    }

    /// `pickerSize.answers` читается тем же правилом, что и две другие половины.
    #[test]
    fn answers_half_is_read_from_the_config() {
        let conf = serde_json::json!({"pickerSize": {"answers": {"width": 70, "height": 1400}}});
        assert_eq!(picker_scale(&conf).answers, (70.0, 1400.0));
        // Пустой конфиг: ширина — Default 1080 точек, высота — от раскладки.
        assert_eq!(picker_scale(&serde_json::json!({})).answers, (1080.0, 0.0));
    }

    /// Сверху — весь экран, снизу — пол (900 из 2000 это 45%).
    #[test]
    fn resize_step_stops_at_the_screen_and_the_narrow_window() {
        assert_eq!(resized_share(98.0, 0.0, 900.0, 2000.0, 100.0, 1), 100.0);
        assert_eq!(resized_share(47.0, 0.0, 900.0, 2000.0, 100.0, -1), 45.0);
        assert_eq!(resized_share(45.0, 0.0, 900.0, 2000.0, 100.0, -1), 45.0);
        // Дробный порог округляется вверх: 900 из 1920 это 46,9%.
        assert_eq!(resized_share(50.0, 0.0, 900.0, 1920.0, 100.0, -1), 47.0);
    }

    /// Доля уже меньше пола (набрана в настройках) — «уже» её не
    /// растягивает до порога: клавиша не должна двигать окно против стрелки.
    #[test]
    fn resize_step_never_moves_against_the_arrow() {
        assert_eq!(resized_share(30.0, 0.0, 900.0, 2000.0, 100.0, -1), 30.0);
        assert_eq!(resized_share(30.0, 0.0, 900.0, 2000.0, 100.0, 1), 35.0);
    }

    /// Экран меньше пола: порог выше 100%, и `clamp` с `min > max`
    /// уронил бы приложение.
    #[test]
    fn resize_step_survives_a_screen_smaller_than_the_narrow_window() {
        assert_eq!(resized_share(0.0, 900.0, 900.0, 800.0, 100.0, -1), 100.0);
        assert_eq!(resized_share(0.0, 900.0, 900.0, 800.0, 100.0, 1), 100.0);
    }

    /// Зажимается каждая сторона своя: экран ниже желаемого, но шире, обязан
    /// урезать только высоту. Считай мы по одной стороне, широкий режим на
    /// низком широком мониторе терял бы ширину ни за что.
    #[test]
    fn axes_are_clamped_independently() {
        let (w, h) = fit_to_screen(WIDE_SIZE, (3440.0, 800.0));
        assert_eq!(w, WIDE_SIZE.0);
        assert!(h < 800.0, "высота {h} не зажалась под экран 800");
    }

    /// Размер и место считаются от одного и того же — рабочей области. От полного
    /// экрана 99% ширины уходили под панель задач сбоку.
    #[test]
    fn the_size_comes_from_the_work_area() {
        let src = include_str!("main.rs").split_once("#[cfg(test)]\nmod tests {").unwrap().0;
        let body = src.split_once("fn monitor_logical_size(").unwrap().1.split_once("\n}").unwrap().0;
        assert!(body.contains("monitor.work_area().size"));
        assert!(!body.contains("monitor.size()"));
    }

    /// Тот самый мак: рабочая область 1415×923 при масштабе 2 и Dock слева
    /// (её начало по x — 55), широкое окно после зажима — 1323×860.4
    /// логических. Окно обязано встать посреди рабочей области, а не там, где
    /// его оставил прежний размер: при `center()` намеряно было 312 по левому
    /// краю — центровка считала ширину узкого окна.
    #[test]
    fn a_window_lands_in_the_middle_of_the_work_area() {
        // Рабочая область в физических точках — такой её и отдаёт монитор.
        let x = center_axis(1323.0, 2.0, 110, 2830);
        let y = center_axis(860.4, 2.0, 66, 1846);
        assert_eq!(x, 110 + (2830 - 2646) / 2, "левый край: {x}");
        assert_eq!(y, 66 + (1846 - 1721) / 2, "верхний край: {y}");
    }

    /// Начало рабочей области — не всегда ноль: второй монитор стоит правее
    /// первого, и окно обязано встать посреди своего, а не первого.
    #[test]
    fn the_second_monitor_starts_where_it_starts() {
        assert_eq!(center_axis(900.0, 1.0, 1920, 1920), 1920 + 510);
    }

    /// Окно шире рабочей области прижимается к её началу. Отрицательная доля
    /// увела бы его за левый край экрана, где ни мышью не достать, ни увидеть,
    /// — а окно у нас без декораций, подвинуть его нечем.
    #[test]
    fn a_window_wider_than_the_screen_stays_at_the_edge() {
        assert_eq!(center_axis(1400.0, 1.0, 0, 1000), 0);
        assert_eq!(center_axis(1400.0, 1.0, 55, 1000), 55);
    }

    /// Вырожденный масштаб — «монитор не назвался», а не «окно нулевого
    /// размера»: `as i64` от NaN даёт нуль, и окно уехало бы в угол рабочей
    /// области, будто ширины у него нет вовсе.
    #[test]
    fn a_degenerate_scale_does_not_shrink_the_window_to_a_point() {
        let sane = center_axis(900.0, 1.0, 0, 1920);
        assert_eq!(center_axis(900.0, f64::NAN, 0, 1920), sane);
        assert_eq!(center_axis(900.0, 0.0, 0, 1920), sane);
        assert_eq!(center_axis(900.0, -2.0, 0, 1920), sane);
    }

    /// Умолчание — главный монитор: место окна должно быть одним и тем же от
    /// открытия к открытию. То же правило, что и у `normalizeConfig` на
    /// странице (`frontend-src/config-shape.js`): разойдись они, галка в окне
    /// настроек обещала бы одно, а окно вставало бы по другому.
    #[test]
    fn the_picker_opens_on_the_main_display_by_default() {
        assert!(!show_on_active_display(&serde_json::json!({})));
        assert!(!show_on_active_display(&serde_json::json!({"showOnActiveDisplay": null})));
        assert!(!show_on_active_display(&serde_json::json!({"showOnActiveDisplay": "yes"})));
    }

    #[test]
    fn the_active_display_flag_is_taken_as_is() {
        assert!(show_on_active_display(&serde_json::json!({"showOnActiveDisplay": true})));
        assert!(!show_on_active_display(&serde_json::json!({"showOnActiveDisplay": false})));
    }

    /// Вторая галка живёт своим ключом и умолчание у неё то же — «ставит окна
    /// тот, кто ставил всегда».
    #[test]
    fn sessions_open_where_they_opened_by_default() {
        assert!(!open_on_active_display(&serde_json::json!({})));
        assert!(!open_on_active_display(&serde_json::json!({"openOnActiveDisplay": null})));
        assert!(!open_on_active_display(&serde_json::json!({"openOnActiveDisplay": "yes"})));
        assert!(open_on_active_display(&serde_json::json!({"openOnActiveDisplay": true})));
    }

    /// Галки независимы, и это проверяется прямо: они стоят рядом в окне
    /// настроек и отвечают на похожие вопросы, но одна про окно списка, другая
    /// про окно терминала. Свяжи их кто-нибудь потом — ошибку было бы видно
    /// только глазами и только на машине с двумя мониторами.
    #[test]
    fn the_two_display_flags_do_not_touch_each_other() {
        let shown_only = serde_json::json!({"showOnActiveDisplay": true});
        assert!(show_on_active_display(&shown_only));
        assert!(!open_on_active_display(&shown_only));

        let opened_only = serde_json::json!({"openOnActiveDisplay": true});
        assert!(!show_on_active_display(&opened_only));
        assert!(open_on_active_display(&opened_only));
    }

    // Ctrl на строке списка главнее выключенной галки: она отвечает на вопрос
    // «как открывать всегда», а модификатор — «как открыть вот эту». Без
    // курсора просьба уехала бы обычной, и окно встало бы в запомненный слот —
    // ровно то, о чём человек попросил не делать.
    #[test]
    fn ctrl_asks_for_the_cursor_with_the_checkbox_off() {
        let off = serde_json::json!({});
        assert!(!wants_cursor(&off, false));
        assert!(wants_cursor(&off, true));
        let on = serde_json::json!({"openOnActiveDisplay": true});
        assert!(wants_cursor(&on, false));
        assert!(wants_cursor(&on, true));
    }

    /// Рама окна ввода задачи: своя половина `pickerSize.ask`, умолчание 1080;
    /// рама ответов её не меняет.
    #[test]
    fn the_ask_frame_reads_its_own_half() {
        let screen = Some((2560.0, 1440.0));
        assert_eq!(ask_width(built_in_scale(), screen), 1080.0);
        let conf = serde_json::json!({"pickerSize": {"ask": {"width": 900, "minWidth": 1}}});
        assert_eq!(ask_width(picker_scale(&conf), screen), 900.0);
        let conf = serde_json::json!({"pickerSize": {"answers": {"width": 1400}}});
        assert_eq!(ask_width(picker_scale(&conf), screen), 1080.0);
        assert_eq!(ask_width(built_in_scale(), Some((900.0, 700.0))), 900.0);
    }

    /// Высота окна ввода — от текста, но не выше 70% экрана.
    #[test]
    fn the_ask_height_stops_at_70_percent() {
        assert_eq!(ask_height(600.0, 1000.0), 600.0);
        assert_eq!(ask_height(900.0, 1000.0), 700.0);
        assert_eq!(ask_height(900.0, 0.0), 900.0, "экран неизвестен — не зажимаем");
    }

    /// Alt+→ в окне ввода пишет `pickerSize.ask.width`, и только его.
    #[test]
    fn alt_arrows_in_ask_write_the_ask_width() {
        let screen = (2560.0, 1440.0);
        let (next, patch) = resize_step(built_in_scale(), Win::Ask, false, (1080.0, 200.0), screen, (1, 1));
        let width = patch["ask"]["width"].as_u64().unwrap();
        assert!((43..=99).contains(&width), "{width}");
        assert!(patch["ask"].get("height").is_none());
        assert_eq!(patch.as_object().unwrap().len(), 1);
        assert_eq!(next.answers, built_in_scale().answers);
        assert!(ask_width(next, Some(screen)) > 1080.0);
    }

    /// Показанному окну размер ставится на месте: `^F` на открытом пикере
    /// обязан сработать тем же нажатием, а не ждать следующего показа.
    #[test]
    fn a_shown_window_gets_the_size_at_once() {
        let mut req = SizeRequest::default();
        assert_eq!(req.asked(Win::Picker, true, true, false), Some(true));
    }

    /// Скрытому — не ставится вовсе: `set_size` по невыведенному окну на macOS
    /// растягивает его от прежнего угла, а просьба со страницы при загрузке
    /// приходит именно по такому окну. Режим при этом обязан запомниться —
    /// геометрию по нему посчитает `show_window`.
    #[test]
    fn a_hidden_window_remembers_the_mode_instead() {
        let mut req = SizeRequest::default();
        assert_eq!(req.asked(Win::Picker, true, false, false), None);
        assert_eq!(req.fullscreen, true);
    }

    /// Просьбы к скрытому окну накапливаются последней: страница может
    /// перечитать `ui.json` дважды (загрузка и `ui-changed`), и на показе
    /// действует тот режим, который она назвала последним.
    #[test]
    fn the_last_request_to_a_hidden_window_wins() {
        let mut req = SizeRequest::default();
        assert_eq!(req.asked(Win::Picker, true, false, false), None);
        assert_eq!(req.asked(Win::Picker, false, false, false), None);
        assert_eq!(req.fullscreen, false);
    }

    /// Показ геометрию ставит всегда, а не по отложенной просьбе, — значит
    /// запомненный режим её переживает: второе открытие подряд обязано открыть
    /// пикер той же раскладкой, что и первое.
    #[test]
    fn the_mode_survives_a_show() {
        let mut req = SizeRequest::default();
        req.asked(Win::Picker, true, false, false);
        assert_eq!(req.fullscreen, true, "показ режима не съедает");
    }

    /// Раскладку списка называет только он сам: у `ask` и `answers` лежит копия с
    /// прошлого их показа, и запомненная она перебивала бы `^F`, нажатый после.
    #[test]
    fn only_the_list_window_names_the_layout() {
        let mut req = SizeRequest::default();
        req.asked(Win::Picker, true, false, false);
        assert_eq!(req.asked(Win::Ask, false, true, false), Some(true));
        assert_eq!(req.asked(Win::Answers, false, false, false), None);
        assert!(req.fullscreen);
    }

    /// Хоткей, гасящий окно, переднее окно не запоминает: при открытом пикере
    /// впереди он сам, и кадр не должен уйти с его `hwnd` на следующий показ.
    #[test]
    fn hide_does_not_keep_foreground() {
        assert_eq!(remember_foreground(Toggle::Hide, Some(4242)), None);
        assert_eq!(remember_foreground(Toggle::Show, Some(4242)), Some(4242));
        assert_eq!(remember_foreground(Toggle::Raise, Some(4242)), Some(4242));
        assert_eq!(remember_foreground(Toggle::Show, None), None);
    }

    /// Вырожденный экран — это «монитор не назвался», а не «экран нулевой».
    /// Отдай мы тут долю такого экрана, окно схлопнулось бы в точку или ушло в
    /// отрицательный размер, и пикер пропал бы с глаз без единой ошибки.
    #[test]
    fn degenerate_screen_falls_back_to_the_wanted_size() {
        assert_eq!(fit_to_screen(WIDE_SIZE, (0.0, 0.0)), WIDE_SIZE);
        assert_eq!(fit_to_screen(WIDE_SIZE, (-1920.0, -1080.0)), WIDE_SIZE);
        assert_eq!(fit_to_screen(WIDE_SIZE, (f64::NAN, f64::NAN)), WIDE_SIZE);
        // Одна сторона известна, другая нет — зажимается только известная.
        let (w, h) = fit_to_screen(WIDE_SIZE, (1000.0, 0.0));
        assert!(w < 1000.0, "известная сторона обязана зажаться: {w}");
        assert_eq!(h, WIDE_SIZE.1);
    }

    /// Две просьбы к трекерам сессии делят одно тело, и разнятся только
    /// адресом: перепутай плечи в `SessionAsk` — Shift+клик отматывал бы
    /// «просмотрено» вместо того, чтобы гасить кнопку окна. Маршрут виден в
    /// тексте отказа по кривому адресу, без похода в сеть.
    #[test]
    fn each_session_ask_goes_to_its_own_route() {
        for (ask, route, command) in [
            (super::SessionAsk::Unread, "/claude-wt/session-unread", "unread_session"),
            (super::SessionAsk::Seen, "/claude-wt/session-seen", "seen_session"),
        ] {
            assert_eq!(
                ask.http("bad", "id"),
                Err(format!("manager address is malformed: bad (route {route})")),
            );
            assert_eq!(ask.command(), command);
        }
    }

    /// Успешная отправка `cache_warn_send` (с `wakes` snooze) сразу будит опрос
    /// трея `tray_unread::Wake`, чтобы счётчик трея и `closed-waiting` не ждали
    /// пятисекундного такта.
    #[test]
    fn cache_warn_send_rings_tray_wake() {
        let src = include_str!("main.rs");
        let body = src
            .split_once("async fn cache_warn_send(")
            .expect("cache_warn_send пропала")
            .1
            .split_once("\n/// ")
            .expect("конец cache_warn_send не найден")
            .0;
        assert!(body.contains("tray_unread::Wake"), "cache_warn_send не берёт Wake");
        assert!(body.contains("wake.ring()"), "cache_warn_send не будит опрос трея");
    }
}
