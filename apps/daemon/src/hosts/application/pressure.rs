use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use serde_json::{json, Value};
use sysinfo::System;

use crate::app::App;
use crate::hosts::domain::pressure::{notice, pick, prune, Episode, Peak, ProcTop, Readings, SessionTop, Top};
use crate::hosts::infra::pressure::Injected;
use crate::platform::clock::now_ms;

const RECENT: usize = 5;

const SAVE_EVERY_MS: u64 = 30_000;

fn score(r: &Readings) -> f64 {
    f64::from(r.cpu) / 100.0 + (r.mem_used + r.swap_used) as f64 / r.mem_total.max(1) as f64
}

fn contributors(
    app: &Arc<App>,
    sys: &System,
    usage: &HashMap<String, (f32, u64)>,
    listed: &HashSet<u32>,
    injected: &Injected,
) -> (Vec<SessionTop>, Vec<ProcTop>) {
    let mut used: HashMap<&str, (f32, u64)> = usage.iter().map(|(sid, u)| (sid.as_str(), *u)).collect();
    for (sid, u) in &injected.sessions {
        used.insert(sid.as_str(), (u.cpu, u.mem));
    }
    let sessions: Vec<SessionTop> = {
        let map = app.sessions.lock().unwrap();
        used.iter()
            .filter(|(sid, _)| !crate::shared::private_ids::internal(sid))
            .filter_map(|(sid, (cpu, mem))| {
                let meta = &map.get(*sid)?.meta;
                Some(SessionTop {
                    id: sid.to_string(),
                    title: meta.title.clone(),
                    engine: meta.engine.clone(),
                    automation: meta.automation.clone(),
                    cpu_cores: *cpu as f64 / 100.0,
                    mem_bytes: *mem,
                })
            })
            .collect()
    };
    let mut sessions = pick(&sessions, |s| s.cpu_cores, |s| s.mem_bytes, |a, b| a.id == b.id);
    for s in &mut sessions {
        s.automation = s.automation.take().and_then(|id| app.automations.get(&id)).map(|a| a.name);
    }

    let procs: Vec<ProcTop> = sys
        .processes()
        .iter()
        .filter(|(pid, p)| p.thread_kind().is_none() && !listed.contains(&pid.as_u32()))
        .filter_map(|(pid, p)| {
            let (cpu, mem) = injected.procs.get(&pid.as_u32().to_string()).map_or((p.cpu_usage(), p.memory()), |u| (u.cpu, u.mem));
            if cpu <= 0.0 && mem == 0 {
                return None;
            }
            let cmd = p.cmd().join(" ");
            Some(ProcTop {
                pid: pid.as_u32(),
                name: p.name().to_string(),
                cmd: if cmd.is_empty() { p.name().to_string() } else { cmd.chars().take(200).collect() },
                cpu_cores: cpu as f64 / 100.0,
                mem_bytes: mem,
            })
        })
        .collect();
    (sessions, pick(&procs, |p| p.cpu_cores, |p| p.mem_bytes, |a, b| a.pid == b.pid))
}

pub fn observe(
    app: &Arc<App>,
    sys: &System,
    r: &Readings,
    reasons: Vec<&'static str>,
    usage: &HashMap<String, (f32, u64)>,
    listed: &HashSet<u32>,
    injected: &Injected,
) -> Value {
    let p = &app.pressure;
    let now = now_ms();
    let under = !reasons.is_empty();
    let top = under.then(|| {
        let (sessions, procs) = contributors(app, sys, usage, listed, injected);
        Top { at: now, load: r.load, mem_used: r.mem_used, swap_used: r.swap_used, sessions, procs, score: score(r) }
    });

    let mut announce = None;
    let (open, recent) = {
        let mut log = p.log.lock().unwrap();
        if let Some(top) = top {
            log.calm_since = None;
            let peak = Peak {
                cpu: Some(r.cpu),
                load: r.load,
                cores: r.cores,
                mem_used: r.mem_used,
                mem_total: r.mem_total,
                swap_used: r.swap_used,
                swap_total: r.swap_total,
            };
            let opened = log.open.is_none();
            let ep = log.open.get_or_insert_with(|| Episode {
                id: now.to_string(),
                start: now,
                end: None,
                last_seen: now,
                reasons: vec![],
                peak: peak.clone(),
                top: top.clone(),
                notified: false,
            });
            ep.last_seen = now;
            for reason in &reasons {
                if !ep.reasons.iter().any(|r| r == reason) {
                    ep.reasons.push(reason.to_string());
                }
            }
            let mut changed = opened;
            if top.score > ep.top.score {
                ep.top = top;
                changed = true;
            }
            let peaks = &mut ep.peak;
            for (slot, now_value) in [(&mut peaks.mem_used, peak.mem_used), (&mut peaks.swap_used, peak.swap_used)] {
                if now_value > *slot {
                    *slot = now_value;
                    changed = true;
                }
            }
            if r.cpu > peaks.cpu.unwrap_or_default() {
                peaks.cpu = peak.cpu;
                changed = true;
            }
            if peak.load > peaks.load {
                peaks.load = peak.load;
                changed = true;
            }
            peaks.mem_total = peak.mem_total;
            peaks.swap_total = peaks.swap_total.max(peak.swap_total);
            if !ep.notified && now.saturating_sub(ep.start) >= p.notify_ms {
                ep.notified = true;
                announce = Some(notice(crate::hosts::infra::hosts::local_name(), ep));
                changed = true;
            }
            if opened || announce.is_some() || (changed && now.saturating_sub(log.saved_at) >= SAVE_EVERY_MS) {
                p.save(&mut log);
            }
        } else if log.open.is_some() {
            let since = *log.calm_since.get_or_insert(now);
            if now.saturating_sub(since) >= p.calm_ms {
                let mut ep = log.open.take().unwrap();
                ep.end = Some(ep.last_seen);
                log.closed.push(ep);
                log.calm_since = None;
                prune(&mut log.closed, now);
                p.save(&mut log);
            }
        }
        let recent: Vec<Episode> = log.closed.iter().rev().take(RECENT).cloned().collect();
        (log.open.clone(), recent)
    };
    if let Some(note) = announce {
        app.broadcast(note);
    }

    let mut stalled: Vec<Value> = Vec::new();
    if under {
        let map = app.sessions.lock().unwrap();
        for (sid, s) in map.iter() {
            let quiet = now.saturating_sub(s.event_at);
            if s.meta.status == "running" && quiet >= p.stall_ms && !crate::shared::private_ids::internal(sid) {
                stalled.push(json!({ "id": sid, "quietSecs": quiet / 1000 }));
            }
        }
    }
    json!({
        "swapUsed": r.swap_used,
        "swapTotal": r.swap_total,
        "episode": open,
        "episodes": recent,
        "stalled": stalled,
    })
}
