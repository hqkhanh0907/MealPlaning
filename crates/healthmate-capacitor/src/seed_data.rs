use crate::write_account;
use healthmate_store::{Error, Result, seed_catalog_in};
use serde_json::{Value, json};
use std::path::Path;

pub fn execute(
    directory: &Path,
    owner: &str,
    database: &str,
    command: &Value,
    before_write: impl FnOnce() -> Result<()>,
) -> Result<Value> {
    if command != &json!({"op":"seedFoodCatalog"}) {
        return Err(Error::InvalidInput("Unknown seed operation".into()));
    }
    let (ingredients, dishes, changed) = write_account(directory, owner, database, |tx| {
        seed_catalog_in(tx, before_write)
    })?;
    Ok(json!({"value":{"ingredients":ingredients,"dishes":dishes},"changed":changed}))
}
