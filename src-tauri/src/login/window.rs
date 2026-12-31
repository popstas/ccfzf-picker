//! Окно запроса на вход и всё, что вокруг подтверждения.
//!
//! Подтвердить вход можно только кнопкой этого окна и Windows Hello: команды
//! отвечают лишь окну с меткой `login` и только про запрос, который в нём
//! показан. Канал `--view` умеет открыть запрос и отменить его, не более.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use serde_json::{json, Value};
use tauri::{AppHandle, Manager, Runtime, State, WebviewWindow};

use super::cdp::TabId;
use super::config::{self, Site};
use super::vault::VaultError;
use super::{cdp, fill, hello, sealed, vault, Credential, LoginResult, Secret};

/// Начало метки окна запроса; так же названа маска в `capabilities`.
pub(crate) const PREFIX: &str = "login-";
/// Маршруты менеджера окон (`windows11-manager`), только со своей машины.
const RESULT_ROUTE: &str = "/claude-wt/login/result";
const SERVICES_ROUTE: &str = "/claude-wt/login/services";
/// Дольше человека не ждут: менеджер к этому сроку уже ответил `timeout`.
const EXPIRES: Duration = Duration::from_secs(30 * 60);
const SERVICES_EVERY: Duration = Duration::from_secs(60);

/// Просьба из канала: `{"login": {...}}`. Всё от агента - только для показа.
#[derive(Clone, Debug, PartialEq, serde::Deserialize)]
pub(crate) struct Request {
    pub(crate) request: String,
    pub(crate) who: String,
    pub(crate) service: String,
    pub(crate) reason: String,
}

/// Что пойдёт в ход после подтверждения: настройка и вкладка на момент показа.
#[derive(Clone)]
pub(crate) struct Target {
    logins: Arc<config::Logins>,
    site: Site,
    tab: TabId,
    origin: String,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Phase {
    /// Окно ждёт человека (или ещё открывается).
    Waiting,
    /// Идёт разблокировка или Windows Hello.
    Confirming,
    /// Подтверждено: идёт ввод, отменить уже нечего.
    Acting,
}

struct Active {
    request: Request,
    target: Option<Target>,
    phase: Phase,
}

/// Один запрос за раз: очередь держит менеджер окон.
#[derive(Default)]
struct Desk {
    active: Option<Active>,
    seen: std::collections::HashSet<String>,
}

impl Desk {
    fn of(&mut self, id: &str, phase: Phase) -> Option<&mut Active> {
        self.active.as_mut().filter(|a| a.request.request == id && a.phase == phase)
    }

    fn pending(&self, id: &str) -> bool {
        self.active.as_ref().is_some_and(|a| a.request.request == id)
    }

    fn take(&mut self, id: &str) -> Option<(Request, String)> {
        let active = self.active.take_if(|a| a.request.request == id)?;
        Some((active.request, active.target.map(|t| t.origin).unwrap_or_default()))
    }

    fn open(&mut self, request: Request) -> bool {
        // Номер берётся один раз: обработчики отменённого запроса сверяют его.
        if self.active.is_some() || !self.seen.insert(request.request.clone()) {
            return false;
        }
        self.active = Some(Active { request, target: None, phase: Phase::Waiting });
        true
    }

    /// Цель найдена; `false` - запрос уже сняли.
    fn found(&mut self, id: &str, target: Target) -> bool {
        let active = self.of(id, Phase::Waiting);
        active.map(|a| a.target = Some(target)).is_some()
    }

    /// «Sign in» по показанному запросу; второй раз - `None`.
    fn begin(&mut self, id: &str) -> Option<(Request, Target)> {
        let active = self.of(id, Phase::Waiting)?;
        let target = active.target.clone()?;
        active.phase = Phase::Confirming;
        Some((active.request.clone(), target))
    }

    /// Отказ, после которого можно повторить.
    fn retry(&mut self, id: &str) {
        if let Some(active) = self.of(id, Phase::Confirming) {
            active.phase = Phase::Waiting;
        }
    }

    /// Подтверждено; `false` - пока подтверждали, запрос сняли.
    fn proceed(&mut self, id: &str) -> bool {
        let active = self.of(id, Phase::Confirming);
        active.map(|a| a.phase = Phase::Acting).is_some()
    }

    /// Снять запрос, пока вход не подтверждён: отмена, отказ, окно закрыто.
    fn withdraw(&mut self, id: &str) -> Option<(Request, String)> {
        if self.active.as_ref().is_some_and(|a| a.phase == Phase::Acting) {
            return None;
        }
        self.take(id)
    }

