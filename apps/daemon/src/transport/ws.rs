use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use anyhow::{bail, Context, Result};
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio::sync::{broadcast, mpsc};

use crate::app::App;
use crate::notifications::notify;
use crate::platform::web_origins::allowed_origins;
use crate::sessions::{check_service_tier, create_session, delete_session, PERMISSIONS, SESSION_TITLE_LIMIT};
use crate::shared::fields::{account_field, str_field};
use crate::shared::replies::error_value;

pub async fn handler(ws: WebSocketUpgrade, headers: HeaderMap, State(app): State<Arc<App>>) -> Response {
    let origin = headers.get("origin").and_then(|v| v.to_str().ok()).unwrap_or("none");
    if !origin_ok(&headers, app.port) {
        eprintln!("yardd: refused client, origin {origin}");
        return (StatusCode::FORBIDDEN, "origin not allowed").into_response();
    }
    let agent = headers.get("user-agent").and_then(|v| v.to_str().ok()).unwrap_or("none");
    eprintln!("yardd: client connected, origin {origin}, agent {agent}");
    let browser = headers.contains_key("origin");
    ws.max_message_size(crate::sessions::attachments::WS_MAX_MESSAGE)
        .max_frame_size(crate::sessions::attachments::WS_MAX_MESSAGE)
        .on_upgrade(move |socket| client(socket, app, browser))
}

fn origin_ok(headers: &HeaderMap, port: u16) -> bool {
    let Some(origin) = headers.get("origin").and_then(|v| v.to_str().ok()) else {
        return true;
    };
    let origin = origin.trim_end_matches('/');
    if origin == format!("http://127.0.0.1:{port}") || origin == format!("http://localhost:{port}") {
        return true;
    }
    if origin == "tauri://localhost" || origin == "http://tauri.localhost" {
        return true;
    }
    allowed_origins().iter().any(|o| o == origin)
}

