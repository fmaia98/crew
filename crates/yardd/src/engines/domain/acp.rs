use std::collections::HashSet;

use serde_json::{json, Value};

const MAX_OUTPUT: usize = 50_000;

pub const AGY_APP_DATA_DIR: &str = "antigravity-acp";

pub const AGY_SSH_CONNECTION: &str = "127.0.0.1 0 127.0.0.1 0";

pub fn wanted_modes(engine: &str, permission: &str) -> &'static [&'static str] {
    match (engine, permission) {
        ("gemini", "plan") => &["plan", "default"],
        ("gemini", "full") => &["yolo"],
        ("gemini", "acceptEdits") => &["auto_edit"],
        ("gemini", _) => &["default"],
        ("antigravity", "plan") => &["plan", "default"],
        ("antigravity", "acceptEdits") => &["accept-edits", "default"],
        ("antigravity", _) => &["default"],
        (_, "plan") => &["plan"],
        (_, "full") => &["bypassPermissions", "build", "default"],
        (_, "acceptEdits") => &["acceptEdits", "build", "default"],
        _ => &["build", "default"],
    }
}

#[derive(Default)]
pub struct Stream {
    pub(in crate::engines) text: Option<(String, String)>,
    pub(in crate::engines) thought: Option<(String, String)>,
    pub(in crate::engines) n: u64,
    pub(in crate::engines) started: HashSet<String>,
    pub(in crate::engines) done: HashSet<String>,
    pub(in crate::engines) diffs: HashSet<String>,
    pub(in crate::engines) loading: bool,
}

pub fn key(engine: &str, account: &str) -> String {
    format!("{engine}/{account}")
}

pub fn error_text(e: &Value) -> String {
    let message = e["message"].as_str().map(str::to_string).unwrap_or_else(|| e.to_string());
    match e["data"].as_str().filter(|d| !d.is_empty()) {
        Some(data) => format!("{message} ({data})"),
        None => message,
    }
}

pub fn policy(permission: &str, kind: &str) -> Option<&'static str> {
    match (permission, kind) {
        ("full", _) => Some("allow"),
        ("acceptEdits", "edit") => Some("allow"),
        ("plan", "edit") => Some("deny"),
        _ => None,
    }
}

pub fn answer(options: &[Value], decision: &str) -> Value {
    let kinds: &[&str] = match decision {
        "allow" => &["allow_once", "allow_always"],
        "allow_always" => &["allow_always", "allow_once"],
        _ => &["reject_once", "reject_always"],
    };
    for kind in kinds {
        if let Some(id) = options.iter().find(|o| o["kind"] == *kind).and_then(|o| o["optionId"].as_str()) {
            return json!({ "outcome": "selected", "optionId": id });
        }
    }
    json!({ "outcome": "cancelled" })
}

pub fn question_of(engine: &str, call: &Value) -> Option<String> {
    if engine != "antigravity" || !call["toolCallId"].as_str().is_some_and(|t| t.starts_with("interaction_")) {
        return None;
    }
    Some(call["title"].as_str().map(str::trim).filter(|t| !t.is_empty()).unwrap_or("Choose an option.").to_string())
}

pub fn choice_label(option: &Value) -> &str {
    option["name"].as_str().map(str::trim).filter(|n| !n.is_empty()).or(option["optionId"].as_str()).unwrap_or("")
}

pub fn chosen(options: &[Value], given: Option<&str>) -> Value {
    let pick = given.and_then(|g| options.iter().find(|o| choice_label(o) == g || o["optionId"] == g));
    match pick.and_then(|o| o["optionId"].as_str()) {
        Some(id) => json!({ "outcome": "selected", "optionId": id }),
        None => json!({ "outcome": "cancelled" }),
    }
}

