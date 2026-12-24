use std::sync::Arc;
use std::time::Duration;

use anyhow::{bail, Context, Result};
use chrono::Local;
use serde_json::{json, Value};
use tokio::sync::mpsc;

use crate::app::App;
use crate::automations::domain::automations::{next_after, usage_reason, RunOverride};
use crate::automations::infra::automations::{Automation, LastRun};
use crate::platform::clock::now_ms;
use crate::sessions::PERMISSIONS;

const DEFAULT_TICK_MS: u64 = 15_000;

fn broadcast(app: &App) {
    app.broadcast(json!({ "op": "automations", "automations": app.automations.list() }));
}

fn save(app: &App, input: &Value) -> Result<Automation> {
    let obj = input.as_object().context("missing `automation`")?;
    let existing = match input["id"].as_str() {
        Some(id) => Some(app.automations.get(id).context("no such automation")?),
        None => None,
    };
    let mut merged = match &existing {
        Some(a) => json!(a),
        None => {
            for key in ["name", "prompt", "cwd", "engine", "model", "effort", "schedule"] {
                if obj.get(key).is_none_or(Value::is_null) {
                    bail!("missing `{key}`");
                }
            }
            json!({ "id": app.id("a"), "createdAt": now_ms(), "mcp": [] })
        }
    };
    for (k, v) in obj {
        if !["id", "createdAt", "nextRun", "lastRun"].contains(&k.as_str()) {
            merged[k] = v.clone();
        }
    }
    let mut a: Automation = serde_json::from_value(merged).map_err(|e| anyhow::anyhow!("invalid automation: {e}"))?;
    a.name = a.name.trim().to_string();
    a.prompt = a.prompt.trim().to_string();
    if a.name.is_empty() {
        bail!("the name is empty");
    }
    if a.prompt.is_empty() {
        bail!("the prompt is empty");
    }
    if !std::path::Path::new(&a.cwd).is_dir() {
        bail!("{} is not a folder", a.cwd);
    }
    if !crate::engines::is_engine(&a.engine) {
        bail!("unknown engine {}", a.engine);
    }
    if !PERMISSIONS.contains(&a.permission.as_str()) {
        bail!("unknown permission mode {}", a.permission);
    }
    for limit in [a.max_five_hour, a.max_week].into_iter().flatten() {
        if !(0.0..=100.0).contains(&limit) {
            bail!("a usage limit is a percentage from 0 to 100");
        }
    }
    if let Some(list) = &mut a.mcp {
        crate::connectors::scope::clean(list)?;
    }
    a.schedule.validate()?;
    if let Some(window) = &a.window {
        window.validate(&a.schedule)?;
    }
    a.next_run = match (&existing, a.enabled) {
        (_, false) => None,
        (Some(old), true) if old.enabled && old.schedule == a.schedule && old.window == a.window && old.next_run.is_some() => old.next_run,
        _ => next_after(&a.schedule, a.window.as_ref(), now_ms(), &Local),
    };
    a.last_run = existing.and_then(|e| e.last_run);

    let mut list = app.automations.list.lock().unwrap();
    match list.iter_mut().find(|x| x.id == a.id) {
        Some(slot) => *slot = a.clone(),
        None => list.push(a.clone()),
    }
    app.automations.persist(&list);
    Ok(a)
}

