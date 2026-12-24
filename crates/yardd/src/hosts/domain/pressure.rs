use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const KEEP_MS: u64 = 7 * 24 * 3600 * 1000;

pub const KEEP: usize = 100;

const TOP: usize = 3;

const SWAP_FULL: f64 = 0.9;

pub const CPU_BUSY_PERCENT: f32 = 95.0;

const MIN_CORES: f64 = 0.05;

const MIN_MEM: u64 = 64 * 1024 * 1024;

pub struct Readings {
    pub cpu: f32,
    pub load: f64,
    pub cores: usize,
    pub mem_used: u64,
    pub mem_total: u64,
    pub mem_free: u64,
    pub swap_used: u64,
    pub swap_total: u64,
    pub cpu_injected: bool,
    pub swap_injected: bool,
}

#[derive(Clone, Default, Serialize, Deserialize, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Peak {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cpu: Option<f32>,
    pub load: f64,
    pub cores: usize,
    pub mem_used: u64,
    pub mem_total: u64,
    pub swap_used: u64,
    pub swap_total: u64,
}

#[derive(Clone, Serialize, Deserialize, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SessionTop {
    pub id: String,
    pub title: String,
    pub engine: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub automation: Option<String>,
    pub cpu_cores: f64,
    pub mem_bytes: u64,
}

#[derive(Clone, Serialize, Deserialize, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ProcTop {
    pub pid: u32,
    pub name: String,
    pub cmd: String,
    pub cpu_cores: f64,
    pub mem_bytes: u64,
}

#[derive(Clone, Default, Serialize, Deserialize, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Top {
    pub at: u64,
    pub load: f64,
    pub mem_used: u64,
    pub swap_used: u64,
    pub sessions: Vec<SessionTop>,
    pub procs: Vec<ProcTop>,
    #[serde(default)]
    pub score: f64,
}

#[derive(Clone, Serialize, Deserialize, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Episode {
    pub id: String,
    pub start: u64,
    pub end: Option<u64>,
    pub last_seen: u64,
    pub reasons: Vec<String>,
    pub peak: Peak,
    pub top: Top,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub notified: bool,
}

pub fn prune(closed: &mut Vec<Episode>, now: u64) {
    closed.retain(|e| now.saturating_sub(e.end.unwrap_or(e.last_seen)) <= KEEP_MS);
    if closed.len() > KEEP {
        let extra = closed.len() - KEEP;
        closed.drain(..extra);
    }
}

pub fn pick<T: Clone>(rows: &[T], cpu: impl Fn(&T) -> f64, mem: impl Fn(&T) -> u64, same: impl Fn(&T, &T) -> bool) -> Vec<T> {
    let mut by_cpu: Vec<&T> = rows.iter().filter(|r| cpu(r) >= MIN_CORES).collect();
    by_cpu.sort_by(|a, b| cpu(b).total_cmp(&cpu(a)));
    let mut by_mem: Vec<&T> = rows.iter().filter(|r| mem(r) >= MIN_MEM).collect();
    by_mem.sort_by_key(|r| std::cmp::Reverse(mem(r)));
    let mut out: Vec<T> = Vec::new();
    for r in by_cpu.into_iter().take(TOP).chain(by_mem.into_iter().take(TOP)) {
        if !out.iter().any(|o| same(o, r)) {
            out.push(r.clone());
        }
    }
    out.sort_by_key(|r| std::cmp::Reverse(mem(r)));
    out
}

fn size(bytes: u64) -> String {
    const GB: f64 = 1024.0 * 1024.0 * 1024.0;
    if (bytes as f64) < GB {
        format!("{} MB", bytes / (1024 * 1024))
    } else {
        format!("{:.1} GB", bytes as f64 / GB)
    }
}

