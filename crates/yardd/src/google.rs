//! Google's two agents beyond their sessions, which `acp` drives: Gemini CLI
//! (`gemini --acp`) and Antigravity CLI (`agy acp`). Both keep their own
//! Google login and expose models on session/new rather than initialize, so
//! a short-lived, prompt-free session discovers them and checks the login
//! without spending a model turn. The sign-in is left to the CLI in a
//! terminal, including on remote hosts: yardd never sees a Google token.

use std::{path::Path, sync::Arc, time::Duration};

use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

use crate::state::App;

/// Efforts in the order pickers list them.
const EFFORTS: [&str; 7] = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];

/// The models a session/new answer offers, in the picker's shape.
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

/// Antigravity offers each model once in its `model` option and once per
/// effort in `availableModels` (`gemini-4-neon-high`). The option's ids are
/// what it switches with, and the suffixes say which efforts each model
/// takes; the `thought_level` option lists them all, whichever the model.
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

pub fn publish_models(app: &App, engine: &str, answer: &Value) {
    let models = models_from(engine, answer);
    if models.is_empty() {
        return;
    }
    let all = {
        let mut all = app.models.lock().unwrap();
        if all[engine] == json!(models) {
            return;
        }
        all[engine] = json!(models);
        all.clone()
    };
    app.broadcast(json!({ "op": "models", "models": all }));
}

/// A private probe process never shares an active session's agent. Dropping
/// it kills it, including on timeout, so a login check cannot stop a turn.
async fn probe(app: &Arc<App>, engine: &str, account: &str) -> Result<Value> {
    let dir = app.accounts.config_dir(engine, account)?;
    let mut cmd = crate::acp::agent_command(engine, dir.as_deref())?;
    let cwd = crate::store::data_dir().join(format!("{engine}-probe"));
    std::fs::create_dir_all(&cwd)?;
    cmd.current_dir(&cwd);
    let label = crate::engines::name(engine);
    let mut child = cmd.spawn()?;
    let mut input = child.stdin.take().with_context(|| format!("{label} stdin"))?;
    let mut output = BufReader::new(child.stdout.take().with_context(|| format!("{label} stdout"))?).lines();
    // No prompt is sent: session/new initializes a chat but runs no inference.
    let requests = [
        ("initialize", json!({ "protocolVersion": 1, "clientCapabilities": {}, "clientInfo": { "name": "crew", "version": env!("CARGO_PKG_VERSION") } })),
        ("session/new", json!({ "cwd": cwd, "mcpServers": [] })),
    ];
    let mut answer = Value::Null;
    for (n, (method, params)) in requests.into_iter().enumerate() {
        let id = n + 1;
        input.write_all(format!("{}\n", json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params })).as_bytes()).await?;
        input.flush().await?;
        loop {
            let line = output.next_line().await?.with_context(|| format!("{label} stopped before answering the login check"))?;
            let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
            if msg["id"] == id && msg["method"].is_null() {
                if !msg["error"].is_null() {
                    return Ok(json!({ "error": msg["error"] }));
                }
                answer = msg["result"].clone();
                break;
            }
            // We offer no client capabilities. Refuse unexpected requests.
            if !msg["id"].is_null() && msg["method"].is_string() {
                input.write_all(format!("{}\n", json!({ "jsonrpc": "2.0", "id": msg["id"], "error": { "code": -32601, "message": "not supported by Crew" } })).as_bytes()).await?;
                input.flush().await?;
            }
        }
    }
    Ok(answer)
}

/// Whether an agent's refusal means "sign in first": both answer session/new
/// with `-32000 Authentication required` while logged out.
pub fn needs_login(message: &str) -> bool {
    let lower = message.to_lowercase();
    ["authentication", "authenticate", "api key", "log in", "login"].iter().any(|s| lower.contains(s))
}

pub async fn status(app: &Arc<App>, engine: &str, account: &str) -> Value {
    let label = crate::engines::name(engine);
    match tokio::time::timeout(Duration::from_secs(30), probe(app, engine, account)).await {
        Err(_) => json!({ "installed": true, "loggedIn": null, "error": format!("{label}'s login check timed out. Run {} in a terminal on this host to check its login.", binary(engine)) }),
        Ok(Err(e)) => {
            if e.downcast_ref::<std::io::Error>().is_some_and(|e| e.kind() == std::io::ErrorKind::NotFound) {
                return json!({ "installed": false, "loggedIn": false });
            }
            json!({ "installed": true, "loggedIn": null, "error": format!("{e:#}") })
        }
        Ok(Ok(answer)) => {
            if !answer["error"].is_null() {
                let message = answer["error"]["message"].as_str().unwrap_or("the login check failed");
                let needs_login = needs_login(message);
                // The picker can offer Gemini and its login before it is
                // authenticated: its Auto model is valid on any account.
                // Antigravity has no such id, so it waits for a sign-in.
                if engine == "gemini" && needs_login && app.models.lock().unwrap()["gemini"].as_array().is_none_or(|l| l.is_empty()) {
                    publish_models(app, engine, &json!({ "models": { "currentModelId": "auto", "availableModels": [{ "modelId": "auto", "name": "Auto (Gemini)" }] } }));
                }
                return json!({ "installed": true, "loggedIn": if needs_login { json!(false) } else { Value::Null }, "error": message });
            }
            publish_models(app, engine, &answer);
            let mut state = json!({ "installed": true, "loggedIn": true });
            // "Google AI Ultra": the subscription, as the account picker shows Claude's plan.
            if let Some(tier) = answer["_meta"]["antigravity"]["tier"]["name"].as_str().filter(|t| !t.is_empty()) {
                state["plan"] = json!(tier);
            }
            state
        }
    }
}

