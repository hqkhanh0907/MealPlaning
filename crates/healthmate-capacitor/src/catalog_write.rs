use crate::write_account;
use healthmate_store::{Error, Result, management, recipes};
use serde_json::{Value, json};
use std::path::Path;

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
