use serde_json::{json, Map, Value};

use crate::platform::clock::now_ms;
use crate::sessions::domain::approvals::clip;

const KEEP: [&str; 5] = ["requestId", "kind", "title", "detail", "questions"];

pub fn track(waiting: &mut Vec<Value>, event: &Value) -> bool {
    match event["type"].as_str() {
        Some("approval_request") => {
            let Some(id) = event["requestId"].as_str() else { return false };
            if waiting.iter().any(|w| w["requestId"] == id) {
                return false;
            }
            let mut entry = Map::new();
            for key in KEEP {
                let value = match &event[key] {
                    Value::String(text) => json!(clip(text)),
                    Value::Null => continue,
                    other => other.clone(),
                };
                entry.insert(key.into(), value);
            }
            entry.insert("at".into(), json!(event["at"].as_u64().unwrap_or_else(now_ms)));
            waiting.push(Value::Object(entry));
            true
        }
        Some("approval_resolved") => {
            let before = waiting.len();
            waiting.retain(|w| w["requestId"] != event["requestId"]);
            before != waiting.len()
        }
        Some("turn_completed") | Some("turn_started") => {
            let had = !waiting.is_empty();
            waiting.clear();
            had
        }
        _ => false,
    }
}

pub fn rebuild(status: &str, kept: Vec<Value>, events: &[Value]) -> Vec<Value> {
    if status != "needs_approval" {
        return Vec::new();
    }
    if !kept.is_empty() {
        return kept;
    }
    let start = events.iter().rposition(|e| e["type"] == "turn_started").unwrap_or(0);
    let mut waiting = Vec::new();
    for event in &events[start..] {
        track(&mut waiting, event);
    }
    waiting
}

pub fn crew_link() -> Option<String> {
    crate::platform::web_origins::allowed_origins().into_iter().find(|o| o.starts_with("https://")).map(|o| format!("{o}/#/approvals"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sessions::domain::approvals::TEXT_MAX;

    #[test]
    fn a_request_waits_until_answered_or_its_turn_ends() {
        let mut w = Vec::new();
        assert!(track(&mut w, &json!({ "type": "approval_request", "requestId": "r1", "kind": "command", "title": "ls", "detail": "", "at": 5 })));
        assert!(!track(&mut w, &json!({ "type": "approval_request", "requestId": "r1", "kind": "command", "title": "ls" })));
        assert!(track(
            &mut w,
            &json!({ "type": "approval_request", "requestId": "r2", "kind": "question", "title": "Which?", "questions": [{ "question": "Which?" }] })
        ));
        assert_eq!(w.len(), 2);
        assert_eq!(w[0], json!({ "requestId": "r1", "kind": "command", "title": "ls", "detail": "", "at": 5 }));
        assert_eq!(w[1]["questions"][0]["question"], "Which?");
        assert!(track(&mut w, &json!({ "type": "approval_resolved", "requestId": "r1", "decision": "allow" })));
        assert_eq!(w.len(), 1);
        assert!(!track(&mut w, &json!({ "type": "assistant_message", "text": "hi" })));
        assert!(track(&mut w, &json!({ "type": "turn_completed", "status": "interrupted" })));
        assert!(w.is_empty());
    }

    #[test]
    fn a_long_title_is_clipped() {
        let mut w = Vec::new();
        track(&mut w, &json!({ "type": "approval_request", "requestId": "r", "title": "x".repeat(5_000) }));
        assert_eq!(w[0]["title"].as_str().unwrap().chars().count(), TEXT_MAX + 1);
    }

    #[test]
    fn rebuilt_from_the_log_for_a_session_saved_without_it() {
        let events = vec![
            json!({ "type": "turn_started" }),
            json!({ "type": "approval_request", "requestId": "old" }),
            json!({ "type": "turn_completed", "status": "completed" }),
            json!({ "type": "turn_started" }),
            json!({ "type": "approval_request", "requestId": "a", "title": "aws configure list-profiles", "at": 9 }),
        ];
        let w = rebuild("needs_approval", Vec::new(), &events);
        assert_eq!(w.len(), 1);
        assert_eq!(w[0]["requestId"], "a");
        assert!(rebuild("idle", vec![json!({ "requestId": "a" })], &events).is_empty());
        let kept = vec![json!({ "requestId": "a", "notifiedAt": 1 })];
        assert_eq!(rebuild("needs_approval", kept.clone(), &events), kept);
    }
}
