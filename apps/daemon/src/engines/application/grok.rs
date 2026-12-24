use std::io::Read;
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

use anyhow::{Context, Result};
use portable_pty::{native_pty_system, CommandBuilder, PtySize};
use serde_json::{json, Value};
use tokio::process::Command;

use crate::app::App;
use crate::engines::application::login::report;
use crate::engines::domain::grok::{device_prompt, login_line, models_from};
use crate::engines::infra::grok::ask_once;
use crate::shared::account::DEFAULT;

pub async fn load_models(app: &Arc<App>) -> Result<()> {
    let c = crate::engines::application::acp::client(app, "grok", DEFAULT).await?;
    let models = models_from(&c.info.lock().unwrap());
    let all = {
        let mut current = app.models.lock().unwrap();
        current["grok"] = json!(models);
        current.clone()
    };
    app.broadcast(json!({ "op": "models", "models": all }));
    Ok(())
}

pub async fn status(app: &Arc<App>, account: &str) -> Value {
    let mut cmd = Command::new("grok");
    cmd.arg("models").stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    match app.accounts.config_dir("grok", account) {
        Ok(Some(dir)) => {
            cmd.env(crate::engines::domain::accounts::env_var("grok"), dir);
        }
        Ok(None) => {}
        Err(e) => return json!({ "installed": true, "loggedIn": null, "error": e.to_string() }),
    }
    match tokio::time::timeout(Duration::from_secs(30), cmd.output()).await {
        Err(_) => json!({ "installed": true, "loggedIn": null, "error": "`grok models` did not answer" }),
        Ok(Err(e)) if e.kind() == std::io::ErrorKind::NotFound => json!({ "installed": false, "loggedIn": false }),
        Ok(Err(e)) => json!({ "installed": true, "loggedIn": null, "error": e.to_string() }),
        Ok(Ok(out)) => {
            if account == DEFAULT && !app.has_models("grok") {
                let _ = load_models(app).await;
            }
            login_line(&String::from_utf8_lossy(&out.stdout))
        }
    }
}

pub fn start(app: &Arc<App>, account: &str) -> Result<()> {
    cancel(app, account);
    let pair = native_pty_system().openpty(PtySize { cols: 2000, rows: 40, pixel_width: 0, pixel_height: 0 })?;
    let mut cmd = CommandBuilder::new("grok");
    cmd.args(["login", "--device-auth"]);
    if let Some(home) = std::env::var_os("HOME") {
        cmd.cwd(home);
    }
    cmd.env("TERM", "xterm-256color");
    if let Some(dir) = app.accounts.config_dir("grok", account)? {
        cmd.env(crate::engines::domain::accounts::env_var("grok"), dir);
    }
    let mut child = pair.slave.spawn_command(cmd).context("could not start `grok login`: is Grok installed here?")?;
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader()?;
    let id = app.logins.next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    app.logins.grok.lock().unwrap().insert(account.to_string(), (id, child.clone_killer()));
    report(app, "grok", account, "starting", json!({}));

    let app = app.clone();
    let account = account.to_string();
    let runtime = tokio::runtime::Handle::current();
    std::thread::spawn(move || {
        let _master = pair.master;
        let mut text = String::new();
        let mut shown = false;
        let mut chunk = [0u8; 8192];
        loop {
            let n = match reader.read(&mut chunk) {
                Ok(0) | Err(_) => break,
                Ok(n) => n,
            };
            text.push_str(&crate::engines::domain::login::strip_ansi(&String::from_utf8_lossy(&chunk[..n])));
            if !shown {
                if let Some((url, code)) = device_prompt(&text) {
                    shown = true;
                    report(&app, "grok", &account, "code", json!({ "url": url, "code": code }));
                }
            }
        }
        let ok = child.wait().map(|s| s.success()).unwrap_or(false);
        let current = {
            let mut slot = app.logins.grok.lock().unwrap();
            if slot.get(&account).map(|l| l.0) == Some(id) {
                slot.remove(&account);
                true
            } else {
                false
            }
        };
        if !current {
            return;
        }
        if ok && shown {
            report(&app, "grok", &account, "done", json!({}));
            crate::engines::application::acp::restart_when_idle(&app, "grok", &account);
        } else {
            let error = crate::engines::application::login::last_line(&text).unwrap_or_else(|| "The login did not finish.".into());
            report(&app, "grok", &account, "failed", json!({ "error": error }));
        }
        runtime.spawn(async move {
            if account == DEFAULT {
                let _ = load_models(&app).await;
            }
            if ok && shown {
                refresh_usage_soon(&app, &account);
            }
            app.broadcast(crate::engines::application::login::status(&app).await)
        });
    });
    Ok(())
}

pub const BILLING: &str = "_x.ai/billing";

pub async fn refresh_usage(app: &Arc<App>, account: &str) -> Result<()> {
    let dir = app.accounts.config_dir("grok", account)?;
    let mut cmd = crate::engines::infra::acp::agent_command("grok", dir.as_deref())?;
    if let Ok(home) = std::env::var("HOME") {
        cmd.current_dir(home);
    }
    let answer =
        tokio::time::timeout(Duration::from_secs(30), ask_once(cmd, BILLING)).await.map_err(|_| anyhow::anyhow!("Grok did not answer within 30 s"))??;
    store_usage(app, account, &answer)
}

pub fn store_usage(app: &App, account: &str, answer: &Value) -> Result<()> {
    let usage = crate::engines::domain::usage::grok_from_billing(answer).context("Grok reported no usage limit")?;
    app.set_usage("grok", account, usage);
    Ok(())
}

pub async fn run_usage_refresh(app: Arc<App>) {
    let Some(every) = crate::engines::infra::claude::usage_every() else { return };
    loop {
        let mut accounts = vec![DEFAULT.to_string()];
        accounts.extend(app.accounts.all().into_iter().filter(|a| a.engine == "grok").map(|a| a.id));
        for account in accounts {
            if let Err(e) = refresh_usage(&app, &account).await {
                let e = format!("{e:#}");
                if !e.contains("installed") && !e.contains("sign in") {
                    eprintln!("yardd: grok usage for {account}: {e}");
                }
            }
        }
        tokio::time::sleep(every).await;
    }
}

pub fn refresh_usage_soon(app: &Arc<App>, account: &str) {
    if crate::engines::infra::claude::usage_every().is_none() {
        return;
    }
    let (app, account) = (app.clone(), account.to_string());
    tokio::spawn(async move {
        let _ = refresh_usage(&app, &account).await;
    });
}

pub fn cancel(app: &App, account: &str) {
    if let Some((_, mut killer)) = app.logins.grok.lock().unwrap().remove(account) {
        let _ = killer.kill();
    }
}
