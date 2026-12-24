use serde_json::{json, Value};

pub fn expected_frames(msg: &Value) -> Option<u64> {
    let directions = msg["directions"].as_u64().filter(|n| *n > 0)?;
    let sizes = msg["sizes"].as_array().map(|l| l.len() as u64).filter(|n| *n > 0).unwrap_or(1);
    Some(directions * sizes)
}

pub const TOOL: &str = "design_with_claude";

pub fn definition() -> Value {
    let text = |d: &str| json!({ "type": "string", "description": d });
    let list = |d: &str| json!({ "type": "array", "items": { "type": "string" }, "description": d });
    json!({
        "name": TOOL,
        "description": "Offer the user a Claude design sub-session for UI or visual design work: a new screen, a redesign, a layout, a look, mockups or design directions. Claude does the visual design in Claude Design while you keep the rest of the work. Call it when the user asks for design, or when the task needs a visual design before you can build it, instead of designing it yourself. It starts nothing: the user sees a card with your brief and decides. After calling it, say in one line that the design is with the user, then go on with work that does not depend on it, or end your turn. A message tells you if they keep the design with you; the chosen design comes back as a message.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "brief": text("What to design, for whom, and what good looks like, in a few sentences. Name the constraints: keep the app's tokens and components, what must not change."),
                "screens": list("The screens or states to design, one per item: \"Billing overview\", \"Invoices, empty state\"."),
                "sizes": list("Which sizes: \"desktop\" (1440x900), \"iphone\" (390x844). Both when unsure."),
                "directions": { "type": "integer", "minimum": 1, "maximum": 4, "description": "How many distinct design directions to explore (A, B, C). 3 for something new, 1 for a small change." },
                "files": list("Repository files the designer should read first: the current screen, its components, the design tokens."),
            },
            "required": ["brief"],
        },
        "annotations": { "title": "Offer a Claude design sub-session", "readOnlyHint": false, "destructiveHint": false, "openWorldHint": false },
    })
}

const BRIEF_CHARS: usize = 2000;

pub fn request_fields(args: &Value) -> Value {
    let one = crate::shared::text::one_line;
    let list = |key: &str, items: usize, chars: usize| -> Vec<String> {
        args[key]
            .as_array()
            .map(|l| l.iter().filter_map(Value::as_str).map(|s| one(s, chars)).filter(|s| !s.is_empty()).take(items).collect())
            .unwrap_or_default()
    };
    let brief: String = args["brief"].as_str().unwrap_or("").trim().chars().filter(|c| *c == '\n' || !c.is_control()).take(BRIEF_CHARS).collect();
    let mut sizes = list("sizes", 4, 40);
    if sizes.is_empty() {
        sizes = vec!["desktop".into(), "iphone".into()];
    }
    json!({
        "brief": brief.trim(),
        "screens": list("screens", 8, 80),
        "sizes": sizes,
        "directions": args["directions"].as_u64().unwrap_or(2).clamp(1, 4),
        "files": list("files", 12, 200),
    })
}

pub fn is_artifact_url(url: &str) -> bool {
    url.strip_prefix("https://claude.ai/artifact/")
        .is_some_and(|id| !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'))
}

pub fn frame_label(name: &str) -> String {
    let base = name.trim_end_matches(".html");
    match base.split_once('-') {
        Some((letter, "iphone")) => format!("{letter} · iPhone"),
        Some((letter, size)) => format!("{letter} · {size}"),
        None => base.to_string(),
    }
}

pub fn spec_sections(spec: &str) -> Value {
    let mut out = json!({ "tokens": "", "components": "", "states": "", "build": "" });
    let mut key: Option<&str> = None;
    let mut body: Vec<&str> = Vec::new();
    let mut flush = |key: Option<&str>, body: &mut Vec<&str>| {
        if let Some(k) = key {
            let text: String = body.join("\n").trim().chars().take(600).collect();
            if out[k].as_str().is_some_and(str::is_empty) {
                out[k] = json!(text);
            }
        }
        body.clear();
    };
    for line in spec.lines() {
        if let Some(heading) = line.strip_prefix('#').map(|h| h.trim_start_matches('#').trim().to_lowercase()) {
            flush(key, &mut body);
            key = [("token", "tokens"), ("component", "components"), ("state", "states"), ("build", "build")]
                .iter()
                .find(|(word, _)| heading.contains(word))
                .map(|(_, k)| *k);
        } else {
            body.push(line);
        }
    }
    flush(key, &mut body);
    out
}

pub fn frame_name_ok(name: &str) -> bool {
    name.len() <= 120
        && name.ends_with(".html")
        && !name.starts_with('.')
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ' '))
}

