//! `~/.config/ccfzf-picker/logins.yaml`: куда пикеру разрешено входить.

use std::collections::BTreeMap;

#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Logins {
    /// Сервер Bitwarden с отдельным аккаунтом только для этих сайтов.
    pub(crate) server: String,
    pub(crate) email: String,
    /// Путь к официальному `bw`.
    pub(crate) bw: String,
    #[serde(default)]
    pub(crate) sites: BTreeMap<String, Site>,
}

#[derive(Clone, Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Site {
    pub(crate) title: String,
    /// Id записи в хранилище.
    pub(crate) item: String,
    /// Адреса, на которых разрешён ввод: схема, хост, порт.
    pub(crate) origins: Vec<String>,
}

/// Адрес вкладки или сайта в виде `схема://хост[:порт]`, как его пишет браузер.
pub(crate) fn origin_of(url: &str) -> Option<String> {
    let url = tauri::Url::parse(url).ok()?;
    matches!(url.scheme(), "http" | "https").then(|| url.origin().ascii_serialization())
}

/// TLS везде, кроме своей машины: по пути ходят пароли.
fn protected(url: &tauri::Url) -> bool {
    match url.scheme() {
        "https" => true,
        "http" => matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]")),
        _ => false,
    }
}

/// Сайт в настройке - ровно схема, хост и порт: ни пути, ни шаблона.
fn exact_origin(text: &str) -> Option<String> {
    let rest = text.split_once("://")?.1;
    // Пробелы - по всей строке: разбор URL молча срезает их по краям.
    if text.contains(char::is_whitespace) || rest.chars().any(|c| "/\\?#@*".contains(c)) {
        return None;
    }
    protected(&tauri::Url::parse(text).ok()?).then(|| origin_of(text))?
}

fn is_uuid(text: &str) -> bool {
    text.len() == 36 && text.bytes().enumerate().all(|(i, b)| if matches!(i, 8 | 13 | 18 | 23) { b == b'-' } else { b.is_ascii_hexdigit() })
}

/// Разбор и проверка; адреса приведены к виду `origin_of`.
pub(crate) fn parse(text: &str) -> Result<Logins, String> {
    let mut logins: Logins = serde_yaml::from_str(text).map_err(|e| format!("logins.yaml: {e}"))?;
    if !tauri::Url::parse(&logins.server).is_ok_and(|url| protected(&url)) {
        return Err("logins.yaml: server must be an https address".into());
    }
    for (name, site) in &mut logins.sites {
        if name.is_empty() || name.chars().count() > 100 || name.contains(char::is_whitespace) {
            return Err(format!("logins.yaml: service name {name:?} must be one word, at most 100 characters"));
        }
        if !is_uuid(&site.item) {
            return Err(format!("logins.yaml: {name}: item must be the id of a vault item"));
        }
        if site.origins.is_empty() {
            return Err(format!("logins.yaml: {name}: origins is empty"));
        }
        for origin in &mut site.origins {
            *origin = exact_origin(origin).ok_or_else(|| {
                format!("logins.yaml: {name}: origin {origin:?} must be https://host[:port], without a path or *")
            })?;
        }
    }
    Ok(logins)
}

pub(crate) fn load() -> Result<Logins, String> {
    let path = crate::state_path("logins.yaml")?;
    let text = std::fs::read_to_string(&path).map_err(|e| format!("cannot read {}: {e}", path.display()))?;
    parse(&text)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn yaml(origins: &str) -> String {
        format!(
            "server: https://vault.example.com\nemail: demo@example.com\nbw: /opt/bw\nsites:\n  demo-admin:\n    title: Demo admin\n    item: 00000000-0000-0000-0000-000000000001\n    origins: {origins}\n"
        )
    }

    fn origins(list: &str) -> Result<Vec<String>, String> {
        parse(&yaml(list)).map(|l| l.sites["demo-admin"].origins.clone())
    }

    #[test]
    fn a_site_is_read_and_its_origins_are_normalized() {
        let logins = parse(&yaml(r#"["HTTPS://Admin.Example.com:443", "http://127.0.0.1:8080", "http://localhost"]"#)).unwrap();
        assert_eq!(logins.server, "https://vault.example.com");
        assert_eq!(logins.bw, "/opt/bw");
        let site = &logins.sites["demo-admin"];
        assert_eq!(site.title, "Demo admin");
        assert_eq!(site.origins, ["https://admin.example.com", "http://127.0.0.1:8080", "http://localhost"]);
    }

    #[test]
    fn an_origin_that_is_not_exact_is_refused_with_the_service_name() {
        for bad in [
            "https://admin.example.com/",
            "https://admin.example.com/login",
            "https://*.example.com",
            "https://admin.example.com?x=1",
            "https://admin.example.com#x",
            "https://user@admin.example.com",
            "http://admin.example.com",
            "http://127.0.0.1.example.com",
            "ftp://admin.example.com",
            "admin.example.com",
            " https://admin.example.com",
        ] {
            let error = origins(&format!("[\"{bad}\"]")).expect_err(bad);
            assert!(error.contains("demo-admin"), "{bad}: {error}");
        }
    }

    /// Менеджер окон берёт имя без пробелов и до 100 знаков.
    #[test]
    fn a_service_name_the_manager_would_refuse_is_an_error() {
        for bad in ["demo admin".to_string(), "a".repeat(101), String::new()] {
            let text = yaml("[\"https://admin.example.com\"]").replace("  demo-admin:", &format!("  \"{bad}\":"));
            let error = parse(&text).expect_err(&bad);
            assert!(error.contains("service name"), "{error}");
        }
    }

    #[test]
    fn empty_origins_are_refused() {
        let error = origins("[]").expect_err("пустой список");
        assert!(error.contains("demo-admin"), "{error}");
    }

    /// Имя вместо id `bw get item` понял бы как поиск и мог бы отдать чужую запись.
    #[test]
    fn item_must_be_an_id() {
        for bad in ["demo", "--help", "00000000-0000-0000-0000-00000000000g", ""] {
            let text = yaml("[\"https://admin.example.com\"]").replace("00000000-0000-0000-0000-000000000001", &format!("\"{bad}\""));
            let error = parse(&text).expect_err(bad);
            assert!(error.contains("demo-admin"), "{bad}: {error}");
        }
    }

    #[test]
    fn a_mistyped_key_is_an_error() {
        let text = yaml("[\"https://admin.example.com\"]").replace("title:", "titel:");
        assert!(parse(&text).is_err());
    }

    #[test]
    fn a_vault_server_without_tls_is_refused_unless_local() {
        let with = |server: &str| parse(&yaml("[\"https://admin.example.com\"]").replace("https://vault.example.com", server));
        assert!(with("http://vault.example.com").is_err());
        assert!(with("https://vault.example.com/bw").is_ok(), "у сервера путь бывает");
        assert!(with("http://127.0.0.1:8222").is_ok());
    }

    #[test]
    fn a_tab_address_gives_its_origin() {
        assert_eq!(origin_of("https://Admin.Example.com:443/a?b=1#c").as_deref(), Some("https://admin.example.com"));
        assert_eq!(origin_of("http://127.0.0.1:8080/x").as_deref(), Some("http://127.0.0.1:8080"));
        assert_eq!(origin_of("about:blank"), None);
        assert_eq!(origin_of("data:text/html,x"), None);
        assert_eq!(origin_of("chrome://settings"), None);
    }
}
