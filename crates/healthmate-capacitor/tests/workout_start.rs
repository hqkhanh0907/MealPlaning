use healthmate_capacitor::workout_start::execute;
use healthmate_store::{DatabaseFlavor, Error, fitness, open_account};
use rusqlite::{Connection, types::ValueRef};
use serde_json::{Value, json};
use std::{
    cell::Cell,
    io::Write,
    path::Path,
    process::{Command, Stdio},
};
const OWNER: &str = "aaaaaaaaaaaaaaa";
const DB: &str = "healthmate_aaaaaaaaaaaaaaa";
const SEED: &str = include_str!("workout_start_fixture.sql");
fn oracle() -> Command {
    let mut cmd = Command::new("node");
    cmd.env("TZ", "Asia/Ho_Chi_Minh").arg(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../src/app/core/account/workout-start.oracle.cjs"),
    );
    cmd
}
fn scalar<T: rusqlite::types::FromSql>(db: &Connection, sql: &str) -> T {
    db.query_row(sql, [], |r| r.get(0)).unwrap()
}
fn table(db: &Connection, name: &str) -> Value {
    let mut q = db
        .prepare(&format!("SELECT * FROM {name} ORDER BY rowid"))
        .unwrap();
    let cols = q.column_names().map(str::to_owned).collect::<Vec<_>>();
    let rows = q
        .query_map([], |r| {
            let mut fields = serde_json::Map::new();
            for (i, name) in cols.iter().enumerate() {
                fields.insert(
                    name.clone(),
                    match r.get_ref(i)? {
                        ValueRef::Integer(n) => json!(n),
                        ValueRef::Real(n) => json!(n),
                        ValueRef::Text(s) => json!(std::str::from_utf8(s).unwrap()),
                        ValueRef::Null => Value::Null,
                        _ => panic!("unexpected field"),
                    },
                );
            }
            Ok(Value::Object(fields))
        })
        .unwrap()
        .collect::<rusqlite::Result<Vec<_>>>()
        .unwrap();
    json!(rows)
}
#[test]
fn starts_reuse_previews_prescriptions_and_replays_match_the_original_repositories() {
    let reference = oracle().arg("--cases").output().unwrap();
    assert!(
        reference.status.success(),
        "{}",
        String::from_utf8_lossy(&reference.stderr)
    );
    let cases: Vec<Value> = serde_json::from_slice(&reference.stdout).unwrap();
    let mut answers = Vec::new();
    for case in cases {
        let tmp = tempfile::tempdir().unwrap();
        let db = open_account(tmp.path(), OWNER, DatabaseFlavor::Production).unwrap();
        db.execute_batch(SEED).unwrap();
        db.execute_batch(case["setup"].as_str().unwrap()).unwrap();
        let command = &case["command"];
        let options = &case["options"];
        let preview = if let Some(sources) = options.get("sources") {
            let cmd =
                json!({"op":"previewMovements","placeId":command["placeId"],"sources":sources});
            execute(tmp.path(), OWNER, DB, &cmd, || {
                panic!("preview must not write")
            })
            .unwrap()["value"]
                .clone()
        } else {
            Value::Null
        };
        if let Some(after) = options["after"].as_str() {
            db.execute_batch(after).unwrap();
        }
        let low: String = scalar(&db, "SELECT datetime('now')");
        let before: i64 = scalar(&db, "SELECT change_version FROM sync_workspace");
        let guards = Cell::new(0);
        let reply = execute(tmp.path(), OWNER, DB, command, || {
            guards.set(guards.get() + 1);
            Ok(())
        });
        let (value, error, pending) = match reply {
            Ok(r) => {
                let pending = i64::from(r["changed"] == true);
                if options["failRead"] == true {
                    (Value::Null, json!("Read failed after commit"), pending)
                } else {
                    let detail = r["value"]
                        .as_str()
                        .and_then(|id| fitness::get_session(&db, id).unwrap());
                    (json!(detail), Value::Null, pending)
                }
            }
            Err(e) => {
                let text = e.to_string();
                (
                    Value::Null,
                    json!(if text
                        .to_lowercase()
                        .contains("foreign key constraint failed")
                    {
                        "foreign key"
                    } else {
                        &text
                    }),
                    0,
                )
            }
        };
        let tables = json!({"workout_session":table(&db,"workout_session"),"workout_exercise":table(&db,"workout_exercise"),"workout_set":table(&db,"workout_set")});
        let entry = json!({"value":value,"error":error,"guards":guards.get(),"pending":pending,"delta":scalar::<i64>(&db,"SELECT change_version FROM sync_workspace")-before,"tables":tables,"low":low,"high":scalar::<String>(&db,"SELECT datetime('now')")});
        answers.push(json!({"preview":preview,"entry":entry}));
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
        .write_all(&serde_json::to_vec(&answers).unwrap())
        .unwrap();
    let res = child.wait_with_output().unwrap();
    assert!(
        res.status.success(),
        "{}",
        String::from_utf8_lossy(&res.stderr)
    );
    println!("{}", String::from_utf8_lossy(&res.stdout));
}
#[test]
fn stale_authority_and_missing_database_never_create_a_session_file() {
    let tmp = tempfile::tempdir().unwrap();
    let c = json!({"op":"startFreeSession","date":"2026-11-29","now":"2026-11-28T19:04:05.123Z","placeId":null});
    assert!(execute(tmp.path(), OWNER, DB, &c, || panic!("missing file")).is_err());
    let db = open_account(tmp.path(), OWNER, DatabaseFlavor::Production).unwrap();
    assert!(
        execute(tmp.path(), "bbbbbbbbbbbbbbb", DB, &c, || panic!(
            "wrong owner"
        ))
        .is_err()
    );
    assert!(
        execute(tmp.path(), OWNER, DB, &c, || Err(Error::InvalidInput(
            "session changed".into()
        )))
        .is_err()
    );
    assert_eq!(
        scalar::<i64>(&db, "SELECT count(*) FROM workout_session"),
        0
    );
    assert_eq!(
        scalar::<i64>(&db, "SELECT change_version FROM sync_workspace"),
        0
    );
    db.pragma_update(None, "user_version", 12).unwrap();
    assert!(execute(tmp.path(), OWNER, DB, &c, || panic!("wrong version")).is_err());
}

#[test]
fn simultaneous_starts_publish_one_session_and_an_active_read_does_not_block_a_wal_writer() {
    use std::sync::{
        Barrier,
        atomic::{AtomicUsize, Ordering},
    };
    let tmp = tempfile::tempdir().unwrap();
    let mut db = open_account(tmp.path(), OWNER, DatabaseFlavor::Production).unwrap();
    db.execute_batch(SEED).unwrap();
    let clock = json!({"op":"startGuidedSession","dayId":"guided","date":"2026-11-29","now":"2026-11-28T19:04:05.123Z","placeId":null});
    let sync = Barrier::new(2);
    let guards = AtomicUsize::new(0);
    let result = std::thread::scope(|threads| {
        let run = || {
            sync.wait();
            execute(tmp.path(), OWNER, DB, &clock, || {
                guards.fetch_add(1, Ordering::SeqCst);
                Ok(())
            })
            .unwrap()
        };
        let one = threads.spawn(run);
        let two = run();
        [one.join().unwrap(), two]
    });
    assert_eq!(result[0]["value"], result[1]["value"]);
    assert_ne!(result[0]["changed"], result[1]["changed"]);
    assert_eq!(guards.load(Ordering::SeqCst), 1);
    let lock = db
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .unwrap();
    lock.execute(
        "UPDATE workout_session SET status='cancelled' WHERE id=?1",
        [result[0]["value"].as_str().unwrap()],
    )
    .unwrap();
    let read = execute(tmp.path(), OWNER, DB, &clock, || panic!("already active")).unwrap();
    assert_eq!(read, json!({"value":result[0]["value"],"changed":false}));
    lock.rollback().unwrap();
    let undone = oracle()
        .arg("--verify-undo")
        .arg(tmp.path().join(format!("{DB}SQLite.db")))
        .output()
        .unwrap();
    assert!(
        undone.status.success(),
        "{}",
        String::from_utf8_lossy(&undone.stderr)
    );
    assert_eq!(
        scalar::<i64>(
            &db,
            "SELECT count(*) FROM workout_session WHERE status='active'"
        ),
        1
    );
}

#[test]
fn the_outer_transaction_can_rollback_a_new_session_and_its_exercises() {
    let tmp = tempfile::tempdir().unwrap();
    let mut db = open_account(tmp.path(), OWNER, DatabaseFlavor::Production).unwrap();
    db.execute_batch(SEED).unwrap();
    let before = scalar::<i64>(&db, "SELECT change_version FROM sync_workspace");
    let cmd = json!({"op":"startGuidedSession","dayId":"guided","date":"2026-11-29","now":"2026-11-28T19:04:05.123Z","placeId":null});
    let tx = db.transaction().unwrap();
    let (id, changed) = fitness::start::repository_start_in(
        &tx,
        &cmd,
        healthmate_protocol::js_stringify,
        || Ok(()),
    )
    .unwrap();
    assert!(changed);
    assert_eq!(
        tx.query_row(
            "SELECT count(*) FROM workout_exercise WHERE workout_session_id=?1",
            [&id],
            |r| r.get::<_, i64>(0)
        )
        .unwrap(),
        2
    );
    tx.rollback().unwrap();
    assert_eq!(
        scalar::<i64>(
            &db,
            "SELECT count(*) FROM workout_session WHERE status='active'"
        ),
        0
    );
    assert_eq!(
        scalar::<i64>(&db, "SELECT change_version FROM sync_workspace"),
        before
    );
}
