//! Просьбы к оконному менеджеру — прямым http-запросом.
//!
//! Пути и тела не наши: пути слушает `ROUTES` в
//! `windows11-manager/src/http-server.js` и трекер мака, тела собирает
//! `requests.rs`. Придумывать рядом свои значило бы заводить приёмник,
//! которого нет.
//!
//! Попытка одна, без ретраев: таймаут на задумавшемся сервере неотличим от
//! падения, а `claude-session-open` не идемпотентна — повтор открыл бы человеку
//! второй терминал.
//!
//! Отказ доезжает до статуслайна пикера. Тело ответа при этом не разбирается:
//! рассказать человеку, что именно не так, — отдельная задача.

use std::time::Duration;

use crate::requests::{
    focus_body, open_new_payload, open_payload, open_project_payload, open_agent_prompt_payload, open_prompt_payload, place_payload,
    raise_body, restore_payload, vendor_new_payload, Placement,
};

/// Потолок просьбы: Enter не должен залипать на недоступном менеджере —
/// человек в этот момент ждёт окна.
const TIMEOUT: Duration = Duration::from_secs(5);

/// `close-window` отвечает дольше прочих: менеджер читает список процессов и
/// ждёт исчезновения окна до 3 с.
const CLOSE_WINDOW_TIMEOUT: Duration = Duration::from_secs(15);

const CLOSE_WINDOW_ROUTE: &str = "/claude-wt/close-window";

fn timeout_of(route: &str) -> Duration {
    if route == CLOSE_WINDOW_ROUTE { CLOSE_WINDOW_TIMEOUT } else { TIMEOUT }
}

/// Отказ, когда адреса нет: менеджер не объявил http-сервер, и просить некого.
const NO_ADDRESS: &str = "no http address for this machine's window manager";

/// Пути просьб у приёмника. Общего источника правды у них нет; согласие держит
/// сторож `test/manager-routes.test.js`.
pub const ROUTES: [&str; 13] = [
    "/claude-wt/focus",
    "/claude-wt/session-unread",
    "/claude-wt/session-seen",
    "/claude-wt/session-open",
    "/claude-wt/snapshot-restore",
    "/claude-wt/place",
    "/claude-wt/cache-warn",
    "/claude-wt/project-type",
    "/claude-wt/taskbar-hide",
    "/claude-wt/window-taskbar",
    "/claude-wt/codex-new",
    "/claude-wt/agy-new",
    "/claude-wt/close-window",
];

/// `"host:port"` → пара, либо отказ **до** запроса.
///
/// Кривой адрес, отправленный как есть, выглядел бы у человека как «менеджер
/// не отвечает» и увёл бы расследование к сети вместо файла трекера.
pub(crate) fn parse_endpoint(raw: &str) -> Option<(String, u16)> {
    let s = raw.trim();
    let (host, port) = s.rsplit_once(':')?;
    let host = host.trim();
    let port: u16 = port.trim().parse().ok()?;
    if host.is_empty() || port == 0 {
        return None;
    }
    Some((host.to_string(), port))
}

/// Общий ход всех просьб.
///
/// Маршрут проверяется раньше адреса — не по важности отказа, а ради теста:
/// отказ по кривому адресу называет в тексте и маршрут, каким шла просьба, а
/// значит опечатка в пути у любой публичной функции видна в тексте самого
/// отказа, и ловит её тест без единого похода в сеть
/// (`every_public_request_carries_its_own_route` ниже).
fn post(endpoint: &str, route: &str, body: String) -> Result<(), String> {
    send(endpoint, route, body).map(|_| ())
}

