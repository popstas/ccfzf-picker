//! Режим ответов: кадр вопросов сессии и отправка выбора — у менеджера своей
//! машины.
//!
//! В отличие от просьб `manager_http.rs` ответ здесь **разбирается**: кадр и
//! есть то, что рисует пикер. Маршруты не наши — их слушает windows11-manager
//! (`/claude-wt/session-answers`, контракт — в парном плане менеджера), и
//! принимает он их только с loopback и с `Host: 127.0.0.1`: маршрут печатает в
//! терминал, а авторизации у http нет. Поэтому из адреса трекера
//! (`windowHosts[].http`, `"host:port"`) берётся только порт, а хост всегда
//! `127.0.0.1` — режим работает лишь на той же машине, что и менеджер.

use std::sync::Mutex;
use std::time::Duration;

use tauri::Manager;

/// Путь кадра: без `id` — первая в `waiting` менеджера, с `id` — эта сессия.
///
/// Пути режима ответов не в `ROUTES` (`manager_http.rs`): это вопросы с
/// ответом. Слушает их не `ROUTES` в `windows11-manager/src/http-server.js`, а
/// константы `SESSION_ANSWERS*` там же; сверяет — `test/manager-routes.test.js`.
pub const FRAME_ROUTE: &str = "/claude-wt/session-answers";
/// Путь отправки выбора: путь кадра и `/press` (сверяет тот же сторож).
pub const PRESS_ROUTE: &str = "/claude-wt/session-answers/press";
/// Что открыто в окне Answer — для клавиш доски OpenDeck (`frontend-src/deck.js`).
pub const WINDOW_ROUTE: &str = "/claude-wt/answer-window";
/// Только список ждущих, без кадра, — для значка трея.
pub const WAITING_ROUTE: &str = "/claude-wt/session-answers/waiting";

/// Срок кадра — тот же, что у прочих просьб к менеджеру (`manager_http.rs`).
const TIMEOUT: Duration = Duration::from_secs(5);
/// Нажатие ждёт дольше: менеджер до ответа ждёт вставку в окно сессии (его
/// срок всего нажатия — 6 с), плюс лаг сети.
const PRESS_TIMEOUT: Duration = Duration::from_secs(10);
/// Кадр `resumable`: менеджер поднимает закрытую сессию и до 25 с ждёт отметки хука.
const RESUME_TIMEOUT: Duration = Duration::from_secs(30);

fn press_timeout(resumable: bool) -> Duration {
    if resumable { RESUME_TIMEOUT } else { PRESS_TIMEOUT }
}

/// Отказ менеджера прежней версии: маршрута у него нет, и 404 — не «сессии
/// нет», а «обновите менеджер». Видит человек — по-английски.
pub const NOT_SUPPORTED: &str = "the manager does not know answers mode - update windows11-manager";

fn frame_url(port: u16, id: Option<&str>, include_seen: bool, hwnd: Option<isize>, entry: Option<&str>) -> String {
    // Id — uuid, но в URL он попадает со страницы, и `&`/`#` в нём не должны
    // менять смысл запроса.
    let mut query = Vec::new();
    if let Some(id) = id.map(str::trim).filter(|s| !s.is_empty()) {
        query.push(format!("id={}", crate::local_path::percent(id)));
    }
    if let Some(entry) = entry.map(str::trim).filter(|s| !s.is_empty()) {
        query.push(format!("entry={}", crate::local_path::percent(entry)));
    }
    if let Some(hwnd) = hwnd {
        query.push(format!("hwnd={hwnd}"));
    }
    if include_seen {
        query.push("includeSeen=1".to_string());
    }
    let url = format!("http://127.0.0.1:{port}{FRAME_ROUTE}");
    if query.is_empty() {
        url
    } else {
        format!("{url}?{}", query.join("&"))
    }
}

