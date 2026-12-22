//! End-to-end tests for the daemon-owned notification engine:
//! presence-aware desktop<>mobile routing, session affinity, desktop-idle
//! handoff to APNs, inline HTTP/WS actions, cross-device dismissal, and
//! hub-to-remote presence relay.

mod common;

use std::{
    sync::{Arc, Mutex},
    time::Duration,
};

use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    routing::post,
    Router,
};
use base64::Engine as _;
use common::{free_port, Sandbox, EFFORT, MODEL};
use ring::{
    rand::SystemRandom,
    signature::{EcdsaKeyPair, ECDSA_P256_SHA256_FIXED_SIGNING},
};
use serde_json::{json, Value};

#[derive(Clone, Debug)]
struct ApnsCall {
    path: String,
    push_type: String,
    collapse_id: String,
    auth: String,
    topic: String,
    body: Value,
}

async fn start_mock_apns() -> (String, Arc<Mutex<Vec<ApnsCall>>>) {
    let calls: Arc<Mutex<Vec<ApnsCall>>> = Arc::new(Mutex::new(Vec::new()));
    let state = calls.clone();
    let app = Router::new()
        .route(
            "/3/device/:token",
            post(
                |State(log): State<Arc<Mutex<Vec<ApnsCall>>>>,
                 axum::extract::Path(token): axum::extract::Path<String>,
                 headers: HeaderMap,
                 body: String| async move {
                    let hdr = |k: &str| {
                        headers
                            .get(k)
                            .and_then(|v| v.to_str().ok())
                            .unwrap_or("")
                            .to_string()
                    };
                    let parsed: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
                    log.lock().unwrap().push(ApnsCall {
                        path: format!("/3/device/{token}"),
                        push_type: hdr("apns-push-type"),
                        collapse_id: hdr("apns-collapse-id"),
                        auth: hdr("authorization"),
                        topic: hdr("apns-topic"),
                        body: parsed,
                    });
                    StatusCode::OK
                },
            ),
        )
        .with_state(state);

    let port = free_port();
    let listener = tokio::net::TcpListener::bind(format!("127.0.0.1:{port}"))
        .await
        .unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    (format!("http://127.0.0.1:{port}"), calls)
}

fn write_test_apns_key(sb: &Sandbox) -> String {
    let rng = SystemRandom::new();
    let pkcs8 = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &rng).unwrap();
    let b64 = base64::engine::general_purpose::STANDARD.encode(pkcs8.as_ref());
    let pem = format!("-----BEGIN PRIVATE KEY-----\n{b64}\n-----END PRIVATE KEY-----\n");
    let path = sb.data().join("apns.p8");
    std::fs::write(&path, pem).unwrap();
    path.to_str().unwrap().to_string()
}

async fn wait_apns(calls: &Arc<Mutex<Vec<ApnsCall>>>, pred: impl Fn(&ApnsCall) -> bool) -> ApnsCall {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    loop {
        if let Some(found) = calls.lock().unwrap().iter().find(|c| pred(c)).cloned() {
            return found;
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "timed out waiting for APNs call; got: {:?}",
            calls.lock().unwrap()
        );
        tokio::time::sleep(Duration::from_millis(40)).await;
    }
}

