#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{
    collections::HashMap,
    fs::{self, OpenOptions},
    io::{Read, Write},
    net::{SocketAddr, TcpStream},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    thread,
    time::{Duration, Instant},
};

use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    webview::{DownloadEvent, NewWindowResponse, PageLoadEvent, PermissionKind, PermissionResponse},
    AppHandle, Listener, Manager, Url, WebviewUrl, WebviewWindowBuilder, Wry,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_updater::{Update, UpdaterExt};

mod bundle_name;
#[cfg(any(target_os = "macos", all(unix, test)))]
mod instance;
#[cfg(any(target_os = "macos", all(unix, test)))]
mod relaunch;

const DEFAULT_PORT: u16 = 47717;

const BUILD_ID: &str = env!("YARD_BUILD_ID");

const OLDER_DAEMON: &str = "an older daemon is running, quit it to update";

const UPDATE_EVERY: Duration = Duration::from_secs(6 * 60 * 60);

const CHECK_UPDATES: &str = "check-updates";
const OPEN_SETTINGS: &str = "open-settings";
const IMPORT_SESSIONS: &str = "import-sessions";
const OPEN_NAVIGATION: &str = "open-navigation";

static CHECKING: AtomicBool = AtomicBool::new(false);
static RESTARTING: AtomicBool = AtomicBool::new(false);

static FOUND: Mutex<Option<Found>> = Mutex::new(None);

const UPDATE_ACTION: &str = "crew:update-action";

const NOTES_MAX: usize = 1800;

#[derive(Clone)]
struct Found {
    version: String,
    notes: String,
    update: Option<Update>,
}

#[derive(Default)]
struct DownloadPaths(Mutex<HashMap<Url, Option<PathBuf>>>);

impl DownloadPaths {
    fn requested(&self, url: Url, destination: &Path) {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).entry(url).and_modify(|saved| *saved = None).or_insert_with(|| Some(destination.to_path_buf()));
    }

    fn finished(&self, url: &Url, path: Option<PathBuf>, success: bool) -> Option<PathBuf> {
        let requested = self.0.lock().unwrap_or_else(|e| e.into_inner()).remove(url).flatten();
        if success {
            path.or(requested)
        } else {
            None
        }
    }
}

struct UpdateMenuItem(MenuItem<Wry>);

fn port() -> u16 {
    std::env::var("CREW_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(DEFAULT_PORT)
}

struct Daemon {
    binary: PathBuf,
    root: PathBuf,
    sidecar: Option<PathBuf>,
}

fn bundled(resources: &Path) -> Option<Daemon> {
    let root = resources.join("yard");
    let binary = root.join("bin/yardd");
    let sidecar = root.join("bin/yard-claude");
    let complete = binary.is_file() && sidecar.is_file() && root.join("ui/dist/index.html").is_file();
    complete.then_some(Daemon { binary, root, sidecar: Some(sidecar) })
}

fn from_repo() -> Result<Daemon, String> {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..");
    let binary = ["target/release/yardd", "target/debug/yardd"]
        .iter()
        .map(|p| root.join(p))
        .find(|p| p.exists())
        .ok_or_else(|| format!("yardd is not built. Run `cargo build -p yardd` in {}", root.display()))?;
    Ok(Daemon { binary, root, sidecar: None })
}

fn health(port: u16) -> Option<String> {
    let body = get(port, "/health")?;
    body.starts_with("yardd ").then_some(body)
}

fn get(port: u16, path: &str) -> Option<String> {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(300)).ok()?;
    let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(800)));
    let request = format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
    stream.write_all(request.as_bytes()).ok()?;
    let mut response = String::new();
    let _ = stream.read_to_string(&mut response);
    if !response.starts_with("HTTP/1.1 200") {
        return None;
    }
    Some(response.split_once("\r\n\r\n")?.1.trim().to_string())
}

fn restart_effect(port: u16) -> &'static str {
    if get(port, "/live").as_deref() == Some("keeper") {
        "Sessions, running turns and terminals carry on."
    } else {
        "Sessions and their history are kept. A turn that is running now stops."
    }
}

