//! Просьбы к оконному менеджеру — прямым http-запросом.
//!
//! Второй транспорт тех же семи просьб, что уже уходят публикацией в MQTT
//! (`mqtt.rs`). Пути и тела не наши: их слушает `ROUTES` в
//! `windows11-manager/src/http-server.js`, и разбирает тем же роутером, каким
//! разбирает пришедшее по MQTT. Придумывать рядом свои значило бы заводить
//! приёмник, которого нет.
//!
//! Выбор между транспортами — по наличию адреса, одной попыткой. Ретраев по
//! второму транспорту нет намеренно: таймаут на задумавшемся сервере
//! неотличим от падения, а `claude-session-open` не идемпотентна — повтор
//! открыл бы человеку второй терминал.
//!
//! У этой дороги, в отличие от публикации, **есть ответ**, и отказ доезжает до
//! статуслайна пикера. Тело ответа при этом не разбирается: рассказать
//! человеку, что именно не так, — отдельная задача.
//!
//! Развилку транспорта (звать этот модуль или `mqtt.rs`) заводит `transport_for`
//! в `main.rs` — она же зовёт все одиннадцать просьб ниже по десяти командам и
//! хоткею плитки.

use std::time::Duration;

use crate::mqtt::{
    focus_body, open_new_payload, open_payload, open_project_payload, open_prompt_payload, place_payload,
    raise_body, restore_payload, vendor_new_payload, Placement,
};

/// Тот же потолок, что у публикации в MQTT: Enter не должен залипать на
/// недоступном менеджере — человек в этот момент ждёт окна.
const TIMEOUT: Duration = Duration::from_secs(5);

/// Хвост топика → путь у приёмника. Общего источника правды у этих пар нет,
/// как нет его и у имён команд; согласие держит сторож
/// `test/manager-routes.test.js`.
pub const ROUTES: [(&str, &str); 12] = [
    ("/claude-focus", "/claude-wt/focus"),
    ("/claude-session-unread", "/claude-wt/session-unread"),
    ("/claude-session-seen", "/claude-wt/session-seen"),
    ("/claude-session-open", "/claude-wt/session-open"),
    ("/claude-snapshot-restore", "/claude-wt/snapshot-restore"),
    ("/claude-place", "/claude-wt/place"),
    ("/claude-cache-warn", "/claude-wt/cache-warn"),
    ("/claude-project-type", "/claude-wt/project-type"),
    ("/claude-taskbar-hide", "/claude-wt/taskbar-hide"),
    ("/claude-window-taskbar", "/claude-wt/window-taskbar"),
    ("/claude-codex-new", "/claude-wt/codex-new"),
    ("/claude-agy-new", "/claude-wt/agy-new"),
];

fn route_for(topic_tail: &str) -> Option<&'static str> {
    ROUTES.iter().find(|(t, _)| *t == topic_tail).map(|(_, r)| *r)
}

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

/// Общий ход всех семи просьб.
///
/// Маршрут разрешается раньше адреса — не по важности отказа, а ради теста:
/// отказ по кривому адресу называет в тексте и маршрут, каким шла просьба, а
/// значит опечатка в захардкоженном хвосте у любой из девяти публичных функций
/// видна в тексте самого отказа, и ловит её тест без единого похода в сеть
/// (`every_public_request_carries_its_own_route` ниже).
fn post(endpoint: &str, topic_tail: &str, body: String) -> Result<(), String> {
    send(endpoint, topic_tail, body).map(|_| ())
}

/// Та же просьба, но с ответом: его тело читает только `focus`.
fn send(endpoint: &str, topic_tail: &str, body: String) -> Result<ureq::Response, String> {
    let route = route_for(topic_tail)
        .ok_or_else(|| format!("no http route for {topic_tail}"))?;
    let (host, port) = parse_endpoint(endpoint)
        .ok_or_else(|| format!("manager address is malformed: {endpoint} (route {route})"))?;
    let url = format!("http://{host}:{port}{route}");
    let agent = ureq::AgentBuilder::new().timeout(TIMEOUT).build();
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
    let reply = send(endpoint, "/claude-focus", raise_body(id, raise_only))?;
    if !raise_only {
        return Ok(());
    }
    match reply.into_string().ok().and_then(|text| raise_refusal(&text)) {
        Some(reason) => Err(reason),
        None => Ok(()),
    }
}

