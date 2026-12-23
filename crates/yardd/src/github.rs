//! Signing in to GitHub from the app, through `gh`'s own device-code login:
//! a link and a code to enter there. `gh` keeps the token; yardd never sees
//! it. After it, git over HTTPS uses that login, and commits get a name if
//! the machine had none, so cloning, pushing and PRs work at once.

use std::{
    process::Stdio,
    sync::{Arc, Mutex},
    time::Duration,
};

use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use tokio::{io::AsyncReadExt, process::Command, sync::oneshot};

use crate::{accounts::DEFAULT, login::report, pr, state::App};

/// The name its login goes by, next to the engines'.
pub const NAME: &str = "github";
const HOST: &str = "github.com";

/// The login in progress: its id, and what stops it when dropped.
pub type Logins = Mutex<Option<(u64, oneshot::Sender<()>)>>;

fn home() -> String {
    std::env::var("HOME").unwrap_or_else(|_| "/".into())
}

/// A token in the environment wins over any login, and gh refuses to log in.
fn env_token() -> Option<&'static str> {
    ["GH_TOKEN", "GITHUB_TOKEN"].into_iter().find(|k| std::env::var(k).is_ok_and(|v| !v.is_empty()))
}

pub async fn status() -> Value {
    match pr::gh(&home(), &["auth", "status", "--active", "--hostname", HOST]).await {
        Err(e) if e.to_string().contains("not installed") => json!({ "installed": false, "loggedIn": false }),
        Err(e) => json!({ "installed": true, "loggedIn": null, "error": e.to_string() }),
        Ok(Ok(text)) => json!({ "installed": true, "loggedIn": true, "account": account_in(&text) }),
        Ok(Err(text)) if text.to_lowercase().contains("timeout") => json!({ "installed": true, "loggedIn": null, "error": "GitHub did not answer" }),
        Ok(Err(_)) => json!({ "installed": true, "loggedIn": false }),
    }
}

/// "✓ Logged in to github.com account octo (/home/me/.config/gh/hosts.yml)"
fn account_in(text: &str) -> Option<&str> {
    text.split("Logged in to github.com account ").nth(1)?.split_whitespace().next()
}

/// The link and one-time code, once both are printed whole.
fn device_prompt(text: &str) -> Option<(String, String)> {
    let line = |mark: &str| {
        let rest = &text[text.find(mark)? + mark.len()..];
        rest.contains('\n').then(|| rest.lines().next().unwrap_or("").trim().to_string())
    };
    let code = line("one-time code: ")?;
    let url = line("in your web browser: ")?;
    url.starts_with("https://github.com/").then_some((url, code))
}

pub fn start(app: &Arc<App>) -> Result<()> {
    cancel(app);
    if let Some(name) = env_token() {
        bail!("{name} is set on this machine, so GitHub uses that token. Remove it to sign in here");
    }
    let mut child = Command::new("gh")
        // `workflow`: without it GitHub refuses a push that touches .github/workflows.
        .args(["auth", "login", "--hostname", HOST, "--git-protocol", "https", "--web", "--skip-ssh-key", "--scopes", "workflow"])
        .current_dir(home())
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .env("NO_COLOR", "1")
        // Off a terminal gh prints the link and waits; it must not open a
        // browser on the host, where nobody may be looking.
        .env("GH_BROWSER", "true")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .context("Could not start gh: is the GitHub CLI installed here?")?;
    let mut err = child.stderr.take().context("gh stderr")?;
    let id = app.logins.next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let (stop, mut stopped) = oneshot::channel();
    *app.logins.github.lock().unwrap() = Some((id, stop));
    report(app, NAME, DEFAULT, "starting", json!({}));

    let app = app.clone();
    tokio::spawn(async move {
        let mut text = String::new();
        let run = async {
            let mut shown = false;
            let mut chunk = [0u8; 4096];
            while let Ok(n @ 1..) = err.read(&mut chunk).await {
                text.push_str(&String::from_utf8_lossy(&chunk[..n]));
                if !shown {
                    if let Some((url, code)) = device_prompt(&text) {
                        shown = true;
                        report(&app, NAME, DEFAULT, "code", json!({ "url": url, "code": code }));
                    }
                }
            }
            child.wait().await.is_ok_and(|s| s.success())
        };
        // The code itself expires after 15 minutes.
        let ok = tokio::select! {
            ok = tokio::time::timeout(Duration::from_secs(16 * 60), run) => ok.unwrap_or(false),
            _ = &mut stopped => return, // replaced or cancelled
        };
        app.logins.github.lock().unwrap().take_if(|l| l.0 == id);
        if ok {
            if let Err(e) = set_up_git().await {
                eprintln!("yardd: git setup after the GitHub login: {e:#}");
            }
            report(&app, NAME, DEFAULT, "done", json!({}));
        } else {
            let error = crate::login::last_line(&text).filter(|l| !l.contains("web browser")).unwrap_or_else(|| "The login did not finish.".into());
            report(&app, NAME, DEFAULT, "failed", json!({ "error": error }));
        }
        app.broadcast(crate::login::status(&app).await);
    });
    Ok(())
}

