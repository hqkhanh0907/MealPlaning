use healthmate_capacitor::meal_log::execute;
use healthmate_store::{DatabaseFlavor, Error, open_account};
use rusqlite::{Connection, OptionalExtension};
use serde_json::{Value, json};
use std::{
    cell::Cell,
    io::Write,
    path::Path,
    process::{Command, Stdio},
};

const OWNER: &str = "aaaaaaaaaaaaaaa";
const DATABASE: &str = "healthmate_aaaaaaaaaaaaaaa";
const OLD: &str = "2001-02-03 04:05:06";

fn database(directory: &Path) -> Connection {
    let db = open_account(directory, OWNER, DatabaseFlavor::Production).unwrap();
    db.execute_batch(
        "INSERT INTO ingredient(id,name,category,calories,protein,carbs,fat,fiber)
         VALUES('i','Đậu','Khác',250,20,35,5,7.5);
         INSERT INTO dish(id,name,type,source,servings) VALUES('d','Món đậu','ingredient_based','custom',2);
         INSERT INTO dish_ingredient(id,dish_id,ingredient_id,gram_weight,sort_order) VALUES('di','d','i',75,0);
         INSERT INTO day_plan(id,date,target_calories,target_protein) VALUES('day','2026-11-28',2000,100);
         INSERT INTO meal_slot(id,day_plan_id,meal_type,position) VALUES('slot','day','lunch',1);
         INSERT INTO planned_dish(id,meal_slot_id,dish_id,servings,created_at) VALUES('meal','slot','d',1.5,'2001-02-03 04:05:06');",
    ).unwrap();
    db
}

fn row(db: &Connection, id: &str) -> Option<Value> {
    let mut statement = db
        .prepare("SELECT * FROM planned_dish WHERE id=?1")
        .unwrap();
    let names = statement
        .column_names()
        .map(str::to_owned)
        .collect::<Vec<_>>();
    statement
        .query_row([id], |r| {
            let mut object = serde_json::Map::new();
            for (i, name) in names.iter().enumerate() {
                use rusqlite::types::ValueRef;
                let v = match r.get_ref(i)? {
                    ValueRef::Null => Value::Null,
                    ValueRef::Text(s) => json!(std::str::from_utf8(s).unwrap()),
                    ValueRef::Integer(n) => json!(n),
                    ValueRef::Real(n) if n.fract() == 0.0 => json!(n as i64),
                    ValueRef::Real(n) => json!(n),
                    ValueRef::Blob(_) => panic!("No binary meal columns"),
                };
                object.insert(name.clone(), v);
            }
            Ok(Value::Object(object))
        })
        .optional()
        .unwrap()
}
fn scalar<T: rusqlite::types::FromSql>(db: &Connection, sql: &str) -> T {
    db.query_row(sql, [], |r| r.get(0)).unwrap()
}
fn version(db: &Connection) -> i64 {
    scalar(db, "SELECT change_version FROM sync_workspace WHERE id=1")
}

fn steps() -> Vec<Value> {
    let mut cases = Vec::new();
    let mark = json!({"op":"markCompleted","id":"meal"});
    let unmark = json!({"op":"unmarkCompleted","id":"meal"});
    let edit = |n: f64| json!({"op":"editServings","id":"meal","servings":n});
    for (label, command, sql) in [
        ("planned edit", edit(1.25), ""),
        (
            "mark missing",
            json!({"op":"markCompleted","id":"missing"}),
            "",
        ),
        (
            "edit missing",
            json!({"op":"editServings","id":"missing","servings":2}),
            "",
        ),
        (
            "unmark missing",
            json!({"op":"unmarkCompleted","id":"missing"}),
            "",
        ),
        ("mark", mark.clone(), ""),
        (
            "recipe changes after log",
            mark.clone(),
            "UPDATE ingredient SET calories=388,protein=32,carbs=24,fat=8,fiber=10 WHERE id='i'",
        ),
        (
            "historical timestamp",
            edit(2.5),
            "UPDATE planned_dish SET completed_at='2001-02-03 04:05:06' WHERE id='meal'",
        ),
        ("same logged servings", edit(2.5), ""),
        ("logged out of range", edit(20.1), ""),
        ("unmark", unmark.clone(), ""),
        ("already unmarked", unmark, ""),
        ("planned zero", edit(0.0), ""),
        ("lowest servings", edit(0.1), ""),
        ("highest servings", edit(20.0), ""),
        (
            "sql rollback",
            mark.clone(),
            "CREATE TRIGGER reject_meal BEFORE UPDATE ON planned_dish BEGIN SELECT RAISE(ABORT,'fixture rollback'); END",
        ),
        (
            "empty recipe",
            mark.clone(),
            "DROP TRIGGER reject_meal; DELETE FROM dish_ingredient",
        ),
        (
            "absent recipe",
            mark,
            "UPDATE planned_dish SET is_completed=0, calories=NULL,protein=NULL,carbs=NULL,fat=NULL,fiber=NULL,completed_at=NULL; PRAGMA foreign_keys=OFF; DELETE FROM dish WHERE id='d'; PRAGMA foreign_keys=ON",
        ),
    ] {
        cases.push(json!({"label":label,"command":command,"sql":sql}));
    }
    cases
}

