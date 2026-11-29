use super::{
    controller::{Controller, failure, message},
    editor::{Editor, same_days},
};
use healthmate_domain::{
    dates::{age_on_date, parse_local_date},
    recommendation::{TrainingDay, WorkoutPreferences, workout_draft_issue},
};
use serde_json::{Value, json};
use wasm_bindgen::JsValue;

impl Controller {
    pub(super) fn finder_context(&self, context: Value) -> Result<(), JsValue> {
        let mut s = self.state.borrow_mut();
        if !context.is_null() && s.ai_context == context {
            return Ok(());
        }
        s.ai_revision = s.ai_revision.wrapping_add(1);
        s.ai_busy = false;
        s.ai_context = context;
        s.ai_draft = Value::Null;
        s.ai_rationale = Value::Null;
        s.ai_expected = Value::Null;
        s.ai_ticket = None;
        Ok(())
    }
    async fn ticket(&self, visit: u32, command: &Value, ai: bool) -> Result<String, JsValue> {
        {
            let s = self.state.borrow();
            let existing = if ai { &s.ai_ticket } else { &s.editor_ticket };
            if let Some((prior, id)) = existing
                && prior == command
            {
                return Ok(id.clone());
            }
        }
        let uuid = self
            .effect(visit, "uuid", Value::Null)
            .await?
            .as_str()
            .ok_or_else(|| failure("Missing workout plan request ID."))?
            .to_owned();
        let mut s = self.state.borrow_mut();
        let slot = if ai {
            &mut s.ai_ticket
        } else {
            &mut s.editor_ticket
        };
        *slot = Some((command.clone(), uuid.clone()));
        Ok(uuid)
    }
    pub(super) async fn persist_plan(
        &self,
        visit: u32,
        source: &Value,
        draft: &Value,
        expected: Option<&Value>,
        ai: bool,
        request_id: &str,
    ) -> Result<String, JsValue> {
        let mut command = json!({"op":if ai{"createFitnessAiPlan"}else{"saveFitnessPlan"},"draft":draft,"requestId":request_id});
        if !ai {
            command["sourceId"] = source["id"].clone();
        }
        if let Some(expected) = expected {
            command["expectedActiveId"] = expected.clone();
        }
        let target = if !ai && source["source"] == "custom" {
            source["id"].as_str().unwrap_or(request_id)
        } else {
            request_id
        };
        let prior = self.state.borrow().receipts.get(request_id).copied();
        let revision = self.state.borrow().ai_revision;
        let mut confirmed = false;
        if let Some(acknowledged) = prior {
            confirmed = self.plan_receipt(visit, request_id, target, ai).await?;
            if (acknowledged && !confirmed)
                || (confirmed && self.plan_written(visit, target, draft, ai).await? != Some(true))
            {
                return Err(failure(
                    "Giáo án đã thay đổi. Mở lại giáo án đang dùng để chỉnh sửa.",
                ));
            }
        }
        if !confirmed {
            if ai && self.state.borrow().ai_revision != revision {
                return Err(failure("Bản nháp đã thay đổi."));
            }
            self.state
                .borrow_mut()
                .receipts
                .insert(request_id.into(), false);
            let written = self.cmd(visit, command).await;
            self.check(visit)?;
            match written {
                Ok(reply) if reply == target => {}
                Ok(_) => return Err(failure("Không đọc được giáo án vừa lưu.")),
                Err(err) => {
                    let msg = message(&err);
                    if msg.starts_with("TrainingPlanRepository:")
                        || msg.starts_with("Giáo án đang dùng đã thay đổi")
                        || msg.starts_with("Nhập tên giáo án")
                    {
                        self.state.borrow_mut().receipts.remove(request_id);
                        return Err(err);
                    }
                    if !self.plan_receipt(visit, request_id, target, ai).await?
                        || self.plan_written(visit, target, draft, ai).await? != Some(true)
                    {
                        return Err(err);
                    }
                }
            }
        }
        self.state
            .borrow_mut()
            .receipts
            .insert(request_id.into(), true);
        if ai {
            let summary = self
                .cmd(visit, json!({"op":"fitnessPlanSummary","id":target}))
                .await?;
            if summary["id"] != target {
                return Err(failure(
                    "TrainingPlanRepository: failed to create AI custom plan.",
                ));
            }
        }
        Ok(target.to_owned())
    }
    async fn plan_receipt(
        &self,
        visit: u32,
        request_id: &str,
        target: &str,
        ai: bool,
    ) -> Result<bool, JsValue> {
        let receipt = self
            .cmd(
                visit,
                json!({"op":"fitnessPlanReceipt","requestId":request_id}),
            )
            .await?;
        if receipt.is_null() {
            return Ok(false);
        }
        let kind = if ai {
            "createFitnessAiPlan"
        } else {
            "saveFitnessPlan"
        };
        if receipt["planId"] != target || receipt["kind"] != kind {
            return Err(failure("Mã yêu cầu đã dùng cho thay đổi giáo án khác."));
        }
        Ok(true)
    }
    async fn plan_written(
        &self,
        visit: u32,
        target: &str,
        draft: &Value,
        ai: bool,
    ) -> Result<Option<bool>, JsValue> {
        let row = self
            .cmd(visit, json!({"op":"fitnessPlanSummary","id":target}))
            .await?;
        if row.is_null() {
            return Ok(None);
        }
        let name = draft["name"].as_str().unwrap_or_default();
        let name = if ai {
            name
        } else {
            name.trim_matches(|c: char| c == '\u{feff}' || (c != '\u{85}' && c.is_whitespace()))
        };
        if row["id"] != target
            || row["is_active"] != 1
            || row["source"] != if ai { "ai" } else { "custom" }
            || row["name"] != name
            || (ai && row["description"] != draft["description"])
        {
            return Ok(Some(false));
        }
        let days = self
            .cmd(visit, json!({"op":"fitnessPlanDays","id":target}))
            .await?;
        Ok(Some(same_days(&days, draft)))
    }
    pub(super) async fn start_session(
        &self,
        visit: u32,
        kind: &str,
        payload: Value,
    ) -> Result<(), JsValue> {
        {
            let mut s = self.state.borrow_mut();
            if s.saving {
                return Ok(());
            }
            if kind == "guided"
                && (s.active
                    || !s.active_plan["days"].as_array().is_some_and(|days| {
                        days.iter().any(|d| {
                            d["id"] == payload
                                && d["is_rest_day"] == 0
                                && d["exercises"].as_array().is_some_and(|e| !e.is_empty())
                        })
                    }))
            {
                return Ok(());
            }
            s.saving = true;
            s.error = None;
        }
        self.render()?;
        let start = async {
            let place = if kind == "composed" {
                payload["placeId"].clone()
            } else {
                self.cmd(visit, json!({"op":"fitnessDefaultPlace"})).await?
            };
            let clock = self.effect(visit, "clock", Value::Null).await?;
            let mut cmd = json!({"placeId":place,"date":clock["date"],"now":clock["iso"]});
            match kind {
                "guided" => {
                    cmd["op"] = json!("startGuidedSession");
                    cmd["dayId"] = payload;
                }
                "free" => cmd["op"] = json!("startFreeSession"),
                "composed" => {
                    cmd["op"] = json!("startComposedSession");
                    cmd["exercises"] = payload["draft"].clone();
                    cmd["preview"] = payload;
                }
                _ => return Err(failure("Invalid workout start.")),
            }
            let id = self.cmd(visit, cmd).await?;
            if !id.is_string() {
                return Err(failure("Không đọc được buổi tập sau khi mở."));
            }
            self.state.borrow_mut().active = true;
            self.effect(visit, "changed", Value::Null).await?;
            let session = self
                .cmd(visit, json!({"op":"getSession","sessionId":id}))
                .await?;
            if session["id"] != id {
                return Err(failure("Không đọc được buổi tập sau khi mở."));
            }
            self.cmd(
                visit,
                json!({"op":"fitnessLastSets","placeId":session["place_id"]}),
            )
            .await?;
            Ok::<(), JsValue>(())
        }
        .await;
        self.check(visit)?;
        self.state.borrow_mut().saving = false;
        match start {
            Ok(()) => {
                self.render()?;
                self.effect(visit, "navigate", json!("/training/session"))
                    .await?;
            }
            Err(error) => {
                if let Ok(active) = self.cmd(visit, json!({"op":"getActiveSession"})).await {
                    self.state.borrow_mut().active = active["id"].is_string();
                }
                self.check(visit)?;
                self.state.borrow_mut().error = Some(message(&error));
                self.render()?;
            }
        }
        Ok(())
    }

