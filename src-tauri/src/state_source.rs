use crate::proc::hidden_command;
use std::io::{Read, Write};
use std::process::Stdio;

/// Метка местного источника — она же значение поля `source` у его строк.
///
/// `sshHost`, буквально равный `local`, зарезервирован: обратный разбор
/// (`from_label`) принял бы его за местный источник и пошёл бы не по ssh.
/// Случай выдуманный, а вторая дорога различать их стоила бы поля рядом с
/// меткой в каждой строке ответа.
pub const LOCAL_LABEL: &str = "local";

/// Кого спрашивать. Дорог две, и они не сводятся друг к другу: у ssh чужой
/// шелл на той стороне, у местного вызова — свой процесс и никакого шелла.
#[derive(Clone, Debug, PartialEq)]
pub enum Source {
    Ssh(String),
    Local,
}

impl Source {
    /// Как источник называется в поле `source` строки.
    ///
    /// `sshHost` отдаётся дословно, включая форму `user@host`: этой же строкой
    /// потом адресуются действия, и приведи её пикер к «красивому» имени
    /// машины — ssh пошёл бы не туда.
    pub fn label(&self) -> String {
        match self {
            Source::Ssh(host) => host.clone(),
            Source::Local => LOCAL_LABEL.to_string(),
        }
    }

    pub fn from_label(label: &str) -> Source {
        if label == LOCAL_LABEL {
            Source::Local
        } else {
            Source::Ssh(label.to_string())
        }
    }
}

/// Источники по конфигу. Пустой список — «спрашивать некого», и это
/// единственная проверка ненастроенности: раньше их было две (`check_ssh_host`
/// в Rust и `sshHostMissing()` на странице), и второе правило про то же самое
/// молчало бы, разойдись с первым. Пустым он остался достижим и после того,
/// как местный источник стал умолчанием: его выключают явным `false`.
pub fn sources_from(config: &serde_json::Value) -> Vec<Source> {
    let mut out = Vec::new();
    let host = config
        .get("sshHost")
        .and_then(|v| v.as_str())
        .unwrap_or_default()
        .trim();
    if !host.is_empty() {
        out.push(Source::Ssh(host.to_string()));
    }
    // Умолчание — «спрашивать»: местный источник выключает только явный
    // `false`. Развилки по системе здесь нет и на Windows: bash-обёртки там
    // нет, но местный источник работает — `local_ccfzf::resolve` зовёт
    // вырезанный из вшитой копии python-блок через `python`/`python3` из PATH.
    // Без питона в PATH источник отказывает поимённо (`neither python nor
    // python3 is on PATH`), и такой машине ключ пишется явным `false`. Второй
    // довод против развилки — тот же ключ читает страница (проверка
    // ненастроенности и галка в настройках), и умолчание, разное у Rust и у
    // неё, окно настроек молча увезло бы в `config.yaml` обратной записью.
    if config.get("localSource").and_then(|v| v.as_bool()) != Some(false) {
        out.push(Source::Local);
    }
    out
}

/// Переменная, которой пикер просит агрегатор переписать дамп немедленно.
///
/// Имя названо здесь один раз на обе дороги: по ssh оно уезжает приставкой к
/// команде, местному вызову ставится через `Command::env`. Второе написание
/// разошлось бы с первым молча — ответ пришёл бы прежний, а дамп остался бы
/// старым, и всплеск опроса ушёл бы впустую.
pub const DUMP_ENV: &str = "CCFZF_STATE_DUMP_MAX_AGE";

/// Приставка к удалённой команде.
fn dump_env_prefix(fresh_dump: bool) -> String {
    if fresh_dump {
        format!("{DUMP_ENV}=0 ")
    } else {
        String::new()
    }
}

/// Аргументы вызова `--state`, свои у каждой дороги.
///
/// Через ssh уезжает одна строка: её заново разбирает удалённый шелл, и
/// `ccfzf --state` там команда. Местный вызов шелла не поднимает вовсе —
/// `--state` обязан быть отдельным аргументом процесса.
///
/// `if_changed` — отпечаток прошлого ответа этого же источника
/// (`state_memo.rs`). Форма проверяется здесь второй раз, хотя память кладёт
/// только проверенное: строка уезжает в чужой шелл, и сторож у самой двери
/// дешевле, чем довод «туда не попадёт».
fn state_args(source: &Source, fresh_dump: bool, if_changed: Option<&str>) -> Vec<String> {
    let key = if_changed.filter(|fp| crate::state_memo::looks_like_fingerprint(fp));
    match source {
        Source::Ssh(_) => vec![match key {
            Some(fp) => format!("{}ccfzf --state --if-changed {fp}", dump_env_prefix(fresh_dump)),
            None => format!("{}ccfzf --state", dump_env_prefix(fresh_dump)),
        }],
        Source::Local => {
            let mut out = vec!["--state".to_string()];
            if let Some(fp) = key {
                out.push("--if-changed".to_string());
                out.push(fp.to_string());
            }
            out
        }
    }
}

/// Аргументы вызова `--dump` — того самого, который переписывает дампы и
/// выходит, ничего не отдавая.
///
/// `None` у местного источника, и причин тому две. На Windows местная ветка
/// зовёт не `ccfzf`, а вырезанный из него python-блок, который режим считает
/// себе сам по алиасу `--state` и про `--dump` не знает вовсе. А на машинах,
/// где пикер стоит, местный дамп не читает никто: панель openHASP живёт
/// дампом агрегатора, до которого ходят по ssh.
pub fn dump_args(source: &Source) -> Option<Vec<String>> {
    match source {
        // Одной строкой, как и `--state`: её заново разбирает удалённый шелл.
        Source::Ssh(_) => Some(vec!["ccfzf --dump".to_string()]),
        Source::Local => None,
    }
}

/// Переписать дамп агрегатора, не забирая состояние.
///
/// Ради этого вызова фоновый поток и не засыпает совсем, пока человека нет за
/// машиной: дамп читает windows11-manager, а из него живут Home Assistant и
/// плата openHASP. Состояние при этом не едет ни в кэш, ни на страницу —
/// смотреть на список некому.
///
/// Ответа у режима нет: он переписывает файлы и выходит. Поэтому здесь
/// проверяется только код возврата — «спросить не смогли» против «спросили».
pub fn refresh_dump(source: &Source) -> Result<(), String> {
    let Some(args) = dump_args(source) else { return Ok(()) };
    let out = command_for(source, false)?
        .args(args)
        .output()
        .map_err(|e| format!("failed to start: {e}"))?;

    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(format!("exited with {}: {}", out.status, err.trim()));
    }
    Ok(())
}

/// Аргументы короткой команды ccfzf: по ssh — с именем программы впереди,
/// у местного источника программа уже названа заготовкой процесса.
fn ccfzf_args(source: &Source, tail: &[&str]) -> Vec<String> {
    let head = match source {
        Source::Ssh(_) => Some("ccfzf"),
        Source::Local => None,
    };
    head.into_iter().chain(tail.iter().copied()).map(str::to_string).collect()
}

/// То же для комментария. Текст сюда не входит: он уходит на stdin.
fn comment_args(source: &Source, id: &str, from: &str) -> Vec<String> {
    ccfzf_args(source, &["--comment", id, from])
}

/// Заготовка процесса для источника.
///
/// `hidden_command`, а не `Command::new`: на Windows иначе на каждый опрос
/// всплывает консольное окно, а опрос идёт раз в секунду.
fn command_for(source: &Source, fresh_dump: bool) -> Result<std::process::Command, String> {
    match source {
        Source::Ssh(host) => Ok(ssh(host)),
        Source::Local => {
            let (program, args) = crate::local_ccfzf::resolve()?;
            let mut cmd = hidden_command(&program);
            cmd.args(args);
            if fresh_dump {
                cmd.env(DUMP_ENV, "0");
            }
            Ok(cmd)
        }
    }
}

