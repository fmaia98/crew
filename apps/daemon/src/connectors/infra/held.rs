use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use anyhow::{anyhow, bail, Context, Result};
use axum::http::StatusCode;
use axum::response::{Html, IntoResponse, Response};
use base64::Engine as _;
use reqwest::Url;
use serde_json::{json, Value};

use crate::connectors::domain::held::{challenge_param, is_request, scopes, sse_messages, well_known, AuthServer, Connector, Refused, Registration, Tokens};
use crate::connectors::domain::mcp::clip;
use crate::platform::clock::now_ms;

const FILE: &str = "held-connectors.json";

const SIGN_IN: Duration = Duration::from_secs(15 * 60);

const OAUTH_WAIT: Duration = Duration::from_secs(20);

const MAX_ANSWER: usize = 32 * 1024 * 1024;

const PROTOCOL: &str = "2025-06-18";

pub struct Pending {
    pub(in crate::connectors) name: String,
    pub(in crate::connectors) verifier: String,
    pub(in crate::connectors) redirect: String,
    pub(in crate::connectors) at: u64,
}

pub struct Bridge {
    pub(in crate::connectors) sid: String,
    pub(in crate::connectors) connector: String,
    pub(in crate::connectors) upstream: Mutex<Upstream>,
}

#[derive(Clone, Default)]
pub struct Upstream {
    pub(in crate::connectors) session: Option<String>,
    pub(in crate::connectors) version: Option<String>,
    pub(in crate::connectors) init: Option<Value>,
}

pub struct Held {
    file: PathBuf,
    pub(in crate::connectors) list: Mutex<Vec<Connector>>,
    pub(in crate::connectors) pending: Mutex<HashMap<String, Pending>>,
    pub(in crate::connectors) keys: Mutex<HashMap<String, Arc<Bridge>>>,
    pub(in crate::connectors) refreshing: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    pub(in crate::connectors) base: Mutex<Option<String>>,
    http: OnceLock<reqwest::Client>,
}

impl Held {
    pub fn load(dir: PathBuf) -> Held {
        let file = dir.join(FILE);
        let list = std::fs::read(&file)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
            .and_then(|v| serde_json::from_value::<Vec<Connector>>(v["connectors"].clone()).ok())
            .unwrap_or_default();
        Held {
            file,
            list: Mutex::new(list),
            pending: Mutex::default(),
            keys: Mutex::default(),
            refreshing: Mutex::default(),
            base: Mutex::default(),
            http: OnceLock::new(),
        }
    }

    pub fn set_base(&self, base: Option<String>) {
        *self.base.lock().unwrap() = base;
    }

    pub fn forget(&self, sid: &str) {
        self.keys.lock().unwrap().retain(|_, b| b.sid != sid);
    }

    pub(in crate::connectors) fn key_for(&self, sid: &str, connector: &str) -> String {
        let mut keys = self.keys.lock().unwrap();
        if let Some((key, _)) = keys.iter().find(|(_, b)| b.sid == sid && b.connector == connector) {
            return key.clone();
        }
        let key = crate::platform::keys::random_key();
        keys.insert(key.clone(), Arc::new(Bridge { sid: sid.to_string(), connector: connector.to_string(), upstream: Mutex::default() }));
        key
    }

    pub(in crate::connectors) fn all(&self) -> Vec<Connector> {
        self.list.lock().unwrap().clone()
    }

    pub(in crate::connectors) fn get(&self, name: &str) -> Option<Connector> {
        self.list.lock().unwrap().iter().find(|c| c.name == name).cloned()
    }

    pub(in crate::connectors) fn edit<R>(&self, f: impl FnOnce(&mut Vec<Connector>) -> R) -> R {
        let mut list = self.list.lock().unwrap();
        let out = f(&mut list);
        if let Err(e) = self.save(&list) {
            eprintln!("yardd: cannot save {}: {e}", self.file.display());
        }
        out
    }

    pub(in crate::connectors) fn update(&self, name: &str, f: impl FnOnce(&mut Connector)) -> bool {
        self.edit(|list| list.iter_mut().find(|c| c.name == name).map(f).is_some())
    }

    fn save(&self, list: &[Connector]) -> std::io::Result<()> {
        use std::io::Write;

        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
        let tmp = self.file.with_extension("json.tmp");
        let _ = std::fs::remove_file(&tmp);
        let mut f = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&tmp)?;
        f.set_permissions(std::fs::Permissions::from_mode(0o600))?;
        f.write_all(json!({ "connectors": list }).to_string().as_bytes())?;
        f.sync_all()?;
        std::fs::rename(&tmp, &self.file)
    }

    pub(in crate::connectors) fn http(&self) -> &reqwest::Client {
        self.http.get_or_init(|| {
            crate::platform::tls::crypto();
            reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(Duration::from_secs(10))
                .user_agent(concat!("Crew/", env!("CARGO_PKG_VERSION")))
                .build()
                .expect("an HTTP client")
        })
    }

    pub(in crate::connectors) fn take_pending(&self, state: &str) -> Result<Pending> {
        let mut pending = self.pending.lock().unwrap();
        let now = now_ms();
        pending.retain(|_, p| now.saturating_sub(p.at) < SIGN_IN.as_millis() as u64);
        pending.remove(state).context("That sign-in is not in progress: it was already finished, or it expired. Start it again.")
    }
}

