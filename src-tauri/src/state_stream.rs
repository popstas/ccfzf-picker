//! Поток состояния: один долгий `ssh … ccfzf --follow` вместо ssh на каждый
//! опрос (ccfzf `docs/state.md`).
//!
//! Здесь только учёт потоков: кому положен, жив ли, когда поднять снова. Живёт
//! он в потоке опроса (`poller.rs`), и тот же поток складывает ответы с
//! ответами остальных источников.

use std::collections::HashMap;
use std::io::{BufRead, Write};
use std::process::Stdio;
use std::time::{Duration, Instant};

use serde_json::Value;

use crate::state_memo::{Absorbed, Memo, FIELD};
use crate::state_source::Source;

/// Как часто читатель подаёт голос в stdin: 30 с тишины — и `--follow` выходит.
const PULSE: Duration = Duration::from_secs(5);
/// Паузы перед повтором: первая, дальше вдвое, не длиннее второй.
const RETRY_MIN: Duration = Duration::from_secs(5);
const RETRY_MAX: Duration = Duration::from_secs(60);

/// Сколько тишины в потоке — это уже его смерть.
fn silence_limit(interval: u64) -> Duration {
    Duration::from_secs((3 * interval).max(5))
}

fn generated(answer: &Value) -> f64 {
    answer.get("generated").and_then(Value::as_f64).unwrap_or(0.0)
}

/// Что поток принёс.
pub enum Msg {
    Line(Value),
    Down,
}

/// Весть от потока. `id` — какого именно запуска: от убитого приходят вдогонку.
pub struct Event {
    pub label: String,
    pub id: u64,
    pub msg: Msg,
}

/// Запущенный поток. `stop` гасит процесс и называет, чем он кончился.
pub trait Running {
    fn stop(&mut self) -> String;
}

/// Чем поднимается поток: в деле `ssh_follow`, в тестах подделка.
pub type Spawn = Box<dyn FnMut(&Source, u64, u64) -> Result<Box<dyn Running>, String>>;

/// Что строка потока значит для пикера.
#[derive(Debug, PartialEq)]
pub enum Took {
    /// Ничего: чужой или убитый запуск.
    Nothing,
    /// Документ приехал заново.
    Changed,
    /// Ответ тот же, свежее только `generated`.
    Same,
    /// Поток умер — источник снова опрашивается.
    Down,
}

struct Live {
    child: Box<dyn Running>,
    id: u64,
    interval: u64,
    heard: Instant,
    /// Своя память, а не общая с опросом: разовый `fetch` посреди потока увёл бы
    /// общий отпечаток, и следующее `unchanged` нечем было бы подменить.
    memo: Memo,
    answer: Option<Value>,
}

#[derive(Default)]
struct Slot {
    /// Последний полный ответ объявил `"follow": true`. Старый ccfzf принял бы
    /// флаг за имя проекта.
    follow: bool,
    /// `generated` последнего разового ответа: строка потока старее его не берётся.
    polled_at: f64,
    live: Option<Live>,
    retry: Option<(Instant, Duration)>,
    /// Последнее сказанное в журнал (жив ли): строка на смену состояния, а не
    /// на попытку.
    logged: Option<bool>,
}

pub struct Streams {
    spawn: Spawn,
    slots: HashMap<String, Slot>,
    next_id: u64,
}

impl Streams {
    pub fn new(spawn: Spawn) -> Streams {
        Streams { spawn, slots: HashMap::new(), next_id: 0 }
    }

    /// Запомнить по удачному разовому ответу, объявил ли источник поток и когда
    /// этот ответ дан.
    pub fn note(&mut self, source: &Source, answer: &Value) {
        if matches!(source, Source::Ssh(_)) {
            let slot = self.slots.entry(source.label()).or_default();
            slot.follow = answer.get("follow").and_then(Value::as_bool) == Some(true);
            slot.polled_at = generated(answer);
        }
    }

