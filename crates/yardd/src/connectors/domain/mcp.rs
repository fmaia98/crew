use anyhow::{bail, Context, Result};
use serde_json::{json, Value};

pub fn check_new_server(name: &str, url: &str) -> Result<()> {
    let name_ok = !name.is_empty()
        && name.len() <= 40
        && name.chars().next().is_some_and(|c| c.is_ascii_alphanumeric())
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if !name_ok {
        bail!("Name it with letters, digits, - or _ (up to 40), starting with a letter or digit");
    }
    let rest = url.strip_prefix("https://").context("The address must start with https://")?;
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host_ok = !host.is_empty() && host.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':'));
    if !host_ok || url.len() > 300 || url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        bail!("That is not a valid https address");
    }
    Ok(())
}

pub fn clip(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        return s.to_string();
    }
    format!("{}…", s.chars().take(max - 1).collect::<String>())
}

pub fn ui_resource(meta: &Value) -> Option<&str> {
    meta["ui"]["resourceUri"].as_str().or_else(|| meta["ui/resourceUri"].as_str()).filter(|u| u.starts_with("ui://"))
}

pub fn codex_row(s: &Value) -> Value {
    let tools: Vec<&Value> = s["tools"].as_object().map(|t| t.values().collect()).unwrap_or_default();
    let app_tools = tools.iter().filter(|t| ui_resource(&t["_meta"]).is_some()).count();
    let status = match s["runtimeStatus"].as_str() {
        Some("connected") => "connected",
        Some("authenticationRequired") => "needs-auth",
        Some("failed" | "cancelled") => "failed",
        Some("disabled") => "disabled",
        Some("starting" | "notStarted") => "pending",
        _ if s["authStatus"] == "notLoggedIn" => "needs-auth",
        _ if !s["toolsError"].is_null() => "failed",
        _ => "connected",
    };
    let mut row = json!({
        "name": clip(s["name"].as_str().unwrap_or(""), 200),
        "status": status,
        "source": if s["pluginId"].is_string() { "plugin" } else { "config" },
        "tools": tools.len(),
        "appTools": app_tools,
    });
    if status == "failed" {
        if let Some(e) = s["toolsError"].as_str() {
            row["error"] = json!(clip(e, 500));
        }
    }
    if let Some(o) = s["httpOrigin"].as_str() {
        row["origin"] = json!(o);
    }
    row
}

pub fn codex_app_row(a: &Value) -> Value {
    let accessible = a["isAccessible"].as_bool().unwrap_or(false);
    let mut row = json!({
        "name": clip(a["name"].as_str().unwrap_or(""), 200),
        "status": if !a["isEnabled"].as_bool().unwrap_or(true) { "disabled" } else if accessible { "connected" } else { "needs-auth" },
        "source": "chatgpt",
        "tools": 0,
        "appTools": 0,
        "app": true,
    });
    if let Some(u) = a["installUrl"].as_str().filter(|u| u.starts_with("https://")) {
        row["installUrl"] = json!(u);
    }
    row
}

pub fn app_ready(a: &Value) -> bool {
    a["enabled"].as_bool().unwrap_or(true) && a["callable"].as_bool().unwrap_or(false)
}

pub fn codex_installed_row(a: &Value, install_url: Option<&str>) -> Value {
    let mut row = json!({
        "name": clip(a["runtimeName"].as_str().unwrap_or(""), 200),
        "status": if !a["enabled"].as_bool().unwrap_or(true) { "disabled" } else if app_ready(a) { "connected" } else { "needs-auth" },
        "source": "chatgpt",
        "tools": 0,
        "appTools": 0,
        "app": true,
    });
    if let Some(u) = install_url.filter(|u| u.starts_with("https://")) {
        row["installUrl"] = json!(u);
    }
    row
}