    pub(super) async fn edit_action(
        &self,
        visit: u32,
        name: &str,
        value: &str,
    ) -> Result<(), JsValue> {
        if name == "editPlan" {
            let mut state = self.state.borrow_mut();
            if state.loading
                || state.ai_busy
                || state.saving
                || state.active
                || state.active_plan["id"] != value
            {
                return Ok(());
            }
            let plan = state.active_plan.clone();
            state.editor = Some(Editor::open(plan));
            state.editor_ticket = None;
        } else if name == "editorCancel" {
            if self.state.borrow().saving {
                return Ok(());
            }
            self.state.borrow_mut().editor = None;
            self.state.borrow_mut().editor_ticket = None;
            self.effect(visit, "closeEditor", Value::Null).await?;
            return self.render();
        } else if name == "editorSave" {
            return self.save_editor(visit).await;
        } else {
            let mut state = self.state.borrow_mut();
            if state.saving {
                return Ok(());
            }
            let items = state.exercises.clone();
            let Some(editor) = &mut state.editor else {
                return Ok(());
            };
            editor.action(name, value, &items);
        }
        let (view, available) = {
            let s = self.state.borrow();
            let Some(editor) = &s.editor else {
                return Ok(());
            };
            (
                editor.view(&s.exercises, s.saving),
                if name == "editorPick" {
                    Some(json!(editor.available(&s.exercises)))
                } else {
                    None
                },
            )
        };
        self.effect(visit, "showEditor", view).await?;
        if let Some(items) = available {
            self.effect(visit, "showPicker", items).await?;
        }
        if matches!(name, "editorSelect" | "editorClosePick") {
            self.effect(visit, "closePicker", Value::Null).await?;
        }
        self.render()
    }
    async fn save_editor(&self, visit: u32) -> Result<(), JsValue> {
        let (source, draft, saving_view) = {
            let mut s = self.state.borrow_mut();
            if s.saving || s.editor.is_none() {
                return Ok(());
            }
            s.saving = true;
            s.error = None;
            let Some(e) = s.editor.as_ref() else {
                return Ok(());
            };
            (e.source.clone(), e.draft(), e.view(&s.exercises, true))
        };
        let saved = async {
            self.effect(visit, "showEditor", saving_view).await?;
            let key = json!([source["id"], draft]);
            let ticket = self.ticket(visit, &key, false).await?;
            self.persist_plan(visit, &source, &draft, None, false, &ticket)
                .await?;
            self.effect(visit, "changed", Value::Null).await?;
            self.effect(visit, "reminders", Value::Null).await?;
            let day = self.state.borrow().today.clone();
            Box::pin(self.load(visit, day, false)).await?;
            if let Some(err) = self.state.borrow().error.clone() {
                return Err(failure(&err));
            }
            Ok::<(), JsValue>(())
        }
        .await;
        self.check(visit)?;
        self.state.borrow_mut().saving = false;
        if let Err(e) = saved {
            let issue = message(&e);
            let view = {
                let mut s = self.state.borrow_mut();
                s.error = Some(issue.clone());
                let rows = s.exercises.clone();
                let Some(editor) = s.editor.as_mut() else {
                    return Ok(());
                };
                editor.error = Some(issue);
                editor.view(&rows, false)
            };
            self.effect(visit, "showEditor", view).await?;
        } else {
            {
                let mut s = self.state.borrow_mut();
                s.editor = None;
                if let Some((_, id)) = s.editor_ticket.take() {
                    s.receipts.remove(&id);
                }
                s.success = Some("Đã lưu giáo án cá nhân.".into());
            }
            self.effect(visit, "closeEditor", Value::Null).await?;
        }
        self.render()
    }

