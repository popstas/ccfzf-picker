//! Фоновый опрос агрегатора: отпечаток, такт и поток.

use std::time::Duration;

/// Показанный список опрашивается раз в секунду — как было до фонового режима.
pub const VISIBLE_TICK: Duration = Duration::from_secs(1);
/// Такт, когда список скрыт, а видны Ask или Answer: им от опроса нужны только
/// статус сессии, возраст и подсказки `@`, а каждый опрос стоит ssh, прохода
/// агрегатора и перерисовки скрытого списка.
pub const PANEL_TICK: Duration = Duration::from_secs(10);
/// Такт местного источника: каждый его вызов — запуск python на этой машине
/// (125-141 мс процессора на ноутбуке), а раз в секунду меняться там нечему.
/// Своё действие, показ, `poll_now` и трекер спрашивают его вне очереди.
pub const LOCAL_TICK: Duration = Duration::from_secs(10);
/// Как часто неизменный поток всё же сливается заново: метки строк
/// (`auto_compact::mark_extend`, `place_order::mark_working_below`) меняются со
/// временем, а не с ответом.
const MARKS_REFRESH: Duration = Duration::from_secs(30);
/// Нижний такт скрытого окна.
pub const BACKGROUND_MIN: Duration = Duration::from_secs(60);
/// Потолок бэкоффа. Восемь минут — из задачи; выше подниматься нельзя:
/// этим же опросом живёт панель openHASP, и такт — это её отставание.
pub const BACKGROUND_MAX: Duration = Duration::from_secs(8 * 60);

/// Через сколько без ввода человека машина считается простаивающей.
///
/// Пять минут — не «когда гаснет экран», а «когда точно никто не смотрит на
/// список». Меньше было бы опасно: человек, читающий с экрана длинный ответ
/// агента, ввода не делает вовсе, и опрос гас бы у него под носом.
pub const AWAY_AFTER: Duration = Duration::from_secs(5 * 60);

/// Как часто в простое освежается дамп агрегатора.
///
/// Это единственная работа, которая в простое остаётся, и мерка ей не своя:
/// дамп читает windows11-manager, а из него живут Home Assistant и плата
/// openHASP. Порог самого агрегатора вдвое ниже (`STATE_DUMP_MAX_AGE`, 30 с),
/// то есть минута — это отставание платы, за которое заплачено вдвое меньшим
/// числом походов по ssh. Больше платить нечем: трекер и так не видит новую
/// сессию быстрее 15 с (кэш индекса `sessions.js`).
pub const AWAY_DUMP_TICK: Duration = Duration::from_secs(60);

/// Кусок, которым проспан фоновый такт, пока под присмотром сигнал трекера.
///
/// Секунда — не такт опроса, а частота одного локального `stat`: сам опрос
/// по-прежнему идёт по бэкоффу, и цена этой секунды ровно один системный
/// вызов.
pub const SIGNAL_TICK: Duration = Duration::from_secs(1);

/// Всплеск опроса после своего же действия, кончающегося терминалом.
///
/// Это **смещения от действия**, а не промежутки между опросами: спека
/// называет +3, +8 и +20 секунд, и весь всплеск обязан уложиться в двадцать.
/// Иначе рассыпается довод, ради которого он просит принудительный дамп:
/// порог дампа в агрегаторе — тридцать секунд, и опрос, съехавший за него,
/// прочитал бы ровно тот же прошлый дамп, что и без всплеска.
///
/// Три шага, потому что окно приезжает не сразу: терминал поднимается секунды,
/// заголовок устаивается ещё два тика трекера. Дальше работу забирает сигнал —
/// досиживать до появления окна всплеск не обязан.
pub const BURST: [Duration; 3] = [
    Duration::from_secs(3),
    Duration::from_secs(8),
    Duration::from_secs(20),
];

/// Следующий шаг расписания: его номер и смещение от действия. `None` —
/// всплеск кончился.
pub fn burst_next(step: usize) -> Option<(usize, Duration)> {
    BURST.get(step + 1).map(|at| (step + 1, *at))
}

/// Пора ли всплеску опрашивать: прошло ли от действия смещение своего шага.
///
/// Решение это молчаливое, а поток будят и сигналы из канала, и трекер, и
/// конец чужого сна — поэтому спрашивается оно от прошедшего времени, а не от
/// того, чем кончился сон. Без `Instant` в подписи, чтобы тест мог подставить
/// любое время: тела потока в юнит-тесте не поднять.
pub fn burst_due(step: usize, elapsed: Duration) -> bool {
    // Шага нет — расписание кончилось, и держать опрос больше нечем.
    BURST.get(step).map_or(true, |at| elapsed >= *at)
}

/// Сколько спать до опроса нынешнего шага.
///
/// Остаток до точки, а не промежуток от прошлого опроса: считается от того же
/// якоря, поэтому чужое пробуждение посреди расписания точек не сдвигает.
/// `saturating_sub` — опоздали (долгий ssh, порченая таблица) — опрос
/// немедленный, а не паника в потоке.
pub fn burst_sleep(step: usize, elapsed: Duration) -> Duration {
    BURST.get(step).map_or(Duration::ZERO, |at| at.saturating_sub(elapsed))
}

/// Сколько ждать до следующего опроса.
///
/// Смена видимости в формулу не входит: её обрабатывает поток, подменяя
/// `prev`. Поэтому нижняя граница проверяется здесь явно — секундный такт,
/// доставшийся от показанного окна, не должен удвоиться в две секунды.
///
/// `list` — виден список, `visible` — видно хоть какое-то окно.
pub fn next_delay(list: bool, visible: bool, changed: bool, prev: Duration) -> Duration {
    if list {
        return VISIBLE_TICK;
    }
    if visible {
        return PANEL_TICK;
    }
    if changed {
        return BACKGROUND_MIN;
    }
    let doubled = prev.saturating_mul(2);
    doubled.clamp(BACKGROUND_MIN, BACKGROUND_MAX)
}

/// Отпечаток состояния: то же ли это, что в прошлый раз.
///
/// Из ответа выброшены `generated` и все `age` — они считаются от «сейчас» и
/// отличаются на каждом опросе. Остальное (`mtime`, `live`, `title`, окна,
/// снимки, проекты) и есть активность.
///
/// Строка, а не хэш: сравнение идёт раз в минуту, экономить не на чем, а
/// увидеть разницу в отладке по строке можно, по хэшу — нет. Порядок ключей
/// стабилен сам: `serde_json::Map` без фичи `preserve_order` — это BTreeMap.
pub fn fingerprint(state: &serde_json::Value) -> String {
    let mut copy = state.clone();
    if let Some(obj) = copy.as_object_mut() {
        obj.remove("generated");
        if let Some(sessions) = obj.get_mut("sessions").and_then(|v| v.as_array_mut()) {
            for session in sessions {
                if let Some(fields) = session.as_object_mut() {
                    fields.remove("age");
                }
            }
        }
    }
    copy.to_string()
}

use crate::state_source::Source;
use crate::state_stream::{self, Streams, Took};
use crate::tracker_signal;
use serde_json::Value;
use std::borrow::Borrow;
use std::collections::HashMap;

/// Сложить ответы источников в пару «состояние, текст отказа».
///
/// Чистая и отдельная от `poll_once`: настоящий ssh в тесте не поднять, а
/// правило «отказ одного не гасит второй» — единственное, что здесь можно
/// сделать неправильно.
///
/// Отказ называет источник поимённо: `local: ccfzf not found` и
/// `remote-host: exited with 255` — разные беды, и чинят их в разных местах.
pub fn combine<V: Borrow<Value>>(parts: Vec<(Source, Result<V, String>)>) -> (Option<Value>, String) {
    let mut good = Vec::new();
    let mut errors = Vec::new();
    for (source, part) in parts {
        match part {
            Ok(state) => good.push((source, state)),
            Err(e) => errors.push(format!("{}: {e}", source.label())),
        }
    }
    let state = if good.is_empty() {
        None
    } else {
        Some(crate::merge_state::merge_states(&good))
    };
    (state, errors.join("; "))
}

/// Опросить все источники по очереди.
///
/// По очереди, а не параллельно: поток здесь один, источников два, а
/// таймауты у ssh уже выставлены (`ConnectTimeout=5`, `ServerAlive*`), то есть
/// худший случай ограничен. Второй поток стоил бы синхронизации ради секунд.
///
/// Каждый источник спрашивается условно (`state_memo.rs`): с отпечатком его
/// прошлого ответа, и короткое «без изменений» подменяется сохранённым полным
/// ещё до слияния — `combine` и страница видят документ прежней формы.
pub fn poll_once(
    sources: &[Source],
    fresh_dump: bool,
    memo: &Mutex<crate::state_memo::Memo>,
) -> (Option<serde_json::Value>, String) {
    combine(sources.iter().map(|s| (s.clone(), ask(s, fresh_dump, memo))).collect())
}

fn ask(source: &Source, fresh_dump: bool, memo: &Mutex<crate::state_memo::Memo>) -> Result<Value, String> {
    crate::state_memo::fetch_with(memo, source, |key| crate::state_source::fetch(source, fresh_dump, key))
}

