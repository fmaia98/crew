//! A phone opens the newest complete turns first. Original event numbers
//! still line up with the live stream, and older clients get every event.
mod common;
use common::*;
use serde_json::json;

#[tokio::test]
async fn mobile_history_keeps_absolute_offsets() {
    let sb = Sandbox::new("mobile-history");
    let d = sb.start();
    let mut c = d.client().await;
    let sid = c.create(&sb.folder("proj"), "TEST-first", json!({})).await;
    c.wait_turn_done(&sid, 0).await;
    let first = c.history(&sid).await;
    c.send(json!({ "op": "session.send", "sessionId": sid, "text": "TEST-second" })).await;
    c.wait_turn_done(&sid, first.len() as u64).await;
    let from = c.mark();
    c.send(json!({ "op": "session.open", "sessionId": sid, "recentTurns": 1 })).await;
    let tail = c.wait_after(from, "short history", |m| m["op"] == "history" && m["sessionId"] == sid).await;
    let all = c.history(&sid).await;
    let start = tail["startSeq"].as_u64().unwrap() as usize;
    assert!(start >= first.len());
    assert_eq!(tail["events"][0]["text"], "TEST-second");
    assert_eq!(tail["events"], json!(&all[start..]));
    assert_eq!(&all[..first.len()], &first[..]);
}
