//! Порядок сессий для просьбы о раскладке — посчитанный здесь, а не страницей.
//!
//! Хоткей плитки жмут ровно тогда, когда пикер скрыт, а у скрытого окна
//! WebView2 усыпляет страницу целиком: спросить у неё `placeIds` нельзя, как
//! нельзя спросить и имя терминала (`requests::terminal_name`) — та же причина и
//! тот же размен. Пустой список слать тоже нельзя: пустой `ids` и есть
//! сегодняшнее поведение трекеров, ради ухода от которого хоткей и забирается
//! себе — каждый из них раскладывает окна своим порядком.
//!
//! Отсюда вторая копия правил, живущих на странице: `compareSessions`,
//! `recentKey` и `missingLast` из `frontend-src/session-groups.js`, отбор окна
//! своей машины из `frontend-src/session-windows.js`, подстановка полей
//! фонового форка из `frontend-src/session-agent.js`. Прецедент такой копии в
//! проекте один — `terminal_name` в `requests.rs`, — и держит его текстовый сторож
//! (`test/terminal-name.test.js`); здесь сторож такой же
//! (`test/place-order.test.js`), и по той же причине: разошедшийся порядок
//! поведением не поймать вовсе — окна просто встанут не так.
//!
//! **Три расхождения с `^K` известны и приняты**, потому что чинятся они
//! только переносом всей сборки строк в Rust:
//!
//! - здесь сортируются **сессии ответа**, а на странице — **строки**
//!   (`buildSessionList` даёт карточку на окно). Порядок от этого не
//!   меняется: карточки одной сессии совпадают по всем ключам, кроме машины
//!   окна, а `placeIds` всё равно оставляет от сессии один id. Поэтому
//!   `windowHost` третьим ключом `tieBreak` сюда не перенесён — разводить им
//!   тут нечего;
//! - имя строки на странице — `label` (`title` плюс пометка тёзки), здесь —
//!   голый `title`. Разойдутся они только под сортировкой `name` и только у
//!   сессий-тёзок;
//! - сравнение имён здесь побайтовое, а на странице `localeCompare`. Видно
//!   это опять же только под `name` и только на именах не из ASCII.
//!
//! И одно расхождение по существу: запроса с фильтрами здесь не видно вовсе.
//! `^K` после `/l foo` раскладывает найденное, а хоткей разложит все окна
//! своей машины — на скрытом пикере строки поиска нет и быть не может.

use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};

use serde_json::Value;

/// Те же режимы и то же умолчание, что у `SORT_MODES` в
/// `frontend-src/session-groups.js`. Порядок в списке значения не имеет —
/// Клик по статуслайну крутит его на странице, сюда приезжает уже выбранное имя.
pub const SORT_MODES: [&str; 5] = ["cost", "oldest", "newest", "recent", "name"];

/// Умолчание сортировки — то же `recent`, что и на странице. Незнакомое имя
/// откатывается на него, а не отбрасывает просьбу: `ui.json` правит и человек.
pub const DEFAULT_SORT: &str = "recent";

pub fn normalize_sort(mode: &str) -> &'static str {
    SORT_MODES
        .iter()
        .copied()
        .find(|m| *m == mode)
        .unwrap_or(DEFAULT_SORT)
}

/// Имя машины — в сравнимый вид: та же формула, что у `normHost` на странице и
/// у `norm_host` в `project_hotkeys.rs`. Одна сторона сравнения приезжает из
/// файла чужой машины, другую набрал человек в `config.yaml`.
fn norm_host(value: Option<&Value>) -> String {
    value
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_lowercase()
}

/// pid трекера; ноль значит «трекера не слышно».
///
/// Порядок полей тот же, что у `focusPid`: `pid` у записи окна, `windowPid` у
/// верхних полей старого ответа. Нечисловой `pid` не отменяет `windowPid` —
/// на странице проверка тоже по типу, а не по наличию ключа.
fn focus_pid(src: &Value) -> f64 {
    let pid = match src.get("pid") {
        Some(v) if v.is_number() => Some(v),
        _ => src.get("windowPid"),
    };
    pid.and_then(|v| v.as_f64())
        .filter(|n| n.is_finite() && *n > 0.0)
        .unwrap_or(0.0)
}

/// Окна строки, дополненные сведениями о машине, — порт `windowsOf`.
///
/// Обе ветви совместимости обязательны и здесь: пикер и агрегатор
/// выкатываются порознь. Старый ответ несёт одно `window`, совсем старый не
/// кладёт в него машину — её называют верхние поля ответа.
fn windows_of(row: &Value, state: &Value) -> Vec<Value> {
    if let Some(arr) = row.get("windows").and_then(|v| v.as_array()) {
        if !arr.is_empty() {
            return arr.clone();
        }
    }
    let Some(w) = row.get("window").and_then(|v| v.as_object()) else {
        return Vec::new();
    };
    if !norm_host(w.get("host")).is_empty() {
        return vec![Value::Object(w.clone())];
    }
    let mut o = w.clone();
    o.insert(
        "host".into(),
        state.get("windowHost").cloned().unwrap_or(Value::Null),
    );
    o.insert(
        "pid".into(),
        state.get("windowPid").cloned().unwrap_or(Value::Null),
    );
    o.insert("canFocus".into(), Value::Bool(true));
    vec![Value::Object(o)]
}

/// Стоит ли хоть одно окно строки на нашей машине — те же три условия, что у
/// `focusWindowOf`: машина совпала, трекер умеет поднимать, pid ненулевой.
///
/// На странице карточка одна на окно, и `placeIds` спрашивает про её
/// единственное окно; здесь строка одна на сессию, и вопрос тот же самый
/// задан всему списку её окон. Отбор от этого не меняется: `placeIds`
/// оставляет от сессии один id, каким бы из её окон он ни был добыт.
fn has_own_window(windows: &[Value], mine: &str) -> bool {
    windows.iter().any(|w| {
        w.is_object()
            && w.get("canFocus") != Some(&Value::Bool(false))
            && norm_host(w.get("host")) == mine
            && focus_pid(w) > 0.0
    })
}

/// Кто на самом деле работает в сессии — она сама или её фоновый форк.
///
/// Порт `activeAgent`. Нужен здесь целиком, а не ради одного поля: от него
/// зависят и ключ сортировки (`updated`, `costUsd` берутся у работающего), и
/// список окон — фоновое задание занимает собой терминал, и трекер привязывает
/// окно к **его** id. Без подстановки сессия с работающим форком не попала бы
/// в раскладку вовсе, хотя её окно на экране стоит.
struct Active {
    id: String,
    agent: Value,
    background: bool,
}

fn agent_updated(agent: &Value) -> f64 {
    agent.get("updated").and_then(|v| v.as_f64()).unwrap_or(0.0)
}

/// Когда сессия последний раз подавала признаки жизни — порт того же отката,
/// что делает `buildSessionList`.
///
/// Записи агента мало: её пишет хук, а хуков не бывает ни на Windows, ни у
/// сессии приложения. Без отката такая строка получала ноль, `missing_last`
/// топил её в конец под сортировкой `recent`, а отсев тусклых не трогал вовсе
/// — при том что время известно, `mtime` транскрипта агрегатор отдаёт каждой
/// сессии.
///
/// `mtime` берётся у самой строки, а не у форка, который её на время увёл:
/// файл принадлежит сессии. Так же и на странице.
fn last_activity_of(session: &Value, agent: &Value) -> f64 {
    let updated = agent_updated(agent);
    if updated != 0.0 {
        return updated;
    }
    session.get("mtime").and_then(|v| v.as_f64()).unwrap_or(0.0)
}

