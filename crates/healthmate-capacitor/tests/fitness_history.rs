use healthmate_capacitor::workout_data::execute;
use healthmate_store::{DatabaseFlavor, open_account};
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
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../src/app/features/fitness/leptos/history-standalone/history.oracle.cjs"),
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
fn read_list_trend_and_confirmed_delete_match_the_real_history_repository() {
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
fn dropped_delete_receipt_reopens_without_repeating_side_effects() {
    let f = fixture();
    let tmp = tempfile::tempdir().unwrap();
    let db = open_account(tmp.path(), OWNER, DatabaseFlavor::Production).unwrap();
    db.execute_batch(f["base"].as_str().unwrap()).unwrap();
    let remove = json!({"op":"deleteHistorySession","id":"history"});
    assert!(
        execute(tmp.path(), "bbbbbbbbbbbbbbb", DB, &remove, || panic!(
            "wrong owner"
        ))
        .is_err()
    );
    let denied = execute(tmp.path(), OWNER, DB, &remove, || {
        Err(healthmate_store::Error::InvalidInput(
            "session changed".into(),
        ))
    });
    assert!(denied.is_err());
    assert!(
        db.query_row(
            "SELECT 1 FROM workout_session WHERE id='history'",
            [],
            |r| r.get::<_, i64>(0)
        )
        .is_ok()
    );
    let first = execute(tmp.path(), OWNER, DB, &remove, || Ok(())).unwrap();
    assert_eq!(first, json!({"value":null,"changed":true}));
    drop(db);
    let db = open_account(tmp.path(), OWNER, DatabaseFlavor::Production).unwrap();
    let before = table(&db, "sync_workspace");
    let read = execute(
        tmp.path(),
        OWNER,
        DB,
        &json!({"op":"getSession","sessionId":"history"}),
        || panic!("read requested mutation"),
    )
    .unwrap();
    assert!(read["value"].is_null());
    let retry = execute(tmp.path(), OWNER, DB, &remove, || {
        panic!("repeat scheduled mutation")
    })
    .unwrap();
    assert_eq!(retry, json!({"value":null,"changed":false}));
    assert_eq!(before, table(&db, "sync_workspace"));
}

#[test]
fn external_rollback_and_replay_preserve_original_session_and_children() {
    let f = fixture();
    let tmp = tempfile::tempdir().unwrap();
    let mut db = open_account(tmp.path(), OWNER, DatabaseFlavor::Production).unwrap();
    db.execute_batch(f["base"].as_str().unwrap()).unwrap();
    db.execute(
        "UPDATE workout_session SET status='cancelled' WHERE id='current'",
        [],
    )
    .unwrap();
    let run = |v: Value| execute(tmp.path(), OWNER, DB, &v, || Ok(())).unwrap()["value"].clone();
    let historical = run(json!({"op":"getSession","sessionId":"history"}));
    let before = table(&db, "sync_workspace");
    {
        let tx = db.transaction().unwrap();
        assert!(
            healthmate_store::fitness::delete_completed_session_in(&tx, "history", || Ok(()))
                .unwrap()
        );
        assert_eq!(
            tx.query_row(
                "SELECT count(*) FROM workout_session WHERE id='history'",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            0
        );
        tx.rollback().unwrap();
    }
    assert_eq!(before, table(&db, "sync_workspace"));
    assert_eq!(
        run(json!({"op":"getSession","sessionId":"history"})),
        historical
    );
    let id = run(
        json!({"op":"replaySession","sourceId":"history","now":"2025-02-04T04:00:00Z","date":"2025-02-04","placeId":null}),
    );
    assert!(id.is_string());
    assert_ne!(id, "history");
    let copy = run(json!({"op":"getSession","sessionId":id}));
    assert_eq!(copy["source_session_id"], "history");
    assert_eq!(
        copy["exercises"].as_array().unwrap().len(),
        historical["exercises"].as_array().unwrap().len()
    );
    assert!(
        copy["exercises"]
            .as_array()
            .unwrap()
            .iter()
            .all(|e| e["sets"].as_array().unwrap().is_empty())
    );
    assert_eq!(
        run(json!({"op":"getSession","sessionId":"history"})),
        historical
    );
}

#[test]
fn tied_groups_at_the_cutoff_keep_day_and_history_contracts_distinct() {
    let f = fixture();
    let tmp = tempfile::tempdir().unwrap();
    let db = open_account(tmp.path(), OWNER, DatabaseFlavor::Production).unwrap();
    db.execute_batch(f["base"].as_str().unwrap()).unwrap();
    let sample = f["cases"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["label"] == "tie crosses sixth muscle cutoff")
        .unwrap();
    db.execute_batch(sample["setup"].as_str().unwrap()).unwrap();
    let day = healthmate_store::fitness::progress_summary(&db, "2025-02-03").unwrap();
    let native = healthmate_store::fitness::repository_progress_summary(&db, "2025-02-03").unwrap();
    let groups = |rows: Vec<healthmate_domain::progress::MuscleVolume>| {
        rows.into_iter()
            .map(|m| json!(m.muscle_group))
            .collect::<Vec<_>>()
    };
    assert_eq!(
        groups(day.volume_by_muscle),
        json!(["abs", "back", "biceps", "calves", "chest", "glutes"])
            .as_array()
            .unwrap()
            .clone()
    );
    assert_eq!(
        groups(native.volume_by_muscle),
        json!(["shoulders", "quads", "glutes", "chest", "calves", "biceps"])
            .as_array()
            .unwrap()
            .clone()
    );
}
