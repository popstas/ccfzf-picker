//! Настоящий headless Chromium и местный сайт с формами входа - для тестов
//! `fill.rs`. Браузера нет - тест падает, а не пропускается.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Подкаталоги по маске `<prefix>*`, новые версии первыми.
fn versions(root: &Path, prefix: &str) -> Vec<PathBuf> {
    let mut found: Vec<PathBuf> = std::fs::read_dir(root)
        .map(|entries| entries.flatten().filter(|e| e.file_name().to_string_lossy().starts_with(prefix)).map(|e| e.path()).collect())
        .unwrap_or_default();
    found.sort();
    found.reverse();
    found
}

/// Порядок тот же, что у `findChromium` в `test/chromium.js`.
fn find_chromium() -> PathBuf {
    if let Some(path) = std::env::var_os("CCFZF_CHROME") {
        return path.into();
    }
    let home = PathBuf::from(std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).unwrap_or_default());
    let mut found = Vec::new();
    for cache in [".cache/ms-playwright", "Library/Caches/ms-playwright", "AppData/Local/ms-playwright"] {
        for dir in versions(&home.join(cache), "chromium_headless_shell-") {
            for sub in versions(&dir, "chrome-") {
                for name in ["chrome-headless-shell", "headless_shell", "chrome-headless-shell.exe", "headless_shell.exe"] {
                    found.push(sub.join(name));
                }
            }
        }
    }
    found.extend(["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/chromium", "/usr/bin/google-chrome"].map(PathBuf::from));
    for (root, file) in [("ProgramFiles", "Google/Chrome/Application/chrome.exe"), ("ProgramFiles(x86)", "Microsoft/Edge/Application/msedge.exe")] {
        found.extend(std::env::var_os(root).map(|root| PathBuf::from(root).join(file)));
    }
    found.into_iter().find(|p| p.exists()).expect("no Chromium found: install Chrome or set CCFZF_CHROME")
}

pub(super) struct Browser {
    child: Child,
    profile: PathBuf,
    pub(super) port: u16,
}

impl Browser {
    pub(super) fn start() -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let profile = std::env::temp_dir().join(format!("ccfzf-login-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::SeqCst)));
        let _ = std::fs::remove_dir_all(&profile);
        let mut command = Command::new(find_chromium());
        command.args(["--headless=new", "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check", "--disable-gpu"]);
        // Ubuntu с AppArmor не даёт песочницу; страницы здесь только свои.
        if cfg!(target_os = "linux") {
            command.arg("--no-sandbox");
        }
        command.arg(format!("--user-data-dir={}", profile.display())).arg("about:blank");
        let child = command.stdout(Stdio::null()).stderr(Stdio::null()).spawn().expect("cannot run Chromium");
        let mut browser = Self { child, profile, port: 0 };
        let deadline = Instant::now() + Duration::from_secs(30);
        while browser.port == 0 {
            assert!(Instant::now() < deadline, "Chromium does not listen");
            std::thread::sleep(Duration::from_millis(50));
            let file = std::fs::read_to_string(browser.profile.join("DevToolsActivePort")).unwrap_or_default();
            browser.port = file.lines().next().and_then(|l| l.parse().ok()).unwrap_or(0);
        }
        browser
    }

    /// Новая вкладка с загруженной страницей; отдаёт её id.
    pub(super) fn open(&self, url: &str) -> String {
        let reply = ureq::put(&format!("http://127.0.0.1:{}/json/new?{url}", self.port)).call().expect("new tab");
        let tab: serde_json::Value = serde_json::from_str(&reply.into_string().unwrap()).unwrap();
        let deadline = Instant::now() + Duration::from_secs(30);
        loop {
            let list = ureq::get(&format!("http://127.0.0.1:{}/json/list", self.port)).call().unwrap().into_string().unwrap();
            let list: Vec<serde_json::Value> = serde_json::from_str(&list).unwrap();
            if list.iter().any(|t| t["id"] == tab["id"] && t["url"] == url && t["title"] != "") {
                return tab["id"].as_str().unwrap().to_string();
            }
            assert!(Instant::now() < deadline, "{url} did not load");
            std::thread::sleep(Duration::from_millis(50));
        }
    }
}

impl Drop for Browser {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        let _ = std::fs::remove_dir_all(&self.profile);
    }
}

