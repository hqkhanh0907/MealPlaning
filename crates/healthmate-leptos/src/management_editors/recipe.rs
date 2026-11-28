use super::{ai, ingredient::collapse};
use crate::model::trimmed;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashMap;
use wasm_bindgen::prelude::*;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Init {
    id: Option<String>,
    categories: Vec<String>,
    target: f64,
    ai_entry: bool,
}
#[derive(Clone, Default, PartialEq, Serialize)]
struct Draft {
    name: String,
    description: String,
    servings: Option<f64>,
    meal_tag: Option<String>,
    items: Vec<Portion>,
}
#[derive(Clone, PartialEq, Serialize)]
struct Portion {
    key: u32,
    ingredient_id: String,
    gram_weight: f64,
}
impl Draft {
    fn normalized(&self) -> Self {
        Self {
            name: trimmed(&self.name).into(),
            description: trimmed(&self.description).into(),
            ..self.clone()
        }
    }
    fn name_error(&self) -> &'static str {
        if trimmed(&self.name).is_empty() {
            "Vui lòng nhập tên món ăn"
        } else if trimmed(&self.name).encode_utf16().count() > 100 {
            "Tối đa 100 ký tự"
        } else {
            ""
        }
    }
    fn serving_error(&self) -> &'static str {
        if self.servings.is_some_and(|n| (0.5..=20.).contains(&n)) {
            ""
        } else {
            "Số phần ăn cần nằm trong khoảng 0.5 đến 20."
        }
    }
    fn errors(&self) -> Vec<&'static str> {
        if self.items.is_empty() {
            vec!["Cần ít nhất 1 nguyên liệu trước khi lưu món ăn."]
        } else if self.items.len() > 30 {
            vec!["Một món ăn tối đa 30 nguyên liệu."]
        } else {
            vec![]
        }
    }
    fn valid(&self) -> bool {
        self.name_error().is_empty()
            && self.serving_error().is_empty()
            && self.errors().is_empty()
            && self.items.iter().all(|r| {
                r.gram_weight > 0.
                    && r.gram_weight <= 5000.
                    && !trimmed(&r.ingredient_id).is_empty()
            })
    }
    fn payload(&self) -> Value {
        json!({"data":{"name":trimmed(&self.name),"description":if trimmed(&self.description).is_empty(){None}else{Some(trimmed(&self.description))},"type":"ingredient_based","source":"custom","servings":self.servings,"image_url":null,"meal_tag":self.meal_tag},
       "items":self.items.iter().enumerate().map(|(i,r)|json!({"ingredient_id":r.ingredient_id,"gram_weight":r.gram_weight,"sort_order":i})).collect::<Vec<_>>()})
    }
}
#[derive(Clone, Copy, PartialEq)]
enum Op {
    Options(bool),
    Get,
    Count,
    Remove,
    Save,
    FindDish,
    Autofill,
    Apply,
}
impl Op {
    fn key(self) -> &'static str {
        match self {
            Self::Options(_) => "options",
            Self::Get => "get",
            Self::Count => "count",
            Self::Remove => "remove",
            Self::Save => "save",
            Self::FindDish => "findDish",
            Self::Autofill => "autofill",
            Self::Apply => "apply",
        }
    }
}
#[derive(Default)]
enum Sheet {
    #[default]
    None,
    Tag,
    Ingredients,
    Grams(Portion),
    Discard(Option<String>, Box<Sheet>),
    Delete(Option<u64>),
    Ai,
}
#[wasm_bindgen]
pub struct RecipeEditor {
    init: Init,
    form: Draft,
    baseline: Draft,
    touched: bool,
    submitted: bool,
    offline: bool,
    issue: String,
    sheet: Sheet,
    all: Vec<Value>,
    recent: Vec<Value>,
    list_failed: bool,
    read: HashMap<u32, Op>,
    seq: u32,
    row_seq: u32,
    ai_name: String,
    ai_rows: Vec<Value>,
    decisions: HashMap<usize, bool>,
}
#[wasm_bindgen(js_name=openRecipeEditor)]
pub fn open_recipe_editor(input: &str) -> Result<RecipeEditor, JsError> {
    Ok(RecipeEditor {
        init: serde_json::from_str(input)?,
        form: Draft::default(),
        baseline: Draft::default(),
        touched: false,
        submitted: false,
        offline: false,
        issue: String::new(),
        sheet: Sheet::None,
        all: vec![],
        recent: vec![],
        list_failed: false,
        read: HashMap::new(),
        seq: 0,
        row_seq: 0,
        ai_name: String::new(),
        ai_rows: vec![],
        decisions: HashMap::new(),
    })
}
#[wasm_bindgen]
impl RecipeEditor {
    pub fn action(&mut self, kind: &str, value: &str) -> String {
        Value::Array(self.act(kind, value)).to_string()
    }
    pub fn finish(&mut self, token: u32, ok: bool, json: &str) -> Result<String, JsError> {
        let Some(op) = self.read.remove(&token) else {
            return Ok("[]".into());
        };
        Ok(Value::Array(self.done(op, ok, serde_json::from_str(json)?)).to_string())
    }
    pub fn snapshot(&self) -> String {
        let overlay = match &self.sheet {
            Sheet::None => json!({"kind":"none"}),
            Sheet::Tag => json!({"kind":"tag"}),
            Sheet::Ingredients => json!({"kind":"ingredients","all":self.all,"recent":self.recent}),
            Sheet::Grams(r) => {
                json!({"kind":"grams","kcal": self.ingredient(&r.ingredient_id)["calories"].as_f64().unwrap_or_default() * (r.gram_weight.max(0.0) / 100.0),"grams":r.gram_weight,"name":self.ingredient(&r.ingredient_id)["name"],"new":!self.form.items.iter().any(|i|i.key==r.key)})
            }
            Sheet::Discard(..) => json!({"kind":"discard"}),
            Sheet::Delete(n) => json!({"kind":"delete","count":n}),
            Sheet::Ai => {
                json!({"kind":"recipeAi","dishName":self.ai_name,"rows":self.ai_rows,"decisions":self.decisions})
            }
        };
        let rows=self.form.items.iter().map(|r|{let i=self.ingredient(&r.ingredient_id);json!({"id":r.key.to_string(),"name":i["name"].as_str().unwrap_or("Nguyên liệu"),"grams":r.gram_weight,"nutrition":if i.is_null(){None}else{Some(i)}})}).collect::<Vec<_>>();
        json!({"entity":"dish","editing":self.init.id.is_some(),"aiEntry":self.init.ai_entry,"form":self.form,"rows":rows,"target":self.init.target,"servings":self.form.servings,
        "errors":if self.submitted{self.form.errors()}else{vec![]},"submitted":self.submitted,"nameError":if self.submitted{self.form.name_error()}else{""},
        "servingError":if self.submitted{self.form.serving_error()}else{""},"overlay":overlay,"offline":self.offline,"issue":self.issue,"saving":self.pending(Op::Save)||self.pending(Op::Remove),
        "aiLoading":self.pending(Op::FindDish)||self.pending(Op::Autofill),"applying":self.pending(Op::Apply),"loading":self.read.values().any(|v|matches!(v,Op::Options(_))),"dirty":self.dirty()}).to_string()
    }
}
impl RecipeEditor {
    fn dirty(&self) -> bool {
        self.form.normalized() != self.baseline
            || matches!(self.sheet, Sheet::Grams(_) | Sheet::Discard(..))
    }
    fn ingredient(&self, id: &str) -> &Value {
        self.all
            .iter()
            .find(|r| r["id"].as_str() == Some(id))
            .unwrap_or(&Value::Null)
    }
    fn pending(&self, op: Op) -> bool {
        self.read.values().any(|p| *p == op)
    }
    fn request(&mut self, op: Op, id: Option<String>, value: Value) -> Value {
        self.read.retain(|_, old| {
            if matches!(op, Op::Options(_)) {
                !matches!(old, Op::Options(_))
            } else {
                *old != op
            }
        });
        self.seq = self.seq.wrapping_add(1);
        self.read.insert(self.seq, op);
        json!({"op":op.key(),"token":self.seq,"id":id,"value":value})
    }
    fn portion(&mut self, id: &str, grams: f64) -> Portion {
        self.row_seq = self.row_seq.wrapping_add(1);
        Portion {
            key: self.row_seq,
            ingredient_id: id.into(),
            gram_weight: grams,
        }
    }
    fn destination(url: Option<String>) -> Value {
        url.map_or_else(
            || json!({"op":"historyBack"}),
            |url| json!({"op":"navigate","url":url}),
        )
    }
    fn leave(&mut self, url: Option<String>) -> Vec<Value> {
        self.read
            .retain(|_, op| matches!(op, Op::Get | Op::Options(false)));
        if self.dirty() {
            if !matches!(self.sheet, Sheet::Discard(..)) {
                let previous = std::mem::take(&mut self.sheet);
                self.sheet = Sheet::Discard(url, Box::new(previous));
            }
            vec![]
        } else {
            vec![Self::destination(url)]
        }
    }
    fn act(&mut self, kind: &str, value: &str) -> Vec<Value> {
        match kind {
            "availability" => {
                self.issue = value.into();
                return vec![];
            }
            "online" => {
                self.offline = value == "false";
                return vec![];
            }
            "target" => {
                self.init.target = value.parse().unwrap_or_default();
                return vec![];
            }
            _ => {}
        }
        if self.pending(Op::Save) || self.pending(Op::Remove) || self.pending(Op::Apply) {
            return vec![];
        }
        if kind == "leave" {
            return self.leave(Some(value.into()));
        }
        if kind == "dismiss" || (kind == "back" && !matches!(self.sheet, Sheet::None)) {
            self.sheet = match std::mem::take(&mut self.sheet) {
                Sheet::Discard(_, previous) => *previous,
                _ => Sheet::None,
            };
            self.read
                .retain(|_, op| matches!(op, Op::Options(false) | Op::Get));
            if matches!(self.sheet, Sheet::Delete(None)) {
                return vec![self.request(Op::Count, self.init.id.clone(), Value::Null)];
            }
            return vec![];
        }
        match &mut self.sheet {
            Sheet::Discard(url, _) => {
                if kind == "discard" {
                    let dest = url.take();
                    self.sheet = Sheet::None;
                    return vec![Self::destination(dest)];
                }
                return vec![];
            }
            Sheet::Tag => {
                if kind == "selectTag" {
                    self.form.meal_tag =
                        matches!(value, "breakfast" | "lunch" | "dinner").then(|| value.into());
                    self.touched = true;
                    self.sheet = Sheet::None;
                }
                return vec![];
            }
            Sheet::Ingredients => {
                if kind == "selectIngredient" && !self.ingredient(value).is_null() {
                    self.sheet = Sheet::Grams(self.portion(value, 100.))
                }
                return vec![];
            }
            Sheet::Grams(row) => {
                if kind == "grams" {
                    row.gram_weight = value
                        .parse::<f64>()
                        .ok()
                        .filter(|n| n.is_finite())
                        .unwrap_or_default()
                }
                if kind == "applyGrams" {
                    if row.gram_weight <= 0. {
                        self.submitted = true;
                        return vec![];
                    }
                    if let Some(stored) = self.form.items.iter_mut().find(|r| r.key == row.key) {
                        *stored = row.clone()
                    } else {
                        self.form.items.push(row.clone())
                    }
                    self.touched = true;
                    self.sheet = Sheet::None;
                }
                return vec![];
            }
            Sheet::Delete(count) => {
                if kind == "confirmDelete" && count.is_some() {
                    let allowed = *count == Some(0);
                    self.sheet = Sheet::None;
                    if allowed {
                        return vec![self.request(Op::Remove, self.init.id.clone(), Value::Null)];
                    }
                }
                return vec![];
            }
            Sheet::Ai => {
                if matches!(kind, "accept" | "reject")
                    && let Ok(i) = value.parse::<usize>()
                    && self
                        .ai_rows
                        .get(i)
                        .is_some_and(|r| r["kind"] == "fuzzyConfirm")
                {
                    self.decisions.insert(i, kind == "accept");
                }
                if kind == "applyAi" {
                    let ops = self
                        .ai_rows
                        .iter()
                        .enumerate()
                        .map(|(i, row)| match row["kind"].as_str() {
                            Some("existing") => {
                                json!({"id":row["matchedIngredientId"],"grams":row["gramWeight"]})
                            }
                            Some("fuzzyConfirm") if self.decisions.get(&i) == Some(&true) => {
                                json!({"id":row["suggestedMatchId"],"grams":row["gramWeight"]})
                            }
                            Some("fuzzyConfirm") => {
                                json!({"new":row["pendingNew"],"grams":row["gramWeight"]})
                            }
                            _ => json!({"new":row,"grams":row["gramWeight"]}),
                        })
                        .collect::<Vec<_>>();
                    return vec![self.request(Op::Apply, None, Value::Array(ops))];
                }
                return vec![];
            }
            Sheet::None => {}
        }
        match kind {
            "enter" => {
                let mut effects = vec![self.request(Op::Options(false), None, Value::Null)];
                if self.init.id.is_some() {
                    effects.push(self.request(Op::Get, self.init.id.clone(), Value::Null))
                }
                return effects;
            }
            "optionsChanged" => return vec![self.request(Op::Options(false), None, Value::Null)],
            "back" => return self.leave(None),
            "name" => {
                self.form.name = value.into();
                self.touched = true;
            }
            "description" => {
                self.form.description = value.into();
                self.touched = true;
            }
            "servings" => {
                self.form.servings = value.parse::<f64>().ok().filter(|n| n.is_finite());
                self.touched = true;
            }
            "tag" => self.sheet = Sheet::Tag,
            "addItem" => return vec![self.request(Op::Options(true), None, Value::Null)],
            "editItem" => {
                if let Some(r) = self.form.items.iter().find(|r| r.key.to_string() == value) {
                    self.sheet = Sheet::Grams(r.clone())
                }
            }
            "removeItem" => {
                self.form.items.retain(|r| r.key.to_string() != value);
                self.touched = true;
            }
            "askDelete" if self.init.id.is_some() => {
                self.sheet = Sheet::Delete(None);
                return vec![self.request(Op::Count, self.init.id.clone(), Value::Null)];
            }
            "save" => {
                self.submitted = true;
                if !self.form.valid() {
                    return vec![json!({"op":"invalid"})];
                }
                return vec![self.request(Op::Save, self.init.id.clone(), self.form.payload())];
            }
            "askAi"
                if !self.pending(Op::FindDish)
                    && !self.pending(Op::Autofill)
                    && self.issue.is_empty()
                    && !self.offline =>
            {
                self.ai_name = trimmed(&self.form.name).into();
                if self.ai_name.is_empty() {
                    return vec![
                        json!({"op":"toast","message":"Nhập tên món ăn trước khi hỏi AI"}),
                    ];
                }
                return vec![self.request(Op::FindDish, None, json!(self.ai_name))];
            }
            _ => {}
        }
        vec![]
    }
    fn done(&mut self, op: Op, ok: bool, v: Value) -> Vec<Value> {
        if !ok {
            if matches!(op, Op::Count) {
                self.sheet = Sheet::None
            }
            return vec![
                json!({"op":"toast","message":v.as_str().unwrap_or("Có lỗi xảy ra, vui lòng thử lại")}),
            ];
        }
        match op {
            Op::Options(open) => {
                self.list_failed = !v["all"].is_array();
                if let Some(list) = v["all"].as_array() {
                    self.all = list.clone()
                }
                self.recent = v["recent"].as_array().cloned().unwrap_or_default();
                if open && matches!(self.sheet, Sheet::None) {
                    if self.list_failed && self.all.is_empty() {
                        return vec![
                            json!({"op":"toast","message":"Không thể tải nguyên liệu. Vui lòng thử lại."}),
                        ];
                    }
                    self.sheet = Sheet::Ingredients;
                }
            }
            Op::Get if !self.touched && v.is_object() => {
                let items = v["ingredients"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|r| {
                        Some(self.portion(r["ingredient_id"].as_str()?, r["gram_weight"].as_f64()?))
                    })
                    .collect();
                self.form = Draft {
                    name: v["name"].as_str().unwrap_or_default().into(),
                    description: v["description"].as_str().unwrap_or_default().into(),
                    servings: v["servings"].as_f64(),
                    meal_tag: v["meal_tag"].as_str().map(Into::into),
                    items,
                };
                self.baseline = self.form.normalized();
            }
            Op::Get => {}
            Op::Count => self.sheet = Sheet::Delete(v.as_u64()),
            Op::Save | Op::Remove => {
                self.sheet = Sheet::None;
                self.baseline = self.form.normalized();
                return vec![
                    json!({"op":"changed","id":self.init.id.as_deref().or(v["id"].as_str()),"change":if op==Op::Save {"save"}else{"remove"}}),
                    json!({"op":"navigate","url":"/tabs/management"}),
                ];
            }
            Op::FindDish => {
                if v.is_object() && v["id"].as_str() != self.init.id.as_deref() {
                    return vec![
                        json!({"op":"toast","message":format!("Món \"{}\" đã tồn tại",v["name"].as_str().unwrap_or_default())}),
                    ];
                }
                return vec![self.request(Op::Autofill, None, json!(self.ai_name))];
            }
            Op::Autofill => {
                self.ai_rows = v["ingredients"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|r| self.ai_row(r))
                    .collect();
                self.decisions.clear();
                self.sheet = Sheet::Ai
            }
            Op::Apply => {
                let links = v["dishIngredients"]
                    .as_array()
                    .map(Vec::as_slice)
                    .unwrap_or_default();
                for r in links {
                    if let (Some(id), Some(grams)) =
                        (r["ingredient_id"].as_str(), r["gram_weight"].as_f64())
                    {
                        let p = self.portion(id, grams);
                        self.form.items.push(p);
                    }
                }
                self.touched = true;
                self.sheet = Sheet::None;
                let made = v["createdIngredientIds"].as_array().map_or(0, Vec::len);
                let msg = if made == 0 {
                    format!("Đã thêm {} nguyên liệu", links.len())
                } else {
                    format!("Đã thêm {} nguyên liệu ({made} mới)", links.len())
                };
                return vec![
                    self.request(Op::Options(false), None, Value::Null),
                    json!({"op":"toast","message":msg}),
                ];
            }
        }
        vec![]
    }
    fn ai_row(&self, raw: &Value) -> Value {
        let name = collapse(raw["name"].as_str().unwrap_or_default());
        let gram = &raw["gram_weight"];
        let confidence = &raw["confidence"];
        let mut row = json!({"kind":"new","name":name,"gramWeight":gram,"confidence":confidence,"category":ai::category(raw["category"].as_str().unwrap_or_default(),&self.init.categories)});
        for key in ["calories", "protein", "carbs", "fat", "fiber"] {
            row[format!("{key}Per100g")] = raw[format!("{key}_per_100g")].clone();
        }
        let best = self
            .all
            .iter()
            .filter_map(|i| Some((ai::distance(&name, i["name"].as_str()?)?, i)))
            .min_by_key(|(n, _)| *n);
        match best {
            None => row,
            Some((0, i)) => {
                json!({"kind":"existing","name":i["name"],"matchedIngredientId":i["id"],"gramWeight":gram,"confidence":confidence})
            }
            Some((n, i)) => {
                row.as_object_mut().unwrap().remove("kind");
                json!({"kind":"fuzzyConfirm","name":name,"suggestedMatchName":i["name"],"suggestedMatchId":i["id"],"distance":n,"gramWeight":gram,"pendingNew":row})
            }
        }
    }
}
