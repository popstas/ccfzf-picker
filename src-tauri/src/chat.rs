//! Окно переписки сессий (`chat.html`): пары сессий слева, письма пары справа.
//! Данные — `ccfzf --messages`, спрашивает страница, пока окно видно. Живёт как
//! окно View: по требованию и `view.keepMinutes` скрытым (`view::Life`).

use serde_json::Value;
use tauri::{Emitter, Manager};

use crate::{state_source, view, Win};

#[derive(Default)]
pub(crate) struct Chat(pub(crate) view::Life);

/// Письма и подъём чужого окна — только своей странице.
fn only_chat(label: &str) -> Result<(), String> {
    if label != Win::Chat.label() {
        return Err("only the messages window may do this".into());
    }
    Ok(())
}

/// Кнопка с конвертом и `Ctrl+Shift+M` списка: показать окно, видимое — поднять.
/// `async` — окно строится не с главного потока (`view::ensure`).
#[tauri::command]
pub(crate) async fn chat_open(app: tauri::AppHandle) -> Result<(), String> {
    crate::blocking("chat_open", move || {
        let state = app.state::<Chat>();
        let _held = state.0.hold();
        view::ensure(&app, Win::Chat)?;
        crate::show_window(&app, Win::Chat, None, true);
        Ok(())
    })
    .await
}

#[tauri::command]
pub(crate) async fn chat_messages(window: tauri::WebviewWindow, source: String, request: Value) -> Result<Value, String> {
    only_chat(window.label())?;
    let source = state_source::Source::from_label(&source);
    crate::blocking("chat_messages", move || state_source::messages(&source, &request.to_string())).await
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

    /// Тексты писем и подъём чужого окна — только странице переписки.
    #[test]
    fn письма_отдаются_только_окну_переписки() {
        assert!(only_chat("chat").is_ok());
        for label in ["picker", "ask", "answers", "view", "settings"] {
            assert!(only_chat(label).is_err(), "{label}");
        }
    }
}
