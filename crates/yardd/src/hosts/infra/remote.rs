use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::{mpsc, watch};
use tokio::task::JoinHandle;

use crate::hosts::domain::remote::error_for;
use crate::shared::host_ref::SEP;

pub const DEFAULT_REMOTE_PORT: u16 = 47717;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostConfig {
    pub id: String,
    pub name: String,
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub destination: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote_port: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
}

#[derive(Clone, PartialEq)]
pub struct Conn {
    pub url: Option<String>,
    pub status: &'static str,
    pub error: Option<String>,
    pub no_daemon: bool,
}

pub struct Entry {
    pub(in crate::hosts) config: HostConfig,
    pub(in crate::hosts) conn: Arc<watch::Sender<Conn>>,
    pub(in crate::hosts) tasks: Vec<JoinHandle<()>>,
    pub(in crate::hosts) ssh_pid: Arc<Mutex<Option<u32>>>,
    pub(in crate::hosts) last: Arc<Mutex<Option<Value>>>,
    pub(in crate::hosts) agents: Arc<Mutex<HostAgents>>,
}

#[derive(Clone, Default)]
pub struct HostAgents {
    pub own: Option<bool>,
    pub list: Vec<Value>,
    pub slack: Value,
}

pub struct HostAgentsView {
    pub id: String,
    pub name: String,
    pub connected: bool,
    pub agents: HostAgents,
}

impl Drop for Entry {
    fn drop(&mut self) {
        for task in &self.tasks {
            task.abort();
        }
    }
}

pub struct Remotes {
    pub(in crate::hosts) file: PathBuf,
    pub(in crate::hosts) entries: Mutex<Vec<Entry>>,
    ids: watch::Sender<Vec<String>>,
    pub(in crate::hosts) installing: Mutex<std::collections::HashSet<String>>,
}

impl Remotes {
    pub fn new(dir: PathBuf) -> Self {
        Remotes {
            file: dir.join("hosts.json"),
            entries: Mutex::new(Vec::new()),
            ids: watch::Sender::new(Vec::new()),
            installing: Mutex::new(Default::default()),
        }
    }

    pub fn ids(&self) -> watch::Receiver<Vec<String>> {
        self.ids.subscribe()
    }

    pub fn list(&self) -> Value {
        let entries = self.entries.lock().unwrap();
        let hosts: Vec<Value> = entries
            .iter()
            .map(|e| {
                let conn = e.conn.borrow().clone();
                let mut v = serde_json::to_value(&e.config).unwrap_or_else(|_| json!({}));
                v["status"] = json!(conn.status);
                if let Some(err) = conn.error {
                    v["error"] = json!(err);
                }
                if conn.no_daemon {
                    v["noDaemon"] = json!(true);
                }
                if let Some(own) = e.agents.lock().unwrap().own {
                    v["ownAgents"] = json!(own);
                }
                v
            })
            .collect();
        Value::Array(hosts)
    }

    pub(in crate::hosts) fn lookup(&self, id: &str) -> Option<(watch::Receiver<Conn>, String, Arc<Mutex<Option<Value>>>)> {
        let entries = self.entries.lock().unwrap();
        let e = entries.iter().find(|e| e.config.id == id)?;
        Some((e.conn.subscribe(), e.config.name.clone(), e.last.clone()))
    }

    pub fn host_agents(&self) -> Vec<HostAgentsView> {
        let entries = self.entries.lock().unwrap();
        entries
            .iter()
            .map(|e| HostAgentsView {
                id: e.config.id.clone(),
                name: e.config.name.clone(),
                connected: e.conn.borrow().status == "connected",
                agents: e.agents.lock().unwrap().clone(),
            })
            .collect()
    }

    pub fn agents_of(&self, host: &str) -> Option<HostAgentsView> {
        self.host_agents().into_iter().find(|h| h.id == host)
    }

    pub(in crate::hosts) fn publish_ids(&self, entries: &[Entry]) {
        self.ids.send_replace(entries.iter().map(|e| e.config.id.clone()).collect());
    }

    pub(in crate::hosts) fn save(&self, entries: &[Entry]) -> Result<()> {
        let configs: Vec<&HostConfig> = entries.iter().map(|e| &e.config).collect();
        let tmp = self.file.with_extension("json.tmp");
        std::fs::write(&tmp, serde_json::to_string_pretty(&configs)?).with_context(|| format!("could not write {}", tmp.display()))?;
        std::fs::rename(&tmp, &self.file).with_context(|| format!("could not write {}", self.file.display()))?;
        Ok(())
    }

