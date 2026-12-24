use std::collections::VecDeque;
use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::sync::Mutex;
use std::time::Duration;

use anyhow::{Context, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use tokio::sync::mpsc;

use crate::platform::clock::now_ms;
use crate::slack::domain::inbox::{attachment_line, attachments, face_url, mentions, public_files, stored_file, Progress, Publisher};

const HISTORY_DAYS: u64 = 60;

pub const PAGE: usize = 50;

const READ_CHECK_MOST: usize = 20;

const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS slack_conversations (
        team TEXT NOT NULL,
        id TEXT NOT NULL,
        kind TEXT NOT NULL,
        name TEXT NOT NULL DEFAULT '',
        peer TEXT NOT NULL DEFAULT '',
        last_ts TEXT NOT NULL DEFAULT '',
        last_read TEXT NOT NULL DEFAULT '',
        synced INTEGER NOT NULL DEFAULT 0,
        complete INTEGER NOT NULL DEFAULT 0,
        imported INTEGER NOT NULL DEFAULT 0,
        favorite INTEGER NOT NULL DEFAULT 0,
        opened INTEGER NOT NULL DEFAULT 0,
        filed INTEGER NOT NULL DEFAULT 1,
        PRIMARY KEY (team, id)
    );
    CREATE TABLE IF NOT EXISTS slack_messages (
        team TEXT NOT NULL,
        channel TEXT NOT NULL,
        ts TEXT NOT NULL,
        thread_ts TEXT NOT NULL DEFAULT '',
        user TEXT NOT NULL DEFAULT '',
        username TEXT NOT NULL DEFAULT '',
        text TEXT NOT NULL DEFAULT '',
        subtype TEXT NOT NULL DEFAULT '',
        edited INTEGER NOT NULL DEFAULT 0,
        deleted INTEGER NOT NULL DEFAULT 0,
        reply_count INTEGER NOT NULL DEFAULT 0,
        reactions TEXT NOT NULL DEFAULT '[]',
        files TEXT NOT NULL DEFAULT '[]',
        icon TEXT NOT NULL DEFAULT '',
        attachments TEXT NOT NULL DEFAULT '[]',
        PRIMARY KEY (team, channel, ts)
    );
    CREATE INDEX IF NOT EXISTS slack_messages_thread ON slack_messages (team, channel, thread_ts, ts);
    CREATE TABLE IF NOT EXISTS slack_users (
        team TEXT NOT NULL,
        id TEXT NOT NULL,
        name TEXT NOT NULL,
        image TEXT,
        bot INTEGER NOT NULL DEFAULT 0,
        gone INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (team, id)
    );
";

pub struct Inbox {
    db: Mutex<Option<Connection>>,
    pub(in crate::slack) syncing: AtomicBool,
    pub(in crate::slack) due: AtomicBool,
    pub(in crate::slack) changed: Mutex<Option<mpsc::UnboundedSender<()>>>,
    pub(in crate::slack) progress: Mutex<Progress>,
    pub(in crate::slack) publishers: Mutex<VecDeque<Publisher>>,
}

impl Inbox {
    pub fn open(dir: &Path) -> Inbox {
        let db = (|| -> Result<Connection> {
            std::fs::create_dir_all(dir)?;
            let conn = Connection::open(dir.join("yard.db"))?;
            conn.busy_timeout(Duration::from_secs(5))?;
            conn.execute_batch("PRAGMA journal_mode = WAL;")?;
            conn.execute_batch(SCHEMA)?;
            conn.execute_batch("CREATE TABLE IF NOT EXISTS slack_known_channels (team TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY (team, id));")?;
            let _ = conn.execute_batch("ALTER TABLE slack_conversations ADD COLUMN imported INTEGER NOT NULL DEFAULT 0;");
            for sql in [
                "ALTER TABLE slack_conversations ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0;",
                "ALTER TABLE slack_conversations ADD COLUMN opened INTEGER NOT NULL DEFAULT 0;",
                "ALTER TABLE slack_users ADD COLUMN image TEXT;",
                "ALTER TABLE slack_users ADD COLUMN bot INTEGER NOT NULL DEFAULT 0;",
                "ALTER TABLE slack_users ADD COLUMN gone INTEGER NOT NULL DEFAULT 0;",
                "ALTER TABLE slack_messages ADD COLUMN icon TEXT NOT NULL DEFAULT '';",
            ] {
                let _ = conn.execute_batch(sql);
            }
            if conn.execute_batch("ALTER TABLE slack_messages ADD COLUMN attachments TEXT NOT NULL DEFAULT '[]';").is_ok() {
                let _ = conn.execute_batch("UPDATE slack_conversations SET synced = 0;");
            }
            if conn.execute_batch("ALTER TABLE slack_conversations ADD COLUMN filed INTEGER NOT NULL DEFAULT 1;").is_ok() {
                let _ = conn.execute_batch("UPDATE slack_conversations SET synced = 0;");
            }
            Ok(conn)
        })();
        let db = match db {
            Ok(c) => Some(c),
            Err(e) => {
                eprintln!("yardd: the Slack inbox cannot use yard.db: {e:#}");
                None
            }
        };
        Inbox {
            db: Mutex::new(db),
            syncing: AtomicBool::new(false),
            due: AtomicBool::new(true),
            changed: Mutex::new(None),
            progress: Mutex::new(Progress::default()),
            publishers: Mutex::default(),
        }
    }

    pub(in crate::slack) fn with<T>(&self, f: impl FnOnce(&Connection) -> rusqlite::Result<T>) -> Option<T> {
        let db = self.db.lock().unwrap();
        let conn = db.as_ref()?;
        match f(conn) {
            Ok(v) => Some(v),
            Err(e) => {
                eprintln!("yardd: slack inbox: {e}");
                None
            }
        }
    }

    pub(in crate::slack) fn touched(&self) {
        if let Some(tx) = self.changed.lock().unwrap().as_ref() {
            let _ = tx.send(());
        }
    }

    pub fn list(&self, me: &str) -> Value {
        let rows = self.with(|c| {
            let mut stmt = c.prepare(
                "SELECT team, id, kind, name, peer, last_ts, last_read,
                   (SELECT COUNT(*) FROM slack_messages m WHERE m.team = v.team AND m.channel = v.id AND m.ts > v.last_read
                      AND m.user != ?1 AND m.deleted = 0 AND (m.thread_ts = '' OR m.thread_ts = m.ts OR m.subtype = 'thread_broadcast')),
                   favorite, imported, opened, COALESCE((SELECT image FROM slack_users u WHERE u.team = v.team AND u.id = v.peer), ''),
                   (SELECT COUNT(*) FROM slack_messages m WHERE m.team = v.team AND m.channel = v.id AND m.ts > v.last_read
                      AND m.user != ?1 AND m.deleted = 0 AND (m.thread_ts = '' OR m.thread_ts = m.ts OR m.subtype = 'thread_broadcast')
                      AND (instr(m.text, '<@' || ?1 || '>') > 0 OR instr(m.text, '<@' || ?1 || '|') > 0 OR instr(m.text, '<!channel') > 0 OR instr(m.text, '<!here') > 0 OR instr(m.text, '<!everyone') > 0))
                 FROM slack_conversations v
                 WHERE (last_ts != '' OR opened = 1)
                   AND (v.kind IN ('im', 'mpim') OR v.imported = 1 OR v.opened = 1 OR v.favorite = 1)
                 ORDER BY last_ts DESC",
            )?;
            let rows = stmt.query_map([me], |r| {
                Ok(json!({
                    "team": r.get::<_, String>(0)?,
                    "id": r.get::<_, String>(1)?,
                    "kind": r.get::<_, String>(2)?,
                    "name": r.get::<_, String>(3)?,
                    "peer": r.get::<_, String>(4)?,
                    "lastTs": r.get::<_, String>(5)?,
                    "lastRead": r.get::<_, String>(6)?,
                    "unread": r.get::<_, i64>(7)?,
                    "favorite": r.get::<_, i64>(8)? != 0,
                    "imported": r.get::<_, i64>(9)? != 0,
                    "opened": r.get::<_, i64>(10)? != 0,
                    "face": r.get::<_, String>(11)?,
                    "mentions": r.get::<_, i64>(12)?,
                }))
            })?;
            rows.collect::<rusqlite::Result<Vec<_>>>()
        });
        let mut list = rows.unwrap_or_default();
        for v in &mut list {
            let (team, id) = (v["team"].as_str().unwrap_or("").to_string(), v["id"].as_str().unwrap_or("").to_string());
            if let Some((user, text, deleted, username, attachments)) = self.with(|c| {
                c.query_row(
                    "SELECT user, text, deleted, username, attachments FROM slack_messages WHERE team = ?1 AND channel = ?2 AND (thread_ts = '' OR thread_ts = ts OR subtype = 'thread_broadcast') ORDER BY ts DESC LIMIT 1",
                    params![team, id],
                    |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)? != 0, r.get::<_, String>(3)?, r.get::<_, String>(4)?)),
                )
                .optional()
            })
            .flatten()
            {
                let text = if text.is_empty() { attachment_line(&attachments) } else { text };
                v["preview"] = json!(if deleted { String::new() } else { preview(&text) });
                v["previewFrom"] = json!(self.name_of(&team, &user).unwrap_or(if username.is_empty() { user } else { username }));
            }
        }
        Value::Array(list)
    }

    pub(in crate::slack) fn name_of(&self, team: &str, user: &str) -> Option<String> {
        self.with(|c| c.query_row("SELECT name FROM slack_users WHERE team = ?1 AND id = ?2", params![team, user], |r| r.get::<_, String>(0)).optional())
            .flatten()
    }

    fn face_of(&self, team: &str, user: &str) -> Option<String> {
        self.with(|c| c.query_row("SELECT image FROM slack_users WHERE team = ?1 AND id = ?2", params![team, user], |r| r.get::<_, String>(0)).optional())
            .flatten()
            .filter(|s| !s.is_empty())
    }

    pub(in crate::slack) fn search(&self, team: &str, query: &str) -> Result<Vec<Value>> {
        let words: Vec<_> = query.split_whitespace().take(12).collect();
        if words.is_empty() {
            return Ok(Vec::new());
        }
        let words = json!(words).to_string();
        self.with(|c| {
            let mut stmt = c.prepare(
                "SELECT m.channel, v.name, COALESCE(NULLIF(m.thread_ts, ''), m.ts), m.ts,
                        m.text, m.attachments, COALESCE(NULLIF(m.username, ''), u.name, '')
                 FROM slack_messages m
                 JOIN slack_conversations v ON v.team = m.team AND v.id = m.channel
                 LEFT JOIN slack_users u ON u.team = m.team AND u.id = m.user
                 WHERE m.team = ?1 AND m.deleted = 0 AND NOT EXISTS (
                    SELECT 1 FROM json_each(?2) word
                    WHERE instr(lower(m.text || ' ' || m.attachments || ' ' || v.name || ' ' ||
                                      COALESCE(u.name, '') || ' ' || m.username), lower(word.value)) = 0
                 )
                 ORDER BY m.ts DESC, m.channel LIMIT 20",
            )?;
            let rows = stmt.query_map(params![team, words], |r| {
                let text: String = r.get(4)?;
                let text = if text.is_empty() { attachment_line(&r.get::<_, String>(5)?) } else { text };
                Ok(json!({
                    "team": team,
                    "channel": r.get::<_, String>(0)?,
                    "conversation": r.get::<_, String>(1)?,
                    "thread": r.get::<_, String>(2)?,
                    "latest": r.get::<_, String>(3)?,
                    "preview": if text.is_empty() { "Slack message".into() } else { preview(&text) },
                    "author": r.get::<_, String>(6)?,
                }))
            })?;
            rows.collect::<rusqlite::Result<Vec<_>>>()
        })
        .context("Could not search Slack messages.")
    }

    pub(in crate::slack) fn threads(&self, team: &str, me: &str, offset: u64) -> Result<Vec<Value>> {
        let mut rows = self
            .with(|c| {
                let mut stmt = c.prepare(
                    "WITH activity AS (
                    SELECT channel, CASE WHEN thread_ts = '' THEN ts ELSE thread_ts END AS root,
                           ts, reply_count, thread_ts,
                           CASE WHEN user != ?2 AND (instr(text, '<@' || ?2 || '>') > 0
                               OR instr(text, '<@' || ?2 || '|') > 0
                               OR instr(attachments, '<@' || ?2 || '>') > 0
                               OR instr(attachments, '<@' || ?2 || '|') > 0
                               OR instr(text, '<!channel') > 0 OR instr(text, '<!here') > 0
                               OR instr(text, '<!everyone') > 0) THEN ts END AS mention
                    FROM slack_messages WHERE team = ?1 AND deleted = 0
                ), threads AS (
                    SELECT channel, root, MAX(ts) AS latest, MAX(mention) AS mention
                    FROM activity
                    WHERE reply_count > 0 OR (thread_ts != '' AND thread_ts != ts) OR mention IS NOT NULL
                    GROUP BY channel, root
                )
                SELECT t.channel, v.name, t.root, t.latest, t.mention, m.text, m.attachments, m.reply_count, m.user, m.username, m.icon
                FROM threads t JOIN slack_conversations v ON v.team = ?1 AND v.id = t.channel
                JOIN slack_messages m ON m.team = ?1 AND m.channel = t.channel AND m.ts = COALESCE(
                    (SELECT p.ts FROM slack_messages p WHERE p.team = ?1 AND p.channel = t.channel
                        AND p.ts = t.root AND p.deleted = 0), t.latest)
                ORDER BY t.latest DESC, t.channel DESC, t.root DESC LIMIT ?3 OFFSET ?4",
                )?;
                let rows = stmt.query_map(params![team, me, PAGE as i64 + 1, offset], |r| {
                    let text: String = r.get(5)?;
                    let text = if text.is_empty() { attachment_line(&r.get::<_, String>(6)?) } else { text };
                    Ok(json!({
                        "team": team,
                        "channel": r.get::<_, String>(0)?,
                        "conversation": r.get::<_, String>(1)?,
                        "thread": r.get::<_, String>(2)?,
                        "latest": r.get::<_, String>(3)?,
                        "mention": r.get::<_, Option<String>>(4)?,
                        "preview": preview(&text),
                        "previewRaw": crate::slack::domain::slack::clip_line(&text, 300),
                        "replies": r.get::<_, i64>(7)?,
                        "authorId": r.get::<_, String>(8)?,
                        "author": r.get::<_, String>(9)?,
                        "face": r.get::<_, String>(10)?,
                    }))
                })?;
                rows.collect::<rusqlite::Result<Vec<_>>>()
            })
            .context("Could not read Slack threads.")?;
        for entry in &mut rows {
            let id = entry["authorId"].as_str().unwrap_or("").to_string();
            let name = self.name_of(team, &id);
            if entry["author"].as_str().unwrap_or("").is_empty() {
                entry["author"] = json!(name.clone().unwrap_or_else(|| if id.is_empty() { "Someone".into() } else { id.clone() }));
            }
            if entry["face"].as_str().unwrap_or("").is_empty() {
                entry["face"] = json!(self.face_of(team, &id).unwrap_or_default());
            }
            let mut users = serde_json::Map::new();
            for user in mentions(entry["previewRaw"].as_str().unwrap_or("")) {
                if let Some(name) = self.name_of(team, &user) {
                    users.insert(user, json!(name));
                }
            }
            if let (false, Some(name)) = (id.is_empty(), name) {
                users.insert(id, json!(name));
            }
            entry["users"] = Value::Object(users);
        }
        Ok(rows)
    }

    pub(in crate::slack) fn conversation(&self, team: &str, id: &str) -> Option<(String, String, bool, bool)> {
        self.with(|c| {
            c.query_row("SELECT kind, last_ts, synced, complete FROM slack_conversations WHERE team = ?1 AND id = ?2", params![team, id], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)? != 0, r.get::<_, i64>(3)? != 0))
            })
            .optional()
        })
        .flatten()
    }

    pub(in crate::slack) fn put_conversation(&self, team: &str, id: &str, kind: &str, name: &str, peer: &str) {
        self.with(|c| {
            c.execute(
                "INSERT INTO slack_conversations (team, id, kind, name, peer) VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT (team, id) DO UPDATE SET kind = excluded.kind,
                   name = CASE WHEN excluded.name != '' THEN excluded.name ELSE name END,
                   peer = CASE WHEN excluded.peer != '' THEN excluded.peer ELSE peer END",
                params![team, id, kind, name, peer],
            )
        });
    }

    pub(in crate::slack) fn imported(&self, team: &str, id: &str) -> bool {
        self.with(|c| c.query_row("SELECT imported FROM slack_conversations WHERE team = ?1 AND id = ?2", params![team, id], |r| r.get::<_, i64>(0)).optional())
            .flatten()
            .is_some_and(|v| v != 0)
    }

    pub(in crate::slack) fn know_channel(&self, team: &str, id: &str) {
        self.with(|c| c.execute("INSERT OR IGNORE INTO slack_known_channels (team, id) VALUES (?1, ?2)", params![team, id]));
    }

    pub(in crate::slack) fn known_channel(&self, team: &str, id: &str) -> bool {
        self.with(|c| c.query_row("SELECT 1 FROM slack_known_channels WHERE team = ?1 AND id = ?2", params![team, id], |_| Ok(())).optional())
            .flatten()
            .is_some()
    }

    pub(in crate::slack) fn opened(&self, team: &str, id: &str) -> bool {
        self.with(|c| c.query_row("SELECT opened FROM slack_conversations WHERE team = ?1 AND id = ?2", params![team, id], |r| r.get::<_, i64>(0)).optional())
            .flatten()
            .is_some_and(|v| v != 0)
    }

    pub(in crate::slack) fn face_known(&self, team: &str, user: &str) -> bool {
        self.with(|c| {
            c.query_row("SELECT image IS NOT NULL FROM slack_users WHERE team = ?1 AND id = ?2", params![team, user], |r| r.get::<_, bool>(0)).optional()
        })
        .flatten()
        .unwrap_or(false)
    }

    pub(in crate::slack) fn put_user(&self, team: &str, id: &str, name: &str, image: &str, bot: bool, gone: bool) {
        self.with(|c| {
            c.execute(
                "INSERT INTO slack_users (team, id, name, image, bot, gone) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT (team, id) DO UPDATE SET name = excluded.name, image = excluded.image, bot = excluded.bot, gone = excluded.gone",
                params![team, id, name, image, bot as i64, gone as i64],
            )
        });
    }

    pub(in crate::slack) fn put_member(&self, team: &str, u: &Value) {
        let Some(id) = u["id"].as_str() else { return };
        let name = [&u["profile"]["display_name"], &u["real_name"], &u["profile"]["real_name"], &u["name"]]
            .iter()
            .find_map(|n| n.as_str().map(str::trim).filter(|n| !n.is_empty()))
            .unwrap_or(id);
        let image = face_url(u["profile"]["image_72"].as_str().or(u["profile"]["image_48"].as_str()).unwrap_or(""));
        self.put_user(team, id, name, &image, u["is_bot"] == true || u["is_app_user"] == true || id == "USLACKBOT", u["deleted"] == true);
    }

    pub(in crate::slack) fn people(&self, team: &str, me: &str) -> Vec<Value> {
        self.with(|c| {
            let mut stmt = c.prepare("SELECT id, name, COALESCE(image, '') FROM slack_users WHERE team = ?1 AND bot = 0 AND gone = 0 AND id != ?2 ORDER BY name COLLATE NOCASE LIMIT 5000")?;
            let rows = stmt.query_map(params![team, me], |r| Ok(json!({ "id": r.get::<_, String>(0)?, "name": r.get::<_, String>(1)?, "face": r.get::<_, String>(2)? })))?.collect::<rusqlite::Result<Vec<_>>>();
            rows
        })
        .unwrap_or_default()
    }

    pub(in crate::slack) fn unread(&self, team: &str, me: &str) -> Vec<(String, String)> {
        self.with(|c| {
            let mut stmt = c.prepare(
                "SELECT id, last_read FROM slack_conversations v WHERE team = ?1
                   AND (v.kind IN ('im', 'mpim') OR v.imported = 1 OR v.favorite = 1)
                   AND EXISTS (
                   SELECT 1 FROM slack_messages m WHERE m.team = v.team AND m.channel = v.id AND m.ts > v.last_read
                     AND m.user != ?2 AND m.deleted = 0 AND (m.thread_ts = '' OR m.thread_ts = m.ts OR m.subtype = 'thread_broadcast'))
                 ORDER BY last_ts DESC LIMIT ?3",
            )?;
            let rows = stmt
                .query_map(params![team, me, READ_CHECK_MOST as i64], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
                .collect::<rusqlite::Result<Vec<_>>>();
            rows
        })
        .unwrap_or_default()
    }

    pub(in crate::slack) fn conversation_name(&self, team: &str, id: &str) -> String {
        self.with(|c| c.query_row("SELECT name FROM slack_conversations WHERE team = ?1 AND id = ?2", params![team, id], |r| r.get::<_, String>(0)).optional())
            .flatten()
            .unwrap_or_default()
    }

    pub(in crate::slack) fn put_message(&self, team: &str, channel: &str, m: &Value, live: bool) {
        let Some(ts) = m["ts"].as_str() else { return };
        let thread = m["thread_ts"].as_str().unwrap_or("");
        let attached = attachments(m);
        let text = match m["text"].as_str().unwrap_or("") {
            "" if attached.is_empty() => crate::slack::domain::slack::message_text(m),
            t => t.to_string(),
        };
        let icon = face_url(
            [
                &m["bot_profile"]["icons"]["image_72"],
                &m["bot_profile"]["icons"]["image_48"],
                &m["icons"]["image_72"],
                &m["icons"]["image_64"],
                &m["icons"]["image_48"],
            ]
            .iter()
            .find_map(|v| v.as_str())
            .unwrap_or(""),
        );
        let files: Vec<Value> = m["files"].as_array().into_iter().flatten().map(stored_file).collect();
        let reactions: Vec<Value> =
            m["reactions"].as_array().map(|r| r.iter().map(|r| json!({ "name": r["name"], "users": r["users"] })).collect()).unwrap_or_default();
        let username =
            m["user_profile"]["display_name"].as_str().filter(|s| !s.is_empty()).or(m["username"].as_str()).or(m["bot_profile"]["name"].as_str()).unwrap_or("");
        self.with(|c| {
            let new = c.query_row("SELECT 1 FROM slack_messages WHERE team = ?1 AND channel = ?2 AND ts = ?3", params![team, channel, ts], |_| Ok(())).optional()?.is_none();
            c.execute(
                "INSERT INTO slack_messages (team, channel, ts, thread_ts, user, username, text, subtype, edited, reply_count, reactions, files, icon, attachments)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
                 ON CONFLICT (team, channel, ts) DO UPDATE SET thread_ts = excluded.thread_ts, user = excluded.user, username = excluded.username,
                   text = excluded.text, subtype = excluded.subtype, edited = excluded.edited,
                   reply_count = MAX(reply_count, excluded.reply_count), reactions = excluded.reactions, files = excluded.files,
                   icon = excluded.icon, attachments = excluded.attachments",
                params![
                    team,
                    channel,
                    ts,
                    thread,
                    m["user"].as_str().or(m["bot_id"].as_str()).unwrap_or(""),
                    username,
                    text,
                    m["subtype"].as_str().unwrap_or(""),
                    m["edited"].is_object() as i64,
                    m["reply_count"].as_i64().unwrap_or(0),
                    Value::Array(reactions).to_string(),
                    Value::Array(files).to_string(),
                    icon,
                    Value::Array(attached).to_string(),
                ],
            )?;
            if !thread.is_empty() && thread != ts {
                c.execute(
                    "UPDATE slack_messages SET reply_count = MAX(reply_count + ?4, (SELECT COUNT(*) FROM slack_messages WHERE team = ?1 AND channel = ?2 AND thread_ts = ?3 AND ts != ?3))
                     WHERE team = ?1 AND channel = ?2 AND ts = ?3",
                    params![team, channel, thread, (new && live) as i64],
                )?;
            }
            let top = thread.is_empty() || thread == ts || m["subtype"] == "thread_broadcast";
            if top {
                c.execute("UPDATE slack_conversations SET last_ts = ?3 WHERE team = ?1 AND id = ?2 AND last_ts < ?3", params![team, channel, ts])?;
            }
            Ok(())
        });
    }

    pub(in crate::slack) fn message(&self, team: &str, channel: &str, ts: &str) -> Option<Value> {
        self.with(|c| c.query_row(&format!("{SELECT} WHERE team = ?1 AND channel = ?2 AND ts = ?3"), params![team, channel, ts], row).optional()).flatten()
    }

    pub(in crate::slack) fn users_for(&self, team: &str, messages: &[Value]) -> (Value, Value) {
        let mut ids: Vec<String> = Vec::new();
        for m in messages {
            if let Some(u) = m["user"].as_str() {
                ids.push(u.to_string());
            }
            ids.extend(mentions(m["text"].as_str().unwrap_or("")));
            for a in m["attachments"].as_array().into_iter().flatten() {
                for k in ["pretext", "text"] {
                    ids.extend(mentions(a[k].as_str().unwrap_or("")));
                }
            }
            for r in m["reactions"].as_array().into_iter().flatten() {
                ids.extend(r["users"].as_array().into_iter().flatten().filter_map(|u| u.as_str().map(str::to_string)));
            }
        }
        ids.sort();
        ids.dedup();
        let (mut names, mut faces) = (serde_json::Map::new(), serde_json::Map::new());
        for id in ids {
            let Some((name, image)) = self
                .with(|c| {
                    c.query_row("SELECT name, COALESCE(image, '') FROM slack_users WHERE team = ?1 AND id = ?2", params![team, id], |r| {
                        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
                    })
                    .optional()
                })
                .flatten()
            else {
                continue;
            };
            if !image.is_empty() {
                faces.insert(id.clone(), json!(image));
            }
            names.insert(id, json!(name));
        }
        (Value::Object(names), Value::Object(faces))
    }
}

