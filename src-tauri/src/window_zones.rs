//! Закреплённые зоны списка и Answer (`listZoneOpen`, `answersZoneOpen`), только
//! Windows. Прямоугольник считает менеджер своей машины (`GET
//! /claude-wt/zone-rect`, только loopback), пикер помнит последний ответ: показ
//! окна сети не ждёт. Спрашивается при старте, при смене конфига и после показа.

use std::sync::Mutex;
use std::time::Duration;

use serde_json::Value;
use tauri::Manager;

use crate::Win;

/// Константа `ZONE_RECT` в `windows11-manager/src/http-server.js`; сверяет
/// `test/manager-routes.test.js`.
pub const ZONE_ROUTE: &str = "/claude-wt/zone-rect";
const TIMEOUT: Duration = Duration::from_secs(5);
/// Окна с зонами; порядок тот же, что у `wanted` и `Zones`.
const WINS: [Win; 2] = [Win::Picker, Win::Answers];

/// Монитор и позиция, нумерация менеджера.
type Zone = (u32, u32);
/// Монитор приложения: `x, y, ширина, высота`.
type Screen = (i32, i32, u32, u32);
/// Кусок причины 404 из `resolveZone` windows11-manager: монитор зоны отключён и
/// ещё вернётся. Сверяет `test/manager-routes.test.js`.
const NOT_CONNECTED: &str = "is not connected";

/// Видимый прямоугольник зоны, физические пиксели.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Rect {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

/// `1-1`, `1:1`, `1,1` — то же, что `zoneOr` в config-shape.js.
fn parse_zone(raw: &str) -> Option<Zone> {
    let number = |s: &str| {
        let s = s.trim();
        s.starts_with(|c: char| ('1'..='9').contains(&c)).then(|| s.parse::<u32>().ok()).flatten()
    };
    let (monitor, position) = raw.split_once(['-', ':', ','])?;
    Some((number(monitor)?, number(position)?))
}

/// Зоны из конфига; галка выключена — `None`.
fn wanted(config: &Value) -> [Option<Zone>; 2] {
    let one = |open: &str, key: &str, default: Zone| {
        (config.get(open).and_then(Value::as_bool) == Some(true))
            .then(|| config.get(key).and_then(Value::as_str).and_then(parse_zone).unwrap_or(default))
    };
    [one("listZoneOpen", "listZone", (1, 1)), one("answersZoneOpen", "answersZone", (1, 2))]
}

fn rect_of(code: u16, body: &str) -> Result<Rect, Refusal> {
    if code != 200 {
        let reason = match crate::manager_http::reason_of(body) {
            Some(reason) => format!("status {code}: {reason}"),
            None => format!("status {code}"),
        };
        let forget = (400..500).contains(&code) && !reason.contains(NOT_CONNECTED);
        return Err(Refusal { reason, forget });
    }
    let reply: Value = serde_json::from_str(body).unwrap_or_default();
    let number = |key: &str| reply["rect"][key].as_f64().map(f64::round);
    match (number("x"), number("y"), number("width"), number("height")) {
        (Some(x), Some(y), Some(width), Some(height)) if reply["ok"] == true && width >= 1.0 && height >= 1.0 => {
            Ok(Rect { x: x as i32, y: y as i32, width: width as u32, height: height as u32 })
        }
        _ => Err(Refusal { reason: format!("manager sent an unreadable zone rect: {body}"), forget: true }),
    }
}

/// Центр прямоугольника на одном из живых мониторов.
fn on_monitor(rect: Rect, monitors: &[Screen]) -> bool {
    let centre = |start: i32, length: u32| i64::from(start) + i64::from(length / 2);
    let (x, y) = (centre(rect.x, rect.width), centre(rect.y, rect.height));
    monitors.iter().any(|&(left, top, width, height)| {
        (i64::from(left)..i64::from(left) + i64::from(width)).contains(&x)
            && (i64::from(top)..i64::from(top) + i64::from(height)).contains(&y)
    })
}

/// Отказ менеджера. `forget` — он ответил, что такого прямоугольника нет (4xx,
/// нечитаемое тело). Обрыв связи и 5xx — перезапуск менеджера на выкатке, а
/// `NOT_CONNECTED` — монитор вернётся: последний прямоугольник остаётся.
#[derive(Clone, PartialEq, Eq, Debug)]
struct Refusal {
    reason: String,
    forget: bool,
}

