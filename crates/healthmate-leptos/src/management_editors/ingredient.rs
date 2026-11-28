use crate::{management::model::Ingredient, model::trimmed};
use serde::Deserialize;
use serde_json::{Value, json};
use wasm_bindgen::prelude::*;

const FIELDS: [&str; 5] = ["calories", "protein", "carbs", "fat", "fiber"];
const CATALOGUE: &str = "/tabs/management";

#[derive(Default, Clone, PartialEq)]
struct Draft {
    name: String,
    category: String,
    values: [Option<f64>; 5],
}
impl Draft {
    fn from_row(row: &Value) -> Option<Self> {
        Some(Self {
            name: row.get("name")?.as_str()?.into(),
            category: row.get("category")?.as_str()?.into(),
            values: FIELDS.map(|key| row[key].as_f64()),
        })
    }
    fn name_error(&self) -> &'static str {
        let name = trimmed(&self.name);
        if name.is_empty() {
            "Vui lòng nhập tên nguyên liệu"
        } else if name.encode_utf16().count() > 100 {
            "Tối đa 100 ký tự"
        } else {
            ""
        }
    }
    fn numeric(&self, submitted: bool) -> Ingredient {
        Ingredient {
            category: self.category.clone(),
            values: self.values,
            submitted,
        }
    }
    fn valid(&self) -> bool {
        let numeric = self.numeric(true);
        self.name_error().is_empty() && (0..=FIELDS.len()).all(|i| numeric.error(i).is_empty())
    }
    fn set(&mut self, key: &str, value: &str) {
        match key {
            "name" => self.name = value.into(),
            "selectCategory" => self.category = value.into(),
            _ => {
                if let Some(i) = FIELDS.iter().position(|k| *k == key) {
                    self.values[i] = trimmed(value).parse::<f64>().ok().filter(|v| v.is_finite());
                }
            }
        }
    }
    fn canonical(&self) -> Self {
        Self {
            name: trimmed(&self.name).into(),
            category: trimmed(&self.category).into(),
            values: self.values,
        }
    }
    fn payload(&self, ai: bool) -> Value {
        let mut data = json!({"name":if ai { collapse(&self.name) } else { trimmed(&self.name).into() },
            "category":trimmed(&self.category), "source": if ai {"ai"} else {"manual"}});
        for (key, value) in FIELDS.iter().zip(self.values) {
            data[key] = json!(value.unwrap_or_default());
        }
        data
    }
}
pub(super) fn collapse(s: &str) -> String {
    s.split(|c: char| trimmed(&c.to_string()).is_empty())
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}
#[derive(Deserialize)]
struct Init {
    id: Option<String>,
    categories: Vec<String>,
}
#[derive(Default)]
enum Dialog {
    #[default]
    None,
    Category(bool),
    Discard(Option<String>, Box<Dialog>),
    Delete(Option<u64>),
    UsedBy(Option<Vec<Value>>),
    UsedByError(String),
    Duplicate {
        id: String,
        name: String,
    },
    Preview,
}
impl Dialog {
    fn snapshot(&self) -> Value {
        match self {
            Self::None => json!({"kind":"none"}),
            Self::Category(ai) => json!({"kind":"category","ai":ai}),
            Self::Discard(..) => json!({"kind":"discard"}),
            Self::Delete(count) => json!({"kind":"delete","count":count}),
            Self::UsedBy(rows) => json!({"kind":"usedBy","rows":rows}),
            Self::UsedByError(error) => json!({"kind":"usedBy","rows":[],"error":error}),
            Self::Duplicate { name, .. } => json!({"kind":"duplicate","name":name}),
            Self::Preview => json!({"kind":"preview"}),
        }
    }
}
#[derive(Clone, Copy, PartialEq)]
enum Pending {
    Read,
    Count,
    UsedBy,
    List,
    Lookup,
    Save,
    Remove,
}
impl Pending {
    fn key(self) -> &'static str {
        match self {
            Self::Read => "get",
            Self::Count => "count",
            Self::UsedBy => "usedBy",
            Self::List => "list",
            Self::Lookup => "lookup",
            Self::Save => "save",
            Self::Remove => "remove",
        }
    }
    fn writing(self) -> bool {
        matches!(self, Self::Save | Self::Remove)
    }
}
#[wasm_bindgen]
pub struct IngredientEditor {
    init: Init,
    form: Draft,
    baseline: Draft,
    submitted: bool,
    dirty_input: bool,
    dialog: Dialog,
    request: Option<(u32, Pending)>,
    ticket: u32,
    ai_name: String,
    ai_id: Option<String>,
    preview: Option<(Draft, String)>,
    issue: String,
    offline: bool,
}
#[wasm_bindgen(js_name=openIngredientEditor)]
pub fn open_ingredient_editor(options: &str) -> Result<IngredientEditor, JsError> {
    let init = serde_json::from_str(options)?;
    Ok(IngredientEditor {
        init,
        form: Draft::default(),
        baseline: Draft::default(),
        submitted: false,
        dirty_input: false,
        dialog: Dialog::None,
        request: None,
        ticket: 0,
        ai_name: String::new(),
        ai_id: None,
        preview: None,
        issue: String::new(),
        offline: false,
    })
}
#[wasm_bindgen]
impl IngredientEditor {
    pub fn snapshot(&self) -> String {
        json!({"form":{"name":self.form.name,"category":self.form.category,"values":self.form.values},
           "dirty":self.dirty(),"saving":self.writing(),"submitted":self.submitted,"editing":self.init.id.is_some(),
           "nameError":if self.submitted {self.form.name_error()} else {""},
           "overlay":self.dialog.snapshot(),"categories":self.init.categories,"issue":self.issue,"offline":self.offline,
           "aiLoading":matches!(self.request,Some((_,Pending::List|Pending::Lookup))),
           "preview":self.preview.as_ref().map(|(f,confidence)|json!({"name":f.name,"category":f.category,"values":f.values,"confidence":confidence,"update":self.ai_id.is_some()}))}).to_string()
    }
    pub fn action(&mut self, kind: &str, value: &str) -> String {
        Value::Array(self.dispatch(kind, value)).to_string()
    }
    pub fn finish(&mut self, token: u32, ok: bool, result: &str) -> Result<String, JsError> {
        let Some((current, op)) = self.request else {
            return Ok("[]".into());
        };
        if current != token {
            return Ok("[]".into());
        }
        let result: Value = serde_json::from_str(result)?;
        self.request = None;
        Ok(Value::Array(self.complete(op, ok, result)).to_string())
    }
}
impl IngredientEditor {
    fn writing(&self) -> bool {
        self.request.is_some_and(|(_, op)| op.writing())
    }
    fn dirty(&self) -> bool {
        self.form.canonical() != self.baseline
    }
    fn issue(&mut self, op: Pending, id: Option<String>, data: Value) -> Vec<Value> {
        self.ticket = self.ticket.wrapping_add(1);
        self.request = Some((self.ticket, op));
        vec![json!({"op":op.key(),"id":id,"value":data,"token":self.ticket})]
    }
    fn navigate(&mut self, dest: Option<String>) -> Vec<Value> {
        self.request = None;
        if self.dirty() {
            if !matches!(self.dialog, Dialog::Discard(..)) {
                let previous = std::mem::take(&mut self.dialog);
                self.dialog = Dialog::Discard(dest, Box::new(previous));
            }
            vec![]
        } else {
            vec![Self::destination(dest)]
        }
    }
    fn destination(url: Option<String>) -> Value {
        url.map_or_else(
            || json!({"op":"historyBack"}),
            |url| json!({"op":"navigate","url":url}),
        )
    }
    fn dismiss(&mut self) -> Vec<Value> {
        self.request = None;
        self.dialog = match std::mem::take(&mut self.dialog) {
            Dialog::Discard(_, previous) => *previous,
            Dialog::Category(true) => Dialog::Preview,
            _ => Dialog::None,
        };
        if !matches!(self.dialog, Dialog::Category(true) | Dialog::Preview) {
            self.preview = None;
        }
        match self.dialog {
            Dialog::Delete(None) => self.issue(Pending::Count, self.init.id.clone(), Value::Null),
            Dialog::UsedBy(None) => self.issue(Pending::UsedBy, self.init.id.clone(), Value::Null),
            _ => vec![],
        }
    }
    fn dispatch(&mut self, kind: &str, value: &str) -> Vec<Value> {
        if kind == "availability" {
            self.issue = value.into();
            return vec![];
        }
        if kind == "online" {
            self.offline = value == "false";
            return vec![];
        }
        if self.writing() {
            return vec![];
        }
        if kind == "leave" {
            return self.navigate(Some(value.into()));
        }
        if kind == "dismiss" || (kind == "back" && !matches!(self.dialog, Dialog::None)) {
            return self.dismiss();
        }
        if let Dialog::Discard(url, _) = &self.dialog {
            if kind == "discard" {
                let url = url.clone();
                self.dialog = Dialog::None;
                return vec![Self::destination(url)];
            }
            return vec![];
        }
        if matches!(self.dialog, Dialog::Preview) {
            if kind == "ai:category" {
                self.dialog = Dialog::Category(true);
                return vec![];
            }
            if let Some((draft, _)) = &mut self.preview {
                if let Some(key) = kind.strip_prefix("ai:") {
                    draft.set(key, value)
                }
                if kind == "saveAi" && !trimmed(&draft.name).is_empty() {
                    let data = draft.payload(true);
                    return self.issue(Pending::Save, self.ai_id.clone(), data);
                }
            }
            return vec![];
        }
        if kind == "selectCategory" && self.init.categories.iter().any(|c| c == value) {
            if matches!(self.dialog, Dialog::Category(true)) {
                if let Some((form, _)) = &mut self.preview {
                    form.set(kind, value)
                }
                self.dialog = Dialog::Preview;
            } else if matches!(self.dialog, Dialog::None | Dialog::Category(false)) {
                self.form.set(kind, value);
                self.dirty_input = true;
                self.dialog = Dialog::None;
            }
            return vec![];
        }
        if let Dialog::Duplicate { id, .. } = &self.dialog {
            if matches!(kind, "duplicateCreate" | "duplicateUpdate") {
                self.ai_id = (kind == "duplicateUpdate").then(|| id.clone());
                self.dialog = Dialog::None;
                return self.issue(Pending::Lookup, None, json!(self.ai_name));
            }
            return vec![];
        }
        if let Dialog::Delete(count) = self.dialog {
            if kind == "confirmDelete" && count.is_some() {
                self.dialog = Dialog::None;
                if count == Some(0) {
                    return self.issue(Pending::Remove, self.init.id.clone(), Value::Null);
                }
            }
            return vec![];
        }
        if let Dialog::UsedBy(Some(rows)) = &self.dialog {
            if kind == "openDish" && rows.iter().any(|r| r["id"].as_str() == Some(value)) {
                self.dialog = Dialog::None;
                return self.navigate(Some(format!("/tabs/management/dish/edit/{value}")));
            }
            return vec![];
        }
        if !matches!(self.dialog, Dialog::None) {
            return vec![];
        }
        match kind {
            "enter" if self.init.id.is_some() => {
                return self.issue(Pending::Read, self.init.id.clone(), Value::Null);
            }
            "back" => return self.navigate(None),
            "name" | "calories" | "protein" | "carbs" | "fat" | "fiber" => {
                self.form.set(kind, value);
                self.dirty_input = true;
            }
            "category" => self.dialog = Dialog::Category(false),
            "askDelete" if self.init.id.is_some() => {
                self.dialog = Dialog::Delete(None);
                return self.issue(Pending::Count, self.init.id.clone(), Value::Null);
            }
            "openUsed" if self.init.id.is_some() => {
                self.dialog = Dialog::UsedBy(None);
                return self.issue(Pending::UsedBy, self.init.id.clone(), Value::Null);
            }
            "save" => {
                self.submitted = true;
                if !self.form.valid() {
                    return vec![json!({"op":"invalid"})];
                }
                return self.issue(
                    Pending::Save,
                    self.init.id.clone(),
                    self.form.payload(false),
                );
            }
            "askAi"
                if self.init.id.is_none()
                    && self.request.is_none()
                    && self.issue.is_empty()
                    && !self.offline =>
            {
                self.ai_name = trimmed(&self.form.name).into();
                if self.ai_name.is_empty() {
                    return vec![
                        json!({"op":"toast","message":"Nhập tên nguyên liệu trước khi hỏi AI"}),
                    ];
                }
                self.ai_id = None;
                return self.issue(Pending::List, None, Value::Null);
            }
            _ => {}
        }
        vec![]
    }
    fn complete(&mut self, op: Pending, ok: bool, result: Value) -> Vec<Value> {
        if !ok {
            if op == Pending::UsedBy {
                self.dialog = Dialog::UsedByError(
                    result
                        .as_str()
                        .unwrap_or("Không thể tải danh sách món.")
                        .into(),
                );
                return vec![];
            }
            if op == Pending::Count {
                self.dialog = Dialog::None;
            }
            return vec![
                json!({"op":"toast","message":result.as_str().unwrap_or("Có lỗi xảy ra, vui lòng thử lại")}),
            ];
        }
        match op {
            Pending::Read => {
                if !self.dirty_input
                    && let Some(row) = Draft::from_row(&result)
                {
                    self.form = row;
                    self.baseline = self.form.canonical();
                }
            }
            Pending::Count => self.dialog = Dialog::Delete(result.as_u64()),
            Pending::UsedBy => self.dialog = Dialog::UsedBy(result.as_array().cloned()),
            Pending::List => {
                let name = collapse(&self.ai_name.to_lowercase());
                if let Some((id, name)) = result.as_array().into_iter().flatten().find_map(|r| {
                    let n = r["name"].as_str()?;
                    (collapse(&n.to_lowercase()) == name)
                        .then(|| (r["id"].as_str(), n))
                        .and_then(|(id, n)| id.map(|id| (id.to_owned(), n.to_owned())))
                }) {
                    self.dialog = Dialog::Duplicate { id, name };
                } else {
                    return self.issue(Pending::Lookup, None, json!(self.ai_name));
                }
            }
            Pending::Lookup => {
                if let Some(mut form) = Draft::from_row(&result) {
                    form.name = collapse(&form.name);
                    form.category = super::ai::category(&form.category, &self.init.categories);
                    self.preview =
                        Some((form, result["confidence"].as_str().unwrap_or("low").into()));
                    self.dialog = Dialog::Preview;
                }
            }
            Pending::Save | Pending::Remove => {
                let id = if self.preview.is_some() {
                    self.ai_id.as_ref()
                } else {
                    self.init.id.as_ref()
                };
                let id = id
                    .map(String::as_str)
                    .or_else(|| result["id"].as_str())
                    .unwrap_or("");
                self.dialog = Dialog::None;
                self.baseline = self.form.canonical();
                return vec![
                    json!({"op":"changed","id":id,"change":if op==Pending::Remove {"remove"} else {"save"}}),
                    json!({"op":"navigate","url":CATALOGUE}),
                ];
            }
        }
        vec![]
    }
}
