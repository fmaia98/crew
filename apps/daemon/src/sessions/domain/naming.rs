use serde_json::Value;

use crate::sessions::domain::meta::Meta;

const NAME_AFTER: [usize; 2] = [1, 3];

pub const TITLE_MAX: usize = 60;

const TRANSCRIPT_BYTES: usize = 6000;

const MESSAGE_CHARS: usize = 900;

pub fn may_name(meta: &Meta) -> bool {
    matches!(meta.title_source.as_deref(), None | Some("auto"))
        && meta.automation.is_none()
        && (meta.parent.is_none() || meta.kind.as_deref() == Some("linked"))
        && meta.handoff_from.is_none()
}

pub fn due(meta: &Meta, completed_turns: usize) -> bool {
    let never_named = meta.title_source.is_none();
    (never_named || NAME_AFTER.contains(&completed_turns)) && due_at_start(meta)
}

pub fn due_at_start(meta: &Meta) -> bool {
    may_name(meta) && !crate::shared::private_ids::internal(&meta.id)
}

pub fn transcript(events: &[Value]) -> String {
    let lines: Vec<String> = events
        .iter()
        .filter_map(|e| {
            let who = match e["type"].as_str()? {
                "user_message" => "User",
                "assistant_message" => "Assistant",
                _ => return None,
            };
            let text = e["text"].as_str()?.trim();
            (!text.is_empty()).then(|| format!("{who}: {}", cut(text, MESSAGE_CHARS)))
        })
        .collect();
    let Some(first) = lines.first() else { return String::new() };
    let mut tail: Vec<&String> = Vec::new();
    let mut used = first.len();
    for line in lines[1..].iter().rev() {
        if used + line.len() + 1 > TRANSCRIPT_BYTES {
            break;
        }
        used += line.len() + 1;
        tail.push(line);
    }
    tail.reverse();
    let skipped = lines.len() - 1 - tail.len();
    let mut out = first.clone();
    if skipped > 0 {
        out.push_str(&format!("\n[{skipped} earlier messages left out]"));
    }
    for line in tail {
        out.push('\n');
        out.push_str(line);
    }
    out
}

fn cut(text: &str, chars: usize) -> String {
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= chars {
        return flat;
    }
    format!("{}…", flat.chars().take(chars).collect::<String>())
}

pub fn clean(raw: &str) -> Option<String> {
    let line = raw.lines().map(str::trim).find(|l| !l.is_empty())?;
    let mut t = line.trim_start_matches(['#', '*', '-', '>', ' ']).to_string();
    for prefix in ["title:", "session title:", "name:"] {
        if t.to_lowercase().starts_with(prefix) {
            t = t[prefix.len()..].to_string();
        }
    }
    let t = t.split_whitespace().collect::<Vec<_>>().join(" ");
    let t = t.trim_matches(|c: char| matches!(c, '"' | '\'' | '`' | '*' | '“' | '”' | '‘' | '’') || c.is_whitespace());
    let t = t.trim_end_matches(['.', '!', ':', ';', ',']).trim();
    if t.is_empty() || t.chars().any(char::is_control) || t.split_whitespace().count() > 12 {
        return None;
    }
    if t.chars().count() <= TITLE_MAX {
        return Some(t.to_string());
    }
    let mut out = String::new();
    for word in t.split_whitespace() {
        if out.chars().count() + word.chars().count() + 1 > TITLE_MAX {
            break;
        }
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(word);
    }
    (!out.is_empty()).then_some(out)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn answers_become_plain_short_titles() {
        assert_eq!(clean("Fix sidebar group overflow on mobile").as_deref(), Some("Fix sidebar group overflow on mobile"));
        assert_eq!(clean("\n\"Fix sidebar overflow.\"\n").as_deref(), Some("Fix sidebar overflow"));
        assert_eq!(clean("Title: **Auto-name sessions**").as_deref(), Some("Auto-name sessions"));
        assert_eq!(clean("# Session naming\nmore text").as_deref(), Some("Session naming"));
        assert_eq!(clean("   "), None);
        assert_eq!(clean("this answer rambles on far too long to ever be a title anyone wants in a list"), None);
        let long = clean("Investigate intermittent websocket reconnection failures in hub").unwrap();
        assert!(long.chars().count() <= TITLE_MAX && !long.ends_with(' '), "{long}");
    }

    #[test]
    fn the_transcript_keeps_the_task_and_the_latest_messages() {
        let mut events = vec![json!({ "type": "user_message", "text": "the task" })];
        for i in 0..40 {
            events.push(json!({ "type": "assistant_message", "text": format!("answer {i} {}", "x".repeat(400)) }));
            events.push(json!({ "type": "tool_started", "title": "ignored" }));
        }
        let t = transcript(&events);
        assert!(t.starts_with("User: the task\n["), "{t}");
        assert!(t.contains("answer 39") && !t.contains("answer 0 ") && !t.contains("ignored"));
        assert!(t.len() <= TRANSCRIPT_BYTES + 100);
        assert_eq!(transcript(&[json!({ "type": "tool_started" })]), "");
    }

    #[test]
    fn only_prompt_and_generated_titles_are_replaced() {
        let meta = |extra: Value| -> Meta {
            let mut m = json!({ "id": "s1", "title": "t", "engine": "codex", "model": "m", "effort": "low", "cwd": "/w",
                "status": "idle", "host": "local", "branch": null, "repo": null, "createdAt": 0, "updatedAt": 0 });
            m.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
            serde_json::from_value(m).unwrap()
        };
        assert!(due(&meta(json!({})), 1));
        assert!(due(&meta(json!({})), 2));
        assert!(due(&meta(json!({})), 7));
        assert!(due(&meta(json!({ "titleSource": "auto" })), 1));
        assert!(!due(&meta(json!({ "titleSource": "auto" })), 2));
        assert!(due(&meta(json!({ "titleSource": "auto" })), 3));
        assert!(!due(&meta(json!({ "titleSource": "auto" })), 4));
        assert!(due_at_start(&meta(json!({}))));
        assert!(!due_at_start(&meta(json!({ "titleSource": "user" }))));
        assert!(!due_at_start(&meta(json!({ "automation": "a1" }))));
        assert!(!due(&meta(json!({ "titleSource": "user" })), 1));
        assert!(!due(&meta(json!({ "automation": "a1" })), 1));
        assert!(!due(&meta(json!({ "parent": "s0" })), 1));
        assert!(!due(&meta(json!({ "id": "private-name-1" })), 1));
    }
}
