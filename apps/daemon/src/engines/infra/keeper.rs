use std::collections::{HashMap, VecDeque};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::{bail, Context, Result};
use base64::Engine as _;
use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::sync::{mpsc, Notify};

pub const PROTOCOL: u64 = 1;

const PIPE_LIMIT: usize = 32 << 20;

const PTY_KEEP: usize = 256 * 1024;

const IDLE: Duration = Duration::from_secs(60);

fn b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

pub(in crate::engines) enum Input {
    Data(Vec<u8>),
    Close,
}

pub(in crate::engines) struct Pty {
    master: Box<dyn MasterPty + Send>,
}

pub(in crate::engines) struct Proc {
    pid: u32,
    tag: Value,
    pty: Option<Pty>,
    buf: VecDeque<u8>,
    start: u64,
    exit: Option<Value>,
    attached: bool,
    input: Option<mpsc::UnboundedSender<Input>>,
    room: Arc<Notify>,
    started: u64,
}

impl Proc {
    fn end(&self) -> u64 {
        self.start + self.buf.len() as u64
    }

    fn view(&self, id: &str) -> Value {
        json!({
            "id": id,
            "pid": self.pid,
            "tag": self.tag,
            "pty": self.pty.is_some(),
            "start": self.start,
            "end": self.end(),
            "exit": self.exit,
            "started": self.started,
        })
    }
}

pub(in crate::engines) struct Client {
    n: u64,
    tx: mpsc::UnboundedSender<String>,
}

pub struct Core {
    procs: Mutex<HashMap<String, Proc>>,
    client: Mutex<Option<Client>>,
    alone_since: Mutex<Option<Instant>>,
    next: AtomicU64,
    epoch: String,
    in_process: bool,
    shutdown: Notify,
}

impl Core {
    pub fn new(in_process: bool) -> Arc<Core> {
        Arc::new(Core {
            procs: Mutex::new(HashMap::new()),
            client: Mutex::new(None),
            alone_since: Mutex::new(Some(Instant::now())),
            next: AtomicU64::new(1),
            epoch: format!("{:x}", now_ms()),
            in_process,
            shutdown: Notify::new(),
        })
    }

    pub fn connect(self: &Arc<Self>) -> (mpsc::UnboundedSender<String>, mpsc::UnboundedReceiver<String>) {
        let n = self.next.fetch_add(1, Ordering::Relaxed);
        let (out_tx, out_rx) = mpsc::unbounded_channel();
        {
            let mut procs = self.procs.lock().unwrap();
            for p in procs.values_mut() {
                p.attached = false;
            }
            *self.client.lock().unwrap() = Some(Client { n, tx: out_tx });
        }
        *self.alone_since.lock().unwrap() = None;
        let (in_tx, mut in_rx) = mpsc::unbounded_channel::<String>();
        let core = self.clone();
        tokio::spawn(async move {
            while let Some(line) = in_rx.recv().await {
                match serde_json::from_str::<Value>(&line) {
                    Ok(msg) => core.handle(n, &msg),
                    Err(_) => core.send(n, json!({ "op": "error", "message": "not JSON" })),
                }
            }
            core.disconnect(n);
        });
        (in_tx, out_rx)
    }

    fn disconnect(&self, n: u64) {
        let mut procs = self.procs.lock().unwrap();
        let mut client = self.client.lock().unwrap();
        if client.as_ref().is_some_and(|c| c.n == n) {
            *client = None;
            for p in procs.values_mut() {
                p.attached = false;
            }
            *self.alone_since.lock().unwrap() = Some(Instant::now());
        }
    }

    fn send(&self, n: u64, msg: Value) {
        if let Some(c) = self.client.lock().unwrap().as_ref().filter(|c| c.n == n) {
            let _ = c.tx.send(msg.to_string());
        }
    }

    fn send_current(&self, msg: Value) {
        if let Some(c) = self.client.lock().unwrap().as_ref() {
            let _ = c.tx.send(msg.to_string());
        }
    }

    fn live(&self) -> usize {
        self.procs.lock().unwrap().values().filter(|p| p.exit.is_none()).count()
    }