fn active_agent(session: &Value, by_id: &HashMap<&str, &Value>) -> Active {
    let own_id = session
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let mut best = Active {
        id: own_id.clone(),
        agent: session.get("agent").cloned().unwrap_or(Value::Null),
        background: false,
    };
    for child in by_id.values() {
        if child.get("kind").and_then(|v| v.as_str()) != Some("background") {
            continue;
        }
        if child.get("parent").and_then(|v| v.as_str()) != Some(own_id.as_str()) {
            continue;
        }
        let Some(agent) = child.get("agent").filter(|v| v.is_object()) else {
            continue;
        };
        if agent_updated(agent) <= agent_updated(&best.agent) {
            continue;
        }
        best = Active {
            id: child
                .get("id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
            agent: agent.clone(),
            background: true,
        };
    }
    best
}

/// Ключи сортировки одной строки. Считаются один раз на сессию: `sort_by`
/// зовёт сравнение много раз, а лазить за ними в `serde_json` каждый раз —
/// значит платить разбором за каждую пару.
struct Row {
    id: String,
    name: String,
    live: bool,
    cost: f64,
    started: f64,
    last_activity: f64,
    /// Имя и id head-сессии, открывшей эту (`~/.ccfzf/children`); пусто у
    /// всех, кроме детей.
    head: String,
    head_id: String,
    /// Заголовки своих окон на этой машине — второе имя строки для поиска
    /// родителя по `head`, как `windowTitle` у дерева страницы.
    window_titles: Vec<String>,
    /// Стоит ли окно строки на этой машине — отбор плитки и групп.
    own_window: bool,
    /// Свёрнуты ли все свои окна и когда сжата — для `Stale::hides`.
    minimized: bool,
    compact_at: f64,
    /// Идёт ход агента или его фоновая команда — для `over_working_descendant`.
    working: bool,
}

/// Пустой и нулевой ключ тонут в конце — порт `missingLast`. Ноль здесь и
/// значит «поля нет»: на странице проверка `!aVal` ловит и `0`, и `undefined`
/// одинаково, и разделять их тут было бы расхождением, а не строгостью.
fn missing_last(a: f64, b: f64, asc: bool) -> Ordering {
    let (a_missing, b_missing) = (a == 0.0, b == 0.0);
    match (a_missing, b_missing) {
        (true, true) => Ordering::Equal,
        (true, false) => Ordering::Greater,
        (false, true) => Ordering::Less,
        (false, false) => {
            if asc {
                a.partial_cmp(&b).unwrap_or(Ordering::Equal)
            } else {
                b.partial_cmp(&a).unwrap_or(Ordering::Equal)
            }
        }
    }
}

/// Ключ сортировки `recent` — минута последней активности, а не секунда.
///
/// Причина та же, по которой округляет страница: `updated` двигает каждый
/// вызов инструмента, а их десятки в минуту. `Math.max(1, …)` тоже не для
/// красоты — без нижней границы сессия моложе минуты давала бы ноль и тонула
/// бы к строкам без активности вовсе.
fn recent_key(t: f64) -> f64 {
    if t == 0.0 {
        0.0
    } else {
        (t / 60.0).floor().max(1.0)
    }
}

/// Живость — ключ старше выбранной сортировки, и это не отсебятина, а порт
/// порядка секций. `placeIds` идёт по **нарисованному** списку, а тот разложен
/// по секциям: живые сессии этой машины стоят в `Active sessions`, а
/// остановленная — в `History`, то есть ниже всех живых, какой бы свежей она
/// ни была. Сортируй мы плоско, такая строка встала бы среди живых, и порядок
/// разошёлся бы с тем, что человек видит глазами.
fn compare(a: &Row, b: &Row, mode: &str) -> Ordering {
    if a.live != b.live {
        return if a.live { Ordering::Less } else { Ordering::Greater };
    }
    let primary = match mode {
        "cost" => missing_last(a.cost, b.cost, false),
        "oldest" => missing_last(a.started, b.started, true),
        "newest" => missing_last(a.started, b.started, false),
        "recent" => missing_last(recent_key(a.last_activity), recent_key(b.last_activity), false),
        "name" => a.name.cmp(&b.name),
        _ => Ordering::Equal,
    };
    primary
        .then_with(|| a.name.cmp(&b.name))
        .then_with(|| a.id.cmp(&b.id))
}

fn number_at(src: &Value, key: &str) -> f64 {
    src.get(key).and_then(|v| v.as_f64()).unwrap_or(0.0)
}

/// Когда сессию сжали, для `Stale::hides`; ноль — «не сжата».
///
/// Метку `compactAt` ставит агрегатор, когда после границы сжатия нет ни
/// реплики, ни ответа агента. У работающей строки она не считается: хук мог
/// уже написать `active`, а хвост транскрипта до ответа ещё не дорос.
fn compacted_at(agent: &Value) -> f64 {
    if agent.get("state").and_then(|v| v.as_str()) == Some("active") {
        return 0.0;
    }
    number_at(agent, "compactAt")
}

/// Затемнение строк, каким его видит раскладка.
///
/// Порт `staleSettings()` со страницы: `enabled` — галка `dim stale` из
/// `ui.json`, а не ключ конфига, потому что конфиг решает только умолчание
/// галки; `session_hours` и `compact_minutes` — пороги возраста из конфига.
/// `now_s` передаётся, а не спрашивается у часов внутри: иначе тест про порог
/// зависел бы от минуты, в которую его запустили.
///
/// `snoozed` и `woken` — из `snooze.json` (через `with_snooze`): активно
/// отложенная сессия и все её потомки по дереву `headId`/`head` считаются
/// тусклыми, а у проснувшейся главной сессии (`woken`) сдвигается порог
/// свежести от `wakeAt` (детей `woken` не трогает).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Stale {
    pub enabled: bool,
    pub session_hours: f64,
    pub compact_minutes: f64,
    pub now_s: f64,
    pub snoozed: HashMap<String, f64>,
    pub woken: HashMap<String, f64>,
}

impl Stale {
    /// Затемнение выключено: раскладка группы берёт строки без отсева.
    pub fn off() -> Stale {
        Stale::default()
    }

    /// Пороги из ключа `stale` конфига; `enabled` решает вызывающий: у плитки
    /// это галка `dim stale`, у продления кеша — всегда `true`.
    pub fn from_config(config: &Value, enabled: bool, now_s: f64) -> Stale {
        // Умолчания те же, что в `config-shape.js`: два числа разошлись бы, и
        // здесь отсеивали бы не по тому порогу, по которому гаснет список.
        let threshold = |key: &str, default: f64| {
            config
                .get("stale")
                .and_then(|s| s.get(key))
                .and_then(|v| v.as_f64())
                .filter(|n| n.is_finite() && *n > 0.0)
                .unwrap_or(default)
        };
        Stale {
            enabled,
            session_hours: threshold("sessionHours", 2.0),
            compact_minutes: threshold("compactMinutes", 10.0),
            now_s,
            snoozed: HashMap::new(),
            woken: HashMap::new(),
        }
    }

    /// Примешать состояние `snooze.json` (`active` и `woken`).
    ///
    /// Запись `active`, чей срок уже истёк (`until <= now_s`), сразу считается
    /// проснувшейся (`woken` на `until`): скрытая страница могла ещё не
    /// пересохранить файл, а хоткей плитки обязан вернуть главную сессию сразу.
    pub fn with_snooze(mut self, snooze: &Value) -> Self {
        if let Some(active) = snooze.get("active").and_then(|v| v.as_object()) {
            for (id, val) in active {
                if id.trim().is_empty() {
                    continue;
                }
                let Some(until) = val.as_f64().filter(|n| n.is_finite() && *n > 0.0) else {
                    continue;
                };
                if until > self.now_s {
                    self.snoozed.insert(id.clone(), until);
                } else {
                    self.woken.entry(id.clone()).or_insert(until);
                }
            }
        }
        if let Some(woken) = snooze.get("woken").and_then(|v| v.as_object()) {
            for (id, entry) in woken {
                if id.trim().is_empty() || self.snoozed.contains_key(id) {
                    continue;
                }
                let Some(at) = entry
                    .get("at")
                    .and_then(|v| v.as_f64())
                    .filter(|n| n.is_finite() && *n > 0.0)
                else {
                    continue;
                };
                self.woken.insert(id.clone(), at);
            }
        }
        self
    }

    fn is_directly_snoozed(&self, id: &str) -> bool {
        self.snoozed.get(id).is_some_and(|&until| until > self.now_s)
    }

    /// Тускла ли строка: свёрнута здесь, отложена (`snoozed`), либо молчит
    /// дольше порога. У проснувшейся главной сессии (`wake_at > 0`) порог
    /// свежести сдвигается от `wake_at`, не трогая `minimized`. У сжатой и не
    /// продолженной (`compact_at` не старше эффективной активности) порог свой
    /// — `compact_minutes` от сжатия.
    ///
    /// Порт `StaleItems.isStale`, и порядок проверок тот же: свёрнутость и
    /// snooze — факт, а не догадка по времени. Выключенная галка гасит все
    /// правила: строка, выпадающая из раскладки вопреки снятой галке,
    /// выглядела бы поломкой хоткея.
    pub fn is_stale(
        &self,
        minimized: bool,
        compact_at: f64,
        last_activity: f64,
        snoozed: bool,
        wake_at: f64,
    ) -> bool {
        if !self.enabled {
            return false;
        }
        if minimized || snoozed {
            return true;
        }
        let activity = if wake_at.is_finite() && wake_at > 0.0 {
            last_activity.max(wake_at)
        } else {
            last_activity
        };
        let (since, threshold) = if compact_at > 0.0 && compact_at >= activity {
            (compact_at, self.compact_minutes * 60.0)
        } else {
            (activity, self.session_hours * 3600.0)
        };
        threshold.is_finite()
            && threshold > 0.0
            && since > 0.0
            && self.now_s >= since
            && self.now_s - since >= threshold
    }

    #[cfg(test)]
    fn hides(&self, minimized: bool, compact_at: f64, last_activity: f64) -> bool {
        self.is_stale(minimized, compact_at, last_activity, false, 0.0)
    }
}