    /// Запрос доведён до конца.
    fn finish(&mut self, id: &str) -> Option<(Request, String)> {
        self.take(id)
    }
}

/// Чем кончилась попытка открыть хранилище сохранённым ключом.
enum Reopened<S> {
    /// `confirmed: false` - человека мог никто не спросить.
    Opened { session: S, confirmed: bool },
    Denied,
    /// Открывать нечем: нет файла, не подошёл, ключ пропал или устарел.
    Gone,
    /// `bw` не ответил: файл ещё может пригодиться.
    Failed,
}

/// Всё снаружи, что трогает подтверждение; в тестах - подставное.
trait World {
    type Session;
    fn unlock(&self, logins: &config::Logins, password: Secret) -> Result<Self::Session, VaultError>;
    fn fits(&self, session: &Self::Session, logins: &config::Logins) -> bool;
    fn hello(&self, message: &str) -> bool;
    fn reopen(&self, logins: &config::Logins) -> Reopened<Self::Session>;
    fn key(&self, session: &Self::Session) -> Secret;
    fn keep(&self, logins: &config::Logins, key: Secret, withdrawn: &dyn Fn() -> bool);
    fn forget(&self);
    fn item(&self, session: &Self::Session, id: &str) -> Result<Credential, VaultError>;
    fn sign_in(&self, site: &Site, cred: &Credential, tab: &TabId) -> LoginResult;
}

#[derive(Debug, PartialEq)]
enum Gate {
    /// Сказать человеку и ждать ещё.
    Retry(String),
    Passed,
    Refused(LoginResult),
}

/// Мастер-пароль или сохранённый ключ, если хранилище закрыто, и Windows Hello.
/// Замок сессии на время Hello отпущен: окно следующего запроса спрашивает,
/// закрыто ли хранилище.
fn gate<W: World>(world: &W, vault: &Mutex<Option<W::Session>>, logins: &config::Logins, password: Option<String>, message: &str, withdrawn: &dyn Fn() -> bool) -> Gate {
    let mut session = lock(vault);
    // Настройку сменили - открытое хранилище уже не то.
    if session.as_ref().is_some_and(|open| !world.fits(open, logins)) {
        *session = None;
    }
    // Открыли паролем - после подтверждения ключ сессии сохраняется под Hello.
    let mut fresh = None;
    if session.is_none() {
        let Some(password) = password.filter(|p| !p.is_empty()) else {
            drop(session);
            return reopen(world, vault, logins, message, withdrawn);
        };
        match world.unlock(logins, Secret::new(password)) {
            Ok(opened) => {
                fresh = Some(world.key(&opened));
                *session = Some(opened);
            }
            Err(VaultError::BadPassword) => return Gate::Retry("wrong master password".into()),
            Err(e) => {
                ccfzf_log!("login: the vault did not open: {e:?}");
                return Gate::Refused(LoginResult::VaultLocked);
            }
        }
    }
    drop(session);
    // Пока открывалось хранилище, запрос могли отменить: окно Hello уже ни к чему.
    if withdrawn() || !world.hello(message) {
        return Gate::Refused(LoginResult::Denied);
    }
    if let Some(key) = fresh.filter(|_| !withdrawn()) {
        world.keep(logins, key, withdrawn);
    }
    Gate::Passed
}

/// Пароля не прислали: открыть сохранённым ключом. Окно Hello, которым ключ
/// достаётся, и есть подтверждение этого входа.
fn reopen<W: World>(world: &W, vault: &Mutex<Option<W::Session>>, logins: &config::Logins, message: &str, withdrawn: &dyn Fn() -> bool) -> Gate {
    match world.reopen(logins) {
        Reopened::Opened { session, confirmed } => {
            // Подпись могла пройти без окна - человек ещё ничего не подтверждал.
            // Пока он отвечал второму окну, запрос могли снять.
            if withdrawn() || (!confirmed && !world.hello(message)) || withdrawn() {
                return Gate::Refused(LoginResult::Denied);
            }
            *lock(vault) = Some(session);
            Gate::Passed
        }
        Reopened::Denied => Gate::Refused(LoginResult::Denied),
        Reopened::Gone => {
            // Пока ждали Hello, файл мог переписать следующий запрос.
            if withdrawn() {
                return Gate::Refused(LoginResult::Denied);
            }
            world.forget();
            Gate::Retry("enter the master password".into())
        }
        Reopened::Failed => Gate::Refused(LoginResult::VaultLocked),
    }
}

/// После подтверждения: запись и ввод. `None` - запрос сняли, ничего не введено.
/// `start` - последний шаг, с которого отменить уже нельзя: запись `bw` отдаёт не
/// сразу, и отмена с таймаутом до этого мига ещё успевают.
fn act<W: World>(world: &W, session: &mut Option<W::Session>, site: &Site, tab: &TabId, withdrawn: &dyn Fn() -> bool, start: &dyn Fn() -> bool) -> Option<LoginResult> {
    if withdrawn() {
        return None;
    }
    let Some(opened) = session.as_ref() else {
        return Some(LoginResult::VaultLocked);
    };
    let cred = match world.item(opened, &site.item) {
        Ok(cred) => cred,
        Err(VaultError::Locked) => {
            *session = None;
            world.forget();
            return Some(LoginResult::VaultLocked);
        }
        Err(e) => {
            ccfzf_log!("login: no vault item: {e:?}");
            return Some(LoginResult::Error);
        }
    };
    if !start() {
        return None;
    }
    Some(world.sign_in(site, &cred, tab))
}

/// Строка журнала: ни логина, ни пароля, ни причины.
fn journal_line(at: &str, request: &Request, origin: &str, result: &str) -> String {
    json!({ "t": at, "service": request.service, "origin": origin, "session": request.who, "result": result }).to_string()
}

/// Отправить менеджеру окон своей машины; из адреса берётся только порт.
fn post(endpoint: &str, route: &str, body: &Value) -> Result<(), String> {
    let (_, port) = crate::manager_http::parse_endpoint(endpoint).ok_or("no address of this machine's manager")?;
    // Без редиректов: ответ 3xx не должен увести запрос с loopback.
    ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(5))
        .redirects(0)
        .build()
        .post(&format!("http://127.0.0.1:{port}{route}"))
        .set("Content-Type", "application/json")
        .send_string(&body.to_string())
        .map(drop)
        .map_err(|e| format!("{route}: {e}"))
}

#[derive(Default)]
pub(crate) struct Login {
    desk: Mutex<Desk>,
    session: Mutex<Option<vault::Session>>,
    /// Сохранённый ключ сессии; `None` - сохранять некуда.
    key_file: Option<PathBuf>,
}