#[test]
fn meal_mutations_match_angular_columns_guards_and_workspace_changes() {
    let root = tempfile::tempdir().unwrap();
    drop(database(root.path()));
    let file = root.path().join(format!("{DATABASE}SQLite.db"));
    let legacy = root.path().join("angular.db");
    std::fs::copy(&file, &legacy).unwrap();
    let oracle = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../src/app/core/account/meal-log.oracle.cjs");
    let cases = steps();
    let mut node = Command::new("node")
        .arg(oracle)
        .arg(legacy)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    node.stdin
        .take()
        .unwrap()
        .write_all(&serde_json::to_vec(&cases).unwrap())
        .unwrap();
    let out = node.wait_with_output().unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let expected: Vec<Value> = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(expected.len(), cases.len());
    let db = Connection::open(file).unwrap();
    for (step, expected) in cases.iter().zip(expected) {
        let command = &step["command"];
        let id = command["id"].as_str().unwrap();
        db.execute_batch(step["sql"].as_str().unwrap()).unwrap();
        let previous = row(&db, id);
        let before = version(&db);
        let start: String = scalar(&db, "SELECT datetime('now')");
        let guards = Cell::new(0);
        let reply = execute(root.path(), OWNER, DATABASE, command, || {
            guards.set(guards.get() + 1);
            Ok(())
        });
        let (error, scheduled) = match reply {
            Ok(v) => {
                assert_eq!(
                    v,
                    json!({"value":null,"changed":expected["scheduled"]==1}),
                    "{step}"
                );
                (Value::Null, i64::from(v["changed"] == true))
            }
            Err(e) => {
                let message = e.to_string();
                (
                    json!(if message.contains("constraint failed") {
                        "constraint"
                    } else {
                        &message
                    }),
                    0,
                )
            }
        };
        let mut current = row(&db, id);
        if let Some(item) = current.as_mut()
            && let Some(stamp) = item["completed_at"].as_str()
            && stamp != OLD
        {
            if let Some(prior) = previous.as_ref().and_then(|r| r["completed_at"].as_str()) {
                assert_eq!(stamp, prior);
            } else {
                let end: String = scalar(&db, "SELECT datetime('now')");
                assert!((start.as_str()..=end.as_str()).contains(&stamp));
            }
            item["completed_at"] = json!("sqlite-now");
        }
        let actual = json!({"row":current,"delta":version(&db)-before,"guards":guards.get(),"scheduled":scheduled,"error":error});
        assert_eq!(actual, expected, "{}", step["label"]);
    }
}

#[test]
fn bad_binding_schema_and_guard_never_commit_a_meal() {
    let root = tempfile::tempdir().unwrap();
    let command = json!({"op":"markCompleted","id":"meal"});
    assert!(
        execute(root.path(), OWNER, DATABASE, &command, || panic!(
            "missing database"
        ))
        .is_err()
    );
    assert_eq!(std::fs::read_dir(root.path()).unwrap().count(), 0);
    let db = database(root.path());
    let before = version(&db);
    let initial = row(&db, "meal");
    assert!(
        execute(
            root.path(),
            "bbbbbbbbbbbbbbb",
            DATABASE,
            &command,
            || panic!("wrong owner")
        )
        .is_err()
    );
    assert!(
        execute(root.path(), OWNER, DATABASE, &command, || Err(
            Error::InvalidInput("fixture guard".into())
        ))
        .is_err()
    );
    db.pragma_update(None, "user_version", 12).unwrap();
    assert!(
        execute(root.path(), OWNER, DATABASE, &command, || panic!(
            "wrong schema"
        ))
        .is_err()
    );
    assert_eq!(initial, row(&db, "meal"));
    assert_eq!(before, version(&db));
}

#[test]
fn concurrent_marks_snapshot_once_and_only_one_enqueues_a_write() {
    use std::sync::{
        Barrier,
        atomic::{AtomicUsize, Ordering},
    };
    let root = tempfile::tempdir().unwrap();
    let db = database(root.path());
    let before = version(&db);
    let start = Barrier::new(2);
    let guards = AtomicUsize::new(0);
    let changed = std::thread::scope(|scope| {
        let run = || {
            start.wait();
            execute(
                root.path(),
                OWNER,
                DATABASE,
                &json!({"op":"markCompleted","id":"meal"}),
                || {
                    guards.fetch_add(1, Ordering::SeqCst);
                    Ok(())
                },
            )
            .unwrap()["changed"]
                .as_bool()
                .unwrap()
        };
        let one = scope.spawn(run);
        let other = run();
        [one.join().unwrap(), other]
    });
    assert_eq!(changed.iter().filter(|done| **done).count(), 1);
    assert_eq!(guards.load(Ordering::SeqCst), 1);
    assert_eq!(version(&db), before + 1);
}

#[test]
fn a_late_failure_in_an_outer_transaction_discards_the_pending_snapshot() {
    use healthmate_store::meals::{MealLogAction, log_in};
    let root = tempfile::tempdir().unwrap();
    let mut db = database(root.path());
    let before = version(&db);
    let tx = db.transaction().unwrap();
    tx.execute(
        "INSERT INTO planned_dish(id,meal_slot_id,dish_id,servings) VALUES('draft','slot','d',1)",
        [],
    )
    .unwrap();
    assert!(log_in(&tx, "draft", MealLogAction::MarkCompleted, || Ok(())).unwrap());
    assert!(row(&tx, "draft").unwrap()["calories"].as_f64().unwrap() > 0.);
    assert!(
        tx.execute("UPDATE planned_dish SET servings=0 WHERE id='draft'", [])
            .is_err()
    );
    tx.rollback().unwrap();
    assert!(row(&db, "draft").is_none());
    assert_eq!(version(&db), before);
}
