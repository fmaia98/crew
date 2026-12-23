//! Engines that speak ACP (the Agent Client Protocol: JSON-RPC over stdio):
//! OpenCode (`opencode acp`), Grok (`grok agent stdio`), Gemini
//! (`gemini --acp`) and Antigravity (`agy acp`). One agent process per engine and account, started on first use like Codex's app-server, holds
//! all of that account's sessions. Its `session/update` notifications are
//! normalized into session events here; `session/request_permission` becomes
//! an approval, answered by the user or by the session's permission mode.
//!
//! The ACP session id is the session's engine ref, so a session restored after
//! a restart, or one whose agent process was replaced, resumes with
//! `session/resume` (or `session/load`, whose replayed history is ignored).

use std::{
    collections::{HashMap, HashSet},
    path::Path,
    process::Stdio,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};

use anyhow::{anyhow, bail, Context, Result};
use base64::Engine as _;
use serde_json::{json, Value};
use tokio::{
    process::Command,
    sync::{mpsc, oneshot},
};

use crate::{
    attachments,
    kept::{Out, Proc, Spec},
    state::{App, Backend},
};

/// Tells a session attached to an older agent process from one on the
/// current process, so it resumes before its next prompt.
static EPOCH: AtomicU64 = AtomicU64::new(1);

/// Request ids are reserved this many at a time; a yardd that adopts the
/// agent starts past the saved mark (see `codex::ID_BLOCK`).
const ID_BLOCK: u64 = 1000;

/// How long Antigravity's mid-turn `session/prompt` steer waits to catch an
/// immediate JSON-RPC rejection (e.g., pending permission or ended turn)
/// before treating the prompt as accepted into the running turn.
const STEER_ACK_WAIT: Duration = Duration::from_millis(150);

/// Turn completion deferred from a steered `session/prompt` that finished the
/// whole turn inside `STEER_ACK_WAIT`, so `sessions::deliver` records the
/// steered `user_message` before `turn_completed`.
pub struct DeferredFinish {
    client: Arc<Client>,
    sid: String,
    token: u64,
    res: Result<Value, String>,
}

impl DeferredFinish {
    pub fn run(self, app: &Arc<App>) {
        self.client.finish_prompt(app, &self.sid, self.token, self.res);
    }
}

/// Result of attempting native mid-turn steering on an ACP engine.
pub enum SteerOutcome {
    /// Delivered into the active turn.
    Steered(Option<DeferredFinish>),
    /// The agent does not support native mid-turn injection (e.g. Gemini CLI
    /// without `_meta.steering.supported` or older OpenCode).
    Unsupported,
}

type SteerWatcher = oneshot::Sender<Result<Option<DeferredFinish>, String>>;

/// Tool output kept per call; a `cat` of a large file should not fill the log.
const MAX_OUTPUT: usize = 50_000;

/// `agy`'s folder for its app data inside an added account's folder, as
/// t3code runs it.
pub(crate) const AGY_APP_DATA_DIR: &str = "antigravity-acp";

/// agy 1.5 keeps every profile's Google sign-in in one OS keyring entry
/// unless it believes it runs over SSH, where it uses files in the profile.
pub(crate) const AGY_SSH_CONNECTION: &str = "127.0.0.1 0 127.0.0.1 0";

/// Variables that would sign agy in some other way than the account's Google
/// login (an API key, a Vertex or Cloud project), or point it at another
/// profile. A launch never passes them on.
pub(crate) const AGY_CLEARED: [&str; 12] = [
    "GEMINI_API_KEY",
    "GOOGLE_API_KEY",
    "GOOGLE_APPLICATION_CREDENTIALS",
    "GOOGLE_CLOUD_PROJECT",
    "GOOGLE_CLOUD_LOCATION",
    "GOOGLE_CLOUD_QUOTA_PROJECT",
    "GOOGLE_GENAI_USE_VERTEXAI",
    "GCLOUD_PROJECT",
    "CLOUDSDK_CORE_PROJECT",
    "AGY_ACP_CCPA_PROJECT",
    "AGY_ACP_ENABLE_OAUTH",
    "GEMINI_HOME",
];

/// The command that runs an engine's ACP agent, for an added account's
/// folder (`account`) or Default's own login (`None`).
pub(crate) fn agent_command(engine: &str, account: Option<&Path>) -> Result<Command> {
    let mut cmd = match engine {
        "opencode" => {
            let mut cmd = Command::new("opencode");
            cmd.arg("acp");
            cmd
        }
        "grok" => {
            let mut cmd = Command::new("grok");
            cmd.args(["agent", "stdio"]);
            cmd
        }
        "gemini" => {
            let mut cmd = Command::new("gemini");
            // Override a saved yolo mode; yardd applies each session's choice.
            cmd.args(["--acp", "--approval-mode", "default"]).env("NO_BROWSER", "true");
            cmd
        }
        "antigravity" => {
            let mut cmd = Command::new("agy");
            cmd.arg("acp");
            // The binary must not change under a running session.
            cmd.env("AGY_CLI_DISABLE_AUTO_UPDATE", "true");
            for var in AGY_CLEARED {
                cmd.env_remove(var);
            }
            // GEMINI_HOME alone still uses the default sign-in: the profile
            // takes the flags, and file storage to keep its login apart.
            if let Some(dir) = account {
                cmd.arg("--gemini-dir").arg(dir).args(["--app-data-dir", AGY_APP_DATA_DIR]);
                cmd.env("GEMINI_HOME", dir).env("AGY_ACP_FORCE_FILE_STORAGE", "1");
                if std::env::var_os("SSH_CONNECTION").is_none() {
                    cmd.env("SSH_CONNECTION", AGY_SSH_CONNECTION);
                }
            }
            cmd
        }
        other => bail!("{other} does not speak ACP"),
    };
    if let Some(dir) = account.filter(|_| engine != "antigravity") {
        cmd.env(crate::accounts::env_var(engine), dir);
    }
    cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    Ok(cmd)
}

/// The agent modes a permission mode wants, best first; the first one the
/// session offers is set. What a mode does not enforce, `policy` does.
pub fn wanted_modes(engine: &str, permission: &str) -> &'static [&'static str] {
    match (engine, permission) {
        // Plan is optional in Gemini. Fall back to default (even after
        // yolo), with edit refusals enforced by yardd's policy.
        ("gemini", "plan") => &["plan", "default"],
        ("gemini", "full") => &["yolo"],
        ("gemini", "acceptEdits") => &["auto_edit"],
        ("gemini", _) => &["default"],
        // Antigravity has no mode that skips approvals: in Full access
        // yardd's policy allows every request it asks.
        ("antigravity", "plan") => &["plan", "default"],
        ("antigravity", "acceptEdits") => &["accept-edits", "default"],
        ("antigravity", _) => &["default"],
        (_, "plan") => &["plan"],
        (_, "full") => &["bypassPermissions", "build", "default"],
        (_, "acceptEdits") => &["acceptEdits", "build", "default"],
        _ => &["build", "default"],
    }
}

struct Approval {
    /// The JSON-RPC id the agent waits on.
    id: Value,
    sid: String,
    options: Vec<Value>,
    /// Set when the request is a question (Antigravity's): its text, which
    /// the card answers by.
    question: Option<String>,
}

/// One session's open stream: the text and thought items being built, and
/// which tool calls were already announced.
#[derive(Default)]
struct Stream {
    text: Option<(String, String)>,
    thought: Option<(String, String)>,
    n: u64,
    started: HashSet<String>,
    done: HashSet<String>,
    diffs: HashSet<String>,
    /// Set while `session/load` replays history we already have.
    loading: bool,
}

pub struct Client {
    pub engine: String,
    pub account: String,
    pub epoch: u64,
    app: Arc<App>,
    /// The agent, in the keeper (see `kept`).
    proc: Proc,
    pending: Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>,
    /// Running `session/prompt`s: JSON-RPC id -> (our session, turn token).
    /// Their answer ends the turn, so it is handled with the line that
    /// carries it, and they are saved for a yardd that adopts the agent.
    prompts: Mutex<HashMap<u64, (String, u64)>>,
    /// Short-lived watchers for mid-turn `session/prompt` steers (Antigravity)
    /// to detect immediate rejections before recording the steered message.
    steers: Mutex<HashMap<u64, SteerWatcher>>,
    next: AtomicU64,
    /// Ids up to here are taken, across restarts too (see codex's `ID_BLOCK`).
    reserved: AtomicU64,
    /// ACP session id -> our session id
    sessions: Mutex<HashMap<String, String>>,
    /// our request id -> the agent's waiting permission request
    approvals: Mutex<HashMap<String, Approval>>,
    streams: Mutex<HashMap<String, Stream>>,
    /// ACP session id -> its latest `configOptions` and `modes`
    options: Mutex<HashMap<String, Value>>,
    /// What `initialize` answered: capabilities, auth methods, Grok's models.
    pub info: Mutex<Value>,
}

