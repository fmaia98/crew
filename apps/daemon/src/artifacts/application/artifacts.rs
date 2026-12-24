use std::fs;
use std::path::Path;
use std::sync::Arc;

use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::mpsc::UnboundedSender;

use crate::app::{App, Session};
use crate::artifacts::domain::artifacts::{decode_board, merge};
use crate::artifacts::domain::board::BoardPatch;
use crate::artifacts::infra::artifacts::path;
use crate::platform::clock::now_ms;

const MAX_REVISION_BYTES: usize = 1024 * 1024;

#[derive(Clone, Copy, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Board,
    Mermaid,
    Images,
    Todo,
    Markdown,
    Design,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Draft {
    id: String,
    kind: Kind,
    title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    source: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    summary: Option<String>,
    data: Value,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Artifact {
    #[serde(flatten)]
    draft: Draft,
    session_id: String,
    updated_at: u64,
    revision: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    turn: Option<usize>,
}

fn load(path: &Path) -> Result<Vec<Artifact>> {
    serde_json::from_slice(&fs::read(path).context("The artifact file is missing or unreadable.")?).context("The artifact record is damaged.")
}

fn known_revision(session: &Session, id: &str, turn: Option<u64>, revision: Option<u64>) -> Result<u64> {
    session
        .events
        .iter()
        .rev()
        .filter(|e| e["type"] == "artifact" && e["artifact"]["id"] == id)
        .map(|e| &e["artifact"])
        .find(|a| turn.is_none_or(|turn| a["turn"].as_u64() == Some(turn)) && revision.is_none_or(|revision| a["revision"].as_u64() == Some(revision)))
        .and_then(|a| a["revision"].as_u64())
        .context("This session has no such artifact revision.")
}

fn save(app: &App, session: &mut Session, file: &Path, mut versions: Vec<Artifact>, mut draft: Draft, edit: Option<String>) -> Result<()> {
    anyhow::ensure!(!draft.title.trim().is_empty() && draft.title.chars().count() <= 512, "invalid artifact title");
    anyhow::ensure!(draft.data.is_object(), "artifact data must be an object");
    if draft.kind == Kind::Board {
        let board = decode_board(&draft.data)?;
        let count = board.nodes.len();
        draft.summary = Some(format!("{count} {}", if count == 1 { "node" } else { "nodes" }));
    }
    let sid = &session.meta.id;
    let turn = session.events.iter().filter(|e| e["type"] == "turn_started").count();
    let artifact = Artifact {
        draft,
        session_id: sid.clone(),
        updated_at: now_ms(),
        revision: versions.last().map_or(1, |a| a.revision + 1),
        turn: (turn > 0).then_some(turn),
    };
    let mut reference = serde_json::to_value(&artifact)?;
    anyhow::ensure!(serde_json::to_vec(&reference)?.len() <= MAX_REVISION_BYTES, "artifact revision is too large");
    reference.as_object_mut().unwrap().remove("data");
    versions.push(artifact);
    fs::create_dir_all(file.parent().context("missing artifact directory")?)?;
    let tmp = file.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_vec(&versions)?)?;
    fs::rename(&tmp, file)?;
    let mut event = json!({ "type": "artifact", "artifact": reference });
    if let Some(edit) = edit {
        event["userEdit"] = Value::String(edit);
    }
    let seq = session.events.len();
    app.store.event(sid, &event);
    app.broadcast(json!({ "op": "event", "sessionId": sid, "seq": seq, "event": event }));
    session.events.push(event);
    Ok(())
}

pub fn publish(app: &App, sid: &str, artifact: Value) -> Result<()> {
    publish_with(app, sid, artifact, |_, _| {})
}

pub fn publish_with(app: &App, sid: &str, mut artifact: Value, reconcile: impl FnOnce(&Value, &mut Value)) -> Result<()> {
    let id = artifact["id"].as_str().context("missing artifact id")?.to_string();
    let file = path(sid, &id)?;
    let mut map = app.sessions.lock().unwrap();
    let session = map.get_mut(sid).context("no such session")?;
    let versions = if file.exists() { load(&file)? } else { Vec::new() };
    let after = edits_sent(session);
    if session.events.iter().skip(after).any(|e| e["type"] == "artifact" && e["artifact"]["id"] == id && e["userEdit"].is_string()) {
        if let Some(previous) = versions.last() {
            reconcile(&serde_json::to_value(previous)?, &mut artifact);
        }
    }
    let draft: Draft = serde_json::from_value(artifact).context("invalid artifact")?;
    anyhow::ensure!(versions.first().is_none_or(|a| a.draft.kind == draft.kind), "an artifact's kind cannot change");
    save(app, session, &file, versions, draft, None)
}

pub fn latest_data(app: &App, sid: &str, id: &str) -> Option<Value> {
    read(app, sid, id, None, None).ok().map(|a| a.draft.data)
}

fn read(app: &App, sid: &str, id: &str, turn: Option<u64>, revision: Option<u64>) -> Result<Artifact> {
    let file = path(sid, id)?;
    let map = app.sessions.lock().unwrap();
    let session = map.get(sid).context("no such session")?;
    let revision = known_revision(session, id, turn, revision)?;
    load(&file)?.into_iter().find(|a| a.revision as u64 == revision && a.session_id == sid && a.draft.id == id).context("The artifact revision is missing.")
}

pub fn read_board(app: &App, sid: &str, id: &str) -> Result<Value> {
    let artifact = read(app, sid, id, None, None)?;
    anyhow::ensure!(artifact.draft.kind == Kind::Board, "This artifact is not a board.");
    Ok(serde_json::to_value(artifact)?)
}

