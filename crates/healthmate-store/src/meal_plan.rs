use crate::{Error, Result, calendar, meals::MEAL_TYPES, query::rows};
use rusqlite::{Connection, OptionalExtension, Transaction, params};
use serde_json::Value;
use uuid::Uuid;

pub fn find_day(db: &Connection, date: &str) -> Result<Option<Value>> {
    Ok(rows(db, "SELECT * FROM day_plan WHERE date=?1", [date])?.pop())
}

pub fn get_or_create_day_in(
    tx: &Transaction<'_>,
    date: &str,
    before_write: impl FnOnce() -> Result<()>,
) -> Result<(Value, bool)> {
    if let Some(day) = find_day(tx, date)? {
        return Ok((day, false));
    }
    before_write()?;
    tx.execute(
        "INSERT INTO day_plan(id,date,target_calories,target_protein)
         VALUES(?1,?2,0,0) ON CONFLICT(date) DO NOTHING",
        params![Uuid::new_v4().to_string(), date],
    )?;
    let day = find_day(tx, date)?.ok_or_else(|| {
        Error::InvalidInput(format!("day_plan for '{date}' missing after insert"))
    })?;
    let day_id = day["id"].as_str().ok_or(rusqlite::Error::InvalidQuery)?;
    for (position, meal) in MEAL_TYPES.iter().enumerate() {
        tx.execute(
            "INSERT INTO meal_slot(id,day_plan_id,meal_type,position)
             VALUES(?1,?2,?3,?4) ON CONFLICT(day_plan_id,meal_type) DO NOTHING",
            params![Uuid::new_v4().to_string(), day_id, meal, position as i64],
        )?;
    }
    Ok((day, true))
}

pub fn add_to_slot_in(
    tx: &Transaction<'_>,
    slot: &str,
    dish: &str,
    servings: f64,
    before_write: impl FnOnce() -> Result<()>,
) -> Result<Value> {
    before_write()?;
    let id = calendar::append(tx, slot, dish, servings)?;
    rows(tx, "SELECT * FROM planned_dish WHERE id=?1", [&id])?
        .pop()
        .ok_or_else(|| Error::InvalidInput(format!("planned_dish '{id}' missing after insert")))
}

pub fn add_to_day_meal_in(
    tx: &Transaction<'_>,
    day: &str,
    meal: &str,
    dish: &str,
    servings: f64,
    before_write: impl FnOnce() -> Result<()>,
) -> Result<Value> {
    let slot: String = tx
        .query_row(
            "SELECT id FROM meal_slot WHERE day_plan_id=?1 AND meal_type=?2",
            [day, meal],
            |r| r.get(0),
        )
        .optional()?
        .ok_or_else(|| {
            Error::InvalidInput(format!(
                "meal_slot for day_plan '{day}' / meal_type '{meal}' missing"
            ))
        })?;
    add_to_slot_in(tx, &slot, dish, servings, before_write)
}
