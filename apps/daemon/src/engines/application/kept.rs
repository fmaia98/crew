use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use anyhow::{anyhow, bail, Context, Result};
use base64::Engine as _;
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::{mpsc, oneshot};

use crate::app::App;
use crate::engines::domain::kept::{live_prefix, saved, Out};
use crate::engines::infra::kept::{launch, Sink, Spec};

const SUPPORTED: std::ops::RangeInclusive<u64> = 1..=crate::engines::infra::keeper::PROTOCOL;

pub struct Keeper {
    tx: mpsc::UnboundedSender<String>,
    sinks: Mutex<HashMap<String, Sink>>,
    spawning: Mutex<HashMap<u64, Sink>>,
    replies: Mutex<HashMap<u64, oneshot::Sender<Value>>>,
    next: AtomicU64,
    pub outside: bool,
    dead: AtomicBool,
    pub hello: Mutex<Value>,
}

impl Keeper {
    fn new(tx: mpsc::UnboundedSender<String>, mut rx: mpsc::UnboundedReceiver<String>, outside: bool) -> Arc<Keeper> {
        let k = Arc::new(Keeper {
            tx,
            sinks: Mutex::new(HashMap::new()),
            spawning: Mutex::new(HashMap::new()),
            replies: Mutex::new(HashMap::new()),
            next: AtomicU64::new(1),
            outside,
            dead: AtomicBool::new(false),
            hello: Mutex::new(Value::Null),
        });
        let reader = Arc::downgrade(&k);
        tokio::spawn(async move {
            while let Some(line) = rx.recv().await {
                let Some(k) = reader.upgrade() else { return };
                let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
                k.on_message(msg);
            }
            if let Some(k) = reader.upgrade() {
                k.lost();
            }
        });
        k
    }

    fn on_message(&self, msg: Value) {
        match msg["op"].as_str().unwrap_or("") {
            "out" => {
                let data = base64::engine::general_purpose::STANDARD.decode(msg["data"].as_str().unwrap_or("")).unwrap_or_default();
                if let Some(sink) = self.sinks.lock().unwrap().get_mut(msg["id"].as_str().unwrap_or("")) {
                    sink.feed(msg["offset"].as_u64().unwrap_or(0), &data);
                }
            }
            "exit" => {
                if let Some(sink) = self.sinks.lock().unwrap().remove(msg["id"].as_str().unwrap_or("")) {
                    if sink.lines && !sink.pending.is_empty() {
                        let end = sink.at + sink.pending.len() as u64;
                        let _ = sink.tx.send(Out::Line(String::from_utf8_lossy(&sink.pending).into_owned(), end));
                    }
                    let _ = sink.tx.send(Out::Exit);
                }
            }
            _ => {
                let Some(r) = msg["ref"].as_u64() else { return };
                if msg["op"] == "spawned" {
                    if let (Some(sink), Some(id)) = (self.spawning.lock().unwrap().remove(&r), msg["id"].as_str()) {
                        self.sinks.lock().unwrap().insert(id.to_string(), sink);
                    }
                } else {
                    self.spawning.lock().unwrap().remove(&r);
                }
                if let Some(tx) = self.replies.lock().unwrap().remove(&r) {
                    let _ = tx.send(msg);
                }
            }
        }
    }

    fn lost(&self) {
        self.dead.store(true, Ordering::Relaxed);
        if self.outside {
            eprintln!("yardd: lost the connection to the keeper");
        }
        for (_, sink) in self.sinks.lock().unwrap().drain() {
            let _ = sink.tx.send(Out::Exit);
        }
        self.replies.lock().unwrap().clear();
        self.spawning.lock().unwrap().clear();
    }

    pub fn alive(&self) -> bool {
        !self.dead.load(Ordering::Relaxed) && !self.tx.is_closed()
    }

    fn send(&self, msg: Value) {
        let _ = self.tx.send(msg.to_string());
    }

