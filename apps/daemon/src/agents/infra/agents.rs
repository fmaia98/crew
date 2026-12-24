use std::path::PathBuf;

use anyhow::{Context, Result};

pub fn backup_file(file: &std::path::Path) -> Result<()> {
    if !file.exists() {
        return Ok(());
    }
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S%.3f");
    let name = format!("{}.bak-{stamp}", file.file_name().and_then(|n| n.to_str()).unwrap_or("file"));
    let to = std::iter::once(file.with_file_name(&name)).chain((2..).map(|n| file.with_file_name(format!("{name}-{n}")))).find(|p| !p.exists()).unwrap();
    std::fs::copy(file, &to).with_context(|| format!("could not back up {}", file.display()))?;
    let prefix = format!("{}.bak-", file.file_name().and_then(|n| n.to_str()).unwrap_or("file"));
    if let Some(dir) = file.parent() {
        let mut old: Vec<(std::time::SystemTime, PathBuf)> = std::fs::read_dir(dir)
            .map(|it| {
                it.filter_map(|e| e.ok())
                    .filter(|e| e.file_name().to_string_lossy().starts_with(&prefix))
                    .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
                    .collect()
            })
            .unwrap_or_default();
        old.sort();
        let extra = old.len().saturating_sub(BACKUPS_KEPT);
        for (_, p) in old.into_iter().take(extra) {
            let _ = std::fs::remove_file(p);
        }
    }
    Ok(())
}

const BACKUPS_KEPT: usize = 10;

pub fn home(id: &str) -> PathBuf {
    crate::platform::paths::data_dir().join("agents").join(id)
}

pub fn hosted_only() -> bool {
    std::env::var("YARD_TEST_HOSTED_ONLY").is_ok_and(|v| v == "1")
}
