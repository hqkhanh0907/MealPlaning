use super::controller::{Controller, message};
use healthmate_domain::{
    dates::{age_on_date, parse_local_date},
    recommendation::{
        Avoid, PlannedExercise, RecommendationStatus, Unclear, WorkoutPlanOption,
        WorkoutPreferences, WorkoutRecommendation, expand_equipment, recommend_workout,
        upper_minutes, workout_exercise_usable,
    },
};
use serde_json::{Map, Value, json};
use std::collections::{BTreeSet, HashMap, HashSet};
use std::rc::Rc;
use wasm_bindgen::prelude::*;

pub(super) const QUICK_GEAR: [&str; 6] = [
    "dumbbell",
    "hex-dumbbell",
    "bench",
    "barbell",
    "squat-rack",
    "pull-up-bar",
];
pub(super) const AVOID_CHOICES: [(&str, &str); 9] = [
    ("squat", "Ngồi xổm"),
    ("hinge", "Gập hông"),
    ("lunge", "Chùng chân"),
    ("push-h", "Đẩy ngang"),
    ("push-v", "Đẩy qua đầu"),
    ("pull-h", "Kéo ngang"),
    ("pull-v", "Kéo dọc"),
    ("renegade-row", "Kéo tạ ở tư thế chống tay"),
    ("push-up", "Chống đẩy"),
];

fn toggle<T: PartialEq>(items: &mut Vec<T>, item: T) {
    if let Some(index) = items.iter().position(|existing| *existing == item) {
        items.remove(index);
    } else {
        items.push(item);
    }
}

fn items(value: &Value) -> &[Value] {
    value.as_array().map(Vec::as_slice).unwrap_or_default()
}

fn string(value: &Value) -> &str {
    value.as_str().unwrap_or_default()
}

fn active(plans: &[Value]) -> Option<&Value> {
    plans.iter().find(|plan| plan["is_active"] == 1)
}

#[derive(Default)]
pub(super) struct Finder {
    scope: Rc<()>,
    loading: bool,
    busy: bool,
    loaded: bool,
    reviewing: bool,
    more_gear: bool,
    editing_avoid: bool,
    familiar: bool,
    answered_frequency: bool,
    frequency: Option<f64>,
    age: Option<f64>,
    minutes: String,
    weekdays: Vec<f64>,
    place_id: String,
    places: Vec<Value>,
    gear: Vec<Value>,
    equipment: Option<Vec<String>>,
    avoid: Option<Avoid>,
    plans: Vec<Value>,
    confirmations: Vec<String>,
    composed: Value,
    error: String,
    details: Map<String, Value>,
    detail_tickets: HashMap<String, u64>,
    next_ticket: u64,
    pending_requests: Vec<PendingPreset>,
    emitted_context: Value,
}

struct Inputs {
    age: Option<f64>,
    places: Vec<Value>,
    gear: Vec<Value>,
    place_id: String,
    plans: Vec<Value>,
    schedule: Value,
}

enum PlanApply {
    Activate(String),
    Adjust { source: Value, draft: Value },
}

struct PendingPreset {
    source_id: String,
    draft: Value,
    expected_active_id: Value,
    request_id: String,
}

impl Finder {
    pub(super) fn restart(&mut self) {
        let pending_requests = std::mem::take(&mut self.pending_requests);
        *self = Self {
            pending_requests,
            ..Default::default()
        };
    }

    pub(super) fn loaded(&self) -> bool {
        self.loaded || self.loading
    }

    pub(super) fn reset_pending(&mut self) {
        self.busy = false;
        self.loading = false;
        self.details
            .retain(|_, detail| detail != &Value::Bool(true));
        self.detail_tickets.clear();
        self.emitted_context = Value::Null;
    }

    fn place(&self) -> Option<&Value> {
        self.places.iter().find(|p| p["id"] == self.place_id)
    }

