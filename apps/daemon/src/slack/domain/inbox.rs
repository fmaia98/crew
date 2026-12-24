use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Default, Clone)]
pub struct Progress {
    pub(in crate::slack) running: bool,
    pub(in crate::slack) first: bool,
    pub(in crate::slack) seen: bool,
    pub(in crate::slack) done: usize,
    pub(in crate::slack) total: usize,
    pub(in crate::slack) current: String,
    pub(in crate::slack) error: Option<String>,
    pub(in crate::slack) channels: Vec<String>,
}

impl Progress {
    pub(in crate::slack) fn view(&self) -> Value {
        json!({ "running": self.running, "first": self.first, "seen": self.seen, "done": self.done, "total": self.total, "current": self.current, "error": self.error, "channels": self.channels })
    }
}

pub fn stored_file(f: &Value) -> Value {
    let url = f["permalink"].as_str().filter(|u| u.starts_with("https://") && u.len() <= 500).unwrap_or("");
    let preview = ["thumb_720", "thumb_480", "thumb_360", "thumb_video"].iter().find_map(|k| f[*k].as_str()).unwrap_or("");
    json!({
        "id": f["id"].as_str().unwrap_or(""),
        "name": f["name"].as_str().filter(|name| !name.is_empty()).or(f["title"].as_str().filter(|title| !title.is_empty())).unwrap_or("Shared file"),
        "url": url,
        "kind": f["mimetype"].as_str().unwrap_or(""),
        "size": f["size"].as_u64().unwrap_or(0),
        "private": f["url_private_download"].as_str().or(f["url_private"].as_str()).unwrap_or(""),
        "preview": preview,
        "external": f["is_external"] == true || f["mode"] == "external",
        "w": f["original_w"].as_u64().or(f["thumb_video_w"].as_u64()).unwrap_or(0),
        "h": f["original_h"].as_u64().or(f["thumb_video_h"].as_u64()).unwrap_or(0),
    })
}

pub fn partial_file(file: &Value) -> bool {
    file["id"].as_str().is_some_and(|id| !id.is_empty()) && file["external"] != true && file["private"].as_str().is_none_or(str::is_empty)
}

pub fn public_files(kept: &str, team: &str, channel: &str) -> Value {
    let fallback = format!("https://app.slack.com/client/{team}/{channel}");
    let list: Vec<Value> = serde_json::from_str(kept).unwrap_or_default();
    list.iter()
        .map(|f| {
            let name = f["name"].as_str().filter(|name| !name.is_empty() && (*name != "file" || !partial_file(f))).unwrap_or("Shared file");
            let url = f["url"].as_str().filter(|url| !url.is_empty()).unwrap_or(&fallback);
            let mut v = json!({ "name": name, "url": url, "kind": f["kind"].as_str().unwrap_or("") });
            if partial_file(f) {
                v["pending"] = json!(true);
            }
            if f["id"].as_str().is_some_and(|id| !id.is_empty()) && f["external"] != true {
                v["id"] = f["id"].clone();
                v["size"] = f["size"].clone();
                v["thumb"] = json!(f["preview"].as_str().is_some_and(|u| !u.is_empty()));
                if f["w"].as_u64().unwrap_or(0) > 0 && f["h"].as_u64().unwrap_or(0) > 0 {
                    v["w"] = f["w"].clone();
                    v["h"] = f["h"].clone();
                }
            }
            v
        })
        .collect()
}

pub fn face_url(url: &str) -> String {
    if url.len() <= 500 && (url.starts_with("https://") || url.starts_with("http://127.0.0.1:")) && !url.contains(char::is_whitespace) {
        url.to_string()
    } else {
        String::new()
    }
}

pub fn attachments(m: &Value) -> Vec<Value> {
    let s = |v: &Value| v.as_str().unwrap_or("").trim().to_string();
    let mut out = Vec::new();
    for a in m["attachments"].as_array().into_iter().flatten().take(10) {
        let mut v = serde_json::Map::new();
        let mut put = |k: &str, text: String| {
            if !text.is_empty() {
                v.insert(k.to_string(), json!(text));
            }
        };
        put("pretext", s(&a["pretext"]));
        put("author", s(&a["author_name"]));
        put("title", s(&a["title"]));
        put("titleLink", s(if a["title_link"].is_string() { &a["title_link"] } else { &a["from_url"] }));
        put("text", s(&a["text"]));
        put("footer", s(if a["footer"].is_string() { &a["footer"] } else { &a["service_name"] }));
        let fields: Vec<Value> = a["fields"]
            .as_array()
            .into_iter()
            .flatten()
            .take(20)
            .map(|f| json!({ "title": s(&f["title"]), "value": s(&f["value"]), "short": f["short"] == true }))
            .filter(|f| f["title"] != "" || f["value"] != "")
            .collect();
        if !["pretext", "title", "text"].iter().any(|k| v.contains_key(*k)) && fields.is_empty() {
            let words = match crate::slack::domain::slack::message_text(a) {
                t if t.is_empty() => s(&a["fallback"]),
                t => t,
            };
            if words.is_empty() {
                continue;
            }
            v.insert("text".into(), json!(words));
        }
        if !fields.is_empty() {
            v.insert("fields".into(), json!(fields));
        }
        let color = s(&a["color"]);
        let hex = color.trim_start_matches('#');
        if matches!(color.as_str(), "good" | "warning" | "danger") {
            v.insert("color".into(), json!(color));
        } else if hex.len() == 6 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
            v.insert("color".into(), json!(format!("#{hex}")));
        }
        out.push(Value::Object(v));
    }
    out
}

