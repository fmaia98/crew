mod common;

use common::{Client, Sandbox};
use serde_json::{json, Value};

async fn request(client: &mut Client, mut msg: Value) -> Value {
    let from = client.mark();
    let reference = format!("test-artifact-{from}");
    msg["ref"] = json!(reference);
    client.send(msg).await;
    client.wait_after(from, "artifact reply", |m| m["ref"] == reference).await
}

#[tokio::test]
async fn artifacts_are_versioned_and_edits_reach_only_the_next_turn() {
    let sandbox = Sandbox::new("canvas");
    let fake = common::fake_bin().join("yard-claude");
    let daemon = sandbox.start_with(&[("YARD_SIDECAR", fake.to_str().unwrap())]);
    let mut client = daemon.client().await;
    let sid = client.create(&sandbox.folder("owner"), "[artifact]", json!({ "engine": "claude" })).await;
    client.wait_turn_done(&sid, 0).await;
    let other = client.create(&sandbox.folder("other"), "Other session", json!({})).await;
    let get = |sid: &str| json!({ "op": "artifact.get", "sessionId": sid, "id": "hub-doc" });
    let first = request(&mut client, get(&sid)).await;
    assert_eq!(first["artifact"]["kind"], "markdown");
    assert_eq!(first["artifact"]["sessionId"], sid);
    assert_eq!(first["artifact"]["turn"], 1);
    assert!(sandbox.data().join(format!("artifacts/{sid}/hub-doc.json")).is_file());
    assert_eq!(request(&mut client, get(&other)).await["op"], "error");
    assert_eq!(
        request(
            &mut client,
            json!({
                "op": "artifact.edit", "sessionId": other, "id": "hub-doc", "patch": { "title": "Wrong session" }
            })
        )
        .await["op"],
        "error"
    );
    assert_eq!(
        request(
            &mut client,
            json!({
                "op": "artifact.get", "sessionId": sid, "id": "../hub-doc"
            })
        )
        .await["op"],
        "error"
    );

    let seq = client.next_seq(&sid);
    client.send(json!({ "op": "session.send", "sessionId": sid, "text": "[steps]" })).await;
    client.wait_event(&sid, "tool_started", seq).await;
    let edit = request(
        &mut client,
        json!({
            "op": "artifact.edit", "sessionId": sid, "id": "hub-doc", "revision": 1,
            "patch": { "title": "Hub notes", "data": { "reviewed": true } },
            "change": "marked the hub notes reviewed"
        }),
    )
    .await;
    assert_eq!(edit["op"], "artifact.edited");
    let update = client.wait_event(&sid, "artifact", seq).await;
    assert_eq!(update["artifact"]["revision"], 2);
    assert!(update["artifact"].get("data").is_none());
    assert_eq!(update["artifact"]["turn"], 2);
    assert_eq!(
        request(
            &mut client,
            json!({
                "op": "artifact.edit", "sessionId": sid, "id": "hub-doc", "revision": 1,
                "patch": { "title": "Stale edit" }
            })
        )
        .await["op"],
        "error"
    );
    let done = client.wait_turn_done(&sid, seq).await;
    assert_eq!(done["status"], "completed");
    assert!(!client.events(&sid).iter().any(|e| e["type"] == "artifact_edits_sent"));

    daemon.stop();
    let daemon = sandbox.start_with(&[("YARD_SIDECAR", fake.to_str().unwrap())]);
    let mut client = daemon.client().await;
    let latest = request(&mut client, get(&sid)).await;
    assert_eq!(latest["artifact"]["title"], "Hub notes");
    assert_eq!(latest["artifact"]["data"]["reviewed"], true);
    assert_eq!(latest["artifact"]["data"]["preview"], first["artifact"]["data"]["preview"]);
    let mut version = get(&sid);
    version["turn"] = json!(1);
    assert_eq!(request(&mut client, version).await["artifact"], first["artifact"]);

    client.send(json!({ "op": "session.send", "sessionId": sid, "text": "Next turn" })).await;
    let answer = client.wait_event(&sid, "assistant_message", 0).await;
    assert!(answer["text"].as_str().unwrap().contains("marked the hub notes reviewed"));
    let through = client.wait_event(&sid, "artifact_edits_sent", 0).await;
    assert_eq!(through["through"], update["seq"]);
    client.wait_turn_done(&sid, 0).await;
    let seq = client.next_seq(&sid);
    client.send(json!({ "op": "session.send", "sessionId": sid, "text": "[steps]" })).await;
    client.wait_event(&sid, "tool_started", seq).await;
    let reply = request(
        &mut client,
        json!({
            "op": "artifact.edit", "sessionId": sid, "id": "hub-doc", "revision": 2, "sendNow": true,
            "patch": { "data": { "reviewed": false } }, "change": "reopened the review"
        }),
    )
    .await;
    assert_eq!(reply["op"], "artifact.edited");
    let stopped = client.wait_turn_done(&sid, seq).await;
    assert_eq!(stopped["status"], "interrupted");
    let answer = client.wait_event(&sid, "assistant_message", stopped["seq"].as_u64().unwrap() + 1).await;
    let text = answer["text"].as_str().unwrap();
    assert!(text.contains("reopened the review"));
    assert!(!text.contains("marked the hub notes reviewed"));
}

