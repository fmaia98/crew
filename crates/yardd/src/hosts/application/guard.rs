use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use sysinfo::{Pid, ProcessRefreshKind, Signal, System, UpdateKind};

use crate::app::App;
use crate::hosts::domain::guard::{gb_text, targets, tree, ProcRow, Sig, GB};
use crate::hosts::infra::guard::alive;

#[derive(Default)]
struct SessionUse {
    cpu: f32,
    mem: u64,
}

pub fn sample(app: &Arc<App>, sys: &System, readings: &crate::hosts::domain::pressure::Readings, injected: &crate::hosts::infra::pressure::Injected) -> Value {
    let guard = &app.guard;
    let limits = &guard.limits;
    let kinds = crate::hosts::domain::pressure::reasons(readings, limits.forced, limits.ignore_host_cpu, limits.min_free);

    let mut reasons = Vec::new();
    if kinds.contains(&"cpu") {
        reasons.push(format!("CPU is {:.0}% busy", readings.cpu));
    }
    if kinds.contains(&"memory") {
        reasons.push(format!("{:.2} GB of memory free, needs {} GB", readings.mem_free as f64 / GB, gb_text(limits.min_free)));
    }

    guard.inner.lock().unwrap().pressure = (!reasons.is_empty()).then(|| reasons.join("; "));

    let (listed, usage, _) = attribute(app, sys);
    let listed_pids: HashSet<u32> = listed.values().flatten().map(|r| r.pid).collect();
    let used: HashMap<String, (f32, u64)> = usage.iter().map(|(sid, u)| (sid.clone(), (u.cpu, u.mem))).collect();
    let episodes = crate::hosts::application::pressure::observe(app, sys, readings, kinds, &used, &listed_pids, injected);
    {
        let mut inner = guard.inner.lock().unwrap();
        inner.procs = listed;
        inner.sampled_at = crate::platform::clock::now_ms();
    }

    let next = {
        let mut inner = guard.inner.lock().unwrap();
        if guard.pressure(&inner).is_none() {
            inner.queue.pop_front().map(|(sid, _)| sid)
        } else {
            None
        }
    };
    if let Some(sid) = next {
        let app = app.clone();
        tokio::spawn(async move { crate::sessions::start_queued(&app, &sid).await });
    }

    let mut rows: Vec<(String, SessionUse)> = usage.into_iter().collect();
    rows.sort_by_key(|row| std::cmp::Reverse(row.1.mem));
    let rows: Vec<Value> = rows.iter().map(|(sid, u)| json!({ "id": sid, "cpuCores": u.cpu / 100.0, "memBytes": u.mem })).collect();
    let inner = guard.inner.lock().unwrap();
    let queued: Vec<Value> = inner.queue.iter().map(|(sid, reason)| json!({ "id": sid, "reason": reason })).collect();
    let mut out = json!({
        "sessions": rows,
        "queued": queued,
        "pressure": guard.pressure(&inner),
        "limits": {
            "minFreeBytes": limits.min_free,
            "cpuBusyPercent": crate::hosts::domain::pressure::CPU_BUSY_PERCENT,
            "forced": limits.forced,
        },
    });
    if let (Some(out), Some(extra)) = (out.as_object_mut(), episodes.as_object()) {
        out.extend(extra.clone());
    }
    out
}

