use std::collections::HashMap;

use serde_json::{json, Value};

#[derive(Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(untagged)]
pub enum Device {
    Private(String),
    Named { token: String },
}

impl Device {
    pub(in crate::notifications) fn token(&self) -> &str {
        match self {
            Self::Private(t) | Self::Named { token: t } => t,
        }
    }
}

pub type Devices = HashMap<String, Device>;

pub struct Notice {
    pub(in crate::notifications) devices: Devices,
    pub(in crate::notifications) session: String,
    pub(in crate::notifications) title: &'static str,
    pub(in crate::notifications) body: &'static str,
    pub(in crate::notifications) source: String,
}

impl Notice {
    pub(in crate::notifications) fn payload(&self, id: &str, device: &Device) -> Value {
        let show = matches!(device, Device::Named { .. });
        let mut alert = json!({"title":self.title, "body":self.body});
        if show && !self.source.is_empty() {
            alert["title"] = json!(self.source);
            alert["subtitle"] = json!(self.title);
        }
        json!({
            "aps":{"alert":alert,"sound":"default","thread-id":format!("{id}:{}", self.session)},
            "registration":id, "sessionHash":self.session
        })
    }
}
