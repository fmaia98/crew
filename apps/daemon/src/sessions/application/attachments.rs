use std::fs;

use anyhow::{bail, Context, Result};
use base64::Engine as _;
use serde_json::{json, Value};

use crate::app::App;
use crate::sessions::domain::attachments::{mime_for, sanitize};
use crate::sessions::infra::attachments::{load, root};
use crate::shared::file_size::{human_size, MAX_BYTES};

fn over_cap(name: &str, size: usize) -> anyhow::Error {
    anyhow::anyhow!("{name} is too large to attach ({}). The limit is {}.", human_size(size as u64), human_size(MAX_BYTES as u64))
}

pub fn put(app: &App, msg: &Value) -> Result<Value> {
    let name = sanitize(msg["name"].as_str().unwrap_or(""));
    let data = msg["data"].as_str().context("missing `data`")?;
    let approx = data.len() / 4 * 3;
    if approx > MAX_BYTES + 3 {
        return Err(over_cap(&name, approx));
    }
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).context("the file data is not valid base64")?;
    if bytes.len() > MAX_BYTES {
        return Err(over_cap(&name, bytes.len()));
    }
    let mime = mime_for(msg["mime"].as_str().unwrap_or(""), &bytes);
    let id = app.id("a");
    let dir = root().join(&id);
    fs::create_dir_all(&dir).with_context(|| format!("could not create {}", dir.display()))?;
    let path = dir.join(&name);
    fs::write(&path, &bytes).with_context(|| format!("could not write {}", path.display()))?;
    let attachment = json!({
        "id": id,
        "name": name,
        "mime": mime,
        "size": bytes.len(),
        "path": path.to_string_lossy(),
    });
    fs::write(dir.join(".meta.json"), attachment.to_string()).context("could not save the attachment's details")?;
    Ok(attachment)
}

pub fn get(app: &App, sid: &str, id: &str) -> Result<Value> {
    let known = {
        let map = app.sessions.lock().unwrap();
        let s = map.get(sid).context("no such session")?;
        s.events.iter().any(|e| e["type"] == "user_message" && e["attachments"].as_array().is_some_and(|l| l.iter().any(|a| a["id"] == id)))
    };
    if !known {
        bail!("this session has no attachment {id}");
    }
    let meta = load(id)?;
    let bytes = fs::read(meta["path"].as_str().unwrap_or("")).context("could not read the attachment")?;
    Ok(json!({
        "op": "attach.data",
        "sessionId": sid,
        "id": id,
        "mime": meta["mime"],
        "data": base64::engine::general_purpose::STANDARD.encode(bytes),
    }))
}
