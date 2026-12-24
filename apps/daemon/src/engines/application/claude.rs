use std::process::Stdio;
use std::sync::Arc;

use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use tokio::process::Command;
use tokio::sync::{mpsc, oneshot};

use crate::app::{App, Backend};
use crate::engines::domain::claude::merged_models;
use crate::engines::infra::claude::{claude_accounts, models_every, save_model_lists, usage_every};

pub fn sidecar_command(app: &App) -> Result<Command> {
    let mut cmd = match std::env::var_os("YARD_SIDECAR").filter(|s| !s.is_empty()) {
        Some(binary) => Command::new(binary),
        None => {
            let script = app.root.join("packages/claude-sidecar/src/main.ts");
            if !script.exists() {
                bail!("sidecar not found at {}", script.display());
            }
            let mut cmd = Command::new("bun");
            cmd.arg("run").arg(&script);
            cmd
        }
    };
    for (key, _) in std::env::vars() {
        if key == "CLAUDECODE" || key.starts_with("CLAUDE_CODE_") || key.starts_with("CLAUDE_AGENT_SDK") {
            cmd.env_remove(key);
        }
    }
    Ok(cmd)
}

pub async fn run_usage_refresh(app: Arc<App>) {
    let Some(every) = usage_every() else { return };
    loop {
        let mut accounts = vec![crate::shared::account::DEFAULT.to_string()];
        accounts.extend(app.accounts.all().into_iter().filter(|a| a.engine == "claude").map(|a| a.id));
        for account in accounts {
            if let Err(e) = refresh_usage(&app, &account, false).await {
                eprintln!("yardd: claude usage for {account}: {e:#}");
            }
        }
        tokio::time::sleep(every).await;
    }
}

pub fn refresh_usage_soon(app: &Arc<App>, account: &str) {
    if usage_every().is_none() {
        return;
    }
    let (app, account) = (app.clone(), account.to_string());
    tokio::spawn(async move {
        if let Err(e) = refresh_usage(&app, &account, true).await {
            eprintln!("yardd: claude usage for {account}: {e:#}");
        }
    });
}

async fn one_shot(app: &Arc<App>, account: &str, args: &[&str], envs: &[(&str, &str)], within: u64) -> Result<Value> {
    let mode = args.first().copied().unwrap_or("");
    let mut cmd = sidecar_command(app)?;
    cmd.args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    if let Some(dir) = app.accounts.config_dir("claude", account)? {
        cmd.env(crate::engines::domain::accounts::env_var("claude"), dir);
    }
    for (k, v) in envs {
        cmd.env(k, v);
    }
    let out = tokio::time::timeout(std::time::Duration::from_secs(within), cmd.output())
        .await
        .map_err(|_| anyhow::anyhow!("no answer within {within} s"))?
        .context("could not start the Claude sidecar")?;
    let text = String::from_utf8_lossy(&out.stdout);
    let line = text.lines().rev().find(|l| l.trim_start().starts_with('{')).unwrap_or("");
    let v: Value = serde_json::from_str(line).with_context(|| format!("no {mode} line"))?;
    if let Some(e) = v["error"].as_str() {
        bail!("{e}");
    }
    Ok(v)
}

fn epoch_seconds() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0)
}

pub async fn refresh_usage(app: &Arc<App>, account: &str, force: bool) -> Result<()> {
    let kept = {
        let usage = app.usage.lock().unwrap();
        if account == crate::shared::account::DEFAULT {
            usage["claude"].clone()
        } else {
            usage["accounts"][account].clone()
        }
    };
    let now = epoch_seconds();
    let skip = !force && crate::engines::application::usage::claude_resets_fresh(&kept, now);
    let v = one_shot(app, account, &["usage"], if skip { &[("YARD_CLAUDE_SKIP_RESETS", "1")] } else { &[] }, 60).await?;
    if v["usage"]["windows"].is_object() {
        let mut fresh = v["usage"].clone();
        if fresh.get("resets").is_some() {
            fresh["resetsReadAt"] = json!(now);
        }
        app.update_usage("claude", account, |kept| crate::engines::domain::usage::keep_claude_resets(kept, fresh));
    }
    Ok(())
}

pub async fn reset(app: &Arc<App>, account: &str, id: &str) -> Result<Value> {
    let v = one_shot(app, account, &["reset", id], &[], 90).await?;
    if let Err(e) = refresh_usage(app, account, true).await {
        eprintln!("yardd: claude usage for {account} after a reset: {e:#}");
    }
    Ok(json!({ "outcome": v["result"], "reason": v["reason"] }))
}

