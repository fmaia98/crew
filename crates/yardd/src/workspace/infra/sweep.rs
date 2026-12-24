use std::path::{Path, PathBuf};
use std::time::Duration;

use serde_json::Value;
use tokio::process::Command;

const GH_TIMEOUT: Duration = Duration::from_secs(30);

pub fn worktrees(root: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let Ok(repos) = std::fs::read_dir(root) else { return out };
    for repo in repos.flatten() {
        let Ok(entries) = std::fs::read_dir(repo.path()) else { continue };
        for wt in entries.flatten() {
            let path = canon(&wt.path());
            if path.starts_with(root) && path != root && path.join(".git").is_file() {
                out.push(path);
            }
        }
    }
    out
}

pub async fn spent(wt: &str) -> bool {
    let Some((true, status)) = git(wt, &["status", "--porcelain"]).await else { return false };
    if !status.trim().is_empty() {
        return false;
    }
    let own = match git(wt, &["symbolic-ref", "-q", "HEAD"]).await {
        Some((true, r)) => r.trim().to_string(),
        _ => String::new(),
    };
    let Some((true, refs)) = git(wt, &["for-each-ref", "--contains", "HEAD", "--format=%(refname)", "refs/heads", "refs/remotes"]).await else {
        return false;
    };
    refs.lines().map(str::trim).any(|r| !r.is_empty() && r != own && !r.ends_with("/HEAD"))
}

pub async fn merged_pr(wt: &str) -> Option<u64> {
    let (ok, status) = git(wt, &["status", "--porcelain"]).await?;
    if !ok || !status.trim().is_empty() {
        return None;
    }
    let (ok, head) = git(wt, &["rev-parse", "HEAD"]).await?;
    let head = head.trim();
    if !ok || head.len() < 40 {
        return None;
    }
    let child = Command::new("gh")
        .args(["pr", "list", "--state", "merged", "--search", head, "--json", "number,headRefOid", "--limit", "10"])
        .current_dir(wt)
        .env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .kill_on_drop(true)
        .output();
    let out = tokio::time::timeout(GH_TIMEOUT, child).await.ok()?.ok()?;
    if !out.status.success() {
        return None;
    }
    pick_merged(&serde_json::from_slice(&out.stdout).ok()?, head)
}

fn pick_merged(list: &Value, head: &str) -> Option<u64> {
    list.as_array()?.iter().find(|pr| pr["headRefOid"] == head).and_then(|pr| pr["number"].as_u64())
}

pub fn canon(p: &Path) -> PathBuf {
    std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf())
}

pub async fn git(cwd: &str, args: &[&str]) -> Option<(bool, String)> {
    let out = Command::new("git").arg("-C").arg(cwd).args(args).output().await.ok()?;
    Some((out.status.success(), String::from_utf8_lossy(&out.stdout).into_owned()))
}

pub async fn git_err(cwd: &str, args: &[&str]) -> Result<(), String> {
    let out = Command::new("git").arg("-C").arg(cwd).args(args).output().await.map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    const HEAD: &str = "0123456789abcdef0123456789abcdef01234567";

    #[test]
    fn only_the_pr_whose_head_is_the_worktree_counts() {
        let list = json!([
            { "number": 7, "headRefOid": "ffffffffffffffffffffffffffffffffffffffff" },
            { "number": 9, "headRefOid": HEAD },
        ]);
        assert_eq!(pick_merged(&list, HEAD), Some(9));
        assert_eq!(pick_merged(&json!([{ "number": 7, "headRefOid": "ffff" }]), HEAD), None);
        assert_eq!(pick_merged(&json!([]), HEAD), None);
        assert_eq!(pick_merged(&json!({ "error": "x" }), HEAD), None);
    }
}
