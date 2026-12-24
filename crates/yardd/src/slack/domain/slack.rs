use std::collections::VecDeque;

use anyhow::{anyhow, bail, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MyApp {
    pub(in crate::slack) team_id: String,
    pub(in crate::slack) team_name: String,
    pub(in crate::slack) app_id: String,
    pub(in crate::slack) client_id: String,
    pub(in crate::slack) client_secret: String,
    pub(in crate::slack) redirect: String,
    pub(in crate::slack) redirects: Vec<String>,
    pub(in crate::slack) authorize_url: String,
    pub(in crate::slack) user_token: String,
    pub(in crate::slack) user_id: String,
    pub(in crate::slack) user_name: String,
    pub(in crate::slack) app_token: String,
    pub(in crate::slack) files: bool,
    pub(in crate::slack) files_asked: bool,
    pub(in crate::slack) auto_import: bool,
    #[serde(skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub(in crate::slack) muted_channels: std::collections::BTreeMap<String, bool>,
}

impl MyApp {
    pub(in crate::slack) fn step(&self) -> &'static str {
        if self.user_token.is_empty() {
            "install"
        } else if self.app_token.is_empty() {
            "appToken"
        } else {
            "ready"
        }
    }
}

#[derive(Clone)]
pub struct Me {
    pub(in crate::slack) team_id: String,
    pub(in crate::slack) bot_user: String,
    pub(in crate::slack) token: String,
    pub(in crate::slack) agent: Option<String>,
}

pub fn hint(token: &str) -> String {
    if token.is_empty() {
        return String::new();
    }
    let kind = token.split('-').next().unwrap_or("");
    let tail: String = token.chars().rev().take(4).collect::<Vec<_>>().into_iter().rev().collect();
    format!("{kind}-…{tail}")
}

pub fn prefixed_view(host: &str, v: &Value) -> Value {
    let mut v = v.clone();
    let sep = crate::shared::host_ref::SEP;
    if let Some(apps) = v["agentApps"].as_object() {
        let apps: serde_json::Map<String, Value> = apps.iter().filter(|(k, _)| !k.contains(sep)).map(|(k, a)| (format!("{host}{sep}{k}"), a.clone())).collect();
        v["agentApps"] = Value::Object(apps);
    }
    if let Some(places) = v["places"].as_array() {
        let own = |p: &Value, k: &str| p[k].as_str().is_some_and(|id| !id.is_empty() && !id.contains(sep));
        let places: Vec<Value> = places
            .iter()
            .filter(|p| own(p, "agentId") && own(p, "sessionId"))
            .map(|p| {
                let mut p = p.clone();
                p["agentId"] = json!(format!("{host}{sep}{}", p["agentId"].as_str().unwrap_or_default()));
                p["sessionId"] = json!(format!("{host}{sep}{}", p["sessionId"].as_str().unwrap_or_default()));
                p
            })
            .collect();
        v["places"] = Value::Array(places);
    }
    if let Some(o) = v.as_object_mut() {
        o.remove("hosts");
    }
    v
}

pub fn user_id_ok(id: &str) -> bool {
    id.len() >= 3 && id.len() <= 20 && id.starts_with(['U', 'W']) && id.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
}

pub fn named_group_dm(conversation: &Value) -> Option<String> {
    let name = conversation["name"].as_str()?.trim();
    (!name.is_empty() && !name.starts_with("mpdm-")).then(|| name.to_string())
}

pub fn is_access_approval(msg: &Value) -> bool {
    msg["op"] == "session.approve" && msg["requestId"].as_str().is_some_and(|id| id.starts_with("slack-access-"))
}

