use std::sync::Arc;
use std::time::Duration;

use crate::app::App;
use crate::connectors::application::mcp::{claude_origins, known_origins, may_look_up_origins};
use crate::connectors::domain::scope::{of_record, Scope};

const ORIGIN_LOOKUP: Duration = Duration::from_secs(30);

const ORIGIN_LOOKUP_EVERY: Duration = Duration::from_secs(10 * 60);

pub fn of_session(app: &App, sid: &str) -> Option<Scope> {
    if crate::shared::private_ids::internal(sid) {
        return None;
    }
    let meta = app.meta(sid)?;
    if let Some(a) = meta.agent.as_deref().and_then(|id| app.agents.get(id)) {
        return of_record(&a.id, a.mcp.as_ref());
    }
    if let Some(a) = meta.automation.as_deref().and_then(|id| app.automations.get(id)) {
        return of_record(&a.id, a.mcp.as_ref());
    }
    None
}

pub async fn claude_start(app: &Arc<App>, sid: &str, account: &str) -> Option<serde_json::Value> {
    let scope = of_session(app, sid)?;
    let mut origins = known_origins(app, account);
    if scope.names_policy_cannot_match().iter().any(|n| !origins.contains_key(*n)) && may_look_up_origins(app, account, ORIGIN_LOOKUP_EVERY) {
        if let Ok(found) = tokio::time::timeout(ORIGIN_LOOKUP, claude_origins(app, account)).await {
            origins = found;
        }
    }
    Some(scope.to_json(&origins))
}
