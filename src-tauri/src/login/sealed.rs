//! Ключ сессии `bw` на диске, зашифрованный подписью ключа Windows Hello: без
//! лица или PIN его не открыть. Мастер-пароль сюда не пишется.

use std::path::Path;

use aes_gcm::aead::rand_core::RngCore;
use aes_gcm::aead::{Aead, AeadCore, KeyInit, OsRng, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use sha2::{Digest, Sha256};

use super::config::Logins;
use super::Secret;

/// Имя файла в `vault::app_dir`.
pub(crate) const FILE: &str = "login-key.json";

#[derive(serde::Serialize, serde::Deserialize)]
pub(crate) struct Sealed {
    pub(crate) server: String,
    pub(crate) email: String,
    pub(crate) bw: String,
    /// Что подписывает ключ Hello; не секрет.
    pub(crate) challenge: [u8; 32],
    /// Когда сделан ключ Hello, секунды с 1970.
    #[serde(default)]
    pub(crate) made_at: Option<u64>,
    pub(crate) nonce: [u8; 12],
    pub(crate) data: Vec<u8>,
}

/// Новая строка на подпись.
pub(crate) fn challenge() -> [u8; 32] {
    let mut bytes = [0; 32];
    OsRng.fill_bytes(&mut bytes);
    bytes
}

/// Ключ шифра - SHA-256 подписи.
fn cipher(signature: &[u8]) -> Option<Aes256Gcm> {
    // От пустой подписи ключ известен всем: такой файл открылся бы без Hello.
    if signature.is_empty() {
        return None;
    }
    let mut key = Sha256::digest(signature);
    let cipher = Aes256Gcm::new(&key);
    key.fill(0);
    Some(cipher)
}

/// Чей это ключ сессии и когда сделан ключ Hello: с подменённым в файле не
/// расшифруется.
fn bound(server: &str, email: &str, bw: &str, made_at: Option<u64>) -> Vec<u8> {
    serde_json::json!([server, email, bw, made_at]).to_string().into_bytes()
}

/// Сколько после создания ключа его подписи не верят: молча Windows подписывала
/// только сразу после создания.
const YOUNG: i64 = 10 * 60;

/// Молодой ли ключ: неизвестное время и переведённые назад часы - тоже молодой.
pub(crate) fn young(age: Option<i64>) -> bool {
    !age.is_some_and(|age| age >= YOUNG)
}

pub(crate) fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |since| since.as_secs())
}

pub(crate) fn seal(logins: &Logins, challenge: [u8; 32], signature: &[u8], key: &Secret, made_at: u64) -> Result<Sealed, String> {
    let cipher = cipher(signature).ok_or("there is no signature")?;
    let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
    let aad = bound(&logins.server, &logins.email, &logins.bw, Some(made_at));
    let data = cipher
        .encrypt(&nonce, Payload { msg: key.expose().as_bytes(), aad: &aad })
        .map_err(|_| "cannot encrypt the session key")?;
    let (server, email, bw) = (logins.server.clone(), logins.email.clone(), logins.bw.clone());
    Ok(Sealed { server, email, bw, challenge, made_at: Some(made_at), nonce: nonce.into(), data })
}

impl Sealed {
    pub(crate) fn open(&self, signature: &[u8]) -> Option<Secret> {
        let aad = bound(&self.server, &self.email, &self.bw, self.made_at);
        let payload = Payload { msg: &self.data, aad: &aad };
        let plain = cipher(signature)?.decrypt(Nonce::from_slice(&self.nonce), payload).ok()?;
        String::from_utf8(plain).ok().map(Secret::new)
    }

    /// Возраст ключа в секундах; `None` - времени в файле нет.
    pub(crate) fn age(&self, now: u64) -> Option<i64> {
        self.made_at.and_then(|made| i64::try_from(made).ok()).map(|made| now as i64 - made)
    }

    /// Те ли настройки, что сейчас в `logins.yaml`.
    pub(crate) fn fits(&self, logins: &Logins) -> bool {
        self.server == logins.server && self.email == logins.email && self.bw == logins.bw
    }

    /// Нет файла или он испорчен - `None`.
    pub(crate) fn load(path: &Path) -> Option<Sealed> {
        serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()
    }

    /// Через временный файл: обрыв записи не оставляет половину.
    pub(crate) fn save(&self, path: &Path) -> Result<(), String> {
        let text = serde_json::to_string(self).map_err(|e| e.to_string())?;
        let temp = path.with_extension("tmp");
        path.parent()
            .map_or(Ok(()), std::fs::create_dir_all)
            .and_then(|()| std::fs::write(&temp, text))
            .and_then(|()| std::fs::rename(&temp, path))
            .map_err(|e| format!("cannot write {}: {e}", path.display()))
    }
}

