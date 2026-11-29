mod frame;
use js_sys::{Function, Promise, Reflect};
use serde_json::{Value, json};
use std::{
    cell::{Cell, RefCell},
    rc::Rc,
};
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::{JsFuture, future_to_promise};

fn failure(message: &str) -> JsValue {
    js_sys::Error::new(message).into()
}
fn decode(value: &JsValue) -> Result<Value, JsValue> {
    if value.is_undefined() || value.is_null() {
        return Ok(Value::Null);
    }
    serde_json::from_str(
        &js_sys::JSON::stringify(value)?
            .as_string()
            .unwrap_or_default(),
    )
    .map_err(|err| failure(&err.to_string()))
}
fn message(v: &JsValue) -> String {
    Reflect::get(v, &"message".into())
        .ok()
        .and_then(|v| v.as_string())
        .unwrap_or_else(|| "FitnessStore: thao tác thất bại.".into())
}
fn text(v: &Value, key: &str) -> String {
    v[key].as_str().unwrap_or_default().to_owned()
}
fn increment(cell: &Cell<u32>) -> u32 {
    let value = cell.get().wrapping_add(1);
    cell.set(value);
    value
}
#[derive(Default, Clone, Copy, PartialEq)]
enum Page {
    #[default]
    Results,
    Filters,
    Place,
}
impl Page {
    fn key(self) -> &'static str {
        match self {
            Self::Results => "results",
            Self::Filters => "filters",
            Self::Place => "place",
        }
    }
}
struct Library {
    page: Page,
    query: String,
    muscle: Option<String>,
    gear: Option<String>,
    place_id: Option<String>,
    limit: usize,
    config: Value,
    places: Vec<Value>,
    results: Value,
    guide: Value,
    place_name: String,
    place_gear: Vec<String>,
    inventory_query: String,
    inventory: Value,
    last_saved: Option<Value>,
    uncertain_save: Option<Value>,
    saving: bool,
    save_error: bool,
    place_error: bool,
    error: String,
    indexed: bool,
    places_loaded: bool,
}
impl Default for Library {
    fn default() -> Self {
        Self {
            page: Page::Results,
            query: String::new(),
            muscle: None,
            gear: None,
            place_id: None,
            limit: 40,
            config: json!({"muscles":[],"gear":[],"inventory":[]}),
            places: vec![],
            results: json!({"total":0,"embedded":true,"query":"","filtered":false,"known":false,"group":null,"place":null,"rows":[]}),
            guide: Value::Null,
            place_name: String::new(),
            place_gear: vec![],
            inventory_query: String::new(),
            inventory: json!([]),
            last_saved: None,
            uncertain_save: None,
            saving: false,
            save_error: false,
            place_error: false,
            error: String::new(),
            indexed: false,
            places_loaded: false,
        }
    }
}
impl Library {
    fn place(&self) -> Option<&Value> {
        let id = self.place_id.as_deref()?;
        self.places.iter().find(|p| p["id"].as_str() == Some(id))
    }
    fn filter(&self) -> Value {
        let place = self.place();
        json!({"query":self.query,"muscle":self.muscle,"gear":self.gear,"place":self.place_id,"name":place.map(|v|&v["name"]),"available":place.map(|v|&v["equipment"])})
    }
    fn snapshot(&self) -> Value {
        json!({"view":self.page.key(),"query":self.query,"limit":self.limit,
        "muscle":self.muscle,"gear":self.gear,"placeId":self.place_id,"place":self.place(),"places":self.places,"config":self.config,
        "placeName":self.place_name,"placeGear":self.place_gear,"inventoryQuery":self.inventory_query,"inventory":self.inventory,
        "saving":self.saving,"saveError":self.save_error,"placeError":self.place_error,"error":self.error,"results":self.results,"guide":self.guide})
    }
    fn valid_place_name(&self) -> bool {
        !crate::model::trimmed(&self.place_name).is_empty()
            && self.place_name.encode_utf16().count() <= 48
    }
}

