//! Открытие файла по пути из текста агента: клик — просмотрщик, Shift+клик —
//! Obsidian. Программой по умолчанию файл не открывается никогда: путь
//! написал агент, и скрипт запустился бы.

use std::path::Path;
use std::time::Duration;

use crate::editor::Os;

/// Путь со страницы: только абсолютный и без управляющих символов — иначе он
/// сошёл бы программе за ключ или считался бы от чужого каталога. UNC
/// пропускается: им бывает сам корень `pathMap`, а чужой хост из текста агента
/// отсекает `mapTextPath`.
fn check_path(path: &str) -> Result<(), String> {
    let drive = matches!(path.as_bytes(), [d, b':', b'\\' | b'/', ..] if d.is_ascii_alphabetic());
    if (drive || path.starts_with('/') || path.starts_with(r"\\")) && !path.chars().any(char::is_control) {
        Ok(())
    } else {
        Err(format!("not an absolute path: {path}"))
    }
}

/// Каталог файла. Строкой, а не `Path::parent`: windows-путь обязан делиться и
/// там, где `\` разделителем не считается (тесты идут не на Windows).
fn parent(path: &str) -> String {
    let cut = path.rfind(['\\', '/']).unwrap_or(0);
    let dir = &path[..cut];
    // Корень без разделителя: `x:` — это «текущий каталог на диске».
    if dir.is_empty() || dir.ends_with(':') {
        path[..=cut].to_string()
    } else {
        dir.to_string()
    }
}

/// argv просмотра. Папка — файловый менеджер, файл — Peek или Quick Look; нет
/// просмотрщика — папка файла, но не сам файл.
///
/// shortcut: explorer.exe режет аргумент по запятой, если в пути нет пробела
/// (тогда он без кавычек); понадобится — `raw_arg` с кавычками.
fn preview_argv(path: &str, is_dir: bool, os: Os, peek: Option<String>) -> Vec<String> {
    let argv = |parts: &[&str]| parts.iter().map(|p| p.to_string()).collect();
    match os {
        Os::Windows => {
            // С прямыми слэшами explorer путь не открывает, а начальный `/`
            // читает как ключ.
            let path = path.replace('/', "\\");
            match peek {
                _ if is_dir => argv(&["explorer.exe", &path]),
                Some(peek) => argv(&[&peek, &path]),
                None => argv(&["explorer.exe", &parent(&path)]),
            }
        }
        // `-R` показывает, а не открывает: `X.app` — тоже каталог.
        Os::Mac if is_dir => argv(&["open", "-R", path]),
        Os::Mac => argv(&["qlmanage", "-p", path]),
        Os::Other if is_dir => argv(&["xdg-open", path]),
        Os::Other => argv(&["xdg-open", &parent(path)]),
    }
}

/// Пути вольтов из `obsidian.json` самого Obsidian.
fn vault_paths(json: &str) -> Vec<String> {
    let value: serde_json::Value = serde_json::from_str(json).unwrap_or_default();
    value["vaults"]
        .as_object()
        .into_iter()
        .flat_map(|vaults| vaults.values())
        .filter_map(|v| v["path"].as_str().map(str::to_string))
        .collect()
}

/// Тот же файл в локальной копии вольта. Вольт узнаётся по двум последним
/// каталогам своего пути: копия лежит в другом месте, чем оригинал.
fn vault_file(path: &str, vaults: &[String]) -> Option<String> {
    let parts = |p: &str| p.split(['\\', '/']).filter(|s| !s.is_empty()).map(str::to_string).collect::<Vec<_>>();
    let file = parts(path);
    vaults.iter().find_map(|vault| {
        let dirs = parts(vault);
        let tail = dirs.get(dirs.len().checked_sub(2)?..)?;
        // Хвост после пары каталогов не пуст: сам вольт файлом не является.
        let at = file.windows(2).rposition(|pair| pair == tail).filter(|at| at + 2 < file.len())?;
        let sep = if vault.contains('\\') { "\\" } else { "/" };
        Some(format!("{}{sep}{}", vault.trim_end_matches(['\\', '/']), file[at + 2..].join(sep)))
    })
}

fn obsidian_uri(path: &str) -> String {
    let encoded: String = path
        .bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect();
    format!("obsidian://open?path={encoded}&paneType=tab")
}

/// Peek из PowerToys: установка на машину, затем на пользователя.
fn peek_exe() -> Option<String> {
    ["ProgramFiles", "LOCALAPPDATA"].iter().find_map(|var| {
        let exe = Path::new(&std::env::var_os(var)?).join("PowerToys").join("WinUI3Apps").join("PowerToys.Peek.UI.exe");
        exe.is_file().then(|| exe.to_string_lossy().into_owned())
    })
}

