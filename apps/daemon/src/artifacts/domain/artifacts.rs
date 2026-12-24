use anyhow::{Context, Result};
use serde_json::{json, Value};

use crate::artifacts::domain::board::Board;

pub fn decode_board(value: &Value) -> Result<Board> {
    let board: Board = serde_json::from_value(value.clone()).context("invalid board data")?;
    board.validate().map_err(anyhow::Error::msg)?;
    Ok(board)
}

pub fn merge(target: &mut Value, patch: &Value) {
    let Some(fields) = patch.as_object() else {
        *target = patch.clone();
        return;
    };
    if !target.is_object() {
        *target = json!({});
    }
    let target = target.as_object_mut().unwrap();
    for (key, value) in fields {
        if value.is_null() {
            target.remove(key);
        } else {
            merge(target.entry(key.clone()).or_insert(Value::Null), value);
        }
    }
}
