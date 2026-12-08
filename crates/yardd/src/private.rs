//! Private engine threads: engine sessions yardd runs for itself (a one-off
//! question such as naming a session). Their ids start with `private-` (or the
//! older `switchy-`); they stay in memory only, never reach a snapshot, the
//! session store or a client op, and their events go to `Private::events`
//! instead of a session log.

use std::{sync::Arc, time::Duration};

use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use tokio::sync::broadcast;

use crate::state::{now_ms, App, Backend, Meta, Session};

pub const PREFIX: &str = "private-";

pub struct Private {
    /// Every event of every private thread, as `(session id, event)`.
    pub events: broadcast::Sender<(String, Value)>,
}

impl Default for Private {
    fn default() -> Self {
        Private { events: broadcast::channel(512).0 }
    }
}

/// A private engine thread: never saved, listed or reachable by a client.
pub fn internal(sid: &str) -> bool {
    sid.starts_with(PREFIX) || sid.starts_with("switchy-")
}

/// Runs with the tool-restricted profile: no tools, no MCP, read-only
/// sandbox, every approval declined, a fresh ephemeral engine thread. Private
/// threads in Plan.
pub fn restricted(app: &App, sid: &str) -> bool {
    internal(sid) && app.meta(sid).is_some_and(|m| m.permission == "plan")
}

/// One answer from a private, tool-less engine thread: the last assistant
/// message of a single turn. `purpose` names the thread's id and work folder.
pub async fn ask(app: &Arc<App>, purpose: &str, engine: &str, model: &str, effort: &str, input: &str, limit: Duration) -> Result<String> {
    let id = app.id(&format!("{PREFIX}{purpose}-"));
    let cwd = crate::store::data_dir().join(purpose).join("work");
    std::fs::create_dir_all(&cwd)?;
    let meta: Meta = serde_json::from_value(json!({
        "id": id, "title": purpose, "engine": engine, "model": model, "effort": effort,
        "cwd": cwd, "status": "running", "host": "local", "branch": null, "repo": null,
        "permission": "plan", "createdAt": now_ms(), "updatedAt": now_ms(),
    }))?;
    app.sessions.lock().unwrap().insert(id.clone(), Session { stop_requested: false, meta, events: vec![], backend: Backend::Pending, engine_ref: None, active_at: now_ms(), event_at: now_ms() });
    let mut events = app.private.events.subscribe();
    let answer = async {
        if engine == "codex" {
            crate::codex::create(app, &id).await?;
            crate::codex::send(app, &id, input, &[]).await?;
        } else {
            crate::claude::create(app, &id).await?;
            crate::claude::send(app, &id, input, &[]).await?;
        }
        let mut text = String::new();
        loop {
            let (sid, event) = events.recv().await.context("lost the engine's events")?;
            if sid != id {
                continue;
            }
            match event["type"].as_str().unwrap_or("") {
                "assistant_message" => text = event["text"].as_str().unwrap_or("").to_string(),
                "error" => bail!("{}", event["message"].as_str().unwrap_or("the engine failed")),
                "turn_completed" if event["status"] == "completed" => return Ok(text),
                "turn_completed" => bail!("the turn did not complete"),
                "approval_request" => bail!("the model asked to use a tool"),
                _ => {}
            }
        }
    };
    let result = tokio::time::timeout(limit, answer).await.unwrap_or_else(|_| Err(anyhow::anyhow!("no answer in time")));
    let _ = tokio::time::timeout(Duration::from_secs(6), crate::codex::forget(app, &id)).await;
    crate::claude::kill(app, &id);
    app.sessions.lock().unwrap().remove(&id);
    app.guard.forget(&id);
    result
}