/// The key of an engine's account in `App::acp`.
pub fn key(engine: &str, account: &str) -> String {
    format!("{engine}/{account}")
}

impl Client {
    async fn start(app: Arc<App>, engine: String, account: String) -> Result<Arc<Client>> {
        let dir = app.accounts.config_dir(&engine, &account)?;
        let mut cmd = agent_command(&engine, dir.as_deref())?;
        if engine == "opencode" {
            crate::opencode::configure_agent(&app, &account, &mut cmd).await?;
        }
        let label = crate::engines::name(&engine);
        let spec = Spec::from_command(&cmd, json!({ "kind": "acp", "engine": engine, "account": account }));
        let (proc, out) = crate::kept::spawn(&app, spec).await.with_context(|| format!("could not start {label}: is it installed here?"))?;
        let client = Client::run(app.clone(), engine, account, proc, out, 1);
        let info = client
            .request(
                "initialize",
                json!({
                    "protocolVersion": 1,
                    // No file system or terminal of ours: the agent uses its own.
                    "clientCapabilities": { "fs": { "readTextFile": false, "writeTextFile": false }, "terminal": false },
                    "clientInfo": { "name": "crew", "title": "Crew", "version": env!("CARGO_PKG_VERSION") },
                }),
            )
            .await?;
        client.proc.save(&app, "acp-info", Some(info.clone()));
        *client.info.lock().unwrap() = info;
        Ok(client)
    }

    fn run(app: Arc<App>, engine: String, account: String, proc: Proc, mut out: mpsc::UnboundedReceiver<Out>, next: u64) -> Arc<Client> {
        app.guard.set_codex_server(&key(&engine, &account), proc.pid);
        let client = Arc::new(Client {
            engine,
            account,
            epoch: EPOCH.fetch_add(1, Ordering::Relaxed),
            app: app.clone(),
            proc: proc.clone(),
            pending: Mutex::new(HashMap::new()),
            prompts: Mutex::new(HashMap::new()),
            steers: Mutex::new(HashMap::new()),
            next: AtomicU64::new(next),
            reserved: AtomicU64::new(next),
            sessions: Mutex::new(HashMap::new()),
            approvals: Mutex::new(HashMap::new()),
            streams: Mutex::new(HashMap::new()),
            options: Mutex::new(HashMap::new()),
            info: Mutex::new(Value::Null),
        });
        let reader = client.clone();
        tokio::spawn(async move {
            while let Some(o) = out.recv().await {
                match o {
                    Out::Line(line, end) => {
                        let _handled = proc.processed(&app, end);
                        reader.on_line(&app, &line);
                    }
                    Out::Data(..) => {}
                    Out::Exit => break,
                }
            }
            reader.gone(&app);
        });
        client
    }

    /// The process ended (or was stopped): requests waiting on it fail, so a
    /// running turn ends with an error, and the slot is freed for a new one.
    fn gone(self: &Arc<Self>, app: &Arc<App>) {
        self.pending.lock().unwrap().clear();
        self.steers.lock().unwrap().clear();
        let label = crate::engines::name(&self.engine);
        let prompts: Vec<(String, u64)> = self.prompts.lock().unwrap().drain().map(|(_, p)| p).collect();
        for (sid, token) in prompts {
            self.finish_prompt(app, &sid, token, Err(format!("{label} stopped before answering session/prompt")));
        }
        let key = key(&self.engine, &self.account);
        {
            let mut map = app.acp.lock().unwrap();
            if map.get(&key).and_then(|c| c.get()).is_some_and(|c| Arc::ptr_eq(c, self)) {
                map.remove(&key);
                app.guard.clear_codex_server(&key);
            }
        }
        self.proc.forget(app);
        eprintln!("yardd: {} agent ({}) exited", self.engine, self.account);
    }

    pub fn shutdown(&self) {
        self.proc.kill();
    }

    fn send(&self, msg: Value) {
        self.proc.write_line(&msg.to_string());
    }

    fn take_id(&self) -> u64 {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        if id >= self.reserved.load(Ordering::Relaxed) {
            let mark = id + ID_BLOCK;
            self.reserved.store(mark, Ordering::Relaxed);
            self.proc.save(&self.app, "rpc-next", Some(json!(mark)));
        }
        id
    }

