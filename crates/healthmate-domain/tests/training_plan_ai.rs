use healthmate_domain::training_plan_ai::prepare;
use serde_json::{Value, json};
use std::{
    io::Write,
    path::Path,
    process::{Command, Stdio},
};

fn oracle() -> Command {
    let mut command = Command::new("node");
    command.arg(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../src/app/features/fitness/leptos/plans-standalone/plan-ai.oracle.cjs"),
    );
    command
}
#[test]
fn proposal_prompt_and_response_match_the_original_store_provider_boundary() {
    let original = oracle().arg("--cases").output().unwrap();
    assert!(
        original.status.success(),
        "{}",
        String::from_utf8_lossy(&original.stderr)
    );
    let cases: Vec<Value> = serde_json::from_slice(&original.stdout).unwrap();
    let mut results = Vec::new();
    for case in cases {
        let mut request = Value::Null;
        let result = prepare(&case["input"]).and_then(|prepared| {
            request = prepared.wire();
            prepared.finish(&case["response"])
        });
        let (draft, error) = match result {
            Ok(draft) => (draft, Value::Null),
            Err(error) => (Value::Null, json!(error)),
        };
        results.push(json!({"request":request,"draft":draft,"error":error}));
    }
    let mut child = oracle()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(&serde_json::to_vec(&results).unwrap())
        .unwrap();
    let out = child.wait_with_output().unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    print!("{}", String::from_utf8_lossy(&out.stdout));
}
