use js_sys::{Function, Promise};
use serde_json::{Value, json};
use std::{
    cell::{Cell, RefCell},
    rc::Rc,
};
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::JsFuture;

#[derive(Clone, Copy, PartialEq)]
enum Tab {
    Ingredients,
    Dishes,
}
impl Tab {
    fn key(self) -> &'static str {
        match self {
            Self::Ingredients => "ingredients",
            Self::Dishes => "dishes",
        }
    }
    fn index(self) -> usize {
        match self {
            Self::Ingredients => 0,
            Self::Dishes => 1,
        }
    }
    fn item(self) -> &'static str {
        match self {
            Self::Ingredients => "ingredient",
            Self::Dishes => "dish",
        }
    }
}

#[derive(Clone)]
struct Selection {
    tab: Tab,
    id: String,
    name: String,
}
#[derive(Clone)]
enum Overlay {
    None,
    Options(Selection),
    Confirm(Selection, Option<u64>, bool),
    Removing(Selection),
    DeleteFailed(Selection),
}
struct Model {
    tab: Tab,
    query: [String; 2],
    rows: [Vec<Value>; 2],
    categories: Vec<String>,
    filter: String,
    menu: bool,
    loading: bool,
    failed: bool,
    overlay: Overlay,
}
impl Model {
    fn snapshot(&self) -> Value {
        let tab = self.tab.index();
        let overlay = match &self.overlay {
            Overlay::None => Value::Null,
            Overlay::Options(s) => json!({"kind":"options","tab":s.tab.key(),"name":s.name}),
            Overlay::Confirm(s, count, error) => {
                json!({"kind":"confirm","tab":s.tab.key(),"name":s.name,"count":count,"error":error})
            }
            Overlay::DeleteFailed(s) => {
                json!({"kind":"confirm","tab":s.tab.key(),"name":s.name,"removeError":true,"count":null})
            }
            Overlay::Removing(s) => {
                json!({"kind":"confirm","tab":s.tab.key(),"name":s.name,"count":0,"removing":true})
            }
        };
        json!({"catalog":{"tab":self.tab.key(),"query":self.query[tab],"rows":self.rows[tab],"categories":self.categories,"filter":self.filter,"menu":self.menu,"loading":self.loading,"failed":self.failed},"overlay":overlay})
    }
    fn select(&self, id: &str) -> Option<Selection> {
        self.rows[self.tab.index()]
            .iter()
            .find(|r| r["id"].as_str() == Some(id))
            .and_then(|r| {
                Some(Selection {
                    tab: self.tab,
                    id: id.into(),
                    name: r["name"].as_str()?.into(),
                })
            })
    }
}
struct Host {
    model: RefCell<Model>,
    bridge: Function,
    active: Cell<bool>,
    visible: Cell<bool>,
    read: Cell<u32>,
    dialog: Cell<u32>,
    uncertain: RefCell<Vec<Selection>>,
}
impl Host {
    fn call(&self, op: &str, args: &Value) -> Result<JsValue, JsValue> {
        self.bridge
            .call2(&JsValue::UNDEFINED, &op.into(), &args.to_string().into())
    }
    async fn request(&self, op: &str, args: &Value) -> Result<JsValue, JsValue> {
        JsFuture::from(Promise::resolve(&self.call(op, args)?)).await
    }
    async fn current(&self) -> bool {
        if !self.active.get() {
            return false;
        }
        let bound = self
            .request("current", &Value::Null)
            .await
            .ok()
            .and_then(|v| v.as_bool())
            == Some(true);
        self.active.get() && bound
    }
    fn render(&self) -> Result<(), JsValue> {
        if self.active.get() && self.visible.get() {
            self.call("render", &self.model.borrow().snapshot())?;
        }
        Ok(())
    }
    fn cancel_overlay(&self) {
        self.dialog.set(self.dialog.get().wrapping_add(1));
        self.model.borrow_mut().overlay = Overlay::None;
    }
    async fn reconcile(&self) -> Result<(), JsValue> {
        let pending = self.uncertain.borrow().clone();
        for item in pending {
            if !self.current().await || !self.visible.get() {
                return Ok(());
            }
            let exists = self
                .request("exists", &json!({"tab":item.tab.key(),"id":item.id}))
                .await
                .ok()
                .and_then(|v| v.as_bool());
            let Some(exists) = exists else {
                continue;
            };
            if !self.current().await {
                return Ok(());
            }
            let found = {
                let mut items = self.uncertain.borrow_mut();
                let index = items
                    .iter()
                    .position(|s| s.tab == item.tab && s.id == item.id);
                index.map(|i| items.remove(i)).is_some()
            };
            if found && !exists {
                self.call("changed", &json!({"tab":item.tab.key(),"id":item.id}))?;
            }
        }
        Ok(())
    }
    async fn load(&self) -> Result<(), JsValue> {
        if !self.current().await || !self.visible.get() {
            return Ok(());
        }
        let seq = self.read.get().wrapping_add(1);
        self.read.set(seq);
        self.reconcile().await?;
        if self.read.get() != seq || !self.visible.get() || !self.current().await {
            return Ok(());
        }
        let (tab, query) = {
            let mut m = self.model.borrow_mut();
            m.failed = false;
            m.loading = true;
            (m.tab, m.query[m.tab.index()].trim().to_owned())
        };
        self.render()?;
        let rows = self
            .request("list", &json!({"tab":tab.key(),"query":query}))
            .await
            .and_then(|v| {
                let text = js_sys::JSON::stringify(&v)?
                    .as_string()
                    .ok_or_else(|| js_sys::Error::new("Invalid catalog rows"))?;
                serde_json::from_str::<Vec<Value>>(&text)
                    .map_err(|e| JsValue::from_str(&e.to_string()))
            });
        if !self.current().await || self.read.get() != seq || !self.visible.get() {
            return Ok(());
        }
        {
            let mut m = self.model.borrow_mut();
            m.loading = false;
            match rows {
                Ok(rows) => m.rows[tab.index()] = rows,
                Err(_) => m.failed = true,
            };
        }
        self.render()
    }
    async fn navigate(&self, path: String) -> Result<(), JsValue> {
        if self.current().await && self.visible.get() {
            self.request("navigate", &json!({"url":path})).await?;
        }
        Ok(())
    }
    async fn inspect(&self) -> Result<(), JsValue> {
        let s = match self.model.borrow().overlay.clone() {
            Overlay::Options(s) | Overlay::Confirm(s, None, true) => s,
            _ => return Ok(()),
        };
        let seq = self.dialog.get().wrapping_add(1);
        self.dialog.set(seq);
        self.model.borrow_mut().overlay = Overlay::Confirm(s.clone(), None, false);
        self.render()?;
        let count = self
            .request("count", &json!({"tab":s.tab.key(),"id":s.id}))
            .await
            .ok()
            .and_then(|v| v.as_f64())
            .filter(|n| n.is_finite() && *n >= 0.0 && n.fract() == 0.0)
            .map(|v| v as u64);
        if self.current().await && self.visible.get() && self.dialog.get() == seq {
            self.model.borrow_mut().overlay = Overlay::Confirm(s, count, count.is_none());
            self.render()?;
        }
        Ok(())
    }
    async fn confirm(&self) -> Result<(), JsValue> {
        let (s, count) = match self.model.borrow().overlay.clone() {
            Overlay::Confirm(s, Some(n), false) => (s, n),
            _ => return Ok(()),
        };
        if self
            .uncertain
            .borrow()
            .iter()
            .any(|item| item.tab == s.tab && item.id == s.id)
        {
            self.model.borrow_mut().overlay = Overlay::DeleteFailed(s);
            return self.render();
        }
        if count > 0 {
            self.cancel_overlay();
            if s.tab == Tab::Ingredients {
                self.model.borrow_mut().tab = Tab::Dishes;
                return self.load().await;
            }
            return self.render();
        }
        let ticket = self.dialog.get();
        self.model.borrow_mut().overlay = Overlay::Removing(s.clone());
        self.render()?;
        let removed = self
            .request("remove", &json!({"tab":s.tab.key(),"id":s.id}))
            .await;
        if !self.current().await {
            return Ok(());
        }
        if removed.is_err() {
            if !self
                .uncertain
                .borrow()
                .iter()
                .any(|p| p.id == s.id && p.tab == s.tab)
            {
                self.uncertain.borrow_mut().push(s.clone());
            }
            if self.dialog.get() != ticket {
                return Ok(());
            }
            self.model.borrow_mut().overlay = Overlay::DeleteFailed(s);
            return self.render();
        }
        {
            let mut m = self.model.borrow_mut();
            m.rows[s.tab.index()].retain(|r| r["id"].as_str() != Some(&s.id));
            if self.dialog.get() == ticket {
                m.overlay = Overlay::None;
            }
        }
        self.uncertain
            .borrow_mut()
            .retain(|p| p.tab != s.tab || p.id != s.id);
        self.call("changed", &json!({"tab":s.tab.key(),"id":s.id}))?;
        self.read.set(self.read.get().wrapping_add(1));
        self.load().await
    }
    async fn act(&self, kind: &str, value: &str) -> Result<(), JsValue> {
        if !self.visible.get() || !self.current().await {
            return Ok(());
        }
        if matches!(self.model.borrow().overlay, Overlay::Removing(_)) {
            return Ok(());
        }
        let tab = self.model.borrow().tab;
        match kind {
            "tab" => {
                let next = if value == "dishes" {
                    Tab::Dishes
                } else {
                    Tab::Ingredients
                };
                self.model.borrow_mut().menu = false;
                if next != tab {
                    self.cancel_overlay();
                    self.model.borrow_mut().tab = next;
                    return self.load().await;
                }
            }
            "searchIngredients" | "searchDishes" => {
                if (kind == "searchIngredients") != (tab == Tab::Ingredients) {
                    return Ok(());
                }
                self.model.borrow_mut().query[tab.index()] = value.into();
                return self.load().await;
            }
            "filter" => {
                let mut m = self.model.borrow_mut();
                if m.categories.iter().any(|c| c == value) {
                    m.filter = value.into();
                }
            }
            "retry" => return self.load().await,
            "refreshAfterDelete"
                if matches!(self.model.borrow().overlay, Overlay::DeleteFailed(_)) =>
            {
                self.cancel_overlay();
                return self.load().await;
            }
            "settings" => return self.navigate("/settings".into()).await,
            "create" if tab == Tab::Ingredients => {
                return self
                    .navigate("/tabs/management/ingredient/new".into())
                    .await;
            }
            "create" => {
                let mut m = self.model.borrow_mut();
                m.menu = !m.menu;
            }
            "closeCreate" => self.model.borrow_mut().menu = false,
            "manualDish" | "aiDish" => {
                self.model.borrow_mut().menu = false;
                self.render()?;
                let suffix = if kind == "aiDish" { "?mode=ai" } else { "" };
                return self
                    .navigate(format!("/tabs/management/dish/new{suffix}"))
                    .await;
            }
            "editDish" | "editIngredient" => {
                if self.model.borrow().select(value).is_some()
                    && (kind == "editDish") == (tab == Tab::Dishes)
                {
                    let id = String::from(js_sys::encode_uri_component(value));
                    return self
                        .navigate(format!("/tabs/management/{}/edit/{id}", tab.item()))
                        .await;
                }
            }
            "ingredientOptions" | "dishOptions" => {
                let selected = self.model.borrow().select(value);
                if let Some(s) =
                    selected.filter(|s| (kind == "dishOptions") == (s.tab == Tab::Dishes))
                {
                    self.cancel_overlay();
                    self.model.borrow_mut().overlay = Overlay::Options(s);
                }
            }
            "dismiss" => self.cancel_overlay(),
            "askDelete" => return self.inspect().await,
            "confirmDelete" => return self.confirm().await,
            _ => {}
        }
        self.render()
    }
}