    pub(super) async fn ai_action(&self, visit: u32, name: &str) -> Result<(), JsValue> {
        if name == "aiDismiss" {
            {
                let mut s = self.state.borrow_mut();
                s.ai_revision = s.ai_revision.wrapping_add(1);
                s.ai_busy = false;
                s.ai_draft = Value::Null;
                s.ai_rationale = Value::Null;
                s.ai_expected = Value::Null;
                s.ai_ticket = None;
            }
            return self.render();
        }
        let click = {
            let s = self.state.borrow();
            if name != "environment"
                && (s.ai_busy
                    || s.ai_context.is_null()
                    || (name == "aiAccept" && s.ai_draft.is_null()))
            {
                return Ok(());
            }
            (
                s.ai_revision,
                s.ai_context.clone(),
                s.ai_draft.clone(),
                s.active_plan["id"].clone(),
            )
        };
        let environment = self.effect(visit, "environment", Value::Null).await?;
        {
            let s = self.state.borrow();
            if s.ai_revision != click.0
                || s.ai_context != click.1
                || (name == "aiAccept" && s.ai_draft != click.2)
                || (name == "aiGenerate" && s.active_plan["id"] != click.3)
            {
                return Ok(());
            }
        }
        self.state.borrow_mut().environment = environment.clone();
        if name == "environment" {
            return self.render();
        }
        let profile = &environment["profile"];
        let age = parse_local_date(&self.state.borrow().today)
            .and_then(|today| age_on_date(profile["birth_date"].as_str(), today));
        let (version, context, expected, input, draft) = {
            let mut s = self.state.borrow_mut();
            if s.ai_busy || s.ai_context.is_null() {
                return Ok(());
            }
            let issue = if name == "aiGenerate" && environment["online"] == false {
                Some("Cần kết nối mạng để tạo giáo án AI.")
            } else if name == "aiGenerate" && age.unwrap_or_default() < 18 {
                Some("Gợi ý tự động dành cho người từ 18 tuổi có ngày sinh trong hồ sơ.")
            } else if name == "aiAccept" && (age.unwrap_or_default() < 18 || s.active) {
                Some("Kiểm tra ngày sinh và kết thúc buổi đang tập trước khi chọn giáo án.")
            } else {
                None
            };
            if let Some(issue) = issue {
                s.error = Some(issue.into());
                drop(s);
                return self.render();
            }
            if (name == "aiGenerate" && (environment["configured"] != true || s.active))
                || (name == "aiAccept" && s.ai_draft.is_null())
            {
                return Ok(());
            }
            s.ai_busy = true;
            s.error = None;
            s.ai_revision = s.ai_revision.wrapping_add(1);
            if name == "aiGenerate" {
                s.ai_draft = Value::Null;
                s.ai_ticket = None;
                s.ai_expected = s.active_plan["id"].clone();
            }
            (
                s.ai_revision,
                s.ai_context.clone(),
                s.ai_expected.clone(),
                json!({"preferences":s.ai_context,
                "profile":profile,"exercises":s.exercises,"progress":s.progress}),
                s.ai_draft.clone(),
            )
        };
        self.render()?;
        let result = match name {
            "aiGenerate" => self.effect(visit, "requestAi", input).await,
            "aiAccept" => {
                async {
                    let prefs: WorkoutPreferences =
                        serde_json::from_value(context).map_err(|e| failure(&e.to_string()))?;
                    let days: Vec<TrainingDay> = serde_json::from_value(draft["days"].clone())
                        .map_err(|e| failure(&e.to_string()))?;
                    if let Some(issue) = workout_draft_issue(&prefs, &days) {
                        return Err(failure(&issue));
                    }
                    let ticket = self.ticket(visit, &json!([draft, expected]), true).await?;
                    if self.state.borrow().ai_revision != version {
                        return Err(failure("Bản nháp đã thay đổi."));
                    }
                    self.cmd(visit, json!({"op":"seedFitnessExercises"}))
                        .await?;
                    if self.state.borrow().ai_revision != version {
                        return Err(failure("Bản nháp đã thay đổi."));
                    }
                    self.persist_plan(visit, &Value::Null, &draft, Some(&expected), true, &ticket)
                        .await?;
                    Ok(Value::Null)
                }
                .await
            }
            _ => Err(failure("Unknown workout plan AI action.")),
        };
        self.check(visit)?;
        if self.state.borrow().ai_revision != version {
            if name == "aiAccept" && result.is_ok() {
                self.effect(visit, "changed", Value::Null).await?;
                self.effect(visit, "reminders", Value::Null).await?;
                let day = self.state.borrow().today.clone();
                Box::pin(self.load(visit, day, false)).await?;
            }
            return Ok(());
        }
        self.state.borrow_mut().ai_busy = false;
        match result {
            Ok(value) if name == "aiGenerate" => {
                let mut s = self.state.borrow_mut();
                if s.active_plan["id"] == expected {
                    s.ai_rationale = value["rationale"].clone();
                    s.ai_draft = value;
                }
            }
            Ok(_) => {
                {
                    let mut s = self.state.borrow_mut();
                    if let Some((_, id)) = s.ai_ticket.take() {
                        s.receipts.remove(&id);
                    }
                }
                self.finder_context(Value::Null)?;
                self.effect(visit, "changed", Value::Null).await?;
                self.effect(visit, "reminders", Value::Null).await?;
                let day = self.state.borrow().today.clone();
                Box::pin(self.load(visit, day, false)).await?;
                if self.state.borrow().error.is_none() {
                    self.state.borrow_mut().success = Some("Đã chọn giáo án.".into());
                    self.effect(visit, "navigate", json!("/training/today"))
                        .await?;
                }
            }
            Err(e) => {
                self.state.borrow_mut().error = Some(message(&e));
            }
        }
        self.render()
    }
}
