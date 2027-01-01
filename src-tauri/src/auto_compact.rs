//! Автокомпакт простаивающих сессий.
//!
//! Кэш промпта живёт час. Сессия, простоявшая почти час с большим
//! контекстом, на следующем ходе заплатит полную цену за весь контекст; сжатая
//! на 58-й минуте — сожмётся по тёплому кэшу и дальше пойдёт с маленьким.
//! Решения Стаса 27.11.2026 (1a, 3a, 4a): таймер живёт в пикере, сессии без
//! окна WezTerm на этой машине пропускаются с причиной в журнале, сжатие тихое
//! и не чаще раза за простой.
//!
//! Решение «кому слать» — чистая функция [`Memory::plan`] над ответом
//! агрегатора; поток [`start`] только зовёт её раз в минуту и исполняет шаги.
//! Отправку делает `claude-wt session compact` на машине агрегатора: он
//! проверяет готовность сессии и поле ввода сам, пикер выбирает только кого.
//!
//! Продление кеша (решение 19.12.2026): ребёнку, у которого выше по дереву head
//! есть живой и не тусклый предок, вместо `/compact` на `extendAfter` минутах
//! набирается `.` (`claude-wt session extend`). Порог контекста у точки свой,
//! `extendThreshold` (решение 26.12.2026).
//!
//! Та же `.` — head, под которой на любой глубине кто-то работает (галка
//! `extendParents`, решение 27.12.2026).

// Имя машины — в сравнимый вид (`norm_host`): одна сторона из файла трекера,
// другая набрана руками. Формула общая с хоткеями проектов.
use crate::place_order::{over_working_descendant, under_live_ancestor, Stale};
use crate::project_hotkeys::norm_host;
use crate::state_source::ExtendMode;
use serde_json::Value;
use std::collections::{HashMap, HashSet};

/// Срок кэша промпта. После него сжатие уже не дешевле — сессию не трогаем.
pub const CACHE_TTL_SEC: i64 = 3600;
const DEFAULT_THRESHOLD: i64 = 16;
const DEFAULT_EXTEND_THRESHOLD: i64 = 10;
const DEFAULT_AFTER: i64 = 58;
const DEFAULT_EXTEND_AFTER: i64 = 52;
/// Позже не бывает: на 56-й минуте простоя Claude Code сжимает сам.
const MAX_EXTEND_AFTER: i64 = 55;
/// Сколько `/compact` ждёт после ушедшей точки: ответ на неё сдвигает
/// `cacheAt` не мгновенно, и по старой метке при `after` меньше `extendAfter`
/// сжатие ушло бы следом.
pub const EXTEND_HOLD_SEC: i64 = 120;
/// Такт таймера. Окно между `after` и концом кэша — две минуты по умолчанию,
/// и минутный такт попадает в него хотя бы раз.
const TICK: std::time::Duration = std::time::Duration::from_secs(60);

/// Ключ `autoCompact` конфига пикера. Те же правила, что у
/// `normalizeAutoCompact` в `frontend-src/config-shape.js`: форма настроек
/// показывает ровно то, по чему живёт таймер.
#[derive(Debug, Clone, PartialEq)]
pub struct Settings {
    pub enabled: bool,
    /// Проценты контекста, с которых сессию стоит сжимать.
    pub threshold: i64,
    /// Минуты простоя от последнего ответа с кэш-токенами.
    pub after: i64,
    /// Продлевать кеш детям живых head вместо сжатия.
    pub extend: bool,
    /// Продлевать кеш head, пока под ней работает ребёнок, — от `extend` не
    /// зависит.
    pub extend_parents: bool,
    pub extend_all: bool,
    /// Минуты простоя, на которых слать `.`.
    pub extend_after: i64,
    /// Проценты контекста, с которых кеш стоит продлевать: `.` намного дешевле
    /// новой записи кеша, поэтому порог свой и ниже `threshold`.
    pub extend_threshold: i64,
    /// Пороги тусклости предка и тишины потомка; `enabled` всегда — галка `dim stale` не
    /// читается, иначе со снятой галкой продление шло бы без конца. `now_s`
    /// подставляется при расчёте.
    pub stale: Stale,
}

impl Settings {
    // План и повторная проверка на агрегаторе должны использовать один срок.
    fn min_idle(&self, mode: ExtendMode) -> i64 {
        match mode {
            ExtendMode::Global => 52,
            ExtendMode::Family | ExtendMode::Manual => self.extend_after,
        }
    }
}

/// Целое в границах, иначе умолчание. Строка с числом тоже число: так её
/// понимает и страница (`normalizeCacheWarnMinutes` — тот же приём).
fn whole_in(value: Option<&Value>, lo: i64, hi: i64, default: i64) -> i64 {
    let number = match value {
        Some(Value::Number(n)) => n.as_f64(),
        Some(Value::String(s)) if !s.trim().is_empty() => s.trim().parse::<f64>().ok(),
        _ => None,
    };
    match number {
        Some(f) if f.fract() == 0.0 && f >= lo as f64 && f <= hi as f64 => f as i64,
        _ => default,
    }
}

pub fn settings_from(config: &Value) -> Settings {
    let src = config.get("autoCompact");
    let field = |k: &str| src.and_then(|s| s.get(k));
    Settings {
        // Включает только явное `true`: режим шлёт текст в чужие окна, и
        // включаться он должен только по прямой просьбе.
        enabled: field("enabled").and_then(|v| v.as_bool()) == Some(true),
        threshold: whole_in(field("threshold"), 1, 100, DEFAULT_THRESHOLD),
        // Больше 59 не бывает: после часа кэш мёртв, и окно отправки пустое.
        after: whole_in(field("after"), 1, 59, DEFAULT_AFTER),
        extend: field("extend").and_then(|v| v.as_bool()) == Some(true),
        extend_all: field("extendAll").and_then(Value::as_bool) == Some(true),
        extend_parents: field("extendParents").and_then(|v| v.as_bool()) == Some(true),
        extend_after: whole_in(field("extendAfter"), 1, MAX_EXTEND_AFTER, DEFAULT_EXTEND_AFTER),
        extend_threshold: whole_in(field("extendThreshold"), 1, 100, DEFAULT_EXTEND_THRESHOLD),
        stale: Stale::from_config(config, true, 0.0),
    }
}

/// Настройки такта на `now` с отложенными из `snooze.json`: без них отложенный
/// head тускл в списке, а детям всё равно продлевает кеш. `now_s` ставится раньше
/// `with_snooze` — тот сравнивает с ним срок.
fn settings_at(config: &Value, snooze: &Value, now: i64) -> Settings {
    let mut s = settings_from(config);
    s.stale = Stale { now_s: now as f64, ..s.stale }.with_snooze(snooze);
    s
}

/// Что набирается в окно сессии.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Action {
    /// `/compact`.
    Compact,
    /// `.` — продлить кеш по одной причине за такт.
    Extend(ExtendMode),
}

/// Что таймер сделает с сессией на этом такте.
#[derive(Debug, Clone, PartialEq)]
pub enum Step {
    Send {
        action: Action,
        source: String,
        id: String,
        cache_at: i64,
        name: String,
        context: i64,
        idle_min: i64,
    },
    Skip {
        id: String,
        name: String,
        reason: String,
    },
}

/// Память «этот простой уже обработан» и «эту строку журнала уже писали».
///
/// Простой опознаётся парой `(id, cacheAt)`: новый ответ агента сдвигает
/// `cacheAt`, и это уже другой простой. Живёт в памяти потока — перезапуск
/// пикера её теряет, но второго `/compact` от этого не будет: после сжатия
/// `cacheAt` у сессии пропадает (граница `compact_boundary` в ccfzf), а до
/// ответа команды простой сверяет её `--min-idle`.
#[derive(Default)]
pub struct Memory {
    done: HashMap<String, i64>,
    /// Что стало с `.` за простой: `cacheAt` и «придержать `/compact` до» —
    /// `None`, когда точка не ушла. От `done` отдельно: `.` не закрывает простой
    /// для сжатия.
    dots: HashMap<String, (i64, Option<i64>)>,
    noted: HashSet<(String, i64, String)>,
}

fn number(v: Option<&Value>) -> Option<f64> {
    v.and_then(|v| v.as_f64())
}

fn short(id: &str) -> &str {
    id.get(..8).unwrap_or(id)
}

fn name_of(session: &Value, id: &str) -> String {
    session
        .get("title")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| short(id).to_string())
}

/// Окна сессии: весь `windows[]`, а без него — одно `window`. Лучшее окно
/// (`window`) может стоять на чужой машине, когда на этой открыто второе.
fn windows_of(session: &Value) -> Vec<&Value> {
    let list: Vec<&Value> = session
        .get("windows")
        .and_then(|v| v.as_array())
        .map(|a| a.iter().filter(|w| w.is_object()).collect())
        .unwrap_or_default();
    if !list.is_empty() {
        return list;
    }
    session.get("window").filter(|w| w.is_object()).into_iter().collect()
}

