use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::{bail, Context, Result};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::{mpsc, watch};
use tokio_tungstenite::tungstenite::Message;

use crate::app::App;
use crate::hosts::domain::remote::{
    agent_ref, check_destination, prefix, prefixed_agent, remember_label, rewrite_episode, rewrite_event, rewrite_session, rewrite_stats, strip,
};
use crate::hosts::infra::remote::{
    free_port, refusal, remember, url_for, Backoff, Conn, Entry, HostAgents, HostConfig, Pending, Pipe, DEFAULT_REMOTE_PORT, NOT_CONNECTED,
};
use crate::shared::host_ref::SEP;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);

fn broadcast_hosts(app: &App) {
    app.broadcast(json!({ "op": "hosts", "hosts": app.remotes.list() }));
}

fn set(app: &App, conn: &watch::Sender<Conn>, f: impl FnOnce(&mut Conn)) {
    let changed = conn.send_if_modified(|c| {
        let before = c.clone();
        f(c);
        *c != before
    });
    if changed {
        broadcast_hosts(app);
    }
}

pub fn start(app: &Arc<App>) {
    let configs: Vec<HostConfig> = match std::fs::read_to_string(&app.remotes.file) {
        Ok(text) => match serde_json::from_str(&text) {
            Ok(c) => c,
            Err(e) => {
                eprintln!("yardd: ignoring unreadable {}: {e}", app.remotes.file.display());
                Vec::new()
            }
        },
        Err(_) => Vec::new(),
    };
    let mut entries = app.remotes.entries.lock().unwrap();
    for config in configs {
        entries.push(spawn_host(app, config));
    }
    app.remotes.publish_ids(&entries);
}

fn spawn_host(app: &Arc<App>, config: HostConfig) -> Entry {
    let conn =
        Arc::new(watch::Sender::new(Conn { url: config.url.clone().filter(|_| config.kind == "direct"), status: "connecting", error: None, no_daemon: false }));
    let ssh_pid = Arc::new(Mutex::new(None));
    let mut tasks = Vec::new();
    if config.kind == "ssh" {
        let destination = config.destination.clone().unwrap_or_default();
        let port = config.remote_port.unwrap_or(DEFAULT_REMOTE_PORT);
        tasks.push(tokio::spawn(tunnel(app.clone(), conn.clone(), destination, port, ssh_pid.clone())));
    }
    let agents: Arc<Mutex<HostAgents>> = Default::default();
    tasks.push(tokio::spawn(monitor(app.clone(), conn.clone(), config.id.clone(), agents.clone())));
    Entry { config, conn, tasks, ssh_pid, last: Default::default(), agents }
}

pub fn add(app: &Arc<App>, msg: &Value) -> Result<()> {
    let name = msg["name"].as_str().unwrap_or("").trim();
    if name.is_empty() {
        bail!("the host needs a name");
    }
    if name.chars().count() > 40 || name.chars().any(char::is_control) {
        bail!("the host name must be at most 40 plain characters");
    }
    let id = app.id("h");
    let config = match msg["kind"].as_str().unwrap_or("") {
        "ssh" => {
            let destination = msg["destination"].as_str().unwrap_or("").trim();
            check_destination(destination)?;
            let port = match &msg["remotePort"] {
                Value::Null => DEFAULT_REMOTE_PORT,
                Value::String(s) if s.trim().is_empty() => DEFAULT_REMOTE_PORT,
                v => v
                    .as_u64()
                    .or_else(|| v.as_str().and_then(|s| s.trim().parse().ok()))
                    .and_then(|n| u16::try_from(n).ok())
                    .filter(|p| *p > 0)
                    .context("the remote port must be a number from 1 to 65535")?,
            };
            HostConfig { id, name: name.to_string(), kind: "ssh".into(), destination: Some(destination.to_string()), remote_port: Some(port), url: None }
        }
        "direct" => {
            let url = msg["url"].as_str().unwrap_or("").trim();
            if !url.starts_with("ws://") || url.len() <= 5 || url.chars().any(|c| c.is_whitespace() || c.is_control()) {
                bail!("a direct host needs a ws:// URL");
            }
            HostConfig { id, name: name.to_string(), kind: "direct".into(), destination: None, remote_port: None, url: Some(url.to_string()) }
        }
        other => bail!("unknown host kind `{other}`"),
    };
    {
        let mut entries = app.remotes.entries.lock().unwrap();
        if name.eq_ignore_ascii_case(crate::hosts::infra::hosts::local_name()) || entries.iter().any(|e| e.config.name.eq_ignore_ascii_case(name)) {
            bail!("a host named {name} already exists");
        }
        entries.push(spawn_host(app, config));
        app.remotes.publish_ids(&entries);
        if let Err(e) = app.remotes.save(&entries) {
            eprintln!("yardd: {e:#}");
        }
    }
    broadcast_hosts(app);
    Ok(())
}

pub fn remove(app: &Arc<App>, host_id: &str) -> Result<()> {
    let removed = {
        let mut entries = app.remotes.entries.lock().unwrap();
        let i = entries.iter().position(|e| e.config.id == host_id).context("no such host")?;
        let removed = entries.remove(i);
        app.remotes.publish_ids(&entries);
        if let Err(e) = app.remotes.save(&entries) {
            eprintln!("yardd: {e:#}");
        }
        removed
    };
    drop(removed);
    broadcast_hosts(app);
    crate::agents::broadcast(app);
    crate::slack::broadcast(app);
    Ok(())
}

const REMOTE_INSTALL: &str = include_str!("../../../../../scripts/remote-install.sh");

const OVERRIDE_SESSION: [&str; 4] = ["-o", "RemoteCommand=none", "-o", "RequestTTY=no"];

fn ssh_program() -> String {
    std::env::var("YARD_SSH").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "ssh".to_string())
}

pub fn install(app: &Arc<App>, host_id: &str) -> Result<()> {
    let (destination, port) = {
        let entries = app.remotes.entries.lock().unwrap();
        let e = entries.iter().find(|e| e.config.id == host_id).context("no such host")?;
        if e.config.kind != "ssh" {
            bail!("only an SSH host can be set up from here");
        }
        let dest = e.config.destination.clone().unwrap_or_default();
        (dest, e.config.remote_port.unwrap_or(DEFAULT_REMOTE_PORT))
    };
    check_destination(&destination)?;
    if !app.remotes.installing.lock().unwrap().insert(host_id.to_string()) {
        bail!("Crew is already being installed on that host");
    }
    let mut remote = format!("bash -s -- {port}");
    if let Ok(url) = std::env::var("YARD_RELEASE_URL") {
        if !url.chars().all(|c| c.is_ascii_alphanumeric() || "/:._-~".contains(c)) {
            app.remotes.installing.lock().unwrap().remove(host_id);
            bail!("YARD_RELEASE_URL has characters that would need quoting");
        }
        remote = format!("CREW_RELEASE_URL={url} {remote}");
    }
    let spawned = Command::new(ssh_program())
        .args(["-o", "BatchMode=yes", "-o", "ConnectTimeout=10"])
        .args(OVERRIDE_SESSION)
        .args(["--", &destination, &remote])
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true)
        .spawn();
    let mut child = match spawned {
        Ok(c) => c,
        Err(e) => {
            app.remotes.installing.lock().unwrap().remove(host_id);
            bail!("could not run ssh: {e}");
        }
    };
    let app = app.clone();
    let host = host_id.to_string();
    tokio::spawn(async move {
        use tokio::io::AsyncWriteExt;

        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(REMOTE_INSTALL.as_bytes()).await;
        }
        let lines = |stream: Option<Box<dyn tokio::io::AsyncRead + Unpin + Send>>| {
            let app = app.clone();
            let host = host.clone();
            tokio::spawn(async move {
                let Some(stream) = stream else { return };
                let mut lines = BufReader::new(stream).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    let line: String = line.chars().take(500).collect();
                    app.broadcast(json!({ "op": "host.install", "hostId": host, "line": line }));
                }
            })
        };
        let out = lines(child.stdout.take().map(|s| Box::new(s) as _));
        let err = lines(child.stderr.take().map(|s| Box::new(s) as _));
        let status = tokio::time::timeout(Duration::from_secs(300), child.wait()).await;
        let _ = tokio::join!(out, err);
        let ok = matches!(status, Ok(Ok(s)) if s.success());
        if status.is_err() {
            app.broadcast(json!({ "op": "host.install", "hostId": host, "line": "Gave up after 5 minutes." }));
        }
        app.remotes.installing.lock().unwrap().remove(&host);
        app.broadcast(json!({ "op": "host.install", "hostId": host, "done": true, "ok": ok }));
    });
    Ok(())
}