/// Один вызов агрегатора.
///
/// Ответ не разбирается и не чинится: форму проверяет фронтенд той же
/// функцией, что и тесты. Здесь важно только отличить «не смогли спросить» от
/// «спросили, ответили не тем».
///
/// Опции таймаута у ssh обязательны с тех пор, как опрос переехал в фоновый
/// поток Rust (`poller.rs`): это единственный поток, и повисший ssh не просто
/// задерживает кадр — он не даёт разобрать ни одного сигнала (`Shown`,
/// `Hidden`, `Nudge`), пока не отвалится сам. `BatchMode=yes` не даёт ssh
/// уйти в запрос пароля вместо ошибки, `ConnectTimeout=5` — не даёт зависнуть
/// на установке соединения после сна машины или обрыва VPN,
/// `ServerAliveInterval`/`ServerAliveCountMax` обрывают уже установленное, но
/// замолчавшее соединение самое большее через 10 секунд.
pub fn fetch(
    source: &Source,
    fresh_dump: bool,
    if_changed: Option<&str>,
) -> Result<serde_json::Value, String> {
    let out = command_for(source, fresh_dump)?
        .args(state_args(source, fresh_dump, if_changed))
        .output()
        .map_err(|e| format!("failed to start: {e}"))?;

    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(format!("exited with {}: {}", out.status, err.trim()));
    }

    serde_json::from_slice(&out.stdout).map_err(|e| format!("bad json from ccfzf --state: {e}"))
}

/// Долгий клиент службы вместо опроса (`state_stream.rs`): строка ответа раз в
/// `interval` секунд. Звать только источник, объявивший `follow`.
pub fn follow_command(ssh_host: &str, interval: u64) -> std::process::Command {
    let mut cmd = ssh(ssh_host);
    cmd.arg(format!("ccfzf --follow --interval {interval}"));
    cmd
}

/// Общие опции ssh для обоих вызовов.
///
/// Второй список опций разошёлся бы с первым молча: отказ ssh виден только
/// тем, что ничего не произошло, — а тут ещё и ответа у команды нет.
fn ssh(ssh_host: &str) -> std::process::Command {
    let mut cmd = hidden_command("ssh");
    cmd.arg("-o")
        .arg("BatchMode=yes")
        .arg("-o")
        .arg("ConnectTimeout=5")
        .arg("-o")
        .arg("ServerAliveInterval=5")
        .arg("-o")
        .arg("ServerAliveCountMax=2")
        .arg(ssh_host);
    cmd
}

/// Вызов ccfzf, которому текст отдаётся на stdin, а не аргументом.
fn output_with_stdin(
    source: &Source,
    args: Vec<String>,
    input: &str,
) -> Result<std::process::Output, String> {
    let mut child = command_for(source, false)?
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("failed to start: {e}"))?;
    child
        .stdin
        .take()
        .ok_or_else(|| "ssh has no stdin".to_string())?
        .write_all(input.as_bytes())
        .map_err(|e| format!("cannot write to ccfzf: {e}"))?;
    child.wait_with_output().map_err(|e| format!("ccfzf failed: {e}"))
}

fn search_args(source: &Source) -> Vec<String> {
    ccfzf_args(source, &["--search"])
}

/// Две строки контракта `ccfzf --search`: запрос и он же в другой раскладке.
fn search_stdin(query: &str, alt: &str) -> String {
    let line = |s: &str| s.replace(['\n', '\r'], " ");
    format!("{}\n{}\n", line(query), line(alt))
}

/// stdout удавшегося запуска ccfzf, иначе его статус и stderr.
fn stdout_of(out: std::process::Output) -> Result<Vec<u8>, String> {
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(format!("ccfzf exited with {}: {}", out.status, err.trim()));
    }
    Ok(out.stdout)
}

/// Поиск по транскриптам машины источника (`ccfzf --search`).
///
/// Запрос — слова человека, поэтому едет через stdin по той же причине, что и
/// комментарий (`set_comment`).
pub fn search_transcripts(source: &Source, query: &str, alt: &str) -> Result<serde_json::Value, String> {
    let out = output_with_stdin(source, search_args(source), &search_stdin(query, alt))?;
    serde_json::from_slice(&stdout_of(out)?).map_err(|e| format!("bad json from ccfzf --search: {e}"))
}

fn answers_args(source: &Source, id: &str) -> Vec<String> {
    ccfzf_args(source, &["--answers", id])
}

/// Ответ `--answers` и `--messages`. Ошибка — любой ненулевой код и не JSON. Код 2
/// при проверенных аргументах значит, что ccfzf прежней версии принял флаг за имя
/// проекта и ушёл в fzf без tty.
fn json_outcome(flag: &str, code: Option<i32>, stdout: &[u8], stderr: &[u8]) -> Result<serde_json::Value, String> {
    match code {
        Some(0) => serde_json::from_slice(stdout).map_err(|e| format!("bad json from ccfzf {flag}: {e}")),
        Some(2) => Err("update ccfzf".to_string()),
        _ => {
            let err = String::from_utf8_lossy(stderr);
            Err(format!("ccfzf exited with {}: {}", code.map_or("signal".to_string(), |c| c.to_string()), err.trim()))
        }
    }
}

/// Прошлые ответы сессии из её лога (`ccfzf --answers`). Id едет аргументом в
/// чужой шелл, поэтому только UUID.
pub fn session_answers(source: &Source, id: &str) -> Result<serde_json::Value, String> {
    if !looks_like_session_id(id) {
        return Err("not a session id".to_string());
    }
    let out = command_for(source, false)?
        .args(answers_args(source, id))
        .output()
        .map_err(|e| format!("failed to start: {e}"))?;
    json_outcome("--answers", out.status.code(), &out.stdout, &out.stderr)
}

fn messages_args(source: &Source) -> Vec<String> {
    ccfzf_args(source, &["--messages"])
}

/// Переписка сессий (`ccfzf --messages`). В запросе слова поиска, поэтому он
/// едет через stdin.
pub fn messages(source: &Source, request: &str) -> Result<serde_json::Value, String> {
    let out = output_with_stdin(source, messages_args(source), request)?;
    json_outcome("--messages", out.status.code(), &out.stdout, &out.stderr)
}

fn skills_args(source: &Source) -> Vec<String> {
    ccfzf_args(source, &["--skills"])
}

/// Скиллы проекта и `~/.claude` машины источника (`ccfzf --skills`).
///
/// Каталог едет через stdin по той же причине, что и комментарий (`set_comment`).
pub fn list_skills(source: &Source, cwd: &str) -> Result<serde_json::Value, String> {
    let out = output_with_stdin(source, skills_args(source), &format!("{cwd}\n"))?;
    serde_json::from_slice(&stdout_of(out)?).map_err(|e| format!("bad json from ccfzf --skills: {e}"))
}

fn session_name_args(source: &Source, head: bool) -> Vec<String> {
    let tail: &[&str] = if head { &["--session-name", "head"] } else { &["--session-name"] };
    ccfzf_args(source, tail)
}

/// Имя новой сессии по тексту задачи (`ccfzf --session-name`): `{"name": ...}`.
///
/// Текст едет через stdin по той же причине, что и комментарий (`set_comment`).
pub fn suggest_session_name(source: &Source, text: &str, head: bool) -> Result<serde_json::Value, String> {
    let out = output_with_stdin(source, session_name_args(source, head), text)?;
    serde_json::from_slice(&stdout_of(out)?).map_err(|e| format!("bad json from ccfzf --session-name: {e}"))
}

/// Записать комментарий к сессии на машине её источника.
///
/// Текст уходит на **stdin**, а не аргументом, и это не удобство. `ssh host
/// cmd args…` склеивает аргументы в одну строку, которую заново разбирает
/// удалённый шелл: комментарий вида `fix; rm -rf ~` был бы там командой.
/// Через stdin текст шелла не касается вовсе, и кавычить нечего — тот же
/// приём и та же причина, по которой iTerm2 получает base64 вместо команды.
///
/// Id при этом едет аргументом, и это безопасно: его форму проверяет
/// `looks_like_session_id` здесь и `UUID_RE` на той стороне. Проверок две
/// намеренно — вторая стоит там, куда ходит не только пикер.
///
/// Пустой текст стирает комментарий: отдельного «удалить» у него нет.
pub fn set_comment(source: &Source, id: &str, text: &str, from: &str) -> Result<(), String> {
    if !looks_like_session_id(id) {
        return Err("not a session id".into());
    }
    let out = output_with_stdin(source, comment_args(source, id, from), text)?;
    stdout_of(out).map(drop)
}

