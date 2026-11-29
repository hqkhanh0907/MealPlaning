use crate::{ReadError, read_account, workout_data::WorkoutError};
use healthmate_store::fitness;
use serde_json::{Value, json};
use std::path::Path;

pub fn exercises(directory: &Path, owner: &str, database: &str) -> Result<Value, WorkoutError> {
    let exercises = read_account(directory, owner, database, |db| {
        fitness::list_exercises(db, None, None, 1000).map_err(|_| ReadError::Query)
    })?;
    Ok(json!({ "value": exercises, "changed": false }))
}