    pub fn shutdown(&self) {
        let entries = self.entries.lock().unwrap();
        for e in entries.iter() {
            if let Some(pid) = *e.ssh_pid.lock().unwrap() {
                let _ = std::process::Command::new("kill").arg(pid.to_string()).status();
            }
        }
    }
}

pub struct Backoff {
    next: Duration,
    max: Duration,
}

impl Backoff {
    pub(in crate::hosts) fn new(max: Duration) -> Self {
        Backoff { next: Duration::from_secs(1), max }
    }
    pub(in crate::hosts) fn reset(&mut self) {
        self.next = Duration::from_secs(1);
    }
    pub(in crate::hosts) async fn wait(&mut self) {
        tokio::time::sleep(self.next).await;
        self.next = (self.next * 2).min(self.max);
    }
}

pub fn free_port() -> Result<u16> {
    for _ in 0..20 {
        let port = std::net::TcpListener::bind("127.0.0.1:0")?.local_addr()?.port();
        if !(4510..=4559).contains(&port) && port != DEFAULT_REMOTE_PORT {
            return Ok(port);
        }
    }
    bail!("no free local port")
}

pub struct Pipe {
    pub(in crate::hosts) tx: mpsc::UnboundedSender<Value>,
    pub(in crate::hosts) up: Arc<AtomicBool>,
    pub(in crate::hosts) conn: watch::Receiver<Conn>,
    pub(in crate::hosts) task: JoinHandle<()>,
}

impl Drop for Pipe {
    fn drop(&mut self) {
        self.task.abort();
    }
}

impl Pipe {
    pub fn send(&self, msg: Value) -> Result<()> {
        if !self.up.load(Ordering::Relaxed) && self.conn.borrow().status != "connected" {
            bail!("{NOT_CONNECTED}");
        }
        self.tx.send(msg).ok().context(NOT_CONNECTED)
    }
}

pub const NOT_CONNECTED: &str = "this host is not connected";

pub struct Pending {
    pub(in crate::hosts) held: VecDeque<Value>,
    pub(in crate::hosts) rx: mpsc::UnboundedReceiver<Value>,
    pub(in crate::hosts) direct: mpsc::UnboundedSender<String>,
    pub(in crate::hosts) host: String,
    pub(in crate::hosts) name: String,
    pub(in crate::hosts) sent: HashMap<String, Awaited>,
    pub(in crate::hosts) writing: Option<(Value, Awaited)>,
    pub(in crate::hosts) refs: u64,
    pub(in crate::hosts) greeted: bool,
}

pub(in crate::hosts) struct Awaited {
    stub: Value,
    seq: u64,
    news: Option<News>,
}

#[derive(PartialEq)]
pub(in crate::hosts) enum News {
    Approval { session: String, request: String },
    Connector { engine: String, name: String },
}

const OWN_REF: &str = "yardd-pipe~";

const MAX_AWAITED: usize = 4096;

fn lost(name: &str) -> String {
    format!("Lost the connection to {name} before it answered. This may have gone through; check once it's back.")
}

impl Pending {
    pub(in crate::hosts) fn awaited(&mut self, op: &Value) -> Option<(Value, Awaited)> {
        let kind = op["op"].as_str()?;
        if kind == "agent.seen" {
            return None;
        }
        let text = |key: &str| op[key].as_str().unwrap_or_default().trim().to_string();
        let news = match kind {
            "session.approve" => Some(News::Approval { session: own_id(&text("sessionId")).to_string(), request: text("requestId") }),
            "mcp.add" => Some(News::Connector { engine: text("engine"), name: text("name") }),
            "mcp.remove" => Some(News::Connector { engine: text("engine"), name: text("server") }),
            _ => None,
        };
        if op["ref"].is_null() && news.is_none() && kind != "session.create" {
            return None;
        }
        self.refs += 1;
        let r = match &op["ref"] {
            Value::Null => json!(format!("{OWN_REF}{}", self.refs)),
            r => r.clone(),
        };
        let stub = json!({ "op": kind, "ref": op["ref"], "sessionId": op["sessionId"] });
        Some((r, Awaited { stub, seq: self.refs, news }))
    }