    fn preferences(&self) -> WorkoutPreferences {
        WorkoutPreferences {
            age: self.age,
            weekdays: self.weekdays.clone(),
            minutes: self
                .minutes
                .parse::<js_sys::Number>()
                .map(|number| number.value_of())
                .unwrap_or(f64::NAN),
            equipment: self.equipment.as_ref().map(|gear| {
                gear.iter()
                    .filter(|key| self.gear.iter().any(|choice| choice[0] == key.as_str()))
                    .cloned()
                    .collect()
            }),
            avoid: self.avoid.clone(),
            frequency: self.frequency,
            familiar_volume: self.familiar,
        }
    }

    fn result(&self) -> WorkoutRecommendation {
        recommend_workout(&self.preferences())
    }

    fn context(&self) -> Value {
        if self.reviewing
            && self.age.is_some_and(|age| age >= 18.0)
            && self.result().status == RecommendationStatus::Ready
        {
            json!(self.preferences())
        } else {
            Value::Null
        }
    }

    fn effective_session(&self) -> Vec<PlannedExercise> {
        let Ok(equipment) =
            serde_json::from_value::<Vec<String>>(self.composed["equipment"].clone())
        else {
            return Vec::new();
        };
        let Some(Avoid::Movements(excluded)) = self.avoid.as_ref() else {
            return Vec::new();
        };
        let Ok(mut draft) =
            serde_json::from_value::<Vec<PlannedExercise>>(self.composed["draft"].clone())
        else {
            return Vec::new();
        };
        let movements = items(&self.composed["movements"]);
        if draft.len() != movements.len() {
            return Vec::new();
        }
        let gear = expand_equipment(&equipment);
        let avoid: HashSet<_> = excluded.iter().map(String::as_str).collect();
        for (item, movement) in draft.iter_mut().zip(movements) {
            item.exercise_id = string(&movement["exerciseId"]).to_owned();
            if !workout_exercise_usable(&item.exercise_id, &gear, &avoid) {
                return Vec::new();
            }
        }
        if self.preferences().minutes < f64::from(upper_minutes(&draft)) {
            return Vec::new();
        }
        draft
    }

    fn select_place(&mut self, id: String) {
        self.place_id = id;
        self.equipment = self
            .place()
            .and_then(|place| serde_json::from_value(place["equipment"].clone()).ok());
    }

    fn load_schedule(&mut self, schedule: &Value) {
        self.weekdays = items(&schedule["weekdays"])
            .iter()
            .filter_map(Value::as_f64)
            .collect();
        self.minutes = schedule["minutes"]
            .as_f64()
            .map(|value| ryu_js::Buffer::new().format(value).to_owned())
            .unwrap_or_default();
    }

    fn load_inputs(&mut self, inputs: Inputs) {
        self.age = inputs.age;
        self.places = inputs.places;
        self.gear = inputs.gear;
        self.plans = inputs.plans;
        if !inputs.place_id.is_empty() {
            self.select_place(inputs.place_id);
        }
        if !inputs.schedule.is_null() {
            self.load_schedule(&inputs.schedule);
        }
    }

    fn refresh_inputs(&mut self, inputs: Inputs) -> bool {
        let place = inputs.places.iter().find(|p| p["id"] == inputs.place_id);
        let saved_gear = place.and_then(|place| place.get("equipment"));
        let schedule_days = inputs.schedule.get("weekdays").and_then(Value::as_array);
        let schedule_matches = schedule_days.is_some_and(|days| {
            days.iter()
                .map(Value::as_f64)
                .eq(self.weekdays.iter().copied().map(Some))
        });
        let changed = self.age != inputs.age
            || self.place_id != inputs.place_id
            || saved_gear != Some(&json!(self.equipment))
            || active(&self.plans).map(|p| &p["id"]) != active(&inputs.plans).map(|p| &p["id"])
            || inputs.schedule["minutes"].as_f64() != Some(self.preferences().minutes)
            || !schedule_matches;
        self.places = inputs.places;
        self.gear = inputs.gear;
        self.plans = inputs.plans;
        if changed {
            self.age = inputs.age;
            self.select_place(inputs.place_id);
            self.load_schedule(&inputs.schedule);
            self.reviewing = false;
            self.error = "Điều kiện tập đã thay đổi. Hãy kiểm tra rồi xem lại đề xuất.".into();
        }
        changed
    }

