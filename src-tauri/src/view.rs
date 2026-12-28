//! Окно View: картинки и markdown вместо PowerToys Peek.
//!
//! Окно создаётся по требованию (первое открытие или наведение на ссылку), после
//! гашения живёт скрытым `view.keepMinutes` и уничтожается — ради памяти. Гашение,
//! фокус, pin и подложка достаются ему как четвёртому члену `Win`. Тем же отсчётом
//! живёт окно переписки (`Life`).

use std::io::Read;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::Duration;

use serde_json::Value;
use tauri::{Emitter, Manager};

use crate::{chat, local_path, Win};

/// Сколько скрытое окно ждёт следующего открытия без `view.keepMinutes`.
const KEEP_HIDDEN: Duration = Duration::from_secs(600);
/// Больше этого страница файл не получает.
const MAX_BYTES: u64 = 64 * 1024 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Kind {
    Image,
    Markdown,
}

/// Что это за файл — по расширению имени; `None` — не наш. Список тот же, что у
/// `kindOf` в `frontend-src/view-page.js`.
pub(crate) fn kind(path: &str) -> Option<Kind> {
    let name = path.rsplit(['\\', '/']).next()?;
    let (stem, ext) = name.rsplit_once('.')?;
    if stem.is_empty() {
        return None;
    }
    match ext.to_ascii_lowercase().as_str() {
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "bmp" => Some(Kind::Image),
        "md" | "markdown" => Some(Kind::Markdown),
        _ => None,
    }
}

/// Настройка `view.images` / `view.markdown`: всё, кроме `"peek"`, — своё окно.
pub(crate) fn wants_view(kind: Kind, config: &Value) -> bool {
    let key = match kind {
        Kind::Image => "images",
        Kind::Markdown => "markdown",
    };
    config["view"][key].as_str() != Some("peek")
}

/// Пора ли уничтожать окно: с гашения, заведшего таймер, его не открывали и не
/// гасили снова.
pub(crate) fn expired(hidden_gen: u64, now_gen: u64, visible: bool) -> bool {
    hidden_gen == now_gen && !visible
}

/// Жизнь окна, строящегося по требованию (View и переписка): скрытым ждёт
/// `view.keepMinutes` и уничтожается. По одной на окно.
#[derive(Default)]
pub(crate) struct Life {
    gen: AtomicU64,
    /// Вокруг «найти окно или построить» (Tauri два одновременных `build` с
    /// одной меткой пропускает) и вокруг уничтожения по таймеру. Главный поток
    /// берёт только `try_lock`: `build` из другого потока ждёт главный.
    build: Mutex<()>,
    /// Поток отсчёта, один на пикер.
    timer: OnceLock<mpsc::Sender<u64>>,
}

impl Life {
    /// Замок «найти или построить»; идущий отсчёт он отменяет.
    pub(crate) fn hold(&self) -> MutexGuard<'_, ()> {
        let held = self.build.lock().unwrap_or_else(PoisonError::into_inner);
        self.gen.fetch_add(1, Ordering::SeqCst);
        held
    }
}

#[derive(Default)]
pub(crate) struct View {
    /// Последний просимый путь: свежая страница своё `view-open` пропустила.
    path: Mutex<Option<String>>,
    life: Life,
}

fn life(app: &tauri::AppHandle, win: Win) -> &Life {
    match win {
        Win::Chat => &app.state::<chat::Chat>().inner().life,
        _ => &app.state::<View>().inner().life,
    }
}

/// Окно есть или сейчас будет. Только не с главного потока и под `Life::build`:
/// на главном webview не дозревает (как у `open_settings`).
pub(crate) fn ensure(app: &tauri::AppHandle, win: Win) -> Result<tauri::WebviewWindow, String> {
    let label = win.label();
    if let Some(window) = app.get_webview_window(label) {
        return Ok(window);
    }
    let window = crate::build_window(app, win)
        .map_err(|e| format!("cannot create the {label} window: {e}"))?
        .ok_or_else(|| format!("the {label} window is not configured"))?;
    // `apply_on_top` это окно не застал.
    let _ = window.set_always_on_top(crate::on_top(crate::pin_now(app)));
    Ok(window)
}

/// Показать файл в окне View. Не с главного потока.
pub(crate) fn open(app: &tauri::AppHandle, path: String) -> Result<(), String> {
    let state = app.state::<View>();
    let _held = state.life.hold();
    *state.path.lock().unwrap() = Some(path.clone());
    ensure(app, Win::View)?;
    let _ = app.emit_to(Win::View.label(), "view-open", path);
    crate::show_window(app, Win::View, None, true);
    Ok(())
}

