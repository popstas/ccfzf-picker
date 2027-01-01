//! Переключение языка в окнах пикера (Windows).
//!
//! Окно, скрытое не в фокусе (человек ушёл в другое, и его погасил blur), после
//! следующего показа залипает: клавиши идут пикеру, индикатор в трее врёт, а
//! Win+Space язык не меняет, пока не уйти в другое окно и не вернуться. На
//! стенде так залипали 13 показов окна Ask из 14, после Esc — ни одного из 30
//! (01.01). Почему так делает Windows, не выяснено; возврат фокуса внутри окна
//! (`SetFocus`) не лечит.
//!
//! Поэтому на первом же фокусе после такого скрытия пикер меняет активное окно
//! сам: отдаёт передний план своему прозрачному окну 1×1 и тут же забирает.
//! Остальные показы не трогает: буква, пришедшаяся на эту смену, пропадает.

#[cfg(windows)]
pub(crate) use win::{active, busy, hiding, is_front};

/// Не Windows — раскладка там одна на окно, делать нечего.
#[cfg(not(windows))]
pub(crate) fn hiding(_window: &tauri::WebviewWindow) {}
#[cfg(not(windows))]
pub(crate) fn active(_window: &tauri::WebviewWindow) {}
#[cfg(not(windows))]
pub(crate) fn busy() -> bool {
    false
}
#[cfg(not(windows))]
pub(crate) fn is_front(_window: &tauri::WebviewWindow) -> bool {
    false
}

#[cfg(windows)]
mod win {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Mutex;
    use std::time::Duration;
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

    /// Окна, скрытые не в фокусе и с тех пор фокуса не получавшие.
    static HIDDEN_AWAY: Mutex<Vec<isize>> = Mutex::new(Vec::new());
    /// Служебное окно впереди: уход фокуса — свой.
    static BUSY: AtomicBool = AtomicBool::new(false);

    /// Идёт ли свой уход: гашение по blur обязано его переждать.
    pub(crate) fn busy() -> bool {
        BUSY.load(Ordering::Relaxed)
    }

    /// Окно на деле переднее. Событие о вернувшемся фокусе идёт из WebView2 и
    /// после своего ухода опаздывает или теряется.
    pub(crate) fn is_front(window: &tauri::WebviewWindow) -> bool {
        window.hwnd().is_ok_and(|h| in_front(h.0 as isize))
    }

    /// Окно сейчас скроют. Звать до `hide()`: после него впереди уже другое.
    pub(crate) fn hiding(window: &tauri::WebviewWindow) {
        let Ok(hwnd) = window.hwnd() else { return };
        let hwnd = hwnd.0 as isize;
        mark(&mut HIDDEN_AWAY.lock().unwrap(), hwnd, in_front(hwnd));
    }

    /// Окно стало активным. Зовут и показ, и `Focused(true)`: скрытое окно
    /// бывает активно без события, а тихо открытый Answer фокус получает позже.
    pub(crate) fn active(window: &tauri::WebviewWindow) {
        let Ok(hwnd) = window.hwnd() else { return };
        let hwnd = hwnd.0 as isize;
        if !take(&mut HIDDEN_AWAY.lock().unwrap(), hwnd) {
            return;
        }
        std::thread::spawn(move || {
            for _ in 0..TRIES {
                std::thread::sleep(DELAY);
                if !in_front(hwnd) {
                    return;
                }
                // Под зажатыми клавишами не трогаем: хоткей и Alt+Tab ещё идут,
                // а клик, которым окно выбрали, смена окна оборвала бы.
                if !input_held() {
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

    /// Запомнить скрытое не в фокусе; скрытое в фокусе снимает прежнюю отметку.
    fn mark(away: &mut Vec<isize>, hwnd: isize, focused: bool) {
        away.retain(|h| *h != hwnd);
        if !focused {
            away.push(hwnd);
        }
    }

    /// Снять отметку; `true` — она была.
    fn take(away: &mut Vec<isize>, hwnd: isize) -> bool {
        let before = away.len();
        away.retain(|h| *h != hwnd);
        away.len() != before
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
    fn step_aside(hwnd: isize) -> windows::core::Result<()> {
        unsafe {
            let helper = CreateWindowExW(
                WS_EX_LAYERED | WS_EX_TOOLWINDOW, w!("Static"), w!(""), WS_POPUP, 0, 0, 1, 1, None, None, None, None,
            )?;
            let _ = SetLayeredWindowAttributes(helper, COLORREF(0), 0, LWA_ALPHA);
            let _ = ShowWindow(helper, SW_SHOWNOACTIVATE);
            // Пока создавали окно, человек мог уйти: чужой передний план не трогаем.
            if in_front(hwnd) {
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

        /// Лечится только показ после скрытия не в фокусе, и один раз.
        #[test]
        fn only_a_window_hidden_away_is_treated_once() {
            let mut away = Vec::new();
            mark(&mut away, 1, false);
            mark(&mut away, 1, false);
            mark(&mut away, 2, true);
            assert!(!take(&mut away, 2));
            assert!(take(&mut away, 1));
            assert!(!take(&mut away, 1));
            mark(&mut away, 1, false);
            mark(&mut away, 1, true);
            assert!(!take(&mut away, 1));
        }
    }
}
