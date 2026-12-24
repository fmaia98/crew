use std::ffi::CString;
use std::fs::File;
use std::io::Write;
use std::os::fd::AsRawFd;
use std::os::unix::fs::MetadataExt;
use std::path::Path;
use std::sync::Mutex;

use anyhow::{Context, Result};
use serde_json::{json, Value};
use tokio::sync::mpsc::UnboundedSender;

use crate::app::App;
use crate::artifacts::infra::markdown_file::{file_id, open_at, read, target, MAX_BYTES};

static WRITES: Mutex<()> = Mutex::new(());

fn write(app: &App, dir: &File, name: &CString, base: &str, text: &str) -> Result<()> {
    anyhow::ensure!(text.len() <= MAX_BYTES && !text.contains('\0'), "invalid Markdown text");
    let _lock = WRITES.lock().unwrap();
    let (on_disk, meta) = read(dir, name)?;
    anyhow::ensure!(on_disk == base, "The file changed on disk. Reload it before saving.");
    if on_disk == text {
        return Ok(());
    }
    let tmp = CString::new(format!(".{}.tmp", app.id("crew-markdown-")))?;
    let mut output = open_at(dir, &tmp, libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL)?;
    let replace = (|| {
        output.write_all(text.as_bytes())?;
        output.set_permissions(meta.permissions())?;
        output.sync_all()?;
        let (current, stat) = read(dir, name)?;
        anyhow::ensure!(current == base && stat.ino() == meta.ino() && stat.dev() == meta.dev(), "The file changed on disk. Reload it before saving.");
        let fd = dir.as_raw_fd();
        let result = unsafe { libc::renameat(fd, tmp.as_ptr(), fd, name.as_ptr()) };
        if result != 0 {
            return Err(std::io::Error::last_os_error()).context("could not replace the Markdown file");
        }
        Ok(())
    })();
    if replace.is_err() {
        unsafe { libc::unlinkat(dir.as_raw_fd(), tmp.as_ptr(), 0) };
    }
    replace
}

fn announce(app: &App, sid: &str, cwd: &Path, path: &Path, id: &str, text: &str) -> Result<()> {
    let title = path.file_name().context("missing Markdown file name")?.to_string_lossy();
    let preview: String = text.chars().take(400).collect();
    crate::artifacts::application::artifacts::publish(
        app,
        sid,
        json!({
            "id": id, "kind": "markdown", "title": title, "source": "File",
            "summary": path.to_string_lossy(), "data": { "path": cwd.join(path).to_string_lossy(), "preview": preview },
        }),
    )
}

pub fn handle(app: &App, direct: &UnboundedSender<String>, msg: &Value) -> Result<()> {
    let sid = msg["sessionId"].as_str().context("missing sessionId")?;
    let path = msg["path"].as_str().context("missing Markdown path")?;
    let meta = app.meta(sid).context("no such session")?;
    let cwd = Path::new(&meta.cwd);
    let resolved;
    let path = if msg["op"] == "markdown.open" {
        resolved = crate::workspace::files::resolve(path, cwd, cwd)?;
        let relative = resolved.strip_prefix(cwd).context("Markdown editing stays inside the session folder")?;
        relative.components().collect::<std::path::PathBuf>()
    } else {
        let requested = Path::new(path);
        requested.strip_prefix(cwd).unwrap_or(requested).components().collect()
    };
    let (dir, name) = target(cwd, &path)?;
    let mut reply = match msg["op"].as_str() {
        Some("markdown.open") => {
            let id = file_id(&path);
            let (text, _) = read(&dir, &name)?;
            if crate::artifacts::application::artifacts::title_for(app, sid, &id, "markdown").is_err() {
                announce(app, sid, cwd, &path, &id, &text)?;
            }
            json!({ "op": "markdown.opened", "id": id })
        }
        Some("markdown.get") => json!({ "op": "markdown.data", "text": read(&dir, &name)?.0 }),
        Some("markdown.save") => {
            let base = msg["base"].as_str().context("missing previous Markdown text")?;
            let text = msg["text"].as_str().context("missing Markdown text")?;
            write(app, &dir, &name, base, text)?;
            let id = file_id(&path);
            if crate::artifacts::application::artifacts::title_for(app, sid, &id, "markdown").is_ok() {
                if let Err(error) = announce(app, sid, cwd, &path, &id, text) {
                    eprintln!("yardd: Markdown saved but its Canvas card could not be updated: {error:#}");
                }
            }
            json!({ "op": "markdown.saved" })
        }
        _ => anyhow::bail!("unknown Markdown op"),
    };
    reply["sessionId"] = json!(sid);
    reply["ref"] = msg["ref"].clone();
    let _ = direct.send(reply.to_string());
    Ok(())
}