/// Read Antigravity's limits with `agy usage --json`, the CLI's own report
/// (its `/usage`): no turn, and the CLI does the asking, as for every other
/// engine. It takes no profile flags, so it reads only the default sign-in:
/// an added account has no source for its limits.
pub async fn refresh_usage(app: &Arc<App>, account: &str) -> Result<()> {
    if account != crate::accounts::DEFAULT {
        bail!("Antigravity reports its limits only for its default sign-in");
    }
    let mut cmd = tokio::process::Command::new("agy");
    cmd.args(["usage", "--json"]).env("AGY_CLI_DISABLE_AUTO_UPDATE", "true");
    for var in crate::acp::AGY_CLEARED {
        cmd.env_remove(var);
    }
    if let Ok(home) = std::env::var("HOME") {
        cmd.current_dir(home);
    }
    cmd.stdin(std::process::Stdio::null()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null()).kill_on_drop(true);
    let out = tokio::time::timeout(Duration::from_secs(30), cmd.output())
        .await
        .map_err(|_| anyhow::anyhow!("Antigravity did not report its limits within 30 s"))?
        .context("could not start agy: is Antigravity installed here?")?;
    let answer: Value = serde_json::from_slice(&out.stdout).map_err(|_| anyhow::anyhow!("agy printed no usage report: Antigravity 1.5.22 or newer reports its limits"))?;
    let usage = crate::usage::antigravity_from_usage(&answer).with_context(|| match answer["response"].as_str().map(str::trim).filter(|r| !r.is_empty()) {
        Some(why) => format!("Antigravity reported no limits: {why}"),
        None => "Antigravity reported no limits".to_string(),
    })?;
    app.set_usage("antigravity", crate::accounts::DEFAULT, usage);
    Ok(())
}

/// Antigravity's limits at start and every few minutes, like Grok's. Not
/// installed or not signed in is normal here and says nothing.
pub async fn run_usage_refresh(app: Arc<App>) {
    let Some(every) = crate::claude::usage_every() else { return };
    loop {
        let _ = refresh_usage(&app, crate::accounts::DEFAULT).await;
        tokio::time::sleep(every).await;
    }
}

/// After a sign-in or a turn, unless the refresh is turned off.
pub fn refresh_usage_soon(app: &Arc<App>) {
    if crate::claude::usage_every().is_none() {
        return;
    }
    let app = app.clone();
    tokio::spawn(async move {
        let _ = refresh_usage(&app, crate::accounts::DEFAULT).await;
    });
}

fn binary(engine: &str) -> &'static str {
    match engine {
        "antigravity" => "agy",
        _ => "gemini",
    }
}

fn quote(text: &str) -> String {
    format!("'{}'", text.replace('\'', "'\\''"))
}

/// What the user runs in a terminal to sign an account in. Antigravity's
/// added accounts need the same flags and variables as their agent
/// (`acp::agent_command`), so the login lands in their folder.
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
            quote(crate::acp::AGY_SSH_CONNECTION),
            crate::acp::AGY_APP_DATA_DIR,
        ),
        _ => format!("GEMINI_CLI_HOME={dir} gemini"),
    }
}

pub async fn start(app: &Arc<App>, engine: &str, account: &str) -> Result<()> {
    crate::login::report(app, engine, account, "starting", json!({}));
    let status = status(app, engine, account).await;
    if status["loggedIn"] == true {
        crate::acp::restart_when_idle(app, engine, account);
        if engine == "antigravity" && account == crate::accounts::DEFAULT {
            refresh_usage_soon(app);
        }
        crate::login::report(app, engine, account, "done", json!({}));
        app.broadcast(crate::login::status(app).await);
        return Ok(());
    }
    if status["installed"] == false {
        match engine {
            "antigravity" => bail!("Antigravity CLI is not installed on this host. Install it first: curl -fsSL https://antigravity.google/cli/install.sh | bash"),
            _ => bail!("Gemini CLI is not installed on this host. Run npm i -g @google/gemini-cli first."),
        }
    }
    let command = login_command(engine, app.accounts.config_dir(engine, account)?.as_deref());
    crate::login::report(app, engine, account, "terminal", json!({ "command": command, "instructions": status["error"] }));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Shaped like agy 1.5.28's session/new.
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
        // Without the option, the plain list Gemini uses.
        let mut plain = agy_answer();
        plain["configOptions"] = json!([]);
        assert_eq!(models_from("antigravity", &plain)[0]["id"], "gemini-4-neon-high");
        // Gemini is unchanged: availableModels as they are.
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
