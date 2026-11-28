use healthmate_capacitor::meal_plan::execute;
use healthmate_store::{DatabaseFlavor, Error, Result, meal_plan, open_account};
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
const SEED: &str = "
 INSERT INTO dish(id,name,type,source) VALUES('fixture-dish','Đậu','ingredient_based','custom');
 INSERT INTO day_plan(id,date,target_calories,target_protein,created_at,updated_at) VALUES
 ('fixture-day','not an ISO date',2050.5,77.25,'2001-01-01 11:22:33','2002-02-02 11:22:33');
 INSERT INTO meal_slot(id,day_plan_id,meal_type,position,created_at) VALUES
 ('fixture-slot','fixture-day','breakfast',0,'2001-01-01 11:22:33');
 INSERT INTO planned_dish(id,meal_slot_id,dish_id,servings,sort_order,created_at) VALUES
 ('fixture-entry','fixture-slot','fixture-dish',1.5,8,'2001-01-01 11:22:33');";
fn scalar<T: rusqlite::types::FromSql>(db: &Connection, sql: &str) -> T {
    db.query_row(sql, [], |r| r.get(0)).unwrap()
}
fn rows(db: &Connection, table: &str) -> Value {
    let mut st = db
        .prepare(&format!("SELECT * FROM {table} ORDER BY rowid"))
        .unwrap();
    let names = st.column_names().map(str::to_owned).collect::<Vec<_>>();
    let all = st
        .query_map([], |row| {
            let mut object = serde_json::Map::new();
            for (i, k) in names.iter().enumerate() {
                let value = match row.get_ref(i)? {
                    ValueRef::Integer(n) => json!(n),
                    ValueRef::Real(n) => json!(n),
                    ValueRef::Text(s) => json!(std::str::from_utf8(s).unwrap()),
                    ValueRef::Null => Value::Null,
                    _ => panic!("unexpected column"),
                };
                object.insert(k.to_string(), value);
            }
            Ok(Value::Object(object))
        })
        .unwrap()
        .collect::<rusqlite::Result<Vec<_>>>()
        .unwrap();
    json!(all)
}
fn create(date: &str) -> Value {
    json!({"op":"getOrCreateDay","date":date})
}
fn slot(slot: &str, dish: &str, servings: f64) -> Value {
    json!({"op":"addToSlot","slotId":slot,"dishId":dish,"servings":servings})
}
fn at(date: &str, meal: &str, dish: &str, servings: f64) -> Value {
    json!({"op":"addAtDate","date":date,"mealType":meal,"dishId":dish,"servings":servings})
}
fn steps() -> Vec<Value> {
    let dish = "fixture-dish";
    [
      ("existing partial date",create("not an ISO date"),""),
      ("fresh date",create("2026-11-29"),""),
      ("repeat fresh date",create("2026-11-29"),""),
      ("unusual date accepted",create("2026-02-30"),""),
      ("empty TEXT date",create(""),""),
      ("append after gap",slot("fixture-slot",dish,1.25),""),
      ("minimum servings",slot("fixture-slot",dish,0.1),""),
      ("maximum servings",slot("fixture-slot",dish,20.),""),
      ("bad slot",slot("absent",dish,1.),""),
      ("bad dish",slot("fixture-slot","absent",1.),""),
      ("bad serving",slot("fixture-slot",dish,0.),""),
      ("new date and meal",at("2026-12-01","snack",dish,1.5),""),
      ("duplicate dish makes distinct planned rows",at("2026-12-01","snack",dish,2.5),""),
      ("existing incomplete day stays incomplete",at("not an ISO date","lunch",dish,1.),""),
      ("new day survives bad dish",at("2026-12-02","lunch","absent",1.),""),
      ("new day survives invalid servings",at("2026-12-03","dinner",dish,20.5),""),
      ("new day survives invalid meal type",at("2026-12-04","brunch",dish,1.),""),
      ("slot creation failure",create("2026-12-05"),"CREATE TRIGGER reject_slot BEFORE INSERT ON meal_slot WHEN NEW.meal_type='lunch' BEGIN SELECT RAISE(ABORT,'slot fixture'); END"),
      ("ignored day insert",create("2026-12-06"),"DROP TRIGGER reject_slot; CREATE TRIGGER drop_day BEFORE INSERT ON day_plan BEGIN SELECT RAISE(IGNORE); END"),
      ("outer transaction rollback",json!({"op":"outerFailure","date":"2026-12-07","mealType":"lunch","dishId":dish,"servings":1}),"DROP TRIGGER drop_day"),
    ].into_iter().map(|(label,command,sql)|json!({ "label":label,"command":command,"sql":sql })).collect()
}

