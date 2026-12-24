use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use anyhow::{anyhow, bail, Context, Result};
use base64::Engine as _;
use serde_json::{json, Value};
use tokio::sync::{mpsc, oneshot};

use crate::app::{App, Backend};
use crate::engines::application::kept::Proc;
use crate::engines::domain::acp::{
    answer, choice_label, chosen, describe, error_text, is_method_not_found, key, output_text, policy, question_of, rebuild_stream, relative, replace_patch,
    wanted_modes, Stream,
};
use crate::engines::domain::kept::Out;
use crate::engines::infra::acp::agent_command;
use crate::engines::infra::kept::Spec;

static EPOCH: AtomicU64 = AtomicU64::new(1);

const ID_BLOCK: u64 = 1000;

const STEER_ACK_WAIT: Duration = Duration::from_millis(150);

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

pub enum SteerOutcome {
    Steered(Option<DeferredFinish>),
    Unsupported,
}

type SteerWatcher = oneshot::Sender<Result<Option<DeferredFinish>, String>>;

struct Approval {
    id: Value,
    sid: String,
    options: Vec<Value>,
    question: Option<String>,
}

pub struct Client {
    pub engine: String,
    pub account: String,
    pub epoch: u64,
    app: Arc<App>,
    proc: Proc,
    pending: Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>,
    prompts: Mutex<HashMap<u64, (String, u64)>>,
    steers: Mutex<HashMap<u64, SteerWatcher>>,
    next: AtomicU64,
    reserved: AtomicU64,
    sessions: Mutex<HashMap<String, String>>,
    approvals: Mutex<HashMap<String, Approval>>,
    streams: Mutex<HashMap<String, Stream>>,
    options: Mutex<HashMap<String, Value>>,
    pub info: Mutex<Value>,
}

