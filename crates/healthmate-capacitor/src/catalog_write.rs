use crate::write_account;
use healthmate_store::{Error, Result, management, recipes};
use serde_json::{Value, json};
use std::path::Path;

fn apply_recipe_ingredients(
    tx: &rusqlite::Transaction<'_>,
    items: &[Value],
    before_write: impl FnOnce() -> Result<()>,
) -> Result<Value> {
    let mut before_write = Some(before_write);
    let mut links = Vec::with_capacity(items.len());
    let mut created = Vec::new();
    for item in items {
        let grams = item
            .get("grams")
            .filter(|v| v.as_f64().is_some_and(|g| g > 0.0 && g <= 10_000.0))
            .ok_or_else(|| Error::InvalidInput("Invalid ingredient weight".into()))?;
        let id = if let Some(id) = item["id"].as_str() {
            id.to_owned()
        } else {
            let input = &item["new"];
            let name = input["name"]
                .as_str()
                .ok_or_else(|| Error::InvalidInput("Missing ingredient name".into()))?;
            if let Some(row) = crate::catalog_read::exact(tx, name)? {
                row["id"].as_str().expect("SQLite ingredient id").to_owned()
            } else {
                let id = item["newId"]
                    .as_str()
                    .filter(|id| !id.is_empty())
                    .ok_or_else(|| Error::InvalidInput("Missing new ingredient id".into()))?;
                let mut data = json!({"name":name,"category":input["category"],"source":"ai"});
                for nutrient in ["calories", "protein", "carbs", "fat", "fiber"] {
                    data[nutrient] = input[format!("{nutrient}Per100g")].clone();
                }
                management::insert_repository_ingredient(tx, id, &data, || {
                    if let Some(check) = before_write.take() {
                        check()?;
                    }
                    Ok(())
                })?;
                created.push(id.to_owned());
                id.to_owned()
            }
        };
        links.push(json!({"ingredient_id":id, "gram_weight":grams, "sort_order":links.len()}));
    }
    Ok(
        json!({"value":{"dishIngredients":links,"createdIngredientIds":created},"changed":!created.is_empty()}),
    )
}

pub fn execute(
    directory: &Path,
    owner: &str,
    database: &str,
    command: &Value,
    before_write: impl FnOnce() -> Result<()>,
) -> Result<Value> {
    let op = command["op"]
        .as_str()
        .ok_or_else(|| Error::InvalidInput("Unknown ingredient operation".into()))?;
    if op == "applyRecipeIngredients" {
        let items = command["items"]
            .as_array()
            .filter(|items| items.len() <= 30)
            .ok_or_else(|| Error::InvalidInput("Invalid proposed ingredients".into()))?;
        return write_account(directory, owner, database, |tx| {
            apply_recipe_ingredients(tx, items, before_write)
        });
    }
    if matches!(
        op,
        "listDishes"
            | "searchDishes"
            | "findDishByName"
            | "getRecipe"
            | "dishesUsingIngredient"
            | "countPlannedDishReferences"
    ) {
        let value = crate::read_account(directory, owner, database, |db| {
            Ok(recipes::read(db, command))
        })
        .map_err(|e| Error::InvalidInput(e.to_string()))??;
        return Ok(json!({"value":value,"changed":false}));
    }
    if !matches!(
        op,
        "insertIngredient"
            | "updateIngredient"
            | "deleteIngredient"
            | "insertRecipe"
            | "updateRecipe"
            | "deleteRecipe"
    ) {
        return Err(Error::InvalidInput("Unknown ingredient operation".into()));
    }
    let id = command["id"]
        .as_str()
        .ok_or_else(|| Error::InvalidInput("Expected ingredient id".into()))?;
    if op == "updateRecipe" {
        let exists: bool = crate::read_account(directory, owner, database, |db| {
            db.query_row("SELECT EXISTS(SELECT 1 FROM dish WHERE id=?1)", [id], |r| {
                r.get(0)
            })
            .map_err(|_| crate::ReadError::Query)
        })
        .map_err(|e| Error::InvalidInput(e.to_string()))?;
        if !exists {
            return Err(Error::InvalidInput(format!("Dish '{id}' not found.")));
        }
    }
    let value = write_account(directory, owner, database, |tx| match op {
        "insertIngredient" => {
            management::insert_repository_ingredient(tx, id, &command["data"], before_write)
        }
        "updateIngredient" => {
            management::update_repository_ingredient(tx, id, &command["data"], before_write)?;
            Ok(Value::Null)
        }
        "insertRecipe" | "updateRecipe" => {
            let items = command["items"]
                .as_array()
                .ok_or_else(|| Error::InvalidInput("Expected recipe ingredients".into()))?;
            recipes::save_in(
                tx,
                id,
                &command["data"],
                items,
                op == "updateRecipe",
                before_write,
            )?;
            Ok(Value::Null)
        }
        "deleteRecipe" => {
            before_write()?;
            management::delete_dish(tx, id)?;
            Ok(Value::Null)
        }
        "deleteIngredient" => {
            before_write()?;
            management::delete_ingredient(tx, id)?;
            Ok(Value::Null)
        }
        _ => Err(Error::InvalidInput("Unknown ingredient operation".into())),
    })?;
    Ok(json!({"value":value,"changed":true}))
}
