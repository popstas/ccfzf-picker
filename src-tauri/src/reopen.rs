//! Окна списка и Answer после перезапуска (`listReopen`, `answersReopen`).
//!
//! Выкатка убивает процесс без событий закрытия (`taskkill /F`, `pkill`), поэтому
//! что открыто и с каким pin пишется на диск на каждой смене (`remember`). После
//! запуска то же открывается снова, без фокуса (`restore`).

use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::Manager;

use crate::{PinMode, Win};

const FILE: &str = "open-windows.json";
/// Окна, которые открываются снова: галка и persistent-галка, без которой она не действует.
const WINS: [(Win, &str, &str); 2] = [
    (Win::Picker, "listReopen", "listPersistent"),
    (Win::Answers, "answersReopen", "answersPersistent"),
];
/// Сколько показ ждёт первое состояние и зоны. Скрытым окнам их может не быть
/// совсем (`backgroundRefresh: false`, человек отошёл): тогда показ идёт без них.
const SETTLE: Duration = Duration::from_secs(10);
/// Дольше страницы и кадр Answer не ждут.
const GIVE_UP: Duration = Duration::from_secs(60);

pub struct Reopen {
    /// Что ещё предстоит открыть; пусто — нечего или уже открыто.
    wanted: Mutex<Vec<Win>>,
    once: bool,
    /// Страницы, сказавшие `page_ready`, битами `Win`.
    ready: AtomicU8,
    /// Что лежит на диске: запись только на смене.
    written: Mutex<Value>,
}

/// Что открыть по конфигу и записанному, и стоял ли pin `once`. `always` не
/// нужен: его из `ui.json` ставит сама страница.
fn plan(config: &Value, saved: &Value) -> (Vec<Win>, bool) {
    let wins = WINS
        .iter()
        .filter(|(win, reopen, persistent)| {
            config[*reopen] == true && config[*persistent] == true && saved[win.label()] == true
        })
        .map(|(win, ..)| *win)
        .collect();
    (wins, saved["pin"] == "once")
}

/// До `build_window`: от плана зависит, как строится окно (`wants`).
pub fn init(app: &tauri::AppHandle, config: &Value) {
    let saved = crate::load_json(FILE).unwrap_or_default();
    let (wanted, once) = plan(config, &saved);
    let waiting = !wanted.is_empty();
    app.manage(Reopen { wanted: Mutex::new(wanted), once, ready: AtomicU8::new(0), written: Mutex::new(saved) });
    if waiting {
        wait(app.clone());
    }
}

/// Откроется ли окно снова. Такое строится с `focus: false`: иначе `show()` на
/// Windows забрал бы фокус, а обычному показу его даёт `set_focus`.
pub fn wants(app: &tauri::AppHandle, win: Win) -> bool {
    app.try_state::<Reopen>().is_some_and(|s| s.wanted.lock().unwrap().contains(&win))
}

/// Страница подписалась на события и прислала свой pin (`start` в sessions.html).
#[tauri::command]
pub fn page_ready(window: tauri::WebviewWindow) {
    let (Some(win), Some(state)) = (Win::from_label(window.label()), window.try_state::<Reopen>()) else { return };
    state.ready.fetch_or(1 << win as u8, Ordering::Relaxed);
}

/// Записать, какие окна открыты и с каким pin. Зовётся на показе, гашении и смене
/// pin. До восстановления не пишет: на диске то, что ещё предстоит открыть.
pub fn remember(app: &tauri::AppHandle) {
    let Some(state) = app.try_state::<Reopen>() else { return };
    if !state.wanted.lock().unwrap().is_empty() {
        return;
    }
    let mut now = json!({ "pin": crate::pin_word(crate::pin_now(app)) });
    for (win, ..) in WINS {
        now[win.label()] = win.visible(app).into();
    }
    let mut written = state.written.lock().unwrap();
    if *written == now {
        return;
    }
    match crate::save_json(FILE, &now) {
        Ok(()) => *written = now,
        Err(e) => ccfzf_log!("{e}"),
    }
}

/// Ждать `done`, не дольше `limit`.
fn until(limit: Duration, done: impl Fn() -> bool) {
    let since = Instant::now();
    while !done() && since.elapsed() < limit {
        std::thread::sleep(Duration::from_millis(200));
    }
}

fn state_arrived(app: &tauri::AppHandle) -> bool {
    !app.state::<crate::poller::Poller>().snapshot()["state"].is_null()
}

