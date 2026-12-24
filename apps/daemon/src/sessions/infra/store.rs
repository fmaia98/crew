use std::collections::HashMap;
use std::path::Path;
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use anyhow::{Context, Result};
use rusqlite::{params, Connection};
use serde_json::Value;

use crate::sessions::domain::meta::Meta;

pub struct Loaded {
    pub meta: Meta,
    pub engine_ref: Option<String>,
    pub events: Vec<Value>,
}

pub(in crate::sessions) enum Op {
    Meta(Meta),
    EngineRef(String, String),
    Event(String, Value, bool),
    DropTransient(String),
    Delete(String),
    Live(String, Option<Value>),
    LivePrefix(String),
    Begin,
    End(Option<(String, u64)>),
    Flush(mpsc::Sender<()>),
}

pub(in crate::sessions) type Acker = Arc<Mutex<Option<Box<dyn Fn(&str, u64) + Send>>>>;

pub struct Store {
    tx: mpsc::Sender<Op>,
    acker: Acker,
    live: Mutex<Option<HashMap<String, Value>>>,
}

const SCHEMA: &str = "
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        meta TEXT NOT NULL,
        engine_ref TEXT
    );
    CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        event TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS events_session ON events (session_id, id);
    CREATE TABLE IF NOT EXISTS live (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );
";

fn mid_turn(status: &str) -> bool {
    matches!(status, "running" | "needs_approval")
}

pub fn open(dir: &Path) -> Result<(Store, Vec<Loaded>)> {
    std::fs::create_dir_all(dir).with_context(|| format!("could not create {}", dir.display()))?;
    let path = dir.join("yard.db");
    let conn = Connection::open(&path).with_context(|| format!("could not open {}", path.display()))?;
    conn.execute_batch(SCHEMA)?;
    let has_transient = conn.prepare("SELECT 1 FROM pragma_table_info('events') WHERE name = 'transient'")?.exists([])?;
    if !has_transient {
        conn.execute_batch("ALTER TABLE events ADD COLUMN transient INTEGER NOT NULL DEFAULT 0")?;
    }
    let loaded = load(&conn)?;
    let live = load_live(&conn)?;

    let (tx, rx) = mpsc::channel::<Op>();
    let acker: Acker = Arc::default();
    let writer_acker = acker.clone();
    std::thread::Builder::new().name("yard-store".into()).spawn(move || writer(conn, rx, writer_acker))?;
    Ok((Store { tx, acker, live: Mutex::new(Some(live)) }, loaded))
}

