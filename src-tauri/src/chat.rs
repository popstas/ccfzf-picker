//! Окно переписки сессий (`chat.html`): пары сессий слева, письма пары справа.
//! Данные — `ccfzf --messages`, спрашивает страница, пока окно видно. Живёт как
//! окно View: по требованию и `view.keepMinutes` скрытым (`view::Life`).

use std::sync::Mutex;

use serde_json::Value;
use tauri::{Emitter, Manager};

use crate::{state_source, view, Win};

#[derive(Default)]
pub(crate) struct Chat {
    pub(crate) life: view::Life,
    /// Пара, на которой просили открыть окно: страница забирает её один раз.
    pair: Mutex<Option<String>>,
}

/// Письма читают окно переписки, список и Answer: конверты в них из тех же писем.
fn may_read(label: &str) -> Result<(), String> {
    if [Win::Chat, Win::Picker, Win::Answers].iter().all(|w| w.label() != label) {
        return Err("this window may not read messages".into());
    }
    Ok(())
}

/// Ключ пары — два id сессий через `|`, как у страницы (`ChatPage.pairKey`).
fn is_pair(key: &str) -> bool {
    matches!(key.split_once('|'), Some((a, b))
        if state_source::looks_like_session_id(a) && state_source::looks_like_session_id(b))
}

/// Подъём чужого окна и отложенная пара — только своей странице.
fn only_chat(label: &str) -> Result<(), String> {
    if label != Win::Chat.label() {
        return Err("only the messages window may do this".into());
    }
    Ok(())
}

/// Показать окно, видимое — поднять. С парой (конверт или строка письма списка) —
/// на ней; без пары (кнопка, `Ctrl+Shift+M`) окно остаётся на прежней.
/// `async` — окно строится не с главного потока (`view::ensure`).
#[tauri::command]
pub(crate) async fn chat_open(app: tauri::AppHandle, pair: Option<String>) -> Result<(), String> {
    if pair.as_deref().is_some_and(|key| !is_pair(key)) {
        return Err("not a session pair".into());
    }
    crate::blocking("chat_open", move || {
        let state = app.state::<Chat>();
        let _held = state.life.hold();
        if let Some(key) = &pair {
            *state.pair.lock().unwrap() = Some(key.clone());
        }
        view::ensure(&app, Win::Chat)?;
        // Открытому окну; свежее событие пропустит и заберёт пару `chat_current`.
        if let Some(key) = pair {
            let _ = app.emit_to(Win::Chat.label(), "chat-pair", key);
        }
        crate::show_window(&app, Win::Chat, None, true);
        Ok(())
    })
    .await
}

#[tauri::command]
pub(crate) async fn chat_messages(window: tauri::WebviewWindow, source: String, request: Value) -> Result<Value, String> {
    may_read(window.label())?;
    let source = state_source::Source::from_label(&source);
    crate::blocking("chat_messages", move || state_source::messages(&source, &request.to_string())).await
}

/// Пара, на которой просили открыть окно; после чтения пусто.
#[tauri::command]
pub(crate) fn chat_current(window: tauri::WebviewWindow, state: tauri::State<Chat>) -> Result<Option<String>, String> {
    only_chat(window.label())?;
    Ok(state.pair.lock().unwrap().take())
}

/// Клик по имени: окно сессии поднимает страница списка — тем же кодом, что имя
/// в тексте Answer. Само окно списка не показывается.
#[tauri::command]
pub(crate) fn chat_focus(window: tauri::WebviewWindow, id: String) -> Result<(), String> {
    only_chat(window.label())?;
    window.emit_to(Win::Picker.label(), "chat-focus", id).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn письма_отдаются_окну_переписки_списку_и_answer() {
        for label in ["chat", "picker", "answers"] {
            assert!(may_read(label).is_ok(), "{label}");
        }
        for label in ["ask", "view", "settings"] {
            assert!(may_read(label).is_err(), "{label}");
        }
    }

    /// Подъём чужого окна и пара, отложенная для окна, — только его странице.
    #[test]
    fn поднять_окно_сессии_просит_только_переписка() {
        assert!(only_chat("chat").is_ok());
        for label in ["picker", "ask", "answers", "view", "settings"] {
            assert!(only_chat(label).is_err(), "{label}");
        }
    }

    #[test]
    fn ключ_пары_это_два_id_сессий() {
        let (a, b) = ("11111111-2222-3333-4444-555555555555", "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee");
        assert!(is_pair(&format!("{a}|{b}")));
        for bad in [a.to_string(), format!("{a}|"), format!("{a}|{b}|{a}"), format!("{a}|b"), "a|b".to_string(), String::new()] {
            assert!(!is_pair(&bad), "{bad}");
        }
    }
}
