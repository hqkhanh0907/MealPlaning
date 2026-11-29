use healthmate_capacitor::workout_data::execute;
use healthmate_store::{DatabaseFlavor, account_path, open_account};
use serde_json::{Value, json};
use std::{cell::Cell, path::Path, process::Command};

#[test]
fn library_reads_match_original_order_and_limit_without_writing() {
    let dir = tempfile::tempdir().unwrap();
    let owner = "aaaaaaaaaaaaaaa";
    let db = open_account(dir.path(), owner, DatabaseFlavor::Production).unwrap();
    db.execute_batch("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<1050)
       INSERT INTO exercise(id,name,name_vi,muscle_group,category,equipment,instructions,source)
       SELECT 'ex-'||i,'Exercise '||i,(CASE i%4 WHEN 0 THEN 'đùi' WHEN 1 THEN 'Bài' WHEN 2 THEN 'bài' ELSE 'Nâng' END)||i,
       'quads',CASE i%3 WHEN 0 THEN 'compound' WHEN 1 THEN 'isolation' ELSE 'cardio' END,'','', 'custom' FROM n;").unwrap();
    let file = account_path(dir.path(), owner, DatabaseFlavor::Production).unwrap();
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let run =
        Command::new("node")
            .arg(root.join(
                "src/app/features/fitness/leptos/library-standalone/exercise-read.oracle.cjs",
            ))
            .arg(file)
            .output()
            .unwrap();
    assert!(
        run.status.success(),
        "{}",
        String::from_utf8_lossy(&run.stderr)
    );
    let expected: Value = serde_json::from_slice(&run.stdout).unwrap();
    let guard = Cell::new(0);
    let version = || {
        db.query_row(
            "SELECT change_version FROM sync_workspace WHERE id=1",
            [],
            |r| r.get::<_, i64>(0),
        )
        .unwrap()
    };
    let before = version();
    let result = execute(
        dir.path(),
        owner,
        "healthmate_aaaaaaaaaaaaaaa",
        &json!({"op":"fitnessLibraryExercises"}),
        || {
            guard.set(guard.get() + 1);
            Ok(())
        },
    )
    .unwrap();
    assert_eq!(result["changed"], false);
    assert_eq!(result["value"], expected);
    assert_eq!(result["value"].as_array().unwrap().len(), 1000);
    assert_eq!(guard.get(), 0);
    assert_eq!(version(), before);
    let foreign = "bbbbbbbbbbbbbbb";
    assert!(
        execute(
            dir.path(),
            foreign,
            "healthmate_aaaaaaaaaaaaaaa",
            &json!({"op":"fitnessLibraryExercises"}),
            || Ok(())
        )
        .is_err()
    );
    assert!(
        !account_path(dir.path(), foreign, DatabaseFlavor::Production)
            .unwrap()
            .exists()
    );
}
