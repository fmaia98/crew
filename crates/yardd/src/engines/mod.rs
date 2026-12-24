mod application;
mod domain;
mod infra;

pub use domain::engines::{can_steer, is_engine, name, ALL};

pub mod accounts {
    pub use super::domain::accounts::{env_var, in_use};
    pub use super::infra::accounts::Accounts;
}

pub mod acp {
    pub use super::application::acp::{approve, can_auto_steer, create, end_turn_here, forget, interrupt, send, steer, Client, SteerOutcome};
    pub use super::domain::acp::key;
}

pub mod claude {
    pub use super::application::claude::{
        approve, create, ensure, interrupt, kill, publish_models, push, refresh_models_soon, refresh_usage, refresh_usage_soon, reset, run_models_refresh,
        run_usage_refresh, send, set_model, set_permission, sidecar_command,
    };
    pub use super::domain::claude::merged_models;
    pub use super::infra::claude::{claude_accounts, load_model_lists};
}

pub mod codex {
    pub use super::application::codex::{
        approve, client, create, forget, interrupt, load_models, refresh_usage, reset, restart, send, set_turn, steer, supports_service_tier,
        thread_for_widget, Client,
    };
    pub use super::domain::codex::thread_lost;
}

pub mod google {
    pub use super::application::google::{refresh_usage, run_usage_refresh, status};
}

pub mod grok {
    pub use super::application::grok::{load_models, refresh_usage, refresh_usage_soon, run_usage_refresh};
}

pub mod keeper {
    pub use super::infra::keeper::main;
}

pub mod kept {
    pub use super::application::kept::{ack_saved, alive_turns, current, reattach, spawn, Proc, Slot};
    pub use super::domain::kept::Out;
    pub use super::infra::kept::Spec;
}

pub mod login {
    pub use super::application::login::{cancel, code, start, status};
    pub use super::infra::login::{strip_claude_env_tokio, Logins};
}

pub mod opencode {
    pub use super::application::opencode::{choose, load_models, refresh_usage, run_usage_refresh};
}

pub mod private {
    pub use super::application::private::{ask, restricted, Private};
}

pub mod release {
    pub use super::application::release::{run, soon};
}

pub mod skills {
    pub use super::infra::skills::{expand, list};
}