/// Аргументы флага автокомпакта — та же форма, что у `comment_args`.
fn auto_compact_args(source: &Source, id: &str, on: bool) -> Vec<String> {
    ccfzf_args(source, &["--auto-compact", id, if on { "on" } else { "off" }])
}

/// Включить или выключить автокомпакт сессии на машине её источника.
pub fn set_auto_compact(source: &Source, id: &str, on: bool) -> Result<(), String> {
    if !looks_like_session_id(id) {
        return Err("not a session id".into());
    }
    let out = command_for(source, false)?
        .args(auto_compact_args(source, id, on))
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("failed to start: {e}"))?;
    stdout_of(out).map(drop)
}

/// Удалённая команда автокомпакта — одной строкой для удалённого шелла.
///
/// Через интерактивный шелл, как всё, что пикер зовёт на той машине
/// (CLAUDE.md, `inDir`): `claude-wt` и его окружение — из rc. Без `;`: правило
/// общее для удалённых команд связки. Подставляются только id, уже проверенный
/// `looks_like_session_id`, и целое число — кавычить нечего.
fn compact_remote(id: &str, min_idle: i64) -> String {
    format!("exec $SHELL -ic 'claude-wt session compact {id} --min-idle {min_idle} --json'")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ExtendMode {
    Manual,
    Family,
    Global,
}

/// Удалённая команда продления кеша — та же форма, что у `compact_remote`.
/// Набирается `.`, и текст фиксирован на той стороне. При `force` добавляется
/// `--force`, чтобы ручной `Auto extend` работал и при `Auto-compact: off`.
fn extend_remote(id: &str, min_idle: i64, mode: ExtendMode) -> String {
    let flag = match mode {
        ExtendMode::Manual => " --force",
        ExtendMode::Family => "",
        ExtendMode::Global => " --global",
    };
    format!("exec $SHELL -ic 'claude-wt session extend {id} --min-idle {min_idle}{flag} --json'")
}

/// Послать сессии `/compact` через `claude-wt session compact` на машине
/// агрегатора. Возвращает код выхода и вывод (stdout, следом stderr) —
/// разбирает их `auto_compact::outcome`.
///
/// Местного источника нет намеренно: `claude-wt` живёт на машине
/// агрегатора, а не на машине пикера.
pub fn run_compact(source: &Source, id: &str, min_idle: i64) -> Result<(Option<i32>, String), String> {
    run_on_aggregator(source, id, compact_remote(id, min_idle))
}

/// Продлить кеш: `claude-wt session extend`, разбор — `auto_compact::extend_outcome`.
pub fn run_extend(source: &Source, id: &str, min_idle: i64, mode: ExtendMode) -> Result<(Option<i32>, String), String> {
    run_on_aggregator(source, id, extend_remote(id, min_idle, mode))
}

fn notify_remote(id: &str) -> String {
    format!("exec $SHELL -ic 'claude-wt session extend {id} --global --notify-only --json'")
}

pub fn run_extend_notify(source: &Source, id: &str) -> Result<(Option<i32>, String), String> {
    run_on_aggregator(source, id, notify_remote(id))
}

/// Общее у двух отправок таймера: проверка id и источника, ssh, склейка вывода.
fn run_on_aggregator(source: &Source, id: &str, line: String) -> Result<(Option<i32>, String), String> {
    if !looks_like_session_id(id) {
        return Err("not a session id".into());
    }
    let Source::Ssh(host) = source else {
        return Err("claude-wt lives on the aggregator machine, not on a local source".into());
    };
    let out = ssh(host)
        .arg(line)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("failed to start ssh: {e}"))?;
    let mut text = String::from_utf8_lossy(&out.stdout).into_owned();
    text.push('\n');
    text.push_str(&String::from_utf8_lossy(&out.stderr));
    Ok((out.status.code(), text))
}

/// Удалённая команда закрытия сессии: через интерактивный шелл и без `;`, как
/// `compact_remote`. Подставляется только id, уже проверенный
/// `looks_like_session_id`.
fn end_remote(id: &str) -> String {
    format!("exec $SHELL -ic 'claude-wt session end --session-id {id}'")
}

/// Потолок всей команды `session end`: она сама ждёт выхода claude до 15 с,
/// остальное — ssh и rc интерактивного шелла. Своих часов у ssh нет
/// (`ConnectTimeout` — только на соединение), без этого потолка повисшая
/// сессия держала бы поток пула и подсказку «closing…» бесконечно.
const END_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(25);

/// Ответ `claude-wt session end` → значение для страницы.
///
/// JSON — последняя строка, начинающаяся с `{` (шелл мог напечатать своё
/// раньше, stderr приклеен следом): `{ok:true,…}` или `{ok:false,error,why}`,
/// ветвится страница. Ответа нет — `error: "no-answer"` с кодом выхода и
/// хвостом вывода, чтобы человек увидел, что сказал ssh.
pub fn end_outcome(code: Option<i32>, output: &str) -> serde_json::Value {
    let json = crate::auto_compact::json_line(output).filter(|v| v.get("ok").and_then(|o| o.as_bool()).is_some());
    if let Some(v) = json {
        return v;
    }
    let (status, tail) = crate::auto_compact::no_answer(code, output);
    serde_json::json!({"ok": false, "error": "no-answer", "why": format!("{status}: {tail}")})
}

/// Закрыть сессию `claude-wt session end` на машине агрегатора. Возвращает
/// код выхода и вывод (stdout, следом stderr) — разбирает `end_outcome`.
///
/// Местного источника нет, как у `run_compact`: `claude-wt` живёт на машине
/// агрегатора.
pub fn run_end(source: &Source, id: &str) -> Result<(Option<i32>, String), String> {
    run_bounded(source, id, end_remote(id), None, END_TIMEOUT)
}

/// Команда `claude-wt` на машине агрегатора с потолком по времени и, если
/// нужно, текстом на stdin: у ssh своих часов нет.
fn run_bounded(
    source: &Source,
    id: &str,
    line: String,
    input: Option<&str>,
    timeout: std::time::Duration,
) -> Result<(Option<i32>, String), String> {
    if !looks_like_session_id(id) {
        return Err("not a session id".into());
    }
    run_remote(source, line, input, timeout)
}

/// То же для команды, не привязанной к сессии (`task statuses`, `task jev-key`).
fn run_remote(
    source: &Source,
    line: String,
    input: Option<&str>,
    timeout: std::time::Duration,
) -> Result<(Option<i32>, String), String> {
    let Source::Ssh(host) = source else {
        return Err("claude-wt lives on the aggregator machine, not on a local source".into());
    };
    let mut child = ssh(host)
        .arg(line)
        .stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("failed to start ssh: {e}"))?;
    if let Some(text) = input {
        // Отброшенный после записи stdin закрывается — иначе та сторона ждала бы конца ввода.
        child
            .stdin
            .take()
            .ok_or_else(|| "ssh has no stdin".to_string())?
            .write_all(text.as_bytes())
            .map_err(|e| format!("cannot write to ssh: {e}"))?;
    }
    wait_output(child, timeout)
}

/// Прочитать канал своим потоком до конца; нет канала — пусто.
fn drain<R: Read + Send + 'static>(pipe: Option<R>) -> std::thread::JoinHandle<std::io::Result<Vec<u8>>> {
    std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut pipe) = pipe {
            pipe.read_to_end(&mut buf)?;
        }
        Ok(buf)
    })
}

/// Дождаться выхода не дольше `timeout`: stdout, `\n`, stderr. Вывод читается
/// по ходу: ответ больше буфера канала иначе держал бы процесс на записи до
/// самого таймаута.
fn wait_output(mut child: std::process::Child, timeout: std::time::Duration) -> Result<(Option<i32>, String), String> {
    let (out, err) = (drain(child.stdout.take()), drain(child.stderr.take()));
    let started = std::time::Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            // Потоки чтения здесь не ждём: канал может держать внук.
            Ok(None) if started.elapsed() >= timeout => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("no answer in {} s", timeout.as_secs()));
            }
            Ok(None) => std::thread::sleep(std::time::Duration::from_millis(100)),
            Err(e) => return Err(format!("ssh failed: {e}")),
        }
    };
    let read = |thread: std::thread::JoinHandle<std::io::Result<Vec<u8>>>| {
        thread
            .join()
            .map_err(|_| "ssh failed: output reader panicked".to_string())?
            .map_err(|e| format!("ssh failed: {e}"))
    };
    let mut text = String::from_utf8_lossy(&read(out)?).into_owned();
    text.push('\n');
    text.push_str(&String::from_utf8_lossy(&read(err)?));
    Ok((status.code(), text))
}

