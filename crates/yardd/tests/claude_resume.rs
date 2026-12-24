mod common;

use common::*;
use serde_json::json;

#[tokio::test]
async fn claude_five_hour_quota_resumes_only_when_requested_work_is_still_waiting() {
    let sb = Sandbox::new("claude-quota");
    let fixture = repo_root().join("crates/yardd/tests/fixtures/claude-quota");
    let d = sb.start_with(&[("YARD_SIDECAR", fixture.to_str().unwrap())]);
    let mut c = d.client().await;
    let setup = json!({ "engine": "claude", "model": "claude-haiku-5-5", "permission": "plan" });
    let resume = c.create(&sb.folder("resume"), "TEST-finish preparing the checklist", setup.clone()).await;
    let cancel = c.create(&sb.folder("cancel"), "TEST-should stay stopped", setup).await;
    c.wait_turn_done(&resume, 0).await;
    c.wait_turn_done(&cancel, 0).await;
    let wait = c.wait_for("the scheduled resume", |m| m["op"] == "session" && m["session"]["id"] == cancel && m["session"]["claudeResumeAt"].is_number()).await;
    assert_eq!(wait["session"]["status"], "idle");
    c.send(json!({ "op": "session.interrupt", "sessionId": cancel })).await;
    c.wait_for("cancelled resume", |m| {
        m["op"] == "session" && m["session"]["id"] == cancel && m["session"]["lastTurn"] == "failed" && m["session"]["claudeResumeAt"].is_null()
    })
    .await;
    let answer = c.wait_event(&resume, "assistant_message", 0).await;
    assert!(answer["text"].as_str().unwrap().contains("TEST-finish preparing the checklist"));
    c.send(json!({ "op": "session.open", "sessionId": cancel })).await;
    let history = c.wait_for("cancelled session history", |m| m["op"] == "history" && m["sessionId"] == cancel).await;
    assert_eq!(history["events"].as_array().unwrap().iter().filter(|e| e["type"] == "turn_started").count(), 1);
}

#[tokio::test]
async fn a_waiting_claude_session_resumes_after_restarting_yardd() {
    let sb = Sandbox::new("claude-quota-restart");
    let fixture = repo_root().join("crates/yardd/tests/fixtures/claude-quota");
    let env = [("YARD_SIDECAR", fixture.to_str().unwrap())];
    let first = sb.start_with(&env);
    let mut c = first.client().await;
    let id =
        c.create(&sb.folder("project"), "TEST-restart before resuming [limit-delay=5000]", json!({ "engine": "claude", "model": "claude-haiku-5-5" })).await;
    c.wait_for("the saved reset time", |m| m["op"] == "session" && m["session"]["id"] == id && m["session"]["claudeResumeAt"].is_number()).await;
    drop(c);
    first.stop_yardd();

    let second = sb.start_with(&env);
    let mut c = second.client().await;
    c.wait_for("the resumed answer", |m| {
        m["op"] == "event"
            && m["sessionId"] == id
            && m["event"]["type"] == "assistant_message"
            && m["event"]["text"].as_str().is_some_and(|text| text.contains("TEST-restart before resuming"))
    })
    .await;
}

#[tokio::test]
async fn handing_over_the_work_to_a_different_engine_cancels_the_resume() {
    let sb = Sandbox::new("claude-quota-handover");
    let fixture = repo_root().join("crates/yardd/tests/fixtures/claude-quota");
    let d = sb.start_with(&[("YARD_SIDECAR", fixture.to_str().unwrap())]);
    let mut c = d.client().await;
    let id = c.create(&sb.folder("project"), "TEST-continue in Codex [limit-delay=5000]", json!({ "engine": "claude", "model": "claude-haiku-5-5" })).await;
    c.wait_for("the saved reset time", |m| m["op"] == "session" && m["session"]["id"] == id && m["session"]["claudeResumeAt"].is_number()).await;
    c.send(json!({ "op": "session.handoff", "sessionId": id, "engine": "codex", "model": "fake-fast", "effort": "low" })).await;
    c.wait_for("the cancelled resume", |m| m["op"] == "session" && m["session"]["id"] == id && m["session"]["claudeResumeAt"].is_null()).await;
    let child = c.wait_for("the handover", |m| m["op"] == "created" && m["sessionId"] != id).await;
    c.wait_turn_done(child["sessionId"].as_str().unwrap(), 0).await;
}