    fn handle(self: &Arc<Self>, n: u64, msg: &Value) {
        let reference = msg["ref"].clone();
        let answer = |r: Result<Value>| {
            let mut out = match r {
                Ok(v) => v,
                Err(e) => json!({ "op": "error", "message": format!("{e:#}") }),
            };
            if !reference.is_null() {
                out["ref"] = reference.clone();
            }
            out
        };
        let id = msg["id"].as_str().unwrap_or("");
        match msg["op"].as_str().unwrap_or("") {
            "hello" => {
                let procs: Vec<Value> = {
                    let procs = self.procs.lock().unwrap();
                    let mut list: Vec<(&String, &Proc)> = procs.iter().collect();
                    list.sort_by_key(|(_, p)| p.started);
                    list.into_iter().map(|(id, p)| p.view(id)).collect()
                };
                let reply = json!({
                    "op": "hello",
                    "protocol": PROTOCOL,
                    "version": env!("CARGO_PKG_VERSION"),
                    "build": env!("YARD_BUILD_ID"),
                    "pid": std::process::id(),
                    "procs": procs,
                });
                self.send(n, answer(Ok(reply)));
            }
            "spawn" => {
                let r = self.spawn(msg);
                self.send(n, answer(r));
            }
            "attach" => {
                let from = msg["from"].as_u64().unwrap_or(0);
                let r = self.attach(id, from);
                if r.is_err() {
                    self.send(n, answer(r.map(|_| json!({ "op": "ok" }))));
                }
            }
            "write" => {
                let data = base64::engine::general_purpose::STANDARD.decode(msg["data"].as_str().unwrap_or("")).unwrap_or_default();
                self.input(id, Input::Data(data));
            }
            "close" => self.input(id, Input::Close),
            "resize" => {
                let procs = self.procs.lock().unwrap();
                if let Some(pty) = procs.get(id).filter(|p| p.exit.is_none()).and_then(|p| p.pty.as_ref()) {
                    let _ = pty.master.resize(size(msg["cols"].as_u64().unwrap_or(80) as u16, msg["rows"].as_u64().unwrap_or(24) as u16));
                }
            }
            "kill" => self.kill(id),
            "ack" => {
                let offset = msg["offset"].as_u64().unwrap_or(0);
                let mut procs = self.procs.lock().unwrap();
                if let Some(p) = procs.get_mut(id).filter(|p| p.pty.is_none()) {
                    trim(p, offset);
                    p.room.notify_one();
                }
            }
            "forget" => {
                self.kill(id);
                if let Some(p) = self.procs.lock().unwrap().remove(id) {
                    p.room.notify_one();
                }
            }
            "shutdown" => {
                if msg["force"].as_bool() == Some(true) || self.live() == 0 {
                    self.send(n, answer(Ok(json!({ "op": "ok" }))));
                    self.stop_all();
                    self.shutdown.notify_one();
                } else {
                    self.send(n, answer(Err(anyhow::anyhow!("{} processes are still running", self.live()))));
                }
            }
            other => self.send(n, answer(Err(anyhow::anyhow!("unknown op `{other}`")))),
        }
    }

