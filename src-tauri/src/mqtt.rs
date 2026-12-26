//! Просьбы к оконному трекеру — публикацией в MQTT.
//!
//! Прямой http до трекера есть не отовсюду, а брокер в этой установке слушают
//! обе машины. Топики и формат тела не наши: их уже слушает демон на
//! Windows-машине (`<база машины>/claude-focus` и
//! `<база машины>/claude-session-unread`, оба с `{"id": …}`,
//! `<база машины>/claude-snapshot-restore` с телом `{"id": …}` и
//! необязательным `sessionIds`, и `<база машины>/claude-session-open` с телом
//! `{"action": "terminal"}`, где необязательны оба опознавателя — `id`
//! известной сессии и `cwd` проекта, а необязательный `cursor` с точкой
//! `{x, y}` просит поставить новое окно на тот экран, где эта точка), и придумывать
//! рядом свои значило бы заводить приёмник, которого нет. Пятая просьба,
//! `<база машины>/claude-place` с телом `{"mode": …, "ids": [...]}`, говорит
//! не о сессии, а обо всём экране: её слушают обе машины — каждая на своей базе,
//! протокол выписан в `docs/window-layouts.md`.
//!
//! Базу называет трекер той машины, куда адресована просьба, — она приезжает
//! в ответе агрегатора. `<config.base>/windows` — только запасной ход: на
//! него откатывается пустая или не прошедшая просеивание строка, то есть
//! трекер прежней версии либо испорченный файл на чужой машине.
//!
//! Настройки брокера читаются здесь, из того же `config.yaml`, а не приходят
//! из фронтенда: иначе пароль ездил бы через мост в webview на каждое нажатие.

use std::time::{Duration, Instant};

use rumqttc::{Client, ConnectionError, Event, MqttOptions, Packet, QoS, RecvTimeoutError};

/// Потолок на всю операцию: подключиться, опубликовать, дождаться подтверждения.
/// Enter не должен залипать на недоступном брокере — человек в этот момент ждёт
/// окна, и лучше сказать «не вышло», чем молчать.
const TIMEOUT: Duration = Duration::from_secs(5);

/// Хвосты топиков. База — адрес конкретной машины, разрешённый `resolve_base`;
/// всё, что после неё, задано приёмником и меняться отсюда не может.
const FOCUS_TOPIC: &str = "/claude-focus";
const UNREAD_TOPIC: &str = "/claude-session-unread";
/// «Посмотрели, не открывая окна» (Shift+клик, «Mark seen»): менеджер гасит
/// оранжевую кнопку окна сессии в панели задач. Зеркало `UNREAD_TOPIC`.
const SEEN_TOPIC: &str = "/claude-session-seen";
/// Набор сессий для мигания кнопки окна перед остыванием кеша промпта.
/// Тело то же, что у http-пути `/claude-wt/cache-warn`.
const CACHE_WARN_TOPIC: &str = "/claude-cache-warn";
/// Набор погашенных сессий, чьи кнопки прячутся с панели задач. Тело то же,
/// что у http-пути `/claude-wt/taskbar-hide`.
const TASKBAR_HIDE_TOPIC: &str = "/claude-taskbar-hide";
/// «To background»: свернуть окно сессии и убрать его кнопку с панели задач.
/// Тело то же, что у http-пути `/claude-wt/window-taskbar`.
const WINDOW_TASKBAR_TOPIC: &str = "/claude-window-taskbar";
/// Поставить или снять тип проекта (`work`, `home`, свой) в `claudeWt.projects`
/// менеджера: пункт `Type` в `^K`. Тело то же, что у http-пути
/// `/claude-wt/project-type`; ответа пикер не ждёт — тип приезжает файлом
/// трекера (`type` входит в его отпечаток).
const PROJECT_TYPE_TOPIC: &str = "/claude-project-type";
const RESTORE_TOPIC: &str = "/claude-snapshot-restore";
/// Просьба к windows11-manager открыть сессию у себя. Отличается от
/// `FOCUS_TOPIC` тем, что ни окна, ни самой сессии у трекера может не быть
/// вовсе: по каталогу проекта менеджер поднимет терминал с нужным профилем.
const OPEN_TOPIC: &str = "/claude-session-open";
/// Просьба разложить окна — плиткой или каскадом. Единственная из всех, что
/// говорит не об одной сессии, а обо всём экране машины: расставляет окна сам
/// трекер, а пикер называет лишь порядок.
const PLACE_TOPIC: &str = "/claude-place";

/// Раскладки, которые понимает приёмник (`parse_arrange` в `mwm-core`).
/// Незнакомую он отбрасывает молча — расставить окна наугад хуже, чем не
/// расставить, — поэтому отказ случается на нашей стороне.
const LAYOUT_MODES: [&str; 2] = ["tile", "cascade"];

/// `Clone` и `PartialEq` — ради сторожа связи (`mqtt_status`): он сверяет
/// перечитанный конфиг с тем, по которому держит соединение, и пересобирает
/// его на любую разницу. `Debug` нет намеренно: в структуре пароль, и
/// `{:?}` в строке лога унёс бы его на вкладку Log.
#[derive(Clone, PartialEq)]
pub struct Broker {
    /// `mqtt.enabled`: выключатель, оставляющий остальные ключи на месте.
    pub enabled: bool,
    pub host: String,
    pub port: u16,
    /// `mqtts://` в адресе. Голое имя — открытый текст, как было до TLS:
    /// машина в домашней сети ходит к брокеру напрямую, и ей ничего не меняется.
    pub tls: bool,
    /// Путь к PEM-файлу корня, которому одному и доверять. Пусто — набор
    /// корней Mozilla из `webpki-roots` (см. `transport`).
    pub ca: String,
    pub user: String,
    pub password: String,
    pub base: String,
}

impl Broker {
    /// Брокер настроен, если он не выключен и известны и адрес, и префикс
    /// топиков: без второго публиковать некуда, а угадывать чужой префикс нельзя.
    pub fn is_configured(&self) -> bool {
        self.enabled && !self.host.is_empty() && !self.base.is_empty()
    }

    /// Почему ненастроенному брокеру отказано — текст для человека. У
    /// выключенного поля заполнены, и совет их заполнить был бы враньём.
    pub fn refusal(&self) -> &'static str {
        if self.enabled {
            "mqtt is not configured: base and a host (name, mqtt:// or mqtts:// address) are required in config.yaml"
        } else {
            "mqtt is off (Use MQTT) and the window manager announced no http address"
        }
    }
}

/// Разбор блока `mqtt:` из сырого конфига.
///
/// Отсутствующий блок и мусор в нём дают выключенный брокер, а не отказ: пикер
/// без подъёма окна работает, пикер, не открывшийся из-за опечатки в yaml, —
/// нет. То же правило, что и в `config-shape.js`.
pub fn broker_from_config(raw: &serde_json::Value) -> Broker {
    let block = raw.get("mqtt");
    let text = |key: &str| {
        block
            .and_then(|m| m.get(key))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string()
    };
    let field_port = block
        .and_then(|m| m.get("port"))
        .and_then(|v| v.as_u64())
        .and_then(|v| u16::try_from(v).ok())
        .filter(|p| *p != 0);
    // Непонятый адрес — пустой хост, то есть выключенный брокер (см.
    // `parse_address`); порт тогда не важен, но остаётся осмысленным.
    let address = parse_address(&text("host")).unwrap_or_default();
    let default_port = if address.tls { 8883 } else { 1883 };
    Broker {
        enabled: block.and_then(|m| m.get("enabled")).and_then(|v| v.as_bool()).unwrap_or(true),
        host: address.host,
        port: address.port.or(field_port).unwrap_or(default_port),
        tls: address.tls,
        ca: text("ca"),
        user: text("user"),
        password: text("password"),
        base: text("base").trim_end_matches('/').to_string(),
    }
}

/// Разобранный `mqtt.host`.
#[derive(Default)]
struct Address {
    host: String,
    tls: bool,
    port: Option<u16>,
}

/// `mqtt.host` → адрес брокера: голое имя, `mqtt://имя[:порт]` или
/// `mqtts://имя[:порт]`.
///
/// Схема нужна ради ноутбука вне дома: брокер выставлен наружу только через
/// TLS, а у голого имени схемы нет. Правило одно на три программы связки —
/// пикер, windows11-manager и windows-mqtt, — и расходиться им нельзя: один
/// конфиг брокера у человека переписывается из одной в другую.
///
/// `None` — форма, которую мы не понимаем: чужая схема, логин в адресе, путь,
/// негодный порт. Брокер тогда выключен, а не подключён «как получилось» —
/// `ws://` открытым текстом или молча отброшенный логин выглядели бы для
/// человека как «брокер не отвечает».
fn parse_address(raw: &str) -> Option<Address> {
    let raw = raw.trim();
    if raw.is_empty() {
        return None;
    }
    let (tls, rest) = match raw.find("://") {
        None => (false, raw),
        Some(i) => match raw[..i].to_ascii_lowercase().as_str() {
            "mqtt" => (false, &raw[i + 3..]),
            "mqtts" => (true, &raw[i + 3..]),
            _ => return None,
        },
    };
    let rest = rest.strip_suffix('/').unwrap_or(rest);
    let (host, port) = match rest.rsplit_once(':') {
        Some((host, port)) => (host, Some(port.parse::<u16>().ok().filter(|p| *p != 0)?)),
        None => (rest, None),
    };
    let bad = |c: char| c.is_whitespace() || "/@?#:[]".contains(c);
    if host.is_empty() || host.contains(bad) {
        return None;
    }
    Some(Address { host: host.to_string(), tls, port })
}

