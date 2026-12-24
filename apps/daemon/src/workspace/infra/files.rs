use std::fs;
use std::path::{Path, PathBuf};

use anyhow::{bail, Result};

use crate::workspace::domain::files::{absolute, percent_decode, without_position};

pub fn resolve(raw: &str, cwd: &Path, home: &Path) -> Result<PathBuf> {
    let raw = raw.trim().trim_start_matches('<').trim_end_matches('>');
    if raw.is_empty() {
        bail!("the link has no path");
    }
    let (body, sandbox) = if let Some(rest) = strip_prefix_ci(raw, "file://") {
        let rest = rest.strip_prefix("localhost").unwrap_or(rest);
        if !rest.starts_with('/') {
            bail!("{raw} is not a local file");
        }
        (rest, false)
    } else if let Some(rest) = strip_prefix_ci(raw, "sandbox:") {
        (rest, true)
    } else {
        (raw, false)
    };

    let mut tried: Vec<PathBuf> = Vec::new();
    let decoded = percent_decode(body);
    for text in [Some(body.to_string()), decoded].into_iter().flatten() {
        for variant in without_position(&text) {
            let path = absolute(&variant, cwd, home);
            if !tried.contains(&path) {
                tried.push(path);
            }
        }
    }
    if sandbox {
        if let Some(name) = Path::new(body).file_name() {
            tried.push(cwd.join(name));
        }
    }

    let mut folder = None;
    for path in &tried {
        match fs::metadata(path) {
            Ok(m) if m.is_file() => return Ok(path.clone()),
            Ok(m) if m.is_dir() => folder = folder.or(Some(path.clone())),
            _ => {}
        }
    }
    match folder {
        Some(path) => bail!("{} is a folder, not a file", path.display()),
        None => bail!("{} was not found", tried.first().map(|p| p.display().to_string()).unwrap_or_else(|| raw.to_string())),
    }
}

fn strip_prefix_ci<'a>(s: &'a str, prefix: &str) -> Option<&'a str> {
    s.get(..prefix.len()).filter(|head| head.eq_ignore_ascii_case(prefix)).map(|_| &s[prefix.len()..])
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Tree {
        root: PathBuf,
    }

    impl Tree {
        fn new(name: &str) -> Tree {
            let root = std::env::temp_dir().join(format!("yardd-files-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&root);
            fs::create_dir_all(root.join("work/src")).unwrap();
            fs::create_dir_all(root.join("home/notes")).unwrap();
            fs::write(root.join("work/report.csv"), "a,b\n").unwrap();
            fs::write(root.join("work/src/main.ts"), "x").unwrap();
            fs::write(root.join("work/my report.csv"), "a").unwrap();
            fs::write(root.join("home/notes/todo.md"), "t").unwrap();
            Tree { root }
        }
        fn cwd(&self) -> PathBuf {
            self.root.join("work")
        }
        fn home(&self) -> PathBuf {
            self.root.join("home")
        }
        fn get(&self, raw: &str) -> Result<PathBuf> {
            resolve(raw, &self.cwd(), &self.home())
        }
    }

    impl Drop for Tree {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    #[test]
    fn every_dialect_finds_the_file() {
        let t = Tree::new("dialects");
        let report = t.cwd().join("report.csv");
        let abs = report.to_string_lossy().to_string();
        for raw in [
            abs.clone(),
            "report.csv".into(),
            "./report.csv".into(),
            format!("<{abs}>"),
            format!("file://{abs}"),
            format!("file://localhost{abs}"),
            "sandbox:/mnt/data/report.csv".into(),
            format!("sandbox:{abs}"),
            format!("{abs}:12"),
            "report.csv:12:4".into(),
            "report.csv#L12".into(),
            "report.csv#L12-L20".into(),
        ] {
            assert_eq!(t.get(&raw).unwrap(), report, "{raw}");
        }
        assert_eq!(t.get("src/main.ts:42").unwrap(), t.cwd().join("src/main.ts"));
        assert_eq!(t.get("~/notes/todo.md").unwrap(), t.home().join("notes/todo.md"));
        assert_eq!(t.get("my%20report.csv").unwrap(), t.cwd().join("my report.csv"));
        assert_eq!(t.get("my report.csv").unwrap(), t.cwd().join("my report.csv"));
    }

    #[test]
    fn missing_files_folders_and_remote_urls_are_refused() {
        let t = Tree::new("refused");
        let missing = t.get("nope.csv").unwrap_err().to_string();
        assert!(missing.contains("nope.csv was not found"), "{missing}");
        let folder = t.get("src").unwrap_err().to_string();
        assert!(folder.contains("is a folder"), "{folder}");
        assert!(t.get("file://example.com/etc/passwd").is_err());
        assert!(t.get("   ").is_err());
    }
}
