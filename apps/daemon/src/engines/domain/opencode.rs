use anyhow::{Context, Result};
use jsonc_parser::cst::{CstInputValue, CstRootNode};
use serde_json::{json, Value};

const POPULAR: [&str; 8] = ["anthropic", "openai", "github-copilot", "xai", "google", "openrouter", "opencode", "deepseek"];

fn picker_model(full: String, name: String, mut efforts: Vec<String>) -> Value {
    let provider = full.split('/').next().unwrap_or("");
    const ORDER: [&str; 7] = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
    efforts.sort_by_key(|e| (ORDER.iter().position(|o| o == e).unwrap_or(ORDER.len()), e.clone()));
    efforts.dedup();
    efforts.retain(|e| e != "default");
    if !efforts.is_empty() {
        efforts.insert(0, "default".into());
    }
    let mut model = json!({ "id": full, "name": if name == full { name } else { format!("{name} ({provider})") }, "efforts": efforts });
    if !efforts.is_empty() {
        model["defaultEffort"] = json!("default");
    }
    model
}

pub fn parse_models(text: &str) -> Vec<Value> {
    let mut out = Vec::new();
    let mut id: Option<String> = None;
    let mut body = String::new();
    let mut flush = |id: &mut Option<String>, body: &mut String| {
        if let Some(full) = id.take() {
            let m: Value = serde_json::from_str(body).unwrap_or(Value::Null);
            let name = m["name"].as_str().unwrap_or(&full).to_string();
            let efforts: Vec<String> = m["variants"].as_object().map(|v| v.keys().cloned().collect()).unwrap_or_default();
            out.push(picker_model(full, name, efforts));
        }
        body.clear();
    };
    for line in text.lines() {
        let top = !line.starts_with([' ', '\t', '{', '}', '[', ']', '"']) && !line.trim().is_empty();
        if top && line.contains('/') && !line.contains(' ') {
            flush(&mut id, &mut body);
            id = Some(line.trim().to_string());
        } else if id.is_some() {
            body.push_str(line);
            body.push('\n');
        }
    }
    flush(&mut id, &mut body);
    out
}

pub fn parse_api_models(answer: &Value) -> Vec<Value> {
    answer["data"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|m| {
            if m["enabled"] == false {
                return None;
            }
            let provider = m["providerID"].as_str()?;
            let id = m["id"].as_str()?;
            let full = format!("{provider}/{id}");
            let name = m["name"].as_str().unwrap_or(&full).to_string();
            let efforts = m["variants"].as_array().into_iter().flatten().filter_map(|v| v["id"].as_str().map(str::to_string)).collect();
            Some(picker_model(full, name, efforts))
        })
        .collect()
}

pub fn v2_permission_config(content: &str) -> Result<String> {
    let root = CstRootNode::parse(content, &Default::default()).map_err(|_| anyhow::anyhow!("OpenCode's inline config is invalid JSONC"))?;
    let config = root.object_value_or_create().context("OpenCode's inline config must be an object")?;
    let permissions = config.array_value_or_create("permissions").context("OpenCode's inline permissions must be an array")?;
    for action in ["edit", "shell", "webfetch"] {
        permissions.append(CstInputValue::Object(vec![("action".into(), action.into()), ("resource".into(), "*".into()), ("effect".into(), "ask".into())]));
    }
    Ok(root.to_string())
}

pub fn go_windows(answer: &Value) -> Option<Value> {
    let report = answer.get("usage").unwrap_or(&answer["data"]["go"]);
    let mut windows = serde_json::Map::new();
    for (field, id, label) in [("rolling", "five_hour", "5-hour"), ("weekly", "seven_day", "Week"), ("monthly", "month", "Month")] {
        let window = &report[field];
        let Some(percent) = window["percent"].as_f64().filter(|p| (0.0..=100.0).contains(p)) else { continue };
        let resets = window["resetsAt"]
            .as_i64()
            .map(|ms| ms / 1000)
            .or_else(|| window["resetsAt"].as_str().and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok()).map(|t| t.timestamp()));
        windows.insert(id.to_owned(), json!({ "utilization": percent / 100.0, "resetsAt": resets, "label": label }));
    }
    (!windows.is_empty()).then(|| json!({ "windows": windows }))
}

pub fn dechunk(mut data: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    while let Some(eol) = data.windows(2).position(|w| w == b"\r\n") {
        let size = usize::from_str_radix(String::from_utf8_lossy(&data[..eol]).trim(), 16).unwrap_or(0);
        if size == 0 || data.len() < eol + 2 + size {
            break;
        }
        out.extend_from_slice(&data[eol + 2..eol + 2 + size]);
        data = &data[(eol + 4 + size).min(data.len())..];
    }
    out
}

