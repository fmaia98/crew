use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

use anyhow::{Context, Result};
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use tokio::sync::mpsc;

use crate::app::App;
use crate::slack::domain::inbox::{link_markup, mention_handle, mention_name, mentions, partial_file, stored_file, toggle, Progress, Publisher};
use crate::slack::domain::slack::{Me, MyApp};
use crate::slack::infra::inbox::{row, window_start, Inbox, PAGE, SELECT};

const READ_CHECK_MS: u64 = 30_000;

async fn file_info(app: &App, token: &str, id: &str) -> Result<Value> {
    let response = app.slack.api(token, "files.info", &[("file", id)]).await?;
    anyhow::ensure!(response["file"]["id"] == id, "Slack returned no file metadata.");
    Ok(stored_file(&response["file"]))
}

fn missing_metadata(message: &Value) -> bool {
    message["files"].as_array().is_some_and(|files| files.iter().any(|file| file["pending"] == true))
}

fn queue_file_metadata(app: &Arc<App>, team: String, channel: String, messages: Vec<String>) {
    static LOOKUPS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(4);
    if messages.is_empty() {
        return;
    }
    let Some(owner) = ready(app).filter(|owner| owner.files && owner.team_id == team) else { return };
    let app = app.clone();
    tokio::spawn(async move {
        for ts in messages {
            let Ok(_permit) = LOOKUPS.acquire().await else { return };
            if refresh_file_metadata(&app, &owner.user_token, &team, &channel, &ts).await {
                send_message(&app, &team, &channel, &ts);
            }
        }
    });
}

async fn refresh_file_metadata(app: &App, token: &str, team: &str, channel: &str, ts: &str) -> bool {
    let inbox = &app.slack.inbox;
    let Some(stored) = inbox
        .with(|c| {
            c.query_row(
                "SELECT files FROM slack_messages WHERE team = ?1 AND channel = ?2 AND ts = ?3 AND deleted = 0 AND files != '[]'",
                params![team, channel, ts],
                |r| r.get::<_, String>(0),
            )
            .optional()
        })
        .flatten()
    else {
        return false;
    };
    let Ok(mut files) = serde_json::from_str::<Vec<Value>>(&stored) else { return false };
    let mut changed = false;
    for file in files.iter_mut().filter(|file| partial_file(file)) {
        let Some(id) = file["id"].as_str() else { continue };
        if let Ok(info) = file_info(app, token, id).await {
            if partial_file(&info) {
                continue;
            }
            *file = info;
            changed = true;
        }
    }
    if !changed {
        return false;
    }
    let encoded = Value::Array(files).to_string();
    let saved = inbox
        .with(|c| {
            c.execute(
                "UPDATE slack_messages SET files = ?4 WHERE team = ?1 AND channel = ?2 AND ts = ?3 AND files = ?5 AND deleted = 0",
                params![team, channel, ts, encoded, stored],
            )
        })
        .unwrap_or(0);
    saved > 0
}

