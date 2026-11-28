use super::{Preparation, PrepareError, prepare};
use healthmate_store::workspace_outbox::OutboxError;
use jni::{
    JNIEnv,
    objects::{JClass, JObject, JString, JValue},
    sys::{jlong, jobject},
};
use serde_json::Value;
use std::{
    panic::{AssertUnwindSafe, catch_unwind},
    path::Path,
    ptr,
};

fn json_object<'local>(
    env: &mut JNIEnv<'local>,
    text: &str,
) -> jni::errors::Result<JObject<'local>> {
    let input = env.new_string(text)?;
    env.new_object(
        "org/json/JSONObject",
        "(Ljava/lang/String;)V",
        &[JValue::Object(&input)],
    )
}

fn encode<'local>(
    env: &mut JNIEnv<'local>,
    value: &Value,
    parsed: &mut Option<JObject<'local>>,
) -> Result<String, OutboxError> {
    let input = serde_json::to_string(value)?;
    let object = json_object(env, &input).map_err(|_| OutboxError::InvalidData)?;
    let wire = env
        .call_method(&object, "toString", "()Ljava/lang/String;", &[])
        .and_then(|v| v.l())
        .map_err(|_| OutboxError::InvalidData)?;
    if wire.is_null() {
        return Err(OutboxError::InvalidData);
    }
    let wire = JString::from(wire);
    *parsed = Some(object);
    env.get_string(&wire)
        .map(String::from)
        .map_err(|_| OutboxError::InvalidData)
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_healthmate_ai_sync_WorkspaceStore_prepareOutboxNative(
    mut env: JNIEnv<'_>,
    _: JClass<'_>,
    directory: JString<'_>,
    owner: JString<'_>,
    database: JString<'_>,
    expected: JString<'_>,
    revision: jlong,
    choices: JString<'_>,
) -> jobject {
    let outcome = catch_unwind(AssertUnwindSafe(|| {
        let mut string = |v: &JString| {
            env.get_string(v)
                .map(String::from)
                .map_err(|_| PrepareError::Data)
        };
        let directory = string(&directory)?;
        let owner = string(&owner)?;
        let database = string(&database)?;
        let id;
        let selection;
        let action = if expected.is_null() && choices.is_null() {
            Preparation::Upload
        } else if !expected.is_null() && !choices.is_null() {
            id = string(&expected)?;
            selection = serde_json::from_str(&string(&choices)?).map_err(|_| PrepareError::Data)?;
            Preparation::Resolution {
                operation_id: &id,
                revision,
                choices: &selection,
            }
        } else {
            return Err(PrepareError::Data);
        };
        let mut parsed = None;
        let pending = prepare(Path::new(&directory), &owner, &database, action, |v| {
            encode(&mut env, v, &mut parsed)
        })?;
        let Some(pending) = pending else {
            return Ok(ptr::null_mut());
        };
        let request = match parsed {
            Some(created) => created,
            None => json_object(&mut env, &pending.raw).map_err(|_| PrepareError::Data)?,
        };
        env.new_object(
            "com/healthmate/ai/sync/WorkspaceStore$Pending",
            "(Lorg/json/JSONObject;J)V",
            &[JValue::Object(&request), JValue::Long(pending.version)],
        )
        .map(|v| v.into_raw())
        .map_err(|_| PrepareError::Data)
    }));
    match outcome.unwrap_or(Err(PrepareError::Data)) {
        Ok(value) => value,
        Err(reason) => {
            let (class, msg) = match reason {
                PrepareError::Owner => (
                    "java/lang/SecurityException",
                    "Invalid account database binding",
                ),
                PrepareError::NotReady => (
                    "java/io/FileNotFoundException",
                    "Workspace database not ready",
                ),
                PrepareError::Busy => (
                    "java/util/ConcurrentModificationException",
                    "Workspace database busy",
                ),
                PrepareError::Data => (
                    "java/lang/IllegalStateException",
                    "Could not prepare workspace request",
                ),
            };
            if !env.exception_check().unwrap_or(true) {
                let _ = env.throw_new(class, msg);
            }
            ptr::null_mut()
        }
    }
}
