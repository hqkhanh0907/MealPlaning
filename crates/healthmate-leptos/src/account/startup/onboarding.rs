use super::{Identity, call, field, identity, request};
use crate::onboarding::browser::{OnboardingHandle, mount};
use healthmate_domain::reminders::{Input, plan};
use js_sys::{Function, Object, Promise, Reflect};
use std::{
    cell::{Cell, RefCell},
    rc::Rc,
};
use wasm_bindgen::{JsCast, prelude::*};
use wasm_bindgen_futures::{JsFuture, future_to_promise, spawn_local};
use web_sys::HtmlElement;

struct Session {
    owner: Identity,
    bridge: Function,
    alive: Cell<bool>,
    saving: Cell<bool>,
    mounted: Cell<bool>,
    revision: Cell<f64>,
    refresh: RefCell<Option<Promise>>,
}

impl Session {
    async fn check(&self) -> Result<(), JsValue> {
        let active = identity(&request(&self.bridge, "identity", &JsValue::NULL).await?)?;
        if self.alive.get() && active.as_ref() == Some(&self.owner) {
            Ok(())
        } else {
            if self.mounted.get() {
                self.home();
            }
            Err(JsValue::FALSE)
        }
    }

    async fn action(&self, name: &str, command: &JsValue) -> Result<JsValue, JsValue> {
        self.check().await?;
        let args = Object::new();
        Reflect::set(&args, &"ownerId".into(), &self.owner.id.clone().into())?;
        Reflect::set(
            &args,
            &"generation".into(),
            &self.owner.generation.clone().into(),
        )?;
        Reflect::set(&args, &"command".into(), command)?;
        let value = request(&self.bridge, name, &args).await;
        self.check().await?;
        value
    }
    fn day(&self) -> Result<String, JsValue> {
        call(&self.bridge, "day", &JsValue::NULL)?
            .as_string()
            .ok_or(JsValue::FALSE)
    }
    fn home(&self) {
        if self.alive.replace(false) {
            let _ = call(&self.bridge, "hideOnboarding", &JsValue::NULL);
            let cleanup = self.refresh.borrow().clone();
            let bridge = self.bridge.clone();
            spawn_local(async move {
                if let Some(p) = cleanup {
                    let _ = JsFuture::from(p).await;
                }
                let _ = call(&bridge, "home", &JsValue::NULL);
            });
        }
    }
    fn revision(&self, status: &JsValue) -> bool {
        let revision = field(status, "remoteRevision").as_f64().unwrap_or_default();
        let changed = revision > self.revision.get();
        if changed {
            self.revision.set(revision);
        }
        changed
    }
    async fn profile(&self) -> Result<JsValue, JsValue> {
        let cmd = Object::new();
        Reflect::set(&cmd, &"op".into(), &"get".into())?;
        let row = self.action("profile", &cmd).await?;
        if row.is_null()
            || (row.is_object() && field(&row, "onboarding_completed").as_f64().is_some())
        {
            Ok(row)
        } else {
            Err(JsValue::FALSE)
        }
    }
    async fn save(&self, data: JsValue) -> Result<JsValue, JsValue> {
        let cmd = Object::new();
        Reflect::set(&cmd, &"op".into(), &"insert".into())?;
        Reflect::set(&cmd, &"today".into(), &self.day()?.into())?;
        Reflect::set(&cmd, &"data".into(), &data)?;
        let row = self.action("profile", &cmd).await?;
        if !row.is_object() || field(&row, "id").as_string().is_none() {
            return Err(JsValue::FALSE);
        }
        let refresh = self.refresh.borrow().clone();
        if let Some(refresh) = refresh {
            let _ = JsFuture::from(refresh).await;
        }
        self.check().await?;
        self.home();
        Ok(JsValue::UNDEFINED)
    }
}
#[wasm_bindgen]
pub struct AndroidOnboardingStartup {
    state: Rc<Session>,
    form: OnboardingHandle,
    current_day: RefCell<String>,
    _save: Closure<dyn Fn(JsValue) -> Promise>,
}

