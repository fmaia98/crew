use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};

use anyhow::{Context, Result};
use base64::Engine;
use serde_json::{json, Value};
use tokio::sync::mpsc;

use crate::app::App;
use crate::engines::kept::{Out, Proc};

const SCROLLBACK_BYTES: usize = 256 * 1024;

struct Scroll {
    buf: VecDeque<u8>,
    total: u64,
}

struct Term {
    session_id: String,
    title: String,
    seq: u64,
    exited: bool,
    proc: Proc,
    scroll: Arc<Mutex<Scroll>>,
}

#[derive(Default)]
struct Inner {
    map: HashMap<String, Term>,
    seq: u64,
    titles: HashMap<String, u32>,
}

#[derive(Default)]
pub struct Terms {
    inner: Mutex<Inner>,
}

fn clamp(cols: u16, rows: u16) -> (u16, u16) {
    (cols.clamp(20, 500), rows.clamp(5, 300))
}

fn b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

fn opened(term_id: &str, term: &Term) -> Value {
    let s = term.scroll.lock().unwrap();
    let bytes: Vec<u8> = s.buf.iter().copied().collect();
    json!({
        "op": "term.opened",
        "sessionId": term.session_id,
        "termId": term_id,
        "title": term.title,
        "exited": term.exited,
        "offset": s.total - bytes.len() as u64,
        "data": b64(&bytes),
    })
}

fn list_changed(app: &App, session_id: &str) {
    app.broadcast(json!({ "op": "term.listChanged", "sessionId": session_id }));
}

pub async fn open(app: &Arc<App>, session_id: &str, cols: u16, rows: u16) -> Result<Value> {
    {
        let inner = app.terms.inner.lock().unwrap();
        let first = inner.map.iter().filter(|(_, t)| t.session_id == session_id && !t.exited).min_by_key(|(_, t)| t.seq);
        if let Some((id, term)) = first {
            let (c, r) = clamp(cols, rows);
            term.proc.resize(c, r);
            return Ok(opened(id, term));
        }
    }
    new(app, session_id, cols, rows).await
}

pub async fn new(app: &Arc<App>, session_id: &str, cols: u16, rows: u16) -> Result<Value> {
    let meta = app.meta(session_id).context("no such session")?;
    crate::workspace::infra::git::ensure_folder(&meta.cwd)?;

    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".to_string());
    let mut cmd = tokio::process::Command::new(&shell);
    cmd.arg("-l").current_dir(&meta.cwd).env("TERM", "xterm-256color");
    for (key, _) in std::env::vars() {
        if key == "CLAUDECODE" || key.starts_with("CLAUDE_CODE_") || key.starts_with("CLAUDE_AGENT_SDK") {
            cmd.env_remove(&key);
        }
    }
    let term_id = app.id("t");
    let title = {
        let mut inner = app.terms.inner.lock().unwrap();
        let n = inner.titles.entry(session_id.to_string()).or_insert(0);
        *n += 1;
        n.to_string()
    };
    let mut spec = crate::engines::kept::Spec::from_command(&cmd, json!({ "kind": "term", "sid": session_id, "termId": term_id, "title": title }));
    spec.pty = Some(clamp(cols, rows));
    let (proc, out) = crate::engines::kept::spawn(app, spec).await?;
    let reply = add(app, session_id, &term_id, &title, proc, out, false);
    list_changed(app, session_id);
    Ok(reply)
}

pub fn adopt(app: &Arc<App>, tag: &Value, proc: Proc, out: mpsc::UnboundedReceiver<Out>, exited: bool) {
    let (Some(sid), Some(term_id)) = (tag["sid"].as_str(), tag["termId"].as_str()) else { return };
    let title = tag["title"].as_str().unwrap_or("1").to_string();
    {
        let mut inner = app.terms.inner.lock().unwrap();
        let n = inner.titles.entry(sid.to_string()).or_insert(0);
        *n = (*n).max(title.parse().unwrap_or(0));
    }
    add(app, sid, term_id, &title, proc, out, exited);
}

