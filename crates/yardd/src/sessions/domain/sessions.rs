use serde_json::{json, Value};

pub enum Taken {
    Done,
    Deliver,
    Run(String, Vec<Value>),
}

pub fn item(text: &str, attachments: &[Value], origin: Option<&Value>) -> Value {
    let mut item = json!({ "text": text, "attachments": attachments });
    if crate::sessions::domain::origins::is_tagged(origin) {
        item["origin"] = origin.cloned().unwrap_or_default();
    }
    item
}

pub fn user_message(text: &str, attachments: &[Value], origin: Option<&Value>) -> Value {
    let mut ev = json!({ "type": "user_message", "text": text });
    if !attachments.is_empty() {
        ev["attachments"] = json!(attachments);
    }
    if crate::sessions::domain::origins::is_tagged(origin) {
        ev["origin"] = origin.cloned().unwrap_or_default();
    }
    ev
}

pub fn combine(items: &[Value]) -> (String, Vec<Value>) {
    let text = items.iter().filter_map(|i| i["text"].as_str()).filter(|t| !t.is_empty()).collect::<Vec<_>>().join("\n\n");
    let attachments = items.iter().flat_map(|i| i["attachments"].as_array().cloned().unwrap_or_default()).collect();
    (text, attachments)
}
