mod agents;
mod app;
mod artifacts;
mod automations;
mod connectors;
mod design;
mod engines;
mod hosts;
mod notifications;
mod platform;
mod sessions;
mod shared;
mod slack;
mod transport;
mod voice;
mod workspace;

use std::{path::PathBuf, sync::Arc, time::Duration};

use anyhow::Context;
use axum::{
    extract::Request,
    http::{header, HeaderValue, StatusCode},
    middleware::{self, Next},
    response::Response,
    routing::{get, post},
    Router,
};
use tower_http::services::ServeDir;

use app::App;

const DEFAULT_PORT: u16 = 47717;

async fn health() -> &'static str {
    concat!("yardd ", env!("CARGO_PKG_VERSION"), " ", env!("YARD_BUILD_ID"))
}

async fn live_update(axum::extract::State(app): axum::extract::State<Arc<App>>) -> &'static str {
    if app.keeper.live() {
        "keeper"
    } else {
        "direct"
    }
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    if std::env::args().nth(1).as_deref() == Some("agent-tools") {
        return agents::agent_tools::serve_stdio().await;
    }
    if std::env::args().nth(1).as_deref() == Some("mcp-proxy") {
        return connectors::held::serve_stdio().await;
    }
    if std::env::args().nth(1).as_deref() == Some("keeper") {
        let args: Vec<String> = std::env::args().skip(2).collect();
        return engines::keeper::main(&args).await;
    }
    let port: u16 = std::env::var("YARD_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(DEFAULT_PORT);
    let binds = parse_binds(&std::env::var("YARD_BIND").unwrap_or_default())?;
    let root: PathBuf = match std::env::var("YARD_ROOT") {
        Ok(p) => PathBuf::from(p),
        Err(_) => std::env::current_dir()?,
    };

    let data = platform::paths::data_dir();
    let (store, loaded) = sessions::store::open(&data)?;
    let live = store.take_live();
    let app = Arc::new(App::new(root.clone(), port, store, &data));
    app.tools.load(&live);
    let loopback = binds.iter().find_map(|b| match b {
        b if b.is_loopback() => Some(*b),
        std::net::IpAddr::V4(v4) if v4.is_unspecified() => Some(std::net::Ipv4Addr::LOCALHOST.into()),
        std::net::IpAddr::V6(v6) if v6.is_unspecified() => Some(std::net::Ipv6Addr::LOCALHOST.into()),
        _ => None,
    });
    app.tools.set_url(loopback.map(|ip| format!("http://{}/agent-tools", std::net::SocketAddr::new(ip, port))));
    app.held.set_base(loopback.map(|ip| format!("http://{}", std::net::SocketAddr::new(ip, port))));
    engines::kept::ack_saved(&app);
    let keeper = engines::kept::current(&app).await;
    let alive = engines::kept::alive_turns(&keeper, &live);
    let restored_priority = app.restore(loaded, &alive);
    engines::kept::reattach(&app, &keeper, &live);
    agents::retire(&app).await;
    hosts::remote::start(&app);

    let stopping = app.clone();
    tokio::spawn(async move {
        use tokio::signal::unix::{signal, SignalKind};
        let Ok(mut term) = signal(SignalKind::terminate()) else { return };
        tokio::select! {
            _ = term.recv() => {}
            _ = tokio::signal::ctrl_c() => {}
        }
        stopping.remotes.shutdown();
        stopping.store.flush(Duration::from_secs(2));
        std::process::exit(0);
    });

    tokio::spawn(hosts::run(app.clone(), restored_priority));
    tokio::spawn(automations::run_scheduler(app.clone()));
    tokio::spawn(engines::claude::run_usage_refresh(app.clone()));
    tokio::spawn(sessions::resume_claude_after_quota(app.clone()));
    tokio::spawn(engines::claude::run_models_refresh(app.clone()));
    tokio::spawn(engines::grok::run_usage_refresh(app.clone()));
    tokio::spawn(engines::opencode::run_usage_refresh(app.clone()));
    tokio::spawn(engines::google::run_usage_refresh(app.clone()));
    tokio::spawn(workspace::sweep::run(app.clone()));
    tokio::spawn(slack::run(app.clone()));
    tokio::spawn(sessions::approvals::run(app.clone()));
    tokio::spawn(engines::release::run(app.clone()));

    let mut next_turns = app.take_next_turns();
    let runner = app.clone();
    tokio::spawn(async move {
        let mut locks: std::collections::HashMap<String, Arc<tokio::sync::Mutex<()>>> = Default::default();
        while let Some((sid, when)) = next_turns.recv().await {
            let lock = locks.entry(sid.clone()).or_default().clone();
            let app = runner.clone();
            tokio::spawn(async move {
                let _turn = lock.lock().await;
                sessions::deliver(&app, &sid, when).await;
            });
        }
    });

    tokio::spawn(sessions::naming::run(app.clone(), app.take_naming()));
    tokio::spawn(agents::run_turn_ends(app.clone(), app.agents.take_turn_ends()));
    tokio::spawn(agents::keep_settling(app.clone()));
    tokio::spawn(sessions::origins::run(app.clone(), app.take_replies()));

    let boot = app.clone();
    tokio::spawn(async move {
        if let Err(e) = engines::codex::load_models(&boot, shared::account::DEFAULT).await {
            eprintln!("yardd: codex unavailable: {e:#}");
        }
    });
    let boot = app.clone();
    tokio::spawn(async move {
        if let Err(e) = engines::opencode::load_models(&boot).await {
            eprintln!("yardd: opencode unavailable: {e:#}");
        }
    });
    for engine in ["gemini", "antigravity"] {
        let boot = app.clone();
        tokio::spawn(async move {
            let _ = engines::google::status(&boot, engine, shared::account::DEFAULT).await;
        });
    }
    let boot = app.clone();
    tokio::spawn(async move {
        if let Err(e) = engines::grok::load_models(&boot).await {
            eprintln!("yardd: grok unavailable: {e:#}");
        }
    });

    let router = Router::new()
        .route("/ws", get(transport::ws::handler))
        .route("/health", get(health))
        .route("/live", get(live_update))
        .route("/agent-tools", post(agents::agent_tools::http))
        .route("/connector-proxy", post(connectors::held::proxy))
        .route("/connector/callback", get(connectors::held::callback))
        .route("/slack/oauth", get(slack::oauth))
        .route("/slack/events", get(slack::events_probe).post(slack::events))
        .fallback_service(ServeDir::new(platform::paths::web_dist(&root)))
        .layer(middleware::from_fn(cache_headers))
        .with_state(app);

    if let Some(bind) = binds.iter().find(|b| !b.is_loopback()) {
        if platform::web_origins::allowed_origins().is_empty() {
            eprintln!(
                "yardd: WARNING: listening on {bind} with no YARD_ALLOW_ORIGIN. Browsers on any address other than \
                 http://127.0.0.1:{port} will be refused. Set YARD_ALLOW_ORIGIN to the URL you open, such as https://yard.example.com"
            );
        }
    }
    let mut listeners = Vec::new();
    for bind in &binds {
        let addr = std::net::SocketAddr::new(*bind, port);
        listeners.push(tokio::net::TcpListener::bind(addr).await.with_context(|| format!("cannot listen on {addr}"))?);
        eprintln!("yardd: http://{addr}");
    }
    let mut servers = tokio::task::JoinSet::new();
    for listener in listeners {
        let router = router.clone();
        servers.spawn(async move { axum::serve(listener, router.into_make_service_with_connect_info::<std::net::SocketAddr>()).await });
    }
    if let Some(done) = servers.join_next().await {
        done??;
    }
    Ok(())
}