/// Открытие по пути — клик в Answer и `--view`: картинка и md едут в окно View,
/// остальное решает `local_path`.
pub(crate) fn open_path(app: &tauri::AppHandle, path: &str, how: &str) -> Result<(), String> {
    local_path::open(path, how, |kind| {
        let config = crate::load_config().unwrap_or_default();
        wants_view(kind, &config).then(|| open(app, path.to_string()))
    })
}

/// Окно погашено: забыть путь (свежая страница не должна показать прошлый файл)
/// и завести отсчёт.
pub(crate) fn hidden(app: &tauri::AppHandle) {
    let state = app.state::<View>();
    *state.path.lock().unwrap() = None;
    expire_later(app, Win::View);
}

/// Уничтожить окно по истечении `keep_hidden`, если до тех пор его не тронули.
/// Поток один: наведений за это время бывают десятки.
pub(crate) fn expire_later(app: &tauri::AppHandle, win: Win) {
    let state = life(app, win);
    let gen = state.gen.fetch_add(1, Ordering::SeqCst) + 1;
    let timer = state.timer.get_or_init(|| {
        let (tx, rx) = mpsc::channel();
        let app = app.clone();
        std::thread::spawn(move || {
            // Конфиг читается на каждый отсчёт: новый срок берётся без перезапуска.
            let keep = || keep_hidden(&crate::load_config().unwrap_or_default());
            while let Some(gen) = settled(&rx, keep) {
                destroy_if_expired(&app, win, gen);
            }
        });
        tx
    });
    let _ = timer.send(gen);
}

/// Срок жизни скрытого окна: `view.keepMinutes`, числом или строкой. Вне 0.1..неделя
/// и мусор — `KEEP_HIDDEN`; те же границы в `config-shape.js`.
fn keep_hidden(config: &Value) -> Duration {
    let value = &config["view"]["keepMinutes"];
    value
        .as_f64()
        .or_else(|| value.as_str()?.trim().replace(',', ".").parse().ok())
        .filter(|minutes| (0.1..=10080.0).contains(minutes))
        .map_or(KEEP_HIDDEN, |minutes| Duration::from_secs_f64(minutes * 60.0))
}

/// Дождаться, пока просьбы об отсчёте не прекратятся на `keep`, и вернуть
/// последнюю; `None` — просить больше некому.
fn settled(rx: &mpsc::Receiver<u64>, keep: impl Fn() -> Duration) -> Option<u64> {
    let mut gen = rx.recv().ok()?;
    loop {
        match rx.recv_timeout(keep()) {
            Ok(next) => gen = next,
            Err(mpsc::RecvTimeoutError::Timeout) => return Some(gen),
            Err(mpsc::RecvTimeoutError::Disconnected) => return None,
        }
    }
}

fn destroy_if_expired(app: &tauri::AppHandle, win: Win, gen: u64) {
    let main = app.clone();
    let _ = app.run_on_main_thread(move || {
        let state = life(&main, win);
        // Занят — окно сейчас открывают или готовят, и отсчёт начнут заново.
        let Ok(_held) = state.build.try_lock() else { return };
        let Some(window) = main.get_webview_window(win.label()) else { return };
        let visible = window.is_visible().unwrap_or(false);
        if expired(gen, state.gen.load(Ordering::SeqCst), visible) {
            if let Err(e) = window.destroy() {
                ccfzf_log!("cannot destroy the {} window: {e}", win.label());
            }
        }
    });
}

