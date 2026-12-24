mod common;

use std::{fs, time::Duration};

use common::*;
use serde_json::{json, Value};

fn design_of<'a>(m: &'a Value, sid: &str) -> Option<&'a Value> {
    (m["op"] == "session" && m["session"]["id"] == sid).then(|| &m["session"])
}

fn last_meta(c: &Client, sid: &str) -> Value {
    c.log.iter().rev().find_map(|m| design_of(m, sid)).cloned().unwrap_or(Value::Null)
}

async fn ask(c: &mut Client, msg: Value, op: &str) -> Value {
    let from = c.mark();
    c.send(msg).await;
    c.wait_after(from, op, |m| m["op"] == op || (m["op"] == "error" && m["for"] == op)).await
}

#[tokio::test]
async fn a_design_session_designs_beside_its_parent() {
    let sb = Sandbox::new("design-session");
    let sidecar = fake_bin().join("yard-claude");
    let d = sb.start_with(&[("YARD_SIDECAR", sidecar.to_str().unwrap())]);
    let mut c = d.client().await;
    let repo = sb.folder("TEST-app");

    let parent = c.create(&repo, "TEST-billing [slow]", json!({})).await;
    let from = c.mark();
    c.send(json!({
        "op": "design.start", "sessionId": parent, "brief": "TEST-billing page, less cramped",
        "sizes": ["desktop", "iphone"], "directions": 1,
    }))
    .await;
    let created = c.wait_after(from, "the design session", |m| m["op"] == "created" || (m["op"] == "error" && m["for"] == "design.start")).await;
    let sid = created["sessionId"].as_str().unwrap_or_else(|| panic!("design.start failed: {created}")).to_string();
    c.wait_turn_done(&sid, 0).await;

    let frames = format!("{repo}/.crew/design/{sid}");
    let log = fs::read_to_string(sb.fake_state().join("sidecar.log")).unwrap();
    assert!(log.lines().any(|l| l.contains(&format!("design={frames}"))), "the sidecar starts in design mode: {log}");
    assert_eq!(fs::read_to_string(format!("{repo}/.crew/.gitignore")).unwrap(), "*\n", "`.crew` ignores itself");

    let one_round = |m: &Value| design_of(m, &sid).is_some_and(|s| s["design"]["rounds"].as_array().is_some_and(|r| r.len() == 1));
    c.wait_for("the first round", one_round).await;
    c.drain_for(Duration::from_millis(600)).await;
    let meta = last_meta(&c, &sid);
    assert_eq!(meta["kind"], "design");
    assert_eq!(meta["parent"], parent.as_str());
    assert_eq!(meta["engine"], "claude");
    assert_eq!(meta["model"], "claude-opus-5-5");
    assert_eq!(meta["cwd"], repo.as_str());
    assert_eq!(meta["permission"], "acceptEdits");
    assert_eq!(meta["title"], "TEST-billing page, less cramped: design");
    let design = &meta["design"];
    assert_eq!(design["url"], "https://claude.ai/artifact/TESTdesign1");
    assert_eq!(design["title"], "TEST-design");
    assert_eq!(design["expected"], 2);
    assert_eq!(design["rounds"].as_array().unwrap().len(), 1, "{design}");
    assert_eq!(design["rounds"][0]["round"], 1);
    assert_eq!(design["rounds"][0]["version"], "v1");
    let names: Vec<&str> = design["rounds"][0]["frames"].as_array().unwrap().iter().map(|f| f["name"].as_str().unwrap()).collect();
    assert_eq!(names, ["A-desktop.html", "A-iphone.html"]);

    let first = c.events(&sid).into_iter().find(|e| e["type"] == "user_message").unwrap();
    let text = first["text"].as_str().unwrap();
    assert!(text.starts_with("Design brief from the session \"TEST-billing [slow]\" (Codex)"), "{text}");
    assert!(text.contains("Sizes: desktop, iphone"), "{text}");
    assert!(c.events(&parent).iter().any(|e| e["type"] == "note" && e["session"] == sid.as_str()), "the parent hears of it");
    assert!(c.events(&sid).iter().any(|e| e["type"] == "note" && e["session"] == parent.as_str()));

    let r1 = ask(&mut c, json!({ "op": "design.frame", "sessionId": sid, "round": 1, "name": "A-iphone.html" }), "design.frame").await;
    assert!(r1["html"].as_str().unwrap().contains("A · iPhone · round 1"), "{r1}");

    let seq = c.next_seq(&sid);
    c.send(json!({ "op": "session.send", "sessionId": sid, "text": "TEST-make it calmer" })).await;
    c.wait_turn_done(&sid, seq).await;
    c.wait_for("the second round", |m| design_of(m, &sid).is_some_and(|s| s["design"]["rounds"].as_array().is_some_and(|r| r.len() == 2))).await;
    let r2 = ask(&mut c, json!({ "op": "design.frame", "sessionId": sid, "round": 2, "name": "A-iphone.html" }), "design.frame").await;
    assert!(r2["html"].as_str().unwrap().contains("round 2"), "{r2}");
    let r1 = ask(&mut c, json!({ "op": "design.frame", "sessionId": sid, "round": 1, "name": "A-iphone.html" }), "design.frame").await;
    assert!(r1["html"].as_str().unwrap().contains("round 1"), "{r1}");

    let out = ask(&mut c, json!({ "op": "design.frame", "sessionId": sid, "round": 1, "name": "../../design-accounts.json" }), "design.frame").await;
    assert_eq!(out["op"], "error", "{out}");
    let out = ask(&mut c, json!({ "op": "design.frame", "sessionId": parent, "round": 1, "name": "A-iphone.html" }), "design.frame").await;
    assert_eq!(out["op"], "error", "{out}");

    assert_eq!(last_meta(&c, &parent)["status"], "running");
    c.send(json!({ "op": "session.interrupt", "sessionId": parent })).await;
}