async fn connect(url: &str) -> Result<tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>> {
    let config = tokio_tungstenite::tungstenite::protocol::WebSocketConfig {
        max_message_size: Some(crate::sessions::attachments::WS_MAX_MESSAGE),
        max_frame_size: Some(crate::sessions::attachments::WS_MAX_MESSAGE),
        ..Default::default()
    };
    let connecting = tokio_tungstenite::connect_async_with_config(url, Some(config), false);
    let (ws, _) = tokio::time::timeout(CONNECT_TIMEOUT, connecting).await.context("timed out")??;
    Ok(ws)
}

async fn monitor(app: Arc<App>, conn: Arc<watch::Sender<Conn>>, host: String, agents: Arc<Mutex<HostAgents>>) {
    let mut rx = conn.subscribe();
    let mut backoff = Backoff::new(Duration::from_secs(10));
    loop {
        let url = match rx.wait_for(|c| c.url.is_some()).await {
            Ok(c) => c.url.clone().unwrap_or_default(),
            Err(_) => return,
        };
        match connect(&url).await {
            Ok(ws) => {
                backoff.reset();
                serve_host(&app, ws, &host, &conn, &agents).await;
                set(&app, &conn, |c| {
                    c.status = "error";
                    c.error = Some("Connection lost. Retrying.".into());
                });
            }
            Err(e) => set(&app, &conn, |c| {
                c.status = "error";
                c.error = Some(format!("{e}"));
                c.no_daemon = true;
            }),
        }
        backoff.wait().await;
    }
}

async fn serve_host(
    app: &Arc<App>,
    ws: tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>,
    host: &str,
    conn: &watch::Sender<Conn>,
    agents: &Arc<Mutex<HostAgents>>,
) {
    let (mut sink, mut stream) = ws.split();
    let hello = json!({ "op": "agent.hosted.hub", "hub": app.tools.hub_id() });
    if sink.send(Message::Text(hello.to_string())).await.is_err() {
        return;
    }
    let mut owner_changes = app.slack.owner_changes();
    let mut shared = app.slack.owner_identity();
    if let Some(owner) = &shared {
        if sink.send(Message::Text(json!({ "op": "agent.hosted.owner", "owner": owner }).to_string())).await.is_err() {
            return;
        }
    }
    let mut chat_labels = HashMap::<String, (String, Option<String>)>::new();
    let (answers, mut answers_rx) = mpsc::unbounded_channel::<Value>();
    loop {
        tokio::select! {
            Ok(()) = owner_changes.changed() => {
                let now = app.slack.owner_identity();
                if now != shared {
                    let owner = now.clone().unwrap_or(Value::Null);
                    shared = now;
                    if sink.send(Message::Text(json!({ "op": "agent.hosted.owner", "owner": owner }).to_string())).await.is_err() {
                        return;
                    }
                }
            }
            incoming = stream.next() => match incoming {
                Some(Ok(Message::Text(text))) => {
                    if text.contains("\"op\":\"snapshot\"") || text.contains("\"op\":\"agents\"") || text.contains("\"op\":\"slack\"") {
                        if let Ok(msg) = serde_json::from_str::<Value>(&text) {
                            if msg["op"] == "snapshot" {
                                if app.mobile.push.is_some() {
                                    chat_labels.clear();
                                    for session in msg["sessions"].as_array().into_iter().flatten() {
                                        remember_label(&mut chat_labels, session);
                                    }
                                }
                                conn.send_if_modified(|c| {
                                    let before = c.clone();
                                    c.status = "connected";
                                    c.error = None;
                                    c.no_daemon = false;
                                    *c != before
                                });
                            }
                            hear_agents(app, host, agents, &msg);
                        }
                        continue;
                    }
                    if let Some(push) = &app.mobile.push {
                        let alert = text.contains(r#""op":"event""#) &&
                            ["approval_request", "turn_completed", "fatal"].iter().any(|kind| text.contains(kind));
                        if alert || text.contains(r#""op":"session""#) || text.contains(r#""op":"session.deleted""#) {
                            if let Ok(msg) = serde_json::from_str::<Value>(&text) {
                                if msg["op"] == "session" {
                                    remember_label(&mut chat_labels, &msg["session"]);
                                } else if let Some(id) = msg["sessionId"].as_str() {
                                    if msg["op"] == "session.deleted" {
                                        chat_labels.remove(id);
                                    } else if msg["op"] == "event" {
                                        push.observe(&format!("{host}{SEP}{id}"), &msg["event"], || {
                                            let Some((title, agent)) = chat_labels.get(id) else { return String::new() };
                                            agent.as_ref().and_then(|aid| agents.lock().unwrap().list.iter()
                                                .find(|a| a["id"] == aid.as_str())
                                                .and_then(|a| a["name"].as_str().map(str::to_owned)))
                                                .unwrap_or_else(|| title.clone())
                                        });
                                    }
                                }
                            }
                        }
                    }
                    if !text.contains("\"agent.hub.") {
                        continue;
                    }
                    let Ok(msg) = serde_json::from_str::<Value>(&text) else { continue };
                    if !msg["op"].as_str().is_some_and(|op| op.starts_with("agent.hub.")) {
                        continue;
                    }
                    let (app, host, answers) = (app.clone(), host.to_string(), answers.clone());
                    tokio::spawn(async move {
                        if let Some(answer) = crate::agents::agent_tools::from_host(&app, &host, &msg).await {
                            let _ = answers.send(answer);
                        }
                    });
                }
                Some(Ok(_)) => {}
                _ => return,
            },
            Some(answer) = answers_rx.recv() => {
                if sink.send(Message::Text(answer.to_string())).await.is_err() {
                    return;
                }
            }
        }
    }
}

fn hear_agents(app: &Arc<App>, host: &str, agents: &Mutex<HostAgents>, msg: &Value) {
    let own_list = |v: &Value| -> Vec<Value> {
        v.as_array().map(|l| l.iter().filter(|a| a["id"].as_str().is_some_and(|id| !id.contains(SEP))).cloned().collect()).unwrap_or_default()
    };
    let mut migrate = false;
    let (agents_changed, slack_changed) = {
        let mut cache = agents.lock().unwrap();
        match msg["op"].as_str() {
            Some("snapshot") => {
                let own = msg["ownAgents"] == true;
                migrate = own;
                cache.own = Some(own);
                cache.list = own_list(&msg["agents"]);
                cache.slack = msg["slack"].clone();
                (true, true)
            }
            Some("agents") if msg["ref"].is_null() => {
                let list = own_list(&msg["agents"]);
                let changed = list != cache.list;
                cache.list = list;
                (changed, false)
            }
            Some("slack") if msg["ref"].is_null() => {
                let changed = msg["slack"] != cache.slack;
                cache.slack = msg["slack"].clone();
                (false, changed)
            }
            _ => (false, false),
        }
    };
    if agents_changed {
        crate::agents::broadcast(app);
        if msg["op"] == "agents" {
            let (app, host) = (app.clone(), host.to_string());
            tokio::spawn(async move { crate::agents::migrate(&app, &host, false).await });
        }
    }
    if slack_changed {
        crate::slack::broadcast(app);
    }
    if msg["op"] == "snapshot" {
        broadcast_hosts(app);
    }
    if migrate {
        let (app, host) = (app.clone(), host.to_string());
        tokio::spawn(async move { crate::agents::migrate(&app, &host, true).await });
    }
}

async fn tunnel(app: Arc<App>, conn: Arc<watch::Sender<Conn>>, destination: String, remote_port: u16, pid: Arc<Mutex<Option<u32>>>) {
    let mut backoff = Backoff::new(Duration::from_secs(30));
    loop {
        set(&app, &conn, |c| {
            c.url = None;
            c.status = "connecting";
        });
        let started = Instant::now();
        let error = run_ssh(&app, &conn, &destination, remote_port, &pid).await;
        *pid.lock().unwrap() = None;
        set(&app, &conn, |c| {
            c.url = None;
            c.status = "error";
            c.error = Some(error);
            c.no_daemon = false;
        });
        if started.elapsed() > Duration::from_secs(60) {
            backoff.reset();
        }
        backoff.wait().await;
    }
}

async fn run_ssh(app: &App, conn: &watch::Sender<Conn>, destination: &str, remote_port: u16, pid: &Mutex<Option<u32>>) -> String {
    let port = match free_port() {
        Ok(p) => p,
        Err(e) => return format!("{e:#}"),
    };
    let forward = format!("127.0.0.1:{port}:127.0.0.1:{remote_port}");
    let spawned = Command::new(ssh_program())
        .args(["-N", "-o", "BatchMode=yes", "-o", "ExitOnForwardFailure=yes", "-o", "ServerAliveInterval=15", "-o", "ConnectTimeout=10", "-L", &forward])
        .args(OVERRIDE_SESSION)
        .args(["--", destination])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true)
        .spawn();
    let mut child = match spawned {
        Ok(c) => c,
        Err(e) => return format!("could not run ssh: {e}"),
    };
    *pid.lock().unwrap() = child.id();

    let last = Arc::new(Mutex::new(String::new()));
    if let Some(stderr) = child.stderr.take() {
        let last = last.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let line = line.trim();
                if !line.is_empty() {
                    *last.lock().unwrap() = line.chars().take(300).collect();
                }
            }
        });
    }
    let exit_message = |status: std::io::Result<std::process::ExitStatus>, last: &Mutex<String>| {
        let line = last.lock().unwrap().clone();
        if !line.is_empty() {
            return line;
        }
        match status {
            Ok(s) => format!("ssh exited ({s})"),
            Err(e) => format!("ssh failed: {e}"),
        }
    };

    loop {
        tokio::select! {
            status = child.wait() => {
                tokio::time::sleep(Duration::from_millis(100)).await;
                return exit_message(status, &last);
            }
            _ = tokio::time::sleep(Duration::from_millis(250)) => {
                if tokio::net::TcpStream::connect(("127.0.0.1", port)).await.is_ok() {
                    break;
                }
            }
        }
    }
    set(app, conn, |c| c.url = Some(format!("ws://127.0.0.1:{port}/ws")));
    let status = child.wait().await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    exit_message(status, &last)
}