pub fn agent_manifest(name: &str, about: &str, redirects: &[String], events_url: &str) -> Value {
    let mut oauth = json!({ "scopes": { "bot": ["app_mentions:read", "chat:write", "im:history", "im:read", "im:write", "channels:history", "channels:read", "groups:history", "groups:read", "users:read", "reactions:write"] } });
    if !redirects.is_empty() {
        oauth["redirect_urls"] = json!(redirects);
    }
    let title = app_name(name);
    let about: String = if about.trim().is_empty() { format!("{title}, an agent in Crew.") } else { about.to_string() };
    let mut events = json!({ "bot_events": ["app_mention", "message.im", "message.channels", "message.groups"] });
    if !events_url.is_empty() {
        events["request_url"] = json!(events_url);
    }
    json!({
        "display_information": { "name": title, "description": about.chars().take(139).collect::<String>() },
        "features": {
            "bot_user": { "display_name": bot_handle(name), "always_online": true },
            "app_home": { "home_tab_enabled": false, "messages_tab_enabled": true, "messages_tab_read_only_enabled": false },
        },
        "oauth_config": oauth,
        "settings": {
            "event_subscriptions": events,
            "interactivity": { "is_enabled": events_url.is_empty() },
            "org_deploy_enabled": false,
            "socket_mode_enabled": events_url.is_empty(),
            "token_rotation_enabled": false,
        },
    })
}

pub fn app_name(name: &str) -> String {
    let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    let cut: String = name.chars().take(35).collect();
    match cut.trim() {
        "" => "Agent".into(),
        t => t.to_string(),
    }
}

pub fn bot_handle(name: &str) -> String {
    let mut out = String::new();
    for c in name.chars().flat_map(char::to_lowercase) {
        let piece: &str = match c {
            'a'..='z' | '0'..='9' | '_' | '.' => {
                out.push(c);
                continue;
            }
            'à' | 'á' | 'â' | 'ã' | 'ä' | 'å' | 'ā' | 'ă' | 'ą' => "a",
            'æ' => "ae",
            'ç' | 'ć' | 'č' => "c",
            'ď' | 'đ' | 'ð' => "d",
            'è' | 'é' | 'ê' | 'ë' | 'ē' | 'ė' | 'ę' | 'ě' => "e",
            'ğ' => "g",
            'ì' | 'í' | 'î' | 'ï' | 'ī' | 'į' | 'ı' => "i",
            'ł' | 'ľ' => "l",
            'ñ' | 'ń' | 'ň' => "n",
            'ò' | 'ó' | 'ô' | 'õ' | 'ö' | 'ø' | 'ō' | 'ő' => "o",
            'œ' => "oe",
            'ř' => "r",
            'ś' | 'š' | 'ş' => "s",
            'ß' => "ss",
            'ť' | 'ţ' => "t",
            'þ' => "th",
            'ù' | 'ú' | 'û' | 'ü' | 'ū' | 'ů' | 'ű' | 'ų' => "u",
            'ý' | 'ÿ' => "y",
            'ź' | 'ż' | 'ž' => "z",
            c if !c.is_ascii() && !c.is_whitespace() && !is_dash(c) => "",
            _ => "-",
        };
        if piece == "-" {
            if !out.is_empty() && !out.ends_with('-') {
                out.push('-');
            }
        } else {
            out.push_str(piece);
        }
    }
    let cut: String = out.chars().take(21).collect();
    match cut.trim_matches(['-', '_', '.']) {
        "" => "agent".into(),
        t => t.to_string(),
    }
}

fn is_dash(c: char) -> bool {
    matches!(c, '\u{2010}'..='\u{2015}' | '\u{2212}' | '\u{00a0}' | '\u{2000}'..='\u{200a}' | '\u{3000}' | '·' | '•' | '…')
}

pub fn public_address(raw: &str) -> Result<String> {
    let url = raw.trim().trim_end_matches('/');
    if url.is_empty() {
        return Ok(String::new());
    }
    let host = url.strip_prefix("https://").context("The public address starts with https://.")?;
    if host.is_empty()
        || host.starts_with('/')
        || url.len() > 200
        || url.chars().any(|c| c.is_whitespace() || c.is_control() || matches!(c, '?' | '#' | '@' | '\\' | '"' | '<' | '>'))
    {
        bail!("That is not a web address, such as https://slack.example.com.");
    }
    Ok(url.to_string())
}

pub fn redirect_for(origin: &str, listed: &[String]) -> String {
    let own = format!("{}/slack/oauth", origin.trim().trim_end_matches('/'));
    if listed.contains(&own) {
        own
    } else {
        listed.first().cloned().unwrap_or_default()
    }
}