fn attribute(app: &Arc<App>, sys: &System) -> (HashMap<String, Vec<ProcRow>>, HashMap<String, SessionUse>, HashSet<u32>) {
    let (sidecars, codex_servers, commands) = {
        let inner = app.guard.inner.lock().unwrap();
        (inner.sidecars.clone(), inner.codex_servers.values().copied().collect::<Vec<u32>>(), inner.commands.clone())
    };

    let procs = sys.processes();
    let mut children: HashMap<Pid, Vec<Pid>> = HashMap::new();
    for (pid, p) in procs {
        if p.thread_kind().is_some() {
            continue;
        }
        if let Some(parent) = p.parent() {
            children.entry(parent).or_default().push(*pid);
        }
    }

    let mut engines: HashSet<u32> = codex_servers.iter().copied().collect();
    for pid in sidecars.values() {
        engines.insert(*pid);
        for kid in children.get(&Pid::from_u32(*pid)).into_iter().flatten() {
            let Some(p) = procs.get(kid) else { continue };
            if p.name().contains("claude") || p.cmd().iter().any(|arg| arg.contains("claude")) {
                engines.insert(kid.as_u32());
            }
        }
    }

    let mut usage: HashMap<String, SessionUse> = HashMap::new();
    let mut listed: HashMap<String, Vec<ProcRow>> = HashMap::new();
    let mut add = |sid: &str, root: u32, origin: &'static str| {
        let u = usage.entry(sid.to_string()).or_default();
        let rows = listed.entry(sid.to_string()).or_default();
        let mut pids = Vec::new();
        tree(&children, Pid::from_u32(root), &mut pids, &mut HashSet::new());
        for pid in pids {
            let Some(p) = procs.get(&pid) else { continue };
            u.cpu += p.cpu_usage();
            u.mem += p.memory();
            if rows.iter().any(|r| r.pid == pid.as_u32()) {
                continue;
            }
            let cmd = p.cmd().join(" ");
            rows.push(ProcRow {
                pid: pid.as_u32(),
                ppid: p.parent().map_or(0, |pp| pp.as_u32()),
                name: p.name().to_string(),
                cmd: if cmd.is_empty() { p.name().to_string() } else { cmd.chars().take(400).collect() },
                cpu: p.cpu_usage(),
                mem: p.memory(),
                start: p.start_time(),
                origin,
                engine: engines.contains(&pid.as_u32()),
            });
        }
    };
    for (sid, pid) in &sidecars {
        add(sid, *pid, "agent");
    }
    for server in codex_servers {
        for child in children.get(&Pid::from_u32(server)).into_iter().flatten() {
            let Some(p) = procs.get(child) else { continue };
            let Some(cwd) = p.cwd() else { continue };
            let cwd = std::fs::canonicalize(cwd).unwrap_or_else(|_| cwd.to_path_buf());
            let owner = commands
                .iter()
                .flat_map(|(sid, items)| items.values().map(move |c| (sid, c)))
                .filter(|(_, c)| cwd.starts_with(&c.cwd) && c.since <= p.start_time() + 2)
                .max_by_key(|(_, c)| c.since)
                .map(|(sid, _)| sid.clone());
            if let Some(sid) = owner {
                add(&sid, child.as_u32(), "agent");
            }
        }
    }
    for (sid, pid) in crate::workspace::pty::shell_pids(app) {
        add(&sid, pid, "terminal");
    }
    (listed, usage, engines)
}

pub async fn kill(app: &Arc<App>, sid: &str, pid: u32, start: Option<u64>, sig: Sig, tree: bool) -> Value {
    let reply = |result: &str, reason: Option<String>, running: &[u32]| {
        let mut out = json!({
            "op": "session.killed",
            "sessionId": sid,
            "pid": pid,
            "signal": sig.name(),
            "tree": tree,
            "result": result,
            "running": running,
        });
        if let Some(reason) = reason {
            out["reason"] = json!(reason);
        }
        out
    };

    let checked = {
        let app = app.clone();
        let sid = sid.to_string();
        tokio::task::spawn_blocking(move || {
            let mut sys = System::new();
            sys.refresh_processes_specifics(ProcessRefreshKind::new().with_cmd(UpdateKind::Always).with_cwd(UpdateKind::Always));
            let (listed, _, engines) = attribute(&app, &sys);
            let picked = targets(&listed, &engines, std::process::id(), &sid, pid, start, tree)?;
            let signal = match sig {
                Sig::Term => Signal::Term,
                Sig::Kill => Signal::Kill,
            };
            let mut sent = 0;
            for (p, st) in &picked {
                let Some(proc_) = sys.process(Pid::from_u32(*p)) else { continue };
                if proc_.start_time() != *st {
                    continue;
                }
                if proc_.kill_with(signal).unwrap_or(false) {
                    sent += 1;
                }
            }
            Ok::<_, String>((sys, picked, sent))
        })
        .await
    };
    let (mut sys, picked, sent) = match checked {
        Ok(Ok(found)) => found,
        Ok(Err(reason)) => return reply("refused", Some(reason), &[]),
        Err(e) => return reply("refused", Some(format!("the process list could not be read: {e}")), &[]),
    };
    let pids: Vec<u32> = picked.iter().map(|(p, _)| *p).collect();
    eprintln!("yardd: session {sid}: SIG{} to {pids:?} ({sent} sent)", sig.name().to_uppercase());

    let deadline = Instant::now() + sig.grace();
    let running = loop {
        let running: Vec<u32> = picked.iter().filter(|(p, st)| alive(&mut sys, *p, *st)).map(|(p, _)| *p).collect();
        if running.is_empty() || Instant::now() >= deadline {
            break running;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    };

    if let Some(rows) = app.guard.inner.lock().unwrap().procs.get_mut(sid) {
        rows.retain(|r| !pids.contains(&r.pid) || running.contains(&r.pid));
    }
    if running.is_empty() {
        reply("killed", None, &running)
    } else if sent == 0 {
        reply("refused", Some("the system refused the signal (the process may belong to another user)".to_string()), &running)
    } else {
        reply("running", None, &running)
    }
}
