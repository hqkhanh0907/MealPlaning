use healthmate_domain::dates::parse_local_date;
use healthmate_store::{DatabaseFlavor, SCHEMA_VERSION, account_path};
use rusqlite::{Connection, OpenFlags, OptionalExtension};
use serde_json::{Value, json};
use std::{fmt, path::Path, time::Duration};

pub mod account_auth;
#[cfg(target_os = "android")]
mod android;
pub mod bootstrap;
pub mod calendar;
pub mod catalog_read;
pub mod catalog_write;
#[cfg(target_os = "android")]
mod database_jni;
pub mod fitness_history;
pub mod fitness_home;
pub mod fitness_library;
pub mod fitness_plans;
pub mod fitness_session_edit;
#[cfg(target_os = "android")]
mod groq;
pub mod meal_copy;
pub mod meal_edit;
pub mod meal_log;
pub mod meal_plan;
pub mod photo_capture;
pub mod profile_data;
pub mod seed_data;
pub mod snapshot_merge;
pub mod workout_data;
pub mod workout_movement;
pub mod workout_review;
pub mod workout_start;
pub mod workspace_outbox;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ReadError {
    InvalidDate,
    InvalidSession,
    NotReady,
    Query,
}

impl fmt::Display for ReadError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::InvalidDate => "Invalid dashboard date",
            Self::InvalidSession => "Invalid account database binding",
            Self::NotReady => "Account database not ready",
            Self::Query => "Could not read dashboard",
        })
    }
}
impl std::error::Error for ReadError {}

pub fn read_dashboard(
    directory: &Path,
    owner: &str,
    database: &str,
    date: &str,
) -> Result<Value, ReadError> {
    parse_local_date(date).ok_or(ReadError::InvalidDate)?;
    read_account(directory, owner, database, |db| {
        let mut data =
            healthmate_store::dashboard::summary(db, date).map_err(|_| ReadError::Query)?;
        let latest = db.query_row(
            "SELECT date,total_volume FROM workout_session WHERE completed_at IS NOT NULL ORDER BY date DESC,completed_at DESC LIMIT 1",
            [],
            |row| {
                let date: String = row.get(0)?;
                let volume: f64 = row.get(1)?;
                Ok(json!({"date":date, "total_volume":volume}))
            },
        ).optional().map_err(|_| ReadError::Query)?;
        data["lastSession"] = latest.unwrap_or(Value::Null);
        Ok(data)
    })
}

pub(crate) fn read_account<T>(
    directory: &Path,
    owner: &str,
    database: &str,
    read: impl FnOnce(&Connection) -> Result<T, ReadError>,
) -> Result<T, ReadError> {
    let path = account_database_path(directory, owner, database)?;
    let mut db = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|_| ReadError::NotReady)?;
    db.busy_timeout(Duration::from_secs(5))
        .map_err(|_| ReadError::Query)?;
    let tx = db.transaction().map_err(|_| ReadError::Query)?;
    let version: i64 = tx
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(|_| ReadError::Query)?;
    if version != SCHEMA_VERSION {
        return Err(ReadError::NotReady);
    }
    let result = read(&tx)?;
    tx.commit().map_err(|_| ReadError::Query)?;
    Ok(result)
}

pub(crate) fn account_database_path(
    directory: &Path,
    owner: &str,
    database: &str,
) -> Result<std::path::PathBuf, ReadError> {
    let flavor = account_flavor(owner, database)?;
    let path = account_path(directory, owner, flavor).map_err(|_| ReadError::InvalidSession)?;
    if !path.is_file() {
        return Err(ReadError::NotReady);
    }
    Ok(path)
}

fn account_flavor(owner: &str, database: &str) -> Result<DatabaseFlavor, ReadError> {
    if database == format!("healthmate_{owner}") {
        Ok(DatabaseFlavor::Production)
    } else if database == format!("healthmate_dev_{owner}") {
        Ok(DatabaseFlavor::Development)
    } else {
        Err(ReadError::InvalidSession)
    }
}

pub(crate) fn write_account<T>(
    directory: &Path,
    owner: &str,
    database: &str,
    work: impl FnOnce(&rusqlite::Transaction<'_>) -> healthmate_store::Result<T>,
) -> healthmate_store::Result<T> {
    use healthmate_store::Error;
    let file = account_database_path(directory, owner, database)
        .map_err(|error| Error::InvalidInput(error.to_string()))?;
    let mut db = Connection::open_with_flags(
        file,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    db.busy_timeout(Duration::from_secs(5))?;
    db.pragma_update(None, "foreign_keys", true)?;
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let version = tx.pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))?;
    if version != SCHEMA_VERSION {
        return Err(Error::UnsupportedSchema(version));
    }
    let value = work(&tx)?;
    tx.commit()?;
    Ok(value)
}