#[test]
fn returned_rows_and_commit_boundaries_match_both_angular_repositories() {
    let tmp = tempfile::tempdir().unwrap();
    let db = open_account(tmp.path(), OWNER, DatabaseFlavor::Production).unwrap();
    db.execute_batch(SEED).unwrap();
    drop(db);
    let file = tmp.path().join(format!("{DB}SQLite.db"));
    let old = tmp.path().join("angular.db");
    std::fs::copy(&file, &old).unwrap();
    let mut db = Connection::open(file).unwrap();
    let steps = steps();
    let mut native = Vec::new();
    for step in &steps {
        db.execute_batch(step["sql"].as_str().unwrap()).unwrap();
        let guards = Cell::new(0);
        let scheduled = Cell::new(0);
        let read_version = "SELECT change_version FROM sync_workspace WHERE id=1";
        let before: i64 = scalar(&db, read_version);
        let low: String = scalar(&db, "SELECT datetime('now')");
        let call = |cmd: &Value| -> Result<Value> {
            let result = execute(tmp.path(), OWNER, DB, cmd, || {
                guards.set(guards.get() + 1);
                Ok(())
            })?;
            if result["changed"] == true {
                scheduled.set(scheduled.get() + 1);
            }
            Ok(result["value"].clone())
        };
        let c = &step["command"];
        let result=(||->Result<Value>{
          match c["op"].as_str().unwrap(){
            "addAtDate"=>{
              let day=call(&create(c["date"].as_str().unwrap()))?;
              call(&json!({"op":"addToDayMeal","dayId":day["id"],"dishId":c["dishId"],"mealType":c["mealType"],"servings":c["servings"]}))
            }
            "outerFailure"=>{
               let tx=db.transaction()?;
               let (day,_)=meal_plan::get_or_create_day_in(&tx,c["date"].as_str().unwrap(),||{guards.set(guards.get()+1);Ok(())})?;
               meal_plan::add_to_day_meal_in(&tx,day["id"].as_str().unwrap(),c["mealType"].as_str().unwrap(),c["dishId"].as_str().unwrap(),1.,||Ok(()))?;
               tx.rollback()?;Err(Error::InvalidInput("late fixture".into()))
            }
            _=>call(c),
          }
        })().unwrap_or_else(|e|{let s=e.to_string();json!({"error":if s.to_lowercase().contains("constraint failed") {"constraint"}else{&s}})});
        native.push(json!({"state":{"days":rows(&db,"day_plan"),"slots":rows(&db,"meal_slot"),"dishes":rows(&db,"planned_dish")},"result":result,"low":low,"high":scalar::<String>(&db,"SELECT datetime('now')"),"delta":scalar::<i64>(&db,read_version)-before,"guards":guards.get(),"scheduled":scheduled.get()}));
    }
    let script = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../src/app/core/account/meal-plan.oracle.cjs");
    let mut child = Command::new("node")
        .arg(script)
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
        .write_all(&serde_json::to_vec(&json!({"steps":steps,"native":native})).unwrap())
        .unwrap();
    let out = child.wait_with_output().unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
}