    pub(in crate::hosts) fn wrote(&mut self) {
        let Some((r, awaited)) = self.writing.take() else { return };
        if self.sent.len() >= MAX_AWAITED {
            eprintln!("yardd: {} ops to {} wait on an answer; not tracking {}", self.sent.len(), self.name, awaited.stub["op"]);
            return;
        }
        self.sent.insert(r.to_string(), awaited);
    }

    pub(in crate::hosts) fn heard(&mut self, msg: &mut Value) {
        if let Some(r) = msg.get("ref").filter(|r| !r.is_null()) {
            self.sent.remove(&r.to_string());
            if r.as_str().is_some_and(|r| r.starts_with(OWN_REF)) {
                if let Some(o) = msg.as_object_mut() {
                    o.remove("ref");
                }
            }
        } else if msg["op"] == "created" {
            let oldest = self.sent.iter().filter(|(_, a)| a.stub["op"] == "session.create").min_by_key(|(_, a)| a.seq).map(|(r, _)| r.clone());
            if let Some(r) = oldest {
                self.sent.remove(&r);
            }
        }
        if self.sent.is_empty() && msg["op"] != "snapshot" {
            return;
        }
        let news = match msg["op"].as_str() {
            Some("event") if msg["event"]["type"] == "approval_resolved" => {
                let text = |v: &Value| v.as_str().unwrap_or_default().to_string();
                News::Approval { session: text(&msg["sessionId"]), request: text(&msg["event"]["requestId"]) }
            }
            Some("mcp.change") => {
                News::Connector { engine: msg["engine"].as_str().unwrap_or_default().to_string(), name: msg["name"].as_str().unwrap_or_default().to_string() }
            }
            Some("snapshot") => {
                if self.greeted {
                    self.sent.retain(|_, a| a.news.is_none());
                }
                self.greeted = true;
                return;
            }
            _ => return,
        };
        self.sent.retain(|_, a| a.news.as_ref() != Some(&news));
    }

    pub(in crate::hosts) fn lose_sent(&mut self) {
        let why = anyhow::Error::msg(lost(&self.name));
        for awaited in self.writing.take().map(|(_, a)| a).into_iter().chain(self.sent.drain().map(|(_, a)| a)) {
            let _ = self.direct.send(error_for(&self.host, &awaited.stub, &why));
        }
    }

    pub(in crate::hosts) fn fail(&mut self, why: &str) {
        while let Ok(op) = self.rx.try_recv() {
            self.held.push_back(op);
        }
        for op in self.held.drain(..) {
            if let Some(refused) = refusal(&self.host, &op, why) {
                let _ = self.direct.send(refused);
            }
        }
    }
}

impl Drop for Pending {
    fn drop(&mut self) {
        self.lose_sent();
        self.fail("no such host");
    }
}

pub fn refusal(host: &str, op: &Value, why: &str) -> Option<String> {
    (op["op"] != "agent.seen").then(|| error_for(host, op, &anyhow::Error::msg(why.to_string())))
}

pub async fn url_for(conn: &mut watch::Receiver<Conn>, pending: &mut Pending) -> Option<String> {
    loop {
        let url = conn.borrow_and_update().url.clone();
        if url.is_some() {
            return url;
        }
        pending.fail(NOT_CONNECTED);
        tokio::select! {
            changed = conn.changed() => changed.ok()?,
            op = pending.rx.recv() => pending.held.push_back(op?),
        }
    }
}

fn own_id(id: &str) -> &str {
    id.split_once(SEP).map_or(id, |(_, rest)| rest)
}

pub fn remember(last: &Mutex<Option<Value>>, msg: &Value) {
    let mut last = last.lock().unwrap();
    if msg["op"] == "host.snapshot" {
        *last = Some(msg.clone());
        return;
    }
    let Some(list) = last.as_mut().and_then(|s| s["sessions"].as_array_mut()) else { return };
    match msg["op"].as_str() {
        Some("session") => match list.iter_mut().find(|s| s["id"] == msg["session"]["id"]) {
            Some(slot) => *slot = msg["session"].clone(),
            None => list.push(msg["session"].clone()),
        },
        Some("session.deleted") => list.retain(|s| s["id"] != msg["sessionId"]),
        _ => {}
    }
}
