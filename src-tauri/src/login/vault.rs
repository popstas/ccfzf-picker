//! Хранилище: официальный `bw` со своим каталогом данных. Мастер-пароль и ключ
//! сессии идут ему только переменными окружения, ключ сессии живёт в памяти и,
//! под подписью Windows Hello, в файле (`sealed.rs`).
//! Ничего из вывода `bw` в ошибки не попадает.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};

use serde_json::Value;

use super::config::Logins;
use super::{Credential, Secret};

#[derive(Debug, PartialEq)]
pub(crate) enum VaultError {
    BadPassword,
    /// Сессии нет или она истекла.
    Locked,
    NoItem,
    /// Текст показывается человеку: шаг и причина, без вывода `bw`.
    Failed(String),
}

pub(crate) struct Session {
    bw: String,
    data: PathBuf,
    key: Secret,
    server: String,
    email: String,
}

impl Session {
    /// Копия ключа сессии: сохранить под Windows Hello.
    pub(crate) fn key(&self) -> Secret {
        Secret::new(self.key.expose().into())
    }

    /// Открыто ли это хранилище теми настройками, что сейчас в `logins.yaml`.
    pub(crate) fn fits(&self, logins: &Logins) -> bool {
        self.bw == logins.bw && self.server == logins.server && self.email == logins.email
    }
}

/// Сколько ждать один вызов `bw`: сервер не отвечает - это отказ, а не вечное окно.
const WAIT: Duration = Duration::from_secs(60);
const PASSWORD_ENV: &str = "CCFZF_BW_PASSWORD";

struct Output {
    code: Option<i32>,
    stdout: String,
    stderr: String,
}

fn reader(mut from: impl Read + Send + 'static) -> std::thread::JoinHandle<String> {
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = from.read_to_end(&mut bytes);
        String::from_utf8_lossy(&bytes).into_owned()
    })
}

/// Один вызов `bw`. `secret` - переменная окружения, которой в аргументах не место.
fn run(bw: &str, data: &Path, args: &[&str], secret: Option<(&str, &Secret)>) -> Result<Output, VaultError> {
    let step = args[0];
    let mut command = crate::proc::hidden_command(bw);
    command
        .arg("--nointeraction")
        .args(args)
        .env("BITWARDENCLI_APPDATA_DIR", data)
        .env_remove("BW_SESSION")
        .env_remove(PASSWORD_ENV)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some((name, value)) = secret {
        command.env(name, value.expose());
    }
    let mut child = command.spawn().map_err(|e| VaultError::Failed(format!("cannot run bw: {e}")))?;
    let stdout = child.stdout.take().map(reader);
    let stderr = child.stderr.take().map(reader);
    let deadline = Instant::now() + WAIT;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(VaultError::Failed(format!("bw {step} did not answer")));
            }
        }
    };
    let text = |handle: Option<std::thread::JoinHandle<String>>| handle.and_then(|h| h.join().ok()).unwrap_or_default();
    Ok(Output { code: status.code(), stdout: text(stdout), stderr: text(stderr) })
}

/// Успешный вывод `bw` или причина отказа. Сам вывод в причину не попадает.
fn checked(output: Output, step: &str) -> Result<String, VaultError> {
    if output.code == Some(0) {
        return Ok(output.stdout);
    }
    let said = |what: &str| output.stderr.contains(what) || output.stdout.contains(what);
    Err(if said("Invalid master password") || said("Username or password is incorrect") {
        VaultError::BadPassword
    } else if said("Vault is locked") || said("You are not logged in") {
        VaultError::Locked
    } else if said("Not found.") {
        VaultError::NoItem
    } else {
        VaultError::Failed(format!("bw {step} failed (exit {})", output.code.unwrap_or(-1)))
    })
}

/// JSON из вывода: перед ним `bw` пишет свои предупреждения.
fn json_in(text: &str) -> Option<Value> {
    let start = if text.starts_with('{') { 0 } else { text.find("\n{")? + 1 };
    serde_json::Deserializer::from_str(&text[start..]).into_iter().next()?.ok()
}

/// `%APPDATA%\ccfzf-picker`, вне Windows - `~/.config/ccfzf-picker`.
pub(crate) fn app_dir() -> Result<PathBuf, VaultError> {
    if let Some(appdata) = std::env::var_os("APPDATA") {
        return Ok(PathBuf::from(appdata).join("ccfzf-picker"));
    }
    crate::state_path("").map_err(VaultError::Failed)
}