#[test]
fn simultaneous_opens_share_one_day_and_simultaneous_appends_have_distinct_positions() {
    use std::sync::{
        Barrier,
        atomic::{AtomicUsize, Ordering},
    };
    let tmp = tempfile::tempdir().unwrap();
    let db = open_account(tmp.path(), OWNER, DatabaseFlavor::Production).unwrap();
    db.execute_batch(SEED).unwrap();
    let guards = AtomicUsize::new(0);
    let pair = |cmd: Value| {
        let start = Barrier::new(2);
        std::thread::scope(|scope| {
            let once = || {
                start.wait();
                execute(tmp.path(), OWNER, DB, &cmd, || {
                    guards.fetch_add(1, Ordering::SeqCst);
                    Ok(())
                })
                .unwrap()
            };
            let left = scope.spawn(once);
            let right = once();
            [left.join().unwrap(), right]
        })
    };
    let days = pair(create("2026-12-12"));
    assert_eq!(days[0]["value"], days[1]["value"]);
    assert_ne!(days[0]["changed"], days[1]["changed"]);
    assert_eq!(guards.load(Ordering::SeqCst), 1);
    let day_id = days[0]["value"]["id"].as_str().unwrap();
    assert_eq!(
        db.query_row(
            "SELECT count(*) FROM meal_slot WHERE day_plan_id=?1",
            [day_id],
            |r| r.get::<_, i64>(0)
        )
        .unwrap(),
        4
    );
    let plans = pair(
        json!({"op":"addToDayMeal","dayId":day_id,"mealType":"lunch","dishId":"fixture-dish","servings":1.25}),
    );
    assert_ne!(plans[0]["value"]["id"], plans[1]["value"]["id"]);
    let mut orders = plans.map(|p| p["value"]["sort_order"].as_i64().unwrap());
    orders.sort();
    assert_eq!(orders, [0, 1]);
    assert_eq!(guards.load(Ordering::SeqCst), 3);
}

#[test]
fn losing_authorization_does_not_publish_a_day_or_create_another_account_file() {
    let tmp = tempfile::tempdir().unwrap();
    let command = create("2026-12-14");
    assert!(execute(tmp.path(), OWNER, DB, &command, || panic!("no DB")).is_err());
    let db = open_account(tmp.path(), OWNER, DatabaseFlavor::Production).unwrap();
    assert!(
        execute(tmp.path(), "bbbbbbbbbbbbbbb", DB, &command, || panic!(
            "owner mismatch"
        ))
        .is_err()
    );
    assert!(
        execute(tmp.path(), OWNER, DB, &command, || Err(
            Error::InvalidInput("access changed".into())
        ))
        .is_err()
    );
    assert_eq!(scalar::<i64>(&db, "SELECT count(*) FROM day_plan"), 0);
    assert_eq!(
        scalar::<i64>(&db, "SELECT change_version FROM sync_workspace"),
        0
    );
    db.pragma_update(None, "user_version", 12).unwrap();
    assert!(execute(tmp.path(), OWNER, DB, &command, || panic!("wrong schema")).is_err());
}

#[test]
fn a_committed_day_is_readable_while_another_connection_writes_in_wal_mode() {
    let tmp = tempfile::tempdir().unwrap();
    let mut writer = open_account(tmp.path(), OWNER, DatabaseFlavor::Production).unwrap();
    writer.execute_batch(SEED).unwrap();
    let pending = writer
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .unwrap();
    pending
        .execute(
            "UPDATE day_plan SET target_protein=100 WHERE id='fixture-day'",
            [],
        )
        .unwrap();
    let script = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../src/app/core/account/meal-plan.oracle.cjs");
    let old = Command::new("node")
        .arg(script)
        .arg(tmp.path().join(format!("{DB}SQLite.db")))
        .args(["--read-day", "not an ISO date"])
        .output()
        .unwrap();
    assert!(
        old.status.success(),
        "{}",
        String::from_utf8_lossy(&old.stderr)
    );
    let reference: Value = serde_json::from_slice(&old.stdout).unwrap();
    assert_eq!(reference["guards"], 0);
    assert_eq!(reference["scheduled"], 0);
    assert_eq!(reference["value"]["target_protein"], 77.25);
    let result = execute(tmp.path(), OWNER, DB, &create("not an ISO date"), || {
        panic!("existing day must not enqueue")
    })
    .unwrap();
    assert_eq!(result["changed"], false);
    assert_eq!(result["value"]["target_protein"], 77.25);
    pending.rollback().unwrap();
}
