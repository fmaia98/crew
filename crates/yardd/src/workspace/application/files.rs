use std::fs;
use std::path::Path;

use anyhow::{bail, Context, Result};
use base64::Engine as _;
use serde_json::{json, Value};

use crate::app::App;
use crate::shared::file_size::{human_size, MAX_BYTES};
use crate::workspace::infra::files::resolve;

pub fn get(app: &App, sid: &str, raw: &str) -> Result<Value> {
    let meta = app.meta(sid).context("no such session")?;
    let home = std::env::var("HOME").unwrap_or_default();
    let path = resolve(raw, Path::new(&meta.cwd), Path::new(&home))?;
    let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
    if size > MAX_BYTES as u64 {
        bail!("{} is {}; files over {} can't be downloaded here yet", path.display(), human_size(size), human_size(MAX_BYTES as u64));
    }
    let bytes = fs::read(&path).with_context(|| format!("could not read {}", path.display()))?;
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "file".into());
    Ok(json!({
        "op": "file.data",
        "sessionId": sid,
        "path": path.to_string_lossy(),
        "name": name,
        "data": base64::engine::general_purpose::STANDARD.encode(bytes),
    }))
}
