mod common;

use common::{Client, Sandbox};
use serde_json::{json, Value};
use std::{fs, os::unix::fs::symlink, path::Path};

async fn request(client: &mut Client, mut msg: Value) -> Value {
    let start = client.mark();
    let reference = format!("markdown-{start}");
    msg["ref"] = json!(reference);
    client.send(msg).await;
    client.wait_after(start, "Markdown reply", |m| m["ref"] == reference).await
}

#[tokio::test]
async fn markdown_save_is_scoped_and_checks_the_previous_text() {
    let sandbox = Sandbox::new("markdown-file");
    let daemon = sandbox.start();
    let mut client = daemon.client().await;
    let folder = sandbox.folder("workspace");
    let other = sandbox.folder("another-session");
    let path = Path::new(&folder).join("README.md");
    let outside = Path::new(&other).join("NOTES.md");
    fs::write(&path, "# Start\n").unwrap();
    fs::write(&outside, "# Other session\n").unwrap();
    symlink(&outside, Path::new(&folder).join("linked.md")).unwrap();
    symlink(&other, Path::new(&folder).join("other")).unwrap();
    let sid = client.create(&folder, "Edit this Markdown", json!({})).await;
    client.wait_turn_done(&sid, 0).await;
    let get = |p: &str| json!({ "op": "markdown.get", "sessionId": sid, "path": p });
    let save = |p: &str, base: &str| {
        json!({
            "op": "markdown.save", "sessionId": sid, "path": p, "base": base, "text": "# Edited\n"
        })
    };
    assert_eq!(request(&mut client, get("README.md")).await["text"], "# Start\n");
    assert_eq!(request(&mut client, save("README.md", "# Start\n")).await["op"], "markdown.saved");
    assert_eq!(fs::read_to_string(&path).unwrap(), "# Edited\n");
    assert_eq!(request(&mut client, save("README.md", "# Start\n")).await["op"], "error");

    for escaped in [outside.to_str().unwrap(), "../another-session/NOTES.md", "linked.md", "other/NOTES.md"] {
        assert_eq!(request(&mut client, get(escaped)).await["op"], "error");
        assert_eq!(request(&mut client, save(escaped, "# Other session\n")).await["op"], "error");
    }
    assert_eq!(fs::read_to_string(&outside).unwrap(), "# Other session\n");
}
