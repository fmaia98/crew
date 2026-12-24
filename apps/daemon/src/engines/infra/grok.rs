use std::collections::HashMap;
use std::sync::Mutex;

use anyhow::{Context, Result};
use portable_pty::ChildKiller;
use serde_json::{json, Value};
use tokio::process::Command;

use crate::engines::domain::grok::usage_error;

pub type Logins = Mutex<HashMap<String, (u64, Box<dyn ChildKiller + Send + Sync>)>>;

pub async fn ask_once(mut cmd: Command, method: &str) -> Result<Value> {
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
    let mut child = cmd.spawn().context("could not start Grok: is it installed here?")?;
    let mut stdin = child.stdin.take().context("agent stdin")?;
    let mut lines = BufReader::new(child.stdout.take().context("agent stdout")?).lines();
    let init = json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
        "protocolVersion": 1,
        "clientCapabilities": { "fs": { "readTextFile": false, "writeTextFile": false }, "terminal": false },
        "clientInfo": { "name": "crew", "title": "Crew", "version": env!("CARGO_PKG_VERSION") },
    } });
    stdin.write_all(format!("{init}\n").as_bytes()).await?;
    stdin.flush().await?;
    while let Some(line) = lines.next_line().await? {
        let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
        if msg["method"].is_string() {
            continue;
        }
        if msg["id"] == 1 {
            if !msg["error"].is_null() {
                anyhow::bail!("Grok initialize: {}", msg["error"]["message"].as_str().unwrap_or("failed"));
            }
            let ask = json!({ "jsonrpc": "2.0", "id": 2, "method": method, "params": {} });
            stdin.write_all(format!("{ask}\n").as_bytes()).await?;
            stdin.flush().await?;
        } else if msg["id"] == 2 {
            let _ = child.kill().await;
            if msg["error"].is_null() {
                return Ok(msg["result"].clone());
            }
            let e = &msg["error"];
            let text = [e["message"].as_str(), e["data"].as_str()].into_iter().flatten().collect::<Vec<_>>().join(": ");
            return Err(usage_error(&text));
        }
    }
    anyhow::bail!("Grok stopped before answering {method}")
}
