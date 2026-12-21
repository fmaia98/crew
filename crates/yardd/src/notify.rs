//! Daemon-owned notification engine: rich content, presence-aware single-device
//! routing (Mac desktop vs iPhone), inline action execution, and cross-device
//! auto-dismissal.
//!
//! Routing policy:
//! - If any focused device is already viewing the session, suppress everywhere.
//! - If the user is working on the session from mobile (session affinity),
//!   deliver to mobile only.
//! - Otherwise, if any desktop/web client is connected and active (not idle),
//!   deliver to desktop only (preferring the native desktop app over browser
//!   tabs so a Mac user never gets doubled banners).
//! - If desktop is disconnected or idle for `desktop_idle_secs`, deliver to
//!   mobile (APNs push / mobile WS). When desktop transitions to idle or
//!   disconnects, any still-pending blocking notifications (approvals,
//!   questions, Slack access, connectors) are handed off to mobile.
//! - Resolving an item or focusing the session on any device immediately
//!   dismisses the notification on every other device.

use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
};

use anyhow::{anyhow, bail, Context, Result};
use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};
use ring::rand::SecureRandom;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::mpsc;

use crate::{
    apns::Apns,
    state::{now_ms, App, Meta},
};

const DEFAULT_DESKTOP_IDLE_SECS: u64 = 300;
const DEFAULT_MIN_TURN_SECS: u64 = 60;
const ACTION_TTL_MS: u64 = 24 * 60 * 60 * 1000;
const MAX_PENDING_ACTIONS: usize = 256;

