use crate::account_database_path;
use healthmate_store::{Error, Result, SCHEMA_VERSION, seed_catalog_in};
use rusqlite::{Connection, OpenFlags, TransactionBehavior};
use serde_json::{Value, json};
use std::{path::Path, time::Duration};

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
    let path = account_database_path(directory, owner, database)
        .map_err(|e| Error::InvalidInput(e.to_string()))?;
    let mut db = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    db.busy_timeout(Duration::from_secs(5))?;
    db.pragma_update(None, "foreign_keys", true)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let version = tx.pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))?;
    if version != SCHEMA_VERSION {
        return Err(Error::UnsupportedSchema(version));
    }
    let (ingredients, dishes, changed) = seed_catalog_in(&tx, before_write)?;
    tx.commit()?;
    Ok(json!({"value":{"ingredients":ingredients,"dishes":dishes},"changed":changed}))
}
