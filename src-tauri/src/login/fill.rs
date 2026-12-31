//! Ввод записи в форму входа. Перед каждым вводом адрес вкладки берётся из
//! Chrome и сверяется с разрешёнными; после отказа сайта второй попытки нет -
//! так можно заблокировать аккаунт.

use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};

use super::cdp::{self, CallError, Page, TabId};
use super::config::Site;
use super::{totp, Credential, LoginResult};

const FIND_FIELD: &str = include_str!("find_field.js");

/// Google после пароля держит подтверждение на своём же адресе, без формы.
const CHALLENGE_ORIGIN: &str = "https://accounts.google.com";

pub(crate) struct Timing {
    pub(crate) poll: Duration,
    /// Сколько ждать следующее поле и исход после отправки.
    pub(crate) field: Duration,
    /// Сколько страница без формы должна простоять, чтобы считать вход удачным.
    pub(crate) settle: Duration,
    /// Сколько ждать подтверждения на телефоне.
    pub(crate) challenge: Duration,
}

const TIMING: Timing = Timing {
    poll: Duration::from_millis(300),
    field: Duration::from_secs(15),
    settle: Duration::from_secs(3),
    challenge: Duration::from_secs(120),
};

pub(crate) fn sign_in(site: &Site, cred: &Credential, tab: &TabId) -> LoginResult {
    sign_in_at(cdp::PORT, &TIMING, CHALLENGE_ORIGIN, site, cred, tab)
}

pub(crate) fn sign_in_at(port: u16, timing: &Timing, challenge: &str, site: &Site, cred: &Credential, tab: &TabId) -> LoginResult {
    let Some(mut page) = Page::attach(port, tab) else {
        return LoginResult::Error;
    };
    // Человеку видно, что происходит; отказ не мешает вводу.
    let _ = page.call("Page.bringToFront", json!({}));
    let mut flow = Flow { page, timing, challenge, site, cred, username: false, password: false, code: false, secret_world: None };
    let result = flow.run().unwrap_or_else(|result| result);
    if result != LoginResult::SignedIn && flow.password {
        flow.clear();
    }
    result
}

struct Flow<'a> {
    page: Page,
    timing: &'a Timing,
    challenge: &'a str,
    site: &'a Site,
    cred: &'a Credential,
    /// Что уже введено: каждое - не больше одного раза.
    username: bool,
    password: bool,
    code: bool,
    /// Мир страницы, в котором вводили пароль.
    secret_world: Option<i64>,
}

/// Поле, в которое пора вводить, и мир страницы, где оно найдено.
struct Field {
    kind: &'static str,
    world: i64,
    /// Есть ли на странице поле пароля.
    form: bool,
}