fn outgoing_text(app: &App, team: &str, text: &str, msg: &Value) -> String {
    let mut escaped = link_markup(&text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;"));
    let apps = crate::slack::application::slack::callable_apps(app);
    for id in msg["mentions"].as_array().into_iter().flatten().filter_map(Value::as_str).take(10) {
        if let Some(rec) = apps.iter().find(|a| a.agent == id && a.team == team) {
            escaped = mention_handle(&escaped, &rec.handle, &rec.bot_user);
        }
    }
    let mut picked: Vec<(String, String)> = msg["people"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .take(20)
        .filter(|id| id.len() <= 20 && id.starts_with(['U', 'W']) && id.chars().all(|c| c.is_ascii_alphanumeric()))
        .filter_map(|id| app.slack.inbox.name_of(team, id).map(|name| (id.to_string(), name)))
        .collect();
    picked.sort_by_key(|(_, name)| std::cmp::Reverse(name.len()));
    for (id, name) in &picked {
        let name = name.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
        escaped = mention_name(&escaped, &name, id);
    }
    escaped
}

fn ready(app: &App) -> Option<MyApp> {
    app.slack.me().filter(|m| m.step() == "ready")
}

pub async fn from_owner_app(app: &App, team: &str, token: &str, event: &Value) -> bool {
    let (Some(user), Some(bot)) = (event["user"].as_str(), event["bot_id"].as_str()) else { return false };
    if user.is_empty() || bot.is_empty() {
        return false;
    }
    let slack = &app.slack;
    let mut ids: Vec<String> =
        slack.inbox.publishers.lock().unwrap().iter().filter(|p| p.team_id == team && p.user_id == user).map(|p| p.app_id.clone()).collect();
    if let Some(me) = slack.cfg.lock().unwrap().me.as_ref().filter(|m| m.team_id == team && m.user_id == user && !m.app_id.is_empty()) {
        ids.push(me.app_id.clone());
    }
    for host in app.remotes.host_agents() {
        let me = &host.agents.slack["me"];
        if me["teamId"] == team && me["userId"] == user {
            ids.extend(me["appId"].as_str().filter(|s| !s.is_empty()).map(str::to_owned));
        }
    }
    if ids.is_empty() {
        return false;
    }
    if let Some(id) = event["app_id"].as_str().or(event["bot_profile"]["app_id"].as_str()).filter(|s| !s.is_empty()) {
        return ids.iter().any(|known| known == id);
    }
    let form = [("bot", bot)];
    matches!(tokio::time::timeout(Duration::from_secs(2), slack.api(token, "bots.info", &form)).await,
        Ok(Ok(reply)) if ids.iter().any(|known| reply["bot"]["app_id"] == known.as_str()))
}

async fn share_publisher(app: &Arc<App>, me: &MyApp) {
    if me.app_id.is_empty() {
        return;
    }
    let update = json!({ "op": "slack.inbox.publisher", "teamId": me.team_id, "userId": me.user_id, "appId": me.app_id });
    let hosts = app.remotes.host_agents();
    let requests = hosts
        .iter()
        .filter(|h| {
            h.connected
                && h.agents.slack["agentApps"]
                    .as_object()
                    .is_some_and(|apps| apps.iter().any(|(id, a)| !id.contains(crate::shared::host_ref::SEP) && a["teamId"] == me.team_id))
        })
        .map(|h| crate::hosts::remote::request(app, &h.id, update.clone()));
    let _ = tokio::time::timeout(Duration::from_secs(2), futures_util::future::join_all(requests)).await;
}

pub fn start(app: &Arc<App>) {
    let (tx, mut rx) = mpsc::unbounded_channel::<()>();
    *app.slack.inbox.changed.lock().unwrap() = Some(tx);
    let app = app.clone();
    tokio::spawn(follow_reads(app.clone()));
    tokio::spawn(async move {
        while rx.recv().await.is_some() {
            tokio::time::sleep(Duration::from_millis(300)).await;
            while rx.try_recv().is_ok() {}
            broadcast_list(&app);
        }
    });
}

async fn follow_reads(app: Arc<App>) {
    let every = Duration::from_millis(std::env::var("YARD_SLACK_READ_MS").ok().and_then(|v| v.parse().ok()).unwrap_or(READ_CHECK_MS).max(200));
    loop {
        tokio::time::sleep(every).await;
        let Some(me) = ready(&app) else { continue };
        let inbox = &app.slack.inbox;
        if inbox.syncing.load(Ordering::SeqCst) {
            continue;
        }
        let mut moved = false;
        for (id, kept) in inbox.unread(&me.team_id, &me.user_id) {
            let Ok(v) = app.slack.api(&me.user_token, "conversations.info", &[("channel", &id)]).await else { continue };
            let theirs = v["channel"]["last_read"].as_str().unwrap_or("");
            if theirs > kept.as_str() {
                moved |= inbox
                    .with(|c| {
                        c.execute(
                            "UPDATE slack_conversations SET last_read = ?3 WHERE team = ?1 AND id = ?2 AND last_read < ?3",
                            params![me.team_id, id, theirs],
                        )
                    })
                    .unwrap_or(0)
                    > 0;
            }
        }
        if moved {
            inbox.touched();
        }
    }
}

fn broadcast_list(app: &App) {
    app.broadcast(json!({ "op": "slack.inbox", "conversations": snapshot(app) }));
}

pub fn snapshot(app: &App) -> Value {
    let me = ready(app);
    let mut list = app.slack.inbox.list(me.as_ref().map(|m| m.user_id.as_str()).unwrap_or(""));
    if let (Some(me), Some(rows)) = (me, list.as_array_mut()) {
        for c in rows.iter_mut().filter(|c| c["team"] == me.team_id.as_str() && matches!(c["kind"].as_str(), Some("channel" | "group"))) {
            let muted = c["id"].as_str().and_then(|id| me.muted_channels.get(id)).copied();
            c["muted"] = json!(muted);
            if muted == Some(true) {
                c["unread"] = c["mentions"].clone();
            }
        }
    }
    list
}

pub fn sync_view(app: &App) -> Value {
    app.slack.inbox.progress.lock().unwrap().view()
}

fn set_progress(app: &App, f: impl FnOnce(&mut Progress)) {
    let view = {
        let mut p = app.slack.inbox.progress.lock().unwrap();
        f(&mut p);
        p.view()
    };
    app.broadcast(json!({ "op": "slack.inbox.sync", "sync": view }));
}

async fn learn_user(app: &App, token: &str, team: &str, user: &str) {
    if user.is_empty() || app.slack.inbox.face_known(team, user) {
        return;
    }
    if let Some(name) = crate::slack::application::slack::callable_apps(app).into_iter().find(|a| a.bot_user == user).map(|a| a.name).filter(|n| !n.is_empty())
    {
        app.slack.inbox.put_user(team, user, &name, "", true, false);
        return;
    }
    if let Ok(v) = app.slack.api(token, "users.info", &[("user", user)]).await {
        app.slack.inbox.put_member(team, &v["user"]);
    }
}

async fn learn_everyone(app: &App, token: &str, team: &str) {
    let mut cursor = String::new();
    for _ in 0..25 {
        let mut form = vec![("limit", "200")];
        if !cursor.is_empty() {
            form.push(("cursor", cursor.as_str()));
        }
        let Ok(v) = app.slack.api(token, "users.list", &form).await else { return };
        for u in v["members"].as_array().into_iter().flatten() {
            app.slack.inbox.put_member(team, u);
        }
        cursor = v["response_metadata"]["next_cursor"].as_str().unwrap_or("").to_string();
        if cursor.is_empty() {
            return;
        }
    }
}

async fn learn_message(app: &App, token: &str, team: &str, m: &Value) {
    if let Some(u) = m["user"].as_str() {
        learn_user(app, token, team, u).await;
    }
    for u in mentions(m["text"].as_str().unwrap_or("")) {
        learn_user(app, token, team, &u).await;
    }
}

async fn describe(app: &App, token: &str, team: &str, me: &str, c: &Value) -> (String, String, String) {
    let id = c["id"].as_str().unwrap_or("");
    if c["is_im"] == true && c["is_mpim"] != true {
        let peer = c["user"].as_str().unwrap_or("").to_string();
        learn_user(app, token, team, &peer).await;
        let name = app.slack.inbox.name_of(team, &peer).unwrap_or_else(|| peer.clone());
        return ("im".into(), name, peer);
    }
    if c["is_mpim"] == true {
        if let Some(name) = crate::slack::domain::slack::named_group_dm(c) {
            return ("mpim".into(), name, String::new());
        }
        let members = app.slack.api(token, "conversations.members", &[("channel", id), ("limit", "20")]).await.ok();
        let mut names = Vec::new();
        for u in members.iter().flat_map(|v| v["members"].as_array().cloned().unwrap_or_default()) {
            let Some(u) = u.as_str().filter(|u| *u != me) else { continue };
            learn_user(app, token, team, u).await;
            names.push(app.slack.inbox.name_of(team, u).unwrap_or_else(|| u.to_string()));
        }
        let name = if names.is_empty() { c["name"].as_str().unwrap_or(id).to_string() } else { names.join(", ") };
        return ("mpim".into(), name, String::new());
    }
    let kind = if c["is_private"] == true { "group" } else { "channel" };
    (kind.into(), format!("#{}", c["name"].as_str().unwrap_or(id)), String::new())
}

async fn load_since(app: &App, token: &str, team: &str, channel: &str, oldest: &str) -> Result<String> {
    let mut cursor = String::new();
    let mut newest = String::new();
    loop {
        let mut form = vec![("channel", channel), ("oldest", oldest), ("limit", "200")];
        if !cursor.is_empty() {
            form.push(("cursor", cursor.as_str()));
        }
        let v = app.slack.api(token, "conversations.history", &form).await?;
        for m in v["messages"].as_array().into_iter().flatten() {
            learn_message(app, token, team, m).await;
            app.slack.inbox.put_message(team, channel, m, false);
            if let Some(ts) = m["ts"].as_str().filter(|ts| *ts > newest.as_str()) {
                newest = ts.to_string();
            }
        }
        cursor = v["response_metadata"]["next_cursor"].as_str().unwrap_or("").to_string();
        if cursor.is_empty() || v["has_more"] != true {
            return Ok(newest);
        }
    }
}

pub async fn sync(app: Arc<App>) {
    let inbox = &app.slack.inbox;
    if inbox.syncing.swap(true, Ordering::SeqCst) {
        return;
    }
    set_progress(&app, |p| *p = Progress { running: true, channels: std::mem::take(&mut p.channels), ..Progress::default() });
    let result = sync_all(&app).await;
    if let Err(e) = &result {
        eprintln!("yardd: slack inbox sync: {e:#}");
        inbox.due.store(true, Ordering::SeqCst);
    }
    set_progress(&app, |p| {
        p.running = false;
        p.current.clear();
        p.error = result.err().map(|e| format!("{e:#}"));
    });
    inbox.syncing.store(false, Ordering::SeqCst);
    inbox.touched();
}

async fn direct_conversations(app: &App, token: &str, types: &str) -> Result<Vec<Value>> {
    let mut cursor = String::new();
    let mut found = Vec::new();
    loop {
        let mut form = vec![("types", types), ("limit", "200"), ("exclude_archived", "true")];
        if !cursor.is_empty() {
            form.push(("cursor", cursor.as_str()));
        }
        let v = app.slack.api(token, "users.conversations", &form).await.context("listing your direct messages")?;
        found.extend(v["channels"].as_array().cloned().unwrap_or_default().into_iter().filter(|c| c["is_user_deleted"] != true));
        cursor = v["response_metadata"]["next_cursor"].as_str().unwrap_or("").to_string();
        if cursor.is_empty() {
            break;
        }
    }
    Ok(found)
}

async fn import_channel(app: &Arc<App>, m: &MyApp, info: &Value) -> Result<()> {
    let inbox = &app.slack.inbox;
    let team = m.team_id.clone();
    let channel = info["id"].as_str().context("no such channel")?.to_string();
    let (kind, name, _) = describe(app, &m.user_token, &team, &m.user_id, info).await;
    anyhow::ensure!(kind == "channel" || kind == "group", "That is not a channel.");
    inbox.put_conversation(&team, &channel, &kind, &name, "");
    inbox.with(|c| c.execute("UPDATE slack_conversations SET imported = 1 WHERE team = ?1 AND id = ?2", params![team, channel]));
    inbox.know_channel(&team, &channel);
    let app2 = app.clone();
    let (token, channel2) = (m.user_token.clone(), channel.clone());
    set_progress(app, |p| p.channels.push(channel.clone()));
    tokio::spawn(async move {
        if let Err(e) = load_conversation(&app2, &token, &team, &channel2).await {
            eprintln!("yardd: slack inbox: importing {channel2}: {e:#}");
        }
        set_progress(&app2, |p| p.channels.retain(|c| *c != channel2));
        app2.slack.inbox.touched();
    });
    inbox.touched();
    Ok(())
}

async fn auto_import(app: &Arc<App>, m: &MyApp, info: &Value) -> bool {
    let Some(id) = info["id"].as_str() else { return false };
    if !m.auto_import || !(id.starts_with('C') || id.starts_with('G')) || info["is_mpim"] == true || info["is_im"] == true {
        return false;
    }
    if app.slack.inbox.known_channel(&m.team_id, id) {
        return false;
    }
    match import_channel(app, m, info).await {
        Ok(()) => true,
        Err(e) => {
            eprintln!("yardd: slack inbox: auto-importing {id}: {e:#}");
            false
        }
    }
}

pub fn dm_discovery_interval() -> Duration {
    Duration::from_millis(std::env::var("YARD_SLACK_DM_DISCOVERY_MS").ok().and_then(|v| v.parse::<u64>().ok()).filter(|v| *v > 0).unwrap_or(120_000))
}

pub async fn discover_group_dms(app: &Arc<App>) {
    if app.slack.inbox.syncing.load(Ordering::SeqCst) {
        return;
    }
    let Some(me) = ready(app) else { return };
    let (team, token) = (&me.team_id, &me.user_token);
    let inbox = &app.slack.inbox;
    let Ok(groups) = direct_conversations(app, token, "mpim").await else { return };
    for group in groups {
        let Some(id) = group["id"].as_str() else { continue };
        if ready(app).is_none_or(|current| current.user_token != *token) {
            return;
        }
        if inbox.conversation(team, id).is_some_and(|(kind, last, synced, _)| kind == "mpim" && !last.is_empty() && synced) {
            continue;
        }
        let (kind, name, peer) = describe(app, token, team, &me.user_id, &group).await;
        if ready(app).is_none_or(|current| current.user_token != *token) {
            return;
        }
        inbox.put_conversation(team, id, &kind, &name, &peer);
        if let Err(e) = load_conversation(app, token, team, id).await {
            eprintln!("yardd: could not catch up Slack group DM: {e:#}");
        }
        inbox.touched();
    }
    if me.auto_import {
        let Ok(channels) = direct_conversations(app, token, "public_channel,private_channel").await else { return };
        for c in channels {
            if ready(app).is_none_or(|current| current.user_token != *token || !current.auto_import) {
                return;
            }
            auto_import(app, &me, &c).await;
        }
    }
}

async fn sync_all(app: &Arc<App>) -> Result<()> {
    let Some(me) = ready(app) else { return Ok(()) };
    let (token, team) = (me.user_token.clone(), me.team_id.clone());
    learn_everyone(app, &token, &team).await;
    let found = direct_conversations(app, &token, "im,mpim").await?;
    let imported: Vec<(String, String)> = app
        .slack
        .inbox
        .with(|c| {
            let mut stmt = c.prepare("SELECT id, kind FROM slack_conversations WHERE team = ?1 AND imported = 1")?;
            let rows = stmt.query_map([&team], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?.collect::<rusqlite::Result<Vec<_>>>();
            rows
        })
        .unwrap_or_default();
    let ids = || imported.iter().map(|(id, _)| id.as_str()).chain(found.iter().filter_map(|c| c["id"].as_str()));
    let total = ids().count();
    let fresh = ids().filter(|id| app.slack.inbox.conversation(&team, id).is_none_or(|c| !c.2)).count();
    let kept = app
        .slack
        .inbox
        .with(|c| c.query_row("SELECT COUNT(*) FROM slack_conversations WHERE team = ?1 AND last_ts != ''", [&team], |r| r.get::<_, i64>(0)))
        .unwrap_or(0);
    set_progress(app, |p| {
        p.total = total;
        p.first = fresh * 2 > total && kept == 0;
    });
    for (id, _) in &imported {
        if ready(app).is_none_or(|m| m.user_token != token) {
            return Ok(());
        }
        let name = app.slack.inbox.conversation_name(&team, id);
        set_progress(app, |p| p.current = name);
        load_conversation(app, &token, &team, id).await?;
        set_progress(app, |p| p.done += 1);
        app.slack.inbox.touched();
    }
    for c in &found {
        let Some(id) = c["id"].as_str() else { continue };
        if ready(app).is_none_or(|m| m.user_token != token) {
            return Ok(());
        }
        let (kind, name, peer) = describe(app, &token, &team, &me.user_id, c).await;
        app.slack.inbox.put_conversation(&team, id, &kind, &name, &peer);
        set_progress(app, |p| p.current = name);
        load_conversation(app, &token, &team, id).await?;
        set_progress(app, |p| p.done += 1);
        app.slack.inbox.touched();
    }
    Ok(())
}

async fn load_conversation(app: &App, token: &str, team: &str, id: &str) -> Result<()> {
    let inbox = &app.slack.inbox;
    let (_, last_ts, synced, _) = inbox.conversation(team, id).unwrap_or_default();
    let oldest = if synced && !last_ts.is_empty() { last_ts.clone() } else { window_start() };
    let newest = load_since(app, token, team, id, &oldest).await?;
    let kept: String = inbox
        .with(|c| c.query_row("SELECT last_read FROM slack_conversations WHERE team = ?1 AND id = ?2", params![team, id], |row| row.get(0)))
        .unwrap_or_default();
    let last_read = if last_ts.max(newest) <= kept {
        String::new()
    } else {
        match app.slack.api(token, "conversations.info", &[("channel", id)]).await {
            Ok(v) => v["channel"]["last_read"].as_str().filter(|s| !s.is_empty() && *s != "0000000000.000000").map(str::to_string).unwrap_or_default(),
            Err(_) => String::new(),
        }
    };
    app.slack.inbox.with(|c| {
        c.execute("UPDATE slack_conversations SET synced = 1, last_read = MAX(last_read, ?3) WHERE team = ?1 AND id = ?2", params![team, id, last_read])
    });
    Ok(())
}

pub async fn on_event(app: &Arc<App>, me: &Me, payload: &Value) -> Result<()> {
    let ev = &payload["event"];
    let team = payload["team_id"].as_str().or(ev["team"].as_str()).unwrap_or(&me.team_id).to_string();
    let token = me.token.as_str();
    let inbox = &app.slack.inbox;
    match ev["type"].as_str().unwrap_or("") {
        "message" => {
            let Some(channel) = ev["channel"].as_str() else { return Ok(()) };
            let event_kind = ev["channel_type"].as_str().unwrap_or(if channel.starts_with('D') { "im" } else { "" });
            let mut known = inbox.conversation(&team, channel);
            if known.is_none() || (event_kind == "mpim" && known.as_ref().is_some_and(|c| c.0 != "mpim")) {
                let info = app.slack.api(token, "conversations.info", &[("channel", channel)]).await;
                let mut details = match info {
                    Ok(info) => info["channel"].clone(),
                    Err(_) if event_kind == "mpim" => json!({ "id": channel }),
                    Err(e) => return Err(e),
                };
                if event_kind == "mpim" {
                    details["is_mpim"] = json!(true);
                }
                let (kind, name, peer) = describe(app, token, &team, &me.bot_user, &details).await;
                inbox.put_conversation(&team, channel, &kind, &name, &peer);
                inbox.with(|c| c.execute("UPDATE slack_conversations SET synced = 0 WHERE team = ?1 AND id = ?2", params![team, channel]));
                known = inbox.conversation(&team, channel);
            }
            let channel_kind = known.as_ref().is_some_and(|(kind, ..)| kind == "channel" || kind == "group");
            if channel_kind && !inbox.known_channel(&team, channel) {
                if let Some(m) = ready(app).filter(|m| m.auto_import && m.team_id == team) {
                    if let Ok(info) = app.slack.api(token, "conversations.info", &[("channel", channel)]).await {
                        auto_import(app, &m, &info["channel"]).await;
                    }
                }
            }
            let dm = known.is_some_and(|(kind, ..)| kind == "im" || kind == "mpim");
            let in_sidebar = dm || inbox.imported(&team, channel) || inbox.opened(&team, channel);
            let changed_ts = match ev["subtype"].as_str() {
                Some("message_changed") => {
                    let m = &ev["message"];
                    learn_message(app, token, &team, m).await;
                    inbox.put_message(&team, channel, m, false);
                    m["ts"].as_str().map(str::to_string)
                }
                Some("message_deleted") => {
                    let ts = ev["deleted_ts"].as_str().unwrap_or("").to_string();
                    inbox.with(|c| {
                        c.execute("UPDATE slack_messages SET deleted = 1, text = '' WHERE team = ?1 AND channel = ?2 AND ts = ?3", params![team, channel, ts])
                    });
                    Some(ts)
                }
                Some("message_replied") => {
                    let m = &ev["message"];
                    let ts = m["ts"].as_str().unwrap_or("").to_string();
                    let n = m["reply_count"].as_i64().unwrap_or(0);
                    inbox.with(|c| {
                        c.execute(
                            "UPDATE slack_messages SET reply_count = MAX(reply_count, ?4) WHERE team = ?1 AND channel = ?2 AND ts = ?3",
                            params![team, channel, ts, n],
                        )
                    });
                    Some(ts)
                }
                Some("channel_join") | Some("channel_leave") | Some("group_join") | Some("group_leave") => None,
                _ => {
                    inbox.put_message(&team, channel, ev, true);
                    let ts = ev["ts"].as_str().map(str::to_string);
                    if in_sidebar {
                        if let Some(ts) = &ts {
                            send_message(app, &team, channel, ts);
                        }
                    }
                    learn_message(app, token, &team, ev).await;
                    if in_sidebar {
                        if let Some(parent) = ev["thread_ts"].as_str().filter(|t| Some(*t) != ts.as_deref()) {
                            send_message(app, &team, channel, parent);
                        }
                    }
                    ts
                }
            };
            if in_sidebar {
                if let Some(ts) = changed_ts {
                    if send_message(app, &team, channel, &ts) {
                        queue_file_metadata(app, team, channel.to_string(), vec![ts]);
                    }
                }
            }
            inbox.touched();
        }
        kind @ ("reaction_added" | "reaction_removed") => {
            let item = &ev["item"];
            let (Some(channel), Some(ts), Some(name), Some(user)) =
                (item["channel"].as_str(), item["ts"].as_str(), ev["reaction"].as_str(), ev["user"].as_str())
            else {
                return Ok(());
            };
            let Some(m) = inbox.message(&team, channel, ts) else { return Ok(()) };
            let mut list: Vec<Value> = m["reactions"].as_array().cloned().unwrap_or_default();
            toggle(&mut list, name, user, kind == "reaction_added");
            learn_user(app, token, &team, user).await;
            inbox.with(|c| {
                c.execute(
                    "UPDATE slack_messages SET reactions = ?4 WHERE team = ?1 AND channel = ?2 AND ts = ?3",
                    params![team, channel, ts, Value::Array(list).to_string()],
                )
            });
            let dm = inbox.conversation(&team, channel).is_some_and(|(kind, ..)| kind == "im" || kind == "mpim");
            if dm || inbox.imported(&team, channel) || inbox.opened(&team, channel) {
                send_message(app, &team, channel, ts);
            }
        }
        _ => {}
    }
    Ok(())
}

fn send_message(app: &App, team: &str, channel: &str, ts: &str) -> bool {
    let Some(m) = app.slack.inbox.message(team, channel, ts) else { return false };
    let partial = missing_metadata(&m);
    let (users, faces) = app.slack.inbox.users_for(team, std::slice::from_ref(&m));
    app.broadcast(json!({ "op": "slack.inbox.message", "team": team, "channel": channel, "message": m, "users": users, "faces": faces }));
    partial
}

pub async fn handle(app: &Arc<App>, direct: &mpsc::UnboundedSender<String>, msg: &Value) -> Result<()> {
    let inbox = &app.slack.inbox;
    let me = ready(app);
    let s = |k: &str| msg[k].as_str().unwrap_or("").to_string();
    let mut pending_files = None;
    let reply = match msg["op"].as_str().unwrap_or("") {
        "slack.inbox.publisher" => {
            let publisher: Publisher = serde_json::from_value(msg.clone())?;
            anyhow::ensure!(publisher.valid(), "invalid Slack inbox publisher");
            let mut publishers = inbox.publishers.lock().unwrap();
            publishers.retain(|known| known != &publisher);
            publishers.push_back(publisher);
            if publishers.len() > 32 {
                publishers.pop_front();
            }
            json!({ "op": "slack.inbox.publisher" })
        }
        "slack.inbox.list" => json!({ "op": "slack.inbox", "conversations": snapshot(app) }),
        "slack.inbox.messages" => {
            let (team, channel, before, thread) = (s("team"), s("channel"), s("before"), s("thread"));
            anyhow::ensure!(!team.is_empty() && !channel.is_empty(), "missing `team` or `channel`");
            let (_, _, _, complete) = inbox.conversation(&team, &channel).context("no such conversation")?;
            let mut more = false;
            let messages = if !thread.is_empty() {
                if let Some(m) = &me {
                    if let Ok(v) = app.slack.api(&m.user_token, "conversations.replies", &[("channel", &channel), ("ts", &thread), ("limit", "200")]).await {
                        for r in v["messages"].as_array().into_iter().flatten() {
                            learn_message(app, &m.user_token, &team, r).await;
                            inbox.put_message(&team, &channel, r, false);
                        }
                    }
                }
                inbox
                    .with(|c| {
                        let mut stmt = c.prepare(&format!("{SELECT} WHERE team = ?1 AND channel = ?2 AND (ts = ?3 OR thread_ts = ?3) ORDER BY ts"))?;
                        let rows = stmt.query_map(params![team, channel, thread], row)?.collect::<rusqlite::Result<Vec<_>>>();
                        rows
                    })
                    .unwrap_or_default()
            } else {
                let page = |inbox: &Inbox| {
                    inbox
                        .with(|c| {
                            let top = "(thread_ts = '' OR thread_ts = ts OR subtype = 'thread_broadcast')";
                            let mut stmt =
                                c.prepare(&format!("{SELECT} WHERE team = ?1 AND channel = ?2 AND {top} AND (?3 = '' OR ts < ?3) ORDER BY ts DESC LIMIT ?4"))?;
                            let rows = stmt.query_map(params![team, channel, before, PAGE as i64 + 1], row)?.collect::<rusqlite::Result<Vec<_>>>();
                            rows
                        })
                        .unwrap_or_default()
                };
                let mut rows = page(inbox);
                if rows.len() <= PAGE && !complete && !before.is_empty() {
                    if let Some(m) = &me {
                        let oldest = rows.last().and_then(|r| r["ts"].as_str()).unwrap_or(&before).to_string();
                        let v = app.slack.api(&m.user_token, "conversations.history", &[("channel", &channel), ("latest", &oldest), ("limit", "100")]).await?;
                        for r in v["messages"].as_array().into_iter().flatten() {
                            learn_message(app, &m.user_token, &team, r).await;
                            inbox.put_message(&team, &channel, r, false);
                        }
                        if v["has_more"] != true {
                            inbox.with(|c| c.execute("UPDATE slack_conversations SET complete = 1 WHERE team = ?1 AND id = ?2", params![team, channel]));
                        }
                        rows = page(inbox);
                    }
                }
                let (_, _, _, complete) = inbox.conversation(&team, &channel).unwrap_or_default();
                more = rows.len() > PAGE || !complete;
                rows.truncate(PAGE);
                rows.reverse();
                rows
            };
            let partial = messages.iter().filter(|message| missing_metadata(message)).filter_map(|message| message["ts"].as_str().map(str::to_owned)).collect();
            pending_files = Some((team.clone(), channel.clone(), partial));
            let (users, faces) = inbox.users_for(&team, &messages);
            json!({ "op": "slack.inbox.messages", "team": team, "channel": channel, "thread": if thread.is_empty() { Value::Null } else { json!(thread) }, "before": if before.is_empty() { Value::Null } else { json!(before) }, "messages": messages, "users": users, "faces": faces, "more": more })
        }
        "slack.inbox.read" => {
            let (team, channel, ts) = (s("team"), s("channel"), s("ts"));
            anyhow::ensure!(!ts.is_empty(), "missing `ts`");
            let moved = inbox
                .with(|c| c.execute("UPDATE slack_conversations SET last_read = ?3 WHERE team = ?1 AND id = ?2 AND last_read < ?3", params![team, channel, ts]))
                .unwrap_or(0)
                > 0;
            inbox.touched();
            let dm = inbox.conversation(&team, &channel).is_some_and(|(kind, ..)| kind == "im" || kind == "mpim");
            if let (true, true, Some(m)) = (moved, dm, me) {
                let app = app.clone();
                tokio::spawn(async move {
                    let _ = app.slack.api(&m.user_token, "conversations.mark", &[("channel", &channel), ("ts", &ts)]).await;
                });
            }
            return Ok(());
        }
        "slack.inbox.favorite" => {
            let (team, channel) = (s("team"), s("channel"));
            let on = msg["on"].as_bool().unwrap_or(true);
            let found = inbox
                .with(|c| c.execute("UPDATE slack_conversations SET favorite = ?3 WHERE team = ?1 AND id = ?2", params![team, channel, on as i64]))
                .unwrap_or(0)
                > 0;
            anyhow::ensure!(found, "no such conversation");
            inbox.touched();
            json!({ "op": "slack.inbox.favorited", "team": team, "channel": channel, "on": on })
        }
        "slack.inbox.mute" => {
            let m = me.context("Your Slack is not connected.")?;
            let (team, channel) = (s("team"), s("channel"));
            let on = msg["on"].as_bool().context("missing `on`")?;
            anyhow::ensure!(
                team == m.team_id && inbox.conversation(&team, &channel).is_some_and(|(kind, ..)| matches!(kind.as_str(), "channel" | "group")),
                "no such Slack channel"
            );
            let mut muted = None;
            app.slack.try_change(|cfg| {
                if let Some(current) = cfg.me.as_mut().filter(|current| current.user_token == m.user_token && current.step() == "ready") {
                    let mut on = on;
                    if msg["ifUnset"] == true {
                        on = *current.muted_channels.entry(channel.clone()).or_insert(on);
                    } else {
                        current.muted_channels.insert(channel.clone(), on);
                    }
                    muted = Some(on);
                }
            })?;
            let muted = muted.context("Your Slack connection changed. Try again.")?;
            inbox.touched();
            json!({ "op": "slack.inbox.muted", "team": team, "channel": channel, "on": muted })
        }
        "slack.inbox.people" => {
            let m = me.context("Your Slack is not connected.")?;
            json!({ "op": "slack.inbox.people", "team": m.team_id, "people": inbox.people(&m.team_id, &m.user_id) })
        }
        "slack.inbox.search" => {
            let m = me.context("Your Slack is not connected.")?;
            let query = crate::shared::text::clip(&s("query"), 256);
            json!({ "op": "slack.inbox.search", "matches": inbox.search(&m.team_id, &query)? })
        }
        "slack.inbox.threads" => {
            let m = me.context("Your Slack is not connected.")?;
            let offset = msg["offset"].as_u64().unwrap_or(0).min(i64::MAX as u64);
            let mut threads = inbox.threads(&m.team_id, &m.user_id, offset)?;
            let more = threads.len() > PAGE;
            threads.truncate(PAGE);
            json!({ "op": "slack.inbox.threads", "threads": threads, "more": more })
        }
        "slack.inbox.openThread" => {
            let m = me.context("Your Slack is not connected.")?;
            let (team, channel) = (s("team"), s("channel"));
            anyhow::ensure!(!team.is_empty() && !channel.is_empty(), "missing `team` or `channel`");
            anyhow::ensure!(team == m.team_id, "That Slack workspace is not connected here.");
            inbox.conversation(&team, &channel).context("no such conversation")?;
            load_conversation(app, &m.user_token, &team, &channel).await?;
            anyhow::ensure!(
                ready(app).is_some_and(|current| current.team_id == team && current.user_id == m.user_id),
                "Your Slack account changed while opening the thread."
            );
            inbox
                .with(|c| c.execute("UPDATE slack_conversations SET opened = 1 WHERE team = ?1 AND id = ?2", params![team, channel]))
                .filter(|updated| *updated > 0)
                .context("Could not save the Slack conversation.")?;
            broadcast_list(app);
            json!({ "op": "slack.inbox.threadOpened", "team": team, "channel": channel })
        }
        "slack.inbox.openDm" => {
            let m = me.context("Your Slack is not connected.")?;
            let user = s("user");
            anyhow::ensure!(!user.is_empty() && user.bytes().all(|ch| ch.is_ascii_alphanumeric()), "Choose a Slack teammate.");
            let team = m.team_id;
            let v = app.slack.api(&m.user_token, "conversations.open", &[("users", &user)]).await?;
            let channel = v["channel"]["id"].as_str().context("Slack did not return a conversation.")?;
            let name = inbox.name_of(&team, &user).unwrap_or_else(|| user.clone());
            inbox.put_conversation(&team, channel, "im", &name, &user);
            load_conversation(app, &m.user_token, &team, channel).await?;
            anyhow::ensure!(
                ready(app).is_some_and(|current| current.team_id == team && current.user_id == m.user_id),
                "Your Slack account changed while opening the conversation."
            );
            inbox
                .with(|c| c.execute("UPDATE slack_conversations SET opened = 1 WHERE team = ?1 AND id = ?2", params![team, channel]))
                .filter(|updated| *updated > 0)
                .context("Could not save the Slack conversation.")?;
            broadcast_list(app);
            json!({ "op": "slack.inbox.dmOpened", "team": team, "channel": channel })
        }
        "slack.inbox.sync.seen" => {
            set_progress(app, |p| p.seen = true);
            return Ok(());
        }
        "slack.inbox.sync.retry" => {
            me.context("Your Slack is not connected.")?;
            inbox.due.store(false, Ordering::SeqCst);
            tokio::spawn(sync(app.clone()));
            json!({ "op": "slack.inbox.sync", "sync": sync_view(app) })
        }
        "slack.inbox.channels" => {
            let m = me.context("Your Slack is not connected.")?;
            let mut cursor = String::new();
            let mut channels = Vec::new();
            loop {
                let mut form = vec![("types", "public_channel,private_channel"), ("limit", "200"), ("exclude_archived", "true")];
                if !cursor.is_empty() {
                    form.push(("cursor", cursor.as_str()));
                }
                let v = app.slack.api(&m.user_token, "users.conversations", &form).await?;
                for c in v["channels"].as_array().into_iter().flatten() {
                    let Some(id) = c["id"].as_str() else { continue };
                    channels.push(json!({
                        "id": id,
                        "name": format!("#{}", c["name"].as_str().unwrap_or(id)),
                        "private": c["is_private"] == true,
                        "imported": inbox.imported(&m.team_id, id),
                    }));
                }
                cursor = v["response_metadata"]["next_cursor"].as_str().unwrap_or("").to_string();
                if cursor.is_empty() || channels.len() >= 2_000 {
                    break;
                }
            }
            channels.sort_by(|a, b| b["imported"].as_bool().cmp(&a["imported"].as_bool()).then_with(|| a["name"].as_str().cmp(&b["name"].as_str())));
            json!({ "op": "slack.inbox.channels", "team": m.team_id, "channels": channels })
        }
        "slack.inbox.import" => {
            let m = me.context("Your Slack is not connected.")?;
            let channel = s("channel");
            anyhow::ensure!(
                channel.starts_with(['C', 'G']) && channel.len() <= 20 && channel.chars().all(|c| c.is_ascii_alphanumeric()),
                "That is not a Slack channel."
            );
            let team = m.team_id.clone();
            if msg["on"].as_bool().unwrap_or(true) {
                let info = app.slack.api(&m.user_token, "conversations.info", &[("channel", &channel)]).await?;
                import_channel(app, &m, &info["channel"]).await?;
            } else {
                inbox.with(|c| {
                    c.execute("DELETE FROM slack_messages WHERE team = ?1 AND channel = ?2", params![team, channel])?;
                    c.execute("DELETE FROM slack_conversations WHERE team = ?1 AND id = ?2", params![team, channel])
                });
            }
            inbox.touched();
            json!({ "op": "slack.inbox.imported", "team": team, "channel": channel, "on": msg["on"].as_bool().unwrap_or(true) })
        }
        "slack.inbox.autoImport" => {
            let m = me.context("Your Slack is not connected.")?;
            let on = msg["on"].as_bool().unwrap_or(true);
            if on {
                let channels = direct_conversations(app, &m.user_token, "public_channel,private_channel").await?;
                for c in &channels {
                    if let Some(id) = c["id"].as_str() {
                        inbox.know_channel(&m.team_id, id);
                    }
                }
            }
            app.slack.change(|c| {
                if let Some(me) = c.me.as_mut() {
                    me.auto_import = on;
                }
            });
            crate::slack::application::slack::broadcast(app);
            json!({ "op": "slack.inbox.autoImported", "on": on })
        }
        "slack.inbox.send" => {
            let m = me.context("Your Slack is not connected.")?;
            let (team, channel, thread) = (s("team"), s("channel"), s("thread"));
            let text = msg["text"].as_str().unwrap_or("").trim().to_string();
            anyhow::ensure!(!text.is_empty(), "Write something first.");
            anyhow::ensure!(text.len() <= 40_000, "That message is too long for Slack.");
            inbox.conversation(&team, &channel).context("no such conversation")?;
            let escaped = outgoing_text(app, &team, &text, msg);
            let mut form = vec![("channel", channel.as_str()), ("text", escaped.as_str())];
            if !thread.is_empty() {
                form.push(("thread_ts", thread.as_str()));
            }
            share_publisher(app, &m).await;
            let v = app.slack.api(&m.user_token, "chat.postMessage", &form).await.map_err(|e| anyhow::anyhow!("Slack did not take it ({e:#})."))?;
            let mut posted = v["message"].clone();
            if posted["ts"].is_null() {
                posted["ts"] = v["ts"].clone();
            }
            if posted["user"].is_null() {
                posted["user"] = json!(m.user_id);
            }
            learn_message(app, &m.user_token, &team, &posted).await;
            inbox.put_message(&team, &channel, &posted, true);
            let ts = posted["ts"].as_str().unwrap_or("").to_string();
            send_message(app, &team, &channel, &ts);
            if !thread.is_empty() {
                send_message(app, &team, &channel, &thread);
            } else {
                inbox.with(|c| {
                    c.execute("UPDATE slack_conversations SET last_read = ?3 WHERE team = ?1 AND id = ?2 AND last_read < ?3", params![team, channel, ts])
                });
            }
            inbox.touched();
            json!({ "op": "slack.inbox.sent", "team": team, "channel": channel, "ts": ts })
        }
        "slack.inbox.file" => {
            let m = me.context("Your Slack is not connected.")?;
            let (team, channel, ts, id) = (s("team"), s("channel"), s("ts"), s("id"));
            let thumb = msg["thumb"] == true;
            let kept = inbox
                .with(|c| {
                    c.query_row(
                        "SELECT files FROM slack_messages WHERE team = ?1 AND channel = ?2 AND ts = ?3 AND deleted = 0",
                        params![team, channel, ts],
                        |r| r.get::<_, String>(0),
                    )
                    .optional()
                })
                .flatten()
                .context("no such message")?;
            let list: Vec<Value> = serde_json::from_str(&kept).unwrap_or_default();
            let stored = list.into_iter().find(|f| !id.is_empty() && f["id"] == id.as_str()).context("no such file")?;
            anyhow::ensure!(team == m.team_id, "This file belongs to a different Slack workspace.");
            let f = if stored["private"].as_str().is_none_or(str::is_empty) { file_info(app, &m.user_token, &id).await? } else { stored };
            let private = f["private"].as_str().filter(|u| !u.is_empty()).context("Open this file in Slack to see it.")?;
            let preview = f["preview"].as_str().filter(|u| thumb && !u.is_empty());
            let (sent, bytes) = match preview {
                Some(preview) => match app.slack.file_bytes(&m.user_token, preview).await {
                    Ok(file) => file,
                    Err(_) => app.slack.file_bytes(&m.user_token, private).await?,
                },
                None => app.slack.file_bytes(&m.user_token, private).await?,
            };
            let mime = if sent.is_empty() || sent == "application/octet-stream" { f["kind"].as_str().unwrap_or("").to_string() } else { sent };
            use base64::Engine;

            json!({ "op": "slack.inbox.file", "team": team, "channel": channel, "ts": ts, "id": id, "thumb": thumb, "mime": mime, "data": base64::engine::general_purpose::STANDARD.encode(bytes) })
        }
        "slack.inbox.upload" => {
            let m = me.context("Your Slack is not connected.")?;
            anyhow::ensure!(m.files, "Allow files for your Slack on the Connectors page first.");
            let (team, channel, thread) = (s("team"), s("channel"), s("thread"));
            inbox.conversation(&team, &channel).context("no such conversation")?;
            let files = msg["files"].as_array().filter(|f| !f.is_empty()).context("Choose a file first.")?;
            anyhow::ensure!(files.len() <= 10, "Ten files at most in one message.");
            let mut shared = Vec::new();
            for f in files {
                let name: String = f["name"].as_str().unwrap_or("").chars().filter(|c| !c.is_control() && !matches!(c, '/' | '\\')).take(200).collect();
                let name = if name.trim().is_empty() { "file".to_string() } else { name.trim().to_string() };
                use base64::Engine;

                let bytes = base64::engine::general_purpose::STANDARD
                    .decode(f["data"].as_str().unwrap_or(""))
                    .ok()
                    .filter(|b| !b.is_empty())
                    .with_context(|| format!("{name} did not arrive whole."))?;
                anyhow::ensure!(
                    bytes.len() <= crate::shared::file_size::MAX_BYTES,
                    "{name} is too large: the limit is {}.",
                    crate::shared::file_size::human_size(crate::shared::file_size::MAX_BYTES as u64)
                );
                let id = app.slack.file_put(&m.user_token, &name, bytes).await.map_err(|e| anyhow::anyhow!("Slack did not take {name} ({e:#})."))?;
                shared.push(json!({ "id": id, "title": name }));
            }
            let list = Value::Array(shared).to_string();
            let comment = match msg["text"].as_str().unwrap_or("").trim() {
                "" => String::new(),
                text => outgoing_text(app, &team, text, msg),
            };
            let mut form = vec![("files", list.as_str()), ("channel_id", channel.as_str())];
            if !thread.is_empty() {
                form.push(("thread_ts", thread.as_str()));
            }
            if !comment.is_empty() {
                form.push(("initial_comment", comment.as_str()));
            }
            share_publisher(app, &m).await;
            app.slack.api(&m.user_token, "files.completeUploadExternal", &form).await.map_err(|e| anyhow::anyhow!("Slack did not share it ({e:#})."))?;
            json!({ "op": "slack.inbox.uploaded", "team": team, "channel": channel })
        }
        "slack.inbox.react" => {
            let m = me.context("Your Slack is not connected.")?;
            let (team, channel, ts, name) = (s("team"), s("channel"), s("ts"), s("name"));
            anyhow::ensure!(!name.is_empty() && name.len() <= 100 && !name.contains(char::is_whitespace), "missing `name`");
            let add = msg["add"].as_bool().unwrap_or(true);
            let current = inbox.message(&team, &channel, &ts).context("no such message")?;
            let method = if add { "reactions.add" } else { "reactions.remove" };
            if let Err(e) = app.slack.api(&m.user_token, method, &[("channel", &channel), ("timestamp", &ts), ("name", &name)]).await {
                let text = format!("{e:#}");
                if !text.ends_with("already_reacted") && !text.ends_with("no_reaction") {
                    anyhow::bail!("Slack did not take it ({text}).");
                }
            }
            let mut list: Vec<Value> = current["reactions"].as_array().cloned().unwrap_or_default();
            toggle(&mut list, &name, &m.user_id, add);
            inbox.with(|c| {
                c.execute(
                    "UPDATE slack_messages SET reactions = ?4 WHERE team = ?1 AND channel = ?2 AND ts = ?3",
                    params![team, channel, ts, Value::Array(list).to_string()],
                )
            });
            send_message(app, &team, &channel, &ts);
            json!({ "op": "slack.inbox.reacted", "team": team, "channel": channel, "ts": ts })
        }
        other => anyhow::bail!("unknown op `{other}`"),
    };
    let mut reply = reply;
    if !msg["ref"].is_null() {
        reply["ref"] = msg["ref"].clone();
    }
    let _ = direct.send(reply.to_string());
    if let Some((team, channel, messages)) = pending_files {
        queue_file_metadata(app, team, channel, messages);
    }
    Ok(())
}

pub fn forget(app: &App) {
    app.slack.inbox.with(|c| c.execute_batch("DELETE FROM slack_messages; DELETE FROM slack_conversations; DELETE FROM slack_users;"));
    app.slack.inbox.due.store(true, Ordering::SeqCst);
    set_progress(app, |p| *p = Progress::default());
    app.slack.inbox.touched();
}
