//! Число непрочитанных сессий на иконке трея.
//!
//! Иконку и подсказку ставит одно место — `TrayLook`: что рисовать, ему
//! сообщают опрос менеджера и настройки.

use std::sync::mpsc::{sync_channel, Receiver, SyncSender};
use std::sync::Mutex;
use std::time::Duration;

use tauri::image::Image;
use tauri::tray::TrayIconId;
use tauri::{Emitter, Manager};


/// Такт опроса менеджера.
const EVERY: Duration = Duration::from_secs(5);

/// Будильник опроса: после отправки ответа число на значке не ждёт такта.
/// Буфер в один сигнал — пришедший, пока поток в запросе, не теряется, а
/// несколько подряд дают один такт.
pub struct Wake(SyncSender<()>);

impl Wake {
    pub fn ring(&self) {
        let _ = self.0.try_send(());
    }
}

fn alarm() -> (Wake, Receiver<()>) {
    let (tx, rx) = sync_channel(1);
    (Wake(tx), rx)
}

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

/// Значок своим цветом и число поверх.
fn compose(rgba: &[u8], width: u32, height: u32, ink: [u8; 3], count: usize) -> Vec<u8> {
    badge(&tint(rgba, ink), width, height, count)
}

pub fn tooltip(count: usize) -> String {
    let mut text = "ccfzf-picker".to_string();
    if count > 0 {
        let plural = if count == 1 { "" } else { "s" };
        text.push_str(&format!(" — {count} unread session{plural}"));
    }
    text
}

/// Из чего складывается вид значка.
struct Look {
    count: usize,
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
        let look = Look { count: 0, color: "system", light_panel: false };
        TrayLook { app, id, plain, state: Mutex::new(look) }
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
        let Look { count, color, light_panel } = look;
        let (width, height) = (self.plain.width(), self.plain.height());
        let rgba = compose(self.plain.rgba(), width, height, ink(color, *light_panel), *count);
        // Шаблонную картинку мак красит сам, выбранный цвет остаётся как есть.
        // Windows и Linux флаг не замечают.
        let template = *color == "system";
        let tip = tooltip(*count);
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

/// Скрытая сессия, на чьём первом ответе Answer открывается сам (кнопка `answer`
/// окна Ask).
pub struct FirstAnswer {
    name: String,
    /// Из снимка поллера: сессию могли переименовать до первого ответа.
    id: Option<String>,
    /// Когда она впервые ответила или спросила — по часам её хуков.
    answered: Option<f64>,
}

/// Ждущие первого ответа. Только в памяти: перезапуск пикера забывает, и
/// остаётся обычная кнопка на панели задач.
#[derive(Default)]
pub struct FirstAnswers(pub Mutex<Vec<FirstAnswer>>);

impl FirstAnswer {
    pub fn new(name: &str) -> Self {
        FirstAnswer { name: name.to_string(), id: None, answered: None }
    }
}

impl FirstAnswer {
    /// Запись с id сверяется только по нему: имя к этому часу могло достаться другой.
    fn is(&self, id: &str, name: &serde_json::Value) -> bool {
        match &self.id {
            Some(own) => own == id,
            None => *name == self.name.as_str(),
        }
    }

