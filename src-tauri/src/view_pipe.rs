//! `ccfzf-picker.exe --view <путь>`: второй запуск отдаёт путь работающему
//! пикеру через именованный канал и выходит с кодом 0, а не взяли — 1, и
//! вызвавший (AutoHotkey) открывает Peek сам. Только Windows.
//!
//! Канал свой у сеанса Windows, чужие машины отсечены (`REJECT_REMOTE_CLIENTS`),
//! писать в него по умолчанию может только тот же пользователь и администратор.
//! Проверки пути — те же, что у клика (`local_path::open`).
//!
//! Тем же каналом windows11-manager шлёт просьбы доски OpenDeck — одно
//! сообщение JSON (`Msg`), ответ тот же `1`/`0`. Всё, что не с `{`, — путь.

use tauri::{Emitter, Manager};

/// Нажатие доски по виду Answer, названному `boot` и `seq`.
#[derive(Debug, PartialEq, serde::Deserialize)]
pub(crate) struct DeckPress {
    boot: String,
    seq: u64,
    #[serde(rename = "do")]
    what: String,
    arg: Option<String>,
}

#[derive(Debug, PartialEq)]
pub(crate) enum Msg {
    View(String),
    Deck(DeckPress),
    /// Без id — как хоткей Answer.
    Answers(Option<String>),
    /// Как хоткей пикера, повтор закрывает.
    List,
    /// Агент просит вход: открыть окно запроса. Подтвердить каналом нечем.
    Login(crate::login::window::Request),
    LoginCancel(String),
}

/// `None` — JSON, которого пикер не понимает.
fn parse(message: String) -> Option<Msg> {
    if !message.starts_with('{') {
        return Some(Msg::View(message));
    }
    let v: serde_json::Value = serde_json::from_str(&message).ok()?;
    if let Some(deck) = v.get("deck") {
        return serde_json::from_value(deck.clone()).ok().map(Msg::Deck);
    }
    if let Some(login) = v.get("login") {
        return serde_json::from_value(login.clone()).ok().map(Msg::Login);
    }
    if let Some(id) = v.get("loginCancel") {
        return id.as_str().map(|id| Msg::LoginCancel(id.into()));
    }
    match v.get("open")?.as_str()? {
        "list" => Some(Msg::List),
        "answers" => {
            let id = v.get("id").and_then(|v| v.as_str()).filter(|s| !s.is_empty());
            Some(Msg::Answers(id.map(String::from)))
        }
        _ => None,
    }
}

/// Одна просьба из канала; `true` — взята. Окна трогаются на главном потоке, как по хоткею.
#[cfg_attr(not(windows), allow(dead_code))]
fn request(app: &tauri::AppHandle, message: String) -> bool {
    let handle = app.clone();
    match parse(message) {
        Some(Msg::View(path)) => match crate::view::open_path(app, &path, "preview") {
            Ok(()) => true,
            Err(e) => {
                ccfzf_log!("--view: {e}");
                false
            }
        },
        // Страница сверяет `seq` ещё раз: кадр мог смениться, пока событие шло.
        Some(Msg::Deck(press)) => {
            app.state::<crate::manager_answers::AnswerWindow>().accepts(&press.boot, press.seq)
                && app
                    .emit_to(
                        crate::Win::Answers.label(),
                        "deck-do",
                        serde_json::json!({ "do": press.what, "arg": press.arg, "seq": press.seq }),
                    )
                    .is_ok()
        }
        Some(Msg::Answers(Some(id))) => app
            .run_on_main_thread(move || crate::open_answers(handle, Some(id), Some(true), None))
            .is_ok(),
        Some(Msg::Answers(None)) => app.run_on_main_thread(move || crate::toggle_answers(&handle)).is_ok(),
        Some(Msg::List) => app.run_on_main_thread(move || crate::toggle_picker(&handle)).is_ok(),
        Some(Msg::Login(request)) => crate::login::window::request(app, request),
        Some(Msg::LoginCancel(id)) => crate::login::window::cancel(app, &id),
        None => false,
    }
}

/// Путь за ключом `--view`.
pub(crate) fn arg(args: &[String]) -> Option<&str> {
    let at = args.iter().position(|a| a == "--view")?;
    args.get(at + 1).map(String::as_str)
}

#[cfg(windows)]
mod pipe {
    use std::fs::{File, OpenOptions};
    use std::io::{Read, Write};
    use std::os::windows::fs::OpenOptionsExt;
    use std::os::windows::io::{FromRawHandle, RawHandle};
    use std::sync::{mpsc, Arc};
    use std::time::{Duration, Instant};

    use windows::core::HSTRING;
    use windows::Win32::Foundation::{ERROR_PIPE_BUSY, ERROR_PIPE_CONNECTED, HANDLE};
    use windows::Win32::Storage::FileSystem::{FILE_FLAG_FIRST_PIPE_INSTANCE, PIPE_ACCESS_DUPLEX};
    use windows::Win32::System::Pipes::{
        ConnectNamedPipe, CreateNamedPipeW, DisconnectNamedPipe, PIPE_READMODE_MESSAGE, PIPE_REJECT_REMOTE_CLIENTS,
        PIPE_TYPE_MESSAGE, PIPE_UNLIMITED_INSTANCES, PIPE_WAIT,
    };
    use windows::Win32::System::RemoteDesktop::ProcessIdToSessionId;