/// Удалённая команда уточнения вопроса — та же форма, что у `end_remote`;
/// вопрос и слова человека едут через stdin и шелла не касаются.
fn clarify_remote(id: &str) -> String {
    format!("exec $SHELL -ic 'claude-wt session clarify --session-id {id}'")
}

/// Потолок всей команды `session clarify`: форк она сама обрывает через 120 с,
/// остальное — ssh и rc интерактивного шелла.
const CLARIFY_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(140);

/// Ответ `claude-wt session clarify` — разбор тот же, что у `end_outcome`.
/// `claude-wt` без этой команды отказывает разбором аргументов: тогда человеку
/// называется то, что надо сделать.
pub fn clarify_outcome(code: Option<i32>, output: &str) -> serde_json::Value {
    let v = end_outcome(code, output);
    let old = output.contains("unknown option") || output.contains("unknown command");
    if v["error"] == "no-answer" && old {
        return serde_json::json!({"ok": false, "error": "failed", "why": "update ccfzf"});
    }
    v
}

/// Спросить подробности по вопросу сессии (`?` режима ответов): `body` — JSON
/// вопроса на stdin команды.
pub fn clarify_question(source: &Source, id: &str, body: &str) -> Result<serde_json::Value, String> {
    let (code, output) = run_bounded(source, id, clarify_remote(id), Some(body), CLARIFY_TIMEOUT)?;
    Ok(clarify_outcome(code, &output))
}

/// Отправка сообщения человеку и его поиск (`--check`) — `claude-wt telegram
/// send` на машине агрегатора; текст и адресат едут через stdin.
fn telegram_remote(id: &str, check: bool) -> String {
    let flag = if check { " --check" } else { "" };
    format!("exec $SHELL -ic 'claude-wt telegram send --session-id {id}{flag}'")
}

/// Потолок всей команды `telegram send`: telegram-assistant она обрывает через
/// 40 с, остальное — ssh и rc интерактивного шелла.
const TELEGRAM_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(60);

/// Ответ `claude-wt telegram send`. `update ccfzf` отпирает карточку в пикере,
/// поэтому признаётся строже, чем у прочих команд: старый `claude-wt` отвечает
/// разбором аргументов — код 1 и пустой stdout. Всё прочее без ответа страница
/// считает неизвестным исходом.
pub fn telegram_outcome(code: Option<i32>, output: &str) -> serde_json::Value {
    let v = end_outcome(code, output);
    let old = code == Some(1)
        && output.starts_with('\n')
        && (output.contains("unknown option") || output.contains("unknown command"));
    if v["error"] == "no-answer" && old {
        return serde_json::json!({"ok": false, "error": "failed", "why": "update ccfzf"});
    }
    v
}

/// `body` — JSON карточки на stdin команды; `check` — только поискать в чате.
pub fn telegram_send(source: &Source, id: &str, body: &str, check: bool) -> Result<serde_json::Value, String> {
    let (code, output) = run_bounded(source, id, telegram_remote(id, check), Some(body), TELEGRAM_TIMEOUT)?;
    Ok(telegram_outcome(code, &output))
}

/// Кому уйдут карточки с адресатом в метке — `claude-wt telegram resolve`:
/// только чтение, адресаты едут через stdin.
fn telegram_resolve_remote(id: &str) -> String {
    format!("exec $SHELL -ic 'claude-wt telegram resolve --session-id {id}'")
}

/// Потолок всей команды `telegram resolve`: сама она укладывается в 30 с,
/// остальное — ssh и rc интерактивного шелла.
const TELEGRAM_RESOLVE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(45);

/// `body` — `{v, items}` на stdin команды; ответ — как есть, старый ccfzf — `update ccfzf`.
pub fn telegram_resolve(source: &Source, id: &str, body: &str) -> Result<serde_json::Value, String> {
    let (code, output) =
        run_bounded(source, id, telegram_resolve_remote(id), Some(body), TELEGRAM_RESOLVE_TIMEOUT)?;
    Ok(clarify_outcome(code, &output))
}

/// Переписать сообщение по указанию человека (Alt+Q в карточке). Отдельная
/// команда, а не режим `clarify`: старый ccfzf вернул бы пояснение, и оно
/// попало бы в сообщение человеку.
fn rewrite_remote(id: &str) -> String {
    format!("exec $SHELL -ic 'claude-wt session rewrite-message --session-id {id}'")
}

/// `body` — `{text, quote?, ask}`. Форк тот же, что у `clarify`, и потолок тот же.
pub fn rewrite_message(source: &Source, id: &str, body: &str) -> Result<serde_json::Value, String> {
    let (code, output) = run_bounded(source, id, rewrite_remote(id), Some(body), CLARIFY_TIMEOUT)?;
    Ok(clarify_outcome(code, &output))
}

/// Итоги закрытой задачи для карточки Answer: только чтение, в шелл уезжает один id.
fn task_summary_remote(id: &str) -> String {
    format!("exec $SHELL -ic 'claude-wt task summary --session-id {id}'")
}

/// `claude-wt task summary` на машине агрегатора; ответ команды — как есть.
pub fn task_summary(source: &Source, id: &str) -> Result<serde_json::Value, String> {
    let (code, output) = run_bounded(source, id, task_summary_remote(id), None, TASK_TIMEOUT)?;
    Ok(clarify_outcome(code, &output))
}

/// Удалённая команда записи ложного вызова; текст кадра — через stdin.
fn false_call_remote(id: &str) -> String {
    format!("exec $SHELL -ic 'claude-wt session false-call --session-id {id}'")
}

/// `Shift+Q` режима ответов: `body` — JSON `{kind, text}` на stdin команды.
/// Команда только дописывает файл, поэтому потолок тот же, что у `task ...`.
pub fn session_false_call(source: &Source, id: &str, body: &str) -> Result<serde_json::Value, String> {
    let (code, output) = run_bounded(source, id, false_call_remote(id), Some(body), TASK_TIMEOUT)?;
    Ok(clarify_outcome(code, &output))
}

/// `claude-wt task status`: в шелл уезжают только id, известный режим и число —
/// текст ответа и название статуса едут через stdin.
fn task_status_remote(id: &str, mode: &str, write: bool, force: bool, min_confidence: f64) -> Result<String, String> {
    // NaN в диапазон не входит и отсекается тем же сравнением.
    if !(0.0..=1.0).contains(&min_confidence) {
        return Err("minimum confidence must be between 0 and 1".into());
    }
    let flags = match mode {
        "read" => String::new(),
        "set" => " --set".into(),
        "undo" => " --undo".into(),
        "auto" => " --detect --auto".into(),
        "detect" => {
            let force = if force { " --force" } else { "" };
            let write = if write { format!(" --write --min-confidence {min_confidence}") } else { String::new() };
            format!(" --detect{force}{write}")
        }
        _ => return Err("unknown task status mode".into()),
    };
    Ok(format!("exec $SHELL -ic 'claude-wt task status --session-id {id}{flags}'"))
}

/// Команды списков на машине сессий (`task statuses`, `steps types`): без флага
/// читают, `--save` берёт JSON из stdin, `--reset` возвращает исходный.
fn list_remote(command: &'static str, action: &str) -> Result<String, String> {
    let flag = match action {
        "load" => "",
        "save" => " --save",
        "reset" => " --reset",
        _ => return Err(format!("unknown {command} action")),
    };
    Ok(format!("exec $SHELL -ic 'claude-wt {command}{flag}'"))
}

fn task_jev_key_remote(action: &str) -> Result<String, String> {
    match action {
        "save" | "test" => Ok(format!("exec $SHELL -ic 'claude-wt task jev-key --{action}'")),
        _ => Err("unknown task jev-key action".into()),
    }
}

