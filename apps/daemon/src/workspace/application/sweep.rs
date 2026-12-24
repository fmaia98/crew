use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use serde_json::json;
use sysinfo::{ProcessRefreshKind, System, UpdateKind};

use crate::app::App;
use crate::workspace::infra::git::worktree_root;
use crate::workspace::infra::sweep::{canon, git, git_err, merged_pr, spent, worktrees};

const DEFAULT_EVERY: Duration = Duration::from_secs(10 * 60);

pub async fn run(app: Arc<App>) {
    let every = match std::env::var("YARD_WORKTREE_SWEEP_SECS").ok().and_then(|s| s.parse::<u64>().ok()) {
        Some(0) => return,
        Some(s) => Duration::from_secs(s),
        None => DEFAULT_EVERY,
    };
    let mut tick = tokio::time::interval_at(tokio::time::Instant::now() + every.min(Duration::from_secs(60)), every);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tick.tick().await;
        sweep(&app).await;
    }
}

async fn sweep(app: &Arc<App>) {
    let root = canon(&worktree_root());
    let candidates = worktrees(&root);
    if candidates.is_empty() {
        return;
    }
    let busy = busy_folders(app);
    for wt in candidates {
        if busy.iter().any(|b| b.starts_with(&wt)) {
            continue;
        }
        let Some(path) = wt.to_str() else { continue };
        let why = if archived_only(app, path) && spent(path).await {
            Why::Spent
        } else if let Some(pr) = merged_pr(path).await {
            Why::Merged(pr)
        } else {
            continue;
        };
        if busy_folders(app).iter().any(|b| b.starts_with(&wt)) {
            continue;
        }
        remove(app, path, why).await;
    }
}

fn busy_folders(app: &App) -> Vec<PathBuf> {
    let (mut busy, resting): (Vec<PathBuf>, Vec<String>) = {
        let map = app.sessions.lock().unwrap();
        let busy = map.values().filter(|s| !at_rest(&s.meta.status)).map(|s| canon(Path::new(&s.meta.cwd))).collect();
        (busy, map.values().filter(|s| at_rest(&s.meta.status)).map(|s| s.meta.id.clone()).collect())
    };
    let idle_engines: HashSet<u64> =
        resting.iter().flat_map(|sid| app.guard.procs(sid)).filter(|p| p["engine"] == true).filter_map(|p| p["pid"].as_u64()).collect();
    let mut sys = System::new();
    sys.refresh_processes_specifics(ProcessRefreshKind::new().with_cwd(UpdateKind::Always));
    busy.extend(sys.processes().iter().filter(|(pid, _)| !idle_engines.contains(&(pid.as_u32() as u64))).filter_map(|(_, p)| p.cwd()).map(canon));
    busy
}

fn at_rest(status: &str) -> bool {
    !matches!(status, "running" | "needs_approval" | "queued")
}

enum Why {
    Merged(u64),
    Spent,
}

fn archived_only(app: &App, wt: &str) -> bool {
    let root = Path::new(wt);
    let map = app.sessions.lock().unwrap();
    let mut here = map.values().filter(|s| canon(Path::new(&s.meta.cwd)).starts_with(root)).peekable();
    here.peek().is_some() && here.all(|s| s.meta.archived)
}

async fn remove(app: &Arc<App>, wt: &str, why: Why) {
    let Some((true, list)) = git(wt, &["worktree", "list", "--porcelain"]).await else { return };
    let Some(main) = list.lines().next().and_then(|l| l.strip_prefix("worktree ")).map(str::to_string) else { return };
    let branch = git(wt, &["branch", "--show-current"]).await.map(|(_, b)| b.trim().to_string()).unwrap_or_default();
    let sids = sessions_in(app, wt);
    for sid in &sids {
        crate::engines::claude::kill(app, sid);
    }
    if let Err(e) = git_err(&main, &["worktree", "remove", "--", wt]).await {
        eprintln!("yardd: kept worktree {wt}: {e}");
        return;
    }
    let reason = match why {
        Why::Merged(pr) => format!("pull request #{pr} was merged"),
        Why::Spent => "its sessions are archived and its commits are on another branch".to_string(),
    };
    let mut text = format!("Worktree removed: {reason}.");
    if !branch.is_empty() {
        match git_err(&main, &["branch", "-D", "--", &branch]).await {
            Ok(()) => text = format!("Worktree and branch {branch} removed: {reason}."),
            Err(e) => eprintln!("yardd: removed worktree {wt}, kept branch {branch}: {e}"),
        }
    }
    eprintln!("yardd: {text} ({wt})");
    for sid in &sids {
        app.emit(sid, json!({ "type": "note", "text": text }));
    }
}

fn sessions_in(app: &App, wt: &str) -> Vec<String> {
    let root = Path::new(wt);
    app.sessions.lock().unwrap().values().filter(|s| canon(Path::new(&s.meta.cwd)).starts_with(root)).map(|s| s.meta.id.clone()).collect()
}