fn default_desktop_idle_secs() -> u64 {
    DEFAULT_DESKTOP_IDLE_SECS
}
fn default_min_turn_secs() -> u64 {
    DEFAULT_MIN_TURN_SECS
}
fn default_true() -> bool {
    true
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NotifySettings {
    #[serde(default = "default_desktop_idle_secs")]
    pub desktop_idle_secs: u64,
    #[serde(default = "default_min_turn_secs")]
    pub min_turn_secs: u64,
    #[serde(default = "default_true")]
    pub approvals: bool,
    #[serde(default = "default_true")]
    pub questions: bool,
    #[serde(default = "default_true")]
    pub agent_needs_you: bool,
    #[serde(default = "default_true")]
    pub finished: bool,
    #[serde(default = "default_true")]
    pub failed: bool,
    #[serde(default = "default_true")]
    pub slack_access: bool,
    #[serde(default = "default_true")]
    pub connectors: bool,
    #[serde(default = "default_true")]
    pub overload: bool,
}

impl Default for NotifySettings {
    fn default() -> Self {
        Self {
            desktop_idle_secs: DEFAULT_DESKTOP_IDLE_SECS,
            min_turn_secs: DEFAULT_MIN_TURN_SECS,
            approvals: true,
            questions: true,
            agent_needs_you: true,
            finished: true,
            failed: true,
            slack_access: true,
            connectors: true,
            overload: true,
        }
    }
}

impl NotifySettings {
    fn clamp(&mut self) {
        self.desktop_idle_secs = self.desktop_idle_secs.clamp(30, 3600);
        self.min_turn_secs = self.min_turn_secs.clamp(0, 600);
    }

    pub fn allows(&self, kind: &str) -> bool {
        match kind {
            "approval" => self.approvals,
            "question" => self.questions,
            "notify_owner" => self.agent_needs_you,
            "finished" => self.finished,
            "failed" => self.failed,
            "slack_access" => self.slack_access,
            "connector" => self.connectors,
            "overload" => self.overload,
            _ => true,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Surface {
    Desktop,
    Mobile,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ClientKind {
    /// Connected socket that has not announced `client.presence` yet (e.g. CLI / tests).
    Unknown,
    /// Native macOS Tauri shell.
    Desktop,
    /// Browser tab.
    Web,
    /// Native iOS app.
    Mobile,
}

impl ClientKind {
    pub fn parse(s: &str) -> Self {
        match s {
            "desktop" => Self::Desktop,
            "web" => Self::Web,
            "mobile" => Self::Mobile,
            _ => Self::Unknown,
        }
    }

    pub fn surface(self) -> Option<Surface> {
        match self {
            Self::Desktop | Self::Web => Some(Surface::Desktop),
            Self::Mobile => Some(Surface::Mobile),
            Self::Unknown => None,
        }
    }
}

#[derive(Clone)]
struct Client {
    direct: mpsc::UnboundedSender<String>,
    kind: ClientKind,
    focused: bool,
    session_id: Option<String>,
    idle: bool,
    last_active_at: u64,
    #[allow(dead_code)]
    device_id: Option<String>,
}

#[derive(Clone, Debug)]
struct ClientSnapshot {
    conn_id: u64,
    kind: ClientKind,
    focused: bool,
    session_id: Option<String>,
    idle: bool,
    last_active_at: u64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Route {
    Suppress,
    Desktop(Vec<u64>),
    Mobile { ws: Vec<u64>, apns: bool },
}

#[derive(Clone, Debug)]
pub enum ActionTarget {
    Approval {
        sid: String,
        request_id: String,
    },
    Question {
        sid: String,
        request_id: String,
        question_text: String,
        options: Vec<String>,
    },
    SessionReply {
        sid: String,
        retry_prompt: Option<String>,
    },
    SlackAccess {
        sid: String,
        request_id: String,
    },
    Connector {
        sid: String,
        request_id: String,
        service: String,
    },
    None,
}

#[derive(Clone, Debug)]
struct ActiveNote {
    id: String,
    collapse_id: String,
    session_id: Option<String>,
    token: String,
    target: ActionTarget,
    blocking: bool,
    delivered_mobile: bool,
    apns_payload: Value,
    interruption_level: String,
    created_at: u64,
}

pub struct Notifier {
    data: PathBuf,
    pub apns: Arc<Apns>,
    next_conn: AtomicU64,
    next_note: AtomicU64,
    settings: Mutex<NotifySettings>,
    clients: Mutex<HashMap<u64, Client>>,
    /// Which surface the user last actively worked on a session from.
    affinity: Mutex<HashMap<String, Surface>>,
    /// Active notifications by `id` (for dismissal, idle handoff, and badge count).
    active: Mutex<HashMap<String, ActiveNote>>,
    /// Action token -> notification id.
    tokens: Mutex<HashMap<String, String>>,
}

impl Notifier {
    pub fn load(data: PathBuf) -> Self {
        let mut settings = std::fs::read(data.join("notify.json"))
            .ok()
            .and_then(|b| serde_json::from_slice::<NotifySettings>(&b).ok())
            .unwrap_or_default();
        settings.clamp();
        let apns = Arc::new(Apns::load(data.clone()));
        Self {
            data,
            apns,
            next_conn: AtomicU64::new(1),
            next_note: AtomicU64::new(1),
            settings: Mutex::new(settings),
            clients: Mutex::new(HashMap::new()),
            affinity: Mutex::new(HashMap::new()),
            active: Mutex::new(HashMap::new()),
            tokens: Mutex::new(HashMap::new()),
        }
    }

    pub fn settings(&self) -> NotifySettings {
        self.settings.lock().unwrap().clone()
    }

    pub fn status(&self) -> Value {
        let settings = self.settings();
        let clients = self.clients.lock().unwrap();
        let desktop_idle_ms = self.effective_desktop_idle_ms(&settings);
        let now = now_ms();
        let desktop_active = clients.values().any(|c| {
            matches!(c.kind, ClientKind::Desktop | ClientKind::Web)
                && !c.idle
                && now.saturating_sub(c.last_active_at) < desktop_idle_ms
        });
        let desktop_connected = clients
            .values()
            .any(|c| matches!(c.kind, ClientKind::Desktop | ClientKind::Web));
        let mobile_connected = clients.values().any(|c| c.kind == ClientKind::Mobile);
        json!({
            "version": 2,
            "settings": settings,
            "apns": self.apns.status(),
            "presence": {
                "desktopConnected": desktop_connected,
                "desktopActive": desktop_active,
                "mobileConnected": mobile_connected,
            },
        })
    }

    pub fn update_settings(&self, patch: &Value) -> Result<NotifySettings> {
        let mut s = self.settings.lock().unwrap();
        if let Some(v) = patch["desktopIdleSecs"].as_u64() {
            s.desktop_idle_secs = v;
        }
        if let Some(v) = patch["minTurnSecs"].as_u64() {
            s.min_turn_secs = v;
        }
        if let Some(v) = patch["approvals"].as_bool() {
            s.approvals = v;
        }
        if let Some(v) = patch["questions"].as_bool() {
            s.questions = v;
        }
        if let Some(v) = patch["agentNeedsYou"].as_bool() {
            s.agent_needs_you = v;
        }
        if let Some(v) = patch["finished"].as_bool() {
            s.finished = v;
        }
        if let Some(v) = patch["failed"].as_bool() {
            s.failed = v;
        }
        if let Some(v) = patch["slackAccess"].as_bool() {
            s.slack_access = v;
        }
        if let Some(v) = patch["connectors"].as_bool() {
            s.connectors = v;
        }
        if let Some(v) = patch["overload"].as_bool() {
            s.overload = v;
        }
        s.clamp();
        let out = s.clone();
        drop(s);
        save_settings(&self.data, &out)?;
        Ok(out)
    }

    pub fn register_conn(&self, direct: mpsc::UnboundedSender<String>) -> u64 {
        let id = self.next_conn.fetch_add(1, Ordering::Relaxed);
        self.clients.lock().unwrap().insert(
            id,
            Client {
                direct,
                kind: ClientKind::Unknown,
                focused: false,
                session_id: None,
                idle: false,
                last_active_at: now_ms(),
                device_id: None,
            },
        );
        id
    }

    pub fn mark_mobile_conn(&self, conn_id: u64, device_id: Option<String>) {
        if let Some(c) = self.clients.lock().unwrap().get_mut(&conn_id) {
            c.kind = ClientKind::Mobile;
            if device_id.is_some() {
                c.device_id = device_id;
            }
            c.last_active_at = now_ms();
        }
    }

    pub fn unregister_conn(&self, conn_id: u64) {
        let was_desktop = {
            let mut clients = self.clients.lock().unwrap();
            clients
                .remove(&conn_id)
                .is_some_and(|c| matches!(c.kind, ClientKind::Desktop | ClientKind::Web))
        };
        if was_desktop {
            self.handoff_pending_to_mobile_if_idle();
        }
    }

    /// Record presence update from a connected client.
    /// Returns `Some(session_id)` if the client is now focused on a session
    /// (so caller/engine dismisses notifications for that session).
    pub fn update_presence(&self, conn_id: u64, msg: &Value) {
        let kind = msg["kind"].as_str().map(ClientKind::parse);
        let focused = msg["focused"].as_bool();
        let idle = msg["idle"].as_bool();
        let idle_secs = msg["idleSecs"].as_u64();
        let session_id = match msg.get("sessionId") {
            Some(Value::String(s)) if !s.is_empty() => Some(Some(s.clone())),
            Some(Value::Null) | Some(Value::String(_)) => Some(None),
            _ => None,
        };
        let device_id = msg["deviceId"].as_str().map(str::to_string);
        let now = now_ms();
        let settings = self.settings();
        let idle_ms = self.effective_desktop_idle_ms(&settings);

        let mut dismiss_sid: Option<String> = None;
        let mut became_idle = false;
        {
            let mut clients = self.clients.lock().unwrap();
            if let Some(c) = clients.get_mut(&conn_id) {
                if let Some(k) = kind {
                    c.kind = k;
                }
                if let Some(f) = focused {
                    c.focused = f;
                }
                if let Some(s) = session_id {
                    c.session_id = s;
                }
                if let Some(d) = device_id {
                    c.device_id = Some(d);
                }
                let prev_idle = c.idle;
                if let Some(i) = idle {
                    c.idle = i;
                    if !i {
                        c.last_active_at = now;
                    } else if let Some(secs) = idle_secs {
                        c.last_active_at = now.saturating_sub(secs * 1000);
                    } else {
                        c.last_active_at = now.saturating_sub(idle_ms);
                    }
                } else if let Some(secs) = idle_secs {
                    c.idle = secs * 1000 >= idle_ms;
                    c.last_active_at = now.saturating_sub(secs * 1000);
                } else if c.focused {
                    c.idle = false;
                    c.last_active_at = now;
                }
                if matches!(c.kind, ClientKind::Desktop | ClientKind::Web) && !prev_idle && c.idle {
                    became_idle = true;
                }
                if c.focused && !c.idle {
                    dismiss_sid = c.session_id.clone();
                }
            }
        }
        if let Some(sid) = dismiss_sid {
            self.dismiss_session(&sid);
        }
        if became_idle {
            self.handoff_pending_to_mobile_if_idle();
        }
    }

    /// Record that the user interacted with a session from `conn_id`.
    pub fn touch_session(&self, conn_id: u64, sid: &str, only_if_mobile: bool) {
        let surface = {
            let mut clients = self.clients.lock().unwrap();
            let Some(c) = clients.get_mut(&conn_id) else { return };
            c.idle = false;
            c.last_active_at = now_ms();
            c.kind.surface()
        };
        if let Some(surface) = surface {
            if only_if_mobile && surface != Surface::Mobile {
                return;
            }
            self.affinity.lock().unwrap().insert(sid.to_string(), surface);
        }
    }

    pub fn forget_session(&self, sid: &str) {
        self.affinity.lock().unwrap().remove(sid);
        self.dismiss_session(sid);
    }

    fn effective_desktop_idle_ms(&self, settings: &NotifySettings) -> u64 {
        std::env::var("YARD_TEST_DESKTOP_IDLE_MS")
            .ok()
            .and_then(|v| v.parse::<u64>().ok())
            .unwrap_or(settings.desktop_idle_secs * 1000)
    }

    fn effective_min_turn_ms(&self, settings: &NotifySettings) -> u64 {
        std::env::var("YARD_TEST_MIN_TURN_MS")
            .ok()
            .and_then(|v| v.parse::<u64>().ok())
            .unwrap_or(settings.min_turn_secs * 1000)
    }

    /// Snapshot of connected clients for pure routing decisions.
    fn snapshot_clients(&self) -> Vec<ClientSnapshot> {
        self.clients
            .lock()
            .unwrap()
            .iter()
            .map(|(conn_id, c)| ClientSnapshot {
                conn_id: *conn_id,
                kind: c.kind,
                focused: c.focused,
                session_id: c.session_id.clone(),
                idle: c.idle,
                last_active_at: c.last_active_at,
            })
            .collect()
    }

    fn has_active_desktop(&self) -> bool {
        let settings = self.settings();
        let idle_ms = self.effective_desktop_idle_ms(&settings);
        let now = now_ms();
        self.clients.lock().unwrap().values().any(|c| {
            matches!(c.kind, ClientKind::Desktop | ClientKind::Web)
                && !c.idle
                && now.saturating_sub(c.last_active_at) < idle_ms
        })
    }

    /// If desktop just went idle or disconnected, push any still-unresolved
    /// blocking notifications to mobile (APNs) so the user doesn't miss them
    /// after walking away from their desk.
    fn handoff_pending_to_mobile_if_idle(&self) {
        if self.has_active_desktop() || !self.apns.can_push() {
            return;
        }
        let to_push: Vec<(String, Value, String)> = {
            let mut active = self.active.lock().unwrap();
            let mut out = Vec::new();
            for note in active.values_mut() {
                if note.blocking && !note.delivered_mobile {
                    note.delivered_mobile = true;
                    out.push((
                        note.collapse_id.clone(),
                        note.apns_payload.clone(),
                        note.interruption_level.clone(),
                    ));
                }
            }
            out
        };
        if to_push.is_empty() {
            return;
        }
        let apns = self.apns.clone();
        tokio::spawn(async move {
            for (collapse_id, payload, level) in to_push {
                apns.send_alert(&collapse_id, &payload, &level).await;
            }
        });
    }

    /// Core notification dispatch. Returns `(desktop_or_ws_count, apns_scheduled)`.
    pub fn emit_note(&self, req: NoteRequest) -> (usize, bool) {
        let settings = self.settings();
        if !req.force && !settings.allows(&req.kind) {
            return (0, false);
        }

        let now = now_ms();
        let affinity = req
            .session_id
            .as_deref()
            .and_then(|sid| self.affinity.lock().unwrap().get(sid).copied());
        let clients = self.snapshot_clients();
        let idle_ms = self.effective_desktop_idle_ms(&settings);
        let can_push = self.apns.can_push();

        let route = if req.force {
            // Test notifications / explicit overrides: hit active desktop AND APNs if configured.
            let desktop_ids = pick_desktop_targets(&clients);
            if !desktop_ids.is_empty() {
                Route::Desktop(desktop_ids)
            } else if can_push || clients.iter().any(|c| c.kind == ClientKind::Mobile) {
                Route::Mobile {
                    ws: clients
                        .iter()
                        .filter(|c| c.kind == ClientKind::Mobile)
                        .map(|c| c.conn_id)
                        .collect(),
                    apns: can_push,
                }
            } else {
                Route::Desktop(Vec::new())
            }
        } else {
            decide_route(
                req.session_id.as_deref(),
                affinity,
                &clients,
                can_push,
                now,
                idle_ms,
            )
        };

        if matches!(route, Route::Suppress) {
            return (0, false);
        }

        let id = format!("n{}", self.next_note.fetch_add(1, Ordering::Relaxed));
        let collapse_id = if req.collapse_id.is_empty() {
            id.clone()
        } else {
            req.collapse_id.clone()
        };
        let has_actions = !req.actions.is_empty();
        let token = if has_actions { random_token() } else { String::new() };

        let mut ws_msg = json!({
            "op": "notify",
            "id": id,
            "collapseId": collapse_id,
            "kind": req.kind,
            "title": clip(&req.title, 120),
            "category": req.category,
            "at": now,
        });
        if let Some(sub) = req.subtitle.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            ws_msg["subtitle"] = json!(clip(sub, 120));
        }
        if let Some(body) = req.body.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            ws_msg["body"] = json!(clip(body, 400));
        }
        if let Some(sid) = req.session_id.as_deref().filter(|s| !s.is_empty()) {
            ws_msg["sessionId"] = json!(sid);
        }
        if let Some(rid) = req.request_id.as_deref().filter(|s| !s.is_empty()) {
            ws_msg["requestId"] = json!(rid);
        }
        if let Some(url) = req.url.as_deref().filter(|s| !s.is_empty()) {
            ws_msg["url"] = json!(url);
        }
        if has_actions {
            ws_msg["actions"] = json!(req.actions);
            ws_msg["actionToken"] = json!(token);
        }

        let badge = self.blocking_count() + usize::from(req.blocking);
        let apns_payload = build_apns_payload(&ws_msg, &req.category, &req.interruption_level, badge);

        let delivered_mobile = matches!(route, Route::Mobile { apns: true, .. })
            || (req.force && can_push);

        let record = ActiveNote {
            id: id.clone(),
            collapse_id: collapse_id.clone(),
            session_id: req.session_id.clone(),
            token: token.clone(),
            target: req.target,
            blocking: req.blocking,
            delivered_mobile,
            apns_payload: apns_payload.clone(),
            interruption_level: req.interruption_level.clone(),
            created_at: now,
        };
        self.store_active(record);

        let text = ws_msg.to_string();
        let mut ws_sent = 0usize;
        let mut apns_sent = false;

        match route {
            Route::Suppress => {}
            Route::Desktop(conn_ids) => {
                let clients = self.clients.lock().unwrap();
                for cid in conn_ids {
                    if let Some(c) = clients.get(&cid) {
                        if c.direct.send(text.clone()).is_ok() {
                            ws_sent += 1;
                        }
                    }
                }
                if req.force && can_push {
                    apns_sent = true;
                    let apns = self.apns.clone();
                    let cid = collapse_id.clone();
                    let level = req.interruption_level.clone();
                    tokio::spawn(async move {
                        apns.send_alert(&cid, &apns_payload, &level).await;
                    });
                }
            }
            Route::Mobile { ws, apns: do_apns } => {
                {
                    let clients = self.clients.lock().unwrap();
                    for cid in ws {
                        if let Some(c) = clients.get(&cid) {
                            if c.direct.send(text.clone()).is_ok() {
                                ws_sent += 1;
                            }
                        }
                    }
                }
                if do_apns {
                    apns_sent = true;
                    let apns = self.apns.clone();
                    let cid = collapse_id.clone();
                    let level = req.interruption_level.clone();
                    tokio::spawn(async move {
                        apns.send_alert(&cid, &apns_payload, &level).await;
                    });
                }
            }
        }

        (ws_sent, apns_sent)
    }

    fn store_active(&self, note: ActiveNote) {
        let mut active = self.active.lock().unwrap();
        let mut tokens = self.tokens.lock().unwrap();
        let now = now_ms();
        // Prune expired entries and replace any previous entry sharing the same collapse_id.
        let mut drop_ids = Vec::new();
        for (k, v) in active.iter() {
            if v.collapse_id == note.collapse_id || now.saturating_sub(v.created_at) > ACTION_TTL_MS {
                drop_ids.push(k.clone());
            }
        }
        for k in drop_ids {
            if let Some(old) = active.remove(&k) {
                if !old.token.is_empty() {
                    tokens.remove(&old.token);
                }
            }
        }
        while active.len() >= MAX_PENDING_ACTIONS {
            let Some(oldest) = active
                .values()
                .min_by_key(|n| n.created_at)
                .map(|n| n.id.clone())
            else {
                break;
            };
            if let Some(old) = active.remove(&oldest) {
                if !old.token.is_empty() {
                    tokens.remove(&old.token);
                }
            }
        }
        if !note.token.is_empty() {
            tokens.insert(note.token.clone(), note.id.clone());
        }
        active.insert(note.id.clone(), note);
    }

    fn blocking_count(&self) -> usize {
        self.active.lock().unwrap().values().filter(|n| n.blocking).count()
    }

    /// Dismiss all notifications matching `collapse_id` across every connected
    /// device and via silent APNs push if any had been pushed to mobile.
    pub fn dismiss_collapse(&self, collapse_id: &str) {
        self.dismiss_matching(|n| n.collapse_id == collapse_id, None);
    }

    /// Dismiss all notifications for `session_id` across every device.
    pub fn dismiss_session(&self, sid: &str) {
        self.dismiss_matching(|n| n.session_id.as_deref() == Some(sid), Some(sid));
    }

    fn dismiss_matching(&self, pred: impl Fn(&ActiveNote) -> bool, session_id: Option<&str>) {
        let mut removed_ids = Vec::new();
        let mut removed_collapse = Vec::new();
        let mut any_mobile = false;
        let remaining_blocking;
        {
            let mut active = self.active.lock().unwrap();
            let mut tokens = self.tokens.lock().unwrap();
            let keys: Vec<String> = active
                .values()
                .filter(|n| pred(n))
                .map(|n| n.id.clone())
                .collect();
            for k in keys {
                if let Some(old) = active.remove(&k) {
                    if !old.token.is_empty() {
                        tokens.remove(&old.token);
                    }
                    if old.delivered_mobile {
                        any_mobile = true;
                    }
                    removed_ids.push(old.id);
                    if !removed_collapse.contains(&old.collapse_id) {
                        removed_collapse.push(old.collapse_id);
                    }
                }
            }
            remaining_blocking = active.values().filter(|n| n.blocking).count();
        }
        if removed_ids.is_empty() {
            return;
        }
        let mut msg = json!({
            "op": "notify.dismiss",
            "ids": removed_ids,
            "collapseIds": removed_collapse,
        });
        if let Some(sid) = session_id {
            msg["sessionId"] = json!(sid);
        }
        let text = msg.to_string();
        for c in self.clients.lock().unwrap().values() {
            let _ = c.direct.send(text.clone());
        }
        if any_mobile && self.apns.can_push() {
            let apns = self.apns.clone();
            tokio::spawn(async move {
                apns.send_dismiss(&removed_collapse, remaining_blocking).await;
            });
        }
    }

    /// Called by `App::emit` whenever a normalized session event is logged.
    pub fn on_event(&self, meta: &Meta, event: &Value, events: &[Value]) {
        match event["type"].as_str() {
            Some("approval_resolved") => {
                if let Some(rid) = event["requestId"].as_str().filter(|s| !s.is_empty()) {
                    self.dismiss_collapse(&format!("approval:{rid}"));
                    self.dismiss_collapse(&format!("slack:{rid}"));
                }
            }
            Some("connector_resolved") => {
                if let Some(rid) = event["requestId"].as_str().filter(|s| !s.is_empty()) {
                    self.dismiss_collapse(&format!("connector:{rid}"));
                }
            }
            Some("approval_request") => {
                // Slack guest access requests emit their own rich notification from slack/places.rs.
                if event["kind"] == "slackAccess" {
                    return;
                }
                let rid = event["requestId"].as_str().unwrap_or("").to_string();
                let place = place_label(meta);
                let title = session_title(meta);
                let collapse_id = if rid.is_empty() {
                    format!("session:{}", meta.id)
                } else {
                    format!("approval:{rid}")
                };

                if event["kind"] == "question" {
                    let questions = event["questions"].as_array();
                    let first_q = questions
                        .and_then(|qs| qs.first())
                        .and_then(|q| q["question"].as_str())
                        .or_else(|| event["title"].as_str())
                        .unwrap_or("Needs your answer");
                    let single_q = questions.map(|qs| qs.len() == 1).unwrap_or(true);
                    let options: Vec<String> = if single_q {
                        questions
                            .and_then(|qs| qs.first())
                            .and_then(|q| q["options"].as_array())
                            .map(|opts| {
                                opts.iter()
                                    .filter_map(|o| o["label"].as_str().map(str::trim))
                                    .filter(|s| !s.is_empty())
                                    .map(str::to_string)
                                    .collect()
                            })
                            .unwrap_or_default()
                    } else {
                        Vec::new()
                    };
                    let mut body = plain_line(first_q, 200);
                    if !options.is_empty() {
                        let preview = options.iter().take(4).cloned().collect::<Vec<_>>().join(" · ");
                        body = format!("{body}\n{preview}");
                    }
                    let mut actions = Vec::new();
                    if single_q {
                        if !options.is_empty() && options.len() <= 2 && options.iter().all(|o| o.chars().count() <= 24) {
                            for (i, label) in options.iter().enumerate() {
                                actions.push(action_btn(&format!("opt:{i}"), label, false));
                            }
                        }
                        actions.push(action_input("reply", "Reply", "Type your answer…"));
                        actions.push(action_btn("skip", "Skip", true));
                    }
                    self.emit_note(NoteRequest {
                        kind: "question".into(),
                        collapse_id,
                        title,
                        subtitle: Some(join_dot("Question", place.as_deref())),
                        body: Some(body),
                        session_id: Some(meta.id.clone()),
                        request_id: (!rid.is_empty()).then_some(rid.clone()),
                        url: None,
                        category: "YARD_QUESTION".into(),
                        actions,
                        target: if single_q && !rid.is_empty() {
                            ActionTarget::Question {
                                sid: meta.id.clone(),
                                request_id: rid,
                                question_text: first_q.to_string(),
                                options,
                            }
                        } else {
                            ActionTarget::None
                        },
                        blocking: true,
                        interruption_level: "time-sensitive".into(),
                        force: false,
                    });
                } else {
                    let what = approval_body(event);
                    let actions = if rid.is_empty() {
                        Vec::new()
                    } else {
                        vec![
                            action_btn("allow", "Allow once", false),
                            action_btn("allow_always", "Allow for session", false),
                            action_btn("deny", "Deny", true),
                        ]
                    };
                    self.emit_note(NoteRequest {
                        kind: "approval".into(),
                        collapse_id,
                        title,
                        subtitle: Some(join_dot("Needs approval", place.as_deref())),
                        body: Some(what),
                        session_id: Some(meta.id.clone()),
                        request_id: (!rid.is_empty()).then_some(rid.clone()),
                        url: None,
                        category: "YARD_APPROVAL".into(),
                        actions,
                        target: if !rid.is_empty() {
                            ActionTarget::Approval {
                                sid: meta.id.clone(),
                                request_id: rid,
                            }
                        } else {
                            ActionTarget::None
                        },
                        blocking: true,
                        interruption_level: "time-sensitive".into(),
                        force: false,
                    });
                }
            }
            Some("connector_request") => {
                if meta.automation.is_some() {
                    return;
                }
                let rid = event["requestId"].as_str().unwrap_or("").to_string();
                let service = event["service"].as_str().unwrap_or("service").to_string();
                let reason = event["reason"].as_str().map(|r| plain_line(r, 200)).filter(|s| !s.is_empty());
                let body = reason.unwrap_or_else(|| format!("Connect {service} so the agent can continue."));
                let actions = if rid.is_empty() {
                    Vec::new()
                } else {
                    vec![action_btn("skip", "Skip", false)]
                };
                self.emit_note(NoteRequest {
                    kind: "connector".into(),
                    collapse_id: format!("connector:{rid}"),
                    title: session_title(meta),
                    subtitle: Some(format!("Needs {service}")),
                    body: Some(body),
                    session_id: Some(meta.id.clone()),
                    request_id: (!rid.is_empty()).then_some(rid.clone()),
                    url: None,
                    category: "YARD_CONNECTOR".into(),
                    actions,
                    target: if !rid.is_empty() {
                        ActionTarget::Connector {
                            sid: meta.id.clone(),
                            request_id: rid,
                            service,
                        }
                    } else {
                        ActionTarget::None
                    },
                    blocking: true,
                    interruption_level: "time-sensitive".into(),
                    force: false,
                });
            }
            Some("turn_completed") => {
                let status = event["status"].as_str().unwrap_or("completed");
                if status == "interrupted" {
                    return;
                }
                let summary = summarize_turn(events);
                let title = session_title(meta);
                if status == "failed" {
                    let sub = match summary.duration_ms {
                        Some(ms) => format!("Failed after {}", format_duration(ms)),
                        None => "Failed".into(),
                    };
                    let body = summary
                        .error
                        .unwrap_or_else(|| "The turn stopped with an error.".into());
                    let mut actions = Vec::new();
                    if summary.last_user_prompt.is_some() {
                        actions.push(action_btn("retry", "Retry", false));
                    }
                    actions.push(action_input("reply", "Reply", "Send a follow-up…"));
                    self.emit_note(NoteRequest {
                        kind: "failed".into(),
                        collapse_id: format!("session:{}", meta.id),
                        title,
                        subtitle: Some(sub),
                        body: Some(body),
                        session_id: Some(meta.id.clone()),
                        request_id: None,
                        url: None,
                        category: "YARD_FAILED".into(),
                        actions,
                        target: ActionTarget::SessionReply {
                            sid: meta.id.clone(),
                            retry_prompt: summary.last_user_prompt,
                        },
                        blocking: false,
                        interruption_level: "active".into(),
                        force: false,
                    });
                    return;
                }

                // Completed turn: skip routine automation runs.
                if meta.automation.is_some() {
                    return;
                }
                let settings = self.settings();
                let min_ms = self.effective_min_turn_ms(&settings);
                let affinity = self.affinity.lock().unwrap().get(&meta.id).copied();
                // On desktop, ignore quick turns (< min_turn_secs) so the user isn't nagged.
                // When working from mobile, even a shorter turn is worth pushing once backgrounded.
                if affinity != Some(Surface::Mobile) {
                    if let Some(ms) = summary.duration_ms {
                        if ms < min_ms {
                            return;
                        }
                    }
                }
                let head = match summary.duration_ms {
                    Some(ms) => format!("Done in {}", format_duration(ms)),
                    None => "Done".into(),
                };
                let files_note = match summary.files_changed {
                    0 => None,
                    1 => Some("1 file changed".to_string()),
                    n => Some(format!("{n} files changed")),
                };
                let subtitle = join_dot(&head, files_note.as_deref());
                let body = summary.answer.unwrap_or_else(|| "Turn finished.".into());
                self.emit_note(NoteRequest {
                    kind: "finished".into(),
                    collapse_id: format!("session:{}", meta.id),
                    title,
                    subtitle: Some(subtitle),
                    body: Some(body),
                    session_id: Some(meta.id.clone()),
                    request_id: None,
                    url: None,
                    category: "YARD_REPLY".into(),
                    actions: vec![action_input("reply", "Reply", "Send a follow-up…")],
                    target: ActionTarget::SessionReply {
                        sid: meta.id.clone(),
                        retry_prompt: None,
                    },
                    blocking: false,
                    interruption_level: "active".into(),
                    force: false,
                });
            }
            Some("fatal") => {
                let err = event["message"]
                    .as_str()
                    .map(|m| plain_line(m, 220))
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| "Session stopped with a fatal error.".into());
                self.emit_note(NoteRequest {
                    kind: "failed".into(),
                    collapse_id: format!("session:{}", meta.id),
                    title: session_title(meta),
                    subtitle: Some("Failed".into()),
                    body: Some(err),
                    session_id: Some(meta.id.clone()),
                    request_id: None,
                    url: None,
                    category: "YARD_FAILED".into(),
                    actions: vec![action_input("reply", "Reply", "Send a message…")],
                    target: ActionTarget::SessionReply {
                        sid: meta.id.clone(),
                        retry_prompt: None,
                    },
                    blocking: false,
                    interruption_level: "active".into(),
                    force: false,
                });
            }
            _ => {}
        }
    }

    pub fn notify_agent_owner(&self, agent_name: &str, sid: &str, message: &str) -> (usize, bool) {
        self.emit_note(NoteRequest {
            kind: "notify_owner".into(),
            collapse_id: format!("agent:{sid}"),
            title: format!("{agent_name} needs you"),
            subtitle: None,
            body: Some(plain_line(message, 280)),
            session_id: Some(sid.to_string()),
            request_id: None,
            url: None,
            category: "YARD_REPLY".into(),
            actions: vec![action_input("reply", "Reply", &format!("Reply to {agent_name}…"))],
            target: ActionTarget::SessionReply {
                sid: sid.to_string(),
                retry_prompt: None,
            },
            blocking: true,
            interruption_level: "time-sensitive".into(),
            force: false,
        })
    }

    pub fn notify_slack_access(
        &self,
        agent_name: &str,
        sid: &str,
        request_id: &str,
        person_name: &str,
        channel_name: &str,
        request_text: &str,
    ) {
        let where_text = if channel_name.is_empty() {
            person_name.to_string()
        } else {
            format!("{person_name} in {channel_name}")
        };
        let body = plain_line(request_text, 240);
        let body = if body.is_empty() {
            format!("Request from {person_name}")
        } else {
            body
        };
        self.emit_note(NoteRequest {
            kind: "slack_access".into(),
            collapse_id: format!("slack:{request_id}"),
            title: format!("{agent_name} · Slack approval"),
            subtitle: Some(where_text),
            body: Some(body),
            session_id: Some(sid.to_string()),
            request_id: Some(request_id.to_string()),
            url: None,
            category: "YARD_SLACK_ACCESS".into(),
            actions: vec![
                action_btn("allow", "Approve", false),
                action_btn("deny", "Deny", true),
            ],
            target: ActionTarget::SlackAccess {
                sid: sid.to_string(),
                request_id: request_id.to_string(),
            },
            blocking: true,
            interruption_level: "time-sensitive".into(),
            force: false,
        });
    }

    pub fn notify_overload(&self, host_name: &str, subtitle: &str, body: &str, sid: Option<&str>) {
        self.emit_note(NoteRequest {
            kind: "overload".into(),
            collapse_id: format!("pressure:{host_name}"),
            title: format!("{host_name} is overloaded"),
            subtitle: Some(subtitle.to_string()),
            body: Some(body.to_string()),
            session_id: sid.map(str::to_string),
            request_id: None,
            url: None,
            category: "YARD_INFO".into(),
            actions: Vec::new(),
            target: ActionTarget::None,
            blocking: false,
            interruption_level: "time-sensitive".into(),
            force: false,
        });
    }

    pub fn notify_manual(&self, msg: &Value) -> Result<(usize, bool)> {
        let title = msg["title"]
            .as_str()
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .context("missing `title`")?;
        let url = match msg["url"].as_str().filter(|u| !u.is_empty()) {
            Some(u) => {
                if !(u.starts_with("https://") || u.starts_with("http://")) {
                    bail!("`url` must be an http(s) link");
                }
                Some(u.to_string())
            }
            None => None,
        };
        let sid = msg["sessionId"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let subtitle = msg["subtitle"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let body = msg["body"]
            .as_str()
            .map(str::trim)
            .filter(|b| !b.is_empty())
            .map(str::to_string);
        let collapse_id = msg["collapseId"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .or_else(|| sid.as_ref().map(|s| format!("session:{s}")))
            .unwrap_or_default();
        let force = msg["test"] == true;
        Ok(self.emit_note(NoteRequest {
            kind: "manual".into(),
            collapse_id,
            title: title.to_string(),
            subtitle,
            body,
            session_id: sid,
            request_id: None,
            url,
            category: "YARD_INFO".into(),
            actions: Vec::new(),
            target: ActionTarget::None,
            blocking: false,
            interruption_level: "active".into(),
            force,
        }))
    }

    fn lookup_action(&self, token: &str) -> Option<ActiveNote> {
        let tokens = self.tokens.lock().unwrap();
        let id = tokens.get(token)?;
        self.active.lock().unwrap().get(id).cloned()
    }
}

pub struct NoteRequest {
    pub kind: String,
    pub collapse_id: String,
    pub title: String,
    pub subtitle: Option<String>,
    pub body: Option<String>,
    pub session_id: Option<String>,
    pub request_id: Option<String>,
    pub url: Option<String>,
    pub category: String,
    pub actions: Vec<Value>,
    pub target: ActionTarget,
    pub blocking: bool,
    pub interruption_level: String,
    pub force: bool,
}

fn action_btn(id: &str, label: &str, destructive: bool) -> Value {
    let mut v = json!({ "id": id, "label": label });
    if destructive {
        v["destructive"] = json!(true);
    }
    v
}

fn action_input(id: &str, label: &str, placeholder: &str) -> Value {
    json!({ "id": id, "label": label, "input": true, "placeholder": placeholder })
}

/// Rewrite a client's presence message for a specific remote host pipe:
/// strip `<host>~` when viewing a session on that host, or clear `sessionId`
/// when viewing a session on a different host.
pub fn relay_presence_for_host(host: &str, msg: &Value) -> Value {
    let mut out = msg.clone();
    if let Some(obj) = out.as_object_mut() {
        let sid = obj
            .get("sessionId")
            .and_then(Value::as_str)
            .and_then(|s| s.split_once(crate::remote::SEP))
            .filter(|(h, _)| *h == host)
            .map(|(_, rest)| Value::String(rest.to_string()))
            .unwrap_or(Value::Null);
        obj.insert("sessionId".into(), sid);
    }
    out
}

/// Pure routing function, thoroughly unit tested.
fn decide_route(
    session_id: Option<&str>,
    affinity: Option<Surface>,
    clients: &[ClientSnapshot],
    can_push_mobile: bool,
    now: u64,
    desktop_idle_ms: u64,
) -> Route {
    // 1. Suppress everywhere if any focused client is already looking at this session.
    if let Some(sid) = session_id {
        if clients
            .iter()
            .any(|c| c.focused && !c.idle && c.session_id.as_deref() == Some(sid))
        {
            return Route::Suppress;
        }
    }

    let mobile_ws: Vec<u64> = clients
        .iter()
        .filter(|c| c.kind == ClientKind::Mobile)
        .map(|c| c.conn_id)
        .collect();
    let mobile_foreground = clients
        .iter()
        .any(|c| c.kind == ClientKind::Mobile && c.focused);
    let has_mobile = !mobile_ws.is_empty() || can_push_mobile;

    // 2. Session being worked on from mobile -> mobile only (never buzz desktop).
    if affinity == Some(Surface::Mobile) && has_mobile {
        return Route::Mobile {
            ws: mobile_ws,
            apns: can_push_mobile && !mobile_foreground,
        };
    }

    // 3. Desktop active? -> desktop only (never buzz mobile).
    let any_typed_desktop = clients
        .iter()
        .any(|c| matches!(c.kind, ClientKind::Desktop | ClientKind::Web));
    let desktop_active = clients.iter().any(|c| {
        matches!(c.kind, ClientKind::Desktop | ClientKind::Web)
            && !c.idle
            && now.saturating_sub(c.last_active_at) < desktop_idle_ms
    });

    if desktop_active {
        return Route::Desktop(pick_desktop_targets(clients));
    }

    // 4. Desktop is idle or disconnected -> push to mobile if available.
    if has_mobile && (any_typed_desktop || !clients.iter().any(|c| c.kind == ClientKind::Unknown)) {
        return Route::Mobile {
            ws: mobile_ws,
            apns: can_push_mobile && !mobile_foreground,
        };
    }

    // 5. Fallback: no mobile device available, or legacy/test clients without presence.
    Route::Desktop(pick_desktop_targets(clients))
}

/// Deduplicate desktop sockets: if the native desktop app is connected,
/// prefer it over open browser tabs so a Mac user never gets doubled banners.
/// Unannounced sockets (`Unknown`, used by CLI / tests) always receive copies.
fn pick_desktop_targets(clients: &[ClientSnapshot]) -> Vec<u64> {
    let unknown: Vec<u64> = clients
        .iter()
        .filter(|c| c.kind == ClientKind::Unknown)
        .map(|c| c.conn_id)
        .collect();
    let desktops: Vec<u64> = clients
        .iter()
        .filter(|c| c.kind == ClientKind::Desktop)
        .map(|c| c.conn_id)
        .collect();
    if !desktops.is_empty() {
        let mut out = desktops;
        out.extend(unknown);
        return out;
    }
    // Multiple browser tabs open: pick focused tab, else most recently active tab.
    let best_web = clients
        .iter()
        .filter(|c| c.kind == ClientKind::Web)
        .max_by_key(|c| (c.focused, !c.idle, c.last_active_at))
        .map(|c| c.conn_id);
    let mut out = unknown;
    if let Some(w) = best_web {
        out.push(w);
    }
    out
}

/// Execute an inline notification action (from WS `notify.action` or HTTP `POST /api/notify/action`).
pub async fn execute_action(
    app: &Arc<App>,
    token: &str,
    action: &str,
    text: Option<&str>,
) -> Result<Value> {
    let note = app
        .notify
        .lookup_action(token)
        .ok_or_else(|| anyhow!("This notification is already resolved or expired."))?;
    let action = action.trim();
    let reply_text = text.map(str::trim).filter(|s| !s.is_empty());

    match &note.target {
        ActionTarget::Approval { sid, request_id } => {
            let decision = match action {
                "allow" | "allow_always" | "deny" => action,
                _ => bail!("unsupported approval action `{action}`"),
            };
            let meta = app.meta(sid).context("no such session")?;
            match meta.engine.as_str() {
                "codex" => crate::codex::approve(app, sid, request_id, decision, None).await?,
                "opencode" | "grok" | "gemini" => crate::acp::approve(app, sid, request_id, decision).await?,
                _ => crate::claude::approve(app, sid, request_id, decision, None)?,
            }
        }
        ActionTarget::Question {
            sid,
            request_id,
            question_text,
            options,
        } => {
            let meta = app.meta(sid).context("no such session")?;
            let (decision, answers) = if action == "skip" || action == "deny" {
                ("deny", None)
            } else if let Some(idx) = action.strip_prefix("opt:").and_then(|s| s.parse::<usize>().ok()) {
                let label = options.get(idx).context("unknown option")?;
                ("allow", Some(json!({ question_text: label })))
            } else if action == "reply" {
                let answer = reply_text.context("answer text is empty")?;
                ("allow", Some(json!({ question_text: answer })))
            } else {
                bail!("unsupported question action `{action}`");
            };
            match meta.engine.as_str() {
                "codex" => crate::codex::approve(app, sid, request_id, decision, answers.as_ref()).await?,
                "opencode" | "grok" | "gemini" => crate::acp::approve(app, sid, request_id, decision).await?,
                _ => crate::claude::approve(app, sid, request_id, decision, answers.as_ref())?,
            }
        }
        ActionTarget::SessionReply { sid, retry_prompt } => {
            let message = match action {
                "reply" => reply_text.context("reply text is empty")?.to_string(),
                "retry" => retry_prompt
                    .clone()
                    .filter(|s| !s.trim().is_empty())
                    .context("nothing to retry")?,
                _ => bail!("unsupported reply action `{action}`"),
            };
            let next = crate::sessions::take_message(app, sid, &message, &[], None)?;
            if !matches!(next, crate::sessions::Taken::Done) {
                let (app_c, sid_c) = (app.clone(), sid.clone());
                tokio::spawn(async move { crate::sessions::follow_up(&app_c, &sid_c, next).await });
            }
        }
        ActionTarget::SlackAccess { sid, request_id } => {
            let decision = match action {
                "allow" | "deny" => action,
                _ => bail!("unsupported Slack approval action `{action}`"),
            };
            let msg = json!({ "op": "session.approve", "sessionId": sid, "requestId": request_id, "decision": decision });
            crate::slack::approve_access(app, &msg).await?;
        }
        ActionTarget::Connector {
            sid,
            request_id,
            service,
        } => {
            if action != "skip" {
                bail!("unsupported connector action `{action}`");
            }
            let msg = json!({
                "op": "connector.resolve",
                "sessionId": sid,
                "requestId": request_id,
                "service": service,
                "outcome": "skipped",
            });
            if let Some(next) = crate::agent_tools::resolve_connector(app, &msg)? {
                if !matches!(next, crate::sessions::Taken::Done) {
                    let (app_c, sid_c) = (app.clone(), sid.clone());
                    tokio::spawn(async move { crate::sessions::follow_up(&app_c, &sid_c, next).await });
                }
            }
        }
        ActionTarget::None => bail!("this notification has no inline action"),
    }

    app.notify.dismiss_collapse(&note.collapse_id);
    Ok(json!({
        "ok": true,
        "id": note.id,
        "collapseId": note.collapse_id,
        "sessionId": note.session_id,
    }))
}

/// Fast HTTP endpoint for background iOS notification actions (`POST /api/notify/action`).
/// Enforces the same `Origin` check as `/ws` plus the opaque per-notification action token.
pub async fn http_action(
    headers: HeaderMap,
    State(app): State<Arc<App>>,
    Json(body): Json<Value>,
) -> impl IntoResponse {
    if !crate::ws::origin_ok(&headers, app.port) {
        return (StatusCode::FORBIDDEN, Json(json!({ "ok": false, "error": "origin not allowed" })));
    }
    let Some(token) = body["token"].as_str().filter(|s| !s.is_empty()) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "error": "missing `token`" })));
    };
    let Some(action) = body["action"].as_str().filter(|s| !s.is_empty()) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "error": "missing `action`" })));
    };
    let text = body["text"].as_str();
    match execute_action(&app, token, action, text).await {
        Ok(res) => (StatusCode::OK, Json(res)),
        Err(e) => {
            let msg = format!("{e:#}");
            let status = if msg.contains("already resolved or expired") {
                StatusCode::GONE
            } else {
                StatusCode::BAD_REQUEST
            };
            (status, Json(json!({ "ok": false, "error": msg })))
        }
    }
}

