use crate::account_database_path;
use healthmate_store::{Error, Result, SCHEMA_VERSION, management};
use rusqlite::{Connection, OpenFlags, TransactionBehavior};
use serde_json::{Value, json};
use std::{path::Path, time::Duration};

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
    let path = account_database_path(directory, owner, database)
        .map_err(|e| Error::InvalidInput(e.to_string()))?;
    let mut db = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    db.busy_timeout(Duration::from_secs(5))?;
    db.pragma_update(None, "foreign_keys", true)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let version: i64 = tx.pragma_query_value(None, "user_version", |row| row.get(0))?;
    if version != SCHEMA_VERSION {
        return Err(Error::UnsupportedSchema(version));
    }
    let value = match op {
        "insertIngredient" => {
            management::insert_repository_ingredient(&tx, id, &command["data"], before_write)?
        }
        "updateIngredient" => {
            management::update_repository_ingredient(&tx, id, &command["data"], before_write)?;
            Value::Null
        }
        _ => {
            before_write()?;
            management::delete_ingredient(&tx, id)?;
            Value::Null
        }
    };
    tx.commit()?;
    Ok(json!({"value":value,"changed":true}))
}
