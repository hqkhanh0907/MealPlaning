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
        "fitnessHome"
            | "seedFitnessExercises"
            | "seedFitnessPlans"
            | "fitnessPlaces"
            | "saveFitnessPlace"
            | "fitnessDefaultPlace"
            | "fitnessLastSets"
    )
}
pub fn execute(
    directory: &Path,
    owner: &str,
    database: &str,
    cmd: &Value,
    before_write: impl FnOnce() -> StoreResult<()>,
) -> Result<Value, WorkoutError> {
    match field(cmd, "op")? {
        "fitnessDefaultPlace" => {
            let value = crate::read_account(directory, owner, database, |db| {
                fitness::default_place(db).map_err(|_| ReadError::Query)
            })?;
            Ok(json!({"value":value,"changed":false}))
        }
        "fitnessLastSets" => {
            let value = crate::read_account(directory, owner, database, |db| {
                fitness::last_sets(db, cmd["placeId"].as_str()).map_err(|_| ReadError::Query)
            })?;
            Ok(json!({"value":value,"changed":false}))
        }
        "fitnessPlaces" => {
            let v = crate::read_account(directory, owner, database, |db| {
                fitness::repository_places(db).map_err(|_| ReadError::Query)
            })?;
            Ok(json!({"value":v,"changed":false}))
        }
        "saveFitnessPlace" => Ok(crate::write_account(directory, owner, database, |tx| {
            fitness::save_repository_place(tx, &cmd["place"], before_write)?;
            Ok(json!({"value":null,"changed":true}))
        })?),
        "fitnessHome" => {
            let date = field(cmd, "date")?;
            let data = crate::read_account(directory, owner, database, |db| {
                let read = || -> StoreResult<Value> {
                    let place = fitness::default_place(db)?;
                    let active = fitness::active_session(db)?;
                    let history_place = active
                        .as_ref()
                        .and_then(|s| s["place_id"].as_str())
                        .or(place.as_deref());
                    let last = fitness::last_sets(db, history_place)?;
                    let plan = db.query_row(
                        "SELECT EXISTS(SELECT 1 FROM training_plan WHERE is_active=1)",
                        [],
                        |r| r.get::<_, bool>(0),
                    )?;
                    Ok(
                        json!({"plan":plan,"day":fitness::today_training_day(db,date)?,"active":active,"defaultPlace":place,"last":last,"exercises":fitness::list_exercises(db,None,None,1000)?}),
                    )
                };
                read().map_err(|_| ReadError::Query)
            })?;
            Ok(json!({"value":data,"changed":false}))
        }
        "seedFitnessExercises" => {
            let current = crate::read_account(directory, owner, database, |db| {
                fitness::exercise_seed_current(db).map_err(|_| ReadError::Query)
            })?;
            if current {
                return Ok(json!({"value":null,"changed":false}));
            }
            Ok(crate::write_account(directory, owner, database, |tx| {
                let changed = fitness::seed_exercises_in(tx, before_write)?;
                Ok(json!({"value":null,"changed":changed}))
            })?)
        }
        "seedFitnessPlans" => Ok(crate::write_account(directory, owner, database, |tx| {
            fitness::seed_plans_in(tx, before_write)?;
            Ok(json!({"value":null,"changed":true}))
        })?),
        _ => Err(WorkoutError::Invalid("Unknown workout operation".into())),
    }
}
