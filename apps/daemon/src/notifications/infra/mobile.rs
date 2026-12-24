use std::path::PathBuf;
use std::sync::Mutex;

use anyhow::Result;
use serde_json::{json, Value};

use crate::notifications::domain::mobile::{phone_origins, testflight_url};

const MAX_DEVICES: usize = 5;

pub struct Mobile {
    pub push: Option<crate::notifications::infra::push::Push>,
    data: PathBuf,
    inner: Mutex<Inner>,
}

#[derive(Default)]
pub(in crate::notifications) struct Inner {
    configured: bool,
    devices: Vec<Value>,
    live: Vec<String>,
}

impl Mobile {
    pub fn load(data: PathBuf) -> Self {
        let saved = std::fs::read(data.join("mobile.json")).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).unwrap_or(Value::Null);
        let inner = Inner { configured: saved["configured"] == true, devices: saved["devices"].as_array().cloned().unwrap_or_default(), live: Vec::new() };
        Self { push: crate::notifications::infra::push::Push::load(&data), data, inner: Mutex::new(inner) }
    }

    pub fn status(&self) -> Value {
        let inner = self.inner.lock().unwrap();
        json!({
            "configured": inner.configured,
            "push": self.push.is_some(),
            "testFlightUrl": testflight_url(std::env::var("YARD_TESTFLIGHT_URL").ok()),
            "devices": inner.devices,
            "live": inner.live,
            "origins": phone_origins(&crate::platform::web_origins::allowed_origins()),
        })
    }

    pub fn connected(&self, device: Option<&str>) -> Result<String> {
        let name = device.map(|d| d.trim().chars().take(60).collect::<String>()).filter(|d| !d.is_empty()).unwrap_or_else(|| "iPhone".into());
        let mut inner = self.inner.lock().unwrap();
        inner.configured = true;
        inner.live.push(name.clone());
        seen(&mut inner, &name);
        self.save(&inner)?;
        Ok(name)
    }

    pub fn disconnected(&self, name: &str) {
        let mut inner = self.inner.lock().unwrap();
        if let Some(i) = inner.live.iter().position(|n| n == name) {
            inner.live.remove(i);
        }
        seen(&mut inner, name);
        let _ = self.save(&inner);
    }

    fn save(&self, inner: &Inner) -> Result<()> {
        std::fs::create_dir_all(&self.data)?;
        let tmp = self.data.join("mobile.json.tmp");
        std::fs::write(&tmp, json!({ "configured": inner.configured, "devices": inner.devices }).to_string())?;
        std::fs::rename(tmp, self.data.join("mobile.json"))?;
        Ok(())
    }
}

fn seen(inner: &mut Inner, name: &str) {
    inner.devices.retain(|d| d["name"] != name);
    inner.devices.insert(0, json!({ "name": name, "lastSeen": crate::platform::clock::now_ms() }));
    inner.devices.truncate(MAX_DEVICES);
}