pub async fn handle(app: &Arc<App>, direct: &mpsc::UnboundedSender<String>, msg: &Value) -> Result<()> {
    let reply = |mut v: Value| {
        if !msg["ref"].is_null() {
            v["ref"] = msg["ref"].clone();
        }
        let _ = direct.send(v.to_string());
    };
    match msg["op"].as_str().unwrap_or("") {
        "automation.list" => reply(json!({ "op": "automations", "automations": app.automations.list() })),
        "automation.save" => {
            let a = save(app, &msg["automation"])?;
            broadcast(app);
            reply(json!({ "op": "automation.saved", "automation": a }));
        }
        "automation.delete" => {
            let id = msg["id"].as_str().context("missing `id`")?;
            let removed = {
                let mut list = app.automations.list.lock().unwrap();
                let before = list.len();
                list.retain(|a| a.id != id);
                app.automations.persist(&list);
                list.len() != before
            };
            if !removed {
                bail!("no such automation");
            }
            let runs: Vec<String> =
                app.sessions.lock().unwrap().values().filter(|s| s.meta.automation.as_deref() == Some(id)).map(|s| s.meta.id.clone()).collect();
            for sid in runs {
                app.update_meta(&sid, |m| m.automation = None);
            }
            broadcast(app);
        }
        "automation.run" => {
            let id = msg["id"].as_str().context("missing `id`")?;
            let force = msg["force"].as_bool().unwrap_or(false);
            let over = RunOverride::from_msg(msg)?;
            let last = fire(app, id, force, &over).await?;
            reply(json!({
                "op": "automation.ran",
                "id": id,
                "outcome": last.outcome,
                "sessionId": last.session_id,
                "reason": last.reason,
            }));
        }
        other => bail!("unknown op `{other}`"),
    }
    Ok(())
}

async fn fire(app: &Arc<App>, id: &str, force: bool, over: &RunOverride) -> Result<LastRun> {
    let a = app.automations.get(id).context("no such automation")?;
    let last = match run(app, &a, force, over).await {
        Ok(Err(reason)) => LastRun { at: now_ms(), outcome: "skipped".into(), session_id: None, reason: Some(reason) },
        Ok(Ok(sid)) => LastRun { at: now_ms(), outcome: "started".into(), session_id: Some(sid), reason: None },
        Err(e) => LastRun { at: now_ms(), outcome: "failed".into(), session_id: None, reason: Some(format!("{e:#}")) },
    };
    app.automations.update(id, |a| a.last_run = Some(last.clone()));
    broadcast(app);
    Ok(last)
}

async fn run(app: &Arc<App>, a: &Automation, force: bool, over: &RunOverride) -> Result<std::result::Result<String, String>> {
    if !force {
        if a.skip_while_running {
            let going = app.sessions.lock().unwrap().values().find_map(|s| {
                let m = &s.meta;
                (m.automation.as_deref() == Some(&a.id) && matches!(m.status.as_str(), "running" | "needs_approval" | "queued")).then(|| m.title.clone())
            });
            if let Some(title) = going {
                return Ok(Err(format!("the previous run is still going: {title}")));
            }
        }
        let usage = app.usage.lock().unwrap().clone();
        let now_secs = now_ms() / 1000;
        if let Some(why) = usage_reason(&usage, &a.engine, a.max_five_hour, a.max_week, now_secs) {
            return Ok(Err(why));
        }
    }
    let base = crate::workspace::git::fresh_base(&a.cwd, &a.base).await?;
    let name = match &over.title {
        Some(t) => format!("{} {t}", a.name),
        None => a.name.clone(),
    };
    let title = format!("{name} · {}", Local::now().format("%Y-%m-%d %H:%M"));
    let mut create = json!({
        "engine": a.engine,
        "model": a.model,
        "effort": a.effort,
        "cwd": a.cwd,
        "text": over.prompt.as_deref().unwrap_or(&a.prompt),
        "permission": a.permission,
        "worktree": true,
    });
    if let Some(base) = base {
        create["base"] = json!(base);
    }
    let sid = crate::sessions::create_session(app, None, &create, Some(&title), Some(&a.id), None, None, None).await?;
    Ok(Ok(sid))
}

pub async fn run_scheduler(app: Arc<App>) {
    let tick = std::env::var("YARD_AUTOMATION_TICK_MS").ok().and_then(|t| t.parse().ok()).unwrap_or(DEFAULT_TICK_MS);
    loop {
        tokio::time::sleep(Duration::from_millis(tick)).await;
        let (due, changed) = app.automations.take_due(now_ms(), &Local);
        if changed {
            broadcast(&app);
        }
        for id in due {
            let app = app.clone();
            tokio::spawn(async move {
                if let Err(e) = fire(&app, &id, false, &RunOverride::default()).await {
                    eprintln!("yardd: automation {id}: {e:#}");
                }
            });
        }
    }
}