    pub async fn request(&self, method: &str, params: Value) -> Result<Value> {
        let id = self.take_id();
        let (tx, rx) = oneshot::channel();
        self.pending.lock().unwrap().insert(id, tx);
        self.send(json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }));
        let label = crate::engines::name(&self.engine);
        match rx.await {
            Ok(Ok(v)) => Ok(v),
            Ok(Err(e)) => Err(anyhow!("{label} {method}: {e}")),
            Err(_) => Err(anyhow!("{label} stopped before answering {method}")),
        }
    }

    fn reply(&self, id: &Value, result: Value) {
        self.send(json!({ "jsonrpc": "2.0", "id": id, "result": result }));
    }

    fn session_of(&self, acp_sid: &str) -> Option<String> {
        self.sessions.lock().unwrap().get(acp_sid).cloned()
    }

    fn on_line(self: &Arc<Self>, app: &Arc<App>, line: &str) {
        let Ok(msg) = serde_json::from_str::<Value>(line) else { return };
        let has_id = !msg["id"].is_null();
        match (has_id, msg["method"].as_str()) {
            (true, None) => {
                let Some(id) = msg["id"].as_u64() else { return };
                let result = if msg["error"].is_null() { Ok(msg["result"].clone()) } else { Err(error_text(&msg["error"])) };
                let prompt = {
                    let mut prompts = self.prompts.lock().unwrap();
                    prompts.remove(&id).map(|(sid, token)| {
                        let more = prompts.values().any(|(s, t)| s == &sid && *t == token);
                        (sid, token, more)
                    })
                };
                if let Some((sid, token, more)) = prompt {
                    self.proc.save(app, &format!("acp-prompt:{id}"), None);
                    if let Some(tx) = self.steers.lock().unwrap().remove(&id) {
                        match (result, more) {
                            (Ok(_), true) => {
                                let _ = tx.send(Ok(None));
                            }
                            (Ok(r), false) => {
                                let _ = tx.send(Ok(Some(DeferredFinish { client: Arc::clone(self), sid, token, res: Ok(r) })));
                            }
                            (Err(e), true) => {
                                let _ = tx.send(Err(e));
                            }
                            (Err(e), false) => {
                                let _ = tx.send(Err(e.clone()));
                                self.finish_prompt(app, &sid, token, Err(e));
                            }
                        }
                        return;
                    }
                    if more {
                        if let Err(e) = result {
                            eprintln!("yardd: {} steered prompt {id} for {sid} failed while turn continues: {e}", self.engine);
                        }
                        return;
                    }
                    self.finish_prompt(app, &sid, token, result);
                    return;
                }
                // An answer nobody waits for (a request of a yardd that was
                // restarted since) is dropped.
                if let Some(tx) = self.pending.lock().unwrap().remove(&id) {
                    let _ = tx.send(result);
                }
            }
            (true, Some("session/request_permission")) => self.on_permission(app, &msg["id"], &msg["params"]),
            // File system and terminal requests: we offered neither.
            (true, Some(_)) => self.send(json!({ "jsonrpc": "2.0", "id": msg["id"], "error": { "code": -32601, "message": "not supported by Crew" } })),
            (false, Some("session/update")) => {
                let p = &msg["params"];
                let Some(sid) = p["sessionId"].as_str().and_then(|s| self.session_of(s)) else { return };
                self.on_update(app, &sid, p["sessionId"].as_str().unwrap_or(""), &p["update"]);
            }
            _ => {}
        }
    }

    fn on_update(&self, app: &Arc<App>, sid: &str, acp_sid: &str, u: &Value) {
        if self.streams.lock().unwrap().get(sid).is_some_and(|s| s.loading) {
            return;
        }
        let kind = u["sessionUpdate"].as_str().unwrap_or("");
        // Output with no turn is a prompt that Stop ended here and the agent
        // kept running: shown, it would open a message no turn owns and the
        // next answer would be appended to it. Updates carry no prompt id, so
        // what such a prompt says during the next turn cannot be told apart.
        if matches!(kind, "agent_message_chunk" | "agent_thought_chunk" | "tool_call" | "tool_call_update") && !in_turn(app, sid) {
            return;
        }
        match kind {
            // OpenCode reports the last step's context just before finishing
            // the prompt. Let this turn finish. On the next ask, reuse the
            // same bounded recap as a mate recovering from a full context.
            "usage_update" if self.engine == "opencode" && u["used"].as_u64().is_some_and(|n| n >= 200_000) => {
                if in_turn(app, sid) && app.meta(sid).is_some_and(|m| m.agent.is_some() && m.slack_place.is_none() && m.fresh_context.is_none()) {
                    app.update_meta(sid, |m| m.fresh_context = Some("OpenCode reached 200,000 context tokens".into()));
                }
            }
            "agent_message_chunk" => {
                let Some(text) = u["content"]["text"].as_str() else { return };
                let id = {
                    let mut streams = self.streams.lock().unwrap();
                    let s = streams.entry(sid.to_string()).or_default();
                    let thought = s.thought.take();
                    if let Some((id, text)) = thought {
                        app.emit(sid, json!({ "type": "reasoning", "itemId": id, "text": text }));
                    }
                    if s.text.is_none() {
                        s.n += 1;
                        s.text = Some((format!("{acp_sid}-t{}", s.n), String::new()));
                    }
                    let (id, acc) = s.text.as_mut().unwrap();
                    acc.push_str(text);
                    id.clone()
                };
                app.emit(sid, json!({ "type": "assistant_delta", "itemId": id, "text": text }));
            }
            "agent_thought_chunk" => {
                let Some(text) = u["content"]["text"].as_str() else { return };
                let id = {
                    let mut streams = self.streams.lock().unwrap();
                    let s = streams.entry(sid.to_string()).or_default();
                    if let Some((id, text)) = s.text.take() {
                        app.emit(sid, json!({ "type": "assistant_message", "itemId": id, "text": text }));
                    }
                    if s.thought.is_none() {
                        s.n += 1;
                        s.thought = Some((format!("{acp_sid}-r{}", s.n), String::new()));
                    }
                    let (id, acc) = s.thought.as_mut().unwrap();
                    acc.push_str(text);
                    id.clone()
                };
                app.emit(sid, json!({ "type": "reasoning_delta", "itemId": id, "text": text }));
            }
            "tool_call" | "tool_call_update" => self.on_tool(app, sid, u),
            "config_option_update" => {
                self.options.lock().unwrap().entry(acp_sid.to_string()).or_insert_with(|| json!({}))["configOptions"] =
                    u["configOptions"].clone();
                self.save_session(acp_sid);
            }
            "current_mode_update" => {
                if let Some(o) = self.options.lock().unwrap().get_mut(acp_sid) {
                    o["modes"]["currentModeId"] = u["currentModeId"].clone();
                }
                self.save_session(acp_sid);
            }
            _ => {}
        }
    }

    /// Text or thinking in progress ends where a tool call starts, so the
    /// thread shows them in the order they happened.
    fn close_text(&self, app: &Arc<App>, sid: &str) {
        let (text, thought) = {
            let mut streams = self.streams.lock().unwrap();
            let s = streams.entry(sid.to_string()).or_default();
            (s.text.take(), s.thought.take())
        };
        if let Some((id, text)) = thought {
            app.emit(sid, json!({ "type": "reasoning", "itemId": id, "text": text }));
        }
        if let Some((id, text)) = text {
            app.emit(sid, json!({ "type": "assistant_message", "itemId": id, "text": text }));
        }
    }

    fn on_tool(&self, app: &Arc<App>, sid: &str, u: &Value) {
        let Some(id) = u["toolCallId"].as_str() else { return };
        let cwd = app.meta(sid).map(|m| m.cwd).unwrap_or_default();
        let first = self.streams.lock().unwrap().entry(sid.to_string()).or_default().started.insert(id.to_string());
        if first {
            self.close_text(app, sid);
            let (kind, title, detail) = describe(u, &cwd);
            if kind == "command" {
                app.guard.command_started(sid, id, &cwd);
            }
            // Crew's own tools read as what they did ("Messaged @Reviewer").
            let own = own_tool(u);
            let (title, detail) = match own.and_then(|t| crate::agent_tools::label(t, &u["rawInput"])) {
                Some(own) => own,
                None => (title.to_string(), detail),
            };
            let mut event = json!({ "type": "tool_started", "itemId": id, "kind": kind, "title": title, "detail": detail });
            if own.is_some_and(crate::board_tools::writes_board) {
                event["kind"] = json!("board");
                event["input"] = u["rawInput"].clone();
            }
            app.emit(sid, event);
        }
        self.diffs(app, sid, id, &u["content"], &cwd);
        let status = u["status"].as_str().unwrap_or("");
        if matches!(status, "completed" | "failed")
            && self.streams.lock().unwrap().entry(sid.to_string()).or_default().done.insert(id.to_string())
        {
            app.guard.command_done(sid, id);
            app.emit(
                sid,
                json!({ "type": "tool_completed", "itemId": id, "ok": status == "completed", "output": output_text(u) }),
            );
        }
    }

    /// A tool call's diffs, once, as soon as they are known: before the
    /// approval that asks about them, like Codex's.
    fn diffs(&self, app: &Arc<App>, sid: &str, id: &str, content: &Value, cwd: &str) {
        let files: Vec<Value> = content
            .as_array()
            .map(|items| {
                items
                    .iter()
                    .filter(|c| c["type"] == "diff")
                    .map(|c| {
                        let path = relative(c["path"].as_str().unwrap_or(""), cwd);
                        let old = c["oldText"].as_str();
                        let new = c["newText"].as_str().unwrap_or("");
                        let diff = match old {
                            Some(old) => replace_patch(old, new),
                            None => new.lines().take(200).map(|l| format!("+{l}")).collect::<Vec<_>>().join("\n"),
                        };
                        json!({ "path": path, "diff": diff, "kind": if old.is_none() { "add" } else { "update" } })
                    })
                    .collect()
            })
            .unwrap_or_default();
        if files.is_empty() || !self.streams.lock().unwrap().entry(sid.to_string()).or_default().diffs.insert(id.to_string()) {
            return;
        }
        app.emit(sid, json!({ "type": "file_change", "itemId": format!("{id}-diff"), "files": files }));
    }

    fn on_permission(&self, app: &Arc<App>, id: &Value, p: &Value) {
        let options: Vec<Value> = p["options"].as_array().cloned().unwrap_or_default();
        let Some(sid) = p["sessionId"].as_str().and_then(|s| self.session_of(s)) else {
            self.reply(id, json!({ "outcome": answer(&options, "deny") }));
            return;
        };
        let call = &p["toolCall"];
        let cwd = app.meta(&sid).map(|m| m.cwd).unwrap_or_default();
        if let Some(tool) = call["toolCallId"].as_str() {
            self.diffs(app, &sid, tool, &call["content"], &cwd);
        }
        let (kind, title, detail) = describe(call, &cwd);
        let approval_kind = match kind {
            "command" => "command",
            "edit" => "edit",
            _ => "other",
        };
        // Crew's own tools act only on the session's own conversation
        // and are capped, so they run unasked.
        if own_tool(call).is_some() && crate::agent_tools::served(app, &sid) {
            self.reply(id, json!({ "outcome": answer(&options, "allow") }));
            return;
        }
        if let Some(question) = question_of(&self.engine, call) {
            self.ask(app, &sid, id, call, question, options);
            return;
        }
        let permission = app.meta(&sid).map(|m| crate::origins::turn_permission(&m.permission, &m.answering)).unwrap_or_default();
        if let Some(decision) = policy(&permission, approval_kind) {
            self.reply(id, json!({ "outcome": answer(&options, decision) }));
            return;
        }
        let request_id = format!("acp-{}", self.take_id());
        // Kept for a yardd that adopts this agent, so the owner can still answer.
        self.proc.save(app, &format!("acp-appr:{request_id}"), Some(json!({ "id": id, "sid": sid, "options": options })));
        self.approvals.lock().unwrap().insert(request_id.clone(), Approval { id: id.clone(), sid: sid.clone(), options, question: None });
        let (title, detail) = match approval_kind {
            "command" => (detail, String::new()),
            _ => (call["title"].as_str().map(str::to_string).unwrap_or(title.to_string()), detail),
        };
        app.emit(
            &sid,
            json!({ "type": "approval_request", "requestId": request_id, "kind": approval_kind, "title": title, "detail": detail, "itemId": call["toolCallId"] }),
        );
    }

    /// A question the agent asks through the permission method: the same
    /// card as Codex's and Claude's, its choices the offered options. No
    /// permission mode answers it, since any choice would be a guess.
    fn ask(&self, app: &Arc<App>, sid: &str, id: &Value, call: &Value, question: String, options: Vec<Value>) {
        let request_id = format!("acp-{}", self.take_id());
        self.proc.save(app, &format!("acp-appr:{request_id}"), Some(json!({ "id": id, "sid": sid, "options": options, "question": question })));
        let choices: Vec<Value> = options.iter().map(|o| json!({ "label": choice_label(o), "description": "" })).collect();
        let title = format!("Asked {}", question.chars().take(200).collect::<String>());
        let questions = json!([{ "question": question, "header": "Question", "multiSelect": false, "options": choices, "other": false }]);
        self.approvals.lock().unwrap().insert(request_id.clone(), Approval { id: id.clone(), sid: sid.to_string(), options, question: Some(question) });
        app.emit(
            sid,
            json!({ "type": "approval_request", "requestId": request_id, "kind": "question", "title": title, "detail": "", "itemId": call["toolCallId"], "questions": questions }),
        );
    }

    /// `resolved` is logged before the agent hears the answer, so nothing it
    /// does next can come first in the log. It gets a question's answer.
    pub fn approve(&self, request_id: &str, decision: &str, answers: Option<&Value>, resolved: impl FnOnce(Option<Value>)) -> Result<()> {
        let a = self.approvals.lock().unwrap().remove(request_id).context("approval is no longer pending")?;
        let outcome = match &a.question {
            Some(question) => {
                // Skip (deny) answers nothing.
                let given = answers.filter(|_| decision != "deny").and_then(|g| g[question.as_str()].as_str());
                resolved(given.map(|g| json!({ question.as_str(): g })));
                chosen(&a.options, given)
            }
            None => {
                resolved(None);
                answer(&a.options, decision)
            }
        };
        self.proc.save(&self.app, &format!("acp-appr:{request_id}"), None);
        self.reply(&a.id, json!({ "outcome": outcome }));
        Ok(())
    }

    /// Stop asking: a cancelled turn's open questions are answered `cancelled`, as ACP wants.
    fn cancel_approvals(&self, sid: &str) {
        let open: Vec<(String, Approval)> = {
            let mut map = self.approvals.lock().unwrap();
            let ids: Vec<String> = map.iter().filter(|(_, a)| a.sid == sid).map(|(k, _)| k.clone()).collect();
            ids.into_iter().filter_map(|k| map.remove(&k).map(|a| (k, a))).collect()
        };
        for (request_id, a) in open {
            self.proc.save(&self.app, &format!("acp-appr:{request_id}"), None);
            self.reply(&a.id, json!({ "outcome": { "outcome": "cancelled" } }));
        }
    }

    /// What a yardd that adopts this agent needs to know of one of its
    /// sessions: whose it is and the options it offers.
    fn save_session(&self, acp_sid: &str) {
        let Some(sid) = self.session_of(acp_sid) else { return };
        if crate::private::internal(&sid) {
            return;
        }
        let options = self.options.lock().unwrap().get(acp_sid).cloned().unwrap_or(Value::Null);
        self.proc.save(&self.app, &format!("acp-sess:{acp_sid}"), Some(json!({ "sid": sid, "options": options })));
    }

    fn attach(&self, app: &Arc<App>, sid: &str, acp_sid: &str, answer: &Value, servers: Value) {
        self.sessions.lock().unwrap().insert(acp_sid.to_string(), sid.to_string());
        self.options.lock().unwrap().insert(acp_sid.to_string(), json!({ "configOptions": answer["configOptions"], "modes": answer["modes"] }));
        self.save_session(acp_sid);
        if matches!(self.engine.as_str(), "gemini" | "antigravity") && self.account == crate::accounts::DEFAULT {
            crate::google::publish_models(app, &self.engine, answer);
        }
        app.set_engine_ref(sid, acp_sid);
        if let Some(s) = app.sessions.lock().unwrap().get_mut(sid) {
            s.backend = Backend::Acp { session_id: acp_sid.to_string(), epoch: self.epoch, turn: None, applied: None, servers };
        }
    }

    /// Set an option the agent offers (`configOptions`): `value` as ACP has it,
    /// then in the `{ value }` shape Grok's docs show, if the first is refused.
    async fn set_option(&self, acp_sid: &str, config_id: &str, value: &str) -> Result<()> {
        let first = self
            .request("session/set_config_option", json!({ "sessionId": acp_sid, "configId": config_id, "value": value }))
            .await;
        let res = match first {
            Ok(v) => v,
            Err(_) => {
                self.request(
                    "session/set_config_option",
                    json!({ "sessionId": acp_sid, "configId": config_id, "value": { "value": value } }),
                )
                .await?
            }
        };
        if res["configOptions"].is_array() {
            self.options.lock().unwrap().entry(acp_sid.to_string()).or_insert_with(|| json!({}))["configOptions"] =
                res["configOptions"].clone();
            self.save_session(acp_sid);
        }
        Ok(())
    }

    /// Bring the agent's session in line with ours: model, effort and the
    /// permission mode's agent mode (plan or not), where the agent offers them.
    async fn apply(&self, acp_sid: &str, model: &str, effort: &str, permission: &str) -> Result<()> {
        let opts = self.options.lock().unwrap().get(acp_sid).cloned().unwrap_or(Value::Null);
        let config = |category: &str| -> Option<Value> {
            opts["configOptions"].as_array()?.iter().find(|o| o["category"] == category || o["id"] == category).cloned()
        };
        let values = |o: &Value| -> Vec<String> {
            o["options"]
                .as_array()
                .map(|l| l.iter().filter_map(|x| x["value"].as_str().or(x["id"].as_str()).map(str::to_string)).collect())
                .unwrap_or_default()
        };
        if !model.is_empty() {
            match config("model") {
                Some(o) if o["currentValue"].as_str() != Some(model) => {
                    self.set_option(acp_sid, o["id"].as_str().unwrap_or("model"), model).await.context("could not switch the model")?
                }
                Some(_) => {}
                None => {
                    self.request("session/set_model", json!({ "sessionId": acp_sid, "modelId": model }))
                        .await
                        .context("could not switch the model")?;
                }
            }
        }
        // Read again: a new model brings its own effort list.
        let opts = self.options.lock().unwrap().get(acp_sid).cloned().unwrap_or(Value::Null);
        let effort_option = opts["configOptions"].as_array().and_then(|l| l.iter().find(|o| o["category"] == "thought_level").cloned());
        if let Some(o) = effort_option {
            if !effort.is_empty() && o["currentValue"].as_str() != Some(effort) && values(&o).iter().any(|v| v == effort) {
                // An effort the model does not take is not worth failing the turn for.
                if let Err(e) = self.set_option(acp_sid, o["id"].as_str().unwrap_or("effort"), effort).await {
                    eprintln!("yardd: {} kept its effort: {e:#}", self.engine);
                }
            }
        }
        let wanted = wanted_modes(&self.engine, permission);
        if let Some(o) = config("mode") {
            let offered = values(&o);
            if let Some(mode) = wanted.iter().find(|m| offered.iter().any(|v| v == *m)) {
                if o["currentValue"].as_str() != Some(mode) {
                    self.set_option(acp_sid, o["id"].as_str().unwrap_or("mode"), mode).await.context("could not set the agent's mode")?;
                }
            }
        } else if let Some(modes) = opts["modes"]["availableModes"].as_array() {
            let offered: Vec<&str> = modes.iter().filter_map(|m| m["id"].as_str()).collect();
            if let Some(mode) = wanted.iter().find(|m| offered.contains(m)) {
                if opts["modes"]["currentModeId"].as_str() != Some(mode) {
                    self.request("session/set_mode", json!({ "sessionId": acp_sid, "modeId": mode }))
                        .await
                        .context("could not set the agent's mode")?;
                    if let Some(o) = self.options.lock().unwrap().get_mut(acp_sid) {
                        o["modes"]["currentModeId"] = json!(mode);
                    }
                    self.save_session(acp_sid);
                }
            }
        }
        Ok(())
    }

    /// The text and thinking still open when a turn ends, as final events.
    fn flush(&self, app: &Arc<App>, sid: &str) {
        self.close_text(app, sid);
        if let Some(s) = self.streams.lock().unwrap().get_mut(sid) {
            s.started.clear();
            s.done.clear();
            s.diffs.clear();
        }
    }
}

