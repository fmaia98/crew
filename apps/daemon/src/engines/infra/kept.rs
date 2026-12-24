use std::collections::HashMap;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use serde_json::Value;
use tokio::sync::mpsc;

use crate::engines::domain::kept::Out;

pub struct Sink {
    pub(in crate::engines) lines: bool,
    pub(in crate::engines) pending: Vec<u8>,
    pub(in crate::engines) at: u64,
    pub(in crate::engines) tx: mpsc::UnboundedSender<Out>,
}

impl Sink {
    pub(in crate::engines) fn feed(&mut self, offset: u64, data: &[u8]) {
        let end = offset + data.len() as u64;
        let seen = self.at + self.pending.len() as u64;
        if end <= seen {
            return;
        }
        let data = if offset < seen { &data[(seen - offset) as usize..] } else { data };
        if offset > seen {
            eprintln!("yardd: {} bytes of a process's output were lost", offset - seen);
            self.pending.clear();
            self.at = offset;
        }
        if !self.lines {
            let _ = self.tx.send(Out::Data(data.to_vec(), offset.max(seen)));
            self.at = end;
            return;
        }
        self.pending.extend_from_slice(data);
        let mut start = 0;
        while let Some(nl) = self.pending[start..].iter().position(|b| *b == b'\n') {
            let line = &self.pending[start..start + nl];
            let line_end = self.at + (start + nl + 1) as u64;
            let _ = self.tx.send(Out::Line(String::from_utf8_lossy(line).into_owned(), line_end));
            start += nl + 1;
        }
        self.pending.drain(..start);
        self.at += start as u64;
    }
}

pub struct Spec {
    pub program: String,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
    pub cwd: Option<String>,
    pub stderr: bool,
    pub pty: Option<(u16, u16)>,
    pub tag: Value,
}

impl Spec {
    pub fn from_command(cmd: &tokio::process::Command, tag: Value) -> Spec {
        let std = cmd.as_std();
        let mut env: HashMap<String, String> = std::env::vars().collect();
        for (k, v) in std.get_envs() {
            let k = k.to_string_lossy().into_owned();
            match v {
                Some(v) => {
                    env.insert(k, v.to_string_lossy().into_owned());
                }
                None => {
                    env.remove(&k);
                }
            }
        }
        let cwd = std.get_current_dir().map(Path::to_path_buf).or_else(|| std::env::current_dir().ok()).map(|d| d.to_string_lossy().into_owned());
        Spec {
            program: std.get_program().to_string_lossy().into_owned(),
            args: std.get_args().map(|a| a.to_string_lossy().into_owned()).collect(),
            env: env.into_iter().collect(),
            cwd,
            stderr: false,
            pty: None,
            tag,
        }
    }
}

fn exe() -> Result<PathBuf> {
    let exe = std::env::current_exe()?;
    let text = exe.to_string_lossy();
    Ok(match text.strip_suffix(" (deleted)") {
        Some(path) => PathBuf::from(path),
        None => exe,
    })
}

fn under_systemd() -> bool {
    if std::env::var_os("INVOCATION_ID").is_none() {
        return false;
    }
    match std::env::var("SYSTEMD_EXEC_PID") {
        Ok(pid) => pid.trim() == std::process::id().to_string(),
        Err(_) => std::fs::read_to_string(format!("/proc/{}/comm", unsafe { libc::getppid() })).is_ok_and(|c| c.trim() == "systemd"),
    }
}

pub fn launch(data: &Path, socket: &Path) -> Result<()> {
    let exe = exe()?;
    std::fs::create_dir_all(data)?;
    if under_systemd() {
        let unit = format!("yard-keeper-{:012x}", crate::engines::infra::keeper::hash(&data.to_string_lossy()) & 0xffff_ffff_ffff);
        let mut cmd = std::process::Command::new("systemd-run");
        cmd.args(["--user", "--quiet", "--collect", &format!("--unit={unit}"), "--description=Crew keeper"]);
        if let Ok(secs) = std::env::var("YARD_KEEPER_ORPHAN_SECS") {
            cmd.arg(format!("--setenv=YARD_KEEPER_ORPHAN_SECS={secs}"));
        }
        cmd.arg("--").arg(&exe).arg("keeper").arg("--socket").arg(socket);
        match cmd.output() {
            Ok(out) if out.status.success() => return Ok(()),
            Ok(out) => eprintln!("yardd: systemd-run could not start the keeper: {}", String::from_utf8_lossy(&out.stderr).trim()),
            Err(e) => eprintln!("yardd: systemd-run: {e}"),
        }
        eprintln!("yardd: starting the keeper inside yardd's service instead; a restart of the service will stop its processes");
    }
    let log = std::fs::OpenOptions::new().create(true).append(true).open(data.join("keeper.log"))?;
    let mut cmd = std::process::Command::new(&exe);
    cmd.arg("keeper").arg("--socket").arg(socket).current_dir("/").stdin(std::process::Stdio::null()).stdout(log.try_clone()?).stderr(log);
    unsafe {
        use std::os::unix::process::CommandExt;

        cmd.pre_exec(|| {
            libc::setsid();
            Ok(())
        });
    }
    let mut child = cmd.spawn().context("could not start the keeper")?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sink(lines: bool) -> (Sink, mpsc::UnboundedReceiver<Out>) {
        let (tx, rx) = mpsc::unbounded_channel();
        (Sink { lines, pending: Vec::new(), at: 0, tx }, rx)
    }

    fn drain(rx: &mut mpsc::UnboundedReceiver<Out>) -> Vec<(String, u64)> {
        let mut out = Vec::new();
        while let Ok(o) = rx.try_recv() {
            if let Out::Line(l, end) = o {
                out.push((l, end));
            }
        }
        out
    }

    #[test]
    fn lines_carry_the_offset_where_they_end() {
        let (mut s, mut rx) = sink(true);
        s.feed(0, b"{\"a\":1}\n{\"b\"");
        s.feed(12, b":2}\n");
        assert_eq!(drain(&mut rx), vec![("{\"a\":1}".to_string(), 8), ("{\"b\":2}".to_string(), 16)]);
    }

    #[test]
    fn a_replay_that_overlaps_what_was_handled_is_not_handled_twice() {
        let (mut s, mut rx) = sink(true);
        s.feed(0, b"one\ntwo\n");
        assert_eq!(drain(&mut rx).len(), 2);
        s.feed(4, b"two\nthree\n");
        assert_eq!(drain(&mut rx), vec![("three".to_string(), 14)]);
    }

    #[test]
    fn a_restarted_reader_starts_at_the_saved_offset() {
        let (tx, mut rx) = mpsc::unbounded_channel();
        let mut s = Sink { lines: true, pending: Vec::new(), at: 8, tx };
        s.feed(8, b"three\n");
        assert_eq!(drain(&mut rx), vec![("three".to_string(), 14)]);
    }

    #[test]
    fn lost_output_drops_the_half_line_before_it() {
        let (mut s, mut rx) = sink(true);
        s.feed(0, b"whole\nhal");
        s.feed(20, b"next\n");
        assert_eq!(drain(&mut rx), vec![("whole".to_string(), 6), ("next".to_string(), 25)]);
    }

    #[test]
    fn terminal_output_keeps_its_offsets() {
        let (mut s, mut rx) = sink(false);
        s.feed(0, b"abc");
        s.feed(2, b"cde");
        let mut got = Vec::new();
        while let Ok(Out::Data(d, at)) = rx.try_recv() {
            got.push((d, at));
        }
        assert_eq!(got, vec![(b"abc".to_vec(), 0), (b"de".to_vec(), 3)]);
    }
}