/// Свёрнуто ли окно строки на **этой** машине — порт `minimizedHere`.
///
/// Своих окон бывает больше одного (сессию открывали здесь дважды), и
/// свёрнутой строка считается, когда свёрнуты все: одно развёрнутое окно
/// стоит на экране, и прятать строку не за что. Нет своих окон — `false`:
/// раскладывать нечего, но и прятать нечего тоже.
fn minimized_here(windows: &[Value], mine: &str) -> bool {
    let mut own = windows.iter().filter(|w| norm_host(w.get("host")) == mine).peekable();
    own.peek().is_some() && own.all(|w| w.get("minimized") == Some(&Value::Bool(true)))
}

/// Сессии, чьи окна стоят на этой машине, в порядке выбранной сортировки.
///
/// Пустое имя машины значит «фокуса не бывает» — то же умолчание, что у
/// `canFocus`: пустой `windowHost` в конфиге, и просить раскладку не о чем.
///
/// Тусклые строки в раскладку не идут — тем же правилом, каким пикер гасит их
/// в списке (`stale-items.js`): клетка сетки, отданная свёрнутому или давно
/// молчащему окну, ужимает те, на которые человек смотрит. Согласие двух
/// реализаций держит общая фикстура — см. `test/place-order.test.js`.
pub fn tile_ids(state: &Value, config_host: &str, sort: &str, stale: &Stale) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for r in sorted_rows(state, config_host, sort, stale) {
        if !out.contains(&r.id) {
            out.push(r.id);
        }
    }
    out
}

/// Все id, которые сами активно отложены или имеют активно отложенного предка
/// по дереву `headId`/`head` — порт распространения в `resolveSnoozed`.
fn snoozed_in_tree(rows: &[Row], stale: &Stale) -> HashSet<String> {
    if stale.snoozed.is_empty() {
        return HashSet::new();
    }
    let parent = parent_index(rows);
    let mut out = HashSet::new();
    for (i, row) in rows.iter().enumerate() {
        let mut cur = Some(i);
        while let Some(u) = cur {
            if stale.is_directly_snoozed(&rows[u].id) {
                out.insert(row.id.clone());
                break;
            }
            cur = parent[u];
        }
    }
    out
}

/// Тускла ли строка с учётом дерева snooze: отложенность и срок пробуждения
/// действуют только на живую.
fn dim(stale: &Stale, r: &Row, snoozed: &HashSet<String>) -> bool {
    let is_snoozed = r.live && snoozed.contains(&r.id);
    let wake_at = if r.live { stale.woken.get(&r.id).copied().unwrap_or(0.0) } else { 0.0 };
    stale.is_stale(r.minimized, r.compact_at, r.last_activity, is_snoozed, wake_at)
}

/// Строки своей машины в порядке выбранной сортировки — общее у плитки и у
/// группы. Отбор и сортировка описаны у `tile_ids`.
fn sorted_rows(state: &Value, config_host: &str, sort: &str, stale: &Stale) -> Vec<Row> {
    let mut rows = undimmed_rows(state, config_host, sort, stale);
    rows.retain(|r| r.own_window);
    rows
}

/// Автопродлению не нужен PID для фокуса: окно проверяет сам таймер.
pub fn undimmed_ids(state: &Value, host: &str, stale: &Stale) -> HashSet<String> {
    undimmed_rows(state, host, "recent", stale).into_iter().map(|r| r.id).collect()
}

fn undimmed_rows(state: &Value, config_host: &str, sort: &str, stale: &Stale) -> Vec<Row> {
    let mine = config_host.trim().to_lowercase();
    if mine.is_empty() {
        return Vec::new();
    }
    let mut rows = all_rows(state, &mine, sort);
    let snoozed_set = if stale.enabled { snoozed_in_tree(&rows, stale) } else { HashSet::new() };
    let waiting = over_working_descendant(state, config_host, stale);
    rows.retain(|r| {
        if waiting.contains(&r.id) {
            // Под строкой работают: возраст и сжатие не спрашиваются,
            // свёрнутость и snooze гасят по-прежнему.
            !stale.is_stale(r.minimized, 0.0, 0.0, r.live && snoozed_set.contains(&r.id), 0.0)
        } else {
            !dim(stale, r, &snoozed_set)
        }
    });
    rows
}

/// Все строки списка в порядке выбранной сортировки, без отбора по окну и
/// тусклости: дереву предков нужны и те, чьё окно стоит не здесь. `mine` — имя
/// машины, уже в нижнем регистре.
fn all_rows(state: &Value, mine: &str, sort: &str) -> Vec<Row> {
    let empty = Vec::new();
    let list = state
        .get("sessions")
        .and_then(|v| v.as_array())
        .unwrap_or(&empty);

    let mut by_id: HashMap<&str, &Value> = HashMap::new();
    for s in list {
        if let Some(id) = s.get("id").and_then(|v| v.as_str()).filter(|i| !i.is_empty()) {
            by_id.insert(id, s);
        }
    }

    let mut rows: Vec<Row> = Vec::new();
    for s in list {
        let Some(id) = s.get("id").and_then(|v| v.as_str()).filter(|i| !i.is_empty()) else {
            continue;
        };
        // Форк своей строки не получает — его поля подставляются в строку
        // родителя. То же правило, что в `buildSessionList`.
        if s.get("kind").and_then(|v| v.as_str()) == Some("background") {
            continue;
        }
        let active = active_agent(s, &by_id);
        let worker = if active.background {
            by_id.get(active.id.as_str()).copied().unwrap_or(s)
        } else {
            s
        };
        // Свои окна главнее окон форка, а не складываются с ними: одно и то же
        // окно, привязанное разными трекерами к разным id, дало бы на одной
        // машине две записи.
        let own = windows_of(s, state);
        let windows = if own.is_empty() {
            windows_of(worker, state)
        } else {
            own
        };
        rows.push(Row {
            id: id.to_string(),
            // Живость складывается, а не подменяется: форк кончился, родитель
            // работает — строка обязана остаться живой. То же в
            // `buildSessionList`.
            live: s.get("live").and_then(|v| v.as_bool()).unwrap_or(false)
                || (active.background
                    && worker.get("live").and_then(|v| v.as_bool()).unwrap_or(false)),
            name: s
                .get("title")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
            cost: number_at(&active.agent, "costUsd"),
            // `started` — про саму сессию, а не про того, кто её на время
            // увёл: единственное поле из четырёх, взятое не у активного
            // агента. То же самое и в `session-list.js`.
            started: number_at(
                s.get("agent").unwrap_or(&Value::Null),
                "started",
            ),
            last_activity: last_activity_of(s, &active.agent),
            head: trimmed(s, "head"),
            head_id: trimmed(s, "headId"),
            own_window: has_own_window(&windows, mine),
            minimized: minimized_here(&windows, mine),
            compact_at: compacted_at(&active.agent),
            // `shell` — поле самой сессии, не записи агента.
            working: active.agent.get("state").and_then(|v| v.as_str()) == Some("active")
                || [s, worker].iter().any(|v| v.get("shell") == Some(&Value::Bool(true))),
            window_titles: windows
                .iter()
                .filter(|w| norm_host(w.get("host")) == mine)
                .filter_map(|w| w.get("title").and_then(|v| v.as_str()))
                .map(|t| t.trim().to_string())
                .filter(|t| !t.is_empty())
                .collect(),
        });
    }

    let mode = normalize_sort(sort);
    rows.sort_by(|a, b| compare(a, b, mode));
    rows
}

fn trimmed(src: &Value, key: &str) -> String {
    src.get(key)
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string()
}

/// Индекс родителя для каждой строки — порт `nestSegment` из
/// `frontend-src/session-tree.js`, тот же порядок поиска и тот же разрыв
/// циклов, в том же порядке обхода. Иначе хоткей нашёл бы не того родителя,
/// которого нарисовало дерево. Согласие держит `test/fixtures/head-groups.json`.
///
/// Сперва `headId` среди id строк; затем `head` против `title`, затем против
/// заголовков своих окон. При тёзках берётся первый в порядке строк.
fn parent_index(rows: &[Row]) -> Vec<Option<usize>> {
    let mut by_id: HashMap<&str, usize> = HashMap::new();
    let mut by_name: HashMap<&str, usize> = HashMap::new();
    for (i, r) in rows.iter().enumerate() {
        by_id.entry(r.id.as_str()).or_insert(i);
        let title = r.name.trim();
        let names = std::iter::once(title).chain(r.window_titles.iter().map(|t| t.as_str()));
        for n in names.filter(|n| !n.is_empty()) {
            by_name.entry(n).or_insert(i);
        }
    }
    let mut parent: Vec<Option<usize>> = rows
        .iter()
        .enumerate()
        .map(|(i, r)| {
            let by_head_id = if r.head_id.is_empty() { None } else { by_id.get(r.head_id.as_str()).copied() };
            let found = by_head_id.or_else(|| {
                if r.head.is_empty() { None } else { by_name.get(r.head.as_str()).copied() }
            });
            found.filter(|&p| p != i)
        })
        .collect();
    // Поднимаемся по предкам; встреча с собой — данные противоречат друг
    // другу, и узел остаётся корнем. Правка видна следующим узлам — как в JS.
    for i in 0..rows.len() {
        let mut seen = vec![i];
        let mut up = parent[i];
        while let Some(u) = up {
            if seen.contains(&u) {
                parent[i] = None;
                break;
            }
            seen.push(u);
            up = parent[u];
        }
    }
    parent
}

