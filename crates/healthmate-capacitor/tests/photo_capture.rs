use healthmate_capacitor::photo_capture::{Actor, Ledger, PhotoError};
use healthmate_store::{DatabaseFlavor, open_account};
use serde_json::json;

const AN: &str = "aaaaaaaaaaaaaaa";
const BINH: &str = "bbbbbbbbbbbbbbb";
const FIRST: &str = "6a34c6c7-b550-4c35-a169-1f8b0d8fecf9";
const OTHER: &str = "3bef1dc0-a39f-44f6-8fec-ff4cfd141774";
const PNG: &[u8] = include_bytes!("../../../src/assets/icon/favicon.png");
fn actor(owner: &str, generation: &str) -> Actor {
    Actor {
        owner: owner.into(),
        generation: generation.into(),
        database: format!("healthmate_{owner}"),
        reason: String::new(),
    }
}
fn portions() -> Vec<healthmate_store::photo::PhotoPortion> {
    serde_json::from_value(json!([{"item":{"name":"Đậu","estimatedGrams":80,"calories":88,"protein":8,"carbs":4,"fat":2,"fiber":1},"grams":40}])).unwrap()
}

#[test]
fn out_of_order_callbacks_across_restart_never_attach_to_the_newest_account_or_request() {
    let dir = tempfile::tempdir().unwrap();
    let a = actor(AN, "original");
    let b = actor(BINH, "other");
    let ledger = Ledger::open(dir.path()).unwrap();
    ledger.begin(&a, FIRST, "2026-11-28", "lunch").unwrap();
    ledger.begin(&b, OTHER, "2026-11-29", "dinner").unwrap();
    drop(ledger);
    let ledger = Ledger::open(dir.path()).unwrap();
    ledger.stage(FIRST, PNG).unwrap();
    ledger.stage(FIRST, PNG).unwrap();
    ledger.cancel(OTHER).unwrap();
    assert!(ledger.list(&b).unwrap().is_empty());
    assert_eq!(
        ledger.image(&b, FIRST, false).unwrap_err(),
        PhotoError::Owner
    );
    let meta = ledger.list(&a).unwrap();
    assert_eq!(meta[0]["captureId"], FIRST);
    assert_eq!(meta[0]["date"], "2026-11-28");
    assert_eq!(meta[0]["mealType"], "lunch");
    assert_eq!(ledger.image(&a, FIRST, false).unwrap(), PNG);
    let next = actor(AN, "new");
    assert_eq!(
        ledger.image(&next, FIRST, false).unwrap_err(),
        PhotoError::Confirmation
    );
    assert_eq!(ledger.image(&next, FIRST, true).unwrap(), PNG);
    assert_eq!(ledger.image(&next, FIRST, false).unwrap(), PNG);
    let revoked = Actor {
        reason: "session_revoked".into(),
        ..next.clone()
    };
    assert_eq!(
        ledger.image(&revoked, FIRST, true).unwrap_err(),
        PhotoError::Revoked
    );
    let dev = Actor {
        database: format!("healthmate_dev_{AN}"),
        ..next.clone()
    };
    assert_eq!(
        ledger.image(&dev, FIRST, true).unwrap_err(),
        PhotoError::Owner
    );
    ledger.discard(&next, FIRST).unwrap();
    ledger.stage(FIRST, PNG).unwrap();
    assert!(ledger.list(&next).unwrap().is_empty());
}

