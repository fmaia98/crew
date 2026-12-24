use std::{
    fs, io,
    path::{Path, PathBuf},
};

pub const NAME: &str = "Crew.app";

pub fn bundle_of(exe: &Path) -> Option<PathBuf> {
    let macos = exe.parent()?;
    let contents = macos.parent()?;
    let bundle = contents.parent()?;
    let shaped = macos.file_name()? == "MacOS" && contents.file_name()? == "Contents" && bundle.extension()? == "app";
    shaped.then(|| bundle.to_path_buf())
}

pub fn is_old_name(bundle: &Path) -> bool {
    let Some(name) = bundle.file_name().and_then(|n| n.to_str()) else { return false };
    let name = name.to_ascii_lowercase();
    name.starts_with("switchyard") && name.ends_with(".app")
}

#[derive(Debug, PartialEq, Eq)]
pub enum Plan {
    Keep,
    Rename { from: PathBuf, to: PathBuf },
    Taken(PathBuf),
}

pub fn plan(bundle: &Path, exists: impl Fn(&Path) -> bool) -> Plan {
    if !is_old_name(bundle) {
        return Plan::Keep;
    }
    let Some(dir) = bundle.parent() else { return Plan::Keep };
    let to = dir.join(NAME);
    if exists(&to) {
        return Plan::Taken(to);
    }
    Plan::Rename { from: bundle.to_path_buf(), to }
}

pub fn writable(dir: &Path) -> bool {
    let probe = dir.join(format!(".crew-rename-check-{}", std::process::id()));
    let ok = fs::create_dir(&probe).is_ok();
    if ok {
        let _ = fs::remove_dir(&probe);
    }
    ok
}

pub fn rename(from: &Path, to: &Path) -> Result<(), String> {
    if to.exists() {
        return Err(format!("{} already exists", to.display()));
    }
    fs::rename(from, to).map_err(|e| match e.kind() {
        io::ErrorKind::PermissionDenied => format!("{} is not writable", from.parent().unwrap_or(from).display()),
        _ => e.to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("crew-bundle-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn the_bundle_is_three_folders_up_from_the_executable() {
        let exe = Path::new("/Applications/Switchyard.app/Contents/MacOS/crew");
        assert_eq!(bundle_of(exe), Some(PathBuf::from("/Applications/Switchyard.app")));
        assert_eq!(bundle_of(Path::new("/repo/target/debug/crew")), None);
    }

    #[test]
    fn only_the_old_product_name_is_renamed() {
        for old in ["Switchyard.app", "Switchyard 2.app", "switchyard.app"] {
            assert!(is_old_name(&Path::new("/Applications").join(old)), "{old}");
        }
        for kept in ["Crew.app", "My Crew.app", "Work.app", "Switchyard"] {
            assert!(!is_old_name(&Path::new("/Applications").join(kept)), "{kept}");
        }
    }

    #[test]
    fn an_old_bundle_becomes_crew_next_to_it() {
        let plan = plan(Path::new("/Applications/Switchyard.app"), |_| false);
        assert_eq!(plan, Plan::Rename { from: PathBuf::from("/Applications/Switchyard.app"), to: PathBuf::from("/Applications/Crew.app") });
        assert_eq!(super::plan(Path::new("/Applications/Crew.app"), |_| false), Plan::Keep);
    }

    #[test]
    fn an_existing_crew_app_is_never_replaced() {
        let plan = plan(Path::new("/Applications/Switchyard.app"), |p| p.ends_with("Crew.app"));
        assert_eq!(plan, Plan::Taken(PathBuf::from("/Applications/Crew.app")));

        let dir = tmp("taken");
        let (from, to) = (dir.join("Switchyard.app"), dir.join(NAME));
        fs::create_dir_all(from.join("Contents")).unwrap();
        fs::create_dir_all(&to).unwrap();
        assert!(rename(&from, &to).is_err());
        assert!(from.join("Contents").is_dir(), "the old bundle is untouched");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_rename_moves_the_whole_bundle() {
        let dir = tmp("moves");
        let (from, to) = (dir.join("Switchyard.app"), dir.join(NAME));
        fs::create_dir_all(from.join("Contents/MacOS")).unwrap();
        fs::write(from.join("Contents/MacOS/crew"), "bin").unwrap();
        assert!(writable(&dir));
        rename(&from, &to).unwrap();
        assert!(!from.exists());
        assert_eq!(fs::read_to_string(to.join("Contents/MacOS/crew")).unwrap(), "bin");
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn a_folder_that_needs_an_administrator_is_left_alone() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tmp("locked");
        let from = dir.join("Switchyard.app");
        fs::create_dir_all(&from).unwrap();
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o555)).unwrap();
        if !writable(&dir) {
            assert!(rename(&from, &dir.join(NAME)).unwrap_err().contains("not writable"));
            assert!(from.is_dir());
        }
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o755)).unwrap();
        let _ = fs::remove_dir_all(&dir);
    }
}
