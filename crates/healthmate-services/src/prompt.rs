use super::Feature;
use crate::{ServiceError, account::trim};
use healthmate_domain::fitness::is_timed_exercise;
use healthmate_domain::recommendation::{
    Avoid, WorkoutPreferences, expand_equipment, workout_exercise_usable,
};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

pub(super) static CONTRACTS: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../resources/ai-contracts.json"))
        .expect("bundled AI contracts")
});
pub(super) const NUTRIENTS: [&str; 5] = ["calories", "protein", "carbs", "fat", "fiber"];
pub(super) fn bad() -> ServiceError {
    ServiceError::code("groq_invalid_request")
}
pub(super) fn numeric(v: &Value, k: &str) -> Result<f64, ServiceError> {
    v[k].as_f64().ok_or_else(bad)
}
pub(super) fn word<'a>(v: &'a Value, k: &str) -> Result<&'a str, ServiceError> {
    v[k].as_str().ok_or_else(bad)
}
pub(super) fn round(v: f64) -> f64 {
    let floor = v.floor();
    if v - floor >= 0.5 { floor + 1.0 } else { floor }
}
fn num(v: f64) -> String {
    ryu_js::Buffer::new().format_finite(v).to_owned()
}
fn vi_number(value: f64) -> String {
    let rendered = value.abs().to_string();
    let (integer, fraction) = rendered.split_once('.').unwrap_or((&rendered, ""));
    let mut digits = integer
        .bytes()
        .chain(fraction.bytes().chain(std::iter::repeat(b'0')).take(2))
        .map(|d| d - b'0')
        .collect::<Vec<_>>();
    if fraction.as_bytes().get(2).is_some_and(|n| *n >= b'5') {
        let mut carry = true;
        for d in digits.iter_mut().rev() {
            if *d < 9 {
                *d += 1;
                carry = false;
                break;
            }
            *d = 0;
        }
        if carry {
            digits.insert(0, 1);
        }
    }
    let whole = digits.len() - 2;
    let mut out = String::new();
    if value.is_sign_negative() {
        out.push('-');
    }
    for (i, d) in digits[..whole].iter().enumerate() {
        if i != 0 && (whole - i) % 3 == 0 {
            out.push('.');
        }
        out.push(char::from(b'0' + *d));
    }
    if digits[whole] != 0 || digits[whole + 1] != 0 {
        out.push(',');
        out.push(char::from(b'0' + digits[whole]));
        if digits[whole + 1] != 0 {
            out.push(char::from(b'0' + digits[whole + 1]));
        }
    }
    out
}
fn fixed2(v: f64) -> f64 {
    if v == 0.0 || v >= 1e21 {
        return v;
    }
    let bits = v.to_bits();
    let mut mantissa = (bits & ((1_u64 << 52) - 1)) as u128;
    let exponent = ((bits >> 52) & 2047) as i32;
    if exponent != 0 {
        mantissa += 1_u128 << 52;
    }
    let e = exponent.max(1) - 1023 - 52;
    if e >= 0 {
        return v;
    }
    let shift = (-e) as u32;
    if shift >= 128 {
        return 0.0;
    }
    let rounded = ((mantissa * 100) + (1u128 << (shift - 1))) >> shift;
    rounded as f64 / 100.0
}

pub(super) struct Context {
    pub prompt: String,
    pub candidates: Vec<Value>,
    pub preferences: Option<WorkoutPreferences>,
    pub remaining_energy: Option<f64>,
    pub shortcut: bool,
}
fn catalog(dishes: &[Value]) -> Result<String, ServiceError> {
    if dishes.is_empty() {
        return Ok("- Không có món.".into());
    }
    dishes.iter().map(|d|Ok(format!("- id={}; name=\"{}\"; meal_tag={}; kcal={}; Protein={}g; Carbs={}g; Fat={}g; Fiber={}g",
        word(d,"id")?,word(d,"name")?,d["meal_tag"].as_str().unwrap_or("any"),
        num(round(numeric(d,"total_calories")?)),num(round(numeric(d,"total_protein")?)), num(round(numeric(d,"total_carbs")?)),num(round(numeric(d,"total_fat")?)),num(round(numeric(d,"total_fiber")?))
    ))).collect::<Result<Vec<_>,_>>().map(|rows|rows.join("\n"))
}
fn rows<'a>(v: &'a Value, key: &str) -> Result<&'a [Value], ServiceError> {
    v[key].as_array().map(Vec::as_slice).ok_or_else(bad)
}
fn render(t: &str, fields: &HashMap<&str, String>) -> Result<String, ServiceError> {
    let mut s = t;
    let mut out = String::new();
    while let Some((before, rest)) = s.split_once("{{") {
        let (name, tail) = rest.split_once("}}").ok_or_else(bad)?;
        out.push_str(before);
        out.push_str(fields.get(name).ok_or_else(bad)?);
        s = tail;
    }
    out.push_str(s);
    Ok(out)
}

