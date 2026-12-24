use serde::{Deserialize, Serialize};

use crate::slack::infra::slack::Person;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Place {
    pub key: String,
    pub agent_id: String,
    pub session_id: String,
    pub name: String,
    pub at: u64,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Approval {
    pub agent: String,
    pub(in crate::slack) session: String,
    pub(in crate::slack) app_id: String,
    pub(in crate::slack) owner: String,
    pub(in crate::slack) person: Person,
    pub(in crate::slack) dm: Option<(String, String)>,
    #[serde(default)]
    pub(in crate::slack) resolved_at: Option<u64>,
}