fn build_apns_payload(ws_msg: &Value, category: &str, interruption_level: &str, badge: usize) -> Value {
    let mut alert = json!({
        "title": ws_msg["title"],
    });
    if let Some(sub) = ws_msg["subtitle"].as_str() {
        alert["subtitle"] = json!(sub);
    }
    if let Some(body) = ws_msg["body"].as_str() {
        alert["body"] = json!(body);
    }
    let mut aps = json!({
        "alert": alert,
        "sound": "default",
        "category": category,
        "interruption-level": interruption_level,
        "badge": badge,
    });
    if let Some(sid) = ws_msg["sessionId"].as_str() {
        aps["thread-id"] = json!(sid);
    }
    let mut yard = json!({
        "id": ws_msg["id"],
        "collapseId": ws_msg["collapseId"],
        "kind": ws_msg["kind"],
    });
    for key in ["sessionId", "requestId", "actionToken", "url", "actions"] {
        if !ws_msg[key].is_null() {
            yard[key] = ws_msg[key].clone();
        }
    }
    json!({
        "aps": aps,
        "yard": yard,
    })
}

struct TurnSummary {
    duration_ms: Option<u64>,
    answer: Option<String>,
    error: Option<String>,
    files_changed: usize,
    last_user_prompt: Option<String>,
}

