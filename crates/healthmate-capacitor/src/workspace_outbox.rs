use crate::{ReadError, account_database_path};
use healthmate_store::workspace_outbox::{self, Adoption, AdoptionSnapshot, OutboxError};
use rusqlite::{Connection, OpenFlags};
use serde_json::Value;
use std::{path::Path, time::Duration};

#[cfg(target_os = "android")]
#[path = "workspace_outbox_jni.rs"]
mod bridge;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PrepareError {
    Owner,
    NotReady,
    Busy,
    Changed,
    Incompatible,
    Data,
}
impl From<OutboxError> for PrepareError {
    fn from(e: OutboxError) -> Self {
        match e {
            OutboxError::NotReady => Self::NotReady,
            OutboxError::Changed => Self::Changed,
            OutboxError::Incompatible => Self::Incompatible,
            OutboxError::Database(ref e)
                if matches!(
                    e.sqlite_error_code(),
                    Some(rusqlite::ErrorCode::DatabaseBusy | rusqlite::ErrorCode::DatabaseLocked)
                ) =>
            {
                Self::Busy
            }
            _ => Self::Data,
        }
    }
}
pub enum Preparation<'a> {
    Upload,
    Resolution {
        operation_id: &'a str,
        revision: i64,
        choices: &'a Value,
    },
}
pub fn prepare(
    directory: &Path,
    owner: &str,
    database: &str,
    operation: Preparation<'_>,
    encode: impl FnOnce(&Value) -> workspace_outbox::Result<String>,
) -> Result<Option<workspace_outbox::Pending>, PrepareError> {
    let mut db = open_existing(directory, owner, database)?;
    match operation {
        Preparation::Upload => Ok(workspace_outbox::prepare(
            &mut db,
            workspace_outbox::PendingVersion::AndroidCursor,
            encode,
        )?),
        Preparation::Resolution {
            operation_id,
            revision,
            choices,
        } => {
            if !choices.is_object() {
                return Err(PrepareError::Data);
            }
            workspace_outbox::prepare_resolution(
                &mut db,
                operation_id,
                revision,
                choices,
                workspace_outbox::PendingVersion::AndroidCursor,
                encode,
            )?;
            Ok(None)
        }
    }
}

fn open_existing(
    directory: &Path,
    owner: &str,
    database: &str,
) -> Result<Connection, PrepareError> {
    let path = account_database_path(directory, owner, database).map_err(|e| {
        if e == ReadError::InvalidSession {
            PrepareError::Owner
        } else {
            PrepareError::NotReady
        }
    })?;
    let db = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|_| PrepareError::NotReady)?;
    db.busy_timeout(Duration::from_secs(5))
        .map_err(OutboxError::from)?;
    db.pragma_update(None, "foreign_keys", true)
        .map_err(OutboxError::from)?;
    Ok(db)
}

pub fn keep_local(
    directory: &Path,
    owner: &str,
    database: &str,
    revision: i64,
    expected_revision: i64,
    expected_change: i64,
    validate: impl FnOnce(&str) -> workspace_outbox::Result<()>,
) -> Result<(), PrepareError> {
    let mut db = open_existing(directory, owner, database)?;
    Ok(workspace_outbox::keep_local(
        &mut db,
        revision,
        expected_revision,
        expected_change,
        workspace_outbox::PendingVersion::AndroidCursor,
        validate,
    )?)
}

pub fn adopt(
    directory: &Path,
    owner: &str,
    database: &str,
    action: Adoption,
    snapshot: impl AdoptionSnapshot,
) -> Result<(), PrepareError> {
    let mut db = open_existing(directory, owner, database)?;
    Ok(workspace_outbox::adopt(&mut db, action, snapshot)?)
}