/// Общий отбор `/compact` и продления: живая сессия Claude с законченным ходом.
/// Возвращает id и необязательный процент контекста: для ручного `Auto extend`
/// `contextPct` не обязателен (K3).
fn eligible_session(session: &Value) -> Option<(&str, Option<f64>)> {
    if session.get("live").and_then(|v| v.as_bool()) != Some(true) {
        return None;
    }
    let id = session.get("id").and_then(|v| v.as_str())?;
    if !crate::state_source::looks_like_session_id(id) {
        return None;
    }
    // Автокомпакт и продление только у Claude: `/compact` и `.` для прогрева
    // относятся к Claude Code, а `claude-wt` доставил бы их в окно codex
    // обычным вводом. Прочие (и незнакомые) — не кандидаты вовсе, молча, как
    // выключенная галкой. Явно, а не по отсутствию `cacheAt`: ccfzf может
    // начать отдавать его и у codex (решение coord 02.12).
    let vendor = session.get("vendor").and_then(|v| v.as_str()).map_or("", str::trim);
    if !matches!(vendor, "" | "claude") {
        return None;
    }
    let agent = session.get("agent");
    let agent_state = agent.and_then(|a| a.get("state")).and_then(|v| v.as_str());
    // Законченный ход, в том числе непросмотренный. Работающую трогать
    // нельзя, ждущую ответа на вопрос — тем более.
    if !matches!(agent_state, Some("idle") | Some("review")) {
        return None;
    }
    let context = number(agent.and_then(|a| a.get("contextPct")));
    Some((id, context))
}

fn flag_off(session: &Value) -> bool {
    session.get("autoCompact").and_then(|v| v.as_bool()) == Some(false)
}

/// Активные (`until > now`) id из `~/.config/ccfzf-picker/auto-extend.json`.
pub fn manual_extend_ids(val: &Value, now: i64) -> HashSet<String> {
    val.get("active")
        .and_then(|v| v.as_object())
        .into_iter()
        .flatten()
        .filter_map(|(id, until)| {
            let id = id.trim();
            let u = until.as_f64()?;
            (!id.is_empty() && u.is_finite() && u > 0.0 && u > now as f64).then(|| id.to_string())
        })
        .collect()
}

// Начало серии и сброс по вводу человека хранит агрегатор. Возраст считаем
// и здесь: снимок --state мог быть взят перед самой границей 12 часов.
fn global_age(session: &Value, now: i64) -> i64 {
    number(session["agent"].get("extendStartedAt"))
        .filter(|&at| at > 0.0)
        .map_or(0, |at| now.saturating_sub(at as i64))
}

fn global_expired(session: &Value, now: i64) -> bool {
    session["agent"]["extendExpired"] == true || global_age(session, now) >= 12 * 3600
}

fn notify_due(session: &Value, now: i64) -> bool {
    session["live"] == true
        && matches!(session["vendor"].as_str().unwrap_or("").trim(), "" | "claude")
        && session["source"] != crate::state_source::LOCAL_LABEL
        && session["agent"]["extendNotified"] != true
        && global_age(session, now) >= 3 * 3600
        && !global_expired(session, now)
}

/// Кому продлевать кеш вместо сжатия: всё, кроме минут простоя. Один предикат
/// на таймер и на метку `autoExtend` для страницы.
///
/// Ручной таймер приоритетен. Если родство уже даёт право на точку,
/// глобальный бюджет не тратим: его истечение не отменяет прежние режимы.
pub fn extend_candidates(
    state: &Value,
    s: &Settings,
    window_host: &str,
    auto_extend: &Value,
    now: i64,
) -> HashMap<String, ExtendMode> {
    if !s.enabled {
        return HashMap::new();
    }
    let manual = manual_extend_ids(auto_extend, now);
    let stale = Stale { now_s: now as f64, ..s.stale.clone() };
    let global = if s.extend_all {
        crate::place_order::undimmed_ids(state, window_host, &stale)
    } else {
        HashSet::new()
    };
    let held = if s.extend || s.extend_parents {
        let mut h = if s.extend { under_live_ancestor(state, window_host, &stale) } else { HashSet::new() };
        if s.extend_parents {
            h.extend(over_working_descendant(state, window_host, &stale));
        }
        h
    } else {
        HashSet::new()
    };
    if held.is_empty() && manual.is_empty() && global.is_empty() {
        return HashMap::new();
    }
    state
        .get("sessions")
        .and_then(|v| v.as_array())
        .into_iter()
        .flatten()
        .filter(|session| skip_reason(session, window_host).is_none())
        .filter_map(|session| {
            let (id, context) = eligible_session(session)?;
            let mode = if manual.contains(id) {
                ExtendMode::Manual
            } else if flag_off(session) || !context.is_some_and(|c| c >= s.extend_threshold as f64) {
                return None;
            } else if held.contains(id) {
                ExtendMode::Family
            } else if global.contains(id) && !global_expired(session, now) {
                ExtendMode::Global
            } else {
                return None;
            };
            Some((id.to_string(), mode))
        })
        .collect()
}

/// Пометить в ответе агрегатора кандидатов на продление: страница по полю
/// `autoExtend` не кладёт сессию в набор `cache-warn` и передаёт список
/// менеджеру. Второго предиката на JS нет намеренно — разъехаться нечему.
pub fn mark_extend(state: &mut Value, config: &Value, snooze: &Value, auto_extend: &Value, now: i64) {
    let host = config.get("windowHost").and_then(|v| v.as_str()).unwrap_or("").trim();
    let candidates = extend_candidates(state, &settings_at(config, snooze, now), host, auto_extend, now);
    let Some(sessions) = state.get_mut("sessions").and_then(|v| v.as_array_mut()) else { return };
    for session in sessions {
        if session.get("id").and_then(|v| v.as_str()).is_some_and(|id| candidates.contains_key(id)) {
            session["autoExtend"] = Value::Bool(true);
        } else if let Some(obj) = session.as_object_mut() {
            // При немедленном пересчёте меток на кэше снятая запись обязана уйти.
            obj.remove("autoExtend");
        }
    }
}

/// Причина не слать сессии, которую иначе отправили бы. `None` — слать.
fn skip_reason(session: &Value, window_host: &str) -> Option<String> {
    if session.get("source").and_then(|v| v.as_str()) == Some(crate::state_source::LOCAL_LABEL) {
        return Some("local source".into());
    }
    let mine = norm_host(window_host);
    if mine.is_empty() {
        return Some("windowHost is not set".into());
    }
    let windows = windows_of(session);
    if windows.is_empty() {
        return Some("no window".into());
    }
    let host = |w: &Value| w.get("host").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let app = |w: &Value| w.get("app").and_then(|v| v.as_str()).unwrap_or("").to_lowercase();
    let here: Vec<&Value> = windows.iter().copied().filter(|w| norm_host(&host(w)) == mine).collect();
    if here.is_empty() {
        let elsewhere = host(windows[0]);
        return Some(if elsewhere.is_empty() {
            "window has no host".into()
        } else {
            format!("window is on {elsewhere}")
        });
    }
    if here.iter().any(|w| app(w).contains("wezterm")) {
        return None;
    }
    let other = app(here[0]);
    Some(if other.contains("windowsterminal") {
        "Windows Terminal, not WezTerm".into()
    } else if other.is_empty() {
        "terminal unknown, not WezTerm".into()
    } else {
        format!("{other} is not WezTerm")
    })
}

impl Memory {
    /// Шаги на этот такт.
    ///
    /// Сначала тихие фильтры — живость, состояние, контекст, окно времени,
    /// флаг сессии, уже обработанный простой, — и только потом причины
    /// пропуска: иначе журнал раз в час называл бы каждую сессию без окна,
    /// хотя слать ей и так было нечего.
    ///
    /// Пропуск закрывает простой сразу, отправка — нет: её закрывает исход
    /// ([`Memory::settle`]), потому что отказ `min-idle` повторяется на
    /// следующем такте.
    pub fn plan(
        &mut self,
        state: &Value,
        s: &Settings,
        window_host: &str,
        auto_extend: &Value,
        now: i64,
    ) -> Vec<Step> {
        self.done.retain(|_, cache_at| now - *cache_at < CACHE_TTL_SEC);
        self.dots.retain(|_, (cache_at, _)| now - *cache_at < CACHE_TTL_SEC);
        self.noted.retain(|(_, cache_at, _)| now - *cache_at < CACHE_TTL_SEC);
        let mut out = Vec::new();
        let Some(sessions) = state.get("sessions").and_then(|v| v.as_array()) else {
            return out;
        };
        let candidates = extend_candidates(state, s, window_host, auto_extend, now);
        for session in sessions {
            let Some((id, context_opt)) = eligible_session(session) else { continue };
            let candidate = candidates.get(id).copied();
            let is_manual = candidate == Some(ExtendMode::Manual);
            // Ручной `Auto extend` греет даже без `contextPct` (K3); автоматическим
            // веткам и `/compact` без доли контекста делать нечего.
            let context = match context_opt {
                Some(c) => c,
                None if is_manual => 0.0,
                None => continue,
            };
            // Часы — `cacheAt`, а не `updated`: idle-уведомление и хук `fail`
            // двигают `updated` без запроса к API (правило «Таймер кеша
            // промпта», docs/rules/list-rows.md).
            let Some(cache_at) = number(session.get("agent").and_then(|a| a.get("cacheAt"))).map(|f| f as i64)
            else {
                continue;
            };
            let idle = now - cache_at;
            let off = flag_off(session);
            if idle >= CACHE_TTL_SEC || (off && !is_manual) || self.done.get(id) == Some(&cache_at) {
                continue;
            }
            // Ниже `threshold` или при выключенном `autoCompact` — только точка:
            // ни отказ, ни погасший предок `/compact` такой сессии не приносят (K1).
            let compact_due = !off && context_opt.is_some_and(|c| c >= s.threshold as f64) && idle >= s.after * 60;
            let action = if let Some(mode) = candidate {
                // `/compact` не опережает `.`: пока точка не пробована, он
                // придержан и после `after`.
                let dot_due = idle >= s.min_idle(mode) * 60;
                let extend = Action::Extend(mode);
                match self.dots.get(id).filter(|(at, _)| *at == cache_at).map(|(_, hold)| *hold) {
                    None => dot_due.then_some(extend),
                    Some(None) if compact_due => Some(Action::Compact),
                    Some(None) => dot_due.then_some(extend),
                    Some(Some(until)) => (compact_due && now >= until).then_some(Action::Compact),
                }
            } else {
                compact_due.then_some(Action::Compact)
            };
            let Some(action) = action else { continue };
            let name = name_of(session, id);
            match skip_reason(session, window_host) {
                Some(reason) => {
                    self.done.insert(id.to_string(), cache_at);
                    out.push(Step::Skip { id: id.to_string(), name, reason });
                }
                None => out.push(Step::Send {
                    action,
                    source: session.get("source").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                    id: id.to_string(),
                    cache_at,
                    name,
                    context: context.round() as i64,
                    idle_min: idle / 60,
                }),
            }
        }
        // Точки вперёд: отправки идут подряд, и очередь из сжатий утащила бы
        // `.` за 56-ю минуту.
        out.sort_by_key(|step| !matches!(step, Step::Send { action: Action::Extend(_), .. }));
        out
    }

