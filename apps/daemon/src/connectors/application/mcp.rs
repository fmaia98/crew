use std::collections::HashMap;
use std::process::Stdio;
use std::sync::atomic::AtomicU64;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::{mpsc, oneshot};

use crate::app::{App, Backend};
use crate::connectors::domain::mcp::{app_ready, check_new_server, clip, codex_app_row, codex_installed_row, codex_row};
use crate::connectors::infra::mcp::{loopback_get, Probe};

const IDLE: Duration = Duration::from_secs(10 * 60);

fn account_of(msg: &Value) -> &str {
    msg["account"].as_str().filter(|a| !a.is_empty()).unwrap_or(crate::shared::account::DEFAULT)
}

fn str_field<'a>(msg: &'a Value, key: &str) -> Result<&'a str> {
    msg[key].as_str().filter(|s| !s.is_empty()).with_context(|| format!("missing `{key}`"))
}

pub async fn handle(app: &Arc<App>, msg: &Value) -> Result<()> {
    let op = msg["op"].as_str().unwrap_or("");
    let engine = str_field(msg, "engine")?.to_string();
    if engine == crate::connectors::application::held::ENGINE {
        return crate::connectors::application::held::handle(app, msg).await;
    }
    if engine != "claude" && engine != "codex" {
        bail!("Unknown engine for connectors: {engine}");
    }
    let account = account_of(msg).to_string();
    app.accounts.check(&engine, &account)?;
    match op {
        "mcp.status" => {
            let app = app.clone();
            tokio::spawn(async move { broadcast_status(&app, &engine, &account).await });
        }
        "mcp.auth" => {
            let server = str_field(msg, "server")?.to_string();
            let app = app.clone();
            tokio::spawn(async move {
                if let Err(e) = auth(&app, &engine, &account, &server).await {
                    auth_state(&app, &engine, &account, &server, json!({ "state": "failed", "error": format!("{e:#}") }));
                }
            });
        }
        "mcp.callback" => {
            let server = str_field(msg, "server")?.to_string();
            let url = str_field(msg, "url")?.trim().to_string();
            let app = app.clone();
            tokio::spawn(async move {
                if let Err(e) = callback(&app, &engine, &account, &server, &url).await {
                    auth_state(&app, &engine, &account, &server, json!({ "state": "failed", "error": format!("{e:#}") }));
                }
            });
        }
        "mcp.reconnect" => {
            let server = str_field(msg, "server")?.to_string();
            let app = app.clone();
            tokio::spawn(async move {
                if engine == "claude" {
                    if let Ok(p) = probe(&app, &account).await {
                        let _ = p.request("reconnect", json!({ "server": server })).await;
                    }
                } else if let Ok(c) = crate::engines::codex::client(&app, &account).await {
                    let _ = c.request("config/mcpServer/reload", json!({})).await;
                }
                broadcast_status(&app, &engine, &account).await;
            });
        }
        "mcp.add" | "mcp.remove" => {
            let adding = op == "mcp.add";
            let name = if adding { str_field(msg, "name")? } else { str_field(msg, "server")? }.trim().to_string();
            let url = if adding { Some(str_field(msg, "url")?.trim().to_string()) } else { None };
            if adding {
                check_new_server(&name, url.as_deref().unwrap_or(""))?;
            }
            let app = app.clone();
            tokio::spawn(async move {
                let result = change(&app, &engine, &account, &name, url.as_deref()).await;
                let mut note = json!({ "op": "mcp.change", "engine": engine, "account": account, "name": name, "state": "done" });
                if let Err(e) = result {
                    note["state"] = json!("failed");
                    note["error"] = json!(clip(&format!("{e:#}"), 500));
                }
                app.broadcast(note);
                broadcast_status(&app, &engine, &account).await;
            });
        }
        other => bail!("unknown op `{other}`"),
    }
    Ok(())
}

