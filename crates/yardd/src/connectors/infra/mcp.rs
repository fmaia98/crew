use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::{anyhow, bail, Context, Result};
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::{mpsc, oneshot};

use crate::connectors::domain::mcp::{clip, loopback_target};

const REQUEST_TIMEOUT: Duration = Duration::from_secs(90);

pub(in crate::connectors) type Reply = oneshot::Sender<Result<Value, String>>;

#[derive(Default)]
pub struct Connectors {
    pub(in crate::connectors) probes: Mutex<HashMap<String, Arc<Probe>>>,
    replies: Mutex<HashMap<String, Reply>>,
    pub(in crate::connectors) starting: tokio::sync::Mutex<()>,
    pub(in crate::connectors) origins: Mutex<HashMap<String, HashMap<String, String>>>,
    pub(in crate::connectors) origin_lookups: Mutex<HashMap<String, Instant>>,
}

pub struct Probe {
    pub(in crate::connectors) tx: mpsc::UnboundedSender<String>,
    pub(in crate::connectors) pending: Mutex<HashMap<u64, Reply>>,
    pub(in crate::connectors) next: AtomicU64,
    pub(in crate::connectors) last_used: Mutex<Instant>,
    pub(in crate::connectors) watching: Mutex<std::collections::HashSet<String>>,
    pub(in crate::connectors) _stop: oneshot::Sender<()>,
}

impl Probe {
    pub(in crate::connectors) async fn request(&self, kind: &str, mut msg: Value) -> Result<Value> {
        *self.last_used.lock().unwrap() = Instant::now();
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        self.pending.lock().unwrap().insert(id, tx);
        msg["id"] = json!(id);
        msg["type"] = json!(kind);
        self.tx.send(msg.to_string()).map_err(|_| anyhow!("the connectors process is not running"))?;
        let answer = tokio::time::timeout(REQUEST_TIMEOUT, rx).await;
        self.pending.lock().unwrap().remove(&id);
        match answer {
            Ok(Ok(Ok(v))) => Ok(v),
            Ok(Ok(Err(e))) => Err(anyhow!(e)),
            Ok(Err(_)) => Err(anyhow!("the connectors process exited")),
            Err(_) => Err(anyhow!("Claude Code did not answer in time")),
        }
    }
}

impl Connectors {
    pub fn reply(&self, msg: &Value) {
        let Some(r) = msg["ref"].as_str() else { return };
        if let Some(tx) = self.replies.lock().unwrap().remove(r) {
            let _ = tx.send(match msg["error"].as_str() {
                Some(e) => Err(e.to_string()),
                None => Ok(msg["result"].clone()),
            });
        }
    }

    pub async fn wait(&self, r: &str, timeout: Duration) -> Result<Value> {
        let (tx, rx) = oneshot::channel();
        self.replies.lock().unwrap().insert(r.to_string(), tx);
        let answer = tokio::time::timeout(timeout, rx).await;
        self.replies.lock().unwrap().remove(r);
        match answer {
            Ok(Ok(Ok(v))) => Ok(v),
            Ok(Ok(Err(e))) => Err(anyhow!(e)),
            Ok(Err(_)) => Err(anyhow!("the Claude sidecar exited")),
            Err(_) => Err(anyhow!("the tool did not answer in time")),
        }
    }
}

pub async fn loopback_get(url: &str) -> Result<()> {
    let (port, path) = loopback_target(url)?;
    let mut stream = tokio::time::timeout(Duration::from_secs(5), tokio::net::TcpStream::connect(("127.0.0.1", port)))
        .await
        .context("the sign-in page did not answer")?
        .context("Nothing is waiting for that sign-in any more. Start it again.")?;
    let req = format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
    stream.write_all(req.as_bytes()).await?;
    let mut head = vec![0u8; 512];
    let n = tokio::time::timeout(Duration::from_secs(30), stream.read(&mut head)).await.context("the sign-in page did not answer")??;
    let status = String::from_utf8_lossy(&head[..n]);
    let code = status.split_whitespace().nth(1).unwrap_or("");
    if !code.starts_with('2') && !code.starts_with('3') {
        bail!("the sign-in page answered {}", clip(code, 20));
    }
    Ok(())
}
