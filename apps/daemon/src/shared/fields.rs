use anyhow::{Context, Result};
use serde_json::Value;

pub fn str_field<'a>(msg: &'a Value, key: &str) -> Result<&'a str> {
    msg[key].as_str().with_context(|| format!("missing `{key}`"))
}

pub fn account_field(msg: &Value) -> &str {
    msg["account"].as_str().filter(|a| !a.is_empty()).unwrap_or(crate::shared::account::DEFAULT)
}