fn error_text(e: &Value) -> String {
    let message = e["message"].as_str().map(str::to_string).unwrap_or_else(|| e.to_string());
    match e["data"].as_str().filter(|d| !d.is_empty()) {
        Some(data) => format!("{message} ({data})"),
        None => message,
    }
}

/// What yardd answers itself, by the session's permission mode: full access
/// allows everything, Accept edits allows edits, Plan only refuses them.
/// Anything else is the user's to answer.
pub fn policy(permission: &str, kind: &str) -> Option<&'static str> {
    match (permission, kind) {
        ("full", _) => Some("allow"),
        ("acceptEdits", "edit") => Some("allow"),
        ("plan", "edit") => Some("deny"),
        _ => None,
    }
}

/// The outcome for a decision, from the options the agent offered.
pub fn answer(options: &[Value], decision: &str) -> Value {
    let kinds: &[&str] = match decision {
        "allow" => &["allow_once", "allow_always"],
        "allow_always" => &["allow_always", "allow_once"],
        _ => &["reject_once", "reject_always"],
    };
    for kind in kinds {
        if let Some(id) = options.iter().find(|o| o["kind"] == *kind).and_then(|o| o["optionId"].as_str()) {
            return json!({ "outcome": "selected", "optionId": id });
        }
    }
    json!({ "outcome": "cancelled" })
}