/// Транспорт соединения: открытый TCP или TLS.
///
/// Для TLS без `ca` — набор корней Mozilla, вшитый в бинарь (`webpki-roots`),
/// а не системное хранилище, которое берёт `TlsConfiguration::default()`.
/// Причин две: Windows докладывает корни в хранилище лениво, по первому
/// обращению своего же CryptoAPI, и ISRG Root X1 (Let's Encrypt) там может не
/// оказаться вовсе — ровно так падает `mosquitto_pub --tls-use-os-certs` на
/// ноутбуке; а сбой чтения хранилища там кончается `expect`, то есть паникой.
///
/// С `ca` доверяем только ему, и нечитаемый файл — отказ: откат на общий набор
/// молча отменил бы то, ради чего файл назван.
pub(crate) fn transport(broker: &Broker) -> Result<rumqttc::Transport, String> {
    use rumqttc::tokio_rustls::rustls::{ClientConfig, RootCertStore};
    use rumqttc::{TlsConfiguration, Transport};

    if !broker.tls {
        return Ok(Transport::Tcp);
    }
    if !broker.ca.is_empty() {
        let ca = std::fs::read(&broker.ca)
            .map_err(|e| format!("mqtt.ca {}: {e}", broker.ca))?;
        return Ok(Transport::Tls(TlsConfiguration::Simple { ca, alpn: None, client_auth: None }));
    }
    let mut roots = RootCertStore::empty();
    roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    let config = ClientConfig::builder()
        .with_root_certificates(roots)
        .with_no_client_auth();
    Ok(Transport::Tls(TlsConfiguration::Rustls(std::sync::Arc::new(config))))
}

/// «Чем открывают» → семейное имя терминала.
///
/// **В просьбы к менеджеру имя больше не уезжает** (решение владельца
/// 15.11.2026): на Windows терминал для claude-wt выбирает windows11-manager по
/// `claudeWt.terminal` своего конфига, и одна правка там должна переключать все
/// окна. Уезжавшее имя перебивало её всякий раз, когда пресет пикера стоял
/// другой. Сторожит это `the_pickers_terminal_does_not_reach_the_manager`.
///
/// Таблица и `terminal_name` оставлены вместе со сторожем
/// `test/terminal-name.test.js`: словарь общий с реестром менеджера
/// (`claudeWt.terminals`), и дизайн перехода оставляет дорогу для терминала,
/// явно выбранного человеком для одного открытия. Вызывающих вне тестов у
/// функции сейчас нет — отсюда атрибут у неё. Источник правды —
/// `PRESETS` в `frontend-src/terminal-presets.js`, здесь копия.
///
/// **Ключ — имя файла без каталога, а не путь целиком и не путь с
/// аргументами.** У `matchPreset` в окне настроек правило строже, и разница
/// намеренная: там вопрос «показать ли в выпадашке пресет или Custom», и
/// дописанный руками флаг обязан честно дать Custom; здесь вопрос другой —
/// «какой это терминал», и на него дописанный флаг не влияет. Путь целиком не
/// годится по той же причине: у msi, portable-распаковки и scoop он разный, а
/// терминал один. Незнакомое имя — пустая строка.
///
/// `osascript` здесь стоит за iTerm2, и это единственная неточная запись:
/// AppleScript сам по себе терминала не называет. Другого признака у пресета
/// iTerm2 нет — путь у него как раз к `osascript`, — а цена ошибки сегодня
/// нулевая: просьбы об открытии сессии на маке не принимает никто.
const TERMINAL_NAMES: &[(&str, &str)] = &[
    ("wt.exe", "wt"),
    ("wezterm-gui.exe", "wezterm"),
    ("wezterm", "wezterm"),
    ("kitty", "kitty"),
    ("ghostty", "ghostty"),
    ("osascript", "iterm2"),
];

