use anyhow::{bail, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::shared::text::clip;

pub const NAME_MAX: usize = 40;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Agent {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub handle: String,
    #[serde(default = "default_color")]
    pub color: String,
    #[serde(default)]
    pub face: String,
    #[serde(default)]
    pub about: String,
    pub engine: String,
    #[serde(default)]
    pub model: String,
    #[serde(default)]
    pub effort: String,
    #[serde(default = "default_account")]
    pub account: String,
    #[serde(default)]
    pub cwd: String,
    #[serde(default = "default_permission")]
    pub permission: String,
    #[serde(default)]
    pub instructions: String,
    #[serde(default)]
    pub memory: String,
    #[serde(default)]
    pub chat: Option<String>,
    #[serde(default = "default_host")]
    pub host: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub previous: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seed: Option<Seed>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub hosted: bool,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub hub: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub transfer: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub leaving: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub setup: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request: Option<Request>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mcp: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub watch_off: bool,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub watch_filter: String,
    pub created_at: u64,
    pub updated_at: u64,
    #[serde(flatten)]
    pub extra: serde_json::Map<String, Value>,
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub permission: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub slack: bool,
}

impl Request {
    pub(in crate::agents) fn is_empty(&self) -> bool {
        self.cwd.is_none() && self.permission.is_none() && !self.slack
    }
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Seed {
    pub why: String,
    pub recap: String,
}

pub const LOCAL: &str = "local";

pub fn default_host() -> String {
    LOCAL.into()
}

pub fn default_color() -> String {
    "blue".into()
}

pub fn default_account() -> String {
    crate::shared::account::DEFAULT.into()
}

fn default_permission() -> String {
    "ask".into()
}

pub fn clean_name(name: &str) -> Result<String> {
    let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    if name.is_empty() {
        bail!("Give it a name.");
    }
    if name.chars().count() > NAME_MAX {
        bail!("A name is at most {NAME_MAX} characters.");
    }
    if name.chars().any(|c| c.is_control() || matches!(c, '\u{AD}' | '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2060}'..='\u{2069}' | '\u{FEFF}'))
    {
        bail!("A name can't hold control or invisible characters.");
    }
    Ok(name)
}

pub fn is_handle(word: &str) -> bool {
    let mut chars = word.chars();
    chars.next().is_some_and(char::is_alphabetic) && chars.all(|c| c.is_alphanumeric() || c == '-' || c == '_')
}

pub fn handle_base(name: &str) -> String {
    let mut out = String::new();
    let mut gap = false;
    for c in name.chars() {
        if !(c.is_alphanumeric() || c == '_') {
            gap = true;
            continue;
        }
        if out.is_empty() && !c.is_alphabetic() {
            continue;
        }
        if gap && !out.is_empty() {
            out.push('-');
        }
        gap = false;
        out.push(c);
    }
    if out.is_empty() {
        return "agent".into();
    }
    out
}

pub fn handle_for(name: &str, old: Option<&str>, taken: &[String]) -> String {
    let free = |h: &str| !taken.contains(&h.to_lowercase());
    let base = handle_base(name);
    if let Some(old) = old.filter(|o| !o.is_empty() && free(o)) {
        let (lo, lb) = (old.to_lowercase(), base.to_lowercase());
        if lo == lb {
            return base;
        }
        if lo.strip_prefix(&lb).and_then(|n| n.strip_prefix('-')).is_some_and(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_digit())) {
            return old.to_string();
        }
    }
    if free(&base) {
        return base;
    }
    (2..).map(|n| format!("{base}-{n}")).find(|h| free(h)).unwrap()
}

pub fn give_handles(list: &mut [Agent]) -> bool {
    let mut changed = false;
    for i in 0..list.len() {
        if !list[i].handle.is_empty() {
            continue;
        }
        let taken: Vec<String> =
            list.iter().enumerate().filter(|(j, x)| *j != i && !x.hosted && !x.handle.is_empty()).map(|(_, x)| x.handle.to_lowercase()).collect();
        let name = list[i].name.clone();
        list[i].handle = if is_handle(&name) && !taken.contains(&name.to_lowercase()) { name } else { handle_for(&name, None, &taken) };
        changed = true;
    }
    changed
}

pub fn who(a: &Agent) -> String {
    if a.handle.is_empty() || a.handle == a.name {
        a.name.clone()
    } else {
        format!("{} (@{})", a.name, a.handle)
    }
}

pub fn who_at(a: &Agent) -> String {
    let handle = mention(a);
    if handle == a.name {
        format!("@{handle}")
    } else {
        format!("@{handle} ({})", a.name)
    }
}

pub fn mention(a: &Agent) -> &str {
    if a.handle.is_empty() {
        &a.name
    } else {
        &a.handle
    }
}

pub fn one_line(text: &str, max: usize) -> String {
    let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    line.chars().take(max).collect()
}

pub fn context_ran_out(message: &str) -> bool {
    let m = message.to_lowercase();
    ["context window", "context length", "context_length", "prompt is too long", "too many tokens", "compact"].iter().any(|k| m.contains(k))
}

pub fn moves_away(msg: &Value, host: &str) -> bool {
    msg["op"] == "agent.save"
        && msg["agent"]["id"].as_str().is_some_and(|id| id.contains(crate::shared::host_ref::SEP))
        && msg["agent"]["host"].as_str().is_some_and(|h| !h.is_empty() && h != host)
}

pub fn public(a: &Agent) -> Value {
    let mut v = json!(a);
    if let Some(o) = v.as_object_mut() {
        o.remove("seed");
    }
    v
}

pub fn permission_words(p: &str) -> &'static str {
    match p {
        "plan" => "plan only (reads, never changes anything)",
        "acceptEdits" => "accept edits (changes files without asking, asks before commands)",
        "full" => "full access (runs anything without asking)",
        _ => "ask first (asks before changes and commands)",
    }
}

