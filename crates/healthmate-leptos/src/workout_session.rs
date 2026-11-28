use healthmate_domain::{
    fitness::{is_timed_exercise, load_factor},
    workout_session::{RestClock, initial_weight, log_input},
};
use js_sys::{Array, Function, JsString, Object, Reflect};
use wasm_bindgen::{JsCast, prelude::*};

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_name=Number)]
    fn number(v: &JsValue) -> f64;
    #[wasm_bindgen(js_name=String)]
    fn text(v: &JsValue) -> JsString;
    #[wasm_bindgen(js_namespace=Number,js_name=parseFloat)]
    fn parse_float(v: &JsValue) -> f64;
    #[wasm_bindgen(js_namespace=Number,js_name=parseInt)]
    fn parse_int(v: &JsValue, radix: u32) -> f64;
    #[wasm_bindgen(catch,js_namespace=JSON,js_name=parse)]
    fn parse_json(s: &JsString) -> Result<JsValue, JsValue>;
}
fn field(v: &JsValue, k: &str) -> JsValue {
    Reflect::get(v, &k.into()).unwrap_or(JsValue::UNDEFINED)
}
fn put(o: &Object, k: &str, v: &JsValue) -> Result<(), JsValue> {
    Reflect::set(o, &k.into(), v).map(|_| ())
}
fn record(fields: &[(&str, JsValue)]) -> Result<Object, JsValue> {
    let out = Object::new();
    for (key, v) in fields {
        put(&out, key, v)?;
    }
    Ok(out)
}
fn or_nullish(value: JsValue, fallback: JsValue) -> JsValue {
    if value.is_null() || value.is_undefined() {
        fallback
    } else {
        value
    }
}
fn string_or(value: JsValue, fallback: JsValue) -> JsValue {
    if value.is_string() { value } else { fallback }
}

#[wasm_bindgen(js_name=workoutDraftKey)]
pub fn workout_draft_key(owner: &JsValue, id: &JsValue) -> JsString {
    let mut key = JsString::from("fitness:draft:");
    if owner.is_truthy() {
        key = key.concat(owner).concat(&":".into());
    }
    key.concat(id)
}

#[wasm_bindgen(js_name=encodeWorkoutDraft)]
pub fn encode_workout_draft(
    draft: &Object,
    slot: &JsValue,
    exercise: &JsValue,
) -> Result<JsString, JsValue> {
    let saved = Object::assign(&Object::new(), draft);
    put(&saved, "slot", slot)?;
    put(&saved, "exerciseId", exercise)?;
    put(
        &saved,
        "unit",
        &if is_timed_exercise(&exercise.as_string().unwrap_or_default()) {
            "seconds"
        } else {
            "reps"
        }
        .into(),
    )?;
    js_sys::JSON::stringify(saved.as_ref())
}

#[wasm_bindgen(js_name=lastUsableWorkoutSet)]
pub fn last_usable_workout_set(sets: &Array) -> JsValue {
    (0..sets.length())
        .rev()
        .map(|i| sets.get(i))
        .find(|s| field(s, "status") == "logged" && field(s, "legacy_unit_unknown").is_falsy())
        .unwrap_or(JsValue::UNDEFINED)
}

#[wasm_bindgen(js_name=chooseWorkoutCursor)]
pub fn choose_workout_cursor(exercises: &Array, preferred: &JsValue, stored: &Function) -> JsValue {
    let find = |id: &JsValue| exercises.iter().find(|ex| field(ex, "id") == *id);
    if let Some(ex) = find(preferred) {
        return field(&ex, "id");
    }
    let previous = stored.call0(&JsValue::UNDEFINED).unwrap_or(JsValue::NULL);
    if let Some(ex) = find(&previous) {
        return field(&ex, "id");
    }
    field(&exercises.get(0), "id")
}

