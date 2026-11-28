use crate::settings::{self, SettingsHandle};
use js_sys::{Function, Promise, Reflect};
use leptos::{mount::mount_to, prelude::*};
use serde_json::{Value, json};
use std::{
    cell::{Cell, RefCell},
    rc::Rc,
};
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::{JsFuture, future_to_promise, spawn_local};
use web_sys::HtmlElement;

const DENIED: &str = "Vui lòng vào Cài đặt > Ứng dụng > HealthMate AI > Thông báo để bật quyền.";

fn decode(js: &JsValue) -> Result<Value, JsValue> {
    if js.is_undefined() {
        return Ok(Value::Null);
    }
    serde_json::from_str(&String::from(js_sys::JSON::stringify(js)?))
        .map_err(|e| js_sys::Error::new(&e.to_string()).into())
}
fn encode(value: &Value) -> Result<JsValue, JsValue> {
    js_sys::JSON::parse(&value.to_string())
}
fn parse(json: &str) -> Result<Value, JsValue> {
    serde_json::from_str(json).map_err(|e| js_sys::Error::new(&e.to_string()).into())
}

#[derive(Default)]
struct Local {
    devices: Option<Vec<Value>>,
    selected: Option<String>,
    devices_busy: bool,
    devices_error: Option<&'static str>,
    login_required: bool,
    permission_missing: bool,
    key_busy: bool,
    feedback: Option<(&'static str, bool)>,
    logout_busy: bool,
    logout_failed: bool,
}
struct Home {
    bridge: Function,
    root: HtmlElement,
    owner: String,
    generation: String,
    live: Cell<bool>,
    visible: Cell<bool>,
    visit: Cell<u32>,
    state: RefCell<Value>,
    local: RefCell<Local>,
    sections: RefCell<Vec<SettingsHandle>>,
    confirm: RwSignal<bool>,
    permission_seq: Cell<u32>,
}
impl Home {
    fn call(&self, op: &str, input: &Value) -> Result<JsValue, JsValue> {
        self.bridge
            .call2(&JsValue::UNDEFINED, &op.into(), &encode(input)?)
    }
    async fn request(&self, op: &str, input: &Value) -> Result<JsValue, JsValue> {
        JsFuture::from(Promise::resolve(&self.call(op, input)?)).await
    }
    fn current(&self) -> bool {
        if !self.live.get() {
            return false;
        }
        if self
            .call("isCurrent", &Value::Null)
            .ok()
            .and_then(|v| v.as_bool())
            == Some(true)
        {
            return true;
        }
        self.close();
        false
    }
    fn close(&self) {
        if !self.live.replace(false) {
            return;
        }
        self.root.set_hidden(true);
        self.confirm.set(false);
        self.sections.borrow_mut().clear();
        self.state.replace(Value::Null);
        self.local.replace(Local::default());
        self.root.remove();
    }
    fn active_visit(&self, visit: u32) -> bool {
        self.visible.get() && self.visit.get() == visit && self.current()
    }
    fn same(&self, v: &Value) -> bool {
        v["account"]["id"].as_str() == Some(&self.owner)
            && v["generation"].as_str() == Some(&self.generation)
    }
    fn views(&self) -> [Value; 3] {
        let d = self.state.borrow();
        let m = self.local.borrow();
        let a = &d["account"];
        let p = &d["profile"];
        let sync = &d["sync"];
        let panel=m.devices.as_ref().map(|rows|json!({"devices":rows,"busy":m.devices_busy,"error":m.devices_error,"requiresLogin":m.login_required}));
        let mut flags = json!({"workout":d["workoutEnabled"].as_bool().unwrap_or(false)});
        for key in ["morning", "lunch", "evening", "weekly"] {
            flags[key] = json!(p[format!("notif_{key}")].as_i64().is_some_and(|n| n != 0));
        }
        let paused = m.permission_missing
            && flags
                .as_object()
                .is_some_and(|o| o.values().any(|v| v == true));
        let feedback = m
            .feedback
            .map(|(message, error)| json!({"message":message,"error":error}));
        [
            json!({"account":a,"status":sync["status"],"reason":sync["reason"],"lastSync":sync["lastSync"],"conflict":sync["workoutConflict"],"conflictRef":d["conflictRef"],"signOutBusy":m.logout_busy,"signOutError":if m.logout_failed {"Chưa thể đăng xuất. Hãy thử lại."}else{""}}),
            json!({"account":a,"panel":panel}),
            json!({"account":a,"profile":p,"today":d["today"],"version":d["version"],"reminders":d["reminders"],"flags":flags,"paused":paused,"configured":d["configured"],"groqSupported":d["groqSupported"],"groqBusy":m.key_busy,"feedback":feedback}),
        ]
    }
    fn render(&self) -> Result<(), JsValue> {
        if !self.current() {
            return Ok(());
        }
        for (region, value) in self.sections.borrow().iter().zip(self.views()) {
            region.update(&value.to_string())?;
        }
        self.confirm.set(self.local.borrow().selected.is_some());
        Ok(())
    }
    fn dismiss(&self) {
        self.local.borrow_mut().selected = None;
        self.confirm.set(false);
    }
    fn back(&self) -> bool {
        if !self.visible.get() || !self.current() {
            return false;
        }
        if self.local.borrow().selected.is_some() {
            self.dismiss();
            true
        } else {
            self.call("back", &Value::Null).is_ok()
        }
    }
    async fn devices(&self, revoke: bool) -> Result<(), JsValue> {
        let id = {
            let mut state = self.local.borrow_mut();
            if state.devices_busy {
                return Ok(());
            }
            let id = state.selected.take();
            if revoke && id.is_none() {
                return Ok(());
            }
            state.devices.get_or_insert_with(Vec::new);
            state.devices_busy = true;
            state.devices_error = None;
            state.login_required = false;
            id
        };
        self.render()?;
        let result = self
            .request(
                if revoke {
                    "revokeDevice"
                } else {
                    "listDevices"
                },
                &json!(id),
            )
            .await;
        if !self.current() {
            return Ok(());
        }
        {
            let mut m = self.local.borrow_mut();
            m.devices_busy = false;
            match result {
                Ok(reply) if revoke => {
                    if reply.as_bool() == Some(true)
                        && let Some(rows) = &mut m.devices
                    {
                        rows.retain(|r| r["id"].as_str() != id.as_deref());
                    }
                }
                Ok(reply) => {
                    m.devices = Some(decode(&reply)?.as_array().cloned().unwrap_or_default())
                }
                Err(error) => {
                    let code = Reflect::get(&error, &"code".into())
                        .ok()
                        .and_then(|v| v.as_string());
                    m.login_required = matches!(
                        code.as_deref(),
                        Some("session_expired" | "session_revoked" | "account_forbidden")
                    );
                    m.devices_error = Some(if m.login_required {
                        "Đăng nhập lại để quản lý thiết bị."
                    } else if code.as_deref() == Some("offline") {
                        "Kết nối mạng để quản lý thiết bị."
                    } else if revoke {
                        "Chưa thu hồi được phiên. Hãy thử lại."
                    } else {
                        "Chưa thể tải thiết bị. Hãy thử lại."
                    });
                }
            }
        }
        self.render()
    }
    async fn key(&self, remove: bool) -> Result<(), JsValue> {
        if self.state.borrow()["groqSupported"] != true || self.local.borrow().key_busy {
            return Ok(());
        }
        {
            let mut l = self.local.borrow_mut();
            l.key_busy = true;
            l.feedback = None;
        }
        self.render()?;
        let result = self
            .request(
                if remove {
                    "removeGroq"
                } else {
                    "configureGroq"
                },
                &Value::Null,
            )
            .await;
        if !self.current() {
            return Ok(());
        }
        {
            let mut l = self.local.borrow_mut();
            l.key_busy = false;
            match result {
                Ok(reply) => {
                    let data = decode(&reply)?;
                    if let Some(configured) = data["configured"].as_bool() {
                        self.state.borrow_mut()["configured"] = json!(configured);
                        if data["cancelled"] != true && (remove || configured) {
                            l.feedback = Some((
                                if remove {
                                    "Đã gỡ khóa Groq."
                                } else {
                                    "Đã lưu khóa Groq."
                                },
                                false,
                            ));
                        }
                    }
                }
                Err(_) => l.feedback = Some(("Chưa cập nhật được khóa Groq. Hãy thử lại.", true)),
            }
        }
        self.render()
    }
    async fn grant(&self, visit: u32) -> Result<bool, JsValue> {
        self.permission_seq
            .set(self.permission_seq.get().wrapping_add(1));
        let allowed = self
            .request("requestPermission", &Value::Null)
            .await?
            .as_bool()
            == Some(true);
        if !self.active_visit(visit) {
            return Ok(false);
        }
        self.local.borrow_mut().permission_missing = !allowed;
        self.render()?;
        if !allowed {
            self.request("toast", &json!({"message":DENIED,"duration":4000}))
                .await?;
        }
        Ok(allowed)
    }
    async fn notification(&self, action: &Value) -> Result<(), JsValue> {
        let visit = self.visit.get();
        if action["type"] == "resume" {
            if self.grant(visit).await? && self.active_visit(visit) {
                self.request("refreshReminders", &json!(true)).await?;
            }
            return Ok(());
        }
        let key = action["key"].as_str().unwrap_or("");
        let Some(enabled) = action["enabled"].as_bool() else {
            return Ok(());
        };
        if !matches!(key, "morning" | "lunch" | "evening" | "weekly" | "workout") {
            return Ok(());
        }
        if self.views()[2]["flags"][key] == enabled {
            return Ok(());
        }
        if enabled && !self.grant(visit).await? {
            return Ok(());
        }
        if !self.active_visit(visit) {
            return Ok(());
        }
        self.request("saveNotification", &json!({"key":key,"enabled":enabled}))
            .await?;
        self.request(
            "refreshAfterSave",
            &if enabled { json!(true) } else { Value::Null },
        )
        .await?;
        Ok(())
    }
    async fn sign_out(&self) -> Result<(), JsValue> {
        if self.local.borrow().logout_busy {
            return Ok(());
        }
        {
            let mut l = self.local.borrow_mut();
            l.logout_busy = true;
            l.logout_failed = false;
        }
        self.render()?;
        if self.request("clearSession", &Value::Null).await.is_err() {
            if self.current() {
                {
                    let mut l = self.local.borrow_mut();
                    l.logout_busy = false;
                    l.logout_failed = true;
                }
                self.render()?;
            }
        } else {
            self.close();
            self.request("finishSignOut", &Value::Null).await?;
        }
        Ok(())
    }
    async fn action(&self, a: Value) -> Result<(), JsValue> {
        if !self.visible.get() || !self.current() || a["ownerId"].as_str() != Some(&self.owner) {
            return Ok(());
        }
        match a["type"].as_str().unwrap_or("") {
            "sync" => {
                self.request("sync", &Value::Null).await?;
            }
            "resolve" => {
                if let Some(server) = a["server"].as_bool() {
                    self.request("resolve", &json!(server)).await?;
                }
            }
            "resolveWorkout" => {
                let choices_valid = {
                    let d = self.state.borrow();
                    let conflict = &d["sync"]["workoutConflict"];
                    a["version"] == d["conflictRef"]
                        && conflict["items"].as_array().is_some_and(|items| {
                            !items.is_empty()
                                && items.iter().all(|i| {
                                    i["key"].as_str().is_some_and(|k| {
                                        matches!(a["choices"][k].as_str(), Some("local" | "server"))
                                    })
                                })
                        })
                };
                if choices_valid {
                    self.request("resolveWorkout", &a["choices"]).await?;
                }
            }
            "navigate" => {
                if let Some(path) = a["path"].as_str().filter(|p| {
                    matches!(
                        *p,
                        "/account"
                            | "/settings/name"
                            | "/settings/body"
                            | "/settings/goals"
                            | "/settings/activity"
                    )
                }) {
                    self.request("navigate", &json!(path)).await?;
                }
            }
            "login" => {
                self.request("navigate", &json!("/account")).await?;
            }
            "load" => self.devices(false).await?,
            "choose" => {
                let id = a["id"].as_str().unwrap_or("");
                {
                    let mut l = self.local.borrow_mut();
                    if !l.devices_busy
                        && !id.is_empty()
                        && l.devices.as_ref().is_some_and(|rows| {
                            rows.iter().any(|r| r["id"] == id && r["current"] == false)
                        })
                    {
                        l.selected = Some(id.into());
                    }
                }
                self.render()?;
            }
            "cancel" => self.dismiss(),
            "revoke" => self.devices(true).await?,
            "keyConfigure" => self.key(false).await?,
            "keyRemove" => self.key(true).await?,
            "toggle" | "resume" => self.notification(&a).await?,
            "signOut" => self.sign_out().await?,
            _ => {}
        }
        Ok(())
    }
}
#[wasm_bindgen]
pub struct StandaloneSettingsHome {
    home: Rc<Home>,
    _send: Closure<dyn Fn(JsValue)>,
    unmount: Option<Box<dyn FnOnce()>>,
    owner: Owner,
}
#[wasm_bindgen(js_name=openStandaloneSettingsHome)]
pub fn open(
    root: HtmlElement,
    raw: &str,
    bridge: Function,
) -> Result<StandaloneSettingsHome, JsValue> {
    let d = parse(raw)?;
    let owner_id = d["account"]["id"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| js_sys::Error::new("Missing settings owner"))?
        .to_owned();
    let generation = d["generation"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| js_sys::Error::new("Missing settings generation"))?
        .to_owned();
    let owner = Owner::new();
    let home = Rc::new(Home {
        bridge,
        root: root.clone(),
        owner: owner_id,
        generation,
        live: Cell::new(true),
        visible: Cell::new(true),
        visit: Cell::new(0),
        state: RefCell::new(d),
        local: RefCell::new(Local::default()),
        sections: RefCell::new(Vec::new()),
        confirm: owner.with(|| RwSignal::new(false)),
        permission_seq: Cell::new(0),
    });
    let back = home.clone();
    let dismiss = home.clone();
    let cancel = owner.with(|| UnsyncCallback::new(move |(): ()| dismiss.dismiss()));
    let actions = home.clone();
    let revoke = owner.with(|| {
        UnsyncCallback::new(move |(): ()| {
            let p = actions.clone();
            spawn_local(async move {
                if p.current() {
                    let _ = p.devices(true).await;
                }
            });
        })
    });
    let confirm = home.confirm;
    let frame = owner.with(|| {
        mount_to(root.clone(), move || {
            view! {
                <ion-header>
                    <ion-toolbar>
                        <ion-buttons slot="start">
                            <ion-back-button
                                text=""
                                aria-label="Quay lại"
                                prop:defaultHref="/"
                                class="show-back-button"
                                on:click=move |e| {
                                    e.prevent_default();
                                    e.stop_propagation();
                                    back.back();
                                }
                            ></ion-back-button>
                        </ion-buttons>
                        <ion-title>"Cài đặt"</ion-title>
                    </ion-toolbar>
                </ion-header>
                <ion-content class="settings-content">
                    <div data-settings-region="account"></div>
                    <app-leptos-settings-devices>
                        <div data-settings-region="devices"></div>
                        <app-confirm-dialog>
                            <Show when=move || confirm.get()>
                                <div class="dialog-backdrop">
                                    <section
                                        class="dialog"
                                        role="alertdialog"
                                        aria-modal="true"
                                        aria-labelledby="dialog-title"
                                        aria-describedby="dialog-message"
                                    >
                                        <h2 class="dialog-title" id="dialog-title">
                                            "Thu hồi phiên?"
                                        </h2>
                                        <p class="dialog-message" id="dialog-message">
                                            "Thiết bị này sẽ cần đăng nhập lại để tiếp tục đồng bộ."
                                        </p>
                                        <div class="dialog-actions">
                                            <button
                                                type="button"
                                                class="dialog-btn-cancel"
                                                on:click=move |_| cancel.run(())
                                            >
                                                "Hủy"
                                            </button>
                                            " "
                                            <button
                                                type="button"
                                                class="dialog-btn-danger"
                                                on:click=move |_| revoke.run(())
                                            >
                                                "Thu hồi"
                                            </button>
                                        </div>
                                    </section>
                                </div>
                            </Show>
                        </app-confirm-dialog>
                    </app-leptos-settings-devices>
                    <div data-settings-region="preferences"></div>
                </ion-content>
            }
        })
    });
    let port = Rc::clone(&home);
    let send = Closure::new(move |event: JsValue| {
        let port = Rc::clone(&port);
        let visit = port.visit.get();
        spawn_local(async move {
            if port.active_visit(visit)
                && let Ok(a) = decode(&event)
            {
                let _ = port.action(a).await;
            }
        });
    });
    for (kind, raw) in ["account", "devices", "preferences"]
        .into_iter()
        .zip(home.views())
    {
        let section = root
            .query_selector(&format!("[data-settings-region={kind}]"))?
            .ok_or_else(|| js_sys::Error::new("Settings region missing"))?
            .dyn_into::<HtmlElement>()?;
        section.set_attribute("appSettingsSection", kind)?;
        let view = settings::mount(
            section,
            kind,
            &raw.to_string(),
            send.as_ref().unchecked_ref::<Function>().clone(),
        )?;
        home.sections.borrow_mut().push(view);
    }
    Ok(StandaloneSettingsHome {
        home,
        _send: send,
        unmount: Some(Box::new(move || drop(frame))),
        owner,
    })
}
#[wasm_bindgen]
impl StandaloneSettingsHome {
    pub fn update(&self, raw: &str) -> Result<(), JsValue> {
        let d = parse(raw)?;
        if !self.home.same(&d) || !self.home.current() {
            self.home.close();
            return Ok(());
        }
        *self.home.state.borrow_mut() = d;
        self.home.render()
    }
    pub fn enter(&self) -> Promise {
        let home = Rc::clone(&self.home);
        home.visible.set(true);
        let visit = home.visit.get();
        future_to_promise(async move {
            if !home.active_visit(visit) {
                return Ok(JsValue::UNDEFINED);
            }
            let sync = home.call("refreshStatus", &Value::Null)?;
            spawn_local(async move {
                let _ = JsFuture::from(Promise::resolve(&sync)).await;
            });
            let next = home.permission_seq.get().wrapping_add(1);
            home.permission_seq.set(next);
            let allowed = home.request("permission", &Value::Null).await?.as_bool() == Some(true);
            if home.active_visit(visit) && home.permission_seq.get() == next {
                home.local.borrow_mut().permission_missing = !allowed;
                home.render()?;
            }
            Ok(JsValue::UNDEFINED)
        })
    }
    pub fn suspend(&self) {
        if self.home.visible.replace(false) {
            self.home.visit.set(self.home.visit.get().wrapping_add(1));
        }
    }
    pub fn action(&self, input: &str) -> Result<Promise, JsValue> {
        let home = Rc::clone(&self.home);
        let visit = home.visit.get();
        let event = parse(input)?;
        Ok(future_to_promise(async move {
            if home.active_visit(visit) {
                home.action(event).await?;
            }
            Ok(JsValue::UNDEFINED)
        }))
    }
    pub fn back(&self) -> bool {
        self.home.back()
    }
}
impl Drop for StandaloneSettingsHome {
    fn drop(&mut self) {
        self.home.close();
        self.home.sections.borrow_mut().clear();
        if let Some(unmount) = self.unmount.take() {
            unmount()
        }
        self.owner.cleanup();
    }
}
