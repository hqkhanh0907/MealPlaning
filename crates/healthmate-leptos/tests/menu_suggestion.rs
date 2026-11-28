use healthmate_domain::menu_suggestion::MenuRequest;
use serde_json::Value;
use std::{path::Path, process::Command};

#[test]
fn menu_requests_match_the_original_service_before_and_after_provider_calls() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let oracle = Command::new("node")
        .arg(root.join("src/app/core/services/ai/menu-suggestion.oracle.cjs"))
        .output()
        .unwrap();
    assert!(
        oracle.status.success(),
        "{}",
        String::from_utf8_lossy(&oracle.stderr)
    );
    let cases: Vec<Value> = serde_json::from_slice(&oracle.stdout).unwrap();
    assert_eq!(cases.len(), 5);
    for case in cases {
        let prepared = MenuRequest::prepare(&case["input"].to_string());
        let result = match prepared {
            Ok(request) => {
                assert_eq!(case["count"], 1);
                assert_eq!(case["prompt"], request.prompt_text());
                let projected = request.project(&case["reply"].to_string());
                projected.map(|value| serde_json::from_str::<Value>(&value).unwrap())
            }
            Err(error) => {
                assert_eq!(case["count"], 0);
                Err(error)
            }
        };
        match result {
            Ok(value) => {
                let mut expected = case["result"].clone();
                for item in expected.as_array_mut().unwrap() {
                    item["servings"] = Value::from(item["servings"].as_f64().unwrap());
                }
                assert_eq!(value, expected);
            }
            Err(error) => assert_eq!(error, case["error"].as_str().unwrap()),
        }
    }
}
