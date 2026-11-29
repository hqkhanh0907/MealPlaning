use super::{Preparation, PrepareError, adopt, keep_local, prepare};
use healthmate_store::workspace_outbox::{
    Adoption, AdoptionSnapshot, OutboxError, SqlValue, Table,
};
use jni::{
    JNIEnv,
    objects::{JClass, JObject, JString, JValue},
    sys::{JNI_TRUE, jboolean, jlong, jobject},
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
        let directory = string(&mut env, &directory)?;
        let owner = string(&mut env, &owner)?;
        let database = string(&mut env, &database)?;
        let id;
        let selection;
        let action = if expected.is_null() && choices.is_null() {
            Preparation::Upload
        } else if !expected.is_null() && !choices.is_null() {
            id = string(&mut env, &expected)?;
            selection = serde_json::from_str(&string(&mut env, &choices)?)
                .map_err(|_| PrepareError::Data)?;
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
            throw_workspace_error(&mut env, reason);
            ptr::null_mut()
        }
    }
}

fn throw_workspace_error(env: &mut JNIEnv<'_>, reason: PrepareError) {
    let (class, msg) = match reason {
        PrepareError::Owner => (
            "java/lang/SecurityException",
            "Invalid account database binding",
        ),
        PrepareError::NotReady => (
            "java/io/FileNotFoundException",
            "Workspace database not ready",
        ),
        PrepareError::Changed => (
            "java/util/ConcurrentModificationException",
            "Workspace changed",
        ),
        PrepareError::Busy => (
            "java/util/ConcurrentModificationException",
            "Workspace database busy",
        ),
        PrepareError::Incompatible => (
            "com/healthmate/ai/sync/WorkspaceStore$Incompatible",
            "Incompatible workspace snapshot",
        ),
        PrepareError::Data => (
            "java/lang/IllegalStateException",
            "Could not prepare workspace request",
        ),
    };
    if !env.exception_check().unwrap_or(true) {
        let _ = env.throw_new(class, msg);
    }
}

fn string(env: &mut JNIEnv<'_>, value: &JString<'_>) -> Result<String, PrepareError> {
    env.get_string(value)
        .map(String::from)
        .map_err(|_| PrepareError::Data)
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_healthmate_ai_sync_WorkspaceStore_keepLocalNative(
    mut env: JNIEnv<'_>,
    _: JClass<'_>,
    directory: JString<'_>,
    owner: JString<'_>,
    database: JString<'_>,
    revision: jlong,
    expected_revision: jlong,
    expected_change: jlong,
) {
    let result = catch_unwind(AssertUnwindSafe(|| {
        let directory = string(&mut env, &directory)?;
        let owner = string(&mut env, &owner)?;
        let database = string(&mut env, &database)?;
        keep_local(
            Path::new(&directory),
            &owner,
            &database,
            revision,
            expected_revision,
            expected_change,
            |raw| {
                json_object(&mut env, raw)
                    .map(|_| ())
                    .map_err(|_| OutboxError::InvalidData)
            },
        )
    }));
    if let Err(error) = result.unwrap_or(Err(PrepareError::Data)) {
        throw_workspace_error(&mut env, error);
    }
}

struct AndroidSnapshot<'env, 'local> {
    env: &'env mut JNIEnv<'local>,
    snapshot: JObject<'local>,
}

impl<'local> AdoptionSnapshot for AndroidSnapshot<'_, 'local> {
    type Tables = JObject<'local>;

    fn validate_pending(&mut self, raw: &str) -> Result<(), OutboxError> {
        json_object(self.env, raw)
            .map(|_| ())
            .map_err(|_| OutboxError::InvalidData)
    }

    fn read_tables(&mut self, schema_version: i64) -> Result<Self::Tables, OutboxError> {
        let version = self
            .env
            .new_string("schemaVersion")
            .and_then(|key| {
                self.env.call_method(
                    &self.snapshot,
                    "getInt",
                    "(Ljava/lang/String;)I",
                    &[JValue::Object(&key)],
                )
            })
            .and_then(|v| v.i())
            .map_err(|_| OutboxError::InvalidData)?;
        if i64::from(version) != schema_version {
            return Err(OutboxError::Incompatible);
        }
        json_field(
            self.env,
            &self.snapshot,
            "getJSONObject",
            "(Ljava/lang/String;)Lorg/json/JSONObject;",
            "tables",
        )
        .map_err(|_| OutboxError::InvalidData)
    }

    fn for_each_row(
        &mut self,
        tables: &Self::Tables,
        table: &Table,
        mut insert: impl FnMut(Vec<SqlValue>) -> Result<(), OutboxError>,
    ) -> Result<(), OutboxError> {
        let env = &mut *self.env;
        let rows = json_field(
            env,
            tables,
            "getJSONArray",
            "(Ljava/lang/String;)Lorg/json/JSONArray;",
            &table.name,
        )
        .map_err(|_| OutboxError::InvalidData)?;
        let count = env
            .call_method(&rows, "length", "()I", &[])
            .and_then(|v| v.i())
            .map_err(|_| OutboxError::InvalidData)?;
        let null = env
            .get_static_field("org/json/JSONObject", "NULL", "Ljava/lang/Object;")
            .and_then(|v| v.l())
            .map_err(|_| OutboxError::InvalidData)?;
        for index in 0..count {
            let values = env
                .with_local_frame(64, |env| {
                    let row = env
                        .call_method(
                            &rows,
                            "getJSONObject",
                            "(I)Lorg/json/JSONObject;",
                            &[JValue::Int(index)],
                        )?
                        .l()?;
                    table
                        .cols
                        .iter()
                        .map(|column| {
                            let field = json_field(
                                env,
                                &row,
                                "get",
                                "(Ljava/lang/String;)Ljava/lang/Object;",
                                column,
                            )?;
                            sql_value(env, &field, &null)
                        })
                        .collect::<jni::errors::Result<Vec<_>>>()
                })
                .map_err(|_| OutboxError::InvalidData)?;
            insert(values)?;
        }
        Ok(())
    }
}

