mod commands;
mod frame;
mod proposals;

use crate::calendar_hydration::hydrate_android_calendar;
use frame::Frame;
use healthmate_domain::dates::{add_calendar_days, monday_of_week, parse_local_date};
use js_sys::{Array, Function, Promise, Reflect};
use serde_json::{Value, json};
use std::{
    cell::{Cell, RefCell},
    collections::VecDeque,
    rc::Rc,
};
use wasm_bindgen::{JsCast, prelude::*};
use wasm_bindgen_futures::{JsFuture, future_to_promise, spawn_local};
use web_sys::HtmlElement;

pub(super) fn js(value: &Value) -> Result<JsValue, JsValue> {
    js_sys::JSON::parse(&value.to_string())
}
pub(super) fn decode(value: &JsValue) -> Result<Value, JsValue> {
    let text = js_sys::JSON::stringify(value)?
        .as_string()
        .ok_or(JsValue::FALSE)?;
    serde_json::from_str(&text).map_err(|e| js_sys::Error::new(&e.to_string()).into())
}
fn zero() -> Value {
    json!({"calories":0,"protein":0,"carbs":0,"fat":0,"fiber":0})
}
fn shift(date: &str, delta: i64) -> Option<String> {
    add_calendar_days(parse_local_date(date)?, delta).map(|d| d.to_string())
}
fn weekday_range(date: &str) -> Vec<String> {
    parse_local_date(date)
        .and_then(monday_of_week)
        .map(|m| {
            (0..7)
                .filter_map(|n| add_calendar_days(m, n).map(|d| d.to_string()))
                .collect()
        })
        .unwrap_or_default()
}
fn error_text(e: &JsValue) -> Option<String> {
    Reflect::get(e, &"message".into()).ok()?.as_string()
}
fn meal_label(meal: &str) -> &'static str {
    match meal {
        "breakfast" => "Bữa sáng",
        "lunch" => "Bữa trưa",
        "dinner" => "Bữa tối",
        "snack" => "Bữa phụ",
        _ => "",
    }
}
struct Undo {
    id: u32,
    message: String,
    receipt: JsValue,
}
struct State {
    owner: String,
    generation: String,
    bridge: Function,
    alive: Cell<bool>,
    visible: Cell<bool>,
    profile: RefCell<Value>,
    frame: RefCell<Option<Frame>>,
    today: RefCell<String>,
    pinned: RefCell<Option<String>>,
    week_mode: Cell<bool>,
    seq: Cell<u32>,
    plan: RefCell<Value>,
    week: RefCell<Value>,
    totals: RefCell<Value>,
    loading: Cell<bool>,
    online: Cell<bool>,
    configured: Cell<bool>,
    dialog: RefCell<Value>,
    picker: RefCell<Value>,
    focus: RefCell<Option<Value>>,
    undo: RefCell<VecDeque<Undo>>,
    id: Cell<u32>,
    target_revision: Cell<u32>,
    date_revision: Cell<u32>,
    planning: Cell<bool>,
    copying_week: Cell<bool>,
    copying_yesterday: Cell<bool>,
    dialog_generation: Cell<u32>,
    adding: Cell<bool>,
    servings: Cell<f64>,
    catalog: RefCell<Value>,
    recent: RefCell<Value>,
    picking: Cell<bool>,
}
impl State {
    fn call(&self, op: &str, arg: &JsValue) -> Result<JsValue, JsValue> {
        self.bridge.call2(&JsValue::UNDEFINED, &op.into(), arg)
    }
    async fn raw(&self, op: &str, arg: &JsValue) -> Result<JsValue, JsValue> {
        JsFuture::from(Promise::resolve(&self.call(op, arg)?)).await
    }
    async fn check(&self) -> Result<(), JsValue> {
        if !self.alive.get() {
            return Err(JsValue::FALSE);
        }
        let reply = self.raw("identity", &JsValue::NULL).await?;
        let id = Reflect::get(&reply, &"identity".into())
            .ok()
            .and_then(|x| Reflect::get(&x, &"id".into()).ok())
            .and_then(|v| v.as_string());
        let generation = Reflect::get(&reply, &"generation".into())?.as_string();
        if id.as_deref() == Some(&self.owner)
            && generation.as_deref() == Some(&self.generation)
            && self.alive.get()
        {
            return Ok(());
        }
        self.expire();
        Err(JsValue::FALSE)
    }
    async fn bound_raw(&self, op: &str, arg: &JsValue) -> Result<JsValue, JsValue> {
        self.check().await?;
        let r = self.raw(op, arg).await;
        self.check().await?;
        r
    }
    async fn request(&self, op: &str, arg: &Value) -> Result<JsValue, JsValue> {
        self.bound_raw(op, &js(arg)?).await
    }
    fn expire(&self) {
        if self.alive.replace(false) {
            self.close();
            *self.plan.borrow_mut() = Value::Null;
            *self.week.borrow_mut() = Value::Null;
            *self.totals.borrow_mut() = zero();
            *self.profile.borrow_mut() = Value::Null;
            *self.catalog.borrow_mut() = json!([]);
            *self.recent.borrow_mut() = json!([]);
            self.pinned.borrow_mut().take();
            self.clear_undo();
            self.frame.borrow_mut().take();
            let _ = self.call("reset", &JsValue::NULL);
        }
    }
    fn date(&self) -> String {
        self.pinned
            .borrow()
            .clone()
            .unwrap_or_else(|| self.today.borrow().clone())
    }
    fn pin_date(&self, input: &str) {
        let today = self.today.borrow().clone();
        let min = shift(&today, -365).unwrap_or_else(|| today.clone());
        let max = shift(&today, 365).unwrap_or_else(|| today.clone());
        let next = if parse_local_date(input).is_some() {
            input.clamp(min.as_str(), max.as_str())
        } else {
            &today
        };
        if self.date() != next {
            self.date_revision
                .set(self.date_revision.get().wrapping_add(1));
        }
        *self.pinned.borrow_mut() = (next != today).then(|| next.to_owned());
    }
    fn target(&self) -> Value {
        let p = self.profile.borrow();
        json!({"calories":p["target_calories"].as_f64().unwrap_or(0.),"protein":p["target_protein"].as_f64().unwrap_or(0.),"carbs":p["target_carbs"].as_f64().unwrap_or(0.),"fat":p["target_fat"].as_f64().unwrap_or(0.),"fiber":25})
    }
    fn issue(&self) -> Value {
        if !self.online.get() {
            json!("Cần kết nối mạng để dùng AI")
        } else if !self.configured.get() {
            json!("Thêm khóa Groq trong Cài đặt, mục AI.")
        } else {
            Value::Null
        }
    }
    fn model(&self) -> Value {
        let p = self.profile.borrow();
        let metric = self
            .call("primary", &js(&p).unwrap_or(JsValue::NULL))
            .ok()
            .and_then(|v| v.as_string())
            .unwrap_or_else(|| "calories".into());
        let date = self.date();
        let today = self.today.borrow();
        let mut week = self.week.borrow().clone();
        if let Some(rows) = week.as_array_mut() {
            for row in rows {
                let d = row["date"].as_str().unwrap_or("").to_owned();
                row["isToday"] = json!(d == *today);
                row["isPast"] = json!(d < *today);
            }
        }
        json!({"date":date,"today":*today,"view":if self.week_mode.get(){"week"}else{"day"},"locale":"en-US","weekDays":weekday_range(&date),"week":week,
      "summary":{"totals":*self.totals.borrow(),"targets":self.target(),"primaryMetric":metric,"loading":self.loading.get()},"plan":*self.plan.borrow(),
      "online":self.online.get(),"aiIssue":self.issue(),"aiPlanning":self.planning.get(),"copyingWeek":self.copying_week.get(),"copyingYesterday":self.copying_yesterday.get(),"undo":self.undo.borrow().front().map(|c|&c.message)})
    }
    fn paint(&self) {
        if !self.picker.borrow().is_null() {
            self.picker.borrow_mut()["aiDisabledReason"] = if self.online.get() {
                self.issue()
            } else {
                json!("Cần kết nối mạng để AI gợi ý món.")
            };
        }
        if let Some(f) = self.frame.borrow().as_ref() {
            let _ = f.update(&self.model(), &self.dialog.borrow(), &self.picker.borrow());
        }
    }
    fn close(&self) {
        let previous = self.dialog.borrow()["kind"]
            .as_str()
            .unwrap_or_default()
            .to_owned();
        if previous == "logging" {
            let _ = self.call("closePicker", &self.dialog_generation.get().into());
        }
        if previous == "servings" {
            let _ = self.call("closeServings", &JsValue::NULL);
        }
        self.dialog_generation
            .set(self.dialog_generation.get().wrapping_add(1));
        self.picking.set(false);
        self.adding.set(false);
        *self.dialog.borrow_mut() = Value::Null;
        *self.picker.borrow_mut() = Value::Null;
    }
    fn overlay(&self, value: Value) {
        self.close();
        *self.dialog.borrow_mut() = value;
        self.paint();
    }
    fn toast(&self, message: &str) {
        if self.alive.get() {
            let _ = self.call("toast", &message.into());
        }
    }
    fn invalidate_key(&self) -> u32 {
        let next = self.seq.get().wrapping_add(1);
        self.seq.set(next);
        next
    }
    async fn part(
        self: &Rc<Self>,
        mode: &str,
        dates: Vec<String>,
        target: f64,
        seq: u32,
    ) -> Result<(), JsValue> {
        let s = Rc::clone(self);
        let day = dates[0].clone();
        let end = dates.last().cloned().unwrap_or_default();
        let name = mode.to_owned();
        let callback = Closure::<dyn Fn(String, JsValue) -> Result<JsValue, JsValue>>::new(
            move |op: String, value: JsValue| match op.as_str() {
                "current" => Ok(JsValue::from_bool(s.alive.get() && s.seq.get() == seq)),
                "read" | "range" | "create" => {
                    let s = Rc::clone(&s);
                    let day = day.clone();
                    let end = end.clone();
                    Ok(future_to_promise(async move {
                        match op.as_str() {
                            "read" => s.request("day", &json!(day)).await,
                            "range" => s.request("range", &json!({"start":day,"end":end})).await,
                            _ => {
                                s.request("command", &json!({"op":"getOrCreateDay","date":day}))
                                    .await
                            }
                        }
                    })
                    .into())
                }
                "publish" => {
                    if name == "day" {
                        *s.plan.borrow_mut() = s.for_display(&value)?;
                    } else {
                        *s.week.borrow_mut() = decode(&value)?;
                    }
                    s.paint();
                    Ok(JsValue::UNDEFINED)
                }
                _ => Err(JsValue::FALSE),
            },
        );
        hydrate_android_calendar(
            mode,
            dates.into_iter().map(JsValue::from).collect::<Array>(),
            target,
            callback.as_ref().unchecked_ref::<Function>().clone(),
        )
        .await
    }
    async fn refresh(self: &Rc<Self>) -> Result<(), JsValue> {
        self.check().await?;
        let seq = self.invalidate_key();
        let day = self.date();
        self.loading.set(true);
        self.paint();
        let result = self.part("day", vec![day.clone()], 0., seq).await;
        if !self.alive.get() || self.seq.get() != seq {
            return Ok(());
        }
        let totals = self.request("totals", &json!(day)).await;
        if !self.alive.get() || self.seq.get() != seq {
            return Ok(());
        }
        self.loading.set(false);
        if let Ok(v) = totals {
            *self.totals.borrow_mut() = decode(&v)?;
        }
        self.paint();
        result?;
        if self.week_mode.get() {
            self.part(
                "week",
                weekday_range(&day),
                self.target()["calories"].as_f64().unwrap_or(0.),
                seq,
            )
            .await?;
        }
        if self.focus.borrow().is_some() && self.visible.get() {
            let _ = self.call("focusAfterPaint", &JsValue::NULL);
        }
        Ok(())
    }
    async fn enter(self: &Rc<Self>, entry: JsValue) -> Result<(), JsValue> {
        self.check().await?;
        if !self.visible.get() {
            return Ok(());
        }
        let value = decode(&entry).unwrap_or(Value::Null);
        if let Some(kind) = value["kind"].as_str() {
            let date = if kind == "focus" {
                value["target"]["date"].as_str()
            } else {
                value["date"].as_str()
            };
            if let Some(d) = date
                && parse_local_date(d).is_some()
            {
                self.pin_date(d);
                self.week_mode.set(false);
                if kind == "focus" {
                    *self.focus.borrow_mut() = Some(value["target"].clone());
                } else if kind == "add" {
                    self.overlay(json!({"kind":"addMeal","title":"Thêm món vào bữa nào?"}));
                }
            }
        }
        let s = Rc::clone(self);
        spawn_local(async move {
            let r = s.request("status", &Value::Null).await;
            if s.alive.get() {
                s.configured
                    .set(r.ok().and_then(|v| v.as_bool()) == Some(true));
                s.paint();
            }
        });
        self.refresh().await
    }
    fn focus(&self) -> bool {
        if !self.visible.get() || self.week_mode.get() {
            return false;
        }
        let target = self.focus.borrow().clone();
        let Some(t) = target else { return false };
        if t["date"] != self.date() {
            self.focus.borrow_mut().take();
            return false;
        }
        let ok = self.frame.borrow().as_ref().is_some_and(|f| {
            f.focus(
                t["mealType"].as_str().unwrap_or(""),
                t["plannedDishId"].as_str().unwrap_or(""),
            )
        });
        if ok {
            self.focus.borrow_mut().take();
        }
        ok
    }
    fn clear_undo(&self) {
        for entry in self.undo.borrow_mut().drain(..) {
            let _ = self.call("clearUndoTimer", &entry.id.into());
        }
    }
}
fn wrap(task: impl std::future::Future<Output = Result<(), JsValue>> + 'static) -> Promise {
    future_to_promise(async move {
        task.await?;
        Ok(JsValue::UNDEFINED)
    })
}
#[wasm_bindgen]
pub struct StandaloneCalendar {
    state: Rc<State>,
}
#[wasm_bindgen(js_name=openStandaloneCalendar)]
pub fn open(
    owner: String,
    generation: String,
    profile: &str,
    today: &str,
    bridge: Function,
) -> Result<StandaloneCalendar, JsValue> {
    let p: Value = serde_json::from_str(profile).map_err(|e| js_sys::Error::new(&e.to_string()))?;
    if p["onboarding_completed"].as_i64() != Some(1)
        || owner.is_empty()
        || generation.is_empty()
        || parse_local_date(today).is_none()
    {
        return Err(JsValue::FALSE);
    }
    Ok(StandaloneCalendar {
        state: Rc::new(State {
            owner,
            generation,
            bridge,
            alive: Cell::new(true),
            visible: Cell::new(false),
            profile: RefCell::new(p),
            frame: RefCell::new(None),
            today: RefCell::new(today.into()),
            pinned: RefCell::new(None),
            week_mode: Cell::new(false),
            seq: Cell::new(0),
            plan: RefCell::new(Value::Null),
            week: RefCell::new(Value::Null),
            totals: RefCell::new(zero()),
            loading: Cell::new(true),
            online: Cell::new(true),
            configured: Cell::new(false),
            dialog: RefCell::new(Value::Null),
            picker: RefCell::new(Value::Null),
            focus: RefCell::new(None),
            undo: RefCell::new(VecDeque::new()),
            id: Cell::new(0),
            target_revision: Cell::new(0),
            date_revision: Cell::new(0),
            planning: Cell::new(false),
            copying_week: Cell::new(false),
            copying_yesterday: Cell::new(false),
            dialog_generation: Cell::new(0),
            adding: Cell::new(false),
            servings: Cell::new(1.),
            catalog: RefCell::new(json!([])),
            recent: RefCell::new(json!([])),
            picking: Cell::new(false),
        }),
    })
}
#[wasm_bindgen]
impl StandaloneCalendar {
    pub fn attach(&self, root: HtmlElement) -> Result<(), JsValue> {
        if !self.state.alive.get() {
            return Err(JsValue::FALSE);
        }
        self.detach();
        let weak = Rc::downgrade(&self.state);
        let send = move |a: Value| {
            if let Some(s) = weak.upgrade() {
                spawn_local(async move {
                    let _ = s.dispatch(a).await;
                });
            }
        };
        *self.state.frame.borrow_mut() = Some(Frame::mount(root, &self.state.model(), send)?);
        self.state.visible.set(true);
        self.state.paint();
        Ok(())
    }
    pub fn activate(&self) {
        self.state.visible.set(self.state.frame.borrow().is_some());
    }
    pub fn suspend(&self) {
        self.state.visible.set(false);
        self.state.invalidate_key();
        self.state.focus.borrow_mut().take();
        self.state.close();
        self.state.paint();
    }
    pub fn detach(&self) {
        self.state.visible.set(false);
        self.state.invalidate_key();
        self.state.close();
        self.state.focus.borrow_mut().take();
        self.state.frame.borrow_mut().take();
    }
    pub fn enter(&self, entry: JsValue) -> Promise {
        let s = Rc::clone(&self.state);
        wrap(async move { s.enter(entry).await })
    }
    pub fn invalidate(&self) -> Promise {
        let s = Rc::clone(&self.state);
        wrap(async move { s.refresh().await })
    }
    pub fn day(&self, today: &str) -> Promise {
        let s = Rc::clone(&self.state);
        let d = today.to_owned();
        wrap(async move {
            if parse_local_date(&d).is_some() && *s.today.borrow() != d {
                if s.pinned.borrow().is_none() {
                    s.date_revision.set(s.date_revision.get().wrapping_add(1));
                }
                *s.today.borrow_mut() = d;
                if s.visible.get() {
                    s.refresh().await?;
                }
            }
            Ok(())
        })
    }
    pub fn profile(&self, data: &str) -> Result<(), JsValue> {
        if !self.state.alive.get() {
            return Ok(());
        }
        let p: Value =
            serde_json::from_str(data).map_err(|e| js_sys::Error::new(&e.to_string()))?;
        if p["onboarding_completed"].as_i64() != Some(1) {
            self.state.expire();
        } else {
            self.state
                .target_revision
                .set(self.state.target_revision.get().wrapping_add(1));
            *self.state.profile.borrow_mut() = p;
            self.state.paint();
            if self.state.visible.get() && self.state.week_mode.get() {
                let s = Rc::clone(&self.state);
                spawn_local(async move {
                    let _ = s.refresh().await;
                });
            }
        }
        Ok(())
    }
    pub fn online(&self, value: bool) {
        self.state.online.set(value);
        self.state.paint();
    }
    pub fn back(&self) -> bool {
        match self.overlay_kind().as_str() {
            "" => false,
            "logging" | "servings" => {
                self.state.close();
                self.state.paint();
                true
            }
            _ => true,
        }
    }
    #[wasm_bindgen(js_name=expireUndo)]
    pub fn expire_undo(&self, id: u32) {
        self.state.undo.borrow_mut().retain(|u| u.id != id);
        self.state.paint();
    }
    pub fn focus(&self) -> bool {
        self.state.focus()
    }
    #[wasm_bindgen(js_name=overlayKind)]
    pub fn overlay_kind(&self) -> String {
        self.state.dialog.borrow()["kind"]
            .as_str()
            .unwrap_or_default()
            .to_owned()
    }
    pub fn action(&self, action: JsValue) -> Promise {
        let s = Rc::clone(&self.state);
        wrap(async move { s.dispatch(decode(&action)?).await })
    }
}
impl Drop for StandaloneCalendar {
    fn drop(&mut self) {
        self.state.alive.set(false);
        self.state.clear_undo();
        self.state.close();
        self.detach();
    }
}
