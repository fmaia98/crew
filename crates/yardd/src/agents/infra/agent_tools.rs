use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;
use std::time::Duration;

use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::sync::{mpsc, oneshot};

use crate::agents::domain::agent_tools::{dechunk, SERVER};
use crate::platform::keys::random_key;

const HOUR_MS: u64 = 3_600_000;

#[derive(Default)]
pub struct Tools {
    pub(in crate::agents) url: Mutex<Option<String>>,
    keys: Mutex<HashMap<String, String>>,
    used: Mutex<HashMap<String, VecDeque<u64>>>,
    hub_id: std::sync::OnceLock<String>,
    hubs: Mutex<HashMap<String, mpsc::UnboundedSender<String>>>,
    pending: Mutex<HashMap<String, (mpsc::UnboundedSender<String>, oneshot::Sender<Value>)>>,
    pub(in crate::agents) outbox: Mutex<Vec<(String, Value)>>,
    next_ref: std::sync::atomic::AtomicU64,
}

const HUB_ANSWER: Duration = Duration::from_secs(50);

const HUB_RECONNECT: Duration = Duration::from_secs(5);

impl Tools {
    pub fn set_url(&self, url: Option<String>) {
        *self.url.lock().unwrap() = url;
    }

    pub fn forget(&self, sid: &str) -> Vec<String> {
        let mut gone = Vec::new();
        self.keys.lock().unwrap().retain(|k, s| {
            if s == sid {
                gone.push(k.clone());
            }
            s != sid
        });
        gone
    }

    pub fn load(&self, live: &HashMap<String, Value>) {
        let mut keys = self.keys.lock().unwrap();
        for (k, v) in live {
            if let (Some(key), Some(sid)) = (k.strip_prefix("toolkey:"), v.as_str()) {
                keys.insert(key.to_string(), sid.to_string());
            }
        }
    }

    pub(in crate::agents) fn key_for(&self, sid: &str) -> String {
        let mut keys = self.keys.lock().unwrap();
        if let Some((key, _)) = keys.iter().find(|(_, s)| s.as_str() == sid) {
            return key.clone();
        }
        let key = random_key();
        keys.insert(key.clone(), sid.to_string());
        key
    }

    pub(in crate::agents) fn session(&self, key: &str) -> Option<String> {
        self.keys.lock().unwrap().get(key).cloned()
    }

    pub fn hub_id(&self) -> String {
        self.hub_id
            .get_or_init(|| {
                let file = crate::platform::paths::data_dir().join("hub-id");
                if let Some(id) =
                    std::fs::read_to_string(&file).ok().map(|s| s.trim().to_string()).filter(|s| s.len() == 32 && s.chars().all(|c| c.is_ascii_hexdigit()))
                {
                    return id;
                }
                let id = random_key()[..32].to_string();
                if let Err(e) = std::fs::write(&file, &id) {
                    eprintln!("yardd: cannot save {}: {e}", file.display());
                }
                id
            })
            .clone()
    }

    pub fn hub_connected(&self, hub: &str, conn: &mpsc::UnboundedSender<String>) {
        let mut outbox = self.outbox.lock().unwrap();
        self.hubs.lock().unwrap().insert(hub.to_string(), conn.clone());
        let (now, later): (Vec<_>, Vec<_>) = std::mem::take(&mut *outbox).into_iter().partition(|(h, _)| h == hub);
        *outbox = later;
        for (_, msg) in now {
            let _ = conn.send(msg.to_string());
        }
    }

    pub fn conn_closed(&self, conn: &mpsc::UnboundedSender<String>) {
        self.hubs.lock().unwrap().retain(|_, c| !c.same_channel(conn));
        self.pending.lock().unwrap().retain(|_, (c, _)| !c.same_channel(conn));
    }