const MY_SCOPES: [&str; 16] = [
    "channels:history",
    "channels:read",
    "groups:history",
    "groups:read",
    "im:history",
    "im:read",
    "im:write",
    "mpim:history",
    "mpim:read",
    "mpim:write",
    "users:read",
    "chat:write",
    "reactions:read",
    "reactions:write",
    "files:read",
    "files:write",
];

pub fn with_user_scopes(url: &str) -> String {
    let Some((head, query)) = url.split_once('?') else { return url.to_string() };
    let mut parts: Vec<String> =
        query.split('&').filter(|p| !["user_scope=", "redirect_uri=", "state="].iter().any(|k| p.starts_with(k))).map(str::to_string).collect();
    parts.push(format!("user_scope={}", MY_SCOPES.join(",")));
    format!("{head}?{}", parts.join("&"))
}

pub fn my_manifest(redirects: &[String]) -> Value {
    let mut oauth = json!({ "scopes": { "user": MY_SCOPES } });
    if !redirects.is_empty() {
        oauth["redirect_urls"] = json!(redirects);
    }
    json!({
        "display_information": { "name": "Crew", "description": "Your Slack in Crew: your direct messages and the channels you choose." },
        "oauth_config": oauth,
        "settings": {
            "event_subscriptions": { "user_events": ["message.im", "message.mpim", "message.channels", "message.groups", "reaction_added", "reaction_removed"] },
            "interactivity": { "is_enabled": false },
            "org_deploy_enabled": false,
            "socket_mode_enabled": true,
            "token_rotation_enabled": false,
        },
    })
}

pub fn icon_ok(png: &[u8]) -> Result<()> {
    if png.len() > 4 << 20 {
        bail!("The icon is larger than 4 MB.");
    }
    if png.len() < 24 || &png[..8] != b"\x89PNG\r\n\x1a\n" || &png[12..16] != b"IHDR" {
        bail!("The icon is not a PNG.");
    }
    let side = |at: usize| u32::from_be_bytes([png[at], png[at + 1], png[at + 2], png[at + 3]]);
    let (w, h) = (side(16), side(20));
    if !(512..=2000).contains(&w) || !(512..=2000).contains(&h) {
        bail!("Slack takes icons of 512 to 2000 pixels a side; this one is {w}×{h}.");
    }
    Ok(())
}

pub fn unhex(s: &str) -> Option<Vec<u8>> {
    if !s.len().is_multiple_of(2) || s.len() > 128 {
        return None;
    }
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(s.get(i..i + 2)?, 16).ok()).collect()
}

pub fn refused(what: &str, hint: &str, e: anyhow::Error) -> anyhow::Error {
    let text = format!("{e:#}");
    let auth = [
        "invalid_auth",
        "not_authed",
        "account_inactive",
        "token_revoked",
        "token_expired",
        "not_allowed_token_type",
        "missing_scope",
        "invalid_refresh_token",
        "invalid_code",
        "invalid_manifest",
        "invalid_app_id",
    ];
    if auth.iter().any(|code| text.ends_with(code)) {
        anyhow!("{what} ({text}).{hint}")
    } else {
        anyhow!("Could not reach Slack ({text}).")
    }
}

pub fn lane_key(me: &Me, payload: &Value) -> String {
    let ev = &payload["event"];
    let channel = ev["channel"]
        .as_str()
        .or(ev["item"]["channel"].as_str())
        .or(payload["channel"]["id"].as_str())
        .or(payload["container"]["channel_id"].as_str())
        .unwrap_or("");
    format!("{}/{}/{channel}", me.agent.as_deref().unwrap_or(""), me.team_id)
}

pub fn token_refused(e: &anyhow::Error) -> bool {
    let text = format!("{e:#}");
    ["invalid_auth", "not_authed", "token_revoked", "token_expired", "account_inactive", "no_permission", "missing_scope"]
        .iter()
        .any(|code| text.contains(code))
}

pub fn text_hash(text: &str) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    text.split_whitespace().collect::<Vec<_>>().join(" ").hash(&mut h);
    h.finish()
}

