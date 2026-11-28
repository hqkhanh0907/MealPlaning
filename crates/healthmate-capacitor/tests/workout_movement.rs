use healthmate_capacitor::workout_data::execute;
use healthmate_store::{DatabaseFlavor, Error, open_account};
use rusqlite::{Connection, types::ValueRef};
use serde_json::{Value, json};
use std::{
    cell::Cell,
    io::Write,
    path::Path,
    process::{Command, Stdio},
};
const OWNER: &str = "aaaaaaaaaaaaaaa";
const DATABASE: &str = "healthmate_aaaaaaaaaaaaaaa";

fn oracle() -> Command {
    oracle_for("workout-movement.oracle.cjs")
}
fn oracle_for(filename: &str) -> Command {
    let mut c = Command::new("node");
    c.arg(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../src/app/core/account")
            .join(filename),
    );
    c
}
fn sqlite_rows(db: &Connection, sql: &str) -> Vec<Value> {
    let mut s = db.prepare(sql).unwrap();
    let columns = s.column_names().map(str::to_owned).collect::<Vec<_>>();
    s.query_map([], |r| {
        let mut obj = serde_json::Map::new();
        for (i, k) in columns.iter().enumerate() {
            let v = match r.get_ref(i)? {
                ValueRef::Integer(n) => json!(n),
                ValueRef::Real(n) => json!(n),
                ValueRef::Text(t) => json!(std::str::from_utf8(t).unwrap()),
                ValueRef::Null => Value::Null,
                _ => panic!("Unexpected binary field"),
            };
            obj.insert(k.to_owned(), v);
        }
        Ok(Value::Object(obj))
    })
    .unwrap()
    .collect::<rusqlite::Result<Vec<_>>>()
    .unwrap()
}
#[test]
fn add_and_replace_match_original_repository_values_rows_guards_and_commits() {
    compare_contracts("workout-movement.oracle.cjs");
}
#[test]
fn completion_notes_summaries_and_next_load_match_the_repository() {
    compare_contracts("workout-review.oracle.cjs");
}
fn compare_contracts(filename: &str) {
    let fixture = oracle_for(filename).arg("--cases").output().unwrap();
    assert!(
        fixture.status.success(),
        "{}",
        String::from_utf8_lossy(&fixture.stderr)
    );
    let fixture: Value = serde_json::from_slice(&fixture.stdout).unwrap();
    let mut answers = vec![];
    for case in fixture["cases"].as_array().unwrap() {
        let tmp = tempfile::tempdir().unwrap();
        let db = open_account(tmp.path(), OWNER, DatabaseFlavor::Production).unwrap();
        db.execute_batch(fixture["base"].as_str().unwrap()).unwrap();
        db.execute_batch(case["setup"].as_str().unwrap()).unwrap();
        let version = || {
            db.query_row("SELECT change_version FROM sync_workspace", [], |row| {
                row.get::<_, i64>(0)
            })
            .unwrap()
        };
        let before = version();
        let guards = Cell::new(0);
        let cmd = &case["command"];
        let result = execute(tmp.path(), OWNER, DATABASE, cmd, || {
            guards.set(guards.get() + 1);
            Ok(())
        });
        let (value, error, pending) = match result {
            Ok(reply)
                if matches!(
                    cmd["op"].as_str(),
                    Some("replaceMovement" | "addExerciseToSession")
                ) =>
            {
                let hydrate = if cmd["op"] == "replaceMovement" {
                    json!({"op":"getSession","sessionId":reply["value"]})
                } else {
                    json!({"op":"getWorkoutExercise","id":reply["value"]})
                };
                let (v, e) = if case["failRead"] == true {
                    (Value::Null, json!("Read failed after commit"))
                } else {
                    let hydrated = execute(tmp.path(), OWNER, DATABASE, &hydrate, || {
                        panic!("hydration wrote")
                    })
                    .unwrap();
                    (hydrated["value"].clone(), Value::Null)
                };
                (v, e, i64::from(reply["changed"] == true))
            }
            Ok(reply) => (
                reply["value"].clone(),
                Value::Null,
                i64::from(reply["changed"] == true),
            ),
            Err(e) => {
                let msg = e.to_string();
                (
                    Value::Null,
                    json!(
                        if msg.to_lowercase().contains("foreign key constraint failed") {
                            "foreign key"
                        } else {
                            &msg
                        }
                    ),
                    0,
                )
            }
        };
        let mut values = serde_json::Map::new();
        for t in ["workout_session", "workout_exercise", "workout_set"] {
            values.insert(
                t.into(),
                json!(sqlite_rows(
                    &db,
                    &format!("SELECT * FROM {t} ORDER BY rowid")
                )),
            );
        }
        answers.push(json!({"value":value,"error":error,"guards":guards.get(),"pending":pending,"delta":version()-before,"tables":values}));
    }
    let mut child = oracle_for(filename)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(&serde_json::to_vec(&answers).unwrap())
        .unwrap();
    let result = child.wait_with_output().unwrap();
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    println!("{}", String::from_utf8_lossy(&result.stdout));
}

