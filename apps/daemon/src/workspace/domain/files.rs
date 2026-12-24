use std::path::{Path, PathBuf};

pub fn absolute(path: &str, cwd: &Path, home: &Path) -> PathBuf {
    if path == "~" {
        return home.to_path_buf();
    }
    if let Some(rest) = path.strip_prefix("~/") {
        return home.join(rest);
    }
    let p = Path::new(path);
    if p.is_absolute() {
        p.to_path_buf()
    } else {
        cwd.join(p)
    }
}

pub fn without_position(path: &str) -> Vec<String> {
    let mut out = vec![path.to_string()];
    let mut cut = path;
    if let Some(i) = cut.rfind('#') {
        if is_anchor(&cut[i + 1..]) {
            cut = &cut[..i];
        }
    }
    for _ in 0..2 {
        match cut.rfind(':') {
            Some(i) if i > 0 && is_line_range(&cut[i + 1..]) => cut = &cut[..i],
            _ => break,
        }
    }
    if cut != path && !cut.is_empty() {
        out.push(cut.to_string());
    }
    out
}

fn is_anchor(s: &str) -> bool {
    let s = s.strip_prefix('L').unwrap_or(s);
    !s.is_empty() && s.chars().all(|c| c.is_ascii_digit() || matches!(c, '-' | 'L' | 'C'))
}

fn is_line_range(s: &str) -> bool {
    !s.is_empty() && s.chars().next().is_some_and(|c| c.is_ascii_digit()) && s.chars().all(|c| c.is_ascii_digit() || c == '-')
}

pub fn percent_decode(s: &str) -> Option<String> {
    if !s.contains('%') {
        return None;
    }
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = |b: u8| (b as char).to_digit(16);
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex(bytes[i + 1]), hex(bytes[i + 2])) {
                out.push((hi * 16 + lo) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).ok().filter(|d| d != s)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn positions_are_cut_only_from_the_end() {
        assert_eq!(without_position("a.ts"), vec!["a.ts"]);
        assert_eq!(without_position("a.ts:4"), vec!["a.ts:4", "a.ts"]);
        assert_eq!(without_position("a.ts:4:2"), vec!["a.ts:4:2", "a.ts"]);
        assert_eq!(without_position("a.ts#L4-L9"), vec!["a.ts#L4-L9", "a.ts"]);
        assert_eq!(without_position("notes#intro"), vec!["notes#intro"]);
        assert_eq!(without_position("C:12"), vec!["C:12", "C"]);
    }
}
