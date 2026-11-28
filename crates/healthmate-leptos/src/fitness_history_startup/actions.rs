use super::*;
use healthmate_domain::{
    fitness::{SetIssue, WorkoutSetInput, is_timed_exercise, load_factor, workout_set_issue},
    recommendation::expand_equipment,
};

fn linked_set<'a>(session: &'a Value, id: &str) -> Option<(&'a Value, &'a Value)> {
    session["exercises"].as_array()?.iter().find_map(|e| {
        e["sets"]
            .as_array()?
            .iter()
            .find(|s| s["id"] == id)
            .map(|s| (e, s))
    })
}
fn numeric(raw: &Value) -> f64 {
    raw.as_str()
        .and_then(|s| s.parse::<js_sys::Number>().ok())
        .map(|n| n.value_of())
        .unwrap_or(f64::NAN)
}
impl Inner {
    pub(super) fn local(&self, op: &str, id: &str, v: &str) -> Option<Result<(), JsValue>> {
        if let Err(error) = self.check(self.epoch.get()) {
            return Some(Err(error));
        }
        let mut s = self.state.borrow_mut();
        match op {
            "toggleTrend" => s.trend_open = !s.trend_open,
            "editWeight" | "editAmount" => {
                if s.saving || s.editor.is_null() || s.editor["sessionId"] != id {
                    return Some(Ok(()));
                }
                s.editor[if op == "editWeight" {
                    "weight"
                } else {
                    "amount"
                }] = json!(v);
                s.action_error = None;
            }
            "editSet" => {
                if s.saving {
                    return Some(Ok(()));
                }
                let Some((ex, set)) = s.session(id).and_then(|r| linked_set(r, v)) else {
                    return Some(Ok(()));
                };
                let exercise = text(ex, "exercise_id");
                let timed = is_timed_exercise(&exercise);
                if set["status"] != "logged"
                    || set["legacy_unit_unknown"] != 0
                    || timed == set["duration_seconds"].is_null()
                {
                    return Some(Ok(()));
                }
                let weight =
                    set["weight_kg"].as_f64().unwrap_or(0.) / f64::from(load_factor(&exercise));
                let amount = if timed {
                    &set["duration_seconds"]
                } else {
                    &set["reps"]
                };
                let data = json!({"sessionId":id,"setId":v,"exerciseId":exercise,"timed":timed,"weight":weight.to_string(),"amount":amount.as_f64().map(|n|n.to_string()).unwrap_or_default()});
                s.clear();
                bump(&self.action_rev);
                s.editor = data;
            }
            "requestDelete" => {
                if s.saving || s.session(id).is_none() {
                    return Some(Ok(()));
                }
                s.clear();
                bump(&self.action_rev);
                s.deleting = Some(id.into());
            }
            "clear" => {
                if !s.saving {
                    s.clear();
                    bump(&self.action_rev);
                }
            }
            _ => return None,
        }
        drop(s);
        Some(self.render())
    }
    pub(super) async fn act(&self, k: &str, id: &str, v: &str) -> Result<(), JsValue> {
        if let Some(result) = self.local(k, id, v) {
            return result;
        }
        let rev = self.epoch.get();
        self.check(rev)?;
        match k {
            "refresh" | "retry" => {
                let date = self.state.borrow().today.clone();
                self.load(rev, date).await
            }
            "reloadTrend" => self.trend(rev).await,
            "requestReplay" | "prepareReplay" => self.prepare(rev, id).await,
            "startReplay" => self.replay(rev, id).await,
            "saveSet" => self.revise(rev, id).await,
            "confirmDelete" => self.delete(rev, id).await,
            "back" | "resume" | "navigate" => {
                let path = match k {
                    "back" => "back",
                    "resume" => "/training/session",
                    _ if matches!(
                        v,
                        "/training/today"
                            | "/training/plans"
                            | "/training/exercises"
                            | "/training/history"
                    ) =>
                    {
                        v
                    }
                    _ => return Ok(()),
                };
                self.effect(rev, "navigate", json!(path)).await?;
                Ok(())
            }
            _ => Err(fail("Unknown workout history action.")),
        }
    }
    async fn delete(&self, rev: u32, id: &str) -> Result<(), JsValue> {
        {
            let mut s = self.state.borrow_mut();
            if s.saving || s.deleting.as_deref() != Some(id) || s.session(id).is_none() {
                return Ok(());
            }
            s.saving = true;
            s.action_error = None;
        }
        self.render()?;
        let write = self
            .cmd(rev, json!({"op":"deleteHistorySession","id":id}))
            .await;
        let confirmed = match write {
            Ok(_) => true,
            Err(original) => {
                if !self.current(rev) {
                    return Err(original);
                }
                self.cmd(rev, json!({"op":"getSession","sessionId":id}))
                    .await
                    .is_ok_and(|v| v.is_null())
            }
        };
        self.check(rev)?;
        {
            let mut s = self.state.borrow_mut();
            s.saving = false;
            if confirmed {
                bump(&self.list_rev);
                s.rows.retain(|r| r["id"] != id);
                s.loading = false;
                s.deleting = None;
            } else {
                s.action_error = Some("Không xóa được buổi tập. Thử lại.".into());
            }
        }
        self.render()?;
        if confirmed {
            self.effect(rev, "changed", Value::Null).await?;
            self.trend(rev).await?;
        }
        Ok(())
    }
    async fn revise(&self, rev: u32, id: &str) -> Result<(), JsValue> {
        let edit = {
            let s = self.state.borrow();
            if s.saving || s.editor.is_null() || s.editor["sessionId"] != id {
                return Ok(());
            }
            s.editor.clone()
        };
        let exercise = text(&edit, "exerciseId");
        let factor = f64::from(load_factor(&exercise));
        let timed = edit["timed"] == true;
        let amount = numeric(&edit["amount"]);
        let weight = if js_sys::JsString::from(edit["weight"].as_str().unwrap_or(""))
            .trim()
            .length()
            == 0
        {
            f64::NAN
        } else {
            numeric(&edit["weight"]) * factor
        };
        let input = WorkoutSetInput {
            weight_kg: weight,
            reps: if timed { 0. } else { amount },
            duration_seconds: timed.then_some(amount),
            rest_seconds: 0.,
        };
        if let Some(issue) = workout_set_issue(&exercise, &input) {
            let error = match issue {
                SetIssue::Weight => format!("Nhập mức tạ từ 0 đến {} kg.", 500. / factor),
                SetIssue::Reps => "Nhập số lần nguyên từ 1 đến 100.".into(),
                SetIssue::Duration => "Nhập số giây nguyên từ 1 đến 86.400.".into(),
                SetIssue::Rest => "Dữ liệu nghỉ không hợp lệ.".into(),
            };
            self.state.borrow_mut().action_error = Some(error);
            return self.render();
        }
        let clock = value(&self.sync("clock", &Value::Null)?)?;
        let set_id = text(&edit, "setId");
        {
            let mut s = self.state.borrow_mut();
            s.saving = true;
            s.action_error = None;
        }
        self.render()?;
        let command = json!({
            "op": "reviseCompletedSet",
            "sessionId": id,
            "setId": set_id,
            "now": clock["iso"],
            "input": {
                "weightKg": weight,
                "reps": input.reps,
                "durationSeconds": input.duration_seconds
            }
        });
        let out = self.cmd(rev, command).await;
        let updated = match out {
            Ok(row) => Some(row),
            Err(e) => {
                if !self.current(rev) {
                    return Err(e);
                }
                self.cmd(rev, json!({"op":"getSession","sessionId":id}))
                    .await
                    .ok()
                    .filter(|row| {
                        linked_set(row, &set_id).is_some_and(|(ex, st)| {
                            ex["exercise_id"] == exercise
                                && st["status"] == "logged"
                                && st["legacy_unit_unknown"] == 0
                                && st["weight_kg"].as_f64() == Some(weight)
                                && st["reps"].as_f64() == Some(input.reps)
                                && st["duration_seconds"].as_f64() == input.duration_seconds
                        })
                    })
            }
        };
        self.check(rev)?;
        let ok = {
            let mut s = self.state.borrow_mut();
            s.saving = false;
            if let Some(session) = updated.filter(|row| row["id"] == id)
                && let Some(old) = s.rows.iter_mut().find(|r| r["id"] == id)
            {
                *old = session;
                s.editor = Value::Null;
                s.loading = false;
                bump(&self.list_rev);
                true
            } else {
                s.action_error = Some("Không lưu được thay đổi. Thử lại.".into());
                false
            }
        };
        self.render()?;
        if ok {
            self.effect(rev, "changed", Value::Null).await?;
            self.trend(rev).await?;
        }
        Ok(())
    }
    async fn prepare(&self, rev: u32, id: &str) -> Result<(), JsValue> {
        let source = {
            let mut s = self.state.borrow_mut();
            if s.saving || s.replay_busy {
                return Ok(());
            }
            let Some(row) = s
                .session(id)
                .filter(|r| {
                    r["mode"] == "free"
                        && r["exercises"].as_array().is_some_and(|xs| !xs.is_empty())
                })
                .cloned()
            else {
                return Ok(());
            };
            s.clear();
            s.replay_busy = true;
            row
        };
        let action = bump(&self.action_rev);
        self.render()?;
        let request = async {
            let active = self.cmd(rev, json!({"op": "getActiveSession"})).await?;
            let place = self.cmd(rev, json!({"op": "fitnessDefaultPlace"})).await?;
            let exercises = source["exercises"].as_array().into_iter().flatten();
            let sources: Vec<_> = exercises
                .clone()
                .map(|exercise| {
                    json!({
                        "exerciseId": exercise["exercise_id"],
                        "originalExerciseId": exercise["original_exercise_id"],
                        "sets": exercise["planned_sets"],
                        "repsMin": exercise["planned_min"],
                        "repsMax": exercise["planned_max"],
                        "restSeconds": exercise["planned_rest"],
                        "notes": exercise["planned_notes"]
                    })
                })
                .collect();
            let command = json!({"op": "previewMovements", "placeId": place, "sources": sources});
            let preview = self.cmd(rev, command).await?;
            let equipment: Option<Vec<String>> =
                serde_json::from_value(preview["equipment"].clone())
                    .map_err(|_| fail("Invalid equipment"))?;
            let available = equipment.as_deref().map(expand_equipment);
            let movements = preview["movements"]
                .as_array()
                .ok_or_else(|| fail("Invalid preview"))?;
            let mut labels = Vec::with_capacity(movements.len());
            for movement in movements {
                let id = text(movement, "exerciseId");
                let facts = value(&self.sync("facts", &json!(id))?)?;
                let original = exercises
                    .clone()
                    .find(|exercise| exercise["exercise_id"] == id);
                let name = original
                    .and_then(|exercise| {
                        exercise["exercise_name_vi"]
                            .as_str()
                            .filter(|name| !name.is_empty())
                            .or_else(|| {
                                exercise["exercise_name"]
                                    .as_str()
                                    .filter(|name| !name.is_empty())
                            })
                    })
                    .or_else(|| facts["name"].as_str())
                    .unwrap_or(&id);
                let note = match (&available, facts["required"].as_array()) {
                    (Some(have), Some(required)) => {
                        let missing: Vec<_> = required
                            .iter()
                            .filter_map(Value::as_str)
                            .filter(|key| !have.contains(*key))
                            .map(|key| facts["gearLabels"][key].as_str().unwrap_or(key))
                            .collect();
                        if missing.is_empty() {
                            String::new()
                        } else {
                            format!("Cần {}", missing.join(", "))
                        }
                    }
                    _ => "Chưa đối chiếu dụng cụ".into(),
                };
                labels.push(json!({"name": name, "note": note}));
            }
            Ok::<_, JsValue>((preview, labels, !active.is_null()))
        }
        .await;
        self.check(rev)?;
        if self.action_rev.get() == action {
            let mut s = self.state.borrow_mut();
            s.replay_busy = false;
            match request {
                Ok((p, l, active)) => {
                    s.preview = p;
                    s.preview_id = Some(id.into());
                    s.preview_labels = l;
                    s.active = active;
                }
                Err(_) => s.replay_error = Some("Không mở được bản xem trước. Hãy thử lại.".into()),
            }
        }
        self.render()
    }
    async fn replay(&self, rev: u32, id: &str) -> Result<(), JsValue> {
        let preview = {
            let mut s = self.state.borrow_mut();
            if s.saving || s.replay_busy || s.active || s.preview_id.as_deref() != Some(id) {
                return Ok(());
            }
            s.replay_busy = true;
            s.replay_error = None;
            s.preview.clone()
        };
        let seq = bump(&self.action_rev);
        self.render()?;
        let result = async {
            let place = self.cmd(rev, json!({"op":"fitnessDefaultPlace"})).await?;
            let clock = value(&self.sync("clock", &Value::Null)?)?;
            if self.action_rev.get() != seq {
                return Ok(());
            }
            let command = json!({
                "op": "replaySession",
                "sourceId": id,
                "date": clock["date"],
                "now": clock["iso"],
                "placeId": place,
                "preview": preview
            });
            let new_id = match self.cmd(rev, command).await {
                Ok(id) => id,
                Err(original) => {
                    if self.current(rev) && self.action_rev.get() == seq {
                        let active = self.cmd(rev, json!({"op": "getActiveSession"})).await;
                        if self.current(rev)
                            && self.action_rev.get() == seq
                            && active.is_ok_and(|session| session["id"].is_string())
                        {
                            self.state.borrow_mut().active = true;
                        }
                    }
                    return Err(original);
                }
            };
            if new_id.as_str().is_none_or(|value| value == id) {
                return Err(fail("Không đọc được buổi tập sau khi mở."));
            }
            if self.action_rev.get() != seq {
                return Ok(());
            }
            self.state.borrow_mut().active = true;
            self.effect(rev, "changed", Value::Null).await?;
            let next = self
                .cmd(rev, json!({"op": "getSession", "sessionId": new_id}))
                .await?;
            if next["id"] != new_id || next["source_session_id"] != id {
                return Err(fail("Không đọc được buổi tập sau khi mở."));
            }
            self.cmd(
                rev,
                json!({"op": "fitnessLastSets", "placeId": next["place_id"]}),
            )
            .await?;
            if self.action_rev.get() == seq {
                self.effect(rev, "navigate", json!("/training/session"))
                    .await?;
            }
            Ok::<(), JsValue>(())
        }
        .await;
        if !self.current(rev) {
            return Ok(());
        }
        if self.action_rev.get() == seq {
            let mut s = self.state.borrow_mut();
            s.replay_busy = false;
            if let Err(e) = result {
                let msg = message(&e);
                s.replay_error = Some(if msg.is_empty() {
                    "Không mở được buổi tập. Hãy thử lại.".into()
                } else {
                    msg
                });
            }
        }
        self.render()
    }
}