    /// Путь длиннее — не путь.
    const MAX_MESSAGE: usize = 8 * 1024;
    /// Сколько ждать занятый канал и ответ пикера: сетевой диск отвечает не сразу.
    const BUSY_WAIT: Duration = Duration::from_millis(500);
    const REPLY_WAIT: Duration = Duration::from_secs(10);
    /// Уровень, с которым сервер вправе узнать клиента, но не действовать от его имени.
    const SECURITY_IDENTIFICATION: u32 = 0x0001_0000;

    pub(super) fn name() -> String {
        let mut session = 0;
        // Отказ оставляет 0 — имя всё равно одно у клиента и сервера.
        let _ = unsafe { ProcessIdToSessionId(std::process::id(), &mut session) };
        format!(r"\\.\pipe\ccfzf-picker-view-{session}")
    }

    fn instance(name: &str, first: bool) -> Result<File, String> {
        let mut open = PIPE_ACCESS_DUPLEX;
        if first {
            // Имя уже занято кем-то другим — не подключаться вторым.
            open |= FILE_FLAG_FIRST_PIPE_INSTANCE;
        }
        let handle = unsafe {
            CreateNamedPipeW(
                &HSTRING::from(name),
                open,
                PIPE_TYPE_MESSAGE | PIPE_READMODE_MESSAGE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
                PIPE_UNLIMITED_INSTANCES,
                16,
                MAX_MESSAGE as u32,
                0,
                None,
            )
        };
        if handle.is_invalid() {
            return Err(format!("cannot create {name}: {}", windows::core::Error::from_win32()));
        }
        Ok(unsafe { File::from_raw_handle(handle.0 as RawHandle) })
    }

    fn raw(pipe: &File) -> HANDLE {
        use std::os::windows::io::AsRawHandle;
        HANDLE(pipe.as_raw_handle() as _)
    }

    /// Одна просьба одним сообщением, в ответ `1` или `0`.
    fn answer(mut pipe: File, open: &dyn Fn(String) -> bool) {
        let mut buf = vec![0; MAX_MESSAGE];
        let path = match pipe.read(&mut buf) {
            Ok(n) if n > 0 => String::from_utf8(buf[..n].to_vec()).ok(),
            _ => None,
        };
        // Сообщение длиннее буфера читается ошибкой, и клиент ещё пишет остаток:
        // ответить и ждать прочтения — значит запереть друг друга. Только отключить.
        if let Some(path) = path {
            let reply = if open(path) { b"1" } else { b"0" };
            // `sync_all` дожидается, пока клиент прочтёт: `Disconnect` выбросил бы
            // непрочитанное.
            let _ = pipe.write_all(reply).and_then(|()| pipe.sync_all());
        }
        let _ = unsafe { DisconnectNamedPipe(raw(&pipe)) };
    }

    /// Слушать канал в своих потоках. Отказ — только на первом экземпляре.
    pub(super) fn listen(name: String, open: impl Fn(String) -> bool + Send + Sync + 'static) -> Result<(), String> {
        let mut next = instance(&name, true)?;
        let open = Arc::new(open);
        std::thread::spawn(move || loop {
            let connected = unsafe { ConnectNamedPipe(raw(&next), None) };
            let ok = match connected {
                Ok(()) => true,
                // Клиент успел раньше вызова — он уже подключён.
                Err(e) => e.code() == ERROR_PIPE_CONNECTED.to_hresult(),
            };
            let fresh = match instance(&name, false) {
                Ok(fresh) => fresh,
                Err(e) => {
                    ccfzf_log!("{e}");
                    return;
                }
            };
            let taken = std::mem::replace(&mut next, fresh);
            if ok {
                // Свой поток: долгое открытие и молчащий клиент не запирают канал.
                let open = open.clone();
                std::thread::spawn(move || answer(taken, &*open));
            }
        });
        Ok(())
    }

    pub(super) fn send_to(name: &str, path: &str) -> bool {
        let deadline = Instant::now() + BUSY_WAIT;
        let mut pipe = loop {
            match OpenOptions::new().read(true).write(true).security_qos_flags(SECURITY_IDENTIFICATION).open(name) {
                Ok(pipe) => break pipe,
                Err(e) if e.raw_os_error() == Some(ERROR_PIPE_BUSY.0 as i32) && Instant::now() < deadline => {
                    std::thread::sleep(Duration::from_millis(20));
                }
                Err(_) => return false,
            }
        };
        // До пути: окно пикер поднимает сразу, а право на передний план есть
        // только у того, кого запустили с переднего.
        crate::allow_any_foreground();
        if pipe.write_all(path.as_bytes()).is_err() {
            return false;
        }
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let mut reply = [0];
            let _ = tx.send(pipe.read_exact(&mut reply).map(|()| reply[0]));
        });
        matches!(rx.recv_timeout(REPLY_WAIT), Ok(Ok(b'1')))
    }
}