#[tokio::test]
async fn cross_host_handover_only_cancels_the_resume_after_creating_a_continuation() {
    let fixture = repo_root().join("crates/yardd/tests/fixtures/claude-quota");
    let env = [("YARD_SIDECAR", fixture.to_str().unwrap())];
    let hub_sb = Sandbox::new("claude-quota-hub");
    let remote_sb = Sandbox::new("claude-quota-remote");
    let hub = hub_sb.start_with(&env);
    let remote = remote_sb.start_with(&env);
    let mut client = hub.client().await;
    client.send(json!({ "op": "host.add", "name": "box", "kind": "direct", "url": remote.url() })).await;
    let hosts = client.wait_for("the handover destination", |m| m["op"] == "hosts" && m["hosts"][0]["status"] == "connected").await;
    let host = hosts["hosts"][0]["id"].as_str().unwrap();
    let setup = json!({ "engine": "claude", "model": "claude-haiku-5-5" });
    let retry = client.create(&hub_sb.folder("retry"), "TEST-continue after a refused handover", setup.clone()).await;
    let wait =
        client.wait_for("the local reset time", |m| m["op"] == "session" && m["session"]["id"] == retry && m["session"]["claudeResumeAt"].is_number()).await;
    let reset = wait["session"]["claudeResumeAt"].clone();
    let transfer = |id: &str, host: &str, cwd: String, reference: &str| {
        json!({
            "op": "session.handoff", "sourceSessionId": id, "ref": reference,
            "destination": { "host": host, "cwd": cwd }, "engine": "codex", "model": "fake-fast", "effort": "low",
        })
    };
    let mark = client.mark();
    client.send(transfer(&retry, host, format!("{}/absent", remote_sb.folder("project")), "refused")).await;
    let refused = client.wait_after(mark, "the refused handover", |m| m["ref"] == "refused").await;
    assert_eq!(refused["op"], "error", "{refused}");
    let prepared =
        client.wait_after(mark, "the source metadata", |m| m["op"] == "session" && m["session"]["id"] == retry && m["session"]["handoffKey"].is_string()).await;
    assert_eq!(prepared["session"]["claudeResumeAt"], reset);
    let retried = client.wait_event(&retry, "assistant_message", 0).await;
    assert!(retried["text"].as_str().unwrap().contains("TEST-continue after a refused handover"));

    let source = client.create(&hub_sb.folder("project"), "TEST-handoff to the box [limit-delay=60000]", setup.clone()).await;
    client.wait_for("the local scheduled resume", |m| m["op"] == "session" && m["session"]["id"] == source && m["session"]["claudeResumeAt"].is_number()).await;
    let mark = client.mark();
    client.send(transfer(&source, host, remote_sb.folder("project"), "transferred")).await;
    let reply = client.wait_after(mark, "the remote continuation", |m| m["ref"] == "transferred").await;
    assert_eq!(reply["op"], "created", "{reply}");
    client
        .wait_after(mark, "the local scheduled resume was cleared", |m| {
            m["op"] == "session" && m["session"]["id"] == source && m["session"]["claudeResumeAt"].is_null()
        })
        .await;

    let mut box_client = remote.client().await;
    let hosted = box_client.create(&remote_sb.folder("return-source"), "TEST-handoff to the hub [limit-delay=60000]", setup).await;
    box_client
        .wait_for("the box's scheduled resume", |m| m["op"] == "session" && m["session"]["id"] == hosted && m["session"]["claudeResumeAt"].is_number())
        .await;
    let mark = client.mark();
    client.send(transfer(&format!("{host}~{hosted}"), "local", hub_sb.folder("return"), "returned")).await;
    let reply = client.wait_after(mark, "the local continuation", |m| m["ref"] == "returned").await;
    assert_eq!(reply["op"], "created", "{reply}");
    box_client
        .wait_for("the remote scheduled resume was cleared", |m| {
            m["op"] == "session" && m["session"]["id"] == hosted && m["session"]["handoffKey"].is_string() && m["session"]["claudeResumeAt"].is_null()
        })
        .await;
}

#[tokio::test]
async fn an_in_flight_handover_can_settle_after_the_source_restarts() {
    let sb = Sandbox::new("claude-quota-handover-restart");
    let fixture = repo_root().join("crates/yardd/tests/fixtures/claude-quota");
    let env = [("YARD_SIDECAR", fixture.to_str().unwrap())];
    let first = sb.start_with(&env);
    let mut client = first.client().await;
    let id = client
        .create(&sb.folder("project"), "TEST-restart while handing over [limit-delay=5000]", json!({ "engine": "claude", "model": "claude-haiku-5-5" }))
        .await;
    client.wait_for("the scheduled resume", |m| m["op"] == "session" && m["session"]["id"] == id && m["session"]["claudeResumeAt"].is_number()).await;
    client.send(json!({ "op": "session.handoff", "handoffPhase": "prepare", "sessionId": id, "holdResume": true })).await;
    let prepared = client.wait_for("the handover hold", |m| m["op"] == "session.handoff.prepared").await;
    let token = prepared["brief"]["resume_hold"].as_str().unwrap();
    drop(client);
    first.stop_yardd();

    let second = sb.start_with(&env);
    let mut client = second.client().await;
    tokio::time::sleep(std::time::Duration::from_secs(7)).await;
    client.send(json!({ "op": "session.open", "sessionId": id })).await;
    let history = client.wait_for("the source transcript after the reset", |m| m["op"] == "history" && m["sessionId"] == id).await;
    assert_eq!(history["events"].as_array().unwrap().iter().filter(|e| e["type"] == "turn_started").count(), 1);

    client.send(json!({ "op": "session.handoff", "handoffPhase": "finish", "sessionId": id, "resumeHold": token, "transferred": true })).await;
    client
        .wait_for("the source settled the handover", |m| {
            m["op"] == "session" && m["session"]["id"] == id && m["session"]["claudeResumeAt"].is_null() && m["session"]["claudeResumeHold"].is_null()
        })
        .await;
}