pub fn publish_models(app: &App) {
    let list = merged_models(&app.claude_models.lock().unwrap(), &claude_accounts(&app.accounts));
    let all = {
        let mut current = app.models.lock().unwrap();
        if current["claude"] == list {
            return;
        }
        current["claude"] = list;
        current.clone()
    };
    app.broadcast(json!({ "op": "models", "models": all }));
}

pub async fn refresh_models(app: &Arc<App>, account: &str) -> Result<()> {
    let v = one_shot(app, account, &["models"], &[], 60).await?;
    let models: Vec<Value> = v["models"]
        .as_array()
        .map(|l| l.iter().filter(|m| m["id"].as_str().is_some_and(|id| !id.is_empty()) && m["name"].is_string()).cloned().collect())
        .unwrap_or_default();
    if models.is_empty() {
        bail!("Claude Code reported no models");
    }
    let lists = {
        let known = claude_accounts(&app.accounts);
        let mut lists = app.claude_models.lock().unwrap();
        lists[account] = json!({ "at": crate::platform::clock::now_ms(), "models": models, "design": v["design"].as_bool() });
        if let Some(map) = lists.as_object_mut() {
            map.retain(|a, _| known.contains(a));
        }
        lists.clone()
    };
    save_model_lists(&lists);
    publish_models(app);
    Ok(())
}

pub async fn run_models_refresh(app: Arc<App>) {
    let Some(every) = models_every() else { return };
    loop {
        for account in claude_accounts(&app.accounts) {
            if let Err(e) = refresh_models(&app, &account).await {
                eprintln!("yardd: claude models for {account}: {e:#}");
            }
        }
        tokio::time::sleep(every).await;
    }
}

pub fn refresh_models_soon(app: &Arc<App>, account: &str) {
    if models_every().is_none() {
        return;
    }
    let (app, account) = (app.clone(), account.to_string());
    tokio::spawn(async move {
        if let Err(e) = refresh_models(&app, &account).await {
            eprintln!("yardd: claude models for {account}: {e:#}");
        }
    });
}

pub async fn create(app: &Arc<App>, sid: &str) -> Result<()> {
    spawn(app, sid, None).await
}

pub async fn ensure(app: &Arc<App>, sid: &str) -> Result<()> {
    let pending = {
        let map = app.sessions.lock().unwrap();
        map.get(sid).filter(|s| matches!(s.backend, Backend::Pending)).map(|s| s.engine_ref.clone())
    };
    match pending {
        Some(resume) => spawn(app, sid, resume).await,
        None => Ok(()),
    }
}

async fn spawn(app: &Arc<App>, sid: &str, resume: Option<String>) -> Result<()> {
    let meta = app.meta(sid).context("no such session")?;
    let mut cmd = sidecar_command(app)?;
    if let Some(dir) = app.accounts.config_dir("claude", &meta.account)? {
        cmd.env(crate::engines::domain::accounts::env_var("claude"), dir);
    }
    let (tx, rx) = mpsc::unbounded_channel::<String>();
    let (stop, stopped) = oneshot::channel::<()>();
    let own = tx.clone();
    if let Some(s) = app.sessions.lock().unwrap().get_mut(sid) {
        s.backend = Backend::Claude { tx: tx.clone(), _stop: stop };
        s.active_at = crate::platform::clock::now_ms();
    }
    let restricted = crate::engines::application::private::restricted(app, sid);
    let tools = crate::agents::agent_tools::launch(app, sid).filter(|_| !restricted).map(|l| l.claude());
    let mcp = if restricted { None } else { crate::connectors::scope::claude_start(app, sid, &meta.account).await };
    let _ = tx.send(
        json!({
            "type": "start",
            "restricted": restricted,
            "slackGuest": sid.starts_with("private-slack-"),
            "switchy": restricted,
            "cwd": meta.cwd,
            "model": meta.model,
            "effort": meta.effort,
            "permission": crate::sessions::origins::turn_permission(&meta.permission, &meta.answering),
            "resume": resume,
            "tools": tools,
            "mcp": mcp,
            "design": crate::design::start_option(&meta),
        })
        .to_string(),
    );
    let mut spec = crate::engines::infra::kept::Spec::from_command(&cmd, json!({ "kind": "claude", "sid": sid }));
    spec.stderr = true;
    match crate::engines::application::kept::spawn(app, spec).await {
        Ok((proc, out)) => {
            app.guard.set_sidecar(sid, proc.pid);
            run(app, sid, proc, out, rx, stopped, own);
            Ok(())
        }
        Err(e) => {
            if let Some(s) = app.sessions.lock().unwrap().get_mut(sid) {
                if matches!(&s.backend, Backend::Claude { tx, .. } if tx.same_channel(&own)) {
                    s.backend = Backend::Pending;
                }
            }
            Err(e.context("could not start the Claude sidecar (YARD_SIDECAR unset: is `bun` on PATH?)"))
        }
    }
}