/// Потолок команд `task ...`: сама она ждёт модель до 10 с, остальное — ssh и rc.
const TASK_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(20);

/// Статус задачи сессии; `body` — JSON на stdin (`{text}`, у `set` ещё `name`).
pub fn task_status(
    source: &Source,
    id: &str,
    mode: &str,
    write: bool,
    force: bool,
    min_confidence: f64,
    body: &str,
) -> Result<serde_json::Value, String> {
    let line = task_status_remote(id, mode, write, force, min_confidence)?;
    let (code, output) = run_bounded(source, id, line, Some(body), TASK_TIMEOUT)?;
    Ok(clarify_outcome(code, &output))
}

/// Список статусов: `load`, `save` (`body` — `{owner, statuses}`), `reset`.
pub fn task_statuses(source: &Source, action: &str, body: &str) -> Result<serde_json::Value, String> {
    list_command(source, "task statuses", action, body)
}

/// Список типов шагов: `load`, `save` (`body` — `{types}`), `reset`.
pub fn step_types(source: &Source, action: &str, body: &str) -> Result<serde_json::Value, String> {
    list_command(source, "steps types", action, body)
}

fn list_command(source: &Source, command: &'static str, action: &str, body: &str) -> Result<serde_json::Value, String> {
    let line = list_remote(command, action)?;
    let input = (action == "save").then_some(body);
    let (code, output) = run_remote(source, line, input, TASK_TIMEOUT)?;
    Ok(clarify_outcome(code, &output))
}

/// Ключ TypeSafe: `save` берёт его через stdin, `test` пробует сохранённый.
/// В ответе команды самого ключа нет — только последние 4 знака.
pub fn task_jev_key(source: &Source, action: &str, key: &str) -> Result<serde_json::Value, String> {
    let line = task_jev_key_remote(action)?;
    let input = (action == "save").then_some(key);
    let (code, output) = run_remote(source, line, input, TASK_TIMEOUT)?;
    Ok(clarify_outcome(code, &output))
}

/// Форма id сессии: тридцать шесть знаков UUID и ничего больше.
///
/// Проверяется здесь, а не только на той стороне, потому что строка уезжает
/// аргументом в чужой шелл: пропусти мы сюда пробел или `;`, и разбирать это
/// стал бы он.
///
/// Видна и соседям: та же проверка стоит на пути ссылки `claude://resume`
/// (`desktop_session_url` в main.rs). Второй такой разбор разошёлся бы с этим
/// молча — и разошёлся бы ровно там, где цена ошибки наибольшая.
pub fn looks_like_session_id(id: &str) -> bool {
    let parts: Vec<&str> = id.split('-').collect();
    if parts.len() != 5 {
        return false;
    }
    let widths = [8usize, 4, 4, 4, 12];
    parts
        .iter()
        .zip(widths.iter())
        .all(|(p, w)| p.len() == *w && p.chars().all(|c| c.is_ascii_hexdigit()))
}

#[cfg(test)]
mod tests {
    use super::{
        auto_compact_args, clarify_outcome, clarify_question, clarify_remote, rewrite_message, rewrite_remote, telegram_outcome, telegram_remote, telegram_resolve, telegram_resolve_remote, telegram_send, false_call_remote, session_false_call, command_for, comment_args, compact_remote, dump_args, end_outcome, end_remote, extend_remote, notify_remote, ExtendMode, answers_args, json_outcome, messages_args, session_answers, run_end, run_compact, run_extend, dump_env_prefix, looks_like_session_id, search_args, search_stdin, session_name_args, skills_args, sources_from,
        state_args, Source, DUMP_ENV,
        task_jev_key, task_jev_key_remote, task_summary, task_summary_remote, task_status, task_status_remote, task_statuses, list_remote, step_types,
    };

    const SID: &str = "b5a54ce3-a022-4c9a-aa91-e306d75bdc76";

    #[test]
    fn task_status_remote_po_rezhimam() {
        let line = |mode: &str, write, force| task_status_remote(SID, mode, write, force, 0.6).unwrap();
        let base = format!("exec $SHELL -ic 'claude-wt task status --session-id {SID}");
        assert_eq!(line("read", false, false), format!("{base}'"));
        // Чтению флаги записи не достаются: `claude-wt` отказал бы на них разбором.
        assert_eq!(line("read", true, true), format!("{base}'"));
        assert_eq!(line("detect", false, false), format!("{base} --detect'"));
        // `--auto` берёт настройки своей машины: флагов записи к нему не клеят.
        assert_eq!(line("auto", true, true), format!("{base} --detect --auto'"));
        assert_eq!(line("detect", true, false), format!("{base} --detect --write --min-confidence 0.6'"));
        assert_eq!(line("detect", true, true), format!("{base} --detect --force --write --min-confidence 0.6'"));
        assert_eq!(line("set", true, true), format!("{base} --set'"));
        assert_eq!(line("undo", true, true), format!("{base} --undo'"));
    }

    #[test]
    fn task_status_otkazyvaet_do_ssh() {
        let ssh = Source::Ssh("h".into());
        for bad in [-0.1, 1.5, f64::NAN, f64::INFINITY] {
            assert!(task_status_remote(SID, "detect", true, false, bad).is_err(), "{bad}");
        }
        assert!(task_status(&ssh, SID, "drop", false, false, 0.6, "{}").is_err());
        assert!(task_status(&ssh, "x; rm -rf ~", "read", false, false, 0.6, "{}").is_err());
        assert!(task_status(&Source::Local, SID, "read", false, false, 0.6, "{}").is_err());
    }

    #[test]
    fn task_statuses_i_jev_key_tolko_izvestnye_deistviya() {
        let statuses = |action| list_remote("task statuses", action);
        assert_eq!(statuses("load").unwrap(), "exec $SHELL -ic 'claude-wt task statuses'");
        assert_eq!(statuses("save").unwrap(), "exec $SHELL -ic 'claude-wt task statuses --save'");
        assert_eq!(statuses("reset").unwrap(), "exec $SHELL -ic 'claude-wt task statuses --reset'");
        assert_eq!(task_jev_key_remote("save").unwrap(), "exec $SHELL -ic 'claude-wt task jev-key --save'");
        assert_eq!(task_jev_key_remote("test").unwrap(), "exec $SHELL -ic 'claude-wt task jev-key --test'");
        assert!(statuses("--save; rm").is_err());
        assert!(task_jev_key_remote("show").is_err());
        assert!(task_statuses(&Source::Local, "load", "").is_err());
        assert!(task_jev_key(&Source::Local, "test", "").is_err());
    }

    #[test]
    fn step_types_tolko_izvestnye_deistviya() {
        let types = |action| list_remote("steps types", action);
        assert_eq!(types("load").unwrap(), "exec $SHELL -ic 'claude-wt steps types'");
        assert_eq!(types("save").unwrap(), "exec $SHELL -ic 'claude-wt steps types --save'");
        assert_eq!(types("reset").unwrap(), "exec $SHELL -ic 'claude-wt steps types --reset'");
        assert!(types("--reset; rm").is_err());
        assert!(step_types(&Source::Local, "load", "").is_err());
    }

    #[test]
    fn task_status_staryy_claude_wt_prosit_obnovit_ccfzf() {
        let out = "\nclaude-wt: unknown option: --session-id\nusage: claude-wt <group> <action>\n";
        assert_eq!(clarify_outcome(Some(0), out)["why"], "update ccfzf");
    }

    #[test]
    fn task_summary_id_v_stroke_i_otkaz_do_ssh() {
        assert_eq!(
            task_summary_remote(SID),
            format!("exec $SHELL -ic 'claude-wt task summary --session-id {SID}'")
        );
        assert!(task_summary(&Source::Local, SID).is_err());
        assert!(task_summary(&Source::Ssh("h".into()), "x; rm -rf ~").is_err());
    }

    #[test]
    fn clarify_remote_idyot_cherez_interaktivnyy_shell() {
        assert_eq!(
            clarify_remote("b5a54ce3-a022-4c9a-aa91-e306d75bdc76"),
            "exec $SHELL -ic 'claude-wt session clarify --session-id b5a54ce3-a022-4c9a-aa91-e306d75bdc76'"
        );
    }