impl Client {
    async fn start(app: Arc<App>, engine: String, account: String) -> Result<Arc<Client>> {
        let dir = app.accounts.config_dir(&engine, &account)?;
        let mut cmd = agent_command(&engine, dir.as_deref())?;
        if engine == "opencode" {
            crate::engines::application::opencode::configure_agent(&app, &account, &mut cmd).await?;
        }
        let label = crate::engines::domain::engines::name(&engine);
        let spec = Spec::from_command(&cmd, json!({ "kind": "acp", "engine": engine, "account": account }));
        let (proc, out) =
            crate::engines::application::kept::spawn(&app, spec).await.with_context(|| format!("could not start {label}: is it installed here?"))?;
        let client = Client::run(app.clone(), engine, account, proc, out, 1);
        let info = client
            .request(
                "initialize",
                json!({
                    "protocolVersion": 1,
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

    fn gone(self: &Arc<Self>, app: &Arc<App>) {
        self.pending.lock().unwrap().clear();
        self.steers.lock().unwrap().clear();
        let label = crate::engines::domain::engines::name(&self.engine);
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
        let label = crate::engines::domain::engines::name(&self.engine);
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
                if let Some(tx) = self.pending.lock().unwrap().remove(&id) {
                    let _ = tx.send(result);
                }
            }
            (true, Some("session/request_permission")) => self.on_permission(app, &msg["id"], &msg["params"]),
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
        if matches!(kind, "agent_message_chunk" | "agent_thought_chunk" | "tool_call" | "tool_call_update") && !in_turn(app, sid) {
            return;
        }
        match kind {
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
                self.options.lock().unwrap().entry(acp_sid.to_string()).or_insert_with(|| json!({}))["configOptions"] = u["configOptions"].clone();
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
            let own = own_tool(u);
            let (title, detail) = match own.and_then(|t| crate::agents::agent_tools::label(t, &u["rawInput"])) {
                Some(own) => own,
                None => (title.to_string(), detail),
            };
            let mut event = json!({ "type": "tool_started", "itemId": id, "kind": kind, "title": title, "detail": detail });
            if own.is_some_and(crate::artifacts::board_tools::writes_board) {
                event["kind"] = json!("board");
                event["input"] = u["rawInput"].clone();
            }
            app.emit(sid, event);
        }
        self.diffs(app, sid, id, &u["content"], &cwd);
        let status = u["status"].as_str().unwrap_or("");
        if matches!(status, "completed" | "failed") && self.streams.lock().unwrap().entry(sid.to_string()).or_default().done.insert(id.to_string()) {
            app.guard.command_done(sid, id);
            app.emit(sid, json!({ "type": "tool_completed", "itemId": id, "ok": status == "completed", "output": output_text(u) }));
        }
    }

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
        if own_tool(call).is_some() && crate::agents::agent_tools::served(app, &sid) {
            self.reply(id, json!({ "outcome": answer(&options, "allow") }));
            return;
        }
        if let Some(question) = question_of(&self.engine, call) {
            self.ask(app, &sid, id, call, question, options);
            return;
        }
        let permission = app.meta(&sid).map(|m| crate::sessions::origins::turn_permission(&m.permission, &m.answering)).unwrap_or_default();
        if let Some(decision) = policy(&permission, approval_kind) {
            self.reply(id, json!({ "outcome": answer(&options, decision) }));
            return;
        }
        let request_id = format!("acp-{}", self.take_id());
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

    pub fn approve(&self, request_id: &str, decision: &str, answers: Option<&Value>, resolved: impl FnOnce(Option<Value>)) -> Result<()> {
        let a = self.approvals.lock().unwrap().remove(request_id).context("approval is no longer pending")?;
        let outcome = match &a.question {
            Some(question) => {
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

    fn save_session(&self, acp_sid: &str) {
        let Some(sid) = self.session_of(acp_sid) else { return };
        if crate::shared::private_ids::internal(&sid) {
            return;
        }
        let options = self.options.lock().unwrap().get(acp_sid).cloned().unwrap_or(Value::Null);
        self.proc.save(&self.app, &format!("acp-sess:{acp_sid}"), Some(json!({ "sid": sid, "options": options })));
    }

    fn attach(&self, app: &Arc<App>, sid: &str, acp_sid: &str, answer: &Value, servers: Value) {
        self.sessions.lock().unwrap().insert(acp_sid.to_string(), sid.to_string());
        self.options.lock().unwrap().insert(acp_sid.to_string(), json!({ "configOptions": answer["configOptions"], "modes": answer["modes"] }));
        self.save_session(acp_sid);
        if matches!(self.engine.as_str(), "gemini" | "antigravity") && self.account == crate::shared::account::DEFAULT {
            crate::engines::application::google::publish_models(app, &self.engine, answer);
        }
        app.set_engine_ref(sid, acp_sid);
        if let Some(s) = app.sessions.lock().unwrap().get_mut(sid) {
            s.backend = Backend::Acp { session_id: acp_sid.to_string(), epoch: self.epoch, turn: None, applied: None, servers };
        }
    }

    async fn set_option(&self, acp_sid: &str, config_id: &str, value: &str) -> Result<()> {
        let first = self.request("session/set_config_option", json!({ "sessionId": acp_sid, "configId": config_id, "value": value })).await;
        let res = match first {
            Ok(v) => v,
            Err(_) => self.request("session/set_config_option", json!({ "sessionId": acp_sid, "configId": config_id, "value": { "value": value } })).await?,
        };
        if res["configOptions"].is_array() {
            self.options.lock().unwrap().entry(acp_sid.to_string()).or_insert_with(|| json!({}))["configOptions"] = res["configOptions"].clone();
            self.save_session(acp_sid);
        }
        Ok(())
    }

    async fn apply(&self, acp_sid: &str, model: &str, effort: &str, permission: &str) -> Result<()> {
        let opts = self.options.lock().unwrap().get(acp_sid).cloned().unwrap_or(Value::Null);
        let config =
            |category: &str| -> Option<Value> { opts["configOptions"].as_array()?.iter().find(|o| o["category"] == category || o["id"] == category).cloned() };
        let values = |o: &Value| -> Vec<String> {
            o["options"].as_array().map(|l| l.iter().filter_map(|x| x["value"].as_str().or(x["id"].as_str()).map(str::to_string)).collect()).unwrap_or_default()
        };
        if !model.is_empty() {
            match config("model") {
                Some(o) if o["currentValue"].as_str() != Some(model) => {
                    self.set_option(acp_sid, o["id"].as_str().unwrap_or("model"), model).await.context("could not switch the model")?
                }
                Some(_) => {}
                None => {
                    self.request("session/set_model", json!({ "sessionId": acp_sid, "modelId": model })).await.context("could not switch the model")?;
                }
            }
        }
        let opts = self.options.lock().unwrap().get(acp_sid).cloned().unwrap_or(Value::Null);
        let effort_option = opts["configOptions"].as_array().and_then(|l| l.iter().find(|o| o["category"] == "thought_level").cloned());
        if let Some(o) = effort_option {
            if !effort.is_empty() && o["currentValue"].as_str() != Some(effort) && values(&o).iter().any(|v| v == effort) {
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
                    self.request("session/set_mode", json!({ "sessionId": acp_sid, "modeId": mode })).await.context("could not set the agent's mode")?;
                    if let Some(o) = self.options.lock().unwrap().get_mut(acp_sid) {
                        o["modes"]["currentModeId"] = json!(mode);
                    }
                    self.save_session(acp_sid);
                }
            }
        }
        Ok(())
    }

    fn flush(&self, app: &Arc<App>, sid: &str) {
        self.close_text(app, sid);
        if let Some(s) = self.streams.lock().unwrap().get_mut(sid) {
            s.started.clear();
            s.done.clear();
            s.diffs.clear();
        }
    }
}

pub async fn client(app: &Arc<App>, engine: &str, account: &str) -> Result<Arc<Client>> {
    let cell = app.acp.lock().unwrap().entry(key(engine, account)).or_default().clone();
    let (app2, engine2, account2) = (app.clone(), engine.to_string(), account.to_string());
    cell.get_or_try_init(|| async move { Client::start(app2, engine2, account2).await }).await.cloned()
}

pub fn running(app: &App, engine: &str, account: &str) -> Option<Arc<Client>> {
    app.acp.lock().unwrap().get(&key(engine, account)).and_then(|c| c.get().cloned())
}

pub fn restart_when_idle(app: &App, engine: &str, account: &str) {
    let busy = app
        .sessions
        .lock()
        .unwrap()
        .values()
        .any(|s| s.meta.engine == engine && s.meta.account == account && matches!(s.meta.status.as_str(), "running" | "needs_approval"));
    if busy {
        return;
    }
    let gone = app.acp.lock().unwrap().remove(&key(engine, account));
    if let Some(c) = gone.and_then(|cell| cell.get().cloned()) {
        c.shutdown();
    }
}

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
        c.sessions.lock().unwrap().insert(acp_sid.clone(), sid.to_string());
        c.streams.lock().unwrap().entry(sid.to_string()).or_default().loading = true;
        let answer = c.request("session/load", params).await;
        if let Some(s) = c.streams.lock().unwrap().get_mut(sid) {
            s.loading = false;
        }
        answer
    } else {
        bail!("{} cannot reopen an earlier session", crate::engines::domain::engines::name(&meta.engine));
    };
    let answer = match answer {
        Ok(answer) => answer,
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

fn mcp_servers(app: &App, sid: &str) -> Value {
    let mut servers: Vec<Value> = crate::agents::agent_tools::launch(app, sid).map(|l| l.acp()).into_iter().collect();
    servers.extend(crate::connectors::held::launches(app, sid));
    json!(servers)
}

fn own_tool(call: &Value) -> Option<&'static str> {
    [&call["title"], &call["_meta"]["toolName"], &call["_meta"]["name"]].into_iter().filter_map(Value::as_str).find_map(crate::agents::agent_tools::own_tool)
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

fn prompt(c: &Client, text: &str, files: &[Value]) -> Vec<Value> {
    let mut blocks = vec![json!({ "type": "text", "text": crate::sessions::attachments::prompt_text(text, files) })];
    let images = c.info.lock().unwrap()["agentCapabilities"]["promptCapabilities"]["image"].as_bool() == Some(true);
    if images {
        for a in files.iter().filter(|a| crate::sessions::attachments::is_inline_image(a)) {
            if let Ok(bytes) = std::fs::read(a["path"].as_str().unwrap_or("")) {
                blocks.push(json!({ "type": "image", "mimeType": a["mime"], "data": base64::engine::general_purpose::STANDARD.encode(bytes) }));
            }
        }
    }
    blocks
}

pub async fn send(app: &Arc<App>, sid: &str, text: &str, files: &[Value]) -> Result<()> {
    let (c, acp_sid) = attached(app, sid).await?;
    let meta = app.meta(sid).context("no such session")?;
    let permission = crate::sessions::origins::turn_permission(&meta.permission, &meta.answering);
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
    let id = c.take_id();
    c.prompts.lock().unwrap().insert(id, (sid.to_string(), token));
    if !crate::shared::private_ids::internal(sid) {
        c.proc.save(app, &format!("acp-prompt:{id}"), Some(json!({ "sid": sid })));
    }
    c.send(json!({ "jsonrpc": "2.0", "id": id, "method": "session/prompt", "params": { "sessionId": acp_sid, "prompt": blocks } }));
    Ok(())
}

fn supports_acp_steering(info: &Value) -> bool {
    info["_meta"]["steering"]["supported"].as_bool() == Some(true) || info["agentCapabilities"]["_meta"]["steering"]["supported"].as_bool() == Some(true)
}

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
        if !crate::shared::private_ids::internal(sid) {
            c.proc.save(app, &format!("acp-prompt:{id}"), Some(json!({ "sid": sid })));
        }
        c.send(json!({ "jsonrpc": "2.0", "id": id, "method": "session/prompt", "params": { "sessionId": acp_sid, "prompt": blocks } }));
        return match tokio::time::timeout(STEER_ACK_WAIT, &mut rx).await {
            Ok(Ok(Ok(deferred))) => Ok(SteerOutcome::Steered(deferred)),
            Ok(Ok(Err(e))) => Err(anyhow!("Antigravity session/prompt: {e}")),
            Ok(Err(_)) => Err(anyhow!("Antigravity stopped before answering session/prompt")),
            Err(_) => {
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
        let content = crate::sessions::attachments::prompt_text(text, files);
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
        let ours = match app.sessions.lock().unwrap().get_mut(sid).map(|s| &mut s.backend) {
            Some(Backend::Acp { turn, .. }) if *turn == Some(token) => {
                *turn = None;
                true
            }
            _ => false,
        };
        self.flush(app, sid);
        if self.engine == "grok" {
            if let Some(c) = running(app, &self.engine, &self.account) {
                let app = app.clone();
                tokio::spawn(async move {
                    if let Ok(answer) = c.request(crate::engines::application::grok::BILLING, json!({})).await {
                        let _ = crate::engines::application::grok::store_usage(&app, &c.account, &answer);
                    }
                });
            }
        }
        if self.engine == "antigravity" && self.account == crate::shared::account::DEFAULT {
            crate::engines::application::google::refresh_usage_soon(app);
        }
        if !ours {
            return;
        }
        app.guard.turn_done(sid);
        let label = crate::engines::domain::engines::name(&self.engine);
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

pub fn adopt(app: &Arc<App>, engine: &str, account: &str, proc: Proc, out: mpsc::UnboundedReceiver<Out>, live: &HashMap<String, Value>) {
    let mut next = 1;
    let mut info = Value::Null;
    let mut sessions = Vec::new();
    let mut prompts = Vec::new();
    let mut approvals = Vec::new();
    for (key, value) in crate::engines::domain::kept::saved(live, &proc.id) {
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

fn current(app: &App, sid: &str) -> Result<(Arc<Client>, String)> {
    let meta = app.meta(sid).context("no such session")?;
    let c = running(app, &meta.engine, &meta.account).context("the agent is not running")?;
    let map = app.sessions.lock().unwrap();
    match map.get(sid).map(|s| &s.backend) {
        Some(Backend::Acp { session_id, epoch, .. }) if *epoch == c.epoch => Ok((c.clone(), session_id.clone())),
        _ => bail!("the session is not attached to the agent"),
    }
}

pub fn interrupt(app: &Arc<App>, sid: &str) -> Result<()> {
    let (c, acp_sid) = current(app, sid)?;
    c.cancel_approvals(sid);
    c.send(json!({ "jsonrpc": "2.0", "method": "session/cancel", "params": { "sessionId": acp_sid } }));
    Ok(())
}

fn in_turn(app: &App, sid: &str) -> bool {
    matches!(app.sessions.lock().unwrap().get(sid).map(|s| &s.backend), Some(Backend::Acp { turn: Some(_), .. }))
}

pub fn end_turn_here(app: &Arc<App>, sid: &str) {
    if let Ok((c, _)) = current(app, sid) {
        c.flush(app, sid);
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
