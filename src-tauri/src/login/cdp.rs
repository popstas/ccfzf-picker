//! Chrome по протоколу отладки, только на своей машине.
//!
//! Ошибки здесь без подробностей намеренно: в просьбе на ввод едут
//! логин и пароль, и текст ошибки им не место.

use std::net::{SocketAddr, TcpStream};
use std::time::Duration;

use serde_json::{json, Value};
use tungstenite::{Message, WebSocket};

use super::config::origin_of;
use super::LoginResult;

/// Порт отладки Chrome на машине пикера.
pub(crate) const PORT: u16 = 9222;
const WAIT: Duration = Duration::from_secs(10);

#[derive(Clone, Debug)]
pub(crate) struct TabId(String);

#[cfg(test)]
impl TabId {
    pub(crate) fn test(id: &str) -> Self {
        Self(id.into())
    }
}

#[derive(Debug)]
pub(crate) struct Tab {
    pub(crate) id: TabId,
    pub(crate) origin: String,
}

/// Единственная вкладка на одном из разрешённых адресов.
pub(crate) fn find_tab(origins: &[String]) -> Result<Tab, LoginResult> {
    find_tab_at(PORT, origins)
}

pub(crate) fn find_tab_at(port: u16, origins: &[String]) -> Result<Tab, LoginResult> {
    // Без редиректов: ответ 3xx не должен увести запрос с 127.0.0.1.
    let list = ureq::AgentBuilder::new()
        .redirects(0)
        .build()
        .get(&format!("http://127.0.0.1:{port}/json/list"))
        .timeout(WAIT)
        .call()
        .ok()
        .filter(|reply| reply.status() == 200)
        .and_then(|reply| reply.into_string().ok())
        .and_then(|text| serde_json::from_str::<Vec<Value>>(&text).ok())
        .ok_or(LoginResult::Error)?;
    let mut found = list.iter().filter_map(|tab| {
        let origin = origin_of(tab["url"].as_str()?)?;
        let id = tab["id"].as_str().filter(|id| id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'))?;
        (tab["type"] == "page" && origins.contains(&origin)).then(|| Tab { id: TabId(id.into()), origin })
    });
    match (found.next(), found.next()) {
        (Some(tab), None) => Ok(tab),
        (None, _) => Err(LoginResult::NoTab),
        _ => Err(LoginResult::SeveralTabs),
    }
}

#[derive(Debug, PartialEq)]
pub(crate) enum CallError {
    /// Chrome отказал: например, страница как раз переезжает.
    Refused,
    /// Связи больше нет: вкладку закрыли или Chrome молчит.
    Gone,
}

pub(crate) struct Page {
    socket: WebSocket<TcpStream>,
    next: u64,
}

impl Page {
    pub(crate) fn attach(port: u16, tab: &TabId) -> Option<Self> {
        let address = SocketAddr::from(([127, 0, 0, 1], port));
        let stream = TcpStream::connect_timeout(&address, WAIT).ok()?;
        stream.set_read_timeout(Some(WAIT)).ok()?;
        stream.set_write_timeout(Some(WAIT)).ok()?;
        let (socket, _) = tungstenite::client(format!("ws://{address}/devtools/page/{}", tab.0), stream).ok()?;
        Some(Self { socket, next: 0 })
    }

    pub(crate) fn call(&mut self, method: &str, params: Value) -> Result<Value, CallError> {
        self.next += 1;
        let request = json!({ "id": self.next, "method": method, "params": params }).to_string();
        self.socket.send(Message::Text(request.into())).map_err(|_| CallError::Gone)?;
        loop {
            let Message::Text(text) = self.socket.read().map_err(|_| CallError::Gone)? else {
                continue;
            };
            let reply: Value = serde_json::from_str(&text).map_err(|_| CallError::Gone)?;
            // Без своего id - событие или чужой ответ.
            if reply["id"] != self.next {
                continue;
            }
            return match reply.get("error") {
                Some(_) => Err(CallError::Refused),
                None => Ok(reply["result"].clone()),
            };
        }
    }

    fn frame(&mut self) -> Result<Value, CallError> {
        Ok(self.call("Page.getFrameTree", json!({}))?["frameTree"]["frame"].take())
    }

    /// Адрес вкладки, как его знает Chrome, а не страница.
    pub(crate) fn origin(&mut self) -> Result<Option<String>, CallError> {
        Ok(self.frame()?["url"].as_str().and_then(origin_of))
    }

    /// Изолированный мир страницы: её скрипты в него не заглядывают.
    pub(crate) fn world(&mut self) -> Result<i64, CallError> {
        let frame = self.frame()?["id"].take();
        let made = self.call("Page.createIsolatedWorld", json!({ "frameId": frame, "worldName": "ccfzf-login" }))?;
        made["executionContextId"].as_i64().ok_or(CallError::Refused)
    }

    pub(crate) fn evaluate(&mut self, world: i64, expression: &str) -> Result<Value, CallError> {
        let mut reply = self.call(
            "Runtime.evaluate",
            json!({ "expression": expression, "contextId": world, "returnByValue": true }),
        )?;
        if reply.get("exceptionDetails").is_some() {
            return Err(CallError::Refused);
        }
        Ok(reply["result"]["value"].take())
    }

    /// Функция мира с аргументами: секрет едет значением, а не куском скрипта.
    pub(crate) fn invoke(&mut self, world: i64, name: &str, args: &[Value]) -> Result<Value, CallError> {
        let values: Vec<Value> = args.iter().map(|value| json!({ "value": value })).collect();
        let declaration = format!("function (...args) {{ return {name}(...args); }}");
        let mut reply = self.call(
            "Runtime.callFunctionOn",
            json!({ "functionDeclaration": declaration, "executionContextId": world, "arguments": values, "returnByValue": true }),
        )?;
        if reply.get("exceptionDetails").is_some() {
            return Err(CallError::Refused);
        }
        Ok(reply["result"]["value"].take())
    }

    pub(crate) fn press_enter(&mut self) -> Result<(), CallError> {
        let key = |kind: &str| json!({ "type": kind, "key": "Enter", "code": "Enter", "windowsVirtualKeyCode": 13 });
        let mut down = key("keyDown");
        // Без `text` форма по Enter не отправляется.
        down["text"] = "\r".into();
        self.call("Input.dispatchKeyEvent", down)?;
        self.call("Input.dispatchKeyEvent", key("keyUp")).map(drop)
    }
}

#[cfg(test)]
pub(crate) fn navigate(port: u16, tab: &TabId, url: &str) {
    let mut page = Page::attach(port, tab).expect("вкладка");
    page.call("Page.navigate", json!({ "url": url })).expect("переход");
}