fn net(e: reqwest::Error) -> anyhow::Error {
    let what = if e.is_timeout() {
        "it did not answer in time"
    } else if e.is_connect() {
        "could not connect to it"
    } else {
        "the request failed"
    };
    anyhow!("{what}")
}

pub fn endpoint(url: &str, what: &str) -> Result<Url> {
    let refuse = || anyhow!("{what} is not an https address");
    let u = Url::parse(url).map_err(|_| refuse())?;
    let host = u.host_str().unwrap_or("");
    let local = host == "localhost" || host.trim_matches(['[', ']']).parse::<std::net::IpAddr>().is_ok_and(|ip| ip.is_loopback());
    let ok = match u.scheme() {
        "https" => !host.is_empty(),
        "http" => local,
        _ => false,
    };
    if !ok || !u.username().is_empty() || u.password().is_some() {
        return Err(refuse());
    }
    Ok(u)
}

pub fn random(bytes: usize) -> Result<String> {
    use ring::rand::SecureRandom;

    let mut buf = vec![0u8; bytes];
    ring::rand::SystemRandom::new().fill(&mut buf).map_err(|_| anyhow!("the system gave no random bytes"))?;
    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(buf))
}

pub struct Reply {
    pub(in crate::connectors) status: StatusCode,
    pub(in crate::connectors) messages: Vec<Value>,
    pub(in crate::connectors) session: Option<String>,
}

impl Reply {
    pub(in crate::connectors) fn answer(&self, id: &Value) -> Option<&Value> {
        self.messages.iter().find(|m| &m["id"] == id && m.get("method").is_none())
    }
}

impl Held {
    pub(in crate::connectors) async fn post(&self, url: &str, token: Option<&str>, up: &Upstream, body: &Value, wait: Duration) -> Result<Reply> {
        let mut req = self
            .http()
            .post(endpoint(url, "the connector's address")?)
            .header("accept", "application/json, text/event-stream")
            .header("content-type", "application/json")
            .body(body.to_string())
            .timeout(wait);
        if let Some(token) = token {
            req = req.bearer_auth(token);
        }
        if let Some(session) = &up.session {
            req = req.header("mcp-session-id", session);
        }
        if let Some(version) = &up.version {
            req = req.header("mcp-protocol-version", version);
        }
        let mut res = req.send().await.map_err(net)?;
        let status = res.status();
        let header = |name: &str| res.headers().get(name).and_then(|v| v.to_str().ok()).map(str::to_string);
        let session = header("mcp-session-id").filter(|s| !s.is_empty() && s.len() <= 500);
        let stream = header("content-type").is_some_and(|c| c.to_ascii_lowercase().starts_with("text/event-stream"));
        let mut messages = Vec::new();
        if status.is_success() && status != StatusCode::ACCEPTED {
            let want = is_request(body).then(|| body["id"].clone());
            let mut buf = Vec::new();
            let mut read = 0usize;
            while let Some(chunk) = res.chunk().await.map_err(net)? {
                read += chunk.len();
                if read > MAX_ANSWER {
                    bail!("its answer is too large");
                }
                buf.extend_from_slice(&chunk);
                if stream {
                    messages.extend(sse_messages(&mut buf));
                    if want.as_ref().is_some_and(|id| messages.iter().any(|m| &m["id"] == id && m.get("method").is_none())) {
                        break;
                    }
                }
            }
            if !stream && !buf.iter().all(u8::is_ascii_whitespace) {
                match serde_json::from_slice::<Value>(&buf).map_err(|_| anyhow!("its answer is not JSON"))? {
                    Value::Array(l) => messages.extend(l),
                    v => messages.push(v),
                }
            }
        }
        Ok(Reply { status, messages, session })
    }

    async fn get_json(&self, url: &Url) -> Option<Value> {
        let res = self.http().get(url.clone()).header("accept", "application/json").timeout(OAUTH_WAIT).send().await.ok()?;
        if !res.status().is_success() {
            return None;
        }
        serde_json::from_slice::<Value>(&res.bytes().await.ok()?).ok().filter(Value::is_object)
    }

