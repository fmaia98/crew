use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use serde_json::{json, Value};

use crate::app::App;
use crate::platform::clock::now_ms;
use crate::sessions::domain::approvals::{ago, Wait};

fn secs(var: &str, default: u64) -> u64 {
    std::env::var(var).ok().and_then(|v| v.trim().parse().ok()).unwrap_or(default)
}

struct Told {
    agent: Option<String>,
    dms: Vec<Value>,
}

pub async fn run(app: Arc<App>) {
    let tick = Duration::from_millis(secs("YARD_APPROVAL_TICK_MS", 5_000).max(50));
    let first = secs("YARD_APPROVAL_REMIND_FIRST_SECS", 15 * 60) * 1_000;
    let every = secs("YARD_APPROVAL_REMIND_EVERY_SECS", 60 * 60).max(1) * 1_000;
    let mut told: HashMap<(String, String), Told> = HashMap::new();
    loop {
        tokio::time::sleep(tick).await;
        pass(&app, &mut told, first, every).await;
    }
}

fn waits(app: &App) -> Vec<Wait> {
    let map = app.sessions.lock().unwrap();
    let mut out = Vec::new();
    for s in map.values() {
        if crate::shared::private_ids::internal(&s.meta.id) || s.meta.waiting.is_empty() {
            continue;
        }
        let agent = s.meta.agent.clone();
        let who = agent.as_deref().and_then(|a| app.agents.get(a)).map(|a| a.name).unwrap_or_else(|| s.meta.title.clone());
        for entry in &s.meta.waiting {
            out.push(Wait {
                sid: s.meta.id.clone(),
                agent: agent.clone(),
                who: who.clone(),
                place: s.meta.slack_place.clone(),
                place_label: s.meta.title.clone(),
                answering: s.meta.answering.clone(),
                entry: entry.clone(),
            });
        }
    }
    out
}

async fn pass(app: &Arc<App>, told: &mut HashMap<(String, String), Told>, first: u64, every: u64) {
    let now = now_ms();
    let mut seen = Vec::new();
    for wait in waits(app) {
        let Some(id) = wait.entry["requestId"].as_str().map(str::to_string) else { continue };
        let key = (wait.sid.clone(), id.clone());
        seen.push(key.clone());
        let notified = wait.entry["notifiedAt"].as_u64();
        let reminders = wait.entry["reminders"].as_u64().unwrap_or(0);
        let last = wait.entry["remindedAt"].as_u64().or(notified).unwrap_or(0);
        let mut dms: Vec<Value> = wait.entry["dms"].as_array().cloned().unwrap_or_default();
        let change = if notified.is_none() {
            if let Some(dm) = crate::slack::waits::tell(app, &wait, None).await {
                dms.push(dm);
            }
            Some((json!(now), None))
        } else if now.saturating_sub(last) >= if reminders == 0 { first } else { every } {
            let since = wait.entry["at"].as_u64().unwrap_or(now);
            let ago = ago(now.saturating_sub(since));
            let what = wait.entry["title"].as_str().filter(|t| !t.trim().is_empty()).unwrap_or("an answer");
            let _ = crate::notifications::notify(
                app,
                &json!({ "title": format!("{} still needs you", wait.who), "body": format!("{what} · waiting {ago}"), "sessionId": wait.sid }),
            );
            if let Some(dm) = crate::slack::waits::tell(app, &wait, Some(&ago)).await {
                dms.push(dm);
            }
            Some((wait.entry["notifiedAt"].clone(), Some(now)))
        } else {
            None
        };
        if let Some((notified_at, reminded_at)) = change {
            while dms.len() > 6 {
                dms.remove(0);
            }
            let kept = dms.clone();
            app.update_meta(&wait.sid, |m| {
                if let Some(e) = m.waiting.iter_mut().find(|e| e["requestId"] == id.as_str()) {
                    e["notifiedAt"] = notified_at;
                    if let Some(at) = reminded_at {
                        e["remindedAt"] = json!(at);
                        e["reminders"] = json!(reminders + 1);
                    }
                    if !kept.is_empty() {
                        e["dms"] = json!(kept);
                    }
                }
            });
        }
        told.insert(key, Told { agent: wait.agent.clone(), dms });
    }
    let gone: Vec<(String, String)> = told.keys().filter(|k| !seen.contains(k)).cloned().collect();
    for key in gone {
        let Some(t) = told.remove(&key) else { continue };
        if t.dms.is_empty() {
            continue;
        }
        let outcome = outcome(app, &key.0, &key.1);
        crate::slack::waits::settle(app, t.agent.as_deref(), &t.dms, &outcome).await;
    }
}

fn outcome(app: &App, sid: &str, id: &str) -> String {
    let map = app.sessions.lock().unwrap();
    let resolved = map.get(sid).and_then(|s| s.events.iter().rev().find(|e| e["type"] == "approval_resolved" && e["requestId"] == id).cloned());
    match resolved {
        Some(e) if e["answers"].as_object().is_some_and(|a| !a.is_empty()) => "Answered".into(),
        Some(e) => match e["decision"].as_str() {
            Some("allow") => "Allowed once".into(),
            Some("allow_always") => "Always allowed".into(),
            Some("deny") => "Denied".into(),
            _ => "Answered".into(),
        },
        None => "No longer waiting: the turn ended".into(),
    }
}
