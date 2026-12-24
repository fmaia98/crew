use std::{
    ffi::OsStr,
    io,
    os::unix::process::CommandExt,
    path::Path,
    process::{Child, Command, Stdio},
};

#[cfg(target_os = "macos")]
pub fn schedule(bundle: &Path) -> io::Result<()> {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    let args: Vec<_> = args.iter().map(|arg| arg.as_os_str()).collect();
    launch_after_exit(Path::new("/usr/bin/open"), std::process::id(), bundle, &args)?;
    Ok(())
}

fn launch_after_exit(open: &Path, old_pid: u32, bundle: &Path, args: &[&OsStr]) -> io::Result<Child> {
    let mut command = Command::new("/bin/sh");
    command
        .args([
            "-c",
            r#"
            count=0
            while kill -0 "$1" 2>/dev/null; do
                [ "$count" -lt 150 ] || exit 1
                count=$((count + 1))
                sleep 0.1
            done
            shift
            exec "$@"
        "#,
            "crew-relaunch",
        ])
        .arg(old_pid.to_string())
        .arg(open)
        .arg(bundle);
    if !args.is_empty() {
        command.arg("--args").args(args);
    }
    command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).process_group(0).spawn()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::PermissionsExt, time::Duration};

    #[test]
    fn relaunch_waits_for_the_old_process_and_uses_normal_open() {
        let dir = std::env::temp_dir().join(format!("crew-relaunch-test-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let open = dir.join("open");
        let recorded = dir.join("arguments");
        fs::write(&open, "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$0.arguments\"\n").unwrap();
        fs::set_permissions(&open, fs::Permissions::from_mode(0o700)).unwrap();
        let bundle = dir.join("Crew With Spaces.app");
        let mut old = Command::new("/bin/sh").args(["-c", "exec sleep 10"]).spawn().unwrap();
        let mut relaunch = launch_after_exit(&open, old.id(), &bundle, &[OsStr::new("an argument")]).unwrap();
        std::thread::sleep(Duration::from_millis(250));
        let early = relaunch.try_wait().unwrap().is_some();
        old.kill().unwrap();
        old.wait().unwrap();
        assert!(relaunch.wait().unwrap().success());
        let written = Path::new(&open).with_extension("arguments");
        fs::rename(written, &recorded).unwrap();
        let args = fs::read_to_string(&recorded).unwrap();
        fs::remove_file(recorded).unwrap();
        fs::remove_file(open).unwrap();
        fs::remove_dir(dir).unwrap();
        assert!(!early, "the old and new copies could both open a window");
        assert_eq!(args, format!("{}\n--args\nan argument\n", bundle.display()));
    }
}
