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
        "replaceMovement" | "addExerciseToSession" | "getWorkoutExercise"
    )
}

pub fn execute(
    directory: &Path,
    owner: &str,
    database: &str,
    command: &Value,
    before_write: impl FnOnce() -> StoreResult<()>,
) -> Result<Value, WorkoutError> {
    match field(command, "op")? {
        "getWorkoutExercise" => {
            let id = field(command, "id")?;
            let row = crate::read_account(directory, owner, database, |db| {
                fitness::get_workout_exercise(db, id).map_err(|_| ReadError::Query)
            })?;
            Ok(json!({"value":row, "changed":false}))
        }
        "replaceMovement" => {
            let id = field(command, "id")?;
            let replacement = field(command, "replacement")?;
            let at_place = command["atPlace"]
                .as_bool()
                .ok_or_else(|| WorkoutError::Invalid("Expected workout field atPlace.".into()))?;
            Ok(crate::write_account(directory, owner, database, |tx| {
                let session =
                    fitness::replace_movement_in(tx, id, replacement, at_place, before_write)?;
                Ok(json!({"value":session,"changed":true}))
            })?)
        }
        "addExerciseToSession" => {
            let session = field(command, "sessionId")?;
            let exercise = field(command, "exerciseId")?;
            Ok(crate::write_account(directory, owner, database, |tx| {
                let (id, changed) = fitness::add_exercise_in(
                    tx,
                    session,
                    exercise,
                    command["sortOrder"].as_f64(),
                    before_write,
                )?;
                Ok(json!({"value":id,"changed":changed}))
            })?)
        }
        _ => Err(WorkoutError::Invalid("Unknown workout operation".into())),
    }
}
