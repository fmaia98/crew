use std::collections::HashMap;

use serde_json::{json, Value};

const MAX_BODY_CHARS: usize = 4_000;

const MAX_FAILING_NAMES: usize = 5;

const MAX_TITLE_CHARS: usize = 300;

const MAX_NAME_CHARS: usize = 100;

pub fn created_links(events: &[Value]) -> Vec<String> {
    let mut creating = HashMap::new();
    let mut links = Vec::new();
    for event in events {
        match event["type"].as_str() {
            Some("turn_started") => creating.clear(),
            Some("tool_started") if event["kind"] == "command" => {
                let Some(id) = event["itemId"].as_str() else { continue };
                let command = event["detail"].as_str().unwrap_or_default();
                let creates = command.split_whitespace().take(3).eq(["gh", "pr", "create"]);
                creating.insert(id, creates);
            }
            Some("tool_completed") => {
                let Some(id) = event["itemId"].as_str() else { continue };
                if creating.remove(id) != Some(true) || event["ok"] != true {
                    continue;
                }
                for link in event["output"].as_str().unwrap_or_default().lines().filter_map(|line| canonical_pr_url(line.trim())) {
                    if !links.contains(&link) {
                        links.push(link);
                    }
                }
            }
            _ => {}
        }
    }
    links
}

pub fn canonical_pr_url(raw: &str) -> Option<String> {
    if raw.len() > 2048 {
        return None;
    }
    let rest = raw.strip_prefix("https://github.com/")?;
    let path = rest.split(['#', '?']).next()?;
    let mut parts = path.split('/');
    let (owner, repo, pull, number) = (parts.next()?, parts.next()?, parts.next()?, parts.next()?);
    let owner_ok = (1..=39).contains(&owner.len()) && !owner.starts_with('-') && owner.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-');
    let repo_ok =
        (1..=100).contains(&repo.len()) && repo != "." && repo != ".." && repo.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'));
    let number_ok = (1..=9).contains(&number.len()) && !number.starts_with('0') && number.bytes().all(|b| b.is_ascii_digit());
    let tail_ok = parts.all(|p| p.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-')));
    (owner_ok && repo_ok && pull == "pull" && number_ok && tail_ok).then(|| format!("https://github.com/{owner}/{repo}/pull/{number}"))
}

pub fn peek_summary(url: &str, pr: &Value) -> Value {
    let (mut passed, mut failed, mut running) = (0, 0, 0);
    let mut failing = Vec::new();
    for c in pr["statusCheckRollup"].as_array().map(Vec::as_slice).unwrap_or_default().iter().map(check) {
        match c["result"].as_str() {
            Some("passed") => passed += 1,
            Some("running") => running += 1,
            Some("failed") => {
                failed += 1;
                if failing.len() < MAX_FAILING_NAMES {
                    failing.push(clip(c["name"].as_str().unwrap_or("check"), MAX_NAME_CHARS));
                }
            }
            _ => {}
        }
    }
    let repo = url.trim_start_matches("https://github.com/").split("/pull/").next().unwrap_or("");
    let text = |v: &Value, max: usize| v.as_str().map(|s| json!(clip(s, max))).unwrap_or(Value::Null);
    json!({
        "number": pr["number"],
        "title": text(&pr["title"], MAX_TITLE_CHARS),
        "url": url,
        "repo": repo,
        "state": pr["state"],
        "isDraft": pr["isDraft"].as_bool().unwrap_or(false),
        "author": pr["author"]["login"].as_str().map(|s| clip(s, MAX_NAME_CHARS)).unwrap_or_else(|| "ghost".into()),
        "base": text(&pr["baseRefName"], MAX_NAME_CHARS * 3),
        "head": text(&pr["headRefName"], MAX_NAME_CHARS * 3),
        "reviewDecision": pr["reviewDecision"],
        "mergeState": pr["mergeStateStatus"],
        "additions": pr["additions"],
        "deletions": pr["deletions"],
        "updatedAt": pr["updatedAt"],
        "checks": { "passed": passed, "failed": failed, "running": running, "failing": failing },
    })
}

pub fn clip(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        return s.to_string();
    }
    let mut out: String = s.chars().take(max - 1).collect();
    out.push('…');
    out
}

pub fn check(c: &Value) -> Value {
    let (name, url, result) = if c["__typename"] == "StatusContext" {
        let result = match c["state"].as_str().unwrap_or("") {
            "SUCCESS" => "passed",
            "FAILURE" | "ERROR" => "failed",
            _ => "running",
        };
        (&c["context"], &c["targetUrl"], result)
    } else {
        let result = if c["status"].as_str() != Some("COMPLETED") {
            "running"
        } else {
            match c["conclusion"].as_str().unwrap_or("") {
                "SUCCESS" => "passed",
                "SKIPPED" => "skipped",
                "NEUTRAL" => "neutral",
                _ => "failed",
            }
        };
        (&c["name"], &c["detailsUrl"], result)
    };
    json!({ "name": name, "workflow": c["workflowName"], "result": result, "url": url })
}

