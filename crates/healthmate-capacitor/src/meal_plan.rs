use healthmate_store::{Error, Result, meal_plan};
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
    let servings = || {
        command["servings"]
            .as_f64()
            .ok_or_else(|| Error::InvalidInput("Expected numeric servings".into()))
    };
    let op = text("op")?;
    if op == "getOrCreateDay" {
        let date = text("date")?;
        let existing = crate::read_account(directory, owner, database, |db| {
            meal_plan::find_day(db, date).map_err(|_| crate::ReadError::Query)
        })
        .map_err(|e| Error::InvalidInput(e.to_string()))?;
        if let Some(day) = existing {
            return Ok(json!({"value":day,"changed":false}));
        }
    }
    crate::write_account(directory, owner, database, |tx| {
        let (value, changed) = match op {
            "getOrCreateDay" => meal_plan::get_or_create_day_in(tx, text("date")?, before_write)?,
            "addToSlot" => (
                meal_plan::add_to_slot_in(
                    tx,
                    text("slotId")?,
                    text("dishId")?,
                    servings()?,
                    before_write,
                )?,
                true,
            ),
            "addToDayMeal" => (
                meal_plan::add_to_day_meal_in(
                    tx,
                    text("dayId")?,
                    text("mealType")?,
                    text("dishId")?,
                    servings()?,
                    before_write,
                )?,
                true,
            ),
            _ => {
                return Err(Error::InvalidInput(
                    "Unknown meal planning operation".into(),
                ));
            }
        };
        Ok(json!({"value":value,"changed":changed}))
    })
}
