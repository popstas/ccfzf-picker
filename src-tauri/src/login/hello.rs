//! Подтверждение человека перед входом: Windows Hello (лицо или PIN).

/// Сколько ждать ответа на окне Hello.
#[cfg(windows)]
const WAIT: std::time::Duration = std::time::Duration::from_secs(120);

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

#[cfg(windows)]
fn ask(hwnd: isize, message: &str) -> windows::core::Result<bool> {
    use windows::core::{factory, Interface, HSTRING};
    use windows::Security::Credentials::UI::{UserConsentVerificationResult, UserConsentVerifier};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::WinRT::{IUserConsentVerifierInterop, RoInitialize, RO_INIT_MULTITHREADED};
    use windows_future::{AsyncStatus, IAsyncInfo, IAsyncOperation};

    // Поток из пула: повторный вызов и чужой режим апартамента не ошибка.
    let _ = unsafe { RoInitialize(RO_INIT_MULTITHREADED) };
    let interop = factory::<UserConsentVerifier, IUserConsentVerifierInterop>()?;
    let asked: IAsyncOperation<UserConsentVerificationResult> = unsafe {
        interop.RequestVerificationForWindowAsync(HWND(hwnd as *mut core::ffi::c_void), &HSTRING::from(message))
    }?;
    let started = std::time::Instant::now();
    while asked.Status()? == AsyncStatus::Started {
        if started.elapsed() > WAIT {
            let _ = asked.cast::<IAsyncInfo>()?.Cancel();
            return Ok(false);
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    Ok(asked.GetResults()? == UserConsentVerificationResult::Verified)
}

#[cfg(not(windows))]
pub(crate) fn verify(_hwnd: isize, _message: &str) -> bool {
    false
}
