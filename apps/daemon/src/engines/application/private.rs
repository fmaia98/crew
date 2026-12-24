use std::sync::Arc;
use std::time::Duration;

use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use tokio::sync::broadcast;

use crate::app::{App, Backend, Session};
use crate::platform::clock::now_ms;
use crate::sessions::Meta;
use crate::shared::private_ids::{internal, PREFIX};

pub struct Private {
    pub events: broadcast::Sender<(String, Value)>,
}

impl Default for Private {
    fn default() -> Self {
        Private { events: broadcast::channel(512).0 }
    }
}

pub fn restricted(app: &App, sid: &str) -> bool {
    internal(sid) && app.meta(sid).is_some_and(|m| m.permission == "plan")
}

pub async fn ask(app: &Arc<App>, purpose: &str, engine: &str, model: &str, effort: &str, input: &str, limit: Duration) -> Result<String> {
    let id = app.id(&format!("{PREFIX}{purpose}-"));
    let cwd = crate::platform::paths::data_dir().join(purpose).join("work");
    std::fs::create_dir_all(&cwd)?;
    let meta: Meta = serde_json::from_value(json!({
        "id": id, "title": purpose, "engine": engine, "model": model, "effort": effort,
        "cwd": cwd, "status": "running", "host": "local", "branch": null, "repo": null,
        "permission": "plan", "createdAt": now_ms(), "updatedAt": now_ms(),
    }))?;
    app.sessions.lock().unwrap().insert(
        id.clone(),
        Session { stop_requested: false, meta, events: vec![], backend: Backend::Pending, engine_ref: None, active_at: now_ms(), event_at: now_ms() },
    );
    let mut events = app.private.events.subscribe();
    let answer = async {
        if engine == "codex" {
            crate::engines::application::codex::create(app, &id).await?;
            crate::engines::application::codex::send(app, &id, input, &[]).await?;
        } else {
            crate::engines::application::claude::create(app, &id).await?;
            crate::engines::application::claude::send(app, &id, input, &[]).await?;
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
    let _ = tokio::time::timeout(Duration::from_secs(6), crate::engines::application::codex::forget(app, &id)).await;
    crate::engines::application::claude::kill(app, &id);
    app.sessions.lock().unwrap().remove(&id);
    app.guard.forget(&id);
    result
}