impl Flow<'_> {
    fn allowed(&self, origin: &Option<String>) -> bool {
        origin.as_ref().is_some_and(|origin| self.site.origins.contains(origin))
    }

    /// `ccfzfFindField` в свежем мире: после перехода прежнего уже нет.
    fn find(&mut self, want: &[&str]) -> Result<(i64, Value), CallError> {
        let world = self.page.world()?;
        let want = serde_json::to_string(want).map_err(|_| CallError::Refused)?;
        let found = self.page.evaluate(world, &format!("{FIND_FIELD}\nccfzfFindField({want})"))?;
        Ok((world, found))
    }

    /// Следующее поле или исход: `Err` - итог всего входа.
    fn next(&mut self) -> Result<Field, LoginResult> {
        let sent = self.password || self.code;
        let want: &[&str] = match (self.username, self.password, self.code) {
            (_, _, true) => &["code"],
            (_, true, false) => &["code"],
            (false, false, false) => &["username", "password"],
            (true, false, false) => &["password"],
        };
        let started = Instant::now();
        // Срок обычного поля идёт от последнего взгляда на подтверждение: после
        // него странице нужно своё время.
        let mut since = started;
        // С какого момента на странице нет формы.
        let mut gone_since: Option<Instant> = None;
        // Что на странице было в последний раз: есть ли ещё форма.
        let mut form = true;
        let mut origin = None;
        loop {
            match self.page.origin().and_then(|at| Ok((at, self.find(want)?))) {
                Ok((at, (world, found))) => {
                    origin = at;
                    let kind = want.iter().copied().find(|kind| found["field"] == *kind);
                    let password_form = found["form"] == true;
                    // Код уже введён: то же поле снова - это отказ, а не новый ввод.
                    let again = self.code && kind.is_some();
                    if let Some(kind) = kind.filter(|_| !again) {
                        if !self.allowed(&origin) {
                            return Err(LoginResult::WrongOrigin);
                        }
                        return Ok(Field { kind, world, form: password_form });
                    }
                    form = password_form || again;
                    let waiting_for_phone = origin.as_deref() == Some(self.challenge);
                    if sent && !form && !waiting_for_phone {
                        let since = *gone_since.get_or_insert_with(Instant::now);
                        if since.elapsed() >= self.timing.settle {
                            return Err(LoginResult::SignedIn);
                        }
                    } else {
                        gone_since = None;
                    }
                }
                Err(CallError::Refused) => gone_since = None,
                Err(CallError::Gone) => return Err(LoginResult::Error),
            }
            let challenged = sent && !form && origin.as_deref() == Some(self.challenge);
            let limit = if challenged { self.timing.challenge } else { self.timing.field };
            if challenged {
                since = Instant::now();
            }
            let waited = if challenged { started.elapsed() } else { since.elapsed() };
            // Идущий отсчёт «форма пропала» доводится до конца.
            let settling = gone_since.is_some_and(|gone| gone.elapsed() < self.timing.settle);
            if waited >= limit && !(settling && waited < limit + self.timing.settle) {
                return Err(if challenged {
                    LoginResult::PhonePending
                } else if !self.allowed(&origin) {
                    LoginResult::WrongOrigin
                } else if sent {
                    LoginResult::Rejected
                } else {
                    LoginResult::FormNotFound
                });
            }
            std::thread::sleep(self.timing.poll);
        }
    }

    /// Пароля в записи нет: логин отправлен, вход подтверждает человек на
    /// телефоне. Больше ничего не вводится. `login` - метка поля логина.
    fn wait_for_person(&mut self, login: &Value) -> LoginResult {
        let started = Instant::now();
        let mut gone_since: Option<Instant> = None;
        loop {
            match self.after_login(login) {
                Ok(None) => return LoginResult::WrongOrigin,
                Ok(Some(seen)) => match seen.as_str() {
                    Some("person") => return LoginResult::PhonePending,
                    Some("login") => gone_since = None,
                    _ => {
                        if gone_since.get_or_insert_with(Instant::now).elapsed() >= self.timing.settle {
                            return LoginResult::SignedIn;
                        }
                    }
                },
                Err(CallError::Refused) => gone_since = None,
                Err(CallError::Gone) => return LoginResult::Error,
            }
            // Идущий отсчёт «поле пропало» доводится до конца.
            if gone_since.is_none() && started.elapsed() >= self.timing.challenge {
                return LoginResult::PhonePending;
            }
            std::thread::sleep(self.timing.poll);
        }
    }

    /// `ccfzfAfterLogin`; `None` - вкладка на чужом адресе.
    fn after_login(&mut self, login: &Value) -> Result<Option<Value>, CallError> {
        let origin = self.page.origin()?;
        if !self.allowed(&origin) {
            return Ok(None);
        }
        let world = self.page.world()?;
        self.page.evaluate(world, FIND_FIELD)?;
        self.page.invoke(world, "ccfzfAfterLogin", std::slice::from_ref(login)).map(Some)
    }

    /// Ввести в найденное поле; `false` - страница изменилась, искать заново.
    fn type_into(&mut self, field: &Field, text: &str) -> Result<bool, LoginResult> {
        let origin = self.page.origin().map_err(|_| LoginResult::Error)?;
        if !self.allowed(&origin) {
            return Err(LoginResult::WrongOrigin);
        }
        if field.kind == "password" {
            self.secret_world = Some(field.world);
        }
        // Проверки и ввод - одним вызовом в странице; адрес из Chrome сверен выше.
        let args = [json!(field.kind), json!(text), json!(self.site.origins)];
        match self.page.invoke(field.world, "ccfzfFill", &args) {
            Ok(said) => match said.as_str() {
                Some("filled") => Ok(true),
                Some("origin" | "action") => Err(LoginResult::WrongOrigin),
                _ => Ok(false),
            },
            Err(CallError::Refused) => Ok(false),
            Err(CallError::Gone) => Err(LoginResult::Error),
        }
    }

    /// Код из ключа записи; на самой границе периода - уже следующий.
    fn totp(&self) -> Option<String> {
        let key = self.cred.totp.as_ref()?.expose();
        let now = || SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let at = now();
        if totp::code(key, at)? != totp::code(key, at + 3)? {
            std::thread::sleep(Duration::from_secs(3));
        }
        totp::code(key, now())
    }

    /// Вкладка доступна агенту: после неудачи пароль в поле не остаётся. Чужую
    /// страницу не трогаем - туда ничего не вводили.
    fn clear(&mut self) {
        if !self.page.origin().is_ok_and(|origin| self.allowed(&origin)) {
            return;
        }
        let Some(world) = self.secret_world else { return };
        // Набранное помнит мир, где вводили; документ сменился - мира нет, и пароля в нём тоже.
        let _ = self.page.invoke(world, "ccfzfClear", &[]);
    }

    /// Всегда `Err`: итогом кончается любой путь.
    fn run(&mut self) -> Result<LoginResult, LoginResult> {
        let cred = self.cred;
        // С запасом на страницы, переехавшие между поиском и вводом.
        for _ in 0..8 {
            let field = self.next()?;
            let code;
            let text = match field.kind {
                "username" => cred.username.expose(),
                // Пароля в записи нет - его вводит человек.
                "password" => cred.password.as_ref().ok_or(LoginResult::PhonePending)?.expose(),
                _ => {
                    // Ключа нет - код вводит человек.
                    code = self.totp().ok_or(LoginResult::PhonePending)?;
                    &code
                }
            };
            if !self.type_into(&field, text)? {
                std::thread::sleep(self.timing.poll);
                continue;
            }
            let same_page = match field.kind {
                "username" => {
                    self.username = true;
                    let (_, found) = self.find(&["password"]).map_err(|_| LoginResult::Error)?;
                    let password = found["field"] == "password";
                    // Поле пароля есть, а годного нет - это не форма входа.
                    if !password && field.form {
                        return Err(LoginResult::FormNotFound);
                    }
                    // Без пароля в записи неполную форму не отправляем: сайт счёл
                    // бы это неудачной попыткой.
                    if cred.password.is_none() && self.page.invoke(field.world, "ccfzfAsked", &[]).map_err(|_| LoginResult::Error)? == Value::Bool(true) {
                        return Err(LoginResult::PhonePending);
                    }
                    password
                }
                "password" => {
                    self.password = true;
                    // Код рядом с паролем: отправлять форму - с обоими.
                    cred.totp.is_some() && self.find(&["code"]).is_ok_and(|(_, found)| found["field"] == "code")
                }
                _ => {
                    self.code = true;
                    false
                }
            };
            if !same_page {
                // Фокус могли увести: Enter - только в заполненное поле того же
                // документа. Не вышло - посмотреть, что стало со страницей.
                if !matches!(self.page.invoke(field.world, "ccfzfRefocus", &[]), Ok(Value::Bool(true))) {
                    std::thread::sleep(self.timing.poll);
                    continue;
                }
                // До Enter: после него прежней страницы может уже не быть.
                let alone = match cred.password {
                    Some(_) => None,
                    None => Some(self.page.invoke(field.world, "ccfzfMark", &[]).map_err(|_| LoginResult::Error)?),
                };
                self.page.press_enter().map_err(|_| LoginResult::Error)?;
                // Прежняя страница ещё на месте: дать ей начать переход.
                std::thread::sleep(self.timing.poll);
                if let Some(login) = alone {
                    return Err(self.wait_for_person(&login));
                }
            }
        }
        Err(LoginResult::Error)
    }
}