    /// Привести потоки к нужному: `interval` `None` — окна скрыты.
    pub fn sync(&mut self, sources: &[Source], interval: Option<u64>, now: Instant) {
        self.slots.retain(|label, slot| {
            let keep = sources.iter().any(|s| s.label() == *label);
            if !keep {
                slot.kill();
            }
            keep
        });
        for source in sources {
            let label = source.label();
            let Some(slot) = self.slots.get_mut(&label) else { continue };
            let Some(want) = interval.filter(|_| slot.follow) else {
                slot.kill();
                slot.retry = None;
                continue;
            };
            if slot.live.as_ref().is_some_and(|l| l.interval != want) {
                slot.kill();
            }
            if slot.live.is_some() || slot.retry.is_some_and(|(at, _)| now < at) {
                continue;
            }
            self.next_id += 1;
            match (self.spawn)(source, want, self.next_id) {
                Ok(child) => {
                    slot.live = Some(Live {
                        child,
                        id: self.next_id,
                        interval: want,
                        heard: now,
                        memo: Memo::default(),
                        answer: None,
                    });
                }
                Err(e) => slot.fail(&label, &e, now),
            }
        }
    }

    /// Разобрать весть от потока.
    pub fn take(&mut self, event: Event, now: Instant) -> Took {
        let Some(slot) = self.slots.get_mut(&event.label) else { return Took::Nothing };
        if slot.live.as_ref().map(|l| l.id) != Some(event.id) {
            return Took::Nothing;
        }
        let source = Source::from_label(&event.label);
        let took = match (event.msg, slot.live.as_mut()) {
            (Msg::Line(reply), Some(live)) => live.absorb(&source, reply, now),
            _ => Took::Down,
        };
        match took {
            Took::Down => slot.fail(&event.label, "", now),
            _ => {
                if slot.logged != Some(true) {
                    ccfzf_log!("state stream from {}: up", event.label);
                }
                slot.logged = Some(true);
                slot.retry = None;
            }
        }
        took
    }

    /// Убить замолчавшие. `true` — хоть один, и его источник пора опросить.
    pub fn expire(&mut self, now: Instant) -> bool {
        let mut any = false;
        for (label, slot) in &mut self.slots {
            if slot.live.as_ref().is_some_and(|l| now.duration_since(l.heard) > silence_limit(l.interval)) {
                slot.fail(label, "silent", now);
                any = true;
            }
        }
        any
    }

    /// Ответ живого потока. `None` — источник опрашивается обычной дорогой:
    /// потока нет, он ещё не прислал первой строки или его ответ старше
    /// разового. Последнее бывает: строка, посчитанная до `poll_now`, ждёт в
    /// канале, пока поток опроса сидит в ssh, и откатила бы список (закрытая
    /// сессия вернулась бы на секунду). Служба ставит `generated` в момент
    /// ответа и отвечает по одному, так что старшинство по нему точное.
    pub fn answer(&self, source: &Source) -> Option<&Value> {
        let slot = self.slots.get(&source.label())?;
        slot.live.as_ref()?.answer.as_ref().filter(|a| generated(a) >= slot.polled_at)
    }

    /// Есть ли запущенные: спящему опросу тогда надо поглядывать на тишину.
    pub fn running(&self) -> bool {
        self.slots.values().any(|s| s.live.is_some())
    }

    /// Сменились настройки: та же метка могла стать другой машиной.
    pub fn reset(&mut self) {
        for slot in self.slots.values_mut() {
            slot.kill();
        }
        self.slots.clear();
    }
}

impl Slot {
    fn kill(&mut self) -> Option<String> {
        self.live.take().map(|mut l| l.child.stop())
    }

    fn fail(&mut self, label: &str, why: &str, now: Instant) {
        let status = self.kill().unwrap_or_default();
        let wait = self.retry.map_or(RETRY_MIN, |(_, prev)| (prev * 2).min(RETRY_MAX));
        self.retry = Some((now + wait, wait));
        if self.logged != Some(false) {
            ccfzf_log!("state stream from {label}: down, polling ({why}{status})");
            self.logged = Some(false);
        }
    }
}

impl Live {
    fn absorb(&mut self, source: &Source, reply: Value, now: Instant) -> Took {
        self.heard = now;
        if reply.get("unchanged").and_then(Value::as_bool) == Some(true) {
            // Мимо `Memo::absorb`: тот отдал бы копию всего документа на каждую
            // секунду, а меняется здесь одно `generated`.
            let same = self.memo.key_for(source).as_deref() == reply.get(FIELD).and_then(Value::as_str);
            let Some(obj) = self.answer.as_mut().and_then(Value::as_object_mut).filter(|_| same) else {
                return Took::Down;
            };
            if let Some(g) = reply.get("generated") {
                obj.insert("generated".to_string(), g.clone());
            }
            return Took::Same;
        }
        // Не ответ `--state` (`{}`, `null`) заглушил бы опрос, а тишину не нарушил.
        if !reply.get("sessions").is_some_and(Value::is_array) {
            return Took::Down;
        }
        match self.memo.absorb(source, Ok(reply)) {
            Absorbed::Ready(answer) => {
                self.answer = Some(answer);
                Took::Changed
            }
            _ => Took::Down,
        }
    }
}

