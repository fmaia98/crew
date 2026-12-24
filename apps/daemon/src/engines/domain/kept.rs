use std::collections::HashMap;

use serde_json::Value;

pub enum Out {
    Line(String, u64),
    Data(Vec<u8>, u64),
    Exit,
}

pub fn live_prefix(id: &str) -> String {
    format!("p:{id}:")
}

pub fn saved<'a>(live: &'a HashMap<String, Value>, id: &str) -> impl Iterator<Item = (&'a str, &'a Value)> {
    let prefix = live_prefix(id);
    live.iter().filter_map(move |(k, v)| k.strip_prefix(&prefix).map(|rest| (rest, v)))
}