    fn spawn(self: &Arc<Self>, msg: &Value) -> Result<Value> {
        let program = msg["cmd"].as_str().context("no cmd")?.to_string();
        let args: Vec<String> = msg["args"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default();
        let env: Vec<(String, String)> = msg["env"]
            .as_array()
            .map(|a| a.iter().filter_map(|pair| Some((pair[0].as_str()?.to_string(), pair[1].as_str()?.to_string()))).collect())
            .unwrap_or_default();
        let cwd = msg["cwd"].as_str().filter(|c| !c.is_empty()).map(str::to_string);
        let tag = msg["tag"].clone();
        let id = format!("{}-{}", self.epoch, self.next.fetch_add(1, Ordering::Relaxed));
        let pid = if msg["pty"].is_object() {
            let cols = msg["pty"]["cols"].as_u64().unwrap_or(80) as u16;
            let rows = msg["pty"]["rows"].as_u64().unwrap_or(24) as u16;
            self.spawn_pty(&id, &program, &args, &env, cwd.as_deref(), cols, rows, tag)?
        } else {
            let inherit = msg["stderr"] == "inherit";
            self.spawn_pipes(&id, &program, &args, &env, cwd.as_deref(), inherit, tag)?
        };
        Ok(json!({ "op": "spawned", "id": id, "pid": pid }))
    }

    #[allow(clippy::too_many_arguments)]
    fn spawn_pipes(
        self: &Arc<Self>,
        id: &str,
        program: &str,
        args: &[String],
        env: &[(String, String)],
        cwd: Option<&str>,
        inherit: bool,
        tag: Value,
    ) -> Result<u32> {
        let mut cmd = tokio::process::Command::new(program);
        cmd.args(args).env_clear().envs(env.iter().cloned()).stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).stderr(if inherit {
            std::process::Stdio::inherit()
        } else {
            std::process::Stdio::null()
        });
        if let Some(cwd) = cwd {
            cmd.current_dir(cwd);
        }
        let mut child = cmd.spawn().with_context(|| format!("could not start {program}"))?;
        let pid = child.id().unwrap_or(0);
        let mut stdin = child.stdin.take().context("no stdin")?;
        let mut stdout = child.stdout.take().context("no stdout")?;
        let (input, mut inputs) = mpsc::unbounded_channel::<Input>();
        let room = Arc::new(Notify::new());
        self.insert(
            id,
            Proc { pid, tag, pty: None, buf: VecDeque::new(), start: 0, exit: None, attached: true, input: Some(input), room: room.clone(), started: now_ms() },
        );
        tokio::spawn(async move {
            while let Some(i) = inputs.recv().await {
                match i {
                    Input::Data(d) => {
                        if stdin.write_all(&d).await.is_err() {
                            break;
                        }
                        let _ = stdin.flush().await;
                    }
                    Input::Close => break,
                }
            }
        });
        let core = self.clone();
        let id = id.to_string();
        tokio::spawn(async move {
            let mut chunk = vec![0u8; 64 * 1024];
            loop {
                loop {
                    let full = core.procs.lock().unwrap().get(&id).map(|p| p.buf.len() >= PIPE_LIMIT);
                    match full {
                        Some(true) => room.notified().await,
                        Some(false) => break,
                        None => break,
                    }
                }
                match stdout.read(&mut chunk).await {
                    Ok(0) | Err(_) => break,
                    Ok(n) => core.output(&id, &chunk[..n]),
                }
            }
            let status = child.wait().await.ok();
            core.exited(&id, status.and_then(|s| s.code()), signal_of(status));
        });
        Ok(pid)
    }

