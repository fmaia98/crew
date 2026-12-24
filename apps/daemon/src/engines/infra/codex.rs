use serde_json::{json, Value};

pub fn sandbox_mode() -> &'static str {
    match std::env::var("YARD_CODEX_SANDBOX").as_deref().map(str::trim) {
        Ok("read-only") => "read-only",
        Ok("danger-full-access") => "danger-full-access",
        Ok("workspace-write") | Ok("") | Err(_) => "workspace-write",
        Ok(other) => {
            eprintln!("yardd: unknown YARD_CODEX_SANDBOX `{other}`, using workspace-write");
            "workspace-write"
        }
    }
}

pub fn turn_policy(permission: &str) -> (Value, Value) {
    let workspace = || match sandbox_mode() {
        "danger-full-access" => json!({ "type": "dangerFullAccess" }),
        "read-only" => json!({ "type": "readOnly", "networkAccess": false }),
        _ => json!({
            "type": "workspaceWrite",
            "writableRoots": [],
            "networkAccess": false,
            "excludeTmpdirEnvVar": false,
            "excludeSlashTmp": false,
        }),
    };
    match permission {
        "plan" => (json!("on-request"), json!({ "type": "readOnly", "networkAccess": false })),
        "full" => (json!("never"), json!({ "type": "dangerFullAccess" })),
        _ => (json!("on-request"), workspace()),
    }
}
