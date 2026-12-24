use std::collections::HashMap;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::slack::domain::slack::{unhex, MyApp};

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Config {
    pub(in crate::slack) me: Option<MyApp>,
    pub(in crate::slack) allowed: Vec<Person>,
    pub(in crate::slack) places: Vec<crate::slack::infra::places::Place>,
    pub(in crate::slack) approvals: HashMap<String, crate::slack::infra::places::Approval>,
    pub(in crate::slack) threads: Vec<Link>,
    pub(in crate::slack) workspaces: Vec<Workspace>,
    pub(in crate::slack) apps: Vec<AgentApp>,
    pub(in crate::slack) public_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(in crate::slack) owner_post: Option<OwnerPost>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(in crate::slack) owner_post_error: Option<String>,
}

#[derive(Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct OwnerPost {
    pub(in crate::slack) team_id: String,
    pub(in crate::slack) user_id: String,
    pub(in crate::slack) token: String,
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Workspace {
    pub(in crate::slack) team_id: String,
    pub(in crate::slack) team_name: String,
    pub(in crate::slack) user_id: String,
    pub(in crate::slack) refresh_token: String,
    pub(in crate::slack) access_token: String,
    pub(in crate::slack) expires_at: u64,
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AgentApp {
    pub(in crate::slack) agent: String,
    pub(in crate::slack) team_id: String,
    pub(in crate::slack) team_name: String,
    pub(in crate::slack) app_id: String,
    pub(in crate::slack) client_id: String,
    pub(in crate::slack) client_secret: String,
    pub(in crate::slack) redirect: String,
    pub(in crate::slack) redirects: Vec<String>,
    pub(in crate::slack) authorize_url: String,
    pub(in crate::slack) bot_token: String,
    pub(in crate::slack) bot_user: String,
    pub(in crate::slack) handle: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub(in crate::slack) access: Vec<AppAccess>,
    pub(in crate::slack) owner: String,
    pub(in crate::slack) owner_name: String,
    pub(in crate::slack) app_token: String,
    pub(in crate::slack) events_url: String,
    pub(in crate::slack) signing_secret: String,
    pub(in crate::slack) manifest: String,
    pub(in crate::slack) icon_key: String,
    pub(in crate::slack) icon_set: bool,
    pub(in crate::slack) sync_error: String,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub(in crate::slack) hand_over: bool,
    #[serde(skip)]
    pub(in crate::slack) dm_mirror: Arc<tokio::sync::Mutex<()>>,
    #[serde(flatten)]
    pub(in crate::slack) extra: serde_json::Map<String, Value>,
}

#[derive(Clone, Serialize, Deserialize)]
pub(in crate::slack) struct AppAccess {
    #[serde(flatten)]
    person: Person,
    permission: Option<String>,
}

impl AgentApp {
    pub(in crate::slack) fn set_access(&mut self, person: Person, permission: Option<String>) {
        let entry = AppAccess { person, permission };
        if let Some(slot) = self.access.iter_mut().find(|a| a.person.id == entry.person.id) {
            *slot = entry;
        } else {
            self.access.push(entry);
        }
    }

    pub(in crate::slack) fn allowed(&self, global: &[Person]) -> Vec<Value> {
        let local = self.access.iter().filter_map(|a| {
            let permission = a.permission.as_ref()?;
            Some(json!({ "id": a.person.id, "name": a.person.name, "permission": permission }))
        });
        let inherited = global
            .iter()
            .filter(|p| !self.access.iter().any(|a| a.person.id == p.id))
            .map(|p| json!({ "id": p.id, "name": p.name, "permission": "full", "inherited": true }));
        local.chain(inherited).filter(|p| p["id"] != self.owner).collect()
    }

    pub(in crate::slack) fn access_for(&self, user: &str, global: &[Person]) -> (bool, Option<&str>) {
        if self.owner == user {
            return (true, None);
        }
        if let Some(entry) = self.access.iter().find(|a| a.person.id == user) {
            return (entry.permission.is_some(), entry.permission.as_deref());
        }
        (global.iter().any(|p| p.id == user), None)
    }

    pub(in crate::slack) fn step(&self) -> &'static str {
        if self.bot_token.is_empty() {
            "install"
        } else if self.events_url.is_empty() && self.app_token.is_empty() {
            "appToken"
        } else {
            "ready"
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Person {
    pub(in crate::slack) id: String,
    pub(in crate::slack) name: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Link {
    pub(in crate::slack) key: String,
    pub(in crate::slack) agent: String,
    pub(in crate::slack) at: u64,
    #[serde(default)]
    pub(in crate::slack) app: bool,
    #[serde(default)]
    pub(in crate::slack) place: String,
}

pub fn slack_file_url(url: &str) -> bool {
    if let Ok(fake) = std::env::var("YARD_SLACK_API") {
        let origin: String = fake.trim().splitn(4, '/').take(3).collect::<Vec<_>>().join("/");
        if !origin.is_empty() && url.starts_with(&format!("{origin}/")) {
            return true;
        }
    }
    let Some(rest) = url.strip_prefix("https://") else { return false };
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    !host.contains('@')
        && !host.contains(':')
        && (host == "files.slack.com" || host.ends_with(".slack.com") || host.ends_with(".slack-files.com") || host == "slack-files.com")
}

pub fn api_base() -> String {
    let base = std::env::var("YARD_SLACK_API").ok().filter(|b| !b.trim().is_empty()).unwrap_or_else(|| "https://slack.com/api/".into());
    if base.ends_with('/') {
        base
    } else {
        format!("{base}/")
    }
}

pub fn save(file: &std::path::Path, cfg: &Config) -> std::io::Result<()> {
    use std::{io::Write, os::unix::fs::OpenOptionsExt};
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = file.with_extension("json.tmp");
    let _ = std::fs::remove_file(&tmp);
    let mut f = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&tmp)?;
    f.write_all(&serde_json::to_vec_pretty(cfg)?)?;
    f.sync_all()?;
    std::fs::rename(&tmp, file)
}

pub fn redirect_urls_with(public: &str) -> Vec<String> {
    let mut list: Vec<String> =
        crate::platform::web_origins::allowed_origins().into_iter().filter(|o| o.starts_with("https://")).map(|o| format!("{o}/slack/oauth")).collect();
    if !public.is_empty() {
        list.push(format!("{public}/slack/oauth"));
    }
    let mut seen = Vec::new();
    list.retain(|u| {
        let new = !seen.contains(u);
        seen.push(u.clone());
        new
    });
    list
}

pub fn signed(secret: &str, ts: &str, body: &[u8], signature: &str) -> bool {
    let Some(tag) = signature.strip_prefix("v0=").and_then(unhex) else { return false };
    if secret.is_empty() {
        return false;
    }
    let key = ring::hmac::Key::new(ring::hmac::HMAC_SHA256, secret.as_bytes());
    let mut msg = Vec::with_capacity(body.len() + ts.len() + 4);
    msg.extend_from_slice(b"v0:");
    msg.extend_from_slice(ts.as_bytes());
    msg.push(b':');
    msg.extend_from_slice(body);
    ring::hmac::verify(&key, &msg, &tag).is_ok()
}

pub fn ws_error(e: &tokio_tungstenite::tungstenite::Error) -> String {
    use tokio_tungstenite::tungstenite::Error as E;

    match e {
        E::Http(res) => format!("HTTP {}", res.status()),
        E::Url(_) => "a bad address".into(),
        E::Io(io) => io.kind().to_string(),
        E::Tls(_) => "a TLS failure".into(),
        E::ConnectionClosed | E::AlreadyClosed => "closed".into(),
        _ => "protocol error".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn his_token_goes_to_slacks_own_file_addresses_only() {
        for ok in ["https://files.slack.com/files-pri/T1-F1/a.png", "https://acme.slack.com/files/x", "https://files.slack-files.com/x"] {
            assert!(slack_file_url(ok), "{ok}");
        }
        for no in [
            "http://files.slack.com/x",
            "https://files.slack.com.evil.test/x",
            "https://evil.test/files.slack.com",
            "https://user@files.slack.com/x",
            "https://slack.com.evil.test/",
            "https://notslack.com/x",
            "",
        ] {
            assert!(!slack_file_url(no), "{no}");
        }
    }

    #[test]
    fn an_agents_app_travels_whole_with_fields_this_build_does_not_know() {
        let sent = json!({ "agent": "g1", "appId": "A1", "botToken": "xoxb-1", "mentions": [{ "id": "U1", "name": "Gio" }], "watchedChannels": ["C1"], "future": { "x": 1 } });
        let rec: AgentApp = serde_json::from_value(sent.clone()).unwrap();
        assert_eq!(rec.app_id, "A1");
        let back = serde_json::to_value(&rec).unwrap();
        for k in ["agent", "appId", "botToken", "mentions", "watchedChannels", "future"] {
            assert_eq!(back[k], sent[k], "{k}");
        }
    }
}
