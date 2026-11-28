mod model;
mod photos;
mod tabs;
use crate::{
    browser::{DashboardHandle, mount_dashboard_page},
    dashboard_refresh::refresh_android_dashboard,
};
use js_sys::{Function, Promise, Reflect};
use photos::Review;
use serde_json::{Value, json};
use std::{
    cell::{Cell, RefCell},
    rc::Rc,
};
use wasm_bindgen::{JsCast, prelude::*};
use wasm_bindgen_futures::{JsFuture, future_to_promise, spawn_local};
use web_sys::HtmlElement;

fn js(v: &Value) -> Result<JsValue, JsValue> {
    js_sys::JSON::parse(&v.to_string())
}
fn json_value(v: &JsValue) -> Result<Value, JsValue> {
    let raw = js_sys::JSON::stringify(v)?
        .as_string()
        .ok_or(JsValue::FALSE)?;
    serde_json::from_str(&raw).map_err(|e| js_sys::Error::new(&e.to_string()).into())
}
fn error_text(err: &JsValue) -> String {
    Reflect::get(err, &"message".into())
        .unwrap_or(JsValue::UNDEFINED)
        .as_string()
        .or_else(|| err.as_string())
        .unwrap_or_default()
}
type DashboardActionCallback = Closure<dyn Fn(JsValue)>;

