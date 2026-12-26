//! Число непрочитанных сессий на иконке трея.
//!
//! Иконку и подсказку ставит одно место — `TrayLook`: свои половины ему
//! сообщают сторож MQTT и опрос менеджера.

use std::sync::Mutex;
use std::time::Duration;

use tauri::image::Image;
use tauri::tray::TrayIconId;
use tauri::{Emitter, Manager};

use crate::mqtt_status::{self, Link};

/// Такт опроса менеджера.
const EVERY: Duration = Duration::from_secs(5);

const ORANGE: [u8; 4] = [0xFF, 0x98, 0x00, 0xFF];
const INK: [u8; 4] = [0x20, 0x14, 0x00, 0xFF];

/// Два цвета самого значка: на тёмной панели и на светлой.
const WHITE: [u8; 3] = [0xFF, 0xFF, 0xFF];
const BLACK: [u8; 3] = [0x1F, 0x1F, 0x1F];

/// Цвет значка: выбор из настроек, при `system` — по цвету панели задач.
fn ink(color: &str, light_panel: bool) -> [u8; 3] {
    match color {
        "white" => WHITE,
        "black" => BLACK,
        _ if light_panel => BLACK,
        _ => WHITE,
    }
}

/// Перекрасить значок целиком, прозрачность оставить.
fn tint(rgba: &[u8], ink: [u8; 3]) -> Vec<u8> {
    let mut out = rgba.to_vec();
    for pixel in out.chunks_exact_mut(4) {
        pixel[..3].copy_from_slice(&ink);
    }
    out
}

/// Светлая ли панель задач. `SystemUsesLightTheme`, а не `AppsUseLightTheme`:
/// тот про окна. Нет значения или оно не читается — тёмная.
#[cfg(windows)]
fn light_panel() -> bool {
    use windows::core::w;
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};

    let mut value = 0u32;
    let mut size = std::mem::size_of::<u32>() as u32;
    let status = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            w!(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"),
            w!("SystemUsesLightTheme"),
            RRF_RT_REG_DWORD,
            None,
            Some((&mut value as *mut u32).cast()),
            Some(&mut size),
        )
    };
    status.is_ok() && value == 1
}

/// На маке шаблонную картинку красит система, на Linux выбор делает человек.
#[cfg(not(windows))]
fn light_panel() -> bool {
    false
}

/// Цифры 7×11 от `1` до `9` и `9+` (9×9: крупнее в круг не входит).
const DIGITS: [[&str; 11]; 9] = [
    [
        "0001100", "0011100", "0111100", "1101100", "0001100", "0001100",
        "0001100", "0001100", "0001100", "0111111", "0111111",
    ],
    [
        "0111110", "1111111", "1100011", "0000011", "0000011", "0000110",
        "0001100", "0011000", "0110000", "1111111", "1111111",
    ],
    [
        "0111110", "1111111", "1100011", "0000011", "0011110", "0011110",
        "0000011", "0000011", "1100011", "1111111", "0111110",
    ],
    [
        "0000110", "0001110", "0011110", "0011110", "0110110", "0110110",
        "1100110", "1111111", "1111111", "0000110", "0000110",
    ],
    [
        "1111111", "1111111", "1100000", "1100000", "1111110", "1111111",
        "0000011", "0000011", "1100011", "1111111", "0111110",
    ],
    [
        "0111110", "1111111", "1100011", "1100000", "1111110", "1111111",
        "1100011", "1100011", "1100011", "1111111", "0111110",
    ],
    [
        "1111111", "1111111", "0000011", "0000011", "0000110", "0000110",
        "0001100", "0001100", "0011000", "0011000", "0011000",
    ],
    [
        "0111110", "1111111", "1100011", "1100011", "0111110", "0111110",
        "1100011", "1100011", "1100011", "1111111", "0111110",
    ],
    [
        "0111110", "1111111", "1100011", "1100011", "1100011", "1111111",
        "0111111", "0000011", "1100011", "1111111", "0111110",
    ],
];
const NINE_PLUS: [&str; 9] = [
    "011100000", "111110000", "110110000", "110110010", "111110111",
    "011110010", "000110000", "111110000", "011100000",
];