#[wasm_bindgen]
impl AndroidOnboardingStartup {
    pub fn visible(&self) {
        self.day_changed();
        if !self.state.alive.get() {
            return;
        }
        let _ = call(&self.state.bridge, "onboardingUrl", &JsValue::NULL);
        if self.state.saving.get() || self.state.refresh.borrow().is_some() {
            return;
        }
        let s = Rc::clone(&self.state);
        let p = future_to_promise(async move {
            if s.check().await.is_ok() && !s.saving.get() {
                let ids = plan(&Input {
                    profile: None,
                    granted: false,
                    workout_enabled: false,
                    days: vec![],
                })
                .cancel_ids
                .into_iter()
                .map(|id| JsValue::from(u32::from(id)))
                .collect::<js_sys::Array>();
                let _ = request(&s.bridge, "cancel", &ids.into()).await;
            }
            s.refresh.borrow_mut().take();
            Ok(JsValue::UNDEFINED)
        });
        self.state.refresh.replace(Some(p));
        self.status();
    }
    pub fn status(&self) {
        let s = Rc::clone(&self.state);
        if !s.alive.get() || s.saving.get() {
            return;
        }
        spawn_local(async move {
            if let Ok(reply) = s.action("syncStatus", &JsValue::NULL).await
                && s.revision(&reply)
                && !s.saving.get()
            {
                s.home();
            }
        });
    }
    #[wasm_bindgen(js_name=dayChanged)]
    pub fn day_changed(&self) {
        if let Ok(iso) = self.state.day()
            && *self.current_day.borrow() != iso
            && self.form.set_day(&iso).is_ok()
        {
            self.current_day.replace(iso);
        }
    }
    pub fn back(&self, can_go_back: bool) {
        if self.state.alive.get() && !self.form.back() && !can_go_back {
            let _ = call(&self.state.bridge, "exit", &JsValue::NULL);
        }
    }
    pub fn seed(&self) {
        let s = Rc::clone(&self.state);
        spawn_local(async move {
            let cmd = Object::new();
            if Reflect::set(&cmd, &"op".into(), &"seedFoodCatalog".into()).is_err() {
                return;
            }
            if let Err(error) = s.action("seed", &cmd).await {
                let code = field(&error, "code").as_string().unwrap_or_default();
                if !matches!(
                    code.as_str(),
                    "UNIMPLEMENTED" | "seed_native_unavailable" | "seed_invalid_request"
                ) && !code.starts_with("seed_session_")
                    && error != JsValue::FALSE
                {
                    let _ = s.action("seed", &cmd).await;
                }
            }
        });
    }
}

impl Drop for AndroidOnboardingStartup {
    fn drop(&mut self) {
        self.state.alive.set(false);
    }
}

fn management_editor(path: &str) -> bool {
    let Some(rest) = path.strip_prefix("/tabs/management/") else {
        return false;
    };
    let mut parts = rest.trim_end_matches('/').split('/');
    matches!(parts.next(), Some("dish" | "ingredient"))
        && match parts.next() {
            Some("new") => parts.next().is_none(),
            Some("edit") => parts.next().is_some_and(|id| !id.is_empty()) && parts.next().is_none(),
            _ => false,
        }
}

async fn existing(s: &Session, profile: JsValue, prepared: bool) -> Result<JsValue, JsValue> {
    let path = call(&s.bridge, "path", &JsValue::NULL)?
        .as_string()
        .unwrap_or_default();
    let supported = matches!(
        path.trim_end_matches('/'),
        "" | "/tabs"
            | "/tabs/dashboard"
            | "/tabs/calendar"
            | "/tabs/management"
            | "/training/today"
            | "/training/session"
            | "/training/history"
            | "/training/exercises"
            | "/training/plans"
            | "/tabs/fitness/history"
            | "/settings"
            | "/settings/name"
            | "/settings/body"
            | "/settings/goals"
            | "/settings/activity"
    ) || management_editor(&path);
    if !supported || field(&profile, "onboarding_completed").as_f64() != Some(1.) {
        return Ok(JsValue::UNDEFINED);
    }
    let args = Object::new();
    Reflect::set(&args, &"ownerId".into(), &s.owner.id.as_str().into())?;
    Reflect::set(
        &args,
        &"generation".into(),
        &s.owner.generation.as_str().into(),
    )?;
    Reflect::set(&args, &"profile".into(), &profile)?;
    Reflect::set(&args, &"prepared".into(), &prepared.into())?;
    request(&s.bridge, "dashboardStart", &args).await
}

pub(super) async fn start(bridge: Function, owner: Identity) -> Result<JsValue, JsValue> {
    let s = Rc::new(Session {
        bridge,
        owner,
        alive: Cell::new(true),
        saving: Cell::new(false),
        mounted: Cell::new(false),
        revision: Cell::new(0.),
        refresh: RefCell::new(None),
    });
    let none = &JsValue::NULL;
    s.action("adopt", none).await?;
    if let Ok(row) = s.profile().await
        && !row.is_null()
    {
        return existing(&s, row, false).await;
    }
    s.action("init", none).await?;
    let local = s.profile().await?;
    if !local.is_null() {
        return existing(&s, local, true).await;
    }
    if let Ok(reply) = s.action("syncStatus", none).await {
        s.revision(&reply);
    }
    if call(&s.bridge, "online", none)?.as_bool() == Some(true)
        && let Ok(reply) = s.action("syncNow", none).await
    {
        s.revision(&reply);
    }
    let restored = s.profile().await?;
    if !restored.is_null() {
        return existing(&s, restored, true).await;
    }
    s.action("remember", none).await?;
    let host = request(&s.bridge, "onboardingHost", none)
        .await?
        .dyn_into::<HtmlElement>()?;
    s.check().await?;
    call(&s.bridge, "onboardingUrl", none)?;
    let state = Rc::clone(&s);
    let save = Closure::new(move |data| {
        let state = Rc::clone(&state);
        future_to_promise(async move {
            if state.saving.replace(true) {
                return Err(JsValue::FALSE);
            }
            let result = state.save(data).await;
            state.saving.set(false);
            result
        })
    });
    let today = s.day()?;
    let form = mount(
        host,
        &today,
        save.as_ref().unchecked_ref::<Function>().clone(),
    )?;
    s.mounted.set(true);
    let _ = request(&s.bridge, "splash", none).await;
    Ok(AndroidOnboardingStartup {
        state: s,
        form,
        current_day: RefCell::new(today),
        _save: save,
    }
    .into())
}