    #[allow(clippy::too_many_arguments)]
    fn spawn_pty(
        self: &Arc<Self>,
        id: &str,
        program: &str,
        args: &[String],
        env: &[(String, String)],
        cwd: Option<&str>,
        cols: u16,
        rows: u16,
        tag: Value,
    ) -> Result<u32> {
        let pair = native_pty_system().openpty(size(cols, rows))?;
        let mut cmd = CommandBuilder::new(program);
        cmd.args(args);
        cmd.env_clear();
        for (k, v) in env {
            cmd.env(k, v);
        }
        if let Some(cwd) = cwd {
            cmd.cwd(cwd);
        }
        let mut child = pair.slave.spawn_command(cmd)?;
        drop(pair.slave);
        let pid = child.process_id().unwrap_or(0);
        let mut reader = pair.master.try_clone_reader()?;
        let mut writer = pair.master.take_writer()?;
        let (input, mut inputs) = mpsc::unbounded_channel::<Input>();
        self.insert(
            id,
            Proc {
                pid,
                tag,
                pty: Some(Pty { master: pair.master }),
                buf: VecDeque::new(),
                start: 0,
                exit: None,
                attached: true,
                input: Some(input),
                room: Arc::new(Notify::new()),
                started: now_ms(),
            },
        );
        std::thread::spawn(move || {
            while let Some(i) = inputs.blocking_recv() {
                match i {
                    Input::Data(d) => {
                        if writer.write_all(&d).is_err() {
                            break;
                        }
                        let _ = writer.flush();
                    }
                    Input::Close => break,
                }
            }
        });
        let core = self.clone();
        let id = id.to_string();
        std::thread::spawn(move || {
            let mut chunk = [0u8; 8192];
            loop {
                match reader.read(&mut chunk) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => core.output(&id, &chunk[..n]),
                }
            }
            let status = child.wait().ok();
            core.exited(&id, status.map(|s| s.exit_code() as i32), None);
        });
        Ok(pid)
    }

    fn insert(&self, id: &str, p: Proc) {
        self.procs.lock().unwrap().insert(id.to_string(), p);
    }

    fn output(&self, id: &str, data: &[u8]) {
        let mut procs = self.procs.lock().unwrap();
        let Some(p) = procs.get_mut(id) else { return };
        let offset = p.end();
        p.buf.extend(data);
        if p.attached {
            self.send_current(json!({ "op": "out", "id": id, "offset": offset, "data": b64(data) }));
            if self.in_process && p.pty.is_none() {
                trim(p, offset + data.len() as u64);
            }
        }
        if p.pty.is_some() {
            let excess = p.buf.len().saturating_sub(PTY_KEEP);
            if excess > 0 {
                p.buf.drain(..excess);
                p.start += excess as u64;
            }
        }
    }

    fn exited(&self, id: &str, code: Option<i32>, signal: Option<i32>) {
        let mut procs = self.procs.lock().unwrap();
        let Some(p) = procs.get_mut(id) else { return };
        let exit = json!({ "code": code, "signal": signal });
        p.exit = Some(exit.clone());
        p.input = None;
        if p.attached {
            self.send_current(json!({ "op": "exit", "id": id, "exit": exit, "end": p.end() }));
        }
    }

    fn attach(&self, id: &str, from: u64) -> Result<()> {
        let mut procs = self.procs.lock().unwrap();
        let p = procs.get_mut(id).context("no such process")?;
        let asked = from;
        let from = from.clamp(p.start, p.end());
        let skip = (from - p.start) as usize;
        let rest: Vec<u8> = p.buf.iter().skip(skip).copied().collect();
        p.attached = true;
        let mut out = json!({ "op": "out", "id": id, "offset": from, "data": b64(&rest), "replay": true });
        if asked < from {
            out["gap"] = json!(true);
        }
        self.send_current(out);
        if let Some(exit) = &p.exit {
            self.send_current(json!({ "op": "exit", "id": id, "exit": exit, "end": p.end() }));
        }
        Ok(())
    }

    fn input(&self, id: &str, i: Input) {
        if let Some(tx) = self.procs.lock().unwrap().get(id).and_then(|p| p.input.as_ref()) {
            let _ = tx.send(i);
        }
    }

    fn kill(&self, id: &str) {
        let target = self.procs.lock().unwrap().get(id).filter(|p| p.exit.is_none()).map(|p| (p.pid, p.pty.is_some()));
        let Some((pid, pty)) = target else { return };
        if pid == 0 {
            return;
        }
        if !pty {
            signal(pid, libc::SIGKILL);
            return;
        }
        signal(pid, libc::SIGHUP);
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(250));
            if unsafe { libc::kill(pid as i32, 0) } == 0 {
                signal(pid, libc::SIGKILL);
            }
        });
    }

    fn stop_all(&self) {
        let ids: Vec<String> = self.procs.lock().unwrap().keys().cloned().collect();
        for id in ids {
            self.kill(&id);
        }
    }
}

fn trim(p: &mut Proc, offset: u64) {
    if offset <= p.start {
        return;
    }
    let drop = ((offset - p.start) as usize).min(p.buf.len());
    p.buf.drain(..drop);
    p.start += drop as u64;
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { cols: cols.clamp(20, 500), rows: rows.clamp(5, 300), pixel_width: 0, pixel_height: 0 }
}

fn signal(pid: u32, sig: i32) {
    unsafe {
        libc::kill(pid as i32, sig);
    }
}

#[cfg(unix)]
fn signal_of(status: Option<std::process::ExitStatus>) -> Option<i32> {
    use std::os::unix::process::ExitStatusExt;

    status.and_then(|s| s.signal())
}

pub fn socket_path(data: &Path) -> PathBuf {
    let name = format!("keeper-v{PROTOCOL}.sock");
    let preferred = data.join(&name);
    if preferred.as_os_str().len() < 100 {
        return preferred;
    }
    let uid = unsafe { libc::getuid() };
    PathBuf::from(format!("/tmp/yard-{uid}")).join(format!("{:016x}-{name}", hash(&data.to_string_lossy())))
}

pub fn hash(s: &str) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