    pub fn answered(&self, conn: &mpsc::UnboundedSender<String>, msg: &Value) {
        let Some(r) = msg["ref"].as_str() else { return };
        let mut pending = self.pending.lock().unwrap();
        if pending.get(r).is_some_and(|(c, _)| c.same_channel(conn)) {
            if let Some((_, tx)) = pending.remove(r) {
                let _ = tx.send(msg.clone());
            }
        }
    }

    pub(in crate::agents) fn hub(&self, hub: &str) -> Option<mpsc::UnboundedSender<String>> {
        self.hubs.lock().unwrap().get(hub).filter(|c| !c.is_closed()).cloned()
    }

    pub(in crate::agents) async fn ask_hub(&self, hub: &str, mut msg: Value) -> Result<Value> {
        let deadline = tokio::time::Instant::now() + HUB_RECONNECT;
        let conn = loop {
            if let Some(c) = self.hub(hub) {
                break c;
            }
            if tokio::time::Instant::now() >= deadline {
                bail!("the Crew that keeps your record is not connected to this host right now");
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        };
        let r = format!("hub-{}", self.next_ref.fetch_add(1, std::sync::atomic::Ordering::Relaxed));
        msg["ref"] = json!(r);
        let (tx, rx) = oneshot::channel();
        self.pending.lock().unwrap().insert(r.clone(), (conn.clone(), tx));
        if conn.send(msg.to_string()).is_err() {
            self.pending.lock().unwrap().remove(&r);
            bail!("the Crew that keeps your record went away");
        }
        let answer = tokio::time::timeout(HUB_ANSWER, rx).await;
        self.pending.lock().unwrap().remove(&r);
        match answer {
            Ok(Ok(v)) => Ok(v),
            Ok(Err(_)) => bail!("the Crew that keeps your record disconnected before it answered"),
            Err(_) => bail!("the Crew that keeps your record did not answer in time"),
        }
    }

    pub fn take(&self, agent: &str, tool: &str, max: usize, now: u64) -> std::result::Result<(), u64> {
        let mut used = self.used.lock().unwrap();
        let times = used.entry(format!("{agent}:{tool}")).or_default();
        while times.front().is_some_and(|t| now.saturating_sub(*t) >= HOUR_MS) {
            times.pop_front();
        }
        if times.len() >= max {
            return Err(times.front().copied().unwrap_or(now) + HOUR_MS);
        }
        times.push_back(now);
        Ok(())
    }
}

pub struct Launch {
    pub command: String,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
}

impl Launch {
    pub fn claude(&self) -> Value {
        json!({ "type": "stdio", "command": self.command, "args": self.args, "env": self.env_map() })
    }

    pub fn codex(&self) -> Value {
        json!({ "command": self.command, "args": self.args, "env": self.env_map() })
    }

    pub fn acp(&self) -> Value {
        self.acp_named(SERVER)
    }

    pub fn acp_named(&self, name: &str) -> Value {
        let env: Vec<Value> = self.env.iter().map(|(k, v)| json!({ "name": k, "value": v })).collect();
        json!({ "name": name, "command": self.command, "args": self.args, "env": env })
    }