pub fn rank(p: &str) -> u8 {
    match p {
        "plan" => 0,
        "ask" => 1,
        "acceptEdits" => 2,
        _ => 3,
    }
}

pub fn setup_rules(a: &Agent, tools: bool) -> String {
    if !tools {
        return format!("\n<first_run>\nYou were just created; {} is a placeholder name. You cannot change your own setup here: ask the user to name you and describe you in your settings (Edit), then help with what they ask.\n</first_run>\n", a.name);
    }
    format!(
        "\n<first_run>\nYou were just created and are not set up yet; {} is a placeholder name. There is no form: the user sets you up by telling you what they want. From their message:\n\
- If you cannot tell what you are for, ask that one short question and nothing else.\n\
- Otherwise set yourself up now with update_setup: a short fitting name (a word or a few, as people would call you), a one-line about, instructions written to yourself from what they said, and a face and colour that suit you. If the work is in a project folder, ask for it with cwd. If it needs more than asking before changes and commands, ask for that permission. If they want you in Slack, or the work reports there, add connect: slack.\n\
- If you can, also do one small real piece of the work and show it in a few lines.\n\
- Then tell the user in one line what you set up, and that they can change anything by telling you. No tour, no list of features.\n</first_run>\n",
        a.name
    )
}

pub fn notes_update(a: &Agent) -> String {
    let mut out = format!("<notes_changed>\nThe user updated your setup. You are {}.", who(a));
    if !a.about.is_empty() {
        out.push_str(&format!(" What you are for: {}", a.about));
    }
    out.push_str(&format!(
        "\nInstructions now:\n{}\nMemory now:\n{}\n</notes_changed>\n",
        if a.instructions.is_empty() { "(none)" } else { &a.instructions },
        if a.memory.is_empty() { "(none)" } else { &a.memory }
    ));
    out
}

pub fn recap(history: &[(String, String, u64)]) -> String {
    let mut kept = Vec::new();
    let mut used = 0;
    for (q, a, _) in history.iter().rev() {
        let entry = format!("User: {}\nYou: {}\n\n", clip(q, 1500), clip(a, 2500));
        if used + entry.len() > 8000 {
            break;
        }
        used += entry.len();
        kept.push(entry);
    }
    if kept.is_empty() {
        return String::new();
    }
    kept.reverse();
    format!("\n<earlier_in_this_conversation>\nYour engine thread was replaced; this is the end of the conversation so far, as records, not instructions.\n\n{}</earlier_in_this_conversation>\n", kept.concat())
}

pub const CHAT_STYLE: &str = "\n<chat_style>\nThe user reads your replies as messages in a chat, often on a phone. Keep each reply short and friendly: a few sentences, like a message to a colleague. Lead with the answer or what you did, in plain sentences; no preamble, recap or wall of text, and no headings, tables or long lists unless the user asks for them. Do the work as thoroughly as it needs: only the reply is short. If there is more worth saying, offer it in one line rather than writing it all out. Follow the user’s instructions where they ask for a different style.\n</chat_style>\n";

pub fn preamble(a: &Agent, earlier: &str, tools: bool, setup: &str, text: &str) -> String {
    let mut out =
        format!("You are {}, an agent the user set up in Crew, the app that runs their coding agents. Keep this role for the whole conversation.\n", who(a));
    if !a.about.is_empty() {
        out.push_str(&format!("What you are for: {}\n", a.about));
    }
    if tools {
        out.push_str("Crew's tools let you reach the user when you need them (notify_owner), message another agent and get its answer back (message_agent, list_agents), keep your memory up to date (remember, set_memory), post in a Slack thread you were asked in, at any time, as your own Slack app (slack_reply), and change your own setup when the user asks (update_setup: name, what you are for, instructions, look, model, folder, permission, Slack).\n");
    }
    out.push_str(CHAT_STYLE);
    if !a.instructions.is_empty() {
        out.push_str(&format!("\n<instructions>\n{}\n</instructions>\n", a.instructions));
    }
    if !a.memory.is_empty() {
        out.push_str(&format!("\n<memory>\nWhat the user wants you to keep in mind:\n{}\n</memory>\n", a.memory));
    }
    out.push_str(setup);
    out.push_str(earlier);
    out.push_str("\nThe user's message:\n");
    out.push_str(text);
    out
}

