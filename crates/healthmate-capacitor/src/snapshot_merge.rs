use healthmate_protocol::acknowledge::{AckError, AckSchema};
use serde_json::Value;
use std::sync::{Arc, Mutex};

fn parsed(text: &str) -> Result<Value, AckError> {
    serde_json::from_str(text).map_err(|e| AckError::Invalid(e.to_string()))
}

fn schema(text: &str) -> Result<Arc<AckSchema>, AckError> {
    static LAST: Mutex<Option<(String, Arc<AckSchema>)>> = Mutex::new(None);
    let mut cache = LAST.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((key, schema)) = &*cache
        && key == text
    {
        return Ok(Arc::clone(schema));
    }
    let schema = Arc::new(AckSchema::from_descriptor(&parsed(text)?)?);
    *cache = Some((text.to_owned(), Arc::clone(&schema)));
    Ok(schema)
}

pub fn merge_wire(
    descriptor: &str,
    base: &str,
    local: &str,
    server: &str,
) -> Result<Value, AckError> {
    schema(descriptor)?.merge(&parsed(base)?, &parsed(local)?, &parsed(server)?)
}

#[cfg(target_os = "android")]
mod android {
    use super::*;
    use jni::{
        JNIEnv,
        objects::{JClass, JString},
        sys::jstring,
    };
    use std::{
        panic::{AssertUnwindSafe, catch_unwind},
        ptr,
    };

    #[unsafe(no_mangle)]
    pub extern "system" fn Java_com_healthmate_ai_sync_SnapshotMerge_mergeNative(
        mut env: JNIEnv<'_>,
        _: JClass<'_>,
        descriptor: JString<'_>,
        base: JString<'_>,
        local: JString<'_>,
        server: JString<'_>,
    ) -> jstring {
        let outcome = catch_unwind(AssertUnwindSafe(|| {
            let mut text = |s: &JString| {
                env.get_string(s)
                    .map(String::from)
                    .map_err(|_| AckError::Invalid("Invalid acknowledgement input".into()))
            };
            let value = merge_wire(
                &text(&descriptor)?,
                &text(&base)?,
                &text(&local)?,
                &text(&server)?,
            )?;
            env.new_string(value.to_string())
                .map(|s| s.into_raw())
                .map_err(|_| AckError::Invalid("Could not return acknowledgement".into()))
        }));
        match outcome
            .unwrap_or_else(|_| Err(AckError::Invalid("Could not merge acknowledgement".into())))
        {
            Ok(s) => s,
            Err(AckError::Conflict) => ptr::null_mut(),
            Err(AckError::Invalid(message)) => {
                if !env.exception_check().unwrap_or(true) {
                    let _ = env.throw_new("org/json/JSONException", message);
                }
                ptr::null_mut()
            }
        }
    }
}