    /// Человек уже смотрел на окно сессии после её первого ответа или вопроса.
    /// Просмотренных в `/waiting` нет, и без этого запись дождалась бы второго хода.
    fn seen(&mut self, rows: &[serde_json::Value]) -> bool {
        let Some(row) = rows.iter().find(|s| self.id.as_deref().is_some_and(|id| s["id"] == id)) else {
            return false;
        };
        if self.answered.is_none() && reached_human(&row["agent"]) {
            self.answered = row["agent"]["updated"].as_f64();
        }
        let focused = row["window"]["focusedAt"].as_f64().unwrap_or(0.0);
        self.answered.is_some_and(|at| focused >= at)
    }
}

/// Дошёл ли ход до человека — те же состояния, что ставят сессию в `/waiting`.
fn reached_human(agent: &serde_json::Value) -> bool {
    let asks = agent["state"] == "question" || agent["question"].as_str().is_some_and(|q| !q.is_empty());
    let done = agent["quiet"] != true
        && (agent["state"] == "review" || (agent["state"] == "idle" && agent["event"] == "attention"));
    asks || done
}

/// Такт: чей Answer открыть сейчас. `sessions` — из снимка поллера, `frame` —
/// ответ `/waiting` (`None` — менеджер не ответил), `open` — Answer уже виден.
pub fn first_answer(
    pending: &mut Vec<FirstAnswer>,
    sessions: &serde_json::Value,
    frame: Option<&serde_json::Value>,
    open: bool,
) -> Option<String> {
    let rows = sessions.as_array().map(Vec::as_slice).unwrap_or_default();
    pending.retain_mut(|p| {
        if p.id.is_none() {
            p.id = rows
                .iter()
                .find(|s| s["live"] == true && s["title"] == p.name.as_str())
                .and_then(|s| s["id"].as_str())
                .map(str::to_string);
        }
        !p.seen(rows)
    });
    if open {
        return None;
    }
    for entry in frame?["waiting"].as_array()? {
        let Some(id) = entry["id"].as_str().filter(|id| !id.is_empty()) else { continue };
        if let Some(i) = pending.iter().position(|p| p.is(id, &entry["name"])) {
            pending.remove(i);
            return Some(id.to_string());
        }
    }
    None
}

/// Кадр Answer отдан странице: сессию увидели, открывать её самим незачем.
/// `none` — сессия ещё работает, ответа в кадре нет.
pub fn forget_shown(pending: &mut Vec<FirstAnswer>, frame: &serde_json::Value) {
    if frame["kind"] == "none" {
        return;
    }
    let Some(id) = frame["id"].as_str() else { return };
    pending.retain(|p| !p.is(id, &frame["name"]));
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
    let (wake, rang) = alarm();
    app.manage(wake);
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
            // Мимо проверки присутствия: зону просят и без человека, иначе первый
            // показ после перезапуска шёл бы не в неё.
            crate::window_zones::on_state(&app);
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
                crate::open_first_answer(&app, frame.as_ref().ok());
                let ids = frame.map(|f| ids_of(&f)).unwrap_or_default();
                let count = ids.len();
                *app.state::<Unread>().0.lock().unwrap() = ids;
                if count != shown {
                    shown = count;
                    app.state::<TrayLook>().set_count(count);
                }
            }
            let _ = rang.recv_timeout(EVERY);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::RecvTimeoutError;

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
        let out = compose(&white(16), 16, 16, BLACK, 3);
        assert_eq!(pixel(&out, 16, 1, 1), [0x1F, 0x1F, 0x1F, 0xFF]);
        assert_eq!(pixel(&out, 16, 9, 15), ORANGE);
    }

    #[test]
    fn tooltip_names_the_count() {
        assert_eq!(tooltip(0), "ccfzf-picker");
        assert_eq!(tooltip(1), "ccfzf-picker — 1 unread session");
        assert_eq!(tooltip(3), "ccfzf-picker — 3 unread sessions");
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

    fn pending(names: &[&str]) -> Vec<FirstAnswer> {
        names.iter().map(|n| FirstAnswer::new(n)).collect()
    }

    fn waiting(entries: &[(&str, &str)]) -> serde_json::Value {
        let list: Vec<_> = entries.iter().map(|(id, name)| serde_json::json!({ "id": id, "name": name })).collect();
        serde_json::json!({ "waiting": list })
    }

    /// Строка снимка: `agent` и `focusedAt` окна.
    fn row(id: &str, title: &str, agent: serde_json::Value, focused: u64) -> serde_json::Value {
        serde_json::json!({ "id": id, "title": title, "live": true, "agent": agent, "window": { "focusedAt": focused } })
    }

    fn working() -> serde_json::Value {
        serde_json::json!({ "state": "active", "question": "", "updated": 100 })
    }

    #[test]
    fn first_answer_opens_one_session_in_the_managers_order() {
        let mut p = pending(&["a", "b"]);
        let none = serde_json::Value::Null;
        let w = waiting(&[("9", "other"), ("2", "b"), ("1", "a")]);
        assert_eq!(first_answer(&mut p, &none, Some(&w), false).as_deref(), Some("2"));
        assert_eq!(first_answer(&mut p, &none, Some(&w), false).as_deref(), Some("1"));
        // Второй ход тех же сессий Answer не открывает.
        assert_eq!(first_answer(&mut p, &none, Some(&w), false), None);
    }

    #[test]
    fn first_answer_waits_for_answers_to_close_and_for_the_manager() {
        let mut p = pending(&["a"]);
        let none = serde_json::Value::Null;
        let w = waiting(&[("1", "a")]);
        assert_eq!(first_answer(&mut p, &none, Some(&w), true), None);
        assert_eq!(first_answer(&mut p, &none, None, false), None);
        assert_eq!(first_answer(&mut p, &none, Some(&w), false).as_deref(), Some("1"));
    }

    #[test]
    fn first_answer_follows_a_renamed_session_by_id() {
        let mut p = pending(&["a"]);
        let before = serde_json::json!([row("1", "a", working(), 0)]);
        assert_eq!(first_answer(&mut p, &before, Some(&waiting(&[])), false), None);
        let after = serde_json::json!([row("1", "new name", working(), 0)]);
        // Чужая сессия с прежним именем — не та.
        let w = waiting(&[("7", "a"), ("1", "new name")]);
        assert_eq!(first_answer(&mut p, &after, Some(&w), false).as_deref(), Some("1"));
    }

    #[test]
    fn first_answer_takes_a_self_closed_session() {
        let mut p = pending(&["a"]);
        let w = serde_json::json!({ "waiting": [{ "id": "1", "name": "a", "closed": true }] });
        assert_eq!(first_answer(&mut p, &serde_json::Value::Null, Some(&w), false).as_deref(), Some("1"));
    }

    #[test]
    fn first_answer_forgets_a_session_the_person_has_already_seen() {
        for agent in [
            serde_json::json!({ "state": "review", "updated": 100 }),
            serde_json::json!({ "state": "question", "updated": 100 }),
            serde_json::json!({ "state": "active", "question": "?", "updated": 100 }),
            serde_json::json!({ "state": "idle", "event": "attention", "updated": 100 }),
        ] {
            let mut p = pending(&["a"]);
            let seen = serde_json::json!([row("1", "a", agent.clone(), 101)]);
            assert_eq!(first_answer(&mut p, &seen, None, false), None);
            assert!(p.is_empty(), "{agent}");
        }
    }

    #[test]
    fn first_answer_counts_a_look_only_after_the_answer() {
        let review = |focused, updated| {
            serde_json::json!([row("1", "a", serde_json::json!({ "state": "review", "updated": updated }), focused)])
        };
        // Смотрели, пока работала; тихий ход; свежий старт без хода — не в счёт.
        for agent in [
            working(),
            serde_json::json!({ "state": "review", "quiet": true, "updated": 100 }),
            serde_json::json!({ "state": "idle", "updated": 100 }),
        ] {
            let mut p = pending(&["a"]);
            first_answer(&mut p, &serde_json::json!([row("1", "a", agent.clone(), 150)]), None, false);
            assert_eq!(p.len(), 1, "{agent}");
        }
        let mut p = pending(&["a"]);
        first_answer(&mut p, &review(99, 100), None, true);
        assert_eq!(p.len(), 1);
        // Посмотрели после ответа, а следующий ход уже кончился: считается первый.
        first_answer(&mut p, &review(120, 200), None, true);
        assert!(p.is_empty());
    }

    #[test]
    fn answers_frame_of_a_session_counts_as_a_look() {
        let mut p = pending(&["a", "b"]);
        forget_shown(&mut p, &serde_json::json!({ "id": "1", "name": "a", "kind": "none" }));
        assert_eq!(p.len(), 2, "работающая сессия ещё не ответила");
        forget_shown(&mut p, &serde_json::json!({ "id": "1", "name": "a", "kind": "review" }));
        assert_eq!(p.len(), 1);
        forget_shown(&mut p, &serde_json::json!({ "id": null, "kind": "none" }));
        assert_eq!(p.len(), 1);
    }

    #[test]
    fn a_ring_wakes_before_the_tick() {
        let (wake, rang) = alarm();
        let bell = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(50));
            wake.ring();
        });
        assert_eq!(rang.recv_timeout(Duration::from_secs(30)), Ok(()));
        bell.join().unwrap();
    }

    /// Сигнал, пришедший, пока поток в запросе, ждёт его; несколько — один такт.
    #[test]
    fn rings_before_the_wait_make_one_early_tick() {
        let (wake, rang) = alarm();
        wake.ring();
        wake.ring();
        assert_eq!(rang.recv_timeout(Duration::ZERO), Ok(()));
        assert_eq!(rang.recv_timeout(Duration::from_millis(20)), Err(RecvTimeoutError::Timeout));
    }

    #[test]
    fn no_ring_waits_out_the_tick() {
        let (_wake, rang) = alarm();
        assert_eq!(rang.recv_timeout(Duration::from_millis(20)), Err(RecvTimeoutError::Timeout));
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