    async fn request(&self, mut msg: Value, sink: Option<Sink>) -> Result<Value> {
        let r = self.next.fetch_add(1, Ordering::Relaxed);
        msg["ref"] = json!(r);
        let (tx, rx) = oneshot::channel();
        self.replies.lock().unwrap().insert(r, tx);
        if let Some(sink) = sink {
            self.spawning.lock().unwrap().insert(r, sink);
        }
        self.send(msg);
        let reply = tokio::time::timeout(Duration::from_secs(15), rx)
            .await
            .map_err(|_| anyhow!("the keeper did not answer"))?
            .map_err(|_| anyhow!("the keeper went away"))?;
        if reply["op"] == "error" {
            bail!("{}", reply["message"].as_str().unwrap_or("the keeper refused"));
        }
        Ok(reply)
    }

    pub fn procs(&self) -> Vec<Value> {
        self.hello.lock().unwrap()["procs"].as_array().cloned().unwrap_or_default()
    }

    pub fn adopt(self: &Arc<Self>, p: &Value, from: u64, lines: bool) -> (Proc, mpsc::UnboundedReceiver<Out>) {
        let id = p["id"].as_str().unwrap_or("").to_string();
        let (tx, rx) = mpsc::unbounded_channel();
        self.sinks.lock().unwrap().insert(id.clone(), Sink { lines, pending: Vec::new(), at: from, tx });
        self.send(json!({ "op": "attach", "id": id, "from": from }));
        let proc = Proc { id, pid: p["pid"].as_u64().unwrap_or(0) as u32, keeper: self.clone() };
        (proc, rx)
    }

    pub fn ack(&self, id: &str, offset: u64) {
        if self.outside {
            self.send(json!({ "op": "ack", "id": id, "offset": offset }));
        }
    }
}

#[derive(Clone)]
pub struct Proc {
    pub id: String,
    pub pid: u32,
    keeper: Arc<Keeper>,
}

impl Proc {
    pub fn write(&self, data: &[u8]) {
        self.keeper.send(json!({ "op": "write", "id": self.id, "data": base64::engine::general_purpose::STANDARD.encode(data) }));
    }

    pub fn write_line(&self, line: &str) {
        let mut data = Vec::with_capacity(line.len() + 1);
        data.extend_from_slice(line.as_bytes());
        data.push(b'\n');
        self.write(&data);
    }

    pub fn resize(&self, cols: u16, rows: u16) {
        self.keeper.send(json!({ "op": "resize", "id": self.id, "cols": cols, "rows": rows }));
    }

    pub fn kill(&self) {
        self.keeper.send(json!({ "op": "kill", "id": self.id }));
    }

    pub fn forget(&self, app: &App) {
        self.keeper.send(json!({ "op": "forget", "id": self.id }));
        app.store.live_drop_prefix(&live_prefix(&self.id));
    }

    pub fn kept(&self) -> bool {
        self.keeper.outside
    }

    pub fn processed(&self, app: &App, end: u64) -> Option<crate::sessions::store::LineGuard> {
        self.kept().then(|| app.store.line(&self.id, end))
    }

    pub fn save(&self, app: &App, key: &str, value: Option<Value>) {
        if self.kept() {
            app.store.live(&format!("{}{key}", live_prefix(&self.id)), value);
        }
    }
}

#[derive(Default)]
pub struct Slot {
    current: Arc<Mutex<Option<Arc<Keeper>>>>,
    starting: tokio::sync::Mutex<()>,
}

impl Slot {
    pub fn get(&self) -> Option<Arc<Keeper>> {
        self.current.lock().unwrap().clone()
    }

    pub fn live(&self) -> bool {
        self.get().is_some_and(|k| k.outside && k.alive())
    }
}

pub async fn spawn(app: &App, spec: Spec) -> Result<(Proc, mpsc::UnboundedReceiver<Out>)> {
    let keeper = current(app).await;
    let (tx, rx) = mpsc::unbounded_channel();
    let sink = Sink { lines: spec.pty.is_none(), pending: Vec::new(), at: 0, tx };
    let mut msg = json!({
        "op": "spawn",
        "cmd": spec.program,
        "args": spec.args,
        "env": spec.env.iter().map(|(k, v)| json!([k, v])).collect::<Vec<_>>(),
        "cwd": spec.cwd,
        "stderr": if spec.stderr { "inherit" } else { "null" },
        "tag": spec.tag,
    });
    if let Some((cols, rows)) = spec.pty {
        msg["pty"] = json!({ "cols": cols, "rows": rows });
    }
    let reply = keeper.request(msg, Some(sink)).await?;
    let id = reply["id"].as_str().context("the keeper gave no id")?.to_string();
    let pid = reply["pid"].as_u64().unwrap_or(0) as u32;
    Ok((Proc { id, pid, keeper }, rx))
}