    /// Чем кончилась `.` за этот простой. Закрытую не повторяют, а `/compact`
    /// ждёт [`EXTEND_HOLD_SEC`]; незакрытая повторяется до `after`, а ниже
    /// `threshold`, где сжатия нет, — пока жив кеш.
    pub fn settle_extend(&mut self, id: &str, cache_at: i64, closed: bool, now: i64) {
        let hold = closed.then(|| now + EXTEND_HOLD_SEC);
        self.dots.insert(id.to_string(), (cache_at, hold));
    }

    /// Простой закрыт исходом отправки: больше в него не слать.
    pub fn settle(&mut self, id: &str, cache_at: i64) {
        self.done.insert(id.to_string(), cache_at);
    }

    /// Писали ли уже строку `what` за этот простой: повтор `min-idle` идёт
    /// каждую минуту, а в журнале ему место одно.
    pub fn note_once(&mut self, id: &str, cache_at: i64, what: &str) -> bool {
        self.noted.insert((id.to_string(), cache_at, what.to_string()))
    }

    #[cfg(test)]
    fn len(&self) -> usize {
        self.done.len() + self.dots.len() + self.noted.len()
    }
}

pub fn skip_line(name: &str, id: &str, reason: &str) -> String {
    format!("auto-compact: skipped {name} ({}): {reason}", short(id))
}

/// Исход `claude-wt session compact … --json`.
#[derive(Debug, Clone, PartialEq)]
pub struct Outcome {
    /// Закрыть ли простой. Не закрывают его только отказы из [`RETRIED`].
    pub settled: bool,
    /// Ключ строки журнала для [`Memory::note_once`].
    pub what: String,
    pub line: String,
}

/// Отказы, после которых простой остаётся открытым и следующий такт пробует
/// снова. `min-idle` — часы команды и пикера разошлись на секунды; `ssh` и
/// `state` — связь до окна или чтение состояния, то есть ничего не отправлено
/// и сессия тут ни при чём. Прочие отказы говорят о самой сессии (поле занято,
/// окна нет, флаг выключен) — повтор в тот же простой ничего не изменит.
const RETRIED: [&str; 3] = ["min-idle", "ssh", "state"];

/// Разобрать ответ команды. JSON — последняя строка, начинающаяся с `{`:
/// интерактивный шелл мог напечатать что-то своё раньше, а stderr команды
/// приклеен следом и с `{` не начинается.
///
/// Коды — конвенция claude-wt: 0 ok, 1 отказ, 2 не найдено, 3 исход
/// неизвестен. Третий закрывает простой так же, как успех: `/compact` мог
/// уже встать в поле, и повтор вслепую удвоил бы его.
pub fn outcome(name: &str, id: &str, code: Option<i32>, output: &str, detail: &str) -> Outcome {
    let Answer { json, reason, why } = answer(output);
    let who = format!("{name} ({})", short(id));
    match (code, json) {
        (Some(0), _) => Outcome {
            settled: true,
            what: "sent".into(),
            line: format!("auto-compact: sent /compact to {who}{detail}"),
        },
        (Some(3), _) => Outcome {
            settled: true,
            what: "unknown".into(),
            line: format!("auto-compact: {who}: outcome unknown, not retrying: {why}{detail}"),
        },
        (_, true) if RETRIED.contains(&reason.as_str()) => Outcome {
            settled: false,
            what: reason.clone(),
            line: format!("auto-compact: {who} refused: {why}{detail}; will retry until the cache expires"),
        },
        (_, true) => Outcome {
            settled: true,
            what: if reason.is_empty() { "refused".into() } else { reason.clone() },
            line: format!("auto-compact: {who} refused: {why}{detail}"),
        },
        (_, false) => {
            let (status, tail) = no_answer(code, output);
            Outcome {
                settled: true,
                what: "no-answer".into(),
                line: format!("auto-compact: {who}: {status}, no answer from claude-wt: {tail}{detail}"),
            }
        }
    }
}

/// Последняя строка вывода, начинающаяся с `{`, разобранная как JSON.
pub(crate) fn json_line(output: &str) -> Option<Value> {
    output
        .lines()
        .rev()
        .map(str::trim)
        .find(|l| l.starts_with('{'))
        .and_then(|l| serde_json::from_str(l).ok())
}

/// Разобранная JSON-строка ответа `claude-wt … --json`.
struct Answer {
    /// Был ли JSON вовсе.
    json: bool,
    reason: String,
    /// `reason` и `error` одной строкой — в журнал.
    why: String,
}

fn answer(output: &str) -> Answer {
    let json = json_line(output);
    let field = |k: &str| {
        json.as_ref()
            .and_then(|j| j.get(k))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string()
    };
    let (reason, error) = (field("reason"), field("error"));
    let why = [reason.as_str(), error.as_str()]
        .iter()
        .filter(|s| !s.is_empty())
        .copied()
        .collect::<Vec<_>>()
        .join(" ");
    Answer { json: json.is_some(), reason, why }
}

/// Чем кончилась команда без JSON: статус и хвост вывода для журнала.
pub(crate) fn no_answer(code: Option<i32>, output: &str) -> (String, String) {
    let status = code.map_or("killed by a signal".to_string(), |c| format!("exit {c}"));
    let tail = output.trim().lines().last().unwrap_or("").chars().take(200).collect();
    (status, tail)
}

/// Исход `claude-wt session extend … --json`. `settled` здесь — закрыта ли
/// точка: не повторяют ушедшую (0) и ту, про которую неизвестно (3 и ответ без
/// JSON, так же отвечает claude-wt без этой команды) — она могла встать в поле.
/// Отказ 1/2 значит «не набрано», и такт пробует снова, что бы ни стояло в
/// `reason` (до каких пор — см. [`Memory::settle_extend`]). `what` с префиксом:
/// строки `/compact` того же простоя глушиться не должны.
pub fn extend_outcome(name: &str, id: &str, code: Option<i32>, output: &str, detail: &str) -> Outcome {
    let Answer { json, reason, why } = answer(output);
    let who = format!("{name} ({})", short(id));
    let of = |settled: bool, what: &str, line: String| Outcome {
        settled,
        what: format!("extend-{what}"),
        line: format!("auto-compact: {line}{detail}"),
    };
    match (code, json) {
        (Some(0), _) => of(true, "sent", format!("sent . to {who}")),
        (Some(3), _) => of(true, "unknown", format!("{who}: extend outcome unknown, not retrying: {why}")),
        (Some(1 | 2), true) => Outcome {
            settled: false,
            what: format!("extend-{}", if reason.is_empty() { "refused" } else { &reason }),
            line: format!("auto-compact: {who} refused extend: {why}{detail}; will retry"),
        },
        _ => {
            let (status, tail) = no_answer(code, output);
            of(true, "no-answer", format!("{who}: {status}, no answer from claude-wt session extend: {tail}"))
        }
    }
}

pub fn now_sec() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Действует ли ещё глобальный режим: отправки идут подряд, каждая до десятков
/// секунд, и выключить его могли уже после плана. Конфиг не прочитался — не слать.
fn global_still_on(config: Result<Value, String>) -> bool {
    config.map(|c| settings_from(&c)).is_ok_and(|s| s.enabled && s.extend_all)
}