async fn client(socket: WebSocket, app: Arc<App>, browser: bool) {
    let (mut sink, mut stream) = socket.split();
    let mut rx = app.tx.subscribe();
    let (direct, mut direct_rx) = mpsc::unbounded_channel::<String>();
    if sink.send(Message::Text(app.snapshot().to_string())).await.is_err() {
        return;
    }
    let mut pipes: HashMap<String, crate::hosts::remote::Pipe> = HashMap::new();
    let mut host_ids = app.remotes.ids();
    let ids = host_ids.borrow_and_update().clone();
    crate::hosts::remote::sync_pipes(&app, &mut pipes, &ids, &direct);
    let (serial, mut serial_rx) = mpsc::unbounded_channel::<Value>();
    {
        let app = app.clone();
        let direct = direct.clone();
        tokio::spawn(async move {
            while let Some(msg) = serial_rx.recv().await {
                if let Err(e) = handle(&app, &direct, &msg).await {
                    let _ = direct.send(error_reply(&msg, &e));
                }
            }
        });
    }

    let (ordered, mut ordered_rx) = mpsc::unbounded_channel::<Value>();
    {
        let app = app.clone();
        let direct = direct.clone();
        tokio::spawn(async move {
            while let Some(msg) = ordered_rx.recv().await {
                if let Err(e) = in_order(&app, &direct, &msg) {
                    let _ = direct.send(error_reply(&msg, &e));
                }
            }
        });
    }

    let mut phone: Option<String> = None;

    loop {
        tokio::select! {
            msg = rx.recv() => match msg {
                Ok(text) => {
                    if sink.send(Message::Text(text)).await.is_err() { break; }
                }
                Err(broadcast::error::RecvError::Lagged(_)) => {
                    if sink.send(Message::Text(app.snapshot().to_string())).await.is_err() { break; }
                }
                Err(broadcast::error::RecvError::Closed) => break,
            },
            Some(text) = direct_rx.recv() => {
                if sink.send(Message::Text(text)).await.is_err() { break; }
            }
            Ok(()) = host_ids.changed() => {
                let ids = host_ids.borrow_and_update().clone();
                crate::hosts::remote::sync_pipes(&app, &mut pipes, &ids, &direct);
            }
            incoming = stream.next() => match incoming {
                Some(Ok(Message::Text(text))) => {
                    let msg: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
                    if browser && !msg["op"].as_str().is_none_or(|op| crate::agents::window_may_send(op) && !crate::sessions::handoff::internal(&msg)) {
                        let _ = direct.send(error_reply(&msg, &anyhow::anyhow!("only another Crew may ask for that")));
                        continue;
                    }
                    if msg["op"] == "mobile.push" {
                        let enabled = app.mobile.push.as_ref().filter(|_| phone.is_some())
                            .and_then(|push| push.register(&msg).ok());
                        let reply = match enabled {
                            Some(enabled) => json!({"op":"mobile.push", "enabled":enabled}),
                            None => json!({"op":"error","for":"mobile.push","message":"Could not register this phone for push."}),
                        };
                        let _ = direct.send(reply.to_string());
                        continue;
                    }
                    let host = if crate::slack::is_access_approval(&msg) { crate::slack::approval_host(&app, &msg) } else { crate::hosts::remote::route(&msg) };
                    if let Some(host) = host.filter(|h| !crate::agents::moves_away(&msg, h)) {
                        let sent = match crate::agents::refusal(&app, &msg, &host) {
                            Some(why) => Err(anyhow::anyhow!(why)),
                            None => match pipes.get(&host) {
                                Some(pipe) => pipe.send(msg.clone()),
                                None => Err(anyhow::anyhow!("no such host")),
                            },
                        };
                        if let Err(e) = sent {
                            if msg["op"] != "agent.seen" {
                                let _ = direct.send(crate::hosts::remote::error_for(&host, &msg, &e));
                            }
                        }
                        continue;
                    }
                    if msg["op"] == "mobile.connected" {
                        if phone.is_none() {
                            match app.mobile.connected(msg["device"].as_str()) {
                                Ok(name) => phone = Some(name),
                                Err(e) => { let _ = direct.send(error_reply(&msg, &e)); }
                            }
                            app.broadcast(json!({ "op": "mobile.status", "mobile": app.mobile.status() }));
                        }
                        continue;
                    }
                    if matches!(msg["op"].as_str(), Some("term.input" | "term.resize" | "agent.hosted.owner")) {
                        let _ = serial.send(msg);
                        continue;
                    }
                    if msg["op"].as_str().is_some_and(|op| IN_ORDER.contains(&op)) {
                        let _ = ordered.send(msg);
                        continue;
                    }
                    let app = app.clone();
                    let direct = direct.clone();
                    tokio::spawn(async move {
                        if let Err(e) = handle(&app, &direct, &msg).await {
                            let _ = direct.send(error_reply(&msg, &e));
                        }
                    });
                }
                Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                _ => {}
            }
        }
    }
    app.tools.conn_closed(&direct);
    if let Some(name) = phone {
        app.mobile.disconnected(&name);
        app.broadcast(json!({ "op": "mobile.status", "mobile": app.mobile.status() }));
    }
}

const IN_ORDER: [&str; 12] = [
    "session.send",
    "artifact.get",
    "artifact.edit",
    "connector.resolve",
    "session.unqueue",
    "session.steer",
    "session.setModel",
    "session.setServiceTier",
    "session.setPermission",
    "session.rename",
    "session.link",
    "session.update",
];

fn send(app: &Arc<App>, msg: &Value) -> Result<()> {
    let sid = str_field(msg, "sessionId")?;
    let text = msg["text"].as_str().unwrap_or("").trim();
    let files = crate::sessions::attachments::resolve(&msg["attachments"])?;
    if text.is_empty() && files.is_empty() {
        bail!("the message is empty");
    }
    let origin = app
        .meta(sid)
        .and_then(|meta| meta.agent)
        .and_then(|id| app.agents.get(&id))
        .filter(|agent| agent.chat.as_deref() == Some(sid))
        .and_then(|agent| crate::slack::owner_dm_origin(app, &agent.id, text));
    let next = crate::sessions::take_message(app, sid, text, &files, origin.as_ref())?;
    if !matches!(next, crate::sessions::Taken::Done) {
        let (app, sid) = (app.clone(), sid.to_string());
        tokio::spawn(async move { crate::sessions::follow_up(&app, &sid, next).await });
    }
    Ok(())
}

