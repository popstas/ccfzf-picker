//! Вход на сайт по просьбе агента (`claude-wt login`, ADR 0002): человек
//! подтверждает в окне пикера, пикер берёт запись из Bitwarden и заполняет
//! форму в Chrome. Наружу уходит только итог (`LoginResult`).

pub(crate) mod cdp;
pub(crate) mod config;
pub(crate) mod fill;
pub(crate) mod hello;
pub(crate) mod sealed;
#[cfg(test)]
mod test_browser;
pub(crate) mod totp;
pub(crate) mod vault;
pub(crate) mod window;

/// Итог запроса - всё, что узнаёт агент. Слова общие с CLI и менеджером окон.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum LoginResult {
    SignedIn,
    Denied,
    UnknownService,
    NoTab,
    SeveralTabs,
    WrongOrigin,
    FormNotFound,
    /// Сайт не принял пароль или код; второй попытки нет.
    Rejected,
    /// Дальше нужен человек: подтверждение или код на телефоне.
    PhonePending,
    VaultLocked,
    Error,
}

impl LoginResult {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::SignedIn => "signed_in",
            Self::Denied => "denied",
            Self::UnknownService => "unknown_service",
            Self::NoTab => "no_tab",
            Self::SeveralTabs => "several_tabs",
            Self::WrongOrigin => "wrong_origin",
            Self::FormNotFound => "form_not_found",
            Self::Rejected => "rejected",
            Self::PhonePending => "phone_pending",
            Self::VaultLocked => "vault_locked",
            Self::Error => "error",
        }
    }
}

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

/// Подпись ключа Hello и всё, что из неё сделано: при выходе из области
/// затирается.
pub(crate) struct Wiped(pub(crate) Vec<u8>);

impl Drop for Wiped {
    fn drop(&mut self) {
        self.0.fill(0);
        // Иначе компилятор вправе выбросить запись в буфер, который сейчас освободят.
        std::hint::black_box(&self.0);
    }
}

/// Запись из хранилища: логин, пароль и ключ второго фактора.
pub(crate) struct Credential {
    pub(crate) username: Secret,
    /// `None` - в записи только логин: вход подтверждает человек на телефоне.
    pub(crate) password: Option<Secret>,
    pub(crate) totp: Option<Secret>,
}