    pub(in crate::connectors) async fn discover(&self, c: &Connector) -> Result<Option<AuthServer>> {
        let url = endpoint(&c.url, "the connector's address")?;
        let probe = self
            .http()
            .post(url.clone())
            .header("accept", "application/json, text/event-stream")
            .header("content-type", "application/json")
            .body(initialize(json!(1)).to_string())
            .timeout(OAUTH_WAIT)
            .send()
            .await
            .map_err(net)?;
        if probe.status().is_success() {
            return Ok(None);
        }
        let asked = probe.headers().get("www-authenticate").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
        drop(probe);

        let mut places: Vec<Url> = challenge_param(&asked, "resource_metadata").and_then(|u| endpoint(&u, "the metadata address").ok()).into_iter().collect();
        places.extend(well_known(&url, "oauth-protected-resource", false));
        let mut resource = None;
        for place in &places {
            if let Some(v) = self.get_json(place).await {
                resource = Some(v);
                break;
            }
        }
        let issuer = match resource.as_ref().and_then(|r| r["authorization_servers"][0].as_str()) {
            Some(issuer) => endpoint(issuer, "the authorization server's address")?,
            None => endpoint(&url.origin().ascii_serialization(), "the connector's address")?,
        };
        let mut found = None;
        for place in well_known(&issuer, "oauth-authorization-server", false).into_iter().chain(well_known(&issuer, "openid-configuration", true)) {
            if let Some(v) = self.get_json(&place).await {
                found = Some(v);
                break;
            }
        }
        let meta = found.with_context(|| format!("{} did not say how to sign in (no OAuth metadata)", c.name))?;
        let field = |key: &str, what: &str| -> Result<String> {
            let value = meta[key].as_str().with_context(|| format!("{}'s sign-in metadata has no {what}", c.name))?;
            Ok(endpoint(value, what)?.to_string())
        };
        if meta["code_challenge_methods_supported"].as_array().is_some_and(|l| !l.iter().any(|m| m == "S256")) {
            bail!("{}'s sign-in does not support PKCE (S256)", c.name);
        }
        let scope = match challenge_param(&asked, "scope").map(|s| scopes(&json!(s))).filter(|s| !s.is_empty()) {
            Some(s) => s,
            None => resource.as_ref().map(|r| scopes(&r["scopes_supported"])).unwrap_or_default(),
        };
        Ok(Some(AuthServer {
            issuer: issuer.to_string(),
            authorization_endpoint: field("authorization_endpoint", "sign-in page")?,
            token_endpoint: field("token_endpoint", "token address")?,
            registration_endpoint: match meta["registration_endpoint"].as_str() {
                Some(_) => Some(field("registration_endpoint", "registration address")?),
                None => None,
            },
            scope,
        }))
    }

    pub(in crate::connectors) async fn registration(&self, c: &Connector, auth: &AuthServer, redirect: &str) -> Result<Registration> {
        if let Some(r) = c.client.as_ref().filter(|r| r.redirect_uri == redirect && r.issuer == auth.issuer) {
            return Ok(r.clone());
        }
        let Some(register) = &auth.registration_endpoint else {
            bail!("{} needs a client registered with it in advance, which Crew does not support yet", c.name);
        };
        let body = json!({
            "client_name": "Crew",
            "redirect_uris": [redirect],
            "grant_types": ["authorization_code", "refresh_token"],
            "response_types": ["code"],
            "token_endpoint_auth_method": "none",
        });
        let res = self
            .http()
            .post(endpoint(register, "registration address")?)
            .header("accept", "application/json")
            .header("content-type", "application/json")
            .body(body.to_string())
            .timeout(OAUTH_WAIT)
            .send()
            .await
            .map_err(net)
            .with_context(|| format!("registering with {}", c.name))?;
        let status = res.status();
        let v: Value = serde_json::from_slice(&res.bytes().await.map_err(net)?).unwrap_or(Value::Null);
        if !status.is_success() {
            bail!("{} refused to register Crew: {}", c.name, oauth_error(&v, status));
        }
        let client_id = v["client_id"].as_str().filter(|s| !s.is_empty()).with_context(|| format!("{} registered Crew without a client id", c.name))?;
        Ok(Registration {
            client_id: client_id.to_string(),
            client_secret: v["client_secret"].as_str().filter(|s| !s.is_empty()).map(str::to_string),
            auth_method: v["token_endpoint_auth_method"].as_str().unwrap_or("none").to_string(),
            issuer: auth.issuer.clone(),
            redirect_uri: redirect.to_string(),
        })
    }

