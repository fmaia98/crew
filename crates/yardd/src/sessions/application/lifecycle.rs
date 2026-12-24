use std::path::Path;
use std::sync::Arc;

use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use tokio::sync::mpsc;

use crate::app::App;
use crate::sessions::domain::lifecycle::title_from;
use crate::sessions::domain::meta::{Worktree, PERMISSIONS};
use crate::shared::fields::{account_field, str_field};

pub fn check_service_tier(app: &App, engine: &str, model: &str, tier: &str) -> Result<()> {
    if engine != "codex" || !crate::engines::codex::supports_service_tier(app, model, tier) {
        bail!("This model does not offer that speed.");
    }
    Ok(())
}

pub async fn create_session(
    app: &Arc<App>,
    direct: Option<&mpsc::UnboundedSender<String>>,
    msg: &Value,
    title: Option<&str>,
    automation: Option<&str>,
    agent: Option<&str>,
    origin: Option<&Value>,
    handoff: Option<&crate::sessions::application::handoff::BetweenHosts>,
) -> Result<String> {
    let engine = str_field(msg, "engine")?;
    let model = str_field(msg, "model")?;
    let effort = str_field(msg, "effort")?;
    let cwd = str_field(msg, "cwd")?;
    let parent = match &msg["parent"] {
        Value::Null => None,
        Value::String(id) if !crate::shared::private_ids::internal(id) => Some(app.meta(id).context("no such parent session on this host")?),
        Value::String(_) => bail!("no such parent session on this host"),
        _ => bail!("parent must be a session id"),
    };
    let service_tier = msg["serviceTier"].as_str();
    if let Some(tier) = service_tier {
        check_service_tier(app, engine, model, tier)?;
    }
    let text = msg["text"].as_str().unwrap_or("").trim();
    let files = crate::sessions::infra::attachments::resolve(&msg["attachments"])?;
    if text.is_empty() && files.is_empty() {
        bail!("the task is empty");
    }
    if !Path::new(cwd).is_dir() {
        bail!("{cwd} is not a folder");
    }
    if !crate::engines::is_engine(engine) {
        bail!("unknown engine {engine}");
    }
    let permission = msg["permission"].as_str().unwrap_or("ask");
    if !PERMISSIONS.contains(&permission) {
        bail!("unknown permission mode {permission}");
    }
    let account = account_field(msg);
    app.accounts.check(engine, account)?;
    let first = text.lines().next().filter(|l| !l.trim().is_empty());
    let first = first.or_else(|| files.first().and_then(|a| a["name"].as_str())).unwrap_or("");
    let title: String = match title {
        Some(t) => t.to_string(),
        None => title_from(first),
    };

    let asked = msg["worktree"].as_bool().unwrap_or(false);
    let in_place = asked && !crate::workspace::git::can_branch(cwd).await?;
    let (sid, setup) = if asked && !in_place {
        let unique = app.id("");
        let suffix = &unique[unique.len().saturating_sub(4)..];
        let wt = crate::workspace::git::add_worktree(cwd, msg["branch"].as_str(), msg["base"].as_str(), &title, suffix).await?;
        let worktree = Worktree { branch: wt.branch, repo: wt.repo };
        (app.insert_session(engine, model, effort, &wt.cwd, &title, Some(worktree), false, account, automation, agent)?, wt.setup)
    } else {
        let exclusive = !agent.is_some_and(|a| Path::new(cwd).starts_with(crate::agents::home(a)));
        (app.insert_session(engine, model, effort, cwd, &title, None, exclusive, account, automation, agent)?, None)
    };
    let place = origin.and_then(crate::sessions::domain::origins::slack_place);
    if let Some(agent) = agent.filter(|_| place.is_none()) {
        crate::agents::set_chat(app, agent, &sid);
    }
    if let Some(script) = setup {
        app.emit(&sid, json!({ "type": "note", "text": format!("Worktree setup ran: {script}") }));
    }
    if in_place {
        let text = "Not a git repository with commits, so this session works in the folder itself.";
        app.emit(&sid, json!({ "type": "note", "text": text }));
    }
    app.update_meta(&sid, |m| {
        m.permission = permission.to_string();
        if let Some(parent) = &parent {
            m.parent = Some(parent.id.clone());
            m.kind = Some("linked".into());
            m.group = parent.group.clone();
        }
        m.slack_place = place.map(str::to_string);
        if place.is_some() {
            m.title_source = Some("user".into());
        }
        m.service_tier = service_tier.map(str::to_string);
        if let Some(source) = handoff {
            m.handoff_from = Some(source.key.clone());
            m.group = source.group.clone();
        }
    });
    if let Some(direct) = direct {
        let mut created = json!({ "op": "created", "sessionId": sid });
        if !msg["ref"].is_null() {
            created["ref"] = msg["ref"].clone();
        }
        let _ = direct.send(created.to_string());
    }
    crate::sessions::application::sessions::begin(app, &sid, text, &files, origin).await;
    if app.meta(&sid).is_some_and(|m| crate::sessions::domain::naming::due_at_start(&m)) {
        app.name_later(&sid);
    }
    Ok(sid)
}

pub async fn delete_session(app: &Arc<App>, sid: &str, meta: &crate::sessions::domain::meta::Meta) {
    app.guard.forget(sid);
    match meta.engine.as_str() {
        "codex" => crate::engines::codex::forget(app, sid).await,
        "opencode" | "grok" | "gemini" | "antigravity" => crate::engines::acp::forget(app, sid),
        _ => {}
    }
    crate::workspace::pty::close_session(app, sid);
    for key in app.tools.forget(sid) {
        app.store.live(&format!("toolkey:{key}"), None);
    }
    app.held.forget(sid);
    crate::workspace::review::forget(sid);
    app.remove_session(sid);
}