/// Та же просьба, но с ответом: его тело читает только `focus`.
fn send(endpoint: &str, route: &str, body: String) -> Result<ureq::Response, String> {
    // Путь не из таблицы обошёл бы сторож, и рассинхрон с приёмником дал бы
    // тихий 404.
    if !ROUTES.contains(&route) {
        return Err(format!("no http route for {route}"));
    }
    if endpoint.trim().is_empty() {
        return Err(NO_ADDRESS.to_string());
    }
    let (host, port) = parse_endpoint(endpoint)
        .ok_or_else(|| format!("manager address is malformed: {endpoint} (route {route})"))?;
    let url = format!("http://{host}:{port}{route}");
    let agent = ureq::AgentBuilder::new().timeout(timeout_of(route)).build();
    agent
        .post(&url)
        .set("Content-Type", "application/json")
        .send_string(&body)
        .map_err(|e| refusal(&host, port, route, e))
}

/// Текст отказа: у ответа с кодом — и причина, которую назвал менеджер.
///
/// Тело отказа у него — `{"error": "<причина>"}`, и в ней сказано главное:
/// `unsupported action terminal-prompt` у менеджера прежней версии, предел
/// промпта, не настроенный шаблон. Один код ответа (`status code 400`) не
/// отличил бы эти случаи друг от друга, а пикер подсказывает обновить
/// менеджер ровно по первому из них.
fn refusal(host: &str, port: u16, route: &str, e: ureq::Error) -> String {
    match e {
        ureq::Error::Status(code, resp) => {
            let reason = resp
                .into_string()
                .ok()
                .and_then(|text| reason_of(&text))
                .unwrap_or_default();
            if reason.is_empty() {
                format!("manager at {host}:{port} refused {route}: status {code}")
            } else {
                format!("manager at {host}:{port} refused {route}: status {code}: {reason}")
            }
        }
        // Просьба ушла, ответа нет: Windows называет это своим системным
        // текстом на языке системы, поэтому слово, по которому страница
        // узнаёт таймаут, ставится здесь.
        other if read_timed_out(&other) => {
            format!("manager at {host}:{port} refused {route}: timed out: {other}")
        }
        other => format!("manager at {host}:{port} refused {route}: {other}"),
    }
}

pub(crate) fn read_timed_out(e: &ureq::Error) -> bool {
    use std::io::ErrorKind::{TimedOut, WouldBlock};
    e.kind() == ureq::ErrorKind::Io
        && std::error::Error::source(e)
            .and_then(|s| s.downcast_ref::<std::io::Error>())
            .is_some_and(|io| matches!(io.kind(), TimedOut | WouldBlock))
}

/// Причина из тела отказа менеджера, или None — тело не по контракту.
pub(crate) fn reason_of(body: &str) -> Option<String> {
    let parsed: serde_json::Value = serde_json::from_str(body).ok()?;
    let reason = parsed.get("error")?.as_str()?.trim();
    (!reason.is_empty()).then(|| reason.to_string())
}

/// Причина из ответа 200 на «только поднять», или None: отказ — только `ok: false`.
fn raise_refusal(body: &str) -> Option<String> {
    let parsed: serde_json::Value = serde_json::from_str(body).ok()?;
    if parsed.get("ok")?.as_bool()? {
        return None;
    }
    let reason = parsed.get("reason").and_then(|r| r.as_str()).unwrap_or_default().trim();
    Some(if reason.is_empty() { "the manager did not raise the window" } else { reason }.to_string())
}

/// Попросить о подъёме окна сессии. `raise_only` — только поднять (клик по имени
/// в Answer): тогда менеджер отказывает телом ответа 200.
pub fn focus(endpoint: &str, id: &str, raise_only: bool) -> Result<(), String> {
    let reply = send(endpoint, "/claude-wt/focus", raise_body(id, raise_only))?;
    if !raise_only {
        return Ok(());
    }
    match reply.into_string().ok().and_then(|text| raise_refusal(&text)) {
        Some(reason) => Err(reason),
        None => Ok(()),
    }
}

/// Закрыть мёртвое окно сессии (`Close window` у строки `lost`), ничего не
/// открывая.
pub fn close_window(endpoint: &str, id: &str) -> Result<(), String> {
    post(endpoint, CLOSE_WINDOW_ROUTE, focus_body(id))
}

/// Вернуть сессию в непрочитанное — у менеджера, а не у себя.
pub fn unread(endpoint: &str, id: &str) -> Result<(), String> {
    post(endpoint, "/claude-wt/session-unread", focus_body(id))
}

