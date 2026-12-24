mod application;
mod domain;
mod infra;

pub use application::notify::notify;

pub mod mobile {
    pub use super::infra::mobile::Mobile;
}
