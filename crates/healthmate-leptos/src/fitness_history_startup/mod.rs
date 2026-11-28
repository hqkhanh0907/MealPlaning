mod actions;
mod frame;
mod presentation;

use frame::Frame;
use js_sys::{Array, Function, Promise, Reflect};
use serde_json::{Value, json};
use std::{
    cell::{Cell, RefCell},
    rc::Rc,
};
use wasm_bindgen::{JsCast, prelude::*};
use wasm_bindgen_futures::{JsFuture, future_to_promise, spawn_local};
use web_sys::HtmlElement;

fn fail(s: &str) -> JsValue {
    js_sys::Error::new(s).into()
}
fn js(v: &Value) -> Result<JsValue, JsValue> {
    js_sys::JSON::parse(&v.to_string())
}
fn value(v: &JsValue) -> Result<Value, JsValue> {
    if v.is_undefined() || v.is_null() {
        return Ok(Value::Null);
    }
    serde_json::from_str(&js_sys::JSON::stringify(v)?.as_string().unwrap_or_default())
        .map_err(|e| fail(&e.to_string()))
}
fn message(e: &JsValue) -> String {
    Reflect::get(e, &"message".into())
        .ok()
        .and_then(|s| s.as_string())
        .or_else(|| e.as_string())
        .unwrap_or_default()
}
fn text(v: &Value, k: &str) -> String {
    v[k].as_str().unwrap_or_default().to_owned()
}
fn bump(cell: &Cell<u32>) -> u32 {
    let next = cell.get().wrapping_add(1);
    cell.set(next);
    next
}

