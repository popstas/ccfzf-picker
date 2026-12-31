//! Вход на сайт по просьбе агента (`claude-wt login`, ADR 0002): человек
//! подтверждает в окне пикера, пикер берёт запись из Bitwarden и заполняет
//! форму в Chrome. Наружу уходит только итог (`LoginResult`).

pub(crate) mod config;
pub(crate) mod totp;
pub(crate) mod vault;

/// Значение, которому нельзя в лог, ответ и аргументы процесса: `Debug`,
/// `Display` и `Serialize` у него нет намеренно.
pub(crate) struct Secret(String);

impl Secret {
    pub(crate) fn new(value: String) -> Self {
        Self(value)
    }

    pub(crate) fn expose(&self) -> &str {
        &self.0
    }
}

/// Запись из хранилища: логин, пароль и ключ второго фактора.
pub(crate) struct Credential {
    pub(crate) username: Secret,
    pub(crate) password: Secret,
    pub(crate) totp: Option<Secret>,
}