fn build_of(health: &str) -> Option<&str> {
    health.split_whitespace().nth(2)
}

fn login_path() -> Option<String> {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".to_string());
    let out = Command::new(shell).args(["-lc", "printf %s \"$PATH\""]).stdin(Stdio::null()).output().ok()?;
    let path = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (out.status.success() && !path.is_empty()).then_some(path)
}

fn start_yardd(daemon: &Daemon, port: u16) -> Result<(), String> {
    let data_dir = std::env::var("YARD_DATA_DIR").ok().filter(|d| !d.is_empty());
    let log_dir = match &data_dir {
        Some(dir) => PathBuf::from(dir),
        None => PathBuf::from(std::env::var("HOME").map_err(|_| "HOME is not set".to_string())?).join(".yard"),
    };
    fs::create_dir_all(&log_dir).map_err(|e| e.to_string())?;
    let log = OpenOptions::new().create(true).append(true).open(log_dir.join("yardd.log")).map_err(|e| e.to_string())?;
    let log_err = log.try_clone().map_err(|e| e.to_string())?;

    let mut cmd = Command::new(&daemon.binary);
    cmd.current_dir(&daemon.root).env("YARD_ROOT", &daemon.root).env("YARD_PORT", port.to_string()).stdin(Stdio::null()).stdout(log).stderr(log_err);
    match &daemon.sidecar {
        Some(sidecar) => cmd.env("YARD_SIDECAR", sidecar),
        None => cmd.env_remove("YARD_SIDECAR"),
    };
    if let Some(dir) = &data_dir {
        cmd.env("YARD_DATA_DIR", dir);
    }
    if let Some(path) = login_path() {
        cmd.env("PATH", path);
    }
    for (key, _) in std::env::vars() {
        if key == "CLAUDECODE" || key.starts_with("CLAUDE_CODE_") || key.starts_with("CLAUDE_AGENT_SDK") {
            cmd.env_remove(key);
        }
    }
    cmd.spawn().map_err(|e| format!("could not start yardd: {e}"))?;

    let deadline = Instant::now() + Duration::from_secs(10);
    while Instant::now() < deadline {
        if health(port).is_some() {
            return Ok(());
        }
        thread::sleep(Duration::from_millis(150));
    }
    Err(format!("yardd did not start listening within 10 seconds. See {}", log_dir.join("yardd.log").display()))
}

fn stop_yardd(port: u16) -> Result<(), String> {
    let out = Command::new("/usr/sbin/lsof").args(["-nP", "-t", &format!("-iTCP:{port}"), "-sTCP:LISTEN"]).output().map_err(|e| format!("lsof: {e}"))?;
    let pids: Vec<String> = String::from_utf8_lossy(&out.stdout).split_whitespace().map(str::to_string).collect();
    if pids.is_empty() {
        return Ok(());
    }
    Command::new("/bin/kill").args(&pids).status().map_err(|e| format!("kill: {e}"))?;
    let deadline = Instant::now() + Duration::from_secs(8);
    while Instant::now() < deadline {
        if health(port).is_none() {
            return Ok(());
        }
        thread::sleep(Duration::from_millis(150));
    }
    Err(format!("yardd on port {port} did not stop"))
}

fn restart_now(app: &AppHandle, port: u16) {
    if RESTARTING.swap(true, Ordering::SeqCst) {
        return;
    }
    if let Err(e) = stop_yardd(port) {
        eprintln!("crew: {e}");
    }
    #[cfg(target_os = "macos")]
    {
        if let Some((from, to)) = pending_rename() {
            if rename_and_relaunch(&from, &to) {
                app.exit(0);
                return;
            }
        }
        if let Some(bundle) = tauri::process::current_binary(&app.env()).ok().as_deref().and_then(bundle_name::bundle_of) {
            match relaunch::schedule(&bundle) {
                Ok(()) => {
                    app.exit(0);
                    return;
                }
                Err(e) => eprintln!("crew: could not relaunch {}: {e}", bundle.display()),
            }
        }
    }
    app.restart();
}