    fn env_map(&self) -> Value {
        json!(self.env.iter().cloned().collect::<HashMap<_, _>>())
    }
}

pub fn at_clock(ms: u64) -> String {
    chrono::DateTime::from_timestamp_millis(ms as i64).map(|t| t.with_timezone(&chrono::Local).format("%H:%M").to_string()).unwrap_or_default()
}

pub async fn serve_stdio() -> Result<()> {
    let url = std::env::var("YARD_TOOLS_URL").context("YARD_TOOLS_URL is not set")?;
    let key = std::env::var("YARD_TOOLS_KEY").context("YARD_TOOLS_KEY is not set")?;
    let mut lines = BufReader::new(tokio::io::stdin()).lines();
    let mut out = tokio::io::stdout();
    while let Some(line) = lines.next_line().await? {
        let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
        let Some(id) = msg.get("id").cloned() else { continue };
        let method = msg["method"].as_str().unwrap_or("");
        let answer = match method {
            "initialize" => json!({ "result": {
                "protocolVersion": msg["params"]["protocolVersion"].as_str().unwrap_or("2025-06-18"),
                "capabilities": { "tools": {} },
                "serverInfo": { "name": SERVER, "version": env!("CARGO_PKG_VERSION") },
            } }),
            "ping" => json!({ "result": {} }),
            "tools/list" | "tools/call" => match post(&url, &key, &json!({ "method": method, "params": msg["params"] }), Duration::from_secs(60)).await {
                Ok(result) => json!({ "result": result }),
                Err(e) if method == "tools/call" => {
                    json!({ "result": { "content": [{ "type": "text", "text": format!("Crew did not answer: {e:#}") }], "isError": true } })
                }
                Err(e) => json!({ "error": { "code": -32603, "message": format!("Crew did not answer: {e:#}") } }),
            },
            _ => json!({ "error": { "code": -32601, "message": format!("unknown method {method}") } }),
        };
        let mut reply = json!({ "jsonrpc": "2.0", "id": id });
        if let (Some(r), Some(a)) = (reply.as_object_mut(), answer.as_object()) {
            r.extend(a.clone());
        }
        out.write_all(format!("{reply}\n").as_bytes()).await?;
        out.flush().await?;
    }
    Ok(())
}

pub async fn post(url: &str, key: &str, body: &Value, wait: Duration) -> Result<Value> {
    let rest = url.strip_prefix("http://").context("yardd's address must be an http:// address")?;
    let (host, path) = match rest.split_once('/') {
        Some((h, p)) => (h, format!("/{p}")),
        None => (rest, "/".to_string()),
    };
    let body = body.to_string();
    let exchange = async {
        let mut stream = tokio::net::TcpStream::connect(host).await?;
        let request = format!(
            "POST {path} HTTP/1.1\r\nHost: {host}\r\nAuthorization: Bearer {key}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        stream.write_all(request.as_bytes()).await?;
        let mut raw = Vec::new();
        stream.read_to_end(&mut raw).await?;
        anyhow::Ok(raw)
    };
    let raw = tokio::time::timeout(wait, exchange).await.map_err(|_| anyhow::anyhow!("no answer within {} s", wait.as_secs()))??;
    let text = String::from_utf8_lossy(&raw);
    let (head, rest) = text.split_once("\r\n\r\n").context("a malformed answer")?;
    let status = head.split_whitespace().nth(1).unwrap_or("");
    let payload = if head.to_ascii_lowercase().contains("transfer-encoding: chunked") { dechunk(rest) } else { rest.to_string() };
    let v: Value = serde_json::from_str(payload.trim()).with_context(|| format!("HTTP {status}"))?;
    if status != "200" {
        bail!("{}", v["error"].as_str().unwrap_or(status));
    }
    Ok(v)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_hourly_cap_refuses_until_the_oldest_use_leaves() {
        let t = Tools::default();
        for i in 0..3 {
            assert!(t.take("g1", "notify_owner", 3, 1000 + i).is_ok());
        }
        assert_eq!(t.take("g1", "notify_owner", 3, 2000), Err(1000 + HOUR_MS));
        assert!(t.take("g2", "notify_owner", 3, 2000).is_ok());
        assert!(t.take("g1", "message_agent", 3, 2000).is_ok());
        assert!(t.take("g1", "notify_owner", 3, 1000 + HOUR_MS).is_ok());
    }

    #[test]
    fn one_key_per_conversation_and_none_after_it_goes() {
        let t = Tools::default();
        let k = t.key_for("s1");
        assert_eq!(k.len(), 64);
        assert_eq!(t.key_for("s1"), k);
        assert_ne!(t.key_for("s2"), k);
        assert_eq!(t.session(&k).as_deref(), Some("s1"));
        t.forget("s1");
        assert_eq!(t.session(&k), None);
    }
}
