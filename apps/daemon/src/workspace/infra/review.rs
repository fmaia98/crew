use std::path::PathBuf;

use anyhow::{bail, Context, Result};
use serde_json::Value;

use crate::workspace::domain::pr::short_gh_error;
use crate::workspace::infra::pr::gh;

const VIEW_FIELDS: &str = "number,title,url,state,isDraft,author,baseRefName,headRefName,headRefOid,reviewDecision,mergeable,mergeStateStatus,statusCheckRollup,additions,deletions,body";

pub async fn view(cwd: &str) -> Result<Value> {
    crate::workspace::infra::git::ensure_folder(cwd)?;
    match gh(cwd, &["pr", "view", "--json", VIEW_FIELDS]).await? {
        Ok(out) => serde_json::from_str(&out).context("gh returned something that is not JSON"),
        Err(stderr) if stderr.contains("no pull requests found") => bail!("this branch has no pull request"),
        Err(stderr) => bail!("{}", short_gh_error(&stderr)),
    }
}

pub fn story_path(sid: &str) -> PathBuf {
    let safe: String = sid.chars().filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_')).collect();
    crate::platform::paths::data_dir().join("reviews").join(format!("{safe}.json"))
}

pub fn story_candidates(models: &Value) -> Vec<(&'static str, String)> {
    let codex = std::env::var("YARD_REVIEW_CODEX_MODEL").unwrap_or_else(|_| "gpt-5.6-luna".into());
    let claude = std::env::var("YARD_REVIEW_CLAUDE_MODEL").unwrap_or_else(|_| "claude-haiku-5-5".into());
    let listed = |engine: &str, id: &str| models[engine].as_array().is_some_and(|l| l.iter().any(|m| m["id"] == id));
    [("codex", codex), ("claude", claude)].into_iter().filter(|(engine, id)| listed(engine, id)).collect()
}

pub fn forget(sid: &str) {
    let _ = std::fs::remove_file(story_path(sid));
}
