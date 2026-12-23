//! The GitHub login against a scripted `gh`, and who may reach the computer.

mod common;

use std::{fs, os::unix::fs::PermissionsExt};

use common::*;
use serde_json::json;
use tokio_tungstenite::tungstenite::{client::IntoClientRequest, Error, Message};

const GH: &str = r#"#!/bin/bash
echo "$*" >> "$HOME/gh.log"
case "$1 $2" in
  "auth login")
    printf '! First copy your one-time code: AB12-CD34\nOpen this URL to continue in your web browser: https://github.com/login/device\n' >&2
    while [ ! -f "$HOME/approve" ]; do sleep 0.1; done
    touch "$HOME/in" ;;
  "auth status")
    [ -f "$HOME/in" ] || { echo "You are not logged into any GitHub hosts." >&2; exit 1; }
    echo "  ✓ Logged in to github.com account octo (hosts.yml)" ;;
  "auth setup-git") ;;
  "api user") echo '{"id":7,"login":"octo","name":"Octo Cat"}' ;;
  *) exit 1 ;;
esac
"#;

fn path_with_gh(sb: &Sandbox) -> String {
    let bin = sb.root.join("gh-bin");
    fs::create_dir_all(&bin).unwrap();
    fs::write(bin.join("gh"), GH).unwrap();
    fs::set_permissions(bin.join("gh"), fs::Permissions::from_mode(0o755)).unwrap();
    format!("{}:{}:{}", bin.display(), fake_bin().display(), std::env::var("PATH").unwrap())
}

#[tokio::test]
async fn github_signs_in_with_a_code_and_git_is_ready_after() {
    let sb = Sandbox::new("github");
    let d = sb.start_with(&[("PATH", &path_with_gh(&sb)), ("GIT_CONFIG_NOSYSTEM", "1")]);
    let mut c = d.client().await;

    let from = c.mark();
    c.send(json!({ "op": "login.start", "engine": "github" })).await;
    let code = c.wait_after(from, "the code", |m| m["op"] == "login" && m["state"] == "code").await;
    assert_eq!((code["engine"].as_str(), code["code"].as_str(), code["url"].as_str()), (Some("github"), Some("AB12-CD34"), Some("https://github.com/login/device")));

    fs::write(sb.home().join("approve"), "").unwrap();
    c.wait_after(from, "done", |m| m["op"] == "login" && m["state"] == "done").await;
    let st = c.wait_after(from, "the new status", |m| m["op"] == "engines" && m["github"]["loggedIn"] == true).await;
    assert_eq!(st["github"]["account"], "octo");
    let config = fs::read_to_string(sb.home().join(".gitconfig")).unwrap();
    assert!(config.contains("Octo Cat") && config.contains("7+octo@users.noreply.github.com"), "{config}");
    assert!(fs::read_to_string(sb.home().join("gh.log")).unwrap().contains("auth setup-git"));
}

#[tokio::test]
async fn an_author_already_set_stays_and_a_token_in_the_environment_is_named() {
    let sb = Sandbox::new("github-kept");
    fs::write(sb.home().join(".gitconfig"), "[user]\n\tname = Mine\n\temail = me@example.com\n").unwrap();
    fs::write(sb.home().join("approve"), "").unwrap();
    let path = path_with_gh(&sb);
    let d = sb.start_with(&[("PATH", &path)]);
    let mut c = d.client().await;
    let from = c.mark();
    c.send(json!({ "op": "login.start", "engine": "github" })).await;
    c.wait_after(from, "done", |m| m["op"] == "login" && m["state"] == "done").await;
    let config = fs::read_to_string(sb.home().join(".gitconfig")).unwrap();
    assert!(config.contains("me@example.com") && !config.contains("octo"), "{config}");
    d.stop();

    let d = sb.start_with(&[("PATH", &path), ("GH_TOKEN", "TEST-token")]);
    let mut c = d.client().await;
    let from = c.mark();
    c.send(json!({ "op": "login.start", "engine": "github" })).await;
    let failed = c.wait_after(from, "a refusal", |m| m["op"] == "login" && m["state"] == "failed").await;
    let error = failed["error"].as_str().unwrap();
    assert!(error.contains("GH_TOKEN is set") && !error.contains("TEST-token"), "{error}");
}

#[tokio::test]
async fn the_computer_answers_our_page_and_a_sessions_key_only() {
    let sb = Sandbox::new("computer");
    let d = sb.start_with(&[("YARD_BROWSER", "/nonexistent/chromium")]);
    let dial = |path: &str, origin: Option<String>| {
        let mut req = format!("ws://127.0.0.1:{}/computer/{path}", d.port).into_client_request().unwrap();
        if let Some(o) = origin {
            req.headers_mut().insert("origin", o.parse().unwrap());
        }
        tokio_tungstenite::connect_async(req)
    };
    let refused = |r: Result<_, Error>| matches!(r, Err(Error::Http(res)) if res.status() == 403);
    let ours = Some(format!("http://127.0.0.1:{}", d.port));
    assert!(refused(dial("screen", None).await.map(|_| ())), "a local process");
    assert!(refused(dial("screen?control=true", Some("https://evil.example".into())).await.map(|_| ())), "another page");
    assert!(refused(dial("cdp?key=nope", None).await.map(|_| ())), "a wrong key");
    assert!(refused(dial("cdp", ours.clone()).await.map(|_| ())), "CDP is not for pages");

    // Our own page gets in, and is told what this host lacks.
    let (mut ws, _) = dial("screen", ours).await.expect("our page");
    use futures_util::StreamExt;
    match ws.next().await {
        Some(Ok(Message::Close(Some(frame)))) => assert!(frame.reason.contains("not installed"), "{}", frame.reason),
        other => panic!("{other:?}"),
    }
}