/// Сказать менеджеру, что сессию посмотрели, не открывая окна («Mark seen»):
/// он гасит оранжевую кнопку её окна в панели задач.
pub fn seen(endpoint: &str, id: &str) -> Result<(), String> {
    post(endpoint, "/claude-wt/session-seen", focus_body(id))
}

/// Отдать менеджеру набор сессий для мигания перед остыванием кеша —
/// `{"warnMin": N, "sessions": [{"id", "cacheAt"}]}`, собранный страницей
/// (`frontend-src/cache-warn.js`). Тело уходит как есть: разбирает и
/// проверяет его служба (`parseCacheWarn` в windows11-manager).
pub fn cache_warn(endpoint: &str, body: &str) -> Result<(), String> {
    post(endpoint, "/claude-wt/cache-warn", body.to_string())
}

/// Отдать менеджеру набор погашенных сессий, чьи кнопки прячутся с панели
/// задач, — `{"sessions": [<uuid>, …]}`, собранный страницей
/// (`frontend-src/taskbar-hide.js`). Набор заменяет прежний целиком; тело
/// уходит как есть, проверяет его служба.
pub fn taskbar_hide(endpoint: &str, body: &str) -> Result<(), String> {
    post(endpoint, "/claude-wt/taskbar-hide", body.to_string())
}

/// «To background»: менеджер сворачивает окно сессии и прячет его кнопку с
/// панели задач. Тело — `requests::background_body`; окна нет — тоже 200.
pub fn window_taskbar(endpoint: &str, body: &str) -> Result<(), String> {
    post(endpoint, "/claude-wt/window-taskbar", body.to_string())
}

/// Поставить или снять тип проекта у менеджера (`project_type_body`). Ответ
/// всегда 200 (`{ok, …}`), и пикеру хватает кода: тип приедет файлом трекера.
pub fn project_type(endpoint: &str, body: &str) -> Result<(), String> {
    post(endpoint, "/claude-wt/project-type", body.to_string())
}

/// Попросить открыть сессию на машине менеджера.
pub fn open(
    endpoint: &str,
    id: &str,
    cwd: &str,
    place: Placement,
    reopen: bool,
) -> Result<(), String> {
    post(endpoint, "/claude-wt/session-open", open_payload(id, cwd, place, reopen))
}

/// Попросить открыть проект по каталогу — какую сессию, решит менеджер.
pub fn open_project(
    endpoint: &str,
    cwd: &str,
    place: Placement,
) -> Result<(), String> {
    post(endpoint, "/claude-wt/session-open",
        open_project_payload(cwd, place),
    )
}

/// Попросить завести новую сессию в каталоге, не поднимая существующую.
pub fn open_new(
    endpoint: &str,
    cwd: &str,
    name: &str,
    model: &str,
    place: Placement,
) -> Result<(), String> {
    post(endpoint, "/claude-wt/session-open",
        open_new_payload(cwd, name, model, place),
    )
}

/// Попросить новый codex или agy в каталоге с первым промптом.
pub fn open_agent_prompt(
    endpoint: &str,
    cwd: &str,
    name: &str,
    prompt: &str,
    agent: &str,
    place: Placement,
    background: bool,
) -> Result<(), String> {
    post(endpoint, "/claude-wt/session-open",
        open_agent_prompt_payload(cwd, name, prompt, agent, place, background),
    )
}

/// Попросить новую сессию в каталоге с первым промптом.
#[allow(clippy::too_many_arguments)]
pub fn open_prompt(
    endpoint: &str,
    cwd: &str,
    name: &str,
    prompt: &str,
    model: &str,
    effort: &str,
    place: Placement,
    background: bool,
) -> Result<(), String> {
    post(endpoint, "/claude-wt/session-open",
        open_prompt_payload(cwd, name, prompt, model, effort, place, background),
    )
}

