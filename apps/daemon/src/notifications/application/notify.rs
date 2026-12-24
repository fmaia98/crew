use anyhow::{bail, Context, Result};
use serde_json::{json, Value};

use crate::app::App;

fn clip(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_string();
    }
    let cut: String = text.chars().take(max - 1).collect();
    format!("{cut}…")
}

pub fn notify(app: &App, msg: &Value) -> Result<usize> {
    let title = msg["title"].as_str().map(str::trim).filter(|t| !t.is_empty()).context("missing `title`")?;
    let mut note = json!({ "op": "notify", "title": clip(title, 120) });
    if let Some(body) = msg["body"].as_str().map(str::trim).filter(|b| !b.is_empty()) {
        note["body"] = json!(clip(body, 400));
    }
    if let Some(sid) = msg["sessionId"].as_str().filter(|s| !s.is_empty()) {
        note["sessionId"] = json!(sid);
    }
    if let Some(url) = msg["url"].as_str().filter(|u| !u.is_empty()) {
        if !(url.starts_with("https://") || url.starts_with("http://")) {
            bail!("`url` must be an http(s) link");
        }
        note["url"] = json!(url);
    }
    let windows = app.tx.receiver_count();
    app.broadcast(note);
    Ok(windows)
}
