use healthmate_capacitor::seed_data::execute;
use healthmate_store::{DatabaseFlavor, open_account};
use rusqlite::Connection;
use serde_json::{Value, json};
use std::{cell::Cell, path::Path};
use tempfile::tempdir;

const OWNER: &str = "aaaaaaaaaaaaaaa";
const DATABASE: &str = "healthmate_aaaaaaaaaaaaaaa";
const CHICKEN: &str = "7c4e8b1a-0002-4000-8000-000000000101";
fn counter(db: &Connection) -> i64 {
    db.query_row(
        "SELECT change_version FROM sync_workspace WHERE id=1",
        [],
        |r| r.get(0),
    )
    .unwrap()
}
fn run(dir: &Path, guard: &Cell<usize>) -> Value {
    execute(
        dir,
        OWNER,
        DATABASE,
        &json!({"op":"seedFoodCatalog"}),
        || {
            guard.set(guard.get() + 1);
            Ok(())
        },
    )
    .unwrap()
}
#[test]
fn first_start_reopen_and_manual_correction_keep_distinct_counts_and_scheduling() {
    let tmp = tempdir().unwrap();
    let conn = open_account(tmp.path(), OWNER, DatabaseFlavor::Production).unwrap();
    let guard = Cell::new(0);
    let before = counter(&conn);
    assert_eq!(
        run(tmp.path(), &guard),
        json!({"value":{"ingredients":47,"dishes":20},"changed":true})
    );
    let seeded = counter(&conn);
    assert!(seeded > before);
    assert_eq!(guard.get(), 1);
    assert_eq!(
        run(tmp.path(), &guard),
        json!({"value":{"ingredients":0,"dishes":0},"changed":false})
    );
    assert_eq!(guard.get(), 1);
    assert_eq!(counter(&conn), seeded);
    conn.execute(
        "UPDATE ingredient SET name='Món đã sửa',updated_at='2026-11-28 00:00:01' WHERE id=?",
        [CHICKEN],
    )
    .unwrap();
    conn.execute(
        "UPDATE seed_artifact SET seed_version='1.1.0',fingerprint_hash='test' WHERE artifact_id=?",
        [CHICKEN],
    )
    .unwrap();
    let modified = counter(&conn);
    assert_eq!(
        run(tmp.path(), &guard),
        json!({"value":{"ingredients":0,"dishes":0},"changed":true})
    );
    assert_eq!(guard.get(), 2);
    assert_eq!(counter(&conn), modified + 1);
    let name: String = conn
        .query_row("SELECT name FROM ingredient WHERE id=?", [CHICKEN], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(name, "Món đã sửa");
    assert_eq!(run(tmp.path(), &guard)["changed"], false);
    assert_eq!(guard.get(), 2);
}
#[test]
fn guards_before_first_write_roll_back_on_error_and_never_create_an_unbound_database() {
    let tmp = tempdir().unwrap();
    let cmd = json!({"op":"seedFoodCatalog"});
    assert!(execute(tmp.path(), OWNER, DATABASE, &cmd, || panic!("no guard")).is_err());
    assert_eq!(std::fs::read_dir(tmp.path()).unwrap().count(), 0);
    let db = open_account(tmp.path(), OWNER, DatabaseFlavor::Production).unwrap();
    assert!(
        execute(tmp.path(), "bbbbbbbbbbbbbbb", DATABASE, &cmd, || panic!(
            "wrong owner"
        ))
        .is_err()
    );
    assert!(
        execute(
            tmp.path(),
            OWNER,
            DATABASE,
            &json!({"op":"other"}),
            || panic!("unexpected op")
        )
        .is_err()
    );
    let ver = counter(&db);
    assert!(
        execute(tmp.path(), OWNER, DATABASE, &cmd, || Err(
            healthmate_store::Error::InvalidInput("fixture".into())
        ))
        .is_err()
    );
    assert_eq!(counter(&db), ver);
    db.execute("CREATE TRIGGER abort_seed BEFORE INSERT ON dish BEGIN SELECT RAISE(ABORT,'seed fixture'); END",[]).unwrap();
    assert!(execute(tmp.path(), OWNER, DATABASE, &cmd, || Ok(())).is_err());
    assert_eq!(counter(&db), ver);
    assert_eq!(
        db.query_row("SELECT COUNT(*) FROM ingredient", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        0
    );
    db.pragma_update(None, "user_version", 12).unwrap();
    assert!(execute(tmp.path(), OWNER, DATABASE, &cmd, || panic!("wrong schema")).is_err());
}

#[test]
fn concurrent_first_starts_commit_the_catalogue_once() {
    use std::sync::{
        Arc, Barrier,
        atomic::{AtomicUsize, Ordering},
    };
    let root = tempdir().unwrap();
    drop(open_account(root.path(), OWNER, DatabaseFlavor::Production).unwrap());
    let barrier = Arc::new(Barrier::new(2));
    let guards = AtomicUsize::new(0);
    let mut values = std::thread::scope(|scope| {
        let mut handles = vec![];
        for _ in 0..2 {
            let barrier = barrier.clone();
            let guards = &guards;
            let path = root.path();
            handles.push(scope.spawn(move || {
                barrier.wait();
                execute(
                    path,
                    OWNER,
                    DATABASE,
                    &json!({"op":"seedFoodCatalog"}),
                    || {
                        guards.fetch_add(1, Ordering::SeqCst);
                        Ok(())
                    },
                )
                .unwrap()
            }));
        }
        handles
            .into_iter()
            .map(|h| h.join().unwrap())
            .collect::<Vec<_>>()
    });
    values.sort_by_key(|r| r["changed"].as_bool().unwrap());
    assert_eq!(values[0]["value"], json!({"ingredients":0,"dishes":0}));
    assert_eq!(values[1]["value"], json!({"ingredients":47,"dishes":20}));
    assert_eq!(guards.load(Ordering::SeqCst), 1);
}

#[test]
#[ignore = "runs the current Angular SeedLoader and three bundled seed assets with Node"]
fn each_row_fingerprint_and_change_version_matches_angular() {
    use std::{
        io::Write,
        process::{Command, Stdio},
    };
    let files = tempdir().unwrap();
    let reference = tempdir().unwrap();
    let db = open_account(files.path(), OWNER, DatabaseFlavor::Production).unwrap();
    drop(open_account(reference.path(), OWNER, DatabaseFlavor::Production).unwrap());
    let marked="UPDATE ingredient SET name='Mẫu được sửa',updated_at='2026-11-22 08:00:00' WHERE id='c0114c01-0001-4000-8000-000000000001';
   UPDATE seed_artifact SET seed_version='1.2.0', fingerprint_hash='fixture' WHERE artifact_id='c0114c01-0001-4000-8000-000000000001';
   UPDATE dish SET name='Món đã sửa',servings=3 WHERE id='7c4e8b1a-0003-4000-8000-000000000001';";
    let old="UPDATE ingredient SET name='ức gà',calories=165,protein=31,carbs=0,fat=3.6,fiber=0 WHERE id='7c4e8b1a-0002-4000-8000-000000000101';
   UPDATE seed_artifact SET seed_version='1.1.0' WHERE artifact_id='7c4e8b1a-0002-4000-8000-000000000101';
   UPDATE ingredient SET calories=29.17,protein=4.25,carbs=3,fat=0,fiber=0 WHERE id='7c4e8b1a-0002-4000-8000-000000000001';
   UPDATE seed_artifact SET seed_version='1.2.0' WHERE artifact_id='7c4e8b1a-0002-4000-8000-000000000001';
   UPDATE seed_artifact SET seed_version='1.2.0' WHERE artifact_id='7c4e8b1a-0003-4000-8000-000000000001';";
    let mut steps = vec![];
    let mut revision = 0;
    for (label, setup, expected) in [
        ("first", "", json!({"ingredients":47,"dishes":20})),
        ("repeat", "", json!({"ingredients":0,"dishes":0})),
        (
            "manual and tracker only",
            marked,
            json!({"ingredients":0,"dishes":0}),
        ),
        (
            "known source corrections",
            old,
            json!({"ingredients":2,"dishes":0}),
        ),
        ("after corrections", "", json!({"ingredients":0,"dishes":0})),
    ] {
        db.execute_batch(setup).unwrap();
        let guard = Cell::new(0);
        let output = run(files.path(), &guard);
        assert_eq!(output["value"], expected, "{label}");
        if expected["ingredients"] != 0 || expected["dishes"] != 0 {
            revision += 1;
        }
        let snapshot = files.path().join(format!("step-{}.sqlite", steps.len()));
        db.execute("VACUUM INTO ?1", [snapshot.to_str().unwrap()])
            .unwrap();
        steps.push(json!({"label":label,"setup":setup,"counts":output["value"],"revision":revision,"guard":guard.get()==1,"snapshot":snapshot}));
    }
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap();
    let sql = healthmate_store::account_path(reference.path(), OWNER, DatabaseFlavor::Production)
        .unwrap();
    let mut child = Command::new("node")
        .arg(root.join("src/app/core/services/seed/seed-data.oracle.cjs"))
        .arg(sql)
        .stdin(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(serde_json::to_string(&steps).unwrap().as_bytes())
        .unwrap();
    assert!(child.wait().unwrap().success());
}
