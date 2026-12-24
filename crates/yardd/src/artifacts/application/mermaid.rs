use std::fs::File;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::Read;
use std::path::Path;

use anyhow::{Context, Result};
use serde_json::{json, Value};
use tokio::sync::mpsc::UnboundedSender;

use crate::app::App;
use crate::artifacts::domain::mermaid::diagrams;

pub fn publish(app: &App, sid: &str, text: &str) {
    for source in diagrams(text) {
        let kind = source.lines().find(|line| !line.trim().is_empty()).and_then(|line| line.split_whitespace().next());
        let label = match kind {
            Some("sequenceDiagram") => "Sequence diagram",
            Some("flowchart" | "graph") => "Flowchart",
            Some("stateDiagram" | "stateDiagram-v2") => "State diagram",
            _ => "Mermaid diagram",
        };
        app.emit(
            sid,
            json!({
                "type": "artifact",
                "artifact": { "id": app.id("m"), "kind": "mermaid", "title": label, "source": "Chat", "data": { "source": source } },
            }),
        );
    }
}

pub fn open_file(app: &App, direct: &UnboundedSender<String>, msg: &Value) -> Result<()> {
    const MAX_SOURCE: u64 = 1_000_000;
    let sid = msg["sessionId"].as_str().context("missing sessionId")?;
    let raw = msg["path"].as_str().context("missing path")?;
    let session = app.meta(sid).context("no such session")?;
    let home = std::env::var("HOME").unwrap_or_default();
    let path = crate::workspace::files::resolve(raw, Path::new(&session.cwd), Path::new(&home))?;
    anyhow::ensure!(
        path.extension().and_then(|ext| ext.to_str()).is_some_and(|ext| ext.eq_ignore_ascii_case("mmd") || ext.eq_ignore_ascii_case("mermaid")),
        "This file is not a Mermaid diagram."
    );
    let mut source = String::new();
    File::open(&path)?.take(MAX_SOURCE + 1).read_to_string(&mut source)?;
    anyhow::ensure!(source.len() as u64 <= MAX_SOURCE, "This Mermaid source is too large.");

    let mut hash = DefaultHasher::new();
    path.canonicalize()?.hash(&mut hash);
    source.hash(&mut hash);
    let id = format!("mermaid-file-{:016x}", hash.finish());
    if crate::artifacts::application::artifacts::title_for(app, sid, &id, "mermaid").is_err() {
        let title = path.file_name().context("missing file name")?.to_string_lossy();
        crate::artifacts::application::artifacts::publish(
            app,
            sid,
            json!({
                "id": id, "kind": "mermaid", "title": title, "source": "File",
                "data": { "source": source },
            }),
        )?;
    }
    let _ = direct.send(
        json!({
            "op": "mermaid.file", "sessionId": sid, "id": id, "ref": msg["ref"]
        })
        .to_string(),
    );
    Ok(())
}

pub fn to_board(app: &App, direct: &UnboundedSender<String>, msg: &Value) -> Result<()> {
    let sid = msg["sessionId"].as_str().context("missing sessionId")?;
    let id = msg["id"].as_str().context("missing artifact id")?;
    let title = crate::artifacts::application::artifacts::title_for(app, sid, id, "mermaid")?;
    let graph: crate::artifacts::domain::board::Board = serde_json::from_value(msg["graph"].clone()).context("Invalid board graph")?;
    anyhow::ensure!(!graph.nodes.is_empty(), "This diagram has no board nodes.");
    graph.validate().map_err(anyhow::Error::msg)?;
    let count = graph.nodes.len();
    let bid = app.id("board");
    crate::artifacts::application::artifacts::publish(
        app,
        sid,
        json!({
            "id": bid, "kind": "board", "title": title, "source": "Mermaid",
            "summary": format!("{count} nodes"),
            "data": graph,
        }),
    )?;
    let _ = direct.send(json!({"op":"mermaid.board","sessionId":sid,"id":bid,"ref":msg["ref"]}).to_string());
    Ok(())
}