#[tokio::test]
async fn desktop_active_blocks_mobile_push_and_idle_hands_off_pending_approval() {
    let (apns_url, apns_calls) = start_mock_apns().await;
    let sb = Sandbox::new("notify-handoff");
    let key_path = write_test_apns_key(&sb);
    let d = sb.start_with(&[
        ("YARD_APNS_KEY_ID", "TESTKEY123"),
        ("YARD_APNS_TEAM_ID", "827UMZ89C2"),
        ("YARD_APNS_KEY_PATH", &key_path),
        ("YARD_APNS_ENDPOINT", &apns_url),
    ]);

    let mut desktop = d.client().await;
    // Register an iPhone push token.
    let device_token = "aa".repeat(32);
    desktop
        .send(json!({
            "op": "mobile.push.register",
            "deviceId": "iphone-1",
            "deviceName": "Giovani's iPhone",
            "token": device_token,
            "env": "production",
            "ref": "reg1",
        }))
        .await;
    desktop
        .wait_for("push registered", |m| m["op"] == "mobile.push.registered" && m["ref"] == "reg1")
        .await;

    // Desktop is active (not focused on the session yet, not idle).
    desktop
        .send(json!({
            "op": "client.presence",
            "kind": "desktop",
            "focused": false,
            "sessionId": null,
            "idle": false,
        }))
        .await;
    tokio::time::sleep(Duration::from_millis(80)).await;

    // Start a session that asks for a command approval.
    let cwd = sb.folder("proj");
    let from = desktop.mark();
    desktop
        .send(json!({
            "op": "session.create",
            "engine": "codex",
            "model": MODEL,
            "effort": EFFORT,
            "cwd": cwd,
            "permission": "ask",
            "text": "[cmd] TEST-handoff",
        }))
        .await;
    let sid = desktop
        .wait_after(from, "created", |m| m["op"] == "created")
        .await["sessionId"]
        .as_str()
        .unwrap()
        .to_string();

    // Desktop receives the rich approval notification; APNs gets ZERO duplicates.
    let note = desktop
        .wait_after(from, "approval notify on desktop", |m| {
            m["op"] == "notify" && m["kind"] == "approval" && m["sessionId"] == sid.as_str()
        })
        .await;
    assert_eq!(note["category"], "YARD_APPROVAL");
    assert!(note["body"].as_str().unwrap().contains("echo approved"), "{note}");
    assert!(note["actionToken"].as_str().is_some_and(|t| !t.is_empty()), "{note}");
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(
        apns_calls.lock().unwrap().len(),
        0,
        "active desktop must suppress iPhone APNs push"
    );

    // User leaves desktop idle -> pending approval hands off to iPhone via APNs.
    desktop
        .send(json!({
            "op": "client.presence",
            "kind": "desktop",
            "focused": false,
            "sessionId": null,
            "idle": true,
            "idleSecs": 300,
        }))
        .await;

    let push = wait_apns(&apns_calls, |c| c.push_type == "alert").await;
    assert_eq!(push.path, format!("/3/device/{device_token}"));
    assert!(push.auth.starts_with("bearer "), "{push:?}");
    assert_eq!(push.topic, "sh.giovani.switchyard.mobile");
    assert_eq!(push.body["aps"]["category"], "YARD_APPROVAL");
    assert!(
        push.body["aps"]["alert"]["body"]
            .as_str()
            .unwrap()
            .contains("echo approved"),
        "{push:?}"
    );
    let token = push.body["yard"]["actionToken"].as_str().unwrap().to_string();

    // User taps "Allow once" from iOS lock screen -> fast HTTP action endpoint.
    let _ = rustls::crypto::ring::default_provider().install_default();
    let from = desktop.mark();
    let resp = reqwest::Client::new()
        .post(format!("http://127.0.0.1:{}/api/notify/action", d.port))
        .header("content-type", "application/json")
        .body(json!({ "token": token, "action": "allow" }).to_string())
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // Turn finishes, desktop gets notify.dismiss, and APNs gets a silent dismiss.
    desktop.wait_turn_done(&sid, 0).await;
    let dismiss = desktop
        .wait_after(from, "notify.dismiss on desktop", |m| m["op"] == "notify.dismiss")
        .await;
    assert!(
        dismiss["collapseIds"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v.as_str() == Some(push.collapse_id.as_str())),
        "{dismiss}"
    );
    let bg = wait_apns(&apns_calls, |c| c.push_type == "background").await;
    assert_eq!(bg.body["aps"]["content-available"], 1);
    assert_eq!(bg.body["aps"]["badge"], 0);
    assert_eq!(bg.body["yard"]["op"], "dismiss");
}

