use std::fs;
use std::path::PathBuf;

use anyhow::Result;

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 128 && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

fn session_dir(sid: &str) -> Result<PathBuf> {
    anyhow::ensure!(valid_id(sid) && !crate::shared::private_ids::internal(sid), "no such session");
    Ok(crate::platform::paths::data_dir().join("artifacts").join(sid))
}

pub fn path(sid: &str, id: &str) -> Result<PathBuf> {
    anyhow::ensure!(valid_id(id), "invalid artifact id");
    Ok(session_dir(sid)?.join(format!("{id}.json")))
}

pub fn remove(sid: &str) {
    if let Ok(dir) = session_dir(sid) {
        if let Err(e) = fs::remove_dir_all(dir) {
            if e.kind() != std::io::ErrorKind::NotFound {
                eprintln!("yardd: cannot remove artifacts for {sid}: {e}");
            }
        }
    }
}