/// Кого спрашивать этим витком. На сигнал и всплеск (`planned` — ложь) — всех;
/// плановым тактом ssh — пока у него нет живого потока, местный — раз в
/// `LOCAL_TICK`, а между этим в слиянии стоит прошлый его ответ.
pub(crate) fn due_sources<'a>(
    sources: &'a [Source],
    planned: bool,
    local_asked: Option<std::time::Instant>,
    now: std::time::Instant,
    streams: &Streams,
) -> Vec<&'a Source> {
    sources
        .iter()
        .filter(|s| {
            !planned
                || match s {
                    Source::Local => local_asked.map_or(true, |at| now.duration_since(at) >= LOCAL_TICK),
                    Source::Ssh(_) => streams.answer(s).is_none(),
                }
        })
        .collect()
}

/// Что слить: у спрошенного только что — его ответ, у остальных — ответ живого
/// потока, а без потока — последний спрошенный.
pub(crate) fn parts_of<'a>(
    sources: &[Source],
    polled: &'a HashMap<String, Result<Value, String>>,
    streams: &'a Streams,
    fetched: &[&Source],
) -> Vec<(Source, Result<&'a Value, String>)> {
    sources
        .iter()
        .filter_map(|s| {
            let live = streams.answer(s).filter(|_| !fetched.contains(&s));
            let part = match live {
                Some(v) => Ok(v),
                None => polled.get(&s.label())?.as_ref().map_err(Clone::clone),
            };
            Some((s.clone(), part))
        })
        .collect()
}

/// Слить ответы, запомнить и отдать окнам. `true` — документ изменился.
fn accept(
    app: &tauri::AppHandle,
    parts: Vec<(Source, Result<&Value, String>)>,
    visible: bool,
    cache: &Mutex<Cache>,
    prev_fingerprint: &mut Option<String>,
    sent: &mut Option<Doc>,
) -> bool {
    let (state, error) = combine(parts);
    let Some(mut state) = state else {
        cache.lock().unwrap().doc.error = error;
        // Показанному окну об отказе говорим сразу; скрытому — некому, и оно
        // узнает при показе.
        if visible {
            publish(app, cache, sent, false);
        }
        // Отказ — это «не изменилось»: сеть, лежащая десять минут, не повод
        // десять минут долбить ssh.
        return false;
    };
    let fp = fingerprint(&state);
    let changed = prev_fingerprint.as_deref() != Some(fp.as_str());
    *prev_fingerprint = Some(fp.clone());
    crate::project_hotkeys::apply_from_state(app, &state);
    // После отпечатка: метка меняется со временем, и бэкофф она сбивать не
    // должна. Битый конфиг — без меток, о нём говорит статуслайн.
    if let Ok(config) = crate::load_config() {
        let snooze = crate::load_json("snooze.json").unwrap_or_default();
        let auto_extend = crate::load_json("auto-extend.json").unwrap_or_default();
        let now = crate::auto_compact::now_sec();
        crate::auto_compact::mark_extend(&mut state, &config, &snooze, &auto_extend, now);
        crate::place_order::mark_working_below(&mut state, &config, &snooze, now);
    }
    let print = stamped_print(&fp, &state);
    cache.lock().unwrap().put(state, print, error);
    publish(app, cache, sent, false);
    changed
}

/// Освежить дампы всех источников, ничего себе не забирая.
///
/// Такт простоя: состояние никому не нужно, а дамп нужен панели. Отказ
/// называет источник поимённо и той же строкой, что у опроса, — читателю у
/// неё одно место, поле `error` в кэше, и две разных формулировки одной беды
/// он принял бы за две беды.
pub fn dump_once(sources: &[Source]) -> String {
    let errors: Vec<String> = sources
        .iter()
        .filter_map(|s| crate::state_source::refresh_dump(s).err().map(|e| format!("{}: {e}", s.label())))
        .collect();
    errors.join("; ")
}

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use tauri::Emitter;

fn now_unix_sec() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Ближайший дедлайн snooze (`until > after_sec`) из `snooze.json`, либо `0`.
pub fn next_snooze_due(snooze: &serde_json::Value, after_sec: u64) -> u64 {
    snooze
        .get("active")
        .and_then(|v| v.as_object())
        .into_iter()
        .flatten()
        .filter_map(|(_, v)| v.as_f64())
        .filter(|n| n.is_finite() && *n > 0.0)
        .map(|n| n.floor() as u64)
        .filter(|&u| u > after_sec)
        .min()
        .unwrap_or(0)
}

/// Что поток узнаёт извне.
enum Signal {
    /// Окно показано: отдать кэш немедленно и опросить сразу, такт потом — по
    /// тому, виден ли список.
    Shown,
    /// Окно скрыто: вернуться на минутный такт, а не на накопленный бэкофф —
    /// человек только что смотрел на список, и первый фоновый опрос должен
    /// быть скорым.
    Hidden,
    /// Опросить сейчас (первая подписка фронтенда, смена настроек).
    Nudge,
    /// Пикер сам открыл что-то, кончающееся терминалом. Не опрос, а
    /// расписание: на само нажатие опрашивать нечего, терминал ещё не поднялся.
    Opened,
    /// Обновлён дедлайн snooze: перезапустить сон с секундным нарезанием,
    /// не ломая расписание опросов и не запуская лишний ssh.
    Snooze,
    /// Обновлён `auto-extend.json`: пересчитать метки на кэшированном документе
    /// и отдать окнам сразу, не дожидаясь `MARKS_REFRESH` и без нового ssh.
    Marks,
    /// Строка потока или его конец (`state_stream.rs`). Расписания не сдвигает.
    Stream(state_stream::Event),
    /// Сменились настройки: потоки закрыть и опросить заново.
    Config,
    /// Пикер поменял что-то в списке сам: спросить все источники вне очереди.
    Acted,
}

/// Последнее, что известно об агрегаторе.
///
/// Отказ хранится рядом с ответом, а не вместо него: оборвавшийся ssh в
/// закрытом окне сообщать некому, а выбрасывать из-за него уже показанный
/// список — значит гасить работающий пикер из-за чужой сети.
#[derive(Default)]
struct Cache {
    doc: Doc,
    /// Отпечаток `doc.state` без «сейчас», но с метками строк.
    print: String,
}

/// Что окнам отдать на этот миг. Клонируется дёшево: документ общий.
#[derive(Clone, Default)]
struct Doc {
    state: Option<Arc<Value>>,
    /// Время ответа — рядом: освежается без копии документа, а в `state` старое.
    generated: Value,
    error: String,
    /// Номер документа: растёт, когда сменился отпечаток. По нему страница
    /// узнаёт, от того ли документа посчитана заплатка.
    rev: u64,
}

impl Cache {
    /// Под одним замком: снимок из другого потока обязан нести номер своего
    /// документа.
    fn put(&mut self, state: Value, print: String, error: String) {
        if self.print != print {
            self.print = print;
            self.doc.rev += 1;
        }
        self.doc.generated = state.get("generated").cloned().unwrap_or_default();
        self.doc.state = Some(Arc::new(state));
        self.doc.error = error;
    }
}

/// Что слать: имя события и тело. `sent` — прошлая отправка, от неё считается
/// заплатка. `force` — показ окна, `poll_now`, смена настроек.
fn outgoing(sent: &mut Option<Doc>, now: Doc, force: bool) -> (&'static str, Value) {
    if let Some(last) = sent.replace(now.clone()).filter(|last| !force && last.error == now.error) {
        if last.rev == now.rev {
            return ("tick", tick_body(&now));
        }
        let both = last.state.as_deref().zip(now.state.as_deref());
        if let Some(mut patch) = both.and_then(|(old, new)| crate::state_patch::diff(old, new)) {
            patch["base"] = last.rev.into();
            patch["rev"] = now.rev.into();
            patch["generated"] = now.generated;
            patch["error"] = now.error.into();
            return ("patch", patch);
        }
    }
    ("full", full_body(&now))
}

/// Отпечаток для окон: метки строк ставятся после `fingerprint` и меняются со
/// временем, а странице о них узнать надо.
fn stamped_print(fp: &str, state: &serde_json::Value) -> String {
    let marked = |key: &str| {
        let rows = state.get("sessions").and_then(|v| v.as_array()).into_iter().flatten()
            .filter(|s| s.get(key).and_then(|v| v.as_bool()) == Some(true));
        rows.filter_map(|s| s.get("id").and_then(|v| v.as_str())).collect::<Vec<_>>().join(" ")
    };
    format!("{fp}\n{}\n{}", marked("autoExtend"), marked("workingBelow"))
}

/// Тело `tick`: номер документа и время ответа — странице по номеру решать,
/// не отстала ли она, а по времени — стар ли список.
fn tick_body(doc: &Doc) -> serde_json::Value {
    serde_json::json!({ "rev": doc.rev, "generated": doc.generated })
}

/// Тело `full`: сам документ страница забирает командой `state_now`. Событием его
/// не слать — Tauri выполняет нагрузку как скрипт, ~2 МБ мусора за раз.
fn full_body(doc: &Doc) -> serde_json::Value {
    serde_json::json!({ "rev": doc.rev, "error": doc.error, "generated": doc.generated })
}

