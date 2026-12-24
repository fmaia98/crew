use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};
use sysinfo::{Pid, ProcessRefreshKind, ProcessStatus, System};

use crate::hosts::domain::guard::{is_shell_command, ProcRow, GB};

pub(in crate::hosts) struct Limits {
    pub(in crate::hosts) min_free: u64,
    pub(in crate::hosts) forced: bool,
    pub(in crate::hosts) ignore_host_cpu: bool,
}

fn gb_env(key: &str, default: f64) -> u64 {
    let gb = std::env::var(key).ok().and_then(|v| v.trim().parse::<f64>().ok()).filter(|v| v.is_finite() && *v >= 0.0).unwrap_or(default);
    (gb * GB) as u64
}

#[derive(Clone)]
pub(in crate::hosts) struct Command {
    pub(in crate::hosts) cwd: PathBuf,
    pub(in crate::hosts) since: u64,
}

#[derive(Default)]
pub(in crate::hosts) struct Inner {
    pub(in crate::hosts) procs: HashMap<String, Vec<ProcRow>>,
    pub(in crate::hosts) sidecars: HashMap<String, u32>,
    pub(in crate::hosts) codex_servers: HashMap<String, u32>,
    pub(in crate::hosts) commands: HashMap<String, HashMap<String, Command>>,
    pub(in crate::hosts) queue: VecDeque<(String, String)>,
    pub(in crate::hosts) pressure: Option<String>,
    pub(in crate::hosts) sampled_at: u64,
}

pub struct Guard {
    pub(in crate::hosts) limits: Limits,
    pub(in crate::hosts) inner: Mutex<Inner>,
}

impl Default for Guard {
    fn default() -> Self {
        Guard {
            limits: Limits {
                min_free: gb_env("YARD_MIN_FREE_GB", 2.0),
                forced: std::env::var("YARD_FORCE_PRESSURE").is_ok_and(|v| v == "1"),
                ignore_host_cpu: std::env::var("YARD_TEST_IGNORE_LOAD").is_ok_and(|v| v == "1"),
            },
            inner: Mutex::default(),
        }
    }
}

impl Guard {
    pub fn set_sidecar(&self, sid: &str, pid: u32) {
        self.inner.lock().unwrap().sidecars.insert(sid.to_string(), pid);
    }

    pub fn clear_sidecar(&self, sid: &str, pid: u32) {
        let mut inner = self.inner.lock().unwrap();
        if inner.sidecars.get(sid) == Some(&pid) {
            inner.sidecars.remove(sid);
        }
    }

    pub fn set_codex_server(&self, account: &str, pid: u32) {
        self.inner.lock().unwrap().codex_servers.insert(account.to_string(), pid);
    }

    pub fn clear_codex_server(&self, account: &str) {
        self.inner.lock().unwrap().codex_servers.remove(account);
    }

