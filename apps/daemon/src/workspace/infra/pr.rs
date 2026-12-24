use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use tokio::process::Command;
use tokio::sync::OnceCell;

use crate::workspace::domain::pr::{cap, check, peek_summary, short_gh_error};

const GH_TIMEOUT: Duration = Duration::from_secs(30);

const MAX_CHECKS: usize = 100;

const MAX_THREADS: usize = 100;

const MAX_COMMENTS: usize = 20;

const PR_FIELDS: &str = "number,title,url,state,isDraft,baseRefName,headRefName,reviewDecision,mergeable,mergeStateStatus,statusCheckRollup";

const PEEK_FIELDS: &str =
    "number,title,url,state,isDraft,author,baseRefName,headRefName,reviewDecision,mergeStateStatus,additions,deletions,updatedAt,statusCheckRollup";

const PEEK_FRESH: Duration = Duration::from_secs(60);

const PEEK_ERROR_FRESH: Duration = Duration::from_secs(10);

pub(in crate::workspace) type Peek = Arc<OnceCell<(Instant, std::result::Result<Value, String>)>>;

static PEEKS: LazyLock<Mutex<HashMap<String, Peek>>> = LazyLock::new(Default::default);

const THREADS_QUERY: &str = "query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(first: 100) {
        nodes {
          isResolved isOutdated path line originalLine
          comments(first: 20) { nodes { author { login } body url } }
        }
      }
    }
  }
}";

pub async fn get(cwd: &str, link_only: bool) -> Result<Value> {
    crate::workspace::infra::git::ensure_folder(cwd)?;
    let (is_repo, _) = git(cwd, &["rev-parse", "--is-inside-work-tree"]).await?;
    if !is_repo {
        return Ok(json!({ "repo": false }));
    }
    match get_in_repo(cwd, link_only).await {
        Ok(pr) => Ok(pr),
        Err(e) => Ok(json!({
            "error": format!("{e:#}"),
            "repo": true,
            "defaultBranch": crate::workspace::infra::git::local_base(cwd).await,
        })),
    }
}

async fn get_in_repo(cwd: &str, link_only: bool) -> Result<Value> {
    let (_, branch) = git(cwd, &["branch", "--show-current"]).await?;
    let branch = branch.trim().to_string();
    if branch.is_empty() {
        bail!("no branch is checked out");
    }

    let fields = if link_only { "number,title,url" } else { PR_FIELDS };
    let view = match gh(cwd, &["pr", "view", "--json", fields]).await? {
        Ok(out) => out,
        Err(stderr) if stderr.contains("no pull requests found") => {
            return Ok(json!({
                "none": true,
                "branch": branch,
                "defaultBranch": crate::workspace::infra::git::local_base(cwd).await,
            }));
        }
        Err(stderr) => bail!("{}", short_gh_error(&stderr)),
    };
    let pr: Value = serde_json::from_str(&view).context("gh returned something that is not JSON")?;

    if link_only {
        return Ok(json!({ "number": pr["number"], "title": pr["title"], "url": pr["url"] }));
    }

    let rollup = pr["statusCheckRollup"].as_array().cloned().unwrap_or_default();
    let checks: Vec<Value> = rollup.iter().take(MAX_CHECKS).map(check).collect();

    let mut out = json!({
        "number": pr["number"],
        "title": pr["title"],
        "url": pr["url"],
        "state": pr["state"],
        "isDraft": pr["isDraft"],
        "base": pr["baseRefName"],
        "head": pr["headRefName"],
        "reviewDecision": pr["reviewDecision"],
        "mergeable": pr["mergeable"],
        "mergeState": pr["mergeStateStatus"],
        "checks": checks,
        "checksTruncated": rollup.len() > MAX_CHECKS,
        "threads": [],
    });

    match threads(cwd, &pr).await {
        Ok(t) => out["threads"] = t,
        Err(e) => out["threadsError"] = json!(format!("{e:#}")),
    }
    Ok(out)
}

pub async fn peek(cwd: &str, url: &str) -> std::result::Result<Value, String> {
    let cell = {
        let mut peeks = PEEKS.lock().unwrap();
        let now = Instant::now();
        peeks.retain(|_, cell| match cell.get() {
            None => true,
            Some((at, Ok(_))) => now.duration_since(*at) < PEEK_FRESH,
            Some((at, Err(_))) => now.duration_since(*at) < PEEK_ERROR_FRESH,
        });
        peeks.entry(url.to_string()).or_default().clone()
    };
    let (_, answer) = cell.get_or_init(|| async { (Instant::now(), fetch_peek(cwd, url).await) }).await;
    answer.clone()
}