#[cfg(test)]
mod tests {
    use super::super::cdp::find_tab_at;
    use super::super::test_browser::{Browser, Site as Web, PASSWORD, TOTP_KEY};
    use super::super::Secret;
    use super::*;

    const EMAIL: &str = "demo%40example.com";

    fn timing() -> Timing {
        Timing {
            poll: Duration::from_millis(50),
            field: Duration::from_secs(4),
            settle: Duration::from_millis(700),
            challenge: Duration::from_secs(6),
        }
    }

    fn cred(password: &str, totp: Option<&str>) -> Credential {
        Credential {
            username: Secret::new("demo@example.com".into()),
            password: Some(Secret::new(password.into())),
            totp: totp.map(|t| Secret::new(t.into())),
        }
    }

    fn allow(web: &Web) -> Site {
        Site { title: "Demo admin".into(), item: String::new(), origins: vec![web.origin.clone()] }
    }

    fn login_only() -> Credential {
        Credential { password: None, ..cred("", None) }
    }

    /// Запись без пароля: страница с одним полем логина, вход подтверждает телефон.
    #[test]
    fn an_entry_without_a_password_sends_the_login_once_and_waits_for_the_phone() {
        let web = Web::start();
        assert_eq!(run(&web, "/bank-ok", login_only(), false), LoginResult::SignedIn);
        assert_eq!(web.posts(), [format!("/bank-ok j_username={EMAIL}&j_password=")]);
        assert!(web.requests().contains(&"GET /bank-home".to_string()));
    }