/// Вернуть сессию в непрочитанное — у менеджера, а не у себя.
pub fn unread(endpoint: &str, id: &str) -> Result<(), String> {
    post(endpoint, "/claude-session-unread", focus_body(id))
}

/// Сказать менеджеру, что сессию посмотрели, не открывая окна («Mark seen»):
/// он гасит оранжевую кнопку её окна в панели задач.
pub fn seen(endpoint: &str, id: &str) -> Result<(), String> {
    post(endpoint, "/claude-session-seen", focus_body(id))
}

/// Отдать менеджеру набор сессий для мигания перед остыванием кеша —
/// `{"warnMin": N, "sessions": [{"id", "cacheAt"}]}`, собранный страницей
/// (`frontend-src/cache-warn.js`). Тело уходит как есть: разбирает и
/// проверяет его служба (`parseCacheWarn` в windows11-manager).
pub fn cache_warn(endpoint: &str, body: &str) -> Result<(), String> {
    post(endpoint, "/claude-cache-warn", body.to_string())
}

/// Отдать менеджеру набор погашенных сессий, чьи кнопки прячутся с панели
/// задач, — `{"sessions": [<uuid>, …]}`, собранный страницей
/// (`frontend-src/taskbar-hide.js`). Набор заменяет прежний целиком; тело
/// уходит как есть, проверяет его служба.
pub fn taskbar_hide(endpoint: &str, body: &str) -> Result<(), String> {
    post(endpoint, "/claude-taskbar-hide", body.to_string())
}

/// «To background»: менеджер сворачивает окно сессии и прячет его кнопку с
/// панели задач. Тело — `mqtt::background_body`; окна нет — тоже 200.
pub fn window_taskbar(endpoint: &str, body: &str) -> Result<(), String> {
    post(endpoint, "/claude-window-taskbar", body.to_string())
}

/// Поставить или снять тип проекта у менеджера (`project_type_body`). Ответ
/// всегда 200 (`{ok, …}`), и пикеру хватает кода: тип приедет файлом трекера.
pub fn project_type(endpoint: &str, body: &str) -> Result<(), String> {
    post(endpoint, "/claude-project-type", body.to_string())
}

/// Попросить открыть сессию на машине менеджера.
pub fn open(
    endpoint: &str,
    id: &str,
    cwd: &str,
    place: Placement,
) -> Result<(), String> {
    post(endpoint, "/claude-session-open", open_payload(id, cwd, place))
}

/// Попросить открыть проект по каталогу — какую сессию, решит менеджер.
pub fn open_project(
    endpoint: &str,
    cwd: &str,
    place: Placement,
) -> Result<(), String> {
    post(
        endpoint,
        "/claude-session-open",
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
    post(
        endpoint,
        "/claude-session-open",
        open_new_payload(cwd, name, model, place),
    )
}

/// Попросить новую сессию в каталоге с первым промптом.
pub fn open_prompt(
    endpoint: &str,
    cwd: &str,
    name: &str,
    prompt: &str,
    model: &str,
    place: Placement,
    background: bool,
) -> Result<(), String> {
    post(
        endpoint,
        "/claude-session-open",
        open_prompt_payload(cwd, name, prompt, model, place, background),
    )
}

/// Топик просьбы о новом агенте вендора — из `ROUTES`, а не склейкой: таблица
/// маршрутов заодно и список допустимых вендоров Rust, и предмет сторожа
/// `test/manager-routes.test.js`. Топик, собранный из одной формы id, этот
/// сторож обошёл бы, и рассинхрон с приёмником снова давал бы тихий 404.
pub fn vendor_new_topic(vendor: &str) -> Option<&'static str> {
    let want = format!("/claude-{vendor}-new");
    ROUTES.iter().map(|(topic, _)| *topic).find(|topic| *topic == want)
}

/// Попросить открыть новый агент вендора в каталоге — «Open in Codex»,
/// «Open in Antigravity».
pub fn vendor_new(endpoint: &str, vendor: &str, cwd: &str, place: Placement) -> Result<(), String> {
    let topic = vendor_new_topic(vendor).ok_or_else(|| format!("unknown vendor: {vendor}"))?;
    post(endpoint, topic, vendor_new_payload(cwd, place))
}

/// Попросить поднять раскладку снимка — целиком или одну её сессию.
pub fn restore(endpoint: &str, id: &str, session_ids: &[String]) -> Result<(), String> {
    post(endpoint, "/claude-snapshot-restore", restore_payload(id, session_ids))
}

