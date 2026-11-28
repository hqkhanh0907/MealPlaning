use crate::{Error, Result, query::rows, write};
use rusqlite::{ToSql, Transaction, params};
use serde_json::Value;

const COLUMNS: [&str; 13] = [
    "id",
    "meal_slot_id",
    "dish_id",
    "servings",
    "sort_order",
    "is_completed",
    "completed_at",
    "calories",
    "protein",
    "carbs",
    "fat",
    "fiber",
    "created_at",
];

pub fn delete_in(
    tx: &Transaction<'_>,
    id: &str,
    before_write: impl FnOnce() -> Result<()>,
) -> Result<Option<Value>> {
    delete_ordered(tx, id, Value::as_f64, |order| order + 1., before_write)
}

pub(crate) fn delete_ordered<T: Copy + PartialOrd + ToSql + Into<Value>>(
    tx: &Transaction<'_>,
    id: &str,
    position: fn(&Value) -> Option<T>,
    successor: fn(T) -> T,
    before_write: impl FnOnce() -> Result<()>,
) -> Result<Option<Value>> {
    let Some(mut saved) = rows(tx, "SELECT * FROM planned_dish WHERE id=?1", [id])?.pop() else {
        return Ok(None);
    };
    let start = position(&saved["sort_order"]).ok_or(rusqlite::Error::InvalidQuery)?;
    let records = rows(
        tx,
        "SELECT id,sort_order FROM planned_dish WHERE meal_slot_id=?1 AND sort_order>=?2
        ORDER BY sort_order,created_at,rowid",
        params![saved["meal_slot_id"].as_str(), start],
    )?;
    before_write()?;
    let mut next = start;
    for row in records {
        let order = position(&row["sort_order"]).ok_or(rusqlite::Error::InvalidQuery)?;
        let actual = if order < next { next } else { order };
        if row["id"] == id {
            saved["sort_order"] = actual.into();
        } else if actual != order {
            tx.execute(
                "UPDATE planned_dish SET sort_order=?1 WHERE id=?2",
                params![actual, row["id"].as_str()],
            )?;
        }
        next = successor(actual);
    }
    tx.execute("DELETE FROM planned_dish WHERE id=?1", [id])?;
    Ok(Some(saved))
}

pub fn restore_in(
    tx: &Transaction<'_>,
    snapshot: &Value,
    before_write: impl FnOnce() -> Result<()>,
) -> Result<()> {
    let fields = snapshot
        .as_object()
        .ok_or_else(|| Error::InvalidInput("Expected planned dish snapshot".into()))?;
    let slot = fields.get("meal_slot_id").and_then(Value::as_str);
    let order = fields.get("sort_order").and_then(Value::as_f64);
    if !snapshot["id"].is_string() {
        return Err(Error::InvalidInput("Expected planned dish id".into()));
    }
    let persisted = COLUMNS
        .iter()
        .map(|key| ((*key).to_owned(), snapshot[*key].clone()))
        .collect();
    before_write()?;
    tx.execute("UPDATE planned_dish SET sort_order=sort_order+1 WHERE meal_slot_id=?1 AND sort_order>=?2 AND
        EXISTS(SELECT 1 FROM planned_dish WHERE meal_slot_id=?1 AND sort_order=?2)",params![slot,order])?;
    write::insert(tx, "planned_dish", &persisted)
}