async fn change(app: &Arc<App>, engine: &str, account: &str, name: &str, url: Option<&str>) -> Result<()> {
    if engine == "codex" {
        let c = crate::engines::codex::client(app, account).await?;
        let config = c.request("config/read", json!({})).await?;
        let exists = !config["config"]["mcp_servers"][name].is_null();
        match url {
            Some(_) if exists => bail!("This account already has a server named {name}"),
            None if !exists => bail!("No server named {name} in this account's config.toml"),
            _ => {}
        }
        let value = url.map_or(Value::Null, |u| json!({ "url": u }));
        c.request("config/value/write", json!({ "keyPath": format!("mcp_servers.{name}"), "value": value, "mergeStrategy": "replace" })).await?;
        let _ = c.request("config/mcpServer/reload", json!({})).await;
        return Ok(());
    }
    let mut cmd = tokio::process::Command::new("claude");
    match url {
        Some(url) => cmd.args(["mcp", "add", "--transport", "http", "--scope", "user", name, url]),
        None => cmd.args(["mcp", "remove", "--scope", "user", name]),
    };
    crate::engines::login::strip_claude_env_tokio(&mut cmd);
    if let Some(dir) = app.accounts.config_dir(engine, account)? {
        cmd.env(crate::engines::accounts::env_var(engine), dir);
    }
    cmd.stdin(Stdio::null()).kill_on_drop(true);
    let out = tokio::time::timeout(Duration::from_secs(30), cmd.output())
        .await
        .with_context(|| format!("`{engine} mcp` did not answer"))?
        .with_context(|| format!("could not run `{engine}`"))?;
    if !out.status.success() {
        let text = String::from_utf8_lossy(&out.stderr);
        let text = if text.trim().is_empty() { String::from_utf8_lossy(&out.stdout) } else { text };
        bail!("{}", clip(text.trim(), 400));
    }
    forget(app, account);
    let mut map = app.sessions.lock().unwrap();
    for s in map.values_mut() {
        if s.meta.engine == "claude" && s.meta.account == account && s.meta.status == "idle" && matches!(s.backend, Backend::Claude { .. }) {
            s.backend = Backend::Pending;
        }
    }
    Ok(())
}

async fn broadcast_status(app: &Arc<App>, engine: &str, account: &str) {
    let mut reply = json!({ "op": "mcp", "engine": engine, "account": account, "at": crate::platform::clock::now_ms() });
    match status(app, engine, account).await {
        Ok(servers) => reply["servers"] = json!(servers),
        Err(e) => reply["error"] = json!(format!("{e:#}")),
    }
    app.broadcast(reply);
}

async fn status(app: &Arc<App>, engine: &str, account: &str) -> Result<Vec<Value>> {
    if engine == "claude" {
        let rows = probe(app, account).await?.request("status", json!({})).await?;
        let rows = rows.as_array().cloned().unwrap_or_default();
        remember_origins(app, account, &rows);
        return Ok(rows);
    }
    let c = crate::engines::codex::client(app, account).await?;
    let mut rows = Vec::new();
    let mut cursor = Value::Null;
    for _ in 0..20 {
        let page = c.request("mcpServerStatus/list", json!({ "detail": "toolsAndAuthOnly", "cursor": cursor })).await?;
        rows.extend(page["data"].as_array().into_iter().flatten().map(codex_row));
        cursor = page["nextCursor"].clone();
        if cursor.is_null() {
            break;
        }
    }
    match c.request("app/installed", json!({})).await {
        Ok(reply) => {
            let apps = reply["apps"].as_array().cloned().unwrap_or_default();
            let pages = app_pages(&c, &apps).await;
            rows.extend(apps.iter().map(|a| {
                let url = a["id"].as_str().and_then(|id| pages.get(id)).map(String::as_str);
                codex_installed_row(a, url)
            }));
        }
        Err(_) => {
            if let Ok(apps) = c.request("app/list", json!({})).await {
                let usable = apps["data"].as_array().into_iter().flatten().filter(|a| a["isAccessible"].as_bool().unwrap_or(false));
                rows.extend(usable.map(codex_app_row));
            }
        }
    }
    Ok(rows)
}

async fn app_pages(c: &crate::engines::codex::Client, apps: &[Value]) -> HashMap<String, String> {
    let ids: Vec<&str> = apps.iter().filter(|a| !app_ready(a)).filter_map(|a| a["id"].as_str()).collect();
    let mut pages = HashMap::new();
    if ids.is_empty() {
        return pages;
    }
    if let Ok(reply) = c.request("app/read", json!({ "appIds": ids })).await {
        for app in reply["apps"].as_array().into_iter().flatten() {
            if let (Some(id), Some(url)) = (app["id"].as_str(), app["installUrl"].as_str()) {
                if url.starts_with("https://") {
                    pages.insert(id.to_string(), url.to_string());
                }
            }
        }
    }
    pages
}