pub fn notice(name: &str, ep: &Episode) -> Value {
    let by_cpu = ep.reasons.iter().any(|r| r == "cpu");
    let session = ep.top.sessions.iter().max_by(|a, b| if by_cpu { a.cpu_cores.total_cmp(&b.cpu_cores) } else { a.mem_bytes.cmp(&b.mem_bytes) });
    let proc_ = ep.top.procs.iter().max_by(|a, b| if by_cpu { a.cpu_cores.total_cmp(&b.cpu_cores) } else { a.mem_bytes.cmp(&b.mem_bytes) });
    let key = |cpu: f64, mem: u64| if by_cpu { cpu } else { mem as f64 };
    let session_wins = match (session, proc_) {
        (Some(s), Some(p)) => key(s.cpu_cores, s.mem_bytes) >= key(p.cpu_cores, p.mem_bytes),
        (Some(_), None) => true,
        _ => false,
    };
    let has = |kind: &str| ep.reasons.iter().any(|r| r == kind);
    let mut what = Vec::new();
    if by_cpu {
        what.push(format!("CPU {:.0}% busy", ep.peak.cpu.unwrap_or_default()));
    }
    if has("memory") {
        let free = size(ep.peak.mem_total.saturating_sub(ep.peak.mem_used));
        what.push(format!("{free} of memory free{}", if has("swap") { ", swap full" } else { "" }));
    }
    if what.is_empty() {
        what.push("Pressure is forced on".to_string());
    }
    let mut body = what.join(" · ");
    let used = |cpu: f64, mem: u64| format!("{cpu:.1} cores, {}", size(mem));
    let mut note = json!({ "op": "notify", "title": format!("{name} is overloaded") });
    if session_wins {
        let s = session.unwrap();
        body.push_str(&format!(" · mostly {} ({})", s.title, used(s.cpu_cores, s.mem_bytes)));
        note["sessionId"] = json!(s.id);
    } else if let Some(p) = proc_ {
        body.push_str(&format!(" · mostly {} (pid {}, {})", p.name, p.pid, used(p.cpu_cores, p.mem_bytes)));
    }
    note["body"] = json!(body);
    note
}

pub fn reasons(r: &Readings, forced: bool, ignore_real: bool, min_free: u64) -> Vec<&'static str> {
    let mut out = Vec::new();
    if forced {
        out.push("forced");
    }
    if r.cpu >= CPU_BUSY_PERCENT && (!ignore_real || r.cpu_injected) {
        out.push("cpu");
    }
    if r.mem_free < min_free {
        out.push("memory");
        if r.swap_total > 0 && r.swap_used as f64 >= SWAP_FULL * r.swap_total as f64 && (!ignore_real || r.swap_injected) {
            out.push("swap");
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_top_by_cpu_and_by_memory_once_each() {
        const MB: u64 = 1024 * 1024;
        let rows: Vec<(u32, f64, u64)> =
            vec![(1, 9.0, 70 * MB), (2, 0.1, 900 * MB), (3, 5.0, 5), (4, 4.0, 4), (5, 0.0, 800 * MB), (6, 3.0, 3), (7, 0.0, 700 * MB), (8, 0.01, 10 * MB)];
        let got: Vec<u32> = pick(&rows, |r| r.1, |r| r.2, |a, b| a.0 == b.0).iter().map(|r| r.0).collect();
        assert_eq!(got, vec![2, 5, 7, 1, 3, 4], "8 uses next to nothing");
    }

    #[test]
    fn what_counts_as_pressure() {
        let r = |cpu: f32, free: u64, swap: (u64, u64)| Readings {
            cpu,
            load: 0.0,
            cores: 4,
            mem_used: 0,
            mem_total: 16,
            mem_free: free,
            swap_used: swap.0,
            swap_total: swap.1,
            cpu_injected: false,
            swap_injected: false,
        };
        assert!(reasons(&r(3.0, 10, (1, 10)), false, false, 2).is_empty());
        assert_eq!(reasons(&r(95.0, 10, (0, 0)), false, false, 2), ["cpu"]);
        assert_eq!(reasons(&r(1.0, 1, (0, 0)), false, false, 2), ["memory"]);
        assert!(reasons(&r(1.0, 10, (10, 10)), false, false, 2).is_empty(), "swap full, host calm");
        assert_eq!(reasons(&r(95.0, 10, (10, 10)), false, false, 2), ["cpu"], "full swap adds nothing to CPU pressure");
        assert_eq!(reasons(&r(1.0, 1, (9, 10)), false, false, 2), ["memory", "swap"], "nowhere left to go");
        assert_eq!(reasons(&r(1.0, 1, (8, 10)), false, false, 2), ["memory"]);
        assert!(reasons(&r(95.0, 10, (9, 10)), false, true, 2).is_empty(), "a test machine's own");
        assert_eq!(reasons(&r(95.0, 1, (9, 10)), false, true, 2), ["memory"], "a test machine's own swap");
        assert_eq!(reasons(&Readings { cpu_injected: true, swap_injected: true, ..r(95.0, 10, (9, 10)) }, false, true, 2), ["cpu"]);
        assert_eq!(reasons(&Readings { cpu_injected: true, swap_injected: true, ..r(95.0, 1, (9, 10)) }, false, true, 2), ["cpu", "memory", "swap"]);
        assert_eq!(reasons(&r(0.0, 10, (0, 0)), true, false, 2), ["forced"]);
    }
}
