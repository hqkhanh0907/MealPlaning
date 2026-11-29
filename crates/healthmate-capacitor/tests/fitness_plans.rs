use healthmate_capacitor::workout_data::execute;
use healthmate_store::{DatabaseFlavor, open_account};
use rusqlite::Connection;
use serde_json::{Map, Value, json};
use std::{
    cell::Cell,
    io::Write,
    path::Path,
    process::{Command, Stdio},
};

const OWNER: &str = "aaaaaaaaaaaaaaa";
const DATABASE: &str = "healthmate_aaaaaaaaaaaaaaa";
const TABLES: [&str; 4] = [
    "training_plan",
    "training_plan_day",
    "planned_exercise",
    "workout_preference",
];

fn oracle() -> Command {
    let mut command = Command::new("node");
    command.arg(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../src/app/features/fitness/leptos/plans-standalone/plan-data.oracle.cjs"),
    );
    command
}

fn snapshot(db: &Connection) -> Map<String, Value> {
    TABLES
        .into_iter()
        .map(|table| {
            let sql = format!("SELECT * FROM {table} ORDER BY rowid");
            let mut stmt = db.prepare(&sql).unwrap();
            let columns = stmt.column_names().map(str::to_owned).collect::<Vec<_>>();
            let rows = stmt
                .query_map([], |r| {
                    let mut row = Map::new();
                    for (index, column) in columns.iter().enumerate() {
                        use rusqlite::types::ValueRef;
                        let v = match r.get_ref(index)? {
                            ValueRef::Null => Value::Null,
                            ValueRef::Integer(v) => json!(v),
                            ValueRef::Real(v) => json!(v),
                            ValueRef::Text(v) => json!(std::str::from_utf8(v).unwrap()),
                            ValueRef::Blob(_) => panic!("Unexpected plan blob"),
                        };
                        row.insert(column.clone(), v);
                    }
                    Ok(Value::Object(row))
                })
                .unwrap()
                .collect::<rusqlite::Result<Vec<_>>>()
                .unwrap();
            (table.into(), Value::Array(rows))
        })
        .collect()
}

