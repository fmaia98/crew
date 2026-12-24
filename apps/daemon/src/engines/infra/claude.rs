use serde_json::{json, Value};

pub fn usage_every() -> Option<std::time::Duration> {
    match std::env::var("YARD_CLAUDE_USAGE_EVERY_MS").ok().and_then(|v| v.trim().parse::<u64>().ok()) {
        Some(0) => None,
        Some(ms) => Some(std::time::Duration::from_millis(ms)),
        None => Some(std::time::Duration::from_secs(10 * 60)),
    }
}

pub fn models_every() -> Option<std::time::Duration> {
    match std::env::var("YARD_CLAUDE_MODELS_EVERY_MS").ok().and_then(|v| v.trim().parse::<u64>().ok()) {
        Some(0) => None,
        Some(ms) => Some(std::time::Duration::from_millis(ms)),
        None => Some(std::time::Duration::from_secs(24 * 3600)),
    }
}

fn models_file() -> std::path::PathBuf {
    crate::platform::paths::data_dir().join("claude-models.json")
}

pub fn load_model_lists() -> Value {
    std::fs::read(models_file()).ok().and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok()).filter(Value::is_object).unwrap_or_else(|| json!({}))
}

pub fn save_model_lists(lists: &Value) {
    let file = models_file();
    let tmp = file.with_extension("json.tmp");
    if std::fs::write(&tmp, lists.to_string()).is_ok() {
        let _ = std::fs::rename(&tmp, file);
    }
}

pub fn claude_accounts(accounts: &crate::engines::infra::accounts::Accounts) -> Vec<String> {
    let mut all = vec![crate::shared::account::DEFAULT.to_string()];
    all.extend(accounts.all().into_iter().filter(|a| a.engine == "claude").map(|a| a.id));
    all
}
