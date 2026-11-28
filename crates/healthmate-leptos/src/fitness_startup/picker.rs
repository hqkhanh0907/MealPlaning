use super::*;
use leptos::prelude::*;
#[derive(Default)]
pub(super) struct Picker {
    pub mode: String,
    query: String,
    muscle: String,
    gear: String,
    place: String,
    config: Value,
    places: Value,
    pub results: Value,
    pub error: String,
    name: String,
    gear_keys: Vec<String>,
    inventory_query: String,
    inventory: Value,
    pending: Option<Value>,
}
fn trimmed(value: &str) -> &str {
    value.trim_matches(|c: char| c == '\u{feff}' || (c != '\u{85}' && c.is_whitespace()))
}
fn option(s: &str) -> Option<&str> {
    (!s.is_empty()).then_some(s)
}
impl Picker {
    fn place(&self) -> Value {
        self.places
            .as_array()
            .into_iter()
            .flatten()
            .find(|p| p["id"] == self.place)
            .cloned()
            .unwrap_or(Value::Null)
    }
    fn update(&mut self, inner: &Inner) -> Result<(), JsValue> {
        let place = self.place();
        self.results=json_value(inner.sync("catalogQuery",&json!({"query":self.query,"muscle":option(&self.muscle),"gear":option(&self.gear),"place":option(&self.place),"name":place["name"],"available":place["equipment"]}))?)?;
        if self.mode == "place" {
            self.inventory = json_value(inner.sync("inventory", &json!(self.inventory_query))?)?;
        }
        Ok(())
    }
    pub(super) fn snapshot(&self) -> Value {
        json!({"mode":self.mode,"query":self.query,"muscle":self.muscle,"gear":self.gear,"place":self.place,"current":self.place(),"error":self.error,"config":self.config,"places":self.places,"name":self.name,"gearKeys":self.gear_keys,"inventoryQuery":self.inventory_query,"inventory":self.inventory,"total":self.results["total"]})
    }
}
impl Inner {
    pub(super) fn pick_local(&self, k: &str, v: &str) -> Option<Result<(), JsValue>> {
        if !self.state.borrow().picker {
            return None;
        }
        let mut s = self.state.borrow_mut();
        let p = &mut s.discovery;
        match k {
            "pickerQuery" => p.query = v.into(),
            "clearQuery" => p.query.clear(),
            "pickerFilters" | "openFilters" => p.mode = "filters".into(),
            "pickerResults" => p.mode = "results".into(),
            "clearFilters" => {
                p.muscle.clear();
                p.gear.clear();
                p.place.clear();
            }
            "pickerPlace" => p.place = v.into(),
            "pickerMuscle" => p.muscle = v.into(),
            "pickerGear" => p.gear = v.into(),
            "pickerEdit" => {
                let place = p.place();
                if place.is_null() {
                    return Some(Ok(()));
                }
                p.name = text(&place, "name");
                p.gear_keys =
                    serde_json::from_value(place["equipment"].clone()).unwrap_or_default();
                p.inventory_query.clear();
                p.error.clear();
                p.mode = "place".into();
            }
            "pickerName" => p.name = v.into(),
            "pickerInventory" => p.inventory_query = v.into(),
            "pickerGearToggle" => {
                if p.gear_keys.iter().any(|k| k == v) {
                    p.gear_keys.retain(|k| k != v);
                } else {
                    p.gear_keys.push(v.to_owned());
                }
            }
            _ => return None,
        }
        let r = p.update(self);
        drop(s);
        Some(r.and_then(|_| self.render()))
    }
    pub(super) async fn open_picker(&self, rev: u32) -> Result<(), JsValue> {
        let exercises = self.state.borrow().home["exercises"].clone();
        let config = json_value(self.sync("catalogOpen", &exercises)?)?;
        let places = self.command(rev, json!({"op":"fitnessPlaces"})).await;
        if !self.current(rev) {
            return Err(fail("Workout account changed."));
        }
        {
            let mut s = self.state.borrow_mut();
            let p = &mut s.discovery;
            p.config = config;
            p.mode = "results".into();
            p.error.clear();
            match places {
                Ok(ps) => p.places = ps,
                Err(_) => {
                    p.places = json!([]);
                    p.error = "Không mở được hồ sơ nơi tập.".into();
                }
            }
            p.update(self)?;
            s.picker = true;
        }
        Ok(())
    }
    fn verified_place(proposed: &Value, places: &Value) -> bool {
        places
            .as_array()
            .is_some_and(|a| a.iter().any(|p| p == proposed))
    }
    pub(super) async fn save_picker_place(&self, rev: u32) -> Result<(), JsValue> {
        let (next, pending) = {
            let s = self.state.borrow();
            let p = &s.discovery;
            let name = trimmed(&p.name);
            if !s.picker
                || p.mode != "place"
                || name.is_empty()
                || p.name.encode_utf16().count() > 48
            {
                return Ok(());
            }
            (
                json!({"id":p.place,"name":name,"equipment":p.gear_keys}),
                p.pending.clone(),
            )
        };
        let mut saved = None;
        if pending.as_ref() == Some(&next) {
            let rows = self.command(rev, json!({"op":"fitnessPlaces"})).await?;
            if Self::verified_place(&next, &rows) {
                saved = Some(rows);
            }
        }
        let rows = if let Some(rows) = saved {
            rows
        } else {
            self.state.borrow_mut().discovery.pending = Some(next.clone());
            self.command(rev, json!({"op":"saveFitnessPlace","place":next}))
                .await?;
            self.command(rev, json!({"op":"fitnessPlaces"})).await?
        };
        let mut s = self.state.borrow_mut();
        let p = &mut s.discovery;
        p.pending = None;
        p.places = rows;
        p.mode = "filters".into();
        p.error.clear();
        p.update(self)
    }
    pub(super) fn picker_back(&self) -> Result<bool, JsValue> {
        let mut s = self.state.borrow_mut();
        if !s.picker || s.discovery.mode == "results" {
            return Ok(false);
        }
        s.discovery.mode = if s.discovery.mode == "place" {
            "filters"
        } else {
            "results"
        }
        .into();
        s.discovery.update(self)?;
        Ok(true)
    }
}
type Send = UnsyncCallback<(&'static str, String)>;
fn label_from(choices: &Value, key: &str) -> String {
    choices
        .as_array()
        .into_iter()
        .flatten()
        .find(|p| p[0] == key)
        .and_then(|p| p[1].as_str())
        .unwrap_or("")
        .into()
}
pub(super) fn view(d: ReadSignal<Value>, send: Send) -> impl IntoView {
    let mode = move |key: &str| d.with(|v| v["mode"] == key);
    let f = move |k: &'static str| d.with(|v| text(v, k));
    view! {
    <section class="eps-search" hidden=move||!mode("results")><div class="input-wrapper"><label class="input-label" for="eps-search-input">"Tìm bài tập"</label><input id="eps-search-input" class="input-native" type="search" inputmode="search" prop:value=move||f("query") on:input=move|e|send.run(("pickerQuery",event_target_value(&e)))/></div><button type="button" class="eps-button" data-picker-open-filters="" on:click=move |_|send.run(("pickerFilters",String::new()))>"Bộ lọc"</button></section>
    <div class="eps-chosen" hidden=move||!mode("results")>
    {move||{let data=d.get();[("muscle","pickerMuscle",label_from(&data["config"]["muscles"],&text(&data,"muscle"))),("gear","pickerGear",label_from(&data["config"]["gear"],&text(&data,"gear"))),("place","pickerPlace",text(&data["current"],"name"))].into_iter().filter(|(k,_,_)|data[*k].as_str().is_some_and(|s|!s.is_empty())).map(|(_,act,label)|view!{<button type="button" class="eps-chip" on:click=move |_|send.run((act,String::new()))>{label}<ion-icon name="close-outline"></ion-icon></button>}).collect_view()}}</div>
    <div class="eps-filters" hidden=move||!mode("filters")>
    <fieldset><legend>"Nơi tập"</legend><div class="eps-chips"><button type="button" class="eps-chip" aria-pressed=move||f("place").is_empty().to_string() on:click=move |_|send.run(("pickerPlace",String::new()))>"Tất cả"</button>
    {move||{let data=d.get();data["places"].as_array().into_iter().flatten().map(|p|{let id=text(p,"id");let name=text(p,"name");let selected=data["place"]==id;view!{<button type="button" class="eps-chip" data-place-id=id.clone() aria-pressed=selected.to_string() on:click=move |_|send.run(("pickerPlace",id.clone()))>{name}</button>}}).collect_view()}}</div>
    <div hidden=move||f("place").is_empty()><p class="eps-note">{move||d.with(|v|{let gear=&v["current"]["equipment"];if gear.is_null(){"Chưa khai báo dụng cụ.".into()}else if let Some(a)=gear.as_array(){if a.is_empty(){"Không có dụng cụ.".into()}else{format!("{} loại dụng cụ.",a.len())}}else{String::new()}})}</p>
    <button type="button" class="eps-button" data-place-edit="" on:click=move |_|send.run(("pickerEdit",String::new()))>"Sửa dụng cụ nơi tập"</button></div></fieldset>
    <fieldset><legend>"Nhóm cơ"</legend><div class="eps-chips"><button type="button" class="eps-chip" aria-pressed=move||f("muscle").is_empty().to_string() on:click=move |_|send.run(("pickerMuscle",String::new()))>"Tất cả"</button>
    {move||{let data=d.get();data["config"]["muscles"].as_array().into_iter().flatten().map(|a|{let id=a[0].as_str().unwrap_or_default().to_owned();let name=a[1].as_str().unwrap_or_default().to_owned();let selected=data["muscle"]==id;view!{<button class="eps-chip" type="button" data-muscle=id.clone() aria-pressed=selected.to_string() on:click=move |_|send.run(("pickerMuscle",id.clone()))>{name}</button>}}).collect_view()}}</div></fieldset>
    <div class="input-wrapper"><label class="input-label" for="eps-filter-equipment">"Dụng cụ muốn tìm"</label><select id="eps-filter-equipment" class="input-native" prop:value=move||f("gear") on:change=move|e|send.run(("pickerGear",event_target_value(&e)))><option value="">"Tất cả"</option>{move||d.with(|data|data["config"]["gear"].as_array().into_iter().flatten().map(|g|{let key=g[0].as_str().unwrap_or_default().to_owned();view!{<option value=key.clone() data-equipment-filter=key>{g[1].as_str().unwrap_or_default().to_owned()}</option>}}).collect_view())}</select></div>
    <button type="button" class="eps-button" data-picker-clear="" on:click=move |_|send.run(("clearFilters",String::new()))>"Xóa bộ lọc"</button><button type="button" class="eps-button" data-picker-show-results="" on:click=move |_|send.run(("pickerResults",String::new()))>{move||d.with(|v|format!("Xem {} bài tập",v["total"]))}</button></div>
    <fieldset class="eps-filters eps-place-fields" hidden=move||!mode("place")><div class="input-wrapper"><label class="input-label" for="eps-place-name">"Tên nơi tập"</label><input id="eps-place-name" class="input-native" type="text" prop:value=move||f("name") on:input=move|e|send.run(("pickerName",event_target_value(&e)))/></div><div class="input-wrapper"><label class="input-label" for="eps-inventory-search">"Tìm dụng cụ"</label><input id="eps-inventory-search" class="input-native" type="search" prop:value=move||f("inventoryQuery") on:input=move|e|send.run(("pickerInventory",event_target_value(&e)))/></div>
    <fieldset><legend>{move||d.with(|v|format!("Dụng cụ hiện có · {}",v["gearKeys"].as_array().map_or(0,Vec::len)))}</legend><div class="eps-inventory">{move||{let data=d.get();let rows=data["inventory"].as_array().cloned().unwrap_or_default();if rows.is_empty(){return view!{<p class="eps-note">"Không tìm thấy dụng cụ. Hãy đổi từ khóa."</p>}.into_any();}rows.iter().map(|r|{let id=r[0].as_str().unwrap_or_default().to_owned();let label=r[1].as_str().unwrap_or_default().to_owned();let checked=data["gearKeys"].as_array().is_some_and(|a|a.iter().any(|e|e==&id));view!{<label class="eps-inventory__item"><input type="checkbox" data-inventory-key=id.clone() prop:checked=checked on:change=move |_|send.run(("pickerGearToggle",id.clone()))/><span>{label}</span></label>}}).collect_view().into_any()}}</div></fieldset>
    <button type="button" class="eps-button" data-place-save="" disabled=move||d.with(|v|{let n=v["name"].as_str().unwrap_or("");trimmed(n).is_empty()||n.encode_utf16().count()>48}) on:click=move |_|send.run(("pickerSave",String::new()))>"Lưu nơi tập"</button></fieldset>
    <p class="eps-note" role="alert" hidden=move||f("error").is_empty()>{move||f("error")}</p>
    }
}
