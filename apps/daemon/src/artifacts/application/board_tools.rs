use anyhow::{Context, Result};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::app::App;
use crate::artifacts::domain::board::BoardPatch;
use crate::artifacts::domain::board_tools::{Create, CREATE, READ, UPDATE};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Update {
    pub id: String,
    pub patch: BoardPatch,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Read {
    pub id: String,
}

pub fn call(app: &App, sid: &str, tool: &str, args: &Value) -> Result<Value> {
    match tool {
        CREATE => {
            let create: Create = serde_json::from_value(args.clone()).context("invalid board_create arguments")?;
            let (title, board) = create.into_board();
            let id = format!("board-{}", crate::platform::keys::random_key());
            crate::artifacts::application::artifacts::publish(
                app,
                sid,
                json!({
                    "id": id, "kind": "board", "title": title, "data": board,
                }),
            )?;
            Ok(json!({ "id": id, "title": title }))
        }
        UPDATE => {
            let Update { id, patch } = serde_json::from_value(args.clone()).context("invalid board_update arguments")?;
            crate::artifacts::application::artifacts::update_board(app, sid, &id, patch)?;
            Ok(json!({ "id": id }))
        }
        READ => {
            let Read { id } = serde_json::from_value(args.clone()).context("invalid board_read arguments")?;
            crate::artifacts::application::artifacts::read_board(app, sid, &id)
        }
        _ => anyhow::bail!("unknown board tool"),
    }
}