/// Открыть, когда готовы обе страницы (pin шлёт только страница списка), а кадр
/// Answer спросить, когда пришло состояние: без него ответ — «manager has no http
/// address». Показанное окно опрашивается всегда, так что после показа оно придёт.
fn wait(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        until(GIVE_UP, || {
            let ready = app.state::<Reopen>().ready.load(Ordering::Relaxed);
            WINS.iter().all(|(win, ..)| ready & (1 << *win as u8) != 0)
        });
        until(SETTLE, || {
            state_arrived(&app) && !WINS.iter().any(|(win, ..)| wants(&app, *win) && crate::window_zones::pending(&app, *win))
        });
        let answers = wants(&app, Win::Answers);
        let main = app.clone();
        let _ = app.run_on_main_thread(move || restore(&main));
        if !answers {
            return;
        }
        until(GIVE_UP, || state_arrived(&app));
        let main = app.clone();
        let _ = app.run_on_main_thread(move || {
            // Только тихо открытому: кадр, спрошенный человеком, не подменяется.
            if Win::Answers.visible(&main) && crate::is_quiet(&main, Win::Answers) {
                crate::emit_answers_open(&main, None, false);
            }
        });
    });
}

fn restore(app: &tauri::AppHandle) {
    let Some(state) = app.try_state::<Reopen>() else { return };
    let wanted = std::mem::take(&mut *state.wanted.lock().unwrap());
    let mut shown = false;
    for win in wanted {
        // Открытое или закрытое человеком, пока ждали, остаётся как он оставил.
        let closed = app.try_state::<crate::LastHidden>().is_some_and(|s| s.0.lock().unwrap()[win as usize].is_some());
        if closed || win.visible(app) {
            continue;
        }
        crate::show_window(app, win, None, false);
        shown = true;
    }
    // После показа: на скрытых окнах `once` не встаёт (`pin_on_set`).
    if shown && state.once && crate::pin_now(app) == PinMode::Off {
        // Слово своё, разбор не откажет.
        let _ = crate::set_pin(app.clone(), crate::pin_word(PinMode::Once).into());
    }
    remember(app);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn on() -> Value {
        json!({ "listReopen": true, "listPersistent": true, "answersReopen": true, "answersPersistent": true })
    }

    #[test]
    fn opens_again_only_what_was_open() {
        let both = json!({ "picker": true, "answers": true, "pin": "off" });
        assert_eq!(plan(&on(), &both), (vec![Win::Picker, Win::Answers], false));
        let list = json!({ "picker": true, "answers": false, "pin": "once" });
        assert_eq!(plan(&on(), &list), (vec![Win::Picker], true));
        for nothing in [Value::Null, json!({}), json!({ "picker": "true" })] {
            assert_eq!(plan(&on(), &nothing), (vec![], false), "{nothing}");
        }
    }

    #[test]
    fn waiting_stops_on_done_or_on_the_limit() {
        let since = Instant::now();
        until(Duration::from_secs(5), || true);
        assert!(since.elapsed() < Duration::from_secs(1));
        until(Duration::from_millis(300), || false);
        assert!(since.elapsed() >= Duration::from_millis(300));
    }

    #[test]
    fn each_checkbox_needs_its_persistent_one() {
        let both = json!({ "picker": true, "answers": true });
        for (key, left) in [
            ("listReopen", Win::Answers),
            ("listPersistent", Win::Answers),
            ("answersReopen", Win::Picker),
            ("answersPersistent", Win::Picker),
        ] {
            let mut config = on();
            config[key] = false.into();
            assert_eq!(plan(&config, &both).0, vec![left], "{key}");
        }
        assert_eq!(plan(&Value::Null, &both).0, vec![]);
    }

    /// Восстановление убитого `taskkill /F` пикера держится на этих дорогах.
    #[test]
    fn every_change_of_windows_and_pin_is_written() {
        let src = include_str!("main.rs");
        for head in ["fn hide_window(", "fn show_window(", "fn set_pin("] {
            let body = src.split_once(head).unwrap().1.split_once("\n}").unwrap().0;
            assert!(body.contains("reopen::remember("), "{head}");
        }
        let setup = src.split_once(".setup(move |app| {").unwrap().1;
        assert!(setup.find("reopen::init(").unwrap() < setup.find("build_window(").unwrap());
    }
}
