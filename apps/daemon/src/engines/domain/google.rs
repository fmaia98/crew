use std::path::Path;

use serde_json::{json, Value};

const EFFORTS: [&str; 7] = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];

pub fn models_from(engine: &str, answer: &Value) -> Vec<Value> {
    if engine == "antigravity" {
        let found = antigravity_models(answer);
        if !found.is_empty() {
            return found;
        }
    }
    let models = &answer["models"];
    models["availableModels"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|m| {
            let id = m["modelId"].as_str()?;
            Some(json!({ "id": id, "name": m["name"].as_str().unwrap_or(id), "efforts": [], "isDefault": models["currentModelId"] == id }))
        })
        .collect()
}

fn antigravity_models(answer: &Value) -> Vec<Value> {
    let options = answer["configOptions"].as_array().cloned().unwrap_or_default();
    let option = |category: &str| options.iter().find(|o| o["category"] == category || o["id"] == category);
    let Some(model) = option("model") else { return Vec::new() };
    let level = option("thought_level").and_then(|o| o["currentValue"].as_str());
    let suffixed: Vec<&str> = answer["models"]["availableModels"].as_array().into_iter().flatten().filter_map(|m| m["modelId"].as_str()).collect();
    model["options"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|o| {
            let id = o["value"].as_str()?;
            let efforts: Vec<&str> = EFFORTS.into_iter().filter(|e| suffixed.contains(&format!("{id}-{e}").as_str())).collect();
            let mut entry = json!({ "id": id, "name": o["name"].as_str().unwrap_or(id), "efforts": efforts, "isDefault": model["currentValue"] == id });
            if let Some(level) = level.filter(|l| efforts.contains(l)) {
                entry["defaultEffort"] = json!(level);
            }
            Some(entry)
        })
        .collect()
}

pub fn needs_login(message: &str) -> bool {
    let lower = message.to_lowercase();
    ["authentication", "authenticate", "api key", "log in", "login"].iter().any(|s| lower.contains(s))
}

pub fn binary(engine: &str) -> &'static str {
    match engine {
        "antigravity" => "agy",
        _ => "gemini",
    }
}

fn quote(text: &str) -> String {
    format!("'{}'", text.replace('\'', "'\\''"))
}

pub fn login_command(engine: &str, dir: Option<&Path>) -> String {
    let Some(dir) = dir else {
        return match engine {
            "antigravity" => "agy login".to_string(),
            _ => "gemini".to_string(),
        };
    };
    let dir = quote(&dir.display().to_string());
    match engine {
        "antigravity" => format!(
            "GEMINI_HOME={dir} AGY_ACP_FORCE_FILE_STORAGE=1 SSH_CONNECTION={} agy acp --gemini-dir {dir} --app-data-dir {} --login",
            quote(crate::engines::domain::acp::AGY_SSH_CONNECTION),
            crate::engines::domain::acp::AGY_APP_DATA_DIR,
        ),
        _ => format!("GEMINI_CLI_HOME={dir} gemini"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn agy_answer() -> Value {
        json!({
            "sessionId": "s",
            "models": {
                "currentModelId": "gemini-4-neon-high",
                "availableModels": [
                    { "modelId": "gemini-4-neon-high", "name": "Gemini 4 Neon (High)" },
                    { "modelId": "gemini-4-neon-xhigh", "name": "Gemini 4 Neon (XHigh)" },
                    { "modelId": "gemini-4-neon-medium", "name": "Gemini 4 Neon (Medium)" },
                    { "modelId": "gemini-4-neon-low", "name": "Gemini 4 Neon (Low)" },
                    { "modelId": "gemini-4-carbon-medium", "name": "Gemini 4 Carbon (Medium)" },
                    { "modelId": "gemini-4-carbon-low", "name": "Gemini 4 Carbon (Low)" },
                    { "modelId": "gemini-pro-orchestrator", "name": "Orchestrator (Carbon)" },
                ]
            },
            "configOptions": [
                { "id": "model", "category": "model", "type": "select", "currentValue": "gemini-4-neon", "options": [
                    { "value": "gemini-4-neon", "name": "Gemini 4 Neon" },
                    { "value": "gemini-4-carbon", "name": "Gemini 4 Carbon" },
                    { "value": "gemini-pro-orchestrator", "name": "Orchestrator (Carbon)" },
                ] },
                { "id": "thought_level", "category": "thought_level", "type": "select", "currentValue": "high", "options": [
                    { "value": "low" }, { "value": "medium" }, { "value": "high" }, { "value": "xhigh" },
                ] },
            ],
            "_meta": { "antigravity": { "tier": { "name": "Google AI Ultra" } } }
        })
    }

    #[test]
    fn antigravity_models_are_the_model_option_with_efforts_from_the_suffixes() {
        assert_eq!(
            models_from("antigravity", &agy_answer()),
            vec![
                json!({ "id": "gemini-4-neon", "name": "Gemini 4 Neon", "efforts": ["low", "medium", "high", "xhigh"], "isDefault": true, "defaultEffort": "high" }),
                json!({ "id": "gemini-4-carbon", "name": "Gemini 4 Carbon", "efforts": ["low", "medium"], "isDefault": false }),
                json!({ "id": "gemini-pro-orchestrator", "name": "Orchestrator (Carbon)", "efforts": [], "isDefault": false }),
            ]
        );
        let mut plain = agy_answer();
        plain["configOptions"] = json!([]);
        assert_eq!(models_from("antigravity", &plain)[0]["id"], "gemini-4-neon-high");
        assert_eq!(models_from("gemini", &agy_answer()).len(), 7);
    }

    #[test]
    fn an_authentication_refusal_means_logged_out() {
        assert!(needs_login("Authentication required"));
        assert!(!needs_login("Session not found"));
    }

    #[test]
    fn login_commands_point_at_the_account_folder() {
        assert_eq!(login_command("antigravity", None), "agy login");
        assert_eq!(login_command("gemini", None), "gemini");
        assert_eq!(
            login_command("antigravity", Some(Path::new("/data/accounts/a1"))),
            "GEMINI_HOME='/data/accounts/a1' AGY_ACP_FORCE_FILE_STORAGE=1 SSH_CONNECTION='127.0.0.1 0 127.0.0.1 0' agy acp --gemini-dir '/data/accounts/a1' --app-data-dir antigravity-acp --login"
        );
        assert_eq!(login_command("gemini", Some(Path::new("/d/it's"))), "GEMINI_CLI_HOME='/d/it'\\''s' gemini");
    }
}
