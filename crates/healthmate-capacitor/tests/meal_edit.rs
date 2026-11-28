use healthmate_capacitor::meal_edit::execute;
use healthmate_store::{DatabaseFlavor, Error, open_account};
use rusqlite::Connection;
use serde_json::{Value, json};
use std::{
    cell::Cell,
    io::Write,
    path::Path,
    process::{Command, Stdio},
};

const OWNER: &str = "aaaaaaaaaaaaaaa";
const DB: &str = "healthmate_aaaaaaaaaaaaaaa";
fn fixture(dir: &Path) -> Connection {
    let db = open_account(dir, OWNER, DatabaseFlavor::Production).unwrap();
    db.execute_batch("INSERT INTO dish(id,name,type,source) VALUES('dish','Đậu','ingredient_based','db');
 INSERT INTO day_plan(id,date,target_calories,target_protein) VALUES('day','2026-01-05',0,0);
 INSERT INTO meal_slot(id,day_plan_id,meal_type,position) VALUES('s','day','breakfast',0),('t','day','lunch',1);
 INSERT INTO planned_dish(id,meal_slot_id,dish_id,servings,sort_order,created_at) VALUES ('first','s','dish',1,0,'2026-01-01');
 INSERT INTO planned_dish(id,meal_slot_id,dish_id,servings,sort_order,created_at,is_completed,completed_at,calories,protein,carbs,fat,fiber) VALUES
 ('logged','s','dish',1.5,0,'2026-01-01',1,'2026-01-05 06:12:34',99.25,10.5,4.75,1.75,NULL);
 INSERT INTO planned_dish(id,meal_slot_id,dish_id,servings,sort_order,created_at) VALUES
 ('third','s','dish',1,0,'2026-01-01'),('after','s','dish',1,4,'2026-01-02'),('target','t','dish',2,7,'2026-01-02');").unwrap();
    db
}
fn oracle() -> Command {
    let mut node = Command::new("node");
    node.arg(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/meal_edit_oracle.cjs"));
    node
}
fn snapshot(db: &Connection) -> Value {
    let text:String=db.query_row("SELECT json_group_array(json_object('id',id,'meal_slot_id',meal_slot_id,'dish_id',dish_id,'servings',servings,'sort_order',sort_order,'is_completed',is_completed,'completed_at',completed_at,'calories',calories,'protein',protein,'carbs',carbs,'fat',fat,'fiber',fiber,'created_at',created_at)) FROM (SELECT * FROM planned_dish ORDER BY rowid)",[],|r|r.get(0)).unwrap();
    serde_json::from_str(&text).unwrap()
}
fn version(db: &Connection) -> i64 {
    db.query_row(
        "SELECT change_version FROM sync_workspace WHERE id=1",
        [],
        |r| r.get(0),
    )
    .unwrap()
}
fn cases() -> Vec<Value> {
    let delete = |id: &str| json!({"op":"deletePlannedDish","id":id});
    let restore = json!({"op":"restorePlannedDish","snapshot":{}});
    let mov = |id: &str, to: &str| json!({"op":"movePlannedDish","id":id,"slotId":to});
    let extra = json!({"op":"restorePlannedDish","snapshot":{"client_label":"giữ trong kết quả"}});
    let mut cases = Vec::new();
    for (label, command, sql, from) in [
        ("missing delete", delete("missing"), "", None),
        ("duplicate order and same time", delete("logged"), "", None),
        ("move planned", mov("third", "t"), "", None),
        ("reappend same slot", mov("third", "t"), "", None),
        (
            "missing id still updates",
            mov("missing", "absent"),
            "",
            None,
        ),
        (
            "invalid target rolls back",
            mov("target", "absent"),
            "",
            None,
        ),
        (
            "restore collided slot",
            extra,
            "INSERT INTO planned_dish(id,meal_slot_id,dish_id,servings,sort_order,created_at) VALUES ('collision','s','dish',1,1,'2026-01-03')",
            Some(1),
        ),
        (
            "duplicate undo rolls back shifts",
            restore.clone(),
            "",
            Some(1),
        ),
        (
            "move preserves logged nutrients",
            mov("logged", "t"),
            "",
            None,
        ),
        ("logged snapshot after move", delete("logged"), "", None),
        ("restore noncolliding slot", restore.clone(), "", Some(9)),
        ("delete pending row", delete("after"), "", None),
        ("undo pending row", restore.clone(), "", Some(11)),
        (
            "late delete error rolls back reordering",
            delete("first"),
            "UPDATE planned_dish SET sort_order=0 WHERE meal_slot_id='s'; CREATE TRIGGER reject_delete BEFORE DELETE ON planned_dish BEGIN SELECT RAISE(ABORT,'late delete'); END",
            None,
        ),
        (
            "no hidden delete after failure",
            delete("first"),
            "DROP TRIGGER reject_delete",
            None,
        ),
        (
            "late restore error rolls back shifts",
            restore.clone(),
            "UPDATE planned_dish SET sort_order=0 WHERE id='collision'; CREATE TRIGGER reject_insert BEFORE INSERT ON planned_dish BEGIN SELECT RAISE(ABORT,'late undo'); END",
            Some(14),
        ),
        (
            "restore after failed attempt",
            restore,
            "DROP TRIGGER reject_insert",
            Some(14),
        ),
        (
            "restore supported local fractional position",
            json!({"op":"restorePlannedDish","snapshot":{"id":"fractional","sort_order":1.5}}),
            "",
            Some(1),
        ),
        (
            "delete restored fractional position",
            delete("fractional"),
            "",
            None,
        ),
    ] {
        cases.push(json!({"label":label,"command":command,"sql":sql,"restoreFrom":from}));
    }
    cases
}

#[test]
fn operations_match_angular_with_order_collisions_missing_rows_and_failed_undo() {
    let tmp = tempfile::tempdir().unwrap();
    drop(fixture(tmp.path()));
    let path = tmp.path().join(format!("{DB}SQLite.db"));
    let old = tmp.path().join("oracle.db");
    std::fs::copy(&path, &old).unwrap();
    let db = Connection::open(path).unwrap();
    let steps = cases();
    let mut history: Vec<Value> = Vec::new();
    for step in &steps {
        db.execute_batch(step["sql"].as_str().unwrap()).unwrap();
        let before = version(&db);
        let guards = Cell::new(0);
        let mut command = step["command"].clone();
        if let Some(index) = step["restoreFrom"].as_u64() {
            let mut snapshot = history[index as usize]["value"]
                .as_object()
                .cloned()
                .unwrap_or_default();
            snapshot.extend(command["snapshot"].as_object().unwrap().clone());
            command["snapshot"] = Value::Object(snapshot);
        }
        let response = execute(tmp.path(), OWNER, DB, &command, || {
            guards.set(guards.get() + 1);
            Ok(())
        });
        let (value, error, pending) = match response {
            Ok(reply) => (
                reply["value"].clone(),
                Value::Null,
                i64::from(reply["changed"] == true),
            ),
            Err(e) => {
                let s = e.to_string();
                (
                    Value::Null,
                    json!(if s.to_lowercase().contains("constraint failed") {
                        "constraint"
                    } else {
                        &s
                    }),
                    0,
                )
            }
        };
        history.push(json!({"value":value,"error":error,"rows":snapshot(&db),"delta":version(&db)-before,"guards":guards.get(),"pending":pending}));
    }
    let mut child = oracle()
        .arg(old)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(&serde_json::to_vec(&json!({"steps":steps,"native":history})).unwrap())
        .unwrap();
    let out = child.wait_with_output().unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
}

#[test]
fn ownership_and_guard_failure_leave_the_original_order_and_clock() {
    let tmp = tempfile::tempdir().unwrap();
    let db = fixture(tmp.path());
    let input = json!({"op":"deletePlannedDish","id":"logged"});
    let orig = snapshot(&db);
    let v = version(&db);
    assert!(
        execute(tmp.path(), "bbbbbbbbbbbbbbb", DB, &input, || panic!(
            "bad owner"
        ))
        .is_err()
    );
    assert!(
        execute(tmp.path(), OWNER, DB, &input, || Err(Error::InvalidInput(
            "stale".into()
        )))
        .is_err()
    );
    assert_eq!(snapshot(&db), orig);
    assert_eq!(version(&db), v);
}

#[test]
fn a_missing_row_remains_readable_during_a_write_and_competing_deletes_only_schedule_once() {
    use std::sync::{
        Barrier,
        atomic::{AtomicUsize, Ordering},
    };
    let tmp = tempfile::tempdir().unwrap();
    let mut db = fixture(tmp.path());
    let writer = db
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .unwrap();
    writer
        .execute(
            "UPDATE planned_dish SET sort_order=12 WHERE id='target'",
            [],
        )
        .unwrap();
    let missing = execute(
        tmp.path(),
        OWNER,
        DB,
        &json!({"op":"deletePlannedDish","id":"missing"}),
        || panic!("read-only miss"),
    )
    .unwrap();
    assert_eq!(missing, json!({"value":null,"changed":false}));
    writer.rollback().unwrap();
    let barrier = Barrier::new(2);
    let calls = AtomicUsize::new(0);
    let responses = std::thread::scope(|scope| {
        let once = || {
            barrier.wait();
            execute(
                tmp.path(),
                OWNER,
                DB,
                &json!({"op":"deletePlannedDish","id":"logged"}),
                || {
                    calls.fetch_add(1, Ordering::SeqCst);
                    Ok(())
                },
            )
            .unwrap()
        };
        let other = scope.spawn(once);
        let first = once();
        [first, other.join().unwrap()]
    });
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    assert_eq!(
        responses
            .iter()
            .filter(|v| v["value"]["id"] == "logged")
            .count(),
        1
    );
    assert_eq!(responses.iter().filter(|v| v["value"].is_null()).count(), 1);
}

#[test]
fn original_copy_and_replace_workflows_characterize_the_next_slice() {
    let tmp = tempfile::tempdir().unwrap();
    drop(fixture(tmp.path()));
    let out = oracle()
        .arg(tmp.path().join(format!("{DB}SQLite.db")))
        .arg("--copy-reference")
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
}

#[test]
#[ignore = "subprocess adapter for the Android repository comparison"]
fn dispatch_fixture_command() {
    let Ok(command) = std::env::var("MEAL_COPY_COMMAND") else {
        return;
    };
    let directory = std::env::var("MEAL_COPY_DIR").unwrap();
    let guards = Cell::new(0);
    let command = serde_json::from_str(&command).unwrap();
    let result =
        healthmate_capacitor::meal_log::execute(Path::new(&directory), OWNER, DB, &command, || {
            guards.set(guards.get() + 1);
            Ok(())
        });
    let reply = match result {
        Ok(result) => json!({"result": result, "guards": guards.get()}),
        Err(error) => json!({"error": error.to_string(), "guards": guards.get()}),
    };
    println!("REPLY {reply}");
}

#[test]
fn android_copy_and_replace_match_angular_after_every_operation() {
    let tmp = tempfile::tempdir().unwrap();
    drop(fixture(tmp.path()));
    let path = tmp.path().join(format!("{DB}SQLite.db"));
    let reference = tmp.path().join("oracle.db");
    std::fs::copy(&path, &reference).unwrap();
    let run = |path: &Path, mode: &str| -> Value {
        let out = oracle()
            .arg(path)
            .arg(mode)
            .env("MEAL_COPY_RUNNER", std::env::current_exe().unwrap())
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        serde_json::from_slice(&out.stdout).unwrap()
    };
    let original = run(&reference, "--copy-reference");
    let android = run(&path, "--copy-native");
    assert_eq!(
        original.as_array().unwrap().len(),
        android.as_array().unwrap().len()
    );
    for (reference, candidate) in original
        .as_array()
        .unwrap()
        .iter()
        .zip(android.as_array().unwrap())
    {
        assert_eq!(reference, candidate, "{}", reference["name"]);
    }
}

#[test]
fn concurrent_copies_into_an_empty_day_schedule_once_and_noops_do_not_wait_for_writers() {
    use healthmate_capacitor::meal_log;
    use std::sync::{
        Barrier,
        atomic::{AtomicUsize, Ordering},
    };
    let tmp = tempfile::tempdir().unwrap();
    let mut db = fixture(tmp.path());
    let command = json!({"op":"copyDayIntoEmpty","from":"2026-01-05","to":"2026-01-06"});
    let start = Barrier::new(2);
    let guards = AtomicUsize::new(0);
    let results = std::thread::scope(|scope| {
        let run = || {
            start.wait();
            meal_log::execute(tmp.path(), OWNER, DB, &command, || {
                guards.fetch_add(1, Ordering::SeqCst);
                Ok(())
            })
            .unwrap()
        };
        let second = scope.spawn(run);
        [run(), second.join().unwrap()]
    });
    assert_eq!(guards.load(Ordering::SeqCst), 1);
    assert!(results.contains(&json!({"value":5,"changed":true})));
    assert!(results.contains(&json!({"value":0,"changed":false})));
    let tx = db
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .unwrap();
    tx.execute("UPDATE planned_dish SET servings=2 WHERE id='first'", [])
        .unwrap();
    let no_change = meal_log::execute(tmp.path(), OWNER, DB, &command, || {
        panic!("occupied target")
    })
    .unwrap();
    assert_eq!(no_change, json!({"value":0,"changed":false}));
    tx.rollback().unwrap();
}