pub fn default_inputs(method: &Value) -> Option<serde_json::Map<String, Value>> {
    let mut inputs = serde_json::Map::new();
    for p in method["prompts"].as_array().into_iter().flatten() {
        let when = &p["when"];
        if when.is_object() {
            let have = inputs.get(when["key"].as_str().unwrap_or("")).and_then(|v| v.as_str()).unwrap_or("");
            let is = have == when["value"].as_str().unwrap_or("");
            if (when["op"] == "eq") != is {
                continue;
            }
        }
        match p["type"].as_str() {
            Some("select") => {
                inputs.insert(p["key"].as_str()?.to_string(), p["options"][0]["value"].clone());
            }
            _ => return None,
        }
    }
    Some(inputs)
}

pub fn ways_in(providers: &Value, methods: &Value) -> Vec<Value> {
    let connected: Vec<&str> = providers["connected"].as_array().map(|l| l.iter().filter_map(|x| x.as_str()).collect()).unwrap_or_default();
    let mut list: Vec<Value> = providers["all"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|p| {
            let id = p["id"].as_str()?;
            let ways: Vec<Value> = match methods[id].as_array() {
                Some(list) => list
                    .iter()
                    .enumerate()
                    .filter(|(_, m)| match m["type"].as_str() {
                        Some("api") => m["prompts"].as_array().is_none_or(|p| p.is_empty()),
                        _ => default_inputs(m).is_some(),
                    })
                    .map(|(i, m)| json!({ "index": i, "type": m["type"], "label": m["label"] }))
                    .collect(),
                None => vec![json!({ "index": 0, "type": "api", "label": "API key" })],
            };
            (!ways.is_empty()).then(|| json!({ "id": id, "name": p["name"].as_str().unwrap_or(id), "connected": connected.contains(&id), "methods": ways }))
        })
        .collect();
    let rank = |p: &Value| {
        let id = p["id"].as_str().unwrap_or("");
        (
            !p["connected"].as_bool().unwrap_or(false),
            POPULAR.iter().position(|x| *x == id).unwrap_or(POPULAR.len()),
            p["name"].as_str().unwrap_or("").to_lowercase(),
        )
    };
    list.sort_by_key(rank);
    list
}