/// The question in a permission request, if it is one: Antigravity asks its
/// own questions this way, marking the call `interaction_…`.
fn question_of(engine: &str, call: &Value) -> Option<String> {
    if engine != "antigravity" || !call["toolCallId"].as_str().is_some_and(|t| t.starts_with("interaction_")) {
        return None;
    }
    Some(call["title"].as_str().map(str::trim).filter(|t| !t.is_empty()).unwrap_or("Choose an option.").to_string())
}

fn choice_label(option: &Value) -> &str {
    option["name"].as_str().map(str::trim).filter(|n| !n.is_empty()).or(option["optionId"].as_str()).unwrap_or("")
}

/// The option a question's answer names, by label or id; anything else
/// (no answer, typed text) cancels the question.
fn chosen(options: &[Value], given: Option<&str>) -> Value {
    let pick = given.and_then(|g| options.iter().find(|o| choice_label(o) == g || o["optionId"] == g));
    match pick.and_then(|o| o["optionId"].as_str()) {
        Some(id) => json!({ "outcome": "selected", "optionId": id }),
        None => json!({ "outcome": "cancelled" }),
    }
}

/// A tool call as the thread shows it: kind, title, detail.
fn describe(call: &Value, cwd: &str) -> (&'static str, &'static str, String) {
    let title = call["title"].as_str().unwrap_or("").to_string();
    let path = call["locations"][0]["path"].as_str().map(|p| relative(p, cwd));
    let input = &call["rawInput"];
    match call["kind"].as_str().unwrap_or("other") {
        "execute" => {
            let command = match &input["command"] {
                Value::String(s) => s.clone(),
                Value::Array(parts) => parts.iter().filter_map(|p| p.as_str()).collect::<Vec<_>>().join(" "),
                _ => title,
            };
            ("command", "Ran", command)
        }
        "read" => ("read", "Read", path.unwrap_or(title)),
        "edit" | "delete" | "move" => ("edit", "Edited", path.unwrap_or(title)),
        "search" => ("search", "Searched", title),
        "fetch" => ("other", "Fetched", title),
        _ => ("other", "Called", title),
    }
}

fn output_text(u: &Value) -> Value {
    let mut parts: Vec<String> = u["content"]
        .as_array()
        .map(|l| l.iter().filter(|c| c["type"] == "content").filter_map(|c| c["content"]["text"].as_str().map(str::to_string)).collect())
        .unwrap_or_default();
    if parts.is_empty() {
        match &u["rawOutput"] {
            Value::String(s) => parts.push(s.clone()),
            o if o["output"].is_string() => parts.push(o["output"].as_str().unwrap_or("").to_string()),
            _ => {}
        }
    }
    if parts.is_empty() {
        return Value::Null;
    }
    let text = parts.join("\n");
    if text.len() <= MAX_OUTPUT {
        return json!(text);
    }
    let mut cut = MAX_OUTPUT;
    while !text.is_char_boundary(cut) {
        cut -= 1;
    }
    json!(format!("{}\n[... cut ...]", &text[..cut]))
}

fn relative(path: &str, cwd: &str) -> String {
    let prefix = format!("{}/", cwd.trim_end_matches('/'));
    path.strip_prefix(&prefix).unwrap_or(path).to_string()
}

/// Old text -> new text, with the unchanged lines at both ends kept as two
/// lines of context: the patch the Claude sidecar builds for its edits.
pub fn replace_patch(old: &str, new: &str) -> String {
    let a: Vec<&str> = old.split('\n').collect();
    let b: Vec<&str> = new.split('\n').collect();
    let mut start = 0;
    while start < a.len() && start < b.len() && a[start] == b[start] {
        start += 1;
    }
    let (mut end_a, mut end_b) = (a.len(), b.len());
    while end_a > start && end_b > start && a[end_a - 1] == b[end_b - 1] {
        end_a -= 1;
        end_b -= 1;
    }
    let mut out: Vec<String> = Vec::new();
    out.extend(a[start.saturating_sub(2)..start].iter().map(|l| format!(" {l}")));
    out.extend(a[start..end_a].iter().take(200).map(|l| format!("-{l}")));
    out.extend(b[start..end_b].iter().take(200).map(|l| format!("+{l}")));
    out.extend(a[end_a..(end_a + 2).min(a.len())].iter().map(|l| format!(" {l}")));
    out.join("\n")
}

/// The agent for an engine's account, started on first use.
pub async fn client(app: &Arc<App>, engine: &str, account: &str) -> Result<Arc<Client>> {
    let cell = app.acp.lock().unwrap().entry(key(engine, account)).or_default().clone();
    let (app2, engine2, account2) = (app.clone(), engine.to_string(), account.to_string());
    cell.get_or_try_init(|| async move { Client::start(app2, engine2, account2).await }).await.cloned()
}

/// The agent if it is running, without starting one.
pub fn running(app: &App, engine: &str, account: &str) -> Option<Arc<Client>> {
    app.acp.lock().unwrap().get(&key(engine, account)).and_then(|c| c.get().cloned())
}

/// Stop an account's agent when none of its sessions is mid-turn, so the next
/// message starts a fresh one (after a login, which it may have cached).
/// Its sessions resume there.
pub fn restart_when_idle(app: &App, engine: &str, account: &str) {
    let busy = app.sessions.lock().unwrap().values().any(|s| {
        s.meta.engine == engine && s.meta.account == account && matches!(s.meta.status.as_str(), "running" | "needs_approval")
    });
    if busy {
        return;
    }
    let gone = app.acp.lock().unwrap().remove(&key(engine, account));
    if let Some(c) = gone.and_then(|cell| cell.get().cloned()) {
        c.shutdown();
    }
}

/// The agent for a session's account, with the session attached to it:
/// resumed when it was made by an earlier process (a yardd restart, or an
/// agent that exited), or created when it never got as far as the agent.
/// A session whose MCP servers changed since it was opened is reopened with
/// the new list, between turns: the agent starts servers only then.
async fn attached(app: &Arc<App>, sid: &str) -> Result<(Arc<Client>, String)> {
    let meta = app.meta(sid).context("no such session")?;
    let c = client(app, &meta.engine, &meta.account).await?;
    let servers = mcp_servers(app, sid);
    let caps = c.info.lock().unwrap()["agentCapabilities"].clone();
    let resumes = !caps["sessionCapabilities"]["resume"].is_null();
    let loads = caps["loadSession"].as_bool() == Some(true);
    let (live, current, saved) = {
        let map = app.sessions.lock().unwrap();
        let s = map.get(sid).context("no such session")?;
        match &s.backend {
            Backend::Acp { session_id, epoch, turn, servers: had, .. } if *epoch == c.epoch => {
                // An agent that cannot reopen a session keeps what it has.
                let keep = *had == servers || turn.is_some() || !(resumes || loads);
                (true, keep.then(|| session_id.clone()), s.engine_ref.clone())
            }
            _ => (false, None, s.engine_ref.clone()),
        }
    };
    if let Some(acp_sid) = current {
        return Ok((c, acp_sid));
    }
    let Some(acp_sid) = saved else {
        create(app, sid).await?;
        let acp_sid = app.sessions.lock().unwrap().get(sid).and_then(|s| s.engine_ref.clone()).context("no session")?;
        return Ok((c, acp_sid));
    };
    let params = json!({ "sessionId": acp_sid, "cwd": meta.cwd, "mcpServers": servers });
    let answer = if resumes {
        c.request("session/resume", params).await
    } else if loads {
        // Map the session first, so its replayed history can be told apart and dropped.
        c.sessions.lock().unwrap().insert(acp_sid.clone(), sid.to_string());
        c.streams.lock().unwrap().entry(sid.to_string()).or_default().loading = true;
        let answer = c.request("session/load", params).await;
        if let Some(s) = c.streams.lock().unwrap().get_mut(sid) {
            s.loading = false;
        }
        answer
    } else {
        bail!("{} cannot reopen an earlier session", crate::engines::name(&meta.engine));
    };
    let answer = match answer {
        Ok(answer) => answer,
        // The agent still has the session and only refused the new list: a
        // connector change must not break a conversation that works. It
        // goes on with the servers it has, and is not asked again.
        Err(e) if live => {
            eprintln!("yardd: {} kept {sid}'s MCP servers: {e:#}", meta.engine);
            if let Some(Backend::Acp { servers: had, .. }) = app.sessions.lock().unwrap().get_mut(sid).map(|s| &mut s.backend) {
                *had = servers;
            }
            return Ok((c, acp_sid));
        }
        Err(e) => return Err(e),
    };
    c.attach(app, sid, &acp_sid, &answer, servers);
    Ok((c, acp_sid))
}