    fn edit(&mut self, action: &str, value: &str) {
        match action {
            "finderDay" => {
                if let Ok(day @ 0..=6) = value.parse::<u8>() {
                    toggle(&mut self.weekdays, f64::from(day));
                }
            }
            "finderMinutes" => self.minutes = value.to_owned(),
            "finderPlace" => self.select_place(value.to_owned()),
            "finderMoreGear" => self.more_gear = !self.more_gear,
            "finderGear" => {
                if value == "none" {
                    self.equipment = Some(Vec::new());
                } else if self.gear.iter().any(|choice| choice[0] == value) {
                    toggle(self.equipment.get_or_insert_default(), value.to_owned());
                }
            }
            "finderAvoid" => {
                self.editing_avoid = value == "select";
                self.avoid = match value {
                    "none" => Some(Avoid::Movements(Vec::new())),
                    "unclear" => Some(Avoid::Unclear(Unclear::Unclear)),
                    _ => None,
                };
            }
            "finderMovement" if self.editing_avoid => {
                if AVOID_CHOICES.iter().any(|(key, _)| *key == value) {
                    let mut avoid = match self.avoid.take() {
                        Some(Avoid::Movements(movements)) => movements,
                        _ => Vec::new(),
                    };
                    toggle(&mut avoid, value.to_owned());
                    self.avoid = (!avoid.is_empty()).then_some(Avoid::Movements(avoid));
                }
            }
            "finderFamiliar" => self.familiar = value == "true",
            "finderFrequency" => {
                self.frequency = value.parse().ok();
                self.answered_frequency = true;
            }
            "finderConfirm" => toggle(&mut self.confirmations, value.to_owned()),
            "finderEdit" if !self.busy => self.reviewing = false,
            _ => {}
        }
    }

    pub(super) fn view(&self, _active_session: bool) -> Value {
        let result = self.result();
        let session = self.effective_session();
        let frequencies: BTreeSet<u8> = result.plans.iter().map(|p| p.frequency).collect();
        let prefs = self.preferences();
        json!({
            "loading": self.loading || !self.loaded, "busy": self.busy, "reviewing": self.reviewing,
            "adult": self.age.is_some_and(|age| age >= 18.0), "places": self.places, "placeId": self.place_id,
            "placeName": self.place().map(|p| string(&p["name"])), "gear": self.gear,
            "moreGear": self.more_gear,
            "minutes": self.minutes, "weekdays": self.weekdays, "equipment": self.equipment,
            "avoid": self.avoid, "editingAvoid": self.editing_avoid, "familiar": self.familiar,
            "frequency": self.frequency, "answeredFrequency": self.answered_frequency,
            "frequencies": frequencies, "result":result, "context":self.context(),
            "session":session, "sessionPlace":self.composed["placeName"], "sessionMinutes":upper_minutes(&session),
            "saved": self.plans.iter().filter(|p| p["source"] != "preset").collect::<Vec<_>>(),
            "activePlan": active(&self.plans), "confirmations":self.confirmations, "error":self.error,
            "details": self.details, "preferences":prefs,
        })
    }

    fn confirmed_option(&self, id: &str) -> Option<WorkoutPlanOption> {
        if !self.reviewing {
            return None;
        }
        let result = self.result();
        result
            .plans
            .into_iter()
            .map(|option| ("regular", option))
            .chain(
                result
                    .short_plans
                    .into_iter()
                    .map(|option| ("short", option)),
            )
            .find(|(kind, option)| {
                id.strip_prefix(kind).and_then(|v| v.strip_prefix(':'))
                    == Some(option.source_id.as_str())
                    && self.confirmations.contains(&option.source_id)
            })
            .map(|(_, option)| option)
    }
}