fn remember_origins(app: &App, account: &str, rows: &[Value]) {
    let found = crate::connectors::domain::scope::origins_of(rows);
    app.mcp.origins.lock().unwrap().entry(account.to_string()).or_default().extend(found);
}

pub(in crate::connectors) fn known_origins(app: &App, account: &str) -> HashMap<String, String> {
    app.mcp.origins.lock().unwrap().get(account).cloned().unwrap_or_default()
}

pub(in crate::connectors) fn may_look_up_origins(app: &App, account: &str, every: Duration) -> bool {
    let mut lookups = app.mcp.origin_lookups.lock().unwrap();
    if lookups.get(account).is_some_and(|at| at.elapsed() < every) {
        return false;
    }
    lookups.insert(account.to_string(), Instant::now());
    true
}

pub(in crate::connectors) async fn claude_origins(app: &Arc<App>, account: &str) -> HashMap<String, String> {
    let _ = status(app, "claude", account).await;
    known_origins(app, account)
}

pub fn auth_state(app: &App, engine: &str, account: &str, server: &str, mut state: Value) {
    state["op"] = json!("mcp.auth");
    state["engine"] = json!(engine);
    state["account"] = json!(account);
    state["server"] = json!(server);
    app.broadcast(state);
}

async fn auth(app: &Arc<App>, engine: &str, account: &str, server: &str) -> Result<()> {
    if engine == "claude" {
        let p = probe(app, account).await?;
        let res = p.request("auth", json!({ "server": server })).await?;
        if res["done"] == true {
            return signed_in(app, engine, account, server).await;
        }
        let url = res["url"].as_str().filter(|u| u.starts_with("https://") || u.starts_with("http://")).context("Claude Code gave no sign-in link")?;
        p.watching.lock().unwrap().insert(server.to_string());
        auth_state(app, engine, account, server, json!({ "state": "open", "url": url, "paste": res["paste"] == true }));
        return Ok(());
    }
    let c = crate::engines::codex::client(app, account).await?;
    let res = c.request("mcpServer/oauth/login", json!({ "name": server })).await?;
    let url = res["authorizationUrl"].as_str().filter(|u| u.starts_with("https://") || u.starts_with("http://")).context("Codex gave no sign-in link")?;
    auth_state(app, engine, account, server, json!({ "state": "open", "url": url, "paste": true }));
    Ok(())
}

async fn callback(app: &Arc<App>, engine: &str, account: &str, server: &str, url: &str) -> Result<()> {
    if engine == "claude" {
        probe(app, account).await?.request("callback", json!({ "server": server, "url": url })).await?;
        return signed_in(app, engine, account, server).await;
    }
    loopback_get(url).await
}

async fn signed_in(app: &Arc<App>, engine: &str, account: &str, server: &str) -> Result<()> {
    auth_state(app, engine, account, server, json!({ "state": "done" }));
    if engine == "claude" {
        if let Some(p) = app.mcp.probes.lock().unwrap().get(account) {
            p.watching.lock().unwrap().remove(server);
        }
        let line = json!({ "type": "mcp_reconnect", "server": server }).to_string();
        for s in app.sessions.lock().unwrap().values() {
            if s.meta.engine == "claude" && s.meta.account == account {
                if let Backend::Claude { tx, .. } = &s.backend {
                    let _ = tx.send(line.clone());
                }
            }
        }
    }
    broadcast_status(app, engine, account).await;
    Ok(())
}

pub fn codex_login_completed(app: &Arc<App>, account: &str, p: &Value) {
    let Some(server) = p["name"].as_str().map(str::to_string) else { return };
    let (app, account) = (app.clone(), account.to_string());
    let ok = p["success"].as_bool().unwrap_or(false);
    let error = p["error"].as_str().unwrap_or("The sign-in failed.").to_string();
    tokio::spawn(async move {
        if ok {
            let _ = signed_in(&app, "codex", &account, &server).await;
        } else {
            auth_state(&app, "codex", &account, &server, json!({ "state": "failed", "error": clip(&error, 500) }));
        }
    });
}

