//! Windows Hello (лицо или PIN): подтверждение человека перед входом и подпись
//! ключом Hello, которой открывается сохранённый ключ сессии `bw` (`sealed.rs`).
//! Подпись и вывод Windows в лог не идут.

use std::time::Duration;

use super::Wiped;

/// Сколько ждать ответа на окне Hello.
#[cfg(windows)]
const WAIT: Duration = Duration::from_secs(120);
/// Быстрее человек окну Hello не отвечает: подпись сразу после создания ключа
/// Windows отдаёт без окна (проба: 0,2 с против 3,7 с с окном). Это запасная
/// проверка, а не гарантия: молодому ключу не верят и при долгой подписи
/// (`sealed::young`).
#[cfg(any(windows, test))]
const UNASKED: Duration = Duration::from_secs(1);
/// Имя ключа в Windows Hello.
#[cfg(windows)]
const KEY_NAME: &str = "ccfzf-picker-login";

/// Что вышло с подписью.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) enum Signed {
    /// `asked` - подпись шла так долго, что похоже на ответ человека; `took` - сколько.
    Yes { signature: Wiped, asked: bool, took: Duration },
    /// Человек отменил или не ответил в срок.
    Denied,
    /// Подписать нечем: ключа нет, Windows так не умеет или Hello ответил ошибкой.
    NoKey,
}

/// `KeyCredentialStatus` и время на подпись; `None` - срок вышел. Отказ - только
/// отмена и срок: остальное бывает постоянным, и по отказу файл остался бы навсегда.
#[cfg(any(windows, test))]
fn signed(status: Option<i32>, took: Duration, signature: Wiped) -> Signed {
    const SUCCESS: i32 = 0;
    const USER_CANCELED: i32 = 3;
    match status {
        Some(SUCCESS) if !signature.0.is_empty() => Signed::Yes { signature, asked: took >= UNASKED, took },
        Some(USER_CANCELED) | None => Signed::Denied,
        _ => Signed::NoKey,
    }
}

/// `true` - только «Verified»; отмена, отказ, срок и машина без Hello - `false`.
/// `hwnd` - окно запроса: окно Hello встаёт над ним.
#[cfg(windows)]
pub(crate) fn verify(hwnd: isize, message: &str) -> bool {
    match ask(hwnd, message) {
        Ok(verified) => verified,
        Err(e) => {
            ccfzf_log!("login: Windows Hello: {e}");
            false
        }
    }
}

/// Ждать ответа окна Hello; `None` - срок вышел, окно снято.
#[cfg(windows)]
fn wait<T: windows::core::RuntimeType + 'static>(asked: &windows_future::IAsyncOperation<T>) -> windows::core::Result<Option<T>> {
    use windows::core::Interface;
    use windows_future::{AsyncStatus, IAsyncInfo};

    let started = std::time::Instant::now();
    while asked.Status()? == AsyncStatus::Started {
        if started.elapsed() > WAIT {
            let _ = asked.cast::<IAsyncInfo>()?.Cancel();
            return Ok(None);
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    asked.GetResults().map(Some)
}

/// Поток из пула: повторный вызов и чужой режим апартамента не ошибка.
#[cfg(windows)]
fn init() {
    use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};
    let _ = unsafe { RoInitialize(RO_INIT_MULTITHREADED) };
}

#[cfg(windows)]
fn ask(hwnd: isize, message: &str) -> windows::core::Result<bool> {
    use windows::core::{factory, HSTRING};
    use windows::Security::Credentials::UI::{UserConsentVerificationResult, UserConsentVerifier};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::WinRT::IUserConsentVerifierInterop;
    use windows_future::IAsyncOperation;

    init();
    let interop = factory::<UserConsentVerifier, IUserConsentVerifierInterop>()?;
    let asked: IAsyncOperation<UserConsentVerificationResult> = unsafe {
        interop.RequestVerificationForWindowAsync(HWND(hwnd as *mut core::ffi::c_void), &HSTRING::from(message))
    }?;
    Ok(wait(&asked)? == Some(UserConsentVerificationResult::Verified))
}

