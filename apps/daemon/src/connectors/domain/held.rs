use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Clone, Serialize, Deserialize)]
pub struct Connector {
    pub(in crate::connectors) name: String,
    pub(in crate::connectors) url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(in crate::connectors) auth: Option<AuthServer>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(in crate::connectors) client: Option<Registration>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(in crate::connectors) tokens: Option<Tokens>,
    #[serde(default)]
    pub(in crate::connectors) open: bool,
    #[serde(default)]
    pub(in crate::connectors) tools: u64,
}

impl Connector {
    pub(in crate::connectors) fn usable(&self) -> bool {
        self.tokens.is_some() || self.open
    }
}

#[derive(Clone, Serialize, Deserialize)]
pub struct AuthServer {
    pub(in crate::connectors) issuer: String,
    pub(in crate::connectors) authorization_endpoint: String,
    pub(in crate::connectors) token_endpoint: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(in crate::connectors) registration_endpoint: Option<String>,
    #[serde(default)]
    pub(in crate::connectors) scope: String,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Registration {
    pub(in crate::connectors) client_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(in crate::connectors) client_secret: Option<String>,
    #[serde(default)]
    pub(in crate::connectors) auth_method: String,
    pub(in crate::connectors) issuer: String,
    pub(in crate::connectors) redirect_uri: String,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Tokens {
    pub(in crate::connectors) access: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(in crate::connectors) refresh: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(in crate::connectors) expires_at: Option<u64>,
}

#[derive(Debug)]
pub struct NeedsAuth;

impl std::fmt::Display for NeedsAuth {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("it needs a sign-in")
    }
}

impl std::error::Error for NeedsAuth {}

#[derive(Debug)]
pub struct Refused(pub(in crate::connectors) String);

impl std::fmt::Display for Refused {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Refused {}

pub fn challenge_param(header: &str, name: &str) -> Option<String> {
    let mut rest = header;
    while let Some(i) = rest.find(name) {
        let before_ok = rest[..i].chars().next_back().is_none_or(|c| c == ' ' || c == ',');
        let after = rest[i + name.len()..].trim_start();
        if before_ok && after.starts_with('=') {
            let value = after[1..].trim_start();
            return Some(match value.strip_prefix('"') {
                Some(quoted) => quoted.split('"').next().unwrap_or("").to_string(),
                None => value.split([',', ' ']).next().unwrap_or("").to_string(),
            });
        }
        rest = &rest[i + name.len()..];
    }
    None
}

pub fn well_known(of: &Url, name: &str, appended: bool) -> Vec<Url> {
    let path = of.path().trim_end_matches('/').to_string();
    let mut root = of.clone();
    root.set_query(None);
    root.set_fragment(None);
    let at = |p: String| {
        let mut u = root.clone();
        u.set_path(&p);
        u
    };
    let mut out = Vec::new();
    if !path.is_empty() {
        out.push(at(format!("/.well-known/{name}{path}")));
        if appended {
            out.push(at(format!("{path}/.well-known/{name}")));
        }
    }
    out.push(at(format!("/.well-known/{name}")));
    out
}

pub fn scopes(v: &Value) -> String {
    let ok = |s: &&str| !s.is_empty() && s.len() <= 200 && s.chars().all(|c| c.is_ascii_graphic() && c != '"' && c != '\\');
    match v {
        Value::Array(l) => l.iter().filter_map(Value::as_str).filter(ok).take(50).collect::<Vec<_>>().join(" "),
        Value::String(s) => s.split_whitespace().filter(ok).take(50).collect::<Vec<_>>().join(" "),
        _ => String::new(),
    }
}

pub fn sse_messages(buf: &mut Vec<u8>) -> Vec<Value> {
    let mut out = Vec::new();
    loop {
        let end = [&b"\r\n\r\n"[..], b"\n\n", b"\r\r"].iter().filter_map(|sep| buf.windows(sep.len()).position(|w| w == *sep).map(|i| (i, sep.len()))).min();
        let Some((at, sep)) = end else { break };
        let block: Vec<u8> = buf.drain(..at + sep).collect();
        let text = String::from_utf8_lossy(&block[..at]);
        let data: Vec<&str> = text.lines().filter_map(|l| l.strip_prefix("data:")).map(|d| d.strip_prefix(' ').unwrap_or(d)).collect();
        if let Ok(v) = serde_json::from_str::<Value>(&data.join("\n")) {
            match v {
                Value::Array(l) => out.extend(l),
                v => out.push(v),
            }
        }
    }
    out
}

pub fn is_request(msg: &Value) -> bool {
    msg["method"].is_string() && msg.get("id").is_some_and(|id| !id.is_null())
}

pub fn refusal(msg: &Value, why: &str) -> Vec<Value> {
    if !is_request(msg) {
        return Vec::new();
    }
    let mut answer = json!({ "jsonrpc": "2.0", "id": msg["id"] });
    if msg["method"] == "tools/call" {
        answer["result"] = json!({ "content": [{ "type": "text", "text": why }], "isError": true });
    } else {
        answer["error"] = json!({ "code": -32603, "message": why });
    }
    vec![answer]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn well_known_places_are_path_aware_first() {
        let list = |u: &str, name: &str, appended: bool| well_known(&Url::parse(u).unwrap(), name, appended).iter().map(Url::to_string).collect::<Vec<_>>();
        assert_eq!(
            list("https://mcp.example.com/v1/mcp?x=1", "oauth-protected-resource", false),
            ["https://mcp.example.com/.well-known/oauth-protected-resource/v1/mcp", "https://mcp.example.com/.well-known/oauth-protected-resource"]
        );
        assert_eq!(list("https://auth.example.com", "oauth-authorization-server", false), ["https://auth.example.com/.well-known/oauth-authorization-server"]);
        assert_eq!(
            list("https://auth.example.com/tenant/", "openid-configuration", true),
            [
                "https://auth.example.com/.well-known/openid-configuration/tenant",
                "https://auth.example.com/tenant/.well-known/openid-configuration",
                "https://auth.example.com/.well-known/openid-configuration"
            ]
        );
    }

    #[test]
    fn a_challenge_names_its_metadata() {
        let h = r#"Bearer realm="mcp", error="invalid_token", resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource", scope="read write""#;
        assert_eq!(challenge_param(h, "resource_metadata").as_deref(), Some("https://mcp.example.com/.well-known/oauth-protected-resource"));
        assert_eq!(challenge_param(h, "scope").as_deref(), Some("read write"));
        assert_eq!(challenge_param("Bearer resource_metadata=https://a.example/x, realm=y", "resource_metadata").as_deref(), Some("https://a.example/x"));
        assert_eq!(challenge_param("Bearer realm=\"x\"", "resource_metadata"), None);
        assert_eq!(challenge_param("Bearer xscope=\"a\"", "scope"), None);
    }

    #[test]
    fn an_event_stream_gives_its_messages_as_they_complete() {
        let mut buf = b"event: message\ndata: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/progress\"}\n\nid: 7\r\ndata: {\"id\":1,\r\ndata: \"result\":{}}\r\n\r\n: ping\n\ndata: {\"id\":2".to_vec();
        let got = sse_messages(&mut buf);
        assert_eq!(got, [json!({ "jsonrpc": "2.0", "method": "notifications/progress" }), json!({ "id": 1, "result": {} })]);
        assert_eq!(buf, b"data: {\"id\":2");
        buf.extend_from_slice(b",\"result\":1}\n\n");
        assert_eq!(sse_messages(&mut buf), [json!({ "id": 2, "result": 1 })]);
        assert!(buf.is_empty());
    }

    #[test]
    fn scopes_are_plain_tokens() {
        assert_eq!(scopes(&json!(["read", "write", "bad scope", ""])), "read write");
        assert_eq!(scopes(&json!("a b")), "a b");
        assert_eq!(scopes(&Value::Null), "");
    }
}
