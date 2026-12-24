use std::path::PathBuf;

pub fn data_dir() -> PathBuf {
    match std::env::var("YARD_DATA_DIR") {
        Ok(dir) if !dir.is_empty() => PathBuf::from(dir),
        _ => PathBuf::from(std::env::var("HOME").unwrap_or_default()).join(".yard"),
    }
}
