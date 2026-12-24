use std::collections::HashMap;

use serde_json::{json, Value};

use crate::app::App;
use crate::artifacts::domain::todo::{reconcile, summary};

pub fn publish(app: &App, sid: &str, source: &str, entries: &Value) {
    let Some(entries) = entries.as_array() else {
        return;
    };
    let mut occurrences = HashMap::new();
    let items: Vec<Value> = entries
        .iter()
        .filter_map(|entry| {
            let text = entry["step"].as_str().or_else(|| entry["content"].as_str())?.trim();
            let status = match entry["status"].as_str()? {
                "pending" => "pending",
                "inProgress" | "in_progress" => "in_progress",
                "completed" => "done",
                "blocked" => "blocked",
                _ => return None,
            };
            if text.is_empty() {
                return None;
            }
            let occurrence = occurrences.entry(text).or_insert(0);
            let id = format!("{}:{text}", *occurrence);
            *occurrence += 1;
            let mut item = json!({ "id": id, "text": text, "status": status });
            if let Some(detail) = entry["reason"].as_str().or_else(|| entry["activeForm"].as_str().filter(|_| status == "in_progress")) {
                item["detail"] = json!(detail);
            }
            Some(item)
        })
        .collect();
    let draft = json!({
        "id": "plan", "kind": "todo", "title": "Plan", "source": source,
        "summary": summary(&items), "data": { "items": items, "engineItems": items },
    });
    if let Err(error) = crate::artifacts::application::artifacts::publish_with(app, sid, draft, reconcile) {
        eprintln!("yardd: cannot save plan for {sid}: {error:#}");
    }
}
