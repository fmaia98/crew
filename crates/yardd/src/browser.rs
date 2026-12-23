//! The host's browser: one Chromium with a profile of its own, shared by the
//! agents and the owner. The owner signs in to sites on the Browser page;
//! agents then work in that signed-in browser and never see a password.
//!
//! Everyone reaches it through one WebSocket, `/browser/cdp`, that passes
//! Chrome DevTools Protocol messages on. The first connection starts Chromium,
//! so a session that never browses costs nothing. Two kinds of caller get in:
//! our own page (the `Origin` check of `/ws`; it can already run commands
//! here), and a local process with the key, which is what a session's
//! Playwright MCP server is given (`launch`).
//!
//! It is an MCP server of its own, not one of Crew's tools: those run unasked,
//! while what is done in a signed-in browser must go through the session's
//! permission mode. Mates and automations get it only when their connector
//! list names it (`scope`).

use std::{
    net::SocketAddr,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{
        atomic::{AtomicU64, AtomicUsize, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};

use anyhow::{bail, Context, Result};
use axum::{
    extract::{
        ws::{CloseFrame, Message, WebSocket, WebSocketUpgrade},
        ConnectInfo, Query, State,
    },
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio_tungstenite::tungstenite::{protocol::WebSocketConfig, Message as Cdp};

use crate::{agent_tools::Launch, state::App};

/// The MCP server's name, as engines and connector lists show it.
pub const SERVER: &str = "crew-browser";

type Socket = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

pub struct Browser {
    profile: PathBuf,
    key: String,
    /// `ws://<loopback>/browser/cdp`, or none when yardd is not on loopback.
    url: Mutex<Option<String>>,
    /// One start at a time.
    starting: tokio::sync::Mutex<()>,
    open: AtomicUsize,
    /// Counts connections, so an idle timer knows whether one came since.
    seen: AtomicU64,
}

impl Browser {
    pub fn new(data: &Path) -> Browser {
        Browser {
            key: saved_key(&data.join("browser.key")),
            profile: data.join("browser"),
            url: Mutex::new(None),
            starting: Default::default(),
            open: AtomicUsize::new(0),
            seen: AtomicU64::new(0),
        }
    }

    pub fn set_url(&self, url: Option<String>) {
        *self.url.lock().unwrap() = url;
    }

    /// Connect to the running Chromium, or start it. One left by an earlier
    /// yardd is used as it is: it holds the profile, and the agents' pages.
    async fn connect(&self) -> Result<Socket> {
        let _one = self.starting.lock().await;
        if let Ok(socket) = self.dial().await {
            return Ok(socket);
        }
        let program = chromium().context("No browser is installed on this machine")?;
        std::fs::create_dir_all(&self.profile)?;
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&self.profile, std::fs::Permissions::from_mode(0o700))?;
        }
        // Nobody answers on it, so its lock is stale: a replaced container
        // leaves one that names a process of the old container.
        for stale in ["DevToolsActivePort", "SingletonLock", "SingletonCookie", "SingletonSocket"] {
            let _ = std::fs::remove_file(self.profile.join(stale));
        }
        let mut cmd = tokio::process::Command::new(program);
        cmd.arg(format!("--user-data-dir={}", self.profile.display()))
            .args(["--headless=new", "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check", "--window-size=1280,800"])
            // Such as --no-sandbox, in a container that has no namespaces to give.
            .args(std::env::var("YARD_BROWSER_ARGS").unwrap_or_default().split_whitespace())
            .arg("about:blank")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        let mut child = cmd.spawn().context("Could not start the browser")?;
        for _ in 0..150 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            if let Ok(socket) = self.dial().await {
                // Reap it whenever it ends.
                tokio::spawn(async move { child.wait().await });
                return Ok(socket);
            }
            if let Some(status) = child.try_wait()? {
                bail!("The browser stopped at once ({status})");
            }
        }
        let _ = child.kill().await;
        bail!("The browser did not start within 15 s")
    }

    async fn dial(&self) -> Result<Socket> {
        let text = std::fs::read_to_string(self.profile.join("DevToolsActivePort"))?;
        let (port, path) = text.trim().split_once('\n').context("no DevTools address yet")?;
        let port: u16 = port.trim().parse()?;
        // Screenshots and page snapshots are far over the default limits.
        let config = WebSocketConfig { max_message_size: None, max_frame_size: None, ..Default::default() };
        let url = format!("ws://127.0.0.1:{port}{}", path.trim());
        let dial = tokio_tungstenite::connect_async_with_config(url, Some(config), true);
        Ok(tokio::time::timeout(Duration::from_secs(5), dial).await??.0)
    }

    /// Ask Chromium to close, which saves its cookies.
    async fn close(&self) {
        let _one = self.starting.lock().await;
        if self.open.load(Ordering::SeqCst) > 0 {
            return;
        }
        if let Ok(mut socket) = self.dial().await {
            let _ = socket.send(Cdp::Text(json!({ "id": 1, "method": "Browser.close" }).to_string())).await;
            let _ = tokio::time::timeout(Duration::from_secs(5), async { while let Some(Ok(_)) = socket.next().await {} }).await;
        }
    }
}

