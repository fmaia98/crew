use std::collections::HashSet;
use std::sync::Mutex;

use serde_json::Value;

pub fn pick_model(models: &Value, used: Option<&str>) -> (String, String) {
    let list = models.as_array().cloned().unwrap_or_default();
    let found = used.and_then(|u| list.iter().find(|m| m["id"].as_str().is_some_and(|id| u == id || u.starts_with(&format!("{id}-")))));
    let m = found.or(list.first());
    let id = m.and_then(|m| m["id"].as_str()).unwrap_or("claude-opus-5-5");
    let effort = m.and_then(|m| m["defaultEffort"].as_str()).unwrap_or("high");
    (id.to_string(), effort.to_string())
}

static IMPORTING: Mutex<Option<HashSet<String>>> = Mutex::new(None);

pub struct Importing(String);

impl Importing {
    pub(in crate::sessions) fn claim(id: &str) -> Option<Importing> {
        let mut set = IMPORTING.lock().unwrap();
        set.get_or_insert_with(HashSet::new).insert(id.to_string()).then(|| Importing(id.to_string()))
    }
}

impl Drop for Importing {
    fn drop(&mut self) {
        if let Some(set) = IMPORTING.lock().unwrap().as_mut() {
            set.remove(&self.0);
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn models() -> Value {
        json!([
            { "id": "claude-opus-5-5", "defaultEffort": "high" },
            { "id": "claude-sonnet-5-5", "defaultEffort": "medium" },
            { "id": "claude-haiku-5-5", "defaultEffort": "medium" },
        ])
    }

    #[test]
    fn an_import_keeps_the_model_the_session_last_used() {
        assert_eq!(pick_model(&models(), Some("claude-haiku-5-5")), ("claude-haiku-5-5".into(), "medium".into()));
        assert_eq!(pick_model(&models(), Some("claude-sonnet-5-5-20261101")), ("claude-sonnet-5-5".into(), "medium".into()));
    }

    #[test]
    fn an_unknown_or_missing_model_falls_back_to_the_first() {
        assert_eq!(pick_model(&models(), Some("claude-legacy-3")), ("claude-opus-5-5".into(), "high".into()));
        assert_eq!(pick_model(&models(), None), ("claude-opus-5-5".into(), "high".into()));
        assert_eq!(pick_model(&models(), Some("claude-haiku-5-55")), ("claude-opus-5-5".into(), "high".into()));
    }
}