/// Наведение на ссылку в Answer: готовим скрытое окно, чтобы клик только показал
/// файл. Видимое не трогаем.
#[tauri::command]
pub(crate) async fn view_preload(app: tauri::AppHandle, path: String) -> Result<(), String> {
    crate::blocking("view_preload", move || {
        let Some(kind) = kind(&path) else { return Ok(()) };
        if !wants_view(kind, &crate::load_config().unwrap_or_default()) {
            return Ok(());
        }
        let state = app.state::<View>();
        let _held = state.life.build.lock().unwrap_or_else(PoisonError::into_inner);
        if !ensure(&app, Win::View)?.is_visible().unwrap_or(false) {
            expire_later(&app, Win::View);
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub(crate) fn view_current(state: tauri::State<View>) -> Option<String> {
    state.path.lock().unwrap().clone()
}

/// Байты файла странице. Только окну `view` и только расширения из списка: путь
/// приходит из текста агента.
fn read(path: &str) -> Result<Vec<u8>, String> {
    local_path::check_path(path)?;
    kind(path).ok_or_else(|| format!("not an image or markdown: {path}"))?;
    let not_found = |_| format!("not found: {path}");
    let file = std::fs::File::open(Path::new(path)).map_err(not_found)?;
    if !file.metadata().map_err(not_found)?.is_file() {
        return Err(format!("not a file: {path}"));
    }
    let mut bytes = Vec::new();
    // Читаем не больше предела: размер из metadata растущего файла — не предел.
    file.take(MAX_BYTES + 1).read_to_end(&mut bytes).map_err(|e| format!("cannot read {path}: {e}"))?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(format!("too large (over 64 MB): {path}"));
    }
    Ok(bytes)
}

#[tauri::command]
pub(crate) async fn view_file(window: tauri::WebviewWindow, path: String) -> Result<tauri::ipc::Response, String> {
    if window.label() != Win::View.label() {
        return Err("only the view window reads files".into());
    }
    crate::blocking("view_file", move || read(&path)).await.map(tauri::ipc::Response::new)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn вид_файла_по_расширению() {
        assert_eq!(kind(r"x:\a b.PNG"), Some(Kind::Image));
        assert_eq!(kind("/a/b.md"), Some(Kind::Markdown));
        for name in ["a.jpg", "a.jpeg", "a.gif", "a.webp", "a.svg", "a.Bmp"] {
            assert_eq!(kind(name), Some(Kind::Image), "{name}");
        }
        assert_eq!(kind("a.MARKDOWN"), Some(Kind::Markdown));
        // Расширение — последнее у имени файла, а не где-то в пути.
        for name in [r"x:\a.md.exe", r"x:\png", r"x:\a.png\b", r"x:\.md", "a.pdf", ""] {
            assert_eq!(kind(name), None, "{name}");
        }
    }

    #[test]
    fn peek_выбирают_только_этим_словом() {
        assert!(wants_view(Kind::Image, &json!({})));
        assert!(wants_view(Kind::Markdown, &json!({ "view": { "markdown": "view" } })));
        assert!(wants_view(Kind::Image, &json!({ "view": { "images": 7 } })));
        let peek = json!({ "view": { "images": "peek" } });
        assert!(!wants_view(Kind::Image, &peek));
        assert!(wants_view(Kind::Markdown, &peek));
        assert!(!wants_view(Kind::Markdown, &json!({ "view": { "markdown": "peek" } })));
    }

    /// Один поток на все отсчёты: новая просьба начинает ожидание заново.
    #[test]
    fn отсчёт_один_и_перезапускается() {
        let (tx, rx) = std::sync::mpsc::channel();
        for gen in [1, 2, 3] {
            tx.send(gen).unwrap();
        }
        assert_eq!(settled(&rx, || Duration::from_millis(20)), Some(3));
        let late = std::thread::spawn({
            let tx = tx.clone();
            move || {
                for gen in [4, 5] {
                    tx.send(gen).unwrap();
                    std::thread::sleep(Duration::from_millis(30));
                }
            }
        });
        assert_eq!(settled(&rx, || Duration::from_millis(500)), Some(5));
        late.join().unwrap();
        drop(tx);
        assert_eq!(settled(&rx, || Duration::from_millis(20)), None);
    }

    #[test]
    fn срок_жизни_скрытого_окна_берётся_из_конфига() {
        let keep = |view: Value| keep_hidden(&json!({ "view": view })).as_secs();
        assert_eq!(keep_hidden(&json!({})).as_secs(), 600);
        assert_eq!(keep(json!({ "keepMinutes": 1 })), 60);
        assert_eq!(keep(json!({ "keepMinutes": 0.5 })), 30);
        // Окно настроек пишет число, рука может написать строку.
        assert_eq!(keep(json!({ "keepMinutes": "2" })), 120);
        assert_eq!(keep(json!({ "keepMinutes": "1,5" })), 90);
        for bad in [json!(0), json!(-1), json!("abc"), json!(1e300), json!(null)] {
            assert_eq!(keep(json!({ "keepMinutes": bad })), 600, "{bad}");
        }
    }

    #[test]
    fn таймер_прошлого_скрытия_окно_не_уничтожает() {
        assert!(expired(3, 3, false));
        assert!(!expired(3, 4, false), "окно с тех пор открывали");
        assert!(!expired(3, 3, true), "окно видно");
    }

    #[test]
    fn читается_только_картинка_и_md_по_абсолютному_пути() {
        let dir = std::env::temp_dir().join(format!("ccfzf-view-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("d.png")).unwrap();
        let file = dir.join("я # 100% a.md");
        std::fs::write(&file, "text").unwrap();
        let at = |p: &Path| p.to_string_lossy().into_owned();
        assert_eq!(read(&at(&file)).unwrap(), b"text");
        assert!(read(&at(&dir.join("нет.md"))).unwrap_err().starts_with("not found"));
        assert!(read(&at(&dir.join("d.png"))).is_err(), "каталог");
        assert!(read(&at(&std::env::current_exe().unwrap())).is_err(), "чужое расширение");
        assert!(read("a.md").unwrap_err().starts_with("not an absolute path"));
        let big = dir.join("big.png");
        std::fs::File::create(&big).unwrap().set_len(MAX_BYTES + 1).unwrap();
        assert!(read(&at(&big)).unwrap_err().starts_with("too large"));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