/// Ответ менеджера → значение для страницы или текст отказа.
///
/// 200 и 409 — оба `Ok`: у 409 в теле `error: "stale"` и свежий кадр, и
/// страница рисует его, а не показывает ошибку. 404 — менеджер прежней
/// версии. Прочие коды — причина из `{"error": ...}`, как `refusal` в
/// `manager_http.rs`.
fn reply_of(route: &str, code: u16, body: &str) -> Result<serde_json::Value, String> {
    match code {
        200 | 409 => serde_json::from_str(body)
            .map_err(|e| format!("manager sent an unreadable {route} reply: {e}")),
        404 => Err(NOT_SUPPORTED.to_string()),
        _ => {
            Err(match crate::manager_http::reason_of(body) {
                Some(r) => format!("manager refused {route}: status {code}: {r}"),
                None => format!("manager refused {route}: status {code}"),
            })
        }
    }
}

/// Порт из адреса `tracker_http`; хост маршруты берут свой, `127.0.0.1`.
/// Кривой адрес отвергается **до** запроса, как в `manager_http.rs`: попытка
/// по мусору выглядела бы как «менеджер не отвечает».
fn endpoint_or_refusal(http: &str, route: &str) -> Result<u16, String> {
    crate::manager_http::parse_endpoint(http)
        .map(|(_, port)| port)
        .ok_or_else(|| match http.trim() {
            "" => "this machine's manager has no http address".to_string(),
            raw => format!("manager address is malformed: {raw} (route {route})"),
        })
}

/// Клиент обоих маршрутов: таймаут как у прочих просьб и **без редиректов** —
/// маршрут печатает в терминал, и ответ 3xx на порту трекера не должен увести
/// запрос с loopback; 3xx становится отказом с кодом (ревью codex 06.12).
fn agent(timeout: Duration) -> ureq::Agent {
    ureq::AgentBuilder::new().timeout(timeout).redirects(0).build()
}

fn finish(route: &str, timeout: Duration, sent: Result<ureq::Response, ureq::Error>) -> Result<serde_json::Value, String> {
    match sent {
        Ok(resp) => {
            let code = resp.status();
            let body = resp
                .into_string()
                .map_err(|e| format!("manager sent an unreadable {route} reply: {e}"))?;
            reply_of(route, code, &body)
        }
        Err(ureq::Error::Status(code, resp)) => {
            let body = resp.into_string().unwrap_or_default();
            reply_of(route, code, &body)
        }
        // Молчание на нажатие — не отказ: ответ мог уже напечататься.
        Err(other) if route == PRESS_ROUTE && crate::manager_http::read_timed_out(&other) => Err(format!(
            "no reply from the manager in {} s - the answer may still be in the input box, check the session window",
            timeout.as_secs()
        )),
        Err(other) => Err(format!("manager refused {route}: {other}")),
    }
}

/// Кадр вопросов сессии (без `id` — первой в `waiting`). `include_seen` —
/// настройка `answersIncludeSeen`: ждущими менеджер назовёт и уже
/// просмотренные, порядок при этом тот же — по давности. `hwnd` — окно, перед
/// которым нажали хоткей ответов: без `id` менеджер отдаёт кадр его сессии с
/// `active: true`, а если отвечать ей нечего — обычный. Менеджер прежней версии
/// параметра не читает. `entry` — пункт истории значимых ответов (`id` пункта
/// или `live`); без него пункт выбирает менеджер.
pub fn frame(
    http: &str,
    id: Option<&str>,
    include_seen: bool,
    hwnd: Option<isize>,
    entry: Option<&str>,
) -> Result<serde_json::Value, String> {
    let port = endpoint_or_refusal(http, FRAME_ROUTE)?;
    let agent = agent(TIMEOUT);
    finish(FRAME_ROUTE, TIMEOUT, agent.get(&frame_url(port, id, include_seen, hwnd, entry)).call())
}