impl Controller {
    fn finder_check(&self, visit: u32, scope: &Rc<()>) -> Result<(), JsValue> {
        self.check(visit)?;
        if Rc::ptr_eq(&self.state.borrow().finder.scope, scope) {
            Ok(())
        } else {
            Err(js_sys::Error::new("Workout finder changed.").into())
        }
    }

    fn publish_finder_context(&self) -> Result<(), JsValue> {
        let changed = {
            let mut state = self.state.borrow_mut();
            let finder = &mut state.finder;
            let next = finder.context();
            if finder.emitted_context == next {
                None
            } else {
                finder.emitted_context = next.clone();
                Some(next)
            }
        };
        if let Some(context) = changed {
            self.finder_context(context)?;
        }
        Ok(())
    }

    async fn finder_inputs(&self, visit: u32) -> Result<Inputs, JsValue> {
        let params = self.effect(visit, "finderInputs", Value::Null).await?;
        let catalogue = self.cmd(visit, json!({"op":"fitnessPlans"})).await?;
        let schedule = self
            .cmd(visit, json!({"op":"fitnessFinderSchedule"}))
            .await?;
        let today = self.state.borrow().today.clone();
        let age = parse_local_date(&today)
            .and_then(|date| age_on_date(params["profile"]["birth_date"].as_str(), date))
            .map(f64::from);
        Ok(Inputs {
            age,
            place_id: string(&params["placeId"]).to_owned(),
            places: items(&params["places"]).to_vec(),
            gear: items(&params["gear"]).to_vec(),
            plans: items(&catalogue["plans"]).to_vec(),
            schedule,
        })
    }

    async fn load_finder(&self, visit: u32, scope: &Rc<()>) -> Result<(), JsValue> {
        {
            let mut state = self.state.borrow_mut();
            let finder = &mut state.finder;
            if finder.loading {
                return Ok(());
            }
            finder.loading = true;
            finder.error.clear();
        }
        self.render()?;
        let inputs = self.finder_inputs(visit).await;
        self.finder_check(visit, scope)?;
        let mut state = self.state.borrow_mut();
        let finder = &mut state.finder;
        finder.loaded = true;
        finder.loading = false;
        match inputs {
            Ok(inputs) => finder.load_inputs(inputs),
            Err(_) => finder.error = "Chưa tải được thông tin tập luyện. Hãy thử lại.".into(),
        }
        Ok(())
    }

    async fn prepare_composed(&self, visit: u32, scope: &Rc<()>) -> Result<(), JsValue> {
        let request = {
            let state = self.state.borrow();
            let finder = &state.finder;
            let result = finder.result();
            (result.plans.is_empty() && !result.session.is_empty())
                .then(|| json!({"draft":result.session,"placeId":finder.place_id}))
        };
        let composed = if let Some(request) = request {
            self.effect(visit, "finderPreviewComposed", request).await?
        } else {
            Value::Null
        };
        self.finder_check(visit, scope)?;
        self.state.borrow_mut().finder.composed = composed;
        Ok(())
    }

