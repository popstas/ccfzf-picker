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
//! Делается это сразу после активации: позже человек уже печатает, и буква,
//! пришедшаяся на смену, пропадала (замер на окне Ask, 01.01).

#[cfg(windows)]
pub(crate) use win::{busy, focused, shown};

/// Не Windows — раскладка там одна на окно, делать нечего.
#[cfg(not(windows))]
pub(crate) fn shown(_window: &tauri::WebviewWindow) {}
#[cfg(not(windows))]
pub(crate) fn focused(_window: &tauri::WebviewWindow) {}
#[cfg(not(windows))]
pub(crate) fn busy() -> bool {
    false
}

#[cfg(windows)]
mod win {
    use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
    use std::sync::Mutex;
    use std::time::{Duration, Instant};
    use windows::core::w;
    use windows::Win32::Foundation::{COLORREF, HWND};
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, VK_LBUTTON, VK_MBUTTON, VK_RBUTTON,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DestroyWindow, DispatchMessageW, GetForegroundWindow, PeekMessageW, SetForegroundWindow,
        SetLayeredWindowAttributes, ShowWindow, LWA_ALPHA, MSG, PM_REMOVE, SW_SHOWNOACTIVATE, WS_EX_LAYERED,
        WS_EX_TOOLWINDOW, WS_POPUP,
    };

    /// Пауза после активации: дольше нельзя, человек начнёт печатать.
    const DELAY: Duration = Duration::from_millis(20);
    /// Сколько пауз ждать, пока отпустят мышь (около 5 с).
    const TRIES: usize = 250;
    /// Фокус, вернувшийся к тому же окну в этот срок, — наш собственный возврат.
    const OWN_RETURN: Duration = Duration::from_millis(500);

    /// Последняя просьба: прежние, ещё ждущие, бросают работу.
    static ASKED: AtomicU64 = AtomicU64::new(0);
    /// Служебное окно впереди: уход фокуса — свой.
    static BUSY: AtomicBool = AtomicBool::new(false);
    static LAST: Mutex<Option<(isize, Instant)>> = Mutex::new(None);

    /// Идёт ли свой уход: гашение по blur обязано его переждать.
    pub(crate) fn busy() -> bool {
        BUSY.load(Ordering::Relaxed)
    }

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
                // Клик, которым окно выбрали, ещё идёт: смена окна оборвала бы его.
                if !mouse_held() {
                    BUSY.store(true, Ordering::Relaxed);
                    let done = step_aside(hwnd);
                    BUSY.store(false, Ordering::Relaxed);
                    if let Err(e) = done {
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

    fn mouse_held() -> bool {
        [VK_LBUTTON, VK_RBUTTON, VK_MBUTTON].iter().any(|k| unsafe { GetAsyncKeyState(k.0 as i32) } < 0)
    }

    /// Отдать передний план служебному окну этого потока и забрать.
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
        for _ in 0..50 {
            pump();
            if in_front(hwnd) {
                return true;
            }
            std::thread::sleep(Duration::from_millis(1));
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
