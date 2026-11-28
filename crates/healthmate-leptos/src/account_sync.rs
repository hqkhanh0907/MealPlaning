use js_sys::{Function, Object, Promise, Reflect};
use std::{
    cell::{Cell, RefCell},
    rc::Rc,
};
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::{JsFuture, future_to_promise};

fn get(value: &JsValue, key: &str) -> Result<JsValue, JsValue> {
    Reflect::get(value, &key.into())
}
fn put(value: &Object, key: &str, field: &JsValue) -> Result<(), JsValue> {
    Reflect::set(value, &key.into(), field).map(|_| ())
}
fn optional(value: &JsValue, key: &str, fallback: JsValue) -> Result<JsValue, JsValue> {
    let field = get(value, key)?;
    Ok(if field.is_null() || field.is_undefined() {
        fallback
    } else {
        field
    })
}
fn done() -> Promise {
    Promise::resolve(&JsValue::UNDEFINED)
}

#[derive(Clone, PartialEq)]
struct Binding {
    owner: String,
    key: String,
    generation: Option<String>,
}
#[derive(Clone)]
struct View {
    status: JsValue,
    last: JsValue,
    reason: JsValue,
    conflict: JsValue,
}
impl Default for View {
    fn default() -> Self {
        Self {
            status: "idle".into(),
            last: JsValue::NULL,
            reason: String::new().into(),
            conflict: JsValue::NULL,
        }
    }
}
impl View {
    fn object(&self) -> Result<Object, JsValue> {
        let o = Object::new();
        for (key, value) in [
            ("status", &self.status),
            ("lastSync", &self.last),
            ("reason", &self.reason),
            ("workoutConflict", &self.conflict),
        ] {
            put(&o, key, value)?;
        }
        Ok(o)
    }
}

struct State {
    bridge: Function,
    active: RefCell<Option<Binding>>,
    view: RefCell<View>,
    revision: Cell<f64>,
    ready: Cell<bool>,
    closed: Cell<bool>,
    token: Cell<u32>,
    running: RefCell<Option<Promise>>,
}
impl State {
    fn call(&self, name: &str, value: &JsValue) -> Result<JsValue, JsValue> {
        self.bridge.call2(&JsValue::UNDEFINED, &name.into(), value)
    }
    fn flag(&self, name: &str) -> Result<bool, JsValue> {
        Ok(self.call(name, &JsValue::UNDEFINED)?.as_bool() == Some(true))
    }
    fn binding(&self) -> Result<Option<Binding>, JsValue> {
        if self.closed.get() {
            return Ok(None);
        }
        let raw = self.call("binding", &JsValue::UNDEFINED)?;
        if raw.is_null() || raw.is_undefined() {
            return Ok(None);
        }
        let text = |k| {
            get(&raw, k)?
                .as_string()
                .ok_or_else(|| JsValue::from(js_sys::Error::new("Invalid sync binding.")))
        };
        Ok(Some(Binding {
            owner: text("ownerId")?,
            key: text("key")?,
            generation: get(&raw, "generation")?.as_string(),
        }))
    }
    fn bind(&self) -> Result<Option<Binding>, JsValue> {
        let binding = self.binding()?;
        if self.active.borrow().as_ref() != binding.as_ref() {
            self.active.replace(binding.clone());
            self.ready.set(false);
            self.revision.set(0.);
            self.running.borrow_mut().take();
            self.token.set(self.token.get().wrapping_add(1));
            self.view.replace(View::default());
            self.publish()?;
        }
        Ok(binding)
    }
    fn publish(&self) -> Result<(), JsValue> {
        let view = self.view.borrow().object()?;
        self.call("publish", &view)?;
        Ok(())
    }
    fn status(&self, status: &str) -> Result<(), JsValue> {
        self.view.borrow_mut().status = status.into();
        self.publish()
    }
    fn options(binding: &Binding) -> Result<Object, JsValue> {
        let options = Object::new();
        put(&options, "ownerId", &binding.owner.clone().into())?;
        if let Some(generation) = &binding.generation {
            put(&options, "generation", &generation.clone().into())?;
        }
        Ok(options)
    }
    fn apply(&self, value: &JsValue, reload: bool) -> Result<(), JsValue> {
        let previous = self.revision.get();
        let remote = optional(value, "remoteRevision", 0.into())?
            .as_f64()
            .unwrap_or(f64::NAN);
        let revision = js_sys::Math::max(previous, remote);
        self.view.replace(View {
            status: get(value, "status")?,
            last: optional(value, "lastSync", JsValue::NULL)?,
            reason: optional(value, "reason", String::new().into())?,
            conflict: optional(value, "workoutConflict", JsValue::NULL)?,
        });
        self.revision.set(revision);
        self.publish()?;
        if reload && revision > previous {
            self.call("reload", &JsValue::UNDEFINED)?;
        }
        Ok(())
    }
    fn observe(
        self: &Rc<Self>,
        reply: JsValue,
        binding: Binding,
        reload: bool,
        token: Option<u32>,
    ) -> Promise {
        let state = Rc::clone(self);
        future_to_promise(async move {
            let result = JsFuture::from(Promise::resolve(&reply)).await;
            if state.binding()?.as_ref() == Some(&binding)
                && result.and_then(|v| state.apply(&v, reload)).is_err()
            {
                state.status("offline")?;
            }
            if token == Some(state.token.get()) {
                state.running.borrow_mut().take();
            }
            Ok(JsValue::UNDEFINED)
        })
    }
    fn refresh(self: &Rc<Self>, reload: bool) -> Result<Promise, JsValue> {
        let Some(binding) = self.bind()? else {
            return Ok(done());
        };
        if !self.ready.get() || self.running.borrow().is_some() {
            return Ok(done());
        }
        let reply = self.call("status", &Self::options(&binding)?.into())?;
        Ok(self.observe(reply, binding, reload, None))
    }
    fn transfer(
        self: &Rc<Self>,
        op: &str,
        payload: JsValue,
        reload: bool,
    ) -> Result<Promise, JsValue> {
        let Some(binding) = self.bind()? else {
            return Ok(done());
        };
        if !self.ready.get() {
            return Ok(done());
        }
        let options = Self::options(&binding)?;
        match op {
            "sync" => {}
            "resolve" => put(&options, "useServer", &payload)?,
            "workout" => {
                let conflict = self.view.borrow().conflict.clone();
                if conflict.is_null() {
                    return Ok(done());
                }
                let resolution = Object::new();
                put(&resolution, "operationId", &get(&conflict, "operationId")?)?;
                put(&resolution, "revision", &get(&conflict, "revision")?)?;
                put(&resolution, "choices", &payload)?;
                put(&options, "resolution", &resolution.into())?;
            }
            _ => return Err(js_sys::Error::new("Unknown sync operation").into()),
        }
        if let Some(pending) = self.running.borrow().as_ref() {
            return Ok(pending.clone());
        }
        self.status("working")?;
        let reply = self.call(op, &options)?;
        let token = self.token.get().wrapping_add(1);
        self.token.set(token);
        let job = self.observe(reply, binding, reload, Some(token));
        self.running.replace(Some(job.clone()));
        Ok(job)
    }
    fn prepared(self: &Rc<Self>, binding: Binding, restore: bool) -> Result<Promise, JsValue> {
        if self.binding()?.as_ref() != Some(&binding) {
            return Ok(done());
        }
        self.ready.set(true);
        let status = self.refresh(false)?;
        let state = Rc::clone(self);
        Ok(future_to_promise(async move {
            JsFuture::from(status).await?;
            if restore && state.binding()?.as_ref() == Some(&binding) && state.flag("online")? {
                JsFuture::from(state.transfer("sync", JsValue::UNDEFINED, false)?).await?;
            }
            Ok(JsValue::UNDEFINED)
        }))
    }
}