fn parse_binds(list: &str) -> anyhow::Result<Vec<std::net::IpAddr>> {
    let mut binds = Vec::new();
    for b in list.split(',').map(str::trim).filter(|b| !b.is_empty()) {
        let ip: std::net::IpAddr = b.parse().with_context(|| format!("YARD_BIND `{b}` is not an IP address"))?;
        if !binds.contains(&ip) {
            binds.push(ip);
        }
    }
    if binds.is_empty() {
        binds.push(std::net::Ipv4Addr::LOCALHOST.into());
    }
    Ok(binds)
}

fn cache_control(path: &str, status: StatusCode) -> &'static str {
    if path.starts_with("/assets/") && status.is_success() {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    }
}

async fn cache_headers(req: Request, next: Next) -> Response {
    let path = req.uri().path().to_string();
    let mut res = next.run(req).await;
    let value = cache_control(&path, res.status());
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static(value));
    res
}

#[cfg(test)]
mod tests {
    use super::{cache_control, parse_binds};
    use axum::http::StatusCode;

    #[test]
    fn the_page_is_rechecked_and_hashed_assets_are_kept() {
        assert_eq!(cache_control("/", StatusCode::OK), "no-cache");
        assert_eq!(cache_control("/index.html", StatusCode::OK), "no-cache");
        assert_eq!(cache_control("/favicon.svg", StatusCode::OK), "no-cache");
        assert_eq!(cache_control("/assets/index-3rHqg71e.js", StatusCode::OK), "public, max-age=31536000, immutable");
        assert_eq!(cache_control("/assets/gone.js", StatusCode::NOT_FOUND), "no-cache");
    }

    #[test]
    fn bind_list() {
        assert_eq!(parse_binds("").unwrap(), vec!["127.0.0.1".parse::<std::net::IpAddr>().unwrap()]);
        assert_eq!(parse_binds(" 0.0.0.0 ").unwrap(), vec!["0.0.0.0".parse::<std::net::IpAddr>().unwrap()]);
        let two = parse_binds("127.0.0.1, 10.0.1.1,127.0.0.1").unwrap();
        assert_eq!(two, ["127.0.0.1", "10.0.1.1"].map(|a| a.parse::<std::net::IpAddr>().unwrap()));
        assert!(parse_binds("127.0.0.1,yard.example.com").is_err());
    }
}
