use healthmate_store::{Error, Result, calendar, meal_edit};
use serde_json::{Value, json};
use std::path::Path;

pub fn execute(
    directory: &Path,
    owner: &str,
    database: &str,
    command: &Value,
    before_write: impl FnOnce() -> Result<()>,
) -> Result<Value> {
    let text = |key: &str| {
        command[key]
            .as_str()
            .ok_or_else(|| Error::InvalidInput(format!("Expected text for {key}")))
    };
    let op = text("op")?;
    if op == "deletePlannedDish" {
        let id = text("id")?;
        let exists: bool = crate::read_account(directory, owner, database, |db| {
            db.query_row(
                "SELECT EXISTS(SELECT 1 FROM planned_dish WHERE id=?1)",
                [id],
                |row| row.get(0),
            )
            .map_err(|_| crate::ReadError::Query)
        })
        .map_err(|e| Error::InvalidInput(e.to_string()))?;
        if !exists {
            return Ok(json!({"value":null,"changed":false}));
        }
    }
    crate::write_account(directory, owner, database, |tx| {
        let (value, changed) = match op {
            "deletePlannedDish" => {
                let result = meal_edit::delete_in(tx, text("id")?, before_write)?;
                let changed = result.is_some();
                (result.unwrap_or(Value::Null), changed)
            }
            "restorePlannedDish" => {
                let snapshot = &command["snapshot"];
                meal_edit::restore_in(tx, snapshot, before_write)?;
                (snapshot.clone(), true)
            }
            "movePlannedDish" => {
                let id = text("id")?;
                let slot = text("slotId")?;
                before_write()?;
                calendar::move_to_slot(tx, id, slot)?;
                (Value::Null, true)
            }
            _ => return Err(Error::InvalidInput("Unknown edit operation".into())),
        };
        Ok(json!({"value":value,"changed":changed}))
    })
}
