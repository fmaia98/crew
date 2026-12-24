use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use anyhow::{bail, Context, Result};
use axum::body::Bytes;
use axum::extract::{ConnectInfo, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use base64::Engine as _;
use reqwest::Url;
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

use crate::app::App;
use crate::connectors::application::mcp::auth_state;
use crate::connectors::domain::held::{is_request, refusal, Connector, NeedsAuth, Refused};
use crate::connectors::domain::mcp::clip;
use crate::connectors::infra::held::{endpoint, initialize, page, random, Bridge, Pending, Reply, Upstream};
use crate::platform::clock::now_ms;

pub const ENGINE: &str = "crew";

const ACCOUNT: &str = crate::shared::account::DEFAULT;

const MAX_CONNECTORS: usize = 100;

const REFRESH_AHEAD_MS: u64 = 60_000;

const CHECK_STEP: Duration = Duration::from_secs(15);

const CHECK: Duration = Duration::from_secs(45);

const CALL_WAIT: Duration = Duration::from_secs(10 * 60);

const NOTE_WAIT: Duration = Duration::from_secs(30);

fn check_new(name: &str, url: &str) -> Result<()> {
    if url.starts_with("http://") {
        crate::connectors::domain::mcp::check_new_server(name, "https://name.check")?;
        if crate::connectors::domain::mcp::loopback_target(url).is_err() || url.len() > 300 {
            bail!("The address must start with https:// (http:// only for a server on this machine, with its port)");
        }
    } else {
        crate::connectors::domain::mcp::check_new_server(name, url)?;
    }
    if name.eq_ignore_ascii_case(crate::agents::agent_tools::SERVER) {
        bail!("That name is taken by Crew's own tools");
    }
    Ok(())
}

fn challenge(verifier: &str) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(ring::digest::digest(&ring::digest::SHA256, verifier.as_bytes()))
}

fn redirect_uri(app: &App) -> String {
    format!("http://127.0.0.1:{}/connector/callback", app.port)
}

fn drop_tokens(app: &Arc<App>, name: &str) {
    let mut dropped = false;
    app.held.update(name, |c| {
        dropped = c.tokens.take().is_some();
    });
    if dropped {
        let app = app.clone();
        tokio::spawn(async move { broadcast_status(&app).await });
    }
}

async fn refresh(app: &Arc<App>, name: &str, stale: &str) -> Result<String> {
    let h = &app.held;
    let lock = h.refreshing.lock().unwrap().entry(name.to_string()).or_default().clone();
    let _one = lock.lock().await;
    let c = h.get(name).ok_or(NeedsAuth)?;
    let tokens = c.tokens.ok_or(NeedsAuth)?;
    if tokens.access != stale {
        return Ok(tokens.access);
    }
    let (Some(refresh), Some(auth), Some(client)) = (tokens.refresh, c.auth, c.client) else {
        drop_tokens(app, name);
        return Err(NeedsAuth.into());
    };
    let form = vec![("grant_type", "refresh_token".to_string()), ("refresh_token", refresh.clone()), ("resource", c.url.clone())];
    match h.token_call(&auth, &client, form).await {
        Ok(mut new) => {
            new.refresh.get_or_insert(refresh);
            let access = new.access.clone();
            h.update(name, |c| c.tokens = Some(new));
            Ok(access)
        }
        Err(e) if e.is::<Refused>() => {
            drop_tokens(app, name);
            Err(NeedsAuth.into())
        }
        Err(e) => Err(e.context("refreshing the sign-in")),
    }
}