#[test]
fn denies_stale_write_and_keeps_different_accounts_separate() {
    let tmp = tempfile::tempdir().unwrap();
    let db = open_account(tmp.path(), OWNER, DatabaseFlavor::Production).unwrap();
    let fixture = oracle().arg("--cases").output().unwrap();
    let f: Value = serde_json::from_slice(&fixture.stdout).unwrap();
    db.execute_batch(f["base"].as_str().unwrap()).unwrap();
    let cmd = json!({"op":"addExerciseToSession","sessionId":"current","exerciseId":"biceps-curl"});
    assert!(
        execute(tmp.path(), "bbbbbbbbbbbbbbb", DATABASE, &cmd, || panic!(
            "wrong account"
        ))
        .is_err()
    );
    let err = execute(tmp.path(), OWNER, DATABASE, &cmd, || {
        Err(Error::InvalidInput("session revoked".into()))
    })
    .unwrap_err();
    assert_eq!(err.to_string(), "session revoked");
    assert_eq!(
        sqlite_rows(
            &db,
            "SELECT COUNT(*) AS n FROM workout_exercise WHERE workout_session_id='current'"
        )[0]["n"],
        2
    );
}

#[test]
fn competing_adds_share_one_row_and_an_outer_rollback_keeps_the_original_movement() {
    use std::sync::{
        Barrier,
        atomic::{AtomicUsize, Ordering},
    };
    let tmp = tempfile::tempdir().unwrap();
    let mut db = open_account(tmp.path(), OWNER, DatabaseFlavor::Production).unwrap();
    let data = oracle().arg("--cases").output().unwrap();
    let f: Value = serde_json::from_slice(&data.stdout).unwrap();
    db.execute_batch(f["base"].as_str().unwrap()).unwrap();
    let cmd = json!({"op":"addExerciseToSession","sessionId":"current","exerciseId":"biceps-curl"});
    let guards = AtomicUsize::new(0);
    let start = Barrier::new(2);
    let [one, two] = std::thread::scope(|threads| {
        let run = || {
            start.wait();
            execute(tmp.path(), OWNER, DATABASE, &cmd, || {
                guards.fetch_add(1, Ordering::SeqCst);
                Ok(())
            })
            .unwrap()
        };
        let a = threads.spawn(run);
        let b = run();
        [a.join().unwrap(), b]
    });
    assert_eq!(one["value"], two["value"]);
    assert_ne!(one["changed"], two["changed"]);
    assert_eq!(guards.load(Ordering::SeqCst), 1);
    let tx = db.transaction().unwrap();
    let changed = healthmate_store::fitness::replace_movement_in(
        &tx,
        "movement",
        "dumbbell-floor-press",
        true,
        || Ok(()),
    )
    .unwrap();
    assert_eq!(changed, "current");
    let observed = healthmate_store::fitness::get_workout_exercise(&tx, "movement")
        .unwrap()
        .unwrap();
    assert_eq!(observed["exercise_id"], "dumbbell-floor-press");
    tx.rollback().unwrap();
    assert_eq!(
        healthmate_store::fitness::get_workout_exercise(&db, "movement")
            .unwrap()
            .unwrap()["exercise_id"],
        "push-up"
    );
}
