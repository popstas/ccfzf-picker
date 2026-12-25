//! Память webview скрытых окон: `MemoryUsageTargetLevel` Low на гашении и Normal
//! перед показом. WebView2 вытесняет память неактивной страницы, скрипты при
//! этом идут, а тронутое ими возвращается само (замеры — `docs/TODO.md`).
//! Не на Windows — пустышка.

use std::time::Duration;

/// Уровень памяти окна. Отказ (WebView2 старше `ICoreWebView2_19`) — строка в
/// лог, окно работает как раньше.
#[cfg(windows)]
pub(crate) fn set_low(window: &tauri::WebviewWindow, low: bool) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
    };
    use windows::core::Interface;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::IsWindowVisible;

    let label = window.label().to_string();
    let Ok(hwnd) = window.hwnd() else { return };
    let hwnd = hwnd.0 as isize;
    let level = if low { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW } else { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL };
    let sent = window.with_webview(move |webview| unsafe {
        // Проверка здесь, на главном потоке: пока просьба шла, окно могли показать.
        if low && IsWindowVisible(HWND(hwnd as _)).as_bool() {
            return;
        }
        let set = webview
            .controller()
            .CoreWebView2()
            .and_then(|w| w.cast::<ICoreWebView2_19>())
            .and_then(|w| w.SetMemoryUsageTargetLevel(level));
        if let Err(e) = set {
            ccfzf_log!("cannot set webview memory level of {label}: {e}");
        }
    });
    if let Err(e) = sent {
        ccfzf_log!("cannot reach the webview of {}: {e}", window.label());
    }
}

#[cfg(not(windows))]
pub(crate) fn set_low(_window: &tauri::WebviewWindow, _low: bool) {}

/// Окно, скрытое с самого запуска, гашения не проходило — Low ему после
/// загрузки страницы.
/// shortcut: пауза вместо сигнала страницы — Low, поставленный раньше её первой
/// отрисовки, она сама бы и подняла; окажется свежий старт тяжёлым — слать
/// сигнал из `start()`.
pub(crate) fn low_after_load(window: tauri::WebviewWindow) {
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(5));
        set_low(&window, true);
    });
}