#[test]
fn save_rolls_back_with_receipt_failure_and_survives_restart_after_commit() {
    let dir = tempfile::tempdir().unwrap();
    let a_db = open_account(dir.path(), AN, DatabaseFlavor::Production).unwrap();
    let b_db = open_account(dir.path(), BINH, DatabaseFlavor::Production).unwrap();
    let a = actor(AN, "one");
    let ledger = Ledger::open(dir.path()).unwrap();
    ledger.begin(&a, FIRST, "2026-11-28", "lunch").unwrap();
    ledger.stage(FIRST, PNG).unwrap();
    ledger
        .save(
            dir.path(),
            &actor(BINH, "two"),
            FIRST,
            "snack",
            &portions(),
            false,
        )
        .unwrap_err();
    ledger.install_receipts(&a_db).unwrap();
    a_db.execute_batch("CREATE TRIGGER blocked_receipt BEFORE INSERT ON meal_photo_receipt BEGIN SELECT RAISE(ABORT,'fixture'); END;").unwrap();
    assert!(
        ledger
            .save(dir.path(), &a, FIRST, "snack", &portions(), false)
            .is_err()
    );
    assert_eq!(
        a_db.query_row("SELECT COUNT(*) FROM dish", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        0
    );
    assert_eq!(ledger.list(&a).unwrap().len(), 1);
    a_db.execute_batch("DROP TRIGGER blocked_receipt").unwrap();
    ledger
        .save(dir.path(), &a, FIRST, "snack", &portions(), false)
        .unwrap();
    assert_eq!(
        a_db.query_row("SELECT COUNT(*) FROM meal_photo_receipt", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        1
    );
    let found:(String,String,f64)=a_db.query_row("SELECT d.date,s.meal_type,p.calories FROM planned_dish p JOIN meal_slot s ON s.id=p.meal_slot_id JOIN day_plan d ON d.id=s.day_plan_id WHERE p.dish_id=?1",[FIRST],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).unwrap();
    assert_eq!(found, ("2026-11-28".into(), "snack".into(), 44.));
    assert!(ledger.list(&a).unwrap().is_empty());
    a_db.execute_batch("DELETE FROM planned_dish; DELETE FROM dish;")
        .unwrap();
    drop(ledger);
    let again = Ledger::open(dir.path()).unwrap();
    assert_eq!(
        again.save(dir.path(), &a, FIRST, "dinner", &portions(), false),
        Err(PhotoError::Collision)
    );
    again
        .save(dir.path(), &a, FIRST, "snack", &portions(), false)
        .unwrap();
    assert_eq!(
        a_db.query_row("SELECT COUNT(*) FROM dish", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        0
    );
    assert_eq!(
        b_db.query_row("SELECT COUNT(*) FROM dish", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        0
    );
}

#[test]
fn receipt_recovers_after_account_commit_before_private_bytes_are_erased() {
    let dir = tempfile::tempdir().unwrap();
    let a = actor(AN, "initial");
    let db = open_account(dir.path(), AN, DatabaseFlavor::Production).unwrap();
    let ledger = Ledger::open(dir.path()).unwrap();
    ledger.begin(&a, FIRST, "2026-11-28", "breakfast").unwrap();
    ledger.stage(FIRST, PNG).unwrap();
    let private =
        rusqlite::Connection::open(dir.path().join("meal-photo-captures-v1.sqlite")).unwrap();
    private.execute_batch("CREATE TRIGGER interrupt_cleanup BEFORE UPDATE OF state ON capture WHEN new.state='saved' BEGIN SELECT RAISE(ABORT,'simulate process exit before cleanup'); END;").unwrap();
    ledger
        .save(dir.path(), &a, FIRST, "breakfast", &portions(), false)
        .unwrap();
    let mut edited = portions();
    edited[0].grams = 65.;
    assert_eq!(
        ledger.save(dir.path(), &a, FIRST, "breakfast", &edited, false),
        Err(PhotoError::Collision)
    );
    let receipt: i64 = db
        .query_row(
            "SELECT count(*) FROM meal_photo_receipt WHERE capture_id=?1",
            [FIRST],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(receipt, 1);
    assert_eq!(ledger.list(&a).unwrap()[0]["state"], "ready");
    drop(ledger);
    private
        .execute_batch("DROP TRIGGER interrupt_cleanup;")
        .unwrap();
    let recovered = Ledger::open(dir.path()).unwrap();
    recovered.reconcile(dir.path(), &a).unwrap();
    assert!(recovered.list(&a).unwrap().is_empty());
    assert_eq!(
        recovered.image(&a, FIRST, false).unwrap_err(),
        PhotoError::NotReady
    );
    let bytes: Option<Vec<u8>> = private
        .query_row("SELECT image FROM capture WHERE id=?1", [FIRST], |r| {
            r.get(0)
        })
        .unwrap();
    assert!(bytes.is_none());
    recovered
        .save(dir.path(), &a, FIRST, "breakfast", &portions(), false)
        .unwrap();
    assert_eq!(
        db.query_row(
            "SELECT count(*) FROM planned_dish WHERE dish_id=?1",
            [FIRST],
            |r| r.get::<_, i64>(0)
        )
        .unwrap(),
        1
    );
}

#[test]
fn validates_handoff_identity_signature_and_terminal_cancellation() {
    let dir = tempfile::tempdir().unwrap();
    let a = actor(AN, "one");
    let b = actor(BINH, "one");
    let ledger = Ledger::open(dir.path()).unwrap();
    for (id, date, meal) in [
        ("bad", "2026-11-28", "lunch"),
        (FIRST, "2026-02-30", "lunch"),
        (FIRST, "2026-11-28", "invalid"),
    ] {
        assert_eq!(ledger.begin(&a, id, date, meal), Err(PhotoError::Invalid));
    }
    ledger.begin(&a, FIRST, "2026-11-28", "lunch").unwrap();
    assert_eq!(ledger.can_launch(&b, FIRST), Err(PhotoError::Owner));
    assert_eq!(
        ledger.can_launch(&actor(AN, "two"), FIRST),
        Err(PhotoError::Owner)
    );
    assert_eq!(
        ledger.can_launch(
            &Actor {
                reason: "session_revoked".into(),
                ..a.clone()
            },
            FIRST
        ),
        Err(PhotoError::Revoked)
    );
    assert!(ledger.can_launch(&a, FIRST).is_ok());
    assert_eq!(
        ledger.stage(FIRST, b"an arbitrary document"),
        Err(PhotoError::Invalid)
    );
    assert_eq!(ledger.metadata(&a, FIRST).unwrap()["state"], "waiting");
    ledger.cancel(FIRST).unwrap();
    ledger.stage(FIRST, PNG).unwrap();
    assert!(ledger.list(&a).unwrap().is_empty());
    assert_eq!(ledger.can_launch(&a, FIRST), Err(PhotoError::NotReady));
    ledger.begin(&a, OTHER, "2026-11-28", "dinner").unwrap();
    let webp = include_bytes!("../../../src/assets/fitness/exercises/neck-extension/start.webp");
    ledger.stage(OTHER, webp).unwrap();
    ledger.stage(OTHER, PNG).unwrap();
    ledger.cancel(OTHER).unwrap();
    assert_eq!(
        ledger.metadata(&a, OTHER).unwrap()["mimeType"],
        "image/webp"
    );
    assert_eq!(ledger.image(&a, OTHER, false).unwrap(), webp);
}