pub const SELECT: &str =
    "SELECT ts, thread_ts, user, username, text, subtype, edited, deleted, reply_count, reactions, files, icon, attachments, team, channel FROM slack_messages";

pub fn row(r: &rusqlite::Row) -> rusqlite::Result<Value> {
    let ts: String = r.get(0)?;
    let thread: String = r.get(1)?;
    let deleted = r.get::<_, i64>(7)? != 0;
    let files = if deleted { json!([]) } else { public_files(&r.get::<_, String>(10)?, &r.get::<_, String>(13)?, &r.get::<_, String>(14)?) };
    let mut v = json!({
        "ts": ts,
        "user": r.get::<_, String>(2)?,
        "text": if deleted { String::new() } else { r.get::<_, String>(4)? },
        "edited": r.get::<_, i64>(6)? != 0,
        "deleted": deleted,
        "replyCount": r.get::<_, i64>(8)?,
        "reactions": serde_json::from_str::<Value>(&r.get::<_, String>(9)?).unwrap_or(json!([])),
        "files": files,
    });
    if !thread.is_empty() && thread != ts {
        v["threadTs"] = json!(thread);
    }
    let username: String = r.get(3)?;
    if !username.is_empty() {
        v["username"] = json!(username);
    }
    let subtype: String = r.get(5)?;
    if !subtype.is_empty() {
        v["subtype"] = json!(subtype);
    }
    let icon: String = r.get(11)?;
    if !icon.is_empty() {
        v["icon"] = json!(icon);
    }
    let attached = serde_json::from_str::<Value>(&r.get::<_, String>(12)?).unwrap_or(json!([]));
    if !deleted && attached.as_array().is_some_and(|a| !a.is_empty()) {
        v["attachments"] = attached;
    }
    Ok(v)
}