pub fn adopt(app: &Arc<App>, sid: &str, proc: crate::engines::application::kept::Proc, out: mpsc::UnboundedReceiver<crate::engines::domain::kept::Out>) {
    let (tx, rx) = mpsc::unbounded_channel::<String>();
    let (stop, stopped) = oneshot::channel::<()>();
    let own = tx.clone();
    if let Some(s) = app.sessions.lock().unwrap().get_mut(sid) {
        s.backend = Backend::Claude { tx, _stop: stop };
    }
    app.guard.set_sidecar(sid, proc.pid);
    run(app, sid, proc, out, rx, stopped, own);
}

fn run(
    app: &Arc<App>,
    sid: &str,
    proc: crate::engines::application::kept::Proc,
    mut out: mpsc::UnboundedReceiver<crate::engines::domain::kept::Out>,
    mut rx: mpsc::UnboundedReceiver<String>,
    mut stopped: oneshot::Receiver<()>,
    own: mpsc::UnboundedSender<String>,
) {
    let writer = proc.clone();
    tokio::spawn(async move {
        while let Some(line) = rx.recv().await {
            writer.write_line(&line);
        }
    });
    let pid = Some(proc.pid);
    let reader_app = app.clone();
    let reader_sid = sid.to_string();
    tokio::spawn(async move {
        loop {
            let next = tokio::select! {
                next = out.recv() => next,
                _ = &mut stopped => {
                    proc.kill();
                    break;
                }
            };
            let (line, end) = match next {
                Some(crate::engines::domain::kept::Out::Line(line, end)) => (line, end),
                Some(crate::engines::domain::kept::Out::Data(..)) => continue,
                Some(crate::engines::domain::kept::Out::Exit) | None => break,
            };
            let _handled = proc.processed(&reader_app, end);
            let Ok(msg) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            match msg["type"].as_str() {
                Some("event") => {
                    reader_app.emit(&reader_sid, msg["event"].clone());
                    match msg["event"]["type"].as_str() {
                        Some("turn_completed") => crate::design::turn_ended(&reader_app, &reader_sid),
                        Some("tool_completed") => crate::design::tool_done(&reader_app, &reader_sid),
                        _ => {}
                    }
                }
                Some("design") => crate::design::line(&reader_app, &reader_sid, &msg),
                Some("todo_plan") if !crate::shared::private_ids::internal(&reader_sid) => {
                    crate::artifacts::todo::publish(&reader_app, &reader_sid, "Claude TodoWrite", &msg["todos"]);
                }
                Some("usage") => {
                    if let Some(account) = reader_app.meta(&reader_sid).map(|m| m.account) {
                        reader_app.update_usage("claude", &account, |kept| crate::engines::domain::usage::merge_claude_turn(kept, &msg["usage"]));
                    }
                    crate::design::usage_line(&reader_app, &reader_sid, &msg["usage"]);
                }
                Some("reply") => reader_app.mcp.reply(&msg),
                Some("session") => {
                    if let Some(id) = msg["claudeSessionId"].as_str() {
                        reader_app.set_engine_ref(&reader_sid, id);
                    }
                }
                _ => {}
            }
        }
        proc.forget(&reader_app);
        if let Some(pid) = pid {
            reader_app.guard.clear_sidecar(&reader_sid, pid);
        }
        let mut current = false;
        if let Some(s) = reader_app.sessions.lock().unwrap().get_mut(&reader_sid) {
            if matches!(&s.backend, Backend::Claude { tx, .. } if tx.same_channel(&own)) {
                s.backend = Backend::Pending;
                current = true;
            }
        }
        drop(own);
        if current {
            reader_app.fail_open_turn(&reader_sid, "The Claude sidecar exited. The next message starts it again.");
        }
    });
}

fn line(app: &Arc<App>, sid: &str, msg: Value) -> Result<()> {
    let map = app.sessions.lock().unwrap();
    match map.get(sid).map(|s| &s.backend) {
        Some(Backend::Claude { tx, .. }) => tx.send(msg.to_string()).map_err(|_| anyhow::anyhow!("the Claude sidecar is not running")),
        _ => bail!("session has no Claude sidecar"),
    }
}

