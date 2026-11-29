use crate::{
    ReadError,
    workout_data::{WorkoutError, field},
};
use healthmate_domain::recommendation::TrainingDay;
use healthmate_protocol::js_stringify;
use healthmate_store::{Error, Result as StoreResult, fitness};
use rusqlite::{Connection, OptionalExtension};
use serde_json::{Value, json};
use std::path::Path;

pub fn handles(op: &str) -> bool {
    matches!(
        op,
        "fitnessPlans"
            | "fitnessPlanDays"
            | "fitnessPlanSummary"
            | "fitnessPlanReceipt"
            | "fitnessFinderSchedule"
            | "saveFitnessFinderSchedule"
            | "setFitnessDefaultPlace"
            | "activateFitnessPlan"
            | "saveFitnessPlan"
            | "createFitnessAiPlan"
    )
}

fn finder_schedule(db: &Connection) -> StoreResult<Value> {
    let raw: Option<String> = db
        .query_row(
            "SELECT value FROM workout_preference WHERE key='fitness_finder_schedule'",
            [],
            |r| r.get(0),
        )
        .optional()?;
    let Some(value) = raw.and_then(|v| serde_json::from_str::<Value>(&v).ok()) else {
        return Ok(Value::Null);
    };
    let Some(weekdays) = value["weekdays"].as_array().filter(|days| !days.is_empty()) else {
        return Ok(Value::Null);
    };
    let Some(minutes) = value["minutes"]
        .as_f64()
        .filter(|m| m.fract() == 0. && *m > 0.)
    else {
        return Ok(Value::Null);
    };
    let mut result = Vec::new();
    for day in weekdays {
        let Some(number) = day
            .as_f64()
            .filter(|v| v.fract() == 0. && (0.0..=6.0).contains(v))
        else {
            return Ok(Value::Null);
        };
        let day = number as u8;
        if !result.contains(&day) {
            result.push(day);
        }
    }
    Ok(json!({"weekdays":result,"minutes":minutes}))
}

fn expected(command: &Value) -> Result<fitness::ExpectedActive<'_>, WorkoutError> {
    match command.get("expectedActiveId") {
        None => Ok(fitness::ExpectedActive::Unchecked),
        Some(Value::Null) => Ok(fitness::ExpectedActive::Exact(None)),
        Some(Value::String(id)) => Ok(fitness::ExpectedActive::Exact(Some(id))),
        _ => Err(WorkoutError::Invalid("Invalid expected plan ID".into())),
    }
}

fn plan_error(error: Error, id: &str) -> WorkoutError {
    match error {
        Error::InvalidInput(m) if m == "Giáo án AI cần ít nhất hai ngày có bài tập hợp lệ." => {
            WorkoutError::Invalid(
                "TrainingPlanRepository: AI plan must contain at least 2 training days.".into(),
            )
        }
        Error::InvalidInput(m) if m == "Không thể đổi giáo án khi đang tập." => {
            WorkoutError::Invalid(
                "TrainingPlanRepository: cannot switch plan while a workout is active.".into(),
            )
        }
        Error::InvalidInput(m) if m == "Không tìm thấy giáo án." => {
            WorkoutError::Invalid(format!("TrainingPlanRepository: plan '{id}' not found."))
        }
        other => other.into(),
    }
}

fn draft_days(draft: &Value, ai: bool) -> Result<Vec<TrainingDay>, WorkoutError> {
    let invalid_day =
        || WorkoutError::Invalid("Giáo án cần đủ bảy ngày và ít nhất một buổi có bài tập.".into());
    let mut days = draft["days"].as_array().ok_or_else(invalid_day)?.clone();
    for day in &mut days {
        let raw = day["dayOfWeek"].as_f64().ok_or_else(invalid_day)?;
        let weekday = if ai {
            (raw + 0.5).floor().rem_euclid(7.0)
        } else if raw.fract() == 0.0 && (0.0..=6.0).contains(&raw) {
            raw
        } else {
            return Err(invalid_day());
        };
        day["dayOfWeek"] = json!(weekday as u8);
    }
    serde_json::from_value(Value::Array(days))
        .map_err(|_| WorkoutError::Invalid("Invalid training plan draft".into()))
}

