mod application;
mod domain;
mod infra;

pub use application::hosts::run;
pub use infra::hosts::local_name;

pub mod guard {
    pub use super::application::guard::kill;
    pub use super::domain::guard::Sig;
    pub use super::infra::guard::Guard;
}

pub mod pressure {
    pub use super::infra::pressure::Pressure;
}

pub mod remote {
    pub use super::application::remote::{add, install, remove, request, request_for, route, start, sync_pipes};
    pub use super::domain::remote::{agent_ref, error_for, prefixed_agent};
    pub use super::infra::remote::{Pipe, Remotes};
}