/// Читать поток по строке. Строка без `\n` — смерть процесса посреди письма:
/// выбрасывается. `false` из `on_line` — читать дальше незачем.
fn read_lines(mut reader: impl BufRead, mut on_line: impl FnMut(&[u8]) -> bool) {
    let mut line = Vec::new();
    loop {
        line.clear();
        match reader.read_until(b'\n', &mut line) {
            Ok(_) if line.last() == Some(&b'\n') => {
                if !on_line(&line) {
                    return;
                }
            }
            _ => return,
        }
    }
}

struct Ssh(std::process::Child);

impl Running for Ssh {
    fn stop(&mut self) -> String {
        let _ = self.0.kill();
        self.0.wait().map(|s| s.to_string()).unwrap_or_default()
    }
}

/// Поднять поток по ssh: один поток пишет пульс, другой читает ответы. Оба
/// кончаются сами, когда убит процесс.
pub fn ssh_follow(
    host: &str,
    interval: u64,
    emit: impl Fn(Msg) + Send + 'static,
) -> Result<Box<dyn Running>, String> {
    let mut child = crate::state_source::follow_command(host, interval)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("failed to start: {e}"))?;
    let (Some(mut stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else {
        return Err("ssh has no pipes".to_string());
    };
    std::thread::spawn(move || {
        while stdin.write_all(b"\n").and_then(|_| stdin.flush()).is_ok() {
            std::thread::sleep(PULSE);
        }
    });
    std::thread::spawn(move || {
        read_lines(std::io::BufReader::new(stdout), |line| {
            serde_json::from_slice(line).map(|v| emit(Msg::Line(v))).is_ok()
        });
        emit(Msg::Down);
    });
    Ok(Box::new(Ssh(child)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::cell::RefCell;
    use std::rc::Rc;

    /// Что поднято и что погашено: `(метка, такт, номер)` и номера.
    #[derive(Default)]
    struct Log {
        started: Vec<(String, u64, u64)>,
        stopped: Vec<u64>,
    }

    struct Fake(Rc<RefCell<Log>>, u64);

    impl Running for Fake {
        fn stop(&mut self) -> String {
            self.0.borrow_mut().stopped.push(self.1);
            String::new()
        }
    }

    fn streams() -> (Streams, Rc<RefCell<Log>>) {
        let log = Rc::new(RefCell::new(Log::default()));
        let inner = log.clone();
        let spawn: Spawn = Box::new(move |source, interval, id| {
            inner.borrow_mut().started.push((source.label(), interval, id));
            Ok(Box::new(Fake(inner.clone(), id)) as Box<dyn Running>)
        });
        (Streams::new(spawn), log)
    }

    fn alive(log: &Rc<RefCell<Log>>) -> usize {
        log.borrow().started.len() - log.borrow().stopped.len()
    }

    fn host(name: &str) -> Source {
        Source::Ssh(name.into())
    }

    fn full(generated: u64) -> Value {
        json!({"generated": generated, "follow": true, "fingerprint": "0123456789abcdef", "sessions": [{"id": "a"}]})
    }

    fn unchanged(generated: u64) -> Value {
        json!({"unchanged": true, "generated": generated, "fingerprint": "0123456789abcdef"})
    }

    fn line(source: &Source, id: u64, v: Value) -> Event {
        Event { label: source.label(), id, msg: Msg::Line(v) }
    }

    fn down(source: &Source, id: u64) -> Event {
        Event { label: source.label(), id, msg: Msg::Down }
    }

    #[test]
    fn rf3_a_source_that_declared_nothing_gets_no_flag() {
        let (mut s, log) = streams();
        let now = Instant::now();
        let (old, local) = (host("mac"), Source::Local);
        s.sync(&[old.clone()], Some(1), now);
        s.note(&old, &json!({"sessions": []}));
        s.note(&local, &full(1));
        s.sync(&[old, local], Some(1), now);
        assert!(log.borrow().started.is_empty());
    }

    #[test]
    fn the_stream_answers_after_its_first_line_and_follows_unchanged() {
        let (mut s, _log) = streams();
        let now = Instant::now();
        let a = host("a");
        s.note(&a, &full(1));
        s.sync(&[a.clone()], Some(1), now);
        // Первой строки ещё нет — источник опрашивается как раньше.
        assert!(s.answer(&a).is_none() && s.running());
        assert_eq!(s.take(line(&a, 1, full(10)), now), Took::Changed);
        assert_eq!(s.take(line(&a, 1, unchanged(11)), now), Took::Same);
        let answer = s.answer(&a).unwrap();
        assert_eq!(answer["generated"], 11);
        assert_eq!(answer["sessions"][0]["id"], "a");
        assert!(answer.get(FIELD).is_none(), "документ для слияния — прежней формы");
    }

    #[test]
    fn rf4_ten_shows_leave_at_most_one_process() {
        let (mut s, log) = streams();
        let a = host("a");
        s.note(&a, &full(1));
        let now = Instant::now();
        for _ in 0..10 {
            s.sync(&[a.clone()], Some(1), now);
            assert_eq!(alive(&log), 1);
            s.sync(&[a.clone()], None, now);
            assert_eq!(alive(&log), 0);
        }
        assert_eq!(log.borrow().started.len(), 10);
        // Смена класса окна — тот же поток с другим тактом, а не второй.
        s.sync(&[a.clone()], Some(1), now);
        s.sync(&[a.clone()], Some(10), now);
        s.sync(&[a], Some(10), now);
        assert_eq!(alive(&log), 1);
        assert_eq!(log.borrow().started.last().map(|x| x.1), Some(10));
    }

    #[test]
    fn rf5_a_torn_line_reaches_nobody() {
        let mut got = Vec::new();
        read_lines(&b"{\"a\":1}\n{\"a\":2}"[..], |l| {
            got.push(l.to_vec());
            true
        });
        assert_eq!(got, [b"{\"a\":1}\n".to_vec()]);
    }

    #[test]
    fn rf6_one_stream_leaves_the_other_source_to_polling() {
        let (mut s, log) = streams();
        let now = Instant::now();
        let (a, b) = (host("a"), host("b"));
        s.note(&a, &full(1));
        s.note(&b, &json!({"sessions": []}));
        s.sync(&[a.clone(), b.clone()], Some(1), now);
        s.take(line(&a, 1, full(2)), now);
        assert!(s.answer(&a).is_some() && s.answer(&b).is_none());
        assert_eq!(alive(&log), 1);
    }

    #[test]
    fn rf7_new_settings_close_the_old_stream() {
        let (mut s, log) = streams();
        let now = Instant::now();
        let (a, b) = (host("a"), host("b"));
        s.note(&a, &full(1));
        s.sync(&[a.clone()], Some(1), now);
        s.take(line(&a, 1, full(2)), now);
        s.sync(&[b.clone()], Some(1), now);
        assert_eq!(alive(&log), 0);
        assert!(s.answer(&a).is_none());
        // Та же метка могла стать другой машиной: всё, включая `follow`, заново.
        s.note(&a, &full(1));
        s.sync(&[a.clone()], Some(1), now);
        s.reset();
        s.sync(&[a], Some(1), now);
        assert_eq!(alive(&log), 0);
    }

    #[test]
    fn a_dead_stream_is_polled_at_once_and_retried_ever_later() {
        let (mut s, log) = streams();
        let start = Instant::now();
        let a = host("a");
        s.note(&a, &full(1));
        let sec = Duration::from_secs;
        let mut now = start;
        for wait in [5, 10, 20, 40, 60, 60] {
            s.sync(&[a.clone()], Some(1), now);
            let id = log.borrow().started.last().unwrap().2;
            assert_eq!(s.take(down(&a, id), now), Took::Down);
            assert!(s.answer(&a).is_none(), "следующий виток опрашивает");
            let before = log.borrow().started.len();
            s.sync(&[a.clone()], Some(1), now + sec(wait - 1));
            assert_eq!(log.borrow().started.len(), before, "пауза {wait} с не выдержана");
            now += sec(wait);
        }
        // Удачная строка возвращает паузу к первой.
        s.sync(&[a.clone()], Some(1), now);
        let id = log.borrow().started.last().unwrap().2;
        s.take(line(&a, id, full(2)), now);
        s.take(down(&a, id), now);
        s.sync(&[a], Some(1), now + sec(5));
        assert_eq!(alive(&log), 1);
    }

    #[test]
    fn a_line_that_is_not_a_state_answer_breaks_the_stream() {
        for junk in [json!({}), json!(null), json!({"sessions": 1})] {
            let (mut s, _log) = streams();
            let now = Instant::now();
            let a = host("a");
            s.note(&a, &full(1));
            s.sync(&[a.clone()], Some(1), now);
            assert_eq!(s.take(line(&a, 1, junk), now), Took::Down);
            assert!(s.answer(&a).is_none());
        }
    }

    #[test]
    fn silence_kills_the_stream_and_a_late_word_from_it_is_ignored() {
        let (mut s, log) = streams();
        let now = Instant::now();
        let a = host("a");
        s.note(&a, &full(1));
        s.sync(&[a.clone()], Some(10), now);
        s.take(line(&a, 1, full(2)), now);
        assert!(!s.expire(now + Duration::from_secs(30)));
        assert!(s.expire(now + Duration::from_secs(31)));
        assert_eq!(alive(&log), 0);
        assert_eq!(s.take(line(&a, 1, full(3)), now), Took::Nothing);
        assert_eq!(silence_limit(1), Duration::from_secs(5));
    }

    /// Разовый ответ свежее строк, посчитанных до него: те список не откатывают.
    #[test]
    fn a_line_older_than_the_one_shot_answer_does_not_roll_the_list_back() {
        use crate::poller::{due_sources, parts_of};
        let (mut s, _log) = streams();
        let now = Instant::now();
        let a = host("a");
        let sources = [a.clone()];
        s.note(&a, &full(1));
        s.sync(&sources, Some(1), now);
        s.take(line(&a, 1, full(10)), now);
        // `poll_now`: сессию закрыли, разовый ответ дан в 12.
        let closed = json!({"generated": 12, "follow": true, "sessions": []});
        s.note(&a, &closed);
        let polled = std::collections::HashMap::from([(a.label(), Ok(closed))]);
        // Строка «без изменений» от 11 ждала в канале: она про документ с сессией.
        assert_eq!(s.take(line(&a, 1, unchanged(11)), now), Took::Same);
        assert!(s.answer(&a).is_none());
        let parts = parts_of(&sources, &polled, &s, &[]);
        assert_eq!(parts[0].1.as_ref().unwrap()["sessions"], json!([]));
        assert_eq!(due_sources(&sources, true, None, now, &s).len(), 1);
        // Строка, данная после разового ответа, снова главная.
        s.take(line(&a, 1, full(13)), now);
        assert_eq!(s.answer(&a).unwrap()["generated"], 13);
        assert_eq!(parts_of(&sources, &polled, &s, &[])[0].1.as_ref().unwrap()["generated"], 13);
    }

    #[test]
    fn a_live_stream_takes_the_planned_poll_and_a_dead_one_gives_it_back() {
        use crate::poller::due_sources;
        let (mut s, _log) = streams();
        let now = Instant::now();
        let (a, local) = (host("a"), Source::Local);
        let sources = [a.clone(), local.clone()];
        s.note(&a, &full(1));
        s.sync(&sources, Some(1), now);
        assert_eq!(due_sources(&sources, true, None, now, &s).len(), 2, "до первой строки — опрос");
        s.take(line(&a, 1, full(2)), now);
        assert_eq!(due_sources(&sources, true, None, now, &s), [&local]);
        assert_eq!(due_sources(&sources, false, Some(now), now, &s).len(), 2, "poll_now и трекер спрашивают всех");
        s.take(down(&a, 1), now);
        assert_eq!(due_sources(&sources, true, None, now, &s).len(), 2);
    }

    #[test]
    fn an_unchanged_without_its_full_answer_breaks_the_stream() {
        let (mut s, _log) = streams();
        let now = Instant::now();
        let a = host("a");
        s.note(&a, &full(1));
        s.sync(&[a.clone()], Some(1), now);
        assert_eq!(s.take(line(&a, 1, unchanged(2)), now), Took::Down);
    }
}
