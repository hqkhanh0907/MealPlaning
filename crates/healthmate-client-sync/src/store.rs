use crate::{Error, Result};
use healthmate_protocol::{SCHEMA_VERSION, js_stringify, normalize};
use healthmate_store::workspace_outbox::{self, OutboxError, schema, snapshot, state as read};
pub(crate) use healthmate_store::workspace_outbox::{Pending, State};
use rusqlite::{
    Connection, OpenFlags, Transaction, TransactionBehavior, params, params_from_iter,
    types::Value as SqlValue,
};
use serde_json::Value;
use std::{path::Path, time::Duration};
impl From<OutboxError> for Error {
    fn from(e: OutboxError) -> Self {
        match e {
            OutboxError::NotReady => Self::DatabaseNotReady,
            OutboxError::InvalidData => Self::InvalidData,
            OutboxError::Database(e) => e.into(),
        }
    }
}
fn protocol_json(value: &Value) -> workspace_outbox::Result<String> {
    Ok(js_stringify(value))
}
fn sql_value(v: &Value) -> Result<SqlValue> {
    Ok(match v {
        Value::Null => SqlValue::Null,
        Value::String(s) => SqlValue::Text(s.clone()),
        Value::Number(n) => match n.as_i64() {
            Some(i) => SqlValue::Integer(i),
            None => SqlValue::Real(n.as_f64().ok_or(Error::InvalidData)?),
        },
        _ => return Err(Error::InvalidData),
    })
}

fn replace(tx: &Transaction, remote: &Value) -> Result<()> {
    if remote["schemaVersion"].as_f64() != Some(SCHEMA_VERSION as f64) {
        return Err(Error::Incompatible);
    }
    let clean = normalize(remote, false)?;
    for t in schema().iter().rev() {
        tx.execute(&format!("DELETE FROM \"{}\"", t.name), [])?;
    }
    for t in schema() {
        let mut insert = tx.prepare(&t.insert)?;
        let rows = clean["tables"][&t.name]
            .as_array()
            .ok_or(Error::InvalidData)?;
        for row in rows {
            let values: Vec<_> = t
                .cols
                .iter()
                .map(|c| sql_value(&row[c]))
                .collect::<Result<_>>()?;
            insert.execute(params_from_iter(values))?;
        }
    }
    Ok(())
}

fn rebase(base: &Value, local: &Value, remote: &Value) -> Result<Value> {
    use healthmate_protocol::acknowledge::{AckError, AckSchema};
    let base = normalize(base, false)?;
    let local = normalize(local, false)?;
    let remote = normalize(remote, false)?;
    let merged = AckSchema::bundled()
        .select_rows(&base, &local, &remote)
        .map_err(|error| match error {
            AckError::Conflict => Error::WorkspaceConflict,
            AckError::Invalid(_) => Error::InvalidData,
        })?;
    Ok(normalize(&merged, false)?)
}

pub(crate) struct Store(Connection);
impl Store {
    pub fn open(path: &Path) -> Result<Self> {
        if !path.is_file() {
            return Err(Error::DatabaseNotReady);
        }
        let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        db.busy_timeout(Duration::from_secs(5))?;
        db.pragma_update(None, "foreign_keys", true)?;
        let version: i64 = db.pragma_query_value(None, "user_version", |r| r.get(0))?;
        let ready:bool=db.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='sync_workspace')",[],|r|r.get(0))?;
        if version != SCHEMA_VERSION || !ready {
            return Err(Error::DatabaseNotReady);
        }
        Ok(Self(db))
    }

    pub fn state(&self) -> Result<State> {
        Ok(read(&self.0)?)
    }

    pub fn prepare(&mut self) -> Result<Option<Pending>> {
        Ok(workspace_outbox::prepare(
            &mut self.0,
            workspace_outbox::PendingVersion::Required,
            protocol_json,
        )?)
    }

    pub fn choose(&mut self, id: &str, revision: i64, choices: &Value) -> Result<()> {
        Ok(workspace_outbox::prepare_resolution(
            &mut self.0,
            id,
            revision,
            choices,
            workspace_outbox::PendingVersion::Required,
            protocol_json,
        )?)
    }

    pub fn acknowledge(
        &mut self,
        pending: &Pending,
        revision: i64,
        remote: Option<&Value>,
    ) -> Result<()> {
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let current = read(&tx)?;
        if current.pending.as_ref().map(Pending::id).transpose()? != Some(pending.id()?) {
            return Err(Error::DatabaseChanged);
        }
        if let Some(remote) = remote {
            if pending.version == current.change {
                replace(&tx, remote)?;
                mark_clean(&tx, revision)?;
                tx.commit()?;
                return Ok(());
            }
            let merged = rebase(&pending.request["snapshot"], &snapshot(&tx)?, remote)?;
            replace(&tx, &merged)?;
        }
        tx.execute("UPDATE sync_workspace SET revision=?1,clean_version=?2,pending=NULL,pending_version=NULL WHERE id=1",params![revision,pending.version])?;
        tx.commit()?;
        Ok(())
    }

    pub fn adopt(
        &mut self,
        remote: &Value,
        revision: i64,
        expected: &State,
        overwrite: bool,
    ) -> Result<()> {
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let current = read(&tx)?;
        if current.change != expected.change
            || current.revision != expected.revision
            || (!overwrite && current.dirty())
        {
            return Err(Error::DatabaseChanged);
        }
        replace(&tx, remote)?;
        mark_clean(&tx, revision)?;
        tx.commit()?;
        Ok(())
    }

    pub fn keep_local(&mut self, revision: i64, expected: &State) -> Result<()> {
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let current = read(&tx)?;
        if current.change != expected.change || current.revision != expected.revision {
            return Err(Error::DatabaseChanged);
        }
        tx.execute(
            "UPDATE sync_workspace SET revision=?1,pending=NULL,pending_version=NULL WHERE id=1",
            [revision],
        )?;
        tx.commit()?;
        Ok(())
    }
}

fn mark_clean(tx: &Transaction, revision: i64) -> Result<()> {
    tx.execute("UPDATE sync_workspace SET revision=?1,clean_version=change_version,pending=NULL,pending_version=NULL WHERE id=1",[revision])?;
    Ok(())
}
