use serde_json::{json, Value};

pub fn merge_claude_turn(kept: &Value, turn: &Value) -> Value {
    let mut out = turn.clone();
    if let (Some(old), Some(new)) = (kept["windows"].as_object(), out.get_mut("windows").and_then(Value::as_object_mut)) {
        for (name, window) in old {
            new.entry(name.clone()).or_insert_with(|| window.clone());
        }
    }
    keep_claude_resets(kept, out)
}

pub fn keep_claude_resets(kept: &Value, mut new: Value) -> Value {
    if let Some(obj) = new.as_object_mut() {
        if !obj.contains_key("resets") {
            for key in ["resets", "resetsReadAt"] {
                if let Some(v) = kept.get(key).filter(|v| !v.is_null()) {
                    obj.insert(key.into(), v.clone());
                }
            }
        }
    }
    new
}

pub fn codex_from_read(answer: &Value) -> Option<Value> {
    let mut out = answer.get("rateLimits").filter(|l| l.is_object())?.clone();
    let obj = out.as_object_mut()?;
    if let Some(by) = answer.get("rateLimitsByLimitId").filter(|v| v.is_object()) {
        obj.insert("byLimitId".into(), by.clone());
    }
    if let Some(credits) = answer.get("rateLimitResetCredits").filter(|v| v.is_object()) {
        obj.insert("resetCredits".into(), credits.clone());
    }
    Some(out)
}

pub fn merge_codex_update(kept: &Value, update: &Value) -> Value {
    let Some(old) = kept.as_object() else { return update.clone() };
    let id = update["limitId"].as_str();
    let main = old.get("limitId").and_then(Value::as_str);
    let mut out = match (id, main) {
        (Some(id), Some(main)) if id != main => kept.clone(),
        _ => {
            let mut out = update.clone();
            if let Some(new) = out.as_object_mut() {
                for key in ["byLimitId", "resetCredits"] {
                    if let (false, Some(v)) = (new.contains_key(key), old.get(key)) {
                        new.insert(key.into(), v.clone());
                    }
                }
            }
            out
        }
    };
    if let (Some(id), Some(by)) = (id, out.get_mut("byLimitId").and_then(Value::as_object_mut)) {
        by.insert(id.to_string(), update.clone());
    }
    out
}

fn seconds(v: &Value) -> Option<f64> {
    if let Some(n) = v.as_f64() {
        return Some(if n > 1e12 { n / 1000.0 } else { n });
    }
    let s = v.as_str()?.trim();
    if let Ok(n) = s.parse::<f64>() {
        return seconds(&json!(n));
    }
    if let Ok(t) = chrono::DateTime::parse_from_rfc3339(s) {
        return Some(t.timestamp_millis() as f64 / 1000.0);
    }
    chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").ok().and_then(|d| d.and_hms_opt(0, 0, 0)).map(|t| t.and_utc().timestamp() as f64)
}

fn cycle(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => Some(s.to_ascii_uppercase()).filter(|s| s.contains("WEEK") || s.contains("MONTH")),
        Value::Object(o) => o.values().find_map(cycle),
        _ => None,
    }
}

pub fn grok_from_billing(answer: &Value) -> Option<Value> {
    let config = [&answer["config"], &answer["billing"], answer].into_iter().find(|c| c["creditUsagePercent"].is_number())?;
    let percent = config["creditUsagePercent"].as_f64()?;
    let period = &config["currentPeriod"];
    let start = seconds(&period["start"]).or_else(|| seconds(&config["billingPeriodStart"]));
    let end = seconds(&period["end"]).or_else(|| seconds(&config["billingPeriodEnd"]));
    let named = cycle(&config["billingCycle"]).or_else(|| cycle(&answer["billingCycle"])).or_else(|| cycle(&config["history"][0]["billingCycle"]));
    let days = start.zip(end).map(|(s, e)| (e - s) / 86400.0);
    let (key, label) = match (named.as_deref(), days) {
        (Some(c), _) if c.contains("WEEK") => ("week", "Week"),
        (Some(c), _) if c.contains("MONTH") => ("month", "Month"),
        (_, Some(d)) if d >= 25.0 => ("month", "Month"),
        (_, Some(d)) if d >= 6.0 => ("week", "Week"),
        _ => ("period", "Billing period"),
    };
    Some(json!({ "windows": { key: { "utilization": percent / 100.0, "resetsAt": end, "label": label } } }))
}