/// Путь просьбы о новом агенте вендора — из `ROUTES`, а не склейкой: таблица
/// маршрутов заодно и список допустимых вендоров Rust, и предмет сторожа
/// `test/manager-routes.test.js`. Путь, собранный из одной формы id, этот
/// сторож обошёл бы, и рассинхрон с приёмником снова давал бы тихий 404.
pub fn vendor_new_route(vendor: &str) -> Option<&'static str> {
    let want = format!("/claude-wt/{vendor}-new");
    ROUTES.iter().copied().find(|route| *route == want)
}

/// Попросить открыть новый агент вендора в каталоге — «Open in Codex»,
/// «Open in Antigravity».
pub fn vendor_new(endpoint: &str, vendor: &str, cwd: &str, place: Placement) -> Result<(), String> {
    let route = vendor_new_route(vendor).ok_or_else(|| format!("unknown vendor: {vendor}"))?;
    post(endpoint, route, vendor_new_payload(cwd, place))
}

/// Попросить поднять раскладку снимка — целиком или одну её сессию.
pub fn restore(endpoint: &str, id: &str, session_ids: &[String]) -> Result<(), String> {
    post(endpoint, "/claude-wt/snapshot-restore", restore_payload(id, session_ids))
}

/// Попросить разложить окна на машине менеджера.
pub fn place(endpoint: &str, mode: &str, ids: &[String]) -> Result<(), String> {
    place_body(endpoint, place_payload(mode, ids)?)
}

/// Готовое тело просьбы о раскладке — тем же путём, что у плитки. Им уходит
/// и раскладка группы (`requests::group_payload`): приёмник разбирает оба тела
/// одним роутером.
pub fn place_body(endpoint: &str, body: String) -> Result<(), String> {
    post(endpoint, "/claude-wt/place", body)
}

/// Путь вопроса «какой терминал выбран у менеджера».
///
/// Не в `ROUTES`: это вопрос с ответом, а не просьба. Слушает его `ROUTES` в
/// `windows11-manager/src/http-server.js`, сверяет — тот же
/// `test/manager-routes.test.js`.
pub const TERMINAL_ROUTE: &str = "/claude-wt/terminal";

/// Потолок вопроса о терминале — секунда, а не общие пять.
///
/// Вопрос стоит перед каждым запуском терминала, и менеджер у него на своей же
/// машине: ответ приходит за миллисекунды, а молчание дольше секунды значит,
/// что менеджера нет, — тогда терминал берётся из пресета, и ждать его пять
/// секунд перед открытием окна незачем.
const TERMINAL_TIMEOUT: Duration = Duration::from_secs(1);

/// Терминал, выбранный у менеджера, в форме пресета пикера.
///
/// Поля названы как у `terminal` в `config.yaml` (`file`, `args`), а не как в
/// ответе менеджера (`command`): страница подставляет это значение на место
/// пресета, и вторая форма того же самого потребовала бы перевода в каждом
/// месте, где терминал встречается с командой.
#[derive(serde::Serialize, Debug, Clone, PartialEq)]
pub struct ManagerTerminal {
    /// Имя записи в `claudeWt.terminals` (`wt`, `wezterm`, своё) — для подписи
    /// в настройках, а не для запуска.
    pub name: String,
    pub file: String,
    pub args: Vec<String>,
}

/// Разобрать ответ менеджера. `None` — «терминала не назвал».
///
/// Разбор строгий: любое отступление от формы — пресет, а не догадка. Менеджер
/// отвечает без `command`, когда терминала у него нет (старый конфиг с
/// `claudeWt.launch.command`), и это законный ответ, а не поломка. А
/// полузапись вроде «команда без аргументов» запустила бы WezTerm без
/// `start --`, и тот принял бы `ssh` за свою подкоманду — молча, окно просто
/// не открылось бы.
pub fn parse_terminal(body: &str) -> Option<ManagerTerminal> {
    let v: serde_json::Value = serde_json::from_str(body).ok()?;
    let name = v.get("name")?.as_str()?.trim();
    let file = v.get("command")?.as_str()?.trim();
    if name.is_empty() || file.is_empty() {
        return None;
    }
    let args = v
        .get("args")?
        .as_array()?
        .iter()
        .map(|a| a.as_str().map(str::to_string))
        .collect::<Option<Vec<_>>>()?;
    Some(ManagerTerminal { name: name.to_string(), file: file.to_string(), args })
}

