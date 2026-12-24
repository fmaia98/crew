use serde_json::{json, Value};

pub fn notion_embed_call(record: &Value, name: &str, args: &mut Value) -> bool {
    if record["server"] != "codex_apps" || record["tool"] != "notion.notion-page-panel" {
        return false;
    }
    match name {
        "notion.notion-authorize-embed-session" => true,
        "notion.notion-prepare-embed-session" => {
            let page = record["result"]["structuredContent"]["page_id"].as_str().or(record["input"]["page_id"].as_str());
            let Some(page) = page.filter(|page| !page.is_empty()) else { return false };
            if args["page_id"].is_null() {
                args["page_id"] = json!(page);
            }
            args["page_id"].as_str().is_some_and(|requested| page.replace('-', "").eq_ignore_ascii_case(&requested.replace('-', "")))
        }
        _ => false,
    }
}

pub fn widget_tool<'a>(catalog: &'a Value, server: &str, origin: &str, requested: &str) -> Option<(&'a str, &'a Value)> {
    let tools = catalog.as_object()?;
    let qualified;
    let name = if let ("codex_apps", Some((namespace, _))) = (server, origin.split_once('.')) {
        if let Some((target, _)) = requested.split_once('.') {
            if target != namespace {
                return None;
            }
            requested
        } else {
            qualified = format!("{namespace}.{requested}");
            &qualified
        }
    } else {
        requested
    };
    tools.get_key_value(name).map(|(name, tool)| (name.as_str(), tool))
}

pub fn visible_to_widget(meta: &Value) -> bool {
    match meta["ui"]["visibility"].as_array() {
        Some(list) => list.iter().any(|v| v == "app"),
        None => true,
    }
}

pub fn codex_event(item: &Value) -> Value {
    let ok = item["status"] == "completed" && item["error"].is_null();
    let text: Vec<&str> = item["result"]["content"]
        .as_array()
        .map(|c| c.iter().filter_map(|b| if b["type"] == "text" { b["text"].as_str() } else { None }).collect())
        .unwrap_or_default();
    let output = if ok { text.join("\n") } else { item["error"]["message"].as_str().unwrap_or("").to_string() };
    let output: String = output.chars().take(4000).collect();
    json!({ "type": "tool_completed", "itemId": item["id"], "ok": ok, "output": if output.is_empty() { Value::Null } else { json!(output) } })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_codex_call_reports_its_text_and_failure() {
        let ok =
            codex_event(&json!({ "id": "c1", "status": "completed", "error": null, "result": { "content": [{ "type": "text", "text": "p95: 8 points" }] } }));
        assert_eq!((ok["ok"].as_bool(), ok["output"].as_str()), (Some(true), Some("p95: 8 points")));
        let failed = codex_event(&json!({ "id": "c1", "status": "failed", "error": { "message": "denied" }, "result": null }));
        assert_eq!((failed["ok"].as_bool(), failed["output"].as_str()), (Some(false), Some("denied")));
    }

    #[test]
    fn hosted_widget_callbacks_use_only_the_origin_apps_namespace() {
        let tools = json!({
            "notion.notion-report-page-load": { "annotations": { "readOnlyHint": true } },
            "slack.other": {},
            "refresh": {},
        });
        let name = |requested| widget_tool(&tools, "codex_apps", "notion.notion-page-panel", requested).map(|(name, _)| name);
        assert_eq!(name("notion-report-page-load"), Some("notion.notion-report-page-load"));
        assert_eq!(name("notion.notion-report-page-load"), Some("notion.notion-report-page-load"));
        assert_eq!(name("slack.other"), None);
        assert_eq!(name("refresh"), None);
        assert_eq!(widget_tool(&tools, "chart", "show_chart", "refresh").map(|(name, _)| name), Some("refresh"));
    }

    #[test]
    fn consent_covers_only_the_notion_panel_and_its_embed_session() {
        let record = json!({ "server": "codex_apps", "tool": "notion.notion-page-panel", "input": { "page_id": "a-b" } });
        let mut missing_page = json!({});
        assert!(notion_embed_call(&record, "notion.notion-prepare-embed-session", &mut missing_page));
        assert_eq!(missing_page["page_id"], "a-b");
        assert!(notion_embed_call(&record, "notion.notion-prepare-embed-session", &mut json!({"page_id":"AB"})));
        assert!(!notion_embed_call(&record, "notion.notion-prepare-embed-session", &mut json!({"page_id":"different"})));
        assert!(notion_embed_call(&record, "notion.notion-authorize-embed-session", &mut json!({})));
        assert!(!notion_embed_call(&record, "notion.notion-update-page", &mut json!({})));
        assert!(!notion_embed_call(&json!({"server":"chart","tool":"chart.show"}), "notion.notion-authorize-embed-session", &mut json!({})));
    }

    #[test]
    fn widget_visibility_defaults_to_both() {
        assert!(visible_to_widget(&json!(null)));
        assert!(visible_to_widget(&json!({ "ui": { "visibility": ["app"] } })));
        assert!(!visible_to_widget(&json!({ "ui": { "visibility": ["model"] } })));
    }
}