pub fn describe(call: &Value, cwd: &str) -> (&'static str, &'static str, String) {
    let title = call["title"].as_str().unwrap_or("").to_string();
    let path = call["locations"][0]["path"].as_str().map(|p| relative(p, cwd));
    let input = &call["rawInput"];
    match call["kind"].as_str().unwrap_or("other") {
        "execute" => {
            let command = match &input["command"] {
                Value::String(s) => s.clone(),
                Value::Array(parts) => parts.iter().filter_map(|p| p.as_str()).collect::<Vec<_>>().join(" "),
                _ => title,
            };
            ("command", "Ran", command)
        }
        "read" => ("read", "Read", path.unwrap_or(title)),
        "edit" | "delete" | "move" => ("edit", "Edited", path.unwrap_or(title)),
        "search" => ("search", "Searched", title),
        "fetch" => ("other", "Fetched", title),
        _ => ("other", "Called", title),
    }
}

pub fn output_text(u: &Value) -> Value {
    let mut parts: Vec<String> = u["content"]
        .as_array()
        .map(|l| l.iter().filter(|c| c["type"] == "content").filter_map(|c| c["content"]["text"].as_str().map(str::to_string)).collect())
        .unwrap_or_default();
    if parts.is_empty() {
        match &u["rawOutput"] {
            Value::String(s) => parts.push(s.clone()),
            o if o["output"].is_string() => parts.push(o["output"].as_str().unwrap_or("").to_string()),
            _ => {}
        }
    }
    if parts.is_empty() {
        return Value::Null;
    }
    let text = parts.join("\n");
    if text.len() <= MAX_OUTPUT {
        return json!(text);
    }
    let mut cut = MAX_OUTPUT;
    while !text.is_char_boundary(cut) {
        cut -= 1;
    }
    json!(format!("{}\n[... cut ...]", &text[..cut]))
}

pub fn relative(path: &str, cwd: &str) -> String {
    let prefix = format!("{}/", cwd.trim_end_matches('/'));
    path.strip_prefix(&prefix).unwrap_or(path).to_string()
}

pub fn replace_patch(old: &str, new: &str) -> String {
    let a: Vec<&str> = old.split('\n').collect();
    let b: Vec<&str> = new.split('\n').collect();
    let mut start = 0;
    while start < a.len() && start < b.len() && a[start] == b[start] {
        start += 1;
    }
    let (mut end_a, mut end_b) = (a.len(), b.len());
    while end_a > start && end_b > start && a[end_a - 1] == b[end_b - 1] {
        end_a -= 1;
        end_b -= 1;
    }
    let mut out: Vec<String> = Vec::new();
    out.extend(a[start.saturating_sub(2)..start].iter().map(|l| format!(" {l}")));
    out.extend(a[start..end_a].iter().take(200).map(|l| format!("-{l}")));
    out.extend(b[start..end_b].iter().take(200).map(|l| format!("+{l}")));
    out.extend(a[end_a..(end_a + 2).min(a.len())].iter().map(|l| format!(" {l}")));
    out.join("\n")
}

pub fn is_method_not_found(err: &anyhow::Error) -> bool {
    let msg = format!("{err:#}");
    msg.contains("Method not found") || msg.contains("unknown method") || msg.contains("-32601")
}