    async fn preview_finder(&self, visit: u32, scope: &Rc<()>) -> Result<(), JsValue> {
        let (place, place_id) = {
            let mut s = self.state.borrow_mut();
            let finder = &mut s.finder;
            if finder.busy {
                return Ok(());
            }
            finder.error.clear();
            let result = finder.result();
            if result.status == RecommendationStatus::Manual {
                finder.reviewing = true;
                return Ok(());
            }
            let Some(mut place) = finder.place().cloned() else {
                finder.error = "Chọn nơi bạn sẽ tập.".into();
                return Ok(());
            };
            if result.status != RecommendationStatus::Ready {
                finder.error = result.explanation;
                return Ok(());
            }
            place["equipment"] = json!(finder.equipment);
            finder.busy = true;
            (place, finder.place_id.clone())
        };
        self.render()?;
        let result = async {
            let places = self.effect(visit, "finderSavePlace", place).await?;
            self.finder_check(visit, scope)?;
            self.state.borrow_mut().finder.places = items(&places).to_vec();
            self.effect(visit, "finderDefaultPlace", json!(place_id)).await?;
            self.finder_check(visit, scope)?;
            let schedule = {
                let state = self.state.borrow();
                let pref = state.finder.preferences();
                json!({"op":"saveFitnessFinderSchedule","weekdays":pref.weekdays,"minutes":pref.minutes})
            };
            self.cmd(visit, schedule).await?;
            self.finder_check(visit, scope)?;
            {
                let mut state = self.state.borrow_mut();
                state.finder.frequency = None;
                state.finder.answered_frequency = false;
                state.finder.confirmations.clear();
            }
            self.prepare_composed(visit, scope).await
        }
        .await;
        self.finder_check(visit, scope)?;
        let mut state = self.state.borrow_mut();
        let finder = &mut state.finder;
        finder.busy = false;
        if result.is_ok() {
            finder.reviewing = true;
        } else {
            finder.error = "Chưa mở được bản xem trước. Hãy thử lại.".into();
        }
        Ok(())
    }

    async fn refresh_finder(&self, visit: u32, scope: &Rc<()>) -> Result<(), JsValue> {
        {
            let mut state = self.state.borrow_mut();
            let finder = &mut state.finder;
            if !finder.reviewing
                || finder.busy
                || finder.result().status != RecommendationStatus::Ready
            {
                return Ok(());
            }
            finder.busy = true;
        }
        self.render()?;
        let result = async {
            let inputs = self.finder_inputs(visit).await?;
            self.finder_check(visit, scope)?;
            let unchanged = !self.state.borrow_mut().finder.refresh_inputs(inputs);
            if unchanged {
                self.prepare_composed(visit, scope).await?;
            }
            Ok::<_, JsValue>(())
        }
        .await;
        self.finder_check(visit, scope)?;
        let mut state = self.state.borrow_mut();
        let finder = &mut state.finder;
        finder.busy = false;
        if result.is_err() {
            finder.reviewing = false;
            finder.error = "Chưa kiểm tra được điều kiện tập hiện tại. Hãy thử lại.".into();
        }
        Ok(())
    }