fn summarize_turn(events: &[Value]) -> TurnSummary {
    let start_idx = events
        .iter()
        .rposition(|e| e["type"] == "turn_started")
        .unwrap_or(0);
    let slice = &events[start_idx..];

    let started_at = slice.first().and_then(|e| e["at"].as_u64());
    let ended_at = slice
        .iter()
        .rev()
        .find(|e| e["type"] == "turn_completed")
        .and_then(|e| e["at"].as_u64());

    let mut wait_ms = 0u64;
    let mut pending_approval_at: Option<u64> = None;
    let mut answer: Option<String> = None;
    let mut error: Option<String> = None;
    let mut changed_paths: HashSet<String> = HashSet::new();

    for ev in slice {
        match ev["type"].as_str() {
            Some("approval_request") => {
                if pending_approval_at.is_none() {
                    pending_approval_at = ev["at"].as_u64();
                }
            }
            Some("approval_resolved") => {
                if let (Some(a), Some(b)) = (pending_approval_at.take(), ev["at"].as_u64()) {
                    wait_ms = wait_ms.saturating_add(b.saturating_sub(a));
                }
            }
            Some("assistant_message") => {
                if let Some(t) = ev["text"].as_str() {
                    let clean = plain_line(t, 220);
                    if !clean.is_empty() {
                        answer = Some(clean);
                    }
                }
            }
            Some("error") => {
                if let Some(m) = ev["message"].as_str() {
                    let clean = plain_line(m, 220);
                    if !clean.is_empty() {
                        error = Some(clean);
                    }
                }
            }
            Some("file_change") => {
                if let Some(files) = ev["files"].as_array() {
                    for f in files {
                        if let Some(p) = f["path"].as_str() {
                            changed_paths.insert(p.to_string());
                        }
                    }
                } else if let Some(p) = ev["path"].as_str() {
                    changed_paths.insert(p.to_string());
                }
            }
            _ => {}
        }
    }

    let duration_ms = match (started_at, ended_at) {
        (Some(a), Some(b)) => Some(b.saturating_sub(a).saturating_sub(wait_ms)),
        _ => None,
    };

    let last_user_prompt = events[..=start_idx.min(events.len().saturating_sub(1))]
        .iter()
        .rev()
        .find(|e| e["type"] == "user_message")
        .and_then(|e| e["text"].as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    TurnSummary {
        duration_ms,
        answer,
        error,
        files_changed: changed_paths.len(),
        last_user_prompt,
    }
}

fn session_title(meta: &Meta) -> String {
    let t = meta.title.trim();
    if t.is_empty() { "Switchyard".into() } else { t.to_string() }
}

fn place_label(meta: &Meta) -> Option<String> {
    let folder = Path::new(&meta.cwd)
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|s| !s.is_empty());
    match (folder, meta.branch.as_deref().filter(|b| !b.is_empty())) {
        (Some(f), Some(b)) => Some(format!("{f} · {b}")),
        (Some(f), None) => Some(f.to_string()),
        (None, Some(b)) => Some(b.to_string()),
        (None, None) => None,
    }
}

