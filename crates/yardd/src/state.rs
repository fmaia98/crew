use std::{
    collections::{HashMap, HashSet, VecDeque},
    path::PathBuf,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::{broadcast, mpsc, oneshot, OnceCell};

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Meta {
    pub id: String,
    pub title: String,
    /// Where the title came from: absent for the task's first line, `auto`
    /// when a model named the session from its conversation (see `naming`),
    /// `user` when typed in. Only the first two are ever replaced.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title_source: Option<String>,
    pub engine: String,
    pub model: String,
    pub effort: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub service_tier: Option<String>,
    pub cwd: String,
    pub status: String,
    pub host: String,
    /// Set when yardd created a worktree for this session.
    pub branch: Option<String>,
    /// The checkout the worktree was cut from.
    pub repo: Option<String>,
    /// The session this one was started, handed off or linked from.
    #[serde(default)]
    pub parent: Option<String>,
    /// Stable endpoints for a handover between two yardd instances.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub handoff_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub handoff_from: Option<String>,
    /// Design sub-sessions and ordinary sessions linked for parallel work.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    /// A design session's Claude Design project and captured frames (see `design`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub design: Option<Value>,
    /// The design card this session's agent posted (`design_with_claude`),
    /// until the owner starts the design or keeps it here.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub needs_design: Option<Value>,
    /// How much the engine may do unasked: `ask`, `acceptEdits`, `plan` or
    /// `full`. Rows saved before modes existed ran as `ask`.
    #[serde(default = "default_permission")]
    pub permission: String,
    /// The account the session runs under (see `accounts`): `default`, or the
    /// id of an added one. Fixed for the session's life. Rows saved before
    /// accounts existed ran on Default.
    #[serde(default = "default_account")]
    pub account: String,
    /// Kept at the top of the sidebar.
    #[serde(default)]
    pub pinned: bool,
    /// Moved out of the list into Archived; still there to open or restore.
    #[serde(default)]
    pub archived: bool,
    /// The sidebar group this session sits in. A group exists only while a
    /// session names it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    /// The automation that started this session. Such runs stay out of the
    /// sidebar (see the Automations page) and archive themselves when their
    /// first turn ends.
    #[serde(default)]
    pub automation: Option<String>,
    /// The agent this session is a chat with (see `agents`): its first turn
    /// carries the agent's preamble, and the row and thread show who it is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    /// Slack's conversation key on this agent's host.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slack_place: Option<String>,
    /// Host pressure bypassed at the start of an agent's Slack place.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub priority_pressure: Option<String>,
    /// A guest's exact request waiting for the owner before any engine with tools sees it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slack_access: Option<crate::slack::Access>,
    /// An agent's conversation needs a new engine thread before its next
    /// turn, and why (see `agents::prepare`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fresh_context: Option<String>,
    /// The agent's instructions or memory changed: its next turn carries them.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub notes_changed: bool,
    /// An agent's conversation was told to answer chat-sized (`agents::CHAT_STYLE`).
    /// Unset on one an older yardd started: its next turn carries it once.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub chat_style: bool,
    /// The start of an agent's last answer, for its card.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_message: Option<String>,
    /// An agent asked for the owner (`notify_owner`): `{ message, at }`, kept
    /// until a window opens the conversation (`agent.seen`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub needs_you: Option<Value>,
    /// The services the session asked to have connected (`request_connector`):
    /// a list of `{ requestId, service, at, outcome? }`, each until the owner
    /// connects or skips it; the session hears once all of them are answered.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub needs_connector: Option<Value>,
    /// Where the messages the running (or last) turn answers came from, when
    /// the owner did not type them (see `origins`). Set when a turn starts,
    /// grown by steered messages, handed to the reply hook when it ends.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub answering: Vec<Value>,
    /// When an automation run's first turn ended: the run took this minus
    /// `created_at`. `updated_at` is no good for that, it moves on any later
    /// change (a pin, a rename, a reply in the reopened run).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub finished_at: Option<u64>,
    /// When the session's latest turn ended, and how (`completed`, `failed`,
    /// `interrupted`): a window marks an answer its user has not opened yet.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turn_ended_at: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_turn: Option<String>,
    /// A failed five-hour Claude turn that may resume on its current account.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub claude_resume_at: Option<u64>,
    /// An in-flight handover can outlive the source daemon. A lost reply expires this hold.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub claude_resume_hold: Option<ClaudeResumeHold>,
    /// Subagents (Agent calls) still at work, by item id: they can outlive
    /// the turn that started them (Claude runs them in the background), and
    /// the row says the session is working until they report.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub background: Vec<String>,
    /// Messages sent while a turn ran and not yet given to the agent, oldest
    /// first: `{ id, text, attachments, at }`. Like Claude Code's queue, they
    /// go to the agent at its next step (see `Delivery`); Stop hands them back.
    #[serde(default)]
    pub pending: Vec<Value>,
    /// What the session waits on the owner for, oldest first: each open
    /// `approval_request` as `{ requestId, kind, title, detail, questions?,
    /// at }`, plus what yardd did about it (`notifiedAt`, `remindedAt`,
    /// `reminders`, `dms`: see `approvals`). Kept on the meta so every
    /// window, a hub's included, can list them without the session's log.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub waiting: Vec<Value>,
    pub created_at: u64,
    pub updated_at: u64,
}

impl Meta {
    pub fn priority_slack_place(&self) -> bool {
        self.agent.is_some() && self.slack_place.is_some()
    }
}

fn default_permission() -> String {
    "ask".to_string()
}

fn default_account() -> String {
    crate::accounts::DEFAULT.to_string()
}

pub const PERMISSIONS: [&str; 4] = ["ask", "acceptEdits", "plan", "full"];

/// Where a new session runs when it gets its own worktree.
pub struct Worktree {
    pub branch: String,
    pub repo: String,
}

pub enum Backend {
    Pending,
    Codex {
        thread_id: String,
        turn_id: Option<String>,
        /// The last turn the app-server said completed, so the answer to its
        /// turn/start, read after that, does not make it run again.
        ended: Option<String>,
    },
    Claude {
        tx: mpsc::UnboundedSender<String>,
        /// Dropping this (with the session) kills the sidecar.
        _stop: oneshot::Sender<()>,
    },
    /// A session on an ACP agent (OpenCode, Grok; see `acp`).
    Acp {
        session_id: String,
        /// Which agent process knows the session; another one must resume it first.
        epoch: u64,
        /// The running prompt, so an answer that comes after Stop ended the
        /// turn here says nothing.
        turn: Option<u64>,
        /// Model, effort and permission last set on the agent's session.
        applied: Option<(String, String, String)>,
        /// The `mcpServers` it was opened with: when they change (a connector
        /// signed in or removed, an agent's list edited) it is reopened.
        servers: Value,
    },
}

#[derive(Clone, Serialize, Deserialize)]
pub struct ClaudeResumeHold {
    token: String,
    until: u64,
}

pub struct Session {
    pub stop_requested: bool,
    pub meta: Meta,
    pub events: Vec<Value>,
    pub backend: Backend,
    /// The engine's own id for this conversation (Codex thread id, Claude Code
    /// session id). Saved so a session restored after a restart can resume.
    pub engine_ref: Option<String>,
    /// When the session last did anything (an event, an engine attached), in
    /// ms: an engine idle for long enough is let go (see `release`).
    pub active_at: u64,
    /// When the session last emitted an event, in ms: a running turn quiet
    /// for long on an overloaded host is reported as stalled (`pressure`).
    pub event_at: u64,
}

/// When queued messages reach the agent.
#[derive(Debug)]
pub enum Delivery {
    /// A step of the running turn ended: give them to the agent now, in this
    /// turn (Codex `turn/steer`; Claude Code folds a message that arrives
    /// mid-turn into it).
    Steer,
    SteerOne(String),
    /// The turn completed with no step left to join: they are the next turn.
    NextTurn,
}

pub struct App {
    pub root: PathBuf,
    pub port: u16,
    pub tx: broadcast::Sender<String>,
    pub sessions: Mutex<HashMap<String, Session>>,
    /// One `codex app-server` per account, started on first use.
    pub codex: Mutex<HashMap<String, Arc<OnceCell<Arc<crate::codex::Client>>>>>,
    /// One ACP agent per engine and account (`acp::key`), started on first use.
    pub acp: Mutex<HashMap<String, Arc<OnceCell<Arc<crate::acp::Client>>>>>,
    pub accounts: crate::accounts::Accounts,
    pub models: Mutex<Value>,
    /// Each Claude account's models as Claude Code last reported them (see
    /// `claude::refresh_models`); `models.claude` merges them.
    pub claude_models: Mutex<Value>,
    pub usage: Mutex<Value>,
    pub host: Mutex<Value>,
    pub cpu_history: Mutex<VecDeque<f32>>,
    pub terms: crate::pty::Terms,
    pub guard: crate::guard::Guard,
    /// Overload episodes (see `pressure`).
    pub pressure: crate::pressure::Pressure,
    pub store: crate::store::Store,
    /// Engine threads yardd runs for itself (see `private`).
    pub private: crate::private::Private,
    pub agents: crate::agents::Agents,
    pub remotes: crate::remote::Remotes,
    pub automations: crate::automations::Automations,
    pub logins: crate::login::Logins,
    /// Connectors processes and replies owed by sidecars (see mcp.rs).
    pub mcp: crate::mcp::Connectors,
    /// Connectors Crew signs in to itself, for the ACP engines (see held.rs).
    pub held: crate::held::Held,
    pub mobile: crate::mobile::Mobile,
    /// Slack: the connection, its settings and posts owed to threads.
    pub slack: crate::slack::Slack,
    /// Agents' own tools: per-conversation keys and rate limits (see agent_tools).
    pub tools: crate::agent_tools::Tools,
    pub computer: crate::computer::Computer,
    /// The keeper every engine process and terminal runs in (see `kept`).
    pub keeper: crate::kept::Slot,
    /// Sessions with queued messages to deliver; drained by a task in main
    /// (emit cannot talk to an engine itself).
    next_turns: mpsc::UnboundedSender<(String, Delivery)>,
    next_turns_rx: Mutex<Option<mpsc::UnboundedReceiver<(String, Delivery)>>>,
    /// Sessions to name from their conversation (see `naming`).
    naming: mpsc::UnboundedSender<String>,
    naming_rx: Mutex<Option<mpsc::UnboundedReceiver<String>>>,
    /// Turns that ended owing an answer to where their messages came from
    /// (see `origins::reply`); drained by a task in main.
    replies: mpsc::UnboundedSender<crate::origins::Owed>,
    replies_rx: Mutex<Option<mpsc::UnboundedReceiver<crate::origins::Owed>>>,
    /// Wakes the idle-engine sweep early (see `release`).
    pub release_now: tokio::sync::Notify,
    /// Held while a turn is failed from outside its engine (`fail_open_turn`).
    failing: Mutex<()>,
    next: AtomicU64,
}

/// Plan usage as last reported, kept in `usage.json` across restarts: Claude
/// reports its limits only during a turn, so without it a restart blanks the
/// meters and a usage-capped automation cannot skip. Each window carries its
/// `resetsAt`, so a window that reset meanwhile reads as unknown, as before.
fn load_usage(data: &std::path::Path) -> Value {
    std::fs::read(data.join("usage.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| json!({}))
}

fn save_usage(data: &std::path::Path, usage: &Value) {
    // Written aside, then renamed, so a crash never leaves half a file.
    let tmp = data.join("usage.json.tmp");
    if std::fs::write(&tmp, usage.to_string()).is_ok() {
        let _ = std::fs::rename(&tmp, data.join("usage.json"));
    }
}

impl App {
    // Use the store's directory for hub services too. A sandbox store must
    // never start the user's push sender or load their device registry.
    pub fn new(root: PathBuf, port: u16, store: crate::store::Store, data: &std::path::Path) -> Self {
        let (tx, _) = broadcast::channel(2048);
        let (next_turns, next_turns_rx) = mpsc::unbounded_channel();
        let (naming, naming_rx) = mpsc::unbounded_channel();
        let (replies, replies_rx) = mpsc::unbounded_channel();
        let accounts = crate::accounts::Accounts::load(data.to_owned());
        let claude_lists = crate::claude::load_model_lists();
        App {
            root,
            port,
            tx,
            sessions: Mutex::new(HashMap::new()),
            codex: Mutex::new(HashMap::new()),
            acp: Mutex::new(HashMap::new()),
            models: Mutex::new(json!({ "claude": crate::claude::merged_models(&claude_lists, &crate::claude::claude_accounts(&accounts)), "codex": [] })),
            claude_models: Mutex::new(claude_lists),
            accounts,
            usage: Mutex::new(load_usage(data)),
            host: Mutex::new(Value::Null),
            cpu_history: Mutex::new(VecDeque::new()),
            terms: crate::pty::Terms::default(),
            guard: crate::guard::Guard::default(),
            pressure: crate::pressure::Pressure::load(data),
            store,
            private: crate::private::Private::default(),
            agents: crate::agents::Agents::load(data.to_owned()),
            remotes: crate::remote::Remotes::new(data.to_owned()),
            automations: crate::automations::Automations::load(data.to_owned()),
            logins: crate::login::Logins::default(),
            mcp: crate::mcp::Connectors::default(),
            held: crate::held::Held::load(data.to_owned()),
            mobile: crate::mobile::Mobile::load(data.to_owned()),
            slack: crate::slack::Slack::load(data.to_owned()),
            tools: crate::agent_tools::Tools::default(),
            computer: crate::computer::Computer::new(data),
            keeper: crate::kept::Slot::default(),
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

    /// The queue of sessions with messages to deliver. Taken once, by main.
    pub fn take_next_turns(&self) -> mpsc::UnboundedReceiver<(String, Delivery)> {
        self.next_turns_rx.lock().unwrap().take().expect("next_turns taken twice")
    }

    /// The queue of sessions to name. Taken once, by main.
    pub fn take_naming(&self) -> mpsc::UnboundedReceiver<String> {
        self.naming_rx.lock().unwrap().take().expect("naming taken twice")
    }

    /// Queue a session to be named from its conversation (see `naming`).
    pub fn name_later(&self, sid: &str) {
        let _ = self.naming.send(sid.to_string());
    }

    /// Turns that owe an answer. Taken once, by main.
    pub fn take_replies(&self) -> mpsc::UnboundedReceiver<crate::origins::Owed> {
        self.replies_rx.lock().unwrap().take().expect("replies taken twice")
    }

    /// Hand an answer owed to messages' origins to the reply hook.
    pub fn owe(&self, owed: crate::origins::Owed) {
        let _ = self.replies.send(owed);
    }

    /// End the session's open turn with an error, unless it already ended.
    /// Two places may fail the same turn at once: a Claude sidecar that dies
    /// as its turn's message is sent fails the send, and its exit closes out
    /// the turn too. Each looked, saw it open, and ended it, so the turn ended
    /// twice, the second time after it was over: in the next turn's place.
    pub fn fail_open_turn(&self, sid: &str, message: &str) -> bool {
        let _one = self.failing.lock().unwrap();
        if !self.meta(sid).is_some_and(|m| m.status != "idle") {
            return false;
        }
        self.emit(sid, json!({ "type": "error", "message": message }));
        self.emit(sid, json!({ "type": "turn_completed", "status": "failed" }));
        true
    }

    /// Queue a message sent while a turn runs. `origin`: where it came from,
    /// when the owner did not type it (see `origins`).
    pub fn queue_message(&self, sid: &str, text: &str, attachments: &[Value], origin: Option<&Value>) -> String {
        let item = self.queue_item(text, attachments, origin);
        let id = item["id"].as_str().unwrap_or_default().to_string();
        self.update_meta(sid, |m| m.pending.push(item));
        id
    }

    /// Queue a message only while the session's status is one of `busy`,
    /// looked at under the same lock as the push. Looked at first and pushed
    /// after, a turn that ended in between found nothing queued to send on,
    /// and the message waited in an idle session for whatever came next.
    /// False if the session was not busy: nothing was queued.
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

    /// Take one queued message back, if it has not reached the agent yet.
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

    /// Take the queued messages that may join the running turn: all but the
    /// read-only ones (a watched channel's notice), which wait for the next.
    pub fn take_steerable(&self, sid: &str) -> Vec<Value> {
        {
            let map = self.sessions.lock().unwrap();
            match map.get(sid) {
                Some(s) if s.meta.status == "running" && s.meta.pending.iter().any(|p| crate::origins::can_steer(&p["origin"])) => {}
                _ => return Vec::new(),
            }
        }
        let mut taken = Vec::new();
        self.update_meta(sid, |m| {
            if m.status == "running" {
                let (ro, rest): (Vec<Value>, Vec<Value>) = std::mem::take(&mut m.pending).into_iter().partition(|p| !crate::origins::can_steer(&p["origin"]));
                m.pending = ro;
                taken = rest;
            }
        });
        taken
    }

    /// Atomically claim one place message. A guest's request must never
    /// share a turn with another request, including an owner's.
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

    /// Take every queued message, when the session's status passes `ok`.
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

    /// Put messages back at the front of the queue (the engine refused them).
    pub fn requeue(&self, sid: &str, items: Vec<Value>) {
        self.update_meta(sid, |m| {
            let rest = std::mem::take(&mut m.pending);
            m.pending = items.into_iter().chain(rest).collect();
        });
    }

    /// The Codex client's slot for an account.
    pub fn codex_cell(&self, account: &str) -> Arc<OnceCell<Arc<crate::codex::Client>>> {
        self.codex.lock().unwrap().entry(account.to_string()).or_default().clone()
    }

    /// Forget an account's app-server that exited, so the next use starts a
    /// new one. Only if the slot still holds that one.
    pub fn codex_exited(&self, account: &str, client: &Arc<crate::codex::Client>) {
        let mut map = self.codex.lock().unwrap();
        if map.get(account).and_then(|c| c.get()).is_some_and(|c| Arc::ptr_eq(c, client)) {
            map.remove(account);
        }
    }

    /// The account's app-server, if one is running.
    pub fn codex_running(&self, account: &str) -> Option<Arc<crate::codex::Client>> {
        self.codex.lock().unwrap().get(account).and_then(|c| c.get().cloned())
    }

    pub fn has_models(&self, engine: &str) -> bool {
        self.models.lock().unwrap()[engine].as_array().is_some_and(|l| !l.is_empty())
    }

    pub fn broadcast_accounts(&self) {
        self.broadcast(json!({ "op": "accounts", "accounts": self.accounts.list() }));
    }

    /// A short id that is unique within this yardd run.
    pub fn id(&self, prefix: &str) -> String {
        let n = self.next.fetch_add(1, Ordering::Relaxed);
        format!("{prefix}{:x}{:x}", now_ms(), n)
    }

    pub fn broadcast(&self, msg: Value) {
        let _ = self.tx.send(msg.to_string());
    }

    pub fn new_session(
        &self,
        engine: &str,
        model: &str,
        effort: &str,
        cwd: &str,
        title: &str,
        worktree: Option<Worktree>,
        account: &str,
    ) -> String {
        self.insert_session(engine, model, effort, cwd, title, worktree, false, account, None, None)
            .expect("a non-exclusive insert cannot be refused")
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
                        // It writes only its frames, under `.crew/`.
                        && !crate::design::is_design(&s.meta)
                });
                // Only a folder that cannot have a worktree (or a review in a
                // session's own one) gets here, so a worktree is no way out:
                // name the session so the user can find it.
                if let Some(s) = busy {
                    let who = match s.meta.title.trim() {
                        "" => "Another session".to_string(),
                        t => format!("\"{t}\""),
                    };
                    anyhow::bail!("{who} is working in this folder. Stop it or let it finish first.");
                }
            }
            self.store.meta(&meta);
            // Broadcast under the lock too, so no event of this session can reach a client first.
            self.broadcast(json!({ "op": "session", "session": meta.clone() }));
            map.insert(
                id.clone(),
                Session {
                    stop_requested: false,
                    meta,
                    events: Vec::new(),
                    backend: Backend::Pending,
                    engine_ref: None,
                    active_at: now,
                    event_at: now,
                },
            );
        }
        Ok(id)
    }

    pub fn meta(&self, sid: &str) -> Option<Meta> {
        self.sessions.lock().unwrap().get(sid).map(|s| s.meta.clone())
    }

    /// Change session fields and tell every client. Returns false if it was removed.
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
        // The destination has up to 330 seconds to set up its checkout and answer.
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
        // The user may have continued the work in another session while Claude waited.
        let mut busy_folders: HashSet<_> = map.values()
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
        // Under the session lock, so clients see changes in order.
        self.broadcast(json!({ "op": "session", "session": meta }));
    }

    /// Append a normalized event to the session log and fan it out.
    /// Session status is derived here so both engines behave the same.
    pub fn emit(&self, sid: &str, mut event: Value) {
        if crate::private::internal(sid) {
            let mut map = self.sessions.lock().unwrap();
            let Some(session) = map.get_mut(sid) else { return };
            if event["type"] == "turn_completed" { session.meta.status = "idle".into(); }
            let _ = self.private.events.send((sid.to_string(), event));
            return;
        }
        if event["type"] == "artifact" {
            if let Err(e) = crate::artifacts::publish(self, sid, event["artifact"].take()) {
                eprintln!("yardd: cannot publish artifact for {sid}: {e:#}");
            }
            return;
        }
        // A widget's HTML and data go to a file; the log keeps its id.
        crate::widgets::take(self, &mut event);
        // Turn boundaries carry the time, so the UI can say how long one took;
        // approvals too, so the time spent waiting for the user is left out.
        // Messages carry it as well: a thread reads with its hours.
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
        // A step ending is the agent's next chance to read queued messages;
        // a completed turn sends what is left as the next one. After Stop or
        // a failure the user decides.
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
            // Written and broadcast under the lock, so the disk and every
            // client see events and status changes in log order. Sent after
            // the lock, a status from one thread could overtake a newer one
            // from another and leave the UI showing `running` on an idle session.
            self.store.event(sid, &event);
            self.broadcast(json!({ "op": "event", "sessionId": sid, "seq": seq, "event": event }));
            if let Some(push) = &self.mobile.push {
                push.observe(sid, &event, || {
                    s.meta.agent.as_deref().and_then(|id| self.agents.get(id))
                        .map(|a| a.name).unwrap_or_else(|| s.meta.title.clone())
                });
            }
            // An agent's card quotes its last answer; a context that ran out
            // is replaced before the conversation's next turn.
            if s.meta.agent.is_some() {
                if event["type"] == "assistant_message" {
                    let line: String = event["text"].as_str().unwrap_or("").split_whitespace().collect::<Vec<_>>().join(" ");
                    s.meta.last_message = Some(line.chars().take(160).collect());
                } else if event["type"] == "error" && crate::agents::context_ran_out(event["message"].as_str().unwrap_or("")) {
                    s.meta.fresh_context = Some("the engine's context was full".into());
                }
            }
            // A subagent's own steps carry `parent`; only its Agent call counts.
            let before = s.meta.background.len();
            let item = event["itemId"].as_str().unwrap_or("").to_string();
            if event["type"] == "tool_started" && event["agent"].is_string() && event["parent"].is_null() && !item.is_empty() && !s.meta.background.contains(&item) {
                s.meta.background.push(item);
            } else if event["type"] == "tool_completed" {
                s.meta.background.retain(|i| *i != item);
            } else if turn_completed && event["status"] != "completed" {
                // Stop and a failure end the turn's subagents too.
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
                let before_reset = s.events.last().and_then(|e| e["claudeResumeAt"].as_u64())
                    .filter(|at| *at > s.meta.updated_at && *at - s.meta.updated_at <= 6 * 60 * 60 * 1000);
                if s.meta.engine == "claude" && s.meta.status == "running" && !s.meta.archived &&
                    !s.stop_requested && s.meta.automation.is_none() && s.meta.slack_place.is_none() &&
                    s.meta.kind.as_deref() != Some("design") && s.meta.answering.is_empty() &&
                    turn_end.as_deref() == Some("failed") {
                    s.meta.claude_resume_at = before_reset;
                }
                s.meta.turn_ended_at = Some(s.meta.updated_at);
                s.meta.last_turn = turn_end.clone();
                // Whoever sent the messages this turn answered gets its answer.
                if !s.meta.answering.is_empty() {
                    let origins = std::mem::take(&mut s.meta.answering);
                    let status = turn_end.clone().unwrap_or_else(|| "completed".into());
                    let _ = self.replies.send(crate::origins::Owed::of_turn(sid, origins, &status, &s.events));
                }
            }
            // Whoever waits in Slack hears, once a turn, that the turn waits on an approval.
            if s.events.last().is_some_and(|e| e["type"] == "approval_request" && e["kind"] != "slackAccess") {
                let origins: Vec<Value> = s.meta.answering.iter().filter(|o| crate::origins::wants_approval_note(o)).cloned().collect();
                let start = s.events.iter().rposition(|e| e["type"] == "turn_started").unwrap_or(0);
                if !origins.is_empty() && s.events[start..].iter().filter(|e| e["type"] == "approval_request").count() == 1 {
                    let text = s.events.last().and_then(|e| e["title"].as_str()).unwrap_or("").to_string();
                    let _ = self.replies.send(crate::origins::Owed { sid: sid.to_string(), origins, status: "approval".into(), text });
                }
            }
            let waits = crate::approvals::track(&mut s.meta.waiting, s.events.last().unwrap_or(&Value::Null));
            let moved = status.is_some_and(|st| s.meta.status != st) || waits;
            if let Some(st) = status {
                s.meta.status = st.to_string();
            }
            if moved || turn_completed || background_moved {
                self.store.meta(&s.meta);
                self.broadcast(json!({ "op": "session", "session": s.meta }));
            }
            // A run of an automation is archived when its first turn ends, so
            // runs do not pile up in the sidebar. Later turns (someone
            // reopened it) and pinned runs are left alone.
            if turn_completed
                && s.meta.automation.is_some()
                && s.events.iter().filter(|e| e["type"] == "turn_completed").count() == 1
            {
                s.meta.finished_at = Some(s.meta.updated_at);
                if !s.meta.pinned {
                    s.meta.archived = true;
                }
                self.store.meta(&s.meta);
                self.broadcast(json!({ "op": "session", "session": s.meta }));
            }
            // What the agent asked to change in how it runs waits for this.
            if turn_completed && s.meta.agent.is_some() {
                self.agents.turn_ended(sid);
            }
            // An automation's run lets go of its engine as soon as it ends.
            if turn_completed && s.meta.automation.is_some() {
                self.release_now.notify_one();
            }
            if completed {
                let done = s.events.iter().filter(|e| e["type"] == "turn_completed" && e["status"] == "completed").count();
                if crate::naming::due(&s.meta, done) {
                    self.name_later(sid);
                }
            }
            if s.meta.pending.is_empty() {
                None
            } else if completed || (s.meta.slack_place.is_some() && turn_end.as_deref() == Some("failed")) {
                Some(Delivery::NextTurn)
            } else if step && s.meta.slack_place.is_none() && s.meta.status == "running" && s.meta.pending.iter().any(|p| crate::origins::can_steer(&p["origin"])) {
                // A read-only message waits for a turn of its own (see origins).
                Some(Delivery::Steer)
            } else {
                None
            }
        };
        if let Some(text) = mermaid {
            crate::mermaid::publish(self, sid, &text);
        }
        if let Some(when) = next {
            let _ = self.next_turns.send((sid.to_string(), when));
        }
    }

    /// Remember the engine's id for this session, here and on disk.
    pub fn set_engine_ref(&self, sid: &str, engine_ref: &str) {
        let mut map = self.sessions.lock().unwrap();
        let Some(s) = map.get_mut(sid) else { return };
        if s.engine_ref.as_deref() != Some(engine_ref) {
            s.engine_ref = Some(engine_ref.to_string());
            // A restricted thread starts fresh every turn and never resumes.
            if !crate::private::internal(sid) {
                self.store.engine_ref(sid, engine_ref);
            }
        }
    }

    /// The saved engine id, but only while no engine is attached: that is a
    /// session restored from disk that has not resumed yet.
    pub fn resumable(&self, sid: &str) -> Option<String> {
        let map = self.sessions.lock().unwrap();
        let s = map.get(sid)?;
        match s.backend {
            Backend::Pending => s.engine_ref.clone(),
            _ => None,
        }
    }

    /// Put sessions read from disk back in memory. A turn that was open when
    /// yardd stopped goes on if its engine still runs in the keeper (`alive`,
    /// see `kept::alive_turns`); any other can never finish, so it is closed
    /// out as failed. A queued session never started, so it goes back in the
    /// queue, except legacy Slack places, which start at the first host sample.
    pub fn restore(&self, loaded: Vec<crate::store::Loaded>, alive: &std::collections::HashSet<String>) -> Vec<String> {
        let mut interrupted = Vec::new();
        let mut queued = Vec::new();
        let mut priority = Vec::new();
        let mut access_cards = Vec::new();
        {
            let mut map = self.sessions.lock().unwrap();
            for mut l in loaded {
                // Their processes went with the yardd that ran them.
                l.meta.background.clear();
                l.meta.waiting = crate::approvals::rebuild(&l.meta.status, std::mem::take(&mut l.meta.waiting), &l.events);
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

    /// Forget a session here and on disk. Dropping its backend stops a Claude
    /// sidecar; the caller handles Codex and the terminal.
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

    /// Keep whole turns, including steering, tools and approvals. A mobile
    /// client uses the absolute start to join this slice to live event seqs.
    pub fn recent_history(&self, sid: &str, turns: Option<usize>) -> Value {
        let map = self.sessions.lock().unwrap();
        let events = map.get(sid).map(|s| s.events.as_slice()).unwrap_or_default();
        let start = turns.and_then(|count| count.checked_sub(1)).and_then(|n| {
            events.iter().enumerate().rev()
                .filter(|(_, ev)| ev["type"] == "user_message" && ev["steered"] != true)
                .nth(n).map(|(i, _)| i)
        }).unwrap_or(0);
        let tail = events[start..].to_vec();
        drop(map);
        let mut reply = json!({ "op": "history", "sessionId": sid });
        reply["events"] = Value::Array(tail);
        if start > 0 { reply["startSeq"] = json!(start); }
        reply
    }

    /// Plan usage is per account: Default's is `usage[engine]`, an added
    /// account's is `usage.accounts[id]`.
    pub fn set_usage(&self, engine: &str, account: &str, value: Value) {
        self.update_usage(engine, account, |_| value);
    }

    /// An account's limits from what was kept for it (Null when nothing was).
    pub fn update_usage(&self, engine: &str, account: &str, update: impl FnOnce(&Value) -> Value) {
        let all = {
            let mut usage = self.usage.lock().unwrap();
            let slot = if account == crate::accounts::DEFAULT { &mut usage[engine] } else { &mut usage["accounts"][account] };
            *slot = update(slot);
            usage.clone()
        };
        save_usage(&crate::store::data_dir(), &all);
        self.broadcast(json!({ "op": "usage", "usage": all }));
    }

    pub fn snapshot(&self) -> Value {
        let mut sessions: Vec<Meta> = self
            .sessions
            .lock()
            .unwrap()
            .values()
            .filter(|s| !crate::private::internal(&s.meta.id))
            .map(|s| s.meta.clone())
            .collect();
        sessions.sort_by(|a, b| b.created_at.cmp(&a.created_at));
        json!({
            "op": "snapshot",
            "sessions": sessions,
            "models": self.models.lock().unwrap().clone(),
            "usage": self.usage.lock().unwrap().clone(),
            "host": self.host.lock().unwrap().clone(),
            // `host` stays null until the first stats sample, a few seconds
            // after start; the name is known now.
            "hostName": crate::hosts::local_name(),
            "home": std::env::var("HOME").unwrap_or_default(),
            "workspace": workspace(),
            "hosts": self.remotes.list(),
            "accounts": self.accounts.list(),
            "automations": self.automations.list(),
            "agents": crate::agents::shown(self),
            // Agents live on the yardd they run on: a hub hands this one
            // those it kept for it (`agents::migrate`).
            "ownAgents": !crate::agents::hosted_only(),
            "mobile": self.mobile.status(),
            "slack": crate::slack::view(self),
            "slackInbox": crate::slack::inbox::snapshot(self),
            "slackSync": crate::slack::inbox::sync_view(self),
        })
    }
}

/// Where new sessions start and the folder picker opens: YARD_WORKSPACE
/// (the container's project folder), else the home folder.
pub fn workspace() -> String {
    std::env::var("YARD_WORKSPACE")
        .ok()
        .filter(|w| !w.is_empty())
        .or_else(|| std::env::var("HOME").ok())
        .unwrap_or_default()
}

/// One spelling per folder, so `~/x`, `~/x/` and a symlinked path compare equal.
fn same_folder_key(cwd: &str) -> std::path::PathBuf {
    let p = std::path::Path::new(cwd);
    std::fs::canonicalize(p).unwrap_or_else(|_| p.components().collect())
}

/// The reason and prompt a queued session recorded when it was queued.
pub fn queued_event(events: &[Value]) -> Option<&Value> {
    events.iter().rev().find(|e| e["type"] == "queued")
}

fn queued_reason(events: &[Value]) -> String {
    queued_event(events)
        .and_then(|e| e["reason"].as_str())
        .unwrap_or("waiting for room on the host")
        .to_string()
}