    async fn apply_finder(
        &self,
        visit: u32,
        scope: &Rc<()>,
        id: &str,
        saved: bool,
    ) -> Result<(), JsValue> {
        let (apply, expected) = {
            let mut state = self.state.borrow_mut();
            let finder = &mut state.finder;
            if finder.busy {
                return Ok(());
            }
            let expected = active(&finder.plans).map_or(Value::Null, |p| p["id"].clone());
            let apply = if saved {
                if !finder
                    .plans
                    .iter()
                    .any(|p| p["id"] == id && p["source"] != "preset" && p["is_active"] != 1)
                {
                    return Ok(());
                }
                PlanApply::Activate(id.to_owned())
            } else {
                let Some(option) = finder.confirmed_option(id) else {
                    return Ok(());
                };
                if option.adjusted {
                    let source = finder
                        .plans
                        .iter()
                        .find(|plan| plan["id"] == option.source_id && plan["source"] == "preset")
                        .cloned()
                        .unwrap_or_else(|| json!({"id":option.source_id, "source":"preset"}));
                    let suffix = if option.shortened {
                        "Rút gọn"
                    } else {
                        "Đổi lịch"
                    };
                    let name = format!("{} · {}", option.name, suffix);
                    PlanApply::Adjust {
                        source,
                        draft: json!({"name":name,"days":option.days}),
                    }
                } else {
                    PlanApply::Activate(option.source_id)
                }
            };
            finder.busy = true;
            finder.error.clear();
            (apply, expected)
        };
        self.render()?;
        let result = async {
            match apply {
                PlanApply::Activate(id) => {
                    let applied = self
                        .cmd(
                            visit,
                            json!({"op":"activateFitnessPlan","id":id,"expectedActiveId":expected}),
                        )
                        .await;
                    self.finder_check(visit, scope)?;
                    let rejected = applied.as_ref().err().is_some_and(|error| {
                        let reason = message(error);
                        matches!(
                            reason.as_str(),
                            "TrainingPlanRepository: cannot switch plan while a workout is active."
                                | "Giáo án đang dùng đã thay đổi. Hãy mở lại bản xem trước."
                        ) || reason.starts_with("TrainingPlanRepository: plan '")
                    });
                    if applied.is_ok() || expected == id || rejected {
                        return applied.map(|_| ());
                    }
                    let receipt = self
                        .cmd(visit, json!({"op":"fitnessPlanSummary","id":id}))
                        .await;
                    if receipt.is_ok_and(|value| value["is_active"] == 1) {
                        Ok(())
                    } else {
                        applied.map(|_| ())
                    }
                }
                PlanApply::Adjust { source, draft } => {
                    let source_id = string(&source["id"]);
                    let previous_request = {
                        let state = self.state.borrow();
                        state
                            .finder
                            .pending_requests
                            .iter()
                            .find(|pending| {
                                pending.source_id == source_id
                                    && pending.draft == draft
                                    && pending.expected_active_id == expected
                            })
                            .map(|pending| pending.request_id.clone())
                    };
                    let request_id = if let Some(id) = previous_request {
                        id
                    } else {
                        let uuid = self.effect(visit, "uuid", Value::Null).await?;
                        self.finder_check(visit, scope)?;
                        let id = uuid
                            .as_str()
                            .filter(|id| !id.is_empty())
                            .ok_or_else(|| {
                                JsValue::from(js_sys::Error::new("Missing workout plan UUID"))
                            })?
                            .to_owned();
                        self.state
                            .borrow_mut()
                            .finder
                            .pending_requests
                            .push(PendingPreset {
                                source_id: source_id.to_owned(),
                                draft: draft.clone(),
                                expected_active_id: expected.clone(),
                                request_id: id.clone(),
                            });
                        id
                    };
                    let written = self
                        .persist_plan(visit, &source, &draft, Some(&expected), false, &request_id)
                        .await;
                    if written.is_ok() && self.finder_check(visit, scope).is_ok() {
                        self.state
                            .borrow_mut()
                            .finder
                            .pending_requests
                            .retain(|pending| pending.request_id != request_id);
                    }
                    written.map(|_| ())
                }
            }
        }
        .await;
        self.finder_check(visit, scope)?;
        if result.is_ok() {
            {
                let mut state = self.state.borrow_mut();
                state.finder.reviewing = false;
            }
            let cleanup = self.finder_applied(visit, scope).await;
            if cleanup.is_err() && self.finder_check(visit, scope).is_ok() {
                self.state.borrow_mut().finder.busy = false;
            }
            return cleanup;
        }
        self.state.borrow_mut().finder.reviewing = false;
        self.publish_finder_context()?;
        self.render()?;
        let catalogue = self.cmd(visit, json!({"op":"fitnessPlans"})).await;
        self.finder_check(visit, scope)?;
        let mut state = self.state.borrow_mut();
        state.finder.busy = false;
        if let Ok(catalogue) = catalogue {
            state.finder.plans = items(&catalogue["plans"]).to_vec();
        }
        state.finder.error =
            "Chưa đổi được giáo án. Hãy kiểm tra buổi đang tập và xem lại lựa chọn.".into();
        Ok(())
    }

    async fn finder_applied(&self, visit: u32, scope: &Rc<()>) -> Result<(), JsValue> {
        self.publish_finder_context()?;
        self.effect(visit, "changed", Value::Null).await?;
        self.finder_check(visit, scope)?;
        let today = self.state.borrow().today.clone();
        Box::pin(self.load(visit, today, false)).await?;
        self.finder_check(visit, scope)?;
        {
            let mut state = self.state.borrow_mut();
            state.manual = false;
            state.show_finder = false;
            state.finder.restart();
        }
        self.render()?;
        self.effect(visit, "navigate", json!("/training/today"))
            .await?;
        Ok(())
    }