pub fn update_board(app: &App, sid: &str, id: &str, patch: BoardPatch) -> Result<()> {
    let file = path(sid, id)?;
    let mut map = app.sessions.lock().unwrap();
    let session = map.get_mut(sid).context("no such session")?;
    let revision = known_revision(session, id, None, None)?;
    let versions = load(&file)?;
    let original =
        versions.iter().find(|a| a.revision as u64 == revision && a.session_id == sid && a.draft.id == id).context("The artifact revision is missing.")?;
    anyhow::ensure!(original.draft.kind == Kind::Board, "This artifact is not a board.");
    let board = decode_board(&original.draft.data)?;
    let updated = board.apply(patch).map_err(anyhow::Error::msg)?;
    if updated == board {
        return Ok(());
    }
    let mut draft = original.draft.clone();
    draft.data = serde_json::to_value(updated)?;
    save(app, session, &file, versions, draft, None)
}

pub fn title_for(app: &App, sid: &str, id: &str, expected_kind: &str) -> Result<String> {
    let artifact = read(app, sid, id, None, None)?;
    anyhow::ensure!(serde_json::to_value(artifact.draft.kind)? == expected_kind, "unexpected artifact kind");
    Ok(artifact.draft.title)
}

fn one_line(text: &str, limit: usize) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(limit).collect()
}

fn edit(app: &App, sid: &str, id: &str, msg: &Value) -> Result<()> {
    let file = path(sid, id)?;
    let patch = msg["patch"].as_object().context("artifact patch must be an object")?;
    anyhow::ensure!(!patch.is_empty() && patch.keys().all(|k| matches!(k.as_str(), "title" | "summary" | "data")), "invalid artifact patch fields");
    let mut map = app.sessions.lock().unwrap();
    let session = map.get_mut(sid).context("no such session")?;
    let revision = known_revision(session, id, None, None)?;
    if let Some(expected) = msg.get("revision") {
        anyhow::ensure!(expected.as_u64() == Some(revision), "The artifact changed. Reopen the latest revision and try again.");
    }
    let versions = load(&file)?;
    let original =
        versions.iter().find(|a| a.revision as u64 == revision && a.session_id == sid && a.draft.id == id).context("The artifact revision is missing.")?;
    let mut draft = serde_json::to_value(&original.draft)?;
    let before = draft.clone();
    merge(&mut draft, &msg["patch"]);
    if draft == before {
        return Ok(());
    }
    let draft: Draft = serde_json::from_value(draft).context("invalid artifact patch")?;
    let detail = msg["change"]
        .as_str()
        .map(|s| one_line(s, 200))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| format!("updated {}", one_line(&patch.keys().cloned().collect::<Vec<_>>().join(", "), 200)));
    let line = format!("The user changed the {}: {detail} (artifact {id}).", one_line(&draft.title, 160));
    save(app, session, &file, versions, draft, Some(line))
}

pub fn handle(app: &Arc<App>, direct: &UnboundedSender<String>, msg: &Value) -> Result<()> {
    let sid = msg["sessionId"].as_str().context("missing sessionId")?;
    let id = msg["id"].as_str().context("missing artifact id")?;
    let number = |key: &str| msg.get(key).map(|n| n.as_u64().with_context(|| format!("invalid {key}"))).transpose();
    let mut reply = match msg["op"].as_str() {
        Some("artifact.get") => {
            json!({ "op": "artifact.data", "artifact": read(app, sid, id, number("turn")?, number("revision")?)? })
        }
        Some("artifact.edit") => {
            edit(app, sid, id, msg)?;
            if msg["sendNow"] == true {
                let (app, sid, msg, direct) = (app.clone(), sid.to_string(), msg.clone(), direct.clone());
                tokio::spawn(async move {
                    let reply = match crate::sessions::send_artifact_now(&app, &sid).await {
                        Ok(()) => {
                            json!({ "op": "artifact.edited", "sessionId": sid, "ref": msg["ref"] })
                        }
                        Err(e) => crate::shared::replies::error_value(&msg, &e.context("Edit saved, but Send now failed")),
                    };
                    let _ = direct.send(reply.to_string());
                });
                return Ok(());
            }
            json!({ "op": "artifact.edited" })
        }
        _ => bail!("unknown artifact op"),
    };
    reply["sessionId"] = json!(sid);
    reply["ref"] = msg["ref"].clone();
    let _ = direct.send(reply.to_string());
    Ok(())
}

fn edits_sent(session: &Session) -> usize {
    session.events.iter().filter(|e| e["type"] == "artifact_edits_sent").filter_map(|e| e["through"].as_u64()).max().map_or(0, |n| n as usize + 1)
}

pub fn pending_context(app: &App, sid: &str, before_turn: bool) -> Option<(usize, String)> {
    let map = app.sessions.lock().unwrap();
    let session = map.get(sid)?;
    let from = edits_sent(session);
    let end = if before_turn { session.events.iter().rposition(|e| e["type"] == "turn_started")? } else { session.events.len() };
    let mut lines = Vec::new();
    let mut through = from;
    for (seq, e) in session.events.iter().enumerate().take(end).skip(from) {
        if e["type"] == "artifact" {
            if let Some(line) = e["userEdit"].as_str() {
                lines.push(line);
                through = seq;
            }
        }
    }
    (!lines.is_empty()).then(|| (through, lines.join("\n")))
}