pub fn antigravity_from_usage(answer: &Value) -> Option<Value> {
    if answer["status"] != "SUCCESS" {
        return None;
    }
    let mut windows = serde_json::Map::new();
    for group in answer["command"]["data"]["groups"].as_array()? {
        let name = group["name"].as_str().map(str::trim).filter(|n| !n.is_empty()).unwrap_or("Antigravity");
        let name = name.strip_suffix(" models").or_else(|| name.strip_suffix(" Models")).unwrap_or(name);
        for bucket in group["buckets"].as_array().into_iter().flatten() {
            let (Some(id), Some(left)) = (bucket["id"].as_str(), bucket["remaining_fraction"].as_f64().filter(|f| f.is_finite())) else { continue };
            let window = match bucket["window"].as_str() {
                Some("5h") => "5-hour",
                Some("weekly") => "Week",
                _ => bucket["name"].as_str().unwrap_or("Quota"),
            };
            let resets = bucket["reset_time"].as_str().and_then(|t| chrono::DateTime::parse_from_rfc3339(t).ok()).map(|t| t.timestamp()).filter(|t| *t > 0);
            windows.insert(
                id.to_string(),
                json!({ "utilization": (1.0 - left).clamp(0.0, 1.0), "resetsAt": resets, "label": format!("{window} · {name}"), "order": windows.len() }),
            );
        }
    }
    (!windows.is_empty()).then(|| json!({ "windows": windows }))
}

#[cfg(test)]
mod tests {
    use super::*;

    const AGY_USAGE: &str = r#"{"conversation_id":"","status":"SUCCESS","response":"…","duration_seconds":0,"num_turns":0,"usage":{"input_tokens":0,"output_tokens":0,"total_tokens":0},"command":{"name":"usage","data":{"description":"…","groups":[{"name":"Gemini Models","description":"…","buckets":[{"id":"gemini-weekly","name":"Weekly Limit Remaining","window":"weekly","remaining_fraction":0.9974921345710754,"reset_time":"2026-12-17T13:22:11Z"},{"id":"gemini-5h","name":"Five Hour Limit Remaining","window":"5h","remaining_fraction":0.9899688363075256,"reset_time":"2026-12-10T18:22:11Z"}]},{"name":"Claude and GPT models","description":"…","buckets":[{"id":"3p-weekly","name":"Weekly Limit Remaining","window":"weekly","remaining_fraction":1},{"id":"3p-5h","name":"Five Hour Limit Remaining","window":"5h","remaining_fraction":0.4,"reset_time":"1970-01-01T00:00:00Z"}]}]}}}"#;

    #[test]
    fn antigravity_usage_reads_every_bucket_of_every_group() {
        let usage = antigravity_from_usage(&serde_json::from_str(AGY_USAGE).unwrap()).unwrap();
        let w = &usage["windows"];
        assert_eq!(w.as_object().unwrap().len(), 4);
        assert_eq!(w["gemini-5h"]["label"], "5-hour · Gemini");
        assert_eq!(w["gemini-weekly"]["label"], "Week · Gemini");
        assert_eq!(w["3p-5h"]["label"], "5-hour · Claude and GPT");
        assert!((w["gemini-5h"]["utilization"].as_f64().unwrap() - 0.0100311636924744).abs() < 1e-9);
        assert_eq!(w["gemini-5h"]["resetsAt"], 1_796_926_931);
        assert_eq!(w["3p-weekly"]["utilization"], 0.0);
        assert_eq!(w["3p-weekly"]["resetsAt"], Value::Null);
        assert_eq!(w["3p-5h"]["resetsAt"], Value::Null);
        let order: Vec<_> = ["gemini-weekly", "gemini-5h", "3p-weekly", "3p-5h"].iter().map(|k| w[k]["order"].as_u64().unwrap()).collect();
        assert_eq!(order, [0, 1, 2, 3]);
    }

    #[test]
    fn antigravity_usage_without_figures_is_none() {
        assert_eq!(antigravity_from_usage(&json!({ "status": "ERROR", "response": "Please sign in" })), None);
        assert_eq!(
            antigravity_from_usage(
                &json!({ "status": "SUCCESS", "command": { "name": "usage", "data": { "groups": [{ "name": "Gemini Models", "buckets": [{ "id": "gemini-5h", "window": "5h" }] }] } } })
            ),
            None
        );
        assert_eq!(antigravity_from_usage(&json!({})), None);
    }

