mod edits;
mod frame;
pub(crate) mod guide;
mod picker;
mod session;
mod substitution;
mod summary;

use frame::Frame;
use healthmate_domain::workout_session::RestClock;
use js_sys::{Function, Promise, Reflect};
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
fn json_value(v: JsValue) -> Result<Value, JsValue> {
    if v.is_null() || v.is_undefined() {
        return Ok(Value::Null);
    }
    serde_json::from_str(&js_sys::JSON::stringify(&v)?.as_string().unwrap_or_default())
        .map_err(|e| js_sys::Error::new(&e.to_string()).into())
}
fn text(v: &Value, key: &str) -> String {
    v[key].as_str().unwrap_or_default().to_owned()
}
fn fail(s: &str) -> JsValue {
    js_sys::Error::new(s).into()
}
fn message(e: &JsValue) -> String {
    Reflect::get(e, &"message".into())
        .ok()
        .and_then(|v| v.as_string())
        .or_else(|| e.as_string())
        .unwrap_or_else(|| "Không thể tải dữ liệu tập luyện.".into())
}

struct State {
    route: String,
    date: String,
    home: Value,
    session: Value,
    summary: Value,
    selected: String,
    draft: Value,
    slot: String,
    error: String,
    success: String,
    loading: bool,
    picker: bool,
    discovery: picker::Picker,
    guide: Value,
    replacement: substitution::Replacement,
    undo: Option<String>,
    rest: f64,
}
impl Default for State {
    fn default() -> Self {
        Self {
            route: "/training/today".into(),
            date: String::new(),
            home: Value::Null,
            session: Value::Null,
            summary: Value::Null,
            selected: String::new(),
            draft: Value::Null,
            slot: String::new(),
            error: String::new(),
            success: String::new(),
            loading: true,
            picker: false,
            discovery: Default::default(),
            guide: Value::Null,
            replacement: Default::default(),
            undo: None,
            rest: 0.,
        }
    }
}
struct Inner {
    owner: String,
    effects: Function,
    state: RefCell<State>,
    clock: RefCell<RestClock>,
    epoch: Cell<u32>,
    read_version: Cell<u32>,
    requested_reminders: Cell<bool>,
    busy: Cell<bool>,
    last_tap: RefCell<Option<(String, f64)>>,
    visible: Cell<bool>,
    frame: RefCell<Option<Frame>>,
}
impl Inner {
    fn sync(&self, k: &str, v: &Value) -> Result<JsValue, JsValue> {
        self.effects.call2(&JsValue::UNDEFINED, &k.into(), &js(v)?)
    }
    fn current(&self, rev: u32) -> bool {
        self.visible.get()
            && self.epoch.get() == rev
            && self
                .effects
                .call1(&JsValue::UNDEFINED, &"current".into())
                .ok()
                .and_then(|v| v.as_bool())
                == Some(true)
    }
    async fn effect(&self, rev: u32, k: &str, v: Value) -> Result<Value, JsValue> {
        if !self.current(rev) {
            return Err(fail("Workout account changed."));
        }
        let r = JsFuture::from(Promise::resolve(&self.sync(k, &v)?)).await?;
        if !self.current(rev) {
            return Err(fail("Workout account changed."));
        }
        json_value(r)
    }
    async fn command(&self, rev: u32, v: Value) -> Result<Value, JsValue> {
        let write = !matches!(
            v["op"].as_str(),
            Some(
                "getSession"
                    | "getWorkoutExercise"
                    | "completionSummary"
                    | "workoutSessionStatus"
                    | "getActiveSession"
            )
        );
        let result = self.effect(rev, "command", v).await?;
        if write {
            self.next_read_version();
        }
        Ok(result)
    }
    fn next_read_version(&self) -> u32 {
        let next = self.read_version.get().wrapping_add(1);
        self.read_version.set(next);
        next
    }
    fn clock_value(&self) -> Result<Value, JsValue> {
        json_value(self.sync("clock", &Value::Null)?)
    }
    fn render(&self) -> Result<(), JsValue> {
        if self.visible.get() && !self.current(self.epoch.get()) {
            self.hide();
            return Ok(());
        }
        if self.visible.get()
            && let Some(f) = self.frame.borrow_mut().as_mut()
        {
            f.update(self)?;
        }
        Ok(())
    }
    fn hide(&self) {
        self.visible.set(false);
        self.frame.borrow_mut().take();
        self.epoch.set(self.epoch.get().wrapping_add(1));
        self.busy.set(false);
    }
    async fn load(&self, rev: u32, date: String) -> Result<(), JsValue> {
        let version = self.next_read_version();
        let home = self.effect(rev, "home", json!(date)).await;
        if self.read_version.get() != version {
            return Ok(());
        }
        let home = home?;
        {
            let mut s = self.state.borrow_mut();
            s.date = date;
            s.session = home["active"].clone();
            s.home = home;
            s.error.clear();
            s.loading = false;
        }
        self.select(None)?;
        self.render()
    }
    async fn seed(&self, rev: u32) -> Result<(), JsValue> {
        self.effect(rev, "seed", Value::Null).await?;
        if !self.requested_reminders.replace(true) {
            let _ = self.sync("refreshWorkoutReminders", &Value::Null);
        }
        Ok(())
    }
    fn set_error(&self, e: &JsValue) {
        {
            let mut s = self.state.borrow_mut();
            s.loading = false;
            if s.picker {
                s.discovery.error = if s.discovery.mode == "place" {
                    "Không lưu được nơi tập. Hãy thử lại.".into()
                } else {
                    message(e)
                };
            }
            s.error = message(e);
        }
        let _ = self.render();
    }
}
#[wasm_bindgen]
pub struct StandaloneFitness {
    inner: Rc<Inner>,
}
#[wasm_bindgen(js_name=openStandaloneFitness)]
pub fn open_standalone_fitness(
    owner: String,
    generation: String,
    effects: Function,
) -> Result<StandaloneFitness, JsValue> {
    if owner.is_empty() || generation.is_empty() {
        return Err(fail("Workout account required."));
    }
    Ok(StandaloneFitness {
        inner: Rc::new(Inner {
            owner,
            effects,
            state: Default::default(),
            clock: Default::default(),
            epoch: Cell::new(0),
            read_version: Cell::new(0),
            requested_reminders: Cell::new(false),
            busy: Cell::new(false),
            last_tap: Default::default(),
            visible: Cell::new(false),
            frame: Default::default(),
        }),
    })
}
#[wasm_bindgen]
impl StandaloneFitness {
    pub fn attach(&self, root: HtmlElement) -> Result<(), JsValue> {
        self.inner.visible.set(true);
        let weak = Rc::downgrade(&self.inner);
        let cb = Closure::<dyn FnMut(JsValue)>::new(move |event: JsValue| {
            if let Some(i) = weak.upgrade() {
                let k = Reflect::get(&event, &"type".into())
                    .ok()
                    .and_then(|v| v.as_string())
                    .unwrap_or_default();
                let v = Reflect::get(&event, &"value".into())
                    .ok()
                    .and_then(|v| v.as_string())
                    .unwrap_or_default();
                if matches!(k.as_str(), "logSet" | "skipSet" | "repeatLastSet") {
                    let now = i
                        .sync("tapTime", &Value::Null)
                        .ok()
                        .and_then(|t| t.as_f64())
                        .unwrap_or_else(js_sys::Date::now);
                    if i.last_tap
                        .borrow()
                        .as_ref()
                        .is_some_and(|(last, at)| last == &k && now - at < 250.)
                    {
                        return;
                    }
                    i.last_tap.replace(Some((k.clone(), now)));
                }
                if let Some(result) = i.local(&k, &v) {
                    if let Err(e) = result {
                        i.set_error(&e);
                    }
                    return;
                }
                spawn_local(async move {
                    let _ = i.run(&k, &v).await;
                });
            }
        });
        self.inner.frame.borrow_mut().take();
        self.inner
            .frame
            .replace(Some(Frame::new(root, cb, Rc::downgrade(&self.inner))?));
        self.inner.render()
    }
    pub fn detach(&self) {
        self.suspend();
    }
    pub fn suspend(&self) {
        self.inner.hide();
    }
    pub fn enter(&self, route: String, date: String) -> Promise {
        let i = self.inner.clone();
        let rev = i.epoch.get().wrapping_add(1);
        i.epoch.set(rev);
        i.visible.set(true);
        i.busy.set(false);
        future_to_promise(async move {
            if !matches!(route.as_str(), "/training/today" | "/training/session") {
                return Err(fail("Unknown workout route."));
            }
            {
                let mut s = i.state.borrow_mut();
                s.route = route;
                s.date = date.clone();
                s.loading = true;
            }
            i.render()?;
            let work = async {
                i.seed(rev).await?;
                i.load(rev, date).await
            }
            .await;
            if let Err(e) = &work
                && i.current(rev)
            {
                i.set_error(e);
            }
            work.map(|_| JsValue::UNDEFINED)
        })
    }
    pub fn refresh(&self, date: String) -> Promise {
        let i = self.inner.clone();
        let rev = i.epoch.get();
        future_to_promise(async move {
            let r = i.load(rev, date).await;
            if let Err(error) = &r
                && i.current(rev)
            {
                i.set_error(error);
            }
            r.map(|_| JsValue::UNDEFINED)
        })
    }
    pub fn action(&self, kind: String, value: Option<String>) -> Promise {
        let i = self.inner.clone();
        future_to_promise(async move {
            i.run(&kind, value.as_deref().unwrap_or(""))
                .await
                .map(|_| JsValue::UNDEFINED)
        })
    }
    pub fn snapshot(&self) -> String {
        let empty = State::default();
        let value = self.inner.state.borrow();
        let s = if self.inner.current(self.inner.epoch.get()) {
            &*value
        } else {
            &empty
        };
        json!({"route":s.route,"session":s.session,"summary":s.summary,"undo":s.undo,"selected":s.selected,"draft":s.draft,"slot":s.slot,"error":s.error,"success":s.success}).to_string()
    }
    pub fn timer(&self, now: f64) {
        self.inner.clock.borrow_mut().tick(now);
        let _ = self.inner.render();
    }
    pub fn overlay(&self) -> bool {
        let s = self.inner.state.borrow();
        s.picker || !s.guide.is_null() || !s.summary.is_null()
    }
    pub fn back(&self) -> bool {
        if !self.overlay() {
            return false;
        }
        let i = self.inner.clone();
        spawn_local(async move {
            let _ = i.run("dismiss", "").await;
        });
        true
    }
}
impl Drop for StandaloneFitness {
    fn drop(&mut self) {
        self.detach();
    }
}