    #[test]
    fn a_login_nobody_confirms_is_phone_pending() {
        let web = Web::start();
        assert_eq!(run(&web, "/bank", login_only(), false), LoginResult::PhonePending);
        assert_eq!(web.posts().len(), 1, "{:?}", web.posts());
    }

    /// Пароля или кода ждать незачем: дальше человек, ответ сразу.
    #[test]
    fn a_password_asked_after_the_login_is_left_to_the_person() {
        for path in ["/two", "/bank-otp"] {
            let web = Web::start();
            let browser = Browser::start();
            browser.open(&web.url(path));
            let site = allow(&web);
            let tab = find_tab_at(browser.port, &site.origins).expect("вкладка");
            let started = Instant::now();
            let timing = Timing { challenge: Duration::from_secs(60), ..timing() };
            assert_eq!(sign_in_at(browser.port, &timing, "", &site, &login_only(), &tab.id), LoginResult::PhonePending, "{path}");
            assert!(started.elapsed() < Duration::from_secs(30), "{path}");
            assert_eq!(web.posts().len(), 1, "{path}: {:?}", web.posts());
        }
    }

    /// Пароль на странице уже есть: пустую форму сайт счёл бы неудачной попыткой.
    #[test]
    fn a_form_that_already_asks_the_password_is_not_sent_without_one() {
        let web = Web::start();
        assert_eq!(run(&web, "/one", login_only(), false), LoginResult::PhonePending);
        assert!(web.posts().is_empty(), "{:?}", web.posts());
    }

    #[test]
    fn a_login_field_rebuilt_under_another_id_is_not_a_sign_in() {
        let web = Web::start();
        assert_eq!(run(&web, "/bank-rebuilt", login_only(), false), LoginResult::PhonePending);
        assert_eq!(web.posts().len(), 1, "{:?}", web.posts());
    }

    #[test]
    fn a_form_that_already_asks_a_code_is_not_sent_either() {
        for path in ["/bank-code", "/bank-code-locked"] {
            let web = Web::start();
            assert_eq!(run(&web, path, login_only(), false), LoginResult::PhonePending, "{path}");
            assert!(web.posts().is_empty(), "{path}: {:?}", web.posts());
        }
    }

    #[test]
    fn another_field_of_the_account_page_is_not_the_login_field() {
        let web = Web::start();
        assert_eq!(run(&web, "/bank-nameless", login_only(), false), LoginResult::SignedIn);
    }

    #[test]
    fn a_confirmation_that_leads_to_another_address_is_a_wrong_origin() {
        let away = Web::start();
        let web = Web::with_other(&away.origin);
        assert_eq!(run(&web, "/bank-away", login_only(), false), LoginResult::WrongOrigin);
        assert_eq!(web.posts().len(), 1, "{:?}", web.posts());
    }

    /// Открыть `path` и войти; `challenge` - сайт с подтверждением на телефоне.
    fn run(web: &Web, path: &str, cred: Credential, challenge: bool) -> LoginResult {
        let browser = Browser::start();
        browser.open(&web.url(path));
        let site = allow(web);
        let tab = find_tab_at(browser.port, &site.origins).expect("вкладка");
        assert_eq!(tab.origin, web.origin);
        let challenge = if challenge { web.origin.as_str() } else { "https://accounts.google.com" };
        sign_in_at(browser.port, &timing(), challenge, &site, &cred, &tab.id)
    }

    #[test]
    fn a_one_step_form_is_filled_past_the_traps_and_sent_once() {
        let web = Web::start();
        assert_eq!(run(&web, "/one", cred(PASSWORD, None), false), LoginResult::SignedIn);
        assert_eq!(web.posts(), [format!("/session trap1=&trap2=&trap3=&email={EMAIL}&password={PASSWORD}")]);
    }