pub async fn current(app: &App) -> Arc<Keeper> {
    if let Some(k) = app.keeper.get().filter(|k| k.alive()) {
        return k;
    }
    let _one = app.keeper.starting.lock().await;
    if let Some(k) = app.keeper.get().filter(|k| k.alive()) {
        return k;
    }
    let k = match outside(app).await {
        Ok(k) => k,
        Err(e) => {
            if enabled() {
                eprintln!("yardd: no keeper ({e:#}); engines and terminals stop with yardd");
            }
            inside().await
        }
    };
    *app.keeper.current.lock().unwrap() = Some(k.clone());
    k
}

fn enabled() -> bool {
    !matches!(std::env::var("YARD_KEEPER").as_deref(), Ok("off" | "0" | "false"))
}

async fn inside() -> Arc<Keeper> {
    let core = crate::engines::infra::keeper::Core::new(true);
    let (tx, rx) = core.connect();
    let k = Keeper::new(tx, rx, false);
    let hello = k.request(json!({ "op": "hello" }), None).await.unwrap_or(Value::Null);
    *k.hello.lock().unwrap() = hello;
    k
}

async fn outside(app: &App) -> Result<Arc<Keeper>> {
    if !enabled() {
        bail!("turned off by YARD_KEEPER");
    }
    let data = crate::platform::paths::data_dir();
    let socket = crate::engines::infra::keeper::socket_path(&data);
    if let Ok(k) = connect(&socket).await {
        return check(app, k);
    }
    launch(&data, &socket)?;
    for _ in 0..100 {
        tokio::time::sleep(Duration::from_millis(50)).await;
        if let Ok(k) = connect(&socket).await {
            return check(app, k);
        }
    }
    bail!("the keeper did not answer on {}", socket.display())
}

fn check(app: &App, k: Arc<Keeper>) -> Result<Arc<Keeper>> {
    let protocol = k.hello.lock().unwrap()["protocol"].as_u64().unwrap_or(0);
    if SUPPORTED.contains(&protocol) {
        return Ok(k);
    }
    replace_later(app.keeper.current.clone());
    bail!("the keeper speaks protocol {protocol}, this yardd {SUPPORTED:?}")
}

fn replace_later(slot: Arc<Mutex<Option<Arc<Keeper>>>>) {
    static WAITING: AtomicBool = AtomicBool::new(false);
    if WAITING.swap(true, Ordering::Relaxed) {
        return;
    }
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(30)).await;
            let data = crate::platform::paths::data_dir();
            let socket = crate::engines::infra::keeper::socket_path(&data);
            if connect(&socket).await.is_err() && launch(&data, &socket).is_ok() {
                for _ in 0..100 {
                    tokio::time::sleep(Duration::from_millis(50)).await;
                    if let Ok(k) = connect(&socket).await {
                        if SUPPORTED.contains(&k.hello.lock().unwrap()["protocol"].as_u64().unwrap_or(0)) {
                            eprintln!("yardd: the old keeper is gone; new processes go to a new one");
                            *slot.lock().unwrap() = Some(k);
                            WAITING.store(false, Ordering::Relaxed);
                            return;
                        }
                    }
                }
            }
        }
    });
}

async fn connect(socket: &Path) -> Result<Arc<Keeper>> {
    let stream = tokio::net::UnixStream::connect(socket).await?;
    let (read, mut write) = stream.into_split();
    let (to_keeper, mut outgoing) = mpsc::unbounded_channel::<String>();
    let (incoming, from_keeper) = mpsc::unbounded_channel::<String>();
    tokio::spawn(async move {
        while let Some(line) = outgoing.recv().await {
            if write.write_all(line.as_bytes()).await.is_err() || write.write_all(b"\n").await.is_err() {
                break;
            }
        }
    });
    tokio::spawn(async move {
        let mut lines = BufReader::new(read).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            if incoming.send(line).is_err() {
                break;
            }
        }
    });
    let k = Keeper::new(to_keeper, from_keeper, true);
    let hello = k.request(json!({ "op": "hello", "protocol": crate::engines::infra::keeper::PROTOCOL, "version": env!("CARGO_PKG_VERSION") }), None).await?;
    *k.hello.lock().unwrap() = hello;
    Ok(k)
}

