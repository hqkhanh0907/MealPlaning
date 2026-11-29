use healthmate_client_sync::{Error, Session, SessionKey, Sessions, Transport};
use healthmate_services::{
    AccountClient, AccountNetwork, GroqCredentials, ProtectedVault, SecretStorage, ServiceError,
    ai::{AiService, Feature, Inference},
};
use serde_json::{Value, json};
use std::{
    collections::VecDeque,
    process::Command,
    sync::{Arc, Mutex},
};
use zeroize::Zeroizing;

#[derive(Default)]
struct Memory(Mutex<Option<Vec<u8>>>);
impl SecretStorage for Memory {
    fn read(&self) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
        Ok(self.0.lock().unwrap().clone().map(Zeroizing::new))
    }
    fn write(&self, bytes: Option<&[u8]>) -> Result<(), String> {
        *self.0.lock().unwrap() = bytes.map(<[u8]>::to_vec);
        Ok(())
    }
}
const A: &str = "aaaaaaaaaaaaaaa";
const B: &str = "bbbbbbbbbbbbbbb";
fn session(owner: &str) -> Session {
    Session {
        key: SessionKey {
            owner: owner.into(),
            generation: String::new(),
        },
        origin: "https://local.test".into(),
        username: "an123".into(),
        full_name: "An".into(),
        access_token: "test-access".into(),
        session_token: "test-session".into(),
        access_expires_at: "2099-01-01T00:00:00.000Z".into(),
        reason: String::new(),
    }
}
fn setup() -> (
    Arc<Memory>,
    Arc<Sessions<ProtectedVault<Memory>>>,
    SessionKey,
) {
    let mem = Arc::new(Memory::default());
    let auth = Arc::new(Sessions::new(ProtectedVault::new(mem.clone())));
    let key = auth.replace(session(A)).unwrap();
    (mem, auth, key)
}
type Call = Box<dyn FnOnce(&str, Option<&str>) -> healthmate_client_sync::Result<Value> + Send>;
#[derive(Clone, Default)]
struct Net(Arc<Mutex<VecDeque<(&'static str, Call)>>>);
impl Net {
    fn expect(
        &self,
        path: &'static str,
        f: impl FnOnce(&str, Option<&str>) -> healthmate_client_sync::Result<Value> + Send + 'static,
    ) {
        self.0.lock().unwrap().push_back((path, Box::new(f)));
    }
}
impl Transport for Net {
    fn request(
        &self,
        origin: &str,
        path: &str,
        t: &str,
        b: Option<&str>,
    ) -> healthmate_client_sync::Result<Value> {
        assert_eq!(origin, "https://local.test");
        let (expected, f) = self.0.lock().unwrap().pop_front().expect("unexpected call");
        assert_eq!(path, expected);
        f(t, b)
    }
}
impl AccountNetwork for Net {}

#[test]
fn signup_login_restore_profile_and_device_operations_preserve_native_session() {
    let mem = Arc::new(Memory::default());
    let sessions = Arc::new(Sessions::new(ProtectedVault::new(mem.clone())));
    let net = Net::default();
    let account = AccountClient::new(sessions.clone(), net.clone(), "https://local.test");
    assert!(account.restore().unwrap().is_none());
    assert_eq!(
        account
            .authenticate("an123", "password", Some("  "), "Android")
            .unwrap_err()
            .field,
        "name"
    );
    net.expect("/api/collections/users/records",|token,b|{assert!(token.is_empty());assert_eq!(serde_json::from_str::<Value>(b.unwrap()).unwrap(),
        json!({"username":"an123","password":"password","passwordConfirm":"password","name":"An"}));Ok(json!({}))});
    net.expect("/api/mealplan/session",|_,b|{let body:Value=serde_json::from_str(b.unwrap()).unwrap();assert_eq!(body["username"],"an123");assert_eq!(body["deviceLabel"],"Pixel");
        Ok(json!({"ownerId":A,"username":"an123","name":"An","accessToken":"fake","sessionToken":"device","accessExpiresAt":"2099-01-01T00:00:00Z"}))});
    let actual = account
        .authenticate(" AN123 ", "password", Some(" An "), "Pixel")
        .unwrap();
    let new_process = AccountClient::new(
        Arc::new(Sessions::new(ProtectedVault::new(mem))),
        net.clone(),
        "https://local.test",
    );
    assert_eq!(new_process.restore().unwrap(), Some(actual.clone()));
    net.expect("/api/mealplan/profile", |token, _| {
        assert_eq!(token, "fake");
        Ok(json!({"ownerId":A,"name":"An Nguyễn"}))
    });
    assert_eq!(
        account.rename(&actual.key, "An Nguyễn").unwrap().name,
        "An Nguyễn"
    );
    let id = "12d48a85-e9c8-4571-8cb4-daa6f3062e84";
    net.expect("/api/mealplan/sessions",move|_,b|{assert!(b.is_none());Ok(json!({"devices":[{"id":id,"label":"Tablet","createdAt":"now","expiresAt":"later","current":false}]}))});
    assert_eq!(account.devices(&actual.key).unwrap()[0].id, id);
    assert_eq!(
        account
            .revoke_device(&actual.key, "invalid")
            .unwrap_err()
            .code,
        "session_not_found"
    );
    net.expect("/api/mealplan/sessions/revoke", move |_, b| {
        assert_eq!(serde_json::from_str::<Value>(b.unwrap()).unwrap()["id"], id);
        Ok(json!({}))
    });
    account.revoke_device(&actual.key, id).unwrap();
    let (sent, received) = std::sync::mpsc::channel();
    net.expect("/api/mealplan/logout", move |token, b| {
        assert_eq!(token, "fake");
        assert_eq!(
            serde_json::from_str::<Value>(b.unwrap()).unwrap()["sessionToken"],
            "device"
        );
        sent.send(()).unwrap();
        Err(Error::Network)
    });
    account.logout(&actual.key).unwrap();
    assert!(new_process.restore().unwrap().is_none());
    received
        .recv_timeout(std::time::Duration::from_secs(2))
        .unwrap();
}
#[test]
fn groq_keys_survive_same_owner_reauthentication_and_never_cross_logout_or_account_changes() {
    let (mem, auth, a) = setup();
    let keys = GroqCredentials::new(auth.clone(), mem.clone());
    let initial = keys.status(&a).unwrap();
    assert!(!initial.configured);
    assert!(keys.configure(&a, &initial.revision, "x y").is_err());
    let set = keys
        .configure(&a, &initial.revision, " synthetic-key ")
        .unwrap();
    assert!(set.configured);
    assert_eq!(
        keys.clear(&a, &initial.revision).unwrap_err().code,
        "groq_session_changed"
    );
    let next = auth.replace(session(A)).unwrap();
    assert_ne!(next, a);
    assert_eq!(keys.status(&next).unwrap(), set);
    let b = auth.replace(session(B)).unwrap();
    assert!(!keys.status(&b).unwrap().configured);
    assert!(keys.status(&next).is_err());
    auth.clear(&b).unwrap();
    assert!(
        Sessions::new(ProtectedVault::new(mem))
            .current()
            .unwrap()
            .is_none()
    );
}

type InferenceFn = Box<dyn Fn(&str, &[u8], u64) -> Result<String, ServiceError> + Send + Sync>;
struct Fake(InferenceFn);
impl Inference for Fake {
    fn complete(&self, key: &str, body: &[u8], timeout: u64) -> Result<String, ServiceError> {
        (self.0)(key, body, timeout)
    }
}
fn enabled(
    mem: Arc<Memory>,
    auth: Arc<Sessions<ProtectedVault<Memory>>>,
    key: &SessionKey,
) -> GroqCredentials<Memory> {
    let keys = GroqCredentials::new(auth, mem);
    let status = keys.status(key).unwrap();
    keys.configure(key, &status.revision, "fixture-groq")
        .unwrap();
    keys
}
fn feature(name: &str) -> Feature {
    match name {
        "ingredient_lookup" => Feature::IngredientLookup,
        "dish_autofill" => Feature::DishAutofill,
        "meal_plan_day" => Feature::MealPlanDay,
        "menu_suggestion" => Feature::MenuSuggestion,
        "daily_insight" => Feature::DailyInsight,
        "food_photo_analysis" => Feature::FoodPhotoAnalysis,
        "training_plan" => Feature::TrainingPlan,
        _ => panic!(),
    }
}

#[test]
fn seven_android_requests_match_original_prompts_schemas_and_return_usable_products() {
    let oracle = Command::new("node")
        .arg(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/tests/feature-corpus.cjs"
        ))
        .output()
        .unwrap();
    assert!(
        oracle.status.success(),
        "{}",
        String::from_utf8_lossy(&oracle.stderr)
    );
    let mut count = 0;
    for line in String::from_utf8(oracle.stdout).unwrap().lines() {
        let original: Value = serde_json::from_str(line).unwrap();
        let name = original["name"].as_str().unwrap();
        let feat = feature(name);
        let (mem, auth, key) = setup();
        let keys = enabled(mem, auth, &key);
        let expected = original.clone();
        let service = AiService::new(
            keys,
            Fake(Box::new(move |secret, bytes, timeout| {
                assert_eq!(secret, "fixture-groq");
                let request: Value = serde_json::from_slice(bytes).unwrap();
                assert_eq!(
                    request["response_format"]["json_schema"]["schema"],
                    expected["schema"]
                );
                assert_eq!(request["response_format"]["json_schema"]["strict"], true);
                assert_eq!(
                    request["response_format"]["json_schema"]["name"],
                    expected["name"]
                );
                assert_eq!(request["model"], "qwen/qwen3.8-27b");
                if feat == Feature::FoodPhotoAnalysis {
                    assert_eq!(
                        request["messages"][0]["content"][0]["text"],
                        expected["prompt"]
                    );
                    assert_eq!(
                        request["messages"][0]["content"][1]["image_url"]["url"],
                        "data:image/png;base64,c3ludGhldGlj"
                    );
                } else {
                    assert_eq!(request["messages"][0]["content"], expected["system"]);
                    assert_eq!(request["messages"][1]["content"], expected["prompt"]);
                }
                let (ms, tokens) = match feat {
                    Feature::IngredientLookup => (15000, None),
                    Feature::FoodPhotoAnalysis => (60000, None),
                    Feature::DailyInsight => (30000, Some(1024)),
                    Feature::MenuSuggestion => (30000, Some(2048)),
                    Feature::MealPlanDay => (45000, Some(2048)),
                    _ => (60000, Some(8192)),
                };
                assert_eq!(timeout, ms);
                assert_eq!(
                    request.get("max_completion_tokens").and_then(Value::as_i64),
                    tokens
                );
                Ok(expected["output"].to_string())
            })),
        );
        let value = service
            .generate(&key, feat, &original["input"], true, || false)
            .unwrap()
            .value;
        match feat {
            Feature::IngredientLookup => assert_eq!(value["category"], "Cá & Hải sản"),
            Feature::DishAutofill => assert_eq!(value["rows"][0]["kind"], "existing"),
            Feature::DailyInsight => assert_eq!(value["title"], "Tổng quan"),
            Feature::MealPlanDay | Feature::MenuSuggestion => assert_eq!(value[0]["servings"], 1.0),
            Feature::TrainingPlan => assert_eq!(value["frequency"], 2),
            Feature::FoodPhotoAnalysis => assert_eq!(value["items"][0]["estimatedGrams"], 200),
        }
        count += 1;
    }
    assert_eq!(count, 7);
}

#[test]
fn missing_groq_offline_cancellation_and_rotation_never_publish_a_stale_image() {
    let (mem, auth, key) = setup();
    let input = json!({"mealContext":"meal","image":{"data":"eA==","mimeType":"image/png"}});
    let no_network = AiService::new(
        GroqCredentials::new(auth.clone(), mem.clone()),
        Fake(Box::new(|_, _, _| panic!("network not allowed"))),
    );
    assert_eq!(
        no_network
            .generate(&key, Feature::FoodPhotoAnalysis, &input, true, || false)
            .err()
            .unwrap()
            .code,
        "groq_not_configured"
    );
    assert_eq!(
        no_network
            .generate(&key, Feature::FoodPhotoAnalysis, &input, false, || false)
            .err()
            .unwrap()
            .code,
        "offline"
    );
    assert_eq!(
        no_network
            .generate(&key, Feature::FoodPhotoAnalysis, &input, true, || true)
            .err()
            .unwrap()
            .code,
        "cancelled"
    );
    let keys = enabled(mem.clone(), auth.clone(), &key);
    let active = key.clone();
    let service = AiService::new(
        keys,
        Fake(Box::new(move |_, _, _| {
            let keys = GroqCredentials::new(auth.clone(), mem.clone());
            let state = keys.status(&active)?;
            keys.clear(&active, &state.revision)?;
            Ok(
                json!({"overall_confidence":"high","image_quality_warning":null,"items":[]})
                    .to_string(),
            )
        })),
    );
    assert_eq!(
        service
            .generate(&key, Feature::FoodPhotoAnalysis, &input, true, || false)
            .err()
            .unwrap()
            .code,
        "groq_session_changed"
    );
}

#[test]
fn invalid_output_and_meal_budget_are_enforced_before_application() {
    let (mem, auth, key) = setup();
    let keys = enabled(mem, auth, &key);
    let service = AiService::new(
        keys,
        Fake(Box::new(|_, body, _| {
            let request: Value = serde_json::from_slice(body).unwrap();
            if request["response_format"]["json_schema"]["name"] == "ingredient_lookup" {
                return Ok(r#"{"name":"partial"}"#.into());
            }
            Ok(
                json!({"items":[{"dish_id":"s","servings":3,"reason":"R","meal_type":"lunch"}]})
                    .to_string(),
            )
        })),
    );
    assert_eq!(
        service
            .generate(
                &key,
                Feature::IngredientLookup,
                &json!("soup"),
                true,
                || false
            )
            .err()
            .unwrap()
            .code,
        "groq_invalid_response"
    );
    let zero = json!({"calories":0,"protein":0,"carbs":0,"fat":0,"fiber":0});
    let mut input = json!({"date":"2026-11-28","targets":zero,"logged":zero,"loggedMeals":[],
        "dishes":[{"id":"s","name":"Soup","total_calories":201,"total_protein":4,"total_carbs":0,"total_fat":0,"total_fiber":0}]});
    input["targets"]["calories"] = 200.into();
    assert_eq!(
        service
            .generate(&key, Feature::MealPlanDay, &input, true, || false)
            .err()
            .unwrap()
            .code,
        "meal_budget_exceeded"
    );
    input["logged"]["calories"] = Value::Null;
    assert_eq!(
        service
            .generate(&key, Feature::MealPlanDay, &input, true, || false)
            .err()
            .unwrap()
            .code,
        "missing_logged_energy"
    );
    input["logged"]["calories"] = 200.into();
    assert_eq!(
        service
            .generate(&key, Feature::MealPlanDay, &input, true, || false)
            .unwrap()
            .value,
        json!([])
    );
}

#[test]
fn a_proposal_cannot_be_applied_after_login_or_provider_key_changes() {
    let (mem, auth, key) = setup();
    let keys = enabled(mem.clone(), auth.clone(), &key);
    let service = AiService::new(
        keys,
        Fake(Box::new(|_, _, _| {
            Ok(json!({"name":"Rice","category":"Khác","calories":40,"protein":1,"carbs":5,"fat":0,"fiber":1,"confidence":"high"}).to_string())
        })),
    );
    let proposal = service
        .generate(
            &key,
            Feature::IngredientLookup,
            &json!("Rice"),
            true,
            || false,
        )
        .unwrap();
    assert_eq!(
        service
            .while_current(&proposal, |v| v["calories"].as_f64().unwrap())
            .unwrap(),
        40.
    );
    let other = GroqCredentials::new(auth.clone(), mem);
    other
        .configure(&key, &proposal.key_revision, "other-key")
        .unwrap();
    assert_eq!(
        service
            .while_current(&proposal, |_| panic!("old key applied"))
            .unwrap_err()
            .code,
        "groq_session_changed"
    );
    let second = service
        .generate(
            &key,
            Feature::IngredientLookup,
            &json!("Rice"),
            true,
            || false,
        )
        .unwrap();
    auth.replace(session(B)).unwrap();
    assert_eq!(
        service
            .while_current(&second, |_| panic!("wrong account applied"))
            .unwrap_err()
            .code,
        "groq_session_changed"
    );
}
#[test]
fn empty_detections_are_distinct_from_invalid_model_output() {
    let (mem, auth, key) = setup();
    let keys = enabled(mem, auth, &key);
    let service = AiService::new(
        keys,
        Fake(Box::new(|_, _, _| {
            Ok(
                json!({"overall_confidence":"low","image_quality_warning":null,"items":[]})
                    .to_string(),
            )
        })),
    );
    let photo = json!({"image":{"data":"YWJj","mimeType":"image/png"}});
    let result = service.generate(&key, Feature::FoodPhotoAnalysis, &photo, true, || false);
    assert_eq!(result.err().unwrap().code, "no_food_recognized");
    let invalid_mime = json!({"image":{"data":"YWJj","mimeType":"text/html"}});
    assert_eq!(
        service
            .generate(
                &key,
                Feature::FoodPhotoAnalysis,
                &invalid_mime,
                true,
                || false
            )
            .err()
            .unwrap()
            .code,
        "groq_invalid_request"
    );
}