pub(crate) fn error_reply(msg: &Value, e: &anyhow::Error) -> String {
    error_value(msg, e).to_string()
}

fn answers_of(msg: &Value) -> Result<Option<Value>> {
    let Some(answers) = msg.get("answers").filter(|a| !a.is_null()) else { return Ok(None) };
    let map = answers.as_object().context("answers must map each question to its answer")?;
    anyhow::ensure!(map.len() <= 4, "answers: at most four questions");
    for (q, a) in map {
        let a = a.as_str().with_context(|| format!("answers: the answer to \"{}\" must be text", q.chars().take(80).collect::<String>()))?;
        anyhow::ensure!(q.len() <= 4_000 && a.len() <= 10_000, "answers: too long");
    }
    Ok(Some(answers.clone()))
}

fn dim(msg: &Value, key: &str, fallback: u16) -> u16 {
    msg[key].as_u64().and_then(|n| u16::try_from(n).ok()).unwrap_or(fallback)
}

fn list_dirs(path: &str) -> Result<Vec<Value>> {
    let dir = Path::new(path);
    if !dir.is_absolute() {
        bail!("{path} is not an absolute path");
    }
    let mut dirs: Vec<(String, bool)> = std::fs::read_dir(dir)
        .with_context(|| format!("cannot read {path}"))?
        .filter_map(|entry| {
            let entry = entry.ok()?;
            let full = entry.path();
            if !full.is_dir() {
                return None;
            }
            let name = entry.file_name().into_string().ok()?;
            Some((name, full.join(".git").exists()))
        })
        .collect();
    dirs.sort_by_key(|(name, _)| name.to_lowercase());
    dirs.truncate(2000);
    Ok(dirs.into_iter().map(|(name, git)| json!({ "name": name, "git": git })).collect())
}

enum Unlistable {
    Missing(String),
    File(String),
}

fn first_unlistable(path: &str) -> Option<Unlistable> {
    let path = Path::new(path);
    if !path.is_absolute() {
        return None;
    }
    let mut prefix = PathBuf::new();
    for part in path.components() {
        prefix.push(part);
        let named = || prefix.to_string_lossy().into_owned();
        match std::fs::metadata(&prefix) {
            Ok(meta) if meta.is_dir() => {}
            Ok(_) => return Some(Unlistable::File(named())),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Some(Unlistable::Missing(named())),
            Err(_) => return None,
        }
    }
    None
}