#[derive(Default)]
struct Slot {
    zone: Option<Zone>,
    rect: Option<Rect>,
    /// Мониторы на момент отказа `NOT_CONNECTED`: пока набор тот же, прямоугольник
    /// не годится — Windows могла подвинуть на его координаты соседний экран.
    away: Option<Vec<Screen>>,
    /// Менеджера об этой зоне уже спрашивали: до первого вопроса просит `on_state`.
    asked: bool,
    /// Зону включили или сменили: видимое окно переезжает с ответом.
    moves: bool,
    /// Последняя причина отказа, ушедшая в лог.
    logged: String,
}

impl Slot {
    fn set_zone(&mut self, zone: Option<Zone>) -> bool {
        if self.zone == zone {
            return false;
        }
        *self = Slot { zone, moves: zone.is_some(), ..Slot::default() };
        true
    }

    /// Ответ менеджера про `zone`: переехать ли видимому окну и что сказать в лог.
    /// Отказ с `forget` забывает прямоугольник — окно открывается, как без зоны.
    fn answered(&mut self, zone: Zone, reply: Result<Rect, Refusal>, screens: &[Screen]) -> (bool, Option<String>) {
        if self.zone != Some(zone) {
            return (false, None);
        }
        let moves = std::mem::take(&mut self.moves);
        match reply {
            Ok(rect) => {
                self.rect = Some(rect);
                self.away = None;
                self.logged.clear();
                (moves, None)
            }
            Err(Refusal { reason, forget }) => {
                if forget {
                    self.rect = None;
                }
                if reason.contains(NOT_CONNECTED) {
                    self.away = Some(screens.to_vec());
                }
                let news = reason != self.logged;
                self.logged.clone_from(&reason);
                (false, news.then_some(reason))
            }
        }
    }

    /// Зона задана, а менеджер про неё ещё ничего не ответил.
    fn pending(&self) -> bool {
        self.zone.is_some() && self.rect.is_none() && self.logged.is_empty()
    }

    /// Прямоугольник, годный на этих мониторах.
    fn rect_on(&self, screens: &[Screen]) -> Option<Rect> {
        if self.away.as_deref() == Some(screens) {
            return None;
        }
        self.rect.filter(|&rect| on_monitor(rect, screens))
    }
}

#[derive(Default)]
pub struct Zones(Mutex<[Slot; 2]>);

fn index(win: Win) -> Option<usize> {
    match win {
        Win::Picker => Some(0),
        Win::Answers => Some(1),
        _ => None,
    }
}

/// Зоны из свежего конфига; изменившиеся спрашиваются сразу. Вне Windows зон нет.
pub fn configure(app: &tauri::AppHandle, config: &Value) {
    let Some(zones) = app.try_state::<Zones>() else { return };
    let zoned = if cfg!(windows) { wanted(config) } else { [None, None] };
    let changed: Vec<usize> = {
        let mut slots = zones.0.lock().unwrap();
        (0..2).filter(|&i| slots[i].set_zone(zoned[i])).collect()
    };
    for i in changed {
        ask(app, i);
    }
}

/// Такт опроса менеджера: адрес приходит с первым состоянием списка, и зону,
/// о которой ещё не спрашивали, просят отсюда. Спрошенную — нет.
pub fn on_state(app: &tauri::AppHandle) {
    let Some(zones) = app.try_state::<Zones>() else { return };
    let pending: Vec<usize> = {
        let slots = zones.0.lock().unwrap();
        (0..2).filter(|&i| slots[i].zone.is_some() && !slots[i].asked).collect()
    };
    for i in pending {
        ask(app, i);
    }
}

/// После показа: зоны в FancyZones могли переехать.
pub fn shown(app: &tauri::AppHandle, win: Win) {
    if let Some(i) = index(win) {
        ask(app, i);
    }
}