pub fn execute(
    directory: &Path,
    owner: &str,
    database: &str,
    cmd: &Value,
    before_write: impl FnOnce() -> StoreResult<()>,
) -> Result<Value, WorkoutError> {
    let op = field(cmd, "op")?;
    match op {
        "fitnessPlanReceipt" => {
            let id = field(cmd, "requestId")?
                .parse()
                .map_err(|_| WorkoutError::Invalid("Invalid plan request UUID".into()))?;
            let receipt = crate::read_account(directory, owner, database, |db| {
                fitness::plan_receipt(db, id).map_err(|_| ReadError::Query)
            })?;
            Ok(json!({"value":receipt,"changed":false}))
        }
        "fitnessPlans" | "fitnessPlanDays" | "fitnessPlanSummary" | "fitnessFinderSchedule" => {
            let id = if matches!(op, "fitnessPlanDays" | "fitnessPlanSummary") {
                field(cmd, "id")?
            } else {
                ""
            };
            let result = crate::read_account(directory, owner, database, |db| {
                let read = || -> StoreResult<Value> {
                    match op {
                        "fitnessPlanDays" => Ok(json!(fitness::plan_days(db, id)?)),
                        "fitnessPlanSummary" => Ok(json!(fitness::plan_summary_by_id(db, id)?)),
                        "fitnessFinderSchedule" => finder_schedule(db),
                        _ => Ok(
                            json!({"plans": fitness::list_plans(db)?, "activePlan": fitness::active_plan(db)?}),
                        ),
                    }
                };
                read().map_err(|_| ReadError::Query)
            })?;
            Ok(json!({"value":result,"changed":false}))
        }
        "saveFitnessFinderSchedule" => {
            let days = cmd
                .get("weekdays")
                .filter(|v| {
                    v.as_array()
                        .is_some_and(|xs| xs.iter().all(Value::is_number))
                })
                .ok_or_else(|| WorkoutError::Invalid("Invalid workout weekdays".into()))?;
            let minutes = cmd
                .get("minutes")
                .filter(|v| v.is_number())
                .ok_or_else(|| WorkoutError::Invalid("Invalid workout minutes".into()))?;
            let serialized = format!(
                "{{\"weekdays\":{},\"minutes\":{}}}",
                js_stringify(days),
                js_stringify(minutes)
            );
            crate::write_account(directory, owner, database, |tx| {
                fitness::save_finder_schedule_in(tx, &serialized, before_write)
            })?;
            Ok(json!({"value":null,"changed":true}))
        }
        "setFitnessDefaultPlace" => {
            let id = field(cmd, "id")?;
            crate::write_account(directory, owner, database, |tx| {
                fitness::set_default_place_in(tx, id, before_write)
            })?;
            Ok(json!({"value":null,"changed":true}))
        }
        "activateFitnessPlan" => {
            let id = field(cmd, "id")?;
            let expected = expected(cmd)?;
            crate::write_account(directory, owner, database, |tx| {
                fitness::activate_plan_in(tx, id, expected, before_write)
            })
            .map_err(|error| plan_error(error, id))?;
            Ok(json!({"value":null,"changed":true}))
        }
        "saveFitnessPlan" | "createFitnessAiPlan" => {
            let ai = op == "createFitnessAiPlan";
            let draft = &cmd["draft"];
            let name = field(draft, "name")?;
            let days = draft_days(draft, ai)?;
            let expected = expected(cmd)?;
            let request_id = cmd
                .get("requestId")
                .map(|value| {
                    let error = || WorkoutError::Invalid("Invalid plan request UUID".into());
                    let id = value
                        .as_str()
                        .filter(|s| {
                            s.len() == 36
                                && s.as_bytes()[14] == b'4'
                                && matches!(s.as_bytes()[19], b'8' | b'9' | b'a' | b'b')
                        })
                        .ok_or_else(error)?;
                    id.parse().map_err(|_| error())
                })
                .transpose()?;
            let (id, changed) = if ai {
                let description = field(draft, "description")?;
                crate::write_account(directory, owner, database, |tx| {
                    fitness::apply_plan_request(tx, request_id, cmd, || {
                        fitness::create_ai_plan_in(
                            tx,
                            name,
                            description,
                            &days,
                            expected,
                            request_id,
                            before_write,
                        )
                    })
                })
                .map_err(|e| plan_error(e, ""))?
            } else {
                let source = field(cmd, "sourceId")?;
                crate::write_account(directory, owner, database, |tx| {
                    fitness::apply_plan_request(tx, request_id, cmd, || {
                        fitness::save_personal_plan_in(
                            tx,
                            source,
                            name,
                            &days,
                            expected,
                            request_id,
                            before_write,
                        )
                    })
                })
                .map_err(|e| plan_error(e, source))?
            };
            Ok(json!({"value":id,"changed":changed}))
        }
        _ => Err(WorkoutError::Invalid("Unknown workout operation".into())),
    }
}
