use healthmate_domain::daily_insight::{DATE_PREFIX, LEVEL_PREFIX, prompt_body};
use serde_json::Value;
use std::{path::Path, process::Command};

fn number(v: &Value) -> f64 {
    v.as_f64().unwrap_or_else(|| match v.as_str().unwrap() {
        "NaN" => f64::NAN,
        "Infinity" => f64::INFINITY,
        "-Infinity" => f64::NEG_INFINITY,
        "-0" => -0.,
        unknown => panic!("unexpected number {unknown}"),
    })
}

#[test]
fn vietnamese_prompt_matches_the_original_angular_service_byte_for_byte() {
    let oracle = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../src/app/core/services/ai/daily-insight.oracle.cjs");
    let out = Command::new("node").arg(oracle).output().unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let cases: Vec<Value> = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(cases.len(), 19);
    for c in cases {
        let group =
            |key: &str| -> Vec<f64> { c[key].as_array().unwrap().iter().map(number).collect() };
        let body = prompt_body(
            &group("p"),
            &group("l"),
            &group("t"),
            number(&c["volume"]),
            number(&c["streak"]),
        )
        .unwrap();
        let actual = format!(
            "{DATE_PREFIX}{}{LEVEL_PREFIX}{}{body}",
            c["date"].as_str().unwrap(),
            c["level"].as_str().unwrap()
        );
        assert_eq!(actual, c["prompt"].as_str().unwrap());
    }
}
