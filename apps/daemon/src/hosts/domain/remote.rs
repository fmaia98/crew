use std::collections::HashMap;

use anyhow::{bail, Result};
use serde_json::{json, Value};

use crate::shared::host_ref::SEP;

pub fn check_destination(dest: &str) -> Result<()> {
    if dest.is_empty() {
        bail!("an SSH host needs a destination, such as devbox or user@100.x.y.z");
    }
    if dest.starts_with('-') {
        bail!("the SSH destination cannot start with `-`");
    }
    if dest.len() > 255 || dest.chars().any(|c| c.is_whitespace() || c.is_control()) {
        bail!("the SSH destination cannot contain spaces");
    }
    Ok(())
}

pub fn remember_label(labels: &mut HashMap<String, (String, Option<String>)>, session: &Value) {
    if let Some(id) = session["id"].as_str() {
        labels.insert(id.into(), (crate::shared::text::line(session["title"].as_str().unwrap_or(""), 70), session["agent"].as_str().map(str::to_owned)));
    }
}

pub fn error_for(host: &str, op: &Value, why: &anyhow::Error) -> String {
    let mut reply = crate::shared::replies::error_value(op, why);
    reply["hostId"] = json!(host);
    reply.to_string()
}

pub fn agent_ref(msg: &Value) -> Option<&str> {
    let op = msg["op"].as_str()?;
    let slot = match op {
        "agent.ask" | "agent.seen" => &msg["agentId"],
        "agent.delete" | "agent.request" => &msg["id"],
        "agent.save" => &msg["agent"]["id"],
        _ if op.starts_with("slack.app.") || op == "slack.grant" => &msg["agentId"],
        _ => return None,
    };
    slot.as_str()
}

pub fn strip(slot: &mut Value) {
    if let Some((_, rest)) = slot.as_str().and_then(|s| s.split_once(SEP)) {
        *slot = Value::String(rest.to_string());
    }
}

pub fn prefix(host: &str, obj: &mut Value, key: &str) {
    if let Some(slot) = obj.get_mut(key) {
        if let Some(id) = slot.as_str() {
            *slot = Value::String(format!("{host}{SEP}{id}"));
        }
    }
}

pub fn prefixed_agent(host: &str, agent: &Value) -> Value {
    let mut a = agent.clone();
    prefix(host, &mut a, "id");
    prefix(host, &mut a, "chat");
    if let Some(list) = a.get_mut("previous").and_then(Value::as_array_mut) {
        for p in list {
            if let Some(id) = p.as_str() {
                *p = Value::String(format!("{host}{SEP}{id}"));
            }
        }
    }
    if let Some(o) = a.as_object_mut() {
        o.insert("host".into(), json!(host));
        o.remove("hub");
        o.remove("hosted");
        o.remove("seed");
        o.remove("transfer");
        o.remove("leaving");
    }
    a
}

pub fn rewrite_session(host: &str, s: &mut Value) {
    prefix(host, s, "id");
    prefix(host, s, "parent");
    if let Some(obj) = s.as_object_mut() {
        obj.insert("host".into(), json!(host));
    }
}

pub fn rewrite_event(host: &str, ev: &mut Value) {
    if ev["type"] == "note" {
        prefix(host, ev, "session");
    } else if ev["type"] == "artifact" {
        prefix(host, &mut ev["artifact"], "sessionId");
    }
}

pub fn rewrite_stats(host: &str, name: &str, stats: &mut Value) {
    let Some(obj) = stats.as_object_mut() else { return };
    obj.insert("id".into(), json!(host));
    obj.insert("name".into(), json!(name));
    for list in ["sessions", "queued", "stalled"] {
        if let Some(items) = obj.get_mut(list).and_then(Value::as_array_mut) {
            for item in items {
                prefix(host, item, "id");
            }
        }
    }
    if let Some(ep) = obj.get_mut("episode") {
        rewrite_episode(host, ep);
    }
    if let Some(list) = obj.get_mut("episodes").and_then(Value::as_array_mut) {
        for ep in list {
            rewrite_episode(host, ep);
        }
    }
}

pub fn rewrite_episode(host: &str, ep: &mut Value) {
    if let Some(list) = ep.get_mut("top").and_then(|t| t.get_mut("sessions")).and_then(Value::as_array_mut) {
        for s in list {
            prefix(host, s, "id");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn destinations_that_look_like_options_are_refused() {
        assert!(check_destination("-oProxyCommand=evil").is_err());
        assert!(check_destination("devbox -v").is_err());
        assert!(check_destination("user@100.64.0.1").is_ok());
    }
}