/// Диск с прозрачным кольцом на сетке 16×16: пиксель картинки другого размера
/// берёт свою клетку, расстояние — от центра клетки. `paint` называет цвет
/// клетки внутри диска.
pub fn disc(
    out: &mut [u8],
    width: u32,
    height: u32,
    center: (f32, f32),
    radius: f32,
    ring: f32,
    paint: impl Fn(u32, u32) -> [u8; 4],
) {
    for y in 0..height {
        for x in 0..width {
            let (gx, gy) = (x * 16 / width, y * 16 / height);
            let d = (gx as f32 + 0.5 - center.0).hypot(gy as f32 + 0.5 - center.1);
            let i = ((y * width + x) * 4) as usize;
            if d <= radius {
                out[i..i + 4].copy_from_slice(&paint(gx, gy));
            } else if d <= radius + ring {
                out[i + 3] = 0;
            }
        }
    }
}

/// Значок с числом: оранжевый диск в правом нижнем углу, в нём тёмная цифра.
/// Ноль — картинка без изменений.
pub fn badge(rgba: &[u8], width: u32, height: u32, count: usize) -> Vec<u8> {
    let mut out = rgba.to_vec();
    if count == 0 {
        return out;
    }
    let (glyph, left, top): (&[&str], u32, u32) = match DIGITS.get(count - 1) {
        Some(digit) => (digit, 6, 4),
        None => (&NINE_PLUS, 5, 5),
    };
    disc(&mut out, width, height, (9.5, 9.5), 6.5, 1.0, |x, y| {
        let row = y.checked_sub(top).and_then(|y| glyph.get(y as usize));
        let bit = row.zip(x.checked_sub(left)).and_then(|(row, x)| row.as_bytes().get(x as usize));
        if bit == Some(&b'1') { INK } else { ORANGE }
    });
    out
}

/// Значок своим цветом и обе метки поверх: число, потом точка обрыва связи.
fn compose(rgba: &[u8], width: u32, height: u32, ink: [u8; 3], count: usize, link: &Link) -> Vec<u8> {
    let out = badge(&tint(rgba, ink), width, height, count);
    if link.badged() {
        mqtt_status::badge(&out, width, height)
    } else {
        out
    }
}

pub fn tooltip(count: usize, link: &Link) -> String {
    let mut text = "ccfzf-picker".to_string();
    if count > 0 {
        let plural = if count == 1 { "" } else { "s" };
        text.push_str(&format!(" — {count} unread session{plural}"));
    }
    if let Link::Down(reason) = link {
        text.push_str(&format!(" — MQTT disconnected: {reason}"));
    }
    text
}

/// Из чего складывается вид значка.
struct Look {
    count: usize,
    link: Link,
    /// Выбор `trayIconColor` из настроек.
    color: &'static str,
    light_panel: bool,
}

/// Вид иконки трея. Всё, что его меняет, под одним замком, и перерисовка идёт
/// под ним же: иначе такт одного потока мог бы поставить картинку без метки другого.
///
/// Самого значка тут нет, только id: `app.exit` роняет лишь ссылку из
/// `resources_table`, и копия в состоянии оставила бы мёртвый значок в трее
/// Windows. Значок берётся на главном потоке, чтобы и временная копия не жила
/// на фоновом в момент выхода.
pub struct TrayLook {
    app: tauri::AppHandle,
    id: TrayIconId,
    plain: Image<'static>,
    state: Mutex<Look>,
}

impl TrayLook {
    pub fn new(app: tauri::AppHandle, id: TrayIconId, plain: Image<'static>) -> Self {
        let look = Look { count: 0, link: Link::Connecting, color: "system", light_panel: false };
        TrayLook { app, id, plain, state: Mutex::new(look) }
    }

