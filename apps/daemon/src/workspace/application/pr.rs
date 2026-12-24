use std::sync::Arc;

use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use tokio::sync::mpsc;

use crate::app::App;
use crate::workspace::domain::pr::{canonical_pr_url, created_links};
use crate::workspace::infra::pr::{get, peek};

pub async fn handle(app: &Arc<App>, direct: &mpsc::UnboundedSender<String>, msg: &Value) -> Result<()> {
    match msg["op"].as_str().unwrap_or("") {
        "pr.get" => {
            let sid = msg["sessionId"].as_str().context("missing `sessionId`")?;
            let meta = app.meta(sid).context("no such session")?;
            let pr = match get(&meta.cwd, msg["linkOnly"].as_bool() == Some(true)).await {
                Ok(pr) => pr,
                Err(e) => json!({ "error": format!("{e:#}") }),
            };
            let _ = direct.send(json!({ "op": "pr", "sessionId": sid, "pr": pr }).to_string());
        }
        "pr.peek" => {
            let sid = msg["sessionId"].as_str().context("missing `sessionId`")?;
            let meta = app.meta(sid).context("no such session")?;
            let raw = msg["url"].as_str().context("missing `url`")?;
            let mut reply = json!({ "op": "pr.peek", "sessionId": sid, "url": raw });
            if !msg["ref"].is_null() {
                reply["ref"] = msg["ref"].clone();
            }
            match canonical_pr_url(raw) {
                None => reply["error"] = json!("not a GitHub pull request link"),
                Some(url) => {
                    reply["url"] = json!(url);
                    match peek(&meta.cwd, &url).await {
                        Ok(pr) => reply["pr"] = pr,
                        Err(e) => reply["error"] = json!(e),
                    }
                }
            }
            let _ = direct.send(reply.to_string());
        }
        "pr.created" => {
            let sid = msg["sessionId"].as_str().context("missing `sessionId`")?;
            let links = {
                let sessions = app.sessions.lock().unwrap();
                let session = sessions.get(sid).context("no such session")?;
                created_links(&session.events)
            };
            let _ = direct.send(json!({ "op": "pr.created", "sessionId": sid, "ref": msg["ref"], "links": links }).to_string());
        }
        "pr.review" | "pr.story" | "pr.merge" | "pr.approve" => return crate::workspace::application::review::handle(app, direct, msg).await,
        other => bail!("unknown op `{other}`"),
    }
    Ok(())
}