#[test]
fn native_training_plan_commands_match_the_published_repository() {
    let spec = oracle().arg("--cases").output().unwrap();
    assert!(
        spec.status.success(),
        "{}",
        String::from_utf8_lossy(&spec.stderr)
    );
    let fixture: Value = serde_json::from_slice(&spec.stdout).unwrap();
    let mut actual = Vec::new();
    for case in fixture["cases"].as_array().unwrap() {
        let dir = tempfile::tempdir().unwrap();
        let db = open_account(dir.path(), OWNER, DatabaseFlavor::Production).unwrap();
        db.execute_batch(fixture["base"].as_str().unwrap()).unwrap();
        db.execute_batch(case["setup"].as_str().unwrap()).unwrap();
        let version = || {
            db.query_row("SELECT change_version FROM sync_workspace", [], |r| {
                r.get::<_, i64>(0)
            })
            .unwrap()
        };
        let before = version();
        let guards = Cell::new(0);
        let result = execute(dir.path(), OWNER, DATABASE, &case["cmd"], || {
            guards.set(guards.get() + 1);
            Ok(())
        });
        let (mut value, pending, mut error) = match result {
            Ok(receipt) => (
                receipt["value"].clone(),
                u8::from(receipt["changed"] == true),
                Value::Null,
            ),
            Err(error) => (Value::Null, 0, json!(error.to_string())),
        };
        if case["cmd"]["op"] == "createFitnessAiPlan" && error.is_null() {
            let read = execute(
                dir.path(),
                OWNER,
                DATABASE,
                &json!({"op":"fitnessPlanSummary","id":value}),
                || panic!("summary issued a write"),
            )
            .unwrap();
            value = read["value"].clone();
            if value.is_null() {
                error = json!("TrainingPlanRepository: failed to create AI custom plan.");
            }
        }
        actual.push(json!({
            "value":value,"error":error,"guards":guards.get(),"pending":pending,
            "delta":version()-before,"tables":snapshot(&db)
        }));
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
        .write_all(&serde_json::to_vec(&actual).unwrap())
        .unwrap();
    let result = child.wait_with_output().unwrap();
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    print!("{}", String::from_utf8_lossy(&result.stdout));
}

#[test]
fn recover_known_plan_ids_without_a_second_write_or_another_owners_data() {
    let output = oracle().arg("--cases").output().unwrap();
    assert!(output.status.success());
    let fixture: Value = serde_json::from_slice(&output.stdout).unwrap();
    const TICKET: &str = "beebaa67-dd24-44ba-9cb4-6580ef125e8c";
    const OTHER: &str = "bbbbbbbbbbbbbbb";
    for op in ["saveFitnessPlan", "createFitnessAiPlan"] {
        let dir = tempfile::tempdir().unwrap();
        let db = open_account(dir.path(), OWNER, DatabaseFlavor::Production).unwrap();
        db.execute_batch(fixture["base"].as_str().unwrap()).unwrap();
        let case = fixture["cases"]
            .as_array()
            .unwrap()
            .iter()
            .find(|row| {
                row["label"]
                    == if op == "saveFitnessPlan" {
                        "copy active preset"
                    } else {
                        "accept AI"
                    }
            })
            .unwrap();
        db.execute_batch(case["setup"].as_str().unwrap()).unwrap();
        let mut command = case["cmd"].clone();
        command["requestId"] = json!(TICKET);
        let original = snapshot(&db);
        assert!(
            execute(dir.path(), OTHER, DATABASE, &command, || panic!(
                "wrong-owner mutation"
            ))
            .is_err()
        );
        assert!(
            execute(dir.path(), OWNER, DATABASE, &command, || Err(
                healthmate_store::Error::InvalidInput("stale".into())
            ))
            .is_err()
        );
        assert_eq!(snapshot(&db), original);
        db.execute_batch("CREATE TRIGGER stop_receipt BEFORE INSERT ON app_config WHEN NEW.key GLOB 'fitness_plan_receipt:*' BEGIN SELECT RAISE(ABORT,'receipt unavailable'); END;").unwrap();
        assert!(
            execute(dir.path(), OWNER, DATABASE, &command, || Ok(()))
                .unwrap_err()
                .to_string()
                .contains("receipt unavailable")
        );
        assert_eq!(snapshot(&db), original);
        db.execute_batch("DROP TRIGGER stop_receipt").unwrap();
        let received = execute(dir.path(), OWNER, DATABASE, &command, || Ok(())).unwrap();
        assert_eq!(received["value"], TICKET);
        let synced = healthmate_store::workspace_outbox::snapshot(&db)
            .unwrap()
            .to_string();
        assert!(!synced.contains("fitness_plan_receipt:"));
        assert!(!synced.contains("app_config"));
        let committed = snapshot(&db);
        drop(db);
        let read = |id: &str| {
            execute(
                dir.path(),
                OWNER,
                DATABASE,
                &json!({"op":"fitnessPlanSummary","id":id}),
                || panic!("read-only"),
            )
            .unwrap()["value"]
                .clone()
        };
        assert_eq!(read(TICKET)["is_active"], 1);
        let proof = json!({"op":"fitnessPlanReceipt","requestId":TICKET});
        assert_eq!(
            execute(dir.path(), OWNER, DATABASE, &proof, || panic!(
                "receipt read issued a write"
            ))
            .unwrap()["value"],
            json!({"planId":TICKET,"kind":op})
        );
        let other_db = open_account(dir.path(), OTHER, DatabaseFlavor::Production).unwrap();
        assert!(
            execute(
                dir.path(),
                OTHER,
                "healthmate_bbbbbbbbbbbbbbb",
                &json!({"op":"fitnessPlanSummary","id":TICKET}),
                || panic!()
            )
            .unwrap()["value"]
                .is_null()
        );
        drop(other_db);
        assert!(
            execute(
                dir.path(),
                OTHER,
                "healthmate_bbbbbbbbbbbbbbb",
                &proof,
                || panic!()
            )
            .unwrap()["value"]
                .is_null()
        );
        let replay = execute(dir.path(), OWNER, DATABASE, &command, || {
            panic!("replayed write")
        })
        .unwrap();
        assert_eq!(replay, json!({"value":TICKET,"changed":false}));
        let mut collision = command.clone();
        collision["draft"]["name"] = json!("Khác");
        assert!(
            execute(dir.path(), OWNER, DATABASE, &collision, || panic!(
                "mismatched receipt"
            ))
            .unwrap_err()
            .to_string()
            .contains("yêu cầu")
        );
        assert_eq!(
            snapshot(&open_account(dir.path(), OWNER, DatabaseFlavor::Production).unwrap()),
            committed
        );
        execute(
            dir.path(),
            OWNER,
            DATABASE,
            &json!({"op":"activateFitnessPlan","id":"p2"}),
            || Ok(()),
        )
        .unwrap();
        assert_eq!(read(TICKET)["is_active"], 0);
        assert_eq!(
            execute(dir.path(), OWNER, DATABASE, &command, || panic!(
                "late replay"
            ))
            .unwrap(),
            replay
        );
        assert_eq!(read("p2")["is_active"], 1);
        if op == "saveFitnessPlan" {
            let mut different_plan = command.clone();
            different_plan["sourceId"] = json!("p2");
            assert!(
                execute(dir.path(), OWNER, DATABASE, &different_plan, || panic!(
                    "wrong plan"
                ))
                .unwrap_err()
                .to_string()
                .contains("yêu cầu")
            );
        }
    }
}

#[test]
fn concurrent_confirmations_commit_the_same_request_once() {
    use std::sync::{
        Barrier,
        atomic::{AtomicUsize, Ordering},
    };
    let out = oracle().arg("--cases").output().unwrap();
    let fixture: Value = serde_json::from_slice(&out.stdout).unwrap();
    let dir = tempfile::tempdir().unwrap();
    let db = open_account(dir.path(), OWNER, DatabaseFlavor::Production).unwrap();
    db.execute_batch(fixture["base"].as_str().unwrap()).unwrap();
    let mut cmd = fixture["cases"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["label"] == "copy active preset")
        .unwrap()["cmd"]
        .clone();
    cmd["requestId"] = json!("24fb7a2b-e556-4dd2-82d1-a7b3d686b51c");
    let barrier = Barrier::new(2);
    let writes = AtomicUsize::new(0);
    std::thread::scope(|scope| {
        let send = || {
            barrier.wait();
            execute(dir.path(), OWNER, DATABASE, &cmd, || {
                writes.fetch_add(1, Ordering::SeqCst);
                Ok(())
            })
            .unwrap()
        };
        let first = scope.spawn(send);
        let second = send();
        let first = first.join().unwrap();
        assert_eq!(first["value"], second["value"]);
        assert_ne!(first["changed"], second["changed"]);
    });
    assert_eq!(writes.load(Ordering::SeqCst), 1);
    assert_eq!(
        db.query_row(
            "SELECT COUNT(*) FROM training_plan WHERE id=?1",
            [cmd["requestId"].as_str().unwrap()],
            |r| r.get::<_, i64>(0)
        )
        .unwrap(),
        1
    );
}