    pub fn command_started(&self, sid: &str, item: &str, cwd: &str) {
        let command = Command {
            cwd: std::fs::canonicalize(cwd).unwrap_or_else(|_| PathBuf::from(cwd)),
            since: SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0),
        };
        let mut inner = self.inner.lock().unwrap();
        inner.commands.entry(sid.to_string()).or_default().insert(item.to_string(), command);
    }

    pub fn command_done(&self, sid: &str, item: &str) {
        let mut inner = self.inner.lock().unwrap();
        if let Some(items) = inner.commands.get_mut(sid) {
            items.remove(item);
            if items.is_empty() {
                inner.commands.remove(sid);
            }
        }
    }

    pub fn turn_done(&self, sid: &str) {
        self.inner.lock().unwrap().commands.remove(sid);
    }

    pub fn forget(&self, sid: &str) {
        let mut inner = self.inner.lock().unwrap();
        inner.sidecars.remove(sid);
        inner.commands.remove(sid);
        inner.procs.remove(sid);
        inner.queue.retain(|(id, _)| id != sid);
    }

    pub fn procs(&self, sid: &str) -> Vec<Value> {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let inner = self.inner.lock().unwrap();
        inner
            .procs
            .get(sid)
            .into_iter()
            .flatten()
            .map(|p| {
                json!({
                    "pid": p.pid,
                    "ppid": p.ppid,
                    "name": p.name,
                    "cmd": p.cmd,
                    "cpu": p.cpu,
                    "memBytes": p.mem,
                    "ageSecs": now.saturating_sub(p.start),
                    "start": p.start,
                    "origin": p.origin,
                    "engine": p.engine,
                })
            })
            .collect()
    }

    pub fn sampled_at(&self) -> u64 {
        self.inner.lock().unwrap().sampled_at
    }

    pub fn agent_work(&self, sid: &str) -> Option<String> {
        let inner = self.inner.lock().unwrap();
        let rows = inner.procs.get(sid)?;
        let sidecar = *inner.sidecars.get(sid)?;
        let row = |pid: u32| rows.iter().find(|r| r.pid == pid);
        rows.iter()
            .filter(|r| r.origin == "agent" && !r.engine)
            .find(|r| {
                let mut top = *r;
                while let Some(parent) = row(top.ppid).filter(|p| !p.engine && p.pid != top.pid) {
                    top = parent;
                }
                top.ppid == sidecar || is_shell_command(&top.cmd)
            })
            .map(|r| format!("{} (pid {})", r.cmd.chars().take(120).collect::<String>(), r.pid))
    }

    pub(in crate::hosts) fn pressure(&self, inner: &Inner) -> Option<String> {
        if self.limits.forced {
            return Some("pressure is forced on (YARD_FORCE_PRESSURE=1)".to_string());
        }
        inner.pressure.clone()
    }

    pub fn current_pressure(&self) -> Option<String> {
        self.pressure(&self.inner.lock().unwrap())
    }

    pub fn admit(&self) -> Option<String> {
        let inner = self.inner.lock().unwrap();
        if let Some(reason) = self.pressure(&inner) {
            return Some(reason);
        }
        match inner.queue.len() {
            0 => None,
            1 => Some("1 queued session starts first".to_string()),
            n => Some(format!("{n} queued sessions start first")),
        }
    }

    pub fn enqueue(&self, sid: &str, reason: &str) {
        let mut inner = self.inner.lock().unwrap();
        if !inner.queue.iter().any(|(id, _)| id == sid) {
            inner.queue.push_back((sid.to_string(), reason.to_string()));
        }
    }

    pub fn take(&self, sid: &str) -> bool {
        let mut inner = self.inner.lock().unwrap();
        let before = inner.queue.len();
        inner.queue.retain(|(id, _)| id != sid);
        inner.queue.len() != before
    }
}

pub fn alive(sys: &mut System, pid: u32, start: u64) -> bool {
    let pid = Pid::from_u32(pid);
    sys.refresh_process_specifics(pid, ProcessRefreshKind::new())
        && sys.process(pid).is_some_and(|p| p.start_time() == start && !matches!(p.status(), ProcessStatus::Zombie | ProcessStatus::Dead))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(pid: u32, ppid: u32, start: u64, engine: bool) -> ProcRow {
        ProcRow { pid, ppid, name: "p".into(), cmd: "p".into(), cpu: 0.0, mem: 0, start, origin: "agent", engine }
    }

    #[test]
    fn an_agent_shell_is_work_and_an_mcp_server_is_not() {
        let guard = Guard::default();
        let with_cmd = |pid, ppid, cmd: &str, engine| ProcRow { cmd: cmd.into(), ..row(pid, ppid, 100, engine) };
        let sidecar = with_cmd(10, 1, "bun run main.ts", true);
        let cli = with_cmd(11, 10, "claude --output-format stream-json", true);
        let mcp = with_cmd(12, 11, "/bin/bash /tmp/probe-mcp.sh", false);
        let mcp_kid = with_cmd(13, 12, "bun mcp-chart", false);
        let set = |rows: Vec<ProcRow>| {
            let mut inner = guard.inner.lock().unwrap();
            inner.sidecars.insert("s1".into(), 10);
            inner.procs.insert("s1".into(), rows);
        };
        set(vec![sidecar.clone(), cli.clone(), mcp.clone(), mcp_kid.clone()]);
        assert_eq!(guard.agent_work("s1"), None, "only the engine and an MCP server");
        set(vec![
            sidecar.clone(),
            cli.clone(),
            mcp.clone(),
            with_cmd(14, 11, "/bin/bash -c -l source snapshot.sh && eval 'gh pr checks --watch'", false),
            with_cmd(15, 14, "gh pr checks --watch", false),
        ]);
        assert!(guard.agent_work("s1").is_some_and(|w| w.contains("pid 14") || w.contains("pid 15")));
        set(vec![sidecar.clone(), cli.clone(), with_cmd(16, 10, "sleep 30", false)]);
        assert!(guard.agent_work("s1").is_some());
        set(vec![sidecar, cli, ProcRow { origin: "terminal", ..with_cmd(17, 1, "bash -c x", false) }]);
        assert_eq!(guard.agent_work("s1"), None);
        assert!(is_shell_command("zsh -lc 'echo'"));
        assert!(!is_shell_command("bash script.sh --color"));
    }
}
