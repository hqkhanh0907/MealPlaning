use healthmate_protocol::acknowledge::{AckError, AckSchema};
use serde_json::{Map, Value, json};

fn snapshot(schema: &Value, case: &Value, name: &str, i: usize) -> Value {
    let omitted = case["omit"][i].as_array();
    let mut tables = Map::new();
    for key in schema.as_object().unwrap().keys() {
        if omitted.is_some_and(|keys| keys.iter().any(|value| value.as_str() == Some(key))) {
            continue;
        }
        tables.insert(
            key.clone(),
            case[name].get(key).cloned().unwrap_or_else(|| json!([])),
        );
    }
    json!({"schemaVersion":case["versions"][i].as_i64().unwrap_or(13),"tables":tables})
}

#[test]
fn native_acknowledgement_matches_the_android_java_corpus() {
    let canonical: Value =
        serde_json::from_str(include_str!("../../../schema/workspace.json")).unwrap();
    let descriptor = json!({"version":13,"tables":canonical.as_object().unwrap().iter().map(|(name,s)|json!({"name":name,"key":s["key"],"columns":s["cols"].as_object().unwrap().keys().collect::<Vec<_>>()})).collect::<Vec<_>>()});
    let schema = AckSchema::from_descriptor(&descriptor).unwrap();
    assert_eq!(&schema, AckSchema::bundled());
    let cases: Vec<Value> =
        serde_json::from_str(include_str!("snapshot_merge_cases.json")).unwrap();
    for c in cases {
        let b = snapshot(&canonical, &c, "base", 0);
        let l = snapshot(&canonical, &c, "local", 1);
        let s = snapshot(&canonical, &c, "server", 2);
        let result = healthmate_capacitor::snapshot_merge::merge_wire(
            &descriptor.to_string(),
            &b.to_string(),
            &l.to_string(),
            &s.to_string(),
        );
        assert_eq!(result, schema.merge(&b, &l, &s));
        match c["failure"].as_str() {
            Some("conflict") => assert_eq!(result, Err(AckError::Conflict), "{}", c["name"]),
            Some("invalid") => {
                assert!(matches!(result, Err(AckError::Invalid(_))), "{}", c["name"])
            }
            _ => {
                let mut v = result.unwrap();
                assert_eq!(v["schemaVersion"], 13);
                let tables = v["tables"].as_object_mut().unwrap();
                assert!(
                    tables.keys().eq(canonical.as_object().unwrap().keys()),
                    "{}",
                    c["name"]
                );
                tables.retain(|_, rows| !rows.as_array().unwrap().is_empty());
                assert_eq!(
                    &*tables,
                    c["expected"].as_object().unwrap(),
                    "{}",
                    c["name"]
                );
            }
        }
    }
}

#[test]
fn honors_changed_schema_descriptors_and_rejects_invalid_wire_data() {
    use healthmate_capacitor::snapshot_merge::merge_wire;
    let descriptor = |column: &str| {
        json!({"version":19,"tables":[
        {"name":"custom","key":"k","columns":["k",column]},
        {"name":"workout_set","key":"id","columns":["id"]},
        {"name":"workout_exercise","key":"id","columns":["id","workout_session_id","total_volume"]},
        {"name":"workout_session","key":"id","columns":["id","total_volume"]}]})
        .to_string()
    };
    let snapshot = |a, b| {
        json!({"schemaVersion":19,"tables":{"custom":[{"k":"row","a":a,"b":b}],"workout_set":[],"workout_exercise":[],"workout_session":[]}}).to_string()
    };
    let (before, local, remote) = (snapshot(0, 0), snapshot(2, 0), snapshot(0, 3));
    for (column, chosen) in [("a", &local), ("b", &remote), ("a", &local)] {
        let result = merge_wire(&descriptor(column), &before, &local, &remote).unwrap();
        assert_eq!(result, serde_json::from_str::<Value>(chosen).unwrap());
    }
    assert!(matches!(
        merge_wire(&descriptor("a"), "{", &local, &remote),
        Err(AckError::Invalid(_))
    ));
}
