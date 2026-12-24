use std::path::Path;
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use tokio::sync::mpsc;

use crate::app::App;
use crate::sessions::infra::import::{pick_model, Importing};

const SIDECAR_TIMEOUT: Duration = Duration::from_secs(60);

const MAX_EVENTS: usize = 3000;

async fn one_shot(app: &App, args: &[&str]) -> Result<Value> {
    let mut cmd = crate::engines::claude::sidecar_command(app)?;
    cmd.args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    let out = tokio::time::timeout(SIDECAR_TIMEOUT, cmd.output())
        .await
        .map_err(|_| anyhow::anyhow!("the Claude sidecar did not answer within {} s", SIDECAR_TIMEOUT.as_secs()))?
        .context("could not start the Claude sidecar")?;
    let text = String::from_utf8_lossy(&out.stdout);
    let line = text.lines().rev().find(|l| l.trim_start().starts_with('{')).unwrap_or("");
    let value: Value = serde_json::from_str(line).with_context(|| {
        let err = String::from_utf8_lossy(&out.stderr);
        format!("the Claude sidecar answered nothing readable{}", err.lines().last().map(|l| format!(": {l}")).unwrap_or_default())
    })?;
    if let Some(e) = value["error"].as_str() {
        bail!("{e}");
    }
    Ok(value)
}

fn imported_as(app: &App, claude_id: &str) -> Option<String> {
    app.sessions.lock().unwrap().values().find(|s| s.meta.engine == "claude" && s.engine_ref.as_deref() == Some(claude_id)).map(|s| s.meta.id.clone())
}

pub async fn handle(app: &Arc<App>, direct: &mpsc::UnboundedSender<String>, msg: &Value) -> Result<()> {
    match msg["op"].as_str().unwrap_or("") {
        "claude.sessions" => {
            let reply = match one_shot(app, &["sessions", "--limit", "200"]).await {
                Ok(mut v) => {
                    if let Some(list) = v["sessions"].as_array_mut() {
                        for s in list {
                            let id = s["sessionId"].as_str().unwrap_or("").to_string();
                            s["importedAs"] = json!(imported_as(app, &id));
                        }
                    }
                    json!({ "op": "claude.sessions", "sessions": v["sessions"] })
                }
                Err(e) => json!({ "op": "claude.sessions", "sessions": [], "error": format!("{e:#}") }),
            };
            let _ = direct.send(reply.to_string());
        }
        "session.import" => {
            let claude_id = msg["claudeSessionId"].as_str().context("missing `claudeSessionId`")?;
            let claim = loop {
                if let Some(sid) = imported_as(app, claude_id) {
                    let _ = direct.send(json!({ "op": "created", "sessionId": sid, "existing": true }).to_string());
                    return Ok(());
                }
                if let Some(claim) = Importing::claim(claude_id) {
                    break claim;
                }
                tokio::time::sleep(Duration::from_millis(100)).await;
            };
            let v = one_shot(app, &["messages", claude_id]).await?;
            let session = &v["session"];
            let cwd = session["cwd"].as_str().unwrap_or("");
            if cwd.is_empty() || !Path::new(cwd).is_dir() {
                bail!("this session's folder {} no longer exists", if cwd.is_empty() { "(unknown)" } else { cwd });
            }
            let title: String = session["title"].as_str().unwrap_or("Imported session").chars().take(60).collect();
            let models = app.models.lock().unwrap()["claude"].clone();
            let (model, effort) = pick_model(&models, session["model"].as_str());
            let sid = app.new_session("claude", &model, &effort, cwd, &title, None, crate::shared::account::DEFAULT);
            app.set_engine_ref(&sid, claude_id);
            let mut events = v["events"].as_array().cloned().unwrap_or_default();
            if events.len() > MAX_EVENTS {
                let cut = events.len() - MAX_EVENTS;
                let start = (cut..events.len()).find(|&i| events[i]["type"] == "user_message").unwrap_or(cut);
                let left = events.drain(..start).filter(|e| e["type"] == "user_message").count();
                let text = format!("The {left} oldest prompts of this Claude Code session were left out of the import; the conversation itself is whole.");
                app.emit(&sid, json!({ "type": "note", "text": text }));
            }
            for event in events {
                app.emit(&sid, event);
            }
            app.emit(
                &sid,
                json!({ "type": "note", "text": format!("Imported from Claude Code ({claude_id}). The next message continues that conversation here.") }),
            );
            let _ = direct.send(json!({ "op": "created", "sessionId": sid }).to_string());
            drop(claim);
        }
        other => bail!("unknown op `{other}`"),
    }
    Ok(())
}