fn json_field<'local>(
    env: &mut JNIEnv<'local>,
    object: &JObject<'_>,
    method: &str,
    signature: &str,
    field: &str,
) -> jni::errors::Result<JObject<'local>> {
    let key = env.new_string(field)?;
    env.call_method(object, method, signature, &[JValue::Object(&key)])?
        .l()
}

fn sql_value(
    env: &mut JNIEnv<'_>,
    field: &JObject<'_>,
    null: &JObject<'_>,
) -> jni::errors::Result<SqlValue> {
    if env.is_same_object(field, null)? {
        return Ok(SqlValue::Null);
    }
    if env.is_instance_of(field, "java/lang/Boolean")? {
        let flag = env.call_method(field, "booleanValue", "()Z", &[])?.z()?;
        return Ok(SqlValue::Integer(i64::from(flag)));
    }
    if env.is_instance_of(field, "java/lang/Double")?
        || env.is_instance_of(field, "java/lang/Float")?
    {
        let number = env.call_method(field, "doubleValue", "()D", &[])?.d()?;
        return Ok(SqlValue::Real(number));
    }
    for kind in [
        "java/lang/Integer",
        "java/lang/Long",
        "java/lang/Short",
        "java/lang/Byte",
    ] {
        if env.is_instance_of(field, kind)? {
            let number = env.call_method(field, "longValue", "()J", &[])?.j()?;
            return Ok(SqlValue::Integer(number));
        }
    }
    let text = env
        .call_method(field, "toString", "()Ljava/lang/String;", &[])?
        .l()?;
    let text = JString::from(text);
    Ok(SqlValue::Text(env.get_string(&text)?.into()))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_healthmate_ai_sync_WorkspaceStore_adoptNative<'local>(
    mut env: JNIEnv<'local>,
    _: JClass<'local>,
    directory: JString<'local>,
    owner: JString<'local>,
    database: JString<'local>,
    snapshot: JObject<'local>,
    revision: jlong,
    expected_revision: jlong,
    expected_change: jlong,
    overwrite: jboolean,
) {
    let result = catch_unwind(AssertUnwindSafe(|| {
        let directory = string(&mut env, &directory)?;
        let owner = string(&mut env, &owner)?;
        let database = string(&mut env, &database)?;
        adopt(
            Path::new(&directory),
            &owner,
            &database,
            Adoption {
                revision,
                expected_revision,
                expected_change,
                overwrite: overwrite == JNI_TRUE,
            },
            AndroidSnapshot {
                env: &mut env,
                snapshot,
            },
        )
    }));
    if let Err(error) = result.unwrap_or(Err(PrepareError::Data)) {
        throw_workspace_error(&mut env, error);
    }
}