async fn fetch_peek(cwd: &str, url: &str) -> std::result::Result<Value, String> {
    let dir = if Path::new(cwd).is_dir() { cwd.to_string() } else { std::env::temp_dir().to_string_lossy().into_owned() };
    let out = match gh(&dir, &["pr", "view", url, "--json", PEEK_FIELDS]).await {
        Err(e) => return Err(format!("{e:#}")),
        Ok(Err(stderr)) => {
            let lower = stderr.to_lowercase();
            if lower.contains("could not resolve to a") {
                return Err("no such pull request, or no access to it".into());
            }
            return Err(short_gh_error(&stderr));
        }
        Ok(Ok(out)) => out,
    };
    let pr: Value = serde_json::from_str(&out).map_err(|_| "gh returned something that is not JSON".to_string())?;
    Ok(peek_summary(url, &pr))
}

pub async fn threads(cwd: &str, pr: &Value) -> Result<Value> {
    let url = pr["url"].as_str().context("the PR has no URL")?;
    let parts: Vec<&str> = url.trim_end_matches('/').rsplit('/').collect();
    let (Some(number), Some(name), Some(owner)) = (parts.first(), parts.get(2), parts.get(3)) else {
        bail!("cannot read the repository from {url}");
    };
    let out = gh(
        cwd,
        &[
            "api",
            "graphql",
            "-f",
            &format!("query={THREADS_QUERY}"),
            "-f",
            &format!("owner={owner}"),
            "-f",
            &format!("name={name}"),
            "-F",
            &format!("number={number}"),
        ],
    )
    .await?
    .map_err(|stderr| anyhow::anyhow!("{}", short_gh_error(&stderr)))?;
    let data: Value = serde_json::from_str(&out).context("gh returned something that is not JSON")?;
    let nodes = data["data"]["repository"]["pullRequest"]["reviewThreads"]["nodes"].as_array().cloned().unwrap_or_default();
    let threads: Vec<Value> = nodes
        .iter()
        .take(MAX_THREADS)
        .map(|t| {
            let comments: Vec<Value> = t["comments"]["nodes"]
                .as_array()
                .map(|cs| {
                    cs.iter()
                        .take(MAX_COMMENTS)
                        .map(|c| {
                            json!({
                                "author": c["author"]["login"].as_str().unwrap_or("ghost"),
                                "body": cap(c["body"].as_str().unwrap_or("")),
                                "url": c["url"],
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();
            json!({
                "path": t["path"],
                "line": if t["line"].is_null() { t["originalLine"].clone() } else { t["line"].clone() },
                "resolved": t["isResolved"].as_bool().unwrap_or(false),
                "outdated": t["isOutdated"].as_bool().unwrap_or(false),
                "comments": comments,
            })
        })
        .collect();
    Ok(json!(threads))
}

pub async fn gh(cwd: &str, args: &[&str]) -> Result<std::result::Result<String, String>> {
    let child = Command::new("gh")
        .args(args)
        .current_dir(cwd)
        .env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .env("NO_COLOR", "1")
        .kill_on_drop(true)
        .output();
    let out = match tokio::time::timeout(GH_TIMEOUT, child).await {
        Err(_) => bail!("gh did not answer within {} s", GH_TIMEOUT.as_secs()),
        Ok(Err(e)) if e.kind() == std::io::ErrorKind::NotFound => bail!("gh is not installed"),
        Ok(Err(e)) => return Err(e).context("could not run gh"),
        Ok(Ok(out)) => out,
    };
    if out.status.success() {
        Ok(Ok(String::from_utf8_lossy(&out.stdout).into_owned()))
    } else {
        Ok(Err(String::from_utf8_lossy(&out.stderr).into_owned()))
    }
}

pub(crate) async fn git(cwd: &str, args: &[&str]) -> Result<(bool, String)> {
    let out = Command::new("git").arg("-C").arg(cwd).args(args).output().await?;
    Ok((out.status.success(), String::from_utf8_lossy(&out.stdout).into_owned()))
}