/// Новый ключ (прежний заменяется) и подпись им. Окно Hello - при создании, а
/// подпись после него проходит молча: подтверждением входа она не служит.
#[cfg(windows)]
pub(crate) fn create_and_sign(hwnd: isize, challenge: &[u8; 32]) -> Signed {
    settle(winrt::create_and_sign(hwnd, challenge))
}

#[cfg(windows)]
pub(crate) fn sign(hwnd: isize, challenge: &[u8; 32]) -> Signed {
    settle(winrt::sign(hwnd, challenge))
}

#[cfg(windows)]
fn settle(result: windows::core::Result<Signed>) -> Signed {
    result.unwrap_or_else(|e| {
        ccfzf_log!("login: Windows Hello: {e}");
        Signed::NoKey
    })
}

/// Ключи Hello с окном-владельцем. Оконных методов в крейте `windows` нет,
/// интерфейсы объявлены по метаданным windows-rs: порядок аргументов - оттуда.
#[cfg(windows)]
#[allow(non_snake_case)] // Имена методов - как в WinRT.
mod winrt {
    use core::ffi::c_void;
    use std::time::Instant;

    use windows::core::{factory, Array, Interface, HSTRING};
    use windows::Security::Credentials::{KeyCredential, KeyCredentialCreationOption, KeyCredentialManager, KeyCredentialOperationResult, KeyCredentialRetrievalResult, KeyCredentialStatus};
    use windows::Security::Cryptography::CryptographicBuffer;
    use windows::UI::WindowId;
    use windows_future::IAsyncOperation;

    use super::{init, signed, wait, Signed, Wiped, KEY_NAME};

    #[windows_core::interface("050deb3b-b19c-4635-9df6-5650d66c62b1")]
    unsafe trait IKeyCredentialWithWindow: windows_core::IUnknown {
        // Три места `IInspectable` в таблице методов; не зовутся.
        unsafe fn GetIids(&self);
        unsafe fn GetRuntimeClassName(&self);
        unsafe fn GetTrustLevel(&self);
        unsafe fn RequestSignForWindowAsync(&self, window: WindowId, data: *mut c_void, operation: *mut *mut c_void) -> windows_core::HRESULT;
    }

    #[windows_core::interface("30b1b9c9-61ef-43e8-88ac-cc433b38d1a6")]
    unsafe trait IKeyCredentialManagerCreateWithWindowStatics: windows_core::IUnknown {
        // Три места `IInspectable` в таблице методов; не зовутся.
        unsafe fn GetIids(&self);
        unsafe fn GetRuntimeClassName(&self);
        unsafe fn GetTrustLevel(&self);
        unsafe fn RequestCreateForWindowAsync(&self, window: WindowId, name: *mut c_void, option: KeyCredentialCreationOption, operation: *mut *mut c_void) -> windows_core::HRESULT;
    }

    fn window(hwnd: isize) -> WindowId {
        WindowId { Value: hwnd as u64 }
    }

    pub(super) fn create_and_sign(hwnd: isize, challenge: &[u8; 32]) -> windows::core::Result<Signed> {
        init();
        let statics = factory::<KeyCredentialManager, IKeyCredentialManagerCreateWithWindowStatics>()?;
        let name = HSTRING::from(KEY_NAME);
        let mut operation = std::ptr::null_mut();
        // `name` жив до конца вызова: в ABI уходит сам указатель HSTRING.
        let raw = unsafe { std::mem::transmute_copy::<HSTRING, *mut c_void>(&name) };
        unsafe { statics.RequestCreateForWindowAsync(window(hwnd), raw, KeyCredentialCreationOption::ReplaceExisting, &mut operation) }.ok()?;
        // Успех HRESULT - операция в `operation` есть.
        let operation = unsafe { IAsyncOperation::<KeyCredentialRetrievalResult>::from_raw(operation) };
        retrieved(hwnd, wait(&operation)?, challenge)
    }