pub fn alive_turns(keeper: &Keeper, live: &HashMap<String, Value>) -> std::collections::HashSet<String> {
    let mut alive = std::collections::HashSet::new();
    for p in keeper.procs() {
        let id = p["id"].as_str().unwrap_or("");
        let tag = &p["tag"];
        match tag["kind"].as_str().unwrap_or("") {
            "claude" => {
                if let Some(sid) = tag["sid"].as_str() {
                    alive.insert(sid.to_string());
                }
            }
            "codex" => {
                for (key, value) in saved(live, id) {
                    let sid = if key.starts_with("codex-thread:") {
                        value.as_str().filter(|sid| live.contains_key(&format!("s:{sid}:codex-turn")))
                    } else if key.starts_with("codex-rpc:") {
                        value["sid"].as_str()
                    } else {
                        None
                    };
                    if let Some(sid) = sid {
                        alive.insert(sid.to_string());
                    }
                }
            }
            "acp" => {
                for (key, value) in saved(live, id) {
                    if let (true, Some(sid)) = (key.starts_with("acp-prompt:"), value["sid"].as_str()) {
                        alive.insert(sid.to_string());
                    }
                }
            }
            _ => {}
        }
    }
    alive
}

pub fn reattach(app: &Arc<App>, keeper: &Arc<Keeper>, live: &HashMap<String, Value>) {
    let procs = keeper.procs();
    let mut adopted = 0;
    for p in &procs {
        let id = p["id"].as_str().unwrap_or("").to_string();
        let tag = &p["tag"];
        let kind = tag["kind"].as_str().unwrap_or("");
        let sid = tag["sid"].as_str().unwrap_or("");
        let account = tag["account"].as_str().unwrap_or("");
        let account_known = account == crate::shared::account::DEFAULT || app.accounts.all().iter().any(|a| a.id == account);
        let owned = match kind {
            "claude" | "term" => app.meta(sid).is_some(),
            "codex" | "acp" => account_known,
            _ => false,
        };
        if !owned {
            keeper.send(json!({ "op": "forget", "id": id }));
            app.store.live_drop_prefix(&live_prefix(&id));
            continue;
        }
        let from = live.get(&format!("{}off", live_prefix(&id))).and_then(|v| v.as_u64()).unwrap_or(0);
        let exited = p["exit"].is_object();
        let (proc, out) = keeper.adopt(p, if kind == "term" { 0 } else { from }, kind != "term");
        match kind {
            "claude" => crate::engines::application::claude::adopt(app, sid, proc, out),
            "codex" => crate::engines::application::codex::adopt(app, account, proc, out, live),
            "acp" => crate::engines::application::acp::adopt(app, tag["engine"].as_str().unwrap_or(""), account, proc, out, live),
            _ => crate::workspace::pty::adopt(app, tag, proc, out, exited),
        }
        adopted += 1;
    }
    let kept: std::collections::HashSet<&str> = procs.iter().filter_map(|p| p["id"].as_str()).collect();
    let mut stale = std::collections::HashSet::new();
    for key in live.keys() {
        if let Some(id) = key.strip_prefix("p:").and_then(|rest| rest.split(':').next()) {
            if !kept.contains(id) {
                stale.insert(id.to_string());
            }
        }
    }
    for id in stale {
        app.store.live_drop_prefix(&live_prefix(&id));
    }
    if keeper.outside {
        let pid = keeper.hello.lock().unwrap()["pid"].as_u64().unwrap_or(0);
        eprintln!("yardd: keeper pid {pid}, {adopted} running processes picked up");
    }
}

pub fn ack_saved(app: &Arc<App>) {
    let slot = app.keeper.current.clone();
    app.store.set_acker(Box::new(move |id, offset| {
        if let Some(k) = slot.lock().unwrap().as_ref() {
            k.ack(id, offset);
        }
    }));
}
