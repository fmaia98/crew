use serde_json::{json, Value};

pub fn clean_command(command: &str) -> String {
    for shell in ["/bin/bash -lc ", "/bin/zsh -lc ", "bash -lc ", "zsh -lc "] {
        if let Some(rest) = command.strip_prefix(shell) {
            let rest = rest.trim();
            if let Some(inner) = rest.strip_prefix('\'').and_then(|r| r.strip_suffix('\'')) {
                return inner.replace("'\"'\"'", "'");
            }
            if let Some(inner) = rest.strip_prefix('"').and_then(|r| r.strip_suffix('"')) {
                return inner.replace("\\\"", "\"").replace("\\$", "$").replace("\\`", "`").replace("\\\\", "\\");
            }
            return rest.to_string();
        }
    }
    command.to_string()
}

pub fn config_without_nulls(value: &Value) -> Value {
    match value {
        Value::Object(entries) => {
            Value::Object(entries.iter().filter(|(_, value)| !value.is_null()).map(|(key, value)| (key.clone(), config_without_nulls(value))).collect())
        }
        Value::Array(values) => Value::Array(values.iter().filter(|value| !value.is_null()).map(config_without_nulls).collect()),
        _ => value.clone(),
    }
}

pub fn restricted_config(config: &Value) -> Value {
    let mut overrides = json!({
        "web_search":"disabled", "notify":[], "project_doc_max_bytes":0,
        "features.shell_tool":false, "features.unified_exec":false,
        "features.multi_agent":false, "features.apps":false,
        "features.js_repl":false, "features.code_mode":false,
        "features.browser_use":false, "features.computer_use":false,
        "features.hooks":false, "features.codex_hooks":false,
        "features.image_generation":false, "features.memories":false,
        "plugins._default.enabled":false,
    });
    for section in ["mcp_servers", "plugins", "apps"] {
        let mut disabled = serde_json::Map::new();
        if let Some(entries) = config[section].as_object() {
            for (name, value) in entries {
                let mut entry = config_without_nulls(value);
                if !entry.is_object() {
                    entry = json!({});
                }
                entry["enabled"] = json!(false);
                disabled.insert(name.clone(), entry);
            }
        }
        if section != "mcp_servers" {
            disabled.insert("_default".into(), json!({"enabled":false}));
        }
        overrides[section] = Value::Object(disabled);
    }
    overrides
}

pub fn unload_when_released(params: &mut Value) {
    if !params["config"].is_object() {
        params["config"] = json!({});
    }
    params["config"]["thread_unload_delay_secs"] = json!(0);
}

pub fn thread_lost(e: &anyhow::Error) -> bool {
    let text = format!("{e:#}").to_lowercase();
    text.contains("thread not found") || text.contains("no such thread")
}

pub fn open_approvals(events: &[Value]) -> Vec<String> {
    let start = events.iter().rposition(|e| e["type"] == "turn_started").unwrap_or(0);
    let mut open: Vec<String> = Vec::new();
    for e in &events[start..] {
        let Some(id) = e["requestId"].as_str() else { continue };
        match e["type"].as_str() {
            Some("approval_request") => open.push(id.to_string()),
            Some("approval_resolved") => open.retain(|o| o != id),
            _ => {}
        }
    }
    open
}

#[cfg(test)]
mod thread_tests {
    use super::*;

    use anyhow::anyhow;

    #[test]
    fn a_thread_the_app_server_does_not_know_is_recognised() {
        for lost in
            ["codex turn/start: thread not found: 01a2335c-0c33-72d1-982b-3a347ce8ab69", "codex thread/resume: no such thread: 01a2335c", "no such thread"]
        {
            assert!(thread_lost(&anyhow!("{lost}")), "{lost}");
        }
        for other in [
            "codex turn/start: thread not loaded: 01a2335c",
            "codex turn/start: rate limited",
            "codex thread/resume: rollout is corrupt",
            "This session's folder no longer exists",
        ] {
            assert!(!thread_lost(&anyhow!("{other}")), "{other}");
        }
    }
}

#[cfg(test)]
mod restricted_config_tests {
    use super::*;

    #[test]
    fn optional_config_is_omitted_without_changing_values_or_enabling_tools() {
        let config = json!({
            "mcp_servers": {
                "linear": {"url":"https://example.invalid/mcp", "tool_timeout_sec":null, "http_headers":null},
                "stdio": {"command":"test-mcp", "args":["--test"], "env":{"EMPTY":"", "ABSENT":null}, "tool_timeout_sec":12.5, "required":false}
            },
            "plugins": {"test@local":{"enabled":true,"settings":{"optional":null,"items":[{"optional":null,"value":0}]}}},
            "apps": {"test":{"enabled":true,"default_tools_enabled":null}}
        });
        let before = config.clone();
        let overrides = restricted_config(&config);
        assert_eq!(config, before);
        assert_eq!(overrides["mcp_servers"]["linear"], json!({"url":"https://example.invalid/mcp", "enabled":false}));
        assert_eq!(
            overrides["mcp_servers"]["stdio"],
            json!({"command":"test-mcp","args":["--test"],"env":{"EMPTY":""},"tool_timeout_sec":12.5,"required":false,"enabled":false})
        );
        assert_eq!(overrides["plugins"]["test@local"], json!({"enabled":false,"settings":{"items":[{"value":0}]}}));
        assert_eq!(overrides["apps"]["test"], json!({"enabled":false}));
        assert_eq!(overrides["plugins"]["_default"]["enabled"], false);
        assert_eq!(overrides["apps"]["_default"]["enabled"], false);
        assert_eq!(overrides["features.shell_tool"], false);
    }
}
