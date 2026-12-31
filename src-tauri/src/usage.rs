//! Журнал использования фич: `~/.config/ccfzf-picker/usage.jsonl`, строка на
//! действие человека. Локальный файл, наружу не уходит; отчёт по нему —
//! `scripts/usage-report.js`, каталог id — `frontend-src/features.js`.

use std::io::Write;
use std::path::Path;
use std::sync::Once;

const FILE: &str = "usage.jsonl";
const WINDOWS: [&str; 6] = ["picker", "ask", "answers", "tray", "global", "login"];

/// `^[a-z0-9][a-z0-9._-]{0,40}$`. Всё прочее — не id из каталога, а чей-то
/// текст (имя сессии, путь), и в журнал ему нельзя.
fn valid_id(id: &str) -> bool {
    let plain = |c: char| c.is_ascii_lowercase() || c.is_ascii_digit();
    id.len() <= 41
        && id.chars().next().is_some_and(plain)
        && id.chars().all(|c| plain(c) || matches!(c, '.' | '_' | '-'))
}

fn entry(time: &str, id: &str, win: &str, via: &str) -> Option<String> {
    // У окна запроса на вход метка своя на каждый запрос.
    let win = if win.starts_with(crate::login::window::PREFIX) { "login" } else { win };
    let known = valid_id(id) && WINDOWS.contains(&win) && (via == "key" || via == "mouse");
    known.then(|| format!("{}\n", serde_json::json!({ "t": time, "id": id, "win": win, "via": via })))
}

/// Только дозапись одним вызовом: окон несколько, и перезапись файла теряла бы
/// чужие строки.
fn append(path: &Path, line: &str) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::OpenOptions::new().create(true).append(true).open(path)?.write_all(line.as_bytes())
}

/// Записать действие. Отказ действию не мешает: строка в лог раз за запуск.
pub fn record(id: &str, win: &str, via: &str) {
    let now = chrono::Local::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, false);
    let Some(line) = entry(&now, id, win, via) else { return };
    let written = crate::state_path(FILE).and_then(|p| append(&p, &line).map_err(|e| e.to_string()));
    if let Err(e) = written {
        static SAID: Once = Once::new();
        SAID.call_once(|| ccfzf_log!("cannot write {FILE}: {e}"));
    }
}

/// Пункт трея: записать и отдать id дальше, в разбор `on_menu_event`.
pub fn tray(item: &str) -> &str {
    record(&format!("tray.{item}"), "tray", "mouse");
    item
}

/// Действие на странице; окно называет не она, а Tauri.
#[tauri::command]
pub fn feature_used(window: tauri::WebviewWindow, id: String, via: String) {
    record(&id, window.label(), &via);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_line_carries_only_time_id_window_and_way() {
        let line = entry("2026-12-26T10:00:00+05:00", "status.sort", "picker", "mouse").unwrap();
        assert_eq!(
            line,
            "{\"id\":\"status.sort\",\"t\":\"2026-12-26T10:00:00+05:00\",\"via\":\"mouse\",\"win\":\"picker\"}\n"
        );
    }

    /// У окна запроса на вход метка своя на каждый запрос.
    #[test]
    fn the_sign_in_window_is_logged_by_one_name() {
        let line = entry("2026-12-26T10:00:00+05:00", "login.sign-in", "login-00ff", "mouse").expect("строка");
        assert!(line.contains("\"win\":\"login\""), "{line}");
    }

    #[test]
    fn free_text_never_gets_into_the_log() {
        for id in ["", "My session", "a/b", "type:work", "Open", "-x", &"a".repeat(42)] {
            assert_eq!(entry("t", id, "picker", "key"), None, "{id:?} прошёл в журнал");
        }
        assert!(entry("t", &"a".repeat(41), "picker", "key").is_some());
        assert_eq!(entry("t", "new", "settings", "key"), None);
        assert_eq!(entry("t", "new", "picker", "touch"), None);
    }

    #[test]
    fn lines_are_appended_not_rewritten() {
        let dir = std::env::temp_dir().join(format!("ccfzf-usage-{}", std::process::id()));
        let path = dir.join("usage.jsonl");
        append(&path, "one\n").unwrap();
        append(&path, "two\n").unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "one\ntwo\n");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