pub fn suggest(rows: &[Value], last: Option<&str>) -> Option<String> {
    let can = |r: &&Value| r["available"] != json!(false);
    if let Some(last) = last {
        if rows.iter().filter(can).any(|r| r["account"] == last) {
            return Some(last.to_string());
        }
    }
    rows.iter()
        .filter(can)
        .min_by(|a, b| {
            let (x, y) = (a["used"].as_f64().unwrap_or(0.5), b["used"].as_f64().unwrap_or(0.5));
            x.partial_cmp(&y).unwrap_or(std::cmp::Ordering::Equal)
        })
        .and_then(|r| r["account"].as_str().map(str::to_string))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_claude_artifact_links_are_kept() {
        assert!(is_artifact_url("https://claude.ai/artifact/9J5xrVtFhhJTZw5tqUyH8z"));
        assert!(!is_artifact_url("https://claude.ai/artifact/"));
        assert!(!is_artifact_url("https://claude.ai/artifact/abc?x=1"));
        assert!(!is_artifact_url("https://evil.example/artifact/abc"));
        assert!(!is_artifact_url("javascript:alert(1)"));
    }

    #[test]
    fn a_spec_reads_as_its_four_sections() {
        let spec = "# Billing B\n\nIntro.\n\n## Tokens\n--bg, --ink\n\n### Components to build\nPlanCard\n\n## States\nempty\n\n## What to build\n1. PlanCard\n2. Filters\n";
        let s = spec_sections(spec);
        assert_eq!(s["tokens"], "--bg, --ink");
        assert_eq!(s["components"], "PlanCard");
        assert_eq!(s["states"], "empty");
        assert_eq!(s["build"], "1. PlanCard\n2. Filters");
        assert_eq!(spec_sections("no headings")["tokens"], "");
        assert_eq!(frame_label("B-iphone.html"), "B · iPhone");
        assert_eq!(frame_label("A-desktop.html"), "A · desktop");
    }

    #[test]
    fn frame_names_stay_in_their_folder() {
        assert!(frame_name_ok("B-iphone.html"));
        assert!(frame_name_ok("A desktop.html"));
        assert!(!frame_name_ok("../x.html"));
        assert!(!frame_name_ok("a/b.html"));
        assert!(!frame_name_ok(".hidden.html"));
        assert!(!frame_name_ok("notes.md"));
    }

    #[test]
    fn a_card_keeps_the_agents_words_short() {
        let long = "x".repeat(3000);
        let f = request_fields(
            &json!({ "brief": format!(" {long}\u{7}"), "screens": ["a\nb", "", "c"], "directions": 9, "files": (0..20).map(|i| format!("f{i}")).collect::<Vec<_>>() }),
        );
        assert_eq!(f["brief"].as_str().unwrap().chars().count(), BRIEF_CHARS);
        assert_eq!(f["screens"], json!(["a b", "c"]));
        assert_eq!(f["sizes"], json!(["desktop", "iphone"]), "both sizes unless named");
        assert_eq!(f["directions"], 4);
        assert_eq!(f["files"].as_array().unwrap().len(), 12);
    }
}