impl Login {
    /// С файлом ключа этой машины; `default` - без него.
    pub(crate) fn new() -> Self {
        Self { key_file: vault::app_dir().ok().map(|dir| dir.join(sealed::FILE)), ..Self::default() }
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Метка окна - своя на каждый запрос: прежнее окно приложение убирает не
/// сразу, и занятая им метка не дала бы открыть следующее. Номер запроса приходит
/// извне, а меткой может быть не всякая строка - отсюда хеш.
fn label(id: &str) -> String {
    let mut hash = std::collections::hash_map::DefaultHasher::new();
    std::hash::Hash::hash(id, &mut hash);
    format!("{PREFIX}{:016x}", std::hash::Hasher::finish(&hash))
}

/// Открыть сохранённым ключом сессии; `sign` и `resume` в тестах подставные.
fn reopen_file<S>(
    file: &Path,
    logins: &config::Logins,
    sign: impl FnOnce(&[u8; 32]) -> hello::Signed,
    resume: impl FnOnce(Secret) -> Result<S, VaultError>,
) -> Reopened<S> {
    // Файлу от других настроек окно Hello ни к чему.
    let Some(sealed) = sealed::Sealed::load(file).filter(|sealed| sealed.fits(logins)) else {
        return Reopened::Gone;
    };
    // Возраст - на начало подписи: молчаливая не должна состариться по дороге.
    let age = sealed.age(sealed::now());
    let (signature, asked, took) = match sign(&sealed.challenge) {
        hello::Signed::Yes { signature, asked, took } => (signature, asked, took),
        hello::Signed::Denied => return Reopened::Denied,
        hello::Signed::NoKey => return Reopened::Gone,
    };
    // По этим двум числам видно, молчит ли Windows и вне первых минут ключа.
    let minutes = age.map_or_else(|| "unknown".into(), |age| (age / 60).to_string());
    ccfzf_log!("login: vault key: signed in {} ms, key age {minutes} min", took.as_millis());
    let Some(key) = sealed.open(&signature.0) else {
        return Reopened::Gone;
    };
    match resume(key) {
        // Время ключа - из расшифрованного файла: подменить его было нельзя.
        Ok(session) => Reopened::Opened { session, confirmed: asked && !sealed::young(age) },
        Err(VaultError::Locked) => Reopened::Gone,
        Err(e) => {
            ccfzf_log!("login: the vault did not open: {e:?}");
            Reopened::Failed
        }
    }
}

/// Сохранить ключ сессии под подписью Hello; не вышло - файла нет.
fn keep_file(file: &Path, logins: &config::Logins, key: Secret, sign: impl FnOnce(&[u8; 32]) -> hello::Signed, withdrawn: &dyn Fn() -> bool) {
    // Прежний файл уже негоден: вместе с подписью заменяется и ключ Hello.
    sealed::erase(file);
    let challenge = sealed::challenge();
    let hello::Signed::Yes { signature, .. } = sign(&challenge) else {
        ccfzf_log!("login: the vault key is not saved: Windows Hello gave no signature");
        return;
    };
    // Запрос сняли, пока человек отвечал: отменённое ничего не сохраняет.
    if withdrawn() {
        return;
    }
    let saved = sealed::seal(logins, challenge, &signature.0, &key, sealed::now()).and_then(|sealed| sealed.save(file));
    if let Err(e) = saved {
        ccfzf_log!("login: the vault key is not saved: {e}");
    }
}

struct Real {
    hwnd: isize,
    key_file: Option<PathBuf>,
}

impl World for Real {
    type Session = vault::Session;

    fn unlock(&self, logins: &config::Logins, password: Secret) -> Result<vault::Session, VaultError> {
        vault::unlock(logins, password)
    }

    fn fits(&self, session: &vault::Session, logins: &config::Logins) -> bool {
        session.fits(logins)
    }

    fn hello(&self, message: &str) -> bool {
        hello::verify(self.hwnd, message)
    }

    fn reopen(&self, logins: &config::Logins) -> Reopened<vault::Session> {
        let Some(file) = &self.key_file else {
            return Reopened::Gone;
        };
        reopen_file(file, logins, |challenge| hello::sign(self.hwnd, challenge), |key| vault::resume(logins, key))
    }

    fn key(&self, session: &vault::Session) -> Secret {
        session.key()
    }

    fn keep(&self, logins: &config::Logins, key: Secret, withdrawn: &dyn Fn() -> bool) {
        if let Some(file) = &self.key_file {
            keep_file(file, logins, key, |challenge| hello::create_and_sign(self.hwnd, challenge), withdrawn);
        }
    }

    fn forget(&self) {
        if let Some(file) = &self.key_file {
            sealed::erase(file);
        }
    }

    fn item(&self, session: &vault::Session, id: &str) -> Result<Credential, VaultError> {
        vault::item(session, id)
    }

    fn sign_in(&self, site: &Site, cred: &Credential, tab: &TabId) -> LoginResult {
        fill::sign_in(site, cred, tab)
    }
}

/// Кнопка «Sign in». `Err` - сказать в окне и ждать ещё; иначе окно закрывается.
fn confirm<R: Runtime>(app: AppHandle<R>, world: Real, id: String, password: Option<String>) -> Result<(), String> {
    let state = app.state::<Login>();
    let Some((request, target)) = lock(&state.desk).begin(&id) else {
        return Ok(());
    };
    // Текст запроса Hello - только из настройки: слова агента там не к месту.
    let message = format!("Sign in to {} ({})", target.site.title, target.origin);
    let withdrawn = || !lock(&state.desk).pending(&id);
    match gate(&world, &state.session, &target.logins, password, &message, &withdrawn) {
        Gate::Retry(text) => {
            lock(&state.desk).retry(&id);
            return Err(text);
        }
        Gate::Refused(result) => {
            finish(&app, &id, result);
            return Ok(());
        }
        Gate::Passed => {}
    }
    if !lock(&state.desk).pending(&request.request) {
        return Ok(());
    }
    // Окно больше не нужно: дальше человек смотрит на Chrome.
    close(&app, &id);
    std::thread::spawn({
        let app = app.clone();
        move || {
            let state = app.state::<Login>();
            let result = {
                let mut session = lock(&state.session);
                let withdrawn = || !lock(&state.desk).pending(&request.request);
                let start = || lock(&state.desk).proceed(&request.request);
                act(&world, &mut *session, &target.site, &target.tab, &withdrawn, &start)
            };
            if let Some(result) = result {
                finish(&app, &request.request, result);
            }
        }
    });
    Ok(())
}

fn close<R: Runtime>(app: &AppHandle<R>, id: &str) {
    if let Some(window) = app.get_webview_window(&label(id)) {
        // `destroy`, а не `close`: своё закрытие не должно читаться как отказ.
        let _ = window.destroy();
    }
}

fn record(request: &Request, origin: &str, result: &str) {
    ccfzf_log!("login: {}: {result}", request.service);
    let line = journal_line(&chrono::Local::now().to_rfc3339(), request, origin, result);
    let written = crate::state_path("login.log").and_then(|path| {
        std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)
            .and_then(|mut file| std::io::Write::write_all(&mut file, format!("{line}\n").as_bytes()))
            .map_err(|e| e.to_string())
    });
    if let Err(e) = written {
        ccfzf_log!("cannot write login.log: {e}");
    }
}

/// Адрес менеджера своей машины или пусто.
fn manager<R: Runtime>(app: &AppHandle<R>) -> String {
    app.try_state::<crate::poller::Poller>()
        .and_then(|poller| crate::manager_answers::endpoint_now(&poller).ok())
        .unwrap_or_default()
}

/// Итог: в журнал и менеджеру. Один на запрос.
fn finish<R: Runtime>(app: &AppHandle<R>, id: &str, result: LoginResult) {
    let Some((request, origin)) = lock(&app.state::<Login>().desk).finish(id) else {
        return;
    };
    close(app, id);
    send(app, request, origin, result);
}

fn send<R: Runtime>(app: &AppHandle<R>, request: Request, origin: String, result: LoginResult) {
    record(&request, &origin, result.as_str());
    let app = app.clone();
    std::thread::spawn(move || {
        let body = json!({ "request": request.request, "result": result.as_str() });
        for attempt in 1..=3 {
            match post(&manager(&app), RESULT_ROUTE, &body) {
                Ok(()) => return,
                Err(e) => ccfzf_log!("login: cannot report the result, try {attempt}: {e}"),
            }
            std::thread::sleep(Duration::from_secs(2));
        }
    });
}

/// Отказ человека: «Deny», Esc, крестик, срок. После подтверждения - поздно.
fn deny<R: Runtime>(app: &AppHandle<R>, id: &str) {
    let taken = lock(&app.state::<Login>().desk).withdraw(id);
    if let Some((request, origin)) = taken {
        close(app, id);
        send(app, request, origin, LoginResult::Denied);
    }
}

/// `{"loginCancel": id}`: агент больше не ждёт, отвечать некому.
pub(crate) fn cancel<R: Runtime>(app: &AppHandle<R>, id: &str) -> bool {
    let state = app.state::<Login>();
    let taken = lock(&state.desk).withdraw(id);
    if let Some((request, origin)) = taken {
        close(app, id);
        record(&request, &origin, "cancelled");
        return true;
    }
    // Уже вводится: запрос наш, но отменять нечего.
    let ours = lock(&state.desk).pending(id);
    ours
}

/// `{"login": {...}}` из канала: `true` - взят, итог придёт менеджеру.
pub(crate) fn request(app: &AppHandle, request: Request) -> bool {
    let id = request.request.clone();
    let service = request.service.clone();
    if !lock(&app.state::<Login>().desk).open(request) {
        return false;
    }
    let app = app.clone();
    // Свой поток: окно строится не с главного, а поиск вкладки ходит в сеть.
    std::thread::spawn(move || {
        if let Err(result) = prepare(&app, &id, &service) {
            finish(&app, &id, result);
        }
    });
    true
}

fn prepare(app: &AppHandle, id: &str, service: &str) -> Result<(), LoginResult> {
    let logins = config::load().map(Arc::new).map_err(|e| {
        ccfzf_log!("login: {e}");
        LoginResult::Error
    })?;
    let site = logins.sites.get(service).cloned().ok_or(LoginResult::UnknownService)?;
    // Чтобы окно сразу спросило пароль; занятый замок оставляет это `gate`.
    if let Ok(mut open) = app.state::<Login>().session.try_lock() {
        if open.as_ref().is_some_and(|open| !open.fits(&logins)) {
            *open = None;
        }
    }
    let tab = cdp::find_tab(&site.origins)?;
    let target = Target { logins, site, tab: tab.id, origin: tab.origin };
    if !lock(&app.state::<Login>().desk).found(id, target) {
        return Ok(());
    }
    open_window(app, id).map_err(|e| {
        ccfzf_log!("login: cannot open the request window: {e}");
        LoginResult::Error
    })?;
    let (app, id) = (app.clone(), id.to_string());
    std::thread::spawn(move || {
        std::thread::sleep(EXPIRES);
        deny(&app, &id);
    });
    Ok(())
}

fn open_window<R: Runtime>(app: &AppHandle<R>, id: &str) -> tauri::Result<()> {
    let state = app.state::<Login>();
    // Пока искали вкладку, запрос могли отменить.
    if !lock(&state.desk).pending(id) {
        return Ok(());
    }
    let mut builder = tauri::WebviewWindowBuilder::new(app, label(id), tauri::WebviewUrl::App("login.html".into()))
        .title("Sign-in request")
        .inner_size(560.0, 420.0)
        .center()
        .always_on_top(true)
        .minimizable(false)
        .maximizable(false)
        .focused(true);
    if let Some(script) = crate::load_config().ok().as_ref().and_then(crate::theme_script) {
        builder = builder.initialization_script(script);
    }
    let window = builder.build()?;
    // Отменили, пока окно строилось: отмена его ещё не видела.
    if !lock(&state.desk).pending(id) {
        return window.destroy();
    }
    let (handle, id) = (app.clone(), id.to_string());
    window.on_window_event(move |event| {
        if let tauri::WindowEvent::CloseRequested { .. } = event {
            deny(&handle, &id);
        }
    });
    let _ = window.set_focus();
    Ok(())
}

/// Названия сайтов для `claude-wt login --list`: менеджер держит их в памяти и
/// теряет при перезапуске, поэтому список шлётся снова раз в минуту.
pub(crate) fn start(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let mut said = String::new();
        loop {
            // Первый раз - чуть погодя: адрес менеджера приходит с первым опросом.
            std::thread::sleep(if said.is_empty() { Duration::from_secs(10) } else { SERVICES_EVERY });
            said = match report_services(&app) {
                Ok(()) => "sent".into(),
                Err(e) => {
                    if e != said {
                        ccfzf_log!("login: cannot report the sites: {e}");
                    }
                    e
                }
            };
        }
    });
}

