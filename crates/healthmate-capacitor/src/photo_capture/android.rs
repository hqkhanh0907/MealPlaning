use super::{Actor, Ledger, PhotoError};
use jni::{
    JNIEnv,
    objects::{JByteArray, JClass, JString},
    sys::jbyteArray,
};
use serde_json::{Value, json};
use std::{
    panic::{AssertUnwindSafe, catch_unwind},
    path::Path,
    ptr,
};

fn field<'a>(req: &'a Value, key: &str) -> super::Result<&'a str> {
    req[key].as_str().ok_or(PhotoError::Invalid)
}
fn dispatch(
    root: &Path,
    db_dir: &Path,
    identity: &Value,
    req: &Value,
    bytes: &[u8],
) -> super::Result<Vec<u8>> {
    let op = field(req, "op")?;
    let ledger = Ledger::open(root)?;
    if op == "cleanable" {
        let id = field(req, "captureId")?;
        let state = super::Capture::load(&ledger.db, id)?.state;
        return Ok(if state == "waiting" {
            b"false".to_vec()
        } else {
            b"true".to_vec()
        });
    }
    if matches!(op, "stage" | "cancel" | "fail") {
        let id = field(req, "captureId")?;
        if op == "stage" {
            ledger.stage(id, bytes)?;
        } else {
            ledger.cancel(id)?;
        }
        return Ok(Vec::new());
    }
    let actor = Actor {
        owner: field(identity, "owner")?.into(),
        generation: field(identity, "generation")?.into(),
        database: field(identity, "db")?.into(),
        reason: field(identity, "reason")?.into(),
    };
    actor.check()?;
    let confirm = req["confirmSameOwner"].as_bool().unwrap_or(false);
    let value = match op {
        "launch" => {
            ledger.can_launch(&actor, field(req, "captureId")?)?;
            Value::Null
        }
        "begin" => {
            ledger.begin(
                &actor,
                field(req, "captureId")?,
                field(req, "date")?,
                field(req, "mealType")?,
            )?;
            Value::Null
        }
        "list" => {
            ledger.reconcile(db_dir, &actor)?;
            json!({"ownerId":actor.owner,"items":ledger.list(&actor)?})
        }
        "image" => {
            ledger.reconcile(db_dir, &actor)?;
            return ledger.image(&actor, field(req, "captureId")?, confirm);
        }
        "metadata" => ledger.metadata(&actor, field(req, "captureId")?)?,
        "discard" => {
            ledger.discard(&actor, field(req, "captureId")?)?;
            Value::Null
        }
        "save" => {
            let portions: Vec<healthmate_store::photo::PhotoPortion> =
                serde_json::from_value(req["portions"].clone()).map_err(|_| PhotoError::Invalid)?;
            ledger.save(
                db_dir,
                &actor,
                field(req, "captureId")?,
                field(req, "mealType")?,
                &portions,
                confirm,
            )?;
            Value::Null
        }
        _ => return Err(PhotoError::Invalid),
    };
    serde_json::to_vec(&value).map_err(|_| PhotoError::Storage)
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_healthmate_ai_sync_MealPlanPhotoPlugin_photoNative(
    mut env: JNIEnv<'_>,
    _: JClass<'_>,
    root: JString<'_>,
    database_directory: JString<'_>,
    identity: JString<'_>,
    request: JString<'_>,
    bytes: JByteArray<'_>,
) -> jbyteArray {
    let result = catch_unwind(AssertUnwindSafe(|| {
        let mut string = |v: &JString| {
            env.get_string(v)
                .map(String::from)
                .map_err(|_| PhotoError::Invalid)
        };
        let root = string(&root)?;
        let db_dir = string(&database_directory)?;
        let who = string(&identity)?;
        let req = string(&request)?;
        let who = serde_json::from_str(&who).map_err(|_| PhotoError::Invalid)?;
        let req = serde_json::from_str(&req).map_err(|_| PhotoError::Invalid)?;
        let data = if bytes.is_null() {
            Vec::new()
        } else {
            if env
                .get_array_length(&bytes)
                .map_err(|_| PhotoError::Invalid)? as usize
                > super::MAX_IMAGE
            {
                return Err(PhotoError::Invalid);
            }
            env.convert_byte_array(bytes)
                .map_err(|_| PhotoError::Invalid)?
        };
        let reply = dispatch(Path::new(&root), Path::new(&db_dir), &who, &req, &data)?;
        env.byte_array_from_slice(&reply)
            .map(|v| v.into_raw())
            .map_err(|_| PhotoError::Storage)
    }));
    match result.unwrap_or(Err(PhotoError::Storage)) {
        Ok(v) => v,
        Err(error) => {
            if !env.exception_check().unwrap_or(true) {
                let _ = env.throw_new("java/io/IOException", error.code());
            }
            ptr::null_mut()
        }
    }
}
