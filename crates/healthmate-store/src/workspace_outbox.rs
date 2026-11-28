use crate::SCHEMA_VERSION;
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params, types::ValueRef};
use serde_json::{Map, Value, json};
use std::sync::OnceLock;
use uuid::Uuid;
#[derive(Debug)]
pub enum OutboxError {
    NotReady,
    InvalidData,
    Database(rusqlite::Error),
}
impl From<rusqlite::Error> for OutboxError {
    fn from(e: rusqlite::Error) -> Self {
        Self::Database(e)
    }
}
impl From<serde_json::Error> for OutboxError {
    fn from(_: serde_json::Error) -> Self {
        Self::InvalidData
    }
}
pub type Result<T> = std::result::Result<T, OutboxError>;
pub struct Table {
    pub name: String,
    pub cols: Vec<String>,
    select: String,
    pub insert: String,
}

pub fn schema() -> &'static [Table] {
    static TABLES: OnceLock<Vec<Table>> = OnceLock::new();
    TABLES.get_or_init(|| {
        let def: Value = serde_json::from_str(include_str!("../../../schema/workspace.json"))
            .expect("workspace schema");
        def.as_object()
            .expect("table definitions")
            .iter()
            .map(|(name, body)| {
                let key = body["key"].as_str().expect("identity column");
                let cols: Vec<_> = body["cols"]
                    .as_object()
                    .expect("column definitions")
                    .keys()
                    .cloned()
                    .collect();
                let csv = cols
                    .iter()
                    .map(|c| format!("\"{c}\""))
                    .collect::<Vec<_>>()
                    .join(",");
                let placeholders = vec!["?"; cols.len()].join(",");
                Table {
                    name: name.clone(),
                    select: format!("SELECT {csv} FROM \"{name}\" ORDER BY \"{key}\""),
                    insert: format!("INSERT INTO \"{name}\"({csv}) VALUES({placeholders})"),
                    cols,
                }
            })
            .collect()
    })
}

#[derive(Clone)]
pub struct Pending {
    pub raw: String,
    pub request: Value,
    pub version: i64,
}
impl Pending {
    pub fn id(&self) -> Result<&str> {
        self.request["operationId"]
            .as_str()
            .ok_or(OutboxError::InvalidData)
    }
}
pub struct State {
    pub revision: i64,
    pub change: i64,
    pub clean: i64,
    pub pending: Option<Pending>,
}
impl State {
    pub fn dirty(&self) -> bool {
        self.change != self.clean || self.pending.is_some()
    }
}

pub fn state(db: &Connection) -> Result<State> {
    read_state(db, PendingVersion::Required)
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum PendingVersion {
    Required,
    AndroidCursor,
}

fn read_state(db: &Connection, missing: PendingVersion) -> Result<State> {
    let row=db.query_row("SELECT revision,change_version,clean_version,pending,pending_version FROM sync_workspace WHERE id=1",[],
        |r|Ok((r.get::<_,i64>(0)?,r.get::<_,i64>(1)?,r.get::<_,i64>(2)?,r.get::<_,Option<String>>(3)?,r.get::<_,Option<i64>>(4)?))).optional()?.ok_or(OutboxError::NotReady)?;
    let pending = match row.3 {
        None => None,
        Some(raw) => Some(Pending {
            request: serde_json::from_str(&raw)?,
            raw,
            version: match (row.4, missing) {
                (Some(version), _) => version,
                (None, PendingVersion::AndroidCursor) => 0,
                (None, PendingVersion::Required) => return Err(OutboxError::InvalidData),
            },
        }),
    };
    Ok(State {
        revision: row.0,
        change: row.1,
        clean: row.2,
        pending,
    })
}

fn ready_state(db: &Connection, missing: PendingVersion) -> Result<State> {
    let version: i64 = db.pragma_query_value(None, "user_version", |row| row.get(0))?;
    let has_outbox: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='sync_workspace' AND type='table')",
        [],
        |row| row.get(0),
    )?;
    if version != SCHEMA_VERSION || !has_outbox {
        return Err(OutboxError::NotReady);
    }
    read_state(db, missing)
}

pub fn snapshot(db: &Connection) -> Result<Value> {
    let mut tables = Map::new();
    for t in schema() {
        let mut query = db.prepare(&t.select)?;
        let mut cursor = query.query([])?;
        let mut all = Vec::new();
        while let Some(row) = cursor.next()? {
            let mut output = Map::with_capacity(t.cols.len());
            for (i, column) in t.cols.iter().enumerate() {
                let value = match row.get_ref(i)? {
                    ValueRef::Null => Value::Null,
                    ValueRef::Integer(n) => n.into(),
                    ValueRef::Real(n) => serde_json::Number::from_f64(n)
                        .map(Value::Number)
                        .ok_or(OutboxError::InvalidData)?,
                    ValueRef::Text(s) => std::str::from_utf8(s)
                        .map_err(|_| OutboxError::InvalidData)?
                        .into(),
                    ValueRef::Blob(_) => return Err(OutboxError::InvalidData),
                };
                output.insert(column.clone(), value);
            }
            all.push(Value::Object(output));
        }
        tables.insert(t.name.clone(), Value::Array(all));
    }
    Ok(json!({"schemaVersion":SCHEMA_VERSION,"tables":tables}))
}

pub fn prepare(
    db: &mut Connection,
    missing: PendingVersion,
    encode: impl FnOnce(&Value) -> Result<String>,
) -> Result<Option<Pending>> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let state = ready_state(&tx, missing)?;
    if state.pending.is_some() || !state.dirty() {
        return Ok(state.pending);
    }
    let request = json!({"operationId":Uuid::new_v4().to_string(),"baseRevision":state.revision,
            "snapshot":snapshot(&tx)?,"mergeIndependent":true});
    let raw = encode(&request)?;
    tx.execute(
        "UPDATE sync_workspace SET pending=?1,pending_version=?2 WHERE id=1",
        params![raw, state.change],
    )?;
    tx.commit()?;
    Ok(Some(Pending {
        raw,
        request,
        version: state.change,
    }))
}

pub fn prepare_resolution(
    db: &mut Connection,
    id: &str,
    revision: i64,
    choices: &Value,
    missing: PendingVersion,
    encode: impl FnOnce(&Value) -> Result<String>,
) -> Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let state = ready_state(&tx, missing)?;
    let Some(mut pending) = state.pending else {
        return Ok(());
    };
    if pending.id()? != id {
        return Ok(());
    }
    let req = pending
        .request
        .as_object_mut()
        .ok_or(OutboxError::InvalidData)?;
    req.insert("operationId".into(), Uuid::new_v4().to_string().into());
    req.shift_remove("resolution");
    if pending.version == state.change {
        req.insert(
            "resolution".into(),
            json!({"revision":revision,"choices":choices}),
        );
    } else {
        req.insert("snapshot".into(), snapshot(&tx)?);
    }
    tx.execute(
        "UPDATE sync_workspace SET pending=?1,pending_version=?2 WHERE id=1",
        params![encode(&pending.request)?, state.change],
    )?;
    tx.commit()?;
    Ok(())
}