/// The MCP servers a session opens with: Crew's tools for an agent's
/// conversation, and a bridge to each connector Crew holds that the
/// session may use (`held::launches`). The agent loads the user's own
/// config besides.
fn mcp_servers(app: &App, sid: &str) -> Value {
    let mut servers: Vec<Value> = crate::agent_tools::launch(app, sid).map(|l| l.acp()).into_iter().collect();
    servers.extend(crate::computer::launches(app, sid).into_iter().map(|(name, l)| l.acp_named(name)));
    servers.extend(crate::held::launches(app, sid));
    json!(servers)
}

/// One of Crew's own tools, from an ACP tool call.
fn own_tool(call: &Value) -> Option<&'static str> {
    [&call["title"], &call["_meta"]["toolName"], &call["_meta"]["name"]].into_iter().filter_map(Value::as_str).find_map(crate::agent_tools::own_tool)
}

pub async fn create(app: &Arc<App>, sid: &str) -> Result<()> {
    let meta = app.meta(sid).context("no such session")?;
    let c = client(app, &meta.engine, &meta.account).await?;
    let servers = mcp_servers(app, sid);
    let answer = c.request("session/new", json!({ "cwd": meta.cwd, "mcpServers": servers })).await?;
    let acp_sid = answer["sessionId"].as_str().context("session/new returned no session id")?.to_string();
    c.attach(app, sid, &acp_sid, &answer, servers);
    Ok(())
}

/// The prompt's content blocks: the text with attachments named by path, and
/// images inline when the agent takes them.
fn prompt(c: &Client, text: &str, files: &[Value]) -> Vec<Value> {
    let mut blocks = vec![json!({ "type": "text", "text": attachments::prompt_text(text, files) })];
    let images = c.info.lock().unwrap()["agentCapabilities"]["promptCapabilities"]["image"].as_bool() == Some(true);
    if images {
        for a in files.iter().filter(|a| attachments::is_inline_image(a)) {
            if let Ok(bytes) = std::fs::read(a["path"].as_str().unwrap_or("")) {
                blocks.push(json!({ "type": "image", "mimeType": a["mime"], "data": base64::engine::general_purpose::STANDARD.encode(bytes) }));
            }
        }
    }
    blocks
}

/// Start a turn. `session/prompt` answers when the turn is over, so the
/// answer is awaited in the background and ends the turn.
pub async fn send(app: &Arc<App>, sid: &str, text: &str, files: &[Value]) -> Result<()> {
    let (c, acp_sid) = attached(app, sid).await?;
    let meta = app.meta(sid).context("no such session")?;
    // A turn on a watched channel's notice runs in Plan.
    let permission = crate::origins::turn_permission(&meta.permission, &meta.answering);
    let wanted = (meta.model.clone(), meta.effort.clone(), permission.clone());
    let applied = match app.sessions.lock().unwrap().get(sid).map(|s| &s.backend) {
        Some(Backend::Acp { applied, .. }) => applied.clone(),
        _ => None,
    };
    if applied.as_ref() != Some(&wanted) {
        c.apply(&acp_sid, &meta.model, &meta.effort, &permission).await?;
    }
    let token = EPOCH.fetch_add(1, Ordering::Relaxed);
    if let Some(s) = app.sessions.lock().unwrap().get_mut(sid) {
        if let Backend::Acp { turn, applied, .. } = &mut s.backend {
            *turn = Some(token);
            *applied = Some(wanted);
        }
    }
    let blocks = prompt(&c, text, files);
    // The prompt's answer is the turn's end. It is handled with the line
    // that carries it (`on_line`), saved first, so a yardd that restarts
    // mid-turn still ends the turn when the answer comes.
    let id = c.take_id();
    c.prompts.lock().unwrap().insert(id, (sid.to_string(), token));
    if !crate::private::internal(sid) {
        c.proc.save(app, &format!("acp-prompt:{id}"), Some(json!({ "sid": sid })));
    }
    c.send(json!({ "jsonrpc": "2.0", "id": id, "method": "session/prompt", "params": { "sessionId": acp_sid, "prompt": blocks } }));
    Ok(())
}

/// Whether `initialize` advertised the ACP `_session/steering` extension
/// (OpenCode 2.4+ puts `_meta.steering.supported` at the top level of the
/// result; check `agentCapabilities._meta` too for spec variants).
fn supports_acp_steering(info: &Value) -> bool {
    info["_meta"]["steering"]["supported"].as_bool() == Some(true)
        || info["agentCapabilities"]["_meta"]["steering"]["supported"].as_bool() == Some(true)
}

fn is_method_not_found(err: &anyhow::Error) -> bool {
    let msg = format!("{err:#}");
    msg.contains("Method not found") || msg.contains("unknown method") || msg.contains("-32601")
}

/// Whether `sid`'s live ACP engine can inject a queued message mid-turn
/// without cancelling the active turn. Used to avoid popping/requeuing on
/// step boundaries for engines (like current Gemini CLI) that only support
/// explicit manual Steer via interrupt-and-send.
pub fn can_auto_steer(app: &App, sid: &str) -> bool {
    let Ok((c, _, _)) = running_turn(app, sid) else { return false };
    let info = c.info.lock().unwrap().clone();
    supports_acp_steering(&info) || matches!(c.engine.as_str(), "antigravity" | "grok")
}

fn running_turn(app: &App, sid: &str) -> Result<(Arc<Client>, String, u64)> {
    let meta = app.meta(sid).context("no such session")?;
    let c = running(app, &meta.engine, &meta.account).context("the agent is not running")?;
    let map = app.sessions.lock().unwrap();
    match map.get(sid).map(|s| &s.backend) {
        Some(Backend::Acp { session_id, epoch, turn: Some(token), .. }) if *epoch == c.epoch => Ok((c, session_id.clone(), *token)),
        _ => bail!("no running turn"),
    }
}

/// Inject a message into an active ACP turn:
/// - `_session/steering` when `initialize` advertises `_meta.steering.supported` (OpenCode 2.4+, etc.)
/// - concurrent `session/prompt` on Antigravity (`agy acp` steers a running turn on a second prompt)
/// - `_x.ai/interject` on Grok
/// - `SteerOutcome::Unsupported` when the agent lacks native mid-turn steering
pub async fn steer(app: &Arc<App>, sid: &str, text: &str, files: &[Value]) -> Result<SteerOutcome> {
    let (c, acp_sid, token) = running_turn(app, sid)?;
    let info = c.info.lock().unwrap().clone();
    if supports_acp_steering(&info) {
        let blocks = prompt(&c, text, files);
        let answer = match c.request("_session/steering", json!({ "sessionId": acp_sid, "prompt": blocks })).await {
            Ok(answer) => answer,
            Err(e) if is_method_not_found(&e) => return Ok(SteerOutcome::Unsupported),
            Err(e) => return Err(e),
        };
        if answer["outcome"].as_str() == Some("promptRequired") {
            bail!("no running turn");
        }
        return Ok(SteerOutcome::Steered(None));
    }
    if c.engine == "antigravity" {
        let blocks = prompt(&c, text, files);
        let id = c.take_id();
        let (tx, mut rx) = oneshot::channel();
        c.prompts.lock().unwrap().insert(id, (sid.to_string(), token));
        c.steers.lock().unwrap().insert(id, tx);
        if !crate::private::internal(sid) {
            c.proc.save(app, &format!("acp-prompt:{id}"), Some(json!({ "sid": sid })));
        }
        c.send(json!({ "jsonrpc": "2.0", "id": id, "method": "session/prompt", "params": { "sessionId": acp_sid, "prompt": blocks } }));
        return match tokio::time::timeout(STEER_ACK_WAIT, &mut rx).await {
            Ok(Ok(Ok(deferred))) => Ok(SteerOutcome::Steered(deferred)),
            Ok(Ok(Err(e))) => Err(anyhow!("Antigravity session/prompt: {e}")),
            Ok(Err(_)) => Err(anyhow!("Antigravity stopped before answering session/prompt")),
            Err(_) => {
                // Still running after the immediate-error window: accepted.
                // If `on_line` already took the watcher, read its result.
                if c.steers.lock().unwrap().remove(&id).is_some() {
                    Ok(SteerOutcome::Steered(None))
                } else {
                    match rx.await {
                        Ok(Ok(deferred)) => Ok(SteerOutcome::Steered(deferred)),
                        Ok(Err(e)) => Err(anyhow!("Antigravity session/prompt: {e}")),
                        Err(_) => Err(anyhow!("Antigravity stopped before answering session/prompt")),
                    }
                }
            }
        };
    }
    if c.engine == "grok" {
        let content = attachments::prompt_text(text, files);
        return match c.request("_x.ai/interject", json!({ "sessionId": acp_sid, "text": content })).await {
            Ok(_) => Ok(SteerOutcome::Steered(None)),
            Err(e) if is_method_not_found(&e) => Ok(SteerOutcome::Unsupported),
            Err(e) => Err(e),
        };
    }
    Ok(SteerOutcome::Unsupported)
}

