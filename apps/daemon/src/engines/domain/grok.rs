use serde_json::{json, Value};

pub fn models_from(info: &Value) -> Vec<Value> {
    let state = &info["_meta"]["modelState"];
    let current = state["currentModelId"].as_str();
    state["availableModels"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|m| {
            let id = m["modelId"].as_str()?;
            let meta = &m["_meta"];
            const ORDER: [&str; 6] = ["none", "minimal", "low", "medium", "high", "xhigh"];
            let mut efforts: Vec<&str> = meta["reasoningEfforts"].as_array().into_iter().flatten().filter_map(|e| e["value"].as_str()).collect();
            efforts.sort_by_key(|e| ORDER.iter().position(|o| o == e).unwrap_or(ORDER.len()));
            let default = meta["reasoningEfforts"]
                .as_array()
                .and_then(|l| l.iter().find(|e| e["default"] == true))
                .and_then(|e| e["value"].as_str())
                .or(meta["reasoningEffort"].as_str());
            let mut model = json!({ "id": id, "name": m["name"].as_str().unwrap_or(id), "efforts": efforts, "isDefault": Some(id) == current });
            if let Some(d) = default {
                model["defaultEffort"] = json!(d);
            }
            Some(model)
        })
        .collect()
}

pub fn login_line(text: &str) -> Value {
    let first = text.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
    if first.contains("not authenticated") || first.contains("not logged in") {
        return json!({ "installed": true, "loggedIn": false });
    }
    if first.contains("XAI_API_KEY") {
        return json!({ "installed": true, "loggedIn": true, "account": "API key (XAI_API_KEY)" });
    }
    let who = first.rsplit_once(" as ").map(|(_, who)| who.trim_end_matches('.').trim().to_string()).filter(|w| !w.is_empty());
    json!({ "installed": true, "loggedIn": true, "account": who })
}

pub fn device_prompt(text: &str) -> Option<(String, String)> {
    let start = text.find("https://")?;
    let url: String = text[start..].chars().take_while(|c| !c.is_whitespace()).collect();
    if text.len() <= start + url.len() {
        return None;
    }
    let after = text.find("Confirm this code").map(|i| &text[i..]);
    let code = after
        .and_then(|rest| rest.lines().skip(1).map(str::trim).find(|l| !l.is_empty()).map(str::to_string))
        .or_else(|| url.split("user_code=").nth(1).map(|c| c.split('&').next().unwrap_or(c).to_string()))?;
    Some((url, code))
}

pub fn usage_error(message: &str) -> anyhow::Error {
    if message.contains("Authentication required") {
        anyhow::anyhow!("Grok needs you to sign in before it reports its usage limit")
    } else {
        anyhow::anyhow!("{message}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_device_link_and_code_come_out_of_the_cli_output() {
        let text = "\r\nTo sign in, open this URL in your browser:\r\n\r\n  https://accounts.x.ai/oauth2/device?user_code=ABCD-EFGH\r\n\r\n  (Could not open browser automatically — open the URL above manually.)\r\n\r\nConfirm this code in your browser:\r\n\r\n  ABCD-EFGH\r\n\r\nWaiting for authorization...\r\n";
        assert_eq!(device_prompt(text), Some(("https://accounts.x.ai/oauth2/device?user_code=ABCD-EFGH".into(), "ABCD-EFGH".into())));
        assert_eq!(device_prompt("open https://accounts.x.ai/oauth2/dev"), None);
    }

    #[test]
    fn the_login_line_says_who_is_signed_in() {
        assert_eq!(login_line("You are not authenticated.\n\nDefault model: grok-4.6"), json!({ "installed": true, "loggedIn": false }));
        assert_eq!(login_line("You are using XAI_API_KEY.\n")["account"], "API key (XAI_API_KEY)");
        assert_eq!(login_line("You are logged in as me@example.com.\n")["account"], "me@example.com");
    }

    #[test]
    fn models_and_efforts_come_from_initialize() {
        let info = json!({ "_meta": { "modelState": { "currentModelId": "grok-4.6", "availableModels": [
            { "modelId": "grok-4.6", "name": "Grok 4.6", "_meta": { "reasoningEffort": "high", "reasoningEfforts": [
                { "value": "xhigh", "default": false }, { "value": "high", "default": true }, { "value": "low", "default": false } ] } },
            { "modelId": "grok-4.5", "name": "Grok 4.5", "_meta": {} },
        ]}}});
        assert_eq!(
            models_from(&info),
            vec![
                json!({ "id": "grok-4.6", "name": "Grok 4.6", "efforts": ["low", "high", "xhigh"], "defaultEffort": "high", "isDefault": true }),
                json!({ "id": "grok-4.5", "name": "Grok 4.5", "efforts": [], "isDefault": false }),
            ]
        );
    }
}