/// The key outlives yardd: engines the keeper holds go on using theirs.
fn saved_key(file: &Path) -> String {
    if let Some(key) = std::fs::read_to_string(file).ok().filter(|k| k.len() == 64) {
        return key;
    }
    use std::{io::Write, os::unix::fs::OpenOptionsExt};
    let key = crate::agent_tools::random_key();
    let _ = std::fs::remove_file(file);
    let saved = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(file).and_then(|mut f| f.write_all(key.as_bytes()));
    if let Err(e) = saved {
        eprintln!("yardd: could not save the browser key: {e}");
    }
    key
}

/// How long Chromium stays up with nobody connected.
fn idle_after() -> Duration {
    Duration::from_millis(std::env::var("YARD_BROWSER_IDLE_MS").ok().and_then(|v| v.parse().ok()).unwrap_or(10 * 60 * 1000))
}

fn on_path(name: &str) -> Option<PathBuf> {
    std::env::split_paths(&std::env::var_os("PATH")?).map(|dir| dir.join(name)).find(|p| p.is_file())
}

fn chromium() -> Option<PathBuf> {
    if let Some(set) = std::env::var_os("YARD_BROWSER").filter(|v| !v.is_empty()) {
        return Some(PathBuf::from(set)).filter(|p| p.is_file());
    }
    const APPS: [&str; 2] = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium"];
    ["chromium", "chromium-browser", "google-chrome", "google-chrome-stable"]
        .into_iter()
        .find_map(on_path)
        .or_else(|| APPS.iter().map(PathBuf::from).find(|p| p.is_file()))
}

/// What the app shows about it: the owner's view needs only Chromium, the
/// agents also the MCP server.
pub fn status() -> Value {
    json!({ "installed": chromium().is_some(), "tools": on_path("playwright-mcp").is_some() })
}

/// The MCP server a session's engine launches, or none: not installed, a
/// private thread, or a mate or automation whose list leaves it out.
pub fn launch(app: &App, sid: &str) -> Option<Launch> {
    if !crate::agent_tools::served(app, sid) || crate::scope::of_session(app, sid).is_some_and(|s| !s.allows(SERVER)) {
        return None;
    }
    let url = app.browser.url.lock().unwrap().clone()?;
    chromium()?;
    Some(Launch {
        command: on_path("playwright-mcp")?.to_string_lossy().into_owned(),
        args: vec![],
        // In the environment, not the arguments: those show in `ps`.
        env: vec![("PLAYWRIGHT_MCP_CDP_ENDPOINT".into(), format!("{url}?key={}", app.browser.key))],
    })
}

fn allowed(app: &App, headers: &HeaderMap, peer: SocketAddr, key: Option<&str>) -> bool {
    if headers.contains_key("origin") {
        return crate::ws::origin_ok(headers, app.port);
    }
    peer.ip().to_canonical().is_loopback() && key == Some(app.browser.key.as_str())
}

#[derive(serde::Deserialize)]
pub struct Access {
    key: Option<String>,
}

pub async fn cdp(
    ws: WebSocketUpgrade,
    headers: HeaderMap,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    Query(access): Query<Access>,
    State(app): State<Arc<App>>,
) -> Response {
    if !allowed(&app, &headers, peer, access.key.as_deref()) {
        return (StatusCode::FORBIDDEN, "not allowed").into_response();
    }
    ws.max_message_size(256 << 20).max_frame_size(256 << 20).on_upgrade(move |socket| async move {
        app.browser.open.fetch_add(1, Ordering::SeqCst);
        app.browser.seen.fetch_add(1, Ordering::SeqCst);
        pass(&app, socket).await;
        if app.browser.open.fetch_sub(1, Ordering::SeqCst) == 1 {
            let seen = app.browser.seen.load(Ordering::SeqCst);
            tokio::spawn(async move {
                tokio::time::sleep(idle_after()).await;
                if app.browser.seen.load(Ordering::SeqCst) == seen {
                    app.browser.close().await;
                }
            });
        }
    })
}

/// Pass messages both ways until either side is gone.
async fn pass(app: &App, mut client: WebSocket) {
    let chrome = match app.browser.connect().await {
        Ok(socket) => socket,
        Err(e) => {
            eprintln!("yardd: browser: {e:#}");
            // A close reason holds 123 bytes.
            let reason: String = format!("{e}").chars().take(100).collect();
            let _ = client.send(Message::Close(Some(CloseFrame { code: 1011, reason: reason.into() }))).await;
            return;
        }
    };
    let (mut to_chrome, mut from_chrome) = chrome.split();
    let (mut to_client, mut from_client) = client.split();
    let up = async {
        while let Some(Ok(msg)) = from_client.next().await {
            let sent = match msg {
                Message::Text(t) => to_chrome.send(Cdp::Text(t)).await,
                Message::Close(_) => break,
                _ => Ok(()),
            };
            if sent.is_err() {
                break;
            }
        }
    };
    let down = async {
        while let Some(Ok(msg)) = from_chrome.next().await {
            let sent = match msg {
                Cdp::Text(t) => to_client.send(Message::Text(t)).await,
                Cdp::Close(_) => break,
                _ => Ok(()),
            };
            if sent.is_err() {
                break;
            }
        }
    };
    tokio::select! { _ = up => {} _ = down => {} }
}