pub fn message_text(ev: &Value) -> String {
    fn add(parts: &mut Vec<String>, s: &str) {
        let s = s.trim();
        if !s.is_empty() && !parts.iter().any(|p| p == s) {
            parts.push(s.to_string());
        }
    }
    let s = |v: &Value| v.as_str().unwrap_or("").to_string();
    let mut parts = Vec::new();
    add(&mut parts, &s(&ev["text"]));
    for a in ev["attachments"].as_array().into_iter().flatten() {
        let before = parts.len();
        for k in ["pretext", "author_name", "title", "title_link", "text"] {
            add(&mut parts, &s(&a[k]));
        }
        for f in a["fields"].as_array().into_iter().flatten() {
            let (title, value) = (s(&f["title"]), s(&f["value"]));
            add(&mut parts, &if title.is_empty() { value } else { format!("{title}: {value}") });
        }
        if parts.len() == before {
            add(&mut parts, &s(&a["fallback"]));
        }
    }
    if parts.is_empty() {
        for b in ev["blocks"].as_array().into_iter().flatten() {
            add(&mut parts, &s(&b["text"]["text"]));
            for f in b["fields"].as_array().into_iter().chain(b["elements"].as_array()).flatten() {
                add(&mut parts, f.as_str().or(f["text"].as_str()).or(f["text"]["text"].as_str()).unwrap_or(""));
            }
        }
    }
    parts.join("\n")
}

pub fn clip_line(text: &str, max: usize) -> String {
    let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if line.chars().count() <= max {
        return line;
    }
    format!("{}…", line.chars().take(max - 1).collect::<String>())
}

pub fn addressed_elsewhere(text: &str, bot_user: &str) -> bool {
    let others = text.match_indices("<@").any(|(i, _)| {
        let id = &text[i + 2..];
        let end = id.find(['>', '|']).unwrap_or(id.len());
        id[..end] != *bot_user
    });
    (others || text.contains("<!subteam^")) && !mentions_user(text, bot_user)
}

pub fn mentions_user(text: &str, user: &str) -> bool {
    !user.is_empty() && text.match_indices("<@").any(|(i, _)| text[i + 2..].strip_prefix(user).is_some_and(|r| r.starts_with(['>', '|'])))
}

pub fn strip_mention(text: &str, bot_user: &str) -> String {
    let mut rest = text.trim_start();
    while let Some(after) = rest.strip_prefix("<@").and_then(|r| r.strip_prefix(bot_user)) {
        let Some(end) = after.find('>') else { break };
        if !(end == 0 || after.starts_with('|')) {
            break;
        }
        rest = after[end + 1..].trim_start();
    }
    rest.to_string()
}

pub fn from_slack(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(start) = rest.find('<') {
        out.push_str(&rest[..start]);
        let after = &rest[start + 1..];
        let Some(end) = after.find('>') else {
            out.push_str(&rest[start..]);
            rest = "";
            break;
        };
        let inner = &after[..end];
        let (target, label) = match inner.split_once('|') {
            Some((t, l)) => (t, Some(l)),
            None => (inner, None),
        };
        let piece = if let Some(id) = target.strip_prefix('@') {
            format!("@{}", label.unwrap_or(id))
        } else if let Some(id) = target.strip_prefix('#') {
            format!("#{}", label.unwrap_or(id))
        } else if let Some(special) = target.strip_prefix('!') {
            format!("@{}", label.map(|l| l.trim_start_matches('@')).unwrap_or(special.split('^').next().unwrap_or(special)))
        } else {
            let url = target.strip_prefix("mailto:").unwrap_or(target);
            match label {
                Some(l) if l != url && l != target => format!("{l} ({url})"),
                _ => url.to_string(),
            }
        };
        out.push_str(&piece);
        rest = &after[end + 1..];
    }
    out.push_str(rest);
    out.replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")
}

pub fn to_mrkdwn(md: &str) -> String {
    let mut out = Vec::new();
    let mut fence = false;
    for line in md.lines() {
        let trimmed = line.trim_start();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            out.push("```".to_string());
            fence = !fence;
            continue;
        }
        let line = escape(line);
        if fence {
            out.push(line);
            continue;
        }
        let indent = &line[..line.len() - line.trim_start().len()];
        let body = line.trim_start();
        let converted = if let Some(h) = heading(body) {
            format!("*{}*", inline(h).replace('*', ""))
        } else if let Some(item) = ["- ", "* ", "+ "].iter().find_map(|b| body.strip_prefix(b)) {
            format!("{indent}• {}", inline(item))
        } else {
            format!("{indent}{}", inline(body))
        };
        out.push(converted);
    }
    out.join("\n")
}

