use std::collections::HashSet;

use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Board {
    pub nodes: Vec<Node>,
    pub edges: Vec<Edge>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub groups: Vec<Group>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub positions: Vec<Position>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub strokes: Vec<Stroke>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Node {
    pub id: String,
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<NodeKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum NodeKind {
    Service,
    Store,
    Client,
    Queue,
    External,
    Note,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Edge {
    pub id: String,
    pub from: String,
    pub to: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub style: Option<EdgeStyle>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub direction: Option<EdgeDirection>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub relation: Option<EdgeRelation>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum EdgeStyle {
    Solid,
    Dashed,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum EdgeDirection {
    Forward,
    Both,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum EdgeRelation {
    Flow,
    Resource,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Group {
    pub id: String,
    pub label: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Position {
    pub id: String,
    pub x: f64,
    pub y: f64,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Stroke {
    pub points: Vec<Point>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

fn valid_point(x: f64, y: f64) -> bool {
    x.abs() <= 1_000_000. && y.abs() <= 1_000_000.
}

fn ids<'a>(kind: &str, values: impl Iterator<Item = &'a String>) -> Result<HashSet<&'a str>, String> {
    let mut ids = HashSet::new();
    for id in values {
        if id.is_empty() || id.len() > 80 || !id.bytes().all(|ch| ch.is_ascii_alphanumeric() || b"_.-".contains(&ch)) {
            return Err(format!("Invalid {kind} id: use 1–80 letters, digits, dots, underscores or hyphens."));
        }
        if !ids.insert(id.as_str()) {
            return Err(format!("Duplicate {kind} id: {id}."));
        }
    }
    Ok(ids)
}

fn validate_label(label: &str) -> Result<(), String> {
    if label.trim().is_empty() || label.chars().count() > 160 {
        return Err("Board labels must contain 1–160 characters.".into());
    }
    Ok(())
}

impl Board {
    pub fn validate(&self) -> Result<(), String> {
        if self.nodes.len() > 200 || self.edges.len() > 400 || self.groups.len() > 50 {
            return Err("A board supports up to 200 nodes, 400 edges and 50 groups.".into());
        }
        let nodes = ids("node", self.nodes.iter().map(|node| &node.id))?;
        let groups = ids("group", self.groups.iter().map(|group| &group.id))?;
        ids("edge", self.edges.iter().map(|edge| &edge.id))?;
        ids("position", self.positions.iter().map(|position| &position.id))?;
        for group in &self.groups {
            validate_label(&group.label)?;
        }
        for node in &self.nodes {
            validate_label(&node.label)?;
            if let Some(group) = &node.group {
                if !groups.contains(group.as_str()) {
                    return Err(format!("Node {} refers to missing group {group}.", node.id));
                }
            }
            if node.note.as_ref().is_some_and(|note| note.chars().count() > 2000) {
                return Err("Board notes support up to 2,000 characters.".into());
            }
        }
        for edge in &self.edges {
            for node in [&edge.from, &edge.to] {
                if !nodes.contains(node.as_str()) {
                    return Err(format!("Edge {} refers to missing node {node}.", edge.id));
                }
            }
            if let Some(label) = &edge.label {
                validate_label(label)?;
            }
        }
        for position in &self.positions {
            if !nodes.contains(position.id.as_str()) {
                return Err(format!("Position refers to missing node {}.", position.id));
            }
            if !valid_point(position.x, position.y) {
                return Err("Board positions must be finite and within ±1,000,000.".into());
            }
        }
        if self.strokes.len() > 100
            || self.strokes.iter().any(|stroke| !(2..=200).contains(&stroke.points.len()) || stroke.points.iter().any(|point| !valid_point(point.x, point.y)))
        {
            return Err("A board supports up to 100 strokes of 2 to 200 points within ±1,000,000.".into());
        }
        Ok(())
    }
}

#[derive(Debug, Default, Deserialize)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct BoardPatch {
    pub nodes: Vec<Node>,
    pub edges: Vec<Edge>,
    pub groups: Vec<Group>,
    pub remove_nodes: Vec<String>,
    pub remove_edges: Vec<String>,
    pub remove_groups: Vec<String>,
}

fn patch_records<T: Clone>(previous: &[T], replacements: Vec<T>, remove: HashSet<&str>, id: fn(&T) -> &String) -> Vec<T> {
    let mut replacements: std::collections::BTreeMap<_, _> = replacements.into_iter().map(|item| (id(&item).clone(), item)).collect();
    let mut result: Vec<_> =
        previous.iter().filter(|item| !remove.contains(id(item).as_str())).map(|item| replacements.remove(id(item)).unwrap_or_else(|| item.clone())).collect();
    result.extend(replacements.into_values());
    result
}

impl Board {
    pub fn apply(&self, patch: BoardPatch) -> Result<Self, String> {
        let remove_nodes = ids("removed node", patch.remove_nodes.iter())?;
        let remove_edges = ids("removed edge", patch.remove_edges.iter())?;
        let remove_groups = ids("removed group", patch.remove_groups.iter())?;
        let replace_nodes = ids("node", patch.nodes.iter().map(|node| &node.id))?;
        let replace_edges = ids("edge", patch.edges.iter().map(|edge| &edge.id))?;
        let replace_groups = ids("group", patch.groups.iter().map(|group| &group.id))?;
        if !remove_nodes.is_disjoint(&replace_nodes) || !remove_edges.is_disjoint(&replace_edges) || !remove_groups.is_disjoint(&replace_groups) {
            return Err("A patch cannot replace and remove the same id.".into());
        }

        let mut next = self.clone();
        next.edges.retain(|edge| !remove_nodes.contains(edge.from.as_str()) && !remove_nodes.contains(edge.to.as_str()));
        next.positions.retain(|pin| !remove_nodes.contains(pin.id.as_str()));
        for node in &mut next.nodes {
            if node.group.as_ref().is_some_and(|group| remove_groups.contains(group.as_str())) {
                node.group = None;
            }
        }
        next.nodes = patch_records(&next.nodes, patch.nodes, remove_nodes, |node| &node.id);
        next.edges = patch_records(&next.edges, patch.edges, remove_edges, |edge| &edge.id);
        next.groups = patch_records(&next.groups, patch.groups, remove_groups, |group| &group.id);
        next.validate()?;
        Ok(next)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn crew() -> Board {
        serde_json::from_str(include_str!("../../../../../packages/fixtures/crew-board.json")).unwrap()
    }

    #[test]
    fn c1_graph_round_trips_without_manual_positions() {
        let board = crew();
        assert_eq!(board.nodes.len(), 16);
        assert!(board.positions.is_empty());
        assert_eq!(board.validate(), Ok(()));
        assert_eq!(serde_json::from_value::<Board>(serde_json::to_value(&board).unwrap()).unwrap(), board);
    }

    #[test]
    fn refuses_duplicate_ids_dangling_references_and_invalid_pins() {
        let mut board = crew();
        board.nodes.push(board.nodes[0].clone());
        assert!(board.validate().unwrap_err().contains("Duplicate node"));
        board.nodes.pop();
        board.nodes[0].group = Some("absent".into());
        assert!(board.validate().unwrap_err().contains("missing group"));
        board.nodes[0].group = None;
        board.edges[0].to = "absent".into();
        assert!(board.validate().unwrap_err().contains("missing node"));
        board.edges.remove(0);
        board.positions.push(Position { id: board.nodes[0].id.clone(), x: f64::INFINITY, y: 0. });
        assert!(board.validate().unwrap_err().contains("finite"));
    }
}

#[cfg(test)]
mod patch_tests {
    use super::*;

    fn graph() -> Board {
        serde_json::from_value(serde_json::json!({
            "nodes": [
                { "id": "api", "label": "API", "group": "apps" },
                { "id": "db", "label": "Database" }
            ],
            "groups": [{ "id": "apps", "label": "Apps" }],
            "edges": [{ "id": "query", "from": "api", "to": "db" }],
            "positions": [{ "id": "api", "x": 30, "y": 50 }, { "id": "db", "x": -30, "y": 50 }]
        }))
        .unwrap()
    }

    fn patch(value: serde_json::Value) -> BoardPatch {
        serde_json::from_value(value).unwrap()
    }

    #[test]
    fn an_agent_edit_preserves_a_valid_user_stroke() {
        let mut current = graph();
        let stroke = serde_json::from_value(serde_json::json!({
            "points": [{ "x": -40, "y": 30 }, { "x": 0, "y": 40 }]
        }))
        .unwrap();
        current.strokes.push(stroke);
        let next = current.apply(patch(serde_json::json!({ "removeNodes": ["db"] }))).unwrap();
        assert_eq!(next.strokes, current.strokes);
        current.strokes[0].points[0].x = 1_000_001.;
        assert!(current.validate().unwrap_err().contains("strokes"));
    }

    #[test]
    fn a_patch_preserves_pins_detaches_groups_and_removes_incident_edges() {
        let current = graph();
        let next = current
            .apply(patch(serde_json::json!({
                "removeGroups": ["apps"],
                "removeNodes": ["db"],
                "nodes": [{ "id": "cache", "label": "Cache" }],
                "edges": [{ "id": "cached", "from": "api", "to": "cache" }]
            })))
            .unwrap();
        assert_eq!(next.groups.len(), 0);
        assert_eq!(next.nodes[0].group, None);
        assert_eq!(next.edges.len(), 1);
        assert_eq!(next.edges[0].id, "cached");
        assert_eq!(next.positions, current.positions[..1]);
    }

    #[test]
    fn retrying_a_semantic_edit_is_idempotent() {
        let edits = serde_json::json!({
            "nodes": [{ "id": "api", "label": "Public API", "group": "apps" }],
            "edges": [{ "id": "query", "from": "api", "to": "db", "label": "SQL" }],
            "groups": [{ "id": "apps", "label": "Applications" }]
        });
        let current = graph();
        let edited = current.apply(patch(edits.clone())).unwrap();
        assert_eq!(edited.apply(patch(edits)).unwrap(), edited);
        assert_eq!(edited.nodes[0].label, "Public API");
        assert_eq!(edited.groups[0].label, "Applications");
        assert_eq!(edited.positions, current.positions);
    }

    #[test]
    fn invalid_references_and_conflicts_refuse_the_entire_patch() {
        let current = graph();
        let before = current.clone();
        assert!(current
            .apply(patch(serde_json::json!({
                "nodes": [{ "id": "db", "label": "Database" }],
                "removeNodes": ["db"],
            })))
            .unwrap_err()
            .contains("same id"));
        assert!(current
            .apply(patch(serde_json::json!({
                "removeNodes": ["db"],
                "edges": [{ "id": "replacement", "from": "api", "to": "db" }]
            })))
            .unwrap_err()
            .contains("missing node"));
        assert_eq!(current, before);
    }
}
