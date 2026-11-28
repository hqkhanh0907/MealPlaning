use healthmate_store::{
    Error, Result,
    meals::{self, MealLogAction},
};
use serde_json::{Value, json};
use std::path::Path;

pub fn execute(
    directory: &Path,
    owner: &str,
    database: &str,
    command: &Value,
    before_write: impl FnOnce() -> Result<()>,
) -> Result<Value> {
    if command["op"] == "listRecentLogged" {
        let limit = command
            .get("limit")
            .map_or(Some(30), Value::as_i64)
            .ok_or_else(|| Error::InvalidInput("datatype mismatch".into()))?;
        let value = crate::read_account(directory, owner, database, |db| {
            healthmate_store::calendar::recently_logged_dishes(db, limit)
                .map_err(|_| crate::ReadError::Query)
        })
        .map_err(|error| Error::InvalidInput(error.to_string()))?;
        return Ok(json!({"value":value,"changed":false}));
    }
    if matches!(
        command["op"].as_str(),
        Some("getCopySource" | "replaceDatePlan" | "copyDayIntoEmpty" | "copyPreviousWeek")
    ) {
        return crate::meal_copy::execute(directory, owner, database, command, before_write);
    }
    if matches!(
        command["op"].as_str(),
        Some("deletePlannedDish" | "restorePlannedDish" | "movePlannedDish")
    ) {
        return crate::meal_edit::execute(directory, owner, database, command, before_write);
    }
    if matches!(
        command["op"].as_str(),
        Some("getOrCreateDay" | "addToSlot" | "addToDayMeal")
    ) {
        return crate::meal_plan::execute(directory, owner, database, command, before_write);
    }
    let id = command["id"]
        .as_str()
        .ok_or_else(|| Error::InvalidInput("Expected planned dish id".into()))?;
    let action = match command["op"].as_str() {
        Some("markCompleted") => MealLogAction::MarkCompleted,
        Some("unmarkCompleted") => MealLogAction::UnmarkCompleted,
        Some("editServings") => MealLogAction::EditServings(
            command["servings"]
                .as_f64()
                .ok_or_else(|| Error::InvalidInput("Expected numeric servings".into()))?,
        ),
        _ => return Err(Error::InvalidInput("Unknown meal log operation".into())),
    };
    crate::write_account(directory, owner, database, |tx| {
        let changed = meals::log_in(tx, id, action, before_write)?;
        Ok(json!({"value":null,"changed":changed}))
    })
}
