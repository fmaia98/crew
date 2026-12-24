use std::collections::hash_map::DefaultHasher;
use std::ffi::CString;
use std::fs;
use std::fs::File;
use std::hash::{Hash, Hasher};
use std::io::Read;
use std::os::fd::{AsRawFd, FromRawFd};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::MetadataExt;
use std::path::{Component, Path};

use anyhow::{Context, Result};

pub const MAX_BYTES: usize = 1024 * 1024;

pub fn open_at(dir: &File, name: &CString, flags: libc::c_int) -> Result<File> {
    let fd = unsafe { libc::openat(dir.as_raw_fd(), name.as_ptr(), flags | libc::O_CLOEXEC | libc::O_NOFOLLOW, 0o600) };
    if fd < 0 {
        return Err(std::io::Error::last_os_error()).context("could not open the Markdown file or folder");
    }
    Ok(unsafe { File::from_raw_fd(fd) })
}

pub fn target(cwd: &Path, requested: &Path) -> Result<(File, CString)> {
    let root = fs::canonicalize(cwd).context("the session folder is unavailable")?;
    let relative = if requested.is_absolute() {
        requested.strip_prefix(cwd).or_else(|_| requested.strip_prefix(&root)).context("Markdown editing stays inside the session folder")?
    } else {
        requested
    };
    let ext = relative.extension().and_then(|value| value.to_str()).unwrap_or_default();
    anyhow::ensure!(ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("markdown"), "only Markdown files can be edited here");
    let mut parts = relative.components().peekable();
    let mut dir = File::open(root).context("could not open the session folder")?;
    while let Some(part) = parts.next() {
        let name = match part {
            Component::CurDir => continue,
            Component::Normal(name) => CString::new(name.as_bytes()).context("invalid Markdown path")?,
            _ => anyhow::bail!("Markdown editing stays inside the session folder"),
        };
        if parts.peek().is_none() {
            return Ok((dir, name));
        }
        dir = open_at(&dir, &name, libc::O_RDONLY | libc::O_DIRECTORY)?;
    }
    anyhow::bail!("missing Markdown path")
}

pub fn read(dir: &File, name: &CString) -> Result<(String, fs::Metadata)> {
    let file = open_at(dir, name, libc::O_RDONLY | libc::O_NONBLOCK)?;
    let meta = file.metadata()?;
    anyhow::ensure!(meta.is_file() && meta.nlink() == 1, "Markdown must be a regular file in the session folder");
    anyhow::ensure!(meta.len() <= MAX_BYTES as u64, "Markdown editing supports files up to 1 MiB");
    let mut text = String::new();
    file.take((MAX_BYTES + 1) as u64).read_to_string(&mut text).context("Markdown must be UTF-8 text")?;
    anyhow::ensure!(text.len() <= MAX_BYTES && !text.contains('\0'), "invalid Markdown text");
    Ok((text, meta))
}

pub fn file_id(path: &Path) -> String {
    let mut hash = DefaultHasher::new();
    path.hash(&mut hash);
    format!("md-{:x}", hash.finish())
}
