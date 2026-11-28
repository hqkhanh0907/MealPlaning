use healthmate_domain::nutrition::{valid_photo_grams, valid_photo_name};
use js_sys::{Array, JsString, Object, Reflect};
use wasm_bindgen::{JsCast, prelude::*};

struct Entry {
    original: Object,
    name: JsString,
    grams: f64,
    included: bool,
}

fn put(object: &Object, key: &str, value: &JsValue) -> Result<(), JsValue> {
    Reflect::set(object, &key.into(), value).map(|_| ())
}

impl Entry {
    fn snapshot(&self, for_save: bool) -> Result<JsValue, JsValue> {
        let row = Object::new();
        let name = if for_save {
            self.name.trim()
        } else {
            self.name.clone()
        };
        let unchanged =
            !for_save && Object::is(&name, &Reflect::get(&self.original, &"name".into())?);
        let item = if unchanged {
            self.original.clone()
        } else {
            let item = Object::assign(&Object::new(), &self.original);
            put(&item, "name", &name)?;
            item
        };
        put(&row, "item", &item)?;
        put(&row, "grams", &self.grams.into())?;
        if !for_save {
            put(&row, "included", &self.included.into())?;
        }
        Ok(row.into())
    }
}

#[wasm_bindgen]
pub struct DashboardPhotoDraft {
    binding: String,
    meal: String,
    entries: Vec<Entry>,
    saving: bool,
}

#[wasm_bindgen(js_name=openDashboardPhotoDraft)]
pub fn open_dashboard_photo_draft(
    binding: String,
    meal: String,
    items: Array,
) -> Result<DashboardPhotoDraft, JsValue> {
    if binding.is_empty() {
        return Err(js_sys::Error::new("Missing photo account").into());
    }
    let mut entries = Vec::with_capacity(items.length() as usize);
    for item in items.iter() {
        let name = Reflect::get(&item, &"name".into())?.dyn_into::<JsString>()?;
        let grams = Reflect::get(&item, &"estimatedGrams".into())?
            .as_f64()
            .ok_or_else(|| js_sys::Error::new("Invalid estimated grams"))?;
        entries.push(Entry {
            original: item.dyn_into::<Object>()?,
            name,
            grams,
            included: true,
        });
    }
    Ok(DashboardPhotoDraft {
        binding,
        meal,
        entries,
        saving: false,
    })
}

#[wasm_bindgen]
impl DashboardPhotoDraft {
    pub fn view(&self, binding: &str) -> Result<JsValue, JsValue> {
        if self.binding != binding {
            return Ok(JsValue::UNDEFINED);
        }
        let view = Object::new();
        let rows = Array::new();
        for entry in &self.entries {
            rows.push(&entry.snapshot(false)?);
        }
        put(&view, "mealType", &self.meal.as_str().into())?;
        put(&view, "portions", &rows)?;
        Ok(view.into())
    }
    pub fn edit(
        &mut self,
        binding: &str,
        field: &str,
        index: f64,
        value: JsValue,
    ) -> Result<JsValue, JsValue> {
        if self.binding != binding || self.saving {
            return Ok(JsValue::UNDEFINED);
        }
        if field == "meal" {
            let Some(meal) = value.as_string() else {
                return Ok(JsValue::UNDEFINED);
            };
            if !matches!(meal.as_str(), "breakfast" | "lunch" | "dinner" | "snack") {
                return Ok(JsValue::UNDEFINED);
            }
            self.meal = meal;
        } else {
            if index < 0.0 || index.fract() != 0.0 {
                return Ok(JsValue::UNDEFINED);
            }
            let Some(entry) = self.entries.get_mut(index as usize) else {
                return Ok(JsValue::UNDEFINED);
            };
            match field {
                "name" => entry.name = value.dyn_into::<JsString>()?,
                "grams" => {
                    entry.grams = value
                        .as_f64()
                        .ok_or_else(|| js_sys::Error::new("Expected grams"))?
                }
                "included" => {
                    entry.included = value
                        .as_bool()
                        .ok_or_else(|| js_sys::Error::new("Expected inclusion"))?
                }
                _ => return Ok(JsValue::UNDEFINED),
            }
        }
        self.view(binding)
    }
    #[wasm_bindgen(js_name=canSave)]
    pub fn can_save(&self, binding: &str) -> bool {
        if self.binding != binding || self.saving {
            return false;
        }
        let mut selected = self.entries.iter().filter(|row| row.included).peekable();
        selected.peek().is_some()
            && selected.all(|row| {
                valid_photo_grams(row.grams) && valid_photo_name(&String::from(row.name.clone()))
            })
    }
    #[wasm_bindgen(js_name=beginSave)]
    pub fn begin_save(&mut self, binding: &str) -> Result<JsValue, JsValue> {
        if !self.can_save(binding) {
            return Ok(JsValue::UNDEFINED);
        }
        let portions = Array::new();
        for row in self.entries.iter().filter(|row| row.included) {
            portions.push(&row.snapshot(true)?);
        }
        let submission = Object::new();
        put(&submission, "mealType", &self.meal.as_str().into())?;
        put(&submission, "portions", &portions)?;
        self.saving = true;
        Ok(submission.into())
    }
    pub fn retry(&mut self, binding: &str) {
        if self.binding == binding {
            self.saving = false;
        }
    }
}
