mod common;

use common::Sandbox;
use serde_json::json;

#[tokio::test]
async fn claude_and_codex_publish_the_same_plan_artifact() {
    let sandbox = Sandbox::new("todo");
    let fake = common::fake_bin().join("yard-claude");
    let daemon = sandbox.start_with(&[("YARD_SIDECAR", fake.to_str().unwrap())]);
    let mut client = daemon.client().await;
    for (engine, source, total) in [("codex", "Codex plan", 4), ("claude", "Claude TodoWrite", 3)] {
        let sid = client.create(&sandbox.folder(engine), "[todo]", json!({"engine":engine})).await;
        let event = client.wait_event(&sid, "artifact", 0).await;
        assert_eq!(event["artifact"]["id"], "plan");
        assert_eq!(event["artifact"]["kind"], "todo");
        assert_eq!(event["artifact"]["source"], source);
        assert_eq!(event["artifact"]["summary"], format!("1 of {total}"));
        client.send(json!({"op":"artifact.get","sessionId":sid,"id":"plan"})).await;
        let reply = client.wait_for("plan data", |m| m["op"] == "artifact.data" && m["sessionId"] == sid).await;
        let items = reply["artifact"]["data"]["items"].as_array().unwrap();
        assert_eq!(items.len(), total);
        assert_eq!(items[0]["status"], "done");
        assert_eq!(items[1]["status"], "in_progress");
        client.wait_turn_done(&sid, 0).await;
    }
}