fn approval_body(event: &Value) -> String {
    let title = event["title"].as_str().unwrap_or("").trim();
    let detail = event["detail"].as_str().unwrap_or("").trim();
    let combined = match (title.is_empty(), detail.is_empty()) {
        (false, false) if detail.contains(title) => detail.to_string(),
        (false, false) => format!("{title}: {detail}"),
        (false, true) => title.to_string(),
        (true, false) => detail.to_string(),
        (true, true) => "Review and approve this action.".to_string(),
    };
    plain_line(&combined, 240)
}

fn join_dot(head: &str, rest: Option<&str>) -> String {
    match rest.map(str::trim).filter(|s| !s.is_empty()) {
        Some(r) => format!("{head} · {r}"),
        None => head.to_string(),
    }
}

/// Convert untrusted markdown/agent text into one crisp plain line for a banner.
pub fn plain_line(text: &str, max: usize) -> String {
    let mut out = String::new();
    let mut in_code = false;
    for raw in text.lines() {
        let mut line = raw.trim();
        if line.starts_with("```") {
            in_code = !in_code;
            continue;
        }
        if in_code {
            continue;
        }
        // Strip heading, blockquote, or list prefixes.
        line = line.trim_start_matches('#').trim_start();
        if let Some(rest) = line.strip_prefix("> ") {
            line = rest;
        }
        if let Some(rest) = line
            .strip_prefix("- ")
            .or_else(|| line.strip_prefix("* "))
            .or_else(|| line.strip_prefix("+ "))
        {
            line = rest;
        }
        let cleaned = strip_inline_md(line);
        let cleaned = cleaned.trim();
        if cleaned.is_empty() {
            continue;
        }
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(cleaned);
        if out.chars().count() > max + 20 {
            break;
        }
    }
    let collapsed: String = out.split_whitespace().collect::<Vec<_>>().join(" ");
    clip(&collapsed, max)
}

