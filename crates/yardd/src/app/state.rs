use std::collections::{HashMap, HashSet, VecDeque};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};
use tokio::sync::{broadcast, mpsc, oneshot, OnceCell};

use crate::platform::clock::now_ms;
use crate::sessions::{default_permission, queued_reason, ClaudeResumeHold, Meta, Worktree};

pub enum Backend {
    Pending,
    Codex { thread_id: String, turn_id: Option<String>, ended: Option<String> },
    Claude { tx: mpsc::UnboundedSender<String>, _stop: oneshot::Sender<()> },
    Acp { session_id: String, epoch: u64, turn: Option<u64>, applied: Option<(String, String, String)>, servers: Value },
}

pub struct Session {
    pub stop_requested: bool,
    pub meta: Meta,
    pub events: Vec<Value>,
    pub backend: Backend,
    pub engine_ref: Option<String>,
    pub active_at: u64,
    pub event_at: u64,
}

#[derive(Debug)]
pub enum Delivery {
    Steer,
    SteerOne(String),
    NextTurn,
}

pub struct App {
    pub root: PathBuf,
    pub port: u16,
    pub tx: broadcast::Sender<String>,
    pub sessions: Mutex<HashMap<String, Session>>,
    pub codex: Mutex<HashMap<String, Arc<OnceCell<Arc<crate::engines::codex::Client>>>>>,
    pub acp: Mutex<HashMap<String, Arc<OnceCell<Arc<crate::engines::acp::Client>>>>>,
    pub accounts: crate::engines::accounts::Accounts,
    pub models: Mutex<Value>,
    pub claude_models: Mutex<Value>,
    pub usage: Mutex<Value>,
    pub host: Mutex<Value>,
    pub cpu_history: Mutex<VecDeque<f32>>,
    pub terms: crate::workspace::pty::Terms,
    pub guard: crate::hosts::guard::Guard,
    pub pressure: crate::hosts::pressure::Pressure,
    pub store: crate::sessions::store::Store,
    pub private: crate::engines::private::Private,
    pub agents: crate::agents::Agents,
    pub remotes: crate::hosts::remote::Remotes,
    pub automations: crate::automations::Automations,
    pub logins: crate::engines::login::Logins,
    pub mcp: crate::connectors::mcp::Connectors,
    pub held: crate::connectors::held::Held,
    pub mobile: crate::notifications::mobile::Mobile,
    pub slack: crate::slack::Slack,
    pub tools: crate::agents::agent_tools::Tools,
    pub keeper: crate::engines::kept::Slot,
    next_turns: mpsc::UnboundedSender<(String, Delivery)>,
    next_turns_rx: Mutex<Option<mpsc::UnboundedReceiver<(String, Delivery)>>>,
    naming: mpsc::UnboundedSender<String>,
    naming_rx: Mutex<Option<mpsc::UnboundedReceiver<String>>>,
    replies: mpsc::UnboundedSender<crate::sessions::origins::Owed>,
    replies_rx: Mutex<Option<mpsc::UnboundedReceiver<crate::sessions::origins::Owed>>>,
    pub release_now: tokio::sync::Notify,
    failing: Mutex<()>,
    next: AtomicU64,
}