fn pending_rename() -> Option<(PathBuf, PathBuf)> {
    if !cfg!(target_os = "macos") {
        return None;
    }
    let exe = std::env::current_exe().ok()?;
    let bundle = bundle_name::bundle_of(&exe)?;
    bundled(&bundle.join("Contents/Resources"))?;
    match bundle_name::plan(&bundle, |p| p.exists()) {
        bundle_name::Plan::Rename { from, to } => Some((from, to)),
        bundle_name::Plan::Taken(to) => {
            eprintln!("crew: {} keeps its name: {} is already there", bundle.display(), to.display());
            None
        }
        bundle_name::Plan::Keep => None,
    }
}

#[cfg(target_os = "macos")]
fn yardd_runs_from(bundle: &Path, port: u16) -> bool {
    if health(port).is_none() {
        return false;
    }
    let Ok(out) = Command::new("/usr/sbin/lsof").args(["-nP", "-t", &format!("-iTCP:{port}"), "-sTCP:LISTEN"]).output() else {
        return true;
    };
    let prefix = bundle.to_string_lossy().to_string();
    String::from_utf8_lossy(&out.stdout).split_whitespace().any(|pid| {
        Command::new("/bin/ps")
            .args(["-o", "command=", "-p", pid])
            .output()
            .map(|o| String::from_utf8_lossy(&o.stdout).trim_start().starts_with(&prefix))
            .unwrap_or(true)
    })
}

#[cfg(target_os = "macos")]
fn rename_and_relaunch(from: &Path, to: &Path) -> bool {
    if let Err(e) = bundle_name::rename(from, to) {
        eprintln!("crew: {} keeps its name: {e}", from.display());
        return false;
    }
    eprintln!("crew: renamed {} to {}", from.display(), to.display());
    match relaunch::schedule(to) {
        Ok(_) => true,
        Err(e) => {
            eprintln!("crew: could not open {}: {e}", to.display());
            false
        }
    }
}

fn ask_restart(app: &AppHandle, port: u16, message: String) {
    let handle = app.clone();
    app.dialog().message(message).title("Crew").buttons(MessageDialogButtons::OkCancelCustom("Restart now".into(), "Later".into())).show(move |restart| {
        if restart {
            restart_now(&handle, port);
        }
    });
}

fn tell(app: &AppHandle, kind: MessageDialogKind, message: String) {
    app.dialog().message(message).title("Crew").kind(kind).show(|_| {});
}

