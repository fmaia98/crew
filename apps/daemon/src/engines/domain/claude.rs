use serde_json::{json, Value};

pub fn fallback_models() -> Value {
    let efforts = json!(["low", "medium", "high", "xhigh", "max"]);
    json!([
        { "id": "claude-opus-5-5", "name": "Opus 5.5", "efforts": efforts, "defaultEffort": "high" },
        { "id": "claude-fable-5-2", "name": "Fable 5.2", "efforts": efforts, "defaultEffort": "high" },
        { "id": "claude-sonnet-5-5", "name": "Sonnet 5.5", "efforts": efforts, "defaultEffort": "medium" },
        { "id": "claude-haiku-5-5", "name": "Haiku 5.5", "efforts": efforts, "defaultEffort": "medium" },
    ])
}

pub fn merged_models(lists: &Value, accounts: &[String]) -> Value {
    let read: Vec<(&str, &Vec<Value>)> =
        accounts.iter().filter_map(|a| lists[a.as_str()]["models"].as_array().filter(|l| !l.is_empty()).map(|l| (a.as_str(), l))).collect();
    if read.is_empty() {
        return fallback_models();
    }
    let mut out: Vec<Value> = Vec::new();
    for (i, (_, list)) in read.iter().enumerate() {
        for m in list.iter() {
            if out.iter().any(|o| o["id"] == m["id"]) {
                continue;
            }
            let mut m = m.clone();
            if let Some(o) = m.as_object_mut() {
                o.remove("accounts");
                if i > 0 {
                    o.remove("isDefault");
                }
            }
            out.push(m);
        }
    }
    if read.len() > 1 {
        for m in &mut out {
            let has: Vec<&str> = read.iter().filter(|(_, l)| l.iter().any(|x| x["id"] == m["id"])).map(|(a, _)| *a).collect();
            if has.len() < read.len() {
                m["accounts"] = json!(has);
            }
        }
    }
    json!(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn models_merge_every_accounts_list_and_name_the_accounts_of_one_not_all_have() {
        let m = |id: &str, default: bool| json!({ "id": id, "name": id, "efforts": [], "isDefault": default });
        let accounts = ["default".to_string(), "work".to_string()];
        assert_eq!(merged_models(&json!({}), &accounts), fallback_models());
        let lists = json!({
            "default": { "models": [m("opus", true), m("fable", false)] },
            "work": { "models": [m("sonnet", true), m("opus", false)] },
            "gone": { "models": [m("removed", false)] },
        });
        assert_eq!(
            merged_models(&lists, &accounts),
            json!([
                m("opus", true),
                { "id": "fable", "name": "fable", "efforts": [], "isDefault": false, "accounts": ["default"] },
                { "id": "sonnet", "name": "sonnet", "efforts": [], "accounts": ["work"] },
            ])
        );
        assert_eq!(merged_models(&lists, &accounts[..1]), json!([m("opus", true), m("fable", false)]));
    }
}