pub fn rebuild_stream(events: &[Value], acp_sid: &str) -> Stream {
    let start = events.iter().rposition(|e| e["type"] == "turn_started").unwrap_or(0);
    let mut s = Stream::default();
    let mut texts: Vec<(String, String)> = Vec::new();
    let mut thoughts: Vec<(String, String)> = Vec::new();
    let number = |id: &str, kind: char| -> Option<u64> { id.strip_prefix(acp_sid)?.strip_prefix('-')?.strip_prefix(kind)?.parse().ok() };
    for e in &events[start..] {
        let id = e["itemId"].as_str().unwrap_or("").to_string();
        if let Some(n) = number(&id, 't').or_else(|| number(&id, 'r')) {
            s.n = s.n.max(n);
        }
        let text = e["text"].as_str().unwrap_or("");
        match e["type"].as_str().unwrap_or("") {
            "assistant_delta" => match texts.iter_mut().find(|(i, _)| *i == id) {
                Some((_, acc)) => acc.push_str(text),
                None => texts.push((id, text.to_string())),
            },
            "assistant_message" => texts.retain(|(i, _)| *i != id),
            "reasoning_delta" => match thoughts.iter_mut().find(|(i, _)| *i == id) {
                Some((_, acc)) => acc.push_str(text),
                None => thoughts.push((id, text.to_string())),
            },
            "reasoning" => thoughts.retain(|(i, _)| *i != id),
            "tool_started" => {
                s.started.insert(id);
            }
            "tool_completed" => {
                s.done.insert(id);
            }
            "file_change" => {
                if let Some(call) = id.strip_suffix("-diff") {
                    s.diffs.insert(call.to_string());
                }
            }
            _ => {}
        }
    }
    s.text = texts.pop();
    s.thought = thoughts.pop();
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answers_pick_the_offered_option_or_cancel() {
        let options = vec![
            json!({ "optionId": "once", "kind": "allow_once" }),
            json!({ "optionId": "always", "kind": "allow_always" }),
            json!({ "optionId": "reject", "kind": "reject_once" }),
        ];
        assert_eq!(answer(&options, "allow"), json!({ "outcome": "selected", "optionId": "once" }));
        assert_eq!(answer(&options, "allow_always"), json!({ "outcome": "selected", "optionId": "always" }));
        assert_eq!(answer(&options, "deny"), json!({ "outcome": "selected", "optionId": "reject" }));
        assert_eq!(answer(&options[..2], "deny"), json!({ "outcome": "cancelled" }));
    }

    #[test]
    fn the_permission_mode_answers_what_it_covers() {
        assert_eq!(policy("full", "command"), Some("allow"));
        assert_eq!(policy("acceptEdits", "edit"), Some("allow"));
        assert_eq!(policy("acceptEdits", "command"), None);
        assert_eq!(policy("plan", "edit"), Some("deny"));
        assert_eq!(policy("plan", "command"), None);
        assert_eq!(policy("ask", "edit"), None);
    }

    #[test]
    fn tool_calls_read_like_the_other_engines() {
        let cwd = "/w/p";
        let run = json!({ "kind": "execute", "title": "bash", "rawInput": { "command": "ls -la" } });
        assert_eq!(describe(&run, cwd), ("command", "Ran", "ls -la".to_string()));
        let edit = json!({ "kind": "edit", "title": "Edit", "locations": [{ "path": "/w/p/src/a.rs" }] });
        assert_eq!(describe(&edit, cwd), ("edit", "Edited", "src/a.rs".to_string()));
        assert_eq!(describe(&json!({ "kind": "think", "title": "todo" }), cwd), ("other", "Called", "todo".to_string()));
    }

    #[test]
    fn antigravity_modes_are_its_own() {
        assert_eq!(wanted_modes("antigravity", "plan"), ["plan", "default"]);
        assert_eq!(wanted_modes("antigravity", "acceptEdits"), ["accept-edits", "default"]);
        assert_eq!(wanted_modes("antigravity", "full"), ["default"]);
        assert_eq!(policy("full", "command"), Some("allow"));
        assert_eq!(wanted_modes("antigravity", "ask"), ["default"]);
        assert_eq!(wanted_modes("gemini", "full"), ["yolo"]);
        assert_eq!(wanted_modes("grok", "full"), ["bypassPermissions", "build", "default"]);
    }

    #[test]
    fn an_antigravity_question_is_answered_with_the_chosen_option() {
        let call = json!({ "toolCallId": "interaction_7", "title": "Which file?" });
        assert_eq!(question_of("antigravity", &call).as_deref(), Some("Which file?"));
        assert_eq!(question_of("gemini", &call), None);
        assert_eq!(question_of("antigravity", &json!({ "toolCallId": "call_1", "title": "Run ls?" })), None);
        let options =
            vec![json!({ "optionId": "o1", "name": "a.rs", "kind": "allow_once" }), json!({ "optionId": "o2", "name": "b.rs", "kind": "allow_once" })];
        assert_eq!(chosen(&options, Some("b.rs")), json!({ "outcome": "selected", "optionId": "o2" }));
        assert_eq!(chosen(&options, Some("something else")), json!({ "outcome": "cancelled" }));
        assert_eq!(chosen(&options, None), json!({ "outcome": "cancelled" }));
    }

    #[test]
    fn a_patch_keeps_two_lines_of_context() {
        let old = "a\nb\nc\nd\ne\nf";
        let new = "a\nb\nc\nD\ne\nf";
        assert_eq!(replace_patch(old, new), " b\n c\n-d\n+D\n e\n f");
    }
}
