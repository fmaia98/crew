mod application;
mod domain;
mod infra;

pub use application::artifacts::{handle, latest_data, pending_context, publish};
pub use infra::artifacts::remove;

pub mod board_tools {
    pub use super::application::board_tools::call;
    pub use super::domain::board_tools::{definitions, thread_label, writes_board, NAMES, READ};
}

pub mod markdown_file {
    pub use super::application::markdown_file::handle;
}

pub mod mermaid {
    pub use super::application::mermaid::{open_file, publish, to_board};
}

pub mod todo {
    pub use super::application::todo::publish;
}