async fn call(app: &Arc<App>, name: &str, up: &Upstream, body: &Value, wait: Duration) -> Result<Reply> {
    let h = &app.held;
    let c = h.get(name).ok_or(NeedsAuth)?;
    let token = match &c.tokens {
        Some(t) if t.refresh.is_some() && t.expires_at.is_some_and(|at| at <= now_ms() + REFRESH_AHEAD_MS) => Some(refresh(app, name, &t.access).await?),
        Some(t) => Some(t.access.clone()),
        None => None,
    };
    let reply = h.post(&c.url, token.as_deref(), up, body, wait).await?;
    if reply.status != StatusCode::UNAUTHORIZED {
        return Ok(reply);
    }
    let Some(stale) = token else {
        if c.open {
            h.update(name, |c| c.open = false);
        }
        return Err(NeedsAuth.into());
    };
    let fresh = refresh(app, name, &stale).await?;
    let reply = h.post(&c.url, Some(&fresh), up, body, wait).await?;
    if reply.status == StatusCode::UNAUTHORIZED {
        drop_tokens(app, name);
        return Err(NeedsAuth.into());
    }
    Ok(reply)
}

async fn end_session(app: &Arc<App>, name: &str, up: &Upstream) {
    let (Some(session), Some(c)) = (&up.session, app.held.get(name)) else { return };
    let Ok(url) = endpoint(&c.url, "the connector's address") else { return };
    let mut req = app.held.http().delete(url).header("mcp-session-id", session).timeout(Duration::from_secs(5));
    if let Some(t) = &c.tokens {
        req = req.bearer_auth(&t.access);
    }
    let _ = req.send().await;
}

async fn count_tools(app: &Arc<App>, name: &str) -> Result<u64> {
    let mut up = Upstream::default();
    let answer_of = |reply: &Reply, id: u64| -> Result<Value> {
        if !reply.status.is_success() {
            bail!("the server answered {}", reply.status.as_u16());
        }
        let m = reply.answer(&json!(id)).context("the server did not answer")?;
        if let Some(e) = m.get("error") {
            bail!("{}", clip(e["message"].as_str().unwrap_or("the server refused"), 300));
        }
        Ok(m["result"].clone())
    };
    let reply = call(app, name, &up, &initialize(json!(1)), CHECK_STEP).await?;
    let result = answer_of(&reply, 1)?;
    up.session = reply.session;
    up.version = result["protocolVersion"].as_str().map(str::to_string);
    let _ = call(app, name, &up, &json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }), CHECK_STEP).await;
    let mut tools = 0u64;
    let mut cursor = Value::Null;
    let mut listed = Ok(());
    for page in 0..20u64 {
        let mut params = json!({});
        if !cursor.is_null() {
            params["cursor"] = cursor;
        }
        let body = json!({ "jsonrpc": "2.0", "id": 2 + page, "method": "tools/list", "params": params });
        let result = match call(app, name, &up, &body, CHECK_STEP).await.and_then(|r| answer_of(&r, 2 + page)) {
            Ok(r) => r,
            Err(e) => {
                listed = Err(e);
                break;
            }
        };
        tools += result["tools"].as_array().map_or(0, |l| l.len() as u64);
        cursor = result["nextCursor"].clone();
        if cursor.is_null() {
            break;
        }
    }
    end_session(app, name, &up).await;
    listed?;
    app.held.update(name, |c| {
        c.tools = tools;
        c.open = c.tokens.is_none();
    });
    Ok(tools)
}

async fn row(app: &Arc<App>, c: Connector) -> Value {
    let mut row = json!({ "name": c.name, "status": "needs-auth", "source": ENGINE, "tools": c.tools, "appTools": 0 });
    if let Ok(u) = Url::parse(&c.url) {
        row["origin"] = json!(u.origin().ascii_serialization());
    }
    match tokio::time::timeout(CHECK, count_tools(app, &c.name)).await {
        Ok(Ok(tools)) => {
            row["status"] = json!("connected");
            row["tools"] = json!(tools);
        }
        Ok(Err(e)) if e.is::<NeedsAuth>() => {}
        Ok(Err(e)) => {
            row["status"] = json!("failed");
            row["error"] = json!(clip(&format!("{e:#}"), 500));
        }
        Err(_) => {
            row["status"] = json!("failed");
            row["error"] = json!("It did not answer in time.");
        }
    }
    row
}