/// Отдать окнам то, что в кэше: изменившееся — `patch`, неизменное — `tick`.
/// Замок на кэше отпускается до разницы и отправки: `is_visible` ждёт главного
/// потока, а тот берёт тот же замок в `snapshot`.
fn publish(app: &tauri::AppHandle, cache: &Mutex<Cache>, sent: &mut Option<Doc>, force: bool) {
    let doc = cache.lock().unwrap().doc.clone();
    let (event, body) = outgoing(sent, doc, force);
    emit_windows(app, event, &body);
}

/// Пересчитать метки (`autoExtend`, `workingBelow`) на кэшированном документе
/// после записи `auto-extend.json` и сразу отправить заплатку окнам.
fn reapply_marks(
    app: &tauri::AppHandle,
    cache: &Mutex<Cache>,
    prev_fingerprint: &Option<String>,
    sent: &mut Option<Doc>,
) {
    let Ok(config) = crate::load_config() else { return };
    let snooze = crate::load_json("snooze.json").unwrap_or_default();
    let auto_extend = crate::load_json("auto-extend.json").unwrap_or_default();
    let now = crate::auto_compact::now_sec();
    let mut guard = cache.lock().unwrap();
    let Some(current) = guard.doc.state.as_deref() else { return };
    let mut state = current.clone();
    if !guard.doc.generated.is_null() {
        state["generated"] = guard.doc.generated.clone();
    }
    crate::auto_compact::mark_extend(&mut state, &config, &snooze, &auto_extend, now);
    crate::place_order::mark_working_below(&mut state, &config, &snooze, now);
    let fp = prev_fingerprint.clone().unwrap_or_else(|| fingerprint(&state));
    let print = stamped_print(&fp, &state);
    if guard.print == print {
        return;
    }
    let error = guard.doc.error.clone();
    guard.put(state, print, error);
    drop(guard);
    publish(app, cache, sent, false);
}

/// Отправитель под мьютексом, а не голый.
///
/// `tauri::State` требует `Send + Sync`, а `Sender` стал `Sync` только в
/// Rust 1.72 — на более раннем тулчейне сборка падала бы с непонятной
/// ошибкой о трейте. Мьютекс здесь ничего не стоит: отправка идёт на нажатие
/// клавиши, а не в цикле.
pub struct Poller {
    tx: Mutex<Sender<Signal>>,
    cache: Arc<Mutex<Cache>>,
    settings: Arc<Mutex<(Vec<Source>, bool)>>,
    /// Отпечатки прошлых ответов по источнику — общие у потока и
    /// `fresh_state`: оба спрашивают одних и тех же агрегаторов.
    memo: Arc<Mutex<crate::state_memo::Memo>>,
    /// Ближайший дедлайн snooze (epoch-секунды, `0` — активных snooze нет).
    next_snooze_due: Arc<AtomicU64>,
}

fn payload(doc: &Doc) -> serde_json::Value {
    let mut state = doc.state.as_deref().cloned().unwrap_or_default();
    if state.is_object() {
        state["generated"] = doc.generated.clone();
    }
    let mut body = serde_json::json!({ "error": doc.error, "rev": doc.rev });
    // Присваиванием, а не внутри `json!`: тот скопировал бы документ ещё раз.
    body["state"] = state;
    body
}

/// `payload` строкой и без копии документа: копия стоила ~13 мс на показе окна.
fn payload_json(doc: &Doc) -> String {
    let error = Value::from(doc.error.as_str());
    let state = serde_json::to_string(&Stamped(doc)).unwrap_or_else(|_| "null".into());
    format!(r#"{{"error":{error},"rev":{},"state":{state}}}"#, doc.rev)
}

/// Документ по ссылке, с `generated` из `Doc`: в самом документе время старое.
struct Stamped<'a>(&'a Doc);

impl serde::Serialize for Stamped<'_> {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeMap;
        let Some(fields) = self.0.state.as_deref().and_then(Value::as_object) else {
            return self.0.state.as_deref().serialize(serializer);
        };
        let mut map = serializer.serialize_map(None)?;
        for (key, value) in fields.iter().filter(|(key, _)| *key != "generated") {
            map.serialize_entry(key, value)?;
        }
        map.serialize_entry("generated", &self.0.generated)?;
        map.end()
    }
}

/// Кому уходят события о списке: списку всегда (и скрытая его страница шлёт наборы
/// трекерам, открывает по проектному хоткею и чистит snooze), окнам Ask и
/// Answer — только видимым: разбор ответа в скрытых копил бы один мусор.
fn state_targets(visible: [bool; 5]) -> impl Iterator<Item = crate::Win> {
    crate::Win::ALL
        .into_iter()
        .zip(visible)
        .filter(|&(win, visible)| win == crate::Win::Picker || (visible && !win.on_demand()))
        .map(|(win, _)| win)
}

/// Имя события окна: `full-picker`, `tick-ask`… Своё у каждого: Tauri 2 исполняет
/// нагрузку в каждом webview со слушателем имени, кому бы `emit_to` ни слал, и
/// скрытые Ask и Answer разбирали бы весь список на каждом такте.
fn window_event(kind: &str, win: crate::Win) -> String {
    format!("{kind}-{}", win.label())
}

/// Дорога `full`, `patch` и `tick` из потока опроса. Звать без замка на кэше (`publish`).
fn emit_windows(app: &tauri::AppHandle, kind: &str, body: &serde_json::Value) {
    for win in state_targets(crate::Win::ALL.map(|w| w.visible(app))) {
        let _ = app.emit_to(win.label(), &window_event(kind, win), body);
    }
}

/// Чем кончилось ожидание.
enum Woke {
    Got(Signal),
    Elapsed,
    Tracker,
    /// Поток умер или замолчал: его источник опрашивается тотчас.
    StreamDown,
    Gone,
}

/// Проверить, не наступил ли дедлайн snooze; если наступил — пересчитать
/// следующий из `snooze.json` и разбудить страницу событием `snooze-due`.
fn check_snooze_due(app: &tauri::AppHandle, snooze_due: &AtomicU64) {
    let due = snooze_due.load(Ordering::Relaxed);
    if due == 0 {
        return;
    }
    let now = now_unix_sec();
    if now < due {
        return;
    }
    let next = crate::load_json("snooze.json")
        .ok()
        .map(|v| next_snooze_due(&v, now))
        .unwrap_or(0);
    let _ = snooze_due.compare_exchange(due, next, Ordering::Relaxed, Ordering::Relaxed);
    let _ = app.emit("snooze-due", ());
}

/// Что случилось внутри `wait_for`, не прерывая сон.
enum Inside {
    Tick,
    Stream(state_stream::Event),
    Marks,
}

/// Проспать срок, поглядывая на сигнал трекера и на дедлайн snooze.
///
/// Кусками по `SIGNAL_TICK`, а не одним сном: у скрытого окна срок доходит до
/// восьми минут, и всё это время поток нечем разбудить, кроме сигнала из
/// канала. Без сторожа и без активного snooze (показанный список, выключенный
/// фон) спим одним куском — лишний системный вызов в секунду там ни за что.
///
/// `streaming` — есть запущенные потоки: тишину в них тоже замечает этот сон.
/// `on` зовётся на каждом куске (`Inside::Tick`), на каждую весть потока и при
/// обновлении меток (`Inside::Marks`); `true` — поток умер, пора проснуться.
fn wait_for<F: FnMut(Inside) -> bool>(
    rx: &Receiver<Signal>,
    wait: Duration,
    mut watcher: Option<&mut tracker_signal::Watcher>,
    snooze_due: &AtomicU64,
    streaming: bool,
    mut on: F,
) -> Woke {
    let deadline = std::time::Instant::now() + wait;
    loop {
        // Сперва всё, что накопилось, пока поток опроса сидел в ssh: иначе
        // тишину мерили бы по неразобранным строкам и убивали живой поток.
        let queued = rx.try_recv().ok();
        let idle = queued.is_none();
        if idle && on(Inside::Tick) {
            return Woke::StreamDown;
        }
        let left = deadline.saturating_duration_since(std::time::Instant::now());
        if idle && left.is_zero() {
            return Woke::Elapsed;
        }
        let has_snooze = snooze_due.load(Ordering::Relaxed) > 0;
        let slice = if watcher.is_some() || has_snooze || streaming { left.min(SIGNAL_TICK) } else { left };
        match queued.map_or_else(|| rx.recv_timeout(slice), Ok) {
            Ok(Signal::Snooze) => continue,
            Ok(Signal::Marks) => {
                on(Inside::Marks);
                continue;
            }
            Ok(Signal::Stream(event)) => {
                if on(Inside::Stream(event)) {
                    return Woke::StreamDown;
                }
            }
            Ok(signal) => return Woke::Got(signal),
            Err(RecvTimeoutError::Disconnected) => return Woke::Gone,
            Err(RecvTimeoutError::Timeout) => {
                if let Some(w) = watcher.as_deref_mut() {
                    if w.changed() {
                        return Woke::Tracker;
                    }
                }
            }
        }
    }
}