async fn handle(app: &Arc<App>, direct: &mpsc::UnboundedSender<String>, msg: &Value) -> Result<()> {
    not_private(msg)?;
    if crate::slack::is_access_approval(msg) {
        return crate::slack::approve_access(app, msg).await;
    }
    if msg["op"].as_str().is_some_and(|op| op.starts_with("slack.")) {
        return crate::slack::handle(app, direct, msg).await;
    }
    if msg["op"].as_str().is_some_and(|op| op.starts_with("agent.")) {
        return crate::agents::handle(app, direct, msg).await;
    }
    if msg["op"].as_str().is_some_and(|op| op.starts_with("pr.")) {
        return crate::workspace::pr::handle(app, direct, msg).await;
    }
    if msg["op"] == "session.handoff" {
        return crate::sessions::handoff::handle(app, direct, msg).await;
    }
    if msg["op"].as_str().is_some_and(|op| op.starts_with("mcp.")) {
        return crate::connectors::mcp::handle(app, msg).await;
    }
    if msg["op"].as_str().is_some_and(|op| op.starts_with("design.")) {
        return crate::design::handle(app, direct, msg).await;
    }
    if msg["op"].as_str().is_some_and(|op| op.starts_with("widget.")) {
        return crate::connectors::widgets::handle(app, direct, msg).await;
    }
    if matches!(msg["op"].as_str(), Some("claude.sessions" | "session.import")) {
        return crate::sessions::import::handle(app, direct, msg).await;
    }
    match msg["op"].as_str().unwrap_or("") {
        "mermaid.openFile" => crate::artifacts::mermaid::open_file(app, direct, msg)?,
        "markdown.open" | "markdown.get" | "markdown.save" => crate::artifacts::markdown_file::handle(app, direct, msg)?,
        "mermaid.toBoard" => crate::artifacts::mermaid::to_board(app, direct, msg)?,
        "session.create" => {
            create_session(app, Some(direct), msg, None, None, None, None, None).await?;
        }
        "skills.list" => {
            let cwd = msg["cwd"].as_str().unwrap_or("").to_string();
            let skills = tokio::task::spawn_blocking(move || crate::engines::skills::list(&cwd)).await?;
            let _ = direct.send(json!({ "op": "skills.list", "skills": skills, "ref": msg["ref"] }).to_string());
        }
        "git.branches" => {
            let cwd = str_field(msg, "cwd")?;
            let reply = if !Path::new(cwd).is_dir() {
                json!({ "op": "git.branches", "cwd": cwd, "missing": true })
            } else {
                match crate::workspace::git::branches(cwd).await {
                    Ok(mut v) => {
                        v["op"] = json!("git.branches");
                        v["cwd"] = json!(cwd);
                        v
                    }
                    Err(e) => json!({ "op": "git.branches", "cwd": cwd, "error": format!("{e:#}") }),
                }
            };
            let _ = direct.send(reply.to_string());
        }
        "usage.refresh" => {
            let account = account_field(msg);
            match str_field(msg, "engine")? {
                "claude" => crate::engines::claude::refresh_usage(app, account, true).await?,
                "codex" => crate::engines::codex::refresh_usage(app, account).await?,
                "grok" => crate::engines::grok::refresh_usage(app, account).await?,
                "opencode" => crate::engines::opencode::refresh_usage(app, account).await?,
                "antigravity" => crate::engines::google::refresh_usage(app, account).await?,
                _ => bail!("this engine does not report subscription limits"),
            }
            let _ = direct.send(json!({ "op": "usage.refreshed", "ref": msg["ref"] }).to_string());
        }
        "usage.reset" => {
            let account = account_field(msg);
            let id = msg["id"].as_str().filter(|s| !s.is_empty());
            let mut answer = match str_field(msg, "engine")? {
                "claude" => crate::engines::claude::reset(app, account, id.context("which reset to use")?).await?,
                "codex" => crate::engines::codex::reset(app, account, id).await?,
                _ => bail!("this engine has no limit resets"),
            };
            answer["op"] = json!("usage.resetDone");
            answer["ref"] = msg["ref"].clone();
            let _ = direct.send(answer.to_string());
        }
        "engines.status" => {
            let app = app.clone();
            tokio::spawn(async move { app.broadcast(crate::engines::login::status(&app).await) });
        }
        "login.start" => {
            let engine = str_field(msg, "engine")?;
            let account = account_field(msg);
            if let Err(e) = crate::engines::login::start(app, engine, account).await {
                app.broadcast(json!({ "op": "login", "engine": engine, "account": account, "state": "failed", "error": format!("{e:#}") }));
            }
        }
        "login.code" => crate::engines::login::code(app, str_field(msg, "engine")?, account_field(msg), str_field(msg, "code")?).await?,
        "login.choose" => {
            let account = account_field(msg);
            app.accounts.check("opencode", account)?;
            let index = msg["method"].as_u64().context("missing `method`")?;
            if let Err(e) = crate::engines::opencode::choose(app, account, str_field(msg, "provider")?, index).await {
                app.broadcast(json!({ "op": "login", "engine": "opencode", "account": account, "state": "failed", "error": format!("{e:#}") }));
            }
        }
        "login.cancel" => crate::engines::login::cancel(app, str_field(msg, "engine")?, account_field(msg)).await?,
        "account.add" => {
            let engine = str_field(msg, "engine")?;
            let added = app.accounts.add(app.id("a"), engine, str_field(msg, "name")?)?;
            if engine == "claude" {
                crate::engines::claude::refresh_usage_soon(app, &added.id);
                crate::engines::claude::refresh_models_soon(app, &added.id);
            }
            if engine == "grok" {
                crate::engines::grok::refresh_usage_soon(app, &added.id);
            }
            app.broadcast_accounts();
            let app = app.clone();
            tokio::spawn(async move { app.broadcast(crate::engines::login::status(&app).await) });
        }
        "account.remove" => {
            let id = str_field(msg, "id")?;
            let used: Vec<(String, bool)> =
                app.sessions.lock().unwrap().values().filter(|s| s.meta.account == id).map(|s| (s.meta.title.clone(), s.meta.archived)).collect();
            if !used.is_empty() {
                bail!(crate::engines::accounts::in_use(&used));
            }
            let found = app.accounts.all().into_iter().find(|a| a.id == id).context("no such account")?;
            crate::engines::login::cancel(app, &found.engine, id).await?;
            let removed = app.accounts.remove(id)?;
            crate::connectors::mcp::forget(app, &removed.id);
            let gone = app.codex.lock().unwrap().remove(&removed.id);
            if let Some(client) = gone.and_then(|cell| cell.get().cloned()) {
                client.shutdown();
            }
            app.guard.clear_codex_server(&removed.id);
            crate::engines::claude::publish_models(app);
            let agent = app.acp.lock().unwrap().remove(&crate::engines::acp::key(&removed.engine, &removed.id));
            if let Some(client) = agent.and_then(|cell| cell.get().cloned()) {
                client.shutdown();
            }
            app.broadcast_accounts();
            let app = app.clone();
            tokio::spawn(async move { app.broadcast(crate::engines::login::status(&app).await) });
        }
        "fs.dirs" => {
            let path = str_field(msg, "path")?;
            let reply = match list_dirs(path) {
                Ok(dirs) => json!({ "op": "fs.dirs", "path": path, "dirs": dirs }),
                Err(e) => match first_unlistable(path) {
                    Some(Unlistable::Missing(missing)) => json!({ "op": "fs.dirs", "path": path, "missing": missing }),
                    Some(Unlistable::File(file)) => json!({ "op": "fs.dirs", "path": path, "file": file }),
                    None => json!({ "op": "fs.dirs", "path": path, "error": format!("{e:#}") }),
                },
            };
            let _ = direct.send(reply.to_string());
        }
        "attach.put" => {
            let mut reply = match crate::sessions::attachments::put(app, msg) {
                Ok(attachment) => json!({ "op": "attach.stored", "attachment": attachment }),
                Err(e) => json!({ "op": "attach.stored", "error": format!("{e:#}") }),
            };
            reply["ref"] = msg["ref"].clone();
            let _ = direct.send(reply.to_string());
        }
        "voice.transcribe" => {
            let out = direct.clone();
            crate::voice::handle(msg, move |reply| {
                let _ = out.send(reply.to_string());
            });
        }
        "voice.status" | "voice.configure" | "voice.model.get" => {
            let done = match msg["op"].as_str() {
                Some("voice.configure") => crate::voice::configure(msg),
                Some("voice.model.get") => crate::voice::download(msg),
                _ => Ok(()),
            };
            let mut reply = json!({ "op": "voice.status", "voice": crate::voice::status() });
            if let Err(e) = done {
                reply["error"] = json!(format!("{e:#}"));
            }
            reply["ref"] = msg["ref"].clone();
            let _ = direct.send(reply.to_string());
        }
        "attach.get" => {
            let sid = str_field(msg, "sessionId")?;
            let id = str_field(msg, "id")?;
            let mut reply = crate::sessions::attachments::get(app, sid, id)
                .unwrap_or_else(|e| json!({ "op": "attach.data", "sessionId": sid, "id": id, "error": format!("{e:#}") }));
            reply["ref"] = msg["ref"].clone();
            let _ = direct.send(reply.to_string());
        }
        "file.get" => {
            let sid = str_field(msg, "sessionId")?;
            let path = str_field(msg, "path")?;
            let mut reply = crate::workspace::files::get(app, sid, path)
                .unwrap_or_else(|e| json!({ "op": "file.data", "sessionId": sid, "path": path, "error": format!("{e:#}") }));
            reply["ref"] = msg["ref"].clone();
            let _ = direct.send(reply.to_string());
        }
        "session.open" => {
            let sid = str_field(msg, "sessionId")?;
            let turns = msg["recentTurns"].as_u64().and_then(|n| usize::try_from(n).ok());
            let _ = direct.send(app.recent_history(sid, turns).to_string());
        }
        op if IN_ORDER.contains(&op) => in_order(app, direct, msg)?,
        "session.interrupt" => {
            let sid = str_field(msg, "sessionId")?;
            if app.meta(sid).is_some_and(|m| m.slack_access.is_some()) {
                bail!("Use Deny on the Slack access card to decline this request.");
            }
            let items = app.take_all_queued(sid, |_| true);
            let (theirs, items): (Vec<Value>, Vec<Value>) =
                items.into_iter().partition(|i| crate::sessions::origins::is_tagged(Some(&i["origin"])) && i["origin"]["fromCrew"] != true);
            if !theirs.is_empty() {
                let origins = theirs.iter().map(|i| i["origin"].clone()).collect();
                app.owe(crate::sessions::origins::Owed { sid: sid.to_string(), origins, status: "unread".into(), text: String::new() });
            }
            if !items.is_empty() {
                let (text, files) = crate::sessions::combine(&items);
                let _ = direct.send(json!({ "op": "queue.returned", "sessionId": sid, "text": text, "attachments": files }).to_string());
            }
            crate::sessions::interrupt(app, sid).await?;
        }
        "session.approve" => {
            let sid = str_field(msg, "sessionId")?;
            let request_id = str_field(msg, "requestId")?;
            let decision = str_field(msg, "decision")?;
            let answers = answers_of(msg)?;
            crate::sessions::approve(app, sid, request_id, decision, answers.as_ref()).await?;
        }
        "session.startNow" => {
            let sid = str_field(msg, "sessionId")?;
            app.meta(sid).context("no such session")?;
            if !app.guard.take(sid) {
                bail!("this session is not queued");
            }
            crate::sessions::start_queued(app, sid).await;
        }
        "session.delete" => {
            let sid = str_field(msg, "sessionId")?;
            let meta = app.meta(sid).context("no such session")?;
            if !msg["removeWorktree"].as_bool().unwrap_or(false) {
                delete_session(app, sid, &meta).await;
                return Ok(());
            }
            let (Some(branch), Some(repo)) = (meta.branch.clone(), meta.repo.clone()) else {
                bail!("this session has no worktree that yardd made");
            };
            let refused = || format!("\"{}\" was not deleted", meta.title);
            let top = crate::workspace::git::removable_worktree(&meta.cwd, &repo).await.with_context(refused)?;
            let real = |p: &str| std::fs::canonicalize(p).unwrap_or_else(|_| p.into());
            let top_real = real(&top);
            let others = app.sessions.lock().unwrap().values().filter(|s| s.meta.id != sid && real(&s.meta.cwd).starts_with(&top_real)).count();
            if others > 0 {
                bail!("{}: another session still uses its worktree. Delete that one first, or keep the worktree.", refused());
            }
            delete_session(app, sid, &meta).await;
            let removed = crate::workspace::git::remove_worktree(&repo, &top, &branch).await;
            let _ = direct.send(
                json!({
                    "op": "worktree.removed",
                    "sessionId": sid,
                    "branchDeleted": removed.branch_deleted,
                    "message": removed.message,
                })
                .to_string(),
            );
        }
        "changes.get" => {
            let sid = str_field(msg, "sessionId")?;
            let meta = app.meta(sid).context("no such session")?;
            let changes = match crate::workspace::git::changes(&meta.cwd).await {
                Ok(c) => c,
                Err(e) => json!({ "error": format!("{e:#}") }),
            };
            let _ = direct.send(json!({ "op": "changes", "sessionId": sid, "changes": changes }).to_string());
        }
        "session.procs" => {
            let sid = str_field(msg, "sessionId")?;
            app.meta(sid).context("no such session")?;
            let _ = direct.send(json!({ "op": "session.procs", "sessionId": sid, "procs": app.guard.procs(sid) }).to_string());
        }
        "session.kill" => {
            let sid = str_field(msg, "sessionId")?;
            app.meta(sid).context("no such session")?;
            let pid = msg["pid"].as_u64().and_then(|p| u32::try_from(p).ok()).context("missing `pid`")?;
            let signal = str_field(msg, "signal")?;
            let sig = crate::hosts::guard::Sig::parse(signal).with_context(|| format!("unknown signal `{signal}`: term or kill"))?;
            let tree = msg["tree"].as_bool().unwrap_or(false);
            let mut reply = crate::hosts::guard::kill(app, sid, pid, msg["start"].as_u64(), sig, tree).await;
            if !msg["ref"].is_null() {
                reply["ref"] = msg["ref"].clone();
            }
            let _ = direct.send(reply.to_string());
        }
        "term.open" => {
            let sid = str_field(msg, "sessionId")?;
            let opened = crate::workspace::pty::open(app, sid, dim(msg, "cols", 80), dim(msg, "rows", 24)).await?;
            let _ = direct.send(opened.to_string());
        }
        "term.new" => {
            let sid = str_field(msg, "sessionId")?;
            let opened = crate::workspace::pty::new(app, sid, dim(msg, "cols", 80), dim(msg, "rows", 24)).await?;
            let _ = direct.send(opened.to_string());
        }
        "term.attach" => {
            let opened = crate::workspace::pty::attach(app, str_field(msg, "termId")?, dim(msg, "cols", 80), dim(msg, "rows", 24))?;
            let _ = direct.send(opened.to_string());
        }
        "term.list" => {
            let sid = str_field(msg, "sessionId")?;
            app.meta(sid).context("no such session")?;
            let _ = direct.send(crate::workspace::pty::list(app, sid).to_string());
        }
        "term.input" => crate::workspace::pty::input(app, str_field(msg, "termId")?, str_field(msg, "data")?)?,
        "term.resize" => crate::workspace::pty::resize(app, str_field(msg, "termId")?, dim(msg, "cols", 80), dim(msg, "rows", 24))?,
        "term.close" => crate::workspace::pty::close(app, str_field(msg, "termId")?)?,
        op if op.starts_with("automation.") => crate::automations::handle(app, direct, msg).await?,
        "host.pressure" => {
            let limit = msg["limit"].as_u64().unwrap_or(20).clamp(1, 100) as usize;
            let (episodes, more) = app.pressure.page(msg["before"].as_u64(), limit);
            let mut reply = json!({ "op": "host.pressure", "episodes": episodes, "more": more });
            if !msg["ref"].is_null() {
                reply["ref"] = msg["ref"].clone();
            }
            let _ = direct.send(reply.to_string());
        }
        "host.add" => crate::hosts::remote::add(app, msg)?,
        "host.remove" => crate::hosts::remote::remove(app, str_field(msg, "hostId")?)?,
        "host.install" => crate::hosts::remote::install(app, str_field(msg, "hostId")?)?,
        "notify" => {
            let windows = notify(app, msg)?;
            let _ = direct.send(json!({ "op": "notify.sent", "windows": windows }).to_string());
        }
        other => bail!("unknown op `{other}`"),
    }
    Ok(())
}