    #[test]
    fn clarify_outcome_beret_otvet_i_otkaz_komandy() {
        let ok = clarify_outcome(Some(0), "{\"ok\":true,\"text\":\"t\",\"costUsd\":0.01}\n");
        assert_eq!(ok["text"], "t");
        let no = clarify_outcome(Some(3), "{\"ok\":false,\"error\":\"timeout\",\"why\":\"no answer in 120 s\"}\n");
        assert_eq!(no["why"], "no answer in 120 s");
    }

    #[test]
    fn clarify_outcome_staryy_claude_wt_prosit_obnovit_ccfzf() {
        // Так отвечает `claude-wt` без команды: разбор аргументов отказывает по флагу.
        let out = "\nclaude-wt: unknown option: --session-id\nusage: claude-wt <group> <action>\n";
        let v = clarify_outcome(Some(1), out);
        assert_eq!(v["ok"], false);
        assert_eq!(v["why"], "update ccfzf");
        // Обрыв ssh остаётся собой.
        let v = clarify_outcome(Some(255), "\nssh: connect to host x port 22: Connection refused\n");
        assert!(v["why"].as_str().unwrap().contains("Connection refused"));
    }

    #[test]
    fn false_call_id_v_stroke_a_tekst_tolko_cherez_stdin() {
        assert_eq!(
            false_call_remote("b5a54ce3-a022-4c9a-aa91-e306d75bdc76"),
            "exec $SHELL -ic 'claude-wt session false-call --session-id b5a54ce3-a022-4c9a-aa91-e306d75bdc76'"
        );
        assert!(session_false_call(&Source::Local, "b5a54ce3-a022-4c9a-aa91-e306d75bdc76", "{}").is_err());
        assert!(session_false_call(&Source::Ssh("h".into()), "x; rm -rf ~", "{}").is_err());
    }

    #[test]
    fn telegram_remote_i_rewrite_remote_idut_cherez_interaktivnyy_shell() {
        let id = "b5a54ce3-a022-4c9a-aa91-e306d75bdc76";
        assert_eq!(
            telegram_remote(id, false),
            "exec $SHELL -ic 'claude-wt telegram send --session-id b5a54ce3-a022-4c9a-aa91-e306d75bdc76'"
        );
        assert_eq!(
            telegram_remote(id, true),
            "exec $SHELL -ic 'claude-wt telegram send --session-id b5a54ce3-a022-4c9a-aa91-e306d75bdc76 --check'"
        );
        assert_eq!(
            rewrite_remote(id),
            "exec $SHELL -ic 'claude-wt session rewrite-message --session-id b5a54ce3-a022-4c9a-aa91-e306d75bdc76'"
        );
        assert_eq!(
            telegram_resolve_remote(id),
            "exec $SHELL -ic 'claude-wt telegram resolve --session-id b5a54ce3-a022-4c9a-aa91-e306d75bdc76'"
        );
    }

    /// `update ccfzf` — это «точно не ушло», и карточка отпирается: признать им
    /// можно только отказ разбора аргументов с пустым stdout и кодом 1.
    #[test]
    fn telegram_outcome_otlichaet_staryy_claude_wt_ot_neizvestnogo_ishoda() {
        let old = "\nclaude-wt: unknown command: telegram send\nusage: claude-wt <group> <action>\n";
        assert_eq!(telegram_outcome(Some(1), old)["why"], "update ccfzf");
        assert_eq!(telegram_outcome(Some(1), old)["error"], "failed");
        // Те же слова от шелла рядом с оборванным ssh, с другим кодом или после вывода — исход неизвестен.
        for (code, output) in [
            (Some(255), old),
            (None, old),
            (Some(1), "half a line\nunknown option: -x\n"),
        ] {
            assert_eq!(telegram_outcome(code, output)["error"], "no-answer", "{code:?} {output:?}");
        }
        let lost = telegram_outcome(Some(3), "{\"ok\":false,\"error\":\"unknown\",\"why\":\"timed out\"}\n");
        assert_eq!(lost["error"], "unknown");
        let sent = telegram_outcome(Some(0), "{\"ok\":true,\"messageId\":7}\n");
        assert_eq!(sent["messageId"], 7);
    }

    #[test]
    fn telegram_i_rewrite_ne_hodyat_po_mestnomu_istochniku_i_chuzhomu_id() {
        let id = "b5a54ce3-a022-4c9a-aa91-e306d75bdc76";
        assert!(telegram_send(&Source::Local, id, "{}", false).is_err());
        assert!(telegram_send(&Source::Ssh("h".into()), "x; rm -rf ~", "{}", true).is_err());
        assert!(rewrite_message(&Source::Local, id, "{}").is_err());
        assert!(rewrite_message(&Source::Ssh("h".into()), "x; rm -rf ~", "{}").is_err());
        assert!(telegram_resolve(&Source::Local, id, "{}").is_err());
        assert!(telegram_resolve(&Source::Ssh("h".into()), "x; rm -rf ~", "{}").is_err());
    }

    #[test]
    fn clarify_ne_hodit_po_mestnomu_istochniku_i_chuzhomu_id() {
        assert!(clarify_question(&Source::Local, "b5a54ce3-a022-4c9a-aa91-e306d75bdc76", "{}").is_err());
        assert!(clarify_question(&Source::Ssh("h".into()), "x; rm -rf ~", "{}").is_err());
    }

    #[test]
    fn id_sessii_prinimaetsya_tolko_v_forme_uuid() {
        // Строка уезжает аргументом в чужой шелл через ssh: пропущенный сюда
        // пробел или `;` разбирал бы уже он.
        assert!(looks_like_session_id("b5a54ce3-a022-4c9a-aa91-e306d75bdc76"));
        assert!(!looks_like_session_id("b5a54ce3-a022-4c9a-aa91-e306d75bdc76 ; rm -rf ~"));
        assert!(!looks_like_session_id("../../etc/passwd"));
        assert!(!looks_like_session_id(""));
        assert!(!looks_like_session_id("b5a54ce3a0224c9aaa91e306d75bdc76"));
        // Длины сегментов проверяются каждая своя: без этого сошёлся бы любой
        // набор из пяти шестнадцатеричных кусков.
        assert!(!looks_like_session_id("b5a54ce-3a022-4c9a-aa91-e306d75bdc76"));
    }

    /// Список источников — это весь ответ на вопрос «кого спрашивать».
    /// Пустой `sshHost` не источник, а ненастроенное поле; местный источник
    /// спрашивается по умолчанию и выключается явным `false`.
    #[test]
    fn sources_come_from_the_config() {
        let cfg = serde_json::json!({"sshHost": "remote-host", "localSource": false});
        assert_eq!(sources_from(&cfg), vec![Source::Ssh("remote-host".into())]);

        let cfg = serde_json::json!({"sshHost": "remote-host"});
        assert_eq!(
            sources_from(&cfg),
            vec![Source::Ssh("remote-host".into()), Source::Local],
            "удалённый первым: дедуп разрешает споры в пользу первого"
        );

        let cfg = serde_json::json!({"localSource": true});
        assert_eq!(sources_from(&cfg), vec![Source::Local], "один местный — тоже рабочая настройка");

        // Умолчание, а не только явная `true`: конфиг без ключа — это и есть
        // свежая установка, ради которой умолчание менялось.
        assert_eq!(sources_from(&serde_json::json!({})), vec![Source::Local]);
        assert_eq!(
            sources_from(&serde_json::json!({"sshHost": "  ", "localSource": false})),
            Vec::<Source>::new(),
            "пробелы — тот же пустой хост"
        );
        assert_eq!(
            sources_from(&serde_json::Value::Null),
            vec![Source::Local],
            "испорченный конфиг читается как отсутствующий, а у того местный источник есть"
        );
    }

    /// Метка источника уезжает в поле `source` каждой строки и возвращается
    /// обратно аргументом команды. Дорога круговая, и разъехаться половинкам
    /// нельзя: по метке потом выбирается транспорт.
    #[test]
    fn label_survives_the_round_trip() {
        for s in [Source::Ssh("user@remote-host".into()), Source::Local] {
            assert_eq!(Source::from_label(&s.label()), s);
        }
        assert_eq!(Source::Ssh("remote-host".into()).label(), "remote-host");
        assert_eq!(Source::Local.label(), "local");
    }