#[tokio::test]
async fn board_tools_publish_revisions_and_keep_user_positions_in_their_session() {
    let sandbox = Sandbox::new("board-tools");
    let daemon = sandbox.start();
    let mut client = daemon.client().await;
    let graph: Value = serde_json::from_str(include_str!("../../../packages/fixtures/crew-board.json")).unwrap();
    let create = json!({
        "title": "Crew architecture", "nodes": graph["nodes"], "edges": graph["edges"], "groups": graph["groups"]
    });
    let sid = client.create(&sandbox.folder("owner"), &format!("[[tool board_create {create}]]"), json!({})).await;
    let event = client.wait_event(&sid, "artifact", 0).await;
    client.wait_turn_done(&sid, 0).await;
    let id = event["artifact"]["id"].as_str().unwrap();
    assert_eq!(event["artifact"]["summary"], "16 nodes");
    let before_edit = client.next_seq(&sid);
    let edit = request(
        &mut client,
        json!({
            "op": "artifact.edit", "sessionId": sid, "id": id, "revision": 1,
            "patch": { "data": { "positions": [{ "id": "yardd", "x": 30, "y": 50 }] } },
            "change": "moved yardd",
        }),
    )
    .await;
    assert_eq!(edit["op"], "artifact.edited");
    let edited = client.wait_event(&sid, "artifact", before_edit).await;
    assert_eq!(edited["artifact"]["id"], id);
    assert_eq!(edited["artifact"]["revision"], 2);

    let seq = client.next_seq(&sid);
    let update = json!({
        "id": id, "patch": { "nodes": [{ "id": "new", "label": "New service" }] }
    });
    let read = json!({ "id": id });
    client
        .send(json!({
            "op": "session.send", "sessionId": sid,
            "text": format!("[[tool board_update {update}]] [[tool board_read {read}]]"),
        }))
        .await;
    let updated = client.wait_event(&sid, "artifact", seq).await;
    assert_eq!(updated["artifact"]["id"], id);
    assert_eq!(updated["artifact"]["revision"], 3);
    assert_eq!(updated["artifact"]["summary"], "17 nodes");
    client.wait_turn_done(&sid, seq).await;
    let answer = client.wait_event(&sid, "assistant_message", seq).await;
    let answer = answer["text"].as_str().unwrap();
    assert!(answer.contains("Called board_read:"));
    assert!(answer.contains("New service"));
    let latest = request(
        &mut client,
        json!({
            "op": "artifact.get", "sessionId": sid, "id": id
        }),
    )
    .await;
    assert_eq!(latest["artifact"]["data"]["positions"], json!([{ "id": "yardd", "x": 30.0, "y": 50.0 }]));
    let first = request(
        &mut client,
        json!({
            "op": "artifact.get", "sessionId": sid, "id": id, "revision": 1
        }),
    )
    .await;
    assert_eq!(first["artifact"]["data"], graph);

    let other = client.create(&sandbox.folder("other"), &format!("[[tool board_read {read}]]"), json!({})).await;
    client.wait_turn_done(&other, 0).await;
    let answer = client.wait_event(&other, "assistant_message", 0).await;
    assert!(answer["text"].as_str().unwrap().contains("board_read (refused)"));
}