#[wasm_bindgen]
pub struct AccountSyncController(Rc<State>);

#[wasm_bindgen(js_name=openAccountSync)]
pub fn open_account_sync(bridge: Function) -> AccountSyncController {
    AccountSyncController(Rc::new(State {
        bridge,
        active: RefCell::new(None),
        view: RefCell::new(View::default()),
        revision: Cell::new(0.),
        ready: Cell::new(false),
        closed: Cell::new(false),
        token: Cell::new(0),
        running: RefCell::new(None),
    }))
}

impl Drop for AccountSyncController {
    fn drop(&mut self) {
        self.0.closed.set(true);
        self.0.running.borrow_mut().take();
    }
}

#[wasm_bindgen]
impl AccountSyncController {
    pub fn bind(&self) -> Result<(), JsValue> {
        self.0.bind().map(|_| ())
    }
    pub fn initialize(&self, restore: bool) -> Result<Promise, JsValue> {
        let state = &self.0;
        if !state.flag("required")? {
            return Ok(done());
        }
        let Some(binding) = state.bind()? else {
            return Ok(done());
        };
        if state.flag("schemaReady")? {
            return state.prepared(binding, restore);
        }
        let prepare = state.call("prepare", &JsValue::UNDEFINED)?;
        let state = Rc::clone(state);
        Ok(future_to_promise(async move {
            JsFuture::from(Promise::resolve(&prepare)).await?;
            JsFuture::from(state.prepared(binding, restore)?).await
        }))
    }
    #[wasm_bindgen(js_name=refreshStatus)]
    pub fn refresh_status(&self, reload: bool) -> Result<Promise, JsValue> {
        self.0.refresh(reload)
    }
    pub fn transfer(&self, kind: &str, payload: JsValue, reload: bool) -> Result<Promise, JsValue> {
        self.0.transfer(kind, payload, reload)
    }
}