/// Один такт: свежий опрос, шаги, отправки.
fn tick(app: &tauri::AppHandle, memory: &mut Memory) {
    use tauri::Manager;
    // Битый конфиг — молча: о нём и так говорит статуслайн пикера.
    let Ok(config) = crate::load_config() else { return };
    let s = settings_from(&config);
    if !s.enabled {
        return;
    }
    let text = |k: &str| config.get(k).and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let (window_host, ssh_host) = (text("windowHost"), text("sshHost"));
    let Some(poller) = app.try_state::<crate::poller::Poller>() else { return };
    // Свежий опрос, а не снимок: на скрытом пикере снимок отстаёт до восьми
    // минут, а запас до конца кэша — две.
    let state = poller.fresh_state("auto-compact");
    // Настройки заново — после опроса: отложить или поставить `Auto extend` могли,
    // пока он шёл. Нет файла или он битый — как без записей.
    let snooze = crate::load_json("snooze.json").unwrap_or_default();
    let auto_extend = crate::load_json("auto-extend.json").unwrap_or_default();
    let now = now_sec();
    let mut global_attempts = HashSet::new();
    for step in memory.plan(&state, &settings_at(&config, &snooze, now), &window_host, &auto_extend, now) {
        match step {
            Step::Skip { id, name, reason } => ccfzf_log!("{}", skip_line(&name, &id, &reason)),
            Step::Send { action, source, id, cache_at, name, context, idle_min } => {
                // Отправки идут подряд, и каждая держит поток до десятков
                // секунд: последняя в очереди могла уже выйти за час.
                if now_sec() - cache_at >= CACHE_TTL_SEC {
                    memory.settle(&id, cache_at);
                    ccfzf_log!("{}", skip_line(&name, &id, "the cache expired before its turn"));
                    continue;
                }
                // Строка без `source` — старый ответ одного источника: адрес у
                // него тот же, каким страница шлёт комментарий.
                let label = if source.is_empty() { ssh_host.clone() } else { source };
                let src = crate::state_source::Source::from_label(&label);
                let detail = format!(", context {context}%, idle {idle_min}m");
                if action == Action::Extend(ExtendMode::Global) {
                    if !global_still_on(crate::load_config()) {
                        continue;
                    }
                    global_attempts.insert(id.clone());
                }
                let sent = match action {
                    Action::Compact => crate::state_source::run_compact(&src, &id, s.after),
                    Action::Extend(mode) => crate::state_source::run_extend(&src, &id, s.min_idle(mode), mode),
                };
                match sent {
                    Ok((code, output)) => {
                        let o = match action {
                            Action::Compact => outcome(&name, &id, code, &output, &detail),
                            Action::Extend(_) => extend_outcome(&name, &id, code, &output, &detail),
                        };
                        match action {
                            Action::Compact if o.settled => memory.settle(&id, cache_at),
                            Action::Compact => {}
                            Action::Extend(_) => memory.settle_extend(&id, cache_at, o.settled, now_sec()),
                        }
                        if memory.note_once(&id, cache_at, &o.what) {
                            ccfzf_log!("{}", o.line);
                        }
                    }
                    Err(e) => {
                        // ssh не запустился — точка заведомо не набрана.
                        let what = if matches!(action, Action::Extend(_)) {
                            memory.settle_extend(&id, cache_at, false, now_sec());
                            "extend-error"
                        } else {
                            "error"
                        };
                        if memory.note_once(&id, cache_at, what) {
                            ccfzf_log!("auto-compact: cannot send to {name} ({}): {e}", short(&id));
                        }
                    }
                }
            }
        }
    }

    // Обычная глобальная точка проверяет уведомление сама. В остальные
    // минуты, в том числе при snooze, проверяем его без ввода в окно.
    // Отказ не запоминаем: на следующем такте повторим, дедупликация у ccfzf.
    if s.extend_all {
        for row in state["sessions"].as_array().into_iter().flatten() {
            let Some(id) = row["id"].as_str() else { continue };
            if !notify_due(row, now_sec()) || !global_attempts.insert(id.to_string()) {
                continue;
            }
            // Каждое уведомление — свой ssh: режим могли выключить на прошлом.
            if !global_still_on(crate::load_config()) {
                break;
            }
            let label = row["source"].as_str().filter(|v| !v.is_empty()).unwrap_or(&ssh_host);
            let src = crate::state_source::Source::from_label(label);
            match crate::state_source::run_extend_notify(&src, id) {
                Ok((Some(0), _)) => {}
                Ok((code, _)) => ccfzf_log!("global extend: notify {} exited {code:?}", short(id)),
                Err(e) => ccfzf_log!("global extend: cannot notify {}: {e}", short(id)),
            }
        }
    }
}