/// `waiting` для значка трея. Менеджер прежней версии маршрута не знает (404) —
/// тогда список берётся из кадра; прочие отказы кадром не подменяются.
pub fn waiting(http: &str) -> Result<serde_json::Value, String> {
    let port = endpoint_or_refusal(http, WAITING_ROUTE)?;
    let url = format!("http://127.0.0.1:{port}{WAITING_ROUTE}");
    match finish(WAITING_ROUTE, TIMEOUT, agent(TIMEOUT).get(&url).call()) {
        Err(e) if e == NOT_SUPPORTED => frame(http, None, false, None, None),
        reply => reply,
    }
}

/// Отправить выбор `{id, version, picks}` (и `includeSeen`, когда страница его
/// положила). Тело уходит как есть: проверяет его менеджер (400 с причиной на
/// кривое).
pub fn press(http: &str, body: &serde_json::Value, resumable: bool) -> Result<serde_json::Value, String> {
    let port = endpoint_or_refusal(http, PRESS_ROUTE)?;
    let timeout = press_timeout(resumable);
    let agent = agent(timeout);
    let url = format!("http://127.0.0.1:{port}{PRESS_ROUTE}");
    finish(
        PRESS_ROUTE,
        timeout,
        agent.post(&url).set("Content-Type", "application/json").send_string(&body.to_string()),
    )
}

/// Последний вид Answer, отданный менеджеру: по нему сверяется нажатие доски.
#[derive(Default)]
pub struct AnswerWindow {
    latest: Mutex<serde_json::Value>,
    /// Виды уходят по одному: опоздавший прежний не перебьёт новый.
    sending: Mutex<()>,
}

impl AnswerWindow {
    /// Запомнить вид. Асинхронные команды приходят не по порядку: прежний `seq`
    /// того же `boot` новый не перебивает.
    fn remember(&self, view: serde_json::Value) {
        let mut latest = self.latest.lock().unwrap();
        if latest["boot"] == view["boot"] && latest["seq"].as_u64() > view["seq"].as_u64() {
            return;
        }
        *latest = view;
    }

    /// Чужой `boot` (пикер или страница начались заново) и прежний `seq` — отказ.
    pub(crate) fn accepts(&self, boot: &str, seq: u64) -> bool {
        let view = self.latest.lock().unwrap();
        view["boot"] == boot && view["seq"] == seq
    }
}

/// Менеджер прежней версии (404), лежащий и без адреса молчат: доска тогда
/// работает как раньше, а человеку сообщать не о чем.
fn post_window(http: &str, view: &serde_json::Value) {
    let Ok(port) = endpoint_or_refusal(http, WINDOW_ROUTE) else { return };
    let url = format!("http://127.0.0.1:{port}{WINDOW_ROUTE}");
    let _ = agent(TIMEOUT).post(&url).set("Content-Type", "application/json").send_string(&view.to_string());
}

/// Вид от страницы Answer: дописать окно и отдать менеджеру своей машины.
#[tauri::command]
#[cfg_attr(not(windows), allow(unused_mut))]
pub async fn answer_window(window: tauri::WebviewWindow, mut view: serde_json::Value) -> Result<(), String> {
    if !view.is_object() {
        return Err("answer_window: not an object".to_string());
    }
    #[cfg(windows)]
    {
        view["hwnd"] = serde_json::json!(window.hwnd().map_err(|e| e.to_string())?.0 as isize);
    }
    let app = window.app_handle().clone();
    app.state::<AnswerWindow>().remember(view);
    let http = endpoint_now(&app.state::<crate::poller::Poller>())?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AnswerWindow>();
        let _one = state.sending.lock().unwrap();
        let view = state.latest.lock().unwrap().clone();
        post_window(&http, &view);
    })
    .await
    .map_err(|e| format!("answer_window task failed: {e}"))
}

/// Адрес менеджера **своей** машины — или пусто.
///
/// Берётся тем же `tracker_http`, что у `manager_terminal`, а не страничным
/// `managerHttpHere()`: тот через `openManager` на машине без своего трекера
/// отдаёт адрес чужой машины (на этом уже ловили `placeWindows`), а режим
/// ответов работает только с менеджером на той же машине.
fn own_endpoint(raw: &serde_json::Value, state: &serde_json::Value) -> String {
    let own = raw.get("windowHost").and_then(|v| v.as_str()).unwrap_or_default();
    crate::place_order::tracker_http(state, own)
}