fn load(conn: &Connection) -> Result<Vec<Loaded>> {
    let mut sessions = Vec::new();
    let mut stmt = conn.prepare("SELECT meta, engine_ref FROM sessions")?;
    let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?)))?;
    for row in rows {
        let (meta, engine_ref) = row?;
        match serde_json::from_str::<Meta>(&meta) {
            Ok(meta) => sessions.push(Loaded { meta, engine_ref, events: Vec::new() }),
            Err(e) => eprintln!("yardd: skipping an unreadable session row: {e}"),
        }
    }
    let mut stmt = conn.prepare("SELECT event, transient FROM events WHERE session_id = ?1 ORDER BY id")?;
    for s in &mut sessions {
        let keep_deltas = mid_turn(&s.meta.status);
        let rows = stmt.query_map([&s.meta.id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?;
        for row in rows {
            let (event, transient) = row?;
            if transient != 0 && !keep_deltas {
                continue;
            }
            if let Ok(event) = serde_json::from_str(&event) {
                s.events.push(event);
            }
        }
    }
    for s in sessions.iter().filter(|s| !mid_turn(&s.meta.status)) {
        conn.execute("DELETE FROM events WHERE session_id = ?1 AND transient = 1", [&s.meta.id])?;
    }
    Ok(sessions)
}

fn load_live(conn: &Connection) -> Result<HashMap<String, Value>> {
    let mut stmt = conn.prepare("SELECT key, value FROM live")?;
    let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
    let mut live = HashMap::new();
    for row in rows {
        let (key, value) = row?;
        if let Ok(v) = serde_json::from_str(&value) {
            live.insert(key, v);
        }
    }
    Ok(live)
}

fn writer(mut conn: Connection, rx: mpsc::Receiver<Op>, acker: Acker) {
    while let Ok(first) = rx.recv() {
        let mut open = 0i64;
        let count = |op: &Op, open: &mut i64| match op {
            Op::Begin => *open += 1,
            Op::End(_) => *open -= 1,
            _ => {}
        };
        count(&first, &mut open);
        let mut batch = vec![first];
        loop {
            if open <= 0 && batch.len() >= 1000 {
                break;
            }
            match rx.try_recv() {
                Ok(op) => {
                    count(&op, &mut open);
                    batch.push(op);
                }
                Err(_) if open > 0 => match rx.recv_timeout(Duration::from_secs(1)) {
                    Ok(op) => {
                        count(&op, &mut open);
                        batch.push(op);
                    }
                    Err(_) => break,
                },
                Err(_) => break,
            }
        }
        let mut flushed = Vec::new();
        let mut acks = HashMap::new();
        match write(&mut conn, batch, &mut flushed, &mut acks) {
            Ok(()) => {
                if let Some(ack) = acker.lock().unwrap().as_ref() {
                    for (proc, offset) in &acks {
                        ack(proc, *offset);
                    }
                }
            }
            Err(e) => eprintln!("yardd: could not save sessions: {e:#}"),
        }
        for done in flushed {
            let _ = done.send(());
        }
    }
}

fn write(conn: &mut Connection, batch: Vec<Op>, flushed: &mut Vec<mpsc::Sender<()>>, acks: &mut HashMap<String, u64>) -> Result<()> {
    let txn = conn.transaction()?;
    for op in batch {
        match op {
            Op::Meta(meta) => {
                txn.execute(
                    "INSERT INTO sessions (id, meta) VALUES (?1, ?2)
                     ON CONFLICT(id) DO UPDATE SET meta = excluded.meta",
                    params![meta.id, serde_json::to_string(&meta)?],
                )?;
            }
            Op::EngineRef(sid, engine_ref) => {
                txn.execute("UPDATE sessions SET engine_ref = ?2 WHERE id = ?1", params![sid, engine_ref])?;
            }
            Op::Event(sid, event, transient) => {
                txn.execute("INSERT INTO events (session_id, event, transient) VALUES (?1, ?2, ?3)", params![sid, event.to_string(), transient as i64])?;
            }
            Op::DropTransient(sid) => {
                txn.execute("DELETE FROM events WHERE session_id = ?1 AND transient = 1", [&sid])?;
            }
            Op::Delete(sid) => {
                txn.execute("DELETE FROM events WHERE session_id = ?1", [&sid])?;
                txn.execute("DELETE FROM sessions WHERE id = ?1", [&sid])?;
                txn.execute("DELETE FROM live WHERE key >= ?1 AND key < ?2", params![format!("s:{sid}:"), format!("s:{sid};")])?;
            }
            Op::Live(key, Some(value)) => {
                txn.execute(
                    "INSERT INTO live (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    params![key, value.to_string()],
                )?;
            }
            Op::Live(key, None) => {
                txn.execute("DELETE FROM live WHERE key = ?1", [&key])?;
            }
            Op::LivePrefix(prefix) => {
                acks.retain(|proc, _| !format!("p:{proc}:").starts_with(&prefix));
                txn.execute("DELETE FROM live WHERE substr(key, 1, length(?1)) = ?1", [&prefix])?;
            }
            Op::Begin => {}
            Op::End(Some((proc, offset))) => {
                acks.insert(proc, offset);
            }
            Op::End(None) => {}
            Op::Flush(done) => flushed.push(done),
        }
    }
    for (proc, offset) in acks.iter() {
        txn.execute(
            "INSERT INTO live (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![format!("p:{proc}:off"), offset.to_string()],
        )?;
    }
    txn.commit()?;
    Ok(())
}

pub struct LineGuard {
    tx: mpsc::Sender<Op>,
    end: Option<(String, u64)>,
}

impl Drop for LineGuard {
    fn drop(&mut self) {
        let _ = self.tx.send(Op::End(self.end.take()));
    }
}

impl Store {
    pub fn meta(&self, meta: &Meta) {
        let _ = self.tx.send(Op::Meta(meta.clone()));
    }

    pub fn engine_ref(&self, sid: &str, engine_ref: &str) {
        let _ = self.tx.send(Op::EngineRef(sid.to_string(), engine_ref.to_string()));
    }

    pub fn event(&self, sid: &str, event: &Value) {
        let transient = event["type"] == "assistant_delta" || event["type"] == "reasoning_delta";
        let _ = self.tx.send(Op::Event(sid.to_string(), event.clone(), transient));
        if event["type"] == "turn_completed" {
            let _ = self.tx.send(Op::DropTransient(sid.to_string()));
        }
    }

    pub fn delete(&self, sid: &str) {
        let _ = self.tx.send(Op::Delete(sid.to_string()));
    }

    pub fn live(&self, key: &str, value: Option<Value>) {
        let _ = self.tx.send(Op::Live(key.to_string(), value));
    }

    pub fn live_drop_prefix(&self, prefix: &str) {
        let _ = self.tx.send(Op::LivePrefix(prefix.to_string()));
    }

    pub fn take_live(&self) -> HashMap<String, Value> {
        self.live.lock().unwrap().take().unwrap_or_default()
    }

    pub fn line(&self, proc: &str, end: u64) -> LineGuard {
        let _ = self.tx.send(Op::Begin);
        LineGuard { tx: self.tx.clone(), end: Some((proc.to_string(), end)) }
    }

    pub fn set_acker(&self, ack: Box<dyn Fn(&str, u64) + Send>) {
        *self.acker.lock().unwrap() = Some(ack);
    }

    pub fn flush(&self, timeout: Duration) {
        let (done, wait) = mpsc::channel();
        if self.tx.send(Op::Flush(done)).is_ok() {
            let _ = wait.recv_timeout(timeout);
        }
    }
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use serde_json::json;

    use super::*;

    fn meta(id: &str, status: &str) -> Meta {
        serde_json::from_value(json!({
            "id": id, "title": "t", "engine": "codex", "model": "m", "effort": "low", "cwd": "/tmp",
            "status": status, "host": "local", "branch": null, "repo": null, "createdAt": 1, "updatedAt": 1,
        }))
        .unwrap()
    }

    fn dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("yardd-store-{}-{tag}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn deltas_survive_a_restart_mid_turn_and_go_when_the_turn_ends() {
        let d = dir("deltas");
        {
            let (store, _) = open(&d).unwrap();
            store.meta(&meta("s1", "running"));
            store.event("s1", &json!({ "type": "turn_started" }));
            store.event("s1", &json!({ "type": "assistant_delta", "itemId": "m", "text": "Hel" }));
            store.flush(Duration::from_secs(2));
        }
        {
            let (store, loaded) = open(&d).unwrap();
            let types: Vec<&str> = loaded[0].events.iter().map(|e| e["type"].as_str().unwrap()).collect();
            assert_eq!(types, ["turn_started", "assistant_delta"]);
            store.event("s1", &json!({ "type": "assistant_message", "itemId": "m", "text": "Hello" }));
            store.event("s1", &json!({ "type": "turn_completed", "status": "completed" }));
            store.meta(&meta("s1", "idle"));
            store.flush(Duration::from_secs(2));
        }
        let (_, loaded) = open(&d).unwrap();
        let types: Vec<&str> = loaded[0].events.iter().map(|e| e["type"].as_str().unwrap()).collect();
        assert_eq!(types, ["turn_started", "assistant_message", "turn_completed"]);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_line_and_its_offset_are_saved_together_then_acknowledged() {
        let d = dir("line");
        let (store, _) = open(&d).unwrap();
        let acked: Arc<Mutex<Vec<(String, u64)>>> = Arc::default();
        let seen = acked.clone();
        store.set_acker(Box::new(move |p, o| seen.lock().unwrap().push((p.to_string(), o))));
        store.meta(&meta("s1", "running"));
        {
            let _line = store.line("k-1", 42);
            store.event("s1", &json!({ "type": "tool_started", "itemId": "a" }));
            store.live("p:k-1:x", Some(json!(1)));
        }
        store.flush(Duration::from_secs(2));
        assert_eq!(*acked.lock().unwrap(), vec![("k-1".to_string(), 42)]);
        drop(store);
        let (store, loaded) = open(&d).unwrap();
        assert_eq!(loaded[0].events.len(), 1);
        let live = store.take_live();
        assert_eq!(live["p:k-1:off"], json!(42));
        assert_eq!(live["p:k-1:x"], json!(1));
        store.live_drop_prefix("p:k-1:");
        store.flush(Duration::from_secs(2));
        drop(store);
        let (store, _) = open(&d).unwrap();
        assert!(store.take_live().is_empty());
        let _ = std::fs::remove_dir_all(d);
    }
}
