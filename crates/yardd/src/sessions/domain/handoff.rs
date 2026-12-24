use serde_json::Value;

const MAX_MESSAGE: usize = 2_500;

const MAX_ERROR: usize = 600;

const MAX_FILES: usize = 30;

pub const OPEN_TAG: &str = "<earlier-work>";

pub const CLOSE_TAG: &str = "</earlier-work>";

pub fn internal(msg: &Value) -> bool {
    msg["op"] == "session.handoff" && msg.get("handoffPhase").is_some()
}

pub fn targets_host(msg: &Value) -> bool {
    msg["op"] == "session.handoff" && msg.get("destination").is_some() && !internal(msg)
}

#[derive(Default)]
pub(in crate::sessions) struct Turn {
    pub(in crate::sessions) user: String,
    pub(in crate::sessions) attachments: Vec<String>,
    answer: Option<String>,
    errors: Vec<String>,
    status: Option<String>,
}

pub fn cut(text: &str, max: usize) -> String {
    let text = text.trim();
    if text.chars().count() <= max {
        return text.to_string();
    }
    let kept: String = text.chars().take(max).collect();
    format!("{kept}\n[... cut ...]")
}

fn quote(text: &str) -> String {
    let safe = cut(text, MAX_MESSAGE).replace(CLOSE_TAG, "</earlier_work>");
    format!("{OPEN_TAG}\n{safe}\n{CLOSE_TAG}")
}

pub fn parse(events: &[Value]) -> (Vec<Turn>, Option<String>) {
    let mut turns: Vec<Turn> = Vec::new();
    let mut pending: Option<(String, String)> = None;
    for ev in events {
        let text = |key: &str| ev[key].as_str().unwrap_or("").to_string();
        match ev["type"].as_str().unwrap_or("") {
            "user_message" => {
                let attachments = ev["attachments"]
                    .as_array()
                    .map(|list| list.iter().map(|a| format!("{}: {}", a["name"].as_str().unwrap_or("file"), a["path"].as_str().unwrap_or("?"))).collect())
                    .unwrap_or_default();
                turns.push(Turn { user: text("text"), attachments, ..Turn::default() })
            }
            "assistant_message" => {
                if let Some(t) = turns.last_mut() {
                    t.answer = Some(text("text"));
                }
            }
            "error" => {
                if let Some(t) = turns.last_mut() {
                    t.errors.push(text("message"));
                }
            }
            "turn_completed" => {
                if let Some(t) = turns.last_mut() {
                    t.status = Some(ev["status"].as_str().unwrap_or("completed").to_string());
                }
                pending = None;
            }
            "approval_request" => {
                let what = [text("title"), text("detail")].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join(": ");
                pending = Some((text("requestId"), what));
            }
            "approval_resolved" if pending.as_ref().is_some_and(|(id, _)| ev["requestId"].as_str() == Some(id)) => {
                pending = None;
            }
            _ => {}
        }
    }
    (turns, pending.map(|(_, what)| what))
}

pub fn render_turn(n: usize, turn: &Turn) -> String {
    let mut out = format!("### Turn {n}\n");
    if n > 1 {
        out.push_str(&format!("User:\n{}\n", cut(&turn.user, MAX_MESSAGE)));
        out.push_str(&render_attachments(&turn.attachments));
    } else {
        out.push_str("User: the original task above.\n");
    }
    match &turn.answer {
        Some(a) if !a.trim().is_empty() => out.push_str(&format!("Final answer:\n{}\n", quote(a))),
        _ => out.push_str("No final answer.\n"),
    }
    match turn.status.as_deref() {
        Some("completed") | None => {}
        Some(status) => out.push_str(&format!("This turn ended: {status}.\n")),
    }
    for e in &turn.errors {
        out.push_str(&format!("Error: {}\n", cut(e, MAX_ERROR)));
    }
    out
}

pub fn render_attachments(attachments: &[String]) -> String {
    if attachments.is_empty() {
        return String::new();
    }
    let mut out = String::from("Attached files:\n");
    for a in attachments.iter().take(MAX_FILES) {
        out.push_str(&format!("- {}\n", cut(a, 300)));
    }
    out
}

pub fn render_files(changes: Option<&Value>) -> String {
    let mut out = String::from("## Files changed so far\n");
    let files = changes.and_then(|c| c["files"].as_array());
    match files {
        None => out.push_str("Unknown: the folder is not a git repository.\n"),
        Some(files) if files.is_empty() => out.push_str("None (no uncommitted changes against HEAD).\n"),
        Some(files) => {
            out.push_str("Uncommitted, against HEAD:\n");
            for f in files.iter().take(MAX_FILES) {
                let path = cut(f["path"].as_str().unwrap_or("?"), 160);
                if f["untracked"].as_bool().unwrap_or(false) {
                    out.push_str(&format!("- {path} (new)\n"));
                } else if f["added"].is_null() && f["removed"].is_null() {
                    out.push_str(&format!("- {path} (binary)\n"));
                } else {
                    out.push_str(&format!("- {path} (+{} -{})\n", f["added"].as_u64().unwrap_or(0), f["removed"].as_u64().unwrap_or(0)));
                }
            }
            if files.len() > MAX_FILES {
                out.push_str(&format!("- and {} more\n", files.len() - MAX_FILES));
            }
        }
    }
    out
}

pub fn render_unresolved(last: Option<&Turn>, pending: Option<&str>) -> String {
    let mut lines = Vec::new();
    if let Some(what) = pending {
        lines.push(format!("- An approval was still pending: {}", cut(what, MAX_ERROR)));
    }
    if let Some(t) = last {
        let error = t.errors.last().map(|e| format!(" Error: {}", cut(e, MAX_ERROR))).unwrap_or_default();
        match t.status.as_deref() {
            None => lines.push(format!("- The last turn never finished.{error}")),
            Some("completed") => {}
            Some(status) => lines.push(format!("- The last turn ended {status}.{error}")),
        }
    }
    if lines.is_empty() {
        return String::new();
    }
    format!("## Unresolved\n{}\n", lines.join("\n"))
}