impl Poller {
    /// Поднять поток опроса. Окно на старте скрыто.
    pub fn start(app: tauri::AppHandle, sources: Vec<Source>, background: bool) -> Poller {
        let (tx, rx) = channel::<Signal>();
        let cache = Arc::new(Mutex::new(Cache::default()));
        let settings = Arc::new(Mutex::new((sources, background)));
        let memo = Arc::new(Mutex::new(crate::state_memo::Memo::default()));
        let initial_due = crate::load_json("snooze.json")
            .ok()
            .map(|v| next_snooze_due(&v, now_unix_sec()))
            .unwrap_or(0);
        let next_snooze_due = Arc::new(AtomicU64::new(initial_due));

        let thread_cache = Arc::clone(&cache);
        let thread_settings = Arc::clone(&settings);
        let thread_memo = Arc::clone(&memo);
        let thread_snooze_due = Arc::clone(&next_snooze_due);
        let stream_tx = tx.clone();
        std::thread::spawn(move || {
            let mut streams = Streams::new(Box::new(move |source, interval, id| {
                let Source::Ssh(host) = source else { return Err("not an ssh source".to_string()) };
                let (tx, label) = (stream_tx.clone(), source.label());
                state_stream::ssh_follow(host, interval, move |msg| {
                    let _ = tx.send(Signal::Stream(state_stream::Event { label: label.clone(), id, msg }));
                })
            }));
            // Последний спрошенный ответ по источнику: с ним сливается строка потока.
            let mut polled: HashMap<String, Result<Value, String>> = HashMap::new();
            // Когда кэш собран из строки потока; после опроса `None`.
            let mut merged_at: Option<std::time::Instant> = None;
            let mut local_asked: Option<std::time::Instant> = None;
            let mut scheduled = false;
            let mut visible = false;
            let mut delay = BACKGROUND_MIN;
            let mut prev_fingerprint: Option<String> = None;
            let mut sent: Option<Doc> = None;
            // Номер шага и момент действия. Якорь, а не флаг: опрос
            // отмеряется от `Opened`, и чем бы поток ни разбудили посреди
            // расписания, точки опроса не сдвигаются.
            let mut burst: Option<(usize, std::time::Instant)> = None;
            // Простой машины и момент последнего освежённого в нём дампа.
            // Флаг нужен ради возврата человека: бэкофф, накопленный до
            // простоя, к вернувшемуся отношения не имеет.
            let mut was_away = false;
            let mut last_dump: Option<std::time::Instant> = None;
            let mut watcher =
                tracker_signal::Watcher::new(crate::state_path(tracker_signal::FILE).ok());

            loop {
                let (sources, background) = thread_settings.lock().unwrap().clone();

                // Каждый виток, а не по сигналу: список скрыт при открытом
                // Answer — `Hidden` не приходит, пока видно хоть одно окно. Без
                // замка на кэше, как в `publish`.
                let list = visible && crate::Win::Picker.visible(&app);

                // Спрашивать некого — единственная проверка ненастроенности.
                // Раньше их было две, и вторая молчала бы, разойдясь с первой.
                let idle = sources.is_empty() || (!visible && !background);
                // Потоки — только пока видно окно: списку раз в секунду, одним
                // Ask или Answer — как их опросу.
                let interval = visible.then(|| if list { VISIBLE_TICK } else { PANEL_TICK }.as_secs());
                streams.sync(&sources, interval, std::time::Instant::now());
                if sources.is_empty() {
                    let mut cache = thread_cache.lock().unwrap();
                    // Текст общий на все три места, где он виден человеку
                    // (здесь, sessions.html и settings-form.js), — намеренно
                    // дословно один и тот же: разная формулировка одной и той
                    // же беды читалась бы как две разных.
                    cache.doc.error =
                        "no source: set the host with sessions, or turn on sessions from this machine"
                            .to_string();
                    drop(cache);
                    if visible {
                        publish(&app, &thread_cache, &mut sent, false);
                    }
                }
                // Всплеск идёт, только когда скрыты все окна: показанный список
                // опрашивает раз в секунду сам, и расписание всплеска замедлило
                // бы его до трёх. Пауза, а не гашение: `Opened` приходит со страницы
                // раньше `Hidden` (сперва `spawn_detached`, следом
                // `hide_picker`), то есть при живом ещё показанном окне, — и
                // погаси мы всплеск здесь, до дела он не дошёл бы ни разу.
                let bursting = if visible { None } else { burst };
                let due =
                    bursting.map_or(true, |(step, started)| burst_due(step, started.elapsed()));
                // Человека за машиной нет: тянуть состояние себе в кэш незачем
                // — смотреть на список некому, — а дамп на агрегаторе освежать
                // надо, им живёт панель openHASP.
                //
                // Спрашивается это только у скрытого окна при работающем фоне:
                // показанное окно опрашивает по своему такту, а
                // выключенный человеком фон простой воскрешать не вправе — как
                // и сигнал трекера ниже. Всплеск простой перебивает целиком:
                // его завело своё же действие человека, и оно младше любого
                // порога.
                let away = !visible && !idle && bursting.is_none() && crate::user_idle::away(AWAY_AFTER);
                // Человек вернулся: бэкофф начинается заново, и опрос идёт этим
                // же витком — вернувшемуся отдаётся свежий список, а не тот,
                // что застыл к началу простоя. Показанного окна это не
                // касается: ему такт ставит ветка `Shown`.
                if was_away && !away && !visible {
                    delay = BACKGROUND_MIN;
                }
                was_away = away;

                if away {
                    if last_dump.map_or(true, |at| at.elapsed() >= AWAY_DUMP_TICK) {
                        let error = dump_once(&sources);
                        // Скрытому окну отказ сообщать некому — оно узнает при
                        // показе, той же дорогой, что и отказ опроса. Удача
                        // строку чистит: ssh, который только что ответил, —
                        // это ответ и на прошлую жалобу.
                        thread_cache.lock().unwrap().doc.error = error;
                        last_dump = Some(std::time::Instant::now());
                    }
                } else if !idle && due {
                    let fresh_dump = bursting.is_some();
                    let now = std::time::Instant::now();
                    let planned = scheduled && bursting.is_none();
                    let due = due_sources(&sources, planned, local_asked, now, &streams);
                    if due.contains(&&Source::Local) {
                        local_asked = Some(now);
                    }
                    let mut changed = false;
                    if !due.is_empty() {
                        for source in &due {
                            let part = ask(source, fresh_dump, &thread_memo);
                            if let Ok(answer) = &part {
                                streams.note(source, answer);
                            }
                            polled.insert(source.label(), part);
                        }
                        let parts = parts_of(&sources, &polled, &streams, &due);
                        changed = accept(&app, parts, visible, &thread_cache, &mut prev_fingerprint, &mut sent);
                        merged_at = None;
                    } else if visible && sources.iter().all(|s| streams.answer(s).is_none()) {
                        // Спрашивать некого (один местный между своими тактами),
                        // а поток не тикает: время странице всё равно идёт.
                        publish(&app, &thread_cache, &mut sent, false);
                    }
                    if let Some((step, started)) = bursting {
                        // Шаг съеден: следующий отмеряется от того же якоря.
                        burst = burst_next(step).map(|(next, _)| (next, started));
                    }
                    // Обычный такт считается, только когда всплеск не идёт: под
                    // всплеском срок берётся от якоря, а бэкофф стоит
                    // нетронутым и продолжит с того такта, на котором его
                    // прервали.
                    if bursting.is_none() || burst.is_none() {
                        delay = next_delay(list, visible, changed, delay);
                    }
                }

                // Всплеск пересчитан: опрос мог съесть шаг, а мог и длиться
                // секунды — сон всё равно отмеряется от якоря, а не от конца
                // прошлого сна.
                let bursting = if visible { None } else { burst };
                // Спящий поток ждёт либо срока, либо сигнала. `recv_timeout`
                // на закрытом канале выходит из цикла: приложение кончилось.
                let wait = if idle {
                    Duration::from_secs(3600)
                } else if away {
                    // Кусками по секунде, а не одним сном на минуту: спит здесь
                    // не опрос, а ожидание человека, и заметить его возвращение
                    // надо тотчас. Цена куска — один системный вызов, ровно как
                    // у сторожа сигнала, которым спит обычный фоновый такт.
                    SIGNAL_TICK
                } else if let Some((step, started)) = bursting {
                    burst_sleep(step, started.elapsed())
                } else {
                    delay
                };
                // Сторож смотрится, пока список не виден (скрыто всё или видны
                // лишь Ask и Answer), и только при работающем фоне: список и так
                // опрашивает раз в секунду, а выключенный человеком фон сигнал
                // воскрешать не вправе. В простое он тоже молчит: сигнал заведён
                // ради снимка для проектного хоткея, а хоткей нажимает тот, кого
                // за машиной нет.
                let watching = !list && !idle && !away;
                let streaming = streams.running();
                let woke = wait_for(
                    &rx,
                    wait,
                    if watching { Some(&mut watcher) } else { None },
                    &thread_snooze_due,
                    streaming,
                    |event| {
                        check_snooze_due(&app, &thread_snooze_due);
                        let now = std::time::Instant::now();
                        let event = match event {
                            Inside::Tick => return streams.expire(now),
                            Inside::Marks => {
                                reapply_marks(&app, &thread_cache, &prev_fingerprint, &mut sent);
                                return false;
                            }
                            Inside::Stream(event) => event,
                        };
                        let took = streams.take(event, now);
                        // Плановый такт никого не отдаст: местный ждёт своих
                        // десяти секунд, остальные на потоках.
                        let all_streaming =
                            sources.iter().all(|s| *s == Source::Local || streams.answer(s).is_some());
                        match took {
                            Took::Down => return true,
                            Took::Nothing => {}
                            // Остальные источники опрашиваются по такту — тот и отдаст.
                            Took::Same if !all_streaming => {}
                            Took::Same if merged_at.is_some_and(|at| at.elapsed() < MARKS_REFRESH) => {
                                // Изменилось одно `generated`: без слияния и копий.
                                // Самое старое, как у слияния: местный ответ отстаёт
                                // от потока на свои секунды.
                                let parts = parts_of(&sources, &polled, &streams, &[]);
                                let generated = crate::merge_state::oldest_generated(parts.iter().filter_map(|p| p.1.as_ref().ok().copied()));
                                if let Some(g) = generated {
                                    thread_cache.lock().unwrap().doc.generated = g.clone();
                                }
                                publish(&app, &thread_cache, &mut sent, false);
                            }
                            Took::Same | Took::Changed => {
                                let parts = parts_of(&sources, &polled, &streams, &[]);
                                accept(&app, parts, visible, &thread_cache, &mut prev_fingerprint, &mut sent);
                                // Отброшенная старая строка дешёвой дороги не открывает.
                                merged_at = all_streaming.then_some(now);
                            }
                        }
                        false
                    },
                );
                scheduled = matches!(woke, Woke::Elapsed | Woke::StreamDown);
                match woke {
                    Woke::Got(Signal::Shown) => {
                        visible = true;
                        delay = VISIBLE_TICK;
                        // Показанное окно опрашивает по своему такту — всплеску
                        // тут делать нечего, и досиживать его незачем.
                        burst = None;
                        // Кэш отдаётся до опроса: ради этого фон и заведён —
                        // список рисуется, не дожидаясь ssh.
                        publish(&app, &thread_cache, &mut sent, true);
                    }
                    Woke::Got(Signal::Hidden) => {
                        visible = false;
                        delay = BACKGROUND_MIN;
                    }
                    Woke::Got(Signal::Opened) => {
                        // Якорь ставится здесь и больше не двигается: `Hidden`,
                        // посланный страницей следом, расписания не сдвинет.
                        burst = Some((0, std::time::Instant::now()));
                    }
                    Woke::Got(Signal::Nudge) => publish(&app, &thread_cache, &mut sent, true),
                    // Вести потока разбирает `wait_for`.
                    Woke::Got(Signal::Snooze | Signal::Marks | Signal::Stream(_)) => {}
                    Woke::Got(Signal::Config) => {
                        streams.reset();
                        polled.clear();
                        publish(&app, &thread_cache, &mut sent, true);
                    }
                    // Трекер сказал, что состав окон изменился: опрос на
                    // следующем витке, без всякой задержки.
                    // Опрос всех — на следующем витке: такт не плановый.
                    Woke::Got(Signal::Acted) => {}
                    Woke::Tracker | Woke::Elapsed | Woke::StreamDown => {}
                    Woke::Gone => return,
                }
            }
        });

        Poller { tx: Mutex::new(tx), cache, settings, memo, next_snooze_due }
    }