/// Свой каталог данных `bw`.
fn data_dir() -> Result<PathBuf, VaultError> {
    Ok(app_dir()?.join("bw"))
}

/// Открыть хранилище мастер-паролем; в первый раз - войти в аккаунт.
pub(crate) fn unlock(logins: &Logins, password: Secret) -> Result<Session, VaultError> {
    unlock_in(logins, password, &data_dir()?)
}

fn unlock_in(logins: &Logins, password: Secret, data: &Path) -> Result<Session, VaultError> {
    std::fs::create_dir_all(data).map_err(|e| VaultError::Failed(format!("cannot create the bw folder: {e}")))?;
    let bw = logins.bw.as_str();
    let status = checked(run(bw, data, &["status"], None)?, "status")?;
    let status = json_in(&status).unwrap_or_default();
    let mut state = status["status"].as_str();
    // Каталог мог остаться от прежней настройки: чужой аккаунт сначала выходит.
    let same = |was: &str, now: &str| was.trim_end_matches('/').eq_ignore_ascii_case(now.trim_end_matches('/'));
    let other = |name: &str, now: &str| status[name].as_str().is_some_and(|was| !same(was, now));
    if matches!(state, Some("locked" | "unlocked")) && (other("userEmail", &logins.email) || other("serverUrl", &logins.server)) {
        checked(run(bw, data, &["logout"], None)?, "logout")?;
        state = Some("unauthenticated");
    }
    let secret = Some((PASSWORD_ENV, &password));
    let (step, output) = match state {
        Some("unauthenticated") => {
            checked(run(bw, data, &["config", "server", &logins.server], None)?, "config")?;
            let args = ["login", &logins.email, "--passwordenv", PASSWORD_ENV, "--raw"];
            ("login", run(bw, data, &args, secret)?)
        }
        Some("locked" | "unlocked") => ("unlock", run(bw, data, &["unlock", "--passwordenv", PASSWORD_ENV, "--raw"], secret)?),
        _ => return Err(VaultError::Failed("bw status is not understood".into())),
    };
    let output = checked(output, step)?;
    // Ключ - последняя строка: предупреждения идут перед ним.
    let key = output.lines().map(str::trim).filter(|line| !line.is_empty()).next_back().unwrap_or("");
    if key.is_empty() || key.contains(char::is_whitespace) {
        return Err(VaultError::Failed(format!("bw {step} gave no session key")));
    }
    Ok(Session { bw: bw.into(), data: data.into(), key: Secret::new(key.into()), server: logins.server.clone(), email: logins.email.clone() })
}

/// Открыть сохранённым ключом сессии, без мастер-пароля.
pub(crate) fn resume(logins: &Logins, key: Secret) -> Result<Session, VaultError> {
    resume_in(logins, key, &data_dir()?)
}

fn resume_in(logins: &Logins, key: Secret, data: &Path) -> Result<Session, VaultError> {
    let session = Session { bw: logins.bw.clone(), data: data.into(), key, server: logins.server.clone(), email: logins.email.clone() };
    let secret = Some(("BW_SESSION", &session.key));
    checked(run(&session.bw, &session.data, &["unlock", "--check"], secret)?, "unlock --check")?;
    Ok(session)
}