pub fn escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

fn heading(line: &str) -> Option<&str> {
    let hashes = line.chars().take_while(|c| *c == '#').count();
    if (1..=6).contains(&hashes) {
        line[hashes..].strip_prefix(' ').map(str::trim)
    } else {
        None
    }
}

fn inline(line: &str) -> String {
    let mut out = String::new();
    for (i, part) in line.split('`').enumerate() {
        if i > 0 {
            out.push('`');
        }
        if i % 2 == 1 {
            out.push_str(part);
            continue;
        }
        let s = pairs(part, "**", "\u{1}");
        let s = pairs(&s, "__", "\u{1}");
        let s = pairs(&s, "~~", "~");
        let s = pairs(&s, "*", "_");
        let s = links(&s.replace('\u{1}', "*"));
        out.push_str(&mention_users(&s));
    }
    out
}

fn mention_users(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(at) = rest.find("&lt;@") {
        out.push_str(&rest[..at]);
        let after = &rest[at + "&lt;@".len()..];
        let bytes = after.as_bytes();
        let mut end = 0;
        if bytes.first().is_some_and(|b| *b == b'U' || *b == b'W') {
            end = 1;
            while end < bytes.len() && (bytes[end].is_ascii_uppercase() || bytes[end].is_ascii_digit()) {
                end += 1;
            }
        }
        if end > 1 && after[end..].starts_with("&gt;") {
            out.push_str("<@");
            out.push_str(&after[..end]);
            out.push('>');
            rest = &after[end + "&gt;".len()..];
        } else {
            out.push_str("&lt;@");
            rest = after;
        }
    }
    out.push_str(rest);
    out
}