    pub fn set_link(&self, link: Link) {
        let mut state = self.state.lock().unwrap();
        state.link = link;
        self.draw(&state);
    }

    pub fn set_count(&self, count: usize) {
        let mut state = self.state.lock().unwrap();
        state.count = count;
        self.draw(&state);
    }

    pub fn set_color(&self, color: &'static str) {
        let mut state = self.state.lock().unwrap();
        state.color = color;
        self.draw(&state);
    }

    pub fn set_light_panel(&self, light: bool) {
        let mut state = self.state.lock().unwrap();
        state.light_panel = light;
        self.draw(&state);
    }

    fn draw(&self, look: &Look) {
        let Look { count, link, color, light_panel } = look;
        let (width, height) = (self.plain.width(), self.plain.height());
        let rgba = compose(self.plain.rgba(), width, height, ink(color, *light_panel), *count, link);
        // Шаблонную картинку мак красит сам, выбранный цвет остаётся как есть.
        // Windows и Linux флаг не замечают.
        let template = *color == "system";
        let tip = tooltip(*count, link);
        let (app, id) = (self.app.clone(), self.id.clone());
        let _ = self.app.run_on_main_thread(move || {
            let Some(tray) = app.tray_by_id(&id) else { return };
            let _ = tray.set_tooltip(Some(tip));
            // Шаблонность заново вместе с картинкой: на маке новая картинка иначе
            // пришла бы цветной, и белый глиф пропал бы на светлой строке меню.
            let _ = tray.set_icon_with_as_template(Some(Image::new_owned(rgba, width, height)), template);
        });
    }
}

/// Непрочитанные сессии кадра — `id` из `waiting`, порядок менеджера (самая
/// давняя первая).
pub fn ids_of(frame: &serde_json::Value) -> Vec<String> {
    frame["waiting"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|entry| entry["id"].as_str())
        .filter(|id| !id.is_empty())
        .map(str::to_string)
        .collect()
}

/// id самозакрытых сессий (`closed`) из `waiting`: у пикера это группа `Closed`
/// и слагаемое счётчика ждущих.
pub fn closed_of(frame: &serde_json::Value) -> Vec<String> {
    frame["waiting"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|e| e["closed"] == true)
        .filter_map(|e| e["id"].as_str())
        .map(str::to_string)
        .collect()
}

/// id непрочитанных с последнего опроса — клик по иконке берёт их отсюда и
/// запроса не ждёт.
#[derive(Default)]
pub struct Unread(pub Mutex<Vec<String>>);

impl Unread {
    pub fn oldest(&self) -> Option<String> {
        self.0.lock().unwrap().first().cloned()
    }
}

/// Что делает левый клик по иконке при `trayClickAction: sessions`.
#[derive(Debug, PartialEq)]
pub enum TrayTarget {
    Picker,
    CloseAnswers,
    Answers(String),
}

/// `*_active` — окно открыто в глазах человека: видно и в фокусе либо погасло
/// только что. `just_opened` — клик по иконке только что открыл Answer: это
/// второй клик двойного щелчка. Его нажатие само уводит фокус и с `hideOnBlur`
/// гасит открытое, поэтому окно открывается снова.
pub fn target(just_opened: bool, picker_active: bool, answers_active: bool, oldest: Option<String>) -> TrayTarget {
    match oldest {
        Some(id) if just_opened || !(picker_active || answers_active) => TrayTarget::Answers(id),
        _ if answers_active => TrayTarget::CloseAnswers,
        _ => TrayTarget::Picker,
    }
}

