use std::sync::Arc;
use std::time::Duration;

use crate::app::{App, Backend};
use crate::platform::clock::now_ms;
use crate::sessions::Meta;

const DEFAULT_WINDOW: Duration = Duration::from_secs(5 * 60);

pub fn window() -> Duration {
    std::env::var("YARD_RELEASE_IDLE_MS").ok().and_then(|v| v.trim().parse::<u64>().ok()).map(Duration::from_millis).unwrap_or(DEFAULT_WINDOW)
}

pub fn quiet(m: &Meta) -> bool {
    m.status == "idle" && m.background.is_empty() && m.pending.is_empty()
}

pub fn soon(app: &App, sid: &str) {
    if let Some(s) = app.sessions.lock().unwrap().get_mut(sid) {
        s.active_at = 0;
    }
    app.release_now.notify_one();
}

pub fn keeps_alive(events: &[serde_json::Value]) -> Option<&str> {
    let start = events.iter().rposition(|e| e["type"] == "turn_started").unwrap_or(0);
    let latest = events[start..].iter().filter(|e| e["type"] == "tool_started").find_map(|e| e["keepsAlive"].as_str().filter(|k| *k != "cron"));
    if latest.is_some() {
        return latest;
    }
    let cron = events.iter().rev().find(|e| e["type"] == "tool_started" && (e["keepsAlive"] == "cron" || e["endsCron"] == true));
    cron.and_then(|e| e["keepsAlive"].as_str())
}

fn due(app: &App, window_ms: u64) -> Vec<(String, String)> {
    let now = now_ms();
    let candidates: Vec<(String, String, u64)> = {
        let map = app.sessions.lock().unwrap();
        map.values()
            .filter(|s| !crate::shared::private_ids::internal(&s.meta.id) && quiet(&s.meta))
            .filter(|s| matches!(s.backend, Backend::Codex { turn_id: None, .. } | Backend::Claude { .. }))
            .filter(|s| {
                let ended_run = s.meta.automation.is_some() && s.meta.finished_at.is_some();
                ended_run || now.saturating_sub(s.active_at) >= window_ms
            })
            .filter(|s| keeps_alive(&s.events).is_none())
            .map(|s| (s.meta.id.clone(), s.meta.engine.clone(), s.active_at))
            .collect()
    };
    let sampled = app.guard.sampled_at();
    candidates
        .into_iter()
        .filter(|(sid, engine, active)| engine != "claude" || (sampled > *active && app.guard.agent_work(sid).is_none()))
        .map(|(sid, engine, _)| (sid, engine))
        .collect()
}

pub async fn release(app: &Arc<App>, sid: &str, engine: &str) -> bool {
    match engine {
        "codex" => match crate::engines::application::codex::release(app, sid).await {
            Ok(done) => done,
            Err(e) => {
                eprintln!("yardd: releasing {sid}'s Codex thread: {e:#}");
                false
            }
        },
        "claude" => crate::engines::application::claude::release(app, sid),
        _ => false,
    }
}

pub async fn run(app: Arc<App>) {
    let window = window();
    let tick = (window / 2).clamp(Duration::from_millis(100), Duration::from_secs(30));
    let window_ms = window.as_millis() as u64;
    loop {
        tokio::select! {
            _ = tokio::time::sleep(tick) => {}
            _ = app.release_now.notified() => {}
        }
        for (sid, engine) in due(&app, window_ms) {
            if release(&app, &sid, &engine).await {
                eprintln!("yardd: released the idle {engine} engine of {sid}");
            }
        }
    }
}