/// Адрес из кэша поллера, а пуст он — из дампа, перечитанного один раз.
///
/// Кэш мог остаться от времени, когда менеджер лежал дольше срока записи трекера
/// (120 с), и записи машины в дампе не было. Простаивающий скрытый пикер кэш не
/// обновляет, и первый кадр Answer после подъёма менеджера читал старое.
fn endpoint_or_reread(
    raw: &serde_json::Value,
    cached: &serde_json::Value,
    reread: impl FnOnce() -> serde_json::Value,
) -> String {
    let http = own_endpoint(raw, cached);
    if http.is_empty() { own_endpoint(raw, &reread()) } else { http }
}

pub(crate) fn endpoint_now(poller: &crate::poller::Poller) -> Result<String, String> {
    let raw = crate::load_config()?;
    // Без `cloned()`: state — сотни килобайт, а трей спрашивает адрес каждые 5 с.
    Ok(own_endpoint(&raw, &poller.snapshot()["state"]))
}

/// `endpoint_or_reread` с опросом поллера — и кадру, и нажатию. Блокирует на
/// время ssh: звать из `spawn_blocking`.
fn endpoint_of(app: &tauri::AppHandle, raw: &serde_json::Value, cached: &serde_json::Value) -> String {
    let reread = || app.state::<crate::poller::Poller>().fresh_state("the answers window");
    endpoint_or_reread(raw, &cached["state"], reread)
}

/// Кадр для страницы. Запрос блокирующий, поэтому уходит в пул: синхронная
/// команда Tauri держала бы главный поток до пяти секунд таймаута.
///
/// `active` просит только кадр по хоткею: запомненное им окно забирается и
/// уходит в запрос один раз. Tab, `^R` и прочие запросы его не берут.
#[tauri::command]
pub async fn answers_frame(
    app: tauri::AppHandle,
    poller: tauri::State<'_, crate::poller::Poller>,
    foreground: tauri::State<'_, crate::AnswersForeground>,
    first: tauri::State<'_, crate::tray_unread::FirstAnswers>,
    id: Option<String>,
    include_seen: bool,
    active: bool,
    entry: Option<String>,
) -> Result<serde_json::Value, String> {
    let raw = crate::load_config()?;
    let cached = poller.snapshot();
    let hwnd = if active { foreground.0.lock().unwrap().take() } else { None };
    let shown = tauri::async_runtime::spawn_blocking(move || {
        frame(&endpoint_of(&app, &raw, &cached), id.as_deref(), include_seen, hwnd, entry.as_deref())
    })
        .await
        .map_err(|e| format!("answers_frame task failed: {e}"))?;
    if let Ok(frame) = &shown {
        crate::tray_unread::forget_shown(&mut first.0.lock().unwrap(), frame);
    }
    shown
}

