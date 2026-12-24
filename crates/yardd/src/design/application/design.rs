use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use tokio::sync::mpsc;

use crate::app::App;
use crate::design::domain::design::{expected_frames, frame_label, frame_name_ok, is_artifact_url, request_fields, spec_sections, suggest};
use crate::design::infra::design::{last_round, prepare_frames_dir, read_frames, remember, remembered, rounds_dir, MAX_FRAME_BYTES};
use crate::sessions::Meta;

pub const KIND: &str = "design";

const MODEL: &str = "claude-opus-5-5";

const EFFORT: &str = "high";

pub fn is_design(meta: &Meta) -> bool {
    meta.kind.as_deref() == Some(KIND)
}

pub fn frames_dir(meta: &Meta) -> PathBuf {
    Path::new(&meta.cwd).join(".crew").join("design").join(&meta.id)
}

pub fn start_option(meta: &Meta) -> Value {
    if !is_design(meta) {
        return Value::Null;
    }
    json!({ "frames": frames_dir(meta).to_string_lossy() })
}

fn first_message(parent: Option<&Meta>, msg: &Value) -> String {
    let mut text = String::new();
    if let Some(p) = parent {
        text.push_str(&format!("Design brief from the session \"{}\" ({}):\n\n", p.title, crate::engines::name(&p.engine)));
    }
    text.push_str(msg["brief"].as_str().unwrap_or("").trim());
    let list = |key: &str| -> Vec<String> {
        msg[key].as_array().map(|l| l.iter().filter_map(|v| v.as_str()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect()).unwrap_or_default()
    };
    let mut extra = Vec::new();
    let screens = list("screens");
    if !screens.is_empty() {
        extra.push(format!("Screens: {}", screens.join(", ")));
    }
    let sizes = list("sizes");
    if !sizes.is_empty() {
        extra.push(format!("Sizes: {}", sizes.join(", ")));
    }
    if let Some(n) = msg["directions"].as_u64().filter(|n| *n > 0) {
        extra.push(format!("Directions: {n}, as A, B, C…"));
    }
    let files = list("files");
    if !files.is_empty() {
        extra.push(format!("Read first: {}", files.join(", ")));
    }
    if !extra.is_empty() {
        text.push_str("\n\n");
        text.push_str(&extra.join("\n"));
    }
    text
}

pub fn offered(meta: &Meta) -> bool {
    meta.engine != "claude" && !is_design(meta) && meta.automation.is_none()
}

pub fn request(app: &Arc<App>, sid: &str, args: &Value) -> (String, bool) {
    let Some(meta) = app.meta(sid) else { return ("This conversation is gone.".into(), true) };
    if meta.answering.iter().any(crate::sessions::origins::slack_guest) {
        return ("Slack guest turns have no tools.".into(), true);
    }
    let fields = request_fields(args);
    if fields["brief"].as_str().unwrap_or("").is_empty() {
        return ("Write the brief: what to design.".into(), true);
    }
    let waiting = "Do not design it yourself meanwhile. Say in one line that the design is with the user, then go on with work that does not depend on it, or end your turn.";
    if meta.needs_design.is_some() {
        return (format!("The user already has a design card from you to answer. {waiting}"), false);
    }
    let id = crate::platform::keys::new_request_id();
    let mut card = fields;
    card["requestId"] = json!(id);
    card["at"] = json!(crate::platform::clock::now_ms());
    let mut event = card.clone();
    event["type"] = json!("design_request");
    app.emit(sid, event);
    app.update_meta(sid, |m| m.needs_design = Some(card));
    (
        format!(
            "The user now sees a card offering a Claude design sub-session with your brief. {waiting} A message tells you if they keep the design with you."
        ),
        false,
    )
}

fn open_request(meta: &Meta, id: &str) -> Option<Value> {
    meta.needs_design.clone().filter(|r| r["requestId"] == id)
}

async fn decline(app: &Arc<App>, msg: &Value) -> Result<()> {
    let sid = msg["sessionId"].as_str().context("missing `sessionId`")?;
    let id = msg["requestId"].as_str().filter(|s| !s.is_empty()).context("missing `requestId`")?;
    let meta = app.meta(sid).context("no such session")?;
    if open_request(&meta, id).is_none() {
        return Ok(());
    }
    app.emit(sid, json!({ "type": "design_resolved", "requestId": id, "outcome": "declined", "at": crate::platform::clock::now_ms() }));
    app.update_meta(sid, |m| m.needs_design = None);
    let text = "The user chose to keep the design with you: do the design work yourself, in this session.";
    let next = crate::sessions::take_message(app, sid, text, &[], Some(&json!({ "kind": "design" })))?;
    if !matches!(next, crate::sessions::Taken::Done) {
        let (app, sid) = (app.clone(), sid.to_string());
        tokio::spawn(async move { crate::sessions::follow_up(&app, &sid, next).await });
    }
    Ok(())
}

pub async fn start(app: &Arc<App>, direct: Option<&mpsc::UnboundedSender<String>>, msg: &Value) -> Result<String> {
    let parent = match msg["sessionId"].as_str().filter(|s| !s.is_empty()) {
        Some(id) => Some(app.meta(id).context("no such session")?),
        None => None,
    };
    let request = msg["requestId"].as_str().filter(|s| !s.is_empty());
    if let (Some(id), Some(p)) = (request, &parent) {
        if open_request(p, id).is_none() {
            bail!("this design card was already answered");
        }
    }
    let cwd = match &parent {
        Some(p) => p.cwd.clone(),
        None => msg["cwd"].as_str().filter(|s| !s.is_empty()).context("missing `cwd`")?.to_string(),
    };
    if !Path::new(&cwd).is_dir() {
        bail!("{cwd} is not a folder");
    }
    let brief = msg["brief"].as_str().unwrap_or("").trim();
    if brief.is_empty() {
        bail!("the brief is empty");
    }
    let account = msg["account"].as_str().filter(|s| !s.is_empty()).unwrap_or(crate::shared::account::DEFAULT);
    app.accounts.check("claude", account)?;
    if available(app, account) == Some(false) {
        bail!("{} cannot make Claude Design projects", account_name(app, account));
    }
    let model = msg["model"].as_str().filter(|s| !s.is_empty()).unwrap_or(MODEL);
    let effort = msg["effort"].as_str().filter(|s| !s.is_empty()).unwrap_or(EFFORT);
    let title = match msg["title"].as_str().map(str::trim).filter(|s| !s.is_empty()) {
        Some(t) => t.to_string(),
        None => format!("{}: design", crate::sessions::title_from(brief.lines().next().unwrap_or(""))),
    };
    let worktree = parent.as_ref().and_then(|p| match (p.branch.clone(), p.repo.clone()) {
        (Some(branch), Some(repo)) => Some(crate::sessions::Worktree { branch, repo }),
        _ => None,
    });
    let mut text = first_message(parent.as_ref(), msg);
    let before = match msg["continues"].as_str() {
        Some(id) => {
            let old = app.meta(id).filter(is_design).context("no such design session")?;
            Some((old.id.clone(), read_frames(&frames_dir(&old))))
        }
        None => None,
    };
    if let Some((_, frames)) = &before {
        let names: Vec<&str> = frames.iter().map(|(n, _)| n.as_str()).collect();
        text.push_str("\n\nThis continues a design whose Claude account ran out of usage, so the Claude Design project starts again in this account.");
        if names.is_empty() {
            text.push_str(" It had no frames yet.");
        } else {
            text.push_str(&format!(" Its frames so far are already in your frames folder: {}. Start from them and keep what works.", names.join(", ")));
        }
    }
    let sid = app.insert_session("claude", model, effort, &cwd, &title, worktree, false, account, None, None)?;
    let expected = expected_frames(msg);
    let directions = msg["directions"].as_u64().filter(|n| *n > 0);
    let sizes: Vec<&str> = msg["sizes"].as_array().map(|l| l.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
    app.update_meta(&sid, |m| {
        m.kind = Some(KIND.into());
        m.parent = parent.as_ref().map(|p| p.id.clone());
        m.title_source = Some("user".into());
        m.permission = "acceptEdits".into();
        if let Some(p) = &parent {
            m.group = p.group.clone();
        }
        let strings = |k: &str| msg[k].as_array().map(|l| l.iter().filter_map(Value::as_str).map(str::to_string).collect::<Vec<_>>()).unwrap_or_default();
        let brief = json!({ "brief": brief, "screens": strings("screens"), "sizes": sizes, "directions": directions, "files": strings("files") });
        let mut d = json!({ "rounds": [], "expected": expected, "directions": directions, "sizes": sizes, "brief": brief });
        if let Some((id, _)) = &before {
            d["continues"] = json!(id);
        }
        m.design = Some(d);
    });
    if let Some(meta) = app.meta(&sid) {
        let dir = frames_dir(&meta);
        if let Err(e) = prepare_frames_dir(&dir) {
            app.emit(&sid, json!({ "type": "note", "text": format!("{e:#}") }));
        }
        if let Some((id, frames)) = &before {
            for (name, bytes) in frames {
                let _ = std::fs::write(dir.join(name), bytes);
            }
            app.update_meta(id, |m| {
                if let Some(d) = m.design.as_mut() {
                    d["continuedIn"] = json!(sid);
                }
            });
            app.emit(id, json!({ "type": "note", "text": format!("Continued on {} in a new design session.", account_name(app, account)), "session": sid }));
        }
    }
    if let (Some(id), Some(p)) = (request, &parent) {
        app.emit(&p.id, json!({ "type": "design_resolved", "requestId": id, "outcome": "started", "session": sid, "at": crate::platform::clock::now_ms() }));
        app.update_meta(&p.id, |m| m.needs_design = None);
    }
    if let Some(p) = &parent {
        app.emit(&p.id, json!({ "type": "note", "text": "Started a Claude design sub-session.", "session": sid }));
        app.emit(&sid, json!({ "type": "note", "text": format!("Designing for \"{}\".", p.title), "session": p.id }));
    }
    if msg["remember"] != json!(false) {
        remember(&repo_key(parent.as_ref().map(|p| p as &Meta), &cwd), account);
    }
    if let Some(direct) = direct {
        let mut created = json!({ "op": "created", "sessionId": sid });
        if !msg["ref"].is_null() {
            created["ref"] = msg["ref"].clone();
        }
        let _ = direct.send(created.to_string());
    }
    crate::sessions::begin(app, &sid, &text, &[], None).await;
    Ok(sid)
}

pub fn line(app: &Arc<App>, sid: &str, msg: &Value) {
    if let Some(link) = msg.get("link").filter(|l| l.is_object()) {
        let Some(url) = link["url"].as_str().filter(|u| is_artifact_url(u)) else { return };
        app.update_meta(sid, |m| {
            let d = m.design.get_or_insert_with(|| json!({ "rounds": [] }));
            d["url"] = json!(url);
            if let Some(t) = link["title"].as_str().filter(|t| !t.is_empty()) {
                d["title"] = json!(t);
            }
            if let Some(at) = link["updatedAt"].as_str() {
                d["updatedAt"] = json!(at);
            }
        });
    } else if let Some(published) = msg.get("published").filter(|p| p.is_object()) {
        let url = published["url"].as_str().filter(|u| is_artifact_url(u)).map(str::to_string);
        let version = published["version"].as_str().map(str::to_string);
        app.update_meta(sid, |m| {
            let d = m.design.get_or_insert_with(|| json!({ "rounds": [] }));
            if let Some(url) = &url {
                d["url"] = json!(url);
            }
            if let Some(v) = &version {
                d["version"] = json!(v);
            }
        });
        capture_later(app, sid);
    }
}

pub fn turn_ended(app: &Arc<App>, sid: &str) {
    let Some(meta) = app.meta(sid).filter(is_design) else { return };
    capture_later(app, sid);
    if meta.design.as_ref().is_some_and(|d| d["picked"]["status"] == "writing") {
        let (app, sid) = (app.clone(), sid.to_string());
        tokio::spawn(async move {
            if let Err(e) = hand_back(&app, &sid).await {
                eprintln!("yardd: design hand-back for {sid}: {e:#}");
            }
        });
    }
}

async fn pick(app: &Arc<App>, msg: &Value) -> Result<()> {
    let sid = msg["sessionId"].as_str().context("missing `sessionId`")?;
    let meta = app.meta(sid).filter(is_design).context("not a design session")?;
    let letter = msg["direction"].as_str().filter(|l| l.len() == 1 && "ABCD".contains(*l)).context("pick a direction, A to D")?;
    let d = meta.design.clone().unwrap_or(Value::Null);
    let rounds = d["rounds"].as_array().cloned().unwrap_or_default();
    let round = msg["round"].as_u64().or_else(|| rounds.last().and_then(|r| r["round"].as_u64())).context("this design has no round yet")?;
    let entry = rounds.iter().find(|r| r["round"].as_u64() == Some(round)).with_context(|| format!("this design has no round {round}"))?;
    let prefix = format!("{letter}-");
    if !entry["frames"].as_array().is_some_and(|f| f.iter().any(|x| x["name"].as_str().is_some_and(|n| n.starts_with(&prefix)))) {
        bail!("round {round} has no direction {letter}");
    }
    if meta.status == "running" {
        bail!("Claude is still designing: pick when this turn is done");
    }
    if d["picked"]["status"] == "writing" {
        bail!("Claude is already writing the spec for direction {}", d["picked"]["direction"].as_str().unwrap_or("?"));
    }
    let spec = frames_dir(&meta).join(format!("spec-{letter}.md"));
    let _ = std::fs::remove_file(&spec);
    app.update_meta(sid, |m| {
        let d = m.design.get_or_insert_with(|| json!({ "rounds": [] }));
        d["picked"] = json!({ "direction": letter, "round": round, "status": "writing", "at": crate::platform::clock::now_ms() });
    });
    publish_artifact(app, sid);
    let text = format!(
        "The owner picked direction {letter} (round {round}) to build. Write a short hand-back spec for it to {}, in Markdown, with four sections: \
## Tokens (the colours, type and spacing it uses; prefer the project's own), ## Components (what to build or reuse), \
## States (empty, loading, error and the like) and ## What to build (numbered steps). Keep it under 60 lines and change nothing else.",
        spec.display()
    );
    let next = crate::sessions::take_message(app, sid, &text, &[], Some(&json!({ "kind": "design" })))?;
    if !matches!(next, crate::sessions::Taken::Done) {
        let (app, sid) = (app.clone(), sid.to_string());
        tokio::spawn(async move { crate::sessions::follow_up(&app, &sid, next).await });
    }
    Ok(())
}

const MAX_SPEC_BYTES: u64 = 64 * 1024;

async fn hand_back(app: &Arc<App>, sid: &str) -> Result<()> {
    let Some(meta) = app.meta(sid).filter(is_design) else { return Ok(()) };
    let d = meta.design.clone().unwrap_or(Value::Null);
    let p = &d["picked"];
    if p["status"] != "writing" {
        return Ok(());
    }
    let letter = p["direction"].as_str().unwrap_or("A").to_string();
    let round = p["round"].as_u64().unwrap_or(1);
    let dir = frames_dir(&meta);
    let spec_file = dir.join(format!("spec-{letter}.md"));
    let spec = std::fs::symlink_metadata(&spec_file)
        .ok()
        .filter(|m| m.is_file() && m.len() <= MAX_SPEC_BYTES)
        .and_then(|_| std::fs::read_to_string(&spec_file).ok())
        .filter(|s| !s.trim().is_empty());
    let set = |status: &str| {
        app.update_meta(sid, |m| {
            if let Some(d) = m.design.as_mut() {
                d["picked"]["status"] = json!(status);
            }
        })
    };
    let Some(spec) = spec else {
        set("failed");
        publish_artifact(app, sid);
        app.emit(
            sid,
            json!({ "type": "note", "text": format!("No spec for direction {letter} was written, so nothing was handed back. Pick it again to retry.") }),
        );
        return Ok(());
    };
    let prefix = format!("{letter}-");
    let frames: Vec<(String, Vec<u8>)> = read_frames(&rounds_dir(sid).join(format!("r{round}"))).into_iter().filter(|(n, _)| n.starts_with(&prefix)).collect();
    let picked = dir.join("picked");
    let _ = std::fs::remove_dir_all(&picked);
    std::fs::create_dir_all(&picked).with_context(|| format!("could not make {}", picked.display()))?;
    for (name, bytes) in &frames {
        std::fs::write(picked.join(name), bytes)?;
    }
    let rel = |path: &Path| path.strip_prefix(&meta.cwd).unwrap_or(path).display().to_string();
    let comments: Vec<Value> = crate::artifacts::latest_data(app, sid, "design")
        .and_then(|data| data["comments"].as_array().cloned())
        .unwrap_or_default()
        .into_iter()
        .filter(|c| c["frame"].as_str().is_some_and(|f| f.starts_with(&prefix)) && c["text"].is_string())
        .collect();
    let names: Vec<&str> = frames.iter().map(|(n, _)| n.as_str()).collect();
    let mut text = format!("The Claude design session \"{}\" handed back direction {letter}, round {round}.", meta.title);
    if let Some(url) = d["url"].as_str() {
        text.push_str(&format!("\nClaude Design: {url}"));
    }
    text.push_str("\n\nFrames (self-contained HTML, in this folder):");
    for name in &names {
        text.push_str(&format!("\n- {}", rel(&picked.join(name))));
    }
    let spec_text: String = spec.trim().chars().take(8000).collect();
    text.push_str(&format!("\n\nSpec ({}):\n\n{spec_text}", rel(&spec_file)));
    if !comments.is_empty() {
        text.push_str(&format!("\n\nThe owner's comments on direction {letter}:"));
        for c in &comments {
            let line: String = c["text"].as_str().unwrap_or("").chars().take(400).collect();
            text.push_str(&format!("\n- {} (R{}): {line}", frame_label(c["frame"].as_str().unwrap_or("")), c["round"]));
        }
    }
    text.push_str(&format!("\n\nBuild direction {letter} from this."));
    set("done");
    publish_artifact(app, sid);
    let Some(parent) = meta.parent.clone().filter(|p| app.meta(p).is_some()) else { return Ok(()) };
    app.emit(sid, json!({ "type": "note", "text": format!("Handed back direction {letter}."), "session": parent }));
    app.emit(
        &parent,
        json!({
            "type": "design_handback",
            "session": sid,
            "title": meta.title,
            "direction": letter,
            "round": round,
            "url": d["url"],
            "frames": names,
            "spec": spec_sections(&spec),
            "specPath": rel(&spec_file),
            "comments": comments.len(),
            "at": crate::platform::clock::now_ms(),
        }),
    );
    let next = crate::sessions::take_message(app, &parent, &text, &[], Some(&json!({ "kind": "design" })))?;
    crate::sessions::follow_up(app, &parent, next).await;
    Ok(())
}

pub fn usage_line(app: &Arc<App>, sid: &str, usage: &Value) {
    let Some(meta) = app.meta(sid).filter(is_design) else { return };
    let had = meta.design.as_ref().is_some_and(|d| d["limit"].is_object());
    if usage["status"] == "rejected" {
        let full = usage["windows"].as_object().and_then(|w| {
            w.iter().max_by(|a, b| {
                let (x, y) = (a.1["utilization"].as_f64().unwrap_or(0.0), b.1["utilization"].as_f64().unwrap_or(0.0));
                x.partial_cmp(&y).unwrap_or(std::cmp::Ordering::Equal)
            })
        });
        let limit = json!({
            "window": full.map(|(name, _)| name.as_str()),
            "resetsAt": full.map(|(_, w)| w["resetsAt"].clone()).unwrap_or(Value::Null),
            "at": crate::platform::clock::now_ms(),
        });
        app.update_meta(sid, |m| {
            let d = m.design.get_or_insert_with(|| json!({ "rounds": [] }));
            d["limit"] = limit;
        });
    } else if had && usage["status"].is_string() {
        app.update_meta(sid, |m| {
            if let Some(d) = m.design.as_mut().and_then(Value::as_object_mut) {
                d.remove("limit");
            }
        });
    }
}

async fn continue_on(app: &Arc<App>, direct: &mpsc::UnboundedSender<String>, msg: &Value) -> Result<()> {
    let id = msg["sessionId"].as_str().context("missing `sessionId`")?;
    let old = app.meta(id).filter(is_design).context("not a design session")?;
    let d = old.design.clone().unwrap_or(Value::Null);
    if d["continuedIn"].is_string() {
        bail!("this design was already continued");
    }
    let account = msg["account"].as_str().filter(|s| !s.is_empty()).context("missing `account`")?;
    if account == old.account {
        bail!("pick another account to continue on");
    }
    let b = &d["brief"];
    if !b["brief"].is_string() {
        bail!("this design has no brief to continue from");
    }
    let mut next = json!({
        "brief": b["brief"], "screens": b["screens"], "sizes": b["sizes"], "directions": b["directions"], "files": b["files"],
        "account": account, "title": old.title, "remember": false, "continues": id, "ref": msg["ref"],
    });
    match &old.parent {
        Some(p) => next["sessionId"] = json!(p),
        None => next["cwd"] = json!(old.cwd),
    }
    start(app, Some(direct), &next).await?;
    Ok(())
}

pub fn tool_done(app: &Arc<App>, sid: &str) {
    if !app.meta(sid).is_some_and(|m| is_design(&m)) {
        return;
    }
    let (app, sid) = (app.clone(), sid.to_string());
    tokio::task::spawn_blocking(move || {
        if let Err(e) = note_ready(&app, &sid) {
            eprintln!("yardd: design frames for {sid}: {e:#}");
        }
    });
}

fn note_ready(app: &Arc<App>, sid: &str) -> Result<()> {
    let _one = CAPTURING.lock().unwrap_or_else(|e| e.into_inner());
    let Some(meta) = app.meta(sid).filter(is_design) else { return Ok(()) };
    let frames = read_frames(&frames_dir(&meta));
    let design = meta.design.clone().unwrap_or_else(|| json!({ "rounds": [] }));
    let before = last_round(sid, &design);
    let ready: Vec<&str> = frames.iter().filter(|(name, bytes)| before.iter().all(|(n, b)| n != name || b != bytes)).map(|(name, _)| name.as_str()).collect();
    if design["ready"] != json!(ready) {
        app.update_meta(sid, |m| {
            let d = m.design.get_or_insert_with(|| json!({ "rounds": [] }));
            d["ready"] = json!(ready);
        });
    }
    Ok(())
}

fn capture_later(app: &Arc<App>, sid: &str) {
    let (app, sid) = (app.clone(), sid.to_string());
    tokio::task::spawn_blocking(move || {
        if let Err(e) = capture(&app, &sid) {
            eprintln!("yardd: design frames for {sid}: {e:#}");
        }
    });
}

static CAPTURING: Mutex<()> = Mutex::new(());

pub fn capture(app: &Arc<App>, sid: &str) -> Result<Option<u64>> {
    let _one = CAPTURING.lock().unwrap_or_else(|e| e.into_inner());
    let Some(meta) = app.meta(sid).filter(is_design) else { return Ok(None) };
    let frames = read_frames(&frames_dir(&meta));
    if frames.is_empty() {
        return Ok(None);
    }
    let design = meta.design.clone().unwrap_or_else(|| json!({ "rounds": [] }));
    let rounds = design["rounds"].as_array().cloned().unwrap_or_default();
    let last = rounds.last().and_then(|r| r["round"].as_u64()).unwrap_or(0);
    if last > 0 && last_round(sid, &design) == frames {
        if design["ready"].as_array().is_some_and(|l| !l.is_empty()) {
            app.update_meta(sid, |m| {
                if let Some(d) = m.design.as_mut() {
                    d["ready"] = json!([]);
                }
            });
        }
        return Ok(None);
    }
    let round = last + 1;
    let into = rounds_dir(sid).join(format!("r{round}"));
    std::fs::create_dir_all(&into).with_context(|| format!("could not make {}", into.display()))?;
    for (name, bytes) in &frames {
        std::fs::write(into.join(name), bytes)?;
    }
    let entry = json!({
        "round": round,
        "at": crate::platform::clock::now_ms(),
        "version": design["version"],
        "frames": frames.iter().map(|(name, bytes)| json!({ "name": name, "bytes": bytes.len() })).collect::<Vec<_>>(),
    });
    app.update_meta(sid, |m| {
        let d = m.design.get_or_insert_with(|| json!({ "rounds": [] }));
        if !d["rounds"].is_array() {
            d["rounds"] = json!([]);
        }
        if let Some(list) = d["rounds"].as_array_mut() {
            list.push(entry);
        }
        d["ready"] = json!([]);
    });
    publish_artifact(app, sid);
    Ok(Some(round))
}

fn publish_artifact(app: &Arc<App>, sid: &str) {
    let Some(meta) = app.meta(sid) else { return };
    let d = meta.design.clone().unwrap_or(Value::Null);
    let rounds: Vec<Value> = d["rounds"]
        .as_array()
        .map(|l| {
            l.iter()
                .map(|r| {
                    let frames: Vec<&str> = r["frames"].as_array().map(|f| f.iter().filter_map(|x| x["name"].as_str()).collect()).unwrap_or_default();
                    json!({ "round": r["round"], "at": r["at"], "version": r["version"], "frames": frames })
                })
                .collect()
        })
        .unwrap_or_default();
    let comments =
        crate::artifacts::latest_data(app, sid, "design").and_then(|data| data.get("comments").cloned()).filter(Value::is_array).unwrap_or_else(|| json!([]));
    let summary = rounds.last().map(|r| format!("R{} · {} frames", r["round"], r["frames"].as_array().map_or(0, Vec::len)));
    let artifact = json!({
        "id": "design",
        "kind": "design",
        "title": meta.title,
        "summary": summary,
        "data": { "url": d["url"], "directions": d["directions"], "sizes": d["sizes"], "rounds": rounds, "comments": comments, "picked": d["picked"] },
    });
    if let Err(e) = crate::artifacts::publish(app, sid, artifact) {
        eprintln!("yardd: design artifact for {sid}: {e:#}");
    }
}

fn frame(meta: &Meta, round: u64, name: &str) -> Result<String> {
    if !frame_name_ok(name) {
        bail!("no such frame");
    }
    if round == 0 {
        let path = frames_dir(meta).join(name);
        let ok = std::fs::symlink_metadata(&path).is_ok_and(|m| m.is_file() && m.len() <= MAX_FRAME_BYTES);
        if !ok {
            bail!("no such frame");
        }
        return std::fs::read_to_string(&path).map_err(|_| anyhow::anyhow!("no such frame"));
    }
    let path = rounds_dir(&meta.id).join(format!("r{round}")).join(name);
    std::fs::read_to_string(&path).map_err(|_| anyhow::anyhow!("no such frame"))
}

fn account_name(app: &App, account: &str) -> String {
    if account == crate::shared::account::DEFAULT {
        return "Default".into();
    }
    app.accounts.all().into_iter().find(|a| a.id == account).map(|a| a.name).unwrap_or_else(|| account.to_string())
}

pub fn available(app: &App, account: &str) -> Option<bool> {
    app.claude_models.lock().unwrap()[account]["design"].as_bool()
}

fn repo_key(meta: Option<&Meta>, cwd: &str) -> String {
    meta.and_then(|m| m.repo.clone()).unwrap_or_else(|| cwd.to_string())
}

fn used(app: &App, account: &str) -> Option<f64> {
    let usage = app.usage.lock().unwrap();
    let kept = if account == crate::shared::account::DEFAULT { &usage["claude"] } else { &usage["accounts"][account] };
    let windows = &kept["windows"];
    ["five_hour", "seven_day"].iter().filter_map(|w| windows[*w]["utilization"].as_f64()).reduce(f64::max)
}

fn accounts(app: &Arc<App>, msg: &Value) -> Value {
    let meta = msg["sessionId"].as_str().and_then(|s| app.meta(s));
    let cwd = meta.as_ref().map(|m| m.cwd.clone()).or_else(|| msg["cwd"].as_str().map(str::to_string)).unwrap_or_default();
    let last = remembered(&repo_key(meta.as_ref(), &cwd));
    let rows: Vec<Value> = crate::engines::claude::claude_accounts(&app.accounts)
        .into_iter()
        .map(|account| {
            json!({
                "account": account,
                "name": account_name(app, &account),
                "available": available(app, &account),
                "used": used(app, &account),
            })
        })
        .collect();
    for r in &rows {
        if r["available"].is_null() {
            if let Some(a) = r["account"].as_str() {
                crate::engines::claude::refresh_models_soon(app, a);
            }
        }
    }
    let suggested = suggest(&rows, last.as_deref());
    json!({ "op": "design.accounts", "accounts": rows, "last": last, "suggested": suggested })
}

pub async fn handle(app: &Arc<App>, direct: &mpsc::UnboundedSender<String>, msg: &Value) -> Result<()> {
    let reply = |mut v: Value| {
        v["ref"] = msg["ref"].clone();
        let _ = direct.send(v.to_string());
    };
    match msg["op"].as_str().unwrap_or("") {
        "design.start" => {
            start(app, Some(direct), msg).await?;
        }
        "design.accounts" => reply(accounts(app, msg)),
        "design.decline" => decline(app, msg).await?,
        "design.continue" => continue_on(app, direct, msg).await?,
        "design.pick" => {
            pick(app, msg).await?;
            reply(json!({ "op": "design.picked", "sessionId": msg["sessionId"], "direction": msg["direction"] }));
        }
        "design.frame" => {
            let sid = msg["sessionId"].as_str().context("missing `sessionId`")?;
            let round = msg["round"].as_u64().context("missing `round`")?;
            let name = msg["name"].as_str().context("missing `name`")?;
            let Some(meta) = app.meta(sid).filter(is_design) else { bail!("not a design session") };
            let html = frame(&meta, round, name)?;
            reply(json!({ "op": "design.frame", "sessionId": sid, "round": round, "name": name, "html": html }));
        }
        other => bail!("unknown op {other}"),
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_brief_lists_what_the_parent_asked_for() {
        let msg =
            json!({ "brief": " Redesign billing ", "screens": ["plans", " "], "sizes": ["desktop", "iphone"], "directions": 3, "files": ["web/billing.tsx"] });
        assert_eq!(
            first_message(None, &msg),
            "Redesign billing\n\nScreens: plans\nSizes: desktop, iphone\nDirections: 3, as A, B, C…\nRead first: web/billing.tsx"
        );
        assert_eq!(expected_frames(&msg), Some(6));
        assert_eq!(expected_frames(&json!({ "brief": "x" })), None);
    }

    #[test]
    fn the_suggestion_is_the_repo_choice_then_the_most_left() {
        let rows = vec![
            json!({ "account": "default", "available": true, "used": 0.8 }),
            json!({ "account": "w", "available": true, "used": 0.2 }),
            json!({ "account": "x", "available": false, "used": 0.0 }),
        ];
        assert_eq!(suggest(&rows, None).as_deref(), Some("w"));
        assert_eq!(suggest(&rows, Some("default")).as_deref(), Some("default"));
        assert_eq!(suggest(&rows, Some("x")).as_deref(), Some("w"));
    }
}