fn preview(text: &str) -> String {
    crate::slack::domain::slack::clip_line(&crate::slack::domain::slack::from_slack(text), 120)
}

pub fn window_start() -> String {
    let now = now_ms() / 1000;
    format!("{}.000000", now.saturating_sub(HISTORY_DAYS * 86_400))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn messages_are_kept_edited_deleted_and_counted_in_threads() {
        let dir = std::env::temp_dir().join(format!("yard-inbox-test-{}", std::process::id()));
        let inbox = Inbox::open(&dir);
        inbox.put_conversation("T", "D1", "im", "Ana", "U2");
        inbox.put_message("T", "D1", &json!({ "ts": "1.000100", "user": "U2", "text": "hi" }), true);
        inbox.put_message("T", "D1", &json!({ "ts": "2.000100", "user": "U2", "text": "a thread", "reply_count": 0 }), true);
        inbox.put_message("T", "D1", &json!({ "ts": "3.000100", "user": "U1", "text": "reply", "thread_ts": "2.000100" }), true);
        inbox.put_message("T", "D1", &json!({ "ts": "1.000100", "user": "U2", "text": "hi!", "edited": { "ts": "4.0" } }), true);
        let parent = inbox.message("T", "D1", "2.000100").unwrap();
        assert_eq!(parent["replyCount"], 1);
        inbox.put_message("T", "D1", &json!({ "ts": "2.000100", "user": "U2", "text": "a thread", "reply_count": 2 }), false);
        inbox.put_message("T", "D1", &json!({ "ts": "3.500100", "user": "U2", "text": "older reply", "thread_ts": "2.000100" }), false);
        inbox.put_message("T", "D1", &json!({ "ts": "3.000100", "user": "U1", "text": "reply", "thread_ts": "2.000100" }), true);
        assert_eq!(inbox.message("T", "D1", "2.000100").unwrap()["replyCount"], 2);
        let edited = inbox.message("T", "D1", "1.000100").unwrap();
        assert_eq!((edited["text"].as_str(), edited["edited"].as_bool()), (Some("hi!"), Some(true)));
        inbox.put_member("T", &json!({ "id": "U2", "profile": { "display_name": "Ana", "image_72": "https://example.com/ana.png" } }));
        inbox.put_member("T", &json!({ "id": "U9", "real_name": "Old Bot", "is_bot": true }));
        assert_eq!(inbox.people("T", "U1"), [json!({ "id": "U2", "name": "Ana", "face": "https://example.com/ana.png" })]);
        inbox.with(|c| c.execute("UPDATE slack_conversations SET favorite = 1 WHERE id = 'D1'", []));
        let list = inbox.list("U1");
        assert_eq!((list[0]["favorite"].as_bool(), list[0]["face"].as_str()), (Some(true), Some("https://example.com/ana.png")));
        assert_eq!(list[0]["lastTs"], "2.000100");
        assert_eq!(list[0]["unread"], 2);
        assert_eq!(list[0]["preview"], "a thread");
        assert_eq!(list[0]["mentions"], 0);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_channel_counts_the_unread_messages_that_mention_him() {
        let dir = std::env::temp_dir().join(format!("yard-inbox-mentions-{}", std::process::id()));
        let inbox = Inbox::open(&dir);
        inbox.put_conversation("T", "C1", "channel", "#eng", "");
        inbox.with(|c| c.execute("UPDATE slack_conversations SET imported = 1 WHERE id = 'C1'", []));
        for (ts, user, text) in [
            ("1.000100", "U2", "plain news"),
            ("2.000100", "U2", "<@U1> can you look?"),
            ("3.000100", "U2", "<@U1|gio> again"),
            ("4.000100", "U2", "<!here> standup"),
            ("5.000100", "U2", "<@U12> not him"),
            ("6.000100", "U1", "<@U1> his own"),
        ] {
            inbox.put_message("T", "C1", &json!({ "ts": ts, "user": user, "text": text }), true);
        }
        inbox.put_message("T", "C1", &json!({ "ts": "7.000100", "user": "U2", "text": "<@U1> in a thread", "thread_ts": "1.000100" }), true);
        let list = inbox.list("U1");
        assert_eq!((list[0]["unread"].as_i64(), list[0]["mentions"].as_i64()), (Some(5), Some(3)), "{list:?}");
        inbox.with(|c| c.execute("UPDATE slack_conversations SET last_read = '2.000100' WHERE id = 'C1'", []));
        let list = inbox.list("U1");
        assert_eq!((list[0]["unread"].as_i64(), list[0]["mentions"].as_i64()), (Some(3), Some(2)), "{list:?}");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn threads_include_live_channels_and_attachment_mentions() {
        let dir = std::env::temp_dir().join(format!("yard-inbox-threads-{}", std::process::id()));
        let inbox = Inbox::open(&dir);
        inbox.put_conversation("T", "C1", "channel", "#eng", "");
        inbox.put_member("T", &json!({ "id": "U2", "profile": { "display_name": "Ana", "image_72": "https://example.com/ana.png" } }));
        inbox.put_member("T", &json!({ "id": "U1ABC", "real_name": "Gio" }));
        inbox.put_message("T", "C1", &json!({ "ts": "1.000100", "user": "U2", "text": "*hello* root", "reply_count": 1 }), true);
        inbox.put_message("T", "C1", &json!({ "ts": "2.000100", "user": "U2", "text": "<@U1ABC> reply", "thread_ts": "1.000100" }), true);
        inbox.put_message("T", "C1", &json!({ "ts": "3.000100", "user": "U2", "text": "", "attachments": [{ "text": "<@U1ABC> alert" }] }), true);
        let threads = inbox.threads("T", "U1ABC", 0).unwrap();
        assert_eq!(threads.len(), 2, "{threads:?}");
        let root = threads.iter().find(|t| t["thread"] == "1.000100").unwrap();
        assert_eq!(
            (root["preview"].as_str(), root["previewRaw"].as_str(), root["mention"].as_str()),
            (Some("*hello* root"), Some("*hello* root"), Some("2.000100"))
        );
        assert_eq!((root["author"].as_str(), root["face"].as_str()), (Some("Ana"), Some("https://example.com/ana.png")));
        assert_eq!(threads[0]["mention"], "3.000100", "an attachment mention is a thread entry too: {threads:?}");
        assert_eq!(threads[0]["previewRaw"], "<@U1ABC> alert");
        assert_eq!(threads[0]["users"]["U1ABC"], "Gio", "{threads:?}");
        assert!(inbox.list("U1ABC").as_array().unwrap().is_empty(), "an unimported channel is not listed before it is opened");
        inbox.with(|c| c.execute("UPDATE slack_conversations SET opened = 1 WHERE id = 'C1'", []));
        let list = inbox.list("U1");
        assert_eq!((list[0]["imported"].as_bool(), list[0]["opened"].as_bool()), (Some(false), Some(true)), "its page is reachable without importing it");
        let _ = std::fs::remove_dir_all(dir);
    }
}