pub fn cancel(app: &App) {
    app.logins.github.lock().unwrap().take();
}

/// Let git use the login, and give commits an author. What the owner has
/// already configured stays.
async fn set_up_git() -> Result<()> {
    let home = home();
    let (has_helper, _) = pr::git(&home, &["config", "--get-all", "credential.https://github.com.helper"]).await?;
    if !has_helper {
        if let Err(e) = pr::gh(&home, &["auth", "setup-git", "--hostname", HOST]).await? {
            bail!("gh auth setup-git: {}", e.trim());
        }
    }
    let (has_name, _) = pr::git(&home, &["config", "--global", "user.name"]).await?;
    let (has_email, _) = pr::git(&home, &["config", "--global", "user.email"]).await?;
    if has_name && has_email {
        return Ok(());
    }
    let user = pr::gh(&home, &["api", "user"]).await?.map_err(|e| anyhow::anyhow!("gh api user: {}", e.trim()))?;
    let (name, email) = author(&serde_json::from_str(&user)?).context("GitHub named no user")?;
    if !has_name {
        pr::git(&home, &["config", "--global", "user.name", &name]).await?;
    }
    if !has_email {
        pr::git(&home, &["config", "--global", "user.email", &email]).await?;
    }
    Ok(())
}

/// The no-reply address: it links commits to the account and publishes nothing.
fn author(user: &Value) -> Option<(String, String)> {
    let login = user["login"].as_str()?;
    let name = user["name"].as_str().filter(|n| !n.trim().is_empty()).unwrap_or(login);
    Some((name.to_string(), format!("{}+{login}@users.noreply.github.com", user["id"].as_u64()?)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_link_and_code_come_out_of_ghs_output() {
        // As gh 2.108.0 prints it off a terminal.
        let text = "\n! Failed to copy one-time code to clipboard\n  No clipboard utilities available.\n! First copy your one-time code: AB12-CD34\nOpen this URL to continue in your web browser: https://github.com/login/device\n";
        assert_eq!(device_prompt(text), Some(("https://github.com/login/device".into(), "AB12-CD34".into())));
        assert_eq!(device_prompt(text.trim_end()), None, "the link may not be whole yet");
        assert_eq!(device_prompt("! First copy your one-time code: AB12-CD34\n"), None);
    }

    #[test]
    fn the_account_and_the_commit_author() {
        assert_eq!(account_in("github.com\n  ✓ Logged in to github.com account octo (/x/hosts.yml)\n"), Some("octo"));
        assert_eq!(author(&json!({ "id": 7, "login": "octo", "name": "Octo Cat" })), Some(("Octo Cat".into(), "7+octo@users.noreply.github.com".into())));
        assert_eq!(author(&json!({ "id": 7, "login": "octo", "name": null })).unwrap().0, "octo");
    }
}