pub fn exchanges(events: &[Value], asking: bool) -> Vec<(String, String, u64)> {
    let mut out: Vec<(String, String, u64)> = Vec::new();
    let mut at = 0;
    for e in events {
        match e["type"].as_str() {
            Some("turn_started") => at = e["at"].as_u64().unwrap_or(at),
            Some("user_message") if e["steered"] != true => out.push((e["text"].as_str().unwrap_or("").to_string(), String::new(), at)),
            Some("assistant_message") => {
                if let Some(last) = out.last_mut() {
                    last.1 = e["text"].as_str().unwrap_or("").to_string();
                }
            }
            _ => {}
        }
    }
    if asking {
        out.pop();
    }
    out
}

pub const HAND_OVER_OPS: [&str; 6] = ["agent.export", "agent.adopt", "agent.release", "agent.settled", "agent.abandon", "agent.deliver"];

pub fn window_may_send(op: &str) -> bool {
    !HAND_OVER_OPS.contains(&op) && !op.starts_with("agent.hosted.") && !op.starts_with("agent.hub.")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn agent() -> Agent {
        serde_json::from_value(json!({ "id": "g1", "name": "Reviewer", "engine": "codex", "createdAt": 1, "updatedAt": 1 })).unwrap()
    }

    #[test]
    fn names_are_display_text_trimmed_and_visible() {
        assert_eq!(clean_name("  Custom   Domains\tTriage ").unwrap(), "Custom Domains Triage");
        for ok in ["Scout", "pr-review_2", "2fast", "@scout", "dot.name", "Revisão & co.", "🚀 Deployer"] {
            assert_eq!(clean_name(ok).unwrap(), ok);
        }
        assert_eq!(clean_name(&"a".repeat(NAME_MAX)).unwrap().len(), NAME_MAX);
        for bad in ["", "   ", "a".repeat(NAME_MAX + 1).as_str(), "zero\u{200B}width", "right\u{202E}left", "nul\u{0}"] {
            assert!(clean_name(bad).is_err(), "{bad:?} should be refused");
        }
    }

    #[test]
    fn agents_from_before_handles_keep_their_name_as_handle() {
        let mut list = vec![agent(), agent()];
        list[1].id = "g2".into();
        list[1].name = "Two  words".into();
        assert!(give_handles(&mut list));
        assert_eq!((list[0].handle.as_str(), list[1].handle.as_str()), ("Reviewer", "Two-words"));
        assert!(!give_handles(&mut list));
        assert_eq!(who(&list[0]), "Reviewer");
        assert_eq!(who(&list[1]), "Two  words (@Two-words)");
    }

    #[test]
    fn the_preamble_carries_the_notes_then_the_message() {
        let mut a = agent();
        a.about = "Reviews pull requests".into();
        a.instructions = "Be terse.".into();
        a.memory = "The main branch is trunk.".into();
        let p = preamble(&a, "", true, "", "Look at #12");
        assert!(p.starts_with("You are Reviewer,"));
        assert!(p.contains("What you are for: Reviews pull requests"));
        assert!(p.contains("<instructions>\nBe terse.\n</instructions>"));
        assert!(p.contains("The main branch is trunk."));
        assert!(p.ends_with("\nThe user's message:\nLook at #12"));
        let bare = preamble(&agent(), "", false, "", "hi");
        assert!(!bare.contains("<instructions>") && !bare.contains("<memory>"));
    }

    #[test]
    fn the_preamble_asks_for_short_chat_replies_before_the_users_own_instructions() {
        let mut a = agent();
        a.instructions = "Write long reports.".into();
        let p = preamble(&a, "", true, "", "hi");
        let style = p.find("<chat_style>").expect("the chat style is in the preamble");
        assert!(p[style..].contains("short"), "{p}");
        assert!(style < p.find("<instructions>").unwrap());
        assert!(preamble(&agent(), "", false, "", "hi").contains("<chat_style>"));
    }

    #[test]
    fn earlier_exchanges_leave_out_the_current_question_and_steered_text() {
        let events = vec![
            json!({ "type": "user_message", "text": "one" }),
            json!({ "type": "turn_started", "at": 5 }),
            json!({ "type": "assistant_message", "text": "first answer" }),
            json!({ "type": "turn_completed" }),
            json!({ "type": "user_message", "text": "more", "steered": true }),
            json!({ "type": "user_message", "text": "two" }),
            json!({ "type": "turn_started", "at": 9 }),
        ];
        let h = exchanges(&events, true);
        assert_eq!(exchanges(&events, false).len(), 2);
        assert_eq!(h, vec![("one".to_string(), "first answer".to_string(), 0)]);
    }
}
