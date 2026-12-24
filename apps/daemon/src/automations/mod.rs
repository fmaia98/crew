mod application;
mod domain;
mod infra;

pub use application::automations::{handle, run_scheduler};
pub use infra::automations::Automations;
