mod onboarding;
use super::{AccountHandle, mount_account};
use healthmate_domain::reminders::{Input, plan};
use js_sys::{Function, Object, Promise, Reflect};
use std::{
    cell::{Cell, RefCell},
    rc::Rc,
};
use wasm_bindgen::{JsCast, prelude::*};
use wasm_bindgen_futures::{JsFuture, future_to_promise};
use web_sys::HtmlElement;

fn field(object: &JsValue, key: &str) -> JsValue {
    Reflect::get(object, &key.into()).unwrap_or(JsValue::UNDEFINED)
}
fn call(bridge: &Function, name: &str, input: &JsValue) -> Result<JsValue, JsValue> {
    bridge.call2(&JsValue::UNDEFINED, &name.into(), input)
}
async fn request(bridge: &Function, name: &str, input: &JsValue) -> Result<JsValue, JsValue> {
    JsFuture::from(Promise::resolve(&call(bridge, name, input)?)).await
}

#[derive(PartialEq)]
struct Identity {
    id: String,
    generation: String,
}
fn identity(reply: &JsValue) -> Result<Option<Identity>, JsValue> {
    let error = field(reply, "error");
    if !error.is_undefined() {
        return Err(error);
    }
    let who = field(reply, "identity");
    if who.is_null() {
        return Ok(None);
    }
    let invalid = || JsValue::FALSE;
    let id = field(&who, "id").as_string().ok_or_else(invalid)?;
    let generation = field(reply, "generation")
        .as_string()
        .filter(|s| !s.is_empty())
        .ok_or_else(invalid)?;
    if id.len() != 15
        || !id
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        || field(&who, "username").as_string().is_none()
        || field(&who, "name").as_string().is_none()
    {
        return Err(invalid());
    }
    Ok(Some(Identity { id, generation }))
}

struct Gate {
    bridge: Function,
    alive: Cell<bool>,
    submitting: Cell<bool>,
    cleanup: RefCell<Option<Promise>>,
}
impl Gate {
    fn route(&self) -> Result<(), JsValue> {
        let path = call(&self.bridge, "path", &JsValue::NULL)?;
        if path.as_string().as_deref() != Some("/account") {
            call(&self.bridge, "accountUrl", &JsValue::NULL)?;
        }
        Ok(())
    }

    fn refresh(self: &Rc<Self>) {
        if !self.alive.get() {
            return;
        }
        let _ = self.route();
        if self.submitting.get() || self.cleanup.borrow().is_some() {
            return;
        }
        let state = Rc::clone(self);
        let pending = future_to_promise(async move {
            let reply = request(&state.bridge, "identity", &JsValue::NULL).await;
            if state.alive.get() && !state.submitting.get() {
                match reply.as_ref().ok().and_then(|r| identity(r).ok()) {
                    Some(Some(_)) => {
                        let _ = call(&state.bridge, "home", &JsValue::NULL);
                    }
                    Some(None) => {
                        let policy = Input {
                            profile: None,
                            granted: false,
                            workout_enabled: false,
                            days: Vec::new(),
                        };
                        let ids = plan(&policy)
                            .cancel_ids
                            .into_iter()
                            .map(|id| JsValue::from(u32::from(id)))
                            .collect::<js_sys::Array>();
                        let _ = request(&state.bridge, "cancel", &ids.into()).await;
                    }
                    None => {}
                }
            }
            state.cleanup.borrow_mut().take();
            Ok(JsValue::UNDEFINED)
        });
        self.cleanup.replace(Some(pending));
    }

    async fn submit(&self, user: JsValue, password: JsValue, name: JsValue) -> Result<(), JsValue> {
        if !self.alive.get() {
            return Err(JsValue::FALSE);
        }
        let options = Object::new();
        Reflect::set(&options, &"username".into(), &user)?;
        Reflect::set(&options, &"password".into(), &password)?;
        if name.is_string() {
            Reflect::set(&options, &"name".into(), &name)?;
        }
        let reply = request(&self.bridge, "authenticate", &options).await?;
        let granted = identity(&reply)?.ok_or(JsValue::FALSE)?;
        // The shell may schedule for this owner as soon as navigation starts.
        let pending = self.cleanup.borrow().clone();
        if let Some(p) = pending {
            let _ = JsFuture::from(p).await;
        }
        let verified = request(&self.bridge, "identity", &JsValue::NULL).await?;
        if !self.alive.get() || identity(&verified)? != Some(granted) {
            return Err(JsValue::FALSE);
        }
        call(&self.bridge, "home", &JsValue::NULL)?;
        Ok(())
    }
}

#[wasm_bindgen]
pub struct AndroidAccountStartup {
    state: Rc<Gate>,
    _form: AccountHandle,
    _auth: Closure<dyn Fn(JsValue, JsValue, JsValue) -> Promise>,
}
#[wasm_bindgen]
impl AndroidAccountStartup {
    pub fn visible(&self) {
        self.state.refresh();
    }
}
impl Drop for AndroidAccountStartup {
    fn drop(&mut self) {
        self.state.alive.set(false);
    }
}

#[wasm_bindgen(js_name=startAndroidAccount)]
pub async fn start_android_account(bridge: Function) -> Result<JsValue, JsValue> {
    let none = &JsValue::NULL;
    let path = call(&bridge, "path", none)?.as_string().unwrap_or_default();
    let first = path.trim_start_matches('/').split('/').next().unwrap_or("");
    if !matches!(
        first,
        "" | "account" | "onboarding" | "settings" | "training" | "tabs"
    ) {
        return Ok(JsValue::UNDEFINED);
    }
    let capability = request(&bridge, "capability", none).await?;
    if field(&capability, "supported").as_bool() != Some(true) {
        return Ok(JsValue::UNDEFINED);
    }
    let reply = request(&bridge, "identity", none).await?;
    if let Some(owner) = identity(&reply)? {
        if first == "account" {
            return Ok(JsValue::UNDEFINED);
        }
        return onboarding::start(bridge, owner).await;
    }
    if call(&bridge, "hasLegacy", none)?.as_bool() != Some(false) {
        return Ok(JsValue::UNDEFINED);
    }
    let host = request(&bridge, "host", none)
        .await?
        .dyn_into::<HtmlElement>()?;
    if identity(&request(&bridge, "identity", none).await?)?.is_some() {
        return Ok(JsValue::UNDEFINED);
    }
    let state = Rc::new(Gate {
        bridge,
        alive: Cell::new(true),
        submitting: Cell::new(false),
        cleanup: RefCell::new(None),
    });
    state.route()?;
    call(&state.bridge, "forgetIdentity", none)?;
    let active = Rc::clone(&state);
    let auth = Closure::new(move |user, password, name| {
        let gate = Rc::clone(&active);
        gate.submitting.set(true);
        future_to_promise(async move {
            let result = gate.submit(user, password, name).await;
            gate.submitting.set(false);
            Ok(result.map_or_else(|error| error, |_| JsValue::NULL))
        })
    });
    let form = mount_account(host, auth.as_ref().unchecked_ref::<Function>().clone());
    let _ = request(&state.bridge, "splash", none).await;
    Ok(AndroidAccountStartup {
        state,
        _form: form,
        _auth: auth,
    }
    .into())
}
