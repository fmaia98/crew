//! The review page's ops: `pr.review` (the PR, its hunks and the session's
//! moments, linked), `pr.story` (written by the fake Codex, saved per head)
//! and `pr.merge`. `gh` is the fake in `verify/fakes/gh` (needs Bun).

mod common;

use std::{fs, os::unix::fs::symlink, process::Command};

use common::*;
use serde_json::{json, Value};

const URL: &str = "https://github.com/test-owner/test-demo-app/pull/4242";
const DIFF: &str = "diff --git a/src/lib.rs b/src/lib.rs
index 1111111..2222222 100644
--- a/src/lib.rs
+++ b/src/lib.rs
@@ -1 +1,2 @@
 fn kept() {}
+fn added() {}
diff --git a/tests/greeting.rs b/tests/greeting.rs
new file mode 100644
--- /dev/null
+++ b/tests/greeting.rs
@@ -0,0 +1,3 @@
+#[test]
+fn greets_twice() {
+}
";

fn start(sb: &Sandbox) -> Daemon {
    let bin = sb.root.join("bin");
    fs::create_dir_all(&bin).unwrap();
    symlink(repo_root().join("verify/fakes/gh"), bin.join("gh")).unwrap();
    let view = json!({
        "number": 4242, "title": "TEST-fix the greeting", "url": URL, "state": "OPEN", "isDraft": false,
        "author": { "login": "test-author" }, "baseRefName": "main", "headRefName": "test-fix", "headRefOid": "4242aaaa",
        "reviewDecision": "REVIEW_REQUIRED", "mergeable": "MERGEABLE", "mergeStateStatus": "BLOCKED", "additions": 4, "deletions": 0,
        "body": "TEST-adds the second greeting function.",
        "statusCheckRollup": [{ "__typename": "CheckRun", "name": "test", "status": "COMPLETED", "conclusion": "SUCCESS" }],
    });
    fs::write(sb.fake_state().join("gh-pr.json"), json!({ "view": view, "diff": DIFF, "threads": [] }).to_string()).unwrap();
    let path = format!("{}:{}:{}", bin.display(), fake_bin().display(), std::env::var("PATH").unwrap_or_default());
    sb.start_with(&[("PATH", &path), ("YARD_REVIEW_CODEX_MODEL", "fake-fast")])
}

/// A repository on the PR's branch, so the fake gh finds the PR.
fn repo(sb: &Sandbox) -> String {
    let dir = sb.folder("proj");
    for args in [&["init", "-q", "-b", "test-fix"][..], &["config", "user.email", "t@example.com"], &["config", "user.name", "T"]] {
        assert!(Command::new("git").arg("-C").arg(&dir).args(args).status().unwrap().success());
    }
    dir
}

async fn ask(c: &mut Client, msg: Value, r: &str) -> Value {
    let from = c.mark();
    let mut msg = msg;
    msg["ref"] = json!(r);
    c.send(msg).await;
    c.wait_after(from, "a review reply", |m| m["ref"] == r).await
}

#[tokio::test]
async fn the_review_links_code_to_the_session_and_a_story_is_written_once_per_head() {
    let sb = Sandbox::new("review");
    let d = start(&sb);
    let mut c = d.client().await;
    let dir = repo(&sb);
    let sid = c.create(&dir, "[edit] TEST-fix the greeting", json!({})).await;
    c.wait_turn_done(&sid, 0).await;

    let reply = ask(&mut c, json!({ "op": "pr.review", "sessionId": sid }), "a").await;
    let review = &reply["review"];
    assert_eq!(review["pr"]["number"], 4242, "{reply}");
    assert_eq!(review["pr"]["headSha"], "4242aaaa");
    assert_eq!(review["pr"]["checks"][0]["result"], "passed");
    let hunks = review["hunks"].as_array().unwrap();
    assert_eq!(hunks.len(), 2);
    assert_eq!(hunks[0]["file"], "src/lib.rs");
    assert!(hunks[0]["moment"].is_u64(), "the edit that wrote it: {}", hunks[0]);
    assert!(hunks[1]["moment"].is_null());
    assert_eq!(review["ask"]["text"], "[edit] TEST-fix the greeting");
    let kinds: Vec<&str> = review["moments"].as_array().unwrap().iter().filter_map(|m| m["kind"].as_str()).collect();
    assert_eq!(kinds, ["you", "edit", "agent"]);
    assert!(review["story"].is_null());

    let reply = ask(&mut c, json!({ "op": "pr.story", "sessionId": sid }), "b").await;
    let story = &reply["story"];
    assert_eq!(story["head"], "4242aaaa", "{reply}");
    let chapters = story["chapters"].as_array().unwrap();
    assert_eq!(chapters[0]["title"], "Add the greeting function");
    assert_eq!(chapters[0]["hunks"], json!(["h0"]));
    assert_eq!(chapters[0]["cites"], json!([review["ask"]["id"]]));
    assert_eq!(chapters[1]["kind"], "tests");
    assert!(sb.data().join("reviews").read_dir().unwrap().count() == 1);

    // Read back with the review; the private thread left no session behind.
    let reply = ask(&mut c, json!({ "op": "pr.review", "sessionId": sid }), "c").await;
    assert_eq!(reply["review"]["story"]["summary"], "Adds a second greeting function");
    assert_eq!(reply["review"]["writing"], false);

    let reply = ask(&mut c, json!({ "op": "pr.merge", "sessionId": sid, "number": 4242, "method": "squash" }), "d").await;
    assert_eq!(reply["ok"], true, "{reply}");
    let log = fs::read_to_string(sb.fake_state().join("gh.log")).unwrap();
    assert!(log.lines().any(|l| l == "pr merge 4242 --squash"), "{log}");
    let reply = ask(&mut c, json!({ "op": "pr.review", "sessionId": sid }), "e").await;
    assert_eq!(reply["review"]["pr"]["state"], "MERGED");
}

#[tokio::test]
async fn a_branch_without_a_pull_request_says_so() {
    let sb = Sandbox::new("review-none");
    let d = start(&sb);
    let mut c = d.client().await;
    let dir = sb.folder("other");
    assert!(Command::new("git").arg("-C").arg(&dir).args(["init", "-q", "-b", "elsewhere"]).status().unwrap().success());
    let sid = c.create(&dir, "TEST-say hello", json!({})).await;
    let reply = ask(&mut c, json!({ "op": "pr.review", "sessionId": sid }), "a").await;
    assert_eq!(reply["error"], "this branch has no pull request", "{reply}");
    let reply = ask(&mut c, json!({ "op": "pr.story", "sessionId": sid }), "b").await;
    assert!(reply["story"].is_null());
    assert!(reply["error"].is_string());
}
