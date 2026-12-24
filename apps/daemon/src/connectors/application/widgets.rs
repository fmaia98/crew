use std::sync::Arc;
use std::time::Duration;

use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use tokio::sync::mpsc;

use crate::app::{App, Backend};
use crate::connectors::domain::widgets::{codex_event, notion_embed_call, visible_to_widget, widget_tool};

const MAX_RECORD: usize = 8 * 1024 * 1024;

const CALL_TIMEOUT: Duration = Duration::from_secs(120);

fn dir() -> std::path::PathBuf {
    crate::platform::paths::data_dir().join("widgets")
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

pub fn take(app: &App, event: &mut Value) {
    if event["type"] != "tool_completed" || !event["app"]["html"].is_string() {
        return;
    }
    let full = event["app"].take();
    let id = app.id("w");
    let record = json!({
        "server": full["server"],
        "tool": full["tool"],
        "uri": full["uri"],
        "html": full["html"],
        "csp": full["csp"],
        "permissions": full["permissions"],
        "prefersBorder": full["prefersBorder"],
        "input": full["input"],
        "result": full["result"],
    });
    let text = record.to_string();
    let saved = text.len() <= MAX_RECORD && std::fs::create_dir_all(dir()).is_ok() && std::fs::write(dir().join(format!("{id}.json")), &text).is_ok();
    if let Some(obj) = event.as_object_mut() {
        if saved {
            obj.insert("app".into(), json!({ "id": id, "server": full["server"], "tool": full["tool"] }));
        } else {
            obj.remove("app");
        }
    }
}

fn load(app: &App, sid: &str, id: &str) -> Result<Value> {
    if !valid_id(id) {
        bail!("no such widget");
    }
    let known = {
        let map = app.sessions.lock().unwrap();
        let s = map.get(sid).context("no such session")?;
        s.events.iter().any(|e| e["type"] == "tool_completed" && e["app"]["id"] == id)
    };
    if !known {
        bail!("this session has no widget {id}");
    }
    let text = std::fs::read_to_string(dir().join(format!("{id}.json"))).context("the widget is gone")?;
    serde_json::from_str(&text).context("the widget record is damaged")
}

pub async fn handle(app: &Arc<App>, direct: &mpsc::UnboundedSender<String>, msg: &Value) -> Result<()> {
    let sid = msg["sessionId"].as_str().context("missing `sessionId`")?;
    let id = msg["id"].as_str().context("missing `id`")?;
    match msg["op"].as_str().unwrap_or("") {
        "widget.get" => {
            let mut reply = match load(app, sid, id) {
                Ok(w) => json!({ "op": "widget.data", "sessionId": sid, "id": id, "widget": w }),
                Err(e) => json!({ "op": "widget.data", "sessionId": sid, "id": id, "error": format!("{e:#}") }),
            };
            reply["ref"] = msg["ref"].clone();
            let _ = direct.send(reply.to_string());
        }
        "widget.call" => {
            let tool = msg["tool"].as_str().filter(|t| !t.is_empty()).context("missing `tool`")?.to_string();
            let args = if msg["arguments"].is_object() { msg["arguments"].clone() } else { json!({}) };
            let allow_notion_embed = msg["allowNotionEmbed"] == true;
            let (app, direct, msg) = (app.clone(), direct.clone(), msg.clone());
            let (sid, id) = (sid.to_string(), id.to_string());
            tokio::spawn(async move {
                let mut reply = match call(&app, &sid, &id, &tool, args, allow_notion_embed).await {
                    Ok(result) => json!({ "op": "widget.result", "sessionId": sid, "result": result }),
                    Err(e) => json!({ "op": "widget.result", "sessionId": sid, "error": format!("{e:#}") }),
                };
                reply["ref"] = msg["ref"].clone();
                let _ = direct.send(reply.to_string());
            });
        }
        other => bail!("unknown op `{other}`"),
    }
    Ok(())
}

async fn call(app: &Arc<App>, sid: &str, id: &str, tool: &str, mut args: Value, allow_notion_embed: bool) -> Result<Value> {
    let record = load(app, sid, id)?;
    let server = record["server"].as_str().context("the widget names no server")?.to_string();
    let meta = app.meta(sid).context("no such session")?;
    if meta.engine == "claude" {
        crate::engines::claude::ensure(app, sid).await?;
        let r = app.id("wc");
        let tx = match app.sessions.lock().unwrap().get(sid).map(|s| &s.backend) {
            Some(Backend::Claude { tx, .. }) => tx.clone(),
            _ => bail!("the Claude sidecar is not running"),
        };
        tx.send(json!({ "type": "mcp_call", "ref": r, "server": server, "tool": tool, "arguments": args }).to_string())
            .map_err(|_| anyhow::anyhow!("the Claude sidecar is not running"))?;
        return app.mcp.wait(&r, CALL_TIMEOUT).await;
    }
    let thread_id = crate::engines::codex::thread_for_widget(app, sid).await?;
    let c = crate::engines::codex::client(app, &meta.account).await?;
    let status = c.request("mcpServerStatus/list", json!({ "detail": "toolsAndAuthOnly", "serverName": server, "threadId": thread_id })).await?;
    let entry = status["data"].as_array().and_then(|l| l.iter().find(|s| s["name"] == server.as_str())).context("the widget's server is gone")?;
    let (name, t) = widget_tool(&entry["tools"], &server, record["tool"].as_str().unwrap_or(""), tool)
        .with_context(|| format!("{server} has no tool {tool} for this widget"))?;
    if !visible_to_widget(&t["_meta"]) {
        bail!("{tool} is not offered to widgets");
    }
    if t["annotations"]["readOnlyHint"] != true && !(allow_notion_embed && notion_embed_call(&record, name, &mut args)) {
        bail!("Crew lets a Codex widget run only read-only tools; {tool} is not marked read-only");
    }
    let res = tokio::time::timeout(
        CALL_TIMEOUT,
        c.request("mcpServer/tool/call", json!({ "threadId": thread_id, "server": server, "tool": name, "arguments": args })),
    )
    .await
    .context("the tool did not answer in time")??;
    Ok(res)
}

pub fn codex_completed(app: &Arc<App>, sid: &str, item: &Value) {
    let event = codex_event(item);
    let uri = item["mcpAppUi"]["resourceUri"].as_str().or_else(|| item["mcpAppResourceUri"].as_str()).filter(|u| u.starts_with("ui://")).map(str::to_string);
    let Some(uri) = uri.filter(|_| event["ok"] == true) else {
        app.emit(sid, event);
        return;
    };
    let (app, sid, item) = (app.clone(), sid.to_string(), item.clone());
    tokio::spawn(async move {
        let mut event = event;
        if let Ok(widget) = codex_widget(&app, &sid, &item, &uri).await {
            event["app"] = widget;
        }
        app.emit(&sid, event);
    });
}

async fn codex_widget(app: &Arc<App>, sid: &str, item: &Value, uri: &str) -> Result<Value> {
    let server = item["server"].as_str().context("no server")?;
    let account = app.meta(sid).context("no such session")?.account;
    let c = crate::engines::codex::client(app, &account).await?;
    let thread_id = crate::engines::codex::thread_for_widget(app, sid).await.ok();
    let res = tokio::time::timeout(
        Duration::from_secs(8),
        c.request("mcpServer/resource/read", json!({ "threadId": thread_id, "originCallId": item["id"], "server": server, "uri": uri })),
    )
    .await
    .context("the widget did not load in time")??;
    let content = res["contents"]
        .as_array()
        .and_then(|l| l.iter().find(|c| c["mimeType"].as_str().unwrap_or("text/html").starts_with("text/html") && c["text"].is_string()))
        .context("the server sent no HTML for the widget")?;
    let ui = &content["_meta"]["ui"];
    Ok(json!({
        "server": server,
        "tool": item["tool"],
        "uri": uri,
        "html": content["text"],
        "csp": ui["csp"],
        "permissions": ui["permissions"],
        "prefersBorder": ui["prefersBorder"],
        "input": item["arguments"],
        "result": item["result"],
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_cannot_leave_the_folder() {
        assert!(valid_id("w-12ab"));
        assert!(!valid_id("../yard.db"));
        assert!(!valid_id("a/b"));
        assert!(!valid_id(""));
    }
}