fn strip_inline_md(s: &str) -> String {
    let mut text = s.to_string();
    // [label](url) -> label
    let mut from = 0;
    while let Some(open) = text[from..].find('[').map(|i| from + i) {
        let Some(end) = text[open..].find(']').map(|i| open + i) else { break };
        if !text[end..].starts_with("](") {
            from = open + 1;
            continue;
        }
        let Some(close) = text[end..].find(')').map(|i| end + i) else { break };
        let bang = open > 0 && text.as_bytes()[open - 1] == b'!';
        let start = if bang { open - 1 } else { open };
        text = format!("{}{}{}", &text[..start], &text[open + 1..end], &text[close + 1..]);
        from = start;
    }
    text.replace(['*', '_', '`', '~'], "")
}

pub fn format_duration(ms: u64) -> String {
    let secs = (ms + 500) / 1000;
    if secs < 60 {
        return format!("{secs}s");
    }
    let mins = secs / 60;
    let rem = secs % 60;
    if mins < 60 {
        return if rem == 0 { format!("{mins}m") } else { format!("{mins}m {rem}s") };
    }
    let hrs = mins / 60;
    let rem_m = mins % 60;
    if rem_m == 0 { format!("{hrs}h") } else { format!("{hrs}h {rem_m}m") }
}