/// Спрашивать менеджера своей машины о непрочитанных. Просмотренные не
/// считаются, что бы ни стояло в `answersIncludeSeen`. Отказ — это ноль, а не
/// прежнее число.
pub fn spawn(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        let mut shown = 0;
        let mut answering = true;
        let mut light = false;
        loop {
            // До проверок ниже: тема меняется и при спящем опросе, и у
            // отошедшего человека.
            let now = light_panel();
            if now != light {
                light = now;
                app.state::<TrayLook>().set_light_panel(light);
            }
            // Адрес менеджера приходит с первым опросом списка: до него
            // спрашивать некого, и это не отказ.
            if app.state::<crate::poller::Poller>().snapshot()["state"].is_null() {
                std::thread::sleep(Duration::from_secs(1));
                continue;
            }
            if !crate::user_idle::away(crate::poller::AWAY_AFTER) {
                let frame = crate::manager_answers::endpoint_now(&app.state::<crate::poller::Poller>())
                    .and_then(|http| crate::manager_answers::waiting(&http));
                // В журнал — только смена, а не строка на каждый такт.
                if frame.is_ok() != answering {
                    answering = frame.is_ok();
                    match &frame {
                        Ok(_) => ccfzf_log!("unread count: the manager answers again"),
                        Err(e) => ccfzf_log!("unread count: {e}"),
                    }
                }
                // Каждый такт, а не по смене: страница могла подписаться позже.
                let closed = frame.as_ref().map(closed_of).unwrap_or_default();
                let _ = app.emit_to(crate::Win::Picker.label(), "closed-waiting", closed);
                let ids = frame.map(|f| ids_of(&f)).unwrap_or_default();
                let count = ids.len();
                *app.state::<Unread>().0.lock().unwrap() = ids;
                if count != shown {
                    shown = count;
                    app.state::<TrayLook>().set_count(count);
                }
            }
            std::thread::sleep(EVERY);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mqtt_status::Link;

    const ORANGE: [u8; 4] = [0xFF, 0x98, 0x00, 0xFF];
    const INK: [u8; 4] = [0x20, 0x14, 0x00, 0xFF];

    fn white(side: u32) -> Vec<u8> {
        vec![0xFF; (side * side * 4) as usize]
    }

    fn pixel(rgba: &[u8], side: u32, x: u32, y: u32) -> [u8; 4] {
        let i = ((y * side + x) * 4) as usize;
        [rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]]
    }

    /// `app.exit` роняет только ссылку из `resources_table`: копия `TrayIcon` в
    /// состоянии оставила бы мёртвый значок в трее Windows. Сторож текстовый:
    /// значок без настоящего приложения не построить.
    #[test]
    fn tray_look_keeps_no_icon_handle() {
        let src = include_str!("tray_unread.rs");
        let body = src.split_once("pub struct TrayLook {").expect("TrayLook пропал").1;
        let body = body.split_once('}').expect("поля не закрыты").0;
        assert!(!body.replace("TrayIconId", "").contains("TrayIcon"), "TrayLook держит значок");
    }

    #[test]
    fn no_unread_leaves_the_icon_alone() {
        assert_eq!(badge(&white(16), 16, 16, 0), white(16));
    }

    #[test]
    fn badge_puts_an_orange_disc_in_the_lower_right_corner() {
        let out = badge(&white(16), 16, 16, 1);
        assert_eq!(pixel(&out, 16, 9, 15), ORANGE);
        assert_eq!(pixel(&out, 16, 1, 1), [0xFF; 4]);
    }

    #[test]
    fn badge_draws_the_digit() {
        let out = badge(&white(16), 16, 16, 1);
        assert_eq!(pixel(&out, 16, 9, 4), INK);
        assert_eq!(pixel(&out, 16, 9, 14), INK);
        assert_eq!(pixel(&out, 16, 6, 4), ORANGE);
    }

    #[test]
    fn every_glyph_fits_the_disc() {
        let glyphs = DIGITS.iter().map(|d| &d[..]).chain([&NINE_PLUS[..]]);
        for (count, glyph) in (1..).zip(glyphs) {
            let out = badge(&white(16), 16, 16, count);
            let inked = out.chunks(4).filter(|p| *p == INK).count();
            let ones = glyph.iter().flat_map(|row| row.bytes()).filter(|b| *b == b'1').count();
            assert_eq!(inked, ones, "{count}");
        }
    }

    #[test]
    fn ten_and_more_read_as_nine_plus() {
        let w = white(16);
        assert_eq!(badge(&w, 16, 16, 10), badge(&w, 16, 16, 250));
        assert_ne!(badge(&w, 16, 16, 9), badge(&w, 16, 16, 10));
    }

    #[test]
    fn badge_scales_with_the_icon() {
        let out = badge(&white(32), 32, 32, 1);
        assert_eq!(pixel(&out, 32, 18, 30), ORANGE);
    }

    #[test]
    fn number_and_broken_link_are_both_on_the_icon() {
        let out = compose(&white(16), 16, 16, WHITE, 3, &Link::Down("timeout".into()));
        assert_eq!(pixel(&out, 16, 9, 15), ORANGE);
        assert_eq!(pixel(&out, 16, 13, 2), [0xE5, 0x39, 0x35, 0xFF]);
        assert_eq!(compose(&white(16), 16, 16, WHITE, 0, &Link::Connected), white(16));
    }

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

    #[test]
    fn tooltip_names_the_count() {
        let down = Link::Down("timeout".into());
        assert_eq!(tooltip(0, &Link::Connected), "ccfzf-picker");
        assert_eq!(tooltip(1, &Link::Connected), "ccfzf-picker — 1 unread session");
        assert_eq!(tooltip(3, &Link::Connected), "ccfzf-picker — 3 unread sessions");
        assert_eq!(tooltip(3, &down), "ccfzf-picker — 3 unread sessions — MQTT disconnected: timeout");
        assert_eq!(tooltip(0, &down), "ccfzf-picker — MQTT disconnected: timeout");
    }

    #[test]
    fn ids_of_keeps_the_managers_order() {
        let frame = serde_json::json!({ "waiting": [{ "id": "a", "name": "x" }, { "id": "b", "name": "y" }] });
        assert_eq!(ids_of(&frame), ["a", "b"]);
    }

    #[test]
    fn closed_of_lists_the_closed_ids() {
        let frame = serde_json::json!({ "waiting": [{ "id": "a" }, { "id": "b", "closed": true }, { "id": "c", "closed": true }] });
        assert_eq!(closed_of(&frame), ["b", "c"]);
        // Менеджер прежней версии поля не шлёт.
        assert!(closed_of(&serde_json::json!({ "waiting": [{ "id": "a" }] })).is_empty());
        assert!(closed_of(&serde_json::Value::Null).is_empty());
    }

    #[test]
    fn ids_of_reads_a_frame_without_the_list_as_empty() {
        for frame in [serde_json::json!({}), serde_json::json!({ "waiting": 3 }), serde_json::Value::Null] {
            assert!(ids_of(&frame).is_empty(), "{frame}");
        }
    }

    #[test]
    fn ids_of_skips_an_entry_without_an_id() {
        let frame = serde_json::json!({ "waiting": [{ "name": "x" }, { "id": "" }, { "id": "b" }] });
        assert_eq!(ids_of(&frame), ["b"]);
    }

    #[test]
    fn target_of_a_click_with_nothing_open() {
        let a = Some("a".to_string());
        assert_eq!(target(false, false, false, a), TrayTarget::Answers("a".into()));
        assert_eq!(target(false, false, false, None), TrayTarget::Picker);
    }

    #[test]
    fn target_closes_the_window_that_is_open() {
        let a = Some("a".to_string());
        // Повторный клик гасит список, а не уводит в ответы.
        assert_eq!(target(false, true, false, a.clone()), TrayTarget::Picker);
        assert_eq!(target(false, false, true, None), TrayTarget::CloseAnswers);
        assert_eq!(target(false, false, true, a), TrayTarget::CloseAnswers);
    }

    #[test]
    fn target_of_the_second_click_of_a_double_click_keeps_answers() {
        let a = Some("a".to_string());
        assert_eq!(target(true, false, true, a), TrayTarget::Answers("a".into()));
    }
}
