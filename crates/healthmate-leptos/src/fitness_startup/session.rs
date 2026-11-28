use super::*;
use crate::workout_session::{
    encode_workout_draft, prepare_workout_log, prepare_workout_skip, recover_workout_draft,
    repeat_workout_draft, workout_draft_key,
};
impl Inner {
    fn storage_key(&self, id: &str) -> String {
        String::from(workout_draft_key(&self.owner.clone().into(), &id.into()))
    }
    fn read(&self, k: &str) -> JsValue {
        self.sync("read", &json!(k)).unwrap_or(JsValue::NULL)
    }
    fn write(&self, k: &str, v: &str) {
        let _ = self.sync("write", &json!({"key":k,"value":v}));
    }
    pub(super) fn select(&self, prefer: Option<&str>) -> Result<(), JsValue> {
        let (session, last, selected) = {
            let s = self.state.borrow();
            (
                s.session.clone(),
                s.home["last"].clone(),
                s.selected.clone(),
            )
        };
        let Some(moves) = session["exercises"].as_array() else {
            self.state.borrow_mut().selected.clear();
            return Ok(());
        };
        let key = self.storage_key(&format!("cursor:{}", text(&session, "id")));
        let cursor = self.read(&key).as_string().unwrap_or_default();
        let chosen = prefer
            .and_then(|id| moves.iter().find(|m| m["id"] == id))
            .or_else(|| moves.iter().find(|m| m["id"] == selected))
            .or_else(|| moves.iter().find(|m| m["id"] == cursor))
            .or_else(|| moves.first());
        let Some(ex) = chosen else {
            self.state.borrow_mut().selected.clear();
            return Ok(());
        };
        let id = text(ex, "id");
        let raw = self.read(&self.storage_key(&id));
        let slot = self.sync("uuid", &Value::Null)?;
        let prior = last
            .as_array()
            .and_then(|xs| xs.iter().find(|x| x["exercise_id"] == ex["exercise_id"]))
            .cloned()
            .unwrap_or(Value::Null);
        let recovered =
            json_value(recover_workout_draft(&js(ex)?, &js(&prior)?, &slot, &raw)?.into())?;
        {
            let mut s = self.state.borrow_mut();
            s.draft = recovered["draft"].clone();
            s.slot = text(&recovered, "slot");
            s.selected = id.clone();
        }
        self.write(&key, &id);
        Ok(())
    }
    pub(super) fn selected(&self) -> Value {
        let s = self.state.borrow();
        s.session["exercises"]
            .as_array()
            .and_then(|m| m.iter().find(|e| e["id"] == s.selected))
            .cloned()
            .unwrap_or(Value::Null)
    }
    fn persist(&self) -> Result<(), JsValue> {
        let ex = self.selected();
        if ex.is_null() {
            return Ok(());
        }
        let s = self.state.borrow();
        let packed = encode_workout_draft(
            &js(&s.draft)?.unchecked_into::<js_sys::Object>(),
            &s.slot.clone().into(),
            &text(&ex, "exercise_id").into(),
        )?;
        self.write(&self.storage_key(&s.selected), &String::from(packed));
        Ok(())
    }
    pub(super) fn local(&self, kind: &str, value: &str) -> Option<Result<(), JsValue>> {
        if !self.current(self.epoch.get()) {
            return Some(Err(fail("Workout account changed.")));
        }
        if let Some(result) = self.pick_local(kind, value) {
            return Some(result);
        }
        let k = match kind {
            "weight" => "weightKg",
            "reps" => "reps",
            "rest" => "restSeconds",
            "notes" => "notes",
            "effort" => "effort",
            "selectExercise" => return Some(self.select(Some(value)).and_then(|_| self.render())),
            _ => return None,
        };
        let mut s = self.state.borrow_mut();
        if s.draft.is_null() {
            return Some(Ok(()));
        }
        s.draft[k] = if k == "effort" && s.draft[k] == value {
            Value::Null
        } else {
            json!(value)
        };
        drop(s);
        Some(self.persist().and_then(|_| self.render()))
    }
    pub(super) async fn run(&self, kind: &str, value: &str) -> Result<(), JsValue> {
        if let Some(r) = self.local(kind, value) {
            return r;
        }
        if self.busy.replace(true) {
            return Ok(());
        }
        let rev = self.epoch.get();
        self.state.borrow_mut().error.clear();
        let r = match self.render() {
            Ok(()) => self.dispatch(rev, kind, value).await,
            Err(error) => Err(error),
        };
        if self.epoch.get() == rev {
            self.busy.set(false);
            if let Err(e) = &r {
                if self.current(rev) {
                    self.set_error(e);
                }
            } else {
                self.render()?;
            }
        }
        r
    }
    async fn dispatch(&self, rev: u32, kind: &str, value: &str) -> Result<(), JsValue> {
        let now = self.clock_value()?;
        let iso = &now["iso"];
        let millis = now["millis"].as_f64().unwrap_or_default();
        let (session, home, mut draft, slot, date) = {
            let s = self.state.borrow();
            (
                s.session.clone(),
                s.home.clone(),
                s.draft.clone(),
                s.slot.clone(),
                s.date.clone(),
            )
        };
        let ex = self.selected();
        let kind = if kind == "repeatLastSet" {
            let previous = ex["sets"]
                .as_array()
                .and_then(|sets| {
                    sets.iter()
                        .rev()
                        .find(|r| r["status"] == "logged" && r["legacy_unit_unknown"] != 1)
                })
                .ok_or_else(|| fail("Chưa có hiệp nào để lặp lại."))?;
            draft = json_value(
                repeat_workout_draft(&text(&ex, "exercise_id"), &js(previous)?)?.into(),
            )?;
            self.state.borrow_mut().draft = draft.clone();
            "logSet"
        } else {
            kind
        };
        match kind {
            "substitute" | "subReason" | "subGear" | "subSelect" | "subApply" | "subClose"
            | "subPlace" => return self.substitution(rev, kind, value).await,
            "guide" => {
                if !ex.is_null() {
                    let guide = json_value(self.sync("guide", &ex["exercise_id"])?)?;
                    self.state.borrow_mut().guide = json!({"id":ex["exercise_id"],"name":super::frame::title(&ex),"guide":guide});
                }
            }
            "deleteSet" | "removeExercise" | "cancel" | "undo" | "dismissUndo" => {
                return self.edit(rev, kind, value).await;
            }
            "free" | "guided" => {
                if kind == "guided"
                    && (!home["day"]["id"].is_string() || home["day"]["is_rest_day"] == 1)
                {
                    return Err(fail(
                        "Hôm nay là ngày nghỉ hoặc chưa có giáo án đang hoạt động.",
                    ));
                }
                let place = self.effect(rev, "defaultPlace", Value::Null).await?;
                let started = self.clock_value()?;
                let mut c = json!({"op":"startFreeSession","placeId":place,"date":started["date"],"now":started["iso"]});
                if kind == "guided" {
                    c["op"] = json!("startGuidedSession");
                    c["dayId"] = home["day"]["id"].clone();
                }
                let id = self.command(rev, c).await?;
                if !id.is_string() {
                    return Err(fail("Không đọc được buổi tập vừa mở."));
                }
                let row = self
                    .command(rev, json!({"op":"getSession","sessionId":id}))
                    .await?;
                if row.is_null() {
                    return Err(fail("Không đọc được buổi tập vừa mở."));
                }
                let last = self
                    .effect(rev, "lastSets", row["place_id"].clone())
                    .await?;
                {
                    let mut s = self.state.borrow_mut();
                    s.home["last"] = last;
                    s.session = row;
                    s.summary = Value::Null;
                    s.success = if kind == "guided" {
                        "Đã bắt đầu buổi tập theo giáo án."
                    } else {
                        "Đã bắt đầu buổi tập tự do."
                    }
                    .into();
                }
                self.select(None)?;
                self.effect(rev, "navigate", json!("/training/session"))
                    .await?;
            }
            "resume" | "plans" | "today" | "history" | "exercises" | "back" => {
                let path = match kind {
                    "resume" => "/training/session",
                    "plans" => "/training/plans",
                    "history" => "/training/history",
                    "exercises" => "/training/exercises",
                    "back" if self.state.borrow().route == "/training/today" => "back",
                    _ => "/training/today",
                };
                self.effect(rev, "navigate", json!(path)).await?;
            }
            "logSet" | "skipSet" => {
                if ex.is_null() {
                    return Err(fail(if kind == "logSet" {
                        "Chọn một bài tập trước khi ghi hiệp."
                    } else {
                        "Chọn một bài tập trước khi bỏ qua hiệp."
                    }));
                }
                let id = text(&ex, "exercise_id");
                let c = if kind == "logSet" {
                    let prepared = json_value(prepare_workout_log(&id, &js(&draft)?)?.into())?;
                    if prepared["ok"] == false {
                        return Err(fail(&text(&prepared, "message")));
                    }
                    json!({"op":"addSet","exerciseId":ex["id"],"setId":slot,"input":prepared["value"],"now":iso})
                } else {
                    let h = json_value(prepare_workout_skip(&id, &js(&draft)?)?.into())?;
                    json!({"op":"skipSet","exerciseId":ex["id"],"setId":slot,"weightKg":h["weightKg"],"reps":h["reps"]})
                };
                self.persist()?;
                let response = self.command(rev, c.clone()).await?;
                if response["session"]["id"] != session["id"] {
                    return Err(fail("Không đọc được buổi tập."));
                }
                {
                    let mut s = self.state.borrow_mut();
                    s.session = response["session"].clone();
                    s.success = if kind == "logSet" {
                        "Đã ghi hiệp tập."
                    } else {
                        "Đã bỏ qua hiệp."
                    }
                    .into();
                    if kind == "logSet" {
                        s.rest = c["input"]["restSeconds"].as_f64().unwrap_or(0.);
                        let mut clock = self.clock.borrow_mut();
                        clock.reset(s.rest);
                        clock.start(self.clock_value()?["millis"].as_f64().unwrap_or(millis));
                    }
                }
                let _ = self.sync("remove", &json!(self.storage_key(&text(&ex, "id"))));
                if self.state.borrow().selected == text(&ex, "id") {
                    self.select(Some(&text(&ex, "id")))?;
                }
            }
            "finish" => {
                if !session["exercises"].as_array().is_some_and(|xs| {
                    xs.iter().any(|e| {
                        e["sets"]
                            .as_array()
                            .is_some_and(|sets| sets.iter().any(|s| s["status"] == "logged"))
                    })
                }) {
                    return Err(fail("Ghi ít nhất một hiệp trước khi hoàn thành buổi tập."));
                }
                self.command(
                    rev,
                    json!({"op":"completeSession","sessionId":session["id"],"now":iso}),
                )
                .await?;
                let summary = self
                    .command(rev, json!({"op":"completionSummary","id":session["id"]}))
                    .await?;
                {
                    let mut s = self.state.borrow_mut();
                    s.summary = if summary.is_null() { session } else { summary };
                    s.session = Value::Null;
                    s.selected.clear();
                    s.rest = 0.;
                    s.success = "Đã hoàn thành buổi tập.".into();
                }
                self.clock.borrow_mut().reset(0.);
                self.effect(rev, "changed", Value::Null).await?;
                self.load(rev, date).await?;
            }
            "retry" => {
                self.state.borrow_mut().loading = true;
                self.render()?;
                self.seed(rev).await?;
                self.load(rev, date).await?;
            }
            "timerStart" => {
                self.clock.borrow_mut().start(millis);
            }
            "timerReset" => {
                self.clock.borrow_mut().reset(self.state.borrow().rest);
            }
            "picker" => self.open_picker(rev).await?,
            "pickerSave" => self.save_picker_place(rev).await?,
            "pick" => {
                {
                    let s = self.state.borrow();
                    if !s.picker
                        || !s.discovery.results["rows"]
                            .as_array()
                            .is_some_and(|a| a.iter().any(|e| e["id"] == value))
                    {
                        return Ok(());
                    }
                }
                let id=self.command(rev,json!({"op":"addExerciseToSession","sessionId":session["id"],"exerciseId":value})).await?;
                self.command(rev, json!({"op":"getWorkoutExercise","id":id}))
                    .await?;
                let next = self
                    .command(rev, json!({"op":"getSession","sessionId":session["id"]}))
                    .await?;
                {
                    let mut s = self.state.borrow_mut();
                    s.session = next;
                    s.picker = false;
                    s.success = "Đã thêm bài vào buổi tập.".into();
                }
                self.select(id.as_str())?;
            }
            "saveNote" | "nextLoad" => {
                let values: Value =
                    serde_json::from_str(value).map_err(|_| fail("Invalid workout review."))?;
                let id = values[0]
                    .as_str()
                    .ok_or_else(|| fail("Invalid workout movement."))?;
                let summary = self.state.borrow().summary.clone();
                if !summary["exercises"]
                    .as_array()
                    .is_some_and(|moves| moves.iter().any(|e| e["id"] == id))
                {
                    return Err(fail("Workout account changed."));
                }
                let command = if kind == "saveNote" {
                    json!({"op":"recordCompletionNote","id":id,"note":values[1]})
                } else {
                    json!({"op":"confirmNextLoad","id":id,"kg":values[1]})
                };
                self.command(rev, command).await?;
                let updated = self
                    .command(rev, json!({"op":"completionSummary","id":summary["id"]}))
                    .await?;
                if updated["id"] == summary["id"] {
                    self.state.borrow_mut().summary = updated;
                }
            }
            "dismiss" => {
                if self.picker_back()? {
                    return Ok(());
                }
                let had_summary = !self.state.borrow().summary.is_null();
                {
                    let mut s = self.state.borrow_mut();
                    s.summary = Value::Null;
                    s.picker = false;
                    s.guide = Value::Null;
                }
                if had_summary {
                    self.effect(rev, "navigate", json!("/training/today"))
                        .await?;
                }
            }
            "reveal" => {
                self.effect(rev, "reveal", Value::Null).await?;
            }
            _ => return Err(fail("Unknown workout action.")),
        }
        Ok(())
    }
}