    pub(super) fn sign(hwnd: isize, challenge: &[u8; 32]) -> windows::core::Result<Signed> {
        init();
        let operation = KeyCredentialManager::OpenAsync(&HSTRING::from(KEY_NAME))?;
        retrieved(hwnd, wait(&operation)?, challenge)
    }

    fn retrieved(hwnd: isize, result: Option<KeyCredentialRetrievalResult>, challenge: &[u8; 32]) -> windows::core::Result<Signed> {
        let Some(result) = result else { return Ok(Signed::Denied) };
        let status = result.Status()?;
        if status != KeyCredentialStatus::Success {
            return Ok(signed(Some(status.0), Default::default(), Wiped(Vec::new())));
        }
        request_sign(hwnd, &result.Credential()?, challenge)
    }

    fn request_sign(hwnd: isize, credential: &KeyCredential, challenge: &[u8; 32]) -> windows::core::Result<Signed> {
        let data = CryptographicBuffer::CreateFromByteArray(challenge)?;
        let windowed = credential.cast::<IKeyCredentialWithWindow>()?;
        let mut operation = std::ptr::null_mut();
        let started = Instant::now();
        unsafe { windowed.RequestSignForWindowAsync(window(hwnd), data.as_raw(), &mut operation) }.ok()?;
        let operation = unsafe { IAsyncOperation::<KeyCredentialOperationResult>::from_raw(operation) };
        let Some(result) = wait(&operation)? else { return Ok(Signed::Denied) };
        let took = started.elapsed();
        let status = result.Status()?;
        let mut signature = Wiped(Vec::new());
        if status == KeyCredentialStatus::Success {
            let mut bytes = Array::<u8>::new();
            CryptographicBuffer::CopyToByteArray(&result.Result()?, &mut bytes)?;
            signature.0 = bytes.to_vec();
            bytes.fill(0);
        }
        Ok(signed(Some(status.0), took, signature))
    }
}

#[cfg(not(windows))]
pub(crate) fn verify(_hwnd: isize, _message: &str) -> bool {
    false
}

#[cfg(not(windows))]
pub(crate) fn create_and_sign(_hwnd: isize, _challenge: &[u8; 32]) -> Signed {
    Signed::NoKey
}

#[cfg(not(windows))]
pub(crate) fn sign(_hwnd: isize, _challenge: &[u8; 32]) -> Signed {
    Signed::NoKey
}

#[cfg(test)]
mod tests {
    use super::*;

    fn from(status: Option<i32>, millis: u64, signature: &[u8]) -> Signed {
        signed(status, Duration::from_millis(millis), Wiped(signature.to_vec()))
    }

    /// Проба: с окном - от 3,7 с, сразу после создания ключа - 0,2 с без окна.
    #[test]
    fn only_a_signature_that_waited_for_the_person_counts_as_asked() {
        for (millis, expected) in [(3700, true), (1000, true), (999, false), (191, false)] {
            match from(Some(0), millis, b"signature") {
                Signed::Yes { signature, asked, took } => {
                    assert_eq!((signature.0.as_slice(), asked), (b"signature".as_slice(), expected), "{millis} ms");
                    assert_eq!(took, Duration::from_millis(millis));
                }
                _ => panic!("{millis} ms: подпись есть"),
            }
        }
    }

    #[test]
    fn only_a_cancel_and_a_timeout_are_refusals() {
        for status in [Some(3), None] {
            assert!(matches!(from(status, 5000, b"signature"), Signed::Denied), "{status:?}");
        }
    }

    /// Постоянная ошибка как отказ давала бы `denied`, пока файл не удалят руками.
    #[test]
    fn anything_else_leaves_no_key_to_sign_with() {
        // Нет ключа, ошибка, «лучше пароль», ключ уже есть, устройство заперто, новый статус.
        for status in [2, 1, 4, 5, 6, 99] {
            assert!(matches!(from(Some(status), 100, b"signature"), Signed::NoKey), "{status}");
        }
        assert!(matches!(from(Some(0), 5000, b""), Signed::NoKey), "пустая подпись");
    }
}