/// Семейное имя терминала из сырого конфига.
///
/// Пустая строка значит «назвать нечем»: терминал не настроен вовсе либо
/// набран руками («Custom»). Врать тут нельзя — чужое имя назвало бы не то, что
/// стоит у человека в поле.
#[cfg_attr(not(test), allow(dead_code))]
pub fn terminal_name(raw: &serde_json::Value) -> String {
    let file = raw
        .get("terminal")
        .and_then(|t| t.get("file"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    // Разделителя два: конфиг с Windows несёт `\`, а с мака и Linux — `/`.
    let base = file
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    TERMINAL_NAMES
        .iter()
        .find(|(exe, _)| *exe == base)
        .map(|(_, name)| (*name).to_string())
        .unwrap_or_default()
}

/// Тело просьбы о подъёме окна — и об отметке «непросмотрено»: у обеих один
/// и тот же снаряд, `{"id": …}`.
///
/// Общая точка сборки для обоих транспортов (`manager_http.rs` зовёт её же):
/// разойдись тело по транспортам, одна и та же просьба значила бы разное в
/// зависимости от дороги, а поймать это можно было бы только на живой машине.
pub(crate) fn focus_body(id: &str) -> String {
    serde_json::json!({ "id": id }).to_string()
}

/// Тело просьбы о подъёме. С `raiseOnly` менеджер закрытое окно не открывает
/// заново, а отвечает `{ok: false, reason}`; без него тело прежнее.
pub(crate) fn raise_body(id: &str, raise_only: bool) -> String {
    if raise_only {
        serde_json::json!({ "id": id, "raiseOnly": true }).to_string()
    } else {
        focus_body(id)
    }
}

/// Тело «To background» и «From background»: `{id, taskbar}`, одно на оба
/// транспорта; `taskbar: null` снимает отметку.
pub(crate) fn background_body(id: &str, on: bool) -> String {
    let taskbar = on.then_some("background");
    serde_json::json!({ "id": id, "taskbar": taskbar }).to_string()
}

/// Попросить трекер увести окно сессии в фон.
pub fn window_taskbar(broker: &Broker, base: &str, body: &str) -> Result<(), String> {
    publish(broker, base, WINDOW_TASKBAR_TOPIC, body)
}

/// Тело просьбы о типе проекта: `{cwd, type}`, `type: null` — снять тип.
/// Одно на оба транспорта — по той же причине, что `focus_body`.
pub(crate) fn project_type_body(cwd: &str, project_type: Option<&str>) -> String {
    serde_json::json!({ "cwd": cwd, "type": project_type }).to_string()
}

/// Попросить менеджер поставить тип проекту `cwd`.
pub fn project_type(broker: &Broker, base: &str, body: &str) -> Result<(), String> {
    publish(broker, base, PROJECT_TYPE_TOPIC, body)
}

/// Попросить о подъёме окна сессии.
pub fn focus(broker: &Broker, base: &str, id: &str, raise_only: bool) -> Result<(), String> {
    publish(broker, base, FOCUS_TOPIC, &raise_body(id, raise_only))
}

/// Вернуть сессию в непрочитанное — у трекера, а не у себя.
///
/// Отметка о просмотре живёт в двух местах, и местная здесь не помогает: у
/// сессии с открытым окном отметка трекера почти всегда свежее и на следующем
/// же опросе вернула бы кружок в «просмотрено». Отматывать надо ту, что
/// перебивает, — это делает `markSessionUnread()` на стороне демона.
///
/// Шлётся независимо от того, своя ли это машина: `windowHost` отвечает на
/// вопрос «поднимать ли окно», а отметка о просмотре приезжает в список на
/// любой машине.
pub fn unread(broker: &Broker, base: &str, id: &str) -> Result<(), String> {
    publish(broker, base, UNREAD_TOPIC, &focus_body(id))
}

/// Сказать трекеру, что сессию посмотрели, не открывая окна.
///
/// Местной отметке это не нужно — она по максимуму перекрывает трекерную сама.
/// Нужно это кнопке окна в панели задач: её держит служба windows11-manager, и
/// без просьбы она горела бы до следующего фокуса окна.
pub fn seen(broker: &Broker, base: &str, id: &str) -> Result<(), String> {
    publish(broker, base, SEEN_TOPIC, &focus_body(id))
}

/// Отдать трекеру набор сессий для мигания перед остыванием кеша. Зеркало
/// `manager_http::cache_warn` для машины без http-адреса.
pub fn cache_warn(broker: &Broker, base: &str, body: &str) -> Result<(), String> {
    publish(broker, base, CACHE_WARN_TOPIC, body)
}

/// Отдать трекеру набор погашенных сессий для сокрытия кнопок. Зеркало
/// `manager_http::taskbar_hide` для машины без http-адреса.
pub fn taskbar_hide(broker: &Broker, base: &str, body: &str) -> Result<(), String> {
    publish(broker, base, TASKBAR_HIDE_TOPIC, body)
}

/// Попросить открыть сессию на машине трекера.
///
/// Зовётся и с чужой машины (пункт меню «Open on <host>»), и со своей же —
/// там Enter вызывает ту же команду `open_session_mqtt` напрямую, когда
/// `chooseOpenTransport` отдал `manager`. Отдельного HTTP-пути к
/// windows11-manager на своей машине не было и быть не могло: webview Tauri
/// режет такой запрос как cross-origin ещё до отправки. Поддержано одно
/// действие, `terminal`: остальные (cursor, explorer, pr) осмысленны только
/// там, где стоит человек, а не там, где висит окно.
pub fn open(
    broker: &Broker,
    base: &str,
    id: &str,
    cwd: &str,
    place: Placement,
) -> Result<(), String> {
    publish(broker, base, OPEN_TOPIC, &open_payload(id, cwd, place))
}

/// Необязательный ключ: пустое значение в тело не кладётся вовсе.
///
/// Правило одно на `cwd` и `sessionIds`: приёмник читает пустую
/// строку как «не знаем», а отсутствие ключа говорит то же самое честнее — и
/// проверка `!== undefined` на той стороне на пустой строке сломалась бы молча.
fn put_if_set(body: &mut serde_json::Map<String, serde_json::Value>, key: &str, value: &str) {
    if !value.is_empty() {
        body.insert(key.to_string(), serde_json::Value::String(value.to_string()));
    }
}

/// Точка курсора в теле просьбы — «новое окно поставь на этот экран».
///
/// Точка, а не номер монитора, и это решение. У приёмника нумераций экранов
/// три сразу — своя в конфиге, hMonitor и FancyZones, — и договориться о
/// какой-то одной значило бы завести общий словарь на два репозитория, где
/// расхождение видно не было бы вовсе: окно встало бы не на тот экран, а
/// ответа у публикации нет. Точку же он переводит в монитор сам
/// (`findMonitorByPoint`), тем же кодом, каким делает это для своих раскладок.
///
/// Округляется до целого: точка приезжает в физических пикселях, и доля
/// пикселя не значит ничего ни для одного читателя.
///
/// Отсутствие ключа значит «ставь как ставил» — то же правило, что у
/// `put_if_set`: приёмник прежней версии поля не знает вовсе, и просьба обязана
/// сработать у него по-старому.
fn put_cursor(
    body: &mut serde_json::Map<String, serde_json::Value>,
    cursor: Option<(f64, f64)>,
) {
    let Some((x, y)) = cursor else { return };
    let mut point = serde_json::Map::new();
    point.insert("x".to_string(), serde_json::json!(x.round() as i64));
    point.insert("y".to_string(), serde_json::json!(y.round() as i64));
    body.insert("cursor".to_string(), serde_json::Value::Object(point));
}

/// Как ставить новое окно: куда и кто им потом распоряжается.
///
/// Два поля вместе, а не два аргумента подряд у пяти функций: вопрос у них
/// один, и приезжают они всегда из одного места — `cursor_hint` рядом с
/// признаком Ctrl. Пустая `Placement` значит «ставь как ставил»: ни одного
/// ключа в теле, и приёмник прежней версии ведёт себя как раньше.
#[derive(Clone, Copy, Default)]
pub struct Placement {
    pub cursor: Option<(f64, f64)>,
    pub no_autoplace: bool,
}

/// Точка курсора и просьба не расставлять окно — в тело просьбы.
///
/// `noAutoplace` кладётся только истинным: ложь и отсутствие ключа значат для
/// приёмника одно и то же — «расставляй как обычно», — а лишний ключ в теле
/// обещал бы, что о нём спрашивали.
///
/// Без курсора флага не бывает вовсе, и следит за этим вызывающий
/// (`open_session_mqtt` и соседи): пометку приёмник ставит на той же дороге,
/// какой ставит окно по курсору, и просьба «не двигай» без «поставь сюда»
/// молча не сделала бы ничего.
fn put_placement(body: &mut serde_json::Map<String, serde_json::Value>, place: Placement) {
    put_cursor(body, place.cursor);
    if place.no_autoplace {
        body.insert("noAutoplace".to_string(), serde_json::Value::Bool(true));
    }
}

/// Тело просьбы об открытии.
///
/// `cwd` — каталог проекта, и он тут не украшение: id менеджер ищет среди
/// своих слотов, а список пикера приезжает от ccfzf с ssh-хоста и знает
/// сессии, которых на Windows не открывали ни разу. По каталогу менеджер
/// поднимает терминал с профилем из `claudeWt.projects` — то, чего собранная
/// в пикере команда `wt.exe` не умеет.
///
/// Ключа `terminal` в теле нет: терминал выбирает менеджер по
/// `claudeWt.terminal` (`resolveTerminal` у windows11-manager), а пресет пикера
/// действует только там, где окно открывает сам пикер. Так у всех трёх
/// просьб — `open`, `open_project`, `open_new`.
///
/// Пустого ключа в теле нет вовсе: приёмник читает пустую строку как «каталога
/// не знаем», а отсутствие ключа говорит то же самое честнее — то же правило,
/// что у `restore_payload`.
pub(crate) fn open_payload(id: &str, cwd: &str, place: Placement) -> String {
    let mut body = serde_json::Map::new();
    body.insert("id".to_string(), serde_json::Value::String(id.to_string()));
    body.insert(
        "action".to_string(),
        serde_json::Value::String("terminal".to_string()),
    );
    put_if_set(&mut body, "cwd", cwd);
    put_placement(&mut body, place);
    serde_json::Value::Object(body).to_string()
}

/// Попросить открыть проект по каталогу — какую сессию, решит менеджер.
///
/// Отличается от `open()` тем, чего в теле нет: `id`. Проектный хоткей знает
/// только каталог, а какая сессия в нём последняя — вопрос к живым окнам
/// Windows, и отвечает на него `openClaudeProject` у менеджера, а не список
/// пикера: у скрытого окна тот отстаёт до восьми минут (бэкофф в `poller.rs`),
/// а при выключенном фоновом опросе не обновляется вовсе.
pub fn open_project(
    broker: &Broker,
    base: &str,
    cwd: &str,
    place: Placement,
) -> Result<(), String> {
    publish(broker, base, OPEN_TOPIC, &open_project_payload(cwd, place))
}

/// Тело просьбы об открытии проекта: действие и каталог, без `id`.
///
/// Пустой `id` сюда класть не надо, хотя приёмник его и переживёт: ключ без
/// значения — это тело, которое врёт о том, что знает. Ровно по этому правилу
/// здесь же выброшен пустой `cwd` в `open_payload`.
pub(crate) fn open_project_payload(cwd: &str, place: Placement) -> String {
    let mut body = serde_json::Map::new();
    body.insert(
        "action".to_string(),
        serde_json::Value::String("terminal".to_string()),
    );
    body.insert("cwd".to_string(), serde_json::Value::String(cwd.to_string()));
    put_placement(&mut body, place);
    serde_json::Value::Object(body).to_string()
}

/// Попросить завести новую сессию в каталоге, не поднимая существующую.
///
/// Отличается от `open_project` не топиком, а действием: топик отвечает на
/// вопрос «о чём просьба» — открыть сессию, — а не «каким способом». Отдельное
/// значение `action`, а не флаг рядом с прежним `terminal`, выбрано по тому,
/// как ошибётся старый приёмник на незнакомом входе. Флаг рядом с `terminal`
/// он пропустил бы молча и поднял старое окно — сделал бы ровно обратное
/// просьбе, и никто бы не узнал. Незнакомое же `action` он отклоняет: делает
/// хотя бы ничего и жалуется (`unsupported action` в журнал). Уведомлением —
/// только начиная с версии менеджера, где сделана правка № 1 по итогам
/// финального ревью; уже выкаченная на момент этого коммита версия шлёт отказ
/// только в журнал, честнее сказать это прямо, чем утверждать за неё лишнее.
pub fn open_new(
    broker: &Broker,
    base: &str,
    cwd: &str,
    name: &str,
    model: &str,
    place: Placement,
) -> Result<(), String> {
    publish(broker, base, OPEN_TOPIC, &open_new_payload(cwd, name, model, place))
}

/// Тело просьбы о новой сессии: действие, каталог, имя и, если есть, модель.
///
/// Имя обязательно и пустым не бывает: без него приёмник взял бы basename
/// каталога — то самое имя, которое уже занято открытой сессией. Пустую строку
/// сюда класть нельзя по тому же правилу, по которому её нет в `open_payload`:
/// ключ без значения — это тело, которое врёт о том, что знает. Это же верно
/// для `model`: без неё ключа нет, и тело знак в знак прежнее. Образец модели
/// проверяет вызывающий (`project_hotkeys::shift_model`), а менеджер проверяет
/// его ещё раз — http на 9722 без авторизации.
pub(crate) fn open_new_payload(cwd: &str, name: &str, model: &str, place: Placement) -> String {
    let mut body = serde_json::Map::new();
    body.insert(
        "action".to_string(),
        serde_json::Value::String("terminal-new".to_string()),
    );
    body.insert("cwd".to_string(), serde_json::Value::String(cwd.to_string()));
    body.insert("name".to_string(), serde_json::Value::String(name.to_string()));
    put_if_set(&mut body, "model", model);
    put_placement(&mut body, place);
    serde_json::Value::Object(body).to_string()
}

/// Попросить менеджер открыть новый агент вендора в каталоге `cwd`.
///
/// Своим топиком на вендора (`/claude-<vendor>-new`), а не действием у
/// `claude-session-open`: тело и поведение просьб Claude не меняются (граница
/// проекта «codex в связке claude-wt»), а менеджер запускает здесь
/// `ccfzf --<vendor>-new <cwd> --kiosk`, а не `--session`. Вендор без строки в
/// `manager_http::ROUTES` — отказ до публикации.
pub fn vendor_new(broker: &Broker, base: &str, vendor: &str, cwd: &str, place: Placement) -> Result<(), String> {
    let topic = crate::manager_http::vendor_new_topic(vendor)
        .ok_or_else(|| format!("unknown vendor: {vendor}"))?;
    publish(broker, base, topic, &vendor_new_payload(cwd, place))
}

/// Тело просьбы о новом агенте: `{cwd, cursor?, noAutoplace?}`.
///
/// Без `action` и без `name`: топик свой, а имя (`<dir>-codex`) и права
/// выбирает ccfzf (`--<vendor>-new`). Поля размещения — те же ключи верхнего
/// уровня, что у остальных просьб (`put_placement`), форма согласована с coord
/// 02.12. Одно тело на все вендоры и на оба транспорта — `manager_http.rs`
/// зовёт эту же функцию, и то же тело у путей `/claude-wt/<vendor>-new`.
pub(crate) fn vendor_new_payload(cwd: &str, place: Placement) -> String {
    let mut body = serde_json::Map::new();
    body.insert("cwd".to_string(), serde_json::Value::String(cwd.to_string()));
    put_placement(&mut body, place);
    serde_json::Value::Object(body).to_string()
}

/// Попросить новую сессию с первым промптом (`/p <проект> <промпт>`).
///
/// Своё действие `terminal-prompt`, а не поле `prompt` у `terminal-new`, по
/// той же причине, по какой `terminal-new` не стал флагом у `terminal` (см.
/// `open_new`): менеджер прежней версии незнакомое поле выкинул бы молча и
/// открыл сессию без промпта, а незнакомое действие отвергает вслух.
pub fn open_prompt(
    broker: &Broker,
    base: &str,
    cwd: &str,
    name: &str,
    prompt: &str,
    model: &str,
    place: Placement,
    background: bool,
) -> Result<(), String> {
    publish(broker, base, OPEN_TOPIC, &open_prompt_payload(cwd, name, prompt, model, place, background))
}

/// Тело просьбы с промптом: то же, что у `open_new`, плюс сам промпт,
/// `model` — только названная и `background` — только когда сессию просят
/// открыть скрытой.
///
/// Промпт едет как есть, строкой JSON: кодирует его в base64 менеджер,
/// перед тем как подставить в командную строку терминала.
pub(crate) fn open_prompt_payload(cwd: &str, name: &str, prompt: &str, model: &str, place: Placement, background: bool) -> String {
    let mut body = serde_json::Map::new();
    body.insert(
        "action".to_string(),
        serde_json::Value::String("terminal-prompt".to_string()),
    );
    body.insert("cwd".to_string(), serde_json::Value::String(cwd.to_string()));
    body.insert("name".to_string(), serde_json::Value::String(name.to_string()));
    body.insert("prompt".to_string(), serde_json::Value::String(prompt.to_string()));
    put_if_set(&mut body, "model", model);
    if background {
        body.insert("background".to_string(), serde_json::Value::Bool(true));
    }
    put_placement(&mut body, place);
    serde_json::Value::Object(body).to_string()
}

/// Тело просьбы о восстановлении.
///
/// Без `sessionIds` приёмник поднимает снимок целиком. Пустой массив он
/// прочитал бы как «поднять ноль сессий», поэтому при пустом списке ключа в
/// теле нет вовсе: разница между «все» и «никого» стоит целой раскладки.
pub(crate) fn restore_payload(id: &str, session_ids: &[String]) -> String {
    if session_ids.is_empty() {
        return serde_json::json!({ "id": id }).to_string();
    }
    serde_json::json!({ "id": id, "sessionIds": session_ids }).to_string()
}

/// Попросить поднять раскладку снимка — целиком или одну её сессию.
///
/// Ответа у просьбы нет, как и у фокуса: подписка на той стороне отчитывается
/// в свой лог. Заводить здесь приёмник ради отчёта значило бы держать
/// соединение и ждать — ровно то, чего вся эта дорога избегает. Не сработало
/// — видно на экране, окна там же.
pub fn restore(broker: &Broker, base: &str, id: &str, session_ids: &[String]) -> Result<(), String> {
    publish(broker, base, RESTORE_TOPIC, &restore_payload(id, session_ids))
}

/// Тело просьбы о раскладке.
///
/// `ids` — сессии в том порядке, в каком они стоят **в списке пикера**. Это и
/// есть смысл поля: порядок знает только тот, кто список показывает, и на
/// стороне трекера его не восстановить.
///
/// Пустой список ключа не получает вовсе: у приёмника «нет ключа» значит «все
/// ведомые окна, порядком той машины», а `"ids": []` он прочитал бы как
/// «разложить ноль окон». Та же разница между «все» и «никого», что у
/// `restore_payload`, и стоит она целой раскладки.
///
/// Незнакомая раскладка — отказ, а не публикация: приёмник её отбрасывает
/// молча, и ошибка выглядела бы сработавшей просьбой. Страница шлёт только
/// свои две константы, но команда Tauri — второй вход в ту же дорогу.
pub(crate) fn place_payload(mode: &str, ids: &[String]) -> Result<String, String> {
    if !LAYOUT_MODES.contains(&mode) {
        return Err(format!("unknown layout mode: {mode}"));
    }
    if ids.is_empty() {
        return Ok(serde_json::json!({ "mode": mode }).to_string());
    }
    Ok(serde_json::json!({ "mode": mode, "ids": ids }).to_string())
}

/// Попросить разложить окна на машине трекера.
///
/// Ответа у просьбы нет, как и у подъёма окна: трекер отчитывается своему
/// человеку строкой в трее. Отказ виден на экране — окна там же.
pub fn place(broker: &Broker, base: &str, mode: &str, ids: &[String]) -> Result<(), String> {
    place_body(broker, base, &place_payload(mode, ids)?)
}

/// Тело просьбы о раскладке группы head: `{"mode": "group", "groups":
/// [[head, дети...], ...], "selected": id|null}` — контракт с
/// windows11-manager. Отдельно от `place_payload`: у плитки список один, а
/// здесь список групп, и `group` в `LAYOUT_MODES` не входит — плитку им не
/// попросить.
///
/// Пустой список групп, группа без детей и пустой id — отказ: менеджер такое
/// не разложит, а ответа у публикации нет.
pub(crate) fn group_payload(groups: &[Vec<String>], selected: Option<&str>) -> Result<String, String> {
    if groups.is_empty() {
        return Err("no head groups to lay out".to_string());
    }
    for g in groups {
        if g.len() < 2 {
            return Err(format!("a head group without children: {g:?}"));
        }
        if g.iter().any(|id| id.trim().is_empty()) {
            return Err(format!("an empty session id in a head group: {g:?}"));
        }
    }
    Ok(serde_json::json!({ "mode": "group", "groups": groups, "selected": selected }).to_string())
}

/// Готовое тело просьбы о раскладке — в тот же топик, что у плитки.
pub fn place_body(broker: &Broker, base: &str, body: &str) -> Result<(), String> {
    publish(broker, base, PLACE_TOPIC, body)
}

/// Полный топик: разрешённая база плюс заданный приёмником хвост.
fn topic_of(base: &str, tail: &str) -> String {
    format!("{base}{tail}")
}

/// Куда публиковать: адрес, названный трекером, либо своя база из конфига.
///
/// Названный адрес приезжает из ответа агрегатора, то есть из файла, который
/// написали на чужой машине. Кавычить такую строку было бы половиной защиты —
/// её и не кавычат: подходит белый список, как у `remoteDir` в трекере.
/// Отдельно про `#` и `+`: это подстановочные знаки MQTT, и публикация по
/// такому топику ушла бы мимо всех, кто её ждёт. Пустой сегмент и ведущая
/// косая — то же самое, только тише.
///
/// Отказ откатывает на базу из конфига, а не роняет просьбу: подъём окна
/// важнее строгости, и старый трекер адреса не называет вовсе.
pub fn resolve_base(broker: &Broker, asked: &str) -> String {
    let fallback = format!("{}/windows", broker.base);
    let s = asked.trim();
    if s.is_empty() {
        return fallback;
    }
    let ok = !s.starts_with('/')
        && !s.ends_with('/')
        && !s.contains("//")
        && s.split('/').all(|seg| {
            !seg.is_empty()
                && seg
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
        });
    if ok {
        s.to_string()
    } else {
        // Непустая строка, не прошедшая белый список, — это чужая (или
        // повреждённая) запись трекера, а не законный «спроси свой конфиг»
        // (тот кодируется пустой строкой и сюда не попадает). Просьба всё
        // равно уйдёт — на другую машину, — и без единого слова это неотличимо
        // от намеренного адреса. Молчащий откат такого рода уже стоил здесь
        // полдня расследования: `Ctrl+F11` в `project_hotkeys.rs`.
        ccfzf_log!("resolve_base: '{s}' is not in the whitelist, falling back to {fallback}");
        fallback
    }
}

/// Адреса, по которым отматывается отметка «просмотрено».
///
/// Окон у сессии бывает несколько, отметка складывается по максимуму всех, и
/// отмотать надо у каждого трекера: отмотай у одного — второй вернёт
/// «просмотрено» на следующем же опросе.
///
/// Каждая база просеивается тем же белым списком, что и одиночная: строка
/// приезжает из файла, написанного на чужой машине. Совпавшие после
/// просеивания складываются — две публикации в один топик это два одинаковых
/// сообщения, а не две отметки. Пустой список даёт базу своего конфига: так
/// пикер вёл себя до появления нескольких трекеров.
pub fn unread_bases(broker: &Broker, asked: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for base in asked.iter().map(|a| resolve_base(broker, a.trim())) {
        if !out.contains(&base) {
            out.push(base);
        }
    }
    if out.is_empty() {
        out.push(resolve_base(broker, ""));
    }
    out
}

/// Опубликовать готовое тело в топик установки и дождаться подтверждения.
///
/// Ждём именно `PubAck`, а не просто отправки: без него «опубликовано» значит
/// лишь «сложено в очередь клиента», и брокер, до которого не дотянулись, был
/// бы неотличим от сработавшего.
fn publish(broker: &Broker, base: &str, tail: &str, payload: &str) -> Result<(), String> {
    let mut options = MqttOptions::new(
        // Идентификатор с pid: два пикера этой установки (на маке и на Windows)
        // с одинаковым id выбивали бы друг друга из брокера.
        format!("ccfzf-picker-{}", std::process::id()),
        &broker.host,
        broker.port,
    );
    options.set_keep_alive(Duration::from_secs(5));
    options.set_transport(transport(broker)?);
    if !broker.user.is_empty() {
        options.set_credentials(&broker.user, &broker.password);
    }

    let topic = topic_of(base, tail);

    let (client, mut connection) = Client::new(options, 10);
    client
        .publish(&topic, QoS::AtLeastOnce, false, payload)
        .map_err(|e| format!("mqtt publish to {topic} failed: {e}"))?;

    let deadline = Instant::now() + TIMEOUT;
    let result = loop {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            break Err(format!("mqtt broker {} did not confirm in time", broker.host));
        }
        match connection.recv_timeout(left) {
            Ok(Ok(Event::Incoming(Packet::PubAck(_)))) => break Ok(()),
            // Отказ соединения — единственная ошибка, которую стоит показать
            // целиком: в ней и «не тот пароль», и «машина спит».
            Ok(Err(ConnectionError::Io(e))) => break Err(format!("mqtt: {e}")),
            Ok(Err(e)) => break Err(format!("mqtt: {e}")),
            Err(RecvTimeoutError::Timeout) => {
                break Err(format!("mqtt broker {} did not answer", broker.host))
            }
            Err(RecvTimeoutError::Disconnected) => break Err("mqtt connection closed".to_string()),
            // Всё прочее — служебные пакеты по дороге к подтверждению.
            Ok(Ok(_)) => continue,
        }
    };

    // Разрыв в любом случае: клиент держит поток рантайма, а нам он больше не
    // нужен — следующее нажатие поднимет соединение заново.
    let _ = client.disconnect();
    result
}

#[cfg(test)]
mod tests {
    use super::{
        background_body,
        broker_from_config, group_payload, open_new_payload, open_payload, open_project_payload,
        open_prompt_payload, place_payload, project_type_body,
        resolve_base, restore_payload, terminal_name, topic_of, unread_bases, vendor_new_payload, Placement,
        FOCUS_TOPIC,
        OPEN_TOPIC, PLACE_TOPIC, RESTORE_TOPIC, SEEN_TOPIC, UNREAD_TOPIC,
    };
    use crate::manager_http::vendor_new_topic;

    /// Тело просьбы о группе — контракт с windows11-manager дословно:
    /// `selected` есть всегда, `null` пишется явно — пикер скрыт, и активное
    /// окно менеджер находит сам.
    #[test]
    fn a_group_request_is_the_contract_with_the_manager() {
        let g = vec![vec!["h".to_string(), "c1".to_string(), "c2".to_string()]];
        let v: serde_json::Value = serde_json::from_str(&group_payload(&g, None).unwrap()).unwrap();
        assert_eq!(
            v,
            serde_json::json!({ "mode": "group", "groups": [["h", "c1", "c2"]], "selected": null })
        );
        let v: serde_json::Value = serde_json::from_str(&group_payload(&g, Some("c1")).unwrap()).unwrap();
        assert_eq!(v["selected"], "c1");
    }

    /// Пустую группу не слать: менеджер её не разложит, а ответа у
    /// публикации нет — отказ обязан случиться здесь.
    #[test]
    fn a_group_request_without_groups_is_refused() {
        assert!(group_payload(&[], None).is_err());
        assert!(group_payload(&[vec!["h".to_string()]], None).is_err());
        assert!(group_payload(&[vec!["h".to_string(), " ".to_string()]], None).is_err());
        assert!(place_payload("group", &[]).is_err(), "плитка не обязана знать group");
    }

    fn broker(base: &str) -> super::Broker {
        broker_from_config(&serde_json::json!({ "mqtt": { "host": "broker", "base": base } }))
    }

    // Хвосты заданы приёмником — демоном на Windows-машине. Опечатка здесь
    // ничего не ломает на глаз: публикация проходит, PubAck приходит, а окно не
    // поднимается и отметка не отматывается, потому что никто не слушает.
    #[test]
    fn topics_are_the_ones_the_daemon_listens_to() {
        let broker = broker_from_config(&serde_json::json!({
            "mqtt": { "host": "broker", "base": "home/room/pc/" }
        }));
        assert_eq!(
            topic_of(&resolve_base(&broker, ""), FOCUS_TOPIC),
            "home/room/pc/windows/claude-focus"
        );
        assert_eq!(
            topic_of(&resolve_base(&broker, ""), UNREAD_TOPIC),
            "home/room/pc/windows/claude-session-unread"
        );
        assert_eq!(
            topic_of(&resolve_base(&broker, ""), SEEN_TOPIC),
            "home/room/pc/windows/claude-session-seen"
        );
    }

    #[test]
    fn an_asked_base_wins_over_the_configured_one() {
        // Трекеров несколько, у каждого свой топик. Своя база из конфига
        // отвечает только за ту машину, где пикер настраивали руками.
        let b = broker("home/room/pc");
        assert_eq!(resolve_base(&b, "home/room/mac/windows"), "home/room/mac/windows");
    }

    #[test]
    fn no_asked_base_falls_back_to_the_config() {
        // Старый трекер и старый агрегатор адреса не называют. Пикер обязан
        // вести себя как прежде, а не молчать.
        let b = broker("home/room/pc");
        assert_eq!(resolve_base(&b, ""), "home/room/pc/windows");
        assert_eq!(resolve_base(&b, "   "), "home/room/pc/windows");
    }

    #[test]
    fn wildcards_and_junk_fall_back_to_the_config() {
        // `#` и `+` — подстановочные знаки MQTT: публикация по такому топику
        // ушла бы мимо всех, кто её ждёт. Строка приезжает из файла на чужой
        // машине, и доверять ей нечего.
        let b = broker("home/room/pc");
        assert_eq!(resolve_base(&b, "home/#"), "home/room/pc/windows");
        assert_eq!(resolve_base(&b, "home/+/windows"), "home/room/pc/windows");
        assert_eq!(resolve_base(&b, "/room/pc"), "home/room/pc/windows");
        assert_eq!(resolve_base(&b, "home//room"), "home/room/pc/windows");
        assert_eq!(resolve_base(&b, "home/room/$(whoami)"), "home/room/pc/windows");
    }

    #[test]
    fn the_topic_is_built_from_the_resolved_base() {
        let b = broker("home/room/pc");
        assert_eq!(
            topic_of(&resolve_base(&b, "home/room/mac/windows"), FOCUS_TOPIC),
            "home/room/mac/windows/claude-focus"
        );
    }

    #[test]
    fn missing_block_disables_the_broker() {
        let broker = broker_from_config(&serde_json::json!({}));
        assert!(!broker.is_configured());
        assert_eq!(broker.port, 1883);
    }

    #[test]
    fn switched_off_broker_is_not_configured_and_keeps_its_settings() {
        let b = super::broker_from_config(&serde_json::json!(
            {"mqtt": {"enabled": false, "host": "b", "base": "x"}}
        ));
        assert!(!b.is_configured());
        assert_eq!(b.host, "b");
        assert!(b.refusal().starts_with("mqtt is off"), "{}", b.refusal());
    }

    #[test]
    fn broker_is_on_unless_switched_off_by_a_bool() {
        for block in [
            serde_json::json!({"host": "b", "base": "x"}),
            serde_json::json!({"enabled": true, "host": "b", "base": "x"}),
            serde_json::json!({"enabled": "false", "host": "b", "base": "x"}),
            serde_json::json!({"enabled": null, "host": "b", "base": "x"}),
        ] {
            let b = super::broker_from_config(&serde_json::json!({ "mqtt": block }));
            assert!(b.is_configured(), "{block} не должен выключать брокер");
        }
    }

    fn broker_at(host: serde_json::Value, port: Option<u64>) -> super::Broker {
        let mut block = serde_json::json!({ "host": host, "base": "home/room/pc" });
        if let Some(p) = port {
            block["port"] = serde_json::json!(p);
        }
        broker_from_config(&serde_json::json!({ "mqtt": block }))
    }

    // Голое имя — то, что стоит в каждом живом конфиге до этой правки: машина
    // в домашней сети обязана ходить к брокеру как прежде, открытым текстом.
    #[test]
    fn bare_host_stays_plain_mqtt() {
        let b = broker_at(serde_json::json!("broker.example"), Some(1884));
        assert_eq!((b.host.as_str(), b.port, b.tls), ("broker.example", 1884, false));
        assert!(b.is_configured());
    }

    #[test]
    fn mqtts_address_turns_tls_on_with_its_own_default_port() {
        let b = broker_at(serde_json::json!("mqtts://broker.example"), None);
        assert_eq!((b.host.as_str(), b.port, b.tls), ("broker.example", 8883, true));
        let b = broker_at(serde_json::json!("mqtt://broker.example"), None);
        assert_eq!((b.host.as_str(), b.port, b.tls), ("broker.example", 1883, false));
    }

    // Старшинство порта: адрес > поле `port` > умолчание схемы. Порт в адресе
    // набран рядом со схемой и говорит о ней; поле `port` — пережиток голого
    // имени и стоит в старых конфигах 1883, который TLS-порту не годится.
    #[test]
    fn port_in_the_address_beats_the_port_field() {
        let b = broker_at(serde_json::json!("mqtts://broker.example:9883"), Some(1883));
        assert_eq!((b.port, b.tls), (9883, true));
        let b = broker_at(serde_json::json!("mqtts://broker.example"), Some(18883));
        assert_eq!(b.port, 18883);
    }

    #[test]
    fn scheme_case_and_trailing_slash_do_not_matter() {
        let b = broker_at(serde_json::json!(" MQTTS://broker.example:8883/ "), None);
        assert_eq!((b.host.as_str(), b.port, b.tls), ("broker.example", 8883, true));
    }

    // Непонятый адрес выключает брокер, а не уводит соединение куда-то ещё:
    // `ws://` открытым текстом на чужой порт или логин из адреса, молча
    // отброшенный, выглядели бы для человека как «брокер не отвечает».
    #[test]
    fn unknown_address_forms_disable_the_broker() {
        for bad in [
            "ws://broker.example",
            "mqtts://user:secret@broker.example",
            "mqtts://broker.example/path",
            "mqtts://broker.example?x=1",
            "mqtts://broker.example:99999",
            "mqtts://broker.example:0",
            "mqtts://broker.example:port",
            "mqtts://",
            "broker example",
        ] {
            let b = broker_at(serde_json::json!(bad), None);
            assert!(!b.is_configured(), "{bad} не должен включать брокер");
        }
    }

    #[test]
    fn ca_path_is_read_only_as_text() {
        let b = broker_from_config(&serde_json::json!({
            "mqtt": { "host": "mqtts://broker.example", "base": "home", "ca": " /etc/ca.pem " }
        }));
        assert_eq!(b.ca, "/etc/ca.pem");
    }

    // Без `ca` — набор корней Mozilla, вшитый в бинарь, а не системное
    // хранилище: Windows докладывает корни в него лениво, и ISRG Root X1 там
    // может не оказаться вовсе (на этом и падает `mosquitto_pub
    // --tls-use-os-certs` на ноутбуке).
    #[test]
    fn tls_without_ca_trusts_the_bundled_roots() {
        let b = broker_at(serde_json::json!("mqtts://broker.example"), None);
        match super::transport(&b).unwrap() {
            rumqttc::Transport::Tls(rumqttc::TlsConfiguration::Rustls(_)) => {}
            _ => panic!("ждали TLS со своим набором корней"),
        }
        assert!(matches!(
            super::transport(&broker_at(serde_json::json!("broker.example"), None)).unwrap(),
            rumqttc::Transport::Tcp
        ));
    }

    // С `ca` доверяем только ему, а нечитаемый файл — отказ: откат на общий
    // набор молча отменил бы то, ради чего файл назван.
    #[test]
    fn tls_with_ca_trusts_only_that_file() {
        let dir = std::env::temp_dir().join(format!("ccfzf-mqtt-ca-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let ca = dir.join("ca.pem");
        std::fs::write(&ca, "-----BEGIN CERTIFICATE-----\n-----END CERTIFICATE-----\n").unwrap();
        let mut b = broker_at(serde_json::json!("mqtts://broker.example"), None);
        b.ca = ca.to_string_lossy().into_owned();
        match super::transport(&b).unwrap() {
            rumqttc::Transport::Tls(rumqttc::TlsConfiguration::Simple { ca: pem, .. }) => {
                assert!(pem.starts_with(b"-----BEGIN CERTIFICATE-----"));
            }
            _ => panic!("ждали TLS с корнем из файла"),
        }
        b.ca = dir.join("missing.pem").to_string_lossy().into_owned();
        let err = super::transport(&b).err().expect("нечитаемый ca — отказ");
        assert!(err.contains("missing.pem"), "{err}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn host_without_base_is_not_enough() {
        // Публиковать было бы некуда: хвост топика наш, а префикс — чужой.
        let broker = broker_from_config(&serde_json::json!({ "mqtt": { "host": "broker" } }));
        assert!(!broker.is_configured());
    }

    #[test]
    fn trailing_slash_in_base_does_not_double() {
        let broker = broker_from_config(&serde_json::json!({
            "mqtt": { "host": "broker", "base": "home/room/pc/" }
        }));
        assert!(broker.is_configured());
        assert_eq!(broker.base, "home/room/pc");
    }

    #[test]
    fn junk_values_fall_back_to_defaults() {
        let broker = broker_from_config(&serde_json::json!({
            "mqtt": { "host": 42, "port": "хост", "base": "home" }
        }));
        assert_eq!(broker.host, "");
        assert_eq!(broker.port, 1883);
        assert!(!broker.is_configured());
    }

    // Хвост задан приёмником — подпиской в windows11-manager (Task 4). Опечатка
    // здесь ничего не ломает на глаз: публикация проходит, PubAck приходит, а
    // сессия не открывается, потому что никто не слушает.
    #[test]
    fn open_topic_is_under_windows() {
        let broker = broker_from_config(&serde_json::json!({
            "mqtt": { "host": "broker", "base": "home/room/pc/" }
        }));
        assert_eq!(
            topic_of(&resolve_base(&broker, ""), OPEN_TOPIC),
            "home/room/pc/windows/claude-session-open"
        );
    }

    // Имена ключей заданы приёмником: claude-commands.js менеджера читает
    // `id`, `action` и `cwd`. Опечатка в любом из них не видна на глаз —
    // публикация проходит, PubAck приходит, а терминал не открывается.
    #[test]
    fn open_body_carries_the_project_dir() {
        assert_eq!(
            open_payload("s1", "/p/site", NOWHERE),
            r#"{"action":"terminal","cwd":"/p/site","id":"s1"}"#
        );
    }

    // Терминал на Windows выбирает менеджер, по `claudeWt.terminal` своего
    // конфига, и имени от пикера в теле нет ни при каком `terminal.file`.
    // Раньше имя уезжало и перебивало менеджер: тогда одна правка
    // `claudeWt.terminal` не переключала окна, пока в пикере стоял другой
    // пресет. Конфиги здесь те, при которых имя бы и уехало, — `wt.exe` и
    // `wezterm-gui.exe`: `terminal_name` их узнаёт, а в тело они не попадают.
    #[test]
    fn no_open_request_names_the_pickers_terminal() {
        for file in ["wt.exe", "wezterm-gui.exe"] {
            let raw = serde_json::json!({ "terminal": { "file": file } });
            assert_ne!(terminal_name(&raw), "", "{file}: конфиг обязан называть терминал, иначе тест пуст");
            for body in [
                open_payload("s1", "/p/site", NOWHERE),
                open_project_payload("/p/site", NOWHERE),
                open_new_payload("/p/site", "site-2", "", NOWHERE),
            ] {
                let v: serde_json::Value = serde_json::from_str(&body).unwrap();
                assert!(v.get("terminal").is_none(), "{file}: имя терминала уехало менеджеру: {body}");
            }
        }
    }

    // Сборщики тела общие для MQTT и http, но имя могло бы вернуться и мимо
    // них — тем, что кто-то снова посчитает его у вызывающего. Поведением это
    // не поймать: просьба пройдёт, окно откроется, только не тем терминалом,
    // что в `claudeWt.terminal`. Поэтому сторож текстовый: вне тестов
    // `terminal_name(` не зовут ни команды Enter и `^N` (`main.rs`), ни
    // проектный хоткей, ни http-транспорт.
    #[test]
    fn the_pickers_terminal_does_not_reach_the_manager() {
        for (name, src) in [
            ("main.rs", include_str!("main.rs")),
            ("project_hotkeys.rs", include_str!("project_hotkeys.rs")),
            ("manager_http.rs", include_str!("manager_http.rs")),
        ] {
            let (code, _) = src
                .split_once("#[cfg(test)]\nmod tests")
                .unwrap_or_else(|| panic!("{name}: модуль тестов не найден — сторож смотрит не туда"));
            let calls: Vec<&str> = code
                .lines()
                .filter(|l| !l.trim_start().starts_with("//"))
                .filter(|l| l.contains("terminal_name("))
                .collect();
            assert!(calls.is_empty(), "{name} снова считает имя терминала для менеджера: {calls:?}");
        }
    }

    #[test]
    fn background_body_is_the_cli_window_taskbar_request() {
        assert_eq!(background_body("aaa", true), r#"{"id":"aaa","taskbar":"background"}"#);
        assert_eq!(background_body("aaa", false), r#"{"id":"aaa","taskbar":null}"#);
    }

    // Контракт менеджера (`claude-project-type`): `type: null` — снять тип,
    // а не строка `"none"` — её менеджер отвергает как зарезервированную.
    #[test]
    fn project_type_body_sends_null_to_clear() {
        assert_eq!(project_type_body("/p/a", Some("work")), r#"{"cwd":"/p/a","type":"work"}"#);
        assert_eq!(project_type_body("/p/a", None), r#"{"cwd":"/p/a","type":null}"#);
    }

    // Тела трёх просьб целиком: ключа `terminal` нет ни в одном, и менеджер
    // берёт `claudeWt.terminal`.
    #[test]
    fn open_bodies_leave_the_terminal_to_the_manager() {
        assert_eq!(
            open_payload("s1", "", NOWHERE),
            r#"{"action":"terminal","id":"s1"}"#
        );
        assert_eq!(
            open_project_payload("/p/site", NOWHERE),
            r#"{"action":"terminal","cwd":"/p/site"}"#
        );
        assert_eq!(
            open_new_payload("/p/site", "site-2", "", NOWHERE),
            r#"{"action":"terminal-new","cwd":"/p/site","name":"site-2"}"#
        );
    }

    /// Промпт едет строкой JSON как есть: кавычки, `;`, `$`, перевод строки и
    /// кириллица экранирует serde, а до командной строки его довозит base64-ом
    /// уже менеджер. Действие своё — `terminal-prompt`.
    #[test]
    fn prompt_body_carries_the_prompt_as_plain_json() {
        let prompt = "fix \"it\"; don't $HOME\nёж";
        let body = open_prompt_payload("/p/site", "site-2", prompt, "", NOWHERE, false);
        let parsed: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(parsed["action"], "terminal-prompt");
        assert_eq!(parsed["cwd"], "/p/site");
        assert_eq!(parsed["name"], "site-2");
        assert_eq!(parsed["prompt"], prompt);
        assert!(open_prompt_payload("/p/site", "s", "x", "", pinned(1.0, 2.0), false).contains("noAutoplace"));
    }

    /// Скрытый запуск: ключ только когда просят — без него сессия обычная.
    #[test]
    fn prompt_body_marks_background_only_when_asked() {
        assert!(!open_prompt_payload("/p", "s", "x", "", NOWHERE, false).contains("background"));
        let body = open_prompt_payload("/p", "s", "x", "", NOWHERE, true);
        let parsed: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(parsed["background"], true);
    }

    /// Модель: пустой ключа нет вовсе, названная едет рядом с `background`.
    #[test]
    fn prompt_body_carries_the_model_only_when_named() {
        assert!(!open_prompt_payload("/p", "s", "x", "", NOWHERE, true).contains("model"));
        let body = open_prompt_payload("/p", "s", "x", "opus", NOWHERE, true);
        let parsed: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(parsed["model"], "opus");
        assert_eq!(parsed["background"], true);
    }

    /// Просьба без единой оговорки про место: как ставили, так и ставьте.
    const NOWHERE: Placement = Placement {
        cursor: None,
        no_autoplace: false,
    };

    /// «Поставь на этот экран» — то, что даёт галка `openOnActiveDisplay`.
    fn at(x: f64, y: f64) -> Placement {
        Placement {
            cursor: Some((x, y)),
            no_autoplace: false,
        }
    }

    /// Ctrl на строке списка: «поставь сюда и больше не двигай».
    fn pinned(x: f64, y: f64) -> Placement {
        Placement {
            cursor: Some((x, y)),
            no_autoplace: true,
        }
    }

    // Точка курсора — просьба «поставь новое окно на этот экран». Ключ
    // необязательный: выключенная галка и приёмник прежней версии обязаны
    // вести себя как раньше, и различает эти два случая только отсутствие
    // ключа целиком.
    #[test]
    fn the_cursor_point_rides_along_when_asked() {
        assert_eq!(
            open_payload("s1", "", at(2560.0, 300.0)),
            r#"{"action":"terminal","cursor":{"x":2560,"y":300},"id":"s1"}"#
        );
        assert_eq!(
            open_project_payload("/p/site", at(-1920.0, 12.0)),
            r#"{"action":"terminal","cursor":{"x":-1920,"y":12},"cwd":"/p/site"}"#
        );
        assert_eq!(
            open_new_payload("/p/site", "site-2", "", at(0.0, 0.0)),
            r#"{"action":"terminal-new","cursor":{"x":0,"y":0},"cwd":"/p/site","name":"site-2"}"#
        );
    }

    // Доля пикселя не значит ничего ни для одного читателя, а в JSON выглядела
    // бы `2559.6` — числом, которое приёмник сравнивает с целыми границами
    // мониторов. Округление, а не усечение: экран слева от главного даёт
    // отрицательную точку, и усечение уводило бы её от края наружу.
    #[test]
    fn the_cursor_point_is_whole_pixels() {
        assert!(open_payload("s1", "", at(2559.6, -0.4))
            .contains(r#""cursor":{"x":2560,"y":0}"#));
    }

    // Все три просьбы, кончающиеся терминалом, обязаны уметь нести точку — по
    // той же причине, по какой все три несут имя терминала: забудь любую, и
    // галка работала бы через раз, а поймать это нечем — ответа у публикации
    // нет.
    #[test]
    fn every_terminal_request_can_carry_the_cursor() {
        let point = at(10.0, 20.0);
        assert!(open_payload("s1", "/p/site", point).contains(r#""cursor""#));
        assert!(open_project_payload("/p/site", point).contains(r#""cursor""#));
        assert!(open_new_payload("/p/site", "site-2", "", point).contains(r#""cursor""#));
    }

    // Выключенная галка не должна отличаться от пикера прежней версии ни одним
    // знаком: приёмник читает отсутствие ключа как «ставь как ставил».
    #[test]
    fn no_cursor_means_no_key() {
        assert!(!open_payload("s1", "/p/site", NOWHERE).contains("cursor"));
        assert!(!open_project_payload("/p/site", NOWHERE).contains("cursor"));
        assert!(!open_new_payload("/p/site", "s-2", "", NOWHERE).contains("cursor"));
    }

    // Ctrl на строке списка: окно встаёт под курсором и остаётся там. Ключ
    // едет всеми тремя просьбами, кончающимися терминалом, — забудь любую, и
    // модификатор работал бы через раз, а поймать это нечем: ответа у
    // публикации нет.
    #[test]
    fn every_terminal_request_can_ask_to_skip_autoplacement() {
        assert_eq!(
            open_payload("s1", "", pinned(2560.0, 300.0)),
            r#"{"action":"terminal","cursor":{"x":2560,"y":300},"id":"s1","noAutoplace":true}"#
        );
        assert!(open_project_payload("/p/site", pinned(10.0, 20.0)).contains(r#""noAutoplace":true"#));
        assert!(
            open_new_payload("/p/site", "site-2", "", pinned(10.0, 20.0))
                .contains(r#""noAutoplace":true"#)
        );
    }

    // Ложь и отсутствие ключа значат для приёмника одно и то же, а лишний ключ
    // обещал бы, что о нём спрашивали. Обычное открытие обязано выглядеть
    // ровно так же, как у пикера прежней версии.
    #[test]
    fn no_mark_means_no_key() {
        assert!(!open_payload("s1", "/p/site", NOWHERE).contains("noAutoplace"));
        assert!(!open_payload("s1", "/p/site", at(10.0, 20.0)).contains("noAutoplace"));
        assert!(!open_project_payload("/p/site", at(10.0, 20.0)).contains("noAutoplace"));
        assert!(!open_new_payload("/p/site", "s-2", "", at(10.0, 20.0)).contains("noAutoplace"));
    }

    // Имя считается от `terminal.file` в конфиге — по имени файла без каталога:
    // у msi, portable-распаковки и scoop путь разный, а терминал один.
    #[test]
    fn the_terminal_name_comes_from_the_configured_file() {
        let named = |file: &str| {
            terminal_name(&serde_json::json!({ "terminal": { "file": file } }))
        };
        assert_eq!(named("wezterm-gui.exe"), "wezterm");
        // Обратный слэш разбирается наравне с прямым: конфиг с Windows несёт
        // его. Диск в пути не назван намеренно — буква диска запрещена
        // `test/no-private-data.test.js`, а к разбору она ничего не добавляет.
        assert_eq!(named("Program Files\\WezTerm\\wezterm-gui.exe"), "wezterm");
        assert_eq!(named("wt.exe"), "wt");
        assert_eq!(named("/opt/homebrew/bin/kitty"), "kitty");
        assert_eq!(named("/usr/bin/kitty"), "kitty");
        assert_eq!(named("/Applications/Ghostty.app/Contents/MacOS/ghostty"), "ghostty");
        assert_eq!(named("/usr/bin/osascript"), "iterm2");
    }

    // Незнакомое и ненастроенное — пустая строка, а не выдуманное имя. Врать
    // тут нельзя: менеджер открыл бы не то, что стоит у человека в поле.
    #[test]
    fn an_unknown_terminal_has_no_name() {
        assert_eq!(terminal_name(&serde_json::json!({})), "");
        assert_eq!(
            terminal_name(&serde_json::json!({ "terminal": { "file": "/usr/bin/xterm" } })),
            ""
        );
        assert_eq!(
            terminal_name(&serde_json::json!({ "terminal": { "file": "  " } })),
            ""
        );
    }

    // Каталога может не быть: у сессии, чей транскрипт не прочитался, поле
    // пустое. Тогда ключа в теле нет вовсе — приёмник ищет сессию по id, а
    // отсутствие каталога отличает от «каталог — пустая строка».
    #[test]
    fn open_body_without_a_dir_carries_no_key() {
        assert_eq!(open_payload("s1", "", NOWHERE), r#"{"action":"terminal","id":"s1"}"#);
    }

    // Тело просьбы проектного хоткея: каталог есть, `id` нет вовсе. Пустую
    // строку приёмник сегодня прочитал бы как «id нет» и просьбу не сломал бы,
    // но тело перестало бы говорить правду — то же правило, по которому здесь
    // же выброшен пустой `cwd`. А проверка `id !== undefined` на той стороне
    // сломала бы просьбу молча и не на глаз.
    #[test]
    fn open_project_body_carries_no_id() {
        assert_eq!(
            open_project_payload("/p/site", NOWHERE),
            r#"{"action":"terminal","cwd":"/p/site"}"#
        );
    }

    // Тело просьбы «заведи ещё одну»: каталог, имя и отдельное действие.
    // Имя здесь не украшение — его считает пикер (`uniqueSessionName`), потому
    // что basename каталога уже занят открытой сессией, а два окна с одним
    // заголовком трекер привязал бы к одной сессии.
    //
    // `id` не едет и сюда, даже когда нажали на строке живой сессии: с ним
    // приёмник поднял бы ровно ту сессию, рядом с которой просили открыть
    // новую.
    // Тело «нового агента»: только каталог и поля размещения, без `action`,
    // `id` и `name` — топик свой, имя и права выбирает ccfzf.
    #[test]
    fn vendor_new_body_is_cwd_and_placement() {
        assert_eq!(vendor_new_payload("/p/site", NOWHERE), r#"{"cwd":"/p/site"}"#);
        let here = pinned(10.0, 20.0);
        assert_eq!(
            vendor_new_payload("/p/site", here),
            r#"{"cursor":{"x":10,"y":20},"cwd":"/p/site","noAutoplace":true}"#
        );
    }

    /// Топики — те, что слушает менеджер, буквально; вендор без строки в
    /// `ROUTES` топика не получает, и чужое слово топиком не становится.
    #[test]
    fn vendor_new_topics_are_the_ones_the_manager_listens() {
        assert_eq!(vendor_new_topic("codex"), Some("/claude-codex-new"));
        assert_eq!(vendor_new_topic("agy"), Some("/claude-agy-new"));
        assert_eq!(vendor_new_topic("gemini"), None);
        assert_eq!(vendor_new_topic("focus"), None);
    }

    #[test]
    fn open_new_body_names_the_session() {
        assert_eq!(
            open_new_payload("/p/site", "site-2", "", NOWHERE),
            r#"{"action":"terminal-new","cwd":"/p/site","name":"site-2"}"#
        );
    }

    // Модель — необязательное поле: без неё тело знак в знак прежнее (менеджер
    // прежней версии незнакомый ключ выбросил бы молча, но и пустой ключ ему
    // ни к чему), с ней ключ `model` стоит после имени.
    #[test]
    fn open_new_body_carries_a_model_only_when_there_is_one() {
        assert!(!open_new_payload("/p", "s-2", "", NOWHERE).contains("model"));
        assert_eq!(
            open_new_payload("/p/site", "site-2", "sonnet", NOWHERE),
            r#"{"action":"terminal-new","cwd":"/p/site","model":"sonnet","name":"site-2"}"#
        );
    }

    // Хвост задан приёмником — подпиской в windows-mqtt. Опечатка здесь ничего
    // не ломает на глаз: публикация проходит, PubAck приходит, а раскладка не
    // поднимается, потому что никто не слушает.
    #[test]
    fn restore_topic_is_the_one_the_daemon_listens_to() {
        let broker = broker_from_config(&serde_json::json!({
            "mqtt": { "host": "broker", "base": "home/room/pc/" }
        }));
        assert_eq!(
            topic_of(&resolve_base(&broker, ""), RESTORE_TOPIC),
            "home/room/pc/windows/claude-snapshot-restore"
        );
    }

    // Без sessionIds приёмник поднимает снимок целиком. Пустой массив в теле
    // он прочитал бы как «поднять ноль сессий», поэтому ключа быть не должно
    // вовсе — разница между «все» и «никого» стоит целой раскладки.
    #[test]
    fn whole_snapshot_body_carries_no_session_ids() {
        assert_eq!(restore_payload("snap-1", &[]), r#"{"id":"snap-1"}"#);
    }

    #[test]
    fn single_session_body_names_it() {
        let body = restore_payload("snap-1", &["aaa".to_string()]);
        assert_eq!(body, r#"{"id":"snap-1","sessionIds":["aaa"]}"#);
    }

    // Хвост задан приёмником — `mwm-core` разбирает его в `parse_request`.
    // Опечатка здесь тиха вдвойне: публикация проходит, PubAck приходит, а
    // окна остаются как стояли, потому что команду никто не узнал.
    #[test]
    fn place_topic_is_the_one_the_tracker_listens_to() {
        let broker = broker("home/room/mac");
        assert_eq!(
            topic_of(&resolve_base(&broker, ""), PLACE_TOPIC),
            "home/room/mac/windows/claude-place"
        );
    }

    // Порядок в `ids` — тот, в каком строки стоят в списке пикера, и это
    // единственный смысл поля: на стороне трекера его не восстановить.
    // Порядок ключей в объекте алфавитный — так их складывает serde_json, и
    // приёмнику он безразличен. Значим порядок **внутри** `ids`, его и
    // сверяем.
    #[test]
    fn place_body_carries_the_order_of_the_list() {
        let body = place_payload("tile", &["aaa".to_string(), "bbb".to_string()]).unwrap();
        assert_eq!(body, r#"{"ids":["aaa","bbb"],"mode":"tile"}"#);
    }

    // Пустой список значит «все ведомые окна, порядком той машины», и говорит
    // это отсутствие ключа: `"ids": []` приёмник прочитал бы как «разложить
    // ноль окон». То же правило, что у `restore_payload`.
    #[test]
    fn place_body_without_ids_means_all_windows() {
        assert_eq!(place_payload("cascade", &[]).unwrap(), r#"{"mode":"cascade"}"#);
    }

    // Незнакомую раскладку приёмник отбрасывает молча — расставить окна наугад
    // хуже, чем не расставить, — и потому отказ обязан случиться здесь.
    // Страница шлёт только свои две константы, но команда Tauri — второй вход,
    // и опечатка в нём иначе выглядела бы сработавшей просьбой.
    #[test]
    fn an_unknown_layout_mode_is_refused() {
        assert!(place_payload("mosaic", &[]).is_err());
        assert!(place_payload("", &[]).is_err());
    }

    #[test]
    fn unread_bases_resolves_each_and_drops_duplicates() {
        // Две базы просеиваются порознь, а совпавшие после просеивания
        // складываются в одну: две публикации в один топик — это два
        // одинаковых сообщения, а не две отметки.
        let b = broker("home/room/pc");
        let got = unread_bases(&b, &["home/room/mac/windows".into(),
                                     "home/room/mac/windows".into()]);
        assert_eq!(got, vec!["home/room/mac/windows".to_string()]);
    }

    #[test]
    fn unread_bases_drops_duplicates_created_by_the_whitelist_itself() {
        // Здесь совпадают не сырые строки (это уже проверено выше), а то, во
        // что их превращает белый список: обе не проходят его и откатываются
        // на одну и ту же базу конфига. Дедуп «до просеивания» такой повтор
        // не поймал бы вовсе — строки на входе разные, — а «после» обязан
        // схлопнуть их в одну: без этого на одну и ту же машину улетели бы
        // две одинаковые публикации.
        let b = broker("home/room/pc");
        let got = unread_bases(&b, &["home/#".into(), "home/+/windows".into()]);
        assert_eq!(got, vec![resolve_base(&b, "")]);
    }

    #[test]
    fn unread_bases_falls_back_to_the_config_base() {
        // Строка без окон баз не называет, и просьба обязана уйти по своей:
        // слот в менеджере переживает закрытие окна.
        let b = broker("home/room/pc");
        assert_eq!(unread_bases(&b, &[]), vec![resolve_base(&b, "")]);
    }

    #[test]
    fn unread_bases_sifts_out_wildcards() {
        // Строка приезжает из файла, написанного на чужой машине, а `#` и `+`
        // в MQTT — подстановочные знаки: публикация по такому топику ушла бы
        // мимо всех.
        let b = broker("home/room/pc");
        assert_eq!(unread_bases(&b, &["home/+/windows".into()]),
                   vec![resolve_base(&b, "")]);
    }
}
