use std::collections::{HashMap, HashSet};
use std::time::Duration;

use sysinfo::Pid;

pub const GB: f64 = 1024.0 * 1024.0 * 1024.0;

pub fn gb_text(bytes: u64) -> String {
    let gb = bytes as f64 / GB;
    if (gb - gb.round()).abs() < 0.05 {
        format!("{:.0}", gb.round())
    } else {
        format!("{gb:.1}")
    }
}

#[derive(Clone)]
pub struct ProcRow {
    pub(in crate::hosts) pid: u32,
    pub(in crate::hosts) ppid: u32,
    pub(in crate::hosts) name: String,
    pub(in crate::hosts) cmd: String,
    pub(in crate::hosts) cpu: f32,
    pub(in crate::hosts) mem: u64,
    pub(in crate::hosts) start: u64,
    pub(in crate::hosts) origin: &'static str,
    pub(in crate::hosts) engine: bool,
}

pub fn tree(children: &HashMap<Pid, Vec<Pid>>, root: Pid, out: &mut Vec<Pid>, seen: &mut HashSet<Pid>) {
    if !seen.insert(root) {
        return;
    }
    if let Some(kids) = children.get(&root) {
        for &kid in kids {
            tree(children, kid, out, seen);
        }
    }
    out.push(root);
}

pub fn is_shell_command(cmd: &str) -> bool {
    let mut words = cmd.split_whitespace();
    let shell = words.next().and_then(|w| w.rsplit('/').next()).unwrap_or("");
    ["sh", "bash", "zsh", "dash", "fish"].contains(&shell) && words.any(|w| w.starts_with('-') && !w.starts_with("--") && w.contains('c'))
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Sig {
    Term,
    Kill,
}

impl Sig {
    pub fn parse(name: &str) -> Option<Sig> {
        match name {
            "term" => Some(Sig::Term),
            "kill" => Some(Sig::Kill),
            _ => None,
        }
    }

    pub(in crate::hosts) fn name(self) -> &'static str {
        match self {
            Sig::Term => "term",
            Sig::Kill => "kill",
        }
    }

    pub(in crate::hosts) fn grace(self) -> Duration {
        match self {
            Sig::Term => Duration::from_secs(3),
            Sig::Kill => Duration::from_secs(2),
        }
    }
}

pub fn targets(
    listed: &HashMap<String, Vec<ProcRow>>,
    engines: &HashSet<u32>,
    own: u32,
    sid: &str,
    pid: u32,
    start: Option<u64>,
    tree: bool,
) -> Result<Vec<(u32, u64)>, String> {
    if pid <= 1 {
        return Err(format!("pid {pid} belongs to the system, not to this session"));
    }
    if pid == own {
        return Err(format!("pid {pid} is Crew's own daemon"));
    }
    let engine = || "it is the session's agent, which may serve other sessions too. Use Stop, or delete the session".to_string();
    if engines.contains(&pid) {
        return Err(engine());
    }
    let rows: &[ProcRow] = listed.get(sid).map(Vec::as_slice).unwrap_or(&[]);
    let Some(row) = rows.iter().find(|r| r.pid == pid) else {
        return Err(format!("pid {pid} is not one of this session's processes (it may have ended)"));
    };
    if row.engine {
        return Err(engine());
    }
    if start.is_some_and(|s| s != row.start) {
        return Err(format!("pid {pid} is now a different process"));
    }

    fn below(rows: &[ProcRow], row: &ProcRow, out: &mut Vec<(u32, u64)>, seen: &mut HashSet<u32>) {
        if !seen.insert(row.pid) {
            return;
        }
        for kid in rows.iter().filter(|r| r.ppid == row.pid && r.pid != row.pid) {
            below(rows, kid, out, seen);
        }
        out.push((row.pid, row.start));
    }
    let mut picked = Vec::new();
    if tree {
        below(rows, row, &mut picked, &mut HashSet::new());
    } else {
        picked.push((row.pid, row.start));
    }
    for (p, _) in &picked {
        if engines.contains(p) || rows.iter().any(|r| r.pid == *p && r.engine) {
            return Err(engine());
        }
        if listed.iter().any(|(other, rows)| other != sid && rows.iter().any(|r| r.pid == *p)) {
            return Err(format!("pid {p} is shared with another session"));
        }
    }
    Ok(picked)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(pid: u32, ppid: u32, start: u64, engine: bool) -> ProcRow {
        ProcRow { pid, ppid, name: "p".into(), cmd: "p".into(), cpu: 0.0, mem: 0, start, origin: "agent", engine }
    }

    fn fixture() -> (HashMap<String, Vec<ProcRow>>, HashSet<u32>) {
        let mut listed = HashMap::new();
        listed.insert(
            "s1".to_string(),
            vec![
                row(10, 1, 100, true),
                row(11, 10, 101, true),
                row(12, 11, 102, false),
                row(13, 12, 103, false),
                row(14, 12, 104, false),
                row(20, 5, 200, false),
            ],
        );
        listed.insert("s2".to_string(), vec![row(30, 1, 300, false)]);
        (listed, [10, 11, 99].into_iter().collect())
    }

    #[test]
    fn a_listed_process_is_signalled_alone_unless_its_tree_is_asked_for() {
        let (listed, engines) = fixture();
        assert_eq!(targets(&listed, &engines, 7, "s1", 12, Some(102), false), Ok(vec![(12, 102)]));
        assert_eq!(targets(&listed, &engines, 7, "s1", 12, None, true), Ok(vec![(13, 103), (14, 104), (12, 102)]));
        assert_eq!(targets(&listed, &engines, 7, "s1", 20, None, true), Ok(vec![(20, 200)]));
    }

    #[test]
    fn refuses_what_is_not_the_sessions_to_kill() {
        let (mut listed, engines) = fixture();
        let refused =
            |listed: &HashMap<String, Vec<ProcRow>>, pid: u32, start: Option<u64>| targets(listed, &engines, 7, "s1", pid, start, false).expect_err("refused");
        assert!(refused(&listed, 1, None).contains("system"));
        assert!(refused(&listed, 0, None).contains("system"));
        assert!(refused(&listed, 7, None).contains("own daemon"));
        assert!(refused(&listed, 10, None).contains("agent"));
        assert!(refused(&listed, 11, None).contains("agent"));
        assert!(refused(&listed, 99, None).contains("agent"));
        assert!(refused(&listed, 30, None).contains("not one of this session's"));
        assert!(refused(&listed, 12, Some(999)).contains("different process"));
        listed.get_mut("s2").unwrap().push(row(13, 12, 103, false));
        assert!(refused(&listed, 13, None).contains("shared"));
        assert!(targets(&listed, &engines, 7, "s1", 12, None, true).unwrap_err().contains("shared"));
    }
}
