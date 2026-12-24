mod application;
mod domain;
mod infra;

pub mod held {
    pub use super::application::held::{callback, launches, proxy, serve_stdio};
    pub use super::infra::held::Held;
}

pub mod mcp {
    pub use super::application::mcp::{codex_login_completed, forget, handle};
    pub use super::infra::mcp::Connectors;
}

pub mod scope {
    pub use super::application::scope::{claude_start, of_session};
    pub use super::domain::scope::{clean, with_explicit_list, Scope};
}

pub mod widgets {
    pub use super::application::widgets::{codex_completed, handle, take};
}
