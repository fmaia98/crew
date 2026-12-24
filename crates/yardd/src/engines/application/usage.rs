use serde_json::Value;

pub const RESETS_EVERY: f64 = 30.0 * 60.0;

pub fn claude_resets_fresh(kept: &Value, now: f64) -> bool {
    kept["resetsReadAt"].as_f64().is_some_and(|at| now - at < RESETS_EVERY && now >= at)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::engines::domain::usage::{keep_claude_resets, merge_claude_turn};

    #[test]
    fn claude_reset_grants_outlive_turns_and_reports_that_skip_them() {
        let kept = json!({ "windows": { "five_hour": { "utilization": 0.2, "resetsAt": 6 } }, "resets": [{ "id": "free", "left": 1 }], "resetsReadAt": 100.0 });
        let turn = json!({ "windows": { "five_hour": { "utilization": 0.3, "resetsAt": 6 } } });
        assert_eq!(merge_claude_turn(&kept, &turn)["resets"][0]["id"], "free");
        let report = json!({ "windows": {} });
        assert_eq!(keep_claude_resets(&kept, report)["resetsReadAt"], 100.0);
        let read = json!({ "windows": {}, "resets": [] });
        assert_eq!(keep_claude_resets(&kept, read)["resets"], json!([]));
        assert!(claude_resets_fresh(&kept, 100.0 + RESETS_EVERY - 1.0));
        assert!(!claude_resets_fresh(&kept, 100.0 + RESETS_EVERY));
        assert!(!claude_resets_fresh(&json!({}), 100.0));
    }
}