    /// Аргументы у двух дорог разные, и это не оплошность. Через ssh уезжает
    /// **одна строка**, которую заново разбирает удалённый шелл; местный вызов
    /// шелла не поднимает вовсе, и `--state` обязан быть отдельным аргументом.
    /// Склей мы их одинаково — местный ccfzf получил бы аргумент `ccfzf --state`.
    #[test]
    fn state_args_differ_by_transport() {
        assert_eq!(
            state_args(&Source::Ssh("remote-host".into()), false, None),
            vec!["ccfzf --state".to_string()]
        );
        assert_eq!(state_args(&Source::Local, false, None), vec!["--state".to_string()]);
    }

    #[test]
    fn a_fresh_dump_rides_a_prefix_only_over_ssh() {
        // По ssh команду разбирает шелл той стороны, и переменная едет строкой.
        assert_eq!(
            state_args(&Source::Ssh("remote-host".into()), true, None),
            vec!["CCFZF_STATE_DUMP_MAX_AGE=0 ccfzf --state".to_string()]
        );
        // Местный вызов шелла не поднимает вовсе: там переменная ставится
        // процессу через Command::env, и в аргументах ей делать нечего.
        assert_eq!(state_args(&Source::Local, true, None), vec!["--state".to_string()]);
    }

    #[test]
    fn an_ordinary_poll_does_not_ask_for_a_dump() {
        assert_eq!(
            state_args(&Source::Ssh("remote-host".into()), false, None),
            vec!["ccfzf --state".to_string()]
        );
        assert_eq!(state_args(&Source::Local, false, None), vec!["--state".to_string()]);
    }

    /// Отпечаток прошлого ответа едет ключом `--if-changed` по обеим дорогам:
    /// по ssh — в той же строке, местному процессу — отдельными аргументами
    /// (на Windows их разбирает алиас `--state` в python-блоке). Не похожее на
    /// отпечаток в чужой шелл не уходит вовсе — опрос становится полным.
    #[test]
    fn the_fingerprint_rides_as_if_changed() {
        let fp = "0123456789abcdef";
        assert_eq!(
            state_args(&Source::Ssh("remote-host".into()), true, Some(fp)),
            vec![format!("CCFZF_STATE_DUMP_MAX_AGE=0 ccfzf --state --if-changed {fp}")]
        );
        assert_eq!(
            state_args(&Source::Local, false, Some(fp)),
            vec!["--state".to_string(), "--if-changed".to_string(), fp.to_string()]
        );
        assert_eq!(
            state_args(&Source::Ssh("remote-host".into()), false, Some("abc; rm -rf ~")),
            vec!["ccfzf --state".to_string()]
        );
    }

    #[test]
    fn an_ordinary_poll_adds_no_prefix() {
        assert_eq!(dump_env_prefix(false), "");
    }

    /// Освежение дампа в простое идёт только по ssh, и это не экономия.
    ///
    /// Местная ветка на Windows — вырезанный из `ccfzf` python-блок, который
    /// режим считает себе сам по алиасу `--state`: получи он `--dump`, ответом
    /// был бы отказ разбора аргументов, а виден он был бы раз в минуту в
    /// строке ошибки на машине, где пикер стоит.
    #[test]
    fn a_dump_goes_only_to_the_ssh_source() {
        assert_eq!(
            dump_args(&Source::Ssh("remote-host".into())),
            Some(vec!["ccfzf --dump".to_string()])
        );
        assert_eq!(dump_args(&Source::Local), None);
    }

    /// Местная дорога ставит переменную не строкой, а `Command::env` — эта
    /// проверка смотрит именно туда, а не в `dump_env_prefix`, которая этой
    /// дороги вовсе не касается.
    ///
    /// Захардкодь `command_for` литерал с опечаткой вместо `DUMP_ENV`, ответ
    /// агрегатора пришёл бы прежний, дамп остался бы старым, и заметить это
    /// можно было бы только на той машине, где живёт местный источник, —
    /// сторож обязан ловить именно это расхождение, а не форму строки-приставки.
    #[test]
    fn the_local_road_sets_the_variable_through_command_env() {
        let cmd = command_for(&Source::Local, true).expect("местный ccfzf обязан находиться в тестовой среде");
        let value = cmd.get_envs().find(|(k, _)| *k == DUMP_ENV).and_then(|(_, v)| v);
        assert_eq!(value, Some(std::ffi::OsStr::new("0")));

        let cmd = command_for(&Source::Local, false).expect("местный ccfzf обязан находиться в тестовой среде");
        assert!(cmd.get_envs().all(|(k, _)| k != DUMP_ENV), "обычный опрос переменную не ставит");
    }

    /// То же и у комментария: id и имя машины едут аргументами по обеим
    /// дорогам, а текст — на stdin, потому что через ssh его разбирал бы шелл.
    #[test]
    fn compact_remote_idyot_cherez_interaktivnyy_shell() {
        let line = compact_remote("b5a54ce3-a022-4c9a-aa91-e306d75bdc76", 58);
        assert_eq!(
            line,
            "exec $SHELL -ic 'claude-wt session compact b5a54ce3-a022-4c9a-aa91-e306d75bdc76 --min-idle 58 --json'"
        );
        assert!(!line.contains(';'), "`;` для Windows Terminal — разделитель панелей");
    }

    #[test]
    fn auto_compact_args_kak_u_kommentariya() {
        let id = "b5a54ce3-a022-4c9a-aa91-e306d75bdc76";
        assert_eq!(
            auto_compact_args(&Source::Ssh("remote-host".into()), id, false),
            vec!["ccfzf".to_string(), "--auto-compact".to_string(), id.to_string(), "off".to_string()]
        );
        assert_eq!(
            auto_compact_args(&Source::Local, id, true),
            vec!["--auto-compact".to_string(), id.to_string(), "on".to_string()]
        );
    }

    #[test]
    fn run_compact_ne_hodit_s_krivym_id_i_mestnym_istochnikom() {
        assert!(run_compact(&Source::Ssh("remote-host".into()), "x; rm -rf ~", 58).is_err());
        assert!(run_compact(&Source::Local, "b5a54ce3-a022-4c9a-aa91-e306d75bdc76", 58).is_err());
    }

    #[test]
    fn extend_remote_idyot_cherez_interaktivnyy_shell() {
        let line = extend_remote("b5a54ce3-a022-4c9a-aa91-e306d75bdc76", 52, ExtendMode::Family);
        assert_eq!(
            line,
            "exec $SHELL -ic 'claude-wt session extend b5a54ce3-a022-4c9a-aa91-e306d75bdc76 --min-idle 52 --json'"
        );
        assert!(!line.contains(';'), "`;` для Windows Terminal — разделитель панелей");
        assert!(!line.contains("--force"), "автоматический extend без --force");

        let id = "b5a54ce3-a022-4c9a-aa91-e306d75bdc76";
        assert_eq!(extend_remote(id, 52, ExtendMode::Global),
            format!("exec $SHELL -ic 'claude-wt session extend {id} --min-idle 52 --global --json'"));
        assert_eq!(notify_remote(id),
            format!("exec $SHELL -ic 'claude-wt session extend {id} --global --notify-only --json'"));

        let forced = extend_remote("b5a54ce3-a022-4c9a-aa91-e306d75bdc76", 52, ExtendMode::Manual);
        assert_eq!(
            forced,
            "exec $SHELL -ic 'claude-wt session extend b5a54ce3-a022-4c9a-aa91-e306d75bdc76 --min-idle 52 --force --json'"
        );
        assert!(!forced.contains(';'), "`;` для Windows Terminal — разделитель панелей");
    }

    #[test]
    fn run_extend_ne_hodit_s_krivym_id_i_mestnym_istochnikom() {
        assert!(run_extend(&Source::Ssh("remote-host".into()), "x; rm -rf ~", 52, ExtendMode::Family).is_err());
        assert!(run_extend(&Source::Local, "b5a54ce3-a022-4c9a-aa91-e306d75bdc76", 52, ExtendMode::Family).is_err());
        assert!(run_extend(&Source::Ssh("remote-host".into()), "x; rm -rf ~", 52, ExtendMode::Manual).is_err());
        assert!(run_extend(&Source::Local, "b5a54ce3-a022-4c9a-aa91-e306d75bdc76", 52, ExtendMode::Manual).is_err());
    }

