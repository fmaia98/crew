use serde_json::{json, Value};

pub fn error_value(msg: &Value, e: &anyhow::Error) -> Value {
    let mut reply = json!({ "op": "error", "message": format!("{e:#}"), "for": msg["op"] });
    if let Some(code) = crate::shared::refusal::refusal_code(e) {
        reply["code"] = json!(code);
    }
    if matches!(msg["op"].as_str(), Some("term.open" | "term.new")) {
        reply["sessionId"] = msg["sessionId"].clone();
    }
    if matches!(msg["op"].as_str(), Some("mcp.status" | "mcp.reconnect")) {
        reply["engine"] = msg["engine"].clone();
        reply["account"] = msg["account"].clone();
    }
    if !msg["ref"].is_null() {
        reply["ref"] = msg["ref"].clone();
    }
    reply
}
