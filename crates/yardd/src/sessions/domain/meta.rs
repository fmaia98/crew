use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Meta {
    pub id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title_source: Option<String>,
    pub engine: String,
    pub model: String,
    pub effort: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub service_tier: Option<String>,
    pub cwd: String,
    pub status: String,
    pub host: String,
    pub branch: Option<String>,
    pub repo: Option<String>,
    #[serde(default)]
    pub parent: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub handoff_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub handoff_from: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub design: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub needs_design: Option<Value>,
    #[serde(default = "default_permission")]
    pub permission: String,
    #[serde(default = "default_account")]
    pub account: String,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub archived: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    #[serde(default)]
    pub automation: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slack_place: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub priority_pressure: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slack_access: Option<Access>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fresh_context: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub notes_changed: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub chat_style: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_message: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub needs_you: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub needs_connector: Option<Value>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub answering: Vec<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub finished_at: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turn_ended_at: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_turn: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub claude_resume_at: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub claude_resume_hold: Option<ClaudeResumeHold>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub background: Vec<String>,
    #[serde(default)]
    pub pending: Vec<Value>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub waiting: Vec<Value>,
    pub created_at: u64,
    pub updated_at: u64,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Access {
    pub id: String,
    pub text: String,
    pub origin: Value,
    pub notice: String,
}

impl Access {
    pub fn event(&self) -> Value {
        json!({
            "type": "approval_request", "kind": "slackAccess", "requestId": self.id,
            "title": self.text, "detail": self.origin["userName"].as_str().unwrap_or("Slack guest"),
        })
    }
}

impl Meta {
    pub fn priority_slack_place(&self) -> bool {
        self.agent.is_some() && self.slack_place.is_some()
    }
}

pub fn default_permission() -> String {
    "ask".to_string()
}

fn default_account() -> String {
    crate::shared::account::DEFAULT.to_string()
}

pub const PERMISSIONS: [&str; 4] = ["ask", "acceptEdits", "plan", "full"];

pub struct Worktree {
    pub branch: String,
    pub repo: String,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct ClaudeResumeHold {
    pub(crate) token: String,
    pub(crate) until: u64,
}

pub fn queued_event(events: &[Value]) -> Option<&Value> {
    events.iter().rev().find(|e| e["type"] == "queued")
}

pub fn queued_reason(events: &[Value]) -> String {
    queued_event(events).and_then(|e| e["reason"].as_str()).unwrap_or("waiting for room on the host").to_string()
}