    fn signal(&self, signal: Signal) {
        let _ = self.tx.lock().unwrap().send(signal);
    }

    pub fn shown(&self) {
        self.signal(Signal::Shown);
    }

    pub fn hidden(&self) {
        self.signal(Signal::Hidden);
    }

    pub fn nudge(&self) {
        self.signal(Signal::Nudge);
    }

    /// Своё действие изменило строку: местный источник иначе ждал бы до
    /// `LOCAL_TICK`, и следующий ответ с прошлым его списком стёр бы правку.
    /// Не `nudge`: тот отдаёт кэш, в котором правки ещё нет.
    pub fn acted(&self) {
        self.signal(Signal::Acted);
    }

    /// Пикер открыл что-то, кончающееся терминалом.
    pub fn opened(&self) {
        self.signal(Signal::Opened);
    }

    /// Обновить ближайший дедлайн snooze (`0` — активных нет).
    pub fn set_snooze_due(&self, due: u64) {
        self.next_snooze_due.store(due, Ordering::Relaxed);
        if due > 0 {
            self.signal(Signal::Snooze);
        }
    }

    /// Пересчитать метки (`autoExtend`, `workingBelow`) на кэшированном документе сразу.
    pub fn refresh_marks(&self) {
        self.signal(Signal::Marks);
    }

    /// Новые настройки подхватываются следующим тактом: рвать текущий ssh
    /// незачем, он всё равно вот-вот кончится.
    ///
    /// Память отпечатков сбрасывается: источник под той же меткой мог стать
    /// другой машиной, и её «без изменений» подменилось бы чужим списком.
    pub fn set_config(&self, sources: Vec<Source>, background: bool) {
        *self.settings.lock().unwrap() = (sources, background);
        self.memo.lock().unwrap().clear();
        self.signal(Signal::Config);
    }

    /// То же, что `snapshot`, готовым JSON — для `state_now`. Замок только на
    /// копию `Doc` (документ в нём общий), не на сериализацию.
    pub fn snapshot_json(&self) -> String {
        let doc = self.cache.lock().unwrap().doc.clone();
        payload_json(&doc)
    }

    /// Что известно прямо сейчас — для команды `poll_now`.
    pub fn snapshot(&self) -> serde_json::Value {
        payload(&self.cache.lock().unwrap().doc)
    }

    /// `full` окну, которое сейчас покажут: скрытым Ask и Answer поток событий
    /// не шёл. Зовётся из `show_window`, а не из потока по `Shown`: тот берётся
    /// за сигнал лишь после идущего опроса по ssh.
    pub fn send_snapshot(&self, app: &tauri::AppHandle, win: crate::Win) {
        if win != crate::Win::Picker {
            // Отдельной строкой: замок на кэше не должен дожить до `emit_to`.
            let body = full_body(&self.cache.lock().unwrap().doc);
            let _ = app.emit_to(win.label(), &window_event("full", win), body);
        }
    }

    /// Ответ агрегатора, опрошенного прямо сейчас, — для раскладки группы.
    ///
    /// Снимок на скрытом окне отстаёт до восьми минут (бэкофф), а главный
    /// случай — «head только что открыл троих детей, жму клавишу»: без
    /// свежего опроса группа ушла бы без них. Отказ опроса откатывает на
    /// снимок и пишет об этом в журнал. Блокирует на время ssh — звать из
    /// `spawn_blocking`. Кэш не трогает: его держит поток поллера.
    ///
    /// `what` называет, ради чего опрос, — в строке отката: тем же путём ходит
    /// таймер автокомпакта (`auto_compact.rs`).
    pub fn fresh_state(&self, what: &str) -> serde_json::Value {
        let sources = self.settings.lock().unwrap().0.clone();
        let (fresh, error) = poll_once(&sources, false, &self.memo);
        let cached = self.snapshot().get("state").cloned().unwrap_or(serde_json::Value::Null);
        let (state, fell_back) = state_or_snapshot(fresh, cached);
        if fell_back {
            ccfzf_log!("cannot poll before {what}, using the cached state: {error}");
        }
        state
    }
}