async fn broadcast_status(app: &Arc<App>) {
    let rows = futures_util::future::join_all(app.held.all().into_iter().map(|c| row(app, c))).await;
    app.broadcast(json!({ "op": "mcp", "engine": ENGINE, "account": ACCOUNT, "at": now_ms(), "servers": rows }));
}

fn auth_note(app: &App, server: &str, state: Value) {
    auth_state(app, ENGINE, ACCOUNT, server, state);
}

fn auth_failed(app: &App, server: &str, e: &anyhow::Error) {
    auth_note(app, server, json!({ "state": "failed", "error": clip(&format!("{e:#}"), 500) }));
}

fn signed_in(app: &Arc<App>, name: &str) {
    auth_note(app, name, json!({ "state": "done" }));
    let app = app.clone();
    tokio::spawn(async move { broadcast_status(&app).await });
}

pub async fn handle(app: &Arc<App>, msg: &Value) -> Result<()> {
    let field = |key: &str| msg[key].as_str().map(str::trim).filter(|s| !s.is_empty()).with_context(|| format!("missing `{key}`")).map(str::to_string);
    let app = app.clone();
    match msg["op"].as_str().unwrap_or("") {
        "mcp.status" | "mcp.reconnect" => {
            tokio::spawn(async move { broadcast_status(&app).await });
        }
        "mcp.add" => {
            let (name, url) = (field("name")?, field("url")?);
            check_new(&name, &url)?;
            tokio::spawn(async move {
                let added = app.held.edit(|list| -> Result<()> {
                    if list.iter().any(|c| c.name.eq_ignore_ascii_case(&name)) {
                        bail!("Crew already holds a connector named {name}");
                    }
                    if list.len() >= MAX_CONNECTORS {
                        bail!("At most {MAX_CONNECTORS} connectors");
                    }
                    list.push(Connector { name: name.clone(), url, auth: None, client: None, tokens: None, open: false, tools: 0 });
                    Ok(())
                });
                changed(&app, &name, added).await;
            });
        }
        "mcp.remove" => {
            let name = field("server")?;
            tokio::spawn(async move {
                let removed = app.held.edit(|list| -> Result<()> {
                    let before = list.len();
                    list.retain(|c| c.name != name);
                    if list.len() == before {
                        bail!("Crew holds no connector named {name}");
                    }
                    Ok(())
                });
                app.held.keys.lock().unwrap().retain(|_, b| b.connector != name);
                app.held.pending.lock().unwrap().retain(|_, p| p.name != name);
                app.held.refreshing.lock().unwrap().remove(&name);
                changed(&app, &name, removed).await;
            });
        }
        "mcp.auth" => {
            let server = field("server")?;
            tokio::spawn(async move {
                if let Err(e) = auth(&app, &server).await {
                    auth_failed(&app, &server, &e);
                }
            });
        }
        "mcp.callback" => {
            let (server, url) = (field("server")?, field("url")?);
            tokio::spawn(async move {
                match pasted(&app, &server, &url).await {
                    Ok(()) => signed_in(&app, &server),
                    Err(e) => auth_failed(&app, &server, &e),
                }
            });
        }
        other => bail!("unknown op `{other}`"),
    }
    Ok(())
}

async fn changed(app: &Arc<App>, name: &str, result: Result<()>) {
    let mut note = json!({ "op": "mcp.change", "engine": ENGINE, "account": ACCOUNT, "name": name, "state": "done" });
    if let Err(e) = result {
        note["state"] = json!("failed");
        note["error"] = json!(clip(&format!("{e:#}"), 500));
    }
    app.broadcast(note);
    broadcast_status(app).await;
}