/// Спросить менеджер своей машины, какой терминал у него выбран.
///
/// `Ok(None)` — менеджер ответил, но терминала не назвал. `Err` — не ответил
/// вовсе; зовущий в обоих случаях берёт пресет, а разница нужна логу.
///
/// Кеша нет намеренно: переключатель терминала должен остаться один —
/// `claudeWt.terminal`, — и правка там обязана менять следующее же окно, а не
/// окно после истечения срока кеша.
pub fn terminal(endpoint: &str) -> Result<Option<ManagerTerminal>, String> {
    let (host, port) = parse_endpoint(endpoint)
        .ok_or_else(|| format!("manager address is malformed: {endpoint} (route {TERMINAL_ROUTE})"))?;
    let url = format!("http://{host}:{port}{TERMINAL_ROUTE}");
    let agent = ureq::AgentBuilder::new().timeout(TERMINAL_TIMEOUT).build();
    let body = agent
        .post(&url)
        .set("Content-Type", "application/json")
        .send_string("{}")
        .map_err(|e| format!("manager at {host}:{port} refused {TERMINAL_ROUTE}: {e}"))?
        .into_string()
        .map_err(|e| format!("manager at {host}:{port} sent an unreadable {TERMINAL_ROUTE} reply: {e}"))?;
    Ok(parse_terminal(&body))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Windows называет таймаут чтения системным текстом, на языке системы: по
    /// нему страница не отличит «не ответил» от отказа и предложит повторить —
    /// то есть завести вторую такую же сессию.
    #[test]
    fn read_timeout_is_named_whatever_the_system_calls_it() {
        use std::io::{Error, ErrorKind};
        let text = refusal(
            "m",
            1,
            "/r",
            ureq::Error::from(Error::new(ErrorKind::TimedOut, "os error 10060")),
        );
        assert!(text.contains("timed out"), "{text}");
        let text = refusal(
            "m",
            1,
            "/r",
            ureq::Error::from(Error::new(ErrorKind::ConnectionReset, "reset")),
        );
        assert!(!text.contains("timed out"), "{text}");
    }

    #[test]
    fn only_close_window_waits_longer() {
        for route in ROUTES {
            let want = if route == "/claude-wt/close-window" { 15 } else { 5 };
            assert_eq!(timeout_of(route), Duration::from_secs(want), "{route}");
        }
    }

    /// Адрес разбирается ровно в том виде, в каком его собрал фронтенд, и
    /// мусор отвергается **до** запроса: попытка по кривому адресу выглядела бы
    /// как «менеджер не отвечает» и увела бы расследование не туда.
    #[test]
    fn endpoint_is_parsed_or_refused() {
        assert_eq!(parse_endpoint("windows-box:9722"), Some(("windows-box".to_string(), 9722)));
        assert_eq!(parse_endpoint(" windows-box:9722 "), Some(("windows-box".to_string(), 9722)));
        assert_eq!(parse_endpoint(""), None);
        assert_eq!(parse_endpoint("windows-box"), None);
        assert_eq!(parse_endpoint("windows-box:0"), None);
        assert_eq!(parse_endpoint("windows-box:abc"), None);
        assert_eq!(parse_endpoint(":9722"), None);
    }

    /// Отказ «только поднять» менеджер называет телом ответа 200. Всё прочее,
    /// включая нечитаемое тело и `foreground: false`, отказом не считается.
    #[test]
    fn raise_refusal_is_only_ok_false() {
        assert_eq!(raise_refusal(r#"{"ok":false,"reason":"no window"}"#), Some("no window".to_string()));
        assert_eq!(raise_refusal(r#"{"ok":false}"#), Some("the manager did not raise the window".to_string()));
        for body in [r#"{"action":"focus","ok":true,"foreground":false}"#, r#"{"action":"restore"}"#, "", "<html>"] {
            assert_eq!(raise_refusal(body), None, "{body}");
        }
    }

    /// Тело ответа читается только у «только поднять»: Enter и `e` ведут себя как прежде.
    #[test]
    fn only_a_raise_only_focus_reads_the_reply() {
        use std::io::{Read, Write};
        let ask = |raise_only| {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let port = listener.local_addr().unwrap().port();
            let server = std::thread::spawn(move || {
                let (mut sock, _) = listener.accept().unwrap();
                let mut got = Vec::new();
                let mut buf = [0u8; 2048];
                // Заголовки и тело могут приехать разными пакетами.
                while !got.ends_with(b"}") {
                    let n = sock.read(&mut buf).unwrap();
                    assert!(n > 0, "запрос оборвался");
                    got.extend_from_slice(&buf[..n]);
                }
                let reply = r#"{"ok":false,"reason":"no window"}"#;
                let _ = write!(sock, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{reply}", reply.len());
                String::from_utf8(got).unwrap()
            });
            let result = focus(&format!("127.0.0.1:{port}"), "aaa", raise_only);
            (result, server.join().unwrap())
        };
        let (result, request) = ask(true);
        assert_eq!(result, Err("no window".to_string()));
        assert!(request.ends_with(r#"{"id":"aaa","raiseOnly":true}"#), "{request}");
        let (result, request) = ask(false);
        assert_eq!(result, Ok(()));
        assert!(request.ends_with(r#"{"id":"aaa"}"#), "{request}");
    }

    /// Оба предполётных отказа `post()` — до всякого ввода-вывода, и текст у
    /// них человеческий: это то, что увидит статуслайн пикера.
    #[test]
    fn post_refuses_a_malformed_address_before_any_network() {
        assert_eq!(
            post("windows-box", "/claude-wt/focus", "{}".to_string()),
            Err("manager address is malformed: windows-box (route /claude-wt/focus)".to_string()),
        );
    }

    #[test]
    fn post_refuses_an_unknown_route_before_any_network() {
        assert_eq!(
            post("windows-box:9722", "/claude-wt/unknown", "{}".to_string()),
            Err("no http route for /claude-wt/unknown".to_string()),
        );
    }

    /// Менеджер без объявленного адреса — отказ словами, одинаковый у всех
    /// просьб, а не «адрес кривой».
    #[test]
    fn no_address_is_refused_before_any_network() {
        let want = Err("no http address for this machine's window manager".to_string());
        assert_eq!(focus("", "id", false), want);
        assert_eq!(restore("  ", "id", &[]), want);
        assert_eq!(vendor_new("", "codex", "cwd", Placement::default()), want);
    }

    /// Опечатка в захардкоженном пути у любой публичной функции
    /// ловится здесь без похода в сеть: адрес нарочно кривой, `post()`
    /// отказывает раньше, чем дошёл бы до сети, а маршрут, которым шла
    /// просьба, виден в тексте самого отказа (см. комментарий у `post`).
    /// Разошлись бы путь функции и путь в `ROUTES` — текст назвал бы не тот
    /// маршрут, и `assert_eq!` это увидит.
    /// Причина отказа берётся из тела менеджера — по ней пикер отличает
    /// прежний менеджер (`unsupported action`) от прочих отказов.
    #[test]
    fn refusal_reason_is_read_from_the_manager_body() {
        assert_eq!(
            reason_of(r#"{"error":"session-open: unsupported action terminal-prompt"}"#).as_deref(),
            Some("session-open: unsupported action terminal-prompt"),
        );
        assert_eq!(reason_of(r#"{"error":"  "}"#), None);
        assert_eq!(reason_of(r#"{"ok":true}"#), None);
        assert_eq!(reason_of("not json"), None);
    }

    #[test]
    fn every_public_request_carries_its_own_route() {
        let placement = Placement::default();
        let cases: [(&str, Result<(), String>); 17] = [
            ("/claude-wt/focus", focus("bad", "id", false)),
            ("/claude-wt/close-window", close_window("bad", "id")),
            ("/claude-wt/session-unread", unread("bad", "id")),
            ("/claude-wt/session-seen", seen("bad", "id")),
            ("/claude-wt/session-open", open("bad", "id", "cwd", placement, false)),
            ("/claude-wt/session-open", open_project("bad", "cwd", placement)),
            ("/claude-wt/session-open", open_new("bad", "cwd", "name", "", placement)),
            ("/claude-wt/session-open", open_prompt("bad", "cwd", "name", "hi", "", "", placement, false)),
            ("/claude-wt/session-open", open_agent_prompt("bad", "cwd", "name", "hi", "codex", placement, false)),
            ("/claude-wt/snapshot-restore", restore("bad", "id", &[])),
            ("/claude-wt/place", place("bad", "tile", &["id".to_string()])),
            ("/claude-wt/cache-warn", cache_warn("bad", "{}")),
            ("/claude-wt/project-type", project_type("bad", "{}")),
            ("/claude-wt/taskbar-hide", taskbar_hide("bad", "{}")),
            ("/claude-wt/window-taskbar", window_taskbar("bad", "{}")),
            ("/claude-wt/codex-new", vendor_new("bad", "codex", "cwd", placement)),
            ("/claude-wt/agy-new", vendor_new("bad", "agy", "cwd", placement)),
        ];
        for (route, result) in cases {
            let want = format!("manager address is malformed: bad (route {route})");
            assert_eq!(result, Err(want), "маршрут просьбы к {route} разошёлся с текстом отказа");
        }
        // Вендор без маршрута — отказ до запроса, и адрес даже не разбирается.
        assert_eq!(
            vendor_new("bad", "gemini", "cwd", placement),
            Err("unknown vendor: gemini".to_string()),
        );
    }

    /// Ответ менеджера по контракту — терминал в форме пресета пикера.
    #[test]
    fn manager_terminal_is_parsed_into_preset_shape() {
        assert_eq!(
            parse_terminal(r#"{"ok":true,"name":"wezterm","command":"wezterm-gui.exe","args":["start","--"]}"#),
            Some(ManagerTerminal {
                name: "wezterm".into(),
                file: "wezterm-gui.exe".into(),
                args: vec!["start".into(), "--".into()],
            }),
        );
        assert_eq!(
            parse_terminal(r#"{"ok":true,"name":"wt","command":"wt.exe","args":["-w","-1"]}"#)
                .map(|t| t.file),
            Some("wt.exe".to_string()),
        );
    }

    /// Всё, что не по форме, — «терминала не назвал», и зовущий берёт пресет.
    /// Полузапись тут опаснее отказа: WezTerm без `start --` принял бы `ssh`
    /// за свою подкоманду, и окно не открылось бы вовсе.
    #[test]
    fn anything_off_contract_means_no_manager_terminal() {
        for body in [
            r#"{"ok":true}"#,
            r#"{"ok":true,"name":"wezterm","command":"","args":[]}"#,
            r#"{"ok":true,"name":"","command":"wezterm-gui.exe","args":[]}"#,
            r#"{"ok":true,"name":"wezterm","command":"wezterm-gui.exe"}"#,
            r#"{"ok":true,"name":"wezterm","command":"wezterm-gui.exe","args":"start --"}"#,
            r#"{"ok":true,"name":"wezterm","command":"wezterm-gui.exe","args":["start",1]}"#,
            r#"{"ok":true,"name":"wezterm","command":7,"args":[]}"#,
            r#"{"error":"Not found"}"#,
            "not json",
            "",
        ] {
            assert_eq!(parse_terminal(body), None, "ответ {body:?} принят за терминал");
        }
    }

    /// Кривой адрес — отказ до сети, и маршрут назван в тексте, как у просьб.
    #[test]
    fn terminal_question_refuses_a_malformed_address_before_any_network() {
        assert_eq!(
            terminal("bad"),
            Err("manager address is malformed: bad (route /claude-wt/terminal)".to_string()),
        );
    }
}
