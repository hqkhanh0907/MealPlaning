use healthmate_domain::dates::parse_local_date;
use healthmate_store::{
    SCHEMA_VERSION,
    photo::{self, PhotoPortion},
};
use rusqlite::{Connection, OpenFlags, OptionalExtension, TransactionBehavior, params};
use serde_json::{Value, json};
use std::{path::Path, time::Duration};

#[cfg(target_os = "android")]
mod android;

const MAX_IMAGE: usize = 8 * 1024 * 1024;
const LEDGER_FILE: &str = "meal-photo-captures-v1.sqlite";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PhotoError {
    Invalid,
    Owner,
    Revoked,
    Confirmation,
    NotReady,
    Collision,
    Storage,
}
impl PhotoError {
    pub fn code(self) -> &'static str {
        match self {
            Self::Invalid => "photo_invalid",
            Self::Owner => "photo_owner_changed",
            Self::Revoked => "photo_session_revoked",
            Self::Confirmation => "photo_confirmation_required",
            Self::NotReady => "photo_not_ready",
            Self::Collision => "photo_conflict",
            Self::Storage => "photo_storage_error",
        }
    }
}
impl From<rusqlite::Error> for PhotoError {
    fn from(_: rusqlite::Error) -> Self {
        Self::Storage
    }
}
pub type Result<T> = std::result::Result<T, PhotoError>;
#[derive(Clone, Debug)]
pub struct Actor {
    pub owner: String,
    pub generation: String,
    pub database: String,
    pub reason: String,
}
impl Actor {
    fn check(&self) -> Result<()> {
        if self.reason == "session_revoked" {
            return Err(PhotoError::Revoked);
        }
        if self.owner.len() != 15
            || !self
                .owner
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
            || self.generation.is_empty()
            || !(self.database == format!("healthmate_{}", self.owner)
                || self.database == format!("healthmate_dev_{}", self.owner))
        {
            return Err(PhotoError::Owner);
        }
        Ok(())
    }
}
fn valid_meal(meal: &str) -> bool {
    matches!(meal, "breakfast" | "lunch" | "dinner" | "snack")
}
fn valid_id(id: &str) -> bool {
    let b = id.as_bytes();
    b.len() == 36
        && b[14] == b'4'
        && matches!(b[19], b'8' | b'9' | b'a' | b'b')
        && b.iter().enumerate().all(|(i, v)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                *v == b'-'
            } else {
                v.is_ascii_digit() || (b'a'..=b'f').contains(v)
            }
        })
}
fn mime(bytes: &[u8]) -> Result<&'static str> {
    if bytes.is_empty() || bytes.len() > MAX_IMAGE {
        return Err(PhotoError::Invalid);
    }
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Ok("image/png");
    }
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        return Ok("image/jpeg");
    }
    if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        return Ok("image/webp");
    }
    Err(PhotoError::Invalid)
}
struct Capture {
    id: String,
    owner: String,
    db: String,
    generation: String,
    approved: Option<String>,
    date: String,
    meal: String,
    state: String,
    mime: Option<String>,
}
impl Capture {
    fn load(db: &Connection, id: &str) -> Result<Self> {
        if !valid_id(id) {
            return Err(PhotoError::Invalid);
        }
        db.query_row("SELECT id,owner,account_db,generation,approved_generation,date,meal,state,mime FROM capture WHERE id=?1",[id],|r|Ok(Self{id:r.get(0)?,owner:r.get(1)?,db:r.get(2)?,generation:r.get(3)?,approved:r.get(4)?,date:r.get(5)?,meal:r.get(6)?,state:r.get(7)?,mime:r.get(8)?})).optional()?.ok_or(PhotoError::NotReady)
    }
    fn authorize(&self, actor: &Actor) -> Result<()> {
        actor.check()?;
        if self.owner != actor.owner || self.db != actor.database {
            return Err(PhotoError::Owner);
        }
        Ok(())
    }
    fn confirmed(&self, actor: &Actor) -> bool {
        self.generation == actor.generation || self.approved.as_deref() == Some(&actor.generation)
    }
    fn meta(&self, actor: &Actor) -> Value {
        json!({"captureId":self.id,"ownerId":self.owner,"date":self.date,"mealType":self.meal,"state":self.state,"requiresConfirmation":!self.confirmed(actor),"mimeType":self.mime})
    }
}
pub struct Ledger {
    db: Connection,
}
impl Ledger {
    pub fn open(root: &Path) -> Result<Self> {
        let mut db = Connection::open(root.join(LEDGER_FILE))?;
        db.set_transaction_behavior(TransactionBehavior::Immediate);
        db.busy_timeout(Duration::from_secs(5))?;
        db.execute_batch("PRAGMA secure_delete=ON;
    CREATE TABLE IF NOT EXISTS capture(id TEXT PRIMARY KEY NOT NULL, owner TEXT NOT NULL, account_db TEXT NOT NULL,
    generation TEXT NOT NULL, approved_generation TEXT, date TEXT NOT NULL, meal TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('waiting','ready','saved','discarded','cancelled')), mime TEXT,image BLOB);
    CREATE INDEX IF NOT EXISTS capture_owner ON capture(owner,account_db,state);")?;
        Ok(Self { db })
    }
    pub fn begin(&self, actor: &Actor, id: &str, date: &str, meal: &str) -> Result<()> {
        actor.check()?;
        if !valid_id(id) || parse_local_date(date).is_none() || !valid_meal(meal) {
            return Err(PhotoError::Invalid);
        }
        let changed=self.db.execute("INSERT INTO capture(id,owner,account_db,generation,date,meal,state) VALUES(?1,?2,?3,?4,?5,?6,'waiting') ON CONFLICT(id) DO NOTHING",
    params![id,actor.owner,actor.database,actor.generation,date,meal])?;
        if changed != 1 {
            return Err(PhotoError::Collision);
        }
        Ok(())
    }
    pub fn can_launch(&self, actor: &Actor, id: &str) -> Result<()> {
        let row = Capture::load(&self.db, id)?;
        row.authorize(actor)?;
        if row.generation != actor.generation {
            return Err(PhotoError::Owner);
        }
        if row.state != "waiting" {
            return Err(PhotoError::NotReady);
        }
        Ok(())
    }
    pub fn stage(&self, id: &str, bytes: &[u8]) -> Result<()> {
        let kind = mime(bytes)?;
        if !valid_id(id) {
            return Err(PhotoError::Invalid);
        }
        let changed = self.db.execute(
            "UPDATE capture SET image=?2,mime=?3,state='ready' WHERE id=?1 AND state='waiting'",
            params![id, bytes, kind],
        )?;
        if changed == 0 {
            let _ = Capture::load(&self.db, id)?;
        }
        Ok(())
    }
    pub fn cancel(&self, id: &str) -> Result<()> {
        if !valid_id(id) {
            return Err(PhotoError::Invalid);
        }
        self.db.execute(
            "UPDATE capture SET state='cancelled',image=NULL WHERE id=?1 AND state='waiting'",
            [id],
        )?;
        Ok(())
    }
    pub fn list(&self, actor: &Actor) -> Result<Vec<Value>> {
        actor.check()?;
        let mut q=self.db.prepare("SELECT id FROM capture WHERE owner=?1 AND account_db=?2 AND state IN ('waiting','ready') ORDER BY rowid")?;
        let ids = q.query_map(params![actor.owner, actor.database], |r| {
            r.get::<_, String>(0)
        })?;
        ids.map(|id| Ok(Capture::load(&self.db, &id?)?.meta(actor)))
            .collect()
    }
    pub fn metadata(&self, actor: &Actor, id: &str) -> Result<Value> {
        let record = Capture::load(&self.db, id)?;
        record.authorize(actor)?;
        Ok(record.meta(actor))
    }
    pub fn image(&self, actor: &Actor, id: &str, explicit: bool) -> Result<Vec<u8>> {
        let tx = self.db.unchecked_transaction()?;
        let record = Capture::load(&tx, id)?;
        record.authorize(actor)?;
        if record.state != "ready" {
            return Err(PhotoError::NotReady);
        }
        if !record.confirmed(actor) {
            if !explicit {
                return Err(PhotoError::Confirmation);
            }
            tx.execute(
                "UPDATE capture SET approved_generation=?2 WHERE id=?1",
                params![id, actor.generation],
            )?;
        }
        let bytes = tx.query_row("SELECT image FROM capture WHERE id=?1", [id], |r| {
            r.get::<_, Vec<u8>>(0)
        })?;
        tx.commit()?;
        Ok(bytes)
    }
    pub fn discard(&self, actor: &Actor, id: &str) -> Result<()> {
        let tx = self.db.unchecked_transaction()?;
        Capture::load(&tx, id)?.authorize(actor)?;
        tx.execute("UPDATE capture SET state='discarded', image=NULL WHERE id=?1 AND state IN ('waiting','ready')",[id])?;
        tx.commit()?;
        Ok(())
    }
    pub fn install_receipts(&self, db: &Connection) -> Result<()> {
        db.execute_batch("CREATE TABLE IF NOT EXISTS meal_photo_receipt(capture_id TEXT PRIMARY KEY NOT NULL, review_hash TEXT NOT NULL) WITHOUT ROWID")?;
        Ok(())
    }
    fn account(dir: &Path, actor: &Actor, writable: bool) -> Result<Connection> {
        actor.check()?;
        let path = crate::account_database_path(dir, &actor.owner, &actor.database)
            .map_err(|_| PhotoError::NotReady)?;
        let flags = if writable {
            OpenFlags::SQLITE_OPEN_READ_WRITE
        } else {
            OpenFlags::SQLITE_OPEN_READ_ONLY
        };
        let db = Connection::open_with_flags(path, flags)?;
        db.busy_timeout(Duration::from_secs(5))?;
        db.pragma_update(None, "foreign_keys", true)?;
        if db.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))? != SCHEMA_VERSION {
            return Err(PhotoError::NotReady);
        }
        Ok(db)
    }
    pub fn reconcile(&self, dir: &Path, actor: &Actor) -> Result<()> {
        actor.check()?;
        let tx = self.db.unchecked_transaction()?;
        let ids = {
            let mut q = tx.prepare(
                "SELECT id FROM capture WHERE owner=?1 AND account_db=?2 AND state='ready'",
            )?;
            q.query_map(params![actor.owner, actor.database], |r| {
                r.get::<_, String>(0)
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?
        };
        if !ids.is_empty() {
            let db = Self::account(dir, actor, false)?;
            let table:bool=db.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='meal_photo_receipt')",[],|r|r.get(0))?;
            if table {
                for id in ids {
                    if has_receipt(&db, &id)? {
                        mark_saved(&tx, &id)?;
                    }
                }
            }
        }
        tx.commit()?;
        Ok(())
    }
    pub fn save(
        &self,
        dir: &Path,
        actor: &Actor,
        id: &str,
        meal: &str,
        portions: &[PhotoPortion],
        explicit: bool,
    ) -> Result<()> {
        if !valid_meal(meal) {
            return Err(PhotoError::Invalid);
        }
        let ledger_tx = self.db.unchecked_transaction()?;
        let record = Capture::load(&ledger_tx, id)?;
        record.authorize(actor)?;
        if !matches!(record.state.as_str(), "ready" | "saved") {
            return Err(PhotoError::NotReady);
        }
        if !record.confirmed(actor) && !explicit {
            return Err(PhotoError::Confirmation);
        }
        let mut db = Self::account(dir, actor, true)?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        self.install_receipts(&tx)?;
        let fingerprint = photo::review_fingerprint(&record.date, meal, portions)
            .map_err(|_| PhotoError::Invalid)?;
        let receipt: Option<String> = tx
            .query_row(
                "SELECT review_hash FROM meal_photo_receipt WHERE capture_id=?1",
                [id],
                |r| r.get(0),
            )
            .optional()?;
        if let Some(stored) = receipt {
            if stored != fingerprint {
                return Err(PhotoError::Collision);
            }
        } else {
            if record.state == "saved" {
                return Err(PhotoError::Collision);
            }
            if tx.query_row("SELECT EXISTS(SELECT 1 FROM dish WHERE id=?1)", [id], |r| {
                r.get::<_, bool>(0)
            })? {
                return Err(PhotoError::Collision);
            }
            photo::log_in_transaction(&tx, id, &record.date, meal, portions).map_err(
                |e| match e {
                    healthmate_store::Error::InvalidInput(_) => PhotoError::Invalid,
                    _ => PhotoError::Storage,
                },
            )?;
            tx.execute(
                "INSERT INTO meal_photo_receipt(capture_id,review_hash) VALUES(?1,?2)",
                params![id, fingerprint],
            )?;
        }
        tx.commit()?;
        // The account receipt is authoritative even if erasing the private preview must wait for recovery.
        if mark_saved(&ledger_tx, id).is_ok() {
            let _ = ledger_tx.commit();
        }
        Ok(())
    }
}
fn has_receipt(db: &Connection, id: &str) -> Result<bool> {
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM meal_photo_receipt WHERE capture_id=?1)",
        [id],
        |r| r.get(0),
    )?)
}
fn mark_saved(db: &Connection, id: &str) -> Result<()> {
    db.execute(
        "UPDATE capture SET state='saved',image=NULL WHERE id=?1",
        [id],
    )?;
    Ok(())
}