fn report_services(app: &AppHandle) -> Result<(), String> {
    // Нет файла - входа на этой машине не настраивали, и говорить не о чем.
    if !crate::state_path("logins.yaml")?.exists() {
        return Ok(());
    }
    let list: Vec<Value> = config::load()?.sites.iter().map(|(name, site)| json!({ "name": name, "title": site.title })).collect();
    post(&manager(app), SERVICES_ROUTE, &Value::Array(list))
}

const NOT_THE_WINDOW: &str = "only the sign-in request window may do this";

/// Команды подтверждения - только из окна того запроса, о котором они.
fn from_login_window<R: Runtime>(window: &WebviewWindow<R>, request: &str) -> Result<(), String> {
    if window.label() == label(request) {
        Ok(())
    } else {
        Err(NOT_THE_WINDOW.into())
    }
}

#[tauri::command]
pub(crate) fn login_view<R: Runtime>(window: WebviewWindow<R>, state: State<'_, Login>) -> Result<Value, String> {
    // Чужому окну не говорится даже, есть ли запрос.
    if !window.label().starts_with(PREFIX) {
        return Err(NOT_THE_WINDOW.into());
    }
    let desk = lock(&state.desk);
    let active = desk.active.as_ref().ok_or("there is no sign-in request")?;
    let target = active.target.as_ref().ok_or("there is no sign-in request")?;
    from_login_window(&window, &active.request.request)?;
    // Занятый замок - идёт чужая разблокировка: чем кончится, неизвестно.
    // Открытому хранилищу и сохранённому ключу пароль не нужен.
    let open = state.session.try_lock().is_ok_and(|session| session.is_some());
    let saved = || state.key_file.as_deref().and_then(sealed::Sealed::load).is_some_and(|saved| saved.fits(&target.logins));
    let locked = !open && !saved();
    Ok(json!({
        "request": active.request.request,
        "title": target.site.title,
        "origin": target.origin,
        "who": active.request.who,
        "reason": active.request.reason,
        "locked": locked,
    }))
}

#[tauri::command]
pub(crate) async fn login_sign_in<R: Runtime>(
    window: WebviewWindow<R>,
    app: AppHandle<R>,
    request: String,
    password: Option<String>,
) -> Result<(), String> {
    from_login_window(&window, &request)?;
    #[cfg(windows)]
    let hwnd = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(windows))]
    let hwnd = 0;
    let key_file = app.state::<Login>().key_file.clone();
    tauri::async_runtime::spawn_blocking(move || confirm(app, Real { hwnd, key_file }, request, password))
        .await
        .map_err(|e| format!("sign-in task failed: {e}"))?
}