#[tokio::test]
async fn mobile_affinity_routes_to_mobile_without_buzzing_active_desktop() {
    let (apns_url, apns_calls) = start_mock_apns().await;
    let sb = Sandbox::new("notify-mobile-affinity");
    let key_path = write_test_apns_key(&sb);
    let d = sb.start_with(&[
        ("YARD_APNS_KEY_ID", "TESTKEY123"),
        ("YARD_APNS_TEAM_ID", "827UMZ89C2"),
        ("YARD_APNS_KEY_PATH", &key_path),
        ("YARD_APNS_ENDPOINT", &apns_url),
    ]);

    let mut desktop = d.client().await;
    let mut mobile = d.client().await;

    desktop
        .send(json!({ "op": "client.presence", "kind": "desktop", "focused": true, "sessionId": null, "idle": false }))
        .await;
    mobile
        .send(json!({ "op": "mobile.connected", "device": "iPhone", "deviceId": "iphone-2" }))
        .await;
    mobile
        .send(json!({
            "op": "mobile.push.register",
            "deviceId": "iphone-2",
            "deviceName": "iPhone",
            "token": "bb".repeat(32),
            "env": "production",
            "ref": "reg2",
        }))
        .await;
    mobile
        .wait_for("push registered", |m| m["op"] == "mobile.push.registered" && m["ref"] == "reg2")
        .await;
    // User starts session from iPhone then backgrounds the iPhone app.
    mobile
        .send(json!({ "op": "client.presence", "kind": "mobile", "focused": false, "sessionId": null, "idle": true }))
        .await;
    tokio::time::sleep(Duration::from_millis(80)).await;

    let desk_mark = desktop.mark();
    mobile
        .send(json!({
            "op": "session.create",
            "engine": "codex",
            "model": MODEL,
            "effort": EFFORT,
            "cwd": sb.folder("mob"),
            "permission": "ask",
            "text": "[cmd] TEST-mobile-session",
        }))
        .await;

    // APNs gets the approval push even though desktop is active.
    let push = wait_apns(&apns_calls, |c| c.push_type == "alert").await;
    assert_eq!(push.body["aps"]["category"], "YARD_APPROVAL");

    // Desktop must NOT get a duplicate notification for a mobile-affinity session.
    desktop.drain_for(Duration::from_millis(250)).await;
    let desk_notes: Vec<&Value> = desktop.log[desk_mark..]
        .iter()
        .filter(|m| m["op"] == "notify")
        .collect();
    assert!(desk_notes.is_empty(), "desktop must not buzz for mobile session: {desk_notes:?}");
}

#[tokio::test]
async fn inline_reply_action_sends_real_message_after_failure() {
    let sb = Sandbox::new("notify-reply");
    let d = sb.start();
    let mut desktop = d.client().await;
    desktop
        .send(json!({ "op": "client.presence", "kind": "desktop", "focused": false, "sessionId": null, "idle": false }))
        .await;
    tokio::time::sleep(Duration::from_millis(60)).await;

    let from = desktop.mark();
    desktop
        .send(json!({
            "op": "session.create",
            "engine": "codex",
            "model": MODEL,
            "effort": EFFORT,
            "cwd": sb.folder("fail"),
            "text": "[fail] TEST-fail-turn",
        }))
        .await;
    let sid = desktop
        .wait_after(from, "created", |m| m["op"] == "created")
        .await["sessionId"]
        .as_str()
        .unwrap()
        .to_string();

    let note = desktop
        .wait_after(from, "failed notify", |m| {
            m["op"] == "notify" && m["kind"] == "failed" && m["sessionId"] == sid.as_str()
        })
        .await;
    assert_eq!(note["category"], "YARD_FAILED");
    assert!(note["body"].as_str().unwrap().contains("fake failure"), "{note}");
    let token = note["actionToken"].as_str().unwrap().to_string();

    // Reply inline right from the notification -> starts a new turn.
    let from = desktop.mark();
    desktop
        .send(json!({
            "op": "notify.action",
            "sessionId": sid,
            "token": token,
            "action": "reply",
            "text": "TEST-inline-reply",
            "ref": "act1",
        }))
        .await;
    desktop
        .wait_after(from, "actionDone", |m| m["op"] == "notify.actionDone" && m["ref"] == "act1")
        .await;
    desktop
        .wait_after(from, "second turn completed", |m| {
            m["op"] == "event"
                && m["sessionId"] == sid.as_str()
                && m["event"]["type"] == "turn_completed"
                && m["event"]["status"] == "completed"
        })
        .await;
    let answered = desktop.log[from..].iter().any(|m| {
        m["op"] == "event"
            && m["sessionId"] == sid.as_str()
            && m["event"]["type"] == "assistant_message"
            && m["event"]["text"].as_str().unwrap_or("").contains("TEST-inline-reply")
    });
    assert!(answered, "inline reply should run a real turn in the session");
}