pub fn loopback_target(url: &str) -> Result<(u16, String)> {
    let rest = url.strip_prefix("http://").context("Paste the whole address the browser ended on, starting with http://")?;
    let (authority, path) = match rest.find('/') {
        Some(i) => (&rest[..i], &rest[i..]),
        None => (rest, "/"),
    };
    let (host, port) = authority.rsplit_once(':').context("the address has no port")?;
    if !matches!(host, "127.0.0.1" | "localhost" | "[::1]") {
        bail!("That is not the sign-in's own page (it should start with http://127.0.0.1: or http://localhost:)");
    }
    let port: u16 = port.parse().context("the address has no valid port")?;
    let path = path.split('#').next().unwrap_or("/");
    if path.chars().any(|c| c.is_control() || c == ' ') {
        bail!("the address has spaces or control characters");
    }
    Ok((port, path.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_loopback_redirects_are_replayed() {
        assert_eq!(loopback_target("http://127.0.0.1:44399/callback?code=a&state=b").unwrap(), (44399, "/callback?code=a&state=b".to_string()));
        assert_eq!(loopback_target("http://localhost:3118/callback?code=x#frag").unwrap(), (3118, "/callback?code=x".to_string()));
        assert!(loopback_target("https://127.0.0.1:1/x").is_err());
        assert!(loopback_target("http://example.com:80/callback").is_err());
        assert!(loopback_target("http://127.0.0.1.evil.com:80/x").is_err());
        assert!(loopback_target("http://127.0.0.1/x").is_err());
        assert!(loopback_target("http://127.0.0.1:80/a b").is_err());
        assert!(loopback_target("http://127.0.0.1:80/a\r\nHost: x").is_err());
    }

    #[test]
    fn added_servers_are_a_plain_name_and_https_address() {
        assert!(check_new_server("linear", "https://mcp.linear.app/mcp").is_ok());
        assert!(check_new_server("metabase-prod", "https://metabase.example.com:8443/api/mcp").is_ok());
        assert!(check_new_server("-x", "https://a.example/mcp").is_err());
        assert!(check_new_server("a b", "https://a.example/mcp").is_err());
        assert!(check_new_server("ok", "http://a.example/mcp").is_err());
        assert!(check_new_server("ok", "https://a.example/m cp").is_err());
        assert!(check_new_server("ok", "https://user@a.example/mcp").is_err());
        assert!(check_new_server("ok", "https:///mcp").is_err());
    }

    #[test]
    fn codex_statuses_map_to_the_shared_shape() {
        let row = codex_row(&json!({
            "name": "linear", "runtimeStatus": null, "pluginId": null, "httpOrigin": "https://mcp.linear.app",
            "tools": {}, "toolsError": "Auth required", "authStatus": "notLoggedIn"
        }));
        assert_eq!(row["status"], "needs-auth");
        assert_eq!(row["origin"], "https://mcp.linear.app");
        assert!(row["error"].is_null());
        let row = codex_row(&json!({
            "name": "chart", "runtimeStatus": null, "authStatus": "unsupported", "toolsError": null,
            "tools": { "a": { "_meta": { "ui": { "resourceUri": "ui://c/v.html" } } }, "b": {} }
        }));
        assert_eq!((row["status"].as_str(), row["tools"].as_u64(), row["appTools"].as_u64()), (Some("connected"), Some(2), Some(1)));
        let row = codex_row(&json!({ "name": "x", "runtimeStatus": "failed", "toolsError": "boom", "tools": {} }));
        assert_eq!((row["status"].as_str(), row["error"].as_str()), (Some("failed"), Some("boom")));
        let app = codex_app_row(&json!({ "name": "GitHub", "isAccessible": false, "isEnabled": true, "installUrl": "https://chatgpt.com/apps/github" }));
        assert_eq!((app["status"].as_str(), app["installUrl"].as_str()), (Some("needs-auth"), Some("https://chatgpt.com/apps/github")));
        let app = codex_app_row(&json!({ "name": "Evil", "isAccessible": false, "installUrl": "javascript:alert(1)" }));
        assert!(app["installUrl"].is_null());
    }

    #[test]
    fn installed_apps_say_whether_codex_can_call_them() {
        let app = |enabled: bool, callable: bool| json!({ "id": "a", "runtimeName": "Linear", "enabled": enabled, "callable": callable });
        let row = codex_installed_row(&app(true, true), Some("https://chatgpt.com/apps/linear/a"));
        assert_eq!(
            (row["name"].as_str(), row["status"].as_str(), row["installUrl"].as_str()),
            (Some("Linear"), Some("connected"), Some("https://chatgpt.com/apps/linear/a"))
        );
        assert_eq!(codex_installed_row(&app(true, false), None)["status"], "needs-auth");
        assert_eq!(codex_installed_row(&app(false, true), None)["status"], "disabled");
        assert!(codex_installed_row(&app(true, false), Some("javascript:alert(1)"))["installUrl"].is_null());
    }
}