#[tauri::command]
pub(crate) fn login_deny<R: Runtime>(window: WebviewWindow<R>, app: AppHandle<R>, request: String) -> Result<(), String> {
    from_login_window(&window, &request)?;
    deny(&app, &request);
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;
    use std::io::{Read, Write};

    use super::*;

    fn request(id: &str) -> Request {
        Request { request: id.into(), who: "demo-session".into(), service: "demo-admin".into(), reason: "check prices".into() }
    }

    fn logins() -> Arc<config::Logins> {
        Arc::new(
            config::parse(
                "server: https://vault.example.com\nemail: vault@example.com\nbw: /opt/bw\nsites:\n  demo-admin:\n    title: Demo admin\n    item: 00000000-0000-0000-0000-000000000001\n    origins: [\"https://admin.example.com\"]\n",
            )
            .unwrap(),
        )
    }

    fn target() -> Target {
        let logins = logins();
        let site = logins.sites["demo-admin"].clone();
        Target { logins, site, tab: TabId::test("tab"), origin: "https://admin.example.com".into() }
    }

    /// Подставной мир: что позвано и по порядку.
    struct Fake {
        called: RefCell<Vec<&'static str>>,
        hello: bool,
        unlock: Option<VaultError>,
        item: Option<VaultError>,
        /// Замок сессии, который во время Hello обязан быть свободен.
        watched: Option<Arc<Mutex<Option<()>>>>,
        /// Открытое хранилище - от прежней настройки.
        stale: bool,
        /// Что отдаёт сохранённый ключ сессии.
        saved: Saved,
    }

    #[derive(Clone, Copy, Debug, Default)]
    enum Saved {
        /// Открылся, человек ответил окну Hello.
        Asked,
        /// Открылся без окна.
        Silent,
        Denied,
        #[default]
        Gone,
        Failed,
    }

    impl Default for Fake {
        fn default() -> Self {
            Self { called: RefCell::default(), hello: true, unlock: None, item: None, watched: None, stale: false, saved: Saved::Gone }
        }
    }

    impl Fake {
        /// Пока открыто окно Hello, замок сессии свободен.
        fn assert_vault_free(&self) {
            if let Some(session) = &self.watched {
                assert!(session.try_lock().is_ok(), "окно следующего запроса не узнало бы, закрыто ли хранилище");
            }
        }
    }

    impl World for Fake {
        type Session = ();

        fn unlock(&self, _: &config::Logins, password: Secret) -> Result<(), VaultError> {
            self.called.borrow_mut().push("unlock");
            match &self.unlock {
                Some(VaultError::Failed(text)) => Err(VaultError::Failed(text.clone())),
                _ if password.expose() != "master-pw" => Err(VaultError::BadPassword),
                _ => Ok(()),
            }
        }

        fn fits(&self, _session: &(), _logins: &config::Logins) -> bool {
            !self.stale
        }

        fn hello(&self, message: &str) -> bool {
            self.called.borrow_mut().push("hello");
            self.assert_vault_free();
            assert!(message.contains("Demo admin") && !message.contains("check prices"), "{message}");
            self.hello
        }

        fn reopen(&self, _: &config::Logins) -> Reopened<()> {
            self.called.borrow_mut().push("reopen");
            self.assert_vault_free();
            match self.saved {
                Saved::Asked => Reopened::Opened { session: (), confirmed: true },
                Saved::Silent => Reopened::Opened { session: (), confirmed: false },
                Saved::Denied => Reopened::Denied,
                Saved::Gone => Reopened::Gone,
                Saved::Failed => Reopened::Failed,
            }
        }

        fn key(&self, _: &()) -> Secret {
            Secret::new("session-key".into())
        }

        fn keep(&self, _: &config::Logins, key: Secret, _: &dyn Fn() -> bool) {
            self.called.borrow_mut().push("keep");
            self.assert_vault_free();
            assert_eq!(key.expose(), "session-key");
        }

        fn forget(&self) {
            self.called.borrow_mut().push("forget");
        }

        fn item(&self, _: &(), id: &str) -> Result<Credential, VaultError> {
            self.called.borrow_mut().push("item");
            assert_eq!(id, "00000000-0000-0000-0000-000000000001");
            match &self.item {
                Some(VaultError::Locked) => Err(VaultError::Locked),
                Some(_) => Err(VaultError::NoItem),
                None => Ok(Credential { username: Secret::new("demo-user".into()), password: Some(Secret::new("s3cret-pw".into())), totp: None }),
            }
        }

        fn sign_in(&self, _: &Site, _: &Credential, _: &TabId) -> LoginResult {
            self.called.borrow_mut().push("sign_in");
            LoginResult::SignedIn
        }
    }

    fn gated(fake: &Fake, session: &Mutex<Option<()>>, password: Option<&str>) -> Gate {
        gate(fake, session, &logins(), password.map(String::from), "Sign in to Demo admin", &|| false)
    }

    #[test]
    fn a_closed_vault_takes_the_master_password_before_hello() {
        let fake = Fake::default();
        let session = Mutex::new(None);
        assert!(matches!(gated(&fake, &session, None), Gate::Retry(_)));
        assert!(matches!(gated(&fake, &session, Some("")), Gate::Retry(_)));
        assert_eq!(*fake.called.borrow(), ["reopen", "forget", "reopen", "forget"]);
        fake.called.borrow_mut().clear();
        assert_eq!(gated(&fake, &session, Some("nope")), Gate::Retry("wrong master password".into()));
        assert_eq!(*fake.called.borrow(), ["unlock"], "Hello после неверного пароля не спрашивают");
        assert_eq!(gated(&fake, &session, Some("master-pw")), Gate::Passed);
        assert_eq!(*fake.called.borrow(), ["unlock", "unlock", "hello", "keep"]);
        assert!(lock(&session).is_some());
    }

    #[test]
    fn an_open_vault_asks_hello_only_and_every_time() {
        let fake = Fake::default();
        let session = Mutex::new(Some(()));
        assert_eq!(gated(&fake, &session, None), Gate::Passed);
        assert_eq!(gated(&fake, &session, None), Gate::Passed);
        assert_eq!(*fake.called.borrow(), ["hello", "hello"]);
    }

    #[test]
    fn hello_is_asked_without_holding_the_vault() {
        let session = Arc::new(Mutex::new(Some(())));
        let fake = Fake { watched: Some(session.clone()), ..Fake::default() };
        assert_eq!(gated(&fake, &session, None), Gate::Passed);
    }

    #[test]
    fn a_request_withdrawn_while_the_vault_opened_gets_no_hello() {
        let fake = Fake::default();
        let got = gate(&fake, &Mutex::new(None), &logins(), Some("master-pw".into()), "Sign in to Demo admin", &|| true);
        assert_eq!(got, Gate::Refused(LoginResult::Denied));
        assert_eq!(*fake.called.borrow(), ["unlock"]);
    }

    #[test]
    fn a_saved_key_is_one_hello_and_no_second_one() {
        let fake = Fake { saved: Saved::Asked, ..Fake::default() };
        let session = Arc::new(Mutex::new(None));
        let fake = Fake { watched: Some(session.clone()), ..fake };
        assert_eq!(gated(&fake, &session, None), Gate::Passed);
        assert_eq!(*fake.called.borrow(), ["reopen"]);
        assert!(lock(&session).is_some());
        // Следующий вход - своё подтверждение: хранилище уже открыто.
        assert_eq!(gated(&fake, &session, None), Gate::Passed);
        assert_eq!(*fake.called.borrow(), ["reopen", "hello"]);
    }

    /// Подпись без окна - не подтверждение человека.
    #[test]
    fn a_silent_signature_is_confirmed_by_hello() {
        let session = Mutex::new(None);
        let fake = Fake { saved: Saved::Silent, hello: false, ..Fake::default() };
        assert_eq!(gated(&fake, &session, None), Gate::Refused(LoginResult::Denied));
        assert_eq!(*fake.called.borrow(), ["reopen", "hello"]);
        assert!(lock(&session).is_none(), "не подтверждённое не остаётся открытым");
        let fake = Fake { saved: Saved::Silent, ..Fake::default() };
        assert_eq!(gated(&fake, &session, None), Gate::Passed);
        assert_eq!(*fake.called.borrow(), ["reopen", "hello"]);
    }

    #[test]
    fn a_refusal_or_a_silent_bw_keeps_the_saved_key() {
        for (saved, result) in [(Saved::Denied, LoginResult::Denied), (Saved::Failed, LoginResult::VaultLocked)] {
            let fake = Fake { saved, ..Fake::default() };
            let session = Mutex::new(None);
            assert_eq!(gated(&fake, &session, None), Gate::Refused(result), "{saved:?}");
            assert_eq!(*fake.called.borrow(), ["reopen"], "{saved:?}");
            assert!(lock(&session).is_none());
        }
    }

    #[test]
    fn a_useless_saved_key_is_erased_and_the_password_asked() {
        let fake = Fake::default();
        assert_eq!(gated(&fake, &Mutex::new(None), None), Gate::Retry("enter the master password".into()));
        assert_eq!(*fake.called.borrow(), ["reopen", "forget"]);
    }

    #[test]
    fn a_request_withdrawn_during_the_hello_of_the_saved_key_does_not_pass() {
        for saved in [Saved::Asked, Saved::Silent] {
            let fake = Fake { saved, ..Fake::default() };
            let session = Mutex::new(None);
            let got = gate(&fake, &session, &logins(), None, "Sign in to Demo admin", &|| true);
            assert_eq!(got, Gate::Refused(LoginResult::Denied), "{saved:?}");
            assert_eq!(*fake.called.borrow(), ["reopen"], "{saved:?}");
            assert!(lock(&session).is_none());
        }
    }

    /// Пока ждали Hello, следующий запрос мог уже сохранить новый ключ.
    #[test]
    fn a_withdrawn_request_erases_no_saved_key() {
        let fake = Fake::default();
        let got = gate(&fake, &Mutex::new(None), &logins(), None, "Sign in to Demo admin", &|| true);
        assert_eq!(got, Gate::Refused(LoginResult::Denied));
        assert_eq!(*fake.called.borrow(), ["reopen"]);
    }

    #[test]
    fn a_request_withdrawn_during_the_extra_hello_opens_nothing() {
        let fake = Fake { saved: Saved::Silent, ..Fake::default() };
        let session = Mutex::new(None);
        let got = gate(&fake, &session, &logins(), None, "Sign in to Demo admin", &|| fake.called.borrow().contains(&"hello"));
        assert_eq!(got, Gate::Refused(LoginResult::Denied));
        assert_eq!(*fake.called.borrow(), ["reopen", "hello"]);
        assert!(lock(&session).is_none());
    }

    /// Ключ сессии сохраняется только после мастер-пароля и подтверждения.
    #[test]
    fn the_session_key_is_kept_only_after_a_confirmed_password() {
        let session = Arc::new(Mutex::new(None));
        let fake = Fake { watched: Some(session.clone()), ..Fake::default() };
        // Замок во время `unlock` занят, а во время Hello и сохранения - нет.
        assert_eq!(gated(&fake, &session, Some("master-pw")), Gate::Passed);
        assert_eq!(*fake.called.borrow(), ["unlock", "hello", "keep"]);
        let refused = Fake { hello: false, ..Fake::default() };
        assert_eq!(gated(&refused, &Mutex::new(None), Some("master-pw")), Gate::Refused(LoginResult::Denied));
        assert_eq!(*refused.called.borrow(), ["unlock", "hello"]);
        // Отменили, пока шёл Hello: окно создания ключа уже не к чему.
        let late = Fake::default();
        let got = gate(&late, &Mutex::new(None), &logins(), Some("master-pw".into()), "Sign in to Demo admin", &|| late.called.borrow().contains(&"hello"));
        assert_eq!(got, Gate::Passed);
        assert_eq!(*late.called.borrow(), ["unlock", "hello"]);
    }

    /// Сменили аккаунт, сервер или `bw` в `logins.yaml` - спросить пароль заново.
    #[test]
    fn a_vault_opened_under_other_settings_is_closed_first() {
        let fake = Fake { stale: true, ..Fake::default() };
        let session = Mutex::new(Some(()));
        assert!(matches!(gated(&fake, &session, None), Gate::Retry(_)));
        assert!(lock(&session).is_none());
        assert_eq!(*fake.called.borrow(), ["reopen", "forget"], "сохранённый ключ прежних настроек отсеет `reopen`");
    }

    /// Поиск вкладки долог: запрос успевают отменить, а следующий - открыть.
    #[test]
    fn a_late_window_of_a_cancelled_request_is_not_built() {
        use tauri::test::{mock_builder, mock_context, noop_assets};
        let app = mock_builder().manage(Login::default()).build(mock_context(noop_assets())).unwrap();
        lock(&app.state::<Login>().desk).open(request("b"));
        lock(&app.state::<Login>().desk).found("b", target());
        open_window(app.handle(), "a").unwrap();
        assert!(app.webview_windows().is_empty(), "окно отменённого запроса");
        open_window(app.handle(), "b").unwrap();
        assert!(app.get_webview_window(&label("b")).is_some());
    }

    /// Замена и очередь менеджера: отмена и тут же следующая просьба. Приложение
    /// убирает прежнее окно не сразу, и занятая им метка не должна мешать новой.
    #[test]
    fn the_next_request_gets_a_window_while_the_previous_one_is_still_closing() {
        use tauri::test::{mock_builder, mock_context, noop_assets};
        let app = mock_builder().manage(Login::default()).build(mock_context(noop_assets())).unwrap();
        let ask = |id: &str| {
            assert!(lock(&app.state::<Login>().desk).open(request(id)));
            lock(&app.state::<Login>().desk).found(id, target());
            open_window(app.handle(), id).map_err(|e| e.to_string())
        };
        assert_eq!(ask("a"), Ok(()));
        assert!(cancel(app.handle(), "a"));
        assert_eq!(ask("b"), Ok(()));
        assert!(app.get_webview_window(&label("b")).is_some());
    }

    #[test]
    fn a_cancelled_or_missing_hello_is_a_refusal() {
        let fake = Fake { hello: false, ..Fake::default() };
        assert_eq!(gated(&fake, &Mutex::new(Some(())), None), Gate::Refused(LoginResult::Denied));
    }

    #[test]
    fn a_vault_that_does_not_open_is_vault_locked() {
        let fake = Fake { unlock: Some(VaultError::Failed("cannot run bw".into())), ..Fake::default() };
        assert_eq!(gated(&fake, &Mutex::new(None), Some("master-pw")), Gate::Refused(LoginResult::VaultLocked));
        assert_eq!(*fake.called.borrow(), ["unlock"]);
    }

    fn acted(fake: &Fake, session: &mut Option<()>, withdrawn: &dyn Fn() -> bool) -> Option<LoginResult> {
        let target = target();
        act(fake, session, &target.site, &target.tab, withdrawn, &|| true)
    }

    #[test]
    fn after_the_confirmation_the_item_is_read_and_typed_once() {
        let fake = Fake::default();
        assert_eq!(acted(&fake, &mut Some(()), &|| false), Some(LoginResult::SignedIn));
        assert_eq!(*fake.called.borrow(), ["item", "sign_in"]);
    }

    #[test]
    fn a_withdrawn_request_types_nothing() {
        let fake = Fake::default();
        assert_eq!(acted(&fake, &mut Some(()), &|| true), None);
        assert!(fake.called.borrow().is_empty());
    }

    #[test]
    fn an_expired_session_is_forgotten_and_reported() {
        let fake = Fake { item: Some(VaultError::Locked), ..Fake::default() };
        let mut session = Some(());
        assert_eq!(acted(&fake, &mut session, &|| false), Some(LoginResult::VaultLocked));
        assert!(session.is_none(), "в следующий раз спросить мастер-пароль");
        assert_eq!(*fake.called.borrow(), ["item", "forget"], "сохранённый ключ устарел");
        let fake = Fake { item: Some(VaultError::NoItem), ..Fake::default() };
        assert_eq!(acted(&fake, &mut Some(()), &|| false), Some(LoginResult::Error));
        assert_eq!(*fake.called.borrow(), ["item"]);
    }

    #[test]
    fn one_request_at_a_time_and_one_confirmation_per_request() {
        let mut desk = Desk::default();
        assert!(desk.open(request("a")));
        assert!(!desk.open(request("b")), "второй не берётся");
        assert!(desk.begin("a").is_none(), "окно ещё не показано");
        assert!(desk.found("a", target()));
        assert!(desk.begin("b").is_none(), "нажатие по другому запросу");
        assert!(desk.begin("a").is_some());
        assert!(desk.begin("a").is_none(), "второе нажатие");
        desk.retry("a");
        assert!(desk.begin("a").is_some(), "после отказа с повтором");
        assert!(desk.proceed("a"));
        assert!(desk.begin("a").is_none());
        assert!(desk.withdraw("a").is_none(), "после подтверждения отменять нечего");
        assert!(desk.finish("a").is_some());
        assert!(desk.finish("a").is_none(), "итог один");
        assert!(desk.open(request("b")));
    }

    #[test]
    fn a_withdrawn_request_cannot_be_confirmed() {
        for confirming in [false, true] {
            let mut desk = Desk::default();
            desk.open(request("a"));
            desk.found("a", target());
            if confirming {
                desk.begin("a");
            }
            let (taken, origin) = desk.withdraw("a").expect("снят");
            assert_eq!((taken.request.as_str(), origin.as_str()), ("a", "https://admin.example.com"));
            assert!(!desk.proceed("a") && desk.begin("a").is_none() && !desk.found("a", target()));
        }
    }

    /// Иначе обработчик отменённого запроса подтвердил бы новый с тем же номером.
    /// `bw` читает запись долго: отмена и таймаут в это время ещё успевают.
    #[test]
    fn a_request_cancelled_while_the_entry_was_read_types_nothing() {
        let fake = Fake::default();
        let got = act(&fake, &mut Some(()), &target().site, &TabId::test("t"), &|| false, &|| false);
        assert_eq!(got, None);
        assert_eq!(*fake.called.borrow(), ["item"]);
    }

    #[test]
    fn a_request_id_is_not_taken_twice() {
        let mut desk = Desk::default();
        assert!(desk.open(request("a")));
        assert!(desk.withdraw("a").is_some());
        assert!(!desk.open(request("a")));
        assert!(desk.open(request("b")));
    }

    struct KeyDir(PathBuf);

    impl KeyDir {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("ccfzf-key-{}-{name}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            Self(dir)
        }

        fn file(&self) -> PathBuf {
            self.0.join("login-key.json")
        }
    }

    impl Drop for KeyDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// Подпись ключом Hello одной и той же строки одинакова, разных - разная.
    fn yes(challenge: &[u8; 32], asked: bool) -> hello::Signed {
        hello::Signed::Yes { signature: super::super::Wiped(signature_of(challenge)), asked, took: Duration::from_millis(if asked { 4000 } else { 200 }) }
    }

    fn signature_of(challenge: &[u8; 32]) -> Vec<u8> {
        challenge.iter().map(|b| b ^ 0x5a).collect()
    }

    fn keep(dir: &KeyDir) {
        keep_file(&dir.file(), &logins(), Secret::new("session-key".into()), |c| yes(c, false), &|| false);
    }

    /// Файл с ключом, сделанным в заданное время.
    fn made(dir: &KeyDir, made_at: u64) {
        let challenge = [3; 32];
        let key = Secret::new("session-key".into());
        sealed::seal(&logins(), challenge, &signature_of(&challenge), &key, made_at).and_then(|sealed| sealed.save(&dir.file())).unwrap();
    }

    fn opened(dir: &KeyDir, asked: bool) -> (String, bool) {
        match reopen(dir, &logins(), |c| yes(c, asked)) {
            Reopened::Opened { session, confirmed } => (session, confirmed),
            _ => panic!("открыто"),
        }
    }

    fn reopen(dir: &KeyDir, logins: &config::Logins, sign: impl FnOnce(&[u8; 32]) -> hello::Signed) -> Reopened<String> {
        reopen_file(&dir.file(), logins, sign, |key| Ok(key.expose().to_string()))
    }

    #[test]
    fn a_kept_session_key_comes_back_after_hello() {
        let dir = KeyDir::new("back");
        keep(&dir);
        assert_eq!(opened(&dir, true).0, "session-key");
        assert!(dir.file().exists());
        let age = sealed::Sealed::load(&dir.file()).unwrap().age(sealed::now()).expect("время записано");
        assert!((0..60).contains(&age), "{age}");
    }

    #[test]
    fn a_slow_signature_of_an_old_key_is_the_confirmation() {
        let dir = KeyDir::new("old");
        made(&dir, sealed::now() - 3600);
        assert!(opened(&dir, true).1);
    }

    #[test]
    fn a_fast_signature_is_not_the_confirmation() {
        let dir = KeyDir::new("fast");
        made(&dir, sealed::now() - 3600);
        assert!(!opened(&dir, false).1);
    }

    /// Windows может подписать молча и дольше секунды: пока ключ молод, не верим.
    #[test]
    fn a_young_key_is_not_the_confirmation() {
        let dir = KeyDir::new("young");
        keep(&dir);
        assert!(!opened(&dir, true).1);
    }

    /// Молчаливая подпись, начатая в последние секунды, не стареет по дороге.
    #[test]
    fn the_age_of_the_key_is_taken_before_the_signature() {
        let dir = KeyDir::new("edge");
        made(&dir, sealed::now() - 598);
        let slow = |c: &[u8; 32]| {
            std::thread::sleep(Duration::from_millis(2100));
            yes(c, true)
        };
        assert!(matches!(reopen(&dir, &logins(), slow), Reopened::Opened { confirmed: false, .. }));
    }

    #[test]
    fn a_key_from_the_future_counts_as_young() {
        let dir = KeyDir::new("clock");
        made(&dir, sealed::now() + 3600);
        assert!(!opened(&dir, true).1);
    }

    #[test]
    fn hello_is_not_asked_for_a_file_that_cannot_open_anything() {
        let dir = KeyDir::new("unfit");
        let unasked = |_: &[u8; 32]| -> hello::Signed { panic!("окно Hello ни к чему") };
        assert!(matches!(reopen(&dir, &logins(), unasked), Reopened::Gone), "нет файла");
        keep(&dir);
        let mut other = Arc::into_inner(logins()).unwrap();
        other.email = "other@example.com".into();
        assert!(matches!(reopen(&dir, &other, unasked), Reopened::Gone), "чужой аккаунт");
    }

    #[test]
    fn what_hello_and_bw_said_decides_about_the_file() {
        let dir = KeyDir::new("said");
        keep(&dir);
        assert!(matches!(reopen(&dir, &logins(), |_| hello::Signed::Denied), Reopened::Denied));
        assert!(matches!(reopen(&dir, &logins(), |_| hello::Signed::NoKey), Reopened::Gone), "ключ пропал");
        assert!(matches!(reopen(&dir, &logins(), |_| yes(&[0; 32], true)), Reopened::Gone), "не расшифровался");
        let with = |error: VaultError| reopen_file::<()>(&dir.file(), &logins(), |c| yes(c, true), |_| Err(error));
        assert!(matches!(with(VaultError::Locked), Reopened::Gone), "bw закрыт");
        assert!(matches!(with(VaultError::Failed("bw unlock did not answer".into())), Reopened::Failed));
    }

    /// Ключ Hello уже заменён или не создан: прежним файлом открыть нечего.
    #[test]
    fn a_key_that_was_not_made_leaves_no_file() {
        let dir = KeyDir::new("refused");
        for refusal in [|| hello::Signed::Denied, || hello::Signed::NoKey] {
            keep(&dir);
            assert!(dir.file().exists());
            keep_file(&dir.file(), &logins(), Secret::new("session-key".into()), |_| refusal(), &|| false);
            assert!(!dir.file().exists());
        }
    }

    #[test]
    fn a_request_withdrawn_while_the_key_was_made_saves_nothing() {
        let dir = KeyDir::new("late");
        let signed = std::cell::Cell::new(false);
        let sign = |c: &[u8; 32]| {
            signed.set(true);
            yes(c, false)
        };
        keep_file(&dir.file(), &logins(), Secret::new("session-key".into()), sign, &|| signed.get());
        assert!(signed.get() && !dir.file().exists());
    }

    #[test]
    fn the_journal_has_no_credentials_and_no_reason() {
        let fake = Fake::default();
        let session = Mutex::new(None);
        assert_eq!(gated(&fake, &session, Some("master-pw")), Gate::Passed);
        let result = acted(&fake, &mut lock(&session), &|| false).unwrap();
        let line = journal_line("2026-12-31T15:00:00+05:00", &request("a"), "https://admin.example.com", result.as_str());
        let value: Value = serde_json::from_str(&line).unwrap();
        assert_eq!(
            value,
            json!({ "t": "2026-12-31T15:00:00+05:00", "service": "demo-admin", "origin": "https://admin.example.com", "session": "demo-session", "result": "signed_in" })
        );
        for secret in ["master-pw", "demo-user", "s3cret-pw", "check prices"] {
            assert!(!line.contains(secret), "{line}");
        }
    }

    #[test]
    fn the_result_goes_to_this_machine_whatever_the_tracker_calls_itself() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let got = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream.set_read_timeout(Some(Duration::from_millis(500))).unwrap();
            let mut text = Vec::new();
            let mut buf = [0; 1024];
            while let Ok(n) = stream.read(&mut buf) {
                text.extend_from_slice(&buf[..n]);
                if n == 0 || text.ends_with(b"}") {
                    break;
                }
            }
            stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 11\r\nConnection: close\r\n\r\n{\"ok\":true}").unwrap();
            String::from_utf8(text).unwrap()
        });
        post(&format!("other-box:{port}"), "/claude-wt/login/result", &json!({ "request": "a", "result": "denied" })).unwrap();
        let got = got.join().unwrap();
        assert!(got.starts_with("POST /claude-wt/login/result HTTP/1.1\r\n"), "{got}");
        assert!(got.contains(&format!("\r\nHost: 127.0.0.1:{port}\r\n")), "{got}");
        assert!(got.ends_with(r#"{"request":"a","result":"denied"}"#), "{got}");
        assert!(post("", "/claude-wt/login/result", &json!({})).is_err());
    }

    /// Есть подходящий сохранённый ключ - поле мастер-пароля не показывается.
    #[test]
    fn a_fitting_saved_key_hides_the_password_field() {
        use tauri::test::{mock_builder, mock_context, noop_assets};
        let dir = KeyDir::new("view");
        let app = mock_builder()
            .manage(Login { key_file: Some(dir.file()), ..Login::default() })
            .build(mock_context(noop_assets()))
            .unwrap();
        lock(&app.state::<Login>().desk).open(request("a"));
        lock(&app.state::<Login>().desk).found("a", target());
        let window = tauri::WebviewWindowBuilder::new(&app, label("a"), Default::default()).build().unwrap();
        let locked = || login_view(window.clone(), app.state()).expect("своё окно")["locked"].clone();
        assert_eq!(locked(), true);
        keep(&dir);
        assert_eq!(locked(), false);
        let other = Target { logins: Arc::new(config::Logins { email: "other@example.com".into(), ..Arc::into_inner(logins()).unwrap() }), ..target() };
        lock(&app.state::<Login>().desk).active.as_mut().unwrap().target = Some(other);
        assert_eq!(locked(), true, "ключ другого аккаунта");
    }

    /// Настоящий вызов команды по IPC из чужого окна и из окна запроса.
    #[test]
    fn confirmation_commands_answer_the_request_window_only() {
        use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, INVOKE_KEY};
        let app = mock_builder()
            .manage(Login::default())
            .invoke_handler(tauri::generate_handler![login_view, login_sign_in, login_deny])
            .build(mock_context(noop_assets()))
            .unwrap();
        lock(&app.state::<Login>().desk).open(request("a"));
        lock(&app.state::<Login>().desk).found("a", target());
        let call = |window: &WebviewWindow<tauri::test::MockRuntime>, cmd: &str, body: Value| {
            get_ipc_response(
                window,
                tauri::webview::InvokeRequest {
                    cmd: cmd.into(),
                    callback: tauri::ipc::CallbackFn(0),
                    error: tauri::ipc::CallbackFn(1),
                    url: if cfg!(windows) { "http://tauri.localhost" } else { "tauri://localhost" }.parse().unwrap(),
                    body: tauri::ipc::InvokeBody::Json(body),
                    headers: Default::default(),
                    invoke_key: INVOKE_KEY.to_string(),
                },
            )
            .map(|body| body.deserialize::<Value>().unwrap())
        };
        let open = |label: &str| tauri::WebviewWindowBuilder::new(&app, label, Default::default()).build().unwrap();
        // Чужие окна и окно другого запроса.
        for name in ["picker", "answers", "settings", "login", "login2", &label("b")] {
            let other = open(name);
            for (cmd, body) in [
                ("login_view", json!({})),
                ("login_sign_in", json!({ "request": "a", "password": "master-pw" })),
                ("login_deny", json!({ "request": "a" })),
            ] {
                let refused = call(&other, cmd, body).expect_err(cmd);
                assert!(refused.as_str().unwrap().contains("sign-in request window"), "{name} {cmd}: {refused}");
            }
        }
        // Запрос цел: его не подтвердили и не отклонили.
        let window = open(&label("a"));
        let view = call(&window, "login_view", json!({})).expect("своё окно");
        assert_eq!(view["request"], "a");
        assert_eq!(view["title"], "Demo admin");
        assert_eq!(view["origin"], "https://admin.example.com");
        assert_eq!(view["who"], "demo-session");
        assert_eq!(view["reason"], "check prices");
        assert_eq!(view["locked"], true);
        // Замок занят разблокировкой для прежнего запроса: откроется ли, неизвестно.
        let state = app.state::<Login>();
        let _unlocking = lock(&state.session);
        assert_eq!(call(&window, "login_view", json!({})).expect("своё окно")["locked"], true);
    }
}