#[tokio::test]
async fn remote_hub_relays_desktop_presence_and_routes_actions() {
    let (apns_url, apns_calls) = start_mock_apns().await;
    let remote_sb = Sandbox::new("notify-remote");
    let key_path = write_test_apns_key(&remote_sb);
    let remote = remote_sb.start_with(&[
        ("YARD_APNS_KEY_ID", "TESTKEY123"),
        ("YARD_APNS_TEAM_ID", "827UMZ89C2"),
        ("YARD_APNS_KEY_PATH", &key_path),
        ("YARD_APNS_ENDPOINT", &apns_url),
    ]);

    // iPhone registers its APNs token directly on the remote server.
    let mut phone_setup = remote.client().await;
    phone_setup
        .send(json!({
            "op": "mobile.push.register",
            "deviceId": "iphone-remote",
            "deviceName": "iPhone",
            "token": "cc".repeat(32),
            "env": "production",
            "ref": "r1",
        }))
        .await;
    phone_setup
        .wait_for("registered on remote", |m| m["op"] == "mobile.push.registered" && m["ref"] == "r1")
        .await;
    drop(phone_setup);

    // Local Mac hub connects to the remote server.
    let hub_sb = Sandbox::new("notify-hub");
    let hub = hub_sb.start();
    let mut desktop = hub.client().await;
    desktop
        .send(json!({
            "op": "host.add",
            "name": "Server",
            "kind": "direct",
            "url": format!("ws://127.0.0.1:{}/ws", remote.port),
        }))
        .await;
    let host_snap = desktop
        .wait_for("remote host snapshot", |m| m["op"] == "host.snapshot")
        .await;
    let host_id = host_snap["hostId"].as_str().unwrap().to_string();

    // Desktop reports active presence to hub -> hub relays it to remote!
    desktop
        .send(json!({ "op": "client.presence", "kind": "desktop", "focused": false, "sessionId": null, "idle": false }))
        .await;
    tokio::time::sleep(Duration::from_millis(120)).await;

    // Create a session on the remote host via the hub.
    let from = desktop.mark();
    desktop
        .send(json!({
            "op": "session.create",
            "host": host_id,
            "engine": "codex",
            "model": MODEL,
            "effort": EFFORT,
            "cwd": remote_sb.folder("rem"),
            "permission": "ask",
            "text": "[cmd] TEST-remote-approval",
        }))
        .await;
    let sid = desktop
        .wait_after(from, "remote created", |m| m["op"] == "created")
        .await["sessionId"]
        .as_str()
        .unwrap()
        .to_string();
    assert!(sid.starts_with(&format!("{host_id}~")), "{sid}");

    // Hub desktop receives the notification; remote APNs gets ZERO duplicates!
    let note = desktop
        .wait_after(from, "remote notify on hub", |m| {
            m["op"] == "notify" && m["sessionId"] == sid.as_str()
        })
        .await;
    assert_eq!(note["hostId"], host_id.as_str());
    let token = note["actionToken"].as_str().unwrap().to_string();
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(
        apns_calls.lock().unwrap().len(),
        0,
        "relayed active desktop presence must stop remote server from duplicating to APNs"
    );

    // Desktop approves inline via hub -> routes to remote host and resolves the turn!
    let from = desktop.mark();
    desktop
        .send(json!({
            "op": "notify.action",
            "host": host_id,
            "sessionId": sid,
            "token": token,
            "action": "allow",
            "ref": "rem-act",
        }))
        .await;
    desktop
        .wait_after(from, "remote actionDone", |m| m["op"] == "notify.actionDone" && m["ref"] == "rem-act")
        .await;
    desktop.wait_turn_done(&sid, 0).await;
}

