use std::collections::HashSet;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;

use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use tokio::sync::mpsc;

use crate::app::App;
use crate::workspace::domain::pr::{check, clip, short_gh_error};
use crate::workspace::domain::review::{clean_story, history, parse_diff, story_prompt};
use crate::workspace::infra::pr::{gh, threads};
use crate::workspace::infra::review::{story_candidates, story_path, view};

const STORY_LIMIT: Duration = Duration::from_secs(240);

static WRITING: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(Default::default);

pub async fn handle(app: &Arc<App>, direct: &mpsc::UnboundedSender<String>, msg: &Value) -> Result<()> {
    let op = msg["op"].as_str().unwrap_or("");
    let sid = msg["sessionId"].as_str().context("missing `sessionId`")?;
    let meta = app.meta(sid).context("no such session")?;
    let mut reply = json!({ "op": op, "sessionId": sid, "ref": msg["ref"] });
    match op {
        "pr.review" => match build(app, sid, &meta.cwd).await {
            Ok(review) => reply["review"] = review,
            Err(e) => reply["error"] = json!(format!("{e:#}")),
        },
        "pr.story" => match write_story(app, sid, &meta.cwd).await {
            Ok(story) => reply["story"] = story,
            Err(e) => reply["error"] = json!(format!("{e:#}")),
        },
        "pr.merge" | "pr.approve" => {
            let number = msg["number"].as_u64().context("missing `number`")?.to_string();
            let args: Vec<&str> = if op == "pr.approve" {
                vec!["pr", "review", number.as_str(), "--approve"]
            } else {
                let method = match msg["method"].as_str() {
                    Some("merge") => "--merge",
                    Some("rebase") => "--rebase",
                    _ => "--squash",
                };
                vec!["pr", "merge", number.as_str(), method]
            };
            match gh(&meta.cwd, &args).await {
                Ok(Ok(_)) => reply["ok"] = json!(true),
                Ok(Err(stderr)) => reply["error"] = json!(short_gh_error(&stderr)),
                Err(e) => reply["error"] = json!(format!("{e:#}")),
            }
        }
        other => bail!("unknown op `{other}`"),
    }
    let _ = direct.send(reply.to_string());
    Ok(())
}

async fn diff(cwd: &str, number: &str) -> Result<String> {
    gh(cwd, &["pr", "diff", number, "--color", "never"]).await?.map_err(|stderr| anyhow::anyhow!("{}", short_gh_error(&stderr)))
}

async fn build(app: &Arc<App>, sid: &str, cwd: &str) -> Result<Value> {
    let pr = view(cwd).await?;
    let number = pr["number"].as_u64().context("the PR has no number")?.to_string();
    let hunks = parse_diff(&diff(cwd, &number).await?);
    let events = app.sessions.lock().unwrap().get(sid).map(|s| s.events.clone()).unwrap_or_default();
    let history = history(&events, cwd, &hunks);
    let head = pr["headRefOid"].as_str().unwrap_or("").to_string();
    let rollup = pr["statusCheckRollup"].as_array().cloned().unwrap_or_default();
    let mut out = json!({
        "pr": {
            "number": pr["number"],
            "title": clip(pr["title"].as_str().unwrap_or(""), 300),
            "url": pr["url"],
            "state": pr["state"],
            "isDraft": pr["isDraft"].as_bool().unwrap_or(false),
            "author": pr["author"]["login"],
            "base": pr["baseRefName"],
            "head": pr["headRefName"],
            "headSha": head,
            "reviewDecision": pr["reviewDecision"],
            "mergeable": pr["mergeable"],
            "mergeState": pr["mergeStateStatus"],
            "additions": pr["additions"],
            "deletions": pr["deletions"],
            "checks": rollup.iter().take(100).map(check).collect::<Vec<_>>(),
            "threads": [],
        },
        "ask": history.ask,
        "hunks": history.hunks,
        "moments": history.moments,
        "story": load_story(sid),
        "writing": WRITING.lock().unwrap().contains(sid),
    });
    match threads(cwd, &pr).await {
        Ok(t) => out["pr"]["threads"] = t,
        Err(e) => out["pr"]["threadsError"] = json!(format!("{e:#}")),
    }
    Ok(out)
}

fn load_story(sid: &str) -> Value {
    std::fs::read_to_string(story_path(sid)).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(Value::Null)
}

async fn write_story(app: &Arc<App>, sid: &str, cwd: &str) -> Result<Value> {
    if !WRITING.lock().unwrap().insert(sid.to_string()) {
        bail!("the story is already being written");
    }
    let result = async {
        let pr = view(cwd).await?;
        let number = pr["number"].as_u64().context("the PR has no number")?.to_string();
        let hunks = parse_diff(&diff(cwd, &number).await?);
        if hunks.is_empty() {
            bail!("the pull request changes nothing");
        }
        let events = app.sessions.lock().unwrap().get(sid).map(|s| s.events.clone()).unwrap_or_default();
        let history = history(&events, cwd, &hunks);
        let prompt = story_prompt(&pr, &history.ask, &history.moments, &history.hunks);
        let order = story_candidates(&app.models.lock().unwrap());
        if order.is_empty() {
            bail!("neither the Codex nor the Claude review model is available");
        }
        let mut errors = Vec::new();
        for (engine, model) in order {
            let answer = crate::engines::private::ask(app, "review", engine, &model, "medium", &prompt, STORY_LIMIT).await;
            match answer.and_then(|raw| clean_story(&raw, &history.hunks, &history.moments).context("the answer was not a story")) {
                Ok(mut story) => {
                    story["head"] = pr["headRefOid"].clone();
                    story["model"] = json!(model);
                    story["at"] = json!(crate::platform::clock::now_ms());
                    let path = story_path(sid);
                    std::fs::create_dir_all(path.parent().unwrap())?;
                    std::fs::write(&path, serde_json::to_vec(&story)?)?;
                    return Ok(story);
                }
                Err(e) => errors.push(format!("{engine} {model}: {e:#}")),
            }
        }
        bail!(errors.join("; "))
    }
    .await;
    WRITING.lock().unwrap().remove(sid);
    result
}
