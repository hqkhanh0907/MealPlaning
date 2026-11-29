use healthmate_domain::fitness::{
    TrainingPrescription, default_training_range, is_timed_exercise,
    normalize_training_prescription,
};
use serde_json::{Value, json};

pub(super) struct Editor {
    pub source: Value,
    pub name: String,
    pub days: Vec<Value>,
    pub day: u8,
    pub error: Option<String>,
    pub replacing: Option<String>,
    pub picker: bool,
}
fn name(ex: &Value) -> &str {
    ex["name_vi"]
        .as_str()
        .filter(|s| !s.is_empty())
        .or(ex["name"].as_str())
        .unwrap_or("Bài tập")
}
pub(super) fn draft_day(raw: &Value, index: u8) -> Value {
    let exercises=raw["exercises"].as_array().into_iter().flatten().map(|x|json!({
        "exerciseId":x["exercise_id"],"sets":x["sets"],"repsMin":x["reps_min"],"repsMax":x["reps_max"],
        "restSeconds":x["rest_seconds"],"notes":x["notes"]
    })).collect::<Vec<_>>();
    json!({"dayOfWeek":index,"name":raw["name"].as_str().unwrap_or("Ngày nghỉ"),
           "isRestDay":raw.is_null()||raw["is_rest_day"]==1,"exercises":exercises})
}
impl Editor {
    pub fn open(source: Value) -> Self {
        let days: Vec<_> = [1, 2, 3, 4, 5, 6, 0u8]
            .into_iter()
            .map(|n| {
                let raw = source["days"]
                    .as_array()
                    .and_then(|xs| xs.iter().find(|d| d["day_of_week"] == n));
                draft_day(raw.unwrap_or(&Value::Null), n)
            })
            .collect();
        let name = if source["source"] == "custom" {
            source["name"].as_str().unwrap_or_default()
        } else {
            "Giáo án cá nhân"
        }
        .to_owned();
        let day = days
            .iter()
            .find(|d| d["isRestDay"] == false)
            .and_then(|d| d["dayOfWeek"].as_u64())
            .unwrap_or(1) as u8;
        Self {
            source,
            name,
            days,
            day,
            error: None,
            replacing: None,
            picker: false,
        }
    }
    fn day_index(&self) -> usize {
        self.days
            .iter()
            .position(|d| d["dayOfWeek"] == self.day)
            .unwrap_or(0)
    }
    pub fn draft(&self) -> Value {
        json!({"name":self.name,"days":self.days})
    }
    pub fn available<'a>(&self, items: &'a Value) -> Vec<&'a Value> {
        let selected = self.days[self.day_index()]["exercises"].as_array();
        items
            .as_array()
            .into_iter()
            .flatten()
            .filter(|ex| {
                ex["category"] != "cardio"
                    && !selected
                        .is_some_and(|xs| xs.iter().any(|row| row["exerciseId"] == ex["id"]))
            })
            .collect()
    }
    pub fn action(&mut self, op: &str, value: &str, items: &Value) {
        match op {
            "editorName" => self.name = value.into(),
            "editorDay" => {
                if let Ok(d) = value.parse::<u8>()
                    && d < 7
                {
                    self.day = d;
                    self.replacing = None;
                }
            }
            "editorMove" => {
                if let Ok(target) = value.parse::<u8>()
                    && target < 7
                    && target != self.day
                {
                    let old = self.day_index();
                    if let Some(new) = self.days.iter().position(|d| d["dayOfWeek"] == target) {
                        self.days.swap(old, new);
                        self.days[old]["dayOfWeek"] = json!(self.day);
                        self.days[new]["dayOfWeek"] = json!(target);
                        self.day = target;
                        self.replacing = None;
                    }
                }
            }
            "editorPick" => {
                self.replacing = (!value.is_empty()).then(|| value.to_owned());
                self.picker = true;
            }
            "editorClosePick" => {
                self.replacing = None;
                self.picker = false;
            }
            "editorSelect" => {
                if !self.picker || !self.available(items).iter().any(|x| x["id"] == value) {
                    return;
                }
                let index = self.day_index();
                let day = &mut self.days[index];
                if let Some(xs) = day["exercises"].as_array_mut() {
                    let (min, max) = default_training_range(value);
                    if let Some(old) = &self.replacing {
                        if let Some(item) =
                            xs.iter_mut().find(|ex| ex["exerciseId"] == old.as_str())
                        {
                            item["exerciseId"] = json!(value);
                            if is_timed_exercise(value) != is_timed_exercise(old) {
                                item["repsMin"] = json!(min);
                                item["repsMax"] = json!(max);
                            }
                            item["notes"] = Value::Null;
                        }
                    } else {
                        xs.push(json!({"exerciseId":value,"sets":3,"repsMin":min,"repsMax":max,"restSeconds":90,"notes":null}));
                    }
                }
                if day["isRestDay"] == true {
                    day["name"] = json!("Buổi tập");
                }
                day["isRestDay"] = json!(false);
                self.picker = false;
                self.replacing = None;
            }
            "editorRemove" => {
                let index = self.day_index();
                let day = &mut self.days[index];
                if let Some(xs) = day["exercises"].as_array_mut() {
                    xs.retain(|ex| ex["exerciseId"] != value);
                    if xs.is_empty() {
                        day["name"] = json!("Ngày nghỉ");
                        day["isRestDay"] = json!(true);
                    }
                }
                self.replacing = None;
            }
            _ => {}
        }
    }
    pub fn view(&self, items: &Value, saving: bool) -> Value {
        let day = &self.days[self.day_index()];
        let exercises = day["exercises"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|e| {
                let id = e["exerciseId"].as_str().unwrap_or_default();
                let mut row = e.clone();
                row["title"] = json!(
                    items
                        .as_array()
                        .and_then(|xs| xs.iter().find(|ex| ex["id"] == id))
                        .map(name)
                        .unwrap_or("Bài tập")
                );
                row["unit"] = json!(if is_timed_exercise(id) {
                    "giây"
                } else {
                    "lần"
                });
                row
            })
            .collect::<Vec<_>>();
        json!({"name":self.name,"days":self.days,"day":self.day,"selected":day,"exercises":exercises,
               "available":!self.available(items).is_empty(),"error":self.error,"saving":saving,"picker":self.picker,"replacing":self.replacing})
    }
}
pub(super) fn same_days(stored: &Value, draft: &Value) -> bool {
    let Some((actual, expected)) = stored.as_array().zip(draft["days"].as_array()) else {
        return false;
    };
    if actual.len() != expected.len() {
        return false;
    }
    for (a, e) in actual.iter().zip(expected) {
        if a["day_of_week"] != e["dayOfWeek"]
            || a["name"] != e["name"]
            || (a["is_rest_day"] == 1) != (e["isRestDay"] == true)
        {
            return false;
        }
        let Some((aa, ee)) = a["exercises"].as_array().zip(e["exercises"].as_array()) else {
            return false;
        };
        if a["is_rest_day"] == 1 {
            if !aa.is_empty() {
                return false;
            }
            continue;
        }
        if aa.len() != ee.len() {
            return false;
        }
        for (existing, item) in aa.iter().zip(ee) {
            let number = |k: &str| item[k].as_f64().unwrap_or(f64::NAN);
            let p = normalize_training_prescription(TrainingPrescription {
                sets: number("sets"),
                reps_min: number("repsMin"),
                reps_max: number("repsMax"),
                rest_seconds: number("restSeconds"),
            });
            if existing["exercise_id"] != item["exerciseId"]
                || existing["notes"] != item["notes"]
                || existing["sets"].as_f64() != Some(p.sets)
                || existing["reps_min"].as_f64() != Some(p.reps_min)
                || existing["reps_max"].as_f64() != Some(p.reps_max)
                || existing["rest_seconds"].as_f64() != Some(p.rest_seconds)
            {
                return false;
            }
        }
    }
    true
}