fn found() -> Option<Found> {
    FOUND.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

fn set_found(app: &AppHandle, found: Option<Found>) {
    *FOUND.lock().unwrap_or_else(|e| e.into_inner()) = found;
    show_update(app);
}

fn show_update(app: &AppHandle) {
    let found = found();
    if let Some(item) = app.try_state::<UpdateMenuItem>() {
        let text = match &found {
            None => "Check for Updates…".to_string(),
            Some(f) if f.update.is_none() => format!("Restart to Update to {}…", f.version),
            Some(f) => format!("Update to {}…", f.version),
        };
        let _ = item.0.set_text(text);
        let _ = item.0.set_enabled(true);
    }
    if let Some(window) = app.get_webview_window("main") {
        tell_page(&window, found.as_ref());
    }
}

#[cfg(target_os = "macos")]
fn sidebar_glass(window: Option<&tauri::WebviewWindow>) {
    let Some(window) = window else { return };
    if let Err(e) = window_vibrancy::apply_vibrancy(window, window_vibrancy::NSVisualEffectMaterial::Sidebar, None, None) {
        eprintln!("crew: could not put the sidebar material behind the page: {e}");
    }
}

#[cfg(not(target_os = "macos"))]
fn sidebar_glass(_window: Option<&tauri::WebviewWindow>) {}

fn tell_page(window: &tauri::WebviewWindow, found: Option<&Found>) {
    let state = match found {
        Some(f) => serde_json::json!({ "version": f.version, "ready": f.update.is_none() }),
        None => serde_json::Value::Null,
    };
    let script = format!(
        "window.__CREW_UPDATE__ = {state}; \
         window.dispatchEvent(new CustomEvent('crew:update', {{ detail: window.__CREW_UPDATE__ }}))"
    );
    if let Err(e) = window.eval(&script) {
        eprintln!("crew: could not tell the page about the update: {e}");
    }
}

fn plain_notes(markdown: &str) -> String {
    let mut out = String::new();
    for line in markdown.lines() {
        let indent = line.len() - line.trim_start().len();
        let mut text = line.trim().to_string();
        if let Some(rest) = text.strip_prefix("- ").or_else(|| text.strip_prefix("* ")) {
            text = format!("{}• {rest}", " ".repeat(indent));
        } else if text.starts_with('#') {
            text = text.trim_start_matches('#').trim().to_string();
        }
        text = text.replace("**", "").replace('`', "");
        let mut from = 0;
        while let Some(open) = text[from..].find('[').map(|i| from + i) {
            let Some(end) = text[open..].find(']').map(|i| open + i) else { break };
            if !text[end..].starts_with("](") {
                from = open + 1;
                continue;
            }
            let Some(close) = text[end..].find(')').map(|i| end + i) else { break };
            text = format!("{}{}{}", &text[..open], &text[open + 1..end], &text[close + 1..]);
            from = end - 1;
        }
        if text.is_empty() && (out.is_empty() || out.ends_with("\n\n")) {
            continue;
        }
        out.push_str(&text);
        out.push('\n');
    }
    let out = out.trim().to_string();
    if out.chars().count() <= NOTES_MAX {
        return out;
    }
    let cut: String = out.chars().take(NOTES_MAX).collect();
    let cut = cut.rsplit_once('\n').map_or(cut.as_str(), |(head, _)| head);
    format!("{cut}\n…and more in the release notes on GitHub.")
}

fn show_notes(app: &AppHandle, port: u16, found: Found) {
    let current = app.package_info().version.to_string();
    let notes = match plain_notes(&found.notes) {
        n if n.is_empty() => "No release notes.".to_string(),
        n => n,
    };
    let message = format!("You have {current}.\n\n{notes}\n\nInstalling restarts Crew. {}", restart_effect(port));
    let handle = app.clone();
    app.dialog()
        .message(message)
        .title(format!("Crew {} is available", found.version))
        .buttons(MessageDialogButtons::OkCancelCustom("Install and Restart".into(), "Later".into()))
        .show(move |install| {
            if !install {
                return;
            }
            tauri::async_runtime::spawn(async move {
                match install_found(&handle, found).await {
                    Ok(()) => restart_now(&handle, port),
                    Err(e) => tell(&handle, MessageDialogKind::Error, format!("Could not install the update.\n\n{e}")),
                }
            });
        });
}

async fn take_check() {
    while CHECKING.swap(true, Ordering::SeqCst) {
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
}

async fn install_found(app: &AppHandle, found: Found) -> Result<(), String> {
    let Some(update) = found.update.clone() else { return Ok(()) };
    take_check().await;
    let result = if found_is_installed(&found.version) {
        Ok(())
    } else {
        if let Some(item) = app.try_state::<UpdateMenuItem>() {
            let _ = item.0.set_text(format!("Installing {}…", found.version));
            let _ = item.0.set_enabled(false);
        }
        eprintln!("crew: installing {}", found.version);
        update.download_and_install(|_, _| {}, || {}).await.map_err(|e| e.to_string())
    };
    CHECKING.store(false, Ordering::SeqCst);
    match &result {
        Ok(()) if !found_is_installed(&found.version) => set_found(app, Some(Found { update: None, ..found })),
        _ => show_update(app),
    }
    result
}

fn found_is_installed(version: &str) -> bool {
    found().is_some_and(|f| f.update.is_none() && f.version == version)
}

fn found_from(update: Update) -> Found {
    Found { version: update.version.clone(), notes: update.body.clone().unwrap_or_default(), update: Some(update) }
}

async fn check_in_background(app: &AppHandle) -> Result<(), String> {
    if CHECKING.swap(true, Ordering::SeqCst) {
        return Ok(());
    }
    let result = async {
        let Some(update) = app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())? else {
            return Ok(());
        };
        if found_is_installed(&update.version) {
            return Ok(());
        }
        let found = found_from(update.clone());
        set_found(app, Some(found.clone()));
        eprintln!("crew: installing {}", found.version);
        update.download_and_install(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
        set_found(app, Some(Found { update: None, ..found }));
        Ok(())
    }
    .await;
    CHECKING.store(false, Ordering::SeqCst);
    result
}

async fn check_when_asked(app: &AppHandle, port: u16) {
    take_check().await;
    let result = match found() {
        Some(found) => Ok(Some(found)),
        None => {
            async {
                let update = app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())?;
                Ok::<_, String>(update.map(found_from))
            }
            .await
        }
    };
    CHECKING.store(false, Ordering::SeqCst);
    match result {
        Ok(Some(found)) => {
            set_found(app, Some(found.clone()));
            show_notes(app, port, found);
        }
        Ok(None) => {
            let current = app.package_info().version.to_string();
            tell(app, MessageDialogKind::Info, format!("Crew {current} is the latest version."));
        }
        Err(e) => tell(app, MessageDialogKind::Error, format!("Could not check for updates.\n\n{e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn notes_read_as_plain_text() {
        let md = "\n- **Comment on parts.** Select `text` and see [docs](https://x.test/a).\n- **Fixed:**\n  - A [b](u) and [c](v) link.\n\n\n### Install\n";
        assert_eq!(plain_notes(md), "• Comment on parts. Select text and see docs.\n• Fixed:\n  • A b and c link.\n\nInstall");
    }

    #[test]
    fn long_notes_are_cut_at_a_line() {
        let md = (0..200).map(|i| format!("- Line {i} of the notes")).collect::<Vec<_>>().join("\n");
        let plain = plain_notes(&md);
        assert!(plain.chars().count() < NOTES_MAX + 60);
        assert!(plain.ends_with("\n…and more in the release notes on GitHub."));
        assert!(plain.lines().rev().nth(1).unwrap().ends_with("of the notes"));
    }

    #[test]
    fn a_bracket_without_a_link_stays() {
        assert_eq!(plain_notes("- Keys [Cmd] and [x](y)"), "• Keys [Cmd] and x");
    }

    #[test]
    fn a_finished_download_uses_the_path_webkit_chose() {
        let downloads = DownloadPaths::default();
        let first = Url::parse("blob:http://127.0.0.1/first").unwrap();
        let second = Url::parse("blob:http://127.0.0.1/second").unwrap();
        downloads.requested(first.clone(), Path::new("/Downloads/report 2.html"));
        downloads.requested(second.clone(), Path::new("/Downloads/diagram.svg"));
        assert_eq!(downloads.finished(&second, None, true), Some(PathBuf::from("/Downloads/diagram.svg")));
        assert_eq!(downloads.finished(&first, None, true), Some(PathBuf::from("/Downloads/report 2.html")));
    }

    #[test]
    fn concurrent_downloads_of_one_url_never_reveal_the_wrong_file() {
        let downloads = DownloadPaths::default();
        let url = Url::parse("https://example.com/report").unwrap();
        downloads.requested(url.clone(), Path::new("/Downloads/report.html"));
        downloads.requested(url.clone(), Path::new("/Downloads/report 2.html"));
        assert_eq!(downloads.finished(&url, None, true), None);
        assert_eq!(downloads.finished(&url, None, true), None);
    }

    #[test]
    fn a_failed_download_is_not_revealed_or_reused() {
        let downloads = DownloadPaths::default();
        let url = Url::parse("blob:http://127.0.0.1/file").unwrap();
        downloads.requested(url.clone(), Path::new("/Downloads/report.csv"));
        assert_eq!(downloads.finished(&url, None, false), None);
        assert_eq!(downloads.finished(&url, None, true), None);
    }
}

fn ensure_yardd(resources: Option<PathBuf>, port: u16) -> Option<String> {
    let expected = std::env::var("CREW_BUILD_ID").unwrap_or_else(|_| BUILD_ID.to_string());
    match health(port) {
        Some(body) if build_of(&body) == Some(expected.as_str()) => None,
        Some(body) => {
            eprintln!("crew: port {port} has `{body}`, this app bundles build {expected}");
            Some(OLDER_DAEMON.to_string())
        }
        None => {
            let daemon = match resources.as_deref().and_then(bundled) {
                Some(daemon) => Ok(daemon),
                None => from_repo(),
            };
            daemon.and_then(|d| start_yardd(&d, port)).err()
        }
    }
}

fn open_outside(url: &Url) {
    if !matches!(url.scheme(), "http" | "https") {
        eprintln!("crew: not opening {}: only web links leave the app", url.scheme());
        return;
    }
    if let Err(e) = Command::new("/usr/bin/open").arg(url.as_str()).spawn() {
        eprintln!("crew: could not open {url}: {e}");
    }
}

fn app_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let menu = Menu::default(app)?;
    let check = MenuItem::with_id(app, CHECK_UPDATES, "Check for Updates…", true, None::<&str>)?;
    app.manage(UpdateMenuItem(check.clone()));
    if let Some(first) = menu.items()?.first().and_then(|item| item.as_submenu()) {
        first.insert(&check, 1)?;
        if cfg!(target_os = "macos") {
            let settings = MenuItem::with_id(app, OPEN_SETTINGS, "Settings…", true, Some("Cmd+,"))?;
            let import = MenuItem::with_id(app, IMPORT_SESSIONS, "Import Sessions…", true, None::<&str>)?;
            let navigation = MenuItem::with_id(app, OPEN_NAVIGATION, "Go to…", true, Some("Cmd+K"))?;
            let separator = PredefinedMenuItem::separator(app)?;
            first.insert_items(&[&settings, &import, &navigation, &separator], 3)?;
        }
    }
    Ok(menu)
}

fn main() {
    #[cfg(target_os = "macos")]
    let _instance = match std::env::home_dir()
        .ok_or_else(|| std::io::Error::other("home directory unavailable"))
        .and_then(|home| instance::acquire(&home.join("Library/Application Support/dev.crew.app"), port()))
    {
        Ok(Some(lock)) => Some(lock),
        Ok(None) => return,
        Err(error) => {
            eprintln!("crew: could not lock the window for this service: {error}");
            None
        }
    };

    #[cfg(target_os = "macos")]
    if let Some((from, to)) = pending_rename() {
        if !yardd_runs_from(&from, port()) && rename_and_relaunch(&from, &to) {
            return;
        }
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .menu(app_menu)
        .on_menu_event(|app, event| {
            let destination = match event.id().0.as_str() {
                OPEN_SETTINGS => Some("settings"),
                IMPORT_SESSIONS => Some("import"),
                OPEN_NAVIGATION => Some("navigation"),
                _ => None,
            };
            if let Some(destination) = destination {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                    let destination = serde_json::to_string(destination).expect("static destination");
                    let script = format!("window.dispatchEvent(new CustomEvent('crew:navigate', {{ detail: {destination} }}))");
                    if let Err(e) = window.eval(&script) {
                        eprintln!("crew: could not open menu destination: {e}");
                    }
                }
                return;
            }
            if event.id() != CHECK_UPDATES {
                return;
            }
            let packaged = app.path().resource_dir().ok().as_deref().and_then(bundled).is_some();
            if !packaged {
                tell(app, MessageDialogKind::Info, "This build runs from the repository. Updates come with the packaged app.".into());
                return;
            }
            let handle = app.clone();
            tauri::async_runtime::spawn(async move { check_when_asked(&handle, port()).await });
        })
        .setup(|app| {
            let port = port();
            let resources = app.path().resource_dir().ok();
            let packaged = resources.as_deref().and_then(bundled).is_some();
            let problem = ensure_yardd(resources, port);
            if let Some(message) = &problem {
                eprintln!("crew: {message}");
            }
            let url = format!("http://127.0.0.1:{port}/").parse().expect("static url");
            let title = match &problem {
                Some(message) => format!("Crew: {message}"),
                None => "Crew".to_string(),
            };
            let downloads = DownloadPaths::default();
            let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url));
            #[cfg(target_os = "macos")]
            let builder = {
                let builder = builder.initialization_script("window.__CREW_APP_MENU__ = true; window.__CREW_GLASS__ = true;");
                if problem.is_none() {
                    builder
                        .title_bar_style(tauri::TitleBarStyle::Overlay)
                        .hidden_title(true)
                        .traffic_light_position(tauri::LogicalPosition::new(16.0, 20.0))
                        .initialization_script("window.__CREW_MAC_OVERLAY__ = true;")
                } else {
                    builder
                }
            };
            builder
                .transparent(cfg!(target_os = "macos"))
                .title(title)
                .on_page_load(|window, payload| {
                    if payload.event() == PageLoadEvent::Finished {
                        tell_page(&window, found().as_ref());
                    }
                })
                .inner_size(1440.0, 900.0)
                .min_inner_size(900.0, 600.0)
                .disable_drag_drop_handler()
                .on_new_window(|url, _| {
                    open_outside(&url);
                    NewWindowResponse::Deny
                })
                .on_download(move |_, event| {
                    match event {
                        DownloadEvent::Requested { url, destination } => downloads.requested(url, destination),
                        DownloadEvent::Finished { url, path, success } => {
                            if let Some(path) = downloads.finished(&url, path, success) {
                                if let Err(e) = Command::new("/usr/bin/open").arg("-R").arg(&path).spawn() {
                                    eprintln!("crew: could not show {}: {e}", path.display());
                                }
                            }
                        }
                        _ => {}
                    }
                    true
                })
                .on_permission_request(|_, kind| match kind {
                    PermissionKind::Microphone => PermissionResponse::Allow,
                    PermissionKind::Camera => PermissionResponse::Deny,
                    _ => PermissionResponse::Default,
                })
                .build()?;

            if cfg!(target_os = "macos") {
                sidebar_glass(app.get_webview_window("main").as_ref());
            }

            if packaged {
                if problem.as_deref() == Some(OLDER_DAEMON) {
                    ask_restart(
                        app.handle(),
                        port,
                        format!(
                            "Crew was updated, but the background service still runs the old version. \
                             Restart it now?\n\n{}",
                            restart_effect(port)
                        ),
                    );
                } else if let Some((from, _)) = pending_rename().filter(|(from, _)| from.parent().is_some_and(bundle_name::writable)) {
                    let name = from.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
                    ask_restart(
                        app.handle(),
                        port,
                        format!(
                            "Crew is still installed as {name}, so the Mac shows it by its old name. \
                             Restart to rename it to Crew.app? The background service restarts with it.\n\n{}",
                            restart_effect(port)
                        ),
                    );
                }
                let handle = app.handle().clone();
                app.listen_any(UPDATE_ACTION, move |event| {
                    let action: String = serde_json::from_str(event.payload()).unwrap_or_default();
                    let Some(found) = found() else { return };
                    match action.as_str() {
                        "notes" => show_notes(&handle, port, found),
                        "restart" if found.update.is_none() => {
                            ask_restart(&handle, port, format!("Restart to update to Crew {}?\n\n{}", found.version, restart_effect(port)))
                        }
                        _ => {}
                    }
                });
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    loop {
                        if let Err(e) = check_in_background(&handle).await {
                            eprintln!("crew: update check failed: {e}");
                        }
                        tokio::time::sleep(UPDATE_EVERY).await;
                    }
                });
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Crew");
}