pub fn device_code(text: &str) -> Option<String> {
    text.split(|c: char| c.is_whitespace() || c == ':' || c == '"' || c == '\'')
        .find(|w| {
            let parts: Vec<&str> = w.split('-').collect();
            parts.len() == 2 && parts.iter().all(|p| (4..=5).contains(&p.len()) && p.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit()))
        })
        .map(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verbose_models_become_picker_models() {
        let text = "opencode/big-pickle\n{\n  \"id\": \"big-pickle\",\n  \"name\": \"Big Pickle\",\n  \"variants\": {}\n}\nanthropic/claude-x\n{\n  \"name\": \"Claude X\",\n  \"variants\": {\n    \"high\": { \"thinking\": 1 },\n    \"max\": {}\n  }\n}\n";
        let models = parse_models(text);
        assert_eq!(
            models,
            vec![
                json!({ "id": "opencode/big-pickle", "name": "Big Pickle (opencode)", "efforts": [] }),
                json!({ "id": "anthropic/claude-x", "name": "Claude X (anthropic)", "efforts": ["default", "high", "max"], "defaultEffort": "default" }),
            ]
        );
    }

    #[test]
    fn v2_approval_rules_append_to_inline_jsonc() {
        let content = r#"{
            // Keep the user's inline settings and existing rule order.
            "model": "opencode-go/fake-go",
            "permissions": [{"action":"read","resource":"*","effect":"allow"}],
        }"#;
        let config = v2_permission_config(content).unwrap();
        assert!(config.contains("Keep the user's inline settings"));
        let rendered = config.find(r#""edit""#).unwrap();
        assert!(config.find(r#""read""#).unwrap() < rendered);
        let empty: Value = serde_json::from_str(&v2_permission_config("").unwrap()).unwrap();
        assert_eq!(
            empty["permissions"],
            json!([
                {"action":"edit","resource":"*","effect":"ask"},
                {"action":"shell","resource":"*","effect":"ask"},
                {"action":"webfetch","resource":"*","effect":"ask"}
            ])
        );
    }

    #[test]
    fn signed_in_v2_usage_reads_millisecond_resets() {
        let report = go_windows(&json!({ "data": { "go": {
            "rolling": { "percent": 40, "resetsAt": 1795273200000_i64 },
            "weekly": { "percent": 0, "resetsAt": null },
        } } }))
        .unwrap();
        assert_eq!(
            report["windows"]["five_hour"],
            json!({
                "utilization": 0.4, "label": "5-hour", "resetsAt": 1795273200_i64
            })
        );
        assert_eq!(report["windows"]["seven_day"]["utilization"], 0.0);
    }

    #[test]
    fn go_usage_reads_the_three_windows_and_reset_times() {
        let report = go_windows(&json!({ "usage": {
            "rolling": { "percent": 100, "resetsAt": "2026-11-21T15:00:00.000Z" },
            "weekly": { "percent": 35, "resetsAt": null },
            "monthly": { "percent": 0, "resetsAt": "bad-date" },
        }}))
        .unwrap();
        assert_eq!(
            report["windows"]["five_hour"],
            json!({
                "utilization": 1.0, "label": "5-hour", "resetsAt": 1795273200_i64
            })
        );
        assert_eq!(report["windows"]["seven_day"]["utilization"], 0.35);
        assert_eq!(report["windows"]["month"]["utilization"], 0.0);
        assert!(go_windows(&json!({ "usage": { "rolling": { "percent": 105 } } })).is_none());
    }

    #[test]
    fn api_models_keep_nested_ids_names_and_efforts() {
        let answer = json!({ "data": [
            { "providerID": "opencode", "id": "gpt-5.6-terra", "modelID": "provider-terra", "enabled": true, "name": "GPT 5.6 Terra", "variants": [{ "id": "max" }, { "id": "low" }] },
            { "providerID": "cloudflare-workers-ai", "id": "@cf/openai/gpt-oss-120b", "modelID": "upstream-oss", "enabled": true, "name": "GPT OSS 120B", "variants": [] },
            { "providerID": "opencode", "id": "disabled", "modelID": "disabled", "enabled": false, "name": "Unavailable", "variants": [] },
        ]});
        assert_eq!(
            parse_api_models(&answer),
            vec![
                json!({ "id": "opencode/gpt-5.6-terra", "name": "GPT 5.6 Terra (opencode)", "efforts": ["default", "low", "max"], "defaultEffort": "default" }),
                json!({ "id": "cloudflare-workers-ai/@cf/openai/gpt-oss-120b", "name": "GPT OSS 120B (cloudflare-workers-ai)", "efforts": [] }),
            ]
        );
    }

    #[test]
    fn a_sign_in_works_from_the_app_when_its_prompts_have_defaults() {
        let copilot = json!({ "type": "oauth", "prompts": [
            { "type": "select", "key": "deploymentType", "options": [{ "value": "github.com" }, { "value": "enterprise" }] },
            { "type": "text", "key": "enterpriseUrl", "when": { "key": "deploymentType", "op": "eq", "value": "enterprise" } },
        ]});
        assert_eq!(default_inputs(&copilot).unwrap()["deploymentType"], "github.com");
        let gitlab = json!({ "type": "oauth", "prompts": [{ "type": "text", "key": "instanceUrl" }] });
        assert!(default_inputs(&gitlab).is_none());
    }

    #[test]
    fn providers_are_offered_connected_and_popular_first() {
        let providers = json!({
            "all": [{ "id": "zeta", "name": "Zeta" }, { "id": "anthropic", "name": "Anthropic" }, { "id": "gitlab", "name": "GitLab" }, { "id": "mine", "name": "Mine" }],
            "connected": ["mine"],
        });
        let methods = json!({ "gitlab": [{ "type": "oauth", "label": "GitLab OAuth", "prompts": [{ "type": "text", "key": "instanceUrl" }] }] });
        let list = ways_in(&providers, &methods);
        let ids: Vec<&str> = list.iter().map(|p| p["id"].as_str().unwrap()).collect();
        assert_eq!(ids, ["mine", "anthropic", "zeta"]);
        assert_eq!(list[1]["methods"], json!([{ "index": 0, "type": "api", "label": "API key" }]));
    }

    #[test]
    fn device_codes_are_found_in_instructions() {
        assert_eq!(device_code("Enter code: ABCD-1234").as_deref(), Some("ABCD-1234"));
        assert_eq!(device_code("Open the page and sign in"), None);
    }

    #[test]
    fn chunked_bodies_are_joined() {
        assert_eq!(dechunk(b"4\r\ntrue\r\n0\r\n\r\n"), b"true");
    }
}
