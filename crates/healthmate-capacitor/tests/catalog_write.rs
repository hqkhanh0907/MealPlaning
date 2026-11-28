use healthmate_capacitor::catalog_write::execute;
use healthmate_store::{DatabaseFlavor, Error, account_path, open_account};
use rusqlite::{Connection, OptionalExtension};
use serde_json::{Value, json};
use std::{cell::Cell, path::Path, process::Command};

const A: &str = "aaaaaaaaaaaaaaa";
const DB: &str = "healthmate_aaaaaaaaaaaaaaa";

fn canonical(value: &mut Value) {
    match value {
        Value::Object(map) => {
            for (k, v) in map.iter_mut() {
                if matches!(k.as_str(), "created_at" | "updated_at")
                    && v.is_string()
                    && v != "2001-02-03 04:05:06"
                {
                    *v = json!("sqlite-utc");
                } else {
                    canonical(v);
                }
            }
        }
        Value::Array(rows) => {
            for row in rows {
                canonical(row);
            }
        }
        Value::Number(number) => {
            if let Some(n) = number.as_f64()
                && n.fract() == 0.0
                && n.abs() < 9_007_199_254_740_992.0
            {
                *value = json!(n as i64);
            }
        }
        _ => {}
    }
}
fn read(db: &Connection, id: &str) -> Value {
    db.query_row("SELECT * FROM ingredient WHERE id=?1", [id], |row| {
        let mut fields = serde_json::Map::new();
        for (i, k) in row.as_ref().column_names().enumerate() {
            use rusqlite::types::ValueRef::*;
            let v = match row.get_ref(i)? {
                Null => Value::Null,
                Integer(x) => json!(x),
                Real(x) => json!(x),
                Text(x) => json!(std::str::from_utf8(x).unwrap()),
                Blob(_) => panic!("unexpected blob"),
            };
            fields.insert(k.into(), v);
        }
        Ok(Value::Object(fields))
    })
    .optional()
    .unwrap()
    .unwrap_or(Value::Null)
}
fn change(db: &Connection) -> i64 {
    db.query_row(
        "SELECT change_version FROM sync_workspace WHERE id=1",
        [],
        |r| r.get(0),
    )
    .unwrap()
}
fn clock(db: &Connection) -> String {
    db.query_row("SELECT datetime('now')", [], |r| r.get(0))
        .unwrap()
}

#[test]
fn original_repository_results_rows_timestamps_and_sync_scheduling_match() {
    let tmp = tempfile::tempdir().unwrap();
    let cfg = account_path(tmp.path(), A, DatabaseFlavor::Production).unwrap();
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let node = Command::new("node")
        .arg(root.join("src/app/core/account/catalog-write.oracle.cjs"))
        .arg(tmp.path().join("typescript.sqlite"))
        .arg(&cfg)
        .output()
        .unwrap();
    assert!(
        node.status.success(),
        "{}",
        String::from_utf8_lossy(&node.stderr)
    );
    let inputs: Vec<Value> = serde_json::from_slice(&node.stdout).unwrap();
    assert_eq!(inputs.len(), 19);
    let db = Connection::open(&cfg).unwrap();
    for c in inputs {
        let command = &c["command"];
        let id = command["id"].as_str().unwrap();
        let attempted = Cell::new(0);
        let low = clock(&db);
        let was = change(&db);
        let raw = execute(tmp.path(), A, DB, command, || {
            attempted.set(attempted.get() + 1);
            Ok(())
        });
        let mut result = match raw {
            Ok(reply) => {
                assert_eq!(reply["changed"], true);
                json!({"value":reply["value"]})
            }
            Err(e) => json!({"error":e.to_string()}),
        };
        let mut row = read(&db, id);
        let high = clock(&db);
        if c["result"].get("error").is_none() && command["op"] == "insertIngredient" {
            let utc = row["created_at"].as_str().unwrap();
            assert!(low.as_str() <= utc && utc <= high.as_str());
            assert!(row["updated_at"].is_null());
        }
        if c["result"].get("error").is_none() && command["op"] == "updateIngredient" {
            let utc = row["updated_at"].as_str().unwrap();
            assert!(low.as_str() <= utc && utc <= high.as_str());
        }
        canonical(&mut result);
        canonical(&mut row);
        assert_eq!(result, c["result"], "{}", c["label"]);
        assert_eq!(row, c["row"], "{}", c["label"]);
        assert_eq!(
            change(&db) - was,
            c["delta"].as_i64().unwrap(),
            "{}",
            c["label"]
        );
        assert_eq!(
            attempted.get(),
            c["attempted"].as_i64().unwrap(),
            "{}",
            c["label"]
        );
    }
}

