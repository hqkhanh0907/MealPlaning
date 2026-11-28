use crate::{
    ReadError,
    workout_data::{WorkoutError, field},
};
use healthmate_store::{Result as StoreResult, fitness};
use serde_json::{Value, json};
use std::path::Path;

pub fn handles(op: &str) -> bool {
    matches!(
        op,
        "recordCompletionNote" | "confirmNextLoad" | "completionSummary"
    )
}
pub fn execute(
    directory: &Path,
    owner: &str,
    database: &str,
    command: &Value,
    before_write: impl FnOnce() -> StoreResult<()>,
) -> Result<Value, WorkoutError> {
    let id = field(command, "id")?;
    match field(command, "op")? {
        "completionSummary" => {
            let value = crate::read_account(directory, owner, database, |db| {
                fitness::repository_completion_summary(db, id).map_err(|_| ReadError::Query)
            })?;
            Ok(json!({"value":value,"changed":false}))
        }
        "recordCompletionNote" => {
            let note = field(command, "note")?;
            Ok(crate::write_account(directory, owner, database, |tx| {
                fitness::record_repository_note(tx, id, note, before_write)?;
                Ok(json!({"value":null,"changed":true}))
            })?)
        }
        "confirmNextLoad" => {
            let kg = (!matches!(command.get("kg"), Some(Value::Null)))
                .then(|| command["kg"].as_f64().unwrap_or(f64::NAN));
            Ok(crate::write_account(directory, owner, database, |tx| {
                fitness::confirm_repository_load(tx, id, kg, before_write)?;
                Ok(json!({"value":null,"changed":true}))
            })?)
        }
        _ => Err(WorkoutError::Invalid("Unknown workout operation".into())),
    }
}