async fn auth(app: &Arc<App>, name: &str) -> Result<()> {
    let h = &app.held;
    let c = h.get(name).with_context(|| format!("Crew holds no connector named {name}"))?;
    let Some(auth) = h.discover(&c).await? else {
        h.update(name, |c| c.open = true);
        signed_in(app, name);
        return Ok(());
    };
    let redirect = redirect_uri(app);
    let client = h.registration(&c, &auth, &redirect).await?;
    h.update(name, |c| {
        c.auth = Some(auth.clone());
        c.client = Some(client.clone());
    });
    let (verifier, state) = (random(32)?, random(24)?);
    let mut url = endpoint(&auth.authorization_endpoint, "sign-in page")?;
    {
        let mut q = url.query_pairs_mut();
        q.append_pair("response_type", "code")
            .append_pair("client_id", &client.client_id)
            .append_pair("redirect_uri", &redirect)
            .append_pair("code_challenge", &challenge(&verifier))
            .append_pair("code_challenge_method", "S256")
            .append_pair("state", &state)
            .append_pair("resource", &c.url);
        if !auth.scope.is_empty() {
            q.append_pair("scope", &auth.scope);
        }
    }
    {
        let mut pending = h.pending.lock().unwrap();
        pending.retain(|_, p| p.name != name);
        pending.insert(state, Pending { name: name.to_string(), verifier, redirect, at: now_ms() });
    }
    auth_note(app, name, json!({ "state": "open", "url": url.as_str(), "paste": true }));
    Ok(())
}

async fn exchange(app: &Arc<App>, p: &Pending, code: &str) -> Result<()> {
    let h = &app.held;
    let c = h.get(&p.name).with_context(|| format!("{} was removed", p.name))?;
    let (Some(auth), Some(client)) = (c.auth, c.client) else { bail!("{} has no sign-in in progress. Start it again.", p.name) };
    let form = vec![
        ("grant_type", "authorization_code".to_string()),
        ("code", code.to_string()),
        ("redirect_uri", p.redirect.clone()),
        ("code_verifier", p.verifier.clone()),
        ("resource", c.url.clone()),
    ];
    let tokens = h.token_call(&auth, &client, form).await.context("The sign-in could not be finished")?;
    h.update(&p.name, |c| {
        c.tokens = Some(tokens);
        c.open = false;
    });
    Ok(())
}

async fn finish(app: &Arc<App>, p: &Pending, q: &HashMap<String, String>) -> Result<()> {
    if let Some(error) = q.get("error") {
        let text = q.get("error_description").unwrap_or(error);
        bail!("The sign-in was refused: {}", clip(&text.chars().filter(|c| !c.is_control()).collect::<String>(), 200));
    }
    let code = q.get("code").filter(|c| !c.is_empty()).context("That address has no authorization code")?;
    exchange(app, p, code).await
}

async fn pasted(app: &Arc<App>, server: &str, url: &str) -> Result<()> {
    let u = Url::parse(url).ok().context("Paste the whole address the browser ended on")?;
    let q: HashMap<String, String> = u.query_pairs().into_owned().collect();
    let state = q.get("state").filter(|s| !s.is_empty()).context("That address has no `state`: paste the whole address the browser ended on")?;
    let p = app.held.take_pending(state)?;
    if p.name != server {
        bail!("That address belongs to another connector's sign-in. Start this one again.");
    }
    finish(app, &p, &q).await
}

pub async fn callback(State(app): State<Arc<App>>, ConnectInfo(peer): ConnectInfo<SocketAddr>, Query(q): Query<HashMap<String, String>>) -> Response {
    if !peer.ip().is_loopback() {
        return page(StatusCode::FORBIDDEN, "Not from here", "A sign-in finishes on the machine that runs Crew.");
    }
    let pending = q.get("state").filter(|s| !s.is_empty()).context("That address has no `state`.").and_then(|s| app.held.take_pending(s));
    let p = match pending {
        Ok(p) => p,
        Err(e) => return page(StatusCode::BAD_REQUEST, "Not connected", &format!("{e:#}")),
    };
    match finish(&app, &p, &q).await {
        Ok(()) => {
            signed_in(&app, &p.name);
            page(StatusCode::OK, "Connected", &format!("{} is connected. You can close this tab.", p.name))
        }
        Err(e) => {
            auth_failed(&app, &p.name, &e);
            page(StatusCode::BAD_REQUEST, "Not connected", &clip(&format!("{e:#}"), 500))
        }
    }
}