fn vaults() -> Vec<String> {
    let home = |var: &str| std::env::var_os(var).map(std::path::PathBuf::from);
    let dir = match Os::current() {
        Os::Windows => home("APPDATA"),
        Os::Mac => home("HOME").map(|h| h.join("Library/Application Support")),
        Os::Other => home("HOME").map(|h| h.join(".config")),
    };
    dir.and_then(|d| std::fs::read_to_string(d.join("obsidian").join("obsidian.json")).ok())
        .map(|json| vault_paths(&json))
        .unwrap_or_default()
}

/// `app` — `preview` или `obsidian`. Блокирует: сетевой диск отвечает не сразу.
pub fn open(path: &str, app: &str) -> Result<(), String> {
    check_path(path)?;
    let meta = std::fs::metadata(path).map_err(|_| format!("not found: {path}"))?;
    match app {
        "preview" => crate::spawn_detached_argv(preview_argv(path, meta.is_dir(), Os::current(), peek_exe()), None),
        "obsidian" => {
            if meta.is_dir() {
                return Err(format!("not a file: {path}"));
            }
            let local = vault_file(path, &vaults()).ok_or_else(|| format!("not in an Obsidian vault: {path}"))?;
            // Копия вольта могла ещё не доехать: ждём до 3 с.
            let mut tries = 10;
            while !Path::new(&local).is_file() {
                if tries == 0 {
                    return Err(format!("not synced yet: {local}"));
                }
                tries -= 1;
                std::thread::sleep(Duration::from_millis(300));
            }
            crate::open_http_url(&obsidian_uri(&local))
        }
        _ => Err(format!("unknown app: {app}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn превью_никогда_не_зовёт_программу_по_умолчанию() {
        let peek = Some(r"Y:\P\Peek.exe".to_string());
        assert_eq!(preview_argv(r"x:\a b.png", false, Os::Windows, peek.clone()), [r"Y:\P\Peek.exe", r"x:\a b.png"]);
        assert_eq!(preview_argv(r"x:\dir", true, Os::Windows, peek), ["explorer.exe", r"x:\dir"]);
        assert_eq!(preview_argv(r"x:\dir\a.bat", false, Os::Windows, None), ["explorer.exe", r"x:\dir"]);
        // Файл в корне диска: `x:` без слэша — это «текущий каталог на диске».
        assert_eq!(preview_argv("x:/a.bat", false, Os::Windows, None), ["explorer.exe", "x:\\"]);
        assert_eq!(preview_argv("/V/a.command", false, Os::Mac, None), ["qlmanage", "-p", "/V/a.command"]);
        assert_eq!(preview_argv("/V/X.app", true, Os::Mac, None), ["open", "-R", "/V/X.app"]);
        assert_eq!(preview_argv("/d/a.sh", false, Os::Other, None), ["xdg-open", "/d"]);
        assert_eq!(preview_argv("/d", true, Os::Other, None), ["xdg-open", "/d"]);
    }

    #[test]
    fn вольт_узнаётся_по_двум_последним_каталогам() {
        let v = vec![r"Y:\p\obsidian\home".to_string(), "/Users/user/obsidian/work/".to_string()];
        assert_eq!(vault_file(r"x:\p\obsidian\home\N\a.md", &v).as_deref(), Some(r"Y:\p\obsidian\home\N\a.md"));
        assert_eq!(vault_file("/Volumes/r/obsidian/work/a.md", &v).as_deref(), Some("/Users/user/obsidian/work/a.md"));
        assert_eq!(vault_file(r"x:\p\obsidian\home2\a.md", &v), None);
        assert_eq!(vault_file(r"x:\tmp\a.md", &v), None);
    }

    #[test]
    fn список_вольтов_и_адрес() {
        assert_eq!(vault_paths(r#"{"vaults":{"x":{"path":"Y:\\p\\home","ts":1}}}"#), [r"Y:\p\home"]);
        assert!(vault_paths("не json").is_empty());
        assert_eq!(obsidian_uri(r"Y:\a b\я&.md"), "obsidian://open?path=Y%3A%5Ca%20b%5C%D1%8F%26.md&paneType=tab");
    }

    #[test]
    fn путь_со_страницы_обязан_быть_абсолютным() {
        // UNC пропускается: им бывает сам корень pathMap, а путь на чужой хост
        // из текста агента отсекает `mapTextPath`.
        for ok in [r"x:\a", "x:/a", "/a", r"\\nas\home\a.md"] {
            assert!(check_path(ok).is_ok(), "{ok}");
        }
        for bad in ["", "a.md", "-p", "x:", "x:a", "/a\n", "https://e.com"] {
            assert!(check_path(bad).is_err(), "{bad}");
        }
    }
}