pub(crate) fn erase(path: &Path) {
    match std::fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => ccfzf_log!("login: cannot erase {}: {e}", path.display()),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;

    const KEY: &str = "c2Vzc2lvbi1rZXktZm9yLXRlc3Rz";
    const SIGNATURE: &[u8] = b"signature of the challenge";

    fn logins() -> Logins {
        Logins { server: "https://vault.example.com".into(), email: "demo@example.com".into(), bw: "/opt/bw".into(), sites: Default::default() }
    }

    fn sealed() -> Sealed {
        seal(&logins(), [7; 32], SIGNATURE, &Secret::new(KEY.into()), 1_000_000).expect("зашифрован")
    }

    fn opened(sealed: &Sealed, signature: &[u8]) -> Option<String> {
        sealed.open(signature).map(|key| key.expose().to_string())
    }

    struct Dir(PathBuf);

    impl Dir {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("ccfzf-sealed-{}-{name}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            Self(dir)
        }

        fn file(&self) -> PathBuf {
            self.0.join("login-key.json")
        }
    }

    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn the_same_signature_opens_the_saved_key() {
        let dir = Dir::new("open");
        sealed().save(&dir.file()).expect("записан");
        let read = Sealed::load(&dir.file()).expect("прочитан");
        assert_eq!(read.challenge, [7; 32]);
        assert_eq!(opened(&read, SIGNATURE).as_deref(), Some(KEY));
    }

    #[test]
    fn another_signature_opens_nothing() {
        assert_eq!(opened(&sealed(), b"another signature"), None);
    }

    /// Ключ от пустой подписи известен всем: такой файл открылся бы без Hello.
    #[test]
    fn an_empty_signature_neither_seals_nor_opens() {
        assert!(seal(&logins(), [7; 32], b"", &Secret::new(KEY.into()), 1_000_000).is_err());
        assert_eq!(opened(&sealed(), b""), None);
    }

    #[test]
    fn a_changed_owner_or_time_in_the_file_opens_nothing() {
        let changes: [fn(&mut Sealed); 5] = [
            |s| s.server = "https://other.example.com".into(),
            |s| s.email = "other@example.com".into(),
            |s| s.bw = "/tmp/bw".into(),
            // Состаренный в файле ключ прошёл бы без второго окна.
            |s| s.made_at = Some(1),
            |s| s.made_at = None,
        ];
        for change in changes {
            let mut file = sealed();
            assert!(opened(&file, SIGNATURE).is_some());
            change(&mut file);
            assert_eq!(opened(&file, SIGNATURE), None);
        }
    }

    /// Молчаливую подпись видели только сразу после создания ключа.
    #[test]
    fn a_key_is_young_for_ten_minutes_and_when_the_time_is_unknown() {
        for (age, expected) in [(Some(0), true), (Some(599), true), (Some(600), false), (Some(86_400), false), (Some(-1), true), (None, true)] {
            assert_eq!(young(age), expected, "{age:?}");
        }
        assert_eq!(sealed().age(1_000_060), Some(60));
        assert_eq!(sealed().age(999_940), Some(-60), "часы перевели назад");
        let mut old = sealed();
        old.made_at = None;
        assert_eq!(old.age(1_000_060), None);
        // Число из чужого файла не должно ронять счёт.
        for made_at in [u64::MAX, 1 << 63] {
            old.made_at = Some(made_at);
            assert_eq!(old.age(1_000_060), None, "{made_at}");
        }
    }

    #[test]
    fn each_of_the_three_settings_must_match() {
        let file = sealed();
        assert!(file.fits(&logins()));
        let changes: [fn(&mut Logins); 3] = [|l| l.server = "https://other.example.com".into(), |l| l.email = "other@example.com".into(), |l| l.bw = "/tmp/bw".into()];
        for change in changes {
            let mut other = logins();
            change(&mut other);
            assert!(!file.fits(&other));
        }
    }

    #[test]
    fn the_file_holds_no_session_key() {
        let dir = Dir::new("plain");
        sealed().save(&dir.file()).unwrap();
        let text = std::fs::read(dir.file()).unwrap();
        let text = String::from_utf8_lossy(&text);
        assert!(!text.contains(KEY), "{text}");
        let bytes = serde_json::to_string(KEY.as_bytes()).unwrap();
        assert!(!text.contains(bytes.trim_matches(['[', ']'])), "ключ байтами: {text}");
    }

    #[test]
    fn a_broken_or_cut_file_is_nothing() {
        let dir = Dir::new("broken");
        sealed().save(&dir.file()).unwrap();
        let text = std::fs::read_to_string(dir.file()).unwrap();
        for bad in [&text[..text.len() / 2], "", "not json", "{}", &text.replace("\"challenge\":[7,", "\"challenge\":[")] {
            std::fs::write(dir.file(), bad).unwrap();
            assert!(Sealed::load(&dir.file()).is_none(), "{bad}");
        }
    }

    #[test]
    fn saving_replaces_the_file_and_erasing_removes_it() {
        let dir = Dir::new("replace");
        sealed().save(&dir.file()).unwrap();
        let second = seal(&logins(), [9; 32], SIGNATURE, &Secret::new(KEY.into()), 1_000_000).unwrap();
        second.save(&dir.file()).unwrap();
        assert_eq!(Sealed::load(&dir.file()).expect("прочитан").challenge, [9; 32]);
        assert_eq!(std::fs::read_dir(&dir.0).unwrap().count(), 1, "временный файл не остаётся");
        erase(&dir.file());
        assert!(!dir.file().exists());
        erase(&dir.file());
    }
}
