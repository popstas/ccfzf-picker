//! Один пикер на сеанс Windows: второй запуск выходит до значка в трее и хоткеев.
//!
//! Именованный мьютекс, а не `tauri-plugin-single-instance`: нужно только «первый
//! работает, второй выходит», и ради этого новая зависимость с перепиской между
//! процессами не окупается. Мьютекс снимает сама Windows вместе с процессом,
//! поэтому убитый пикер следующему запуску не мешает.
//! На маке второй экземпляр бандла не поднимает LaunchServices (`open`).

#[cfg(windows)]
pub fn already_running() -> bool {
    taken("Local\\ccfzf-picker")
}

#[cfg(not(windows))]
pub fn already_running() -> bool {
    false
}

#[cfg(windows)]
fn taken(name: &str) -> bool {
    use windows::core::HSTRING;
    use windows::Win32::Foundation::{GetLastError, ERROR_ACCESS_DENIED, ERROR_ALREADY_EXISTS};
    use windows::Win32::System::Threading::CreateMutexW;
    // Ручка не закрывается намеренно: мьютекс живёт, пока жив процесс.
    match unsafe { CreateMutexW(None, false, &HSTRING::from(name)) } {
        Ok(_) => (unsafe { GetLastError() }) == ERROR_ALREADY_EXISTS,
        // Мьютекс пикера, запущенного от администратора: он есть, но открыть не дают.
        Err(e) => e.code() == ERROR_ACCESS_DENIED.to_hresult(),
    }
}

#[cfg(test)]
mod tests {
    /// Значок в трее и хоткеи вешает уже Builder - страж обязан стоять до него.
    #[test]
    fn guard_stands_before_tauri() {
        let main = include_str!("main.rs").split_once("\nfn main() {").unwrap().1;
        let guard = main.find("single_instance::already_running()").expect("стража нет в main");
        assert!(guard < main.find("tauri::Builder::default()").unwrap());
    }

    #[cfg(windows)]
    #[test]
    fn second_claim_sees_the_first() {
        let name = format!("Local\\ccfzf-picker-test-{}", std::process::id());
        assert!(!super::taken(&name));
        assert!(super::taken(&name));
    }
}
