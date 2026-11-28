use healthmate_capacitor::workout_data::execute;
use healthmate_store::{DatabaseFlavor, Error, open_account};
use serde_json::{Value, json};
use std::{
    cell::Cell,
    io::Write,
    path::Path,
    process::{Command, Stdio},
};
const OWNER: &str = "aaaaaaaaaaaaaaa";
const DB: &str = "healthmate_aaaaaaaaaaaaaaa";
fn oracle() -> Command {
    let mut c = Command::new("node");
    c.arg(
        Path::new(env!("CARGO_MANIFEST_DIR")).join(
            "../../src/app/features/fitness/leptos/standalone/fitness-session-edit.oracle.cjs",
        ),
    );
    c
}
fn fixture() -> Value {
    let r = oracle().arg("--cases").output().unwrap();
    assert!(r.status.success(), "{}", String::from_utf8_lossy(&r.stderr));
    serde_json::from_slice(&r.stdout).unwrap()
}
fn table(db: &rusqlite::Connection, name: &str) -> Value {
    let cols = db
        .prepare(&format!("SELECT * FROM {name}"))
        .unwrap()
        .column_names()
        .map(|k| format!("'{k}',{k}"))
        .collect::<Vec<_>>()
        .join(",");
    let sql = format!(
        "SELECT json_group_array(json_object({cols})) FROM (SELECT * FROM {name} ORDER BY rowid)"
    );
    serde_json::from_str(&db.query_row(&sql, [], |r| r.get::<_, String>(0)).unwrap()).unwrap()
}
#[test]
fn delete_remove_cancel_and_undo_have_the_original_sqlite_outcomes() {
    let reference = fixture();
    let mut results = vec![];
    for c in reference["cases"].as_array().unwrap() {
        let tmp = tempfile::tempdir().unwrap();
        let db = open_account(tmp.path(), OWNER, DatabaseFlavor::Production).unwrap();
        db.execute_batch(reference["base"].as_str().unwrap())
            .unwrap();
        db.execute_batch(c["setup"].as_str().unwrap()).unwrap();
        let version = || {
            db.query_row("SELECT change_version FROM sync_workspace", [], |r| {
                r.get::<_, i64>(0)
            })
            .unwrap()
        };
        let before = version();
        let guards = Cell::new(0);
        let r = execute(tmp.path(), OWNER, DB, &c["command"], || {
            guards.set(guards.get() + 1);
            Ok(())
        });
        let (value, pending, error) = match r {
            Ok(v) => (
                v["value"].clone(),
                i64::from(v["changed"] == true),
                Value::Null,
            ),
            Err(e) => (Value::Null, 0, json!(e.to_string())),
        };
        results.push(json!({"guards":guards.get(),"pending":pending,"delta":version()-before,"error":error,"value":value,"tables":{"workout_session":table(&db,"workout_session"),"workout_set":table(&db,"workout_set"),"workout_exercise":table(&db,"workout_exercise")}}));
    }
    let mut child = oracle()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(&serde_json::to_vec(&results).unwrap())
        .unwrap();
    let r = child.wait_with_output().unwrap();
    assert!(r.status.success(), "{}", String::from_utf8_lossy(&r.stderr));
    println!("{}", String::from_utf8_lossy(&r.stdout));
}
#[test]
fn replay_of_committed_edit_has_no_second_side_effect_and_never_uses_another_account() {
    let f = fixture();
    for label in ["middle set", "with sets", "cancel", "undo"] {
        let c = f["cases"]
            .as_array()
            .unwrap()
            .iter()
            .find(|v| v["label"] == label)
            .unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let db = open_account(tmp.path(), OWNER, DatabaseFlavor::Production).unwrap();
        db.execute_batch(f["base"].as_str().unwrap()).unwrap();
        db.execute_batch(c["setup"].as_str().unwrap()).unwrap();
        assert!(
            execute(tmp.path(), "bbbbbbbbbbbbbbb", DB, &c["command"], || panic!(
                "wrong owner"
            ))
            .is_err()
        );
        assert!(
            execute(tmp.path(), OWNER, DB, &c["command"], || Err(
                Error::InvalidInput("Session revoked".into())
            ))
            .is_err()
        );
        assert_eq!(
            execute(tmp.path(), OWNER, DB, &c["command"], || Ok(())).unwrap()["changed"],
            true
        );
        let before = table(&db, "sync_workspace");
        let status = execute(
            tmp.path(),
            OWNER,
            DB,
            &json!({"op":"workoutSessionStatus","id":"current"}),
            || panic!("status scheduled a write"),
        )
        .unwrap();
        assert_eq!(
            status["value"],
            if label == "cancel" || label == "undo" {
                "cancelled"
            } else {
                "active"
            }
        );
        assert_eq!(status["changed"], false);
        assert_eq!(
            execute(tmp.path(), OWNER, DB, &c["command"], || panic!(
                "repeat wrote"
            ))
            .unwrap(),
            json!({"value":null,"changed":false})
        );
        assert_eq!(table(&db, "sync_workspace"), before);
    }
}