pub async fn main(args: &[String]) -> Result<()> {
    let mut socket = None;
    let mut i = 0;
    while i < args.len() {
        if args[i] == "--socket" {
            socket = args.get(i + 1).cloned();
            i += 1;
        }
        i += 1;
    }
    let socket = PathBuf::from(socket.context("usage: yardd keeper --socket <path>")?);
    let orphan = std::env::var("YARD_KEEPER_ORPHAN_SECS").ok().and_then(|s| s.parse::<u64>().ok()).map(Duration::from_secs);

    if let Some(dir) = socket.parent() {
        std::fs::create_dir_all(dir)?;
        if dir.starts_with("/tmp/yard-") {
            use std::os::unix::fs::PermissionsExt;

            std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))?;
        }
    }
    if socket.exists() {
        if tokio::net::UnixStream::connect(&socket).await.is_ok() {
            bail!("a keeper already answers on {}", socket.display());
        }
        let _ = std::fs::remove_file(&socket);
    }
    let listener = tokio::net::UnixListener::bind(&socket).with_context(|| format!("cannot listen on {}", socket.display()))?;
    {
        use std::os::unix::fs::PermissionsExt;

        std::fs::set_permissions(&socket, std::fs::Permissions::from_mode(0o600))?;
    }
    let pid_file = socket.with_extension("pid");
    let _ = std::fs::write(&pid_file, std::process::id().to_string());
    eprintln!("yardd keeper {} (protocol {PROTOCOL}): {}", env!("CARGO_PKG_VERSION"), socket.display());

    let core = Core::new(false);
    let done = {
        let socket = socket.clone();
        let pid_file = pid_file.clone();
        move || {
            if std::fs::read_to_string(&pid_file).ok().as_deref() == Some(&std::process::id().to_string()) {
                let _ = std::fs::remove_file(&socket);
                let _ = std::fs::remove_file(&pid_file);
            }
        }
    };

    let watch = core.clone();
    let leave = done.clone();
    tokio::spawn(async move {
        use tokio::signal::unix::{signal, SignalKind};
        let mut term = signal(SignalKind::terminate()).expect("SIGTERM handler");
        let mut tick = tokio::time::interval(Duration::from_secs(1));
        loop {
            tokio::select! {
                _ = term.recv() => {
                    watch.stop_all();
                    leave();
                    std::process::exit(0);
                }
                _ = watch.shutdown.notified() => {
                    tokio::time::sleep(Duration::from_millis(100)).await;
                    leave();
                    std::process::exit(0);
                }
                _ = tick.tick() => {}
            }
            let alone = *watch.alone_since.lock().unwrap();
            let Some(since) = alone else { continue };
            let live = watch.live();
            if live == 0 && since.elapsed() >= IDLE {
                leave();
                std::process::exit(0);
            }
            if let Some(limit) = orphan {
                if since.elapsed() >= limit {
                    eprintln!("yardd keeper: no yardd for {}s, stopping {live} processes", limit.as_secs());
                    watch.stop_all();
                    tokio::time::sleep(Duration::from_millis(500)).await;
                    leave();
                    std::process::exit(0);
                }
            }
        }
    });

    let uid = unsafe { libc::getuid() };
    loop {
        let (stream, _) = listener.accept().await?;
        if stream.peer_cred().map(|c| c.uid()).ok() != Some(uid) {
            continue;
        }
        let (to_core, mut from_core) = core.connect();
        let (read, mut write) = stream.into_split();
        tokio::spawn(async move {
            while let Some(line) = from_core.recv().await {
                if write.write_all(line.as_bytes()).await.is_err() || write.write_all(b"\n").await.is_err() {
                    break;
                }
            }
        });
        tokio::spawn(async move {
            let mut lines = BufReader::new(read).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if to_core.send(line).is_err() {
                    break;
                }
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn next(rx: &mut mpsc::UnboundedReceiver<String>, op: &str) -> Value {
        loop {
            let line = tokio::time::timeout(Duration::from_secs(10), rx.recv()).await.expect("timed out").expect("closed");
            let v: Value = serde_json::from_str(&line).unwrap();
            if v["op"] == op {
                return v;
            }
        }
    }

    fn data(v: &Value) -> Vec<u8> {
        base64::engine::general_purpose::STANDARD.decode(v["data"].as_str().unwrap()).unwrap()
    }

    fn env() -> Vec<Value> {
        std::env::vars().map(|(k, v)| json!([k, v])).collect()
    }

    #[tokio::test]
    async fn output_is_kept_until_acknowledged_and_replayed_to_the_next_client() {
        let core = Core::new(false);
        let (tx, mut rx) = core.connect();
        tx.send(
            json!({ "op": "spawn", "ref": 1, "cmd": "sh", "args": ["-c", "echo one; read x; echo two $x"], "env": env(), "tag": { "kind": "t" } }).to_string(),
        )
        .unwrap();
        let spawned = next(&mut rx, "spawned").await;
        let id = spawned["id"].as_str().unwrap().to_string();
        let first = next(&mut rx, "out").await;
        assert_eq!(first["offset"], 0);
        assert_eq!(data(&first), b"one\n");

        drop(tx);
        drop(rx);
        tokio::time::sleep(Duration::from_millis(50)).await;

        let (tx, mut rx) = core.connect();
        tx.send(json!({ "op": "hello", "ref": 2 }).to_string()).unwrap();
        let hello = next(&mut rx, "hello").await;
        assert_eq!(hello["protocol"], PROTOCOL);
        assert_eq!(hello["procs"][0]["id"], id);
        assert_eq!(hello["procs"][0]["tag"]["kind"], "t");
        assert_eq!(hello["procs"][0]["end"], 4);
        tx.send(json!({ "op": "attach", "id": id, "from": 0 }).to_string()).unwrap();
        let again = next(&mut rx, "out").await;
        assert_eq!((again["offset"].as_u64(), data(&again)), (Some(0), b"one\n".to_vec()));

        tx.send(json!({ "op": "ack", "id": id, "offset": 4 }).to_string()).unwrap();
        tx.send(json!({ "op": "write", "id": id, "data": b64(b"x\n") }).to_string()).unwrap();
        let two = next(&mut rx, "out").await;
        assert_eq!((two["offset"].as_u64(), data(&two)), (Some(4), b"two x\n".to_vec()));
        let exit = next(&mut rx, "exit").await;
        assert_eq!(exit["exit"]["code"], 0);
        assert_eq!(exit["end"], 10);

        let (tx, mut rx) = core.connect();
        tx.send(json!({ "op": "attach", "id": id, "from": 0 }).to_string()).unwrap();
        let replay = next(&mut rx, "out").await;
        assert_eq!((replay["offset"].as_u64(), data(&replay)), (Some(4), b"two x\n".to_vec()));
        let exit = next(&mut rx, "exit").await;
        assert_eq!(exit["exit"]["code"], 0);
        tx.send(json!({ "op": "forget", "id": id }).to_string()).unwrap();
        tx.send(json!({ "op": "hello", "ref": 3 }).to_string()).unwrap();
        assert_eq!(next(&mut rx, "hello").await["procs"], json!([]));
    }

    #[tokio::test]
    async fn a_terminal_keeps_its_scrollback_and_is_killed_on_request() {
        let core = Core::new(false);
        let (tx, mut rx) = core.connect();
        tx.send(json!({ "op": "spawn", "ref": 1, "cmd": "sh", "args": [], "env": env(), "pty": { "cols": 80, "rows": 24 }, "tag": {} }).to_string()).unwrap();
        let id = next(&mut rx, "spawned").await["id"].as_str().unwrap().to_string();
        tx.send(json!({ "op": "write", "id": id, "data": b64(b"echo kept-$((40+2))\n") }).to_string()).unwrap();
        let mut seen = Vec::new();
        while !String::from_utf8_lossy(&seen).contains("kept-42") {
            seen.extend(data(&next(&mut rx, "out").await));
        }
        let (tx, mut rx) = core.connect();
        tx.send(json!({ "op": "attach", "id": id, "from": 0 }).to_string()).unwrap();
        let replay = next(&mut rx, "out").await;
        assert_eq!(replay["offset"], 0);
        assert!(String::from_utf8_lossy(&data(&replay)).contains("kept-42"));
        tx.send(json!({ "op": "kill", "id": id }).to_string()).unwrap();
        let exit = next(&mut rx, "exit").await;
        assert!(exit["exit"].is_object());
    }

    #[tokio::test]
    async fn an_old_client_is_replaced_and_unknown_ops_are_refused() {
        let core = Core::new(false);
        let (old_tx, mut old_rx) = core.connect();
        let (tx, mut rx) = core.connect();
        old_tx.send(json!({ "op": "hello", "ref": 1 }).to_string()).unwrap();
        tx.send(json!({ "op": "frobnicate", "ref": 2 }).to_string()).unwrap();
        let refused = next(&mut rx, "error").await;
        assert_eq!(refused["ref"], 2);
        assert!(tokio::time::timeout(Duration::from_millis(200), old_rx.recv()).await.map_or(true, |m| m.is_none()));
    }
}