impl Client {
    fn finish_prompt(&self, app: &Arc<App>, sid: &str, token: u64, res: Result<Value, String>) {
        // Ended here already (Stop that the agent ignored): nothing more to say.
        let ours = match app.sessions.lock().unwrap().get_mut(sid).map(|s| &mut s.backend) {
            Some(Backend::Acp { turn, .. }) if *turn == Some(token) => {
                *turn = None;
                true
            }
            _ => false,
        };
        self.flush(app, sid);
        // A turn spends Grok's credits: read what is left, on the agent at hand.
        if self.engine == "grok" {
            if let Some(c) = running(app, &self.engine, &self.account) {
                let app = app.clone();
                tokio::spawn(async move {
                    if let Ok(answer) = c.request(crate::grok::BILLING, json!({})).await {
                        let _ = crate::grok::store_usage(&app, &c.account, &answer);
                    }
                });
            }
        }
        // And Antigravity's quota, which only the CLI's own report gives.
        if self.engine == "antigravity" && self.account == crate::accounts::DEFAULT {
            crate::google::refresh_usage_soon(app);
        }
        if !ours {
            return;
        }
        app.guard.turn_done(sid);
        let label = crate::engines::name(&self.engine);
        match res {
            Ok(r) => {
                let status = match r["stopReason"].as_str().unwrap_or("end_turn") {
                    "cancelled" => "interrupted",
                    "refusal" => {
                        app.emit(sid, json!({ "type": "error", "message": "The model refused to continue." }));
                        "failed"
                    }
                    "max_tokens" | "max_turn_requests" => {
                        app.emit(sid, json!({ "type": "note", "text": "The turn stopped at the engine's length limit." }));
                        "completed"
                    }
                    _ => "completed",
                };
                app.emit(sid, json!({ "type": "turn_completed", "status": status }));
            }
            Err(e) => {
                let message = if e.contains("stopped before answering") { e } else { format!("{label} session/prompt: {e}") };
                app.emit(sid, json!({ "type": "error", "message": message }));
                app.emit(sid, json!({ "type": "turn_completed", "status": "failed" }));
            }
        }
    }
}

/// An agent an earlier yardd started, still running in the keeper. Its
/// sessions stay attached (no resume), a running prompt still ends its turn
/// when the agent answers, open approvals can be answered, and the text and
/// thinking it was streaming carry on from what was saved of them.
pub fn adopt(app: &Arc<App>, engine: &str, account: &str, proc: Proc, out: mpsc::UnboundedReceiver<Out>, live: &HashMap<String, Value>) {
    let mut next = 1;
    let mut info = Value::Null;
    let mut sessions = Vec::new();
    let mut prompts = Vec::new();
    let mut approvals = Vec::new();
    for (key, value) in crate::kept::saved(live, &proc.id) {
        if key == "rpc-next" {
            next = value.as_u64().unwrap_or(0) + ID_BLOCK + 1;
        } else if key == "acp-info" {
            info = value.clone();
        } else if let Some(acp_sid) = key.strip_prefix("acp-sess:") {
            sessions.push((acp_sid.to_string(), value.clone()));
        } else if let Some(id) = key.strip_prefix("acp-prompt:").and_then(|i| i.parse::<u64>().ok()) {
            prompts.push((id, value["sid"].as_str().unwrap_or("").to_string()));
        } else if let Some(request_id) = key.strip_prefix("acp-appr:") {
            approvals.push((request_id.to_string(), value.clone()));
        }
    }
    let c = Client::run(app.clone(), engine.to_string(), account.to_string(), proc, out, next);
    *c.info.lock().unwrap() = info;
    for (acp_sid, saved) in sessions {
        let Some(sid) = saved["sid"].as_str().map(str::to_string) else { continue };
        // Read before taking `sessions`: it asks the session what it may use.
        let servers = mcp_servers(app, &sid);
        let sid_prompts: Vec<u64> = prompts.iter().filter(|(_, s)| *s == sid).map(|(id, _)| *id).collect();
        let token = (!sid_prompts.is_empty()).then(|| EPOCH.fetch_add(1, Ordering::Relaxed));
        let stream = {
            let mut map = app.sessions.lock().unwrap();
            let Some(s) = map.get_mut(&sid) else { continue };
            s.backend = Backend::Acp { session_id: acp_sid.clone(), epoch: c.epoch, turn: token, applied: None, servers };
            rebuild_stream(&s.events, &acp_sid)
        };
        c.sessions.lock().unwrap().insert(acp_sid.clone(), sid.clone());
        c.options.lock().unwrap().insert(acp_sid.clone(), saved["options"].clone());
        if token.is_some() {
            c.streams.lock().unwrap().insert(sid.clone(), stream);
        }
        if let Some(token) = token {
            let mut map = c.prompts.lock().unwrap();
            for id in sid_prompts {
                map.insert(id, (sid.clone(), token));
            }
        }
    }
    for (request_id, a) in approvals {
        let Some(sid) = a["sid"].as_str().map(str::to_string) else { continue };
        let options = a["options"].as_array().cloned().unwrap_or_default();
        let question = a["question"].as_str().map(str::to_string);
        c.approvals.lock().unwrap().insert(request_id, Approval { id: a["id"].clone(), sid, options, question });
    }
    let cell = app.acp.lock().unwrap().entry(key(engine, account)).or_default().clone();
    if cell.set(c.clone()).is_err() {
        c.shutdown();
    }
}

/// A turn's stream as the log has it: the message and thought still open
/// (their deltas so far), the tool calls announced and finished, and the
/// last item number, so new items do not take an old one's id.
fn rebuild_stream(events: &[Value], acp_sid: &str) -> Stream {
    let start = events.iter().rposition(|e| e["type"] == "turn_started").unwrap_or(0);
    let mut s = Stream::default();
    let mut texts: Vec<(String, String)> = Vec::new();
    let mut thoughts: Vec<(String, String)> = Vec::new();
    let number = |id: &str, kind: char| -> Option<u64> { id.strip_prefix(acp_sid)?.strip_prefix('-')?.strip_prefix(kind)?.parse().ok() };
    for e in &events[start..] {
        let id = e["itemId"].as_str().unwrap_or("").to_string();
        if let Some(n) = number(&id, 't').or_else(|| number(&id, 'r')) {
            s.n = s.n.max(n);
        }
        let text = e["text"].as_str().unwrap_or("");
        match e["type"].as_str().unwrap_or("") {
            "assistant_delta" => match texts.iter_mut().find(|(i, _)| *i == id) {
                Some((_, acc)) => acc.push_str(text),
                None => texts.push((id, text.to_string())),
            },
            "assistant_message" => texts.retain(|(i, _)| *i != id),
            "reasoning_delta" => match thoughts.iter_mut().find(|(i, _)| *i == id) {
                Some((_, acc)) => acc.push_str(text),
                None => thoughts.push((id, text.to_string())),
            },
            "reasoning" => thoughts.retain(|(i, _)| *i != id),
            "tool_started" => {
                s.started.insert(id);
            }
            "tool_completed" => {
                s.done.insert(id);
            }
            "file_change" => {
                if let Some(call) = id.strip_suffix("-diff") {
                    s.diffs.insert(call.to_string());
                }
            }
            _ => {}
        }
    }
    s.text = texts.pop();
    s.thought = thoughts.pop();
    s
}

fn current(app: &App, sid: &str) -> Result<(Arc<Client>, String)> {
    let meta = app.meta(sid).context("no such session")?;
    let c = running(app, &meta.engine, &meta.account).context("the agent is not running")?;
    let map = app.sessions.lock().unwrap();
    match map.get(sid).map(|s| &s.backend) {
        Some(Backend::Acp { session_id, epoch, .. }) if *epoch == c.epoch => Ok((c.clone(), session_id.clone())),
        _ => bail!("the session is not attached to the agent"),
    }
}

/// `session/cancel` is a notification: the agent ends the turn with
/// `cancelled`, or Stop's grace period ends it here.
pub fn interrupt(app: &Arc<App>, sid: &str) -> Result<()> {
    let (c, acp_sid) = current(app, sid)?;
    c.cancel_approvals(sid);
    c.send(json!({ "jsonrpc": "2.0", "method": "session/cancel", "params": { "sessionId": acp_sid } }));
    Ok(())
}