#[tokio::test]
async fn frames_without_a_publish_are_captured_at_the_turns_end() {
    let sb = Sandbox::new("design-quiet");
    let sidecar = fake_bin().join("yard-claude");
    let d = sb.start_with(&[("YARD_SIDECAR", sidecar.to_str().unwrap())]);
    let mut c = d.client().await;
    let repo = sb.folder("TEST-app");
    let from = c.mark();
    c.send(json!({ "op": "design.start", "cwd": repo, "brief": "TEST-settings [design-quiet]" })).await;
    let created = c.wait_after(from, "the design session", |m| m["op"] == "created").await;
    let sid = created["sessionId"].as_str().unwrap().to_string();
    let meta = c.wait_for("a round", |m| design_of(m, &sid).is_some_and(|s| s["design"]["rounds"].as_array().is_some_and(|r| r.len() == 1))).await;
    assert!(meta["session"]["design"]["version"].is_null(), "nothing was published: {meta}");
    assert!(meta["session"]["parent"].is_null());
}

#[tokio::test]
async fn design_accounts_say_which_can_design_and_remember_the_choice() {
    let sb = Sandbox::new("design-accounts");
    let sidecar = fake_bin().join("yard-claude");
    let d = sb.start_with(&[("YARD_SIDECAR", sidecar.to_str().unwrap()), ("YARD_CLAUDE_MODELS_EVERY_MS", "600000")]);
    let mut c = d.client().await;
    let repo = sb.folder("TEST-app");

    let from = c.mark();
    c.send(json!({ "op": "account.add", "engine": "claude", "name": "TEST-Work" })).await;
    let accounts = c.wait_after(from, "the accounts list", |m| m["op"] == "accounts" && m["accounts"].as_array().is_some_and(|l| !l.is_empty())).await;
    let work = accounts["accounts"][0]["id"].as_str().unwrap().to_string();

    let mut got = Value::Null;
    for _ in 0..50 {
        got = ask(&mut c, json!({ "op": "design.accounts", "cwd": repo }), "design.accounts").await;
        if got["accounts"].as_array().is_some_and(|l| l.iter().all(|a| !a["available"].is_null())) {
            break;
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    let rows = got["accounts"].as_array().unwrap();
    assert_eq!(rows.len(), 2, "{got}");
    assert_eq!(rows[0]["account"], "default");
    assert_eq!(rows[0]["name"], "Default");
    assert_eq!(rows[0]["available"], true);
    assert_eq!(rows[1]["account"], work.as_str());
    assert_eq!(rows[1]["name"], "TEST-Work");
    assert_eq!(rows[1]["available"], false);
    assert_eq!(got["suggested"], "default");
    assert!(got["last"].is_null());

    let out = ask(&mut c, json!({ "op": "design.start", "cwd": repo, "brief": "TEST-x", "account": work }), "design.start").await;
    assert_eq!(out["op"], "error");
    assert!(out["message"].as_str().unwrap().contains("TEST-Work cannot make Claude Design projects"), "{out}");

    let out = ask(&mut c, json!({ "op": "design.start", "cwd": repo, "brief": "TEST-x", "account": "default" }), "created").await;
    assert_eq!(out["op"], "created", "{out}");
    let got = ask(&mut c, json!({ "op": "design.accounts", "cwd": repo }), "design.accounts").await;
    assert_eq!(got["last"], "default", "{got}");

    let other = sb.folder("TEST-other");
    let out = ask(&mut c, json!({ "op": "design.start", "cwd": other, "brief": "TEST-y", "account": "default", "remember": false }), "created").await;
    assert_eq!(out["op"], "created", "{out}");
    let got = ask(&mut c, json!({ "op": "design.accounts", "cwd": other }), "design.accounts").await;
    assert!(got["last"].is_null(), "{got}");
}

fn marker(tool: &str, args: Value) -> String {
    format!("[[tool {tool} {args}]]")
}

fn tool_results(sb: &Sandbox, tool: &str) -> Vec<Value> {
    fs::read_to_string(sb.fake_state().join("agent-tools.jsonl"))
        .unwrap_or_default()
        .lines()
        .map(|l| serde_json::from_str::<Value>(l).unwrap())
        .filter(|r| r["tool"] == tool)
        .collect()
}

#[tokio::test]
async fn a_codex_session_offers_a_claude_design_and_the_owner_decides() {
    let sb = Sandbox::new("design-offer");
    let sidecar = fake_bin().join("yard-claude");
    let d = sb.start_with(&[("YARD_SIDECAR", sidecar.to_str().unwrap())]);
    let mut c = d.client().await;
    let repo = sb.folder("TEST-app");
    let offer = marker(
        "design_with_claude",
        json!({
            "brief": "TEST-billing page: plans easy to compare.\nKeep the tokens.",
            "screens": ["Billing overview", "Invoices\nempty state"], "sizes": ["desktop", "iphone"], "directions": 3,
            "files": ["web/BillingPage.tsx"],
        }),
    );
    let parent = c.create(&repo, &offer, json!({})).await;
    c.wait_turn_done(&parent, 0).await;
    let card = c.events(&parent).into_iter().find(|e| e["type"] == "design_request").expect("a design_request card");
    assert_eq!(card["brief"], "TEST-billing page: plans easy to compare.\nKeep the tokens.");
    assert_eq!(card["screens"], json!(["Billing overview", "Invoices empty state"]));
    assert_eq!(card["directions"], 3);
    assert_eq!(card["files"], json!(["web/BillingPage.tsx"]));
    let id = card["requestId"].as_str().unwrap().to_string();
    let told = &tool_results(&sb, "design_with_claude")[0];
    assert_eq!(told["isError"], false, "{told}");
    assert!(told["text"].as_str().unwrap().contains("Do not design it yourself"), "{told}");
    assert_eq!(c.events(&parent).iter().find(|e| e["type"] == "tool_started").unwrap()["title"], "Suggested a Claude design");
    c.wait_for("the open card on the session", |m| design_of(m, &parent).is_some_and(|s| s["needsDesign"]["requestId"] == id.as_str())).await;
    assert!(!c.log.iter().any(|m| m["op"] == "session" && m["session"]["kind"] == "design"));

    let seq = c.next_seq(&parent);
    c.send(json!({ "op": "session.send", "sessionId": parent, "text": marker("design_with_claude", json!({ "brief": "again" })) })).await;
    c.wait_turn_done(&parent, seq).await;
    assert_eq!(c.events(&parent).iter().filter(|e| e["type"] == "design_request").count(), 1);
    assert!(tool_results(&sb, "design_with_claude")[1]["text"].as_str().unwrap().contains("already has a design card"));

    let out = ask(
        &mut c,
        json!({ "op": "design.start", "sessionId": parent, "requestId": id, "brief": "TEST-billing, edited", "sizes": ["iphone"], "directions": 2 }),
        "created",
    )
    .await;
    let sid = out["sessionId"].as_str().unwrap_or_else(|| panic!("{out}")).to_string();
    let resolved = c.wait_for("the card resolved", |m| is_event(m, &parent) && m["event"]["type"] == "design_resolved").await;
    assert_eq!(resolved["event"]["outcome"], "started");
    assert_eq!(resolved["event"]["session"], sid.as_str());
    c.wait_for("the card closed", |m| design_of(m, &parent).is_some_and(|s| s.get("needsDesign").is_none())).await;
    c.wait_turn_done(&sid, 0).await;
    let first = c.events(&sid).into_iter().find(|e| e["type"] == "user_message").unwrap();
    assert!(first["text"].as_str().unwrap().contains("TEST-billing, edited"), "{first}");
    assert_eq!(last_meta(&c, &sid)["design"]["expected"], 2);
    let again = ask(&mut c, json!({ "op": "design.start", "sessionId": parent, "requestId": id, "brief": "x" }), "design.start").await;
    assert_eq!(again["op"], "error", "{again}");

    let seq = c.next_seq(&parent);
    c.send(json!({ "op": "session.send", "sessionId": parent, "text": marker("design_with_claude", json!({ "brief": "TEST-settings page" })) })).await;
    c.wait_turn_done(&parent, seq).await;
    let card = c.events(&parent).into_iter().rfind(|e| e["type"] == "design_request").unwrap();
    assert_eq!(card["sizes"], json!(["desktop", "iphone"]), "both sizes unless the agent names them");
    assert_eq!(card["directions"], 2);
    let id2 = card["requestId"].as_str().unwrap().to_string();
    c.send(json!({ "op": "design.decline", "sessionId": parent, "requestId": id2 })).await;
    let word =
        c.wait_for("the agent hears", |m| is_event(m, &parent) && m["event"]["type"] == "user_message" && m["event"]["origin"]["kind"] == "design").await;
    assert!(word["event"]["text"].as_str().unwrap().starts_with("The user chose to keep the design with you"), "{word}");
    let resolved: Vec<Value> = c.events(&parent).into_iter().filter(|e| e["type"] == "design_resolved").collect();
    assert_eq!(resolved.last().unwrap()["outcome"], "declined");
    c.send(json!({ "op": "design.decline", "sessionId": parent, "requestId": id2 })).await;
    c.drain_for(Duration::from_millis(400)).await;
    assert_eq!(c.events(&parent).iter().filter(|e| e["type"] == "design_resolved").count(), 2);
    assert_eq!(c.events(&parent).iter().filter(|e| e["origin"]["kind"] == "design").count(), 1);
}

#[tokio::test]
async fn claude_sessions_are_not_offered_a_claude_design() {
    let sb = Sandbox::new("design-no-offer");
    let sidecar = fake_bin().join("yard-claude");
    let d = sb.start_with(&[("YARD_SIDECAR", sidecar.to_str().unwrap())]);
    let mut c = d.client().await;
    let claude = c
        .create(
            &sb.folder("p"),
            &marker("design_with_claude", json!({ "brief": "x" })),
            json!({ "engine": "claude", "model": "claude-haiku-5-5", "effort": "low" }),
        )
        .await;
    c.wait_turn_done(&claude, 0).await;
    let refused = &tool_results(&sb, "design_with_claude")[0];
    assert!(refused["isError"] == true || refused["missing"] == true, "{refused}");
    assert!(!c.events(&claude).iter().any(|e| e["type"] == "design_request"));
}

#[tokio::test]
async fn frames_count_as_they_are_written() {
    let sb = Sandbox::new("design-live");
    let sidecar = fake_bin().join("yard-claude");
    let d = sb.start_with(&[("YARD_SIDECAR", sidecar.to_str().unwrap())]);
    let mut c = d.client().await;
    let repo = sb.folder("TEST-app");
    let secret = sb.folder("TEST-elsewhere");
    fs::write(format!("{secret}/secret.html"), "TEST-secret").unwrap();

    let from = c.mark();
    c.send(json!({ "op": "design.start", "cwd": repo, "brief": "TEST-billing [design-slow]", "sizes": ["desktop", "iphone"], "directions": 2 })).await;
    let created = c.wait_after(from, "the design session", |m| m["op"] == "created" || (m["op"] == "error" && m["for"] == "design.start")).await;
    let sid = created["sessionId"].as_str().unwrap_or_else(|| panic!("design.start failed: {created}")).to_string();
    let frames = format!("{repo}/.crew/design/{sid}");
    for _ in 0..100 {
        if std::path::Path::new(&frames).is_dir() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    std::os::unix::fs::symlink(format!("{secret}/secret.html"), format!("{frames}/Z-desktop.html")).unwrap();

    let ready = |n: usize| move |m: &Value| m["op"] == "session" && m["session"]["design"]["ready"].as_array().is_some_and(|l| l.len() == n);
    let first = c.wait_for("one frame ready", ready(1)).await;
    let design = &first["session"]["design"];
    assert_eq!(first["session"]["status"], "running", "counted during the turn: {first}");
    assert_eq!(design["directions"], 2);
    assert_eq!(design["sizes"], json!(["desktop", "iphone"]));
    assert_eq!(design["expected"], 4);
    assert_eq!(design["ready"], json!(["A-desktop.html"]));
    assert_eq!(design["rounds"], json!([]));

    let draft = ask(&mut c, json!({ "op": "design.frame", "sessionId": sid, "round": 0, "name": "A-desktop.html" }), "design.frame").await;
    assert!(draft["html"].as_str().is_some_and(|h| h.contains("A · desktop · round 1")), "{draft}");
    let out = ask(&mut c, json!({ "op": "design.frame", "sessionId": sid, "round": 0, "name": "Z-desktop.html" }), "design.frame").await;
    assert_eq!(out["op"], "error", "a link out of the folder is not a frame: {out}");

    c.wait_for("two frames ready", ready(2)).await;
    let done = c.wait_for("the round", |m| design_of(m, &sid).is_some_and(|s| s["design"]["rounds"].as_array().is_some_and(|r| r.len() == 1))).await;
    let names: Vec<&str> = done["session"]["design"]["rounds"][0]["frames"].as_array().unwrap().iter().map(|f| f["name"].as_str().unwrap()).collect();
    assert_eq!(names, ["A-desktop.html", "A-iphone.html", "B-desktop.html", "B-iphone.html"]);
    assert_eq!(done["session"]["design"]["ready"], json!([]), "{done}");
}

#[tokio::test]
async fn a_design_out_of_usage_continues_on_another_account() {
    let sb = Sandbox::new("design-usage");
    let sidecar = fake_bin().join("yard-claude");
    let d = sb.start_with(&[("YARD_SIDECAR", sidecar.to_str().unwrap()), ("YARD_FAKE_DESIGN_EVERY_ACCOUNT", "1"), ("YARD_CLAUDE_MODELS_EVERY_MS", "600000")]);
    let mut c = d.client().await;
    let repo = sb.folder("TEST-app");

    let from = c.mark();
    c.send(json!({ "op": "account.add", "engine": "claude", "name": "TEST-Work" })).await;
    let accounts = c.wait_after(from, "the accounts list", |m| m["op"] == "accounts" && m["accounts"].as_array().is_some_and(|l| !l.is_empty())).await;
    let work = accounts["accounts"][0]["id"].as_str().unwrap().to_string();

    let parent = c.create(&repo, "TEST-billing", json!({})).await;
    let brief = json!({ "op": "design.start", "sessionId": parent, "brief": "TEST-billing page [design-limit]", "screens": ["Overview"], "sizes": ["desktop", "iphone"], "directions": 1, "files": ["src/Billing.tsx"], "account": "default" });
    let created = ask(&mut c, brief, "created").await;
    let sid = created["sessionId"].as_str().unwrap_or_else(|| panic!("{created}")).to_string();
    let limited = c.wait_for("out of usage", |m| design_of(m, &sid).is_some_and(|s| s["design"]["limit"].is_object())).await;
    let design = &limited["session"]["design"];
    assert_eq!(design["limit"]["window"], "five_hour", "{design}");
    assert!(design["limit"]["resetsAt"].as_f64().is_some(), "{design}");
    assert_eq!(design["brief"]["brief"], "TEST-billing page [design-limit]");
    assert_eq!(design["brief"]["files"], json!(["src/Billing.tsx"]));
    c.wait_turn_done(&sid, 0).await;

    let created = ask(&mut c, json!({ "op": "design.continue", "sessionId": sid, "account": work }), "created").await;
    let next = created["sessionId"].as_str().unwrap_or_else(|| panic!("{created}")).to_string();
    c.wait_turn_done(&next, 0).await;
    let meta = last_meta(&c, &next);
    assert_eq!(meta["kind"], "design");
    assert_eq!(meta["parent"], parent.as_str());
    assert_eq!(meta["account"], work.as_str());
    assert_eq!(meta["title"], last_meta(&c, &sid)["title"], "the same design, by name");
    assert_eq!(meta["design"]["continues"], sid.as_str());
    assert_eq!(meta["design"]["brief"]["screens"], json!(["Overview"]));
    assert_eq!(last_meta(&c, &sid)["design"]["continuedIn"], next.as_str());

    let first = c.events(&next).into_iter().find(|e| e["type"] == "user_message").unwrap();
    let text = first["text"].as_str().unwrap();
    assert!(text.contains("ran out of usage"), "{text}");
    assert!(text.contains("A-desktop.html"), "it is told which frames it starts from: {text}");
    assert!(text.contains("Read first: src/Billing.tsx"), "{text}");
    c.wait_for("its round", |m| design_of(m, &next).is_some_and(|s| s["design"]["rounds"].as_array().is_some_and(|r| r.len() == 1))).await;

    let again = ask(&mut c, json!({ "op": "design.continue", "sessionId": sid, "account": work }), "design.continue").await;
    assert_eq!(again["op"], "error", "{again}");
    assert!(again["message"].as_str().unwrap().contains("already continued"), "{again}");
}

#[tokio::test]
async fn each_round_is_a_design_artifact_and_comments_carry_over() {
    let sb = Sandbox::new("design-review");
    let sidecar = fake_bin().join("yard-claude");
    let d = sb.start_with(&[("YARD_SIDECAR", sidecar.to_str().unwrap())]);
    let mut c = d.client().await;
    let repo = sb.folder("TEST-app");

    let created =
        ask(&mut c, json!({ "op": "design.start", "cwd": repo, "brief": "TEST-billing", "sizes": ["desktop", "iphone"], "directions": 1 }), "created").await;
    let sid = created["sessionId"].as_str().unwrap_or_else(|| panic!("{created}")).to_string();
    let artifact_rev =
        |c: &Client, n: u64| c.events(&sid).iter().any(|e| e["type"] == "artifact" && e["artifact"]["id"] == "design" && e["artifact"]["revision"] == n);
    for _ in 0..100 {
        if artifact_rev(&c, 1) {
            break;
        }
        c.drain_for(Duration::from_millis(100)).await;
    }
    let event = c.events(&sid).into_iter().find(|e| e["type"] == "artifact").unwrap_or_else(|| panic!("no artifact"));
    assert_eq!(event["artifact"]["kind"], "design");
    assert_eq!(event["artifact"]["summary"], "R1 · 2 frames");
    assert_eq!(event["artifact"]["title"], "TEST-billing: design");

    let got = ask(&mut c, json!({ "op": "artifact.get", "sessionId": sid, "id": "design" }), "artifact.data").await;
    let data = &got["artifact"]["data"];
    assert_eq!(data["url"], "https://claude.ai/artifact/TESTdesign1", "{got}");
    assert_eq!(data["rounds"][0]["round"], 1);
    assert_eq!(data["rounds"][0]["frames"], json!(["A-desktop.html", "A-iphone.html"]));
    assert_eq!(data["directions"], 1);
    assert_eq!(data["comments"], json!([]));

    let comment = json!({ "id": "c1", "round": 1, "frame": "A-desktop.html", "x": 0.3, "y": 0.2, "text": "TEST-the total is too loud" });
    let out = ask(&mut c, json!({ "op": "artifact.edit", "sessionId": sid, "id": "design", "patch": { "data": { "comments": [comment] } }, "change": "Comment on A · desktop (R1): TEST-the total is too loud" }), "artifact.edited").await;
    assert_eq!(out["op"], "artifact.edited", "{out}");

    let seq = c.next_seq(&sid);
    c.send(json!({ "op": "session.send", "sessionId": sid, "text": "TEST-quieter total" })).await;
    c.wait_turn_done(&sid, seq).await;
    for _ in 0..100 {
        if artifact_rev(&c, 3) {
            break;
        }
        c.drain_for(Duration::from_millis(100)).await;
    }
    let got = ask(&mut c, json!({ "op": "artifact.get", "sessionId": sid, "id": "design" }), "artifact.data").await;
    let data = &got["artifact"]["data"];
    assert_eq!(data["rounds"].as_array().map(Vec::len), Some(2), "{got}");
    assert_eq!(data["comments"], json!([comment]), "the comment carries over: {got}");
    assert_eq!(got["artifact"]["summary"], "R2 · 2 frames");
    let turn = c.events(&sid).into_iter().rfind(|e| e["type"] == "user_message").unwrap();
    assert!(turn["text"].as_str().unwrap().contains("TEST-quieter total"), "{turn}");
}

#[tokio::test]
async fn picking_a_direction_hands_its_spec_and_frames_back_to_the_parent() {
    let sb = Sandbox::new("design-handback");
    let sidecar = fake_bin().join("yard-claude");
    let d = sb.start_with(&[("YARD_SIDECAR", sidecar.to_str().unwrap())]);
    let mut c = d.client().await;
    let repo = sb.folder("TEST-app");
    let parent = c.create(&repo, "TEST-billing", json!({})).await;
    c.wait_turn_done(&parent, 0).await;

    let created =
        ask(&mut c, json!({ "op": "design.start", "sessionId": parent, "brief": "TEST-billing", "sizes": ["desktop", "iphone"], "directions": 2 }), "created")
            .await;
    let sid = created["sessionId"].as_str().unwrap_or_else(|| panic!("{created}")).to_string();
    c.wait_turn_done(&sid, 0).await;
    c.wait_for("the first round", |m| design_of(m, &sid).is_some_and(|s| s["design"]["rounds"].as_array().is_some_and(|r| r.len() == 1))).await;
    let comment = json!({ "id": "c1", "round": 1, "frame": "B-desktop.html", "x": 0.5, "y": 0.5, "text": "TEST-quieter total" });
    ask(&mut c, json!({ "op": "artifact.edit", "sessionId": sid, "id": "design", "patch": { "data": { "comments": [comment] } }, "change": "Comment on B · desktop (R1): TEST-quieter total" }), "artifact.edited").await;

    c.send(json!({ "op": "design.pick", "sessionId": sid, "direction": "D", "round": 1 })).await;
    let refused = c.wait_for("the refusal", |m| m["op"] == "error" && m["for"] == "design.pick").await;
    assert!(refused["message"].as_str().unwrap().contains("no direction D"), "{refused}");

    let seq = c.next_seq(&sid);
    c.send(json!({ "op": "design.pick", "sessionId": sid, "direction": "B", "round": 1 })).await;
    c.wait_turn_done(&sid, seq).await;
    let spec = format!("{repo}/.crew/design/{sid}/spec-B.md");
    let asked = c.events(&sid).into_iter().rfind(|e| e["type"] == "user_message").unwrap();
    assert!(asked["text"].as_str().unwrap().contains(&spec), "{asked}");

    let handback = c.wait_for("the hand-back", |m| m["op"] == "event" && m["sessionId"] == parent.as_str() && m["event"]["type"] == "design_handback").await;
    let h = &handback["event"];
    assert_eq!(h["session"], sid.as_str());
    assert_eq!(h["direction"], "B");
    assert_eq!(h["round"], 1);
    assert_eq!(h["url"], "https://claude.ai/artifact/TESTdesign1");
    assert_eq!(h["frames"], json!(["B-desktop.html", "B-iphone.html"]));
    assert_eq!(h["comments"], 1);
    assert!(h["spec"]["tokens"].as_str().unwrap().contains("TEST-tokens"), "{h}");
    assert!(h["spec"]["build"].as_str().unwrap().contains("TEST-build"), "{h}");
    let picked = format!("{repo}/.crew/design/{sid}/picked");
    assert!(fs::read_to_string(format!("{picked}/B-desktop.html")).unwrap().contains("B · desktop · round 1"));
    assert!(!std::path::Path::new(&format!("{picked}/A-desktop.html")).exists());

    let from = handback["seq"].as_u64().unwrap();
    c.wait_turn_done(&parent, from).await;
    let told = c.events(&parent).into_iter().rfind(|e| e["type"] == "user_message").unwrap();
    let text = told["text"].as_str().unwrap();
    assert_eq!(told["origin"]["kind"], "design", "{told}");
    for part in [
        "handed back direction B",
        "https://claude.ai/artifact/TESTdesign1",
        &format!(".crew/design/{sid}/picked/B-desktop.html"),
        "TEST-build",
        "B · desktop (R1): TEST-quieter total",
    ] {
        assert!(text.contains(part), "{part} in {text}");
    }
    let meta = last_meta(&c, &sid);
    assert_eq!(meta["design"]["picked"]["direction"], "B");
    assert_eq!(meta["design"]["picked"]["status"], "done");

    let got = ask(&mut c, json!({ "op": "artifact.get", "sessionId": sid, "id": "design" }), "artifact.data").await;
    assert_eq!(got["artifact"]["data"]["picked"]["status"], "done", "{got}");
}
