use healthmate_capacitor::workspace_outbox::{Preparation, PrepareError, prepare};
use healthmate_store::{DatabaseFlavor, account_path, open_account, workspace_outbox::OutboxError};
use serde_json::{Value, json};
use std::path::Path;

const A: &str = "aaaaaaaaaaaaaaa";
const B: &str = "bbbbbbbbbbbbbbb";
fn wire(v: &Value) -> Result<String, OutboxError> {
    Ok(v.to_string())
}
fn name(owner: &str) -> String {
    format!("healthmate_{owner}")
}
fn upload(dir: &Path, owner: &str, db: &str) -> Result<Option<(String, i64)>, PrepareError> {
    Ok(prepare(dir, owner, db, Preparation::Upload, wire)?.map(|p| (p.raw, p.version)))
}

#[test]
fn only_the_captured_owner_and_flavor_can_prepare_and_missing_files_are_never_created() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let an = open_account(root, A, DatabaseFlavor::Production).unwrap();
    let binh = open_account(root, B, DatabaseFlavor::Production).unwrap();
    let dev = open_account(root, A, DatabaseFlavor::Development).unwrap();
    for (db, weight) in [(&an, 55.), (&binh, 77.), (&dev, 66.)] {
        db.execute(
            "INSERT INTO weight_log(id,weight_kg,date) VALUES('measure',?1,'2026-11-28')",
            [weight],
        )
        .unwrap();
    }
    assert_eq!(upload(root, A, &name(B)), Err(PrepareError::Owner));
    assert_eq!(
        upload(root, "bad-owner", "healthmate_bad-owner"),
        Err(PrepareError::Owner)
    );
    let missing = "ccccccccccccccc";
    assert_eq!(
        upload(root, missing, &name(missing)),
        Err(PrepareError::NotReady)
    );
    assert!(
        !account_path(root, missing, DatabaseFlavor::Production)
            .unwrap()
            .exists()
    );
    for (owner, db, expected) in [
        (A, name(A), 55.),
        (A, format!("healthmate_dev_{A}"), 66.),
        (B, name(B), 77.),
    ] {
        let (body, _) = upload(root, owner, &db).unwrap().unwrap();
        let req: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(
            req["snapshot"]["tables"]["weight_log"][0]["weight_kg"].as_f64(),
            Some(expected)
        );
    }
    let first = upload(root, A, &name(A)).unwrap().unwrap();
    let id = serde_json::from_str::<Value>(&first.0).unwrap()["operationId"]
        .as_str()
        .unwrap()
        .to_string();
    assert_eq!(
        prepare(
            root,
            B,
            &name(A),
            Preparation::Resolution {
                operation_id: &id,
                revision: 9,
                choices: &json!({"amount":"local"})
            },
            wire
        )
        .err(),
        Some(PrepareError::Owner)
    );
    assert_eq!(upload(root, A, &name(A)).unwrap().unwrap(), first);
    binh.pragma_update(None, "user_version", 12).unwrap();
    assert_eq!(upload(root, B, &name(B)), Err(PrepareError::NotReady));
}
#[test]
fn two_preparers_publish_the_same_frozen_body_and_version() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let db = open_account(root, A, DatabaseFlavor::Production).unwrap();
    db.execute("UPDATE sync_workspace SET revision=3,change_version=5", [])
        .unwrap();
    let b = std::sync::Barrier::new(3);
    let results = std::thread::scope(|s| {
        let work = || {
            b.wait();
            upload(root, A, &name(A)).unwrap().unwrap()
        };
        let x = s.spawn(work);
        let y = s.spawn(work);
        b.wait();
        [x.join().unwrap(), y.join().unwrap()]
    });
    assert_eq!(results[0], results[1]);
    assert_eq!(results[0].1, 5);
    let frozen = results[0].0.clone();
    db.execute("UPDATE sync_workspace SET change_version=6", [])
        .unwrap();
    drop(db);
    assert_eq!(upload(root, A, &name(A)).unwrap().unwrap().0, frozen);
}

#[test]
fn retaining_the_local_revision_rechecks_sqlite_after_a_concurrent_commit() {
    use healthmate_capacitor::workspace_outbox::keep_local;
    use rusqlite::TransactionBehavior;
    use std::sync::mpsc;
    let tmp = tempfile::tempdir().unwrap();
    let directory = tmp.path();
    let mut db = open_account(directory, A, DatabaseFlavor::Production).unwrap();
    let other = open_account(directory, B, DatabaseFlavor::Production).unwrap();
    db.execute("UPDATE sync_workspace SET revision=3,change_version=4,clean_version=2,pending='{}',pending_version=4", []).unwrap();
    let validate = |raw: &str| {
        serde_json::from_str::<serde_json::Map<String, Value>>(raw)
            .map(|_| ())
            .map_err(OutboxError::from)
    };
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .unwrap();
    tx.execute("UPDATE sync_workspace SET change_version=5", [])
        .unwrap();
    let (started, wait) = mpsc::channel();
    std::thread::scope(|scope| {
        let worker = scope.spawn(move || {
            started.send(()).unwrap();
            keep_local(directory, A, &name(A), 8, 3, 4, validate)
        });
        wait.recv().unwrap();
        tx.commit().unwrap();
        assert_eq!(worker.join().unwrap(), Err(PrepareError::Changed));
    });
    assert_eq!(
        keep_local(directory, A, &name(B), 8, 3, 5, validate),
        Err(PrepareError::Owner)
    );
    let unknown = "ccccccccccccccc";
    assert_eq!(
        keep_local(directory, unknown, &name(unknown), 8, 3, 5, validate),
        Err(PrepareError::NotReady)
    );
    assert!(
        !account_path(directory, unknown, DatabaseFlavor::Production)
            .unwrap()
            .exists()
    );
    let present: Option<String> = db
        .query_row("SELECT pending FROM sync_workspace WHERE id=1", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(present.as_deref(), Some("{}"));
    assert_eq!(
        other
            .query_row("SELECT revision FROM sync_workspace WHERE id=1", [], |r| {
                r.get::<_, i64>(0)
            })
            .unwrap(),
        0
    );
    keep_local(directory, A, &name(A), 8, 3, 5, validate).unwrap();
    let after = db.query_row("SELECT revision,change_version,clean_version,pending IS NULL,pending_version IS NULL FROM sync_workspace WHERE id=1", [], |r| Ok((r.get::<_,i64>(0)?,r.get::<_,i64>(1)?,r.get::<_,i64>(2)?,r.get::<_,bool>(3)?,r.get::<_,bool>(4)?))).unwrap();
    assert_eq!(after, (8, 5, 2, true, true));
}
