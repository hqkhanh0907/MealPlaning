use crate::{Error, Result, meal_plan, query::rows};
use rusqlite::{Connection, OptionalExtension, Transaction, params, params_from_iter};
use serde::Deserialize;
use serde_json::Value;
use std::collections::HashMap;
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlannedMeal {
    meal_type: String,
    dish_id: String,
    servings: Option<f64>,
}

pub fn source(db: &Connection, id: &str) -> Result<Option<Value>> {
    Ok(rows(
        db,
        "SELECT id,dish_id,servings FROM planned_dish WHERE id=?1",
        [id],
    )?
    .pop())
}

fn day_id(db: &Connection, date: &str) -> Result<Option<String>> {
    Ok(db
        .query_row("SELECT id FROM day_plan WHERE date=?1", [date], |r| {
            r.get(0)
        })
        .optional()?)
}

fn slots(db: &Connection, day: &str) -> Result<Vec<(String, String)>> {
    let mut q = db.prepare("SELECT id,meal_type FROM meal_slot WHERE day_plan_id=?1")?;
    Ok(q.query_map([day], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?)
}

fn occupied(db: &Connection, day: &str) -> Result<bool> {
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM planned_dish p JOIN meal_slot s ON s.id=p.meal_slot_id WHERE s.day_plan_id=?1)",
        [day], |r| r.get(0),
    )?)
}

pub fn can_copy(db: &Connection, from: &str, to: &str, only_empty: bool) -> Result<bool> {
    let Some(source) = day_id(db, from)? else {
        return Ok(false);
    };
    if !occupied(db, &source)? {
        return Ok(false);
    }
    let Some(target) = day_id(db, to)? else {
        return Ok(true);
    };
    if only_empty && occupied(db, &target)? {
        return Ok(false);
    }
    if only_empty {
        return Ok(db.query_row(
            "SELECT EXISTS(SELECT 1 FROM planned_dish p JOIN meal_slot s ON p.meal_slot_id=s.id
             JOIN meal_slot t ON t.meal_type=s.meal_type WHERE s.day_plan_id=?1 AND t.day_plan_id=?2)",
            [&source, &target], |r| r.get(0),
        )?);
    }
    Ok(!slots(db, &target)?.is_empty())
}

fn target_slots(
    tx: &Transaction<'_>,
    date: &str,
    guard: &mut impl FnMut() -> Result<()>,
) -> Result<HashMap<String, String>> {
    let (day, _) = meal_plan::get_or_create_day_in(tx, date, guard)?;
    let id = day["id"].as_str().ok_or(rusqlite::Error::InvalidQuery)?;
    Ok(slots(tx, id)?
        .into_iter()
        .map(|(id, meal)| (meal, id))
        .collect())
}

fn placeholders(count: usize) -> String {
    std::iter::repeat_n("?", count)
        .collect::<Vec<_>>()
        .join(",")
}

fn clear(
    tx: &Transaction<'_>,
    slots: &HashMap<String, String>,
    guard: &mut impl FnMut() -> Result<()>,
) -> Result<()> {
    if !slots.is_empty() {
        guard()?;
        tx.execute(
            &format!(
                "DELETE FROM planned_dish WHERE is_completed=0 AND meal_slot_id IN ({})",
                placeholders(slots.len())
            ),
            params_from_iter(slots.values()),
        )?;
    }
    Ok(())
}

fn next_order(db: &Connection, slot: &str) -> Result<f64> {
    let max: f64 = db.query_row(
        "SELECT COALESCE(MAX(sort_order),-1) FROM planned_dish WHERE meal_slot_id=?1",
        [slot],
        |r| r.get(0),
    )?;
    Ok(max + 1.0)
}

fn append(
    tx: &Transaction<'_>,
    slot: &str,
    dish: &str,
    servings: Option<f64>,
    order: f64,
) -> Result<()> {
    tx.execute("INSERT INTO planned_dish(id,meal_slot_id,dish_id,servings,sort_order,is_completed,completed_at,calories,protein,carbs,fat,fiber)
                VALUES(?1,?2,?3,?4,?5,0,NULL,NULL,NULL,NULL,NULL,NULL)",
        params![Uuid::new_v4().to_string(), slot, dish, servings, order])?;
    Ok(())
}

pub fn replace_in(
    tx: &Transaction<'_>,
    date: &str,
    items: &[PlannedMeal],
    guard: &mut impl FnMut() -> Result<()>,
) -> Result<usize> {
    if items.is_empty() {
        return Ok(0);
    }
    let slots = target_slots(tx, date, guard)?;
    clear(tx, &slots, guard)?;
    for item in items {
        let slot = slots.get(&item.meal_type).ok_or_else(|| {
            Error::InvalidInput(format!(
                "meal_slot for date '{date}' / meal_type '{}' missing",
                item.meal_type
            ))
        })?;
        let order = next_order(tx, slot)?;
        guard()?;
        append(tx, slot, &item.dish_id, item.servings, order)?;
    }
    Ok(items.len())
}

pub fn copy_in(
    tx: &Transaction<'_>,
    from: &str,
    to: &str,
    only_empty: bool,
    guard: &mut impl FnMut() -> Result<()>,
) -> Result<usize> {
    let Some(day) = day_id(tx, from)? else {
        return Ok(0);
    };
    let source_slots = slots(tx, &day)?;
    if source_slots.is_empty() {
        return Ok(0);
    }
    let mut q = tx.prepare(&format!("SELECT meal_slot_id,dish_id,servings FROM planned_dish WHERE meal_slot_id IN ({}) ORDER BY sort_order ASC,created_at ASC", placeholders(source_slots.len())))?;
    let dishes = q
        .query_map(params_from_iter(source_slots.iter().map(|s| &s.0)), |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, f64>(2)?,
            ))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    if dishes.is_empty() {
        return Ok(0);
    }
    if only_empty
        && let Some(target) = day_id(tx, to)?
        && occupied(tx, &target)?
    {
        return Ok(0);
    }
    let targets = target_slots(tx, to, guard)?;
    if !only_empty {
        clear(tx, &targets, guard)?;
    }
    let source_meals: HashMap<_, _> = source_slots.into_iter().collect();
    let mut orders = HashMap::new();
    let mut copied = 0;
    for (old_slot, dish, servings) in dishes {
        let Some(target) = source_meals
            .get(&old_slot)
            .and_then(|meal| targets.get(meal))
        else {
            continue;
        };
        let order = match orders.get(target) {
            Some(&n) => n,
            None => next_order(tx, target)?,
        };
        guard()?;
        append(tx, target, &dish, Some(servings), order)?;
        orders.insert(target, order + 1.0);
        copied += 1;
    }
    Ok(copied)
}
