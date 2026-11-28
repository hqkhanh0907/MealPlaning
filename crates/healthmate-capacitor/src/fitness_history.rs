use crate::{
    ReadError,
    workout_data::{WorkoutError, field},
};
use healthmate_domain::dates::{add_calendar_days, monday_of_week, parse_local_date};
use healthmate_store::{Error, Result as StoreResult, fitness};
use rusqlite::Connection;
use serde_json::{Value, json};
use std::path::Path;

pub fn handles(op: &str) -> bool {
    matches!(
        op,
        "fitnessHistoryList" | "fitnessHistoryTrend" | "deleteHistorySession"
    )
}

fn trend(db: &Connection, date: &str) -> StoreResult<Value> {
    let invalid = || Error::InvalidInput("Ngày báo cáo không hợp lệ.".into());
    let monday = parse_local_date(date)
        .and_then(monday_of_week)
        .ok_or_else(invalid)?;
    let first = add_calendar_days(monday, -49).ok_or_else(invalid)?;
    let last = add_calendar_days(monday, 6).ok_or_else(invalid)?;
    let stats = fitness::repository_progress_summary(db, date)?;
    let volumes = fitness::weekly_volumes(db, &first.to_string(), &last.to_string())?;
    let mut weeks = Vec::with_capacity(8);
    for i in 0..8 {
        let date = add_calendar_days(first, i * 7)
            .ok_or_else(invalid)?
            .to_string();
        let volume = volumes
            .iter()
            .find(|r| r["week_start"] == date)
            .and_then(|r| r["volume"].as_f64())
            .unwrap_or(0.);
        weeks.push(json!({"date":date, "volume":volume}));
    }
    Ok(json!({"stats":stats,"weeks":weeks}))
}

pub fn execute(
    directory: &Path,
    owner: &str,
    database: &str,
    command: &Value,
    before_write: impl FnOnce() -> StoreResult<()>,
) -> Result<Value, WorkoutError> {
    match field(command, "op")? {
        "fitnessHistoryList" => {
            let value = crate::read_account(directory, owner, database, |db| {
                fitness::recent_sessions(db, 20).map_err(|_| ReadError::Query)
            })?;
            Ok(json!({"value":value,"changed":false}))
        }
        "fitnessHistoryTrend" => {
            let today = field(command, "today")?;
            let value =
                crate::read_account(directory, owner, database, |db| Ok(trend(db, today)))??;
            Ok(json!({"value":value,"changed":false}))
        }
        "deleteHistorySession" => {
            let id = field(command, "id")?;
            let changed = crate::write_account(directory, owner, database, |tx| {
                fitness::delete_completed_session_in(tx, id, before_write)
            })
            .map_err(|e| match e {
                Error::InvalidInput(m) if m == "Chỉ xóa được buổi tập đã hoàn tất." => {
                    WorkoutError::Invalid(
                        "WorkoutRepository: only a finished workout can be deleted here.".into(),
                    )
                }
                other => other.into(),
            })?;
            Ok(json!({"value":null,"changed":changed}))
        }
        _ => Err(WorkoutError::Invalid("Unknown workout operation".into())),
    }
}
