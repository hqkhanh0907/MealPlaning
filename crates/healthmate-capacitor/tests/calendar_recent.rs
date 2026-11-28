use healthmate_capacitor::meal_log;
use healthmate_store::{DatabaseFlavor, account_path, open_account};
use serde_json::{Value, json};
use std::{path::Path, process::Command};

#[test]
fn recently_logged_matches_the_pinned_angular_repository_including_equal_times_and_limits() {
    let dir = tempfile::tempdir().unwrap();
    let owner = "aaaaaaaaaaaaaaa";
    let database = "healthmate_aaaaaaaaaaaaaaa";
    let conn = open_account(dir.path(), owner, DatabaseFlavor::Production).unwrap();
    let file = account_path(dir.path(), owner, DatabaseFlavor::Production).unwrap();
    let oracle = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/calendar_recent_oracle.cjs");
    let out = Command::new("node").arg(oracle).arg(file).output().unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let cases: Vec<Value> = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(cases[0]["rows"].as_array().unwrap().len(), 30);
    assert_eq!(cases[1]["rows"].as_array().unwrap().len(), 20);
    for case in &cases {
        let result = meal_log::execute(
            dir.path(),
            owner,
            database,
            &json!({"op":"listRecentLogged","limit":case["limit"]}),
            || panic!("read scheduled a write"),
        );
        if let Some(error) = case["error"].as_str() {
            assert!(result.unwrap_err().to_string().contains(error));
        } else {
            let reply = result.unwrap();
            assert_eq!(reply["changed"], false);
            let old = case["rows"].as_array().unwrap();
            let new = reply["value"].as_array().unwrap();
            assert_eq!(old.len(), new.len());
            for (original, current) in old.iter().zip(new) {
                let fields = original.as_object().unwrap();
                assert_eq!(current.as_object().unwrap().len(), fields.len());
                for (name, expected) in fields {
                    let actual = &current[name];
                    if expected.is_number() {
                        assert_eq!(actual.as_f64(), expected.as_f64(), "{name}");
                    } else {
                        assert_eq!(actual, expected, "{name} for {}", original["id"]);
                    }
                }
            }
        }
    }
    assert!(
        meal_log::execute(
            dir.path(),
            "bbbbbbbbbbbbbbb",
            database,
            &json!({"op":"listRecentLogged","limit":20}),
            || panic!("wrong owner")
        )
        .is_err()
    );
    let rows: i64 = conn
        .query_row("SELECT count(*) FROM planned_dish", [], |r| r.get(0))
        .unwrap();
    assert_eq!(rows, 35);
}
