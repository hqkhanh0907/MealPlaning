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