#[cfg(all(windows, test))]
use pipe::{listen, send_to};

/// Отдать путь работающему пикеру; `false` — его нет или он не открыл.
pub(crate) fn send(path: &str) -> bool {
    #[cfg(windows)]
    return pipe::send_to(&pipe::name(), path);
    #[cfg(not(windows))]
    {
        let _ = path;
        false
    }
}

/// Слушать пути от `--view` и просьбы доски.
pub(crate) fn serve(app: tauri::AppHandle) {
    #[cfg(windows)]
    {
        let done = pipe::listen(pipe::name(), move |message| request(&app, message));
        if let Err(e) = done {
            ccfzf_log!("{e}");
        }
    }
    #[cfg(not(windows))]
    let _ = app;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|a| a.to_string()).collect()
    }

    #[test]
    fn путь_берётся_из_ключа_view() {
        assert_eq!(arg(&args(&["exe", "--view", r"x:\a b#%.md"])), Some(r"x:\a b#%.md"));
        assert_eq!(arg(&args(&["exe"])), None);
        assert_eq!(arg(&args(&["exe", "--view"])), None);
        assert_eq!(arg(&args(&["exe", r"x:\a.md"])), None);
    }

    /// Второй экземпляр с `--view` обязан отдать путь и выйти, а не упереться в
    /// стража «уже запущен».
    #[test]
    fn guard_stands_before_tauri() {
        let main = include_str!("main.rs").split_once("\nfn main() {").unwrap().1;
        let view = main.find("view_pipe::arg(").expect("--view не разбирается");
        assert!(view < main.find("single_instance::already_running()").unwrap());
        assert!(main.contains("view_pipe::serve("), "канал никто не слушает");
    }

    #[test]
    fn сообщение_канала_путь_или_просьба_доски() {
        let parsed = |m: &str| parse(m.to_string());
        assert_eq!(parsed(r"x:\a b.md"), Some(Msg::View(r"x:\a b.md".into())));
        let press = DeckPress { boot: "b".into(), seq: 7, what: "pick".into(), arg: Some("a".into()) };
        assert_eq!(parsed(r#"{"deck":{"boot":"b","seq":7,"do":"pick","arg":"a"}}"#), Some(Msg::Deck(press)));
        assert_eq!(parsed(r#"{"open":"answers","id":"s1"}"#), Some(Msg::Answers(Some("s1".into()))));
        assert_eq!(parsed(r#"{"open":"answers"}"#), Some(Msg::Answers(None)));
        assert_eq!(parsed(r#"{"open":"list"}"#), Some(Msg::List));
        for junk in ["{", "{}", r#"{"open":"x"}"#, r#"{"deck":{"seq":1,"do":"esc"}}"#] {
            assert_eq!(parsed(junk), None, "{junk}");
        }
    }

    #[test]
    fn канал_открывает_и_отменяет_запрос_на_вход_но_не_подтверждает() {
        let parsed = |m: &str| parse(m.to_string());
        let request = crate::login::window::Request {
            request: "r1".into(),
            who: "demo-session".into(),
            service: "demo-admin".into(),
            reason: "check".into(),
        };
        let message = r#"{"login":{"request":"r1","who":"demo-session","service":"demo-admin","reason":"check"}}"#;
        assert_eq!(parsed(message), Some(Msg::Login(request)));
        assert_eq!(parsed(r#"{"loginCancel":"r1"}"#), Some(Msg::LoginCancel("r1".into())));
        for junk in [
            r#"{"loginConfirm":"r1"}"#,
            r#"{"loginSignIn":{"request":"r1","password":"x"}}"#,
            r#"{"login":{"request":"r1","confirm":true}}"#,
            r#"{"loginCancel":1}"#,
        ] {
            assert_eq!(parsed(junk), None, "{junk}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn канал_отдаёт_путь_целиком_и_ответ_сервера() {
        let name = format!(r"\\.\pipe\ccfzf-picker-view-test-{}", std::process::id());
        assert!(!send_to(&name, "x:\\a.md"), "без сервера отдавать некому");
        let (tx, rx) = std::sync::mpsc::channel();
        let tx = std::sync::Mutex::new(tx);
        listen(name.clone(), move |path| {
            let ok = !path.ends_with("нет");
            tx.lock().unwrap().send(path).unwrap();
            ok
        })
        .unwrap();
        let path = r"x:\каталог с пробелом\a # 100%.md";
        assert!(send_to(&name, path));
        assert_eq!(rx.recv().unwrap(), path);
        assert!(!send_to(&name, "x:\\нет"), "сервер сказал, что не открыл");
        assert!(!send_to(&name, &"я".repeat(9000)), "длиннее сообщения канала");
    }
}
