use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use serde_json::{json, Value};

use crate::design::domain::design::frame_name_ok;

pub const MAX_FRAME_BYTES: u64 = 2 * 1024 * 1024;

const MAX_FRAMES: usize = 40;

pub fn rounds_dir(sid: &str) -> PathBuf {
    crate::platform::paths::data_dir().join("design").join(sid)
}

pub fn prepare_frames_dir(dir: &Path) -> Result<()> {
    std::fs::create_dir_all(dir).with_context(|| format!("could not make {}", dir.display()))?;
    if let Some(crew) = dir.ancestors().nth(2) {
        let ignore = crew.join(".gitignore");
        if !ignore.exists() {
            std::fs::write(&ignore, "*\n").with_context(|| format!("could not write {}", ignore.display()))?;
        }
    }
    Ok(())
}

pub fn read_frames(dir: &Path) -> Vec<(String, Vec<u8>)> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    let mut frames: Vec<(String, Vec<u8>)> = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !frame_name_ok(&name) {
            continue;
        }
        let Ok(kind) = entry.file_type() else { continue };
        if !kind.is_file() || entry.metadata().map(|m| m.len() > MAX_FRAME_BYTES).unwrap_or(true) {
            continue;
        }
        if let Ok(bytes) = std::fs::read(entry.path()) {
            frames.push((name, bytes));
        }
    }
    frames.sort_by(|a, b| a.0.cmp(&b.0));
    frames.truncate(MAX_FRAMES);
    frames
}

pub fn last_round(sid: &str, design: &Value) -> Vec<(String, Vec<u8>)> {
    let Some(last) = design["rounds"].as_array().and_then(|r| r.last()) else { return Vec::new() };
    let Some(n) = last["round"].as_u64() else { return Vec::new() };
    let dir = rounds_dir(sid).join(format!("r{n}"));
    last["frames"]
        .as_array()
        .map(|l| l.iter().filter_map(|f| f["name"].as_str()).filter_map(|name| Some((name.to_string(), std::fs::read(dir.join(name)).ok()?))).collect())
        .unwrap_or_default()
}

fn choices_file() -> PathBuf {
    crate::platform::paths::data_dir().join("design-accounts.json")
}

pub fn remember(repo: &str, account: &str) {
    let file = choices_file();
    let mut all: Value = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice(&b).ok()).filter(Value::is_object).unwrap_or_else(|| json!({}));
    all[repo] = json!(account);
    let tmp = file.with_extension("json.tmp");
    if std::fs::write(&tmp, all.to_string()).is_ok() {
        let _ = std::fs::rename(&tmp, file);
    }
}

pub fn remembered(repo: &str) -> Option<String> {
    let all: Value = std::fs::read(choices_file()).ok().and_then(|b| serde_json::from_slice(&b).ok())?;
    all[repo].as_str().map(str::to_string)
}
