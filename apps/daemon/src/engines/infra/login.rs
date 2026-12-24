use std::collections::HashMap;
use std::io::Write;
use std::sync::Mutex;

use portable_pty::ChildKiller;
use tokio::process::Command;

pub struct ClaudeLogin {
    pub(in crate::engines) id: u64,
    pub(in crate::engines) writer: Box<dyn Write + Send>,
    pub(in crate::engines) killer: Box<dyn ChildKiller + Send + Sync>,
    pub(in crate::engines) timed_out: bool,
}

#[derive(Default)]
pub struct Logins {
    pub(in crate::engines) claude: Mutex<HashMap<String, ClaudeLogin>>,
    pub(in crate::engines) codex: Mutex<HashMap<String, String>>,
    pub opencode: crate::engines::infra::opencode::Logins,
    pub grok: crate::engines::infra::grok::Logins,
    pub next: std::sync::atomic::AtomicU64,
}

pub fn strip_claude_env_tokio(cmd: &mut Command) {
    for (key, _) in std::env::vars() {
        if key == "CLAUDECODE" || key.starts_with("CLAUDE_CODE_") || key.starts_with("CLAUDE_AGENT_SDK") {
            cmd.env_remove(key);
        }
    }
}