/// Спросить менеджера в своём потоке: и адрес (конфиг с диска), и запрос
/// блокируют, а зовут это с главного.
fn ask(app: &tauri::AppHandle, i: usize) {
    let Some(zone) = app.try_state::<Zones>().and_then(|z| z.0.lock().unwrap()[i].zone) else { return };
    let app = app.clone();
    std::thread::spawn(move || {
        let Some(poller) = app.try_state::<crate::poller::Poller>() else { return };
        // До первого состояния адреса нет, и это не отказ.
        if poller.snapshot()["state"].is_null() {
            return;
        }
        let port = crate::manager_answers::endpoint_now(&poller)
            .ok()
            .and_then(|http| crate::manager_http::parse_endpoint(&http))
            .map(|(_, port)| port);
        let reply = match port {
            Some(port) => {
                if let Some(zones) = app.try_state::<Zones>() {
                    zones.0.lock().unwrap()[i].asked = true;
                }
                fetch(port, zone)
            }
            None => Err(Refusal { reason: "this machine's manager has no http address".to_string(), forget: false }),
        };
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || apply(&handle, i, zone, reply));
    });
}

fn fetch(port: u16, (monitor, position): Zone) -> Result<Rect, Refusal> {
    let url = format!("http://127.0.0.1:{port}{ZONE_ROUTE}?monitor={monitor}&position={position}");
    let agent = ureq::AgentBuilder::new().timeout(TIMEOUT).redirects(0).build();
    let silent = |e: String| Refusal { reason: format!("manager does not answer: {e}"), forget: false };
    match agent.get(&url).call() {
        Ok(reply) => {
            let code = reply.status();
            // Оборванное тело — тот же обрыв связи.
            rect_of(code, &reply.into_string().map_err(|e| silent(e.to_string()))?)
        }
        Err(ureq::Error::Status(code, reply)) => rect_of(code, &reply.into_string().unwrap_or_default()),
        Err(e) => Err(silent(e.to_string())),
    }
}

fn apply(app: &tauri::AppHandle, i: usize, zone: Zone, reply: Result<Rect, Refusal>) {
    let Some(zones) = app.try_state::<Zones>() else { return };
    let screens = screens(app);
    let (moves, log) = zones.0.lock().unwrap()[i].answered(zone, reply, &screens);
    if let Some(reason) = log {
        ccfzf_log!("zone {}-{}: {reason}", zone.0, zone.1);
    }
    if !moves {
        return;
    }
    let win = WINS[i];
    let Some(window) = win.window(app) else { return };
    if !window.is_visible().unwrap_or(false) || window.is_minimized().unwrap_or(false) {
        return;
    }
    let Some(rect) = rect_for(app, win) else { return };
    if let Err(e) = place(&window, rect) {
        ccfzf_log!("{e}");
    }
    // Подложка берёт монитор у окна списка.
    crate::apply_scrim(app, crate::current_fullscreen(app));
}

/// Ждёт ли зона окна первого ответа менеджера.
pub fn pending(app: &tauri::AppHandle, win: Win) -> bool {
    let (Some(i), Some(zones)) = (index(win), app.try_state::<Zones>()) else { return false };
    let pending = zones.0.lock().unwrap()[i].pending();
    pending
}

/// Где окну сейчас место: галка включена, менеджер ответил, монитор зоны на месте.
pub fn rect_for(app: &tauri::AppHandle, win: Win) -> Option<Rect> {
    let i = index(win)?;
    let zones = app.try_state::<Zones>()?;
    // Без прямоугольника мониторы не спрашиваем.
    zones.0.lock().unwrap()[i].rect?;
    let screens = screens(app);
    let rect = zones.0.lock().unwrap()[i].rect_on(&screens);
    rect
}

fn screens(app: &tauri::AppHandle) -> Vec<Screen> {
    app.available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| (m.position().x, m.position().y, m.size().width, m.size().height))
        .collect()
}

