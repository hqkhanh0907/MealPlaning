use crate::{
    ReadError,
    workout_data::{WorkoutError, field},
};
use healthmate_store::{Error, Result as StoreResult, fitness};
use rusqlite::{Connection, OptionalExtension};
use serde_json::{Value, json};
use std::path::Path;
pub fn handles(op: &str) -> bool {
    matches!(
        op,
        "deleteSet"
            | "removeExerciseFromSession"
            | "undoCancel"
            | "cancelSession"
            | "workoutSessionStatus"
    )
}
fn needs_write(db: &Connection, op: &str, id: &str) -> StoreResult<bool> {
    match op {
        "deleteSet" => Ok(db.query_row(
            "SELECT EXISTS(SELECT 1 FROM workout_set WHERE id=?1)",
            [id],
            |r| r.get(0),
        )?),
        "removeExerciseFromSession" => Ok(db.query_row(
            "SELECT EXISTS(SELECT 1 FROM workout_exercise WHERE id=?1)",
            [id],
            |r| r.get(0),
        )?),
        _ => {
            let status: Option<String> = db
                .query_row(
                    "SELECT status FROM workout_session WHERE id=?1",
                    [id],
                    |r| r.get(0),
                )
                .optional()?;
            if op == "undoCancel" {
                Ok(status.as_deref() == Some("cancelled"))
            } else if status.as_deref() == Some("completed") {
                Err(Error::InvalidInput("WorkoutRepository: session already completed; cancel is only valid for in-progress sessions.".into()))
            } else {
                Ok(status.as_deref() == Some("active"))
            }
        }
    }
}
pub fn execute(
    directory: &Path,
    owner: &str,
    database: &str,
    cmd: &Value,
    before_write: impl FnOnce() -> StoreResult<()>,
) -> Result<Value, WorkoutError> {
    let op = field(cmd, "op")?;
    if !handles(op) {
        return Err(WorkoutError::Invalid("Unknown workout operation".into()));
    }
    let id = field(cmd, "id")?;
    if op == "workoutSessionStatus" {
        let r = crate::read_account(directory, owner, database, |db| {
            db.query_row(
                "SELECT status FROM workout_session WHERE id=?1",
                [id],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(|_| ReadError::Query)
        })?;
        return Ok(json!({"value":r,"changed":false}));
    }
    let necessary =
        crate::read_account(directory, owner, database, |db| Ok(needs_write(db, op, id)))??;
    if !necessary {
        return Ok(json!({"value":null,"changed":false}));
    }
    let result = crate::write_account(directory, owner, database, |tx| {
        let changed = match op {
            "deleteSet" => fitness::delete_set_in(tx, id, before_write),
            "removeExerciseFromSession" => fitness::remove_exercise_in(tx, id, before_write),
            "undoCancel" => fitness::undo_cancel_in(tx, id, before_write),
            _ => fitness::cancel_session_in(tx, id, cmd["now"].as_str(), before_write),
        }?;
        Ok(json!({"value":null,"changed":changed}))
    });
    match result {
    Err(Error::InvalidInput(s)) if op=="undoCancel"&&s=="Bạn đang có buổi tập khác."=>Err(WorkoutError::Invalid("WorkoutRepository: cannot undo cancel — another active session exists.".into())),
    Err(Error::InvalidInput(s)) if op=="cancelSession"&&s=="Buổi tập này đã hoàn tất."=>Err(WorkoutError::Invalid("WorkoutRepository: session already completed; cancel is only valid for in-progress sessions.".into())),
    other=>Ok(other?)
 }
}