/// Попросить разложить окна на машине менеджера.
pub fn place(endpoint: &str, mode: &str, ids: &[String]) -> Result<(), String> {
    place_body(endpoint, place_payload(mode, ids)?)
}

/// Готовое тело просьбы о раскладке — тем же путём, что у плитки. Им уходит
/// и раскладка группы (`mqtt::group_payload`): приёмник разбирает оба тела
/// одним роутером.
pub fn place_body(endpoint: &str, body: String) -> Result<(), String> {
    post(endpoint, "/claude-place", body)
}

/// Путь вопроса «какой терминал выбран у менеджера».
///
/// Не в `ROUTES`: там пары «хвост топика → путь», а у этого вопроса топика
/// нет — по MQTT ответа не бывает, и спрашивать там некого. Слушает его
/// `ROUTES` в `windows11-manager/src/http-server.js`, сверяет — тот же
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

    /// Пути не наши: их слушает уже написанный сервер на той стороне
    /// (`ROUTES` в `windows11-manager/src/http-server.js`). Тела просьб те же,
    /// что у публикации, — приёмник разбирает их одним и тем же роутером.
    #[test]
    fn routes_match_the_receiver() {
        assert_eq!(route_for("/claude-focus"), Some("/claude-wt/focus"));
        assert_eq!(route_for("/claude-session-unread"), Some("/claude-wt/session-unread"));
        assert_eq!(route_for("/claude-session-seen"), Some("/claude-wt/session-seen"));
        assert_eq!(route_for("/claude-session-open"), Some("/claude-wt/session-open"));
        assert_eq!(route_for("/claude-snapshot-restore"), Some("/claude-wt/snapshot-restore"));
        assert_eq!(route_for("/claude-place"), Some("/claude-wt/place"));
        assert_eq!(route_for("/claude-cache-warn"), Some("/claude-wt/cache-warn"));
        assert_eq!(route_for("/claude-project-type"), Some("/claude-wt/project-type"));
        assert_eq!(route_for("/claude-taskbar-hide"), Some("/claude-wt/taskbar-hide"));
        assert_eq!(route_for("/claude-window-taskbar"), Some("/claude-wt/window-taskbar"));
        assert_eq!(route_for("/claude-unknown"), None);
    }

    /// Тело собирается тем же кодом, что и для публикации: разойдись они —
    /// одна и та же просьба значила бы разное в зависимости от транспорта, и
    /// поймать это можно было бы только на живой машине.
    #[test]
    fn focus_body_is_the_same_as_the_published_one() {
        assert_eq!(focus_body("aaa"), r#"{"id":"aaa"}"#);
        assert_eq!(raise_body("aaa", false), focus_body("aaa"));
        assert_eq!(raise_body("aaa", true), r#"{"id":"aaa","raiseOnly":true}"#);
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
            post("windows-box", "/claude-focus", "{}".to_string()),
            Err("manager address is malformed: windows-box (route /claude-wt/focus)".to_string()),
        );
    }

    #[test]
    fn post_refuses_an_unknown_route_before_any_network() {
        assert_eq!(
            post("windows-box:9722", "/claude-unknown", "{}".to_string()),
            Err("no http route for /claude-unknown".to_string()),
        );
    }

    /// Опечатка в захардкоженном хвосте у любой из десяти публичных функций
    /// ловится здесь без похода в сеть: адрес нарочно кривой, `post()`
    /// отказывает раньше, чем дошёл бы до сети, а маршрут, которым шла
    /// просьба, виден в тексте самого отказа (см. комментарий у `post`).
    /// Разошлись бы хвост функции и хвост в `ROUTES` — текст назвал бы не тот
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
        let cases: [(&str, Result<(), String>); 15] = [
            ("/claude-wt/focus", focus("bad", "id", false)),
            ("/claude-wt/session-unread", unread("bad", "id")),
            ("/claude-wt/session-seen", seen("bad", "id")),
            ("/claude-wt/session-open", open("bad", "id", "cwd", placement)),
            ("/claude-wt/session-open", open_project("bad", "cwd", placement)),
            ("/claude-wt/session-open", open_new("bad", "cwd", "name", "", placement)),
            ("/claude-wt/session-open", open_prompt("bad", "cwd", "name", "hi", "", placement, false)),
            ("/claude-wt/snapshot-restore", restore("bad", "id", &[])),
            ("/claude-wt/place", place("bad", "tile", &[])),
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
