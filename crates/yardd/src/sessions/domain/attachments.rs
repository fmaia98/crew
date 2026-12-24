use serde_json::Value;

use crate::shared::file_size::human_size;

pub const WS_MAX_MESSAGE: usize = 32 * 1024 * 1024;

const INLINE_IMAGES: [&str; 4] = ["image/png", "image/jpeg", "image/gif", "image/webp"];

pub fn sanitize(name: &str) -> String {
    let last = name.rsplit(['/', '\\']).find(|s| !s.trim().is_empty()).unwrap_or("");
    let cleaned: String = last.chars().filter(|c| !c.is_control()).map(|c| if c == ':' { '_' } else { c }).collect();
    let cleaned = cleaned.trim().trim_start_matches(['.', '-', ' ']);
    let mut out: String = cleaned.chars().take(120).collect();
    if cleaned.chars().count() > 120 {
        if let Some(ext) = cleaned.rsplit_once('.').map(|(_, e)| e).filter(|e| e.len() <= 10 && !e.is_empty()) {
            out = format!("{}.{ext}", out.chars().take(119 - ext.len()).collect::<String>());
        }
    }
    if out.is_empty() {
        "file".to_string()
    } else {
        out
    }
}

fn sniff(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("image/jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

pub fn mime_for(claimed: &str, bytes: &[u8]) -> String {
    if let Some(real) = sniff(bytes) {
        return real.to_string();
    }
    let claimed = claimed.trim().to_ascii_lowercase();
    let well_formed = claimed.len() <= 100
        && claimed.split_once('/').is_some_and(|(a, b)| {
            let ok = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || "+-.".contains(c));
            ok(a) && ok(b)
        });
    if !well_formed || INLINE_IMAGES.contains(&claimed.as_str()) {
        return "application/octet-stream".to_string();
    }
    claimed
}

pub fn is_inline_image(attachment: &Value) -> bool {
    attachment["mime"].as_str().is_some_and(|m| INLINE_IMAGES.contains(&m))
}

pub fn prompt_text(text: &str, attachments: &[Value]) -> String {
    if attachments.is_empty() {
        return text.to_string();
    }
    let mut out = text.trim_end().to_string();
    if !out.is_empty() {
        out.push_str("\n\n");
    }
    out.push_str("Attached files:");
    for a in attachments {
        out.push_str(&format!(
            "\n- {} ({}, {})",
            a["path"].as_str().unwrap_or(""),
            a["mime"].as_str().unwrap_or(""),
            human_size(a["size"].as_u64().unwrap_or(0)),
        ));
    }
    out
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn names_are_one_safe_path_component() {
        assert_eq!(sanitize("../../etc/passwd"), "passwd");
        assert_eq!(sanitize("..\\..\\boot.ini"), "boot.ini");
        assert_eq!(sanitize(".."), "file");
        assert_eq!(sanitize("../"), "file");
        assert_eq!(sanitize(".bashrc"), "bashrc");
        assert_eq!(sanitize("--rf.txt"), "rf.txt");
        assert_eq!(sanitize(""), "file");
        assert_eq!(sanitize("a\nb\u{0}.png"), "ab.png");
        assert_eq!(sanitize("screen shot.png"), "screen shot.png");
        let long = format!("{}.png", "x".repeat(300));
        let cut = sanitize(&long);
        assert!(cut.ends_with(".png") && cut.chars().count() <= 120, "{cut}");
    }

    #[test]
    fn inline_image_types_must_match_the_bytes() {
        assert_eq!(mime_for("image/png", b"\x89PNG\r\n\x1a\n...."), "image/png");
        assert_eq!(mime_for("application/octet-stream", b"\x89PNG\r\n\x1a\n"), "image/png");
        assert_eq!(mime_for("image/png", b"not a png"), "application/octet-stream");
        assert_eq!(mime_for("text/plain", b"hello"), "text/plain");
        assert_eq!(mime_for("text/<script>", b"hello"), "application/octet-stream");
        assert_eq!(mime_for("", b"hello"), "application/octet-stream");
    }

    #[test]
    fn the_prompt_lists_attachment_paths() {
        let a = json!({ "path": "/d/attachments/a1/notes.txt", "mime": "text/plain", "size": 2048 });
        assert_eq!(prompt_text("hi", &[]), "hi");
        assert_eq!(prompt_text("hi", std::slice::from_ref(&a)), "hi\n\nAttached files:\n- /d/attachments/a1/notes.txt (text/plain, 2 KB)");
        assert_eq!(prompt_text("", &[a]), "Attached files:\n- /d/attachments/a1/notes.txt (text/plain, 2 KB)");
    }
}
