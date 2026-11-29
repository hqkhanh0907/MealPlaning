use crate::{Error, Result};
use rusqlite::{Connection, OptionalExtension, Transaction, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use uuid::Uuid;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Receipt {
    plan_id: String,
    kind: String,
    digest: String,
}

fn existing(db: &Connection, key: &str) -> Result<Option<Receipt>> {
    let raw: Option<String> = db
        .query_row("SELECT value FROM app_config WHERE key=?1", [key], |row| {
            row.get(0)
        })
        .optional()?;
    Ok(raw.map(|v| serde_json::from_str(&v)).transpose()?)
}

pub fn plan_receipt(db: &Connection, request: Uuid) -> Result<Option<Value>> {
    let key = format!("fitness_plan_receipt:{request}");
    Ok(existing(db, &key)?.map(|r| json!({"planId":r.plan_id,"kind":r.kind})))
}

fn canonical(value: &Value) -> Value {
    match value {
        Value::Array(items) => Value::Array(items.iter().map(canonical).collect()),
        Value::Object(map) => {
            let mut keys = map.keys().collect::<Vec<_>>();
            keys.sort_unstable();
            Value::Object(
                keys.into_iter()
                    .map(|k| (k.clone(), canonical(&map[k])))
                    .collect(),
            )
        }
        other => other.clone(),
    }
}

pub fn apply_plan_request(
    tx: &Transaction<'_>,
    request: Option<Uuid>,
    command: &Value,
    apply: impl FnOnce() -> Result<String>,
) -> Result<(String, bool)> {
    let Some(ticket) = request else {
        return Ok((apply()?, true));
    };
    let key = format!("fitness_plan_receipt:{ticket}");
    let kind = command["op"]
        .as_str()
        .ok_or_else(|| Error::InvalidInput("Invalid training plan operation".into()))?;
    let digest = format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(&canonical(command))?)
    );
    if let Some(receipt) = existing(tx, &key)? {
        if receipt.digest != digest || receipt.kind != kind {
            return Err(Error::InvalidInput(
                "Mã yêu cầu đã dùng cho thay đổi giáo án khác.".into(),
            ));
        }
        return Ok((receipt.plan_id, false));
    }
    let id = apply()?;
    let receipt = Receipt {
        plan_id: id.clone(),
        kind: kind.to_owned(),
        digest,
    };
    tx.execute(
        "INSERT INTO app_config(key,value,updated_at) VALUES(?1,?2,datetime('now'))",
        params![key, serde_json::to_string(&receipt)?],
    )?;
    Ok((id, true))
}