    #[test]
    fn a_two_step_form_gets_the_login_first_and_the_password_after() {
        let web = Web::start();
        assert_eq!(run(&web, "/two", cred(PASSWORD, None), false), LoginResult::SignedIn);
        assert_eq!(web.posts(), [format!("/two/email email={EMAIL}"), format!("/session trap1=&trap2=&trap3=&password={PASSWORD}")]);
    }

    #[test]
    fn the_second_factor_gets_the_code_from_the_vault_key() {
        let web = Web::start();
        assert_eq!(run(&web, "/code", cred(PASSWORD, Some(TOTP_KEY)), false), LoginResult::SignedIn);
        let posts = web.posts();
        assert_eq!(posts.len(), 2, "{posts:?}");
        assert!(posts[1].starts_with("/otp code="), "{posts:?}");
    }

    #[test]
    fn without_a_key_the_code_is_left_to_the_person() {
        let web = Web::start();
        assert_eq!(run(&web, "/code", cred(PASSWORD, None), false), LoginResult::PhonePending);
        assert_eq!(web.posts().len(), 1);
    }

    #[test]
    fn a_refused_password_is_not_tried_again() {
        let web = Web::start();
        assert_eq!(run(&web, "/one", cred("old-password", None), false), LoginResult::Rejected);
        assert_eq!(web.posts().len(), 1, "{:?}", web.posts());
    }

    #[test]
    fn a_refusal_without_a_new_page_is_still_a_refusal() {
        let web = Web::start();
        assert_eq!(run(&web, "/spa", cred(PASSWORD, None), false), LoginResult::Rejected);
        assert_eq!(web.posts().len(), 1, "{:?}", web.posts());
    }

    #[test]
    fn an_address_changed_between_steps_gets_no_password() {
        let away = Web::start();
        let web = Web::with_other(&away.origin);
        assert_eq!(run(&web, "/away", cred(PASSWORD, None), false), LoginResult::WrongOrigin);
        assert!(away.requests().iter().any(|r| r.starts_with("GET /two/password")), "{:?}", away.requests());
        assert!(away.posts().is_empty() && !away.requests().join(" ").contains(PASSWORD));
    }

    #[test]
    fn a_tab_that_left_while_the_person_was_deciding_gets_nothing() {
        let away = Web::start();
        let web = Web::start();
        let browser = Browser::start();
        let id = browser.open(&web.url("/one"));
        let site = allow(&web);
        let tab = find_tab_at(browser.port, &site.origins).expect("вкладка");
        super::super::cdp::navigate(browser.port, &tab.id, &away.url("/one"));
        let deadline = std::time::Instant::now() + Duration::from_secs(10);
        while away.requests().is_empty() {
            assert!(std::time::Instant::now() < deadline, "вкладка {id} не ушла");
            std::thread::sleep(Duration::from_millis(50));
        }
        std::thread::sleep(Duration::from_millis(300));
        let got = sign_in_at(browser.port, &timing(), "", &site, &cred(PASSWORD, None), &tab.id);
        assert_eq!(got, LoginResult::WrongOrigin);
        assert!(web.posts().is_empty() && away.posts().is_empty());
    }

    #[test]
    fn exactly_one_tab_is_required() {
        let web = Web::start();
        let browser = Browser::start();
        let origins = vec![web.origin.clone()];
        assert_eq!(find_tab_at(browser.port, &origins).err(), Some(LoginResult::NoTab));
        browser.open(&web.url("/one"));
        assert!(find_tab_at(browser.port, &origins).is_ok());
        browser.open(&web.url("/two"));
        assert_eq!(find_tab_at(browser.port, &origins).err(), Some(LoginResult::SeveralTabs));
    }

    #[test]
    fn a_browser_that_is_not_there_is_an_error() {
        assert_eq!(find_tab_at(1, &["https://admin.example.com".into()]).err(), Some(LoginResult::Error));
    }

    #[test]
    fn a_page_without_a_sign_in_form_gets_nothing() {
        let web = Web::start();
        assert_eq!(run(&web, "/home", cred(PASSWORD, None), false), LoginResult::FormNotFound);
        assert_eq!(web.requests().len(), 1, "{:?}", web.requests());
    }