/// Запись по id.
pub(crate) fn item(session: &Session, id: &str) -> Result<Credential, VaultError> {
    let secret = Some(("BW_SESSION", &session.key));
    // Пароль на сайте мог смениться, а запись - пропасть: попытки у аккаунта
    // считаны, и без связи с сервером входа нет.
    checked(run(&session.bw, &session.data, &["sync"], secret)?, "sync")?;
    let output = checked(run(&session.bw, &session.data, &["get", "item", id], secret)?, "get item")?;
    let item = json_in(&output).ok_or_else(|| VaultError::Failed("bw get item is not understood".into()))?;
    let field = |name: &str| {
        item["login"][name].as_str().filter(|v| !v.is_empty()).map(|v| Secret::new(v.to_string()))
    };
    match field("username") {
        Some(username) => Ok(Credential { username, password: field("password"), totp: field("totp") }),
        None => Err(VaultError::Failed("the vault item has no login".into())),
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    const ITEM: &str = "00000000-0000-0000-0000-000000000001";

    struct Fake {
        dir: PathBuf,
    }

    impl Fake {
        fn new(name: &str, status: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("ccfzf-bw-{}-{name}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join("status"), status).unwrap();
            Self { dir }
        }

        fn unlock(&self, password: &str) -> Result<Session, VaultError> {
            let logins = Logins {
                server: "https://vault.example.com".into(),
                email: "demo@example.com".into(),
                bw: concat!(env!("CARGO_MANIFEST_DIR"), "/fixtures/fake-bw.sh").into(),
                sites: Default::default(),
            };
            unlock_in(&logins, Secret::new(password.into()), &self.dir)
        }

        fn calls(&self) -> Vec<String> {
            std::fs::read_to_string(self.dir.join("calls")).unwrap().lines().map(String::from).collect()
        }
    }

    impl Drop for Fake {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    fn resume(bw: &Fake, key: &str) -> Result<Session, VaultError> {
        let logins = Logins {
            server: "https://vault.example.com".into(),
            email: "demo@example.com".into(),
            bw: concat!(env!("CARGO_MANIFEST_DIR"), "/fixtures/fake-bw.sh").into(),
            sites: Default::default(),
        };
        resume_in(&logins, Secret::new(key.into()), &bw.dir)
    }

    fn args(calls: &[String]) -> Vec<&str> {
        calls.iter().map(|c| c.split_once("args=[").unwrap().1.split_once(']').unwrap().0).collect()
    }

    #[test]
    fn first_time_logs_in_to_the_configured_server() {
        let bw = Fake::new("login", "unauthenticated");
        bw.unlock("master-pw").expect("вход");
        assert_eq!(
            args(&bw.calls()),
            [
                "--nointeraction status",
                "--nointeraction config server https://vault.example.com",
                "--nointeraction login demo@example.com --passwordenv CCFZF_BW_PASSWORD --raw",
            ]
        );
    }

    #[test]
    fn a_known_account_is_unlocked() {
        let bw = Fake::new("unlock", "locked");
        bw.unlock("master-pw").expect("разблокировка");
        assert_eq!(args(&bw.calls()), ["--nointeraction status", "--nointeraction unlock --passwordenv CCFZF_BW_PASSWORD --raw"]);
    }

    #[test]
    fn password_and_session_go_by_environment_never_by_arguments() {
        let bw = Fake::new("secrets", "locked");
        let session = bw.unlock("master-pw").unwrap();
        item(&session, ITEM).expect("запись");
        let calls = bw.calls();
        assert!(args(&calls).iter().all(|a| !a.contains("master-pw") && !a.contains("c2Vzc2lvbi1rZXk=")), "{calls:?}");
        // Пароль получает только разблокировка, ключ - только чтение.
        assert!(calls[0].ends_with("pw=unset session=unset"), "{}", calls[0]);
        assert!(calls[1].ends_with("pw=master-pw session=unset"), "{}", calls[1]);
        assert_eq!(args(&calls)[2..], ["--nointeraction sync", "--nointeraction get item 00000000-0000-0000-0000-000000000001"]);
        for call in &calls[2..] {
            assert!(call.ends_with("pw=unset session=c2Vzc2lvbi1rZXk="), "{call}");
        }
    }

    #[test]
    fn an_item_gives_login_password_and_totp_key() {
        let bw = Fake::new("item", "locked");
        let session = bw.unlock("master-pw").unwrap();
        let cred = item(&session, ITEM).unwrap();
        assert_eq!(cred.username.expose(), "demo");
        assert_eq!(cred.password.map(|p| p.expose().to_string()).as_deref(), Some("site-pw"));
        assert_eq!(cred.totp.map(|t| t.expose().to_string()).as_deref(), Some("JBSW Y3DP EHPK 3PXP"));
        assert!(item(&session, "00000000-0000-0000-0000-000000000002").unwrap().totp.is_none());
    }

    /// Банк с подтверждением на телефоне: в записи только логин.
    #[test]
    fn an_item_without_a_password_gives_the_login_alone() {
        let bw = Fake::new("phone", "locked");
        let session = bw.unlock("master-pw").unwrap();
        for id in ["00000000-0000-0000-0000-000000000004", "00000000-0000-0000-0000-000000000005"] {
            let cred = item(&session, id).expect("запись");
            assert_eq!(cred.username.expose(), "demo");
            assert!(cred.password.is_none(), "{id}");
        }
    }

    /// Локальная копия могла устареть, а попытки входа у аккаунта считаны.
    #[test]
    fn a_folder_of_another_account_is_logged_out_first() {
        for (name, file, was) in [("mail", "email", "old@example.com"), ("server", "server", "https://old.example.com")] {
            let bw = Fake::new(name, "locked");
            std::fs::write(bw.dir.join(file), was).unwrap();
            bw.unlock("master-pw").unwrap();
            assert_eq!(args(&bw.calls())[1..], ["--nointeraction logout", "--nointeraction config server https://vault.example.com", "--nointeraction login demo@example.com --passwordenv CCFZF_BW_PASSWORD --raw"]);
        }
        // Тот же аккаунт, записанный чуть иначе.
        let bw = Fake::new("same", "locked");
        std::fs::write(bw.dir.join("email"), "Demo@Example.com").unwrap();
        std::fs::write(bw.dir.join("server"), "https://vault.example.com/").unwrap();
        bw.unlock("master-pw").unwrap();
        assert_eq!(args(&bw.calls())[1..], ["--nointeraction unlock --passwordenv CCFZF_BW_PASSWORD --raw"]);
    }

    #[test]
    fn an_open_vault_knows_the_settings_it_was_opened_with() {
        let bw = Fake::new("fits", "locked");
        let session = bw.unlock("master-pw").unwrap();
        let mut logins = Logins {
            server: "https://vault.example.com".into(),
            email: "demo@example.com".into(),
            bw: session.bw.clone(),
            sites: Default::default(),
        };
        assert!(session.fits(&logins));
        logins.email = "other@example.com".into();
        assert!(!session.fits(&logins));
    }

    #[test]
    fn without_a_sync_no_entry_is_read() {
        let bw = Fake::new("offline", "locked");
        let session = bw.unlock("master-pw").unwrap();
        std::fs::write(bw.dir.join("offline"), "").unwrap();
        let got = item(&session, ITEM).map(drop);
        assert_eq!(got, Err(VaultError::Failed("bw sync failed (exit 1)".into())));
        assert!(!bw.calls().iter().any(|call| call.contains("get item")), "{:?}", bw.calls());
    }

    #[test]
    fn failures_are_named_and_carry_no_output() {
        let bw = Fake::new("fail", "locked");
        assert_eq!(bw.unlock("wrong").err(), Some(VaultError::BadPassword));
        let session = bw.unlock("master-pw").unwrap();
        assert_eq!(item(&session, "00000000-0000-0000-0000-000000000009").err(), Some(VaultError::NoItem));
        match item(&session, "00000000-0000-0000-0000-000000000003").err() {
            Some(VaultError::Failed(text)) => assert!(!text.contains("site-pw"), "{text}"),
            other => panic!("запись без логина: {other:?}"),
        }
        std::fs::write(bw.dir.join("locked"), "").unwrap();
        assert_eq!(item(&session, ITEM).err(), Some(VaultError::Locked));
    }

    #[test]
    fn a_saved_session_key_opens_the_vault_without_the_password() {
        let bw = Fake::new("resume", "locked");
        let first = bw.unlock("master-pw").unwrap();
        let session = resume(&bw, first.key().expose()).expect("открыто ключом");
        item(&session, ITEM).expect("запись");
        let calls = bw.calls();
        assert!(args(&calls).iter().all(|a| !a.contains("c2Vzc2lvbi1rZXk=")), "{calls:?}");
        let check = calls.iter().find(|c| c.contains("unlock --check")).expect("проверка ключа");
        assert!(check.ends_with("pw=unset session=c2Vzc2lvbi1rZXk="), "{check}");
    }

    #[test]
    fn a_stale_session_key_is_locked() {
        let bw = Fake::new("stale", "locked");
        assert_eq!(resume(&bw, "another-key").err(), Some(VaultError::Locked));
        std::fs::write(bw.dir.join("locked"), "").unwrap();
        assert_eq!(resume(&bw, "c2Vzc2lvbi1rZXk=").err(), Some(VaultError::Locked));
    }

    #[test]
    fn a_missing_bw_is_an_error_without_the_password() {
        let bw = Fake::new("missing", "locked");
        let logins = Logins { server: String::new(), email: String::new(), bw: "/nonexistent/bw".into(), sites: Default::default() };
        match unlock_in(&logins, Secret::new("master-pw".into()), &bw.dir).err() {
            Some(VaultError::Failed(text)) => assert!(!text.contains("master-pw"), "{text}"),
            other => panic!("{other:?}"),
        }
    }
}
