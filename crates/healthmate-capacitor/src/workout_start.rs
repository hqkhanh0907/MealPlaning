use healthmate_store::{Error, Result, fitness};
use serde_json::{Value, json};
use std::path::Path;

pub fn handles(op: &str) -> bool {
    matches!(
        op,
        "previewMovements"
            | "startFreeSession"
            | "startGuidedSession"
            | "startComposedSession"
            | "replaySession"
    )
}

pub fn execute(
    directory: &Path,
    owner: &str,
    database: &str,
    command: &Value,
    before_write: impl FnOnce() -> Result<()>,
) -> Result<Value> {
    let op = command["op"].as_str().unwrap_or("");
    let access = |e: crate::ReadError| Error::InvalidInput(e.to_string());
    if !handles(op) {
        return Err(Error::InvalidInput("Unknown workout start".into()));
    }
    if op == "previewMovements" {
        let sources = command["sources"]
            .as_array()
            .ok_or_else(|| Error::InvalidInput("Expected movement sources".into()))?;
        let preview = crate::read_account(directory, owner, database, |db| {
            Ok(fitness::repository_preview_movements(
                db,
                sources,
                command["placeId"].as_str(),
                healthmate_protocol::js_stringify,
            ))
        })
        .map_err(access)??;
        let mut value = serde_json::to_value(preview)?;
        if value["prescriptionSnapshot"].is_null()
            && let Some(object) = value.as_object_mut()
        {
            object.remove("prescriptionSnapshot");
        }
        return Ok(json!({"value":value,"changed":false}));
    }
    let require_new = fitness::start::require_new(command)?;
    let active = crate::read_account(directory, owner, database, |db| {
        Ok(fitness::start::reusable(db, require_new))
    })
    .map_err(access)??;
    if let Some(id) = active {
        return Ok(json!({"value":id,"changed":false}));
    }
    crate::write_account(directory, owner, database, |tx| {
        let (value, changed) = fitness::start::repository_start_in(
            tx,
            command,
            healthmate_protocol::js_stringify,
            before_write,
        )?;
        Ok(json!({"value":value,"changed":changed}))
    })
}