#[wasm_bindgen]
pub struct StandaloneManagement {
    host: Rc<Host>,
}
#[wasm_bindgen(js_name=openStandaloneManagement)]
pub fn open_management(
    categories: &str,
    bridge: Function,
) -> Result<StandaloneManagement, JsError> {
    let categories = serde_json::from_str(categories)?;
    let model = Model {
        tab: Tab::Ingredients,
        query: Default::default(),
        rows: Default::default(),
        categories,
        filter: "Tất cả".into(),
        menu: false,
        loading: false,
        failed: false,
        overlay: Overlay::None,
    };
    Ok(StandaloneManagement {
        host: Rc::new(Host {
            model: RefCell::new(model),
            bridge,
            active: Cell::new(true),
            visible: Cell::new(false),
            read: Cell::new(0),
            dialog: Cell::new(0),
            uncertain: RefCell::new(Vec::new()),
        }),
    })
}
#[wasm_bindgen]
impl StandaloneManagement {
    pub fn enter(&self) -> Promise {
        let h = Rc::clone(&self.host);
        h.visible.set(true);
        wasm_bindgen_futures::future_to_promise(async move {
            h.load().await?;
            Ok(JsValue::UNDEFINED)
        })
    }
    pub fn action(&self, kind: String, value: String) -> Promise {
        let h = Rc::clone(&self.host);
        wasm_bindgen_futures::future_to_promise(async move {
            h.act(&kind, &value).await?;
            Ok(JsValue::UNDEFINED)
        })
    }
    pub fn snapshot(&self) -> String {
        self.host.model.borrow().snapshot().to_string()
    }
    pub fn back(&self) -> bool {
        if !self.host.visible.get() {
            return false;
        }
        let model = self.host.model.borrow();
        model.menu || !matches!(model.overlay, Overlay::None)
    }
    pub fn detach(&self) {
        self.host.visible.set(false);
        self.host.read.set(self.host.read.get().wrapping_add(1));
        self.host.cancel_overlay();
        self.host.model.borrow_mut().menu = false;
    }
}
impl Drop for StandaloneManagement {
    fn drop(&mut self) {
        self.host.active.set(false);
        self.detach();
    }
}