pub fn pipe(app: &Arc<App>, host_id: &str, direct: mpsc::UnboundedSender<String>) -> Option<Pipe> {
    let (conn, name, last) = app.remotes.lookup(host_id)?;
    if conn.borrow().status != "connected" {
        if let Some(mut snapshot) = last.lock().unwrap().clone() {
            snapshot["host"] = Value::Null;
            let _ = direct.send(snapshot.to_string());
            let _ = direct.send(json!({ "op": "host.down", "hostId": host_id }).to_string());
        }
    }
    Some(open(conn, host_id.to_string(), name, last, direct))
}

fn open(mut conn: watch::Receiver<Conn>, host: String, name: String, last: Arc<Mutex<Option<Value>>>, direct: mpsc::UnboundedSender<String>) -> Pipe {
    let (tx, rx) = mpsc::unbounded_channel::<Value>();
    let up = Arc::new(AtomicBool::new(false));
    let flag = up.clone();
    let shown = conn.clone();
    let mut pending = Pending {
        held: VecDeque::new(),
        rx,
        direct: direct.clone(),
        host: host.clone(),
        name: name.clone(),
        sent: HashMap::new(),
        writing: None,
        refs: 0,
        greeted: false,
    };
    let task = tokio::spawn(async move {
        let mut backoff = Backoff::new(Duration::from_secs(10));
        loop {
            let Some(url) = url_for(&mut conn, &mut pending).await else { return };
            if let Ok(ws) = connect(&url).await {
                backoff.reset();
                let (mut sink, mut stream) = ws.split();
                flag.store(true, Ordering::Relaxed);
                pending.greeted = false;
                let mut unwritten = None;
                loop {
                    let op = match pending.held.pop_front() {
                        Some(op) => op,
                        None => tokio::select! {
                            incoming = stream.next() => match incoming {
                                Some(Ok(Message::Text(text))) => {
                                    let Ok(mut msg) = serde_json::from_str::<Value>(&text) else { continue };
                                    pending.heard(&mut msg);
                                    if let Some(out) = rewrite(&host, &name, msg) {
                                        remember(&last, &out);
                                        if direct.send(out.to_string()).is_err() { return; }
                                    }
                                    continue;
                                }
                                Some(Ok(_)) => continue,
                                _ => break,
                            },
                            op = pending.rx.recv() => match op {
                                Some(op) => op,
                                None => return,
                            },
                        },
                    };
                    let refused = refusal(&host, &op, NOT_CONNECTED);
                    let awaited = pending.awaited(&op);
                    let mut out = outgoing(op);
                    if let Some((r, _)) = &awaited {
                        out["ref"] = r.clone();
                    }
                    pending.writing = awaited;
                    if sink.send(Message::Text(out.to_string())).await.is_err() {
                        pending.writing = None;
                        unwritten = refused;
                        break;
                    }
                    pending.wrote();
                }
                flag.store(false, Ordering::Relaxed);
                let _ = direct.send(json!({ "op": "host.down", "hostId": host }).to_string());
                if let Some(refused) = unwritten {
                    let _ = direct.send(refused);
                }
                pending.lose_sent();
            }
            pending.fail(NOT_CONNECTED);
            tokio::select! {
                _ = backoff.wait() => {}
                op = pending.rx.recv() => match op {
                    Some(op) => pending.held.push_back(op),
                    None => return,
                },
            }
        }
    });
    Pipe { tx, up, conn: shown, task }
}

pub fn route(msg: &Value) -> Option<String> {
    if crate::sessions::handoff::targets_host(msg) {
        return None;
    }
    if crate::slack::is_access_approval(msg) {
        return None;
    }
    if [
        "session.create",
        "skills.list",
        "git.branches",
        "fs.dirs",
        "attach.put",
        "engines.status",
        "account.add",
        "account.remove",
        "login.start",
        "login.code",
        "login.choose",
        "login.cancel",
        "claude.sessions",
        "session.import",
        "automation.list",
        "automation.save",
        "automation.delete",
        "automation.run",
        "mcp.status",
        "mcp.auth",
        "mcp.callback",
        "mcp.reconnect",
        "mcp.add",
        "mcp.remove",
        "host.pressure",
        "voice.transcribe",
        "voice.status",
        "voice.configure",
        "voice.model.get",
    ]
    .iter()
    .any(|op| msg["op"] == *op)
    {
        let host = msg["host"].as_str().filter(|h| !h.is_empty() && *h != "local").map(str::to_string);
        if host.is_some() || !matches!(msg["op"].as_str(), Some("attach.put" | "voice.transcribe")) {
            return host;
        }
    }
    if msg["op"].as_str().is_some_and(|op| op.starts_with("slack.inbox.")) {
        return msg["host"].as_str().filter(|h| !h.is_empty() && *h != "local").map(str::to_string);
    }
    if let Some(id) = agent_ref(msg) {
        return id.split_once(SEP).map(|(h, _)| h.to_string());
    }
    if msg["op"] == "agent.new" || (msg["op"] == "agent.save" && msg["agent"]["id"].is_null()) {
        let host = if msg["op"] == "agent.new" { &msg["host"] } else { &msg["agent"]["host"] };
        return host.as_str().filter(|h| !h.is_empty() && *h != "local").map(str::to_string);
    }
    ["sessionId", "termId"].iter().find_map(|key| msg[key].as_str().and_then(|s| s.split_once(SEP)).map(|(h, _)| h.to_string()))
}