/// Поставить окно видимым краем на зону: клиент и есть видимое, поэтому из угла
/// вычитается невидимая рамка слева и сверху. Дважды: переезд на монитор с
/// другим масштабом шлёт `WM_DPICHANGED`, и tao меняет размер уже после нас;
/// второй проход идёт на месте и меряет рамку по новому dpi.
pub fn place(window: &tauri::WebviewWindow, rect: Rect) -> Result<(), String> {
    for _ in 0..2 {
        let (left, top) = crate::frame_inset(window);
        window
            .set_position(tauri::PhysicalPosition::new(rect.x - left, rect.y - top))
            .map_err(|e| format!("cannot place picker: {e}"))?;
        window
            .set_size(tauri::PhysicalSize::new(rect.width, rect.height))
            .map_err(|e| format!("cannot resize picker: {e}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const RECT: Rect = Rect { x: -1080, y: -534, width: 1080, height: 780 };

    #[test]
    fn zone_is_read_with_a_dash_a_colon_or_a_comma() {
        for raw in ["2-3", "2:3", "2,3", " 2 - 3 "] {
            assert_eq!(parse_zone(raw), Some((2, 3)), "{raw}");
        }
        for junk in ["", "1", "0-1", "1-0", "01-1", "+1-1", "1-1-1", "a-b"] {
            assert_eq!(parse_zone(junk), None, "{junk}");
        }
    }

    #[test]
    fn zones_are_wanted_only_with_the_checkbox_and_junk_is_the_default() {
        assert_eq!(wanted(&json!({})), [None, None]);
        assert_eq!(wanted(&json!({"listZone": "2-2", "listZoneOpen": "true"})), [None, None]);
        assert_eq!(wanted(&json!({"listZoneOpen": true, "answersZoneOpen": true})), [Some((1, 1)), Some((1, 2))]);
        // 61 — `1:1` без кавычек, прочитанное по YAML 1.1.
        assert_eq!(wanted(&json!({"listZoneOpen": true, "listZone": "2:1", "answersZoneOpen": true, "answersZone": 61})),
            [Some((2, 1)), Some((1, 2))]);
    }

    #[test]
    fn the_reply_gives_a_rect_or_a_reason() {
        let ok = r#"{"ok":true,"rect":{"x":-1080,"y":-534.4,"width":1080,"height":780}}"#;
        assert_eq!(rect_of(200, ok), Ok(RECT));
        for body in ["", "{}", r#"{"ok":false,"rect":{"x":0,"y":0,"width":1,"height":1}}"#,
            r#"{"ok":true,"rect":{"x":0,"y":0,"width":0,"height":10}}"#] {
            assert!(rect_of(200, body).is_err(), "{body}");
        }
        // 405 — менеджер без маршрута.
        for code in [400, 403, 404, 405] {
            assert!(rect_of(code, "").unwrap_err().reason.contains(&code.to_string()));
        }
        assert!(rect_of(404, r#"{"error":"no such zone"}"#).unwrap_err().reason.contains("no such zone"));
    }

    #[test]
    fn only_4xx_and_an_unreadable_reply_say_there_is_no_rect() {
        let forget = |code, body| rect_of(code, body).unwrap_err().forget;
        for code in [400, 403, 404, 405] {
            assert!(forget(code, ""), "{code}");
        }
        assert!(forget(200, "<html>"));
        assert!(forget(404, r#"{"error":"zone 1-3 is not in the FancyZones layout of monitor 1 (zones 1..2)"}"#));
        for code in [302, 500, 502, 503] {
            assert!(!forget(code, ""), "{code}");
        }
        // Порт без слушателя: менеджер перезапускается.
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        assert!(!fetch(port, (1, 1)).unwrap_err().forget);
    }

    #[test]
    fn a_rect_counts_only_with_its_centre_on_a_live_monitor() {
        let left = (-1080, -534, 1080, 1920);
        let main = (0, 0, 3840, 2160);
        assert!(on_monitor(RECT, &[main, left]));
        assert!(!on_monitor(RECT, &[main]));
        assert!(!on_monitor(RECT, &[]));
    }

    #[test]
    fn a_new_zone_is_asked_again_and_moves_the_window_once() {
        let mut slot = Slot::default();
        assert!(!slot.set_zone(None));
        assert!(slot.set_zone(Some((1, 1))));
        assert!(!slot.set_zone(Some((1, 1))), "сохранение чужой настройки окно не двигает");
        assert_eq!(slot.answered((1, 1), Ok(RECT), &[]), (true, None));
        assert_eq!(slot.rect, Some(RECT));
        // Вопрос после показа: перетащенное руками окно остаётся.
        assert_eq!(slot.answered((1, 1), Ok(RECT), &[]), (false, None));
        assert!(slot.set_zone(Some((1, 2))));
        assert_eq!(slot.rect, None, "прямоугольник прежней зоны новой не годится");
        assert_eq!(slot.answered((1, 1), Ok(RECT), &[]), (false, None), "ответ про прежнюю зону");
        assert_eq!(slot.rect, None);
        assert!(slot.set_zone(None));
    }

    #[test]
    fn a_zone_is_pending_until_the_first_reply() {
        let mut slot = Slot::default();
        assert!(!slot.pending(), "без зоны ждать нечего");
        slot.set_zone(Some((1, 1)));
        assert!(slot.pending());
        slot.answered((1, 1), Ok(RECT), &[]);
        assert!(!slot.pending());
        slot.set_zone(Some((1, 2)));
        slot.answered((1, 2), Err(Refusal { reason: "status 404".to_string(), forget: true }), &[]);
        assert!(!slot.pending(), "отказ — тоже ответ");
    }

    #[test]
    fn a_silent_manager_keeps_the_last_rect() {
        let mut slot = Slot::default();
        slot.set_zone(Some((1, 1)));
        slot.answered((1, 1), Ok(RECT), &[]);
        let down = || Err(Refusal { reason: "no connection".to_string(), forget: false });
        assert_eq!(slot.answered((1, 1), down(), &[]), (false, Some("no connection".to_string())));
        assert_eq!(slot.rect, Some(RECT));
        assert_eq!(slot.answered((1, 1), down(), &[]), (false, None));
        assert_eq!(slot.rect, Some(RECT));
    }

    #[test]
    fn a_refusal_drops_the_rect_and_is_logged_once() {
        let mut slot = Slot::default();
        slot.set_zone(Some((1, 1)));
        slot.answered((1, 1), Ok(RECT), &[]);
        let gone = || Err(Refusal { reason: "status 404".to_string(), forget: true });
        assert_eq!(slot.answered((1, 1), gone(), &[]), (false, Some("status 404".to_string())));
        assert_eq!(slot.rect, None);
        assert_eq!(slot.answered((1, 1), gone(), &[]), (false, None));
        slot.answered((1, 1), Ok(RECT), &[]);
        assert_eq!(slot.answered((1, 1), gone(), &[]).1, Some("status 404".to_string()), "после удачи — снова");
    }

    /// Монитор вернётся — первый же показ должен встать в зону, а не второй.
    #[test]
    fn a_disconnected_monitor_keeps_the_rect_for_its_return() {
        let left = (-1080, -534, 1080, 1920);
        let main = (0, 0, 3840, 2160);
        // Сосед, которого Windows подвинула на освободившиеся координаты.
        let moved = (-1080, -534, 2560, 1440);
        let body = r#"{"ok":false,"error":"monitor 1 is not connected or unknown to FancyZones (connected: 2)"}"#;
        let mut slot = Slot::default();
        slot.set_zone(Some((1, 1)));
        slot.answered((1, 1), Ok(RECT), &[main, left]);
        assert_eq!(slot.rect_on(&[main, left]), Some(RECT));
        slot.answered((1, 1), rect_of(404, body), &[main, moved]);
        assert_eq!(slot.rect_on(&[main, moved]), None, "чужой монитор на тех же координатах");
        assert_eq!(slot.rect_on(&[main]), None);
        assert_eq!(slot.rect_on(&[main, left]), Some(RECT), "вернулся — в зону с первого показа");
        // Обрыв связи после отказа отключённый монитор не возвращает.
        slot.answered((1, 1), Err(Refusal { reason: "no connection".to_string(), forget: false }), &[main]);
        assert_eq!(slot.rect_on(&[main, moved]), None);
    }

    /// Без человека трей менеджера о непрочитанных не спрашивает, а зона нужна и
    /// тогда: после перезапуска под замком первый показ шёл мимо неё.
    #[test]
    fn zones_are_asked_while_the_user_is_away() {
        let tray = include_str!("tray_unread.rs").split_once("pub fn spawn(").unwrap().1;
        let ask = tray.find("window_zones::on_state(").expect("on_state не зовётся");
        assert!(ask < tray.find("user_idle::away(").unwrap(), "зону просят только при человеке");
    }
}