    async fn finder_start(&self, visit: u32, preview: Option<Value>) -> Result<(), JsValue> {
        match preview {
            Some(preview) => self.start_session(visit, "composed", preview).await,
            None => self.start_session(visit, "free", Value::Null).await,
        }
    }

    async fn saved_details(
        &self,
        visit: u32,
        scope: &Rc<()>,
        id: &str,
        retry: bool,
    ) -> Result<(), JsValue> {
        let ticket = {
            let mut state = self.state.borrow_mut();
            let finder = &mut state.finder;
            if !finder
                .plans
                .iter()
                .any(|plan| plan["id"] == id && plan["source"] != "preset")
            {
                return Ok(());
            }
            if let Some(detail) = finder.details.get(id) {
                if !retry || detail == &Value::Bool(true) {
                    return Ok(());
                }
            }
            finder.details.insert(id.to_owned(), Value::Bool(true));
            finder.next_ticket = finder.next_ticket.wrapping_add(1);
            let ticket = finder.next_ticket;
            finder.detail_tickets.insert(id.to_owned(), ticket);
            ticket
        };
        self.render()?;
        let result = async {
            let mut days = self
                .cmd(visit, json!({"op":"fitnessPlanDays","id":id}))
                .await?;
            if let Some(days) = days.as_array_mut() {
                for day in days {
                    self.purposes(day)?;
                }
            }
            Ok::<_, JsValue>(days)
        }
        .await;
        self.finder_check(visit, scope)?;
        let mut state = self.state.borrow_mut();
        if state.finder.detail_tickets.get(id) == Some(&ticket) {
            state
                .finder
                .details
                .insert(id.to_owned(), result.unwrap_or(Value::Bool(false)));
        }
        Ok(())
    }

    pub(super) async fn finder_action(
        &self,
        visit: u32,
        action: &str,
        value: &str,
    ) -> Result<(), JsValue> {
        self.check(visit)?;
        let scope = self.state.borrow().finder.scope.clone();
        match action {
            "finderLoad" => self.load_finder(visit, &scope).await?,
            "finderSubmit" => self.preview_finder(visit, &scope).await?,
            "finderRefresh" => self.refresh_finder(visit, &scope).await?,
            "finderApply" | "finderApplySaved" => {
                self.apply_finder(visit, &scope, value, action == "finderApplySaved")
                    .await?;
            }
            "finderComposed" => {
                let preview = {
                    let state = self.state.borrow();
                    let finder = &state.finder;
                    if finder.busy || !finder.reviewing || finder.effective_session().is_empty() {
                        return Ok(());
                    }
                    finder.composed.clone()
                };
                let started = self.finder_start(visit, Some(preview)).await;
                if started.is_err() || self.state.borrow().error.is_some() {
                    self.finder_check(visit, &scope)?;
                    self.refresh_finder(visit, &scope).await?;
                }
            }
            "finderFree" => {
                if !self.state.borrow().finder.busy {
                    self.finder_start(visit, None).await?;
                }
            }
            "finderDetails" | "finderDetailsRetry" => {
                self.saved_details(visit, &scope, value, action == "finderDetailsRetry")
                    .await?;
            }
            "finderDetailsClose" => {
                let mut state = self.state.borrow_mut();
                state.finder.details.remove(value);
                state.finder.detail_tickets.remove(value);
            }
            _ => self.state.borrow_mut().finder.edit(action, value),
        }
        self.check(visit)?;
        if !Rc::ptr_eq(&self.state.borrow().finder.scope, &scope) {
            return Ok(());
        }
        self.publish_finder_context()?;
        self.render()
    }
}