/// Поток таймера: раз в минуту, независимо от бэкоффа поллера.
pub fn start(app: tauri::AppHandle) {
    let spawned = std::thread::Builder::new()
        .name("auto-compact".into())
        .spawn(move || {
            let mut memory = Memory::default();
            loop {
                // Спит остаток минуты, а не минуту после работы: опрос и
                // отправки занимают секунды, и при `after: 59` окно в одну
                // минуту дрейфующий такт мог бы перешагнуть целиком.
                let started = std::time::Instant::now();
                tick(&app, &mut memory);
                std::thread::sleep(TICK.saturating_sub(started.elapsed()).max(std::time::Duration::from_secs(1)));
            }
        });
    if let Err(e) = spawned {
        ccfzf_log!("auto-compact: cannot start the timer: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const NOW: i64 = 1_800_000_000;
    const ID: &str = "b5a54ce3-a022-4c9a-aa91-e306d75bdc76";

    fn on() -> Settings {
        Settings {
            enabled: true,
            threshold: 16,
            after: 58,
            extend: false,
            extend_parents: false,
            extend_all: false,
            extend_after: 52,
            extend_threshold: 10,
            stale: Stale { enabled: true, session_hours: 2.0, compact_minutes: 10.0, ..Stale::default() },
        }
    }

    /// Сессия, которой положено получить `/compact`; `patch` правит поля
    /// верхнего уровня и `agent` поверх умолчаний.
    fn session(patch: Value) -> Value {
        let mut s = json!({
            "id": ID,
            "title": "work",
            "live": true,
            "source": "remote-host",
            "agent": {"state": "idle", "contextPct": 20, "cacheAt": NOW - 58 * 60},
            "window": {"host": "this-host", "app": "wezterm-gui.exe"},
        });
        for (k, v) in patch.as_object().unwrap() {
            if k == "agent" {
                for (ak, av) in v.as_object().unwrap() {
                    s["agent"][ak] = av.clone();
                }
            } else {
                s[k] = v.clone();
            }
        }
        s
    }

    const EXTEND_AUTO: Action = Action::Extend(ExtendMode::Family);
    const EXTEND_FORCE: Action = Action::Extend(ExtendMode::Manual);

    fn plan(sessions: Vec<Value>) -> Vec<Step> {
        Memory::default().plan(&json!({"sessions": sessions}), &on(), "this-host", &Value::Null, NOW)
    }

    fn sent(steps: &[Step]) -> bool {
        matches!(steps, [Step::Send { .. }])
    }

    fn skipped(steps: &[Step]) -> Option<String> {
        match steps {
            [Step::Skip { reason, .. }] => Some(reason.clone()),
            _ => None,
        }
    }

    #[test]
    fn podkhodyashchaya_sessiya_poluchaet_compact() {
        assert_eq!(
            plan(vec![session(json!({}))]),
            vec![Step::Send {
                action: Action::Compact,
                source: "remote-host".into(),
                id: ID.into(),
                cache_at: NOW - 58 * 60,
                name: "work".into(),
                context: 20,
                idle_min: 58,
            }]
        );
    }

    #[test]
    fn review_tozhe_prostoy_a_rabota_i_vopros_net() {
        assert!(sent(&plan(vec![session(json!({"agent": {"state": "review"}}))])));
        for busy in ["active", "question", "waiting"] {
            assert!(plan(vec![session(json!({"agent": {"state": busy}}))]).is_empty(), "{busy} не трогаем");
        }
    }

    #[test]
    fn malo_konteksta_molchit() {
        assert!(plan(vec![session(json!({"agent": {"contextPct": 15}}))]).is_empty());
        assert!(sent(&plan(vec![session(json!({"agent": {"contextPct": 16}}))])), "порог включительно");
    }

    #[test]
    fn granitsy_prostoya() {
        let at = |idle: i64| plan(vec![session(json!({"agent": {"cacheAt": NOW - idle}}))]);
        assert!(at(58 * 60 - 1).is_empty(), "раньше 58-й минуты рано");
        assert!(sent(&at(58 * 60)));
        assert!(sent(&at(3599)));
        assert!(at(3600).is_empty(), "после часа кэш мёртв, сжатие не дешевле");
    }

    #[test]
    fn bez_cache_at_ne_kandidat() {
        // После `/compact` метки нет: граница сжатия закрывает её поиск.
        let mut s = session(json!({}));
        s["agent"].as_object_mut().unwrap().remove("cacheAt");
        assert!(plan(vec![s]).is_empty());
    }

    #[test]
    fn vyklyuchennyy_flag_molchit() {
        assert!(plan(vec![session(json!({"autoCompact": false}))]).is_empty());
        assert!(sent(&plan(vec![session(json!({"autoCompact": true}))])));
    }

    #[test]
    fn ne_zhivaya_molchit() {
        assert!(plan(vec![session(json!({"live": false}))]).is_empty());
    }

    #[test]
    fn odin_raz_za_prostoy() {
        let mut m = Memory::default();
        let state = json!({"sessions": [session(json!({}))]});
        assert!(sent(&m.plan(&state, &on(), "this-host", &Value::Null, NOW)));
        // Без исхода простой не закрыт: отказ min-idle повторяется.
        assert!(sent(&m.plan(&state, &on(), "this-host", &Value::Null, NOW)));
        m.settle(ID, NOW - 58 * 60);
        assert!(m.plan(&state, &on(), "this-host", &Value::Null, NOW).is_empty());
        // Новый ответ агента — новый простой: через полминуты он тоже дожил
        // до 58-й минуты.
        let next = json!({"sessions": [session(json!({"agent": {"cacheAt": NOW - 58 * 60 + 30}}))]});
        assert!(sent(&m.plan(&next, &on(), "this-host", &Value::Null, NOW + 30)));
    }

    #[test]
    fn propusk_tozhe_odin_raz() {
        let mut m = Memory::default();
        let state = json!({"sessions": [session(json!({"window": {"host": "this-host", "app": "WindowsTerminal.exe"}}))]});
        assert_eq!(
            skipped(&m.plan(&state, &on(), "this-host", &Value::Null, NOW)).as_deref(),
            Some("Windows Terminal, not WezTerm")
        );
        assert!(m.plan(&state, &on(), "this-host", &Value::Null, NOW).is_empty());
    }

    #[test]
    fn tikhie_filtry_ran_she_propuska() {
        // Слать было нечего — значит, и называть причину незачем.
        let s = session(json!({"agent": {"contextPct": 5}, "window": {"host": "this-host", "app": "WindowsTerminal.exe"}}));
        assert!(plan(vec![s]).is_empty());
    }

    #[test]
    fn okno_ishchetsya_v_windows() {
        let s = session(json!({
            "window": {"host": "other-host", "app": "wezterm-gui.exe"},
            "windows": [
                {"host": "other-host", "app": "wezterm-gui.exe"},
                {"host": "This-Host", "app": "wezterm-gui.exe"},
            ],
        }));
        assert!(sent(&plan(vec![s])));
    }

    /// Codex-строка, у которой есть всё остальное (простой, контекст,
    /// `cacheAt`, окно здесь), не получает `/compact` и не пишет отказ в
    /// журнал; та же строка без `vendor` — получает.
    #[test]
    fn codex_ne_kandidat() {
        assert!(plan(vec![session(json!({"vendor": "codex"}))]).is_empty());
        assert!(plan(vec![session(json!({"vendor": "agy"}))]).is_empty());
        // Неизвестный вендор и значение с пробелами — тоже не Claude.
        assert!(plan(vec![session(json!({"vendor": "gemini"}))]).is_empty());
        assert!(plan(vec![session(json!({"vendor": " codex "}))]).is_empty());
        assert!(sent(&plan(vec![session(json!({"vendor": "claude"}))])));
        assert!(sent(&plan(vec![session(json!({"vendor": ""}))])));
        assert!(sent(&plan(vec![session(json!({}))])));
    }

    #[test]
    fn prichiny_propuska() {
        assert_eq!(skipped(&plan(vec![session(json!({"window": null}))])).as_deref(), Some("no window"));
        assert_eq!(
            skipped(&plan(vec![session(json!({"window": {"host": "other-host", "app": "wezterm-gui.exe"}}))])).as_deref(),
            Some("window is on other-host")
        );
        assert_eq!(skipped(&plan(vec![session(json!({"source": "local"}))])).as_deref(), Some("local source"));
        let steps = Memory::default().plan(&json!({"sessions": [session(json!({}))]}), &on(), " ", &Value::Null, NOW);
        assert_eq!(skipped(&steps).as_deref(), Some("windowHost is not set"));
    }

    #[test]
    fn nastroyki_s_musorom_berut_umolchaniya() {
        let base = |enabled, threshold, after| Settings { enabled, threshold, after, ..settings_from(&Value::Null) };
        assert_eq!(settings_from(&Value::Null), Settings { enabled: false, ..on() });
        assert_eq!(
            settings_from(&json!({"autoCompact": {"enabled": "yes", "threshold": "x", "after": 75}})),
            base(false, 16, 58)
        );
        assert_eq!(
            settings_from(&json!({"autoCompact": {"enabled": true, "threshold": 30, "after": "50"}})),
            base(true, 30, 50)
        );
        for bad in [json!(0), json!(101), json!(16.5)] {
            assert_eq!(settings_from(&json!({"autoCompact": {"threshold": bad}})).threshold, 16);
        }
        for bad in [json!(0), json!(60), json!(58.5)] {
            assert_eq!(settings_from(&json!({"autoCompact": {"after": bad}})).after, 58);
        }
    }

    #[test]
    fn pamyat_chistitsya() {
        let mut m = Memory::default();
        m.settle(ID, NOW - 58 * 60);
        assert!(m.note_once(ID, NOW - 58 * 60, "sent"));
        assert!(!m.note_once(ID, NOW - 58 * 60, "sent"), "вторая такая же строка не пишется");
        m.settle_extend(ID, NOW - 58 * 60, true, NOW);
        m.plan(&json!({"sessions": []}), &on(), "this-host", &Value::Null, NOW + 3600);
        assert_eq!(m.len(), 0);
    }

    #[test]
    fn iskhod_komandy() {
        let o = outcome("work", ID, Some(0), "{\"code\":0,\"result\":\"sent\"}\n", ", context 20%");
        assert!(o.settled);
        assert!(o.line.contains("sent /compact to work (b5a54ce3), context 20%"), "{}", o.line);

        let o = outcome(
            "work",
            ID,
            Some(1),
            "noise\n{\"code\":1,\"result\":\"refused\",\"reason\":\"input-busy\",\"error\":\"field not empty\"}\nclaude-wt: field not empty",
            "",
        );
        assert!(o.settled);
        assert_eq!(o.what, "input-busy");
        assert!(o.line.contains("refused: input-busy field not empty"), "{}", o.line);

        let o = outcome("work", ID, Some(1), "{\"code\":1,\"reason\":\"min-idle\",\"error\":\"idle 57m\"}", "");
        assert!(!o.settled, "min-idle повторяется на следующем такте");
        for retried in ["ssh", "state"] {
            let o = outcome("work", ID, Some(1), &format!("{{\"code\":1,\"reason\":\"{retried}\"}}"), "");
            assert!(!o.settled, "{retried}: ничего не отправлено, повтор на следующем такте");
            assert_eq!(o.what, retried, "строка журнала — раз за простой на причину");
        }
        let o = outcome("work", ID, Some(2), "{\"code\":2,\"reason\":\"no-window\"}", "");
        assert!(o.settled, "окна нет — в этот простой его и не будет");

        let o = outcome("work", ID, Some(3), "{\"code\":3,\"error\":\"ssh dropped\"}", "");
        assert!(o.settled, "исход неизвестен — не повторять");
        assert!(o.line.contains("outcome unknown"));

        let o = outcome("work", ID, Some(255), "", "");
        assert!(o.settled);
        assert!(o.line.contains("exit 255"), "{}", o.line);
    }

    #[test]
    fn iskhod_prodleniya() {
        let of = |code: Option<i32>, out: &str| extend_outcome("work", ID, code, out, ", context 20%");

        let o = of(Some(0), "{\"code\":0,\"result\":\"sent\"}\n");
        assert!(o.settled);
        assert_eq!(o.what, "extend-sent");
        assert!(o.line.contains("sent . to work (b5a54ce3), context 20%"), "{}", o.line);

        let o = of(Some(3), "{\"code\":3,\"error\":\"ssh dropped\"}");
        assert!(o.settled, "исход неизвестен — не повторять");
        assert_eq!(o.what, "extend-unknown");
        assert!(o.line.contains("outcome unknown, not retrying: ssh dropped"), "{}", o.line);

        for (code, reason) in [(1, "min-idle"), (1, "input-busy"), (1, "disabled"), (1, "not-claude"), (2, "no-window")] {
            let o = of(Some(code), &format!("noise\n{{\"code\":{code},\"reason\":\"{reason}\"}}\nclaude-wt: no"));
            assert!(!o.settled, "{reason}: точка не ушла — простой не закрыт");
            assert_eq!(o.what, format!("extend-{reason}"), "строка журнала — раз за простой на причину");
            assert!(o.line.contains(&format!("refused extend: {reason}")), "{}", o.line);
        }

        // Старый claude-wt без команды: текст вместо JSON.
        for (code, out, status) in [
            (Some(1), "claude-wt: unknown command: session extend", "exit 1"),
            (Some(255), "", "exit 255"),
            (None, "", "killed by a signal"),
        ] {
            let o = of(code, out);
            assert!(o.settled, "{status}: точка могла встать в поле — не повторять");
            assert_eq!(o.what, "extend-no-answer");
            assert!(o.line.contains(status) && o.line.contains("session extend"), "{}", o.line);
        }
    }

    /// Сухой прогон по живому ответу агрегатора, без отправки:
    /// `AUTO_COMPACT_STATE=<дамп ccfzf --state> AUTO_COMPACT_HOST=<windowHost>
    /// cargo test dry_run_from_env -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn dry_run_from_env() {
        let path = std::env::var("AUTO_COMPACT_STATE").expect("AUTO_COMPACT_STATE");
        let host = std::env::var("AUTO_COMPACT_HOST").unwrap_or_default();
        let state: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let now = now_sec();
        let mut wide = on();
        // Окно шире настоящего — увидеть, кто попал бы в ближайший час.
        wide.after = 1;
        for step in Memory::default().plan(&state, &wide, &host, &Value::Null, now) {
            println!("{step:?}");
        }
    }

    const HEAD: &str = "0f8e7d6c-1111-4222-8333-944455566677";
    const OTHER: &str = "1a2b3c4d-5555-4666-8777-888899990000";
    const MIN: i64 = 60;

    fn on_extend() -> Settings {
        Settings { extend: true, ..on() }
    }

    /// Head ребёнка: свежий и сам под сжатие не попадает (мало контекста).
    fn head(patch: Value) -> Value {
        let mut h = session(patch);
        h["id"] = json!(HEAD);
        h["title"] = json!("boss");
        h["agent"]["contextPct"] = json!(5);
        h["agent"]["cacheAt"] = json!(NOW - 60);
        if h["agent"]["updated"].is_null() {
            h["agent"]["updated"] = json!(NOW - 60);
        }
        h
    }

    fn kid(idle: i64, patch: Value) -> Value {
        let mut k = session(patch);
        k["headId"] = json!(HEAD);
        k["agent"]["cacheAt"] = json!(NOW - idle);
        k
    }

    fn family(idle: i64) -> Value {
        json!({"sessions": [head(json!({})), kid(idle, json!({}))]})
    }

    fn actions(steps: &[Step]) -> Vec<Action> {
        steps
            .iter()
            .filter_map(|s| match s {
                Step::Send { action, .. } => Some(*action),
                _ => None,
            })
            .collect()
    }

    /// Что таймер сделает на `now` с этой памятью и этими настройками.
    fn at(m: &mut Memory, state: &Value, s: &Settings, now: i64) -> Vec<Action> {
        actions(&m.plan(state, s, "this-host", &Value::Null, now))
    }

    fn fresh(state: &Value, s: &Settings) -> Vec<Action> {
        at(&mut Memory::default(), state, s, NOW)
    }

    #[test]
    fn nastroyki_prodleniya() {
        let d = settings_from(&Value::Null);
        assert_eq!((d.extend, d.extend_after), (false, 52));
        let of = |v: Value| settings_from(&json!({"autoCompact": v}));
        for bad in [json!(0), json!(56), json!(52.5)] {
            assert_eq!(of(json!({"extendAfter": bad})).extend_after, 52);
        }
        assert_eq!(of(json!({"extendAfter": "50"})).extend_after, 50);
        assert!(!of(json!({"extend": "true"})).extend, "включает только явное true");
        assert!(of(json!({"extend": true})).extend);
        let stale = settings_from(&json!({"stale": {"enabled": false, "sessionHours": 3}})).stale;
        assert!(stale.enabled, "галка dim stale продление не выключает");
        assert_eq!(stale.session_hours, 3.0);
    }

    #[test]
    fn rebyonok_poluchaet_tochku_na_52() {
        assert!(fresh(&family(52 * MIN - 1), &on_extend()).is_empty());
        let steps = Memory::default().plan(&family(52 * MIN), &on_extend(), "this-host", &Value::Null, NOW);
        assert!(
            matches!(steps.as_slice(), [Step::Send { action: Action::Extend(ExtendMode::Family), idle_min: 52, .. }]),
            "{steps:?}"
        );
    }

    #[test]
    fn vyklyuchennoe_prodlenie() {
        assert!(fresh(&family(52 * MIN), &on()).is_empty());
        assert_eq!(fresh(&family(58 * MIN), &on()), [Action::Compact]);
    }

    #[test]
    fn ne_kandidat_idyot_prezhnim_putyom() {
        let stale_head = head(json!({"agent": {"updated": NOW - 3 * 3600}}));
        let cases = [
            ("head погас", stale_head, json!({})),
            ("мало контекста", head(json!({})), json!({"agent": {"contextPct": 9}})),
            ("флаг выключен", head(json!({})), json!({"autoCompact": false})),
            ("окно не здесь", head(json!({})), json!({"window": {"host": "other-host", "app": "wezterm-gui.exe"}})),
            ("codex", head(json!({})), json!({"vendor": "codex"})),
            ("ждёт ответа", head(json!({})), json!({"agent": {"state": "question"}})),
        ];
        for (what, boss, patch) in cases {
            let state = json!({"sessions": [boss, kid(52 * MIN, patch)]});
            assert!(extend_candidates(&state, &on_extend(), "this-host", &Value::Null, NOW).is_empty(), "{what}");
            assert!(fresh(&state, &on_extend()).is_empty(), "{what}: на 52-й тихо");
        }
        let state = family(52 * MIN);
        assert!(extend_candidates(&state, &on_extend(), "this-host", &Value::Null, NOW).contains_key(ID));
        assert!(
            extend_candidates(&state, &Settings { enabled: false, ..on_extend() }, "this-host", &Value::Null, NOW)
                .is_empty()
        );
    }

    /// Отложенный head тускл в списке — и детей тёплыми не держит.
    #[test]
    fn otlozhennyy_predok_ne_derzhit() {
        let config = json!({"autoCompact": {"enabled": true, "extend": true}});
        let snoozed = |id: &str, until: i64| settings_at(&config, &json!({"active": {id: until}}), NOW);
        let held = |state: &Value, s: &Settings| extend_candidates(state, s, "this-host", &Value::Null, NOW).contains_key(ID);

        let s = snoozed(HEAD, NOW + MIN);
        assert!(!held(&family(52 * MIN), &s), "head отложен");
        assert!(fresh(&family(52 * MIN), &s).is_empty(), "на 52-й тихо");
        assert_eq!(fresh(&family(58 * MIN), &s), [Action::Compact]);

        assert!(held(&family(52 * MIN), &snoozed(HEAD, NOW - 1)), "срок истёк");
        assert!(held(&family(52 * MIN), &settings_at(&config, &Value::Null, NOW)), "без snooze.json");

        let mut boss = head(json!({}));
        boss["headId"] = json!(OTHER);
        let mut grand = head(json!({}));
        grand["id"] = json!(OTHER);
        let three = json!({"sessions": [grand, boss, kid(52 * MIN, json!({}))]});
        assert!(held(&three, &settings_at(&config, &Value::Null, NOW)));
        assert!(!held(&three, &snoozed(OTHER, NOW + MIN)), "отложен дед");
        assert!(!held(&three, &snoozed(HEAD, NOW + MIN)), "отложен head, свежий дед не держит");
    }

    #[test]
    fn compact_ne_operezhaet_tochku() {
        let s = Settings { after: 30, ..on_extend() };
        assert!(fresh(&family(30 * MIN), &s).is_empty());
        assert!(fresh(&family(51 * MIN), &s).is_empty());
        assert_eq!(fresh(&family(52 * MIN), &s), [EXTEND_AUTO]);
    }

    #[test]
    fn ne_ushla_povtor_potom_compact() {
        let state = family(52 * MIN);
        let cache_at = NOW - 52 * MIN;
        let mut m = Memory::default();
        assert_eq!(at(&mut m, &state, &on_extend(), NOW), [EXTEND_AUTO]);
        m.settle_extend(ID, cache_at, false, NOW);
        assert_eq!(at(&mut m, &state, &on_extend(), NOW + MIN), [EXTEND_AUTO], "повтор");
        assert_eq!(at(&mut m, &state, &on_extend(), NOW + 6 * MIN), [Action::Compact]);
        let early = Settings { after: 30, ..on_extend() };
        assert_eq!(at(&mut m, &state, &early, NOW + MIN), [Action::Compact]);
    }

    #[test]
    fn ushla_zakryvaet_prodlenie() {
        let state = family(52 * MIN);
        let mut m = Memory::default();
        m.settle_extend(ID, NOW - 52 * MIN, true, NOW);
        assert!(at(&mut m, &state, &on_extend(), NOW + MIN).is_empty());
        assert_eq!(
            at(&mut m, &state, &on_extend(), NOW + 6 * MIN),
            [Action::Compact],
            "cacheAt не сдвинулся — кеш не продлён, простой для compact открыт"
        );
        let early = Settings { after: 30, ..on_extend() };
        assert!(at(&mut m, &state, &early, NOW + 119).is_empty(), "придержка после точки");
        assert_eq!(at(&mut m, &state, &early, NOW + 120), [Action::Compact]);
    }

    #[test]
    fn novyy_cache_at_novyy_period() {
        let mut m = Memory::default();
        m.settle_extend(ID, NOW - 52 * MIN, true, NOW);
        let next = family(52 * MIN - 100);
        assert_eq!(at(&mut m, &next, &on_extend(), NOW + 100), [EXTEND_AUTO]);
    }

    #[test]
    fn zakrytyy_compact_glushit_i_tochku() {
        let mut m = Memory::default();
        m.settle(ID, NOW - 52 * MIN);
        assert!(at(&mut m, &family(52 * MIN), &on_extend(), NOW).is_empty());
    }

    #[test]
    fn nastroyki_poroga_prodleniya() {
        let of = |v: Value| settings_from(&json!({"autoCompact": {"extendThreshold": v}})).extend_threshold;
        assert_eq!(settings_from(&Value::Null).extend_threshold, 10);
        for bad in [json!(0), json!(101), json!(10.5), json!("x")] {
            assert_eq!(of(bad), 10);
        }
        assert_eq!((of(json!(1)), of(json!("40")), of(json!(100))), (1, 40, 100));
    }

    /// Ребёнок с контекстом между порогами: продлевать есть смысл, сжимать — нет.
    fn small(idle: i64) -> Value {
        json!({"sessions": [head(json!({})), kid(idle, json!({"agent": {"contextPct": 14}}))]})
    }

    #[test]
    fn mezhdu_porogami_tochka() {
        assert!(fresh(&small(52 * MIN - 1), &on_extend()).is_empty());
        assert_eq!(fresh(&small(52 * MIN), &on_extend()), [EXTEND_AUTO]);
        assert_eq!(fresh(&small(58 * MIN), &on_extend()), [EXTEND_AUTO], "на 58-й без /compact");
        assert!(
            extend_candidates(&small(MIN), &on_extend(), "this-host", &Value::Null, NOW).contains_key(ID),
            "метка autoExtend"
        );
        let alone = json!({"sessions": [kid(58 * MIN, json!({"agent": {"contextPct": 14}}))]});
        assert!(fresh(&alone, &on_extend()).is_empty(), "без живого предка ничего");
        assert!(fresh(&small(58 * MIN), &on()).is_empty(), "продление выключено");
    }

    #[test]
    fn mezhdu_porogami_otkaz_tochki_bez_compact() {
        let cache_at = NOW - 52 * MIN;
        for s in [on_extend(), Settings { after: 30, ..on_extend() }] {
            let mut m = Memory::default();
            m.settle_extend(ID, cache_at, false, NOW);
            assert_eq!(at(&mut m, &small(52 * MIN), &s, NOW + MIN), [EXTEND_AUTO], "повтор");
            assert_eq!(at(&mut m, &small(52 * MIN), &s, NOW + 6 * MIN), [EXTEND_AUTO], "и после after");
        }
    }

    #[test]
    fn mezhdu_porogami_posle_tochki_bez_compact() {
        let early = Settings { after: 30, ..on_extend() };
        let mut m = Memory::default();
        m.settle_extend(ID, NOW - 52 * MIN, true, NOW);
        assert!(at(&mut m, &small(52 * MIN), &early, NOW + EXTEND_HOLD_SEC).is_empty());
        assert!(at(&mut m, &small(52 * MIN), &on_extend(), NOW + 6 * MIN).is_empty());
        // Предок погас — точка пропадает, а сжатие не приходит ей на смену.
        let stale_head = head(json!({"agent": {"updated": NOW - 3 * 3600}}));
        let orphan = json!({"sessions": [stale_head, kid(58 * MIN, json!({"agent": {"contextPct": 14}}))]});
        assert!(at(&mut m, &orphan, &on_extend(), NOW).is_empty());
        assert!(fresh(&orphan, &on_extend()).is_empty());
    }

    /// Строк Skip между порогами не бывает: раньше эти сессии молчали.
    #[test]
    fn mezhdu_porogami_bez_propuskov() {
        let patch = json!({"agent": {"contextPct": 14}, "window": {"host": "this-host", "app": "WindowsTerminal.exe"}});
        for sessions in [vec![head(json!({})), kid(58 * MIN, patch.clone())], vec![kid(58 * MIN, patch)]] {
            assert!(plan(sessions.clone()).is_empty());
            let state = json!({"sessions": sessions});
            assert!(Memory::default().plan(&state, &on_extend(), "this-host", &Value::Null, NOW).is_empty());
        }
    }

    #[test]
    fn porog_prodleniya_vyshe_poroga_compact() {
        let s = Settings { extend_threshold: 30, ..on_extend() };
        assert!(fresh(&family(52 * MIN), &s).is_empty(), "20% ниже порога продления");
        assert_eq!(fresh(&family(58 * MIN), &s), [Action::Compact]);
    }

    #[test]
    fn metka_tolko_u_kandidata() {
        let config = json!({"windowHost": "this-host", "autoCompact": {"enabled": true, "extend": true}});
        let mut state = family(10 * MIN);
        mark_extend(&mut state, &config, &Value::Null, &Value::Null, NOW);
        assert_eq!(state["sessions"][1]["autoExtend"], json!(true), "минуты простоя не спрашиваются");
        assert!(state["sessions"][0].get("autoExtend").is_none(), "head сам не ребёнок");

        let mut off = family(10 * MIN);
        mark_extend(
            &mut off,
            &json!({"windowHost": "this-host", "autoCompact": {"enabled": true}}),
            &Value::Null,
            &Value::Null,
            NOW,
        );
        assert_eq!(off, family(10 * MIN));

        let mut snoozed = family(10 * MIN);
        mark_extend(&mut snoozed, &config, &json!({"active": {HEAD: NOW + MIN}}), &Value::Null, NOW);
        assert_eq!(snoozed, family(10 * MIN), "отложенный head метки не даёт");
    }

    /// Забытый вызов молчит: таймер работает, а кнопка продлеваемой мигает.
    #[test]
    fn poller_stavit_metku() {
        let poller = include_str!("poller.rs");
        assert!(poller.contains("auto_compact::mark_extend"));
        assert!(poller.contains("auto-extend.json"), "поллер не читает auto-extend.json");
        // Таймер без snooze и auto-extend тоже молчит: берём код без тестов.
        let code = include_str!("auto_compact.rs").split("mod tests {").next().unwrap();
        assert!(code.contains("&settings_at(&config, &snooze, now)"), "таймер не знает про snooze");
        assert!(code.contains("auto-extend.json"), "таймер не читает auto-extend.json");
    }

    #[test]
    fn tochki_ranshe_compact() {
        let mut plain = session(json!({}));
        plain["id"] = json!(OTHER);
        let state = json!({"sessions": [plain, head(json!({})), kid(52 * MIN, json!({}))]});
        assert_eq!(fresh(&state, &on_extend()), [EXTEND_AUTO, Action::Compact]);
    }

    fn on_parents() -> Settings {
        Settings { extend_parents: true, ..on() }
    }

    /// Head простаивает с контекстом, ребёнок в состоянии `state` и сам под
    /// `.` и `/compact` не попадает (кеш свежий).
    fn waiting_head(idle: i64, state: &str) -> Value {
        let mut boss = head(json!({}));
        boss["agent"]["contextPct"] = json!(16);
        boss["agent"]["cacheAt"] = json!(NOW - idle);
        json!({"sessions": [boss, kid(60, json!({"agent": {"state": state, "updated": NOW - 60}}))]})
    }

    #[test]
    fn nastroyki_roditeley() {
        let of = |v: Value| settings_from(&json!({"autoCompact": {"extendParents": v}})).extend_parents;
        assert!(!settings_from(&Value::Null).extend_parents);
        assert!(!of(json!("true")), "включает только явное true");
        assert!(of(json!(true)));
    }

    #[test]
    fn head_greetsya_poka_rebyonok_rabotaet() {
        let state = waiting_head(52 * MIN, "active");
        let steps = Memory::default().plan(&state, &on_parents(), "this-host", &Value::Null, NOW);
        assert!(
            matches!(steps.as_slice(), [Step::Send { action: Action::Extend(ExtendMode::Family), id, .. }] if id == HEAD),
            "{steps:?}"
        );
        // Только детская галка head не греет.
        assert!(!extend_candidates(&state, &on_extend(), "this-host", &Value::Null, NOW).contains_key(HEAD));
        assert_eq!(fresh(&waiting_head(58 * MIN, "active"), &on_extend()), [Action::Compact]);
    }

    #[test]
    fn galka_roditeley_detey_ne_greet() {
        assert!(fresh(&family(52 * MIN), &on_parents()).is_empty());
        let steps = Memory::default().plan(&family(58 * MIN), &on_parents(), "this-host", &Value::Null, NOW);
        assert!(
            matches!(steps.as_slice(), [Step::Send { action: Action::Compact, id, .. }] if id == ID),
            "{steps:?}"
        );
    }

    #[test]
    fn rebyonok_zakonchil_head_szhimaetsya() {
        assert_eq!(fresh(&waiting_head(58 * MIN, "idle"), &on_parents()), [Action::Compact]);
    }

    #[test]
    fn metka_u_head() {
        let config = json!({"windowHost": "this-host", "autoCompact": {"enabled": true, "extendParents": true}});
        let mut state = waiting_head(10 * MIN, "active");
        mark_extend(&mut state, &config, &Value::Null, &Value::Null, NOW);
        assert_eq!(state["sessions"][0]["autoExtend"], json!(true));
        assert!(state["sessions"][1].get("autoExtend").is_none(), "ребёнок по этой галке не греется");
    }

    // ── Ручной force Auto extend (auto-extend.json) ──────────────────────────

    #[test]
    fn manual_extend_ids_otbiraet_tolko_aktivnye() {
        let val = json!({
            "active": {
                ID: NOW + 3600,
                HEAD: NOW,
                OTHER: NOW - 1,
                "": NOW + 3600,
                "bad": "not-a-number",
            },
            "last": 3600,
        });
        let ids = manual_extend_ids(&val, NOW);
        assert_eq!(ids, HashSet::from([ID.to_string()]));
        assert!(manual_extend_ids(&Value::Null, NOW).is_empty());
    }

    #[test]
    fn ruchnoy_extend_rabotaet_bez_galok_pri_off_i_nizkom_kontekste() {
        // Галки extend и extend_parents выключены, флаг autoCompact: false (K1),
        // контекст 3% < extendThreshold (K3), сессия старая и отложенная — всё равно кандидат.
        let manual = json!({"active": {ID: NOW + 3600}});
        let s = settings_at(
            &json!({"autoCompact": {"enabled": true, "extend": false, "extendParents": false}}),
            &json!({"active": {ID: NOW + 3600}}),
            NOW,
        );
        let state = json!({"sessions": [session(json!({
            "autoCompact": false,
            "agent": {"state": "idle", "contextPct": 3, "cacheAt": NOW - 52 * MIN, "updated": NOW - 5 * 3600},
        }))]});
        assert!(extend_candidates(&state, &s, "this-host", &manual, NOW).contains_key(ID));
        let steps = Memory::default().plan(&state, &s, "this-host", &manual, NOW);
        assert_eq!(actions(&steps), [EXTEND_FORCE]);

        // То же без поля contextPct вовсе (K3).
        let mut no_ctx = session(json!({
            "autoCompact": false,
            "agent": {"state": "review", "cacheAt": NOW - 52 * MIN},
        }));
        no_ctx["agent"].as_object_mut().unwrap().remove("contextPct");
        let state_no_ctx = json!({"sessions": [no_ctx]});
        assert!(extend_candidates(&state_no_ctx, &s, "this-host", &manual, NOW).contains_key(ID));
        let steps_no_ctx = Memory::default().plan(&state_no_ctx, &s, "this-host", &manual, NOW);
        assert!(
            matches!(steps_no_ctx.as_slice(), [Step::Send { action: Action::Extend(ExtendMode::Manual), context: 0, .. }]),
            "{steps_no_ctx:?}"
        );
    }

    #[test]
    fn ruchnoy_extend_pri_auto_compact_off_nikogda_ne_padaet_v_compact() {
        // K1: даже при высоком контексте, после `after`, и после отказа/успеха `.`
        // `/compact` не отправляется никогда, пока `autoCompact: false`.
        let manual = json!({"active": {ID: NOW + 7200}});
        let cache_at = NOW - 52 * MIN;
        let state = json!({"sessions": [session(json!({
            "autoCompact": false,
            "agent": {"state": "idle", "contextPct": 50, "cacheAt": cache_at},
        }))]});
        let early = Settings { after: 30, ..on() };

        let mut m = Memory::default();
        assert_eq!(actions(&m.plan(&state, &early, "this-host", &manual, NOW)), [EXTEND_FORCE]);
        // Отказ точки: повторяет только `.` с force, не падает в Compact.
        m.settle_extend(ID, cache_at, false, NOW);
        assert_eq!(actions(&m.plan(&state, &early, "this-host", &manual, NOW + MIN)), [EXTEND_FORCE]);
        assert_eq!(actions(&m.plan(&state, &early, "this-host", &manual, NOW + 6 * MIN)), [EXTEND_FORCE]);

        // Ушедшая точка без сдвига cacheAt: после удержания тоже не падает в Compact.
        let mut m2 = Memory::default();
        m2.settle_extend(ID, cache_at, true, NOW);
        assert!(m2.plan(&state, &early, "this-host", &manual, NOW + EXTEND_HOLD_SEC).is_empty());
        assert!(m2.plan(&state, &on(), "this-host", &manual, NOW + 6 * MIN).is_empty());
    }

    #[test]
    fn istyokshiy_ruchnoy_extend_ignoriruetsya() {
        let expired = json!({"active": {ID: NOW}});
        let state = json!({"sessions": [session(json!({
            "autoCompact": false,
            "agent": {"state": "idle", "contextPct": 3, "cacheAt": NOW - 52 * MIN},
        }))]});
        assert!(extend_candidates(&state, &on(), "this-host", &expired, NOW).is_empty());
        assert!(Memory::default().plan(&state, &on(), "this-host", &expired, NOW).is_empty());

        // При выключенном `autoCompact.enabled` ручной extend тоже молчит.
        let active = json!({"active": {ID: NOW + 3600}});
        let disabled = Settings { enabled: false, ..on() };
        assert!(extend_candidates(&state, &disabled, "this-host", &active, NOW).is_empty());
    }

    #[test]
    fn mark_extend_stavit_i_snimaet_metku_dlya_ruchnogo_extend() {
        let config = json!({"windowHost": "this-host", "autoCompact": {"enabled": true}});
        let active = json!({"active": {ID: NOW + 3600}});
        let mut state = json!({"sessions": [session(json!({
            "autoCompact": false,
            "agent": {"state": "idle", "contextPct": 3, "cacheAt": NOW - 10 * MIN},
        }))]});
        mark_extend(&mut state, &config, &Value::Null, &active, NOW);
        assert_eq!(state["sessions"][0]["autoExtend"], json!(true));

        // После остановки метка должна исчезнуть с уже помеченного кэша.
        mark_extend(&mut state, &config, &Value::Null, &json!({"active": {}}), NOW);
        assert!(state["sessions"][0].get("autoExtend").is_none());
    }

    #[test]
    fn global_extend_single_head_child_and_manual() {
        let config = json!({"windowHost":"this-host","autoCompact":{"enabled":true,"extendAll":true}});
        let settings = settings_from(&config);
        let mut state = json!({"sessions":[session(json!({"agent":{"cacheAt":NOW - 52*MIN}}))]});
        let mut memory = Memory::default();
        let plan = |m: &mut Memory, v: &Value, t| m.plan(v, &settings, "this-host", &Value::Null, t);
        assert!(plan(&mut memory, &state, NOW-1).is_empty());
        assert_eq!(actions(&plan(&mut memory, &state, NOW)), [Action::Extend(ExtendMode::Global)]);
        let both = Settings { extend: true, ..settings.clone() };
        assert_eq!(actions(&Memory::default().plan(&family(52*MIN), &both, "this-host", &Value::Null, NOW)), [EXTEND_AUTO]);
        memory.settle_extend(ID, NOW-52*MIN, true, NOW);
        assert!(plan(&mut memory, &state, NOW).is_empty());
        let manual = json!({"active":{ID:NOW+MIN}});
        assert_eq!(actions(&Memory::default().plan(&state, &settings, "this-host", &manual, NOW)), [EXTEND_FORCE]);

        state["sessions"][0]["headId"] = json!(HEAD);
        state["sessions"].as_array_mut().unwrap().push(session(json!({"id":HEAD,"agent":{"cacheAt":NOW-52*MIN}})));
        assert_eq!(plan(&mut Memory::default(), &state, NOW).len(), 2);
        mark_extend(&mut state, &config, &json!({"active":{HEAD:NOW+MIN}}), &Value::Null, NOW);
        assert!(state["sessions"].as_array().unwrap().iter().all(|s| s.get("autoExtend").is_none()));
        mark_extend(&mut state, &config, &Value::Null, &Value::Null, NOW+MIN);
        assert!(state["sessions"].as_array().unwrap().iter().all(|s| s["autoExtend"] == true));
        mark_extend(&mut state, &Value::Null, &Value::Null, &Value::Null, NOW+MIN);
        assert!(state["sessions"][0].get("autoExtend").is_none());
    }

    #[test]
    fn global_extend_fixed_52_minutes() {
        for minutes in [1, 55] {
            let settings = Settings { extend_all: true, extend_after: minutes, ..on_extend() };
            let plan = |v: Value, timers: Value| {
                actions(&Memory::default().plan(&v, &settings, "this-host", &timers, NOW))
            };
            let single = |idle: i64| json!({"sessions":[session(json!({"agent":{"cacheAt":NOW-idle}}))]});
            assert!(plan(single(52 * MIN - 1), Value::Null).is_empty());
            assert_eq!(plan(single(52 * MIN), Value::Null), [Action::Extend(ExtendMode::Global)]);
            assert_eq!(plan(family(minutes * MIN), Value::Null), [EXTEND_AUTO]);
            let manual = json!({"active":{ID:NOW+MIN}});
            assert!(plan(single(minutes * MIN - 1), manual.clone()).is_empty());
            assert_eq!(plan(single(minutes * MIN), manual), [EXTEND_FORCE]);
        }
    }

    #[test]
    fn global_extend_notify_window() {
        let mut row = session(json!({"agent":{"extendStartedAt":NOW}}));
        assert!(!notify_due(&row, NOW + 3*3600 - 1));
        assert!(notify_due(&row, NOW + 3*3600));
        row["agent"]["cacheAt"] = json!(NOW + 3*3600);
        assert!(notify_due(&row, NOW + 3*3600 + MIN));
        assert!(!notify_due(&row, NOW + 12*3600));
        row["agent"]["extendNotified"] = json!(true);
        assert!(!notify_due(&row, NOW + 3*3600));
        row["agent"]["extendNotified"] = json!(false);
        row["agent"]["extendStartedAt"] = json!(0);
        assert!(!notify_due(&row, NOW + 3*3600));
    }

    #[test]
    fn global_extend_stops_when_turned_off_mid_queue() {
        let config = |enabled: bool, all: bool| Ok(json!({"autoCompact":{"enabled":enabled,"extendAll":all}}));
        assert!(global_still_on(config(true, true)));
        assert!(!global_still_on(config(true, false)));
        assert!(!global_still_on(config(false, true)));
        assert!(!global_still_on(Err("broken yaml".to_string())));
        // Обе глобальные отправки такта спрашивают настройки заново.
        let tick = include_str!("auto_compact.rs").split_once("fn tick(").unwrap().1;
        let tick = tick.split_once("pub fn start(").unwrap().0;
        assert_eq!(tick.matches("global_still_on(crate::load_config())").count(), 2);
        // Уведомление — свой ssh на каждую сессию: проверка стоит внутри цикла.
        let notify = tick.split_once(r#"for row in state["sessions"]"#).unwrap().1;
        let before = notify.split_once("run_extend_notify(").unwrap().0;
        assert!(before.contains("global_still_on(crate::load_config())"));
    }

    /// Отбор глобального режима: отложенную и погасшую - по возрасту, после
    /// сжатия, свёрнутым окном - не берёт, обычную берёт.
    #[test]
    fn global_extend_skips_snoozed_and_dimmed() {
        let config = json!({"windowHost":"this-host","autoCompact":{"enabled":true,"extendAll":true}});
        let snooze = json!({"active":{HEAD: NOW + MIN}});
        let picked = |id: &str, patch: Value| {
            let mut row = session(patch);
            row["id"] = json!(id);
            let state = json!({"sessions":[row]});
            let settings = settings_at(&config, &snooze, NOW);
            extend_candidates(&state, &settings, "this-host", &Value::Null, NOW).get(id).copied()
        };
        let ordinary = json!({"agent":{"updated": NOW - 119 * MIN, "compactAt": NOW - 9 * MIN}});
        assert_eq!(picked(ID, ordinary), Some(ExtendMode::Global));
        assert_eq!(picked(HEAD, json!({})), None, "отложена");
        assert_eq!(picked(ID, json!({"agent":{"updated": NOW - 120 * MIN}})), None, "погасла по возрасту");
        let compacted = json!({"agent":{"updated": NOW - 20 * MIN, "compactAt": NOW - 10 * MIN}});
        assert_eq!(picked(ID, compacted), None, "погасла после сжатия");
        let minimized = json!({"window":{"host":"this-host","app":"wezterm-gui.exe","minimized":true}});
        assert_eq!(picked(ID, minimized), None, "окно свёрнуто");
    }

    #[test]
    fn global_extend_filters_and_budget() {
        let config = json!({"windowHost":"this-host","autoCompact":{"enabled":true,"extendAll":true}});
        let marked = |patch: Value| {
            let mut state = json!({"sessions":[session(patch)]});
            mark_extend(&mut state, &config, &Value::Null, &Value::Null, NOW);
            state["sessions"][0]["autoExtend"] == true
        };
        for patch in [
            json!({"vendor":"codex"}), json!({"vendor":"agy"}), json!({"live":false}),
            json!({"window":null}), json!({"source":crate::state_source::LOCAL_LABEL}),
            json!({"window":{"host":"this-host","app":"wezterm","minimized":true}}),
            json!({"agent":{"state":"active"}}), json!({"agent":{"contextPct":9}}),
            json!({"autoCompact":false}), json!({"agent":{"extendExpired":true}}),
            json!({"agent":{"extendStartedAt":NOW-12*3600}}),
        ] {
            assert!(!marked(patch.clone()), "{patch}");
        }
        assert!(marked(json!({"agent":{"extendStartedAt":NOW-12*3600+1}})));
        assert!(marked(json!({"agent":{"extendStartedAt":0,"userInputAt":NOW-MIN}})));
    }
}
