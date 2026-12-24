use std::collections::HashMap;

use anyhow::{bail, Result};

pub const DENIED_BY_DEFAULT: [&str; 2] = ["metabase", "claude.ai Metabase"];

pub const FIREFIGHTER: &str = "g1a212f7695f8";

const FIREFIGHTER_SERVERS: [&str; 4] = ["metabase", "claude.ai Metabase", "handoff", "handoff-demo"];

const KEEPS_EVERY_SERVER: [&str; 1] = [FIREFIGHTER];

pub fn with_explicit_list(id: &str, mcp: &mut Option<Vec<String>>) -> bool {
    if id == FIREFIGHTER && mcp.is_none() {
        *mcp = Some(FIREFIGHTER_SERVERS.iter().map(|s| s.to_string()).collect());
        return true;
    }
    false
}

const MAX_SERVERS: usize = 200;

const MAX_NAME: usize = 200;

#[derive(Clone, Debug, PartialEq)]
pub enum Scope {
    Only(Vec<String>),
    Except(Vec<String>),
}

impl Scope {
    pub fn allows(&self, name: &str) -> bool {
        match self {
            Scope::Only(list) => list.iter().any(|n| n == name),
            Scope::Except(list) => !list.iter().any(|n| n.eq_ignore_ascii_case(name)),
        }
    }

    pub fn names(&self) -> &[String] {
        match self {
            Scope::Only(list) | Scope::Except(list) => list,
        }
    }

    pub fn names_policy_cannot_match(&self) -> Vec<&str> {
        self.names().iter().map(String::as_str).filter(|n| !is_policy_name(n)).collect()
    }

    pub fn to_json(&self, origins: &HashMap<String, String>) -> serde_json::Value {
        let mut json = match self {
            Scope::Only(list) => serde_json::json!({ "only": list }),
            Scope::Except(list) => serde_json::json!({ "except": list }),
        };
        let needed: serde_json::Map<String, serde_json::Value> =
            self.names_policy_cannot_match().into_iter().filter_map(|n| origins.get(n).map(|o| (n.to_string(), serde_json::json!(o)))).collect();
        if !needed.is_empty() {
            json["origins"] = serde_json::Value::Object(needed);
        }
        json
    }
}

pub fn is_policy_name(name: &str) -> bool {
    !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

pub fn origins_of(rows: &[serde_json::Value]) -> HashMap<String, String> {
    rows.iter()
        .filter_map(|r| {
            let name = r["name"].as_str().filter(|n| !n.is_empty())?;
            let origin = r["origin"].as_str().filter(|o| o.starts_with("https://") || o.starts_with("http://"))?;
            Some((name.to_string(), origin.to_string()))
        })
        .collect()
}

pub fn of_record(id: &str, mcp: Option<&Vec<String>>) -> Option<Scope> {
    match mcp {
        Some(list) => Some(Scope::Only(list.clone())),
        None if KEEPS_EVERY_SERVER.contains(&id) => None,
        None => Some(Scope::Except(DENIED_BY_DEFAULT.iter().map(|s| s.to_string()).collect())),
    }
}

pub fn clean(list: &mut Vec<String>) -> Result<()> {
    let mut out: Vec<String> = Vec::new();
    for name in list.iter() {
        let name = name.trim();
        if name.is_empty() || out.iter().any(|n| n == name) {
            continue;
        }
        if name.chars().count() > MAX_NAME || name.chars().any(char::is_control) {
            bail!("`{}` is not a connector name", name.chars().take(40).collect::<String>());
        }
        out.push(name.to_string());
    }
    if out.len() > MAX_SERVERS {
        bail!("at most {MAX_SERVERS} connectors");
    }
    *list = out;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_missing_list_denies_metabase_and_a_list_is_exact() {
        let default = of_record("g1", None).unwrap();
        assert!(default.allows("handoff"));
        assert!(!default.allows("metabase"));
        assert!(!default.allows("Metabase"));
        assert!(!default.allows("claude.ai Metabase"));
        let only = of_record("g1", Some(&vec!["handoff".into()])).unwrap();
        assert!(only.allows("handoff"));
        assert!(!only.allows("Handoff"));
        assert!(!only.allows("metabase"));
        assert_eq!(of_record("g1", Some(&vec![])), Some(Scope::Only(vec![])));
    }

    #[test]
    fn firefighter_keeps_every_server_until_it_has_a_list() {
        assert_eq!(of_record("g1a212f7695f8", None), None);
        assert_eq!(of_record("g1a212f7695f8", Some(&vec!["metabase".into()])), Some(Scope::Only(vec!["metabase".into()])));
    }

    #[test]
    fn firefighter_gets_an_explicit_list_with_metabase() {
        let mut mcp = None;
        assert!(with_explicit_list(FIREFIGHTER, &mut mcp));
        assert!(of_record(FIREFIGHTER, mcp.as_ref()).unwrap().allows("metabase"));
        assert!(!with_explicit_list(FIREFIGHTER, &mut mcp), "once");
        let mut other = None;
        assert!(!with_explicit_list("g2", &mut other));
        assert_eq!(other, None);
    }

    #[test]
    fn only_plain_names_can_be_matched_by_name() {
        assert!(is_policy_name("datadog"));
        assert!(is_policy_name("handoff-demo_2"));
        assert!(!is_policy_name("claude.ai Datadog"));
        assert!(!is_policy_name("plugin:datadog:mcp"));
        assert!(!is_policy_name(""));
    }

    #[test]
    fn names_policy_cannot_match_carry_their_origin() {
        let scope = Scope::Only(vec!["datadog".into(), "claude.ai Datadog".into(), "plugin:x:mcp".into()]);
        let rows = vec![
            serde_json::json!({ "name": "claude.ai Datadog", "origin": "https://mcp.datadoghq.com" }),
            serde_json::json!({ "name": "datadog", "origin": "https://mcp.datadoghq.com" }),
            serde_json::json!({ "name": "claude.ai Bad", "origin": "javascript:alert(1)" }),
        ];
        let origins = origins_of(&rows);
        assert!(!origins.contains_key("claude.ai Bad"));
        assert_eq!(
            scope.to_json(&origins),
            serde_json::json!({ "only": ["datadog", "claude.ai Datadog", "plugin:x:mcp"], "origins": { "claude.ai Datadog": "https://mcp.datadoghq.com" } })
        );
        assert_eq!(Scope::Except(vec!["metabase".into()]).to_json(&origins), serde_json::json!({ "except": ["metabase"] }));
    }

    #[test]
    fn lists_are_cleaned() {
        let mut list = vec![" a ".to_string(), "".into(), "a".into(), "claude.ai Metabase".into()];
        clean(&mut list).unwrap();
        assert_eq!(list, ["a", "claude.ai Metabase"]);
        assert!(clean(&mut vec!["bad\nname".into()]).is_err());
    }
}
