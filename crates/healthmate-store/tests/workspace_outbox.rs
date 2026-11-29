use healthmate_store::{
    DatabaseFlavor, open_account,
    workspace_outbox::{self, OutboxError},
};
use serde_json::{Value, json};
fn wire(value: &Value) -> Result<String, OutboxError> {
    Ok(serde_json::to_string(value).unwrap())
}

#[test]
fn freezes_one_request_then_reuses_exact_bytes_even_after_later_edits() {
    let dir = tempfile::tempdir().unwrap();
    let mut db = open_account(dir.path(), "aaaaaaaaaaaaaaa", DatabaseFlavor::Production).unwrap();
    assert!(
        workspace_outbox::prepare(&mut db, workspace_outbox::PendingVersion::Required, wire)
            .unwrap()
            .is_none()
    );
    db.execute(
        "INSERT INTO weight_log(id,weight_kg,date) VALUES('b',72.5,'2026-11-28')",
        [],
    )
    .unwrap();
    let first =
        workspace_outbox::prepare(&mut db, workspace_outbox::PendingVersion::Required, wire)
            .unwrap()
            .unwrap();
    assert_eq!(
        first.request["snapshot"]["tables"]["weight_log"][0]["weight_kg"],
        72.5
    );
    let frozen = first.raw.clone();
    let version = first.version;
    let op = first.id().unwrap().to_owned();
    db.execute(
        "INSERT INTO weight_log(id,weight_kg,date) VALUES('a',70,'2026-11-29')",
        [],
    )
    .unwrap();
    drop(db);
    let mut db = open_account(dir.path(), "aaaaaaaaaaaaaaa", DatabaseFlavor::Production).unwrap();
    let again =
        workspace_outbox::prepare(&mut db, workspace_outbox::PendingVersion::Required, |_| {
            panic!("must not encode again")
        })
        .unwrap()
        .unwrap();
    assert_eq!(
        (again.id().unwrap(), again.raw.as_str(), again.version),
        (op.as_str(), frozen.as_str(), version)
    );
    workspace_outbox::prepare_resolution(
        &mut db,
        "wrong",
        12,
        &json!({"foo":"local"}),
        workspace_outbox::PendingVersion::Required,
        |_| panic!("stale request cannot encode"),
    )
    .unwrap();
    assert_eq!(
        workspace_outbox::state(&db).unwrap().pending.unwrap().raw,
        frozen
    );
    workspace_outbox::prepare_resolution(
        &mut db,
        &op,
        12,
        &json!({"foo":"local"}),
        workspace_outbox::PendingVersion::Required,
        wire,
    )
    .unwrap();
    let rebased = workspace_outbox::state(&db).unwrap().pending.unwrap();
    assert_ne!(rebased.id().unwrap(), op);
    assert!(rebased.request.get("resolution").is_none());
    assert_eq!(rebased.request["baseRevision"], 0);
    assert_eq!(
        rebased.request["snapshot"]["tables"]["weight_log"][0]["id"],
        "a"
    );
    workspace_outbox::prepare_resolution(
        &mut db,
        rebased.id().unwrap(),
        13,
        &json!({"row":"server"}),
        workspace_outbox::PendingVersion::Required,
        wire,
    )
    .unwrap();
    let resolved = workspace_outbox::state(&db).unwrap().pending.unwrap();
    assert_eq!(
        resolved.request["resolution"],
        json!({"revision":13,"choices":{"row":"server"}})
    );
    assert_ne!(resolved.id().unwrap(), rebased.id().unwrap());
    assert_eq!(resolved.request["snapshot"], rebased.request["snapshot"]);
}

#[test]
fn rejection_during_encoding_cannot_publish_a_partial_outbox() {
    let dir = tempfile::tempdir().unwrap();
    let mut db = open_account(dir.path(), "bbbbbbbbbbbbbbb", DatabaseFlavor::Development).unwrap();
    db.execute("UPDATE sync_workspace SET revision=3,change_version=2", [])
        .unwrap();
    assert!(
        workspace_outbox::prepare(
            &mut db,
            workspace_outbox::PendingVersion::Required,
            |_| Err(OutboxError::InvalidData)
        )
        .is_err()
    );
    let s = workspace_outbox::state(&db).unwrap();
    assert!(s.pending.is_none());
    assert_eq!((s.revision, s.change, s.clean), (3, 2, 0));
    let p = workspace_outbox::prepare(&mut db, workspace_outbox::PendingVersion::Required, wire)
        .unwrap()
        .unwrap();
    assert!(
        workspace_outbox::prepare_resolution(
            &mut db,
            p.id().unwrap(),
            4,
            &json!({}),
            workspace_outbox::PendingVersion::Required,
            |_| Err(OutboxError::InvalidData)
        )
        .is_err()
    );
    assert_eq!(
        workspace_outbox::state(&db).unwrap().pending.unwrap().raw,
        p.raw
    );
}

#[test]
fn keeping_the_local_copy_preserves_the_rust_clients_pending_validation() {
    use healthmate_store::workspace_outbox::{PendingVersion, keep_local};
    let directory = tempfile::tempdir().unwrap();
    let mut db = healthmate_store::open_account(
        directory.path(),
        "aaaaaaaaaaaaaaa",
        healthmate_store::DatabaseFlavor::Production,
    )
    .unwrap();
    db.execute("UPDATE sync_workspace SET revision=2,change_version=9,clean_version=3,pending='{}',pending_version=NULL", []).unwrap();
    let validate = |raw: &str| {
        serde_json::from_str::<serde_json::Value>(raw)?;
        Ok(())
    };
    assert!(matches!(
        keep_local(&mut db, 10, 2, 9, PendingVersion::Required, validate),
        Err(OutboxError::InvalidData)
    ));
    let state: (i64, String) = db
        .query_row(
            "SELECT revision,pending FROM sync_workspace WHERE id=1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(state, (2, "{}".into()));
    db.execute(
        "UPDATE sync_workspace SET pending='[1]',pending_version=9",
        [],
    )
    .unwrap();
    keep_local(&mut db, 10, 2, 9, PendingVersion::Required, validate).unwrap();
    let state = healthmate_store::workspace_outbox::state(&db).unwrap();
    assert_eq!((state.revision, state.change, state.clean), (10, 9, 3));
    assert!(state.pending.is_none());
}
