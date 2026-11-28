use crate::write_account;
use healthmate_store::{Error, Result, management};
use serde_json::{Value, json};
use std::path::Path;

pub fn execute(
    directory: &Path,
    owner: &str,
    database: &str,
    command: &Value,
    before_write: impl FnOnce() -> Result<()>,
) -> Result<Value> {
    let op = command["op"]
        .as_str()
        .ok_or_else(|| Error::InvalidInput("Unknown ingredient operation".into()))?;
    if !matches!(
        op,
        "insertIngredient" | "updateIngredient" | "deleteIngredient"
    ) {
        return Err(Error::InvalidInput("Unknown ingredient operation".into()));
    }
    let id = command["id"]
        .as_str()
        .ok_or_else(|| Error::InvalidInput("Expected ingredient id".into()))?;
    let value = write_account(directory, owner, database, |tx| match op {
        "insertIngredient" => {
            management::insert_repository_ingredient(tx, id, &command["data"], before_write)
        }
        "updateIngredient" => {
            management::update_repository_ingredient(tx, id, &command["data"], before_write)?;
            Ok(Value::Null)
        }
        _ => {
            before_write()?;
            management::delete_ingredient(tx, id)?;
            Ok(Value::Null)
        }
    })?;
    Ok(json!({"value":value,"changed":true}))
}