/// Отправка выбора со страницы. Повтора нет: неясная отправка не
/// повторяется — второй раз напечатал бы ответ дважды.
#[tauri::command]
pub async fn answers_press(
    app: tauri::AppHandle,
    poller: tauri::State<'_, crate::poller::Poller>,
    body: serde_json::Value,
    resumable: Option<bool>,
) -> Result<serde_json::Value, String> {
    let raw = crate::load_config()?;
    let cached = poller.snapshot();
    let reply = tauri::async_runtime::spawn_blocking({
        let app = app.clone();
        move || press(&endpoint_of(&app, &raw, &cached), &body, resumable == Some(true))
    })
    .await
    .map_err(|e| format!("answers_press task failed: {e}"))?;
    // Отвеченную сессию менеджер из `waiting` уже убрал, а после отказа число
    // прежнее — лишний опрос ничего не портит. Вне Windows будильника нет.
    if let Some(wake) = app.try_state::<crate::tray_unread::Wake>() {
        wake.ring();
    }
    reply
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Менеджер прежней версии маршрута не знает — человеку говорится, что
    /// обновить, а не «status 404».
    #[test]
    fn not_found_means_an_old_manager() {
        assert_eq!(reply_of(FRAME_ROUTE, 404, "Not found"), Err(NOT_SUPPORTED.to_string()));
        assert_eq!(
            NOT_SUPPORTED,
            "the manager does not know answers mode - update windows11-manager"
        );
    }

    /// 409 — не ошибка: в теле новый кадр, и его надо нарисовать.
    #[test]
    fn stale_reply_comes_back_as_a_value_with_the_new_frame() {
        let v = reply_of(PRESS_ROUTE, 409, r#"{"error":"stale","frame":{"version":"v2","kind":"none"}}"#).unwrap();
        assert_eq!(v["error"], "stale");
        assert_eq!(v["frame"]["version"], "v2");
    }

    #[test]
    fn ok_reply_is_parsed_and_garbage_is_refused() {
        let v = reply_of(PRESS_ROUTE, 200, r#"{"result":"sent","frame":{"kind":"none"}}"#).unwrap();
        assert_eq!(v["result"], "sent");
        assert!(reply_of(FRAME_ROUTE, 200, "<html>").unwrap_err().contains("unreadable"));
    }

    /// Прочие отказы называют причину из тела, как `manager_http.rs`.
    #[test]
    fn other_refusals_carry_the_manager_reason() {
        assert_eq!(
            reply_of(PRESS_ROUTE, 400, r#"{"error":"picks must be an array"}"#),
            Err("manager refused /claude-wt/session-answers/press: status 400: picks must be an array".into()),
        );
        assert_eq!(
            reply_of(FRAME_ROUTE, 403, "{}"),
            Err("manager refused /claude-wt/session-answers: status 403".into()),
        );
    }

    #[test]
    fn frame_url_encodes_the_id_and_drops_an_empty_one() {
        assert_eq!(frame_url(9722, None, false, None, None), "http://127.0.0.1:9722/claude-wt/session-answers");
        assert_eq!(frame_url(9722, Some("  "), false, None, None), "http://127.0.0.1:9722/claude-wt/session-answers");
        assert_eq!(
            frame_url(9722, Some("ab-1"), false, None, None),
            "http://127.0.0.1:9722/claude-wt/session-answers?id=ab-1"
        );
        assert_eq!(
            frame_url(9722, Some("a&b#c"), false, None, None),
            "http://127.0.0.1:9722/claude-wt/session-answers?id=a%26b%23c"
        );
    }

    /// `answersIncludeSeen`: включён — `includeSeen=1`, с id и без него;
    /// выключен — запрос прежний (случаи выше).
    #[test]
    fn frame_url_asks_for_seen_sessions_only_when_told() {
        assert_eq!(
            frame_url(9722, None, true, None, None),
            "http://127.0.0.1:9722/claude-wt/session-answers?includeSeen=1"
        );
        assert_eq!(
            frame_url(9722, Some("  "), true, None, None),
            "http://127.0.0.1:9722/claude-wt/session-answers?includeSeen=1"
        );
        assert_eq!(
            frame_url(9722, Some("ab-1"), true, None, None),
            "http://127.0.0.1:9722/claude-wt/session-answers?id=ab-1&includeSeen=1"
        );
    }

    /// Окно, перед которым нажали хоткей ответов: `hwnd` стоит после `id` и
    /// перед `includeSeen`, а сессию по нему ищет менеджер.
    #[test]
    fn frame_url_names_the_history_entry() {
        assert!(frame_url(9722, Some("a"), false, None, Some("9f")).ends_with("?id=a&entry=9f"));
        assert!(frame_url(9722, Some("a"), false, None, Some("  ")).ends_with("?id=a"));
        assert!(frame_url(9722, Some("a"), false, None, Some("a&b")).ends_with("&entry=a%26b"));
    }

    #[test]
    fn frame_url_names_the_foreground_window() {
        assert_eq!(
            frame_url(9722, None, true, Some(4242), None),
            "http://127.0.0.1:9722/claude-wt/session-answers?hwnd=4242&includeSeen=1"
        );
        assert_eq!(
            frame_url(9722, Some("ab-1"), false, Some(4242), None),
            "http://127.0.0.1:9722/claude-wt/session-answers?id=ab-1&hwnd=4242"
        );
    }

    /// Адрес — только своего трекера: чужой машины режим не спрашивает даже
    /// тогда, когда свой трекер не найден.
    #[test]
    fn endpoint_is_only_this_machines_tracker() {
        let state = serde_json::json!({"windowHosts": [
            {"host": "winbox", "pid": 10, "canFocus": true, "http": {"port": 9722}},
            {"host": "macbox", "pid": 11, "canFocus": true, "http": {"port": 9800}}
        ]});
        assert_eq!(own_endpoint(&serde_json::json!({"windowHost": "winbox"}), &state), "127.0.0.1:9722");
        assert_eq!(own_endpoint(&serde_json::json!({"windowHost": "other"}), &state), "");
        assert_eq!(own_endpoint(&serde_json::json!({}), &state), "");
    }

    #[test]
    fn a_cache_without_our_tracker_is_reread_once() {
        use serde_json::json;
        let raw = json!({"windowHost": "winbox"});
        let up = json!({"windowHosts": [{"host": "winbox", "pid": 7, "http": {"port": 9722}}]});
        let down = json!({"windowHosts": []});
        let mut asked = 0;
        let mut reread = |state: &serde_json::Value, cached: &serde_json::Value| {
            endpoint_or_reread(&raw, cached, || {
                asked += 1;
                state.clone()
            })
        };
        assert_eq!(reread(&up, &down), "127.0.0.1:9722");
        assert_eq!(reread(&up, &serde_json::Value::Null), "127.0.0.1:9722");
        assert_eq!(reread(&down, &down), "");
        // С адресом в кэше по ssh не ходим.
        assert_eq!(reread(&down, &up), "127.0.0.1:9722");
        assert_eq!(asked, 3);
        // И кадр, и нажатие: кэш после удачного кадра мог ещё не обновиться.
        let code = include_str!("manager_answers.rs").split_once("mod tests {").unwrap().0;
        assert_eq!(code.matches("endpoint_of(&app, &raw, &cached)").count(), 2);
    }

    /// Редиректы не исполняются: маршрут печатает в терминал, и слушатель на
    /// порту трекера не должен уводить запрос с loopback (ревью codex 06.12).
    /// 302 — отказ с кодом, а не поход по `Location`.
    #[test]
    fn redirect_is_refused_not_followed() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let (mut sock, _) = listener.accept().unwrap();
            let mut buf = [0u8; 2048];
            let _ = sock.read(&mut buf);
            let _ = sock.write_all(
                b"HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:1/x\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
            );
        });
        let got = frame(&format!("box:{port}"), None, false, None, None);
        server.join().unwrap();
        assert_eq!(got, Err("manager refused /claude-wt/session-answers: status 302".to_string()));
    }

    /// Отвечает по одному запросу на каждый ответ из списка и возвращает пути.
    fn serve(replies: &[(&'static str, &'static str)]) -> (u16, std::thread::JoinHandle<Vec<String>>) {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let replies = replies.to_vec();
        let server = std::thread::spawn(move || {
            replies
                .into_iter()
                .map(|(status, body)| {
                    let (mut sock, _) = listener.accept().unwrap();
                    let mut buf = [0u8; 2048];
                    let n = sock.read(&mut buf).unwrap();
                    let path = String::from_utf8_lossy(&buf[..n]).split(' ').nth(1).unwrap().to_string();
                    let len = body.len();
                    write!(sock, "HTTP/1.1 {status}\r\nContent-Length: {len}\r\nConnection: close\r\n\r\n{body}").unwrap();
                    path
                })
                .collect()
        });
        (port, server)
    }

    #[test]
    fn waiting_falls_back_to_the_frame_only_on_404() {
        let list = r#"{"waiting":[{"id":"a","name":"x"}]}"#;
        let (port, server) = serve(&[("200 OK", list)]);
        assert_eq!(waiting(&format!("box:{port}")).unwrap()["waiting"][0]["id"], "a");
        assert_eq!(server.join().unwrap(), [WAITING_ROUTE]);

        let (port, server) = serve(&[("404 Not Found", "{}"), ("200 OK", list)]);
        assert_eq!(waiting(&format!("box:{port}")).unwrap()["waiting"][0]["id"], "a");
        assert_eq!(server.join().unwrap(), [WAITING_ROUTE, FRAME_ROUTE]);

        let (port, server) = serve(&[("500 Internal Server Error", "{}")]);
        assert_eq!(
            waiting(&format!("box:{port}")),
            Err("manager refused /claude-wt/session-answers/waiting: status 500".to_string()),
        );
        server.join().unwrap();
    }

    /// Молчание менеджера дольше срока — не отказ: ответ мог уже напечататься.
    /// Обрыв соединения таймаутом не считается и текст сохраняет.
    #[test]
    fn a_silent_manager_is_not_called_a_refusal() {
        use std::io::{Error, ErrorKind};
        let failed = |route, kind| {
            finish(route, PRESS_TIMEOUT, Err(ureq::Error::from(Error::new(kind, "os error 10060")))).unwrap_err()
        };
        assert_eq!(
            failed(PRESS_ROUTE, ErrorKind::TimedOut),
            "no reply from the manager in 10 s - the answer may still be in the input box, check the session window"
        );
        assert!(failed(PRESS_ROUTE, ErrorKind::ConnectionReset)
            .starts_with("manager refused /claude-wt/session-answers/press: "));
        // Кадр ничего не печатает: его таймаут называется по-прежнему.
        assert!(failed(FRAME_ROUTE, ErrorKind::TimedOut).starts_with("manager refused "));
    }

    #[test]
    fn a_deck_press_must_match_the_last_view() {
        let window = AnswerWindow::default();
        assert!(!window.accepts("b", 1));
        window.remember(serde_json::json!({"boot": "b", "seq": 7}));
        window.remember(serde_json::json!({"boot": "b", "seq": 6}));
        assert!(window.accepts("b", 7), "опоздавший прежний вид не перебивает");
        assert!(!window.accepts("b", 6), "кадр сменился");
        assert!(!window.accepts("c", 7), "пикер начался заново");
        window.remember(serde_json::json!({"boot": "c", "seq": 1}));
        assert!(window.accepts("c", 1), "новый boot начинает счёт заново");
    }

    #[test]
    fn the_view_is_posted_to_the_window_route() {
        let (port, server) = serve(&[("204 No Content", ""), ("404 Not Found", "")]);
        post_window(&format!("box:{port}"), &serde_json::json!({"seq": 1}));
        post_window(&format!("box:{port}"), &serde_json::json!({"seq": 2}));
        assert_eq!(server.join().unwrap(), [WINDOW_ROUTE, WINDOW_ROUTE]);
    }

    /// `resumable` ждёт дольше: менеджер поднимает сессию и до 25 с ждёт отметки хука.
    #[test]
    fn a_resumable_press_waits_longer() {
        assert_eq!(press_timeout(false), Duration::from_secs(10));
        assert_eq!(press_timeout(true), Duration::from_secs(30));
    }

    /// Без адреса и с кривым адресом — отказ до сети, текстом для статуслайна.
    #[test]
    fn no_or_malformed_address_is_refused_before_any_network() {
        assert_eq!(frame("", None, false, None, None), Err("this machine's manager has no http address".into()));
        assert_eq!(
            press("bad", &serde_json::json!({}), false),
            Err("manager address is malformed: bad (route /claude-wt/session-answers/press)".into()),
        );
    }
}