pub fn launches(app: &App, sid: &str) -> Vec<Value> {
    if crate::shared::private_ids::internal(sid) {
        return Vec::new();
    }
    let Some(base) = app.held.base.lock().unwrap().clone() else { return Vec::new() };
    let Ok(exe) = std::env::current_exe() else { return Vec::new() };
    let scope = crate::connectors::application::scope::of_session(app, sid);
    let mut names: Vec<String> =
        app.held.list.lock().unwrap().iter().filter(|c| c.usable() && scope.as_ref().is_none_or(|s| s.allows(&c.name))).map(|c| c.name.clone()).collect();
    names.sort();
    names
        .into_iter()
        .map(|name| {
            crate::agents::agent_tools::Launch {
                command: exe.to_string_lossy().into_owned(),
                args: vec!["mcp-proxy".into()],
                env: vec![("YARD_CONNECTOR_URL".into(), format!("{base}/connector-proxy")), ("YARD_CONNECTOR_KEY".into(), app.held.key_for(sid, &name))],
            }
            .acp_named(&name)
        })
        .collect()
}

async fn forward(app: &Arc<App>, bridge: &Bridge, msg: &Value) -> Result<Vec<Value>> {
    let name = &bridge.connector;
    let request = is_request(msg);
    let wait = if request { CALL_WAIT } else { NOTE_WAIT };
    let starting = msg["method"] == "initialize";
    let mut up = if starting {
        let fresh = Upstream { init: Some(msg.clone()), ..Default::default() };
        *bridge.upstream.lock().unwrap() = fresh.clone();
        fresh
    } else {
        bridge.upstream.lock().unwrap().clone()
    };
    let mut reply = call(app, name, &up, msg, wait).await?;
    if reply.status == StatusCode::NOT_FOUND && up.session.is_some() && !starting {
        if let Some(mut init) = up.init.clone() {
            init["id"] = json!("crew-reopen");
            up.session = None;
            up.version = None;
            let opened = call(app, name, &up, &init, NOTE_WAIT).await?;
            let version =
                opened.answer(&init["id"]).filter(|_| opened.status.is_success()).map(|m| m["result"]["protocolVersion"].as_str().map(str::to_string));
            if let Some(version) = version {
                up.session = opened.session;
                up.version = version;
                *bridge.upstream.lock().unwrap() = up.clone();
                let _ = call(app, name, &up, &json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }), NOTE_WAIT).await;
                reply = call(app, name, &up, msg, wait).await?;
            }
        }
    }
    if !reply.status.is_success() {
        bail!("{name} answered {}", reply.status.as_u16());
    }
    if starting {
        let mut up = bridge.upstream.lock().unwrap();
        up.session = reply.session.clone();
        up.version = reply.answer(&msg["id"]).and_then(|m| m["result"]["protocolVersion"].as_str()).map(str::to_string);
    }
    if request && reply.answer(&msg["id"]).is_none() {
        bail!("{name} ended its answer early");
    }
    Ok(reply.messages)
}

