use super::frame::Frame;
use super::{editor::Editor, finder::Finder};
use js_sys::{Function, Promise, Reflect};
use serde_json::{Map, Value, json};
use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    rc::Rc,
};
use wasm_bindgen::{JsCast, prelude::*};
use wasm_bindgen_futures::{JsFuture, future_to_promise, spawn_local};
use web_sys::HtmlElement;

pub(super) fn failure(message: &str) -> JsValue {
    js_sys::Error::new(message).into()
}
pub(super) fn message(error: &JsValue) -> String {
    Reflect::get(error, &"message".into())
        .ok()
        .and_then(|v| v.as_string())
        .unwrap_or_else(|| "FitnessStore: thao tác thất bại.".into())
}
fn javascript(v: &Value) -> Result<JsValue, JsValue> {
    js_sys::JSON::parse(&v.to_string())
}
fn json_value(v: &JsValue) -> Result<Value, JsValue> {
    if v.is_undefined() || v.is_null() {
        return Ok(Value::Null);
    }
    serde_json::from_str(&js_sys::JSON::stringify(v)?.as_string().unwrap_or_default())
        .map_err(|e| failure(&e.to_string()))
}
#[derive(Default)]
pub(super) struct State {
    pub(super) today: String,
    pub(super) plans: Vec<Value>,
    pub(super) active_plan: Value,
    pub(super) active: bool,
    pub(super) progress: Value,
    pub(super) exercises: Value,
    selected: Option<String>,
    pub(super) manual: bool,
    pub(super) loading: bool,
    pub(super) saving: bool,
    pub(super) show_finder: bool,
    pub(super) finder: Finder,
    pub(super) editor: Option<Editor>,
    pub(super) editor_ticket: Option<(Value, String)>,
    pub(super) ai_ticket: Option<(Value, String)>,
    pub(super) receipts: HashMap<String, bool>,
    pub(super) ai_context: Value,
    pub(super) ai_draft: Value,
    pub(super) ai_expected: Value,
    pub(super) ai_rationale: Value,
    pub(super) ai_revision: u32,
    pub(super) ai_busy: bool,
    pub(super) environment: Value,
    pub(super) guide: Option<String>,
    details: Map<String, Value>,
    tickets: HashMap<String, u32>,
    pub(super) error: Option<String>,
    pub(super) success: Option<String>,
}
pub(super) struct Controller {
    effects: Function,
    frame: RefCell<Option<Frame>>,
    pub(super) state: RefCell<State>,
    visit: Cell<u32>,
    revision: Cell<u32>,
    visible: Cell<bool>,
    seeded: Cell<bool>,
}
fn bump(value: &Cell<u32>) -> u32 {
    let next = value.get().wrapping_add(1);
    value.set(next);
    next
}
impl Controller {
    fn current(&self, visit: u32) -> bool {
        self.visible.get()
            && self.visit.get() == visit
            && self
                .effects
                .call1(&JsValue::NULL, &"current".into())
                .ok()
                .and_then(|v| v.as_bool())
                == Some(true)
    }
    pub(super) fn check(&self, visit: u32) -> Result<(), JsValue> {
        if self.current(visit) {
            return Ok(());
        }
        if self.visit.get() == visit && self.visible.get() {
            self.detach();
        }
        Err(failure("Workout account changed."))
    }
    fn detach(&self) {
        bump(&self.visit);
        self.visible.set(false);
        self.frame.borrow_mut().take();
        let mut s = self.state.borrow_mut();
        s.saving = false;
        s.loading = false;
        s.details.clear();
        s.tickets.clear();
        s.finder.reset_pending();
        s.editor = None;
        s.guide = None;
        s.ai_revision = s.ai_revision.wrapping_add(1);
        s.ai_busy = false;
    }
    pub(super) async fn effect(
        &self,
        visit: u32,
        name: &str,
        arg: Value,
    ) -> Result<Value, JsValue> {
        self.check(visit)?;
        let returned = self
            .effects
            .call2(&JsValue::NULL, &name.into(), &javascript(&arg)?);
        let result = match returned {
            Ok(v) => JsFuture::from(Promise::resolve(&v)).await,
            Err(e) => Err(e),
        };
        self.check(visit)?;
        json_value(&result?)
    }
    pub(super) async fn cmd(&self, visit: u32, arg: Value) -> Result<Value, JsValue> {
        self.effect(visit, "command", arg).await
    }
    pub(super) fn purposes(&self, day: &mut Value) -> Result<(), JsValue> {
        if let Some(exercises) = day["exercises"].as_array_mut() {
            for exercise in exercises {
                let purpose = self.effects.call2(
                    &JsValue::NULL,
                    &"purpose".into(),
                    &javascript(exercise)?,
                )?;
                exercise["purpose"] = json!(purpose.as_string().unwrap_or_default());
                exercise["last"] = Value::Null;
            }
        }
        Ok(())
    }
    fn snapshot(&self) -> Value {
        let s = self.state.borrow();
        let show_finder =
            (s.show_finder || s.active_plan.is_null()) && (!s.progress.is_null() || !s.loading);
        let environment = &s.environment;
        let ai_issue = if environment["online"] == false {
            Some("Cần kết nối mạng để dùng AI")
        } else if environment["configured"] != true {
            Some("Thêm khóa Groq trong Cài đặt, mục AI.")
        } else {
            None
        };
        json!({"week":{"plan":s.active_plan,"selected":s.selected,"loading":s.loading,"busy":s.ai_busy,"active":s.active},
            "plans":s.plans,"manual":s.manual,"active":s.active,"busy":s.saving,"progress":s.progress,
            "details":s.details,"loading":s.loading,"error":s.error,"success":s.success,
            "showFinder":show_finder,"finder":s.finder.view(s.active),"ai":{"visible":show_finder&&!s.ai_context.is_null(),
            "draft":s.ai_draft,"rationale":s.ai_rationale,"busy":s.ai_busy,"active":s.active,"issue":ai_issue}})
    }
    pub(super) fn render(&self) -> Result<(), JsValue> {
        if self.visible.get() {
            self.check(self.visit.get())?;
            if let Some(view) = self.frame.borrow_mut().as_mut() {
                view.update(&self.snapshot())?;
            }
        }
        Ok(())
    }
    pub(super) async fn load(
        &self,
        visit: u32,
        today: String,
        entering: bool,
    ) -> Result<(), JsValue> {
        self.check(visit)?;
        let revision = bump(&self.revision);
        {
            let mut s = self.state.borrow_mut();
            s.today = today.clone();
            s.loading = true;
            s.error = None;
        }
        self.render()?;
        let result = async {
            if entering && !self.seeded.get() {
                self.effect(visit, "seed", Value::Null).await?;
            }
            let home = self
                .cmd(visit, json!({"op":"fitnessHome","date":today}))
                .await?;
            if entering && !self.seeded.replace(true) {
                self.effect(visit, "reminders", Value::Null).await?;
            }
            let mut catalogue = self.cmd(visit, json!({"op":"fitnessPlans"})).await?;
            if let Some(days) = catalogue
                .get_mut("activePlan")
                .and_then(|plan| plan.get_mut("days"))
                .and_then(Value::as_array_mut)
            {
                for day in days {
                    self.purposes(day)?;
                }
            }
            let trend = self
                .cmd(visit, json!({"op":"fitnessHistoryTrend","today":today}))
                .await?;
            Ok::<_, JsValue>((home, catalogue, trend))
        }
        .await;
        self.check(visit)?;
        if self.revision.get() != revision {
            return Ok(());
        }
        {
            let mut s = self.state.borrow_mut();
            s.loading = false;
            match result {
                Ok((home, catalogue, trend)) => {
                    s.active = !home["active"].is_null();
                    s.exercises = home["exercises"].clone();
                    s.active_plan = catalogue["activePlan"].clone();
                    s.plans = catalogue["plans"].as_array().cloned().unwrap_or_default();
                    s.progress = trend["stats"].clone();
                }
                Err(e) => s.error = Some(message(&e)),
            }
        }
        self.render()?;
        let (finder_visible, loaded) = {
            let s = self.state.borrow();
            (
                (s.show_finder || s.active_plan.is_null()) && s.error.is_none(),
                s.finder.loaded(),
            )
        };
        if finder_visible {
            if !loaded {
                Box::pin(self.finder_action(visit, "finderLoad", "")).await?;
            } else if entering {
                Box::pin(self.finder_action(visit, "finderRefresh", "")).await?;
            }
        }
        if entering && !self.state.borrow().ai_context.is_null() {
            self.ai_action(visit, "environment").await?;
        }
        Ok(())
    }
    async fn detail(&self, visit: u32, id: &str, retry: bool) -> Result<(), JsValue> {
        let ticket = {
            let mut s = self.state.borrow_mut();
            if !s.manual || !s.plans.iter().any(|v| v["id"] == id) {
                return Ok(());
            }
            let next = s.tickets.get(id).copied().unwrap_or(0).wrapping_add(1);
            s.tickets.insert(id.into(), next);
            if !retry && s.details.remove(id).is_some() {
                drop(s);
                return self.render();
            }
            s.details.insert(id.into(), Value::Null);
            next
        };
        self.render()?;
        let result = self
            .cmd(visit, json!({"op":"fitnessPlanDays","id":id}))
            .await;
        self.check(visit)?;
        if self.state.borrow().tickets.get(id) != Some(&ticket) {
            return Ok(());
        }
        let mut value = result.unwrap_or(Value::Bool(false));
        if let Some(days) = value.as_array_mut() {
            for day in days {
                self.purposes(day)?;
            }
        }
        self.state.borrow_mut().details.insert(id.into(), value);
        self.render()
    }
    async fn activate(&self, visit: u32, id: &str) -> Result<(), JsValue> {
        {
            let mut s = self.state.borrow_mut();
            if s.saving
                || s.active
                || s.active_plan["id"] == id
                || !s.plans.iter().any(|r| r["id"] == id)
            {
                return Ok(());
            }
            s.saving = true;
            s.error = None;
        }
        self.render()?;
        let applied = self
            .cmd(visit, json!({"op":"activateFitnessPlan","id":id}))
            .await;
        self.check(visit)?;
        let confirmed = if let Err(err) = &applied {
            let known = message(err);
            if known.starts_with("TrainingPlanRepository:")
                || known.starts_with("Giáo án đang dùng đã thay đổi")
            {
                false
            } else {
                self.cmd(visit, json!({"op":"fitnessPlanSummary","id":id}))
                    .await
                    .is_ok_and(|v| v["is_active"] == 1)
            }
        } else {
            true
        };
        self.check(visit)?;
        self.state.borrow_mut().saving = false;
        if confirmed {
            self.effect(visit, "reminders", Value::Null).await?;
            self.effect(visit, "changed", Value::Null).await?;
            let day = self.state.borrow().today.clone();
            self.load(visit, day, false).await?;
            self.check(visit)?;
            if self.state.borrow().error.is_none() {
                self.state.borrow_mut().success = Some("Đã đổi giáo án tập luyện.".into());
            }
        } else if let Err(e) = applied {
            self.state.borrow_mut().error = Some(message(&e));
        }
        self.render()
    }
    async fn action(&self, name: &str, id: &str, _value: &str) -> Result<(), JsValue> {
        let visit = self.visit.get();
        self.check(visit)?;
        if name.starts_with("finder") && name != "finder" {
            let before = self.state.borrow().ai_context.clone();
            self.finder_action(visit, name, id).await?;
            let changed = {
                let s = self.state.borrow();
                !s.ai_context.is_null() && s.ai_context != before
            };
            if changed {
                self.ai_action(visit, "environment").await?;
            }
            return Ok(());
        }
        if name.starts_with("editor") || name == "editPlan" {
            return self.edit_action(visit, name, id).await;
        }
        if name.starts_with("ai") || name == "environment" {
            return self.ai_action(visit, name).await;
        }
        match name {
            "retry" => {
                let d = self.state.borrow().today.clone();
                self.load(visit, d, true).await
            }
            "detail" | "retryDetail" => self.detail(visit, id, name == "retryDetail").await,
            "activate" => self.activate(visit, id).await,
            "manual" => {
                let mut s = self.state.borrow_mut();
                s.manual = !s.manual;
                if !s.manual {
                    s.details.clear();
                    s.tickets.clear();
                }
                drop(s);
                self.render()
            }
            "day" => {
                let mut s = self.state.borrow_mut();
                if s.active_plan["days"]
                    .as_array()
                    .is_some_and(|xs| xs.iter().any(|d| d["id"] == id))
                {
                    s.selected = Some(id.into());
                }
                drop(s);
                self.render()
            }
            "finder" => {
                let visible = {
                    let mut s = self.state.borrow_mut();
                    s.show_finder = !s.show_finder;
                    s.finder.restart();
                    s.show_finder
                };
                self.finder_context(Value::Null)?;
                self.render()?;
                if visible {
                    self.finder_action(visit, "finderLoad", "").await?;
                }
                Ok(())
            }
            "startDay" => self.start_session(visit, "guided", json!(id)).await,
            "guide" => {
                let name = self
                    .state
                    .borrow()
                    .exercises
                    .as_array()
                    .into_iter()
                    .flatten()
                    .find(|e| e["id"] == id)
                    .and_then(|e| e["name_vi"].as_str().or(e["name"].as_str()))
                    .unwrap_or(id)
                    .to_owned();
                self.state.borrow_mut().guide = Some(id.into());
                self.effect(visit, "showGuide", json!({"id":id,"name":name}))
                    .await?;
                Ok(())
            }
            "guideClose" => {
                self.state.borrow_mut().guide = None;
                self.effect(visit, "closeGuide", Value::Null).await?;
                Ok(())
            }
            "back" => {
                self.effect(visit, "navigate", json!("back")).await?;
                Ok(())
            }
            "navigate"
                if matches!(
                    id,
                    "/training/today"
                        | "/training/plans"
                        | "/training/history"
                        | "/training/exercises"
                ) =>
            {
                self.effect(visit, "navigate", json!(id)).await?;
                Ok(())
            }
            _ => Err(failure("Unknown workout plan action.")),
        }
    }
}
#[wasm_bindgen]
pub struct StandaloneFitnessPlans {
    inner: Rc<Controller>,
}
#[wasm_bindgen(js_name=openStandaloneFitnessPlans)]
pub fn open(
    owner: &str,
    generation: &str,
    effects: Function,
) -> Result<StandaloneFitnessPlans, JsValue> {
    if owner.is_empty() || generation.is_empty() {
        return Err(failure("Workout account required."));
    }
    Ok(StandaloneFitnessPlans {
        inner: Rc::new(Controller {
            effects,
            frame: Default::default(),
            state: Default::default(),
            visit: Cell::new(0),
            revision: Cell::new(0),
            visible: Cell::new(false),
            seeded: Cell::new(false),
        }),
    })
}
#[wasm_bindgen]
impl StandaloneFitnessPlans {
    pub fn attach(&self, host: HtmlElement) -> Result<(), JsValue> {
        self.inner.detach();
        self.inner.visible.set(true);
        self.inner.check(self.inner.visit.get())?;
        let weak = Rc::downgrade(&self.inner);
        let action = Closure::<dyn FnMut(String, String)>::new(move |op: String, id: String| {
            if let Some(c) = weak.upgrade() {
                let visit = c.visit.get();
                spawn_local(async move {
                    if c.current(visit) {
                        let _ = c.action(&op, &id, "").await;
                    }
                });
            }
        });
        let callback: Function = action.into_js_value().unchecked_into();
        self.inner.frame.replace(Some(Frame::new(host, callback)?));
        self.inner.render()
    }
    pub fn detach(&self) {
        self.inner.detach();
    }
    pub fn enter(&self, date: String) -> Promise {
        let c = self.inner.clone();
        let visit = c.visit.get();
        future_to_promise(async move {
            c.load(visit, date, true).await?;
            Ok(JsValue::UNDEFINED)
        })
    }
    pub fn refresh(&self, date: String) -> Promise {
        let c = self.inner.clone();
        let visit = c.visit.get();
        future_to_promise(async move {
            c.load(visit, date, false).await?;
            Ok(JsValue::UNDEFINED)
        })
    }
    pub fn action(&self, op: String, id: Option<String>, value: Option<String>) -> Promise {
        let c = self.inner.clone();
        let visit = c.visit.get();
        future_to_promise(async move {
            c.check(visit)?;
            c.action(
                &op,
                id.as_deref().unwrap_or(""),
                value.as_deref().unwrap_or(""),
            )
            .await?;
            Ok(JsValue::UNDEFINED)
        })
    }
    pub fn snapshot(&self) -> String {
        if self.inner.current(self.inner.visit.get()) {
            self.inner.snapshot().to_string()
        } else {
            "{}".to_owned()
        }
    }
    pub fn back(&self) -> bool {
        if !self.overlay() {
            return false;
        }
        let s = self.inner.state.borrow();
        if s.saving {
            return true;
        }
        let op = if s.guide.is_some() {
            "guideClose"
        } else if s.editor.as_ref().is_some_and(|e| e.picker) {
            "editorClosePick"
        } else {
            "editorCancel"
        };
        let c = self.inner.clone();
        let visit = c.visit.get();
        drop(s);
        spawn_local(async move {
            if c.current(visit) {
                let _ = c.action(op, "", "").await;
            }
        });
        true
    }
    pub fn overlay(&self) -> bool {
        if !self.inner.current(self.inner.visit.get()) {
            return false;
        }
        let s = self.inner.state.borrow();
        s.editor.is_some() || s.guide.is_some()
    }
}
impl Drop for StandaloneFitnessPlans {
    fn drop(&mut self) {
        self.inner.detach();
    }
}
