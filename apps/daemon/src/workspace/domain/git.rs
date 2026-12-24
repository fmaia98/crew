use serde_json::{json, Value};

pub fn slug(text: &str) -> String {
    let mut out = String::new();
    for word in text.split(|c: char| !c.is_ascii_alphanumeric()).filter(|w| !w.is_empty()).take(5) {
        if out.len() + word.len() + 1 > 32 {
            break;
        }
        if !out.is_empty() {
            out.push('-');
        }
        out.push_str(&word.to_ascii_lowercase());
    }
    if out.is_empty() {
        "session".to_string()
    } else {
        out
    }
}

pub fn last_lines(text: &str, n: usize) -> String {
    let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    lines[lines.len().saturating_sub(n)..].join("\n")
}

pub fn parse_numstat(out: &str) -> Vec<Value> {
    let mut fields = out.split('\0');
    let mut files = Vec::new();
    while let Some(row) = fields.next() {
        let mut parts = row.splitn(3, '\t');
        let (Some(added), Some(removed), Some(path)) = (parts.next(), parts.next(), parts.next()) else { continue };
        let mut file = json!({
            "path": path,
            "added": added.parse::<u64>().ok(),
            "removed": removed.parse::<u64>().ok(),
        });
        if path.is_empty() {
            let (Some(from), Some(to)) = (fields.next(), fields.next()) else { break };
            file["path"] = json!(to);
            file["from"] = json!(from);
        }
        files.push(file);
    }
    files
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numstat_names_a_rename_by_its_old_and_new_path() {
        let out = "1\t1\t\0src/greet.ts\0src/hello.ts\x003\t0\tREADME.md\0-\t-\tlogo.png\0";
        let files = parse_numstat(out);
        assert_eq!(files.len(), 3);
        assert_eq!(files[0], json!({ "path": "src/hello.ts", "from": "src/greet.ts", "added": 1, "removed": 1 }));
        assert_eq!(files[1], json!({ "path": "README.md", "added": 3, "removed": 0 }));
        assert_eq!(files[2], json!({ "path": "logo.png", "added": null, "removed": null }));
    }

    #[test]
    fn keeps_the_last_non_empty_lines() {
        assert_eq!(last_lines("a\n\nb\nc\n", 2), "b\nc");
        assert_eq!(last_lines("", 3), "");
    }
}