    pub(in crate::connectors) async fn token_call(&self, auth: &AuthServer, client: &Registration, mut form: Vec<(&'static str, String)>) -> Result<Tokens> {
        form.push(("client_id", client.client_id.clone()));
        let mut req = self.http().post(endpoint(&auth.token_endpoint, "token address")?).header("accept", "application/json").timeout(OAUTH_WAIT);
        match (client.client_secret.as_deref(), client.auth_method.as_str()) {
            (Some(secret), "client_secret_basic") => req = req.basic_auth(&client.client_id, Some(secret)),
            (Some(secret), _) => form.push(("client_secret", secret.to_string())),
            _ => {}
        }
        let res = req.form(&form).send().await.map_err(net)?;
        let status = res.status();
        let v: Value = serde_json::from_slice(&res.bytes().await.map_err(net)?).unwrap_or(Value::Null);
        if status.is_client_error() {
            return Err(Refused(oauth_error(&v, status)).into());
        }
        if !status.is_success() {
            bail!("the sign-in server answered {}", status.as_u16());
        }
        let access = v["access_token"].as_str().filter(|s| !s.is_empty()).context("the sign-in server sent no access token")?;
        let expires_in = v["expires_in"].as_u64().or_else(|| v["expires_in"].as_str().and_then(|s| s.parse().ok()));
        Ok(Tokens {
            access: access.to_string(),
            refresh: v["refresh_token"].as_str().filter(|s| !s.is_empty()).map(str::to_string),
            expires_at: expires_in.map(|s| now_ms() + s.saturating_mul(1000)),
        })
    }
}

fn oauth_error(v: &Value, status: StatusCode) -> String {
    let plain = |s: &str| clip(&s.chars().filter(|c| !c.is_control()).collect::<String>(), 200);
    match (v["error"].as_str(), v["error_description"].as_str()) {
        (Some(code), Some(text)) => format!("{} ({})", plain(text), plain(code)),
        (Some(code), None) => plain(code),
        _ => format!("it answered {}", status.as_u16()),
    }
}

pub fn initialize(id: Value) -> Value {
    json!({
        "jsonrpc": "2.0", "id": id, "method": "initialize",
        "params": {
            "protocolVersion": PROTOCOL,
            "capabilities": {},
            "clientInfo": { "name": "crew", "title": "Crew", "version": env!("CARGO_PKG_VERSION") },
        },
    })
}

pub fn page(code: StatusCode, title: &str, text: &str) -> Response {
    let escape = |s: &str| s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;");
    let html = format!(
        "<!doctype html><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\"><title>Crew</title>\
         <body style=\"font:16px system-ui,sans-serif;margin:15vh auto;max-width:28em;padding:0 1em\"><h1 style=\"font-size:20px\">{}</h1><p>{}</p>",
        escape(title),
        escape(text)
    );
    (code, Html(html)).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_https_or_this_machine() {
        assert!(endpoint("https://auth.example.com/token", "x").is_ok());
        assert!(endpoint("http://127.0.0.1:9000/token", "x").is_ok());
        assert!(endpoint("http://localhost:9000/token", "x").is_ok());
        assert!(endpoint("http://[::1]:9000/token", "x").is_ok());
        assert!(endpoint("http://auth.example.com/token", "x").is_err());
        assert!(endpoint("http://127.0.0.1.evil.com/token", "x").is_err());
        assert!(endpoint("https://user:pw@auth.example.com/token", "x").is_err());
        assert!(endpoint("file:///etc/passwd", "x").is_err());
        assert!(endpoint("javascript:alert(1)", "x").is_err());
    }

    #[test]
    fn the_file_is_private_and_a_state_works_once() {
        use std::os::unix::fs::PermissionsExt;

        let dir = std::env::temp_dir().join(format!("yardd-held-{}-{}", std::process::id(), now_ms()));
        std::fs::create_dir_all(&dir).unwrap();
        let h = Held::load(dir.clone());
        h.edit(|l| {
            l.push(Connector {
                name: "a".into(),
                url: "https://a.example/mcp".into(),
                auth: None,
                client: None,
                tokens: Some(Tokens { access: "s3cret".into(), refresh: None, expires_at: None }),
                open: false,
                tools: 2,
            })
        });
        let mode = std::fs::metadata(dir.join(FILE)).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
        let again = Held::load(dir.clone());
        assert_eq!(again.get("a").unwrap().tokens.unwrap().access, "s3cret");

        h.pending.lock().unwrap().insert("s1".into(), Pending { name: "a".into(), verifier: "v".into(), redirect: "r".into(), at: now_ms() });
        h.pending
            .lock()
            .unwrap()
            .insert("old".into(), Pending { name: "a".into(), verifier: "v".into(), redirect: "r".into(), at: now_ms() - SIGN_IN.as_millis() as u64 - 1 });
        assert!(h.take_pending("old").is_err(), "expired");
        assert!(h.take_pending("nope").is_err());
        assert!(h.take_pending("s1").is_ok());
        assert!(h.take_pending("s1").is_err(), "single use");
        let _ = std::fs::remove_dir_all(dir);
    }
}