fn in_turn(app: &App, sid: &str) -> bool {
    matches!(app.sessions.lock().unwrap().get(sid).map(|s| &s.backend), Some(Backend::Acp { turn: Some(_), .. }))
}

/// The turn did not end after Stop: forget it, so a late answer says nothing.
/// Its open text is closed here, or the next turn's first words would be
/// appended to it.
pub fn end_turn_here(app: &Arc<App>, sid: &str) {
    if let Ok((c, _)) = current(app, sid) {
        c.flush(app, sid);
        // Its prompt no longer ends anything: a late answer is dropped, and
        // a yardd that adopts the agent does not take the turn for running.
        let ids: Vec<u64> = c.prompts.lock().unwrap().iter().filter(|(_, (s, _))| s == sid).map(|(id, _)| *id).collect();
        for id in ids {
            c.prompts.lock().unwrap().remove(&id);
            c.steers.lock().unwrap().remove(&id);
            c.proc.save(app, &format!("acp-prompt:{id}"), None);
        }
    }
    if let Some(s) = app.sessions.lock().unwrap().get_mut(sid) {
        if let Backend::Acp { turn, .. } = &mut s.backend {
            *turn = None;
        }
    }
}

pub async fn approve(app: &Arc<App>, sid: &str, request_id: &str, decision: &str, answers: Option<&Value>) -> Result<()> {
    let (c, _) = current(app, sid)?;
    c.approve(request_id, decision, answers, |logged| {
        let mut ev = json!({ "type": "approval_resolved", "requestId": request_id, "decision": decision });
        if let Some(logged) = logged {
            ev["answers"] = logged;
        }
        app.emit(sid, ev);
    })
}

/// A session being deleted: stop its turn and drop its mapping.
pub fn forget(app: &Arc<App>, sid: &str) {
    if let Ok((c, acp_sid)) = current(app, sid) {
        c.cancel_approvals(sid);
        c.send(json!({ "jsonrpc": "2.0", "method": "session/cancel", "params": { "sessionId": acp_sid } }));
        c.sessions.lock().unwrap().remove(&acp_sid);
        c.streams.lock().unwrap().remove(sid);
        c.options.lock().unwrap().remove(&acp_sid);
        c.proc.save(app, &format!("acp-sess:{acp_sid}"), None);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answers_pick_the_offered_option_or_cancel() {
        let options = vec![
            json!({ "optionId": "once", "kind": "allow_once" }),
            json!({ "optionId": "always", "kind": "allow_always" }),
            json!({ "optionId": "reject", "kind": "reject_once" }),
        ];
        assert_eq!(answer(&options, "allow"), json!({ "outcome": "selected", "optionId": "once" }));
        assert_eq!(answer(&options, "allow_always"), json!({ "outcome": "selected", "optionId": "always" }));
        assert_eq!(answer(&options, "deny"), json!({ "outcome": "selected", "optionId": "reject" }));
        // Nothing to reject with: cancelling is the only way to say no.
        assert_eq!(answer(&options[..2], "deny"), json!({ "outcome": "cancelled" }));
    }

    #[test]
    fn the_permission_mode_answers_what_it_covers() {
        assert_eq!(policy("full", "command"), Some("allow"));
        assert_eq!(policy("acceptEdits", "edit"), Some("allow"));
        assert_eq!(policy("acceptEdits", "command"), None);
        assert_eq!(policy("plan", "edit"), Some("deny"));
        assert_eq!(policy("plan", "command"), None);
        assert_eq!(policy("ask", "edit"), None);
    }

    #[test]
    fn tool_calls_read_like_the_other_engines() {
        let cwd = "/w/p";
        let run = json!({ "kind": "execute", "title": "bash", "rawInput": { "command": "ls -la" } });
        assert_eq!(describe(&run, cwd), ("command", "Ran", "ls -la".to_string()));
        let edit = json!({ "kind": "edit", "title": "Edit", "locations": [{ "path": "/w/p/src/a.rs" }] });
        assert_eq!(describe(&edit, cwd), ("edit", "Edited", "src/a.rs".to_string()));
        assert_eq!(describe(&json!({ "kind": "think", "title": "todo" }), cwd), ("other", "Called", "todo".to_string()));
    }

    #[test]
    fn antigravity_modes_are_its_own() {
        assert_eq!(wanted_modes("antigravity", "plan"), ["plan", "default"]);
        assert_eq!(wanted_modes("antigravity", "acceptEdits"), ["accept-edits", "default"]);
        // No bypass mode: `policy` allows every request in Full access.
        assert_eq!(wanted_modes("antigravity", "full"), ["default"]);
        assert_eq!(policy("full", "command"), Some("allow"));
        assert_eq!(wanted_modes("antigravity", "ask"), ["default"]);
        // The others are unchanged.
        assert_eq!(wanted_modes("gemini", "full"), ["yolo"]);
        assert_eq!(wanted_modes("grok", "full"), ["bypassPermissions", "build", "default"]);
    }

    fn launch(cmd: &Command) -> (Vec<String>, HashMap<String, Option<String>>) {
        let std = cmd.as_std();
        let args = std.get_args().map(|a| a.to_string_lossy().into_owned()).collect();
        let env = std.get_envs().map(|(k, v)| (k.to_string_lossy().into_owned(), v.map(|v| v.to_string_lossy().into_owned()))).collect();
        (args, env)
    }

    #[test]
    fn antigravity_default_uses_the_users_own_sign_in() {
        let cmd = agent_command("antigravity", None).unwrap();
        assert_eq!(cmd.as_std().get_program(), "agy");
        let (args, env) = launch(&cmd);
        assert_eq!(args, ["acp"]);
        assert_eq!(env["AGY_CLI_DISABLE_AUTO_UPDATE"].as_deref(), Some("true"));
        for var in AGY_CLEARED {
            assert_eq!(env.get(var), Some(&None), "{var} is removed");
        }
        assert!(!env.contains_key("AGY_ACP_FORCE_FILE_STORAGE"));
    }

    #[test]
    fn an_added_antigravity_account_gets_its_own_profile() {
        let dir = Path::new("/data/accounts/a1");
        let (args, env) = launch(&agent_command("antigravity", Some(dir)).unwrap());
        assert_eq!(args, ["acp", "--gemini-dir", "/data/accounts/a1", "--app-data-dir", "antigravity-acp"]);
        assert_eq!(env["GEMINI_HOME"].as_deref(), Some("/data/accounts/a1"));
        assert_eq!(env["AGY_ACP_FORCE_FILE_STORAGE"].as_deref(), Some("1"));
        assert_eq!(env["AGY_CLI_DISABLE_AUTO_UPDATE"].as_deref(), Some("true"));
        assert_eq!(env.get("GEMINI_API_KEY"), Some(&None));
        // Set unless yardd already runs over SSH, whose value it keeps.
        match std::env::var("SSH_CONNECTION") {
            Ok(_) => assert!(!env.contains_key("SSH_CONNECTION")),
            Err(_) => assert_eq!(env["SSH_CONNECTION"].as_deref(), Some(AGY_SSH_CONNECTION)),
        }
        // Gemini's added account is still one variable.
        let (args, env) = launch(&agent_command("gemini", Some(dir)).unwrap());
        assert_eq!(args, ["--acp", "--approval-mode", "default"]);
        assert_eq!(env["GEMINI_CLI_HOME"].as_deref(), Some("/data/accounts/a1"));
        assert!(!env.contains_key("GEMINI_API_KEY"));
    }

    #[test]
    fn an_antigravity_question_is_answered_with_the_chosen_option() {
        let call = json!({ "toolCallId": "interaction_7", "title": "Which file?" });
        assert_eq!(question_of("antigravity", &call).as_deref(), Some("Which file?"));
        assert_eq!(question_of("gemini", &call), None);
        assert_eq!(question_of("antigravity", &json!({ "toolCallId": "call_1", "title": "Run ls?" })), None);
        let options = vec![json!({ "optionId": "o1", "name": "a.rs", "kind": "allow_once" }), json!({ "optionId": "o2", "name": "b.rs", "kind": "allow_once" })];
        assert_eq!(chosen(&options, Some("b.rs")), json!({ "outcome": "selected", "optionId": "o2" }));
        assert_eq!(chosen(&options, Some("something else")), json!({ "outcome": "cancelled" }));
        assert_eq!(chosen(&options, None), json!({ "outcome": "cancelled" }));
    }

    #[test]
    fn a_patch_keeps_two_lines_of_context() {
        let old = "a\nb\nc\nd\ne\nf";
        let new = "a\nb\nc\nD\ne\nf";
        assert_eq!(replace_patch(old, new), " b\n c\n-d\n+D\n e\n f");
    }
}