    #[test]
    fn a_registration_form_is_not_submitted() {
        let web = Web::start();
        assert_eq!(run(&web, "/register", cred(PASSWORD, None), false), LoginResult::FormNotFound);
        assert!(web.posts().is_empty(), "{:?}", web.posts());
    }

    #[test]
    fn a_confirmation_that_never_comes_is_phone_pending() {
        let web = Web::start();
        assert_eq!(run(&web, "/phone", cred(PASSWORD, None), true), LoginResult::PhonePending);
        assert_eq!(web.posts().len(), 1);
    }

    #[test]
    fn a_confirmation_that_comes_is_a_sign_in() {
        let app = Web::start();
        let web = Web::with_other(&app.origin);
        assert_eq!(run(&web, "/approved", cred(PASSWORD, None), true), LoginResult::SignedIn);
        assert!(app.requests().contains(&"GET /home".to_string()));
    }

    #[test]
    fn a_confirmation_later_than_the_field_wait_is_still_a_sign_in() {
        let app = Web::start();
        let web = Web::with_other(&app.origin);
        assert_eq!(run(&web, "/late", cred(PASSWORD, None), true), LoginResult::SignedIn);
    }

    #[test]
    fn a_page_that_steals_the_focus_gets_the_password_into_its_field_only() {
        let web = Web::start();
        assert_eq!(run(&web, "/thief", cred(PASSWORD, None), false), LoginResult::SignedIn);
        assert_eq!(web.posts(), [format!("/session trap1=&trap2=&trap3=&email={EMAIL}&password={PASSWORD}&note=")]);
    }

    #[test]
    fn a_form_that_would_put_the_password_into_the_address_is_not_sent() {
        let web = Web::start();
        assert_eq!(run(&web, "/get", cred(PASSWORD, None), false), LoginResult::Rejected);
        assert!(!web.requests().join(" ").contains(PASSWORD), "{:?}", web.requests());
    }

    #[test]
    fn a_form_of_another_site_gets_no_password() {
        let away = Web::start();
        let web = Web::with_other(&away.origin);
        assert_eq!(run(&web, "/foreign", cred(PASSWORD, None), false), LoginResult::WrongOrigin);
        assert!(web.posts().is_empty() && away.requests().is_empty(), "{:?} {:?}", web.posts(), away.requests());
    }

    #[test]
    fn enter_goes_into_the_filled_form_wherever_the_focus_went() {
        let web = Web::start();
        assert_eq!(run(&web, "/elsewhere", cred(PASSWORD, None), false), LoginResult::SignedIn);
        assert_eq!(web.posts(), [format!("/session trap1=&trap2=&trap3=&email={EMAIL}&password={PASSWORD}")]);
    }

    /// Вкладка доступна агенту: после отказа пароль в поле не остаётся.
    #[test]
    fn a_refused_password_does_not_stay_in_the_page() {
        let web = Web::start();
        let browser = Browser::start();
        browser.open(&web.url("/spa"));
        let site = allow(&web);
        let tab = find_tab_at(browser.port, &site.origins).expect("вкладка");
        let got = sign_in_at(browser.port, &timing(), "", &site, &cred(PASSWORD, None), &tab.id);
        assert_eq!(got, LoginResult::Rejected);
        let mut page = Page::attach(browser.port, &tab.id).expect("вкладка");
        let world = page.world().expect("мир");
        let left = page.evaluate(world, "document.querySelector('[name=password]').value").expect("поле");
        assert_eq!(left, "");
    }

    /// Переадресация увела бы запрос с `127.0.0.1:9222`.
    #[test]
    fn a_redirect_from_the_debug_port_is_not_followed() {
        use std::io::{Read, Write};
        let answer = |reply: String| {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let port = listener.local_addr().unwrap().port();
            std::thread::spawn(move || {
                for mut stream in listener.incoming().flatten() {
                    let _ = stream.read(&mut [0; 1024]);
                    let _ = stream.write_all(reply.as_bytes());
                }
            });
            port
        };
        let list = r#"[{"type":"page","id":"a1","url":"https://admin.example.com/x"}]"#;
        let other = answer(format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{list}", list.len()));
        let port = answer(format!("HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:{other}/json/list\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"));
        let origins = ["https://admin.example.com".to_string()];
        assert_eq!(find_tab_at(port, &origins).err(), Some(LoginResult::Error));
    }
}
