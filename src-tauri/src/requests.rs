//! Тела просьб к оконному менеджеру.
//!
//! Формат тел не наш: их разбирают windows11-manager и трекер мака, и
//! придумывать рядом свои значило бы заводить приёмник, которого нет. Просьбу
//! о раскладке (`{"mode": …, "ids": [...]}`) слушают оба, протокол выписан в
//! `docs/window-layouts.md`. Отправляет тела `manager_http.rs`.

/// Раскладки, которые понимает приёмник (`parse_arrange` в `mwm-core`).
/// Незнакомую он отбрасывает молча — расставить окна наугад хуже, чем не
/// расставить, — поэтому отказ случается на нашей стороне.
const LAYOUT_MODES: [&str; 2] = ["tile", "cascade"];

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

/// Тело «To background» и «From background»: `{id, taskbar}`;
/// `taskbar: null` снимает отметку.
pub(crate) fn background_body(id: &str, on: bool) -> String {
    let taskbar = on.then_some("background");
    serde_json::json!({ "id": id, "taskbar": taskbar }).to_string()
}

/// Тело просьбы о типе проекта: `{cwd, type}`, `type: null` — снять тип.
pub(crate) fn project_type_body(cwd: &str, project_type: Option<&str>) -> String {
    serde_json::json!({ "cwd": cwd, "type": project_type }).to_string()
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
/// менеджер ответил бы «ок». Точку же он переводит в монитор сам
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
/// (`open_session` и соседи): пометку приёмник ставит на той же дороге,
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
pub(crate) fn open_payload(id: &str, cwd: &str, place: Placement, reopen: bool) -> String {
    let mut body = serde_json::Map::new();
    body.insert("id".to_string(), serde_json::Value::String(id.to_string()));
    body.insert(
        "action".to_string(),
        serde_json::Value::String("terminal".to_string()),
    );
    put_if_set(&mut body, "cwd", cwd);
    put_placement(&mut body, place);
    // Reopen сессии с мёртвым окном (`lost`): менеджер закроет его и поднимет
    // сессию заново. Только `true`.
    if reopen {
        body.insert("reopen".to_string(), serde_json::Value::Bool(true));
    }
    serde_json::Value::Object(body).to_string()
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

/// Тело просьбы о новом агенте: `{cwd, cursor?, noAutoplace?}`.
///
/// Без `action` и без `name`: путь свой, а имя (`<dir>-codex`) и права
/// выбирает ccfzf (`--<vendor>-new`). Поля размещения — те же ключи верхнего
/// уровня, что у остальных просьб (`put_placement`), форма согласована с coord
/// 02.12. Одно тело на все вендоры.
pub(crate) fn vendor_new_payload(cwd: &str, place: Placement) -> String {
    let mut body = serde_json::Map::new();
    body.insert("cwd".to_string(), serde_json::Value::String(cwd.to_string()));
    put_placement(&mut body, place);
    serde_json::Value::Object(body).to_string()
}

/// Тело просьбы с промптом: то же, что у `open_new`, плюс сам промпт,
/// `model` и `effort` — только названные и `background` — только когда сессию
/// просят открыть скрытой.
///
/// Промпт едет как есть, строкой JSON: кодирует его в base64 менеджер,
/// перед тем как подставить в командную строку терминала.
pub(crate) fn open_prompt_payload(cwd: &str, name: &str, prompt: &str, model: &str, effort: &str, place: Placement, background: bool) -> String {
    let mut body = serde_json::Map::new();
    body.insert(
        "action".to_string(),
        serde_json::Value::String("terminal-prompt".to_string()),
    );
    body.insert("cwd".to_string(), serde_json::Value::String(cwd.to_string()));
    body.insert("name".to_string(), serde_json::Value::String(name.to_string()));
    body.insert("prompt".to_string(), serde_json::Value::String(prompt.to_string()));
    put_if_set(&mut body, "model", model);
    put_if_set(&mut body, "effort", effort);
    if background {
        body.insert("background".to_string(), serde_json::Value::Bool(true));
    }
    put_placement(&mut body, place);
    serde_json::Value::Object(body).to_string()
}

/// Тело задачи новому codex или agy. Действие своё, а не поле `agent` у
/// `terminal-prompt`: его менеджер прежней версии выкинул бы и открыл Claude.
pub(crate) fn open_agent_prompt_payload(cwd: &str, name: &str, prompt: &str, agent: &str, place: Placement, background: bool) -> String {
    let mut body = serde_json::Map::new();
    body.insert("action".to_string(), "terminal-agent-prompt".into());
    body.insert("cwd".to_string(), cwd.into());
    body.insert("name".to_string(), name.into());
    body.insert("prompt".to_string(), prompt.into());
    body.insert("agent".to_string(), agent.into());
    if background {
        body.insert("background".to_string(), true.into());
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

/// Тело просьбы о раскладке.
///
/// `ids` — сессии в том порядке, в каком они стоят **в списке пикера**. Это и
/// есть смысл поля: порядок знает только тот, кто список показывает, и на
/// стороне трекера его не восстановить.
///
/// Пустой список — отказ: тело без `ids` приёмник читает как «все ведомые окна,
/// порядком той машины», то есть разложил бы всё вместо ничего.
///
/// Незнакомая раскладка — отказ до запроса: приёмник её отбрасывает
/// молча, и ошибка выглядела бы сработавшей просьбой. Страница шлёт только
/// свои две константы, но команда Tauri — второй вход в ту же дорогу.
pub(crate) fn place_payload(mode: &str, ids: &[String]) -> Result<String, String> {
    if !LAYOUT_MODES.contains(&mode) {
        return Err(format!("unknown layout mode: {mode}"));
    }
    if ids.is_empty() {
        return Err(format!("nothing to {mode}"));
    }
    Ok(serde_json::json!({ "mode": mode, "ids": ids }).to_string())
}

/// Тело просьбы о раскладке группы head: `{"mode": "group", "groups":
/// [[head, дети...], ...], "selected": id|null}` — контракт с
/// windows11-manager. Отдельно от `place_payload`: у плитки список один, а
/// здесь список групп, и `group` в `LAYOUT_MODES` не входит — плитку им не
/// попросить.
///
/// Пустой список групп, группа без детей и пустой id — отказ: менеджер такое
/// не разложит.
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

#[cfg(test)]
mod tests {
    use super::{
        background_body, group_payload, open_new_payload, open_payload, open_project_payload,
        open_agent_prompt_payload, open_prompt_payload, place_payload, project_type_body, restore_payload, terminal_name,
        vendor_new_payload, Placement,
    };
    use crate::manager_http::vendor_new_route;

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

    /// Пустую группу не слать: менеджер её не разложит — отказ обязан случиться
    /// здесь, до запроса.
    #[test]
    fn a_group_request_without_groups_is_refused() {
        assert!(group_payload(&[], None).is_err());
        assert!(group_payload(&[vec!["h".to_string()]], None).is_err());
        assert!(group_payload(&[vec!["h".to_string(), " ".to_string()]], None).is_err());
        assert!(place_payload("group", &["a".to_string()]).is_err(), "плитка не обязана знать group");
    }

    // Имена ключей заданы приёмником: claude-commands.js менеджера читает
    // `id`, `action` и `cwd`. Опечатка в любом из них не видна на глаз —
    // просьба проходит, а терминал не открывается.
    #[test]
    fn open_body_carries_the_project_dir() {
        assert_eq!(
            open_payload("s1", "/p/site", NOWHERE, false),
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
                open_payload("s1", "/p/site", NOWHERE, false),
                open_project_payload("/p/site", NOWHERE),
                open_new_payload("/p/site", "site-2", "", NOWHERE),
            ] {
                let v: serde_json::Value = serde_json::from_str(&body).unwrap();
                assert!(v.get("terminal").is_none(), "{file}: имя терминала уехало менеджеру: {body}");
            }
        }
    }

    // Имя могло бы вернуться и мимо сборщиков тела — тем, что кто-то снова посчитает его у вызывающего. Поведением это
    // не поймать: просьба пройдёт, окно откроется, только не тем терминалом,
    // что в `claudeWt.terminal`. Поэтому сторож текстовый: вне тестов
    // `terminal_name(` не зовут ни команды Enter и `^N` (`main.rs`), ни
    // проектный хоткей, ни отправитель.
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
            open_payload("s1", "", NOWHERE, false),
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
        let body = open_prompt_payload("/p/site", "site-2", prompt, "", "", NOWHERE, false);
        let parsed: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(parsed["action"], "terminal-prompt");
        assert_eq!(parsed["cwd"], "/p/site");
        assert_eq!(parsed["name"], "site-2");
        assert_eq!(parsed["prompt"], prompt);
        assert!(open_prompt_payload("/p/site", "s", "x", "", "", pinned(1.0, 2.0), false).contains("noAutoplace"));
    }

    /// Задача codex и agy — своё действие: менеджер прежней версии откажет на
    /// незнакомом действии, а поле `agent` в `terminal-prompt` он бы выкинул.
    #[test]
    fn agent_prompt_body_names_its_own_action_and_agent() {
        assert_eq!(
            open_agent_prompt_payload("/p/site", "site-2", "hi", "codex", NOWHERE, false),
            r#"{"action":"terminal-agent-prompt","agent":"codex","cwd":"/p/site","name":"site-2","prompt":"hi"}"#
        );
        for agent in ["codex", "agy"] {
            for background in [false, true] {
                let payload = open_agent_prompt_payload("/p", "s", "x", agent, pinned(1.0, 2.0), background);
                let body: serde_json::Value = serde_json::from_str(&payload).unwrap();
                assert_eq!(body["noAutoplace"], true);
                assert_eq!(body.get("background"), background.then_some(&serde_json::Value::Bool(true)));
            }
        }
    }

    /// Скрытый запуск: ключ только когда просят — без него сессия обычная.
    #[test]
    fn prompt_body_marks_background_only_when_asked() {
        assert!(!open_prompt_payload("/p", "s", "x", "", "", NOWHERE, false).contains("background"));
        let body = open_prompt_payload("/p", "s", "x", "", "", NOWHERE, true);
        let parsed: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(parsed["background"], true);
    }

    /// Модель: пустой ключа нет вовсе, названная едет рядом с `background`.
    #[test]
    fn prompt_body_carries_the_model_only_when_named() {
        assert!(!open_prompt_payload("/p", "s", "x", "", "", NOWHERE, true).contains("model"));
        let body = open_prompt_payload("/p", "s", "x", "opus", "", NOWHERE, true);
        let parsed: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(parsed["model"], "opus");
        assert_eq!(parsed["background"], true);
    }

    /// Effort живёт по правилу модели: пустой — без ключа.
    #[test]
    fn prompt_body_carries_the_effort_only_when_named() {
        assert!(!open_prompt_payload("/p", "s", "x", "opus", "", NOWHERE, false).contains("effort"));
        let body = open_prompt_payload("/p", "s", "x", "", "low", NOWHERE, false);
        assert!(body.contains(r#""effort":"low""#), "{body}");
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
            open_payload("s1", "", at(2560.0, 300.0), false),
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
        assert!(open_payload("s1", "", at(2559.6, -0.4), false)
            .contains(r#""cursor":{"x":2560,"y":0}"#));
    }

    // Все три просьбы, кончающиеся терминалом, обязаны уметь нести точку — по
    // той же причине, по какой все три несут имя терминала: забудь любую, и
    // галка работала бы через раз, а поймать это нечем — менеджер ответит
    // «ок» и без точки.
    #[test]
    fn every_terminal_request_can_carry_the_cursor() {
        let point = at(10.0, 20.0);
        assert!(open_payload("s1", "/p/site", point, false).contains(r#""cursor""#));
        assert!(open_project_payload("/p/site", point).contains(r#""cursor""#));
        assert!(open_new_payload("/p/site", "site-2", "", point).contains(r#""cursor""#));
    }

    // Выключенная галка не должна отличаться от пикера прежней версии ни одним
    // знаком: приёмник читает отсутствие ключа как «ставь как ставил».
    #[test]
    fn no_cursor_means_no_key() {
        assert!(!open_payload("s1", "/p/site", NOWHERE, false).contains("cursor"));
        assert!(!open_project_payload("/p/site", NOWHERE).contains("cursor"));
        assert!(!open_new_payload("/p/site", "s-2", "", NOWHERE).contains("cursor"));
    }

    // Ctrl на строке списка: окно встаёт под курсором и остаётся там. Ключ
    // едет всеми тремя просьбами, кончающимися терминалом, — забудь любую, и
    // модификатор работал бы через раз, а поймать это нечем: менеджер ответит
    // «ок» и без отметки.
    #[test]
    fn every_terminal_request_can_ask_to_skip_autoplacement() {
        assert_eq!(
            open_payload("s1", "", pinned(2560.0, 300.0), false),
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
        assert!(!open_payload("s1", "/p/site", NOWHERE, false).contains("noAutoplace"));
        assert!(!open_payload("s1", "/p/site", at(10.0, 20.0), false).contains("noAutoplace"));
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
        assert_eq!(open_payload("s1", "", NOWHERE, false), r#"{"action":"terminal","id":"s1"}"#);
    }

    #[test]
    fn open_body_carries_reopen_only_when_asked() {
        assert_eq!(
            open_payload("s1", "", NOWHERE, true),
            r#"{"action":"terminal","id":"s1","reopen":true}"#
        );
        assert!(!open_payload("s1", "", NOWHERE, false).contains("reopen"));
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
    // `id` и `name` — путь свой, имя и права выбирает ccfzf.
    #[test]
    fn vendor_new_body_is_cwd_and_placement() {
        assert_eq!(vendor_new_payload("/p/site", NOWHERE), r#"{"cwd":"/p/site"}"#);
        let here = pinned(10.0, 20.0);
        assert_eq!(
            vendor_new_payload("/p/site", here),
            r#"{"cursor":{"x":10,"y":20},"cwd":"/p/site","noAutoplace":true}"#
        );
    }

    /// Пути — те, что слушает менеджер, буквально; вендор без строки в
    /// `ROUTES` пути не получает, и чужое слово путём не становится.
    #[test]
    fn vendor_new_routes_are_the_ones_the_manager_listens() {
        assert_eq!(vendor_new_route("codex"), Some("/claude-wt/codex-new"));
        assert_eq!(vendor_new_route("agy"), Some("/claude-wt/agy-new"));
        assert_eq!(vendor_new_route("gemini"), None);
        assert_eq!(vendor_new_route("focus"), None);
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

    // Тело без `ids` трекер читает как «все открытые окна»: пустой список с
    // нашей стороны значит «раскладывать нечего», и просьбы быть не должно.
    #[test]
    fn an_empty_list_is_refused_not_read_as_all_windows() {
        assert_eq!(place_payload("cascade", &[]), Err("nothing to cascade".to_string()));
        assert_eq!(place_payload("tile", &[]), Err("nothing to tile".to_string()));
    }

    // Незнакомую раскладку приёмник отбрасывает молча — расставить окна наугад
    // хуже, чем не расставить, — и потому отказ обязан случиться здесь.
    // Страница шлёт только свои две константы, но команда Tauri — второй вход,
    // и опечатка в нём иначе выглядела бы сработавшей просьбой.
    #[test]
    fn an_unknown_layout_mode_is_refused() {
        assert!(place_payload("mosaic", &["a".to_string()]).is_err());
        assert!(place_payload("", &["a".to_string()]).is_err());
    }
}
