//! Переключение языка в окнах пикера (Windows).
//!
//! После активации окна пикера Windows иногда оставляет переключатель языка
//! привязанным к прежнему окну: клавиши идут пикеру, индикатор в трее врёт, а
//! Win+Space язык не меняет, пока человек не уйдёт в другое окно и не вернётся.
//! На стенде так залипал каждый показ окна, скрытого не в фокусе (31.12).
//! Иногда окно становится активным вовсе без `EVENT_SYSTEM_FOREGROUND` и без
//! `Focused(true)`, поэтому зовут нас и показ (`shown`), и событие (`focused`).
//! Возврат фокуса внутри окна (`SetFocus`) не лечит.
//!
//! Поэтому пикер меняет активное окно сам: отдаёт передний план своему
//! прозрачному окну 1×1 и тут же забирает обратно. Окно это живёт в отдельном
//! потоке: с главного, где живёт и сам пикер, залипание проходило не всегда.

#[cfg(windows)]
pub(crate) use win::{focused, shown};

/// Не Windows — раскладка там одна на окно, делать нечего.
#[cfg(not(windows))]
pub(crate) fn shown(_window: &tauri::WebviewWindow) {}
#[cfg(not(windows))]
pub(crate) fn focused(_window: &tauri::WebviewWindow) {}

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
        CreateWindowExW, DestroyWindow, DispatchMessageW, GetForegroundWindow, PeekMessageW, SetForegroundWindow,
        SetLayeredWindowAttributes, ShowWindow, LWA_ALPHA, MSG, PM_REMOVE, SW_SHOWNOACTIVATE, WS_EX_LAYERED,
        WS_EX_TOOLWINDOW, WS_POPUP,
    };

    /// Пауза после активации: переход фокуса внутрь WebView2 должен закончиться.
    const DELAY: Duration = Duration::from_millis(120);
    /// Сколько пауз ждать, пока отпустят клавиши и мышь (около 5 с).
    const TRIES: usize = 40;
    /// Фокус, вернувшийся к тому же окну в этот срок, — наш собственный возврат.
    const OWN_RETURN: Duration = Duration::from_millis(500);

    /// Последняя просьба: прежние, ещё ждущие, бросают работу.
    static ASKED: AtomicU64 = AtomicU64::new(0);
    static LAST: Mutex<Option<(isize, Instant)>> = Mutex::new(None);

    /// Окно показано с фокусом.
    pub(crate) fn shown(window: &tauri::WebviewWindow) {
        if let Ok(hwnd) = window.hwnd() {
            settle(hwnd.0 as isize);
        }
    }

    /// Окно получило фокус (`Focused(true)`).
    pub(crate) fn focused(window: &tauri::WebviewWindow) {
        let Ok(hwnd) = window.hwnd() else { return };
        let hwnd = hwnd.0 as isize;
        if !own_return(*LAST.lock().unwrap(), hwnd, Instant::now()) {
            settle(hwnd);
        }
    }

    fn settle(hwnd: isize) {
        let asked = ASKED.fetch_add(1, Ordering::Relaxed) + 1;
        std::thread::spawn(move || {
            for _ in 0..TRIES {
                std::thread::sleep(DELAY);
                if ASKED.load(Ordering::Relaxed) != asked || !in_front(hwnd) {
                    return;
                }
                // Под зажатыми клавишами не трогаем: Win+Space и Alt+Tab ещё
                // идут, а мышью выделяют текст.
                if !input_held() {
                    if let Err(e) = step_aside(hwnd) {
                        ccfzf_log!("cannot create the input focus window: {e}");
                    }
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

    /// Отдать передний план служебному окну этого потока и забрать.
    ///
    /// Гашение по blur этого не замечает: `blur_later` спрашивает фокус через
    /// 50 мс, а он к тому времени уже вернулся.
    fn step_aside(hwnd: isize) -> windows::core::Result<()> {
        unsafe {
            let helper = CreateWindowExW(
                WS_EX_LAYERED | WS_EX_TOOLWINDOW, w!("Static"), w!(""), WS_POPUP, 0, 0, 1, 1, None, None, None, None,
            )?;
            let _ = SetLayeredWindowAttributes(helper, COLORREF(0), 0, LWA_ALPHA);
            let _ = ShowWindow(helper, SW_SHOWNOACTIVATE);
            // Пока создавали окно, человек мог уйти: чужой передний план не трогаем.
            if in_front(hwnd) {
                *LAST.lock().unwrap() = Some((hwnd, Instant::now()));
                let own = helper.0 as isize;
                let _ = SetForegroundWindow(helper);
                wait_front(own);
                // Ноль — смена ещё идёт: не забрать план тогда значило бы
                // оставить окно залипшим. Чужое окно впереди — человек ушёл сам.
                if [0, own, hwnd].contains(&(GetForegroundWindow().0 as isize)) {
                    let _ = SetForegroundWindow(HWND(hwnd as _));
                    if !wait_front(hwnd) {
                        ccfzf_log!("cannot return the foreground after the input focus window");
                    }
                }
            }
            DestroyWindow(helper)
        }
    }

    /// Дождаться, пока окно станет передним: смена идёт не сразу.
    fn wait_front(hwnd: isize) -> bool {
        for _ in 0..10 {
            pump();
            if in_front(hwnd) {
                return true;
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        false
    }

    /// Разобрать сообщения потока: активация доходит до окна через них.
    fn pump() {
        let mut msg = MSG::default();
        while unsafe { PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE) }.as_bool() {
            unsafe { DispatchMessageW(&msg) };
        }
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