/// Ребёнок → родитель среди строк своей машины, как их видит дерево
/// страницы. Отдельно от `group_ids` ради общей фикстуры: родителя JS-сторож
/// может проверить, а группу на странице никто не собирает.
#[cfg_attr(not(test), allow(dead_code))]
pub fn head_parents(state: &Value, config_host: &str, sort: &str) -> std::collections::BTreeMap<String, String> {
    let rows = sorted_rows(state, config_host, sort, &Stale::off());
    parent_index(&rows)
        .into_iter()
        .enumerate()
        .filter_map(|(i, p)| p.map(|p| (rows[i].id.clone(), rows[p].id.clone())))
        .collect()
}

/// Id строк, у которых выше по дереву head есть хотя бы один живой и не
/// тусклый предок, — кому продлевать кеш вместо сжатия (`auto_compact.rs`).
///
/// Цепочка идёт до корня: мёртвый или тусклый head при свежем деде связь не
/// рвёт. Окно предка на этой машине не обязательно — без него спрашивается
/// только возраст. Тусклость самой строки не смотрится. Отложенный предок —
/// слово человека, а не догадка по возрасту: под ним свежий дед не держит.
pub fn under_live_ancestor(state: &Value, config_host: &str, stale: &Stale) -> HashSet<String> {
    let rows = all_rows(state, &config_host.trim().to_lowercase(), "recent");
    let parent = parent_index(&rows);
    let snoozed_set = if stale.enabled { snoozed_in_tree(&rows, stale) } else { HashSet::new() };
    let holds = |r: &Row| {
        r.live && !dim(stale, r, &snoozed_set)
    };
    let mut out = HashSet::new();
    for (i, row) in rows.iter().enumerate() {
        // `snoozed_set` спускается по дереву: в нём родитель — значит, отложен
        // кто-то выше строки.
        if parent[i].is_some_and(|p| snoozed_set.contains(&rows[p].id)) {
            continue;
        }
        // После `parent_index` циклов нет, и подъём конечен.
        let mut up = parent[i];
        while let Some(u) = up {
            if holds(&rows[u]) {
                out.insert(row.id.clone());
                break;
            }
            up = parent[u];
        }
    }
    out
}

/// Id всех предков тех строк, что прямо сейчас работают, — кому греть кеш,
/// пока внизу дерева идёт работа (`auto_compact.rs`), и кого не гасить по
/// возрасту (`mark_working_below`, `sorted_rows`).
///
/// Держит живая строка с ходом агента или фоновой командой (`Row::working`),
/// молчащая меньше `session_hours`: забытый фоновый сервер держит `shell`, пока
/// жив процесс. Не `dim`: окна детей в режиме background свёрнуты всегда, а
/// давнее сжатие не мешает работать. Отложенная ветка не держит никого.
pub fn over_working_descendant(state: &Value, config_host: &str, stale: &Stale) -> HashSet<String> {
    let rows = all_rows(state, &config_host.trim().to_lowercase(), "recent");
    let parent = parent_index(&rows);
    let snoozed_set = if stale.enabled { snoozed_in_tree(&rows, stale) } else { HashSet::new() };
    let mut out = HashSet::new();
    for (i, r) in rows.iter().enumerate() {
        let snoozed = snoozed_set.contains(&r.id);
        if !(r.live && r.working) || stale.is_stale(false, 0.0, r.last_activity, snoozed, 0.0) {
            continue;
        }
        // Мёртвый посредник цепочку не рвёт, как в `under_live_ancestor`.
        let mut up = parent[i];
        while let Some(u) = up {
            out.insert(rows[u].id.clone());
            up = parent[u];
        }
    }
    out
}

/// Метка `workingBelow` строкам, под которыми работают: страница по ней не гасит
/// их по возрасту и сжатию (`isStale`), тем же правилом, что `sorted_rows` здесь.
/// От ключей `autoCompact` не зависит.
pub fn mark_working_below(state: &mut Value, config: &Value, snooze: &Value, now: i64) {
    let host = config.get("windowHost").and_then(|v| v.as_str()).unwrap_or("");
    let stale = Stale::from_config(config, true, now as f64).with_snooze(snooze);
    let held = over_working_descendant(state, host, &stale);
    let Some(sessions) = state.get_mut("sessions").and_then(|v| v.as_array_mut()) else { return };
    for session in sessions {
        if session.get("id").and_then(|v| v.as_str()).is_some_and(|id| held.contains(id)) {
            session["workingBelow"] = Value::Bool(true);
        }
    }
}

/// Группы для раскладки `mode: "group"`: `[head, его живые прямые дети...]`,
/// от самого глубокого head к корню, при равной глубине — порядком пикера.
///
/// Группа есть у каждой строки своей машины, у которой есть живые прямые
/// дети: ребёнок может сам быть head (решение владельца 2026-11-12). Сессия
/// посередине входит в две группы — ребёнком в группу родителя и head-ом в
/// свою. Менеджер берёт первую группу, где есть `selected`, а без него —
/// первую, где есть сессия активного окна (`pickGroup` в windows11-manager),
/// и поднимается от неё к группе корня: пока head найденной группы стоит
/// ребёнком в другой группе, берётся та (решение Стаса 06.12.2026: tile с
/// любой сессии дерева раскладывает всё дерево корня на текущий монитор).
/// Порядок «от глубокого head к корню» решает лишь, какая группа найдётся
/// первой, на итог он больше не влияет. Слать одну нужную группу нельзя: на
/// скрытом пикере `selected` пуст, а активного окна пикер не знает.
///
/// Живость самого head не спрашивается: окно его стоит здесь, и раскладывать
/// его есть что. Тусклые строки не отсеваются: head, молчавший дольше порога,
/// пропал бы из своей же группы. Свёрнутые окна менеджер пропускает сам.
pub fn group_ids(state: &Value, config_host: &str, sort: &str) -> Vec<Vec<String>> {
    let rows = sorted_rows(state, config_host, sort, &Stale::off());
    let parent = parent_index(&rows);
    // Глубина — число предков. После `parent_index` циклов нет, и подъём
    // конечен.
    let depth = |mut i: usize| {
        let mut d = 0;
        while let Some(p) = parent[i] {
            d += 1;
            i = p;
        }
        d
    };
    let mut out: Vec<(usize, Vec<String>)> = Vec::new();
    for (h, head) in rows.iter().enumerate() {
        let children: Vec<String> = rows
            .iter()
            .enumerate()
            .filter(|(c, row)| parent[*c] == Some(h) && row.live)
            .map(|(_, row)| row.id.clone())
            .collect();
        if children.is_empty() {
            continue;
        }
        let mut group = vec![head.id.clone()];
        group.extend(children);
        out.push((depth(h), group));
    }
    // Стабильная: при равной глубине остаётся порядок строк.
    out.sort_by(|a, b| b.0.cmp(&a.0));
    out.into_iter().map(|(_, g)| g).collect()
}

/// Запись **своей** машины в списке трекеров: живой трекер с этим именем, с
/// откатом на верхние поля ответа для старого агрегатора, который список
/// `windowHosts` не отдаёт вовсе.
fn own_tracker_entry(state: &Value, config_host: &str) -> Option<Value> {
    let mine = config_host.trim().to_lowercase();
    if mine.is_empty() {
        return None;
    }
    let hosts = match state.get("windowHosts").and_then(|v| v.as_array()) {
        Some(arr) => arr.clone(),
        // Старый агрегатор списка не отдаёт, но одну машину называет верхними
        // полями — из них и собирается список на одного.
        None => match state.get("windowHost") {
            Some(h) if !norm_host(Some(h)).is_empty() => vec![serde_json::json!({
                "host": h.clone(),
                "pid": state.get("windowPid").cloned().unwrap_or(Value::Null),
                "canFocus": true,
            })],
            _ => Vec::new(),
        },
    };
    hosts.into_iter().find(|e| {
        norm_host(e.get("host")) == mine
            && e.get("canFocus") != Some(&Value::Bool(false))
            && focus_pid(e) > 0.0
    })
}