pub(super) fn prepare(feature: Feature, input: &Value) -> Result<Context, ServiceError> {
    let mut fields = HashMap::new();
    let mut ctx = Context {
        prompt: String::new(),
        candidates: Vec::new(),
        preferences: None,
        remaining_energy: None,
        shortcut: false,
    };
    match feature {
        Feature::IngredientLookup | Feature::DishAutofill => {
            let s = input
                .as_str()
                .or_else(|| {
                    input[if feature == Feature::DishAutofill {
                        "dishName"
                    } else {
                        "name"
                    }]
                    .as_str()
                })
                .ok_or_else(bad)?;
            fields.insert("name", trim(s).into());
        }
        Feature::FoodPhotoAnalysis => {
            let s = input
                .get("mealContext")
                .and_then(Value::as_str)
                .unwrap_or("meal");
            fields.insert(
                "mealContext",
                if s.is_empty() { "không rõ" } else { s }.into(),
            );
        }
        Feature::MenuSuggestion | Feature::MealPlanDay => {
            ctx.candidates = rows(input, "dishes")?.iter().take(80).cloned().collect();
            if ctx.candidates.is_empty() {
                return Err(ServiceError::code("no_dishes"));
            }
            fields.insert("date", word(input, "date")?.into());
            fields.insert("catalog", catalog(&ctx.candidates)?);
            if feature == Feature::MenuSuggestion {
                fields.insert(
                    "mealLabel",
                    word(&CONTRACTS["mealLabels"], word(input, "mealType")?)?.to_lowercase(),
                );
                for (key, title, unit, absent) in [
                    (
                        "calories",
                        "Calories",
                        " kcal",
                        "- Chưa đặt mục tiêu năng lượng.",
                    ),
                    ("protein", "Protein", "g", "- Chưa đặt mục tiêu protein."),
                ] {
                    let target = numeric(&input["targets"], key)?;
                    fields.insert(
                        key,
                        if target > 0. {
                            format!(
                                "- {title} còn lại: {}{unit}",
                                num(round(
                                    (target - numeric(&input["currentTotals"], key)?).max(0.)
                                ))
                            )
                        } else {
                            absent.into()
                        },
                    );
                }
            } else {
                let logged = rows(input, "loggedMeals")?
                    .iter()
                    .map(|v| v.as_str().ok_or_else(bad))
                    .collect::<Result<Vec<_>, _>>()?
                    .join(", ");
                fields.insert(
                    "loggedMeals",
                    if logged.is_empty() {
                        "chưa có".into()
                    } else {
                        logged
                    },
                );
                let mut budget = Vec::new();
                let mut target_count = 0;
                let mut all_met = true;
                for key in NUTRIENTS {
                    let target = numeric(&input["targets"], key)?;
                    let consumed = input["logged"][key].as_f64();
                    let label = format!("{}{}", key[..1].to_uppercase(), &key[1..]);
                    let line = if target <= 0. {
                        format!("- {label}: chưa đặt")
                    } else {
                        target_count += 1;
                        if key == "calories" {
                            ctx.remaining_energy = Some(
                                target
                                    - consumed.ok_or_else(|| {
                                        ServiceError::code("missing_logged_energy")
                                    })?,
                            );
                        }
                        match consumed {
                            None => {
                                all_met = false;
                                format!(
                                    "- {label}: thiếu số liệu đã ăn, không ước đoán phần còn lại"
                                )
                            }
                            Some(logged) => {
                                let left = (target - logged).max(0.);
                                all_met &= logged >= target;
                                let unit = if key == "calories" { "kcal" } else { "g" };
                                format!(
                                    "- {label}: {} {unit}{}",
                                    num(fixed2(left)),
                                    if left == 0. { " (đã đạt)" } else { "" }
                                )
                            }
                        }
                    };
                    budget.push(line);
                }
                ctx.shortcut =
                    ctx.remaining_energy.is_some_and(|v| v <= 0.) || (target_count > 0 && all_met);
                fields.insert("budget", budget.join("\n"));
            }
        }
        Feature::DailyInsight => {
            fields.insert("date", word(input, "date")?.into());
            fields.insert("level", word(input, "level")?.into());
            let mut lines = Vec::new();
            for key in NUTRIENTS {
                let unit = if key == "calories" { "kcal" } else { "g" };
                let target = numeric(&input["targets"], key)?;
                let target = if target > 0. {
                    format!("{} {unit}", num(round(target)))
                } else {
                    "chưa đặt".into()
                };
                lines.push(format!(
                    "{key}: đã ăn {} {unit}, theo lịch {} {unit}, mục tiêu {target}.",
                    num(round(numeric(&input["logged"], key)?)),
                    num(round(numeric(&input["totals"], key)?))
                ));
            }
            fields.insert("nutrition", lines.join("\n"));
            fields.insert("volume", vi_number(numeric(input, "workoutVolumeKg")?));
            fields.insert("streak", num(numeric(input, "workoutStreakWeeks")?));
        }
        Feature::TrainingPlan => {
            let available = rows(input, "exercises")?;
            let mut schedule = String::new();
            if !input["preferences"].is_null() {
                let pref: WorkoutPreferences = serde_json::from_value(input["preferences"].clone())
                    .map_err(|_| ServiceError::code("invalid_workout_preferences"))?;
                if pref.age.is_none_or(|v| v < 18.)
                    || pref.equipment.is_none()
                    || pref.weekdays.len() < 2
                {
                    return Err(ServiceError::code("invalid_workout_preferences"));
                }
                let Some(Avoid::Movements(avoided)) = &pref.avoid else {
                    return Err(ServiceError::code("invalid_workout_preferences"));
                };
                let gear = expand_equipment(pref.equipment.as_ref().unwrap());
                let avoid: HashSet<_> = avoided.iter().map(String::as_str).collect();
                ctx.candidates = available
                    .iter()
                    .filter(|e| {
                        e["id"]
                            .as_str()
                            .is_some_and(|id| workout_exercise_usable(id, &gear, &avoid))
                    })
                    .take(80)
                    .cloned()
                    .collect();
                schedule = format!(
                    "\nNgày rảnh (0 là Chủ nhật): {}\nThời gian tối đa mỗi buổi: {} phút.",
                    pref.weekdays
                        .iter()
                        .map(|n| num(*n))
                        .collect::<Vec<_>>()
                        .join(", "),
                    num(pref.minutes)
                );
                if let Some(freq) = pref.frequency.filter(|n| *n != 0.) {
                    schedule.push_str(&format!("\nSố buổi mong muốn: {}", num(freq)));
                }
                ctx.preferences = Some(pref);
            } else {
                ctx.candidates = available.iter().take(80).cloned().collect();
            }
            if ctx.candidates.is_empty() {
                return Err(ServiceError::code("no_exercises"));
            }
            fields.insert(
                "level",
                input["profile"]["fitness_level"]
                    .as_str()
                    .unwrap_or("beginner")
                    .into(),
            );
            fields.insert(
                "volume",
                vi_number(
                    input["progress"]["currentWeekVolume"]
                        .as_f64()
                        .unwrap_or(0.),
                ),
            );
            fields.insert(
                "streak",
                num(input["progress"]["workoutStreakWeeks"]
                    .as_f64()
                    .unwrap_or(0.)),
            );
            fields.insert("schedule", schedule);
            let mut lines = Vec::new();
            for e in &ctx.candidates {
                let id = word(e, "id")?;
                let name = e["name_vi"]
                    .as_str()
                    .filter(|n| !n.is_empty())
                    .or_else(|| e["name"].as_str())
                    .ok_or_else(bad)?;
                lines.push(format!(
                    "- id={id}; name=\"{name}\"; muscle={}; category={}; equipment={}; unit={}",
                    word(e, "muscle_group")?,
                    word(e, "category")?,
                    e["equipment"].as_str().unwrap_or("unknown"),
                    if is_timed_exercise(id) {
                        "seconds"
                    } else {
                        "repetitions"
                    }
                ));
            }
            fields.insert("catalog", lines.join("\n"));
        }
    }
    ctx.prompt = render(
        CONTRACTS[feature.name()]["template"]
            .as_str()
            .expect("prompt template"),
        &fields,
    )?;
    Ok(ctx)
}

pub(super) fn messages(
    feature: Feature,
    ctx: &Context,
    input: &Value,
) -> Result<Value, ServiceError> {
    if feature == Feature::FoodPhotoAnalysis {
        let image = &input["image"];
        let mime = word(image, "mimeType")?;
        let data = word(image, "data")?;
        if !matches!(mime, "image/png" | "image/jpeg" | "image/webp")
            || data.is_empty()
            || data.len() > 8 * 1024 * 1024
        {
            return Err(bad());
        }
        return Ok(
            json!([{"role":"user","content":[{"type":"text","text":ctx.prompt},{"type":"image_url","image_url":{"url":format!("data:{mime};base64,{data}")}}]}]),
        );
    }
    Ok(
        json!([{"role":"system","content":CONTRACTS[feature.name()]["system"]},{"role":"user","content":ctx.prompt}]),
    )
}