/// Свежий ответ, если он есть, иначе снимок; второе значение — «откатились».
pub fn state_or_snapshot(
    fresh: Option<serde_json::Value>,
    cached: serde_json::Value,
) -> (serde_json::Value, bool) {
    match fresh {
        Some(s) => (s, false),
        None => (cached, true),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hidden_ask_and_answers_get_no_state() {
        use crate::Win::{Answers, Ask, Picker};
        let targets = |v| state_targets(v).collect::<Vec<_>>();
        assert_eq!(targets([false, false, false, false, false]), [Picker]);
        assert_eq!(targets([true, false, false, false, false]), [Picker]);
        assert_eq!(targets([false, true, false, false, false]), [Picker, Ask]);
        assert_eq!(targets([false, false, true, false, false]), [Picker, Answers]);
        // Странице View список не нужен вовсе.
        assert_eq!(targets([true, true, true, true, true]), [Picker, Ask, Answers]);
    }

    /// Документ целиком событием не уходит: окнам идёт `full`, а сам он — ответом команды.
    #[test]
    fn state_has_no_other_senders() {
        let code = include_str!("poller.rs").split_once("mod tests {").unwrap().0;
        assert_eq!(code.matches("payload(&").count(), 1, "документ собирает только snapshot()");
        assert_eq!(code.matches(r#"("full", full_body(&now))"#).count(), 1);
        assert_eq!(code.matches(r#"("patch", patch)"#).count(), 1);
        assert_eq!(code.matches(r#"window_event("full", win), body)"#).count(), 1);
        assert!(!code.contains(r#"window_event("state""#), "документ событием не шлётся");
        for old in [r#", "state", "#, r#"emit("state""#, r#", "tick", "#, r#", "patch", "#] {
            assert!(!code.contains(old), "событие без метки окна слышат все три: {old}");
            assert!(!include_str!("main.rs").contains(old));
        }
    }

    /// Имена у окон разные, и страница подписана только на своё (`ROLE`).
    #[test]
    fn no_window_hears_another_windows_state() {
        use crate::Win::{Answers, Ask, Picker};
        assert_eq!(window_event("state", Picker), "state-picker");
        assert_eq!(window_event("state", Ask), "state-ask");
        assert_eq!(window_event("tick", Answers), "tick-answers");
        assert_eq!(window_event("patch", Picker), "patch-picker");
        assert_eq!(window_event("full", Picker), "full-picker");
        let page = include_str!("../../sessions.html");
        // `state` Rust не шлёт, но его шлёт `web/shim.js`.
        for kind in ["state", "full", "patch", "tick"] {
            assert!(page.contains(&format!("listen(`{kind}-${{ROLE}}`")), "{kind}: подписка не по метке окна");
            assert!(!page.contains(&format!("listen('{kind}")), "{kind}: подписка с именем, общим для окон");
        }
    }

    fn doc(rev: u64, generated: u64, title: &str) -> Doc {
        let state = serde_json::json!({"generated": 1, "sessions": [{"id": "a", "title": title}]});
        Doc { state: Some(Arc::new(state)), generated: generated.into(), error: String::new(), rev }
    }

    #[test]
    fn an_unchanged_document_ticks_and_a_changed_one_goes_as_a_patch() {
        let mut sent = None;
        let out: Vec<_> = [doc(1, 1, "x"), doc(1, 2, "x"), doc(2, 3, "y"), doc(2, 4, "y"), doc(3, 5, "z")]
            .into_iter()
            .map(|now| outgoing(&mut sent, now, false))
            .collect();
        assert_eq!(out.iter().map(|o| o.0).collect::<Vec<_>>(), ["full", "tick", "patch", "tick", "patch"]);
        assert_eq!(out[0].1, serde_json::json!({"rev": 1, "error": "", "generated": 1}));
        assert_eq!(out[1].1, serde_json::json!({"rev": 1, "generated": 2}));
        let patch = serde_json::json!({
            "base": 1, "rev": 2, "generated": 3, "error": "",
            "rows": [[0, {"id": "a", "title": "y"}]], "removed": [], "fields": {}, "dropped": [],
        });
        assert_eq!(out[2].1, patch);
        assert_eq!(out[3].1, serde_json::json!({"rev": 2, "generated": 4}));
        assert_eq!(out[4].1["base"], out[2].1["rev"]);
    }

    #[test]
    fn a_refusal_a_show_and_an_inexpressible_change_go_whole() {
        let mut sent = None;
        outgoing(&mut sent, doc(1, 1, "x"), false);
        let refused = Doc { error: "ssh".into(), ..doc(1, 1, "x") };
        let body = serde_json::json!({"rev": 1, "error": "ssh", "generated": 1});
        assert_eq!(outgoing(&mut sent, refused, false), ("full", body));
        assert_eq!(outgoing(&mut sent, doc(1, 1, "x"), false).0, "full", "отказ кончился");
        assert_eq!(outgoing(&mut sent, doc(1, 1, "x"), true).0, "full", "показ и poll_now — всегда full");
        let broken = Doc { state: Some(Arc::new(serde_json::json!({"sessions": [{}]}))), ..doc(2, 1, "x") };
        let (kind, body) = outgoing(&mut sent, broken, false);
        assert_eq!((kind, &body["rev"]), ("full", &serde_json::json!(2)));
    }

    /// Номер — только на смену отпечатка, а время ответа свежее и без смены.
    #[test]
    fn the_number_grows_with_the_print_and_the_time_with_every_answer() {
        let mut cache = Cache::default();
        let state = |generated: u64| serde_json::json!({"generated": generated, "sessions": []});
        cache.put(state(1), "a".into(), String::new());
        cache.put(state(2), "a".into(), String::new());
        assert_eq!((cache.doc.rev, cache.doc.generated.as_u64()), (1, Some(2)));
        cache.put(state(3), "b".into(), String::new());
        assert_eq!(cache.doc.rev, 2);
        // `Took::Same` освежает только `generated`, документ не трогая.
        cache.doc.generated = 9.into();
        assert_eq!(tick_body(&cache.doc), serde_json::json!({"rev": 2, "generated": 9}));
        assert_eq!(payload(&cache.doc), serde_json::json!({"state": state(9), "error": "", "rev": 2}));
        // Команда `state_now` отдаёт то же самое строкой, без копии документа.
        let refused = Doc { error: "ssh \"x\"".into(), ..cache.doc.clone() };
        for doc in [&cache.doc, &refused, &Doc::default()] {
            assert_eq!(serde_json::from_str::<Value>(&payload_json(doc)).unwrap(), payload(doc));
        }
    }

    #[test]
    fn queued_lines_are_read_before_the_silence_is_measured() {
        let (tx, rx) = channel();
        let line = || Signal::Stream(state_stream::Event { label: "h".into(), id: 1, msg: state_stream::Msg::Down });
        tx.send(line()).unwrap();
        tx.send(line()).unwrap();
        let mut order = Vec::new();
        let woke = wait_for(&rx, Duration::ZERO, None, &AtomicU64::new(0), true, |event| {
            order.push(matches!(event, Inside::Stream(_)));
            false
        });
        assert!(matches!(woke, Woke::Elapsed));
        assert_eq!(order, [true, true, false]);
    }

    #[test]
    fn the_local_source_is_asked_every_ten_seconds_and_at_once_on_a_signal() {
        let streams = Streams::new(Box::new(|_, _, _| Err("no stream".into())));
        let sources = [Source::Ssh("h".into()), Source::Local];
        let start = std::time::Instant::now();
        let (mut local_asked, mut local, mut ssh) = (None, 0, 0);
        for i in 0..30 {
            let now = start + Duration::from_secs(i);
            for source in due_sources(&sources, true, local_asked, now, &streams) {
                if *source == Source::Local {
                    local_asked = Some(now);
                    local += 1;
                } else {
                    ssh += 1;
                }
            }
        }
        assert_eq!((local, ssh), (3, 30));
        // `opened()`, `poll_now`, показ, трекер, всплеск — тотчас.
        let now = start + Duration::from_secs(30);
        assert_eq!(due_sources(&sources, false, Some(now), now, &streams).len(), 2);
    }

    #[test]
    fn the_print_changes_with_every_mark() {
        let plain = serde_json::json!({"sessions": [{"id": "a"}, {"id": "b"}]});
        let mut prints = vec![stamped_print("fp", &plain)];
        for key in ["autoExtend", "workingBelow"] {
            let mut state = plain.clone();
            state["sessions"][0][key] = true.into();
            prints.push(stamped_print("fp", &state));
        }
        assert_ne!(prints[0], prints[1]);
        assert_ne!(prints[0], prints[2]);
        assert_ne!(prints[1], prints[2]);
    }

    /// Показ: снимок — до `show()` и до события, по которому страница открывает
    /// ввод задачи (`openAsk` сверяется со списком) или кадр ответов.
    #[test]
    fn a_shown_window_gets_the_snapshot_first() {
        let main = include_str!("main.rs");
        let body = |name: &str| {
            let (_, rest) = main.split_once(name).unwrap_or_else(|| panic!("{name} пропала"));
            rest.split_once("\n}\n").unwrap().0
        };
        let at = |body: &str, what: &str| body.find(what).unwrap_or_else(|| panic!("нет {what}"));

        let show = body("fn show_window(");
        assert!(at(show, "send_snapshot(") < at(show, "window.show()"));
        assert!(at(show, "window.show()") < at(show, "emit_answers_open("));
        // Страховка от гонки: обновление, пришедшее между снимком и `show()`,
        // поток повторяет по `Shown`.
        assert!(at(show, "window.show()") < at(show, "poller.shown()"));
        let ask = body("fn show_ask(");
        assert!(at(ask, "show_window(") < at(ask, "\"picker-ask\""));
        let answers = body("fn open_answers(");
        assert!(at(answers, "show_window(") < at(answers, "emit_answers_open("));
    }

    /// Свежий ответ главнее кэша: на скрытом окне снимок отстаёт до восьми
    /// минут, а раскладку группы жмут сразу после того, как head открыл детей.
    /// Отказ опроса откатывает на кэш и говорит об этом вторым значением.
    #[test]
    fn a_fresh_answer_beats_the_cache() {
        let (s, fell_back) =
            state_or_snapshot(Some(serde_json::json!({"sessions": [1]})), serde_json::json!({"sessions": []}));
        assert_eq!(s, serde_json::json!({"sessions": [1]}));
        assert!(!fell_back);
        let (s, fell_back) = state_or_snapshot(None, serde_json::json!({"sessions": []}));
        assert_eq!(s, serde_json::json!({"sessions": []}));
        assert!(fell_back);
    }

    /// Два ответа, отличающиеся только временем, — одно и то же состояние.
    ///
    /// Проверка здесь потому, что ошибка невидима: сравнивая ответы целиком,
    /// бэкофф не включился бы никогда — `generated` и `age` считаются от
    /// «сейчас» и отличаются на каждом опросе. Выглядело бы это как
    /// работающая функция.
    #[test]
    fn time_alone_is_not_a_change() {
        let a = serde_json::json!({
            "generated": 1000,
            "sessions": [{"id": "s1", "mtime": 500, "age": "1m", "live": true}],
        });
        let b = serde_json::json!({
            "generated": 2000,
            "sessions": [{"id": "s1", "mtime": 500, "age": "17m", "live": true}],
        });
        assert_eq!(fingerprint(&a), fingerprint(&b));
    }

    /// Настоящая активность отпечаток меняет.
    #[test]
    fn real_activity_changes_the_fingerprint() {
        let base = serde_json::json!({
            "generated": 1000,
            "sessions": [{"id": "s1", "mtime": 500, "age": "1m", "live": true}],
        });
        let touched = serde_json::json!({
            "generated": 1000,
            "sessions": [{"id": "s1", "mtime": 900, "age": "1m", "live": true}],
        });
        let died = serde_json::json!({
            "generated": 1000,
            "sessions": [{"id": "s1", "mtime": 500, "age": "1m", "live": false}],
        });
        assert_ne!(fingerprint(&base), fingerprint(&touched));
        assert_ne!(fingerprint(&base), fingerprint(&died));
    }

    /// Окна и снимки — тоже активность: их приносит тот же ответ.
    #[test]
    fn windows_and_snapshots_count() {
        let a = serde_json::json!({"generated": 1, "sessions": [], "snapshots": []});
        let b = serde_json::json!({
            "generated": 1, "sessions": [],
            "snapshots": [{"id": "snap1", "created": 5}],
        });
        assert_ne!(fingerprint(&a), fingerprint(&b));
    }

    /// Ответ не той формы отпечаток не роняет: чинить его здесь нечем, а
    /// поток обязан пережить любой мусор с той стороны.
    #[test]
    fn junk_does_not_panic() {
        assert_eq!(fingerprint(&serde_json::json!(null)), fingerprint(&serde_json::json!(null)));
        assert_ne!(fingerprint(&serde_json::json!("строка")), fingerprint(&serde_json::json!(7)));
    }

    /// Тишина растит такт до потолка, активность сбрасывает его на минуту.
    #[test]
    fn silence_doubles_activity_resets() {
        let mut d = BACKGROUND_MIN;
        for expected in [2u64, 4, 8, 8, 8] {
            d = next_delay(false, false, false, d);
            assert_eq!(d, Duration::from_secs(expected * 60), "такт после тишины");
        }
        assert_eq!(next_delay(false, false, true, d), BACKGROUND_MIN, "активность сбрасывает");
    }

    /// Показанный список опрашивается раз в секунду при любой предыстории.
    #[test]
    fn visible_list_always_ticks_every_second() {
        assert_eq!(next_delay(true, true, false, BACKGROUND_MAX), VISIBLE_TICK);
        assert_eq!(next_delay(true, true, true, VISIBLE_TICK), VISIBLE_TICK);
    }

    /// Видны только Ask или Answer, в том числе сразу после скрытия списка:
    /// реже секунды, и активность такт не меняет.
    #[test]
    fn ask_and_answers_alone_tick_every_ten_seconds() {
        assert_eq!(PANEL_TICK, Duration::from_secs(10));
        for prev in [VISIBLE_TICK, PANEL_TICK, BACKGROUND_MAX] {
            assert_eq!(next_delay(false, true, false, prev), PANEL_TICK);
            assert_eq!(next_delay(false, true, true, prev), PANEL_TICK);
        }
    }

    /// Текстовый, как соседи: `Hidden` не приходит, пока видно хоть одно окно,
    /// поэтому скрытие списка замечается только спросом на каждом витке.
    #[test]
    fn the_list_is_asked_on_every_turn() {
        let src = include_str!("poller.rs");
        let body = src.split_once("        std::thread::spawn(move || {").expect("поток пропал").1;
        let body = body.split_once("            loop {").expect("цикл пропал").1;
        let (line, _) = body
            .split_once("let list = ")
            .and_then(|(_, rest)| rest.split_once(';'))
            .expect("видимость списка перестали спрашивать в цикле");
        assert!(line.contains("Picker.visible(&app)"), "{line}");
    }

    /// Секундный такт, доставшийся от показанного окна, не удваивается в
    /// секунды: скрытое окно начинает с минуты, что бы ни стояло до него.
    #[test]
    fn hidden_window_never_ticks_faster_than_a_minute() {
        assert_eq!(next_delay(false, false, false, VISIBLE_TICK), BACKGROUND_MIN);
    }

    use crate::state_source::Source;

    /// Отказ одного источника не гасит второй. Молчаливое выпадение половины
    /// списка — худшее, что здесь может случиться: пропавшие сессии читаются
    /// как «сессий нет», и человек пойдёт искать сессию, а не чинить ssh.
    #[test]
    fn one_failure_does_not_hide_the_other_source() {
        let parts = vec![
            (Source::Ssh("remote-host".into()), Err("exited with 255".to_string())),
            (Source::Local, Ok(serde_json::json!({"generated": 1, "sessions": [{"id": "a"}]}))),
        ];
        let (state, error) = combine(parts);
        let state = state.expect("ответивший источник обязан дать список");
        assert_eq!(state["sessions"].as_array().unwrap().len(), 1);
        assert!(error.contains("remote-host"), "отказ обязан называть источник: {error}");
    }

    /// Отказ всех — прежняя ошибка на весь список, и состояния нет.
    #[test]
    fn all_failing_is_still_an_error() {
        let parts = vec![
            (Source::Ssh("remote-host".into()), Err("exited with 255".to_string())),
            (Source::Local, Err("ccfzf not found".to_string())),
        ];
        let (state, error) = combine::<serde_json::Value>(parts);
        assert!(state.is_none());
        assert!(error.contains("remote-host") && error.contains("local"), "{error}");
    }

    /// Все ответили — ошибки нет вовсе.
    #[test]
    fn success_clears_the_error() {
        let parts = vec![(Source::Local, Ok(serde_json::json!({"generated": 1, "sessions": []})))];
        let (state, error) = combine(parts);
        assert!(state.is_some());
        assert_eq!(error, "");
    }

    #[test]
    fn the_burst_has_three_steps_and_then_ends() {
        assert_eq!(BURST.len(), 3, "расписание названо в спеке: 3, 8, 20 секунд");
        assert_eq!(BURST[0], Duration::from_secs(3));
        // Отдаётся смещение следующего шага от действия: вычитание живёт в
        // одном месте — в `burst_sleep`, где считается сон.
        assert_eq!(burst_next(0), Some((1, Duration::from_secs(8))));
        assert_eq!(burst_next(1), Some((2, Duration::from_secs(20))));
        assert_eq!(burst_next(2), None, "после третьего шага — обычный бэкофф");
    }

    /// Прогон расписания ровно так, как его проходит поток: решение «пора
    /// ли», опрос, шаг, сон до своей точки. `wakes` — чужие пробуждения
    /// (секунды от действия), приходящие не по своему сну: `Hidden`, посланный
    /// страницей следом за `Opened`, сигнал трекера, что угодно ещё.
    ///
    /// Возвращает моменты опросов, считая от якоря.
    fn a_burst_run(wakes: &[u64]) -> Vec<Duration> {
        let mut step = 0;
        let mut now = Duration::ZERO;
        let mut polls = Vec::new();
        for _ in 0..100 {
            if burst_due(step, now) {
                polls.push(now);
                match burst_next(step) {
                    Some((next, _)) => step = next,
                    None => return polls,
                }
            }
            let till = now + burst_sleep(step, now);
            now = wakes
                .iter()
                .map(|s| Duration::from_secs(*s))
                .filter(|w| *w > now && *w < till)
                .min()
                .unwrap_or(till);
        }
        panic!("расписание не кончилось — всплеск зациклился");
    }

    #[test]
    fn burst_polls_land_at_three_eight_and_twenty_seconds() {
        // Стеречь надо смещения, названные спекой, а не промежуточную
        // арифметику: перепиши кто-нибудь `burst_next` или `burst_sleep` —
        // порознь они сойдутся сами с собой, а точки разъедутся.
        assert_eq!(
            a_burst_run(&[]),
            vec![Duration::from_secs(3), Duration::from_secs(8), Duration::from_secs(20)],
            "весь всплеск обязан уложиться в двадцать секунд — в порог дампа"
        );
    }

    #[test]
    fn no_poll_comes_sooner_than_three_seconds_after_the_action() {
        // Разбудить поток может что угодно, и ни один из будильников не вправе
        // стронуть первый опрос: терминал ещё не поднялся, сессия ещё не
        // родилась, и принудительный дамп ушёл бы впустую.
        assert!(!burst_due(0, Duration::ZERO), "разбудили сразу — опрашивать рано");
        assert!(!burst_due(0, Duration::from_millis(2999)));
        assert!(burst_due(0, Duration::from_secs(3)));
    }

    #[test]
    fn an_unrelated_wakeup_mid_burst_does_not_shift_the_schedule() {
        // Живой случай, из-за которого якорь и заведён: страница зовёт
        // `spawn_detached` (там `opened`), а следом `hide_picker` (там
        // `hidden`), и `Hidden` лежит в канале уже к первому сну. На цепочке
        // относительных снов это давало опросы на +0, +5 и +17: первый — тот
        // самый, которого спека запрещает, и он же тратил дамп впустую.
        let точки = vec![Duration::from_secs(3), Duration::from_secs(8), Duration::from_secs(20)];
        assert_eq!(a_burst_run(&[1]), точки, "Hidden сразу за Opened");
        assert_eq!(a_burst_run(&[1, 4, 5, 9, 12, 19]), точки, "и трекер, и что угодно ещё");
    }

    #[test]
    fn a_burst_sleep_is_the_remainder_up_to_its_own_point() {
        assert_eq!(burst_sleep(0, Duration::ZERO), Duration::from_secs(3));
        assert_eq!(burst_sleep(0, Duration::from_secs(1)), Duration::from_secs(2));
        assert_eq!(burst_sleep(1, Duration::from_secs(3)), Duration::from_secs(5));
        // Опоздали (долгий ssh) — спать нечего, опрос немедленный.
        assert_eq!(burst_sleep(2, Duration::from_secs(25)), Duration::ZERO);
    }

    #[test]
    fn the_first_burst_step_is_never_sooner_than_three_seconds() {
        // Раньше — впустую: терминал ещё не поднялся, сессия ещё не родилась.
        assert!(BURST[0] >= Duration::from_secs(3));
    }

    #[test]
    fn a_sleep_slice_is_shorter_than_the_background_tick() {
        assert_eq!(SIGNAL_TICK, Duration::from_secs(1));
        assert!(SIGNAL_TICK < BACKGROUND_MIN, "иначе сигнал ничего бы не ускорил");
    }

    #[test]
    fn the_signal_does_not_wake_a_disabled_background() {
        // Текстовый: поведение потока в тесте не поднять, а правило молчаливое
        // — разреши мы сторожу работать при idle, выключенный человеком
        // фоновый опрос воскресал бы сам собой.
        let src = include_str!("poller.rs");
        let body = src
            .split_once("let watching = ")
            .expect("выбор сторожа пропал — тест сторожит не то")
            .1;
        let (body, _) = body.split_once(';').expect("строка не закрыта");
        assert!(body.contains("!idle"), "сторож смотрится только при работающем фоне");
        assert!(body.contains("!list"), "список и так опрашивает раз в секунду");
        assert!(!body.contains("!visible"), "при такте Ask и Answer сторож нужен, как у скрытого окна");
    }

    #[test]
    fn a_burst_asks_for_a_fresh_dump_and_an_ordinary_poll_does_not() {
        // Без принудительного дампа всплеск ушёл бы впустую: STATE_DUMP_MAX_AGE
        // в агрегаторе тридцать секунд, а весь всплеск укладывается в двадцать.
        //
        // `split_once`, а не `contains`: последний нашёл бы собственный литерал
        // этого же теста и прошёл бы при удалённой боевой строке. Первое
        // вхождение — боевое, `mod tests` в файле идёт последним.
        let src = include_str!("poller.rs");
        let body = src
            .split_once("let fresh_dump = ")
            .expect("свежий дамп перестали просить — тест сторожит не то")
            .1;
        let (body, _) = body.split_once(';').expect("строка не закрыта");
        assert!(body.contains("bursting.is_some()"), "свежий дамп просят ровно опросы всплеска");
    }

    #[test]
    fn a_visible_window_never_bursts() {
        // Текстовый, как соседи: тела потока в юнит-тесте не поднять. Правило
        // молчаливое вдвойне — под всплеском срок сна считается от якоря, и
        // `visible` в нём не участвует вовсе: побеги всплеск при показанном
        // окне, секундный такт списка стал бы трёхсекундным.
        //
        // Проверяются ВСЕ вхождения, а не первое. Их два — гейт опроса и срок
        // сна, — и прежний сторож брал первое: замена второго на голое `burst`
        // оставляла все тесты зелёными, а открытый список замирал на три
        // секунды после каждого Enter. Заведи третье место — оно попадёт сюда
        // само.
        let src = include_str!("poller.rs");
        // Боевая часть: `mod tests` идёт последним, и литерал этого же теста
        // сторожить самого себя не должен.
        let (code, _) = src.split_once("mod tests").expect("mod tests пропал — тест сторожит не то");
        let mut seen = 0;
        for tail in code.split("let bursting = ").skip(1) {
            let (line, _) = tail.split_once(';').expect("строка не закрыта");
            assert!(line.contains("visible"), "всплеск идёт только у скрытого окна: {line}");
            assert!(line.contains("None"), "показанному окну всплеск не отдаётся: {line}");
            seen += 1;
        }
        assert!(seen >= 2, "мест два — гейт опроса и срок сна; найдено {seen}");
    }

    #[test]
    fn an_idle_machine_is_asked_about_only_where_it_may_decide_anything() {
        // Текстовый, как соседи: тела потока в юнит-тесте не поднять. Правило
        // молчаливое трижды. Показанному окну простой решать нечего — его такт
        // секундный. Выключенный человеком фон простой воскрешать не вправе:
        // спроси мы отметку раньше `idle`, и `backgroundRefresh: false` начал
        // бы ходить по ssh раз в минуту. А всплеск завело своё же действие
        // человека — он младше любого порога, и перебить его простой значило бы
        // потерять окно только что открытой сессии.
        let src = include_str!("poller.rs");
        let body = src
            .split_once("let away = ")
            .expect("простой перестали спрашивать — тест сторожит не то")
            .1;
        let (body, _) = body.split_once(';').expect("строка не закрыта");
        assert!(body.contains("!visible"), "показанное окно опрашивает раз в секунду");
        assert!(body.contains("!idle"), "выключенный фон простой не воскрешает");
        assert!(body.contains("bursting.is_none()"), "всплеск простой перебивает целиком");
    }

    #[test]
    fn an_idle_machine_keeps_feeding_the_dump() {
        // Порядок величин, а не вкусовщина: дамп читает панель openHASP, и
        // такт простоя — это её отставание. Порог агрегатора тридцать секунд,
        // и подниматься сильно выше нельзя по той же причине, по какой
        // ограничен BACKGROUND_MAX.
        assert_eq!(AWAY_AFTER, Duration::from_secs(300));
        assert_eq!(AWAY_DUMP_TICK, Duration::from_secs(60));
        assert!(AWAY_DUMP_TICK <= BACKGROUND_MAX, "в простое панель отставать больше не должна");
        assert!(SIGNAL_TICK < AWAY_DUMP_TICK, "кусок сна короче такта дампа");
    }

    #[test]
    fn a_local_source_gets_no_dump_of_its_own() {
        // Ничего не запускает: `dump_args` у местного источника `None`, и
        // дальше вызова дело не доходит. Проверка именно про это — местная
        // ветка на Windows про `--dump` не знает, и отказ разбора аргументов
        // лёг бы в строку ошибки раз в минуту.
        assert_eq!(dump_once(&[Source::Local]), "");
        assert_eq!(dump_once(&[]), "");
    }

    #[test]
    fn returning_from_idle_starts_the_backoff_over() {
        // Иначе вернувшийся человек получил бы список, застывший к началу
        // простоя, и ждал бы до восьми минут — ровно та беда, ради которой
        // заведены и сигнал трекера, и всплеск.
        let src = include_str!("poller.rs");
        let body = src
            .split_once("if was_away && !away")
            .expect("сброс бэкоффа на возврате пропал — тест сторожит не то")
            .1;
        let (body, _) = body.split_once('}').expect("ветка не закрыта");
        assert!(body.contains("BACKGROUND_MIN"), "бэкофф начинается заново");
        assert!(
            src.split_once("if was_away && !away").unwrap().1.starts_with(" && !visible"),
            "показанному окну такт ставит ветка Shown, и перебивать её нельзя",
        );
    }

    #[test]
    fn showing_the_window_cancels_the_burst() {
        // Пауза при `visible` его бы только придержала, а якорь остался бы
        // взведённым: человек, открывший сессию и тут же вернувший пикер,
        // получил бы досиженный всплеск посреди работы со списком.
        let src = include_str!("poller.rs");
        let body = src
            .split_once("Woke::Got(Signal::Shown) => {")
            .expect("ветка показа пропала — тест сторожит не то")
            .1;
        let (body, _) = body.split_once("Woke::Got(").expect("ветка не закрыта");
        assert!(body.contains("burst = None"), "показ окна гасит всплеск, а не откладывает");
    }

    #[test]
    fn next_snooze_due_picks_earliest_future_deadline() {
        let data = serde_json::json!({
            "active": {
                "past": 900,
                "exact": 1000,
                "later": 2500,
                "soon": 1200,
                "bad": -5,
                "str": "1100",
            },
            "woken": { "w": { "at": 1050, "blink": true } }
        });
        assert_eq!(next_snooze_due(&data, 1000), 1200);
        assert_eq!(next_snooze_due(&data, 1200), 2500);
        assert_eq!(next_snooze_due(&data, 2500), 0);
        assert_eq!(next_snooze_due(&serde_json::json!({}), 1000), 0);
    }
}
