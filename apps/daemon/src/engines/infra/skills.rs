use std::collections::BTreeMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

use serde::Serialize;

const ROOTS: &[&str] = &[".agents/skills", ".claude/skills", ".codex/skills", ".opencode/skills", ".gemini/skills", ".grok/skills"];

const MAX_SKILLS: usize = 400;

#[derive(Serialize)]
pub struct Skill {
    name: String,
    description: String,
    #[serde(skip)]
    file: PathBuf,
}

fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && !matches!(name, "login" | "connect")
        && name.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-' || c == b'_')
}

fn metadata(file: &Path) -> Option<(String, String)> {
    let mut bytes = Vec::new();
    fs::File::open(file).ok()?.take(8192).read_to_end(&mut bytes).ok()?;
    let header = String::from_utf8_lossy(&bytes);
    let mut lines = header.lines();
    if lines.next()?.trim() != "---" {
        return Some((String::new(), String::new()));
    }
    let mut name = String::new();
    let mut description = String::new();
    for line in lines.take_while(|line| line.trim() != "---") {
        if let Some(value) = line.strip_prefix("name:") {
            name = value.trim().trim_matches(['"', '\'']).to_string();
        } else if let Some(value) = line.strip_prefix("description:") {
            let value = value.trim().trim_matches(['"', '\'']);
            if !matches!(value, ">" | "|" | ">-" | "|-") {
                description = value.chars().take(240).collect();
            }
        }
    }
    Some((name, description))
}

pub fn list(cwd: &str) -> Vec<Skill> {
    let home = std::env::var_os("HOME").map(PathBuf::from);
    let mut roots = Vec::new();
    if let Ok(cwd) = Path::new(cwd).canonicalize() {
        for dir in cwd.ancestors().take(12).take_while(|dir| dir.parent().is_some() && Some(*dir) != home.as_deref()) {
            roots.extend(ROOTS.iter().map(|root| dir.join(root)));
            if dir.join(".git").exists() {
                break;
            }
        }
    }
    if let Some(home) = home {
        roots.extend(ROOTS.iter().map(|root| home.join(root)));
        roots.push(home.join(".config/opencode/skills"));
        roots.push(home.join(".codex/skills/.system"));
    }
    for env in ["CODEX_HOME", "CLAUDE_CONFIG_DIR"] {
        if let Some(path) = std::env::var_os(env).filter(|value| !value.is_empty()) {
            let skills = PathBuf::from(path).join("skills");
            if env == "CODEX_HOME" {
                roots.push(skills.join(".system"));
            }
            roots.push(skills);
        }
    }
    let mut found = BTreeMap::new();
    for dir in roots {
        let Ok(entries) = fs::read_dir(dir) else { continue };
        let mut entries: Vec<_> = entries.flatten().take(MAX_SKILLS).collect();
        entries.sort_by_key(|entry| entry.file_name());
        for entry in entries {
            let Ok(folder) = entry.file_name().into_string() else { continue };
            let file = entry.path().join("SKILL.md");
            if !file.is_file() {
                continue;
            }
            let Some((name, description)) = metadata(&file) else { continue };
            let name = if valid_name(&name) { name } else { folder };
            if valid_name(&name) {
                found.entry(name.clone()).or_insert(Skill { name, description, file });
            }
            if found.len() >= MAX_SKILLS {
                return found.into_values().collect();
            }
        }
    }
    found.into_values().collect()
}

pub fn expand(cwd: &str, text: &str) -> String {
    let Some(command) = text.trim_start().strip_prefix('/') else { return text.to_string() };
    let (name, rest) = command.split_once(char::is_whitespace).unwrap_or((command, ""));
    if !valid_name(name) {
        return text.to_string();
    }
    let Some(skill) = list(cwd).into_iter().find(|skill| skill.name == name) else { return text.to_string() };
    format!("Use the {name} skill. Read and follow the instructions in {} before working on this request.\n\n{}", skill.file.display(), rest.trim_start())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_engines_skill_folder_is_listed() {
        let root = std::env::temp_dir().join(format!("crew-skill-roots-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join(".git")).unwrap();
        let engines = ["agents", "claude", "codex", "opencode", "gemini", "grok"];
        for engine in engines {
            let dir = root.join(format!(".{engine}/skills/from-{engine}"));
            fs::create_dir_all(&dir).unwrap();
            fs::write(dir.join("SKILL.md"), format!("---\nname: from-{engine}\ndescription: x\n---\n")).unwrap();
        }
        let listed: Vec<String> = list(root.to_str().unwrap()).into_iter().map(|s| s.name).collect();
        fs::remove_dir_all(&root).unwrap();
        for engine in engines {
            assert!(listed.contains(&format!("from-{engine}")), "{engine}: {listed:?}");
        }
    }
}
