use healthmate_capacitor::catalog_write;
use healthmate_store::{DatabaseFlavor, account_path, open_account};
use serde_json::{Value, json};
use std::{cell::Cell, env, path::Path, process::Command};

const OWNER: &str = "aaaaaaaaaaaaaaa";
const DATABASE: &str = "healthmate_aaaaaaaaaaaaaaa";

#[test]
#[ignore = "subprocess adapter for comparing the Angular and Android repositories"]
fn dispatch_recipe_command() {
    let Ok(payload) = env::var("RECIPE_COMMAND") else {
        return;
    };
    let cmd: Value = serde_json::from_str(&payload).unwrap();
    let path = env::var("RECIPE_DIR").unwrap();
    let guards = Cell::new(0);
    let result = catalog_write::execute(Path::new(&path), OWNER, DATABASE, &cmd, || {
        guards.set(guards.get() + 1);
        Ok(())
    })
    .map_err(|e| e.to_string());
    let response = match result {
        Ok(reply) => json!({"reply":reply,"guards":guards.get()}),
        Err(error) => json!({"error":error,"guards":guards.get()}),
    };
    println!("REPLY {response}");
}

#[test]
fn recipe_management_queries_mutations_and_failures_match_the_angular_repository() {
    let tmp = tempfile::tempdir().unwrap();
    let file = account_path(tmp.path(), OWNER, DatabaseFlavor::Production).unwrap();
    drop(open_account(tmp.path(), OWNER, DatabaseFlavor::Production).unwrap());
    let reference = tmp.path().join("oracle.db");
    std::fs::copy(&file, &reference).unwrap();
    let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/recipe_oracle.cjs");
    let run = |file: &Path, mode: &str| -> Vec<Value> {
        let out = Command::new("node")
            .arg(&script)
            .arg(file)
            .arg(mode)
            .env("RECIPE_RUNNER", env::current_exe().unwrap())
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "{mode}: {}",
            String::from_utf8_lossy(&out.stderr)
        );
        serde_json::from_slice(&out.stdout).unwrap()
    };
    let angular = run(&reference, "reference");
    let native = run(&file, "android");
    assert!(angular.len() >= 20);
    assert_eq!(native.len(), angular.len());
    for (old, new) in angular.iter().zip(native) {
        assert_eq!(old, &new, "{}", old["label"]);
    }
}