struct Inner {
    state: RefCell<Library>,
    effects: Function,
    visible: Cell<bool>,
    epoch: Cell<u32>,
    read_ticket: Cell<u32>,
    place_ticket: Cell<u32>,
    initialized: Cell<bool>,
    loading: RefCell<Option<Promise>>,
}
impl Inner {
    fn signed_in(&self) -> bool {
        self.effects
            .call1(&JsValue::UNDEFINED, &"current".into())
            .ok()
            .and_then(|v| v.as_bool())
            == Some(true)
    }
    fn current(&self, ticket: u32) -> bool {
        self.visible.get() && self.epoch.get() == ticket && self.signed_in()
    }
    fn check(&self, ticket: u32) -> Result<(), JsValue> {
        if self.current(ticket) {
            Ok(())
        } else {
            Err(failure("Workout account changed."))
        }
    }
    fn call(&self, op: &str, arg: &Value) -> Result<JsValue, JsValue> {
        self.effects.call2(
            &JsValue::UNDEFINED,
            &op.into(),
            &js_sys::JSON::parse(&arg.to_string())?,
        )
    }
    async fn request(&self, op: &str, arg: &Value) -> Result<Value, JsValue> {
        let result = JsFuture::from(Promise::resolve(&self.call(op, arg)?)).await?;
        decode(&result)
    }
    fn render(&self) -> Result<(), JsValue> {
        if self.visible.get() && self.signed_in() {
            self.call("render", &self.state.borrow().snapshot())?;
        }
        Ok(())
    }
    fn focus(&self, selector: &str) {
        let _ = self.call("focus", &json!(selector));
    }
    fn update_results(&self) -> Result<(), JsValue> {
        if !self.state.borrow().indexed {
            return Ok(());
        }
        let filter = self.state.borrow().filter();
        let mut result = decode(&self.call("searchIndex", &filter)?)?;
        let mut state = self.state.borrow_mut();
        result["embedded"] = json!(true);
        result["rows"]
            .as_array_mut()
            .ok_or_else(|| failure("Invalid exercise catalog."))?
            .truncate(state.limit);
        state.results = result;
        Ok(())
    }
    fn update_inventory(&self) -> Result<(), JsValue> {
        let q = self.state.borrow().inventory_query.clone();
        let inventory = decode(&self.call("inventory", &json!(q))?)?;
        self.state.borrow_mut().inventory = inventory;
        Ok(())
    }
    async fn exercises(&self, epoch: u32) -> Result<(), JsValue> {
        let ticket = increment(&self.read_ticket);
        self.state.borrow_mut().error.clear();
        self.render()?;
        let read = async {
            self.request("seed", &Value::Null).await?;
            self.check(epoch)?;
            self.request("exercises", &Value::Null).await
        }
        .await;
        self.check(epoch)?;
        if self.read_ticket.get() != ticket {
            return Ok(());
        }
        match read {
            Ok(rows) => {
                let config = decode(&self.call("configureIndex", &rows)?)?;
                {
                    let mut s = self.state.borrow_mut();
                    s.config = config;
                    s.indexed = true;
                }
                self.update_results()?;
                if !self.initialized.replace(true) {
                    self.call("seedReady", &Value::Null)?;
                }
            }
            Err(error) => self.state.borrow_mut().error = message(&error),
        }
        self.render()
    }
    async fn places(&self, epoch: u32) -> Result<(), JsValue> {
        let ticket = increment(&self.place_ticket);
        self.state.borrow_mut().place_error = false;
        self.render()?;
        let read = self.request("places", &Value::Null).await;
        self.check(epoch)?;
        if self.place_ticket.get() != ticket {
            return Ok(());
        }
        match read {
            Ok(value) => {
                let mut s = self.state.borrow_mut();
                s.places = value
                    .as_array()
                    .cloned()
                    .ok_or_else(|| failure("Invalid workout places."))?;
                s.places_loaded = true;
            }
            Err(_) => self.state.borrow_mut().place_error = true,
        }
        self.update_results()?;
        self.render()
    }
    fn back(&self) -> bool {
        if !self.visible.get() || !self.signed_in() {
            return false;
        }
        if !self.state.borrow().guide.is_null() {
            let _ = self.call("dismissGuide", &Value::Null);
            self.state.borrow_mut().guide = Value::Null;
            let _ = self.render();
            return true;
        }
        let next = match self.state.borrow().page {
            Page::Results => return false,
            Page::Filters => (Page::Results, "[data-picker-open-filters]"),
            Page::Place => (Page::Filters, "[data-place-edit]"),
        };
        self.state.borrow_mut().page = next.0;
        let _ = self.render();
        self.focus(next.1);
        true
    }
    async fn save(&self, epoch: u32) -> Result<(), JsValue> {
        let payload = {
            let mut s = self.state.borrow_mut();
            if s.page != Page::Place || s.saving || !s.valid_place_name() {
                return Ok(());
            }
            let Some(place) = s.place() else {
                return Ok(());
            };
            let payload = json!({"id":place["id"],"name":crate::model::trimmed(&s.place_name),"equipment":s.place_gear});
            s.saving = true;
            s.save_error = false;
            payload
        };
        self.render()?;
        let work = async {
            let uncertain = self.state.borrow().uncertain_save.clone();
            if let Some(previous) = uncertain {
                let stored = self.request("places", &Value::Null).await?;
                self.check(epoch)?;
                let rows = stored
                    .as_array()
                    .ok_or_else(|| failure("Invalid workout places."))?;
                if rows.contains(&previous) {
                    self.state.borrow_mut().last_saved = Some(previous);
                    self.call("changed", &Value::Null)?;
                }
                self.state.borrow_mut().uncertain_save = None;
            }
            let confirmed = self.state.borrow().last_saved.as_ref() == Some(&payload);
            if !confirmed {
                self.state.borrow_mut().uncertain_save = Some(payload.clone());
                self.request("savePlace", &payload).await?;
                if !self.signed_in() {
                    return Err(failure("Workout account changed."));
                }
                {
                    let mut state = self.state.borrow_mut();
                    state.uncertain_save = None;
                    state.last_saved = Some(payload.clone());
                }
                self.call("changed", &Value::Null)?;
            }
            if !self.current(epoch) {
                self.state.borrow_mut().places_loaded = false;
                return Ok(());
            }
            let ticket = increment(&self.place_ticket);
            let rows = self.request("places", &Value::Null).await?;
            self.check(epoch)?;
            if ticket != self.place_ticket.get() {
                return Ok(());
            }
            let mut s = self.state.borrow_mut();
            s.places = rows
                .as_array()
                .cloned()
                .ok_or_else(|| failure("Invalid workout places."))?;
            s.last_saved = None;
            s.places_loaded = true;
            Ok(())
        }
        .await;
        self.state.borrow_mut().saving = false;
        if !self.current(epoch) {
            return Ok(());
        }
        if work.is_err() {
            self.state.borrow_mut().save_error = true;
        } else {
            self.update_results()?;
            if self.state.borrow().page == Page::Place
                && self.state.borrow().place_id.as_deref() == payload["id"].as_str()
            {
                self.back();
            }
        }
        self.render()
    }
    async fn action(&self, epoch: u32, k: &str, v: &str) -> Result<(), JsValue> {
        self.check(epoch)?;
        match k {
            "retry" => return self.exercises(epoch).await,
            "reloadPlaces" => return self.places(epoch).await,
            "savePlace" => return self.save(epoch).await,
            "back" => {
                if !self.back() {
                    self.request("navigate", &json!("back")).await?;
                }
                return Ok(());
            }
            "leave" => {
                self.request("navigate", &json!("back")).await?;
                return Ok(());
            }
            "navigate"
                if matches!(
                    v,
                    "/training/today" | "/training/plans" | "/training/history"
                ) =>
            {
                self.request("navigate", &json!(v)).await?;
                return Ok(());
            }
            "dismissGuide" => {
                self.call("dismissGuide", &Value::Null)?;
                self.state.borrow_mut().guide = Value::Null;
                return self.render();
            }
            "guideDismissed" => {
                self.state.borrow_mut().guide = Value::Null;
                return self.render();
            }
            "pick" => {
                let row = self.state.borrow().results["rows"]
                    .as_array()
                    .and_then(|rows| rows.iter().find(|r| r["id"] == v))
                    .cloned();
                if self.state.borrow().page != Page::Results || !self.state.borrow().guide.is_null()
                {
                    return Ok(());
                }
                if let Some(row) = row {
                    let guide = decode(&self.call("guide", &json!(v))?)?;
                    let data = json!({"id":v,"name":row["name"],"guide":guide});
                    self.state.borrow_mut().guide = data.clone();
                    self.render()?;
                    if let Err(error) = self.request("presentGuide", &data).await {
                        if self.current(epoch) {
                            self.state.borrow_mut().guide = Value::Null;
                            self.render()?;
                        }
                        return Err(error);
                    }
                }
                return Ok(());
            }
            _ => {}
        }
        let mut focus = None;
        let mut inventory = false;
        {
            let mut s = self.state.borrow_mut();
            if !s.guide.is_null() {
                return Ok(());
            }
            match k {
                "query" if s.page == Page::Results => s.query = v.into(),
                "clearQuery" => {
                    s.query.clear();
                    focus = Some("#eps-search-input");
                }
                "more" if s.page == Page::Results => s.limit = s.limit.saturating_add(40),
                "openFilters" => {
                    s.page = Page::Filters;
                    focus = Some("ion-title");
                }
                "showResults" => {
                    s.page = Page::Results;
                    focus = Some("[data-picker-open-filters]");
                }
                "muscle" => s.muscle = (!v.is_empty()).then(|| v.into()),
                "gear" => s.gear = (!v.is_empty()).then(|| v.into()),
                "place" => s.place_id = (!v.is_empty()).then(|| v.into()),
                "clearMuscle" | "clearGear" | "clearPlace" | "reset" => {
                    if k == "clearMuscle" || k == "reset" {
                        s.muscle = None
                    }
                    if k == "clearGear" || k == "reset" {
                        s.gear = None
                    }
                    if k == "clearPlace" || k == "reset" {
                        s.place_id = None
                    }
                    focus = Some(if s.page == Page::Results {
                        "[data-picker-open-filters]"
                    } else {
                        "[data-picker-show-results]"
                    });
                }
                "editPlace" => {
                    let Some(place) = s.place().cloned() else {
                        return Ok(());
                    };
                    s.place_name = text(&place, "name");
                    s.place_gear =
                        serde_json::from_value(place["equipment"].clone()).unwrap_or_default();
                    s.inventory_query.clear();
                    s.save_error = false;
                    s.page = Page::Place;
                    inventory = true;
                    focus = Some("ion-title");
                }
                "placeName" if !s.saving => s.place_name = v.into(),
                "inventory" if !s.saving => {
                    s.inventory_query = v.into();
                    inventory = true;
                }
                "toggleGear" if !s.saving => {
                    if s.place_gear.iter().any(|key| key == v) {
                        s.place_gear.retain(|key| key != v)
                    } else {
                        s.place_gear.push(v.into())
                    }
                }
                _ => return Ok(()),
            }
        }
        if inventory {
            self.update_inventory()?;
        }
        self.update_results()?;
        self.render()?;
        if let Some(selector) = focus {
            self.focus(selector);
        }
        Ok(())
    }
    fn load(self: &Rc<Self>, force: bool) -> Promise {
        self.visible.set(true);
        let epoch = self.epoch.get();
        if let Some(pending) = self.loading.borrow().as_ref() {
            return pending.clone();
        }
        let mut work = vec![];
        if force || !self.state.borrow().indexed {
            let this = self.clone();
            work.push(future_to_promise(async move {
                this.check(epoch)?;
                this.exercises(epoch).await?;
                Ok(JsValue::UNDEFINED)
            }));
        }
        if force || !self.state.borrow().places_loaded {
            let this = self.clone();
            work.push(future_to_promise(async move {
                this.check(epoch)?;
                this.places(epoch).await?;
                Ok(JsValue::UNDEFINED)
            }));
        }
        let work = Promise::all(&work.into_iter().collect::<js_sys::Array>());
        let this = self.clone();
        let pending = future_to_promise(async move {
            let result = JsFuture::from(work).await;
            if this.epoch.get() == epoch {
                this.loading.borrow_mut().take();
            }
            result
        });
        self.loading.replace(Some(pending.clone()));
        pending
    }
}
#[wasm_bindgen]
pub struct StandaloneFitnessLibrary {
    inner: Rc<Inner>,
}
#[wasm_bindgen(js_name=openStandaloneFitnessLibrary)]
pub fn open(
    owner: &str,
    generation: &str,
    effects: Function,
) -> Result<StandaloneFitnessLibrary, JsValue> {
    if owner.is_empty() || generation.is_empty() {
        return Err(failure("Workout account changed."));
    }
    Ok(StandaloneFitnessLibrary {
        inner: Rc::new(Inner {
            state: RefCell::new(Library::default()),
            effects,
            visible: Cell::new(false),
            epoch: Cell::new(0),
            read_ticket: Cell::new(0),
            place_ticket: Cell::new(0),
            initialized: Cell::new(false),
            loading: RefCell::new(None),
        }),
    })
}
#[wasm_bindgen]
impl StandaloneFitnessLibrary {
    pub fn enter(&self) -> Promise {
        self.inner.load(false)
    }
    pub fn refresh(&self) -> Promise {
        if self.inner.visible.get() {
            self.inner.load(true)
        } else {
            Promise::resolve(&JsValue::UNDEFINED)
        }
    }
    pub fn action(&self, kind: String, value: String) -> Promise {
        let i = self.inner.clone();
        let epoch = i.epoch.get();
        future_to_promise(async move {
            i.action(epoch, &kind, &value).await?;
            Ok(JsValue::UNDEFINED)
        })
    }
    pub fn snapshot(&self) -> String {
        self.inner.state.borrow().snapshot().to_string()
    }
    pub fn back(&self) -> bool {
        self.inner.back()
    }
    pub fn overlay(&self) -> bool {
        self.inner.visible.get() && !self.inner.state.borrow().guide.is_null()
    }
    pub fn detach(&self) {
        self.inner.visible.set(false);
        increment(&self.inner.epoch);
        self.inner.loading.borrow_mut().take();
        self.inner.state.borrow_mut().guide = Value::Null;
    }
}
impl Drop for StandaloneFitnessLibrary {
    fn drop(&mut self) {
        self.detach();
    }
}