    #[test]
    fn end_remote_bez_tochki_s_zapyatoy_i_cherez_interaktivnyy_shell() {
        // `;` — разделитель панелей Windows Terminal (CLAUDE.md).
        let cmd = end_remote("b5a54ce3-a022-4c9a-aa91-e306d75bdc76");
        assert_eq!(cmd, "exec $SHELL -ic 'claude-wt session end --session-id b5a54ce3-a022-4c9a-aa91-e306d75bdc76'");
        assert!(!cmd.contains(';'));
    }

    #[test]
    fn run_end_ne_hodit_s_krivym_id_i_mestnym_istochnikom() {
        assert!(run_end(&Source::Ssh("remote-host".into()), "x; rm -rf ~").is_err());
        assert!(run_end(&Source::Local, "b5a54ce3-a022-4c9a-aa91-e306d75bdc76").is_err());
    }

    #[test]
    fn end_outcome_beret_json_kak_est() {
        let ok = end_outcome(Some(0), "{\"ok\":true,\"sessionId\":\"x\",\"pid\":7,\"ended\":true,\"waitedMs\":120}\n");
        assert_eq!(ok["ok"], true);
        assert_eq!(ok["pid"], 7);
        // Каждый отказ контракта доезжает со своим error: ветвится страница.
        for error in ["usage", "not-running", "unknown-session", "busy", "pid-mismatch", "unavailable", "timeout"] {
            let line = format!("{{\"ok\":false,\"error\":\"{error}\",\"why\":\"w\"}}");
            let v = end_outcome(Some(if error == "timeout" { 3 } else { 1 }), &line);
            assert_eq!(v["error"], error);
            assert_eq!(v["why"], "w");
        }
    }

    #[test]
    fn end_outcome_ishchet_json_sredi_shuma_shella() {
        let out = "last login\n{\"ok\":false,\"error\":\"busy\",\"why\":\"w\"}\n\nwarning: stderr\n";
        assert_eq!(end_outcome(Some(1), out)["error"], "busy");
    }

    #[test]
    fn end_outcome_bez_otveta_govorit_chto_skazal_ssh() {
        let v = end_outcome(Some(255), "\nssh: connect to host x port 22: Connection refused\n");
        assert_eq!(v["ok"], false);
        assert_eq!(v["error"], "no-answer");
        assert!(v["why"].as_str().unwrap().starts_with("exit 255: ssh: connect"), "{v}");
        // JSON без поля ok — не ответ команды.
        assert_eq!(end_outcome(Some(0), "{\"x\":1}")["error"], "no-answer");
        assert!(end_outcome(None, "")["why"].as_str().unwrap().starts_with("killed by a signal"));
    }

    #[test]
    fn comment_args_differ_by_transport() {
        let id = "b5a54ce3-a022-4c9a-aa91-e306d75bdc76";
        assert_eq!(
            comment_args(&Source::Ssh("remote-host".into()), id, "mac"),
            vec!["ccfzf".to_string(), "--comment".to_string(), id.to_string(), "mac".to_string()]
        );
        assert_eq!(
            comment_args(&Source::Local, id, "mac"),
            vec!["--comment".to_string(), id.to_string(), "mac".to_string()]
        );
    }

    #[test]
    fn search_args_differ_by_transport() {
        assert_eq!(
            search_args(&Source::Ssh("remote-host".into())),
            vec!["ccfzf".to_string(), "--search".to_string()]
        );
        assert_eq!(search_args(&Source::Local), vec!["--search".to_string()]);
    }

    #[test]
    fn messages_args_differ_by_transport() {
        assert_eq!(messages_args(&Source::Ssh("remote-host".into())), vec!["ccfzf", "--messages"]);
        assert_eq!(messages_args(&Source::Local), vec!["--messages"]);
        let bad = json_outcome("--messages", Some(0), b"usage: ccfzf", b"").unwrap_err();
        assert!(bad.starts_with("bad json from ccfzf --messages"), "{bad}");
    }

    #[test]
    fn answers_args_differ_by_transport() {
        let id = "b5a54ce3-a022-4c9a-aa91-e306d75bdc76";
        assert_eq!(answers_args(&Source::Ssh("remote-host".into()), id), vec!["ccfzf", "--answers", id]);
        assert_eq!(answers_args(&Source::Local, id), vec!["--answers", id]);
    }

    #[test]
    fn answers_outcome_oshibka_na_lyuboy_kod_i_ne_json() {
        assert_eq!(json_outcome("--answers", Some(0), b"{\"items\":[]}", b"").unwrap()["items"], serde_json::json!([]));
        // Id проверен заранее: код 2 — старый ccfzf (`--answers` для него имя проекта, fzf без tty).
        assert_eq!(json_outcome("--answers", Some(2), b"", b"/dev/tty: No such device"), Err("update ccfzf".to_string()));
        let gone = json_outcome("--answers", Some(1), b"", b"ccfzf: session x has no transcript\n").unwrap_err();
        assert!(gone.ends_with("ccfzf: session x has no transcript"), "{gone}");
        assert!(json_outcome("--answers", None, b"", b"").is_err());
        assert!(json_outcome("--answers", Some(0), b"usage: ccfzf", b"").unwrap_err().starts_with("bad json"));
    }

    #[test]
    fn answers_ne_prinimaet_chuzhoy_id() {
        // Id уезжает аргументом в чужой шелл.
        let v = session_answers(&Source::Ssh("h".into()), "x; rm -rf ~");
        assert_eq!(v, Err("not a session id".to_string()));
    }

    #[test]
    fn skills_args_differ_by_transport() {
        assert_eq!(
            skills_args(&Source::Ssh("remote-host".into())),
            vec!["ccfzf".to_string(), "--skills".to_string()]
        );
        assert_eq!(skills_args(&Source::Local), vec!["--skills".to_string()]);
    }

    #[test]
    fn session_name_args_say_head_by_word() {
        let ssh = Source::Ssh("remote-host".into());
        assert_eq!(session_name_args(&ssh, false), vec!["ccfzf", "--session-name"]);
        assert_eq!(session_name_args(&ssh, true), vec!["ccfzf", "--session-name", "head"]);
    }

    #[test]
    fn search_stdin_is_always_two_lines() {
        // Перевод строки внутри запроса стал бы второй раскладкой, а внутри
        // второй — третьей строкой, о которой контракт не знает.
        assert_eq!(search_stdin("gfhcth x", "парсер x"), "gfhcth x\nпарсер x\n");
        assert_eq!(search_stdin("a\nb\r\nc", "d\ne"), "a b  c\nd e\n");
    }

    #[cfg(unix)]
    use super::wait_output;

    #[cfg(unix)]
    fn sh(script: &str) -> std::process::Child {
        crate::proc::hidden_command("sh")
            .args(["-c", script])
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
            .unwrap()
    }

    /// Ответ больше буфера канала доходит целиком: вывод читается по ходу.
    #[cfg(unix)]
    #[test]
    fn bolshoy_otvet_ne_vesit_do_taymauta() {
        let script = "head -c 300000 /dev/zero | tr '\\0' a; head -c 300000 /dev/zero | tr '\\0' b >&2";
        let (code, text) = wait_output(sh(script), std::time::Duration::from_secs(5)).unwrap();
        assert_eq!(code, Some(0));
        assert_eq!(text, format!("{}\n{}", "a".repeat(300_000), "b".repeat(300_000)));
    }

    /// По таймауту — отказ сразу, даже если канал ещё держит внук.
    #[cfg(unix)]
    #[test]
    fn taymaut_ne_zhdyot_vnuka() {
        let started = std::time::Instant::now();
        let got = wait_output(sh("sleep 5; true"), std::time::Duration::from_millis(200));
        assert_eq!(got, Err("no answer in 0 s".to_string()));
        assert!(started.elapsed() < std::time::Duration::from_secs(2), "{:?}", started.elapsed());
    }
}