pub async fn send(app: &Arc<App>, sid: &str, text: &str, attachments: &[Value]) -> Result<()> {
    let pending = {
        let map = app.sessions.lock().unwrap();
        map.get(sid).filter(|s| matches!(s.backend, Backend::Pending)).map(|s| s.engine_ref.clone())
    };
    if let Some(resume) = pending {
        spawn(app, sid, resume).await?;
    }
    let permission = app.meta(sid).map(|m| crate::sessions::origins::turn_permission(&m.permission, &m.answering)).unwrap_or_default();
    line(app, sid, json!({ "type": "user", "text": text, "attachments": attachments, "permission": permission }))
}

pub fn push(app: &Arc<App>, sid: &str, text: &str, attachments: &[Value]) -> Result<()> {
    if !app.meta(sid).is_some_and(|m| m.status == "running") {
        anyhow::bail!("the turn already ended");
    }
    line(app, sid, json!({ "type": "user", "text": text, "attachments": attachments }))
}

pub fn set_model(app: &Arc<App>, sid: &str, model: &str) -> Result<()> {
    let pending = matches!(app.sessions.lock().unwrap().get(sid).map(|s| &s.backend), Some(Backend::Pending));
    if pending {
        return Ok(());
    }
    line(app, sid, json!({ "type": "set_model", "model": model }))
}

pub fn set_permission(app: &Arc<App>, sid: &str, permission: &str) -> Result<()> {
    line(app, sid, json!({ "type": "set_permission", "permission": permission }))
}

pub fn interrupt(app: &Arc<App>, sid: &str) -> Result<()> {
    line(app, sid, json!({ "type": "interrupt" }))
}

pub fn kill(app: &Arc<App>, sid: &str) {
    let old = {
        let mut map = app.sessions.lock().unwrap();
        match map.get_mut(sid) {
            Some(s) if matches!(s.backend, Backend::Claude { .. }) => Some(std::mem::replace(&mut s.backend, Backend::Pending)),
            _ => None,
        }
    };
    drop(old);
}

pub fn release(app: &Arc<App>, sid: &str) -> bool {
    let old = {
        let mut map = app.sessions.lock().unwrap();
        match map.get_mut(sid) {
            Some(s) if matches!(s.backend, Backend::Claude { .. }) && crate::engines::application::release::quiet(&s.meta) => {
                Some(std::mem::replace(&mut s.backend, Backend::Pending))
            }
            _ => None,
        }
    };
    let released = old.is_some();
    drop(old);
    released
}

pub fn approve(app: &Arc<App>, sid: &str, request_id: &str, decision: &str, answers: Option<&Value>) -> Result<()> {
    let tx = {
        let map = app.sessions.lock().unwrap();
        match map.get(sid).map(|s| &s.backend) {
            Some(Backend::Claude { tx, .. }) if !tx.is_closed() => tx.clone(),
            Some(Backend::Claude { .. }) => bail!("the Claude sidecar is not running"),
            _ => bail!("session has no Claude sidecar"),
        }
    };
    let mut resolved = json!({ "type": "approval_resolved", "requestId": request_id, "decision": decision });
    let mut line = json!({ "type": "permission", "requestId": request_id, "decision": decision });
    if let Some(answers) = answers {
        resolved["answers"] = answers.clone();
        line["answers"] = answers.clone();
    }
    app.emit(sid, resolved);
    tx.send(line.to_string()).map_err(|_| anyhow::anyhow!("the Claude sidecar is not running"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_answer_is_logged_before_the_sidecar_reads_it() {
        let dir = std::env::temp_dir().join(format!("yardd-unit-{}-approve", std::process::id()));
        let (store, _) = crate::sessions::store::open(&dir).unwrap();
        let app = Arc::new(App::new(dir.clone(), 0, store, &dir));
        assert!(app.mobile.push.is_none());
        let sid = app.new_session("claude", "claude-opus-5-5", "high", "/tmp", "t", None, crate::shared::account::DEFAULT);
        let (tx, mut rx) = mpsc::unbounded_channel();
        let (stop, _keep) = oneshot::channel();
        app.sessions.lock().unwrap().get_mut(&sid).unwrap().backend = Backend::Claude { tx, _stop: stop };
        app.emit(&sid, json!({ "type": "approval_request", "requestId": "r1" }));

        approve(&app, &sid, "r1", "allow", None).unwrap();
        let line: Value = serde_json::from_str(&rx.try_recv().unwrap()).unwrap();
        assert_eq!(line["type"], "permission");
        let logged: Vec<Value> = app.sessions.lock().unwrap()[&sid].events.iter().map(|e| e["type"].clone()).collect();
        assert_eq!(logged, [json!("approval_request"), json!("approval_resolved")]);
        assert_eq!(app.meta(&sid).unwrap().status, "running");
        let _ = std::fs::remove_dir_all(dir);
    }
}
