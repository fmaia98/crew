use std::collections::HashMap;
use std::time::Duration;

use anyhow::{bail, Context, Result};
use base64::Engine as _;
use serde_json::Value;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use crate::engines::domain::opencode::dechunk;

pub enum Step {
    Choosing,
    Key { provider: String },
    Code { provider: String, method: u64 },
    Waiting,
}

pub struct Login {
    pub(in crate::engines) port: u16,
    pub(in crate::engines) auth: String,
    pub(in crate::engines) _child: tokio::process::Child,
    pub(in crate::engines) _stdin: tokio::process::ChildStdin,
    pub(in crate::engines) methods: Value,
    pub(in crate::engines) step: Step,
    pub(in crate::engines) waiter: Option<tokio::task::JoinHandle<()>>,
}

impl Drop for Login {
    fn drop(&mut self) {
        if let Some(w) = self.waiter.take() {
            w.abort();
        }
    }
}

pub async fn http_within(limit: Duration, port: u16, auth: &str, method: &str, path: &str, body: Option<&Value>) -> Result<Value> {
    match tokio::time::timeout(limit, exchange(port, auth, method, path, body)).await {
        Ok(res) => res,
        Err(_) => bail!("OpenCode's server did not answer {method} {path}"),
    }
}

async fn exchange(port: u16, auth: &str, method: &str, path: &str, body: Option<&Value>) -> Result<Value> {
    let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", port)).await.context("OpenCode's server is not answering")?;
    let body = body.map(|b| b.to_string()).unwrap_or_default();
    let head = format!(
        "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Basic {auth}\r\nContent-Type: application/json\r\nAccept: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    stream.write_all(head.as_bytes()).await?;
    stream.write_all(body.as_bytes()).await?;
    let mut raw = Vec::new();
    let mut buf = [0u8; 16384];
    let (headers, mut payload) = loop {
        if let Some(split) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
            let headers = String::from_utf8_lossy(&raw[..split]).to_ascii_lowercase();
            let mut body = raw[split + 4..].to_vec();
            let length = headers.lines().find_map(|l| l.strip_prefix("content-length:")).and_then(|v| v.trim().parse::<usize>().ok());
            let chunked = headers.contains("transfer-encoding: chunked");
            loop {
                let complete = match length {
                    Some(n) => body.len() >= n,
                    None if chunked => body.ends_with(b"0\r\n\r\n"),
                    None => false,
                };
                if complete {
                    break;
                }
                let n = stream.read(&mut buf).await?;
                if n == 0 {
                    break;
                }
                body.extend_from_slice(&buf[..n]);
            }
            if chunked {
                body = dechunk(&body);
            }
            break (headers, body);
        }
        let n = stream.read(&mut buf).await?;
        if n == 0 {
            bail!("a malformed answer from OpenCode");
        }
        raw.extend_from_slice(&buf[..n]);
    };
    if let Some(n) = headers.lines().find_map(|l| l.strip_prefix("content-length:")).and_then(|v| v.trim().parse::<usize>().ok()) {
        payload.truncate(n);
    }
    let status: u16 = headers.split_whitespace().nth(1).and_then(|s| s.parse().ok()).unwrap_or(0);
    let text = String::from_utf8_lossy(&payload).to_string();
    if !(200..300).contains(&status) {
        let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
        let why = v["data"]["message"].as_str().or(v["message"].as_str()).or(v["error"].as_str()).map(str::to_string);
        bail!("{}", why.unwrap_or_else(|| format!("OpenCode answered {status}")));
    }
    Ok(serde_json::from_str(&text).unwrap_or(Value::Null))
}

pub fn secret() -> Result<String> {
    use std::io::Read;

    let mut bytes = [0u8; 24];
    std::fs::File::open("/dev/urandom").and_then(|mut f| f.read_exact(&mut bytes)).context("could not read /dev/urandom for the login server's password")?;
    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes))
}

pub type Logins = std::sync::Mutex<HashMap<String, Login>>;
