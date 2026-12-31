//! Переключение языка в окнах пикера (Windows).
//!
//! У окна два потока с раскладкой: верхнее окно живёт в пикере, а поле ввода —
//! в процессе WebView2, и фокус переходит к нему сразу за активацией. Примерно в
//! трети открытий хоткеем Windows остаётся привязанной не к тому потоку:
//! индикатор в трее врёт, а Win+Space язык не меняет, пока человек не уйдёт в
//! другое окно и не вернётся (31.12, замеры на стенде). Возврат фокуса внутри
//! окна (`SetFocus`) не лечит, лечит только смена активного окна.
//!
//! Поэтому через `DELAY` после получения фокуса пикер делает это сам: отдаёт
//! передний план своему прозрачному окну 1×1 и тут же забирает обратно.

#[cfg(windows)]
pub(crate) use win::settle;

/// Не Windows — раскладка там одна на окно, делать нечего.
#[cfg(not(windows))]
pub(crate) fn settle(_window: &tauri::WebviewWindow) {}

#[cfg(windows)]
mod win {
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::Mutex;
    use std::time::{Duration, Instant};
    use windows::core::w;
    use windows::Win32::Foundation::{COLORREF, HWND};
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, VK_CONTROL, VK_LBUTTON, VK_LWIN, VK_MBUTTON, VK_MENU, VK_RBUTTON, VK_RWIN, VK_SHIFT,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, GetForegroundWindow, SetForegroundWindow, SetLayeredWindowAttributes, ShowWindow, LWA_ALPHA,
        SW_HIDE, SW_SHOWNOACTIVATE, WS_EX_LAYERED, WS_EX_TOOLWINDOW, WS_POPUP,
    };

    /// Пауза после фокуса: переход внутрь WebView2 должен закончиться, иначе
    /// гонка повторится на возврате.
    const DELAY: Duration = Duration::from_millis(120);
    /// Сколько пауз ждать, пока отпустят клавиши и мышь (около 5 с).
    const TRIES: usize = 40;
    /// Фокус, вернувшийся к тому же окну в этот срок, — наш собственный возврат.
    const OWN_RETURN: Duration = Duration::from_millis(500);

    /// Последняя просьба: прежние, ещё ждущие, бросают работу.
    static ASKED: AtomicU64 = AtomicU64::new(0);
    static LAST: Mutex<Option<(isize, Instant)>> = Mutex::new(None);
    /// Служебное окно; живёт до конца процесса, как подложка (`scrim.rs`).
    static HELPER: Mutex<isize> = Mutex::new(0);

    /// Окно получило фокус (`Focused(true)`).
    pub(crate) fn settle(window: &tauri::WebviewWindow) {
        use tauri::Manager;
        let Ok(hwnd) = window.hwnd() else { return };
        let hwnd = hwnd.0 as isize;
        if own_return(*LAST.lock().unwrap(), hwnd, Instant::now()) {
            return;
        }
        let asked = ASKED.fetch_add(1, Ordering::Relaxed) + 1;
        let app = window.app_handle().clone();
        std::thread::spawn(move || {
            for _ in 0..TRIES {
                std::thread::sleep(DELAY);
                if ASKED.load(Ordering::Relaxed) != asked || !in_front(hwnd) {
                    return;
                }
                // Под зажатыми клавишами не трогаем: Win+Space и Alt+Tab ещё
                // идут, а мышью выделяют текст.
                if !input_held() {
                    let _ = app.run_on_main_thread(move || step_aside(hwnd));
                    return;
                }
            }
        });
    }

    fn own_return(last: Option<(isize, Instant)>, hwnd: isize, now: Instant) -> bool {
        last.is_some_and(|(h, at)| h == hwnd && now.duration_since(at) < OWN_RETURN)
    }

    fn in_front(hwnd: isize) -> bool {
        unsafe { GetForegroundWindow() }.0 as isize == hwnd
    }

    fn input_held() -> bool {
        [VK_LWIN, VK_RWIN, VK_MENU, VK_CONTROL, VK_SHIFT, VK_LBUTTON, VK_RBUTTON, VK_MBUTTON]
            .iter()
            .any(|k| unsafe { GetAsyncKeyState(k.0 as i32) } < 0)
    }

    /// Отдать передний план служебному окну и забрать. Только с главного
    /// потока: окно принадлежит ему.
    ///
    /// Гашение по blur этого не замечает: `blur_later` спрашивает фокус через
    /// 50 мс, а он к тому времени уже вернулся.
    fn step_aside(hwnd: isize) {
        if !in_front(hwnd) {
            return;
        }
        let helper = match helper() {
            Ok(h) => h,
            Err(e) => {
                ccfzf_log!("cannot create the input focus window: {e}");
                return;
            }
        };
        *LAST.lock().unwrap() = Some((hwnd, Instant::now()));
        unsafe {
            let _ = ShowWindow(helper, SW_SHOWNOACTIVATE);
            let _ = SetForegroundWindow(helper);
            if !SetForegroundWindow(HWND(hwnd as _)).as_bool() {
                ccfzf_log!("cannot return the foreground after the input focus window");
            }
            let _ = ShowWindow(helper, SW_HIDE);
        }
    }

    fn helper() -> windows::core::Result<HWND> {
        let mut saved = HELPER.lock().unwrap();
        if *saved == 0 {
            let hwnd = unsafe {
                CreateWindowExW(
                    WS_EX_LAYERED | WS_EX_TOOLWINDOW, w!("Static"), w!(""), WS_POPUP, 0, 0, 1, 1, None, None, None, None,
                )
            }?;
            unsafe { SetLayeredWindowAttributes(hwnd, COLORREF(0), 0, LWA_ALPHA) }?;
            *saved = hwnd.0 as isize;
        }
        Ok(HWND(*saved as _))
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        /// Свой возврат не повторяет уход, иначе окно мигало бы без конца;
        /// чужое окно и поздний фокус — обычные.
        #[test]
        fn only_a_quick_return_to_the_same_window_is_ours() {
            let at = Instant::now();
            assert!(own_return(Some((1, at)), 1, at + Duration::from_millis(20)));
            assert!(!own_return(Some((1, at)), 2, at + Duration::from_millis(20)));
            assert!(!own_return(Some((1, at)), 1, at + OWN_RETURN));
            assert!(!own_return(None, 1, at));
        }
    }
}
