//! ПРОТОТИП замеров памяти трёх окон (docs/TODO.md), в master не идёт.
//!
//! Варианты включаются буквами: `a` — ask и answers создаются при первом вызове,
//! `b` — MemoryUsageTargetLevel Low у скрытых окон, `c` — урезанный state.
//! Буквы — из `proto-mem.txt` рядом с exe, без файла — `DEFAULT`.
//! Замер гоняется файлом команд, а не клавишами: путь тот же, что у хоткея.

use std::io::Write;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tauri::{Emitter, Manager};

use crate::Win;

/// Ветки `proto/mem-*` отличаются только этой строкой.
const DEFAULT: &str = "ab";

pub(crate) fn has(flag: char) -> bool {
    static FLAGS: OnceLock<String> = OnceLock::new();
    FLAGS
        .get_or_init(|| {
            std::env::current_exe()
                .ok()
                .and_then(|p| std::fs::read_to_string(p.with_file_name("proto-mem.txt")).ok())
                .unwrap_or_else(|| DEFAULT.to_string())
        })
        .contains(flag)
}

pub(crate) fn bench(line: &str) {
    let ms = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let path = std::env::temp_dir().join("ccfzf-bench.log");
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(f, "{ms} {line}");
    }
}

type Then = Box<dyn FnOnce(&tauri::AppHandle) + Send>;
static PENDING: Mutex<[Option<Then>; 3]> = Mutex::new([None, None, None]);

/// Вариант `a`: окна ещё нет — завести и отложить `then` до готовности его
/// страницы (`page_ready`), иначе события показа ушли бы в пустоту. Создаётся с
/// отдельного потока: из обработчика на главном WebView2 встаёт намертво.
pub(crate) fn deferred(app: &tauri::AppHandle, win: Win, then: impl FnOnce(&tauri::AppHandle) + Send + 'static) -> bool {
    if !has('a') || app.get_webview_window(win.label()).is_some() {
        return false;
    }
    let mut pending = PENDING.lock().unwrap();
    let creating = pending[win as usize].replace(Box::new(then)).is_some();
    drop(pending);
    if !creating {
        bench(&format!("create {}", win.label()));
        let app = app.clone();
        std::thread::spawn(move || match crate::build_window(&app, win) {
            Ok(()) => crate::apply_on_top(&app),
            Err(e) => {
                PENDING.lock().unwrap()[win as usize] = None;
                ccfzf_log!("cannot create {}: {e}", win.label());
            }
        });
    }
    true
}

/// Страница подписалась на события и получила первый state.
#[tauri::command]
pub(crate) fn page_ready(window: tauri::WebviewWindow) {
    bench(&format!("page_ready {}", window.label()));
    let Some(win) = Win::from_label(window.label()) else { return };
    if has('b') && !window.is_visible().unwrap_or(false) {
        memory_level(&window, true);
    }
    let then = PENDING.lock().unwrap()[win as usize].take();
    if let Some(then) = then {
        then(window.app_handle());
    }
}

/// Страница дорисовала показанное (два кадра после отрисовки).
#[tauri::command]
pub(crate) fn bench_ready(window: tauri::WebviewWindow, mark: String) {
    bench(&format!("ready {} {mark}", window.label()));
}

#[cfg(windows)]
pub(crate) fn memory_level(window: &tauri::WebviewWindow, low: bool) {
    let label = window.label().to_string();
    let r = window.with_webview(move |webview| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::*;
        use windows::core::Interface;
        let level = if low {
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
        } else {
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
        };
        let r = webview
            .controller()
            .CoreWebView2()
            .and_then(|w| w.cast::<ICoreWebView2_19>())
            .and_then(|w| w.SetMemoryUsageTargetLevel(level));
        bench(&format!("level {label} low={low} {r:?}"));
    });
    if let Err(e) = r {
        bench(&format!("level failed: {e}"));
    }
}

#[cfg(not(windows))]
pub(crate) fn memory_level(_: &tauri::WebviewWindow, _: bool) {}

/// `state` окнам: в варианте `c` — ask и answers урезанный.
pub(crate) fn emit_state(app: &tauri::AppHandle, body: serde_json::Value) {
    if !has('c') {
        let _ = app.emit("state", body);
        return;
    }
    for win in Win::ALL {
        let _ = app.emit_to(win.label(), "state", trim(win.label(), body.clone()));
    }
}

pub(crate) fn trim(label: &str, mut body: serde_json::Value) -> serde_json::Value {
    if !has('c') || label == "picker" {
        return body;
    }
    cut(label, &mut body);
    body
}

/// Что ask и answers не читают: снимки и zellij нужны только списку, проекты и
/// модель по умолчанию — ещё ask. В строках сессий — тяжёлое, что рисует список.
fn cut(label: &str, body: &mut serde_json::Value) {
    let Some(state) = body.get_mut("state").and_then(|v| v.as_object_mut()) else { return };
    state.remove("zellij");
    state.remove("snapshots");
    if label == "answers" {
        state.remove("projects");
        state.remove("defaultModel");
    }
    for row in state.get_mut("sessions").and_then(|v| v.as_array_mut()).into_iter().flatten() {
        let Some(row) = row.as_object_mut() else { continue };
        for key in ["todo", "prompts", "spec", "plan", "shellCmd"] {
            row.remove(key);
        }
        if let Some(agent) = row.get_mut("agent").and_then(|v| v.as_object_mut()) {
            for key in ["prompt", "summary", "lastSummary"] {
                agent.remove(key);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn cut_keeps_what_the_validator_needs() {
        let mut body = serde_json::json!({"error": "", "state": {"generated": 1, "projects": [], "snapshots": [],
            "sessions": [{"id": "a", "pid": 1, "todo": [1], "agent": {"updated": 2, "prompt": "p"}}]}});
        super::cut("answers", &mut body);
        assert_eq!(body["state"], serde_json::json!({"generated": 1,
            "sessions": [{"id": "a", "pid": 1, "agent": {"updated": 2}}]}));
    }
}

pub(crate) fn watch_commands(app: tauri::AppHandle) {
    let path = std::env::temp_dir().join("ccfzf-bench.cmd");
    let _ = std::fs::remove_file(&path);
    bench(&format!("start flags={}{}{}", if has('a') { "a" } else { "" }, if has('b') { "b" } else { "" }, if has('c') { "c" } else { "" }));
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(50));
        let Ok(cmd) = std::fs::read_to_string(&path) else { continue };
        if std::fs::remove_file(&path).is_err() {
            continue;
        }
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || run(&handle, cmd.trim()));
    });
}

fn run(app: &tauri::AppHandle, cmd: &str) {
    bench(&format!("cmd {cmd}"));
    match cmd.split_once(' ').unwrap_or((cmd, "")) {
        ("picker", _) => crate::toggle_window(app, Win::Picker, None),
        ("ask", cwd) => crate::show_ask(app, cwd),
        // Не `toggle_answers`: тот пометил бы сессию переднего окна непрочитанной.
        ("answers", _) => crate::open_answers(app.clone(), None, Some(true)),
        ("hide", _) => crate::hide_all(app),
        ("destroy", _) => {
            for win in [Win::Ask, Win::Answers] {
                if let Some(window) = app.get_webview_window(win.label()) {
                    let r = window.destroy();
                    bench(&format!("destroyed {} {r:?}", win.label()));
                }
            }
        }
        _ => bench("unknown cmd"),
    }
}