    #[test]
    fn a_turn_keeps_the_windows_it_did_not_mention() {
        let kept = json!({ "windows": { "five_hour": { "utilization": 0.1, "resetsAt": 5 }, "seven_day_fable": { "utilization": 0.04, "resetsAt": 9 } } });
        let turn = json!({ "status": "allowed", "windows": { "five_hour": { "utilization": 0.47, "resetsAt": 6 } } });
        assert_eq!(
            merge_claude_turn(&kept, &turn),
            json!({ "status": "allowed", "windows": { "five_hour": { "utilization": 0.47, "resetsAt": 6 }, "seven_day_fable": { "utilization": 0.04, "resetsAt": 9 } } })
        );
        assert_eq!(merge_claude_turn(&Value::Null, &turn), turn);
    }

    #[test]
    fn codex_keeps_its_full_resets_and_other_limits() {
        let answer = json!({
            "rateLimits": { "limitId": "codex", "primary": { "usedPercent": 52, "windowDurationMins": 10080, "resetsAt": 1795787772 }, "secondary": null },
            "rateLimitsByLimitId": { "codex": { "limitId": "codex" } },
            "rateLimitResetCredits": { "availableCount": 3, "credits": [{ "id": "c1", "status": "available", "expiresAt": 1796164004, "title": "Full reset" }] },
        });
        let kept = codex_from_read(&answer).unwrap();
        assert_eq!(kept["primary"]["usedPercent"], 52);
        assert_eq!(kept["resetCredits"]["availableCount"], 3);
        assert_eq!(kept["byLimitId"]["codex"]["limitId"], "codex");
        assert!(codex_from_read(&json!({ "rateLimits": null })).is_none());

        let update = json!({ "limitId": "codex", "primary": { "usedPercent": 60, "windowDurationMins": 10080, "resetsAt": 1795787772 } });
        let merged = merge_codex_update(&kept, &update);
        assert_eq!(merged["primary"]["usedPercent"], 60);
        assert_eq!(merged["resetCredits"]["availableCount"], 3);
        assert_eq!(merged["byLimitId"]["codex"]["primary"]["usedPercent"], 60);

        let other = json!({ "limitId": "codex_spark", "primary": { "usedPercent": 9 } });
        let merged = merge_codex_update(&merged, &other);
        assert_eq!(merged["primary"]["usedPercent"], 60);
        assert_eq!(merged["byLimitId"]["codex_spark"]["primary"]["usedPercent"], 9);

        assert_eq!(merge_codex_update(&Value::Null, &update), update);
    }

    #[test]
    fn grok_billing_becomes_one_window_with_its_reset() {
        let answer = json!({
            "creditUsagePercent": 23,
            "currentPeriod": { "start": "2026-11-24T00:00:00Z", "end": "2026-12-01T00:00:00Z" },
            "billingCycle": "WEEKLY",
        });
        let end = chrono::DateTime::parse_from_rfc3339("2026-12-01T00:00:00Z").unwrap().timestamp() as f64;
        assert_eq!(grok_from_billing(&answer).unwrap(), json!({ "windows": { "week": { "utilization": 0.23, "resetsAt": end, "label": "Week" } } }));

        let nested = json!({ "config": { "creditUsagePercent": 50, "currentPeriod": { "start": 1_700_000_000_000u64, "end": 1_702_592_000_000u64 } } });
        let w = &grok_from_billing(&nested).unwrap()["windows"]["month"];
        assert_eq!((w["utilization"].as_f64(), w["resetsAt"].as_f64(), w["label"].as_str()), (Some(0.5), Some(1_702_592_000.0), Some("Month")));

        let dated = json!({ "creditUsagePercent": 5, "billingPeriodEnd": "2026-12-01" });
        assert_eq!(grok_from_billing(&dated).unwrap()["windows"]["period"]["resetsAt"], json!(end));

        assert!(grok_from_billing(&json!({ "prepaidBalance": 0 })).is_none());
        assert!(grok_from_billing(&Value::Null).is_none());
    }
}