#[derive(Default)]
struct State {
    today: String,
    rows: Vec<Value>,
    loading: bool,
    error: Option<String>,
    trend: Value,
    trend_error: bool,
    trend_open: bool,
    editor: Value,
    deleting: Option<String>,
    saving: bool,
    action_error: Option<String>,
    preview: Value,
    preview_id: Option<String>,
    preview_labels: Vec<Value>,
    active: bool,
    replay_busy: bool,
    replay_error: Option<String>,
}
impl State {
    fn clear(&mut self) {
        self.editor = Value::Null;
        self.deleting = None;
        self.action_error = None;
        self.preview = Value::Null;
        self.preview_id = None;
        self.preview_labels.clear();
        self.replay_busy = false;
        self.replay_error = None;
    }
    fn session(&self, id: &str) -> Option<&Value> {
        self.rows.iter().find(|r| r["id"] == id)
    }
}
struct Inner {
    effects: Function,
    state: RefCell<State>,
    frame: RefCell<Option<Frame>>,
    visible: Cell<bool>,
    epoch: Cell<u32>,
    list_rev: Cell<u32>,
    trend_rev: Cell<u32>,
    action_rev: Cell<u32>,
}
impl Inner {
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
    fn check(&self, rev: u32) -> Result<(), JsValue> {
        if self.current(rev) {
            return Ok(());
        }
        if self.epoch.get() == rev && self.visible.get() {
            self.hide();
        }
        Err(fail("Workout account changed."))
    }
    fn sync(&self, op: &str, arg: &Value) -> Result<JsValue, JsValue> {
        self.effects
            .call2(&JsValue::UNDEFINED, &op.into(), &js(arg)?)
    }
    fn pending(&self, rev: u32, op: &str, arg: &Value) -> Promise {
        if !self.current(rev) {
            return Promise::reject(&fail("Workout account changed."));
        }
        match self.sync(op, arg) {
            Ok(v) => Promise::resolve(&v),
            Err(e) => Promise::reject(&e),
        }
    }
    async fn effect(&self, rev: u32, op: &str, arg: Value) -> Result<Value, JsValue> {
        let result = JsFuture::from(self.pending(rev, op, &arg)).await;
        self.check(rev)?;
        value(&result?)
    }
    async fn cmd(&self, rev: u32, c: Value) -> Result<Value, JsValue> {
        self.effect(rev, "command", c).await
    }
    fn hide(&self) {
        self.visible.set(false);
        bump(&self.epoch);
        bump(&self.action_rev);
        self.frame.borrow_mut().take();
        let mut s = self.state.borrow_mut();
        s.clear();
        s.saving = false;
    }
    fn render(&self) -> Result<(), JsValue> {
        if self.visible.get() && !self.current(self.epoch.get()) {
            self.hide();
        }
        if self.visible.get() {
            let view = self.projection()?;
            if let Some(f) = self.frame.borrow_mut().as_mut() {
                f.update(&view)?;
            }
        }
        Ok(())
    }
    async fn load(&self, rev: u32, today: String) -> Result<(), JsValue> {
        self.check(rev)?;
        let l = bump(&self.list_rev);
        let t = bump(&self.trend_rev);
        {
            let mut s = self.state.borrow_mut();
            s.loading = true;
            s.error = None;
            s.today = today.clone();
        }
        self.render()?;
        let requests = Array::new();
        requests.push(&self.pending(rev, "command", &json!({"op":"fitnessHistoryList"})));
        requests.push(&self.pending(
            rev,
            "command",
            &json!({"op":"fitnessHistoryTrend","today":today}),
        ));
        let result = Array::from(&JsFuture::from(Promise::all_settled(&requests)).await?);
        self.check(rev)?;
        let get = |index| -> Option<Value> {
            let item = result.get(index);
            if Reflect::get(&item, &"status".into())
                .ok()?
                .as_string()?
                .as_str()
                != "fulfilled"
            {
                return None;
            }
            value(&Reflect::get(&item, &"value".into()).ok()?).ok()
        };
        {
            let mut s = self.state.borrow_mut();
            if l == self.list_rev.get() {
                s.loading = false;
                if let Some(rows) = get(0).and_then(|v| v.as_array().cloned()) {
                    s.rows = rows;
                    s.error = None;
                } else {
                    s.error = Some("Không tải được lịch sử buổi tập.".into());
                }
            }
            if t == self.trend_rev.get() {
                if let Some(v) = get(1).filter(|v| v["stats"].is_object() && v["weeks"].is_array())
                {
                    s.trend = v;
                    s.trend_error = false;
                } else {
                    s.trend_error = true;
                }
            }
        }
        self.render()
    }
    async fn trend(&self, rev: u32) -> Result<(), JsValue> {
        let serial = bump(&self.trend_rev);
        let date = self.state.borrow().today.clone();
        let result = self
            .cmd(rev, json!({"op":"fitnessHistoryTrend","today":date}))
            .await;
        self.check(rev)?;
        if serial == self.trend_rev.get() {
            let mut s = self.state.borrow_mut();
            if let Some(v) = result
                .ok()
                .filter(|v| v["stats"].is_object() && v["weeks"].is_array())
            {
                s.trend = v;
                s.trend_error = false;
            } else {
                s.trend_error = true;
            }
        }
        self.render()
    }
}
#[wasm_bindgen]
pub struct StandaloneFitnessHistory {
    inner: Rc<Inner>,
}
#[wasm_bindgen(js_name=openStandaloneFitnessHistory)]
pub fn open(
    owner: &str,
    generation: &str,
    effects: Function,
) -> Result<StandaloneFitnessHistory, JsValue> {
    if owner.is_empty() || generation.is_empty() {
        return Err(fail("Workout account required."));
    }
    Ok(StandaloneFitnessHistory {
        inner: Rc::new(Inner {
            effects,
            state: RefCell::new(State {
                loading: true,
                ..State::default()
            }),
            visible: Cell::new(false),
            frame: Default::default(),
            epoch: Cell::new(0),
            list_rev: Cell::new(0),
            trend_rev: Cell::new(0),
            action_rev: Cell::new(0),
        }),
    })
}
#[wasm_bindgen]
impl StandaloneFitnessHistory {
    pub fn attach(&self, root: HtmlElement) -> Result<(), JsValue> {
        self.inner.hide();
        self.inner.visible.set(true);
        let weak = Rc::downgrade(&self.inner);
        let callback = Closure::<dyn FnMut(String, String, String)>::new(
            move |k: String, id: String, v: String| {
                if let Some(i) = weak.upgrade() {
                    if let Some(r) = i.local(&k, &id, &v) {
                        let _ = r;
                        return;
                    }
                    spawn_local(async move {
                        let _ = i.act(&k, &id, &v).await;
                    });
                }
            },
        );
        let cb: Function = callback.into_js_value().unchecked_into();
        self.inner.frame.replace(Some(Frame::new(root, cb)?));
        self.inner.render()
    }
    pub fn enter(&self, today: String) -> Promise {
        self.refresh(today)
    }
    pub fn refresh(&self, today: String) -> Promise {
        let i = self.inner.clone();
        let rev = i.epoch.get();
        future_to_promise(async move {
            i.load(rev, today).await?;
            Ok(JsValue::UNDEFINED)
        })
    }
    pub fn action(&self, kind: String, id: Option<String>, arg: Option<String>) -> Promise {
        let i = self.inner.clone();
        future_to_promise(async move {
            i.act(
                &kind,
                id.as_deref().unwrap_or_default(),
                arg.as_deref().unwrap_or_default(),
            )
            .await?;
            Ok(JsValue::UNDEFINED)
        })
    }
    pub fn snapshot(&self) -> String {
        if !self.inner.current(self.inner.epoch.get()) {
            return json!({"groups":[]}).to_string();
        }
        self.inner.projection().unwrap_or(Value::Null).to_string()
    }
    pub fn suspend(&self) {
        self.inner.hide();
    }
    pub fn detach(&self) {
        self.suspend();
    }
    pub fn overlay(&self) -> bool {
        false
    }
    pub fn back(&self) -> bool {
        false
    }
}
impl Drop for StandaloneFitnessHistory {
    fn drop(&mut self) {
        self.inner.hide();
    }
}