/// Адрес прямой просьбы к трекеру своей машины — `"host:port"` или пусто.
///
/// Хост всегда `127.0.0.1`: машина своя, а имени из записи сеть может не знать
/// (и менеджер маршруты ответов принимает только с loopback). Пара на странице —
/// `httpEndpointOf` в `session-windows.js`.
///
/// Маковский трекер прежней версии поля `http` не пишет вовсе — попадает в
/// «пусто» той же дорогой, какой попал бы любой трекер без него: условий про
/// систему здесь нет.
pub fn tracker_http(state: &Value, config_host: &str) -> String {
    let port = own_tracker_entry(state, config_host)
        .and_then(|e| e.get("http")?.get("port")?.as_i64());
    match port {
        Some(port) if port > 0 => format!("127.0.0.1:{port}"),
        _ => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// Затемнение выключено: так пикер открывается по умолчанию, и так вёл
    /// себя порядок до появления отсева.
    fn off() -> Stale {
        Stale::off()
    }

    /// Сессия с окном на нашей машине — с полями, которых просит сортировка.
    fn session(id: &str, host: &str, pid: i64, updated: i64) -> Value {
        json!({
            "id": id,
            "title": id,
            "windows": [{ "host": host, "pid": pid }],
            "agent": { "updated": updated },
        })
    }

    fn state(sessions: Vec<Value>) -> Value {
        json!({ "sessions": sessions })
    }

    /// Вход у этого теста общий с JS-сторожем (`test/place-order.test.js`), и
    /// файл один намеренно: две копии фикстуры разошлись бы на первой же
    /// правке, после чего оба теста продолжали бы зеленеть на разных данных —
    /// то есть сторожить перестали бы молча.
    const FIXTURE: &str = include_str!("../../test/fixtures/place-order.json");

    /// Тот же порядок, что даёт страница, — на всех пяти сортировках сразу.
    ///
    /// Проверяются заодно все развилки, которые фикстура и несёт: окно
    /// соседней машины, живая сессия без окна, окно фонового форка и
    /// закончившаяся сессия со свежайшей записью — та обязана стоять
    /// последней, потому что в списке она в History, ниже всех живых.
    #[test]
    fn the_shared_fixture_gives_the_order_the_page_gives() {
        let f: Value = serde_json::from_str(FIXTURE).expect("фикстура не разобралась");
        let state = &f["state"];
        let host = f["configHost"].as_str().unwrap();
        let expected = f["expected"].as_object().expect("в фикстуре нет expected");
        assert!(!expected.is_empty(), "в фикстуре не задано ни одной сортировки");
        for (mode, ids) in expected {
            let want: Vec<String> = ids
                .as_array()
                .unwrap()
                .iter()
                .map(|v| v.as_str().unwrap().to_string())
                .collect();
            assert_eq!(tile_ids(state, host, mode, &off()), want, "сортировка {mode}");
        }
    }

    /// Правило «чей ребёнок» — то же, что у дерева страницы. Вход общий с
    /// JS-сторожем `test/head-groups.test.js`, файл один по той же причине,
    /// что и у `place-order.json`.
    #[test]
    fn head_groups_match_the_shared_fixture() {
        const GROUPS: &str = include_str!("../../test/fixtures/head-groups.json");
        let f: Value = serde_json::from_str(GROUPS).expect("фикстура не разобралась");
        let host = f["host"].as_str().unwrap();
        let sort = f["sort"].as_str().unwrap();
        let cases = f["cases"].as_array().unwrap();
        assert!(!cases.is_empty(), "в фикстуре нет ни одного случая");
        for case in cases {
            let name = &case["name"];
            let state = json!({ "sessions": case["sessions"] });
            assert_eq!(json!(tile_ids(&state, host, sort, &off())), case["order"], "{name}: порядок");
            assert_eq!(json!(head_parents(&state, host, sort)), case["parents"], "{name}: родители");
            let groups = group_ids(&state, host, sort);
            assert_eq!(json!(groups), case["groups"], "{name}: группы");
            for p in case["picks"].as_array().into_iter().flatten() {
                let id = p["selected"].as_str().unwrap();
                assert_eq!(json!(pick(&groups, id)), p["group"], "{name}: выбор {id}");
            }
        }
    }

    /// Какую группу возьмёт менеджер: первую, где есть id, и дальше вверх до
    /// группы корня — пока head найденной стоит ребёнком в другой группе.
    /// Копия `pickGroup` из windows11-manager
    /// (`src/claude-wt/head-zones-helpers.js`) — тем же правилом он ищет и
    /// `selected`, и сессию активного окна.
    fn pick<'a>(groups: &'a [Vec<String>], id: &str) -> Option<&'a Vec<String>> {
        let mut group = groups.iter().find(|g| g.iter().any(|x| x == id))?;
        let mut seen: Vec<*const Vec<String>> = vec![group as *const _];
        while let Some(parent) = groups
            .iter()
            .find(|g| !std::ptr::eq(*g, group) && g.iter().skip(1).any(|x| *x == group[0]))
        {
            if seen.contains(&(parent as *const _)) {
                break;
            }
            seen.push(parent as *const _);
            group = parent;
        }
        Some(group)
    }

    /// Сессия встречается не больше чем в двух группах: своей и родителя.
    /// Третья значила бы, что дети посчитаны дважды.
    #[test]
    fn a_session_sits_in_at_most_two_groups() {
        let f: Value = serde_json::from_str(include_str!("../../test/fixtures/head-groups.json")).unwrap();
        // Машина и сортировка — из фикстуры, как у соседнего теста: смени их
        // там, и тест с зашитыми словами молча проверял бы пустые группы.
        let host = f["host"].as_str().unwrap();
        let sort = f["sort"].as_str().unwrap();
        for case in f["cases"].as_array().unwrap() {
            let state = json!({ "sessions": case["sessions"] });
            let groups = group_ids(&state, host, sort);
            assert!(case["groups"].as_array().unwrap().is_empty() || !groups.is_empty(),
                "{}: групп нет — тест ничего бы не проверил", case["name"]);
            let mut seen: HashMap<&str, usize> = HashMap::new();
            for g in &groups {
                for id in g {
                    *seen.entry(id.as_str()).or_default() += 1;
                }
            }
            for (id, n) in seen {
                assert!(n <= 2, "{}: {id} в {n} группах", case["name"]);
            }
        }
    }

    /// Тусклые строки из группы не выпадают: head, молчавший дольше порога,
    /// иначе пропал бы из своей же группы. Свёрнутые окна пропускает менеджер.
    #[test]
    fn stale_rows_stay_in_their_group() {
        let f: Value = serde_json::from_str(include_str!("../../test/fixtures/head-groups.json")).unwrap();
        let basic = f["cases"].as_array().unwrap().iter().find(|c| c["name"] == "basic").unwrap();
        let state = json!({ "sessions": basic["sessions"] });
        // Сутки спустя все строки фикстуры тусклые.
        let stale = Stale { enabled: true, session_hours: 2.0, compact_minutes: 10.0, now_s: 600000.0 + 86400.0, ..Stale::default() };
        assert!(tile_ids(&state, "pc", "recent", &stale).is_empty(), "плитка тусклые отсевает");
        assert_eq!(json!(group_ids(&state, "pc", "recent")), basic["groups"]);
    }

    #[test]
    fn minimized_asks_about_windows_of_this_machine_only() {
        // Свёрнутое окно соседней машины к этому экрану не относится: её окна
        // эта машина не раскладывает вовсе.
        let mine = json!([{ "host": "pc", "pid": 1, "minimized": true }]);
        let theirs = json!([{ "host": "laptop", "pid": 1, "minimized": true }]);
        assert!(minimized_here(mine.as_array().unwrap(), "pc"));
        assert!(!minimized_here(theirs.as_array().unwrap(), "pc"));
    }

    #[test]
    fn one_open_window_here_keeps_the_row_visible() {
        // Сессию открывали на этой машине дважды: одно окно на экране стоит.
        let both = json!([
            { "host": "pc", "pid": 1, "minimized": true },
            { "host": "pc", "pid": 1, "minimized": false },
        ]);
        assert!(!minimized_here(both.as_array().unwrap(), "pc"));
        // Ни окон здесь, ни признака вовсе — прятать нечего. Второе — это
        // агрегатор прежней версии: поля он не пропускает.
        assert!(!minimized_here(&[], "pc"));
        let silent = json!([{ "host": "pc", "pid": 1 }]);
        assert!(!minimized_here(silent.as_array().unwrap(), "pc"));
    }

    #[test]
    fn a_compacted_row_hides_ten_minutes_after_compaction() {
        // Решение Стаса 18.12.2026: у сжатой и не продолженной сессии свой
        // порог от сжатия, а не `session_hours`, как бы ни была стара отметка
        // хука.
        let stale = Stale { enabled: true, session_hours: 2.0, compact_minutes: 10.0, now_s: 100_000.0, ..Stale::default() };
        let old = 100_000.0 - 5.0 * 3600.0;
        assert!(!stale.hides(false, 100_000.0 - 540.0, old));
        assert!(!stale.hides(false, 100_000.0 - 599.0, old));
        assert!(stale.hides(false, 100_000.0 - 600.0, old));
        assert!(stale.hides(false, 100_000.0 - 600.0, 100_000.0 - 600.0));
        // Без отметки активности сжатие само и есть отметка.
        assert!(stale.hides(false, 100_000.0 - 600.0, 0.0));
        assert!(!stale.hides(false, 100_000.0 - 540.0, 0.0));
        // Снятая галка гасит и это правило.
        assert!(!Stale { enabled: false, ..stale }.hides(false, 100_000.0 - 3600.0, old));
    }

    #[test]
    fn a_row_continued_after_compaction_keeps_the_ordinary_threshold() {
        let stale = Stale { enabled: true, session_hours: 2.0, compact_minutes: 10.0, now_s: 100_000.0, ..Stale::default() };
        assert!(!stale.hides(false, 100_000.0 - 1200.0, 100_000.0 - 660.0));
        assert!(stale.hides(false, 100_000.0 - 10_800.0, 100_000.0 - 7200.0));
    }

    #[test]
    fn a_working_session_is_not_counted_as_compacted() {
        // Хук уже сказал `active`, а хвост транскрипта до ответа ещё не дорос.
        assert_eq!(compacted_at(&json!({ "state": "idle", "compactAt": 9_000 })), 9_000.0);
        assert_eq!(compacted_at(&json!({ "state": "active", "compactAt": 9_000 })), 0.0);
        assert_eq!(compacted_at(&json!({ "state": "idle" })), 0.0);
    }

    #[test]
    fn the_age_threshold_matches_the_page() {
        // Порог — не «больше», а «не меньше»: страница считает так же
        // (`now - lastActivity >= sessionHours * 3600`), и разойдись они,
        // строка на самой границе гасла бы в списке и раскладывалась бы
        // клавишей.
        let stale = Stale { enabled: true, session_hours: 2.0, compact_minutes: 10.0, now_s: 10_000.0, ..Stale::default() };
        assert!(!stale.hides(false, 0.0, 10_000.0 - 7_199.0));
        assert!(stale.hides(false, 0.0, 10_000.0 - 7_200.0));
        // Ноль — «времени нет», а не «бесконечно старая»: то же правило, что
        // на странице.
        assert!(!stale.hides(false, 0.0, 0.0));
        // Будущее время — тоже неизвестное.
        assert!(!stale.hides(false, 0.0, 20_000.0));
        // Свёрнутость возраста не спрашивает вовсе.
        assert!(stale.hides(true, 0.0, 10_000.0));
        // Выключенная галка гасит оба правила.
        let off = Stale { enabled: false, ..stale };
        assert!(!off.hides(true, 0.0, 0.0));
    }

    /// Тот же отсев тусклых строк, что делает страница, — на том же входе.
    ///
    /// Развилки фикстуры здесь три: у `ccc` окно свёрнуто (факт от трекера, и
    /// возраст у неё свежайший), `hhh` молчит дольше порога, а `bbb` сжата
    /// десять минут назад и не продолжена. Все обязаны выпасть, и все — в
    /// обеих реализациях: разошедшийся отсев так же тих, как разошедшийся
    /// порядок.
    #[test]
    fn the_shared_fixture_hides_the_same_rows_the_page_hides() {
        let f: Value = serde_json::from_str(FIXTURE).expect("фикстура не разобралась");
        let state = &f["state"];
        let host = f["configHost"].as_str().unwrap();
        let stale = Stale {
            enabled: f["stale"]["enabled"].as_bool().expect("в фикстуре нет stale.enabled"),
            session_hours: f["stale"]["sessionHours"]
                .as_f64()
                .expect("в фикстуре нет stale.sessionHours"),
            compact_minutes: f["stale"]["compactMinutes"]
                .as_f64()
                .expect("в фикстуре нет stale.compactMinutes"),
            now_s: f["nowSec"].as_f64().expect("в фикстуре нет nowSec"),
            ..Stale::default()
        };
        let expected = f["expectedStale"].as_object().expect("в фикстуре нет expectedStale");
        assert!(!expected.is_empty(), "в фикстуре не задано ни одной сортировки");
        for (mode, ids) in expected {
            let want: Vec<String> = ids
                .as_array()
                .unwrap()
                .iter()
                .map(|v| v.as_str().unwrap().to_string())
                .collect();
            assert_eq!(tile_ids(state, host, mode, &stale), want, "сортировка {mode}");
        }
        // Снятая галка возвращает всех: правило гасится целиком, как и
        // затемнение в списке.
        let off = Stale { enabled: false, ..stale };
        for (mode, ids) in f["expected"].as_object().unwrap() {
            let want: Vec<String> = ids
                .as_array()
                .unwrap()
                .iter()
                .map(|v| v.as_str().unwrap().to_string())
                .collect();
            assert_eq!(tile_ids(state, host, mode, &off), want, "сортировка {mode} без галки");
        }
    }

    /// Метку `workingBelow` страница читает из фикстуры, а Rust считает сам —
    /// и обязан поставить ровно те же.
    #[test]
    fn the_shared_fixture_marks_what_rust_marks() {
        let f: Value = serde_json::from_str(FIXTURE).expect("фикстура не разобралась");
        let marked = |state: &Value| -> Vec<Value> {
            state["sessions"].as_array().unwrap().iter()
                .filter(|s| s["workingBelow"] == json!(true))
                .map(|s| s["id"].clone())
                .collect()
        };
        let want = marked(&f["state"]);
        assert!(!want.is_empty(), "в фикстуре нет ни одной метки");
        let mut state = f["state"].clone();
        for s in state["sessions"].as_array_mut().unwrap() {
            s.as_object_mut().unwrap().remove("workingBelow");
        }
        let config = json!({"windowHost": f["configHost"], "stale": f["stale"]});
        mark_working_below(&mut state, &config, &Value::Null, f["nowSec"].as_i64().unwrap());
        assert_eq!(marked(&state), want);
    }

    /// Окна соседней машины трекер этой всё равно не ведёт, а порядок сдвинули
    /// бы: раскладывается только своё.
    #[test]
    fn only_windows_of_this_machine_are_asked_for() {
        let s = state(vec![
            session("mine", "pc", 10, 100),
            session("theirs", "mac", 10, 200),
        ]);
        assert_eq!(tile_ids(&s, "pc", "recent", &off()), vec!["mine".to_string()]);
    }

    /// Регистр и пробелы в имени машины не значат ничего — одну сторону
    /// сравнения набирает человек в `config.yaml`.
    #[test]
    fn host_comparison_ignores_case_and_spaces() {
        let s = state(vec![session("a", "POPSTAS-PC", 10, 100)]);
        assert_eq!(tile_ids(&s, "  popstas-pc ", "recent", &off()), vec!["a".to_string()]);
    }

    /// Пустой `windowHost` в конфиге значит «фокуса не бывает»: просить
    /// раскладку не о чем, и пустой ответ здесь честнее выдуманного порядка.
    #[test]
    fn an_empty_config_host_asks_for_nothing() {
        let s = state(vec![session("a", "pc", 10, 100)]);
        assert!(tile_ids(&s, "", "recent", &off()).is_empty());
    }

    /// Трекер, не умеющий поднимать, и нулевой pid — признаки мёртвой или
    /// чужой записи: те же три условия, что у `focusWindowOf`.
    #[test]
    fn a_dead_tracker_gives_no_windows() {
        let no_focus = json!({
            "id": "a", "title": "a",
            "windows": [{ "host": "pc", "pid": 10, "canFocus": false }],
        });
        let no_pid = json!({
            "id": "b", "title": "b",
            "windows": [{ "host": "pc", "pid": 0 }],
        });
        assert!(tile_ids(&state(vec![no_focus, no_pid]), "pc", "recent", &off()).is_empty());
    }

    /// Свежайшее первым, а строка без активности — в конце, а не в начале:
    /// иначе нулевой ключ всплыл бы выше всех работающих.
    #[test]
    fn recent_puts_the_freshest_first_and_the_silent_last() {
        let s = state(vec![
            session("old", "pc", 10, 60),
            session("silent", "pc", 10, 0),
            session("fresh", "pc", 10, 6000),
        ]);
        assert_eq!(
            tile_ids(&s, "pc", "recent", &off()),
            vec!["fresh".to_string(), "old".to_string(), "silent".to_string()]
        );
    }

    /// Округление до минуты — то самое, ради которого ключ и заведён: две
    /// сессии в одной минуте разводит имя, а не то, кто дёрнулся последним.
    #[test]
    fn recent_rounds_to_the_minute() {
        let s = state(vec![
            session("bbb", "pc", 10, 6059),
            session("aaa", "pc", 10, 6000),
        ]);
        assert_eq!(
            tile_ids(&s, "pc", "recent", &off()),
            vec!["aaa".to_string(), "bbb".to_string()]
        );
    }

    /// Метка моложе минуты не превращается в ноль — иначе сессия, работавшая
    /// полминуты назад, утонула бы к строкам без активности вовсе.
    #[test]
    fn half_a_minute_of_work_is_not_silence() {
        let s = state(vec![
            session("silent", "pc", 10, 0),
            session("young", "pc", 10, 30),
        ]);
        assert_eq!(
            tile_ids(&s, "pc", "recent", &off()),
            vec!["young".to_string(), "silent".to_string()]
        );
    }

    /// Прочие режимы сортировки берутся из `ui.json` как есть, а незнакомое
    /// имя откатывается на `recent`: файл правит и человек.
    #[test]
    fn the_other_sort_modes_work_and_a_stranger_falls_back() {
        let cheap = json!({
            "id": "cheap", "title": "cheap",
            "windows": [{ "host": "pc", "pid": 10 }],
            "agent": { "updated": 100, "costUsd": 1.0, "started": 50 },
        });
        let pricey = json!({
            "id": "pricey", "title": "pricey",
            "windows": [{ "host": "pc", "pid": 10 }],
            "agent": { "updated": 200, "costUsd": 9.0, "started": 10 },
        });
        let s = state(vec![cheap, pricey]);
        assert_eq!(
            tile_ids(&s, "pc", "cost", &off()),
            vec!["pricey".to_string(), "cheap".to_string()]
        );
        assert_eq!(
            tile_ids(&s, "pc", "oldest", &off()),
            vec!["pricey".to_string(), "cheap".to_string()]
        );
        assert_eq!(
            tile_ids(&s, "pc", "newest", &off()),
            vec!["cheap".to_string(), "pricey".to_string()]
        );
        assert_eq!(
            tile_ids(&s, "pc", "name", &off()),
            vec!["cheap".to_string(), "pricey".to_string()]
        );
        // Незнакомое имя — тот же ответ, что и у `recent`.
        assert_eq!(tile_ids(&s, "pc", "mosaic", &off()), tile_ids(&s, "pc", "recent", &off()));
    }

    /// У фонового форка бывает окно, и достаётся оно строке родителя: сам
    /// форк своей строки не получает. Без этого сессия с работающим форком в
    /// раскладку не попала бы вовсе, хотя её окно стоит на экране.
    #[test]
    fn a_background_fork_lends_its_window_to_the_parent() {
        let parent = json!({ "id": "parent", "title": "parent", "agent": { "updated": 10 } });
        let fork = json!({
            "id": "fork", "title": "fork", "kind": "background", "parent": "parent",
            "windows": [{ "host": "pc", "pid": 10 }],
            "agent": { "updated": 500 },
        });
        assert_eq!(
            tile_ids(&state(vec![parent, fork]), "pc", "recent", &off()),
            vec!["parent".to_string()]
        );
    }

    /// Свои окна главнее окон форка: одно и то же окно, привязанное разными
    /// трекерами к разным id, дало бы на одной машине две записи.
    #[test]
    fn own_windows_win_over_the_forks() {
        let parent = json!({
            "id": "parent", "title": "parent",
            "windows": [{ "host": "pc", "pid": 10 }],
            "agent": { "updated": 10 },
        });
        let fork = json!({
            "id": "fork", "title": "fork", "kind": "background", "parent": "parent",
            "windows": [{ "host": "mac", "pid": 10 }],
            "agent": { "updated": 500 },
        });
        assert_eq!(
            tile_ids(&state(vec![parent, fork]), "pc", "recent", &off()),
            vec!["parent".to_string()]
        );
    }

    /// Старый ответ несёт одно `window` без машины — её называют верхние поля.
    /// Пикер новее агрегатора обязан вести себя как прежде, а не гасить
    /// раскладку.
    #[test]
    fn the_old_answer_names_the_machine_by_its_top_fields() {
        let s = json!({
            "windowHost": "pc",
            "windowPid": 42,
            "sessions": [{ "id": "a", "title": "a", "window": { "slot": 1 }, "agent": { "updated": 1 } }],
        });
        assert_eq!(tile_ids(&s, "pc", "recent", &off()), vec!["a".to_string()]);
    }

    /// `tracker_http` берёт из записи своего трекера порт: своя машина достижима по loopback, без имени и DNS.
    #[test]
    fn tracker_http_finds_the_address_of_our_own_tracker() {
        let s = json!({
            "windowHosts": [
                { "host": "mac", "pid": 7 },
                { "host": "pc", "pid": 9, "http": { "port": 9722 } },
            ],
            "sessions": [],
        });
        assert_eq!(tracker_http(&s, "pc"), "127.0.0.1:9722");
        // Названный трекером адрес — для других машин, своей он не нужен.
        let named = json!({
            "windowHosts": [
                { "host": "PC ", "pid": 9, "http": { "port": 9722, "host": "pc.example.com" } },
            ],
        });
        assert_eq!(tracker_http(&named, " pc"), "127.0.0.1:9722");
        // Мак трекер http не пишет вовсе — не заведи здесь условие про
        // систему, эта строка не отличила бы мак от старого трекера.
        assert_eq!(tracker_http(&s, "mac"), "");
    }

    /// Кривой или нулевой порт — то же самое, что отсутствующее поле: пустая
    /// строка.
    #[test]
    fn tracker_http_refuses_a_malformed_port() {
        let s = json!({
            "windowHosts": [
                { "host": "pc", "pid": 9, "http": { "port": 0 } },
            ],
        });
        assert_eq!(tracker_http(&s, "pc"), "");
        let s = json!({
            "windowHosts": [
                { "host": "pc", "pid": 9, "http": { "port": "9722" } },
            ],
        });
        assert_eq!(tracker_http(&s, "pc"), "");
    }

    /// Тот же трекер, что «не наш» или мёртвый (pid = 0), для `tracker_http`
    /// не существует.
    #[test]
    fn tracker_http_is_empty_without_a_live_tracker() {
        let dead = json!({
            "windowHosts": [{ "host": "pc", "pid": 0, "http": { "port": 9722 } }],
        });
        assert_eq!(tracker_http(&dead, "pc"), "");
    }

    const KIN_NOW: i64 = 1_800_000_000;

    /// Строка дерева для продления кеша: живая, свежая, с окном здесь.
    fn kin(id: &str, patch: Value) -> Value {
        let mut s = json!({
            "id": id,
            "title": id,
            "live": true,
            "agent": {"state": "idle", "updated": KIN_NOW - 60},
            "window": {"host": "this-host"},
        });
        for (k, v) in patch.as_object().unwrap() {
            s[k] = v.clone();
        }
        s
    }

    fn under(sessions: Vec<Value>) -> Vec<String> {
        let stale = Stale { enabled: true, session_hours: 2.0, compact_minutes: 10.0, now_s: KIN_NOW as f64, ..Stale::default() };
        let mut ids: Vec<String> = under_live_ancestor(&json!({"sessions": sessions}), "this-host", &stale)
            .into_iter()
            .collect();
        ids.sort();
        ids
    }

    fn pair(head: Value) -> Vec<String> {
        under(vec![kin("head", head), kin("kid", json!({"headId": "head"}))])
    }

    #[test]
    fn zhivoy_svezhiy_predok() {
        assert_eq!(pair(json!({})), ["kid"]);
    }

    #[test]
    fn predok_pogas_po_vozrastu() {
        assert!(pair(json!({"agent": {"state": "idle", "updated": KIN_NOW - 3 * 3600}})).is_empty());
    }

    #[test]
    fn szhatyy_predok() {
        let head = |ago: i64| json!({"agent": {"state": "idle", "updated": KIN_NOW - 4000, "compactAt": KIN_NOW - ago}});
        assert!(pair(head(660)).is_empty(), "сжат 11 минут назад");
        assert_eq!(pair(head(540)), ["kid"], "сжат 9 минут назад");
    }

    #[test]
    fn svyornutoe_okno_predka() {
        assert!(pair(json!({"window": {"host": "this-host", "minimized": true}})).is_empty());
        assert_eq!(pair(json!({"window": {"host": "other-host", "minimized": true}})), ["kid"]);
    }

    #[test]
    fn predok_bez_okna() {
        assert_eq!(pair(json!({"window": null})), ["kid"]);
    }

    #[test]
    fn myortvyy_head_zhivoy_ded() {
        let chain = vec![
            kin("grand", json!({})),
            kin("head", json!({"headId": "grand", "live": false})),
            kin("kid", json!({"headId": "head"})),
        ];
        assert_eq!(under(chain), ["head", "kid"]);
        assert!(pair(json!({"live": false})).is_empty());
    }

    #[test]
    fn roditel_po_imeni() {
        let ids = under(vec![kin("boss", json!({})), kin("kid", json!({"head": "boss"}))]);
        assert_eq!(ids, ["kid"]);
    }

    #[test]
    fn tusklost_rebyonka_ne_vazhna() {
        let ids = under(vec![
            kin("head", json!({})),
            kin("kid", json!({"headId": "head", "agent": {"state": "idle", "updated": KIN_NOW - 9 * 3600}})),
        ]);
        assert_eq!(ids, ["kid"]);
    }

    fn over(sessions: Vec<Value>) -> Vec<String> {
        over_with(sessions, &json!({}))
    }

    fn over_with(sessions: Vec<Value>, snooze: &Value) -> Vec<String> {
        let stale = Stale { enabled: true, session_hours: 2.0, compact_minutes: 10.0, now_s: KIN_NOW as f64, ..Stale::default() }
            .with_snooze(snooze);
        let mut ids: Vec<String> = over_working_descendant(&json!({"sessions": sessions}), "this-host", &stale)
            .into_iter()
            .collect();
        ids.sort();
        ids
    }

    /// Head и ребёнок с правками `patch`.
    fn brood(patch: Value) -> Vec<Value> {
        let mut kid = kin("kid", json!({"headId": "head"}));
        for (k, v) in patch.as_object().unwrap() {
            kid[k] = v.clone();
        }
        vec![kin("head", json!({})), kid]
    }

    fn active() -> Value {
        json!({"agent": {"state": "active", "updated": KIN_NOW - 60}})
    }

    #[test]
    fn rabotayushchiy_rebyonok() {
        assert_eq!(over(brood(active())), ["head"]);
    }

    #[test]
    fn fonovaya_komanda() {
        assert_eq!(over(brood(json!({"shell": true}))), ["head"]);
    }

    #[test]
    fn ne_rabota() {
        for state in ["idle", "review", "question"] {
            assert!(over(brood(json!({"agent": {"state": state, "updated": KIN_NOW - 60}}))).is_empty(), "{state}");
        }
        let mut dead = active();
        dead["live"] = json!(false);
        assert!(over(brood(dead)).is_empty(), "мёртвый ребёнок");
    }

    #[test]
    fn tishina_dva_chasa() {
        let quiet = |ago: i64| brood(json!({"shell": true, "agent": {"state": "idle", "updated": KIN_NOW - ago}}));
        assert!(over(quiet(7200)).is_empty());
        assert_eq!(over(quiet(7199)), ["head"]);
    }

    #[test]
    fn svyornutyy_i_szhatyy() {
        let kid = json!({
            "window": {"host": "this-host", "minimized": true},
            "agent": {"state": "active", "updated": KIN_NOW - 700, "compactAt": KIN_NOW - 660},
        });
        assert_eq!(over(brood(kid)), ["head"]);
    }

    #[test]
    fn vnuk_cherez_koordinatora() {
        for head_live in [true, false] {
            let chain = vec![
                kin("grand", json!({})),
                kin("head", json!({"headId": "grand", "live": head_live})),
                kin("kid", json!({"headId": "head", "agent": {"state": "active", "updated": KIN_NOW - 60}})),
            ];
            assert_eq!(over(chain), ["grand", "head"], "head live: {head_live}");
        }
    }

    #[test]
    fn otlozhennaya_vetka() {
        for id in ["head", "kid"] {
            let snooze = json!({"active": {id: KIN_NOW + 60}});
            assert!(over_with(brood(active()), &snooze).is_empty(), "отложен {id}");
        }
    }

    #[test]
    fn porogi_iz_konfiga() {
        let d = Stale::from_config(&json!({}), true, 5.0);
        assert_eq!((d.enabled, d.session_hours, d.compact_minutes, d.now_s), (true, 2.0, 10.0, 5.0));
        let c = Stale::from_config(&json!({"stale": {"sessionHours": 3, "compactMinutes": -1}}), true, 5.0);
        assert_eq!((c.session_hours, c.compact_minutes), (3.0, 10.0));
    }

    #[test]
    fn snoozed_session_and_descendants_are_skipped_by_tile() {
        let now = 200_000.0;
        let head = json!({
            "id": "head", "title": "lead", "live": true,
            "windows": [{ "host": "pc", "pid": 10 }],
            "agent": { "updated": now - 60.0 },
        });
        let coord = json!({
            "id": "coord", "title": "lead-coord", "live": true, "headId": "head",
            "windows": [{ "host": "pc", "pid": 10 }],
            "agent": { "updated": now - 30.0 },
        });
        let exec = json!({
            "id": "exec", "title": "lead-exec", "live": true, "headId": "coord",
            "windows": [{ "host": "pc", "pid": 10 }],
            "agent": { "updated": now - 10.0 },
        });
        let other = json!({
            "id": "other", "title": "other", "live": true,
            "windows": [{ "host": "pc", "pid": 10 }],
            "agent": { "updated": now - 60.0 },
        });
        let st = state(vec![head, coord, exec, other]);
        let snooze = json!({ "active": { "head": now + 1800.0 }, "woken": {} });
        let stale = Stale::from_config(&json!({}), true, now).with_snooze(&snooze);
        assert_eq!(tile_ids(&st, "pc", "recent", &stale), vec!["other".to_string()]);
        // Снятая галка `dim stale` отключает и отсев snoozed.
        let disabled = Stale::from_config(&json!({}), false, now).with_snooze(&snooze);
        assert_eq!(tile_ids(&st, "pc", "recent", &disabled).len(), 4);
    }

    #[test]
    fn woken_lifts_age_and_compact_dim_only_for_main_session_not_children_or_minimized() {
        let now = 200_000.0;
        let old = now - 5.0 * 3600.0;
        let head = json!({
            "id": "head", "title": "lead", "live": true,
            "windows": [{ "host": "pc", "pid": 10 }],
            "agent": { "state": "idle", "updated": old, "compactAt": now - 20.0 * 60.0 },
        });
        let child = json!({
            "id": "child", "title": "lead-child", "live": true, "headId": "head",
            "windows": [{ "host": "pc", "pid": 10 }],
            "agent": { "state": "idle", "updated": old },
        });
        let min_head = json!({
            "id": "min-head", "title": "min", "live": true,
            "windows": [{ "host": "pc", "pid": 10, "minimized": true }],
            "agent": { "state": "idle", "updated": old },
        });
        let st = state(vec![head, child, min_head]);
        // Проснулись `head` (через `woken`) и `min-head` (истёкший `active`, ещё не сброшенный страницей).
        let snooze = json!({
            "active": { "min-head": now - 60.0 },
            "woken": { "head": { "at": now - 60.0, "blink": true } },
        });
        let stale = Stale::from_config(&json!({}), true, now).with_snooze(&snooze);
        // `head` вернулась, старый `child` остался тусклым, свёрнутая `min-head` — тоже.
        assert_eq!(tile_ids(&st, "pc", "recent", &stale), vec!["head".to_string()]);
    }

    /// Head молчит три часа и давно сжата, ребёнок работает.
    fn waiting_head(patch: Value) -> Vec<Value> {
        let mut head = kin("head", json!({"agent": {"state": "idle", "updated": KIN_NOW - 3 * 3600, "compactAt": KIN_NOW - 3600}}));
        head["window"] = json!({"host": "this-host", "pid": 1});
        for (k, v) in patch.as_object().unwrap() {
            head[k] = v.clone();
        }
        let kid = json!({"headId": "head", "window": {"host": "this-host", "pid": 2}, "agent": {"state": "active", "updated": KIN_NOW - 60}});
        vec![head, kin("kid", kid)]
    }

    #[test]
    fn pod_head_rabotayut_i_ona_ostayotsya_v_plitke() {
        let stale = Stale { enabled: true, session_hours: 2.0, compact_minutes: 10.0, now_s: KIN_NOW as f64, ..Stale::default() };
        let tile = |sessions: Vec<Value>, stale: &Stale| tile_ids(&json!({"sessions": sessions}), "this-host", "name", stale);
        assert_eq!(tile(waiting_head(json!({})), &stale), ["head", "kid"]);
        // Свёрнутое окно и snooze — слово человека, метка их не снимает.
        let minimized = json!({"window": {"host": "this-host", "pid": 1, "minimized": true}});
        assert_eq!(tile(waiting_head(minimized.clone()), &stale), ["kid"]);
        let snoozed = stale.clone().with_snooze(&json!({"active": {"head": KIN_NOW + 60}}));
        assert!(tile(waiting_head(json!({})), &snoozed).is_empty());
        // Снятая галка гасит всё правило, и свёрнутость тоже.
        assert_eq!(tile(waiting_head(minimized), &Stale::off()), ["head", "kid"]);
    }

    /// Прогрев детей новым правилом не меняется: простаивающие дети грелись бы
    /// за деньги, пока работает сосед.
    #[test]
    fn rabotayushchiy_sosed_ne_derzhit_predka_dlya_detey() {
        let mut sessions = waiting_head(json!({}));
        sessions.push(kin("idle", json!({"headId": "head"})));
        assert!(under(sessions).is_empty());
    }

    #[test]
    fn metka_working_below_ne_zavisit_ot_auto_compact() {
        let config = json!({"windowHost": "this-host", "autoCompact": {"enabled": false, "extendParents": false}});
        let mut state = json!({"sessions": waiting_head(json!({}))});
        mark_working_below(&mut state, &config, &Value::Null, KIN_NOW);
        assert_eq!(state["sessions"][0]["workingBelow"], json!(true));
        assert!(state["sessions"][1].get("workingBelow").is_none());
        assert!(include_str!("poller.rs").contains("place_order::mark_working_below"));
    }

}
