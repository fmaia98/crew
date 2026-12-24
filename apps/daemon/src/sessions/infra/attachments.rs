use std::fs;
use std::path::PathBuf;

use anyhow::{bail, Context, Result};
use serde_json::{json, Value};

use crate::sessions::domain::attachments::sanitize;

pub const MAX_PER_MESSAGE: usize = 20;

pub fn root() -> PathBuf {
    crate::platform::paths::data_dir().join("attachments")
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 40 && id.chars().all(|c| c.is_ascii_alphanumeric())
}

pub fn load(id: &str) -> Result<Value> {
    if !valid_id(id) {
        bail!("bad attachment id");
    }
    let dir = root().join(id);
    let text = fs::read_to_string(dir.join(".meta.json")).with_context(|| format!("no attachment {id} on this host"))?;
    let mut meta: Value = serde_json::from_str(&text).context("unreadable attachment details")?;
    let name = sanitize(meta["name"].as_str().unwrap_or(""));
    let path = dir.join(&name);
    if !path.is_file() {
        bail!("attachment {id} is gone from this host");
    }
    meta["id"] = json!(id);
    meta["name"] = json!(name);
    meta["path"] = json!(path.to_string_lossy());
    Ok(meta)
}

pub fn resolve(list: &Value) -> Result<Vec<Value>> {
    let ids = match list {
        Value::Null => return Ok(Vec::new()),
        Value::Array(ids) => ids,
        _ => bail!("`attachments` must be a list of ids"),
    };
    if ids.len() > MAX_PER_MESSAGE {
        bail!("at most {MAX_PER_MESSAGE} attachments per message");
    }
    ids.iter()
        .map(|v| {
            let id = v.as_str().or_else(|| v["id"].as_str()).context("bad attachment id")?;
            load(id)
        })
        .collect()
}