pub(super) const PASSWORD: &str = "s3cret-site-pw";
pub(super) const TOTP_KEY: &str = "GEZDGNBVGY3TQOJQ";

/// Ловушки перед настоящими полями: скрытое, прозрачное и вынесенное за край.
const TRAPS: &str = r#"<input name="trap1" type="password" style="display:none"><input name="trap2" style="position:absolute;left:-9999px" autocomplete="username"><input name="trap3" type="password" style="opacity:0">"#;

fn page(body: &str) -> String {
    format!("<!doctype html><meta charset=utf-8><title>demo</title>{body}")
}

fn login_form(action: &str, error: &str) -> String {
    page(&format!(
        r#"{error}<form method="post" action="{action}">{TRAPS}<input name="email" type="email"><input name="password" type="password"><button>Sign in</button></form>"#
    ))
}

/// Банк, где логин подтверждают телефоном: поля вне форм, поле одноразового
/// пароля спрятано, отправляет форму-копию обработчик `keypress`. `sent` - страница
/// после отправки: то же поле под окном «подтвердите на телефоне», фон закрыт от
/// читалок, и `then` - чем кончается ожидание.
fn bank(action: &str, sent: Option<&str>) -> String {
    let modal = sent.map(|then| format!(r#"<div id="modal" style="position:fixed;inset:0;background:#0008">Confirm on your phone</div>{then}"#));
    let under = if sent.is_some() { r#" aria-hidden="true""# } else { "" };
    page(&format!(
        r#"<div id="back"{under}><input type="text" name="j_username" id="visiblej_username" required><input type="password" name="j_password" placeholder="Code from the OTP" style="display:none"></div><form id="send" method="post" action="{action}"><input type="hidden" name="j_username"><input type="hidden" name="j_password"><button type="button">Log in</button></form><script>visiblej_username.addEventListener('keypress', (event) => {{ if (event.which !== 13) return; send.elements.j_username.value = visiblej_username.value; send.requestSubmit(); }});</script>{}"#,
        modal.unwrap_or_default()
    ))
}

/// Ответ местного сайта: код, `Location` и тело.
fn route(method: &str, path: &str, body: &str, other: &str) -> (u16, String, String) {
    let ok = |html: String| (200, String::new(), html);
    let see = |to: &str| (303, to.to_string(), String::new());
    let good = body.contains(&format!("password={PASSWORD}"));
    let error = "<p>Wrong password</p>";
    let otp = page(r#"<form method="post" action="/otp"><input name="code" autocomplete="one-time-code"></form>"#);
    match (method, path.split('?').next().unwrap_or("")) {
        ("GET", "/one") => ok(login_form("/session", "")),
        ("POST", "/session") if good => see("/home"),
        ("POST", "/session") => ok(login_form("/session", error)),
        ("GET", "/home") => ok(page(r#"<h1>Dashboard</h1><input type="search" name="q">"#)),
        ("GET", "/two") => ok(page(r#"<form method="post" action="/two/email"><input name="email" type="email"></form>"#)),
        ("POST", "/two/email") => see("/two/password"),
        ("GET", "/two/password") => ok(login_form("/session", "").replace(r#"<input name="email" type="email">"#, "")),
        // Первый шаг уводит переходом на соседний сайт.
        ("GET", "/away") => ok(page(r#"<form method="post" action="/leave"><input name="email" type="email"></form>"#)),
        ("POST", "/leave") => see(&format!("{other}/two/password")),
        ("GET", "/code") => ok(login_form("/session-code", "")),
        ("POST", "/session-code") if good => see("/otp"),
        ("GET", "/otp") => ok(otp),
        ("POST", "/otp") => {
            let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs();
            let fits = [now, now - 30].iter().any(|at| body == format!("code={}", super::totp::code(TOTP_KEY, *at).unwrap()));
            if fits { see("/home") } else { ok(otp) }
        }
        // Отказ без перехода: форма прячется на время запроса и возвращается.
        ("GET", "/spa") => ok(page(
            r#"<form id="f"><input name="email" type="email"><input name="password" type="password"></form><p id="e"></p>
<script>f.onsubmit = async (event) => { event.preventDefault(); f.style.display = 'none';
await fetch('/spa-check', { method: 'POST', body: new URLSearchParams(new FormData(f)) });
setTimeout(() => { f.style.display = ''; e.textContent = 'Wrong password'; }, 150); };</script><button form="f">Sign in</button>"#,
        )),
        ("POST", "/spa-check") => ok("no".into()),
        ("GET", "/phone") => ok(login_form("/session-phone", "")),
        ("POST", "/session-phone") => see("/challenge"),
        ("GET", "/challenge") => ok(page("<p>Check your phone</p>")),
        ("GET", "/approved") => ok(login_form("/session-approved", "")),
        ("POST", "/session-approved") => see("/challenge-ok"),
        ("GET", "/challenge-ok") => ok(page(&format!(
            r#"<p>Check your phone</p><script>setTimeout(() => location = '{other}/home', 1200)</script>"#
        ))),
        // Подтверждение на телефоне приходит позже срока обычного поля.
        ("GET", "/late") => ok(login_form("/session-late", "")),
        ("POST", "/session-late") => see("/challenge-late"),
        ("GET", "/challenge-late") => ok(page(&format!(
            r#"<p>Check your phone</p><script>setTimeout(() => location = '{other}/home', 5000)</script>"#
        ))),
        // Страница уводит фокус с поля пароля.
        ("GET", "/thief") => ok(login_form("/session", "").replace(
            "<button>",
            r#"<input name="note"><script>document.querySelector('[name=password]').addEventListener('focus', () => setTimeout(() => document.querySelector('[name=note]').focus()))</script><button>"#,
        )),
        ("GET", "/get") => ok(page(r#"<form action="/session"><input name="email" type="email"><input name="password" type="password"><button>Sign in</button></form>"#)),
        ("GET", "/foreign") => ok(login_form(&format!("{other}/session"), "")),
        // После ввода пароля фокус уходит в чужую форму.
        ("GET", "/elsewhere") => ok(login_form("/session", "")
            + r#"<form method="post" action="/logout"><input name="q"></form><script>document.querySelector('[name=password]').addEventListener('input', () => setTimeout(() => document.querySelector('[name=q]').focus()))</script>"#),
        ("GET", "/register") => ok(page(
            r#"<form method="post" action="/session"><input name="email" type="email"><input type="password" name="password"><input type="password" name="again"></form>"#,
        )),
        ("GET", path @ ("/bank" | "/bank-ok" | "/bank-otp" | "/bank-away")) => ok(bank(path, None)),
        ("POST", "/bank") => ok(bank("/bank", Some(""))),
        // Подтверждение приходит позже срока обычного поля.
        ("POST", "/bank-ok") => ok(bank("/bank-ok", Some("<script>setTimeout(() => location = '/bank-home', 5000)</script>"))),
        ("POST", "/bank-otp") => ok(bank("/bank-otp", Some(
            "<script>setTimeout(() => { modal.remove(); back.removeAttribute('aria-hidden'); back.lastElementChild.style.display = ''; }, 300)</script>",
        ))),
        ("POST", "/bank-away") => ok(bank("/bank-away", Some(&format!("<script>setTimeout(() => location = '{other}/home', 1200)</script>")))),
        // Отказ без перехода: поле пересоздано с новым `id`, имени у него нет.
        ("GET", "/bank-rebuilt") => ok(page(
            r#"<input type="text" id="user-1"><p id="e"></p><script>document.addEventListener('keypress', async (event) => { if (event.which !== 13) return;
await fetch('/bank-check', { method: 'POST', body: event.target.value }); event.target.outerHTML = '<input type="text" id="user-2">'; e.textContent = 'Unknown user'; });</script>"#,
        )),
        ("POST", "/bank-check") => ok("no".into()),
        // Поле без имени, а после входа - кабинет со своим полем «телефон».
        ("GET", "/bank-nameless") => ok(page(
            r#"<input type="text" id="user-1"><script>document.addEventListener('keypress', (event) => { if (event.which === 13) location = '/bank-home'; });</script>"#,
        )),
        // Поле кода видно, но заперто, пока не подтверждён логин.
        ("GET", "/bank-code-locked") => ok(bank("/bank-code-locked", None).replace(r#"<div id="back">"#, r#"<div id="back"><input name="otp_code" disabled>"#)),
        // Поле кода рядом с логином уже есть: без кода отправлять нечего.
        ("GET", "/bank-code") => ok(bank("/bank-code", None).replace(r#"<div id="back">"#, r#"<div id="back"><input name="otp_code">"#)),
        // В кабинете есть своё поле «телефон» - это не поле входа.
        ("GET", "/bank-home") => ok(page(r#"<h1>Account</h1><input name="phone" placeholder="Phone number">"#)),
        _ => (404, String::new(), page("no such page")),
    }
}

/// Местный сайт на своём порту - то есть со своим origin.
pub(super) struct Site {
    pub(super) origin: String,
    requests: Arc<Mutex<Vec<String>>>,
}

impl Site {
    pub(super) fn start() -> Self {
        Self::with_other("")
    }

    /// `other` - origin соседнего сайта, куда уводят `/away` и `/challenge-ok`.
    pub(super) fn with_other(other: &str) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let requests = Arc::new(Mutex::new(Vec::new()));
        let (log, other) = (requests.clone(), other.to_string());
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let (log, other) = (log.clone(), other.clone());
                std::thread::spawn(move || {
                    let _ = serve(stream, &log, &other);
                });
            }
        });
        Self { origin, requests }
    }

    pub(super) fn url(&self, path: &str) -> String {
        format!("{}{path}", self.origin)
    }

    /// Отправленные формы: `<путь> <тело>`.
    pub(super) fn posts(&self) -> Vec<String> {
        self.requests.lock().unwrap().iter().filter_map(|r| r.strip_prefix("POST ").map(String::from)).collect()
    }

    pub(super) fn requests(&self) -> Vec<String> {
        self.requests.lock().unwrap().clone()
    }
}

fn serve(mut stream: std::net::TcpStream, log: &Mutex<Vec<String>>, other: &str) -> std::io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(30)))?;
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut line = String::new();
    reader.read_line(&mut line)?;
    let mut words = line.split_whitespace();
    let (method, path) = (words.next().unwrap_or("").to_string(), words.next().unwrap_or("").to_string());
    let mut length = 0;
    loop {
        let mut header = String::new();
        reader.read_line(&mut header)?;
        let header = header.trim().to_ascii_lowercase();
        if header.is_empty() {
            break;
        }
        if let Some(value) = header.strip_prefix("content-length:") {
            length = value.trim().parse().unwrap_or(0);
        }
    }
    let mut body = vec![0; length];
    reader.read_exact(&mut body)?;
    let body = String::from_utf8_lossy(&body).into_owned();
    if method.is_empty() {
        return Ok(());
    }
    log.lock().unwrap().push(format!("{method} {path} {body}").trim_end().to_string());
    let (code, location, html) = route(&method, &path, &body, other);
    let location = if location.is_empty() { String::new() } else { format!("Location: {location}\r\n") };
    write!(
        stream,
        "HTTP/1.1 {code} OK\r\n{location}Content-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{html}",
        html.len()
    )
}