fn load_usage(data: &std::path::Path) -> Value {
    std::fs::read(data.join("usage.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| json!({}))
}

fn save_usage(data: &std::path::Path, usage: &Value) {
    let tmp = data.join("usage.json.tmp");
    if std::fs::write(&tmp, usage.to_string()).is_ok() {
        let _ = std::fs::rename(&tmp, data.join("usage.json"));
    }
}

impl App {
    pub fn new(root: PathBuf, port: u16, store: crate::sessions::store::Store, data: &std::path::Path) -> Self {
        let (tx, _) = broadcast::channel(2048);
        let (next_turns, next_turns_rx) = mpsc::unbounded_channel();
        let (naming, naming_rx) = mpsc::unbounded_channel();
        let (replies, replies_rx) = mpsc::unbounded_channel();
        let accounts = crate::engines::accounts::Accounts::load(data.to_owned());
        let claude_lists = crate::engines::claude::load_model_lists();
        App {
            root,
            port,
            tx,
            sessions: Mutex::new(HashMap::new()),
            codex: Mutex::new(HashMap::new()),
            acp: Mutex::new(HashMap::new()),
            models: Mutex::new(
                json!({ "claude": crate::engines::claude::merged_models(&claude_lists, &crate::engines::claude::claude_accounts(&accounts)), "codex": [] }),
            ),
            claude_models: Mutex::new(claude_lists),
            accounts,
            usage: Mutex::new(load_usage(data)),
            host: Mutex::new(Value::Null),
            cpu_history: Mutex::new(VecDeque::new()),
            terms: crate::workspace::pty::Terms::default(),
            guard: crate::hosts::guard::Guard::default(),
            pressure: crate::hosts::pressure::Pressure::load(data),
            store,
            private: crate::engines::private::Private::default(),
            agents: crate::agents::Agents::load(data.to_owned()),
            remotes: crate::hosts::remote::Remotes::new(data.to_owned()),
            automations: crate::automations::Automations::load(data.to_owned()),
            logins: crate::engines::login::Logins::default(),
            mcp: crate::connectors::mcp::Connectors::default(),
            held: crate::connectors::held::Held::load(data.to_owned()),
            mobile: crate::notifications::mobile::Mobile::load(data.to_owned()),
            slack: crate::slack::Slack::load(data.to_owned()),
            tools: crate::agents::agent_tools::Tools::default(),
            keeper: crate::engines::kept::Slot::default(),
            next_turns,
            next_turns_rx: Mutex::new(Some(next_turns_rx)),
            naming,
            naming_rx: Mutex::new(Some(naming_rx)),
            replies,
            replies_rx: Mutex::new(Some(replies_rx)),
            release_now: tokio::sync::Notify::new(),
            failing: Mutex::new(()),
            next: AtomicU64::new(1),
        }
    }

    pub fn take_next_turns(&self) -> mpsc::UnboundedReceiver<(String, Delivery)> {
        self.next_turns_rx.lock().unwrap().take().expect("next_turns taken twice")
    }

    pub fn take_naming(&self) -> mpsc::UnboundedReceiver<String> {
        self.naming_rx.lock().unwrap().take().expect("naming taken twice")
    }

    pub fn name_later(&self, sid: &str) {
        let _ = self.naming.send(sid.to_string());
    }

    pub fn take_replies(&self) -> mpsc::UnboundedReceiver<crate::sessions::origins::Owed> {
        self.replies_rx.lock().unwrap().take().expect("replies taken twice")
    }

    pub fn owe(&self, owed: crate::sessions::origins::Owed) {
        let _ = self.replies.send(owed);
    }

    pub fn fail_open_turn(&self, sid: &str, message: &str) -> bool {
        let _one = self.failing.lock().unwrap();
        if !self.meta(sid).is_some_and(|m| m.status != "idle") {
            return false;
        }
        self.emit(sid, json!({ "type": "error", "message": message }));
        self.emit(sid, json!({ "type": "turn_completed", "status": "failed" }));
        true
    }

    pub fn queue_message(&self, sid: &str, text: &str, attachments: &[Value], origin: Option<&Value>) -> String {
        let item = self.queue_item(text, attachments, origin);
        let id = item["id"].as_str().unwrap_or_default().to_string();
        self.update_meta(sid, |m| m.pending.push(item));
        id
    }

    pub fn queue_while(&self, sid: &str, busy: &[&str], text: &str, attachments: &[Value], origin: Option<&Value>) -> bool {
        let item = self.queue_item(text, attachments, origin);
        let mut map = self.sessions.lock().unwrap();
        let Some(s) = map.get_mut(sid) else { return false };
        if !busy.contains(&s.meta.status.as_str()) {
            return false;
        }
        s.meta.pending.push(item);
        s.meta.updated_at = now_ms();
        self.store.meta(&s.meta);
        self.broadcast(json!({ "op": "session", "session": s.meta }));
        true
    }

    fn queue_item(&self, text: &str, attachments: &[Value], origin: Option<&Value>) -> Value {
        let mut item = json!({ "id": self.id("q"), "text": text, "attachments": attachments, "at": now_ms() });
        if let Some(origin) = origin {
            item["origin"] = origin.clone();
        }
        item
    }

    pub fn take_queued(&self, sid: &str, id: &str, only_running: bool) -> Option<Value> {
        let mut taken = None;
        self.update_meta(sid, |m| {
            if only_running && m.status != "running" {
                return;
            }
            if let Some(i) = m.pending.iter().position(|p| p["id"] == id) {
                taken = Some(m.pending.remove(i));
            }
        });
        taken
    }

    pub fn steer_queued(&self, sid: &str, id: &str) {
        let _ = self.next_turns.send((sid.to_string(), Delivery::SteerOne(id.to_string())));
    }

    pub fn take_steerable(&self, sid: &str) -> Vec<Value> {
        {
            let map = self.sessions.lock().unwrap();
            match map.get(sid) {
                Some(s) if s.meta.status == "running" && s.meta.pending.iter().any(|p| crate::sessions::origins::can_steer(&p["origin"])) => {}
                _ => return Vec::new(),
            }
        }
        let mut taken = Vec::new();
        self.update_meta(sid, |m| {
            if m.status == "running" {
                let (ro, rest): (Vec<Value>, Vec<Value>) =
                    std::mem::take(&mut m.pending).into_iter().partition(|p| !crate::sessions::origins::can_steer(&p["origin"]));
                m.pending = ro;
                taken = rest;
            }
        });
        taken
    }

    pub fn take_place_turn(&self, sid: &str) -> Option<Value> {
        let mut map = self.sessions.lock().unwrap();
        let session = map.get_mut(sid)?;
        let meta = &mut session.meta;
        if meta.status != "idle" || meta.pending.is_empty() {
            return None;
        }
        let item = meta.pending.remove(0);
        meta.status = "running".into();
        self.store.meta(meta);
        self.broadcast(json!({ "op": "session", "session": meta }));
        Some(item)
    }

    pub fn take_all_queued(&self, sid: &str, ok: impl Fn(&str) -> bool) -> Vec<Value> {
        {
            let map = self.sessions.lock().unwrap();
            match map.get(sid) {
                Some(s) if ok(&s.meta.status) && !s.meta.pending.is_empty() => {}
                _ => return Vec::new(),
            }
        }
        let mut taken = Vec::new();
        self.update_meta(sid, |m| {
            if ok(&m.status) {
                taken = std::mem::take(&mut m.pending);
            }
        });
        taken
    }

    pub fn requeue(&self, sid: &str, items: Vec<Value>) {
        self.update_meta(sid, |m| {
            let rest = std::mem::take(&mut m.pending);
            m.pending = items.into_iter().chain(rest).collect();
        });
    }

    pub fn codex_cell(&self, account: &str) -> Arc<OnceCell<Arc<crate::engines::codex::Client>>> {
        self.codex.lock().unwrap().entry(account.to_string()).or_default().clone()
    }

    pub fn codex_exited(&self, account: &str, client: &Arc<crate::engines::codex::Client>) {
        let mut map = self.codex.lock().unwrap();
        if map.get(account).and_then(|c| c.get()).is_some_and(|c| Arc::ptr_eq(c, client)) {
            map.remove(account);
        }
    }

    pub fn codex_running(&self, account: &str) -> Option<Arc<crate::engines::codex::Client>> {
        self.codex.lock().unwrap().get(account).and_then(|c| c.get().cloned())
    }

    pub fn has_models(&self, engine: &str) -> bool {
        self.models.lock().unwrap()[engine].as_array().is_some_and(|l| !l.is_empty())
    }

    pub fn broadcast_accounts(&self) {
        self.broadcast(json!({ "op": "accounts", "accounts": self.accounts.list() }));
    }

    pub fn id(&self, prefix: &str) -> String {
        let n = self.next.fetch_add(1, Ordering::Relaxed);
        format!("{prefix}{:x}{:x}", now_ms(), n)
    }

    pub fn broadcast(&self, msg: Value) {
        let _ = self.tx.send(msg.to_string());
    }

    pub fn new_session(&self, engine: &str, model: &str, effort: &str, cwd: &str, title: &str, worktree: Option<Worktree>, account: &str) -> String {
        self.insert_session(engine, model, effort, cwd, title, worktree, false, account, None, None).expect("a non-exclusive insert cannot be refused")
    }

    #[allow(clippy::too_many_arguments)]
    pub fn insert_session(
        &self,
        engine: &str,
        model: &str,
        effort: &str,
        cwd: &str,
        title: &str,
        worktree: Option<Worktree>,
        exclusive: bool,
        account: &str,
        automation: Option<&str>,
        agent: Option<&str>,
    ) -> anyhow::Result<String> {
        let id = self.id("s");
        let now = now_ms();
        let (branch, repo) = match worktree {
            Some(w) => (Some(w.branch), Some(w.repo)),
            None => (None, None),
        };
        let meta = Meta {
            id: id.clone(),
            title: title.to_string(),
            title_source: None,
            engine: engine.to_string(),
            model: model.to_string(),
            effort: effort.to_string(),
            service_tier: None,
            cwd: cwd.to_string(),
            status: "running".to_string(),
            host: "local".to_string(),
            branch,
            repo,
            parent: None,
            handoff_key: None,
            handoff_from: None,
            kind: None,
            design: None,
            needs_design: None,
            permission: default_permission(),
            account: account.to_string(),
            pinned: false,
            archived: false,
            group: None,
            automation: automation.map(str::to_string),
            agent: agent.map(str::to_string),
            slack_place: None,
            priority_pressure: None,
            slack_access: None,
            fresh_context: None,
            notes_changed: false,
            chat_style: false,
            last_message: None,
            needs_you: None,
            needs_connector: None,
            answering: Vec::new(),
            finished_at: None,
            turn_ended_at: None,
            last_turn: None,
            claude_resume_at: None,
            claude_resume_hold: None,
            background: Vec::new(),
            pending: Vec::new(),
            waiting: Vec::new(),
            created_at: now,
            updated_at: now,
        };
        {
            let mut map = self.sessions.lock().unwrap();
            if exclusive {
                let here = same_folder_key(cwd);
                let busy = map.values().find(|s| {
                    matches!(s.meta.status.as_str(), "running" | "needs_approval" | "queued")
                        && same_folder_key(&s.meta.cwd) == here
                        && !crate::design::is_design(&s.meta)
                });
                if let Some(s) = busy {
                    let who = match s.meta.title.trim() {
                        "" => "Another session".to_string(),
                        t => format!("\"{t}\""),
                    };
                    anyhow::bail!("{who} is working in this folder. Stop it or let it finish first.");
                }
            }
            self.store.meta(&meta);
            self.broadcast(json!({ "op": "session", "session": meta.clone() }));
            map.insert(
                id.clone(),
                Session { stop_requested: false, meta, events: Vec::new(), backend: Backend::Pending, engine_ref: None, active_at: now, event_at: now },
            );
        }
        Ok(id)
    }

    pub fn meta(&self, sid: &str) -> Option<Meta> {
        self.sessions.lock().unwrap().get(sid).map(|s| s.meta.clone())
    }

    pub fn update_meta(&self, sid: &str, f: impl FnOnce(&mut Meta)) -> bool {
        let mut map = self.sessions.lock().unwrap();
        let Some(s) = map.get_mut(sid) else { return false };
        f(&mut s.meta);
        self.publish_meta(&mut s.meta);
        true
    }

    pub fn cancel_claude_resume(&self, sid: &str, stop_requested: bool) {
        let mut map = self.sessions.lock().unwrap();
        let Some(s) = map.get_mut(sid) else { return };
        s.stop_requested |= stop_requested;
        let held = s.meta.claude_resume_hold.take().is_some();
        if s.meta.claude_resume_at.take().is_some() || held {
            self.publish_meta(&mut s.meta);
        }
    }

    pub fn hold_claude_resume(&self, sid: &str) -> anyhow::Result<Option<String>> {
        let mut map = self.sessions.lock().unwrap();
        let s = map.get_mut(sid).ok_or_else(|| anyhow::anyhow!("no such session"))?;
        anyhow::ensure!(!matches!(s.meta.status.as_str(), "running" | "needs_approval" | "queued"), "stop the running turn before handing off");
        if s.meta.claude_resume_at.is_none() {
            return Ok(None);
        }
        let now = now_ms();
        anyhow::ensure!(!s.meta.claude_resume_hold.as_ref().is_some_and(|hold| hold.until > now), "the session is already handing over");
        let token = self.id("resume-hold-");
        s.meta.claude_resume_hold = Some(ClaudeResumeHold { token: token.clone(), until: now + 6 * 60 * 1000 });
        self.publish_meta(&mut s.meta);
        Ok(Some(token))
    }

    pub fn finish_claude_resume_hold(&self, sid: &str, token: &str, transferred: bool) {
        let mut map = self.sessions.lock().unwrap();
        let Some(s) = map.get_mut(sid) else { return };
        if s.meta.claude_resume_hold.as_ref().is_none_or(|hold| hold.token != token) {
            return;
        }
        s.meta.claude_resume_hold = None;
        if transferred {
            s.meta.claude_resume_at = None;
        }
        self.publish_meta(&mut s.meta);
    }

    pub fn take_due_claude_resumes(&self) -> Vec<(String, Value)> {
        let now = now_ms();
        let mut map = self.sessions.lock().unwrap();
        let is_due = |s: &Session| {
            s.meta.claude_resume_at.is_some_and(|at| at <= now)
                && s.meta.status == "idle"
                && !s.meta.archived
                && s.meta.claude_resume_hold.as_ref().is_none_or(|hold| hold.until <= now)
        };
        if !map.values().any(is_due) {
            return Vec::new();
        }
        let mut busy_folders: HashSet<_> = map
            .values()
            .filter(|s| matches!(s.meta.status.as_str(), "running" | "needs_approval" | "queued") && !crate::design::is_design(&s.meta))
            .map(|s| same_folder_key(&s.meta.cwd))
            .collect();
        let mut due = Vec::new();
        for s in map.values_mut() {
            if !is_due(s) || !busy_folders.insert(same_folder_key(&s.meta.cwd)) {
                continue;
            }
            s.meta.claude_resume_at = None;
            s.meta.claude_resume_hold = None;
            if let Some(last) = s.events.iter().rev().find(|e| e["type"] == "user_message") {
                s.meta.status = "running".into();
                due.push((s.meta.id.clone(), last.clone()));
            }
            self.publish_meta(&mut s.meta);
        }
        due
    }

    pub fn link_session(&self, sid: &str, parent: Option<&str>) -> anyhow::Result<()> {
        let mut map = self.sessions.lock().unwrap();
        let session = map.get(sid).ok_or_else(|| anyhow::anyhow!("no such session"))?;
        anyhow::ensure!(session.meta.kind.as_deref() != Some("design"), "this design session keeps its original parent");
        if let Some(parent) = parent {
            anyhow::ensure!(map.contains_key(parent), "no such parent session on this host");
            let mut path = HashSet::new();
            let mut next = Some(parent);
            while let Some(id) = next {
                anyhow::ensure!(id != sid && path.insert(id), "these sessions would form a loop");
                next = map.get(id).and_then(|s| s.meta.parent.as_deref());
            }
        }
        let session = map.get_mut(sid).unwrap();
        if session.meta.kind.as_deref() == Some("linked") || (session.meta.kind.is_none() && session.meta.parent.is_none()) {
            session.meta.kind = parent.map(|_| "linked".to_string());
        }
        session.meta.parent = parent.map(str::to_string);
        self.publish_meta(&mut session.meta);
        Ok(())
    }

    fn publish_meta(&self, meta: &mut Meta) {
        meta.updated_at = now_ms();
        self.store.meta(meta);
        self.broadcast(json!({ "op": "session", "session": meta }));
    }

    pub fn emit(&self, sid: &str, mut event: Value) {
        if crate::shared::private_ids::internal(sid) {
            let mut map = self.sessions.lock().unwrap();
            let Some(session) = map.get_mut(sid) else { return };
            if event["type"] == "turn_completed" {
                session.meta.status = "idle".into();
            }
            let _ = self.private.events.send((sid.to_string(), event));
            return;
        }
        if event["type"] == "artifact" {
            if let Err(e) = crate::artifacts::publish(self, sid, event["artifact"].take()) {
                eprintln!("yardd: cannot publish artifact for {sid}: {e:#}");
            }
            return;
        }
        crate::connectors::widgets::take(self, &mut event);
        let timed = ["turn_started", "turn_completed", "approval_request", "approval_resolved", "user_message", "assistant_message"];
        if event["type"].as_str().is_some_and(|t| timed.contains(&t)) && event["at"].is_null() {
            event["at"] = json!(now_ms());
        }
        let status = match event["type"].as_str() {
            Some("turn_started") | Some("approval_resolved") => Some("running"),
            Some("approval_request") => Some("needs_approval"),
            Some("queued") => Some("queued"),
            Some("turn_completed") => Some("idle"),
            Some("fatal") => Some("error"),
            _ => None,
        };
        let step = matches!(event["type"].as_str(), Some("tool_started") | Some("tool_completed"));
        let turn_completed = event["type"] == "turn_completed";
        let completed = turn_completed && event["status"] == "completed";
        let turn_end = turn_completed.then(|| event["status"].as_str().map(str::to_string)).flatten();
        let mermaid = (event["type"] == "assistant_message")
            .then(|| event["text"].as_str().filter(|text| text.to_ascii_lowercase().contains("mermaid")).map(str::to_owned))
            .flatten();
        let next = {
            let mut map = self.sessions.lock().unwrap();
            let Some(s) = map.get_mut(sid) else { return };
            let seq = s.events.len();
            self.store.event(sid, &event);
            self.broadcast(json!({ "op": "event", "sessionId": sid, "seq": seq, "event": event }));
            if let Some(push) = &self.mobile.push {
                push.observe(sid, &event, || {
                    s.meta.agent.as_deref().and_then(|id| self.agents.get(id)).map(|a| a.name).unwrap_or_else(|| s.meta.title.clone())
                });
            }
            if s.meta.agent.is_some() {
                if event["type"] == "assistant_message" {
                    let line: String = event["text"].as_str().unwrap_or("").split_whitespace().collect::<Vec<_>>().join(" ");
                    s.meta.last_message = Some(line.chars().take(160).collect());
                } else if event["type"] == "error" && crate::agents::context_ran_out(event["message"].as_str().unwrap_or("")) {
                    s.meta.fresh_context = Some("the engine's context was full".into());
                }
            }
            let before = s.meta.background.len();
            let item = event["itemId"].as_str().unwrap_or("").to_string();
            if event["type"] == "tool_started"
                && event["agent"].is_string()
                && event["parent"].is_null()
                && !item.is_empty()
                && !s.meta.background.contains(&item)
            {
                s.meta.background.push(item);
            } else if event["type"] == "tool_completed" {
                s.meta.background.retain(|i| *i != item);
            } else if turn_completed && event["status"] != "completed" {
                s.meta.background.clear();
            }
            let background_moved = s.meta.background.len() != before;
            s.events.push(event);
            s.meta.updated_at = now_ms();
            s.active_at = s.meta.updated_at;
            s.event_at = s.meta.updated_at;
            if status == Some("running") && s.events.last().is_some_and(|e| e["type"] == "turn_started") {
                s.stop_requested = false;
                s.meta.claude_resume_at = None;
                s.meta.claude_resume_hold = None;
            }
            if turn_completed {
                let before_reset = s
                    .events
                    .last()
                    .and_then(|e| e["claudeResumeAt"].as_u64())
                    .filter(|at| *at > s.meta.updated_at && *at - s.meta.updated_at <= 6 * 60 * 60 * 1000);
                if s.meta.engine == "claude"
                    && s.meta.status == "running"
                    && !s.meta.archived
                    && !s.stop_requested
                    && s.meta.automation.is_none()
                    && s.meta.slack_place.is_none()
                    && s.meta.kind.as_deref() != Some("design")
                    && s.meta.answering.is_empty()
                    && turn_end.as_deref() == Some("failed")
                {
                    s.meta.claude_resume_at = before_reset;
                }
                s.meta.turn_ended_at = Some(s.meta.updated_at);
                s.meta.last_turn = turn_end.clone();
                if !s.meta.answering.is_empty() {
                    let origins = std::mem::take(&mut s.meta.answering);
                    let status = turn_end.clone().unwrap_or_else(|| "completed".into());
                    let _ = self.replies.send(crate::sessions::origins::Owed::of_turn(sid, origins, &status, &s.events));
                }
            }
            if s.events.last().is_some_and(|e| e["type"] == "approval_request" && e["kind"] != "slackAccess") {
                let origins: Vec<Value> = s.meta.answering.iter().filter(|o| crate::sessions::origins::wants_approval_note(o)).cloned().collect();
                let start = s.events.iter().rposition(|e| e["type"] == "turn_started").unwrap_or(0);
                if !origins.is_empty() && s.events[start..].iter().filter(|e| e["type"] == "approval_request").count() == 1 {
                    let text = s.events.last().and_then(|e| e["title"].as_str()).unwrap_or("").to_string();
                    let _ = self.replies.send(crate::sessions::origins::Owed { sid: sid.to_string(), origins, status: "approval".into(), text });
                }
            }
            let waits = crate::sessions::approvals::track(&mut s.meta.waiting, s.events.last().unwrap_or(&Value::Null));
            let moved = status.is_some_and(|st| s.meta.status != st) || waits;
            if let Some(st) = status {
                s.meta.status = st.to_string();
            }
            if moved || turn_completed || background_moved {
                self.store.meta(&s.meta);
                self.broadcast(json!({ "op": "session", "session": s.meta }));
            }
            if turn_completed && s.meta.automation.is_some() && s.events.iter().filter(|e| e["type"] == "turn_completed").count() == 1 {
                s.meta.finished_at = Some(s.meta.updated_at);
                if !s.meta.pinned {
                    s.meta.archived = true;
                }
                self.store.meta(&s.meta);
                self.broadcast(json!({ "op": "session", "session": s.meta }));
            }
            if turn_completed && s.meta.agent.is_some() {
                self.agents.turn_ended(sid);
            }
            if turn_completed && s.meta.automation.is_some() {
                self.release_now.notify_one();
            }
            if completed {
                let done = s.events.iter().filter(|e| e["type"] == "turn_completed" && e["status"] == "completed").count();
                if crate::sessions::naming::due(&s.meta, done) {
                    self.name_later(sid);
                }
            }
            if s.meta.pending.is_empty() {
                None
            } else if completed || (s.meta.slack_place.is_some() && turn_end.as_deref() == Some("failed")) {
                Some(Delivery::NextTurn)
            } else if step
                && s.meta.slack_place.is_none()
                && s.meta.status == "running"
                && s.meta.pending.iter().any(|p| crate::sessions::origins::can_steer(&p["origin"]))
            {
                Some(Delivery::Steer)
            } else {
                None
            }
        };
        if let Some(text) = mermaid {
            crate::artifacts::mermaid::publish(self, sid, &text);
        }
        if let Some(when) = next {
            let _ = self.next_turns.send((sid.to_string(), when));
        }
    }

    pub fn set_engine_ref(&self, sid: &str, engine_ref: &str) {
        let mut map = self.sessions.lock().unwrap();
        let Some(s) = map.get_mut(sid) else { return };
        if s.engine_ref.as_deref() != Some(engine_ref) {
            s.engine_ref = Some(engine_ref.to_string());
            if !crate::shared::private_ids::internal(sid) {
                self.store.engine_ref(sid, engine_ref);
            }
        }
    }

    pub fn resumable(&self, sid: &str) -> Option<String> {
        let map = self.sessions.lock().unwrap();
        let s = map.get(sid)?;
        match s.backend {
            Backend::Pending => s.engine_ref.clone(),
            _ => None,
        }
    }

    pub fn restore(&self, loaded: Vec<crate::sessions::store::Loaded>, alive: &std::collections::HashSet<String>) -> Vec<String> {
        let mut interrupted = Vec::new();
        let mut queued = Vec::new();
        let mut priority = Vec::new();
        let mut access_cards = Vec::new();
        {
            let mut map = self.sessions.lock().unwrap();
            for mut l in loaded {
                l.meta.background.clear();
                l.meta.waiting = crate::sessions::approvals::rebuild(&l.meta.status, std::mem::take(&mut l.meta.waiting), &l.events);
                if l.meta.status == "queued" {
                    if l.meta.priority_slack_place() {
                        priority.push(l.meta.id.clone());
                    } else {
                        queued.push((l.meta.created_at, l.meta.id.clone(), queued_reason(&l.events)));
                    }
                } else if let Some(access) = &l.meta.slack_access {
                    if l.meta.status != "needs_approval" {
                        access_cards.push((l.meta.id.clone(), access.event()));
                    }
                } else if l.meta.status != "idle" && !alive.contains(&l.meta.id) {
                    interrupted.push(l.meta.id.clone());
                }
                map.insert(
                    l.meta.id.clone(),
                    Session {
                        stop_requested: false,
                        meta: l.meta,
                        events: l.events,
                        backend: Backend::Pending,
                        engine_ref: l.engine_ref,
                        active_at: now_ms(),
                        event_at: now_ms(),
                    },
                );
            }
        }
        queued.sort();
        for (_, sid, reason) in queued {
            self.guard.enqueue(&sid, &reason);
        }
        for (sid, event) in access_cards {
            self.emit(&sid, event);
        }
        for sid in interrupted {
            self.emit(&sid, json!({ "type": "error", "message": "yardd restarted during this turn." }));
            self.emit(&sid, json!({ "type": "turn_completed", "status": "failed" }));
        }
        priority
    }

    pub fn remove_session(&self, sid: &str) -> bool {
        let removed = {
            let mut map = self.sessions.lock().unwrap();
            let removed = map.remove(sid);
            if removed.is_some() {
                self.store.delete(sid);
                crate::artifacts::remove(sid);
            }
            removed
        };
        if removed.is_none() {
            return false;
        }
        drop(removed);
        self.broadcast(json!({ "op": "session.deleted", "sessionId": sid }));
        true
    }

    pub fn history(&self, sid: &str) -> Value {
        self.recent_history(sid, None)
    }

    pub fn recent_history(&self, sid: &str, turns: Option<usize>) -> Value {
        let map = self.sessions.lock().unwrap();
        let events = map.get(sid).map(|s| s.events.as_slice()).unwrap_or_default();
        let start = turns
            .and_then(|count| count.checked_sub(1))
            .and_then(|n| events.iter().enumerate().rev().filter(|(_, ev)| ev["type"] == "user_message" && ev["steered"] != true).nth(n).map(|(i, _)| i))
            .unwrap_or(0);
        let tail = events[start..].to_vec();
        drop(map);
        let mut reply = json!({ "op": "history", "sessionId": sid });
        reply["events"] = Value::Array(tail);
        if start > 0 {
            reply["startSeq"] = json!(start);
        }
        reply
    }

    pub fn set_usage(&self, engine: &str, account: &str, value: Value) {
        self.update_usage(engine, account, |_| value);
    }

    pub fn update_usage(&self, engine: &str, account: &str, update: impl FnOnce(&Value) -> Value) {
        let all = {
            let mut usage = self.usage.lock().unwrap();
            let slot = if account == crate::shared::account::DEFAULT { &mut usage[engine] } else { &mut usage["accounts"][account] };
            *slot = update(slot);
            usage.clone()
        };
        save_usage(&crate::platform::paths::data_dir(), &all);
        self.broadcast(json!({ "op": "usage", "usage": all }));
    }

    pub fn snapshot(&self) -> Value {
        let mut sessions: Vec<Meta> =
            self.sessions.lock().unwrap().values().filter(|s| !crate::shared::private_ids::internal(&s.meta.id)).map(|s| s.meta.clone()).collect();
        sessions.sort_by_key(|m| std::cmp::Reverse(m.created_at));
        json!({
            "op": "snapshot",
            "sessions": sessions,
            "models": self.models.lock().unwrap().clone(),
            "usage": self.usage.lock().unwrap().clone(),
            "host": self.host.lock().unwrap().clone(),
            "hostName": crate::hosts::local_name(),
            "home": std::env::var("HOME").unwrap_or_default(),
            "workspace": workspace(),
            "hosts": self.remotes.list(),
            "accounts": self.accounts.list(),
            "automations": self.automations.list(),
            "agents": crate::agents::shown(self),
            "ownAgents": !crate::agents::hosted_only(),
            "mobile": self.mobile.status(),
            "slack": crate::slack::view(self),
            "slackInbox": crate::slack::inbox::snapshot(self),
            "slackSync": crate::slack::inbox::sync_view(self),
        })
    }
}

pub fn workspace() -> String {
    std::env::var("YARD_WORKSPACE").ok().filter(|w| !w.is_empty()).or_else(|| std::env::var("HOME").ok()).unwrap_or_default()
}

fn same_folder_key(cwd: &str) -> std::path::PathBuf {
    let p = std::path::Path::new(cwd);
    std::fs::canonicalize(p).unwrap_or_else(|_| p.components().collect())
}