struct State {
    owner: String,
    generation: String,
    binding: String,
    bridge: Function,
    alive: Cell<bool>,
    renderer: RefCell<Option<DashboardHandle>>,
    action: RefCell<Option<DashboardActionCallback>>,
    profile: RefCell<Value>,
    snapshot: RefCell<Value>,
    view: RefCell<Value>,
    date: RefCell<String>,
    refresh_seq: Cell<u32>,
    insight_seq: Cell<u32>,
    meta_seq: Cell<u32>,
    configured: Cell<bool>,
    insight_key: RefCell<Option<Value>>,
    metadata: RefCell<Vec<Value>>,
    draft: RefCell<Option<Review>>,
}
impl State {
    fn call(&self, op: &str, arg: &JsValue) -> Result<JsValue, JsValue> {
        self.bridge.call2(&JsValue::UNDEFINED, &op.into(), arg)
    }
    async fn request(&self, op: &str, arg: &Value) -> Result<JsValue, JsValue> {
        JsFuture::from(Promise::resolve(&self.call(op, &js(arg)?)?)).await
    }
    fn paint(&self) {
        if let Some(r) = self.renderer.borrow().as_ref() {
            let _ = r.update(&self.view.borrow().to_string());
        }
    }
    fn update(&self, key: &str, value: Value) {
        self.view.borrow_mut()[key] = value;
        self.paint();
    }
    fn expire(&self) {
        if self.alive.replace(false) {
            self.renderer.borrow_mut().take();
            self.action.borrow_mut().take();
            self.draft.borrow_mut().take();
            self.insight_key.borrow_mut().take();
            self.metadata.borrow_mut().clear();
            *self.view.borrow_mut() = model::initial();
            *self.snapshot.borrow_mut() = Value::Null;
            *self.profile.borrow_mut() = Value::Null;
            let _ = self.call("reset", &JsValue::NULL);
        }
    }
    async fn checked(&self) -> Result<(), JsValue> {
        if !self.alive.get() {
            return Err(JsValue::FALSE);
        }
        let reply = self.request("identity", &Value::Null).await?;
        let who = Reflect::get(&reply, &"identity".into())?;
        let id = Reflect::get(&who, &"id".into())
            .ok()
            .and_then(|x| x.as_string());
        let generation = Reflect::get(&reply, &"generation".into())?.as_string();
        if self.alive.get()
            && id.as_deref() == Some(&self.owner)
            && generation.as_deref() == Some(&self.generation)
        {
            Ok(())
        } else {
            self.expire();
            Err(JsValue::FALSE)
        }
    }
    async fn bound(&self, op: &str, args: &Value) -> Result<JsValue, JsValue> {
        self.checked().await?;
        let result = self.request(op, args).await;
        self.checked().await?;
        result
    }
    fn inputs(&self) -> Value {
        model::insight_input(
            &self.date.borrow(),
            &self.profile.borrow(),
            &self.snapshot.borrow(),
        )
    }
    fn sync_view(&self) {
        let snapshot = self.snapshot.borrow();
        let profile = self.profile.borrow();
        let mut v = self.view.borrow_mut();
        v["metrics"]["targets"] = model::targets(&profile);
        if snapshot.is_object() {
            v["metrics"]["totals"] = snapshot["totals"].clone();
            v["metrics"]["loggedTotals"] = snapshot["loggedTotals"].clone();
            v["metrics"]["weightSummary"] = snapshot["weight"].clone();
            v["metrics"]["nutritionStreakDays"] = snapshot["streakDays"].clone();
            v["metrics"]["workoutStreakWeeks"] = json!(
                snapshot["workout"]["workoutStreakWeeks"]
                    .as_u64()
                    .unwrap_or(0)
            );
            v["pendingMeal"] = snapshot["pendingMeal"].clone();
        }
        if self.insight_key.borrow().as_ref() != Some(&self.inputs()) {
            v["dailyAiInsight"] = Value::Null;
        }
        drop(v);
        self.paint();
    }
    fn availability(&self) {
        let mut v = self.view.borrow_mut();
        let configured = self.configured.get();
        let online = v["online"] == true;
        let issue = if !online {
            json!("Cần kết nối mạng để dùng AI")
        } else if !configured {
            json!("Thêm khóa Groq trong Cài đặt, mục AI.")
        } else {
            Value::Null
        };
        v["textIssue"] = issue.clone();
        v["photoIssue"] = issue;
        v["insightProvider"] = if configured {
            json!("Groq")
        } else {
            Value::Null
        };
        drop(v);
        self.paint();
    }
    async fn status(&self) {
        let reply = self.bound("status", &Value::Null).await;
        if self.alive.get() {
            self.configured
                .set(reply.ok().and_then(|r| r.as_bool()) == Some(true));
            self.availability();
        }
    }
    fn ticket(&self) -> Value {
        json!({"request":self.refresh_seq.get(),"owner":if self.alive.get(){Some(&self.owner)}else{None},"generation":self.binding,"date":*self.date.borrow()})
    }
    async fn refresh(self: &Rc<Self>, day: String) -> Result<(), JsValue> {
        if !self.alive.get() {
            return Ok(());
        }
        *self.date.borrow_mut() = day.clone();
        self.refresh_seq.set(self.refresh_seq.get().wrapping_add(1));
        let label = self
            .call("dayLabel", &day.clone().into())?
            .as_string()
            .unwrap_or_default();
        {
            let mut v = self.view.borrow_mut();
            v["todayLabel"] = json!(label);
            v["loading"] = json!(true);
            v["refreshFailed"] = json!(false);
        }
        self.sync_view();
        let initial = js(&self.ticket())?;
        let s = Rc::clone(self);
        let work = Closure::<dyn Fn(String, JsValue) -> Result<JsValue, JsValue>>::new(
            move |op: String, value: JsValue| match op.as_str() {
                "current" => js(&s.ticket()),
                "native" => {
                    let s = Rc::clone(&s);
                    let iso = day.clone();
                    Ok(future_to_promise(
                        async move { s.bound("summary", &json!({"date":iso})).await },
                    )
                    .into())
                }
                "local" => {
                    s.call("missingSummary", &JsValue::NULL)?;
                    Err(js_sys::Error::new("Native dashboard unavailable").into())
                }
                "publishNative" => {
                    let row = json_value(&value)?;
                    if row.get("profile").is_some() {
                        if row["profile"]["onboarding_completed"].as_i64() != Some(1) {
                            s.expire();
                            return Ok(JsValue::UNDEFINED);
                        }
                        *s.profile.borrow_mut() = row["profile"].clone();
                    }
                    *s.snapshot.borrow_mut() = row;
                    s.sync_view();
                    Ok(JsValue::UNDEFINED)
                }
                "finish" => {
                    let mut v = s.view.borrow_mut();
                    v["loading"] = json!(false);
                    v["refreshFailed"] = json!(value.as_bool().unwrap_or(true));
                    drop(v);
                    s.paint();
                    Ok(JsValue::UNDEFINED)
                }
                _ => Err(JsValue::FALSE),
            },
        );
        refresh_android_dashboard(initial, work.as_ref().unchecked_ref::<Function>().clone()).await
    }
    async fn navigate(&self, route: &str, entry: Value) -> bool {
        self.bound("navigate", &json!({"route":route,"entry":entry}))
            .await
            .ok()
            .and_then(|v| v.as_bool())
            == Some(true)
    }
    async fn insight(&self) {
        if self.view.borrow()["online"] != true {
            return;
        }
        let seq = self.insight_seq.get().wrapping_add(1);
        self.insight_seq.set(seq);
        let input = self.inputs();
        {
            let mut v = self.view.borrow_mut();
            v["insightError"] = json!("");
            v["dailyAiLoading"] = json!(true);
        }
        self.paint();
        let reply = self.bound("insight", &input).await;
        if !self.alive.get() || self.insight_seq.get() != seq {
            return;
        }
        let mut focus = false;
        {
            let mut v = self.view.borrow_mut();
            v["dailyAiLoading"] = json!(false);
            match reply {
                Ok(r) if self.inputs() == input => {
                    if let Ok(item) = json_value(&r) {
                        v["dailyAiInsight"] = item;
                        *self.insight_key.borrow_mut() = Some(input);
                        focus = true;
                    }
                }
                Err(e) => {
                    let text = error_text(&e);
                    v["insightError"] = json!(if text.is_empty() {
                        "AI chưa tạo được nhận xét. Vui lòng thử lại."
                    } else {
                        &text
                    });
                }
                _ => {}
            }
        }
        self.paint();
        if focus {
            self.focus("insight");
        }
    }
    fn focus(&self, which: &str) {
        if let Some(r) = self.renderer.borrow().as_ref() {
            r.focus_result(which);
        }
    }
    async fn dispatch(self: Rc<Self>, a: Value) {
        match a["type"].as_str().unwrap_or_default() {
            "refresh" => {
                let day = self.date.borrow().clone();
                let _ = self.refresh(day).await;
            }
            "navigate" => {
                if let Some(path) = a["route"].as_str() {
                    self.navigate(path, Value::Null).await;
                }
            }
            "addMeal" => {
                let date = self.date.borrow().clone();
                self.navigate("/tabs/calendar", json!({"kind":"add","date":date}))
                    .await;
            }
            "openPendingMeal" => {
                self.navigate(
                    "/tabs/calendar",
                    json!({"kind":"focus","target":a["target"]}),
                )
                .await;
            }
            "generateDailyInsight" => self.insight().await,
            _ => self.photo_action(&a).await,
        }
    }
    async fn resume(self: &Rc<Self>) -> Result<(), JsValue> {
        self.checked().await?;
        let day = self
            .call("date", &JsValue::NULL)?
            .as_string()
            .ok_or(JsValue::FALSE)?;
        let s = Rc::clone(self);
        spawn_local(async move {
            s.status().await;
        });
        let s = Rc::clone(self);
        spawn_local(async move {
            s.pending().await;
        });
        self.refresh(day).await
    }
}
#[wasm_bindgen]
pub struct StandaloneDashboard {
    state: Rc<State>,
}
#[wasm_bindgen(js_name=openStandaloneDashboard)]
pub fn open(
    owner: String,
    generation: String,
    profile: &str,
    bridge: Function,
) -> Result<StandaloneDashboard, JsValue> {
    let p: Value = serde_json::from_str(profile).map_err(|e| js_sys::Error::new(&e.to_string()))?;
    if p["onboarding_completed"].as_i64() != Some(1) || owner.is_empty() || generation.is_empty() {
        return Err(JsValue::FALSE);
    }
    let binding = json!([owner, generation]).to_string();
    Ok(StandaloneDashboard {
        state: Rc::new(State {
            owner,
            generation,
            binding,
            bridge,
            alive: Cell::new(true),
            renderer: RefCell::new(None),
            action: RefCell::new(None),
            profile: RefCell::new(p),
            snapshot: RefCell::new(Value::Null),
            view: RefCell::new(model::initial()),
            date: RefCell::new(String::new()),
            refresh_seq: Cell::new(0),
            insight_seq: Cell::new(0),
            meta_seq: Cell::new(0),
            configured: Cell::new(false),
            insight_key: RefCell::new(None),
            metadata: RefCell::new(vec![]),
            draft: RefCell::new(None),
        }),
    })
}
#[wasm_bindgen]
impl StandaloneDashboard {
    pub fn attach(&self, root: HtmlElement) -> Result<(), JsValue> {
        if !self.state.alive.get() {
            return Err(JsValue::FALSE);
        }
        self.detach();
        let weak = Rc::downgrade(&self.state);
        let cb = Closure::new(move |a: JsValue| {
            if let Some(s) = weak.upgrade()
                && let Ok(action) = json_value(&a)
            {
                spawn_local(s.dispatch(action));
            }
        });
        let renderer = mount_dashboard_page(
            root,
            &self.state.view.borrow().to_string(),
            cb.as_ref().unchecked_ref::<Function>().clone(),
        )?;
        *self.state.renderer.borrow_mut() = Some(renderer);
        *self.state.action.borrow_mut() = Some(cb);
        Ok(())
    }
    pub fn detach(&self) {
        self.state.renderer.borrow_mut().take();
        self.state.action.borrow_mut().take();
    }
    pub fn visible(&self) -> Promise {
        let s = Rc::clone(&self.state);
        future_to_promise(async move {
            s.resume().await?;
            Ok(JsValue::UNDEFINED)
        })
    }
    pub fn day(&self, iso: String) -> Promise {
        let s = Rc::clone(&self.state);
        future_to_promise(async move {
            if *s.date.borrow() != iso {
                s.refresh(iso).await?;
            }
            Ok(JsValue::UNDEFINED)
        })
    }
    pub fn online(&self, connected: bool) {
        self.state.view.borrow_mut()["online"] = json!(connected);
        self.state.availability();
    }
    pub fn restored(&self) -> Promise {
        let s = Rc::clone(&self.state);
        future_to_promise(async move {
            s.pending().await;
            Ok(JsValue::UNDEFINED)
        })
    }
    pub fn profile(&self, data: &str) -> Result<(), JsValue> {
        let p: Value =
            serde_json::from_str(data).map_err(|e| js_sys::Error::new(&e.to_string()))?;
        if p["onboarding_completed"].as_i64() != Some(1) {
            self.state.expire();
        } else {
            *self.state.profile.borrow_mut() = p;
            self.state.sync_view();
        }
        Ok(())
    }
}
impl Drop for StandaloneDashboard {
    fn drop(&mut self) {
        self.state.alive.set(false);
        self.detach();
        self.state.draft.borrow_mut().take();
    }
}