#[test]
fn guards_the_first_statement_and_never_creates_or_crosses_an_account_database() {
    let dir = tempfile::tempdir().unwrap();
    let cmd = json!({"op":"insertIngredient","id":"4082dbc1-d225-4a2c-aa15-fb25906f4d98","data":{
        "name":"An","category":"Khác","calories":1,"protein":0,"carbs":0,"fat":0,"fiber":0,"source":"manual"
    }});
    assert!(execute(dir.path(), A, DB, &cmd, || panic!("missing database")).is_err());
    assert!(
        !account_path(dir.path(), A, DatabaseFlavor::Production)
            .unwrap()
            .exists()
    );
    let db = open_account(dir.path(), A, DatabaseFlavor::Production).unwrap();
    assert!(
        execute(dir.path(), "bbbbbbbbbbbbbbb", DB, &cmd, || panic!(
            "wrong owner"
        ))
        .is_err()
    );
    assert!(
        execute(dir.path(), A, DB, &cmd, || Err(Error::InvalidInput(
            "owner switched".into()
        )))
        .is_err()
    );
    assert_eq!(read(&db, cmd["id"].as_str().unwrap()), Value::Null);
    execute(dir.path(), A, DB, &cmd, || Ok(())).unwrap();
    assert!(execute(dir.path(), A, DB, &cmd, || Ok(())).is_err());
    db.pragma_update(None, "user_version", 12).unwrap();
    assert!(execute(dir.path(), A, DB, &cmd, || panic!("wrong schema")).is_err());
}

#[test]
fn aborted_update_restores_the_seed_row_and_concurrent_patches_do_not_overwrite_each_other() {
    use std::sync::Barrier;
    let dir = tempfile::tempdir().unwrap();
    let db = open_account(dir.path(), A, DatabaseFlavor::Production).unwrap();
    let id = "3e64512d-80a8-4fe2-a05b-3816e6547026";
    execute(
        dir.path(),
        A,
        DB,
        &json!({"op":"insertIngredient","id":id,"data":{
        "name":"Cá thử","category":"Cá & Hải sản","calories":100,"protein":10,"carbs":0,
        "fat":1,"fiber":0,"source":"db"}}),
        || Ok(()),
    )
    .unwrap();
    let before = read(&db, id);
    let version = change(&db);
    db.execute_batch("CREATE TRIGGER fail_catalog_update AFTER UPDATE ON ingredient BEGIN SELECT RAISE(ABORT,'fixture update failure'); END").unwrap();
    let called = Cell::new(false);
    let command = |data| json!({"op":"updateIngredient","id":id,"data":data});
    assert!(
        execute(dir.path(), A, DB, &command(json!({"calories":70})), || {
            called.set(true);
            Ok(())
        })
        .is_err()
    );
    assert!(called.get());
    assert_eq!(read(&db, id), before);
    assert_eq!(change(&db), version);
    db.execute_batch("DROP TRIGGER fail_catalog_update")
        .unwrap();
    let start = Barrier::new(2);
    std::thread::scope(|scope| {
        let handles: Vec<_> = [json!({"calories":70}), json!({"protein":12.5})]
            .into_iter()
            .map(|patch| {
                let cmd = command(patch);
                let gate = &start;
                let path = dir.path();
                scope.spawn(move || {
                    gate.wait();
                    execute(path, A, DB, &cmd, || Ok(())).unwrap()
                })
            })
            .collect();
        for handle in handles {
            assert_eq!(handle.join().unwrap()["changed"], true);
        }
    });
    let saved = read(&db, id);
    assert_eq!(saved["calories"], 70.);
    assert_eq!(saved["protein"], 12.5);
    assert_eq!(saved["source"], "manual");
    assert_eq!(change(&db), version + 2);
}
