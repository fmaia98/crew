use std::path::Path;
use std::process::Stdio;

use anyhow::{bail, Result};
use tokio::process::Command;

use crate::engines::domain::acp::{AGY_APP_DATA_DIR, AGY_SSH_CONNECTION};

pub const AGY_CLEARED: [&str; 12] = [
    "GEMINI_API_KEY",
    "GOOGLE_API_KEY",
    "GOOGLE_APPLICATION_CREDENTIALS",
    "GOOGLE_CLOUD_PROJECT",
    "GOOGLE_CLOUD_LOCATION",
    "GOOGLE_CLOUD_QUOTA_PROJECT",
    "GOOGLE_GENAI_USE_VERTEXAI",
    "GCLOUD_PROJECT",
    "CLOUDSDK_CORE_PROJECT",
    "AGY_ACP_CCPA_PROJECT",
    "AGY_ACP_ENABLE_OAUTH",
    "GEMINI_HOME",
];

pub fn agent_command(engine: &str, account: Option<&Path>) -> Result<Command> {
    let mut cmd = match engine {
        "opencode" => {
            let mut cmd = Command::new("opencode");
            cmd.arg("acp");
            cmd
        }
        "grok" => {
            let mut cmd = Command::new("grok");
            cmd.args(["agent", "stdio"]);
            cmd
        }
        "gemini" => {
            let mut cmd = Command::new("gemini");
            cmd.args(["--acp", "--approval-mode", "default"]).env("NO_BROWSER", "true");
            cmd
        }
        "antigravity" => {
            let mut cmd = Command::new("agy");
            cmd.arg("acp");
            cmd.env("AGY_CLI_DISABLE_AUTO_UPDATE", "true");
            for var in AGY_CLEARED {
                cmd.env_remove(var);
            }
            if let Some(dir) = account {
                cmd.arg("--gemini-dir").arg(dir).args(["--app-data-dir", AGY_APP_DATA_DIR]);
                cmd.env("GEMINI_HOME", dir).env("AGY_ACP_FORCE_FILE_STORAGE", "1");
                if std::env::var_os("SSH_CONNECTION").is_none() {
                    cmd.env("SSH_CONNECTION", AGY_SSH_CONNECTION);
                }
            }
            cmd
        }
        other => bail!("{other} does not speak ACP"),
    };
    if let Some(dir) = account.filter(|_| engine != "antigravity") {
        cmd.env(crate::engines::domain::accounts::env_var(engine), dir);
    }
    cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    Ok(cmd)
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;

    fn launch(cmd: &Command) -> (Vec<String>, HashMap<String, Option<String>>) {
        let std = cmd.as_std();
        let args = std.get_args().map(|a| a.to_string_lossy().into_owned()).collect();
        let env = std.get_envs().map(|(k, v)| (k.to_string_lossy().into_owned(), v.map(|v| v.to_string_lossy().into_owned()))).collect();
        (args, env)
    }

    #[test]
    fn antigravity_default_uses_the_users_own_sign_in() {
        let cmd = agent_command("antigravity", None).unwrap();
        assert_eq!(cmd.as_std().get_program(), "agy");
        let (args, env) = launch(&cmd);
        assert_eq!(args, ["acp"]);
        assert_eq!(env["AGY_CLI_DISABLE_AUTO_UPDATE"].as_deref(), Some("true"));
        for var in AGY_CLEARED {
            assert_eq!(env.get(var), Some(&None), "{var} is removed");
        }
        assert!(!env.contains_key("AGY_ACP_FORCE_FILE_STORAGE"));
    }

    #[test]
    fn an_added_antigravity_account_gets_its_own_profile() {
        let dir = Path::new("/data/accounts/a1");
        let (args, env) = launch(&agent_command("antigravity", Some(dir)).unwrap());
        assert_eq!(args, ["acp", "--gemini-dir", "/data/accounts/a1", "--app-data-dir", "antigravity-acp"]);
        assert_eq!(env["GEMINI_HOME"].as_deref(), Some("/data/accounts/a1"));
        assert_eq!(env["AGY_ACP_FORCE_FILE_STORAGE"].as_deref(), Some("1"));
        assert_eq!(env["AGY_CLI_DISABLE_AUTO_UPDATE"].as_deref(), Some("true"));
        assert_eq!(env.get("GEMINI_API_KEY"), Some(&None));
        match std::env::var("SSH_CONNECTION") {
            Ok(_) => assert!(!env.contains_key("SSH_CONNECTION")),
            Err(_) => assert_eq!(env["SSH_CONNECTION"].as_deref(), Some(AGY_SSH_CONNECTION)),
        }
        let (args, env) = launch(&agent_command("gemini", Some(dir)).unwrap());
        assert_eq!(args, ["--acp", "--approval-mode", "default"]);
        assert_eq!(env["GEMINI_CLI_HOME"].as_deref(), Some("/data/accounts/a1"));
        assert!(!env.contains_key("GEMINI_API_KEY"));
    }
}