pub fn cap(body: &str) -> String {
    if body.chars().count() <= MAX_BODY_CHARS {
        return body.to_string();
    }
    let mut s: String = body.chars().take(MAX_BODY_CHARS).collect();
    s.push_str(" [cut]");
    s
}

pub fn short_gh_error(stderr: &str) -> String {
    let lower = stderr.to_lowercase();
    if lower.contains("gh auth login") || lower.contains("not logged") || lower.contains("authentication") {
        return "gh is not logged in".into();
    }
    if lower.contains("none of the git remotes") || lower.contains("no git remotes") {
        return "no GitHub remote".into();
    }
    let first = stderr.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("gh failed");
    first.chars().take(200).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pr_link_is_reduced_to_its_canonical_url() {
        let canon = "https://github.com/acme-co/my.repo_1/pull/42";
        for raw in [
            canon,
            "https://github.com/acme-co/my.repo_1/pull/42/",
            "https://github.com/acme-co/my.repo_1/pull/42/files",
            "https://github.com/acme-co/my.repo_1/pull/42/commits/0a1b2c3",
            "https://github.com/acme-co/my.repo_1/pull/42#issuecomment-1",
            "https://github.com/acme-co/my.repo_1/pull/42?w=1",
            "https://github.com/acme-co/my.repo_1/pull/42/files?diff=split#r9",
        ] {
            assert_eq!(canonical_pr_url(raw).as_deref(), Some(canon), "{raw}");
        }
    }

    #[test]
    fn anything_else_is_refused() {
        for raw in [
            "",
            "--repo=x",
            "-R https://github.com/a/b/pull/1",
            "http://github.com/a/b/pull/1",
            "https://github.com.evil.example/a/b/pull/1",
            "https://gist.github.com/a/b/pull/1",
            "https://github.com/a/b/issues/1",
            "https://github.com/a/b/pull/",
            "https://github.com/a/b/pull/0",
            "https://github.com/a/b/pull/012",
            "https://github.com/a/b/pull/1x",
            "https://github.com/a/b/pull/1234567890",
            "https://github.com/a/b",
            "https://github.com//b/pull/1",
            "https://github.com/-a/b/pull/1",
            "https://github.com/a_b/c/pull/1",
            "https://github.com/a/../pull/1",
            "https://github.com/a/b c/pull/1",
            "https://github.com/a/b/pull/1/files evil",
            " https://github.com/a/b/pull/1",
        ] {
            assert_eq!(canonical_pr_url(raw), None, "{raw}");
        }
        assert_eq!(canonical_pr_url("https://github.com/a/b/pull/1/--json").as_deref(), Some("https://github.com/a/b/pull/1"));
        assert_eq!(canonical_pr_url(&format!("https://github.com/a/b/pull/1#{}", "x".repeat(3000))), None);
    }

    #[test]
    fn the_peek_counts_checks_and_names_the_failing_ones() {
        let pr = json!({
            "number": 7, "title": "Fix it", "state": "OPEN", "isDraft": true,
            "author": { "login": "octo" }, "baseRefName": "main", "headRefName": "fix",
            "reviewDecision": "APPROVED", "mergeStateStatus": "CLEAN",
            "additions": 12, "deletions": 3, "updatedAt": "2026-11-16T10:00:00Z",
            "statusCheckRollup": [
                { "__typename": "CheckRun", "name": "test", "status": "COMPLETED", "conclusion": "SUCCESS" },
                { "__typename": "CheckRun", "name": "lint", "status": "COMPLETED", "conclusion": "FAILURE" },
                { "__typename": "CheckRun", "name": "build", "status": "IN_PROGRESS" },
                { "__typename": "CheckRun", "name": "docs", "status": "COMPLETED", "conclusion": "SKIPPED" },
                { "__typename": "StatusContext", "context": "ci/legacy", "state": "ERROR" },
            ],
        });
        let p = peek_summary("https://github.com/o/r/pull/7", &pr);
        assert_eq!(p["repo"], "o/r");
        assert_eq!(p["author"], "octo");
        assert_eq!(p["isDraft"], true);
        assert_eq!(p["checks"], json!({ "passed": 1, "failed": 2, "running": 1, "failing": ["lint", "ci/legacy"] }));
        let ghost = peek_summary("https://github.com/o/r/pull/7", &json!({ "title": "x".repeat(400) }));
        assert_eq!(ghost["author"], "ghost");
        assert_eq!(ghost["title"].as_str().unwrap().chars().count(), MAX_TITLE_CHARS);
    }
}