fn outgoing(mut msg: Value) -> Value {
    if matches!(msg["op"].as_str(), Some("session.create" | "session.link")) {
        if let Some(host) = route(&msg) {
            if msg["parent"].as_str().and_then(|id| id.split_once(SEP)).is_some_and(|(prefix, _)| prefix == host) {
                strip(&mut msg["parent"]);
            }
        }
    }
    match msg["op"].as_str() {
        Some("agent.delete" | "agent.request") => strip(&mut msg["id"]),
        Some("agent.save") => {
            if msg["agent"]["id"].is_string() {
                strip(&mut msg["agent"]["id"]);
            }
            if msg["agent"]["host"].is_string() {
                msg["agent"]["host"] = json!("local");
            }
        }
        Some("slack.inbox.send") => {
            for id in msg["mentions"].as_array_mut().into_iter().flatten() {
                strip(id);
            }
        }
        _ if agent_ref(&msg).is_some() => strip(&mut msg["agentId"]),
        _ => {}
    }
    if let Some(obj) = msg.as_object_mut() {
        obj.remove("host");
        for key in ["sessionId", "termId"] {
            if let Some(slot) = obj.get_mut(key) {
                if let Some((_, rest)) = slot.as_str().and_then(|s| s.split_once(SEP)) {
                    *slot = Value::String(rest.to_string());
                }
            }
        }
    }
    msg
}

#[cfg(test)]
fn rewrite_incoming(host: &str, name: &str, text: &str) -> Option<String> {
    rewrite(host, name, serde_json::from_str(text).ok()?).map(|msg| msg.to_string())
}

fn rewrite(host: &str, name: &str, mut msg: Value) -> Option<Value> {
    let op = msg["op"].as_str().unwrap_or("").to_string();
    match op.as_str() {
        "snapshot" => {
            let mut sessions = msg["sessions"].take();
            if let Some(list) = sessions.as_array_mut() {
                for s in list {
                    rewrite_session(host, s);
                }
            }
            let mut stats = msg["host"].take();
            rewrite_stats(host, name, &mut stats);
            msg = json!({
                "op": "host.snapshot",
                "hostId": host,
                "sessions": sessions,
                "models": msg["models"].take(),
                "usage": msg["usage"].take(),
                "accounts": msg["accounts"].take(),
                "host": stats,
                "home": msg["home"].take(),
                "workspace": msg["workspace"].take(),
                "automations": msg["automations"].take(),
                "mobile": msg["mobile"].take(),
                "slackInbox": msg["slackInbox"].take(),
                "slackSync": msg["slackSync"].take(),
            });
        }
        "hosts" | "host.snapshot" | "host.down" | "switchy.state" | "agents" => return None,
        _ if op == "slack.inbox" || op.starts_with("slack.inbox.") => {
            msg["hostId"] = json!(host);
        }
        "slack" if !msg["ref"].is_null() => {
            msg["hostId"] = json!(host);
            msg["slack"] = crate::slack::prefixed_view(host, &msg["slack"]);
        }
        "slack" => return None,
        "agent.saved" => {
            msg["hostId"] = json!(host);
            msg["agent"] = prefixed_agent(host, &msg["agent"]);
        }
        "agent.deleted" => {
            msg["hostId"] = json!(host);
            prefix(host, &mut msg, "id");
        }
        "session" => rewrite_session(host, &mut msg["session"]),
        "host" => {
            rewrite_stats(host, name, &mut msg["host"]);
            msg["hostId"] = json!(host);
        }
        "host.pressure" => {
            msg["hostId"] = json!(host);
            if let Some(list) = msg["episodes"].as_array_mut() {
                for ep in list {
                    rewrite_episode(host, ep);
                }
            }
        }
        "models" | "usage" | "accounts" | "mobile.status" | "error" | "git.branches" | "fs.dirs" | "attach.stored" | "engines" | "login"
        | "claude.sessions" | "automations" | "mcp" | "mcp.auth" | "mcp.change" => {
            msg["hostId"] = json!(host);
            if op == "error" {
                prefix(host, &mut msg, "sessionId");
            }
        }
        "artifact.data" => {
            prefix(host, &mut msg, "sessionId");
            prefix(host, &mut msg["artifact"], "sessionId");
        }
        "term.list" => {
            prefix(host, &mut msg, "sessionId");
            if let Some(terms) = msg["terms"].as_array_mut() {
                for t in terms {
                    prefix(host, t, "termId");
                }
            }
        }
        _ => {
            prefix(host, &mut msg, "sessionId");
            prefix(host, &mut msg, "termId");
            prefix(host, &mut msg, "agentId");
            rewrite_event(host, &mut msg["event"]);
            if let Some(events) = msg["events"].as_array_mut() {
                for ev in events {
                    rewrite_event(host, ev);
                }
            }
        }
    }
    Some(msg)
}

pub fn sync_pipes(app: &Arc<App>, pipes: &mut HashMap<String, Pipe>, ids: &[String], direct: &mpsc::UnboundedSender<String>) {
    pipes.retain(|id, _| ids.contains(id));
    for id in ids {
        if !pipes.contains_key(id) {
            if let Some(p) = pipe(app, id, direct.clone()) {
                pipes.insert(id.clone(), p);
            }
        }
    }
}

fn request_timeout() -> Duration {
    Duration::from_millis(std::env::var("YARD_REQUEST_TIMEOUT_MS").ok().and_then(|v| v.parse().ok()).unwrap_or(20_000))
}

pub async fn request(app: &Arc<App>, host: &str, msg: Value) -> Result<Value> {
    request_for(app, host, msg, request_timeout()).await
}