fn clip(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_string();
    }
    let cut: String = text.chars().take(max.saturating_sub(1)).collect();
    format!("{}…", cut.trim_end())
}

fn random_token() -> String {
    let mut buf = [0u8; 16];
    let _ = ring::rand::SystemRandom::new().fill(&mut buf);
    buf.iter().map(|b| format!("{b:02x}")).collect()
}

fn save_settings(data: &Path, settings: &NotifySettings) -> Result<()> {
    std::fs::create_dir_all(data)?;
    let tmp = data.join("notify.json.tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(settings)?)?;
    std::fs::rename(tmp, data.join("notify.json"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn client(id: u64, kind: ClientKind, focused: bool, session_id: Option<&str>, idle: bool, last_active_at: u64) -> ClientSnapshot {
        ClientSnapshot {
            conn_id: id,
            kind,
            focused,
            session_id: session_id.map(str::to_string),
            idle,
            last_active_at,
        }
    }

    #[test]
    fn suppresses_when_any_focused_device_is_viewing_the_session() {
        let now = 1_000_000;
        let clients = vec![
            client(1, ClientKind::Desktop, true, Some("s1"), false, now),
            client(2, ClientKind::Mobile, false, None, false, now),
        ];
        assert_eq!(decide_route(Some("s1"), Some(Surface::Desktop), &clients, true, now, 300_000), Route::Suppress);
        assert_eq!(decide_route(Some("s1"), Some(Surface::Mobile), &clients, true, now, 300_000), Route::Suppress);
    }

    #[test]
    fn active_desktop_wins_over_mobile_for_desktop_sessions() {
        let now = 1_000_000;
        let clients = vec![
            client(1, ClientKind::Desktop, false, Some("s2"), false, now - 10_000),
            client(2, ClientKind::Web, false, None, false, now - 5_000),
        ];
        // Native desktop app wins; browser tab does not duplicate; mobile APNs is NOT called.
        assert_eq!(
            decide_route(Some("s1"), Some(Surface::Desktop), &clients, true, now, 300_000),
            Route::Desktop(vec![1])
        );
    }

    #[test]
    fn mobile_affinity_routes_to_mobile_even_when_desktop_is_active() {
        let now = 1_000_000;
        let clients = vec![client(1, ClientKind::Desktop, true, Some("other"), false, now)];
        assert_eq!(
            decide_route(Some("s1"), Some(Surface::Mobile), &clients, true, now, 300_000),
            Route::Mobile { ws: vec![], apns: true }
        );
    }

    #[test]
    fn idle_or_disconnected_desktop_routes_to_mobile_apns() {
        let now = 1_000_000;
        // Desktop idle for > 5 min.
        let idle_clients = vec![client(1, ClientKind::Desktop, false, None, true, now - 400_000)];
        assert_eq!(
            decide_route(Some("s1"), Some(Surface::Desktop), &idle_clients, true, now, 300_000),
            Route::Mobile { ws: vec![], apns: true }
        );
        // Desktop completely disconnected.
        assert_eq!(
            decide_route(Some("s1"), Some(Surface::Desktop), &[], true, now, 300_000),
            Route::Mobile { ws: vec![], apns: true }
        );
        // If no mobile push is registered, falls back to desktop so user isn't left blind.
        assert_eq!(
            decide_route(Some("s1"), Some(Surface::Desktop), &idle_clients, false, now, 300_000),
            Route::Desktop(vec![1])
        );
    }

    #[test]
    fn multiple_browser_tabs_do_not_duplicate_notifications() {
        let now = 1_000_000;
        let clients = vec![
            client(10, ClientKind::Web, false, None, false, now - 20_000),
            client(11, ClientKind::Web, false, None, false, now - 2_000),
        ];
        assert_eq!(
            decide_route(Some("s1"), None, &clients, true, now, 300_000),
            Route::Desktop(vec![11])
        );
    }

    #[test]
    fn plain_line_strips_markdown_and_clips_cleanly() {
        let md = "### Summary\n\n- Fixed **[bug](https://example.com)** in `ws.rs`\n```rust\nlet x = 1;\n```\nReady to ship.";
        assert_eq!(plain_line(md, 160), "Summary Fixed bug in ws.rs Ready to ship.");
    }

    #[test]
    fn turn_summary_subtracts_approval_wait_time_and_counts_files() {
        let events = vec![
            json!({ "type": "user_message", "text": "Fix the bug" }),
            json!({ "type": "turn_started", "at": 1_000 }),
            json!({ "type": "approval_request", "at": 20_000 }),
            json!({ "type": "approval_resolved", "at": 120_000 }),
            json!({ "type": "file_change", "files": [{ "path": "a.rs" }, { "path": "b.rs" }] }),
            json!({ "type": "assistant_message", "text": "Fixed both files." }),
            json!({ "type": "turn_completed", "status": "completed", "at": 140_000 }),
        ];
        let s = summarize_turn(&events);
        assert_eq!(s.duration_ms, Some(39_000));
        assert_eq!(s.files_changed, 2);
        assert_eq!(s.answer.as_deref(), Some("Fixed both files."));
        assert_eq!(s.last_user_prompt.as_deref(), Some("Fix the bug"));
    }
}