fn add(app: &Arc<App>, session_id: &str, term_id: &str, title: &str, proc: Proc, mut out: mpsc::UnboundedReceiver<Out>, exited: bool) -> Value {
    let scroll = Arc::new(Mutex::new(Scroll { buf: VecDeque::new(), total: 0 }));
    let reply = {
        let mut inner = app.terms.inner.lock().unwrap();
        inner.seq += 1;
        let term = Term { session_id: session_id.to_string(), title: title.to_string(), seq: inner.seq, exited, proc, scroll: scroll.clone() };
        let reply = opened(term_id, &term);
        inner.map.insert(term_id.to_string(), term);
        reply
    };
    let reader_app = app.clone();
    let reader_id = term_id.to_string();
    tokio::spawn(async move {
        while let Some(o) = out.recv().await {
            let (data, offset) = match o {
                Out::Data(data, offset) => (data, offset),
                Out::Line(..) => continue,
                Out::Exit => break,
            };
            {
                let mut s = scroll.lock().unwrap();
                if s.total == 0 && s.buf.is_empty() {
                    s.total = offset;
                }
                s.buf.extend(&data);
                s.total += data.len() as u64;
                let excess = s.buf.len().saturating_sub(SCROLLBACK_BYTES);
                s.buf.drain(..excess);
            }
            reader_app.broadcast(json!({
                "op": "term.data",
                "termId": reader_id,
                "offset": offset,
                "data": b64(&data),
            }));
        }
        let session = {
            let mut inner = reader_app.terms.inner.lock().unwrap();
            inner.map.get_mut(&reader_id).map(|term| {
                term.exited = true;
                term.session_id.clone()
            })
        };
        reader_app.broadcast(json!({ "op": "term.exit", "termId": reader_id }));
        if let Some(sid) = session {
            list_changed(&reader_app, &sid);
        }
    });
    reply
}

pub fn list(app: &Arc<App>, session_id: &str) -> Value {
    let inner = app.terms.inner.lock().unwrap();
    let mut terms: Vec<(&String, &Term)> = inner.map.iter().filter(|(_, t)| t.session_id == session_id).collect();
    terms.sort_by_key(|(_, t)| t.seq);
    let terms: Vec<Value> = terms.into_iter().map(|(id, t)| json!({ "termId": id, "title": t.title, "exited": t.exited })).collect();
    json!({ "op": "term.list", "sessionId": session_id, "terms": terms })
}

pub fn attach(app: &Arc<App>, term_id: &str, cols: u16, rows: u16) -> Result<Value> {
    let inner = app.terms.inner.lock().unwrap();
    let term = inner.map.get(term_id).context("terminal is closed")?;
    if !term.exited {
        let (c, r) = clamp(cols, rows);
        term.proc.resize(c, r);
    }
    Ok(opened(term_id, term))
}

pub fn input(app: &Arc<App>, term_id: &str, data: &str) -> Result<()> {
    let inner = app.terms.inner.lock().unwrap();
    let term = inner.map.get(term_id).filter(|t| !t.exited).context("terminal is closed")?;
    term.proc.write(data.as_bytes());
    Ok(())
}

pub fn resize(app: &Arc<App>, term_id: &str, cols: u16, rows: u16) -> Result<()> {
    let inner = app.terms.inner.lock().unwrap();
    let term = inner.map.get(term_id).context("terminal is closed")?;
    if !term.exited {
        let (c, r) = clamp(cols, rows);
        term.proc.resize(c, r);
    }
    Ok(())
}

pub fn close(app: &Arc<App>, term_id: &str) -> Result<()> {
    let term = app.terms.inner.lock().unwrap().map.remove(term_id).context("terminal is closed")?;
    let session_id = term.session_id.clone();
    term.proc.forget(app);
    list_changed(app, &session_id);
    Ok(())
}

pub fn shell_pids(app: &Arc<App>) -> Vec<(String, u32)> {
    let inner = app.terms.inner.lock().unwrap();
    inner.map.values().filter(|t| !t.exited && t.proc.pid != 0).map(|t| (t.session_id.clone(), t.proc.pid)).collect()
}

pub fn close_session(app: &Arc<App>, session_id: &str) {
    let gone: Vec<Term> = {
        let mut inner = app.terms.inner.lock().unwrap();
        inner.titles.remove(session_id);
        let ids: Vec<String> = inner.map.iter().filter(|(_, t)| t.session_id == session_id).map(|(id, _)| id.clone()).collect();
        ids.iter().filter_map(|id| inner.map.remove(id)).collect()
    };
    for term in gone {
        term.proc.forget(app);
    }
}