pub async fn proxy(State(app): State<Arc<App>>, ConnectInfo(peer): ConnectInfo<SocketAddr>, headers: HeaderMap, body: Bytes) -> Response {
    let refuse = |code: StatusCode, why: &str| (code, Json(json!({ "error": why }))).into_response();
    if !peer.ip().is_loopback() || headers.contains_key("origin") {
        return refuse(StatusCode::FORBIDDEN, "connectors answer only local processes");
    }
    let key = headers.get("authorization").and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("Bearer ")).unwrap_or("");
    let Some(bridge) = (!key.is_empty()).then(|| app.held.keys.lock().unwrap().get(key).cloned()).flatten() else {
        return refuse(StatusCode::UNAUTHORIZED, "unknown key");
    };
    let Ok(msg) = serde_json::from_slice::<Value>(&body) else {
        return refuse(StatusCode::BAD_REQUEST, "expected JSON");
    };
    let answer = |messages: Vec<Value>| Json(json!({ "messages": messages })).into_response();
    if msg["crew"] == "close" {
        let up = std::mem::take(&mut *bridge.upstream.lock().unwrap());
        end_session(&app, &bridge.connector, &Upstream { init: None, ..up }).await;
        return answer(Vec::new());
    }
    let name = &bridge.connector;
    let allowed = app.meta(&bridge.sid).is_some() && crate::connectors::application::scope::of_session(&app, &bridge.sid).is_none_or(|s| s.allows(name));
    if !allowed {
        return answer(refusal(&msg, &format!("{name} is not available to this conversation.")));
    }
    match forward(&app, &bridge, &msg).await {
        Ok(messages) => answer(messages),
        Err(e) if e.is::<NeedsAuth>() => answer(refusal(&msg, &format!("{name} needs a sign-in: open Connectors in Crew and connect it again."))),
        Err(e) => answer(refusal(&msg, &format!("{name} did not answer: {}", clip(&format!("{e:#}"), 300)))),
    }
}

pub async fn serve_stdio() -> Result<()> {
    let url = std::env::var("YARD_CONNECTOR_URL").context("YARD_CONNECTOR_URL is not set")?;
    let key = std::env::var("YARD_CONNECTOR_KEY").context("YARD_CONNECTOR_KEY is not set")?;
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<Value>();
    let writer = tokio::spawn(async move {
        let mut out = tokio::io::stdout();
        while let Some(msg) = rx.recv().await {
            if out.write_all(format!("{msg}\n").as_bytes()).await.is_err() || out.flush().await.is_err() {
                break;
            }
        }
    });
    async fn pass(url: &str, key: &str, msg: &Value, tx: &tokio::sync::mpsc::UnboundedSender<Value>) {
        match crate::agents::agent_tools::post(url, key, msg, CALL_WAIT + Duration::from_secs(30)).await {
            Ok(v) => {
                for m in v["messages"].as_array().into_iter().flatten() {
                    let _ = tx.send(m.clone());
                }
            }
            Err(e) => {
                for m in refusal(msg, &format!("Crew did not answer: {e:#}")) {
                    let _ = tx.send(m);
                }
            }
        }
    }
    let mut calls = tokio::task::JoinSet::new();
    let mut lines = BufReader::new(tokio::io::stdin()).lines();
    while let Some(line) = lines.next_line().await? {
        let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
        if is_request(&msg) && msg["method"] != "initialize" {
            let (url, key, tx) = (url.clone(), key.clone(), tx.clone());
            calls.spawn(async move { pass(&url, &key, &msg, &tx).await });
        } else {
            pass(&url, &key, &msg, &tx).await;
        }
    }
    while calls.join_next().await.is_some() {}
    drop(tx);
    let _ = writer.await;
    let _ = crate::agents::agent_tools::post(&url, &key, &json!({ "crew": "close" }), Duration::from_secs(5)).await;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn added_connectors_are_https_or_local_with_a_port() {
        assert!(check_new("linear", "https://mcp.linear.app/mcp").is_ok());
        assert!(check_new("local", "http://127.0.0.1:8080/mcp").is_ok());
        assert!(check_new("local", "http://127.0.0.1/mcp").is_err());
        assert!(check_new("far", "http://mcp.example.com:80/mcp").is_err());
        assert!(check_new("bad name", "https://mcp.linear.app/mcp").is_err());
        assert!(check_new("bad name", "http://127.0.0.1:8080/mcp").is_err());
        assert!(check_new("Crew", "https://mcp.linear.app/mcp").is_err());
    }

    #[test]
    fn pkce_is_s256() {
        assert_eq!(challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
        assert_ne!(random(32).unwrap(), random(32).unwrap());
        assert_eq!(random(32).unwrap().len(), 43);
    }
}
