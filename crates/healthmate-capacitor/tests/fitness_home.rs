use healthmate_capacitor::workout_data::execute;
use healthmate_store::{DatabaseFlavor, open_account};
use serde_json::{Value, json};
use std::{
    cell::Cell,
    io::Write,
    path::Path,
    process::{Command, Stdio},
};
const OWNER: &str = "aaaaaaaaaaaaaaa";
const DB: &str = "healthmate_aaaaaaaaaaaaaaa";
fn oracle() -> Command {
    let mut c = Command::new("node");
    c.arg(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../src/app/features/fitness/leptos/standalone/fitness-home.oracle.cjs"),
    );
    c
}
#[test]
fn reads_and_two_seed_commits_match_the_published_fitness_repositories() {
    let tmp = tempfile::tempdir().unwrap();
    let db = open_account(tmp.path(), OWNER, DatabaseFlavor::Production).unwrap();
    let r = oracle().arg("--reference").output().unwrap();
    assert!(r.status.success(), "{}", String::from_utf8_lossy(&r.stderr));
    let reference: Value = serde_json::from_slice(&r.stdout).unwrap();
    let mut results = vec![];
    let version = || {
        db.query_row("SELECT change_version FROM sync_workspace", [], |r| {
            r.get::<_, i64>(0)
        })
        .unwrap()
    };
    for (label, date) in [
        ("untouched", "2026-11-29"),
        ("fresh", ""),
        ("again", ""),
        ("no plan", "2026-11-29"),
        ("planned Sunday", "2026-11-29"),
        ("planned Monday", "2026-11-30"),
        ("active", "2026-11-30"),
    ] {
        if label == "planned Sunday" {
            db.execute_batch(reference["activate"].as_str().unwrap())
                .unwrap();
        }
        if label == "active" {
            db.execute_batch(reference["active"].as_str().unwrap())
                .unwrap();
        }
        let guards = Cell::new(0);
        let pending = Cell::new(0);
        let before = version();
        let run = |cmd| {
            let x = execute(tmp.path(), OWNER, DB, &cmd, || {
                guards.set(guards.get() + 1);
                Ok(())
            })
            .unwrap();
            if x["changed"] == true {
                pending.set(pending.get() + 1);
            }
            x["value"].clone()
        };
        let mut result = json!({"label":label});
        if date.is_empty() {
            run(json!({"op":"seedFitnessExercises"}));
            run(json!({"op":"seedFitnessPlans"}));
            let counts = [
                "exercise",
                "training_plan",
                "training_plan_day",
                "planned_exercise",
            ]
            .map(|t| {
                db.query_row(&format!("SELECT count(*) FROM {t}"), [], |r| {
                    r.get::<_, i64>(0)
                })
                .unwrap()
            });
            result["counts"] = json!(counts);
        } else {
            result["value"] = run(json!({"op":"fitnessHome","date":date}));
        }
        result["guards"] = guards.get().into();
        result["pending"] = pending.get().into();
        result["delta"] = (version() - before).into();
        results.push(result);
    }
    let mut run = oracle()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    run.stdin
        .take()
        .unwrap()
        .write_all(&serde_json::to_vec(&results).unwrap())
        .unwrap();
    let got = run.wait_with_output().unwrap();
    assert!(
        got.status.success(),
        "{}",
        String::from_utf8_lossy(&got.stderr)
    );
    println!("{}", String::from_utf8_lossy(&got.stdout));
}
#[test]
fn place_edits_and_reads_match_the_published_repository_including_idempotent_scheduling() {
    let r = oracle().arg("--places-reference").output().unwrap();
    assert!(r.status.success());
    let cases: Vec<Value> = serde_json::from_slice(&r.stdout).unwrap();
    let tmp = tempfile::tempdir().unwrap();
    let db = open_account(tmp.path(), OWNER, DatabaseFlavor::Production).unwrap();
    let version = || {
        db.query_row("SELECT change_version FROM sync_workspace", [], |r| {
            r.get::<_, i64>(0)
        })
        .unwrap()
    };
    for c in cases {
        let cmd = &c["command"];
        let version_before = version();
        let guards = Cell::new(0);
        let result = execute(tmp.path(), OWNER, DB, cmd, || {
            guards.set(guards.get() + 1);
            Ok(())
        });
        let (value, err, pending) = match result {
            Ok(r) => {
                let val = if cmd["op"] == "saveFitnessPlace" {
                    assert_eq!(r["value"], Value::Null);
                    execute(
                        tmp.path(),
                        OWNER,
                        DB,
                        &json!({"op":"fitnessPlaces"}),
                        || panic!("reading places wrote"),
                    )
                    .unwrap()["value"]
                        .clone()
                } else {
                    r["value"].clone()
                };
                (val, Value::Null, i64::from(r["changed"] == true))
            }
            Err(e) => (Value::Null, json!(e.to_string()), 0),
        };
        assert_eq!(err, c["error"], "{cmd}");
        assert_eq!(value, c["value"], "{cmd}");
        assert_eq!(json!(pending), c["pending"]);
        assert_eq!(json!(version() - version_before), c["delta"]);
        assert_eq!(json!(guards.get()), c["guards"]);
        let prefs: Vec<Value> = db
            .prepare("SELECT key,value FROM workout_preference ORDER BY key")
            .unwrap()
            .query_map([], |r| {
                Ok(json!({"key":r.get::<_,String>(0)?,"value":r.get::<_,String>(1)?}))
            })
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        assert_eq!(json!(prefs), c["prefs"]);
    }
}

#[test]
fn rereads_the_selected_venue_and_latest_history_without_scheduling() {
    let tmp = tempfile::tempdir().unwrap();
    let db = open_account(tmp.path(), OWNER, DatabaseFlavor::Production).unwrap();
    let run = |cmd: Value| {
        execute(tmp.path(), OWNER, DB, &cmd, || {
            panic!("read scheduled a write")
        })
        .unwrap()
    };
    let none = run(json!({"op":"fitnessDefaultPlace"}));
    assert_eq!(none, json!({"value":null,"changed":false}));
    let home = "b4e9c054-0537-43af-8985-2a8f71e1fbbf";
    healthmate_store::fitness::set_default_place(&db, home).unwrap();
    assert_eq!(run(json!({"op":"fitnessDefaultPlace"}))["value"], home);
    assert_eq!(
        run(json!({"op":"fitnessLastSets","placeId":home})),
        json!({"value":[],"changed":false})
    );
    db.execute_batch(include_str!("workout_start_fixture.sql"))
        .unwrap();
    db.execute(
        "UPDATE exercise SET equipment='Cable' WHERE id='dumbbell-floor-press'",
        [],
    )
    .unwrap();
    let gym = run(json!({"op":"fitnessLastSets","placeId":"ed35d641-b355-493a-ad5f-6e055a6d0708"}));
    assert_eq!(gym["value"][0]["weight_kg"], 24.0);
    assert_eq!(
        run(json!({"op":"fitnessLastSets","placeId":home}))["value"],
        json!([])
    );
}