#[tokio::test]
async fn focused_viewer_suppresses_notifications_everywhere() {
    let (apns_url, apns_calls) = start_mock_apns().await;
    let sb = Sandbox::new("notify-suppress");
    let key_path = write_test_apns_key(&sb);
    let d = sb.start_with(&[
        ("YARD_APNS_KEY_ID", "TESTKEY123"),
        ("YARD_APNS_TEAM_ID", "827UMZ89C2"),
        ("YARD_APNS_KEY_PATH", &key_path),
        ("YARD_APNS_ENDPOINT", &apns_url),
    ]);

    let mut desktop = d.client().await;
    desktop
        .send(json!({
            "op": "mobile.push.register",
            "deviceId": "iphone-sup",
            "deviceName": "iPhone",
            "token": "dd".repeat(32),
            "env": "production",
            "ref": "rs",
        }))
        .await;
    desktop
        .wait_for("registered", |m| m["op"] == "mobile.push.registered" && m["ref"] == "rs")
        .await;

    let from = desktop.mark();
    desktop
        .send(json!({
            "op": "session.create",
            "engine": "codex",
            "model": MODEL,
            "effort": EFFORT,
            "cwd": sb.folder("sup"),
            "permission": "ask",
            "text": "TEST-init",
        }))
        .await;
    let sid = desktop
        .wait_after(from, "created", |m| m["op"] == "created")
        .await["sessionId"]
        .as_str()
        .unwrap()
        .to_string();
    desktop.wait_turn_done(&sid, 0).await;

    // Desktop is actively focused on this exact session.
    desktop
        .send(json!({
            "op": "client.presence",
            "kind": "desktop",
            "focused": true,
            "sessionId": sid,
            "idle": false,
        }))
        .await;
    tokio::time::sleep(Duration::from_millis(60)).await;

    let mark = desktop.mark();
    desktop
        .send(json!({ "op": "session.send", "sessionId": sid, "text": "[cmd] TEST-focused-cmd" }))
        .await;
    desktop
        .wait_after(mark, "approval_request event", |m| {
            m["op"] == "event"
                && m["sessionId"] == sid.as_str()
                && m["event"]["type"] == "approval_request"
        })
        .await;
    desktop.drain_for(Duration::from_millis(250)).await;
    let notes: Vec<&Value> = desktop.log[mark..].iter().filter(|m| m["op"] == "notify").collect();
    assert!(notes.is_empty(), "focused session must suppress desktop notify: {notes:?}");
    assert_eq!(apns_calls.lock().unwrap().len(), 0, "focused session must suppress APNs");
}

