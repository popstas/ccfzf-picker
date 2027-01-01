//! Открытие файла по пути из текста агента: клик — просмотрщик, Shift+клик —
//! Obsidian. Программой по умолчанию файл не открывается никогда: путь
//! написал агент, и скрипт запустился бы.

use std::path::Path;
use std::time::Duration;

use crate::editor::Os;
use crate::view;

/// Путь со страницы: только абсолютный, без управляющих символов и без
/// сегментов из точек и пробелов — иначе он сошёл бы программе за ключ,
/// считался бы от чужого каталога или значил бы не то, что написано (`a.bat\.`
/// Win32 читает как `a.bat`, а «папкой файла» такой строки был бы сам файл). UNC
/// пропускается: им бывает сам корень `pathMap`, а чужой хост из текста агента
/// отсекает `mapTextPath`.
pub(crate) fn check_path(path: &str) -> Result<(), String> {
    let drive = matches!(path.as_bytes(), [d, b':', b'\\' | b'/', ..] if d.is_ascii_alphabetic());
    let dots = path.split(['\\', '/']).any(|s| !s.is_empty() && s.trim_end_matches(['.', ' ']).is_empty());
    if (drive || path.starts_with('/') || path.starts_with(r"\\")) && !dots && !path.chars().any(char::is_control) {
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

/// Последняя проверка перед запуском: проводник и `xdg-open` открывают файл
/// программой по умолчанию, поэтому им отдаётся только настоящий каталог.
///
/// shortcut: папка с запятой и без пробела в пути не открывается вовсе —
/// аргумент уходит без кавычек, и explorer режет его по запятой; понадобится —
/// `raw_arg` с кавычками.
fn guard(argv: Vec<String>) -> Result<Vec<String>, String> {
    if let [app, dir] = argv.as_slice() {
        if app == "explorer.exe" || app == "xdg-open" {
            if !Path::new(dir).is_dir() {
                return Err(format!("not a folder: {dir}"));
            }
            if app == "explorer.exe" && dir.contains(',') && !dir.contains([' ', '\t']) {
                return Err(format!("cannot open a folder with a comma in its path: {dir}"));
            }
        }
    }
    Ok(argv)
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

/// Тот же файл в локальной копии вольта и имя вольта. Вольт узнаётся по двум
/// последним каталогам своего пути: копия лежит в другом месте, чем оригинал.
fn vault_file(path: &str, vaults: &[String]) -> Option<(String, String)> {
    let parts = |p: &str| p.split(['\\', '/']).filter(|s| !s.is_empty()).map(str::to_string).collect::<Vec<_>>();
    let file = parts(path);
    vaults.iter().find_map(|vault| {
        let dirs = parts(vault);
        let tail = dirs.get(dirs.len().checked_sub(2)?..)?;
        // Хвост после пары каталогов не пуст: сам вольт файлом не является.
        let at = file.windows(2).rposition(|pair| pair == tail).filter(|at| at + 2 < file.len())?;
        let sep = if vault.contains('\\') { "\\" } else { "/" };
        let local = format!("{}{sep}{}", vault.trim_end_matches(['\\', '/']), file[at + 2..].join(sep));
        Some((local, tail[1].clone()))
    })
}

pub(crate) fn percent(text: &str) -> String {
    text.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

fn obsidian_uri(path: &str) -> String {
    format!("obsidian://open?path={}&paneType=tab", percent(path))
}

/// Заметка по имени: файл в вольте ищет сам Obsidian.
fn note_uri(vault: &str, note: &str) -> String {
    format!("obsidian://open?vault={}&file={}&paneType=tab", percent(vault), percent(note))
}

/// Хвосты `<родитель>/<вольт>` — по ним страница узнаёт, что сессия в вольте.
fn vault_tails(vaults: &[String]) -> Vec<String> {
    vaults
        .iter()
        .filter_map(|vault| {
            let dirs: Vec<&str> = vault.split(['\\', '/']).filter(|s| !s.is_empty()).collect();
            Some(dirs.get(dirs.len().checked_sub(2)?..)?.join("/"))
        })
        .collect()
}

/// Вольты этой машины для страницы.
pub fn tails() -> Vec<String> {
    vault_tails(&vaults())
}

/// Открыть заметку вольта и поднять её окно. Блокирует до 3 с (`raise`).
pub fn open_note(vault: &str, note: &str) -> Result<(), String> {
    if !tails().iter().any(|t| t.rsplit('/').next() == Some(vault)) {
        return Err(format!("not an Obsidian vault: {vault}"));
    }
    crate::open_http_url(&note_uri(vault, note))?;
    // Заголовок окна — имя заметки без `#Заголовок`.
    raise(note.split('#').next().unwrap_or(note).trim_end(), vault);
    Ok(())
}

/// Окно этой заметки по заголовку `<имя> - <вольт> - Obsidian <версия>`. Имя —
/// без расширения (`.md` Obsidian не показывает); у не-md бывает и с ним.
#[cfg(any(target_os = "windows", test))]
fn is_note_window(title: &str, file: &str, vault: &str) -> bool {
    let name = file.rsplit(['\\', '/']).next().unwrap_or(file);
    let stem = name.rsplit_once('.').map_or(name, |(stem, _)| stem);
    let title = title.to_lowercase();
    [stem, name].iter().any(|n| title.starts_with(&format!("{n} - {vault} - Obsidian").to_lowercase()))
}

/// Поднять окно заметки: сам Obsidian этого не делает даже с правом переднего
/// плана (живая проверка 22.12), а пикер передний после клика и вправе. Окна
/// ждём до 3 с; не нашлось — молча, файл уже открыт.
#[cfg(target_os = "windows")]
fn raise(file: &str, vault: &str) {
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowTextW, IsIconic, IsWindowVisible, SetForegroundWindow, ShowWindow, SW_RESTORE,
    };

    struct Search<'a> {
        file: &'a str,
        vault: &'a str,
        found: Option<HWND>,
    }

    unsafe extern "system" fn visit(hwnd: HWND, data: LPARAM) -> BOOL {
        let search = unsafe { &mut *(data.0 as *mut Search) };
        let mut buf = [0u16; 512];
        let len = unsafe { GetWindowTextW(hwnd, &mut buf) }.max(0) as usize;
        if unsafe { IsWindowVisible(hwnd) }.as_bool()
            && is_note_window(&String::from_utf16_lossy(&buf[..len]), search.file, search.vault)
        {
            search.found = Some(hwnd);
            return false.into();
        }
        true.into()
    }

    for _ in 0..15 {
        let mut search = Search { file, vault, found: None };
        // Остановленный перебор `EnumWindows` отдаёт ошибкой — это не отказ.
        let _ = unsafe { EnumWindows(Some(visit), LPARAM(&mut search as *mut Search as isize)) };
        if let Some(hwnd) = search.found {
            unsafe {
                if IsIconic(hwnd).as_bool() {
                    let _ = ShowWindow(hwnd, SW_RESTORE);
                }
                let _ = SetForegroundWindow(hwnd);
            }
            return;
        }
        std::thread::sleep(Duration::from_millis(200));
    }
}

#[cfg(not(target_os = "windows"))]
fn raise(_file: &str, _vault: &str) {}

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
/// `show` — окно View: `None` значит «не беру», и файл идёт прежней дорогой.
pub fn open(path: &str, app: &str, show: impl FnOnce(view::Kind) -> Option<Result<(), String>>) -> Result<(), String> {
    check_path(path)?;
    let meta = std::fs::metadata(path).map_err(|_| format!("not found: {path}"))?;
    match app {
        "preview" => {
            if let Some(done) = view::kind(path).filter(|_| meta.is_file()).and_then(show) {
                return done;
            }
            crate::spawn_detached_argv(guard(preview_argv(path, meta.is_dir(), Os::current(), peek_exe()))?, None, false)
        }
        "obsidian" => {
            if meta.is_dir() {
                return Err(format!("not a file: {path}"));
            }
            let (local, vault) =
                vault_file(path, &vaults()).ok_or_else(|| format!("not in an Obsidian vault: {path}"))?;
            // Копия вольта могла ещё не доехать: ждём до 3 с.
            let mut tries = 10;
            while !Path::new(&local).is_file() {
                if tries == 0 {
                    return Err(format!("not synced yet: {local}"));
                }
                tries -= 1;
                std::thread::sleep(Duration::from_millis(300));
            }
            crate::open_http_url(&obsidian_uri(&local))?;
            raise(&local, &vault);
            Ok(())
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
        let found = |file: &str, vault: &str| Some((file.to_string(), vault.to_string()));
        assert_eq!(vault_file(r"x:\p\obsidian\home\N\a.md", &v), found(r"Y:\p\obsidian\home\N\a.md", "home"));
        assert_eq!(vault_file("/Volumes/r/obsidian/work/a.md", &v), found("/Users/user/obsidian/work/a.md", "work"));
        assert_eq!(vault_file(r"x:\p\obsidian\home2\a.md", &v), None);
        assert_eq!(vault_file(r"x:\tmp\a.md", &v), None);
    }

    #[test]
    fn хвосты_вольтов_и_адрес_заметки() {
        let v = [r"Y:\p\obsidian\home".to_string(), "/Users/user/obsidian/work/".to_string()];
        assert_eq!(vault_tails(&v), ["obsidian/home", "obsidian/work"]);
        assert_eq!(
            note_uri("home", "a b/я&#Итог"),
            "obsidian://open?vault=home&file=a%20b%2F%D1%8F%26%23%D0%98%D1%82%D0%BE%D0%B3&paneType=tab"
        );
    }

    #[test]
    fn окно_заметки_узнаётся_по_заголовку() {
        let note = r"Y:\p\home\N\Очередь выкаток - head.md";
        assert!(is_note_window("Очередь выкаток - head - home - Obsidian 1.15.1", note, "home"));
        // Не-md Obsidian может назвать и с расширением, и без.
        for title in ["a.b.png - home - Obsidian 1.15.1", "a.b - home - Obsidian 1.15.1"] {
            assert!(is_note_window(title, "/v/home/a.b.png", "home"), "{title}");
        }
        for title in ["Очередь выкаток - head - work - Obsidian 1.15.1", "Другая - home - Obsidian 1.15.1",
            "Очередь выкаток - head - home - Visual Studio Code", "head - home - Obsidian 1.15.1", ""] {
            assert!(!is_note_window(title, note, "home"), "{title}");
        }
        // Имя из `[[…]]` пишет агент: регистр может не совпасть с файлом.
        assert!(is_note_window("Стек - home - Obsidian 1.15.1", "стек", "home"));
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
        for ok in [r"x:\a", "x:/a", "/a", r"\\nas\home\a.md", r"x:\.config\a..b", "x:\\"] {
            assert!(check_path(ok).is_ok(), "{ok}");
        }
        // Сегменты из точек и пробелов Win32 выбрасывает: `a.bat\.` — это `a.bat`.
        for bad in ["", "a.md", "-p", "x:", "x:a", "/a\n", "https://e.com", r"x:\d\a.bat\.", r"x:\x\..\a", "/a/./b", r"x:\a\. ."] {
            assert!(check_path(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn проводнику_отдаётся_только_каталог() {
        let dir = std::env::temp_dir();
        let file = std::env::current_exe().unwrap();
        let argv = |app: &str, path: &Path| vec![app.to_string(), path.to_string_lossy().into_owned()];
        for app in ["explorer.exe", "xdg-open"] {
            assert!(guard(argv(app, &dir)).is_ok(), "{app}");
            assert!(guard(argv(app, &file)).is_err(), "{app}");
        }
        // Просмотрщику файл и положен.
        assert!(guard(argv("qlmanage", &file)).is_ok());
    }

    #[test]
    fn запятая_без_пробела_до_проводника_не_доезжает() {
        // Без пробела аргумент уходит без кавычек, и проводник режет его по запятой.
        let dir = std::env::temp_dir().join(format!("ccfzf,{}", std::process::id()));
        let spaced = std::env::temp_dir().join(format!("ccfzf, {}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::create_dir_all(&spaced).unwrap();
        let argv = |path: &Path| vec!["explorer.exe".to_string(), path.to_string_lossy().into_owned()];
        let (bare, quoted) = (guard(argv(&dir)), guard(argv(&spaced)));
        let _ = std::fs::remove_dir(&dir);
        let _ = std::fs::remove_dir(&spaced);
        assert!(bare.is_err());
        assert!(quoted.is_ok());
    }
}
