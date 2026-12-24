use crate::app::App;
use crate::connectors::domain::scope::{of_record, Scope};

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