#[tokio::test]
async fn relay_mode_sends_only_e2e_ciphertext_and_never_leaks_plaintext() {
    let relay_calls: Arc<Mutex<Vec<Value>>> = Arc::new(Mutex::new(Vec::new()));
    let state = relay_calls.clone();
    let relay_app = Router::new()
        .route(
            "/v1/push",
            post(|State(log): State<Arc<Mutex<Vec<Value>>>>, body: String| async move {
                let parsed: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
                log.lock().unwrap().push(parsed);
                StatusCode::OK
            }),
        )
        .with_state(state);
    let relay_port = free_port();
    let listener = tokio::net::TcpListener::bind(format!("127.0.0.1:{relay_port}"))
        .await
        .unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(listener, relay_app).await;
    });
    let relay_url = format!("http://127.0.0.1:{relay_port}");

    let sb = Sandbox::new("notify-relay-e2e");
    // Notice: NO .p8 key or team/key IDs on yardd — relay mode only!
    let d = sb.start_with(&[("YARD_APNS_RELAY_URL", &relay_url)]);
    let mut c = d.client().await;

    // 1. Register a device WITHOUT a publicKey -> relay must NOT push plaintext to it.
    c.send(json!({
        "op": "mobile.push.register",
        "deviceId": "iphone-old",
        "deviceName": "Old iPhone",
        "token": "ee".repeat(32),
        "env": "production",
        "ref": "reg-old",
    }))
    .await;
    c.wait_for("old registered", |m| m["op"] == "mobile.push.registered" && m["ref"] == "reg-old")
        .await;

    // 2. Register a device WITH an X25519 publicKey (RFC 7748 peer_pub).
    let peer_pub_hex = "de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f";
    let mut peer_pub = [0u8; 32];
    for i in 0..32 {
        peer_pub[i] = u8::from_str_radix(&peer_pub_hex[i * 2..i * 2 + 2], 16).unwrap();
    }
    let peer_pub_b64 = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(peer_pub);
    let e2e_token = "ff".repeat(32);
    c.send(json!({
        "op": "mobile.push.register",
        "deviceId": "iphone-e2e",
        "deviceName": "Giovani's iPhone",
        "token": e2e_token,
        "env": "production",
        "publicKey": peer_pub_b64,
        "ref": "reg-e2e",
    }))
    .await;
    c.wait_for("e2e registered", |m| m["op"] == "mobile.push.registered" && m["ref"] == "reg-e2e")
        .await;

    // Start session from active desktop -> approval arrives on desktop first, not relay.
    c.send(json!({ "op": "client.presence", "kind": "desktop", "focused": false, "sessionId": null, "idle": false }))
        .await;
    tokio::time::sleep(Duration::from_millis(60)).await;

    let from = c.mark();
    c.send(json!({
        "op": "session.create",
        "engine": "codex",
        "model": MODEL,
        "effort": EFFORT,
        "cwd": sb.folder("e2e"),
        "permission": "ask",
        "text": "[cmd] TEST-secret-e2e-task",
    }))
    .await;
    let sid = c
        .wait_after(from, "created", |m| m["op"] == "created")
        .await["sessionId"]
        .as_str()
        .unwrap()
        .to_string();
    c.wait_after(from, "approval on desktop", |m| {
        m["op"] == "notify" && m["kind"] == "approval" && m["sessionId"] == sid.as_str()
    })
    .await;
    assert_eq!(relay_calls.lock().unwrap().len(), 0, "active desktop must not hit relay");

    // User leaves desktop idle -> pending approval hands off via E2E relay!
    c.send(json!({ "op": "client.presence", "kind": "desktop", "focused": false, "sessionId": null, "idle": true, "idleSecs": 300 }))
        .await;

    // Wait for the relay call.
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    let pushed = loop {
        if let Some(first) = relay_calls.lock().unwrap().first().cloned() {
            break first;
        }
        assert!(tokio::time::Instant::now() < deadline, "timed out waiting for relay push");
        tokio::time::sleep(Duration::from_millis(40)).await;
    };
    tokio::time::sleep(Duration::from_millis(150)).await;
    // Only the E2E-capable device got pushed (old device without publicKey was skipped).
    assert_eq!(relay_calls.lock().unwrap().len(), 1);
    assert_eq!(pushed["token"], e2e_token);
    assert_eq!(pushed["pushType"], "alert");
    assert!(pushed["collapseId"].as_str().unwrap().starts_with("e2e-"), "{pushed}");
    assert_eq!(pushed["payload"]["aps"]["mutable-content"], 1);
    assert_eq!(pushed["payload"]["aps"]["alert"]["title"], "Switchyard");
    assert_eq!(pushed["payload"]["aps"]["alert"]["body"], "New update");
    assert!(pushed["payload"]["yard"].is_null(), "plaintext yard must never be sent to relay");
    assert!(pushed["payload"]["e2e"].as_str().is_some_and(|s| s.len() > 80));

    // Verify zero plaintext leakage anywhere in the relay body.
    let raw = pushed.to_string();
    assert!(!raw.contains("TEST-secret-e2e-task"), "session title leaked to relay: {raw}");
    assert!(!raw.contains("echo approved"), "command leaked to relay: {raw}");
    assert!(!raw.contains(&sid), "sessionId leaked to relay: {raw}");
}