#[wasm_bindgen(js_name=recoverWorkoutDraft)]
pub fn recover_workout_draft(
    ex: &JsValue,
    last: &JsValue,
    new_slot: &JsValue,
    raw: &JsValue,
) -> Result<Object, JsValue> {
    let exercise = field(ex, "exercise_id");
    let id = exercise.as_string().unwrap_or_default();
    let sets = Array::from(&field(ex, "sets"));
    let logged = last_usable_workout_set(&sets);
    let kg = or_nullish(
        field(&logged, "weight_kg"),
        or_nullish(field(last, "next_weight_kg"), field(last, "weight_kg")),
    );
    let weight = initial_weight(
        &id,
        (!kg.is_null() && !kg.is_undefined()).then(|| number(&kg)),
        field(ex, "equipment")
            .as_string()
            .is_some_and(|s| s.contains("Bodyweight"))
            || field(ex, "category") == "cardio",
    );
    let defaults = record(&[
        ("weightKg", weight.into()),
        ("reps", "".into()),
        (
            "restSeconds",
            text(&or_nullish(field(ex, "planned_rest"), 90.into())).into(),
        ),
        ("effort", JsValue::NULL),
        ("notes", "".into()),
    ])?;
    let mut slot = new_slot.clone();
    if let Some(saved) = raw
        .dyn_ref::<JsString>()
        .and_then(|s| parse_json(s).ok())
        .filter(|v| !v.is_null())
    {
        let saved_ex = field(&saved, "exerciseId");
        let saved_slot = field(&saved, "slot");
        let stale = (saved_ex.is_truthy() && saved_ex != exercise)
            || (is_timed_exercise(&id) && field(&saved, "unit") != "seconds")
            || (saved_slot.is_truthy() && sets.iter().any(|s| field(&s, "id") == saved_slot));
        if !stale {
            if saved_slot.is_string() {
                slot = saved_slot.clone();
            }
            let mut weight = string_or(field(&saved, "weightKg"), field(&defaults, "weightKg"));
            if saved_slot.is_falsy()
                && weight.unchecked_ref::<JsString>().trim().length() > 0
                && load_factor(&id) == 2
            {
                weight = text(&(number(&weight) / 2.).into()).into();
            }
            put(&defaults, "weightKg", &weight)?;
            put(
                &defaults,
                "reps",
                &string_or(field(&saved, "reps"), "".into()),
            )?;
            put(
                &defaults,
                "restSeconds",
                &or_nullish(
                    field(&saved, "restSeconds"),
                    field(&defaults, "restSeconds"),
                ),
            )?;
            put(
                &defaults,
                "effort",
                &or_nullish(field(&saved, "effort"), JsValue::NULL),
            )?;
            put(
                &defaults,
                "notes",
                &string_or(field(&saved, "notes"), "".into()),
            )?;
        }
    }
    record(&[("slot", slot), ("draft", defaults.into())])
}

#[wasm_bindgen(js_name=prepareWorkoutLog)]
pub fn prepare_workout_log(id: &str, draft: &JsValue) -> Result<Object, JsValue> {
    let weight = field(draft, "weightKg");
    let parsed = log_input(
        id,
        number(&weight),
        weight.unchecked_ref::<JsString>().trim().length() == 0,
        number(&field(draft, "reps")),
        number(&field(draft, "restSeconds")),
    );
    let input = match parsed {
        Ok(s) => s,
        Err(message) => return record(&[("ok", false.into()), ("message", message.into())]),
    };
    let value = record(&[
        ("weightKg", input.weight_kg.into()),
        ("reps", input.reps.into()),
    ])?;
    if let Some(seconds) = input.duration_seconds {
        put(&value, "durationSeconds", &seconds.into())?;
    }
    put(&value, "restSeconds", &input.rest_seconds.into())?;
    put(&value, "effort", &field(draft, "effort"))?;
    let notes = field(draft, "notes").unchecked_ref::<JsString>().trim();
    put(
        &value,
        "notes",
        &if notes.length() == 0 {
            JsValue::NULL
        } else {
            notes.into()
        },
    )?;
    record(&[("ok", true.into()), ("value", value.into())])
}

#[wasm_bindgen(js_name=prepareWorkoutSkip)]
pub fn prepare_workout_skip(id: &str, draft: &JsValue) -> Result<Object, JsValue> {
    let value_or_zero = |n: f64| if n.is_nan() || n == 0. { 0. } else { n };
    let kg = value_or_zero(parse_float(&field(draft, "weightKg"))) * f64::from(load_factor(id));
    let reps = if is_timed_exercise(id) {
        0.
    } else {
        value_or_zero(parse_int(&field(draft, "reps"), 10))
    };
    record(&[("weightKg", kg.into()), ("reps", reps.into())])
}

#[wasm_bindgen(js_name=repeatWorkoutDraft)]
pub fn repeat_workout_draft(id: &str, set: &JsValue) -> Result<Object, JsValue> {
    let kg = number(&field(set, "weight_kg")) / f64::from(load_factor(id));
    record(&[
        ("weightKg", text(&kg.into()).into()),
        (
            "reps",
            text(&or_nullish(
                field(set, "duration_seconds"),
                field(set, "reps"),
            ))
            .into(),
        ),
        (
            "restSeconds",
            text(&or_nullish(field(set, "rest_seconds"), 90.into())).into(),
        ),
        ("effort", field(set, "effort")),
        ("notes", "".into()),
    ])
}

#[wasm_bindgen]
pub struct WorkoutRestClock(RestClock);
#[wasm_bindgen(js_name=createWorkoutRestClock)]
pub fn create_workout_rest_clock() -> WorkoutRestClock {
    WorkoutRestClock(RestClock::default())
}
#[wasm_bindgen]
impl WorkoutRestClock {
    #[wasm_bindgen(getter)]
    pub fn remaining(&self) -> f64 {
        self.0.remaining()
    }
    #[wasm_bindgen(getter)]
    pub fn running(&self) -> bool {
        self.0.running()
    }
    pub fn reset(&mut self, seconds: f64) {
        self.0.reset(seconds);
    }
    pub fn start(&mut self, now: f64) -> bool {
        self.0.start(now)
    }
    pub fn tick(&mut self, now: f64) {
        self.0.tick(now);
    }
}