fn probe<'a>(app: &'a Arc<App>, account: &'a str) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<Arc<Probe>>> + Send + 'a>> {
    Box::pin(start_probe(app, account))
}

async fn start_probe(app: &Arc<App>, account: &str) -> Result<Arc<Probe>> {
    let _one = app.mcp.starting.lock().await;
    if let Some(p) = app.mcp.probes.lock().unwrap().get(account) {
        if !p.tx.is_closed() {
            return Ok(p.clone());
        }
    }
    let mut cmd = crate::engines::claude::sidecar_command(app)?;
    let home = std::env::var("HOME").unwrap_or_else(|_| "/".into());
    cmd.arg("connectors").arg(&home).current_dir(&home).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    if let Some(dir) = app.accounts.config_dir("claude", account)? {
        cmd.env(crate::engines::accounts::env_var("claude"), dir);
    }
    let mut child = cmd.spawn().context("could not start the Claude sidecar (is `bun` on PATH?)")?;
    let mut stdin = child.stdin.take().context("sidecar stdin")?;
    let stdout = child.stdout.take().context("sidecar stdout")?;
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    tokio::spawn(async move {
        while let Some(line) = rx.recv().await {
            if stdin.write_all(line.as_bytes()).await.is_err() || stdin.write_all(b"\n").await.is_err() {
                break;
            }
            let _ = stdin.flush().await;
        }
    });
    let (stop, mut stopped) = oneshot::channel::<()>();
    let p = Arc::new(Probe {
        tx,
        pending: Mutex::new(HashMap::new()),
        next: AtomicU64::new(1),
        last_used: Mutex::new(Instant::now()),
        watching: Mutex::new(Default::default()),
        _stop: stop,
    });
    app.mcp.probes.lock().unwrap().insert(account.to_string(), p.clone());

    let (app2, account2, weak) = (app.clone(), account.to_string(), Arc::downgrade(&p));
    tokio::spawn(async move {
        let mut lines = BufReader::new(stdout).lines();
        loop {
            let line = tokio::select! {
                line = lines.next_line() => line,
                _ = &mut stopped => break,
            };
            let Ok(Some(line)) = line else { break };
            let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
            let Some(p) = weak.upgrade() else { break };
            if let Some(id) = msg["id"].as_u64() {
                if let Some(tx) = p.pending.lock().unwrap().remove(&id) {
                    let _ = tx.send(if msg["ok"] == true { Ok(msg["result"].clone()) } else { Err(msg["error"].as_str().unwrap_or("failed").to_string()) });
                }
            } else if msg["type"] == "auth_done" {
                let server = msg["server"].as_str().unwrap_or("").to_string();
                p.watching.lock().unwrap().remove(&server);
                if msg["ok"] == true {
                    let (app, account) = (app2.clone(), account2.clone());
                    tokio::spawn(async move { signed_in(&app, "claude", &account, &server).await });
                } else {
                    let error = msg["error"].as_str().unwrap_or("The sign-in failed.");
                    auth_state(&app2, "claude", &account2, &server, json!({ "state": "failed", "error": clip(error, 500) }));
                }
            }
        }
        let _ = child.kill().await;
        let mut probes = app2.mcp.probes.lock().unwrap();
        if probes.get(&account2).is_some_and(|p| p.tx.is_closed() || weak.ptr_eq(&Arc::downgrade(p))) {
            probes.remove(&account2);
        }
    });

    let (app3, account3, weak) = (app.clone(), account.to_string(), Arc::downgrade(&p));
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(60)).await;
            let Some(p) = weak.upgrade() else { return };
            let idle = p.last_used.lock().unwrap().elapsed() > IDLE && p.watching.lock().unwrap().is_empty();
            if idle {
                drop(p);
                let mut probes = app3.mcp.probes.lock().unwrap();
                if probes.get(&account3).is_some_and(|p| weak.ptr_eq(&Arc::downgrade(p))) {
                    probes.remove(&account3);
                }
                return;
            }
        }
    });
    Ok(p)
}

pub fn forget(app: &App, account: &str) {
    app.mcp.probes.lock().unwrap().remove(account);
}
