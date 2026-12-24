mod common;

use std::{collections::HashMap, fs, time::Duration};

use base64::Engine as _;
use common::*;
use serde_json::{json, Value};

fn claude() -> Value {
    json!({ "engine": "claude", "model": "claude-haiku-5-5", "effort": "medium" })
}

fn opencode() -> Value {
    json!({ "engine": "opencode", "model": "opencode/fake-free", "effort": "default" })
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum How {
    Update,
    Crash,
}

fn start(sb: &Sandbox) -> Daemon {
    let sidecar = fake_bin().join("yard-claude");
    sb.start_with(&[("YARD_SIDECAR", sidecar.to_str().unwrap())])
}

fn restart(sb: &Sandbox, d: Daemon, how: How) -> Daemon {
    let keeper = d.keeper_pid().expect("yardd runs its engines in a keeper");
    match how {
        How::Update => d.stop_yardd(),
        How::Crash => d.crash_yardd(),
    }
    let d = start(sb);
    assert_eq!(d.keeper_pid().as_deref(), Some(keeper.as_str()), "the same keeper serves the new yardd");
    d
}

fn snapshot_session(c: &Client, sid: &str) -> Value {
    c.log[0]["sessions"].as_array().unwrap().iter().find(|s| s["id"] == sid).cloned().expect("the session is back")
}

fn assert_once(history: &[Value]) {
    let mut seen: HashMap<String, usize> = HashMap::new();
    for e in history {
        let ty = e["type"].as_str().unwrap_or("");
        if matches!(ty, "tool_started" | "tool_completed" | "assistant_message" | "reasoning" | "file_change" | "approval_request" | "approval_resolved") {
            let key = format!("{ty} {}", e["itemId"].as_str().or(e["requestId"].as_str()).unwrap_or(""));
            *seen.entry(key).or_default() += 1;
        }
    }
    let twice: Vec<_> = seen.iter().filter(|(_, n)| **n > 1).collect();
    assert!(twice.is_empty(), "events handled twice: {twice:?}\n{}", types(history).join(" "));
    assert!(!history.iter().any(|e| e["type"] == "error"), "no error: {history:?}");
}

fn wait_saved_pending(sb: &Sandbox, sid: &str) {
    let deadline = std::time::Instant::now() + WAIT;
    while !saved_meta(sb, sid).is_some_and(|m| m["pending"].as_array().is_some_and(|p| !p.is_empty())) {
        assert!(std::time::Instant::now() < deadline, "the queued message never reached the database");
        std::thread::sleep(Duration::from_millis(10));
    }
}

fn last_turn(history: &[Value]) -> &[Value] {
    let start = history.iter().rposition(|e| e["type"] == "turn_started").unwrap();
    &history[start..]
}

async fn codex_turn_goes_on(how: How) {
    let sb = Sandbox::new(&format!("live-codex-{how:?}"));
    let d = start(&sb);
    assert_eq!(http_get(d.port, "/live").unwrap().rsplit("\r\n").next(), Some("keeper"));
    let mut c = d.client().await;
    let sid = c.create(&sb.folder("proj"), "[steps] TEST-long job", json!({})).await;
    c.wait_event(&sid, "tool_started", 0).await;
    c.send(json!({ "op": "session.send", "sessionId": sid, "text": "TEST-also this" })).await;
    c.wait_for("the message queued", |m| {
        m["op"] == "session" && m["session"]["id"] == sid && m["session"]["pending"].as_array().is_some_and(|p| !p.is_empty())
    })
    .await;
    wait_saved_pending(&sb, &sid);
    drop(c);
    let d = restart(&sb, d, how);

    let mut c = d.client().await;
    assert_eq!(snapshot_session(&c, &sid)["status"], "running", "the turn was not closed out");
    let done = c.wait_turn_done(&sid, 0).await;
    assert_eq!(done["status"], "completed");
    let history = c.history(&sid).await;
    let first = history.iter().position(|e| e["type"] == "turn_completed").unwrap();
    let turn = &history[..=first];
    assert_eq!(types(turn).iter().filter(|t| **t == "tool_started").count(), 3, "{:?}", types(turn));
    assert_eq!(types(turn).iter().filter(|t| **t == "tool_completed").count(), 3);
    let answer = turn.iter().find(|e| e["type"] == "assistant_message").unwrap();
    if answer["text"] != "Echo: [steps] TEST-long job | steered: TEST-also this" {
        assert_eq!(answer["text"], "Echo: [steps] TEST-long job");
        assert_eq!(c.wait_turn_done(&sid, first as u64 + 1).await["status"], "completed");
    }
    let history = c.history(&sid).await;
    assert_once(&history);
    assert_eq!(history.iter().filter(|e| e["type"] == "user_message" && e["text"] == "TEST-also this").count(), 1, "delivered once");
    let log = sb.codex_log();
    assert_eq!(log.matches("start pid=").count(), 1, "{log}");
    assert!(!log.contains("thread/resume"), "{log}");

    let next = c.next_seq(&sid);
    c.send(json!({ "op": "session.send", "sessionId": sid, "text": "TEST-after" })).await;
    assert_eq!(c.wait_turn_done(&sid, next).await["status"], "completed");
    assert_eq!(sb.codex_log().matches("start pid=").count(), 1);
}

#[tokio::test]
async fn a_codex_turn_goes_on_across_an_update() {
    codex_turn_goes_on(How::Update).await;
}

#[tokio::test]
async fn a_codex_turn_goes_on_across_a_crash() {
    codex_turn_goes_on(How::Crash).await;
}

async fn approval_answered_after(how: How, engine: Value, prompt: &str, ran: &str) {
    let sb = Sandbox::new(&format!("live-ask-{}-{how:?}", engine["engine"].as_str().unwrap_or("codex")));
    let d = start(&sb);
    let mut c = d.client().await;
    let sid = c.create(&sb.folder("proj"), prompt, engine).await;
    let asked = c.wait_event(&sid, "approval_request", 0).await;
    c.wait_status(&sid, "needs_approval").await;
    let deadline = std::time::Instant::now() + WAIT;
    while saved_status(&sb, &sid).as_deref() != Some("needs_approval") {
        assert!(std::time::Instant::now() < deadline, "the approval never reached the database");
        std::thread::sleep(Duration::from_millis(10));
    }
    drop(c);
    let d = restart(&sb, d, how);

    let mut c = d.client().await;
    assert_eq!(snapshot_session(&c, &sid)["status"], "needs_approval");
    c.send(json!({ "op": "session.approve", "sessionId": sid, "requestId": asked["requestId"], "decision": "allow" })).await;
    assert_eq!(c.wait_turn_done(&sid, 0).await["status"], "completed");
    let history = c.history(&sid).await;
    assert_once(&history);
    let answer = history.iter().rev().find(|e| e["type"] == "assistant_message").unwrap();
    assert_eq!(answer["text"], ran);
    assert_eq!(history.iter().filter(|e| e["type"] == "approval_resolved").count(), 1);
}

#[tokio::test]
async fn a_codex_approval_asked_before_an_update_is_answered_after_it() {
    approval_answered_after(How::Update, json!({}), "[cmd] TEST-run it", "Ran it.").await;
}

#[tokio::test]
async fn a_codex_approval_asked_before_a_crash_is_answered_after_it() {
    approval_answered_after(How::Crash, json!({}), "[cmd] TEST-run it", "Ran it.").await;
}

#[tokio::test]
async fn a_claude_approval_asked_before_an_update_is_answered_after_it() {
    approval_answered_after(How::Update, claude(), "[ask] TEST-run it", "Ran it.").await;
}

#[tokio::test]
async fn an_opencode_approval_asked_before_a_crash_is_answered_after_it() {
    approval_answered_after(How::Crash, opencode(), "[cmd] TEST-run it", "Ran it.").await;
}

async fn claude_turn_goes_on(how: How) {
    let sb = Sandbox::new(&format!("live-claude-{how:?}"));
    let d = start(&sb);
    let mut c = d.client().await;
    let sid = c.create(&sb.folder("proj"), "[steps] TEST-go", claude()).await;
    c.wait_event(&sid, "tool_started", 0).await;
    drop(c);
    let d = restart(&sb, d, how);

    let mut c = d.client().await;
    assert_eq!(snapshot_session(&c, &sid)["status"], "running");
    assert_eq!(c.wait_turn_done(&sid, 0).await["status"], "completed");
    let history = c.history(&sid).await;
    assert_once(&history);
    let turn = last_turn(&history);
    assert_eq!(types(turn).iter().filter(|t| **t == "tool_completed").count(), 3, "{:?}", types(turn));
    assert_eq!(turn.iter().find(|e| e["type"] == "assistant_message").unwrap()["text"], "Echo: [steps] TEST-go");
    let log = fs::read_to_string(sb.fake_state().join("sidecar.log")).unwrap_or_default();
    assert_eq!(log.matches("start pid=").count(), 1, "{log}");

    let next = c.next_seq(&sid);
    c.send(json!({ "op": "session.send", "sessionId": sid, "text": "TEST-again" })).await;
    assert_eq!(c.wait_turn_done(&sid, next).await["status"], "completed");
    let log = fs::read_to_string(sb.fake_state().join("sidecar.log")).unwrap_or_default();
    assert_eq!(log.matches("start pid=").count(), 1, "{log}");
}

#[tokio::test]
async fn a_claude_turn_goes_on_across_an_update() {
    claude_turn_goes_on(How::Update).await;
}

#[tokio::test]
async fn a_claude_turn_goes_on_across_a_crash() {
    claude_turn_goes_on(How::Crash).await;
}

async fn opencode_turn_goes_on(how: How) {
    let sb = Sandbox::new(&format!("live-acp-{how:?}"));
    let d = start(&sb);
    let mut c = d.client().await;
    let sid = c.create(&sb.folder("proj"), "[steps] TEST-acp", opencode()).await;
    let delta = c.wait_event(&sid, "assistant_delta", 0).await;
    assert_eq!(delta["text"], "Echo: ");
    c.send(json!({ "op": "session.send", "sessionId": sid, "text": "TEST-queued" })).await;
    c.wait_for("the message queued", |m| {
        m["op"] == "session" && m["session"]["id"] == sid && m["session"]["pending"].as_array().is_some_and(|p| !p.is_empty())
    })
    .await;
    wait_saved_pending(&sb, &sid);
    drop(c);
    let d = restart(&sb, d, how);

    let mut c = d.client().await;
    assert_eq!(snapshot_session(&c, &sid)["status"], "running");
    let history = c.history(&sid).await;
    assert!(history.iter().any(|e| e["type"] == "assistant_delta" && e["text"] == "Echo: "), "{:?}", types(&history));
    let first = c.wait_turn_done(&sid, 0).await;
    assert_eq!(first["status"], "completed");
    let second = c.wait_turn_done(&sid, first["seq"].as_u64().unwrap() + 1).await;
    assert_eq!(second["status"], "completed");
    let history = c.history(&sid).await;
    assert_once(&history);
    let answers: Vec<&str> = history.iter().filter(|e| e["type"] == "assistant_message").map(|e| e["text"].as_str().unwrap()).collect();
    assert_eq!(answers, ["Echo: [steps] TEST-acp", "Echo: TEST-queued"], "the whole answer once, then the queued one");
    let reasoning = history.iter().filter(|e| e["type"] == "reasoning").count();
    assert_eq!(reasoning, 1);
    let log = fs::read_to_string(sb.fake_state().join("acp.log")).unwrap_or_default();
    assert_eq!(log.matches("opencode start").count(), 1, "one agent all along: {log}");
    assert!(!log.contains("session/resume"), "{log}");
}

#[tokio::test]
async fn an_opencode_turn_goes_on_across_an_update() {
    opencode_turn_goes_on(How::Update).await;
}

#[tokio::test]
async fn an_opencode_turn_goes_on_across_a_crash() {
    opencode_turn_goes_on(How::Crash).await;
}

fn b64(s: &str) -> Vec<u8> {
    base64::engine::general_purpose::STANDARD.decode(s).unwrap()
}

async fn terminal_output_until(c: &mut Client, term: &str, from: usize, needle: &str) {
    let mut seen = from;
    let mut text = String::new();
    loop {
        for m in &c.log[seen..] {
            if m["op"] == "term.data" && m["termId"] == term {
                text.push_str(&String::from_utf8_lossy(&b64(m["data"].as_str().unwrap())));
            }
        }
        seen = c.log.len();
        if text.contains(needle) {
            return;
        }
        let mark = c.mark();
        c.wait_after(mark, &format!("terminal output with {needle}"), |m| m["op"] == "term.data").await;
    }
}

async fn terminal_lives_on(how: How) {
    let sb = Sandbox::new(&format!("live-term-{how:?}"));
    let d = start(&sb);
    let mut c = d.client().await;
    let sid = c.create(&sb.folder("proj"), "hi", json!({})).await;
    let from = c.mark();
    c.send(json!({ "op": "term.new", "sessionId": sid, "cols": 80, "rows": 24 })).await;
    let opened = c.wait_after(from, "term.opened", |m| m["op"] == "term.opened").await;
    let term = opened["termId"].as_str().unwrap().to_string();
    let from = c.mark();
    c.send(json!({ "op": "term.input", "termId": term, "data": "KEPT=still-here; echo before-$((40+2))\n" })).await;
    terminal_output_until(&mut c, &term, from, "before-42").await;
    drop(c);
    let d = restart(&sb, d, how);

    let mut c = d.client().await;
    c.send(json!({ "op": "term.list", "sessionId": sid })).await;
    let list = c.wait_for("term.list", |m| m["op"] == "term.list").await;
    assert_eq!(list["terms"], json!([{ "termId": term, "title": "1", "exited": false }]));
    let from = c.mark();
    c.send(json!({ "op": "term.attach", "termId": term, "cols": 80, "rows": 24 })).await;
    let again = c.wait_after(from, "term.opened", |m| m["op"] == "term.opened" && m["termId"] == term).await;
    let deadline = std::time::Instant::now() + WAIT;
    let mut scroll = String::from_utf8_lossy(&b64(again["data"].as_str().unwrap())).into_owned();
    while !scroll.contains("before-42") {
        assert!(std::time::Instant::now() < deadline, "no scrollback after the restart: {scroll:?}");
        tokio::time::sleep(Duration::from_millis(50)).await;
        let from = c.mark();
        c.send(json!({ "op": "term.attach", "termId": term, "cols": 80, "rows": 24 })).await;
        let again = c.wait_after(from, "term.opened", |m| m["op"] == "term.opened" && m["termId"] == term).await;
        assert_eq!(again["offset"], 0);
        scroll = String::from_utf8_lossy(&b64(again["data"].as_str().unwrap())).into_owned();
    }
    let from = c.mark();
    c.send(json!({ "op": "term.input", "termId": term, "data": "echo \"$KEPT-$((1+2))\"\n" })).await;
    terminal_output_until(&mut c, &term, from, "still-here-3").await;
}

#[tokio::test]
async fn a_terminal_lives_on_across_an_update() {
    terminal_lives_on(How::Update).await;
}

#[tokio::test]
async fn a_terminal_lives_on_across_a_crash() {
    terminal_lives_on(How::Crash).await;
}

#[tokio::test]
async fn without_a_keeper_yardd_runs_its_engines_itself_as_before() {
    let sb = Sandbox::new("live-off");
    let d = sb.start_with(&[("YARD_KEEPER", "off")]);
    assert_eq!(http_get(d.port, "/live").unwrap().rsplit("\r\n").next(), Some("direct"));
    assert!(d.keeper_pid().is_none());
    let mut c = d.client().await;
    let sid = c.create(&sb.folder("proj"), "TEST-plain", json!({})).await;
    assert_eq!(c.wait_turn_done(&sid, 0).await["status"], "completed");
    let next = c.next_seq(&sid);
    c.send(json!({ "op": "session.send", "sessionId": sid, "text": "[slow] TEST-long" })).await;
    c.wait_event(&sid, "assistant_delta", next).await;
    drop(c);
    d.crash_yardd();

    let d = sb.start_with(&[("YARD_KEEPER", "off")]);
    let mut c = d.client().await;
    assert_eq!(snapshot_session(&c, &sid)["status"], "idle");
    let history = c.history(&sid).await;
    let n = history.len();
    assert_eq!(history[n - 2], json!({ "type": "error", "message": "yardd restarted during this turn." }));
    assert_eq!(history[n - 1]["status"], "failed");
}

#[tokio::test]
async fn a_keeper_whose_yardd_never_comes_back_leaves_when_idle() {
    let sb = Sandbox::new("live-idle");
    let d = start(&sb);
    let mut c = d.client().await;
    let sid = c.create(&sb.folder("proj"), "TEST-quick", json!({})).await;
    c.wait_turn_done(&sid, 0).await;
    let keeper = d.keeper_pid().unwrap();
    let socket = sb.data().join("keeper-v1.sock");
    let ask = |msg: Value| -> Value {
        use std::io::{BufRead, Write};
        let mut s = std::os::unix::net::UnixStream::connect(&socket).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        writeln!(s, "{msg}").unwrap();
        let mut line = String::new();
        std::io::BufReader::new(s).read_line(&mut line).unwrap();
        serde_json::from_str(&line).unwrap()
    };
    drop(c);
    d.stop_yardd();
    let refused = ask(json!({ "op": "shutdown", "ref": 1 }));
    assert_eq!(refused["op"], "error", "{refused}");
    let hello = ask(json!({ "op": "hello", "ref": 2 }));
    assert_eq!(hello["protocol"], 1);
    assert!(hello["procs"].as_array().unwrap().iter().any(|p| p["tag"]["kind"] == "codex"), "{hello}");
    let done = ask(json!({ "op": "shutdown", "ref": 3, "force": true }));
    assert_eq!(done["op"], "ok");
    let deadline = std::time::Instant::now() + WAIT;
    let running = || fs::read_to_string(format!("/proc/{keeper}/status")).is_ok_and(|s| !s.contains("State:\tZ"));
    while running() {
        assert!(std::time::Instant::now() < deadline, "the keeper did not exit");
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(!socket.exists(), "it removes its socket");
}
