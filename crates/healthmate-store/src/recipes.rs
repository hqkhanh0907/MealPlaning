use crate::{Error, Result, management, meals::PER_SERVING, query::rows, write};
use rusqlite::{Connection, OptionalExtension, Transaction, params};
use serde_json::{Map, Value, json};
use uuid::Uuid;

pub fn read(db: &Connection, command: &Value) -> Result<Value> {
    let op = command["op"].as_str().unwrap_or_default();
    let text = |field: &str| {
        command[field]
            .as_str()
            .ok_or_else(|| Error::InvalidInput(format!("Expected text for {field}")))
    };
    let select = format!("SELECT * FROM ({PER_SERVING})");
    match op {
        "listDishes" => Ok(Value::Array(rows(
            db,
            &format!("{select} ORDER BY name COLLATE NOCASE ASC"),
            [],
        )?)),
        "searchDishes" => Ok(Value::Array(rows(
            db,
            &format!("{select} WHERE name LIKE ?1 ORDER BY name COLLATE NOCASE ASC"),
            [format!("%{}%", text("query")?)],
        )?)),
        "findDishByName" => Ok(rows(
            db,
            &format!("{select} WHERE LOWER(TRIM(name)) = LOWER(?1) LIMIT 1"),
            [text("name")?],
        )?
        .pop()
        .unwrap_or(Value::Null)),
        "getRecipe" => {
            let id = text("id")?;
            let Some(mut dish) = rows(db, &format!("{select} WHERE id=?1"), [id])?.pop() else {
                return Ok(Value::Null);
            };
            dish["ingredients"] = Value::Array(rows(
                db,
                "SELECT * FROM dish_ingredient WHERE dish_id=?1 ORDER BY sort_order ASC,rowid ASC",
                [id],
            )?);
            Ok(dish)
        }
        "dishesUsingIngredient" => Ok(Value::Array(rows(
            db,
            &format!(
                "SELECT DISTINCT d.* FROM ({PER_SERVING}) d INNER JOIN dish_ingredient di ON di.dish_id=d.id WHERE di.ingredient_id=?1 ORDER BY d.name COLLATE NOCASE ASC"
            ),
            [text("id")?],
        )?)),
        "countPlannedDishReferences" => Ok(json!(db.query_row(
            "SELECT COUNT(*) FROM planned_dish WHERE dish_id=?1",
            [text("id")?],
            |r| r.get::<_, i64>(0)
        )?)),
        _ => Err(Error::InvalidInput("Unknown recipe read".into())),
    }
}

fn gram_display(grams: &Value) -> String {
    match grams {
        Value::String(s) => s.clone(),
        Value::Number(n) => ryu_js::Buffer::new().format(n.as_f64().unwrap()).into(),
        other => other.to_string(),
    }
}

pub fn save_in(
    tx: &Transaction<'_>,
    id: &str,
    data: &Value,
    items: &[Value],
    update: bool,
    before_write: impl FnOnce() -> Result<()>,
) -> Result<()> {
    if items.is_empty() {
        return Err(Error::InvalidInput(
            "Dish must contain at least one ingredient.".into(),
        ));
    }
    let mut fields: Map<String, Value> = management::DISH
        .iter()
        .map(|&k| (k.to_owned(), data[k].clone()))
        .collect();
    if update {
        let source: String = tx
            .query_row("SELECT source FROM dish WHERE id=?1", [id], |r| r.get(0))
            .optional()?
            .ok_or_else(|| Error::InvalidInput(format!("Dish '{id}' not found.")))?;
        fields.insert(
            "source".into(),
            json!(if source == "db" { "custom" } else { &source }),
        );
        before_write()?;
        write::update(tx, "dish", id, &fields)?;
        tx.execute("DELETE FROM dish_ingredient WHERE dish_id=?1", [id])?;
    } else {
        fields.insert("id".into(), json!(id));
        before_write()?;
        write::insert(tx, "dish", &fields)?;
    }
    for item in items {
        let ingredient = item["ingredient_id"]
            .as_str()
            .ok_or_else(|| Error::InvalidInput("Expected ingredient id".into()))?;
        let grams = item["gram_weight"]
            .as_f64()
            .filter(|n| n.is_finite() && *n > 0.)
            .ok_or_else(|| {
                Error::InvalidInput(format!(
                    "Invalid gram_weight for ingredient '{ingredient}': {}",
                    gram_display(&item["gram_weight"])
                ))
            })?;
        let order = item["sort_order"].as_f64();
        tx.execute("INSERT INTO dish_ingredient(id,dish_id,ingredient_id,gram_weight,sort_order) VALUES(?1,?2,?3,?4,?5)",
            params![Uuid::new_v4().to_string(),id,ingredient,grams,order])?;
    }
    Ok(())
}