fn not_private(msg: &Value) -> Result<()> {
    if msg["sessionId"].as_str().is_some_and(crate::shared::private_ids::internal) {
        bail!("that engine thread is private to yardd");
    }
    Ok(())
}

fn in_order(app: &Arc<App>, direct: &mpsc::UnboundedSender<String>, msg: &Value) -> Result<()> {
    not_private(msg)?;
    match msg["op"].as_str().unwrap_or("") {
        "session.send" => send(app, msg)?,
        "artifact.get" | "artifact.edit" => crate::artifacts::handle(app, direct, msg)?,
        "connector.resolve" => {
            if let Some(next) = crate::agents::agent_tools::resolve_connector(app, msg)? {
                if !matches!(next, crate::sessions::Taken::Done) {
                    let (app, sid) = (app.clone(), str_field(msg, "sessionId")?.to_string());
                    tokio::spawn(async move { crate::sessions::follow_up(&app, &sid, next).await });
                }
            }
        }
        "session.unqueue" => {
            let sid = str_field(msg, "sessionId")?;
            let item = app.take_queued(sid, str_field(msg, "id")?, false);
            if let Some(item) = item.filter(|_| msg["drop"] != true) {
                let _ = direct.send(
                    json!({ "op": "queue.returned", "sessionId": sid, "id": item["id"], "text": item["text"], "attachments": item["attachments"] }).to_string(),
                );
            }
        }
        "session.steer" => {
            let sid = str_field(msg, "sessionId")?;
            let id = str_field(msg, "id")?;
            app.meta(sid).context("no such session")?;
            app.steer_queued(sid, id);
        }
        "session.setModel" => {
            let sid = str_field(msg, "sessionId")?;
            let model = str_field(msg, "model")?;
            let effort = str_field(msg, "effort")?;
            let meta = app.meta(sid).context("no such session")?;
            let clear_tier = meta.service_tier.as_deref().is_some_and(|tier| !crate::engines::codex::supports_service_tier(app, model, tier));
            if meta.engine == "claude" && meta.model != model && meta.status != "queued" {
                crate::engines::claude::set_model(app, sid, model)?;
            }
            app.update_meta(sid, |m| {
                m.model = model.to_string();
                m.effort = effort.to_string();
                if clear_tier {
                    m.service_tier = None;
                }
            });
        }
        "session.setServiceTier" => {
            let sid = str_field(msg, "sessionId")?;
            let tier = str_field(msg, "serviceTier")?;
            let meta = app.meta(sid).context("no such session")?;
            check_service_tier(app, &meta.engine, &meta.model, tier)?;
            app.update_meta(sid, |m| {
                if m.model == meta.model {
                    m.service_tier = Some(tier.to_string());
                }
            });
        }
        "session.setPermission" => {
            let sid = str_field(msg, "sessionId")?;
            let permission = str_field(msg, "permission")?;
            if !PERMISSIONS.contains(&permission) {
                bail!("unknown permission mode {permission}");
            }
            let meta = app.meta(sid).context("no such session")?;
            if permission != "plan" && crate::engines::private::restricted(app, sid) {
                bail!("The host agent only reads: its chats stay in Plan only.");
            }
            if meta.engine == "claude" && meta.status != "queued" {
                crate::engines::claude::set_permission(app, sid, &crate::sessions::origins::turn_permission(permission, &meta.answering))?;
            }
            app.update_meta(sid, |m| m.permission = permission.to_string());
        }
        "session.rename" => {
            let sid = str_field(msg, "sessionId")?;
            let title = str_field(msg, "title")?.trim();
            if title.is_empty() || title.chars().count() > SESSION_TITLE_LIMIT || title.chars().any(|c| c.is_control() || matches!(c, '\u{2028}' | '\u{2029}'))
            {
                bail!("Enter a session name on one line with 1 to {SESSION_TITLE_LIMIT} characters.");
            }
            if !app.update_meta(sid, |m| {
                m.title = title.to_string();
                m.title_source = Some("user".into());
            }) {
                bail!("no such session");
            }
            if !msg["ref"].is_null() {
                let _ = direct.send(json!({ "op": "session.renamed", "ref": msg["ref"] }).to_string());
            }
        }
        "session.link" => {
            let sid = str_field(msg, "sessionId")?;
            let parent = match msg.get("parent") {
                Some(Value::Null) => None,
                Some(Value::String(id)) if !crate::shared::private_ids::internal(id) => Some(id.as_str()),
                Some(Value::String(_)) => bail!("no such parent session on this host"),
                _ => bail!("parent must be a session id or null"),
            };
            if msg["unlinkHandover"] == true {
                anyhow::ensure!(parent.is_none(), "unlinking a handover does not take a parent");
                anyhow::ensure!(app.update_meta(sid, |m| m.handoff_from = None), "no such session");
            } else {
                app.link_session(sid, parent)?;
            }
        }
        "session.update" => {
            let sid = str_field(msg, "sessionId")?;
            app.meta(sid).context("no such session")?;
            let pinned = msg["pinned"].as_bool();
            let archived = msg["archived"].as_bool();
            let group = match &msg["group"] {
                Value::String(g) => Some(Some(g.trim().chars().take(60).collect::<String>()).filter(|g| !g.is_empty())),
                Value::Null if msg.get("group").is_some() => Some(None),
                _ => None,
            };
            app.update_meta(sid, |m| {
                if let Some(g) = group {
                    m.group = g;
                }
                if let Some(p) = pinned {
                    m.pinned = p;
                    if p {
                        m.archived = false;
                    }
                }
                if let Some(a) = archived {
                    m.archived = a;
                    if a {
                        m.claude_resume_at = None;
                        m.claude_resume_hold = None;
                    }
                    if a {
                        m.pinned = false;
                    }
                }
            });
        }
        other => bail!("unknown op `{other}`"),
    }
    Ok(())
}