fn pairs(s: &str, delim: &str, with: &str) -> String {
    let mut out = String::new();
    let mut rest = s;
    while let Some(open) = rest.find(delim) {
        let after = &rest[open + delim.len()..];
        match after.find(delim) {
            Some(close) if close > 0 && !after[..close].starts_with(char::is_whitespace) && !after[..close].ends_with(char::is_whitespace) => {
                out.push_str(&rest[..open]);
                out.push_str(with);
                out.push_str(&after[..close]);
                out.push_str(with);
                rest = &after[close + delim.len()..];
            }
            _ => {
                out.push_str(&rest[..open + delim.len()]);
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

fn links(s: &str) -> String {
    let mut out = String::new();
    let mut rest = s;
    while let Some(open) = rest.find('[') {
        let after = &rest[open + 1..];
        let found = after.find("](").and_then(|mid| after[mid + 2..].find(')').map(|end| (mid, mid + 2 + end)));
        match found {
            Some((mid, end)) if mid > 0 && !after[mid + 2..end].contains(char::is_whitespace) && after[mid + 2..end].contains(':') => {
                let label = after[..mid].replace('|', "/");
                out.push_str(&rest[..open]);
                out.push_str(&format!("<{}|{}>", &after[mid + 2..end], label));
                rest = &after[end + 1..];
            }
            _ => {
                out.push_str(&rest[..open + 1]);
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

pub fn split(text: &str, max: usize) -> Vec<String> {
    if text.len() <= max {
        return vec![text.to_string()];
    }
    let mut parts = Vec::new();
    let mut cur = String::new();
    let mut fence = false;
    let mut lines: VecDeque<String> = text.lines().map(str::to_string).collect();
    while let Some(line) = lines.pop_front() {
        if line.len() + 8 > max {
            let mut cut = max - 8;
            while !line.is_char_boundary(cut) {
                cut -= 1;
            }
            lines.push_front(line[cut..].to_string());
            lines.push_front(line[..cut].to_string());
            continue;
        }
        if !cur.is_empty() && cur.len() + line.len() + 1 + 4 > max {
            if fence {
                cur.push_str("\n```");
            }
            parts.push(std::mem::take(&mut cur));
            if fence {
                cur.push_str("```");
            }
        }
        if !cur.is_empty() {
            cur.push('\n');
        }
        cur.push_str(&line);
        if line.trim_start().starts_with("```") {
            fence = !fence;
        }
    }
    if !cur.is_empty() {
        parts.push(cur);
    }
    parts
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_group_dm_shows_the_name_a_person_gave_it_and_not_slacks_own() {
        assert_eq!(named_group_dm(&json!({ "is_mpim": true, "name": "Engineering Plan: Cycle 6" })).as_deref(), Some("Engineering Plan: Cycle 6"));
        assert_eq!(named_group_dm(&json!({ "is_mpim": true, "name": "mpdm-ana--bo--you-1" })), None);
        assert_eq!(named_group_dm(&json!({ "is_mpim": true, "name": "  " })), None);
        assert_eq!(named_group_dm(&json!({ "is_mpim": true })), None);
    }

    #[test]
    fn an_old_apps_approval_link_asks_for_todays_scopes() {
        let url = with_user_scopes(
            "https://slack.com/oauth/v2/authorize?client_id=1.2&scope=&user_scope=im:history,chat:write&redirect_uri=https%3A%2F%2Fy.test&state=s1",
        );
        assert!(url.starts_with("https://slack.com/oauth/v2/authorize?client_id=1.2&scope=&user_scope=channels:history,"), "{url}");
        assert!(url.ends_with("files:read,files:write") && !url.contains("redirect_uri") && !url.contains("state="), "{url}");
    }

    #[test]
    fn the_bots_mention_is_dropped_and_slack_markup_read_as_text() {
        assert_eq!(strip_mention("<@UBOT> Reviewer hi", "UBOT"), "Reviewer hi");
        assert_eq!(strip_mention("<@UBOT|crew>   <@UBOT> hi", "UBOT"), "hi");
        assert_eq!(strip_mention("hi <@UBOT>", "UBOT"), "hi <@UBOT>");
        assert_eq!(strip_mention("<@UBOTX> hi", "UBOT"), "<@UBOTX> hi");
        assert!(addressed_elsewhere("<@U0MARC> please double check the PR", "UBOT"));
        assert!(addressed_elsewhere("thanks <@U0MARC|marc>", "UBOT"));
        assert!(addressed_elsewhere("<!subteam^S1|oncall> look", "UBOT"));
        assert!(addressed_elsewhere("<@UBOTX> hi", "UBOT"));
        assert!(!addressed_elsewhere("so? did we fix it?", "UBOT"));
        assert!(!addressed_elsewhere("<@U0MARC> and <@UBOT> both look", "UBOT"));
        assert!(!addressed_elsewhere("<@UBOT|on-call> hi", "UBOT"));
        assert_eq!(
            from_slack("see <https://x.dev/a?b=1&amp;c=2|the docs> and <https://y.dev>, ask <@U1> in <#C1|ops> &lt;now&gt; <!here>"),
            "see the docs (https://x.dev/a?b=1&c=2) and https://y.dev, ask @U1 in #ops <now> @here"
        );
    }

    #[test]
    fn markdown_becomes_slack_mrkdwn_safely() {
        assert_eq!(to_mrkdwn("**Done** with _care_ and *style*, ~~old~~"), "*Done* with _care_ and _style_, ~old~");
        assert_eq!(to_mrkdwn("## Summary\n- one\n  * two"), "*Summary*\n• one\n  • two");
        assert_eq!(to_mrkdwn("see [the PR](https://github.com/o/r/pull/1)"), "see <https://github.com/o/r/pull/1|the PR>");
        assert_eq!(to_mrkdwn("<!channel> <@U1> <https://evil|ok> a & b"), "&lt;!channel&gt; <@U1> &lt;https://evil|ok&gt; a &amp; b");
        assert_eq!(to_mrkdwn("run `a **b** c` then\n```rust\nlet x = **y** < 2;\n```"), "run `a **b** c` then\n```\nlet x = **y** &lt; 2;\n```");
        assert_eq!(to_mrkdwn("2 * 3 and a*b"), "2 * 3 and a*b");
    }

    #[test]
    fn anyone_can_be_mentioned_but_channel_pings_stay_escaped() {
        assert_eq!(to_mrkdwn("cc <@U1> and <@U2>"), "cc <@U1> and <@U2>");
        assert_eq!(to_mrkdwn("<!channel> <!here> <@U1|x> <@U12>"), "&lt;!channel&gt; &lt;!here&gt; &lt;@U1|x&gt; <@U12>");
        assert_eq!(to_mrkdwn("<@W9ABC>"), "<@W9ABC>");
        assert_eq!(to_mrkdwn("- **ask** <@U1>, see [PR](https://x.dev/1)"), "• *ask* <@U1>, see <https://x.dev/1|PR>");
        assert_eq!(to_mrkdwn("code `<@U1>` stays"), "code `&lt;@U1&gt;` stays");
        assert_eq!(to_mrkdwn("<@bogus> <@> <@U> <@u1>"), "&lt;@bogus&gt; &lt;@&gt; &lt;@U&gt; &lt;@u1&gt;");
    }

    #[test]
    fn long_answers_are_split_between_lines_and_code_blocks_reopened() {
        let text = (0..100).map(|i| format!("line {i} {}", "x".repeat(40))).collect::<Vec<_>>().join("\n");
        let parts = split(&text, 1000);
        assert!(parts.len() > 4 && parts.iter().all(|p| p.len() <= 1000));
        assert_eq!(parts.join("\n"), text);
        let code = format!("intro\n```\n{}\n```", (0..60).map(|i| format!("code {i} {}", "y".repeat(30))).collect::<Vec<_>>().join("\n"));
        let parts = split(&code, 800);
        assert!(parts.len() > 2);
        for p in &parts {
            assert!(p.len() <= 800);
            assert_eq!(p.matches("```").count() % 2, 0, "every part closes its code block: {p}");
        }
        let long = "é".repeat(3000);
        assert!(split(&long, 1000).iter().all(|p| p.len() <= 1000));
    }

    #[test]
    fn tokens_show_only_their_kind_and_end() {
        assert_eq!(hint("xoxb-1234-5678-abcdWXYZ"), "xoxb-…WXYZ");
        assert_eq!(hint(""), "");
        assert!(user_id_ok("U0123ABCD") && user_id_ok("W12AB"));
        assert!(!user_id_ok("u0123") && !user_id_ok("C0123ABCD") && !user_id_ok("U01 23"));
    }

    #[test]
    fn a_bot_handle_is_the_name_as_slack_would_make_it() {
        assert_eq!(bot_handle("Reviewer"), "reviewer");
        assert_eq!(bot_handle("Code Reviewer"), "code-reviewer");
        assert_eq!(bot_handle("  PR / Deploy — Watcher!! "), "pr-deploy-watcher");
        assert_eq!(bot_handle("José's helper"), "jose-s-helper");
        assert_eq!(bot_handle("Straße Ærø"), "strasse-aero");
        assert_eq!(bot_handle("ops.bot_2"), "ops.bot_2");
        assert_eq!(bot_handle("--Release---Manager--"), "release-manager");
        assert_eq!(bot_handle("Rocket 🚀 Launcher"), "rocket-launcher");
        assert_eq!(bot_handle("Pull request reviewer"), "pull-request-reviewer");
        assert_eq!(bot_handle("Pull request reviewer bot"), "pull-request-reviewer");
        assert_eq!(bot_handle("The quick brown fox jumps"), "the-quick-brown-fox-j");
        assert_eq!(bot_handle("abcdefghijklmnopqrst uv"), "abcdefghijklmnopqrst");
        assert_eq!(bot_handle("日本語"), "agent");
        assert_eq!(bot_handle("!!!"), "agent");
        let long = "x".repeat(40);
        for name in ["Code Reviewer", "José", "a b c", "日本 bot", long.as_str()] {
            let h = bot_handle(name);
            assert!(h.len() <= 21 && h.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || "-_.".contains(c)), "{h}");
        }
    }

    #[test]
    fn the_app_name_keeps_the_readable_name_within_35_characters() {
        assert_eq!(app_name("Code Reviewer"), "Code Reviewer");
        assert_eq!(app_name("  José   the   helper "), "José the helper");
        assert_eq!(app_name(&"é".repeat(50)).chars().count(), 35);
        assert_eq!(app_name(""), "Agent");
        let m = agent_manifest("Code Reviewer", "", &[], "");
        assert_eq!(m["display_information"]["name"], "Code Reviewer");
        assert_eq!(m["display_information"]["description"], "Code Reviewer, an agent in Crew.");
        assert_eq!(m["features"]["bot_user"]["display_name"], "code-reviewer");
        assert_eq!(m["settings"]["socket_mode_enabled"], true);
        assert!(m["settings"]["event_subscriptions"]["request_url"].is_null() && m["oauth_config"]["redirect_urls"].is_null());
        let m = agent_manifest("Reviewer", &"x".repeat(200), &["https://yard.test/slack/oauth".into()], "https://pub.test/slack/events");
        assert_eq!(m["settings"]["socket_mode_enabled"], false);
        assert_eq!(m["settings"]["event_subscriptions"]["request_url"], "https://pub.test/slack/events");
        assert_eq!(m["oauth_config"]["redirect_urls"], json!(["https://yard.test/slack/oauth"]));
        assert_eq!(m["display_information"]["description"].as_str().unwrap().len(), 139);
    }

    #[test]
    fn the_install_comes_back_to_a_listed_https_address_only() {
        let listed = vec!["https://yard.test/slack/oauth".to_string(), "https://pub.test/slack/oauth".to_string()];
        assert_eq!(redirect_for("https://pub.test", &listed), "https://pub.test/slack/oauth");
        assert_eq!(redirect_for("http://127.0.0.1:47717", &listed), "https://yard.test/slack/oauth");
        assert_eq!(redirect_for("https://evil.test", &listed), "https://yard.test/slack/oauth");
        assert_eq!(redirect_for("https://yard.test", &[]), "");
        assert_eq!(public_address(" https://slack.example.com/ ").unwrap(), "https://slack.example.com");
        assert_eq!(public_address("https://example.com/yard").unwrap(), "https://example.com/yard");
        assert_eq!(public_address("").unwrap(), "");
        for bad in ["http://example.com", "https://", "https://a b", "https://x.test/?q=1", "https://u@x.test", "example.com"] {
            assert!(public_address(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_hosts_apps_and_places_are_listed_under_its_prefixed_ids() {
        let places = json!([
            { "key": "T1/D1/", "agentId": "g1", "sessionId": "s1", "name": "DM", "at": 2 },
            { "key": "T1/D1/", "agentId": "h9~g2", "sessionId": "h9~s2", "name": "DM", "at": 1 },
            { "key": "T1/D2/", "agentId": "g3", "sessionId": "h9~s3", "name": "DM", "at": 1 },
        ]);
        let v = prefixed_view("h1", &json!({ "agentApps": { "g1": { "step": "ready" }, "h9~g2": {} }, "places": places, "hosts": {}, "workspaces": [] }));
        assert_eq!(v["agentApps"], json!({ "h1~g1": { "step": "ready" } }));
        assert_eq!(v["places"], json!([{ "key": "T1/D1/", "agentId": "h1~g1", "sessionId": "h1~s1", "name": "DM", "at": 2 }]));
        assert!(v.get("hosts").is_none());
    }

    #[test]
    fn an_icon_is_a_png_slack_takes() {
        let png = |w: u32, h: u32| {
            let mut b = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
            b.extend_from_slice(&w.to_be_bytes());
            b.extend_from_slice(&h.to_be_bytes());
            b.extend_from_slice(&[8, 6, 0, 0, 0]);
            b
        };
        assert!(icon_ok(&png(1024, 1024)).is_ok());
        assert!(icon_ok(&png(512, 2000)).is_ok());
        assert!(icon_ok(&png(256, 256)).unwrap_err().to_string().contains("512 to 2000"));
        assert!(icon_ok(&png(2048, 2048)).is_err());
        assert!(icon_ok(b"<svg></svg> and more bytes to pass the length").unwrap_err().to_string().contains("not a PNG"));
    }
}
