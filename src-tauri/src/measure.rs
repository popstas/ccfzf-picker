//! ВРЕМЕННО, только ветка measure/picker-profile: выключатели и счётчики замера.
//! Управление - `%USERPROFILE%\stand\picker-stream\ctl.json`, читается раз в такт.

use std::cell::RefCell;
use std::io::Write;
use std::sync::Mutex;

#[derive(serde::Deserialize, Clone)]
#[serde(default)]
pub struct Ctl {
    pub tag: String,
    /// "" - настоящая команда, "unchanged" или "full" - замороженный ответ.
    pub src: String,
    pub nossh: bool,
    pub noemit: bool,
    /// "full", "noop" (страница отбрасывает событие), "render" (только перерисовка).
    pub page: String,
    pub local: bool,
    /// Пауза замороженной команды на той стороне, секунды.
    pub sleep: f64,
    /// Пауза вместо ssh при nossh, чтобы период такта не менялся.
    pub pad_ms: u64,
}

impl Default for Ctl {
    fn default() -> Self {
        Ctl { tag: String::new(), src: String::new(), nossh: false, noemit: false, page: "full".into(), local: false, sleep: 0.45, pad_ms: 0 }
    }
}

static CTL: Mutex<Option<Ctl>> = Mutex::new(None);

thread_local! {
    static LINE: RefCell<String> = const { RefCell::new(String::new()) };
}

fn dir() -> std::path::PathBuf {
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).unwrap_or_default();
    std::path::PathBuf::from(home).join("stand").join("picker-stream")
}

pub fn ctl() -> Ctl {
    CTL.lock().unwrap().clone().unwrap_or_default()
}

pub fn refresh() {
    let ctl = std::fs::read_to_string(dir().join("ctl.json")).ok().and_then(|s| serde_json::from_str(&s).ok());
    *CTL.lock().unwrap() = ctl;
    LINE.with(|l| l.borrow_mut().clear());
}

#[cfg(windows)]
fn cycles() -> u64 {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetCurrentThread() -> isize;
        fn QueryThreadCycleTime(thread: isize, cycles: *mut u64) -> i32;
    }
    let mut c = 0;
    unsafe { QueryThreadCycleTime(GetCurrentThread(), &mut c) };
    c
}

#[cfg(not(windows))]
fn cycles() -> u64 {
    0
}

/// Такты своего потока и стенные микросекунды участка.
pub fn timed<T>(name: &str, f: impl FnOnce() -> T) -> T {
    let (c0, t0) = (cycles(), std::time::Instant::now());
    let out = f();
    note(&format!("{name}={}/{}", cycles() - c0, t0.elapsed().as_micros()));
    out
}

pub fn note(s: &str) {
    LINE.with(|l| {
        let mut l = l.borrow_mut();
        l.push(' ');
        l.push_str(s);
    });
}

pub fn append(file: &str, line: &str) {
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(dir().join(file)) {
        let _ = writeln!(f, "{line}");
    }
}

pub fn flush() {
    let ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let tag = ctl().tag;
    LINE.with(|l| append("rust.log", &format!("{ms} {tag}{}", l.borrow())));
}
