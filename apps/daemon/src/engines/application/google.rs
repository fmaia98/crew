use std::sync::Arc;
use std::time::Duration;

use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

use crate::app::App;
use crate::engines::domain::google::{binary, login_command, models_from, needs_login};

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

async fn probe(app: &Arc<App>, engine: &str, account: &str) -> Result<Value> {
    let dir = app.accounts.config_dir(engine, account)?;
    let mut cmd = crate::engines::infra::acp::agent_command(engine, dir.as_deref())?;
    let cwd = crate::platform::paths::data_dir().join(format!("{engine}-probe"));
    std::fs::create_dir_all(&cwd)?;
    cmd.current_dir(&cwd);
    let label = crate::engines::domain::engines::name(engine);
    let mut child = cmd.spawn()?;
    let mut input = child.stdin.take().with_context(|| format!("{label} stdin"))?;
    let mut output = BufReader::new(child.stdout.take().with_context(|| format!("{label} stdout"))?).lines();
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
            if !msg["id"].is_null() && msg["method"].is_string() {
                input
                    .write_all(
                        format!("{}\n", json!({ "jsonrpc": "2.0", "id": msg["id"], "error": { "code": -32601, "message": "not supported by Crew" } }))
                            .as_bytes(),
                    )
                    .await?;
                input.flush().await?;
            }
        }
    }
    Ok(answer)
}

pub async fn status(app: &Arc<App>, engine: &str, account: &str) -> Value {
    let label = crate::engines::domain::engines::name(engine);
    match tokio::time::timeout(Duration::from_secs(30), probe(app, engine, account)).await {
        Err(_) => {
            json!({ "installed": true, "loggedIn": null, "error": format!("{label}'s login check timed out. Run {} in a terminal on this host to check its login.", binary(engine)) })
        }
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
                if engine == "gemini" && needs_login && !app.has_models("gemini") {
                    publish_models(
                        app,
                        engine,
                        &json!({ "models": { "currentModelId": "auto", "availableModels": [{ "modelId": "auto", "name": "Auto (Gemini)" }] } }),
                    );
                }
                return json!({ "installed": true, "loggedIn": if needs_login { json!(false) } else { Value::Null }, "error": message });
            }
            publish_models(app, engine, &answer);
            let mut state = json!({ "installed": true, "loggedIn": true });
            if let Some(tier) = answer["_meta"]["antigravity"]["tier"]["name"].as_str().filter(|t| !t.is_empty()) {
                state["plan"] = json!(tier);
            }
            state
        }
    }
}

pub async fn refresh_usage(app: &Arc<App>, account: &str) -> Result<()> {
    if account != crate::shared::account::DEFAULT {
        bail!("Antigravity reports its limits only for its default sign-in");
    }
    let mut cmd = tokio::process::Command::new("agy");
    cmd.args(["usage", "--json"]).env("AGY_CLI_DISABLE_AUTO_UPDATE", "true");
    for var in crate::engines::infra::acp::AGY_CLEARED {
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
    let answer: Value =
        serde_json::from_slice(&out.stdout).map_err(|_| anyhow::anyhow!("agy printed no usage report: Antigravity 1.5.22 or newer reports its limits"))?;
    let usage = crate::engines::domain::usage::antigravity_from_usage(&answer).with_context(|| {
        match answer["response"].as_str().map(str::trim).filter(|r| !r.is_empty()) {
            Some(why) => format!("Antigravity reported no limits: {why}"),
            None => "Antigravity reported no limits".to_string(),
        }
    })?;
    app.set_usage("antigravity", crate::shared::account::DEFAULT, usage);
    Ok(())
}

pub async fn run_usage_refresh(app: Arc<App>) {
    let Some(every) = crate::engines::infra::claude::usage_every() else { return };
    loop {
        let _ = refresh_usage(&app, crate::shared::account::DEFAULT).await;
        tokio::time::sleep(every).await;
    }
}

pub fn refresh_usage_soon(app: &Arc<App>) {
    if crate::engines::infra::claude::usage_every().is_none() {
        return;
    }
    let app = app.clone();
    tokio::spawn(async move {
        let _ = refresh_usage(&app, crate::shared::account::DEFAULT).await;
    });
}

pub async fn start(app: &Arc<App>, engine: &str, account: &str) -> Result<()> {
    crate::engines::application::login::report(app, engine, account, "starting", json!({}));
    let status = status(app, engine, account).await;
    if status["loggedIn"] == true {
        crate::engines::application::acp::restart_when_idle(app, engine, account);
        if engine == "antigravity" && account == crate::shared::account::DEFAULT {
            refresh_usage_soon(app);
        }
        crate::engines::application::login::report(app, engine, account, "done", json!({}));
        app.broadcast(crate::engines::application::login::status(app).await);
        return Ok(());
    }
    if status["installed"] == false {
        match engine {
            "antigravity" => {
                bail!("Antigravity CLI is not installed on this host. Install it first: curl -fsSL https://antigravity.google/cli/install.sh | bash")
            }
            _ => bail!("Gemini CLI is not installed on this host. Run npm i -g @google/gemini-cli first."),
        }
    }
    let command = login_command(engine, app.accounts.config_dir(engine, account)?.as_deref());
    crate::engines::application::login::report(app, engine, account, "terminal", json!({ "command": command, "instructions": status["error"] }));
    Ok(())
}