pub fn attachment_line(kept: &str) -> String {
    let list: Value = serde_json::from_str(kept).unwrap_or(Value::Null);
    list.as_array()
        .into_iter()
        .flatten()
        .find_map(|a| ["pretext", "title", "text"].iter().find_map(|k| a[*k].as_str().filter(|t| !t.is_empty())))
        .unwrap_or("")
        .to_string()
}

pub fn link_markup(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(i) = rest.find('[') {
        let after = &rest[i + 1..];
        let link = after.find("](").and_then(|close| {
            let (label, tail) = (&after[..close], &after[close + 2..]);
            let end = tail.find(')')?;
            let url = &tail[..end];
            let fine = !label.is_empty()
                && !label.contains(['[', '|', '\n'])
                && (url.starts_with("https://") || url.starts_with("http://"))
                && !url.contains(|c: char| c.is_whitespace() || c == '|' || c == '<' || c == '>');
            fine.then(|| (format!("<{url}|{label}>"), close + 2 + end + 1))
        });
        out.push_str(&rest[..i]);
        match link {
            Some((markup, used)) => {
                out.push_str(&markup);
                rest = &after[used..];
            }
            None => {
                out.push('[');
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

pub fn mention_name(text: &str, name: &str, user: &str) -> String {
    let needle = format!("@{name}");
    let mut out = String::new();
    let mut from = 0;
    while let Some(k) = text[from..].find(&needle) {
        let (i, end) = (from + k, from + k + needle.len());
        let alone = text[..i].chars().next_back().is_none_or(|c| !c.is_alphanumeric()) && text[end..].chars().next().is_none_or(|c| !c.is_alphanumeric());
        out.push_str(&text[from..i]);
        out.push_str(&if alone { format!("<@{user}>") } else { needle.clone() });
        from = end;
    }
    out.push_str(&text[from..]);
    out
}

pub fn mentions(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = text;
    while let Some(i) = rest.find("<@") {
        rest = &rest[i + 2..];
        let id: String = rest.chars().take_while(|c| c.is_ascii_alphanumeric()).collect();
        if id.len() >= 3 && id.starts_with(['U', 'W']) {
            out.push(id);
        }
    }
    out
}

pub fn mention_handle(text: &str, handle: &str, user: &str) -> String {
    let needle = format!("@{}", handle.to_ascii_lowercase());
    let lower = text.to_ascii_lowercase();
    let word = |c: char| c.is_ascii_alphanumeric() || matches!(c, '-' | '_');
    let mut out = String::new();
    let mut from = 0;
    while let Some(k) = lower[from..].find(&needle) {
        let (i, end) = (from + k, from + k + needle.len());
        let before = text[..i].chars().next_back();
        let mut after = text[end..].chars();
        let alone = before.is_none_or(|c| !word(c) && c != '.')
            && match after.next() {
                None => true,
                Some('.') => after.next().is_none_or(|c| !word(c)),
                Some(c) => !word(c),
            };
        out.push_str(&text[from..i]);
        if alone {
            out.push_str(&format!("<@{user}>"));
        } else {
            out.push_str(&text[i..end]);
        }
        from = end;
    }
    out.push_str(&text[from..]);
    out
}

#[derive(Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Publisher {
    pub(in crate::slack) team_id: String,
    pub(in crate::slack) user_id: String,
    pub(in crate::slack) app_id: String,
}

impl Publisher {
    pub(in crate::slack) fn valid(&self) -> bool {
        crate::slack::domain::slack::user_id_ok(&self.user_id)
            && [(&self.team_id, 'T'), (&self.app_id, 'A')]
                .into_iter()
                .all(|(id, prefix)| (3..=32).contains(&id.len()) && id.starts_with(prefix) && id.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit()))
    }
}

pub fn toggle(list: &mut Vec<Value>, name: &str, user: &str, add: bool) {
    match list.iter_mut().find(|r| r["name"] == name) {
        Some(r) => {
            let mut users: Vec<Value> = r["users"].as_array().cloned().unwrap_or_default();
            users.retain(|u| u != user);
            if add {
                users.push(json!(user));
            }
            r["users"] = json!(users);
        }
        None if add => list.push(json!({ "name": name, "users": [user] })),
        None => {}
    }
    list.retain(|r| r["users"].as_array().is_some_and(|u| !u.is_empty()));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_agents_handle_becomes_a_mention_only_as_a_word() {
        assert_eq!(mention_handle("@reviewer look, cc @reviewer.", "reviewer", "UA"), "<@UA> look, cc <@UA>.");
        assert_eq!(mention_handle("@reviewers a@reviewer @reviewer-2 @reviewer.x", "reviewer", "UA"), "@reviewers a@reviewer @reviewer-2 @reviewer.x");
    }

    #[test]
    fn the_reply_box_and_yardd_agree_on_what_calls_an_agent() {
        let cases: Vec<Value> = serde_json::from_str(include_str!("../../../../../packages/fixtures/slack-handle-calls.json")).unwrap();
        for c in cases {
            let (handle, text) = (c["handle"].as_str().unwrap(), c["text"].as_str().unwrap());
            let out = mention_handle(text, handle, "UA");
            assert_eq!(out.contains("<@UA>"), c["calls"].as_bool().unwrap(), "{text:?} for @{handle} became {out:?}");
        }
    }

    #[test]
    fn a_written_link_becomes_slacks_and_nothing_else_does() {
        assert_eq!(
            link_markup("see [the docs](https://example.com/a?b=1&amp;c=2) and [x](javascript:alert(1)) [y]"),
            "see <https://example.com/a?b=1&amp;c=2|the docs> and [x](javascript:alert(1)) [y]"
        );
        assert_eq!(link_markup("[a|b](https://example.com) [ok](https://e.com/&lt;x)"), "[a|b](https://example.com) <https://e.com/&lt;x|ok>");
    }

    #[test]
    fn a_files_own_address_never_reaches_the_page() {
        let kept = json!([
            { "id": "F1", "name": "a.png", "url": "https://x.slack.com/files/U1/F1/a.png", "kind": "image/png", "size": 10, "private": "https://files.slack.com/files-pri/T-F1/a.png", "preview": "https://files.slack.com/files-tmb/T-F1/a_720.png", "w": 800, "h": 600 },
            { "name": "old.pdf", "url": "https://x.slack.com/files/U1/F2/old.pdf", "kind": "application/pdf" },
        ])
        .to_string();
        let shown = public_files(&kept, "T1", "D1");
        assert_eq!(
            shown[0],
            json!({ "id": "F1", "name": "a.png", "url": "https://x.slack.com/files/U1/F1/a.png", "kind": "image/png", "size": 10, "thumb": true, "w": 800, "h": 600 })
        );
        assert_eq!(shown[1], json!({ "name": "old.pdf", "url": "https://x.slack.com/files/U1/F2/old.pdf", "kind": "application/pdf" }));
        assert!(!shown.to_string().contains("files-pri") && !shown.to_string().contains("files-tmb"));
    }

    #[test]
    fn a_picked_name_becomes_a_mention_only_whole() {
        assert_eq!(mention_name("hi @Hugo Alves, and @Hugo Alvesson; @Hugo Alves", "Hugo Alves", "U1"), "hi <@U1>, and @Hugo Alvesson; <@U1>");
        assert_eq!(mention_name("mail a@Ana or @Ana.", "Ana", "U2"), "mail a@Ana or <@U2>.");
    }

    #[test]
    fn attachments_keep_their_words_and_a_safe_colour() {
        let m = json!({ "attachments": [
            { "color": "36a64f", "title": "Recovered", "title_link": "https://example.com/m", "text": "all *good*", "fields": [{ "title": "Value", "value": "0.002", "short": true }], "footer": "Datadog" },
            { "color": "red; x", "fallback": "only a fallback" },
            { "image_url": "https://example.com/x.png" },
        ] });
        let kept = attachments(&m);
        assert_eq!(kept.len(), 2);
        assert_eq!(
            kept[0],
            json!({ "color": "#36a64f", "title": "Recovered", "titleLink": "https://example.com/m", "text": "all *good*", "fields": [{ "title": "Value", "value": "0.002", "short": true }], "footer": "Datadog" })
        );
        assert_eq!(kept[1], json!({ "text": "only a fallback" }));
        assert_eq!(attachment_line(&Value::Array(kept).to_string()), "Recovered");
        assert_eq!(face_url("javascript:alert(1)"), "");
        assert_eq!(face_url("https://avatars.slack-edge.com/a_72.png"), "https://avatars.slack-edge.com/a_72.png");
    }

    #[test]
    fn mentions_are_user_ids_only() {
        assert_eq!(mentions("hi <@U1ABC> and <@W2XYZ|ana>, not <#C1|general> or <@B1>"), ["U1ABC", "W2XYZ"]);
    }
}