pub async fn request_for(app: &Arc<App>, host: &str, mut msg: Value, timeout: Duration) -> Result<Value> {
    let (conn, _, _) = app.remotes.lookup(host).context("unknown host")?;
    let connection = conn.borrow().clone();
    anyhow::ensure!(connection.status == "connected", "host is offline");
    let url = connection.url.context("host has no connection")?;
    let reference = app.id("context-read-");
    msg["ref"] = json!(reference);
    tokio::time::timeout(timeout, async {
        let (mut socket, _) = tokio_tungstenite::connect_async(url).await?;
        socket.send(Message::Text(msg.to_string())).await?;
        while let Some(frame) = socket.next().await {
            if let Message::Text(text) = frame? {
                let reply: Value = serde_json::from_str(&text)?;
                if reply["ref"] == reference {
                    if reply["op"] == "error" {
                        let message = reply["message"].as_str().unwrap_or("host request failed").to_string();
                        if let Some(code) = reply["code"].as_str() {
                            return Err(crate::shared::refusal::Refusal { code: code.to_string(), message }.into());
                        }
                        bail!("{message}");
                    }
                    return Ok(reply);
                }
            }
        }
        bail!("the host disconnected before it answered")
    })
    .await
    .context("the host did not answer in time")?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn voice_recordings_follow_the_session_or_the_explicit_transcriber() {
        let session = json!({ "op": "voice.transcribe", "sessionId": "h1~s9" });
        assert_eq!(route(&session).as_deref(), Some("h1"));
        assert_eq!(outgoing(session)["sessionId"], "s9");
        assert_eq!(route(&json!({ "op": "voice.transcribe", "sessionId": "s9" })), None);
        assert_eq!(route(&json!({ "op": "voice.transcribe", "host": "local" })), None);
        assert_eq!(route(&json!({ "op": "voice.transcribe", "host": "h2" })).as_deref(), Some("h2"));
        assert_eq!(route(&json!({ "op": "voice.status", "host": "h1" })).as_deref(), Some("h1"));
    }

    #[test]
    fn ids_get_the_host_prefix_and_lose_it_on_the_way_back() {
        let out = rewrite_incoming("h1", "box", r#"{"op":"event","sessionId":"s9","seq":0,"event":{}}"#).unwrap();
        let v: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["sessionId"], "h1~s9");
        let note = r#"{"op":"history","sessionId":"s9","events":[{"type":"note","text":"Handed off to Claude.","session":"s8"}]}"#;
        let v: Value = serde_json::from_str(&rewrite_incoming("h1", "box", note).unwrap()).unwrap();
        assert_eq!(v["events"][0]["session"], "h1~s8");
        let note = r#"{"op":"event","sessionId":"s8","seq":0,"event":{"type":"note","text":"Handed off from Codex.","session":"s9"}}"#;
        let v: Value = serde_json::from_str(&rewrite_incoming("h1", "box", note).unwrap()).unwrap();
        assert_eq!(v["event"]["session"], "h1~s9");
        let back = outgoing(json!({ "op": "term.input", "termId": "h1~t3", "data": "x" }));
        assert_eq!(back["termId"], "t3");
        assert_eq!(route(&json!({ "op": "session.send", "sessionId": "h1~s9" })).as_deref(), Some("h1"));
        assert_eq!(route(&json!({ "op": "session.send", "sessionId": "s9" })), None);
        assert_eq!(route(&json!({ "op": "session.create", "host": "local" })), None);
        assert_eq!(outgoing(json!({ "op": "session.create", "host": "h1", "parent": "h1~s7" }))["parent"], "s7");
        assert_eq!(outgoing(json!({ "op": "session.link", "sessionId": "h1~s8", "parent": "h1~s7" }))["parent"], "s7");
        assert_eq!(outgoing(json!({ "op": "session.link", "sessionId": "h1~s8", "parent": "h2~s7" }))["parent"], "h2~s7");
        assert_eq!(route(&json!({ "op": "claude.sessions", "host": "h1" })).as_deref(), Some("h1"));
        assert_eq!(route(&json!({ "op": "session.import", "host": "h1", "claudeSessionId": "x" })).as_deref(), Some("h1"));
        assert_eq!(route(&json!({ "op": "git.branches", "cwd": "/x", "host": "h1" })).as_deref(), Some("h1"));
        assert_eq!(route(&json!({ "op": "git.branches", "cwd": "/x" })), None);
        assert_eq!(route(&json!({ "op": "fs.dirs", "path": "/x", "host": "h1" })).as_deref(), Some("h1"));
        let reply = rewrite_incoming("h1", "box", r#"{"op":"git.branches","cwd":"/x","branches":[]}"#).unwrap();
        assert_eq!(serde_json::from_str::<Value>(&reply).unwrap()["hostId"], "h1");
        assert_eq!(route(&json!({ "op": "attach.put", "host": "h1" })).as_deref(), Some("h1"));
        assert_eq!(route(&json!({ "op": "attach.put", "sessionId": "h1~s9" })).as_deref(), Some("h1"));
        assert_eq!(route(&json!({ "op": "attach.put", "sessionId": "s9" })), None);
        assert_eq!(route(&json!({ "op": "attach.put", "host": "local" })), None);
        assert_eq!(route(&json!({ "op": "attach.get", "sessionId": "h1~s9", "id": "a1" })).as_deref(), Some("h1"));
        let stored = rewrite_incoming("h1", "box", r#"{"op":"attach.stored","ref":"r1","attachment":{"id":"a1"}}"#).unwrap();
        assert_eq!(serde_json::from_str::<Value>(&stored).unwrap()["hostId"], "h1");
        let data = rewrite_incoming("h1", "box", r#"{"op":"attach.data","sessionId":"s9","id":"a1","data":""}"#).unwrap();
        assert_eq!(serde_json::from_str::<Value>(&data).unwrap()["sessionId"], "h1~s9");
        let get = json!({ "op": "file.get", "sessionId": "h1~s9", "path": "report.csv", "ref": "r2" });
        assert_eq!(route(&get).as_deref(), Some("h1"));
        assert_eq!(outgoing(get)["sessionId"], "s9");
        let file = rewrite_incoming("h1", "box", r#"{"op":"file.data","ref":"r2","sessionId":"s9","name":"report.csv","data":""}"#).unwrap();
        let file: Value = serde_json::from_str(&file).unwrap();
        assert_eq!((file["sessionId"].as_str(), file["ref"].as_str()), (Some("h1~s9"), Some("r2")));
    }

    #[test]
    fn terminal_ids_are_prefixed_inside_a_term_list() {
        let text = r#"{"op":"term.list","sessionId":"s1","terms":[{"termId":"t1","title":"1"},{"termId":"t4","title":"2"}]}"#;
        let v: Value = serde_json::from_str(&rewrite_incoming("h1", "box", text).unwrap()).unwrap();
        assert_eq!(v["sessionId"], "h1~s1");
        assert_eq!(v["terms"][0]["termId"], "h1~t1");
        assert_eq!(v["terms"][1]["termId"], "h1~t4");
        assert_eq!(v["terms"][1]["title"], "2");
        let changed = rewrite_incoming("h1", "box", r#"{"op":"term.listChanged","sessionId":"s1"}"#).unwrap();
        assert_eq!(serde_json::from_str::<Value>(&changed).unwrap()["sessionId"], "h1~s1");
        assert_eq!(route(&json!({ "op": "term.new", "sessionId": "h1~s1" })).as_deref(), Some("h1"));
        assert_eq!(route(&json!({ "op": "term.attach", "termId": "h1~t1" })).as_deref(), Some("h1"));
        assert_eq!(outgoing(json!({ "op": "term.list", "sessionId": "h1~s1" }))["sessionId"], "s1");
    }

    #[test]
    fn a_hosts_pressure_episodes_name_its_sessions_with_the_prefix() {
        let ep = r#"{"id":"1","top":{"sessions":[{"id":"s1","title":"t"}],"procs":[{"pid":7}]}}"#;
        let text = format!(r#"{{"op":"host","host":{{"id":"local","episode":{ep},"episodes":[{ep}],"stalled":[{{"id":"s2","quietSecs":300}}]}}}}"#);
        let v: Value = serde_json::from_str(&rewrite_incoming("h1", "box", &text).unwrap()).unwrap();
        assert_eq!(v["host"]["episode"]["top"]["sessions"][0]["id"], "h1~s1");
        assert_eq!(v["host"]["episodes"][0]["top"]["sessions"][0]["id"], "h1~s1");
        assert_eq!(v["host"]["episodes"][0]["top"]["procs"][0]["pid"], 7);
        assert_eq!(v["host"]["stalled"][0]["id"], "h1~s2");
        let page: Value =
            serde_json::from_str(&rewrite_incoming("h1", "box", &format!(r#"{{"op":"host.pressure","episodes":[{ep}],"more":false}}"#)).unwrap()).unwrap();
        assert_eq!(page["hostId"], "h1");
        assert_eq!(page["episodes"][0]["top"]["sessions"][0]["id"], "h1~s1");
        assert_eq!(route(&json!({ "op": "host.pressure", "host": "h1" })).as_deref(), Some("h1"));
        assert_eq!(route(&json!({ "op": "host.pressure" })), None);
        let calm: Value =
            serde_json::from_str(&rewrite_incoming("h1", "box", r#"{"op":"host","host":{"id":"local","episode":null,"episodes":[]}}"#).unwrap()).unwrap();
        assert!(calm["host"]["episode"].is_null(), "{calm}");
    }

    #[test]
    fn a_snapshot_becomes_a_host_snapshot() {
        let text = r#"{"op":"snapshot","sessions":[{"id":"s1","parent":"s0","host":"local"}],"models":{},"usage":{},"host":{"id":"local","name":"This Mac","sessions":[{"id":"s1"}]},"home":"/home/me","mobile":{"configured":true,"origins":["https://box.ts.net"]}}"#;
        let v: Value = serde_json::from_str(&rewrite_incoming("h1", "box", text).unwrap()).unwrap();
        assert_eq!(v["op"], "host.snapshot");
        assert_eq!(v["mobile"]["origins"][0], "https://box.ts.net");
        let status: Value = serde_json::from_str(&rewrite_incoming("h1", "box", r#"{"op":"mobile.status","mobile":{"configured":true}}"#).unwrap()).unwrap();
        assert_eq!(status["hostId"], "h1");
        assert_eq!(v["sessions"][0]["id"], "h1~s1");
        assert_eq!(v["sessions"][0]["parent"], "h1~s0");
        assert_eq!(v["sessions"][0]["host"], "h1");
        assert_eq!(v["host"]["name"], "box");
        assert_eq!(v["host"]["sessions"][0]["id"], "h1~s1");
    }

    #[test]
    fn a_hosts_agents_ops_go_there_with_its_own_ids_and_come_back_prefixed() {
        assert_eq!(route(&json!({ "op": "agent.ask", "agentId": "h1~g1" })).as_deref(), Some("h1"));
        assert_eq!(route(&json!({ "op": "agent.ask", "agentId": "g1" })), None);
        assert_eq!(route(&json!({ "op": "agent.delete", "id": "h1~g1" })).as_deref(), Some("h1"));
        assert_eq!(route(&json!({ "op": "agent.save", "agent": { "id": "h1~g1" } })).as_deref(), Some("h1"));
        assert_eq!(route(&json!({ "op": "agent.save", "agent": { "name": "x", "host": "h1" } })).as_deref(), Some("h1"));
        assert_eq!(route(&json!({ "op": "agent.save", "agent": { "id": "g1", "host": "h1" } })), None, "a move is the hub's");
        assert_eq!(route(&json!({ "op": "agent.new", "host": "h1" })).as_deref(), Some("h1"));
        assert_eq!(route(&json!({ "op": "slack.app.icon", "agentId": "h1~g1" })).as_deref(), Some("h1"));
        assert_eq!(route(&json!({ "op": "slack.me.retry" })), None, "the owner's own Slack is the hub's");
        assert_eq!(route(&json!({ "op": "slack.inbox.send", "host": "h1", "team": "T", "channel": "D1" })).as_deref(), Some("h1"));
        assert_eq!(route(&json!({ "op": "slack.inbox.send", "team": "T", "channel": "D1" })), None);
        let sent = outgoing(json!({ "op": "slack.inbox.send", "host": "h1", "mentions": ["h1~g1"] }));
        assert_eq!((sent["mentions"][0].as_str(), sent["host"].is_null()), (Some("g1"), true));
        let list: Value = serde_json::from_str(&rewrite_incoming("h1", "box", r#"{"op":"slack.inbox","conversations":[]}"#).unwrap()).unwrap();
        assert_eq!(list["hostId"], "h1");
        let answer: Value = serde_json::from_str(&rewrite_incoming("h1", "box", r#"{"op":"slack.inbox.sent","ref":"r","ts":"1.0"}"#).unwrap()).unwrap();
        assert_eq!((answer["hostId"].as_str(), answer["ref"].as_str()), (Some("h1"), Some("r")));
        let out = outgoing(json!({ "op": "agent.save", "agent": { "id": "h1~g1", "host": "h1", "memory": "m" } }));
        assert_eq!(out["agent"], json!({ "id": "g1", "host": "local", "memory": "m" }));
        assert!(outgoing(json!({ "op": "agent.save", "agent": { "name": "x", "host": "h1" } }))["agent"].get("id").is_none());
        assert_eq!(outgoing(json!({ "op": "agent.request", "id": "h1~g1" }))["id"], "g1");
        assert_eq!(outgoing(json!({ "op": "slack.app.appToken", "agentId": "h1~g1" }))["agentId"], "g1");
        assert_eq!(outgoing(json!({ "op": "automation.delete", "id": "a1", "host": "h1" }))["id"], "a1");
        let saved: Value = serde_json::from_str(
            &rewrite_incoming("h1", "box", r#"{"op":"agent.saved","ref":"r","agent":{"id":"g1","chat":"s1","previous":["s0"],"host":"local","hosted":false}}"#)
                .unwrap(),
        )
        .unwrap();
        assert_eq!(saved["agent"]["id"], "h1~g1");
        assert_eq!(saved["agent"]["chat"], "h1~s1");
        assert_eq!(saved["agent"]["previous"], json!(["h1~s0"]));
        assert_eq!(saved["agent"]["host"], "h1");
        assert!(saved["agent"].get("hosted").is_none());
        let created: Value =
            serde_json::from_str(&rewrite_incoming("h1", "box", r#"{"op":"created","sessionId":"s1","agentId":"g1","ref":"r"}"#).unwrap()).unwrap();
        assert_eq!((created["sessionId"].as_str(), created["agentId"].as_str()), (Some("h1~s1"), Some("h1~g1")));
        assert!(rewrite_incoming("h1", "box", r#"{"op":"agents","agents":[]}"#).is_none());
        assert!(rewrite_incoming("h1", "box", r#"{"op":"slack","slack":{}}"#).is_none());
        let answer: Value =
            serde_json::from_str(&rewrite_incoming("h1", "box", r#"{"op":"slack","ref":"r","slack":{"agentApps":{"g1":{}}}}"#).unwrap()).unwrap();
        assert!(answer["slack"]["agentApps"]["h1~g1"].is_object());
        assert!(prefixed_agent("h1", &json!({ "id": "g1" })).get("previous").is_none());
    }

    fn test_pipe(conn: Conn) -> (watch::Sender<Conn>, Pipe, mpsc::UnboundedReceiver<String>) {
        let (shown, rx) = watch::channel(conn);
        let (direct, replies) = mpsc::unbounded_channel();
        let pipe = open(rx, "h".into(), "box".into(), Arc::new(Mutex::new(None)), direct);
        (shown, pipe, replies)
    }

    fn connected(url: Option<String>) -> Conn {
        Conn { url, status: "connected", error: None, no_daemon: false }
    }

    fn op(r: &str) -> Value {
        json!({ "op": "session.open", "sessionId": "h~s1", "ref": r })
    }

    async fn errors(replies: &mut mpsc::UnboundedReceiver<String>, want: usize, within: Duration) -> HashMap<String, String> {
        let deadline = tokio::time::Instant::now() + within;
        let mut got = HashMap::new();
        while got.len() < want {
            let Ok(Some(text)) = tokio::time::timeout_at(deadline, replies.recv()).await else { break };
            let reply: Value = serde_json::from_str(&text).unwrap();
            if reply["op"] == "error" {
                got.insert(reply["ref"].as_str().unwrap_or_default().to_string(), reply["message"].as_str().unwrap_or_default().to_string());
            }
        }
        got
    }

    async fn silent_host() -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("ws://{}/ws", listener.local_addr().unwrap());
        tokio::spawn(async move {
            let mut held = Vec::new();
            while let Ok((socket, _)) = listener.accept().await {
                held.push(socket);
            }
        });
        url
    }

    #[tokio::test]
    async fn an_op_taken_as_an_ssh_tunnel_drops_is_answered_without_waiting_for_it() {
        let (_shown, pipe, mut replies) = test_pipe(connected(None));
        pipe.send(op("a")).unwrap();
        let got = errors(&mut replies, 1, CONNECT_TIMEOUT + Duration::from_secs(2)).await;
        assert_eq!(got.get("a").map(String::as_str), Some(NOT_CONNECTED), "answered within the connect bound: {got:?}");
    }

    #[tokio::test]
    async fn an_op_a_pipe_still_holds_when_its_host_is_removed_gets_an_error() {
        let url = silent_host().await;
        let (_shown, pipe, mut replies) = test_pipe(connected(Some(url.clone())));
        pipe.send(op("a")).unwrap();
        drop(pipe);
        let got = errors(&mut replies, 1, Duration::from_secs(2)).await;
        assert_eq!(got.get("a").map(String::as_str), Some("no such host"), "{got:?}");
    }

    #[tokio::test]
    async fn every_op_a_failed_write_leaves_unsent_gets_an_error() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("ws://{}/ws", listener.local_addr().unwrap());
        tokio::spawn(async move {
            let (socket, _) = listener.accept().await.unwrap();
            let ws = tokio_tungstenite::accept_async(socket).await.unwrap();
            tokio::time::sleep(Duration::from_millis(300)).await;
            drop(ws);
        });
        let (_shown, pipe, mut replies) = test_pipe(connected(Some(url)));
        let big = json!({ "op": "attach.put", "host": "h", "ref": "a", "data": "x".repeat(24 << 20) });
        pipe.send(big).unwrap();
        pipe.send(op("b")).unwrap();
        pipe.send(op("c")).unwrap();
        let got = errors(&mut replies, 3, Duration::from_secs(5)).await;
        for r in ["a", "b", "c"] {
            assert_eq!(got.get(r).map(String::as_str), Some(NOT_CONNECTED), "{r} answered: {got:?}");
        }
    }

    const LOST: &str = "Lost the connection to box before it answered. This may have gone through; check once it's back.";

    type HostWs = tokio_tungstenite::WebSocketStream<tokio::net::TcpStream>;

    async fn host_with<F, Fut>(script: F) -> String
    where
        F: FnOnce(HostWs) -> Fut + Send + 'static,
        Fut: std::future::Future<Output = ()> + Send,
    {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("ws://{}/ws", listener.local_addr().unwrap());
        tokio::spawn(async move {
            let (socket, _) = listener.accept().await.unwrap();
            drop(listener);
            let config = tokio_tungstenite::tungstenite::protocol::WebSocketConfig { max_message_size: None, max_frame_size: None, ..Default::default() };
            let ws = tokio_tungstenite::accept_async_with_config(socket, Some(config)).await.unwrap();
            script(ws).await;
        });
        url
    }

    async fn read_op(ws: &mut HostWs) -> Value {
        loop {
            match ws.next().await {
                Some(Ok(Message::Text(text))) => return serde_json::from_str(&text).unwrap(),
                Some(Ok(_)) => continue,
                other => panic!("the pipe went away: {:?}", other.map(|r| r.map(|_| ()))),
            }
        }
    }

    async fn say(ws: &mut HostWs, msg: Value) {
        ws.send(Message::Text(msg.to_string())).await.unwrap();
    }

    async fn page_gets(replies: &mut mpsc::UnboundedReceiver<String>, stop: impl Fn(&Value) -> bool, quiet: Duration) -> Vec<Value> {
        let mut got = Vec::new();
        let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
        while let Ok(Some(text)) = tokio::time::timeout_at(deadline, replies.recv()).await {
            let reply: Value = serde_json::from_str(&text).unwrap();
            let done = stop(&reply);
            got.push(reply);
            if done {
                break;
            }
        }
        let deadline = tokio::time::Instant::now() + quiet;
        while let Ok(Some(text)) = tokio::time::timeout_at(deadline, replies.recv()).await {
            got.push(serde_json::from_str(&text).unwrap());
        }
        got
    }

    fn errors_in(got: &[Value]) -> Vec<&Value> {
        got.iter().filter(|r| r["op"] == "error").collect()
    }

    #[tokio::test]
    async fn an_op_the_host_took_gets_one_answer_when_the_connection_drops_before_its_reply() {
        let url = host_with(|mut ws| async move {
            let a = read_op(&mut ws).await;
            say(&mut ws, json!({ "op": "session.renamed", "ref": a["ref"] })).await;
            read_op(&mut ws).await;
            read_op(&mut ws).await;
        })
        .await;
        let (_shown, pipe, mut replies) = test_pipe(connected(Some(url)));
        pipe.send(json!({ "op": "session.rename", "sessionId": "h~s1", "title": "x", "ref": "a" })).unwrap();
        pipe.send(op("b")).unwrap();
        pipe.send(json!({ "op": "session.send", "sessionId": "h~s1", "text": "hi" })).unwrap();
        let got = page_gets(&mut replies, |r| r["op"] == "host.down", Duration::from_millis(1500)).await;
        let answers = |r: &str| got.iter().filter(|m| m["ref"] == r).count();
        assert_eq!((answers("a"), answers("b")), (1, 1), "one answer each: {got:?}");
        let errors = errors_in(&got);
        assert_eq!(errors.len(), 1, "only `b` gets an error: {got:?}");
        assert_eq!((errors[0]["ref"].as_str(), errors[0]["message"].as_str(), errors[0]["for"].as_str()), (Some("b"), Some(LOST), Some("session.open")));
    }

    #[tokio::test]
    async fn an_op_the_host_took_gets_one_answer_when_its_pipe_is_dropped() {
        let (took, taken) = tokio::sync::oneshot::channel();
        let url = host_with(|mut ws| async move {
            read_op(&mut ws).await;
            let _ = took.send(());
            std::future::pending::<()>().await;
            drop(ws);
        })
        .await;
        let (_shown, pipe, mut replies) = test_pipe(connected(Some(url)));
        pipe.send(op("a")).unwrap();
        taken.await.unwrap();
        drop(pipe);
        let got = page_gets(&mut replies, |r| r["op"] == "error", Duration::from_millis(500)).await;
        let errors = errors_in(&got);
        assert_eq!(errors.len(), 1, "{got:?}");
        assert_eq!((errors[0]["ref"].as_str(), errors[0]["message"].as_str()), (Some("a"), Some(LOST)));
    }

    #[tokio::test]
    async fn an_op_being_written_when_its_pipe_is_dropped_gets_one_answer() {
        let (opened, open) = tokio::sync::oneshot::channel();
        let url = host_with(|ws| async move {
            let _ = opened.send(());
            std::future::pending::<()>().await;
            drop(ws);
        })
        .await;
        let (_shown, pipe, mut replies) = test_pipe(connected(Some(url)));
        pipe.send(json!({ "op": "attach.put", "host": "h", "ref": "a", "data": "x".repeat(24 << 20) })).unwrap();
        open.await.unwrap();
        tokio::time::sleep(Duration::from_millis(300)).await;
        drop(pipe);
        let got = page_gets(&mut replies, |r| r["op"] == "error", Duration::from_millis(500)).await;
        let errors = errors_in(&got);
        assert_eq!(errors.len(), 1, "{got:?}");
        assert_eq!((errors[0]["ref"].as_str(), errors[0]["message"].as_str()), (Some("a"), Some(LOST)));
    }

    #[tokio::test]
    async fn ops_a_page_waits_on_without_a_ref_get_one_answer_too() {
        let url = host_with(|mut ws| async move {
            say(&mut ws, json!({ "op": "snapshot", "sessions": [] })).await;
            let create = read_op(&mut ws).await;
            let mut created = json!({ "op": "created", "sessionId": "s9" });
            if !create["ref"].is_null() {
                created["ref"] = create["ref"].clone();
            }
            say(&mut ws, created).await;
            let approve = read_op(&mut ws).await;
            say(&mut ws, json!({ "op": "event", "sessionId": approve["sessionId"], "seq": 3, "event": { "type": "approval_resolved", "requestId": approve["requestId"], "decision": "accept" } })).await;
            let add = read_op(&mut ws).await;
            say(&mut ws, json!({ "op": "mcp.change", "engine": add["engine"], "account": "default", "name": add["name"], "state": "done" })).await;
            for _ in 0..3 {
                read_op(&mut ws).await;
            }
        })
        .await;
        let (_shown, pipe, mut replies) = test_pipe(connected(Some(url)));
        let create = json!({ "op": "session.create", "host": "h", "engine": "codex", "model": "m", "effort": "low", "cwd": "/x", "text": "go" });
        let approve = |r: &str| json!({ "op": "session.approve", "sessionId": "h~s1", "requestId": r, "decision": "accept" });
        let add = |n: &str| json!({ "op": "mcp.add", "host": "h", "engine": "claude", "name": n, "url": "https://x.example/mcp" });
        for msg in [create.clone(), approve("r1"), add("one"), create, approve("r2"), add("two")] {
            pipe.send(msg).unwrap();
        }
        let got = page_gets(&mut replies, |r| r["op"] == "host.down", Duration::from_millis(1500)).await;
        let created: Vec<&Value> = got.iter().filter(|r| r["op"] == "created").collect();
        assert_eq!(created.len(), 1, "{got:?}");
        assert_eq!((created[0]["sessionId"].as_str(), created[0].get("ref")), (Some("h~s9"), None), "{got:?}");
        let errors = errors_in(&got);
        let mut failed: Vec<&str> = errors.iter().map(|e| e["for"].as_str().unwrap_or_default()).collect();
        failed.sort();
        assert_eq!(failed, ["mcp.add", "session.approve", "session.create"], "one error for each op left unanswered: {got:?}");
        for e in errors {
            assert_eq!((e["message"].as_str(), e.get("ref")), (Some(LOST), None), "{e}");
        }
    }

    #[tokio::test]
    async fn a_host_that_resyncs_its_page_settles_what_its_news_would_have() {
        let url = host_with(|mut ws| async move {
            say(&mut ws, json!({ "op": "snapshot", "sessions": [] })).await;
            read_op(&mut ws).await;
            say(&mut ws, json!({ "op": "snapshot", "sessions": [] })).await;
            read_op(&mut ws).await;
        })
        .await;
        let (_shown, pipe, mut replies) = test_pipe(connected(Some(url)));
        let approve = |r: &str| json!({ "op": "session.approve", "sessionId": "h~s1", "requestId": r, "decision": "accept" });
        pipe.send(approve("r1")).unwrap();
        let mut seen = 0;
        while seen < 2 {
            let text = tokio::time::timeout(Duration::from_secs(5), replies.recv()).await.unwrap().unwrap();
            seen += usize::from(serde_json::from_str::<Value>(&text).unwrap()["op"] == "host.snapshot");
        }
        pipe.send(approve("r2")).unwrap();
        let got = page_gets(&mut replies, |r| r["op"] == "host.down", Duration::from_millis(1000)).await;
        assert_eq!(errors_in(&got).len(), 1, "{got:?}");
    }

    #[tokio::test]
    async fn the_pipe_s_own_errors_name_their_host_and_come_after_it_went_down() {
        let url = host_with(|mut ws| async move {
            read_op(&mut ws).await;
            read_op(&mut ws).await;
        })
        .await;
        let (_shown, pipe, mut replies) = test_pipe(connected(Some(url)));
        pipe.send(op("a")).unwrap();
        pipe.send(json!({ "op": "mcp.remove", "host": "h", "engine": "claude", "server": "linear" })).unwrap();
        let got = page_gets(&mut replies, |r| r["op"] == "error" && r["for"] == "mcp.remove", Duration::from_millis(500)).await;
        let down = got.iter().position(|r| r["op"] == "host.down").expect("host.down");
        let errors: Vec<(usize, &Value)> = got.iter().enumerate().filter(|(_, r)| r["op"] == "error").collect();
        assert_eq!(errors.len(), 2, "{got:?}");
        for (i, e) in errors {
            assert_eq!(e["hostId"], "h", "{e}");
            assert!(i > down, "after host.down: {got:?}");
        }
        let (_shown, pipe, mut replies) = test_pipe(connected(None));
        pipe.send(op("b")).unwrap();
        let got = errors_in(&page_gets(&mut replies, |r| r["op"] == "error", Duration::from_millis(100)).await).into_iter().cloned().collect::<Vec<_>>();
        assert_eq!((got.len(), got[0]["hostId"].as_str()), (1, Some("h")), "{got:?}");
        let url = silent_host().await;
        let (_shown, pipe, mut replies) = test_pipe(connected(Some(url)));
        pipe.send(op("c")).unwrap();
        drop(pipe);
        let got = errors_in(&page_gets(&mut replies, |r| r["op"] == "error", Duration::from_millis(100)).await).into_iter().cloned().collect::<Vec<_>>();
        assert_eq!((got.len(), got[0]["hostId"].as_str()), (1, Some("h")), "{got:?}");
    }

    #[tokio::test]
    async fn a_host_from_before_v0_18_is_not_reported_lost_for_the_sessions_it_made() {
        let url = host_with(|mut ws| async move {
            say(&mut ws, json!({ "op": "snapshot", "sessions": [] })).await;
            for sid in ["s8", "s9"] {
                read_op(&mut ws).await;
                say(&mut ws, json!({ "op": "created", "sessionId": sid })).await;
            }
            tokio::time::sleep(Duration::from_millis(300)).await;
            let _ = ws.close(None).await;
        })
        .await;
        let (_shown, pipe, mut replies) = test_pipe(connected(Some(url)));
        let create = json!({ "op": "session.create", "host": "h", "engine": "codex", "model": "m", "effort": "low", "cwd": "/x", "text": "go" });
        pipe.send(create.clone()).unwrap();
        let mut ios = create;
        ios["ref"] = json!("m1");
        pipe.send(ios).unwrap();
        let got = page_gets(&mut replies, |r| r["op"] == "host.down", Duration::from_millis(1000)).await;
        assert_eq!(got.iter().filter(|r| r["op"] == "created").count(), 2, "{got:?}");
        assert!(errors_in(&got).is_empty(), "no error: {got:?}");
    }

    #[tokio::test]
    async fn a_healthy_host_answers_every_op_once_and_in_order() {
        let (n, big) = (300, 16usize << 20);
        let url = host_with(move |mut ws| async move {
            for _ in 0..n + 2 {
                let op = read_op(&mut ws).await;
                if op["ref"].is_null() {
                    continue;
                }
                let reply = if op["op"] == "attach.put" {
                    json!({ "op": "attach.stored", "ref": op["ref"], "attachment": { "id": "a1", "size": op["data"].as_str().map_or(0, str::len) } })
                } else {
                    json!({ "op": "session.renamed", "ref": op["ref"] })
                };
                say(&mut ws, reply).await;
            }
            let _ = ws.close(None).await;
        })
        .await;
        let (_shown, pipe, mut replies) = test_pipe(connected(Some(url)));
        pipe.send(json!({ "op": "attach.put", "host": "h", "ref": "big", "data": "x".repeat(big) })).unwrap();
        for i in 0..n {
            pipe.send(json!({ "op": "session.rename", "sessionId": "h~s1", "title": "t", "ref": format!("r{i}") })).unwrap();
        }
        pipe.send(json!({ "op": "session.send", "sessionId": "h~s1", "text": "no answer wanted" })).unwrap();
        let got = page_gets(&mut replies, |r| r["op"] == "host.down", Duration::from_millis(1500)).await;
        assert!(errors_in(&got).is_empty(), "no error: {:?}", errors_in(&got));
        let refs: Vec<&str> = got.iter().filter_map(|r| r["ref"].as_str()).collect();
        let want: Vec<String> = std::iter::once("big".to_string()).chain((0..n).map(|i| format!("r{i}"))).collect();
        assert_eq!(refs, want, "every op answered once, in the order sent");
        assert_eq!(got[0]["attachment"]["size"], big, "the upload arrived whole");
    }
}
