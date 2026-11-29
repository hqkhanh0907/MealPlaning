use super::{
    Feature,
    prompt::{CONTRACTS, Context},
};
use crate::{ServiceError, account::trim};
use healthmate_domain::{
    fitness::{TrainingPrescription, normalize_training_prescription},
    nutrition::round_suggested_servings,
    recommendation::{PlannedExercise, TrainingDay, workout_draft_issue},
};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use unicode_normalization::UnicodeNormalization;

fn invalid() -> ServiceError {
    ServiceError::code("groq_invalid_response")
}

fn valid(value: &Value, schema: &Value) -> bool {
    if let Some(alternatives) = schema["anyOf"].as_array() {
        return alternatives.iter().any(|s| valid(value, s));
    }
    if let Some(options) = schema["enum"].as_array() {
        if !options.contains(value) {
            return false;
        }
    }
    let within = |n: f64, min: &str, max: &str| {
        schema[min].as_f64().is_none_or(|v| n >= v) && schema[max].as_f64().is_none_or(|v| n <= v)
    };
    match schema["type"].as_str() {
        Some("object") => value.as_object().is_some_and(|o| {
            let props = schema["properties"]
                .as_object()
                .expect("bundled schema properties");
            schema["required"]
                .as_array()
                .into_iter()
                .flatten()
                .all(|k| k.as_str().is_some_and(|k| o.contains_key(k)))
                && o.iter()
                    .all(|(k, v)| props.get(k).is_some_and(|s| valid(v, s)))
        }),
        Some("array") => value.as_array().is_some_and(|items| {
            within(items.len() as f64, "minItems", "maxItems")
                && items.iter().all(|v| valid(v, &schema["items"]))
        }),
        Some("string") => value
            .as_str()
            .is_some_and(|v| within(v.encode_utf16().count() as f64, "minLength", "maxLength")),
        Some("integer" | "number") => value.as_f64().is_some_and(|n| {
            n.is_finite()
                && (schema["type"] != "integer" || n.fract() == 0.)
                && within(n, "minimum", "maximum")
                && schema["exclusiveMinimum"].as_f64().is_none_or(|m| n > m)
        }),
        Some("boolean") => value.is_boolean(),
        Some("null") => value.is_null(),
        _ => false,
    }
}
fn trim_fields(v: &mut Value, fields: &[&str]) {
    for k in fields {
        if let Some(text) = v[*k].as_str() {
            v[*k] = trim(text).into();
        }
    }
}

pub(super) fn parsed(feature: Feature, text: &str) -> Result<Value, ServiceError> {
    let mut v: Value = serde_json::from_str(text).map_err(|_| invalid())?;
    let schema = &CONTRACTS[feature.name()]["schema"];
    match feature {
        Feature::IngredientLookup | Feature::DishAutofill => {
            if let Some(obj) = v.as_object_mut() {
                obj.retain(|k, _| schema["properties"].get(k).is_some());
            }
        }
        Feature::FoodPhotoAnalysis => {
            if let Some(items) = v["items"].as_array_mut() {
                for item in items {
                    trim_fields(item, &["name"]);
                }
            }
        }
        Feature::DailyInsight => trim_fields(&mut v, &["title", "body", "action"]),
        _ => {}
    }
    if !valid(&v, schema) {
        return Err(invalid());
    }
    if feature == Feature::TrainingPlan
        && v["days"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|d| d["exercises"].as_array().unwrap())
            .any(|e| n(e, "reps_min") > n(e, "reps_max"))
    {
        return Err(invalid());
    }
    Ok(v)
}

fn norm(s: &str) -> String {
    s.nfd()
        .filter(|c| !('\u{0300}'..='\u{036f}').contains(c))
        .map(|c| if c == 'đ' || c == 'Đ' { 'd' } else { c })
        .collect::<String>()
        .to_lowercase()
}
fn clean(s: &str) -> String {
    trim(s)
        .split(|c: char| trim(&c.to_string()).is_empty())
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}
fn category(raw: &str) -> String {
    let folded = norm(trim(raw));
    let cats = CONTRACTS["categories"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(Value::as_str);
    if folded.is_empty() {
        return "Khác".into();
    }
    cats.clone()
        .find(|s| norm(s) == folded)
        .or_else(|| {
            cats.into_iter().find(|s| {
                let cat = norm(s);
                cat.contains(&folded) || folded.contains(&cat)
            })
        })
        .unwrap_or("Khác")
        .into()
}
pub(super) fn match_name(name: &str) -> String {
    clean(&norm(name))
}
fn near(a: &str, b: &str) -> Option<usize> {
    let left: Vec<_> = match_name(a).encode_utf16().collect();
    let right: Vec<_> = match_name(b).encode_utf16().collect();
    let threshold = match left.len().min(right.len()) {
        0..=3 => 0,
        4..=9 => 1,
        _ => 2,
    };
    if left.len().abs_diff(right.len()) > threshold {
        return None;
    }
    let mut row: Vec<usize> = (0..=right.len()).collect();
    for (i, x) in left.iter().enumerate() {
        let mut diagonal = row[0];
        row[0] = i + 1;
        for (j, y) in right.iter().enumerate() {
            let previous = row[j + 1];
            row[j + 1] = (previous + 1)
                .min(row[j] + 1)
                .min(diagonal + usize::from(x != y));
            diagonal = previous;
        }
        if row.iter().min().copied().unwrap_or(0) > threshold {
            return None;
        }
    }
    row.last().copied().filter(|v| *v <= threshold)
}
fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().expect("validated AI string")
}
fn n(v: &Value, k: &str) -> f64 {
    v[k].as_f64().expect("validated AI number")
}
fn optional_str(v: &Value) -> Value {
    v.as_str()
        .map(trim)
        .filter(|s| !s.is_empty())
        .map_or(Value::Null, Value::from)
}

pub(super) fn project(
    feature: Feature,
    raw: Value,
    input: &Value,
    ctx: &Context,
) -> Result<Value, ServiceError> {
    match feature {
        Feature::DailyInsight => Ok(raw),
        Feature::IngredientLookup => {
            let mut result = raw.clone();
            result["name"] = clean(s(&raw, "name")).into();
            result["category"] = category(s(&raw, "category")).into();
            result["raw"] = raw;
            Ok(result)
        }
        Feature::FoodPhotoAnalysis => {
            let items = raw["items"].as_array().unwrap();
            if items.is_empty() {
                return Err(ServiceError::code("no_food_recognized"));
            }
            let items=items.iter().map(|v|json!({"name":v["name"],"estimatedGrams":v["estimated_grams"],"calories":v["calories"],"protein":v["protein"],"carbs":v["carbs"],
                "fat":v["fat"],"fiber":v["fiber"],"confidence":v["confidence"],"warning":optional_str(&v["warning"])})).collect::<Vec<_>>();
            Ok(
                json!({"overallConfidence":raw["overall_confidence"],"imageQualityWarning":optional_str(&raw["image_quality_warning"]),"items":items}),
            )
        }
        Feature::DishAutofill => {
            let db = input["dbIngredients"]
                .as_array()
                .map(Vec::as_slice)
                .unwrap_or(&[]);
            let mut result = Vec::new();
            for v in raw["ingredients"].as_array().unwrap() {
                let name = clean(s(v, "name"));
                let mut pending = json!({"name":name,"gramWeight":v["gram_weight"],"category":category(s(v,"category")),"caloriesPer100g":v["calories_per_100g"],
                    "proteinPer100g":v["protein_per_100g"],"carbsPer100g":v["carbs_per_100g"],"fatPer100g":v["fat_per_100g"],
                    "fiberPer100g":v["fiber_per_100g"],"confidence":v["confidence"]});
                let best = db
                    .iter()
                    .filter_map(|i| {
                        Some((
                            near(&name, i["name"].as_str()?)?,
                            i["name"].as_str()?,
                            i["id"].as_str()?,
                        ))
                    })
                    .min_by_key(|(d, _, _)| *d);
                result.push(match best{
                    None=>{pending["kind"]="new".into();pending}
                    Some((0,n,id))=>json!({"kind":"existing","name":n,"gramWeight":v["gram_weight"],"matchedIngredientId":id,"confidence":v["confidence"]}),
                    Some((d,n,id))=>json!({"kind":"fuzzyConfirm","name":name,"gramWeight":v["gram_weight"],"suggestedMatchId":id,"suggestedMatchName":n,"distance":d,"pendingNew":pending})
                });
            }
            let dish = input
                .as_str()
                .or_else(|| input["dishName"].as_str())
                .unwrap_or_default();
            Ok(json!({"dishName":trim(dish),"rows":result,"raw":raw}))
        }
        Feature::MealPlanDay | Feature::MenuSuggestion => {
            let menu = feature == Feature::MenuSuggestion;
            let mut energy = 0.0;
            let mut rows = Vec::new();
            let dishes: HashMap<_, _> = ctx
                .candidates
                .iter()
                .filter_map(|v| v["id"].as_str().map(|id| (id, v)))
                .collect();
            for item in raw[if menu { "suggestions" } else { "items" }]
                .as_array()
                .unwrap()
            {
                let id = s(item, "dish_id");
                let Some(dish) = dishes.get(id) else { continue };
                let servings = round_suggested_servings(n(item, "servings"));
                energy += dish["total_calories"].as_f64().unwrap_or(f64::NAN) * servings;
                let mut row =
                    json!({"dishId":id,"servings":servings,"reason":trim(s(item,"reason"))});
                if menu {
                    row["dishName"] = dish["name"].clone();
                } else {
                    row["mealType"] = item["meal_type"].clone();
                }
                rows.push(row);
            }
            if rows.is_empty() {
                return Err(ServiceError::code("no_usable_dishes"));
            }
            if ctx
                .remaining_energy
                .is_some_and(|limit| !energy.is_finite() || energy > limit + 1e-8)
            {
                return Err(ServiceError::code("meal_budget_exceeded"));
            }
            Ok(Value::Array(rows))
        }
        Feature::TrainingPlan => training(&raw, ctx),
    }
}

fn training(raw: &Value, ctx: &Context) -> Result<Value, ServiceError> {
    let allowed: HashSet<_> = ctx
        .candidates
        .iter()
        .filter_map(|e| e["id"].as_str())
        .collect();
    let mut days = Vec::new();
    for d in raw["days"].as_array().unwrap() {
        let mut exercises = Vec::new();
        for e in d["exercises"].as_array().unwrap() {
            let id = s(e, "exercise_id");
            if !allowed.contains(id) {
                if ctx.preferences.is_some() {
                    return Err(ServiceError::code("unknown_training_exercise"));
                }
                continue;
            }
            exercises.push(PlannedExercise {
                exercise_id: id.into(),
                prescription: normalize_training_prescription(TrainingPrescription {
                    sets: n(e, "sets"),
                    reps_min: n(e, "reps_min"),
                    reps_max: n(e, "reps_max"),
                    rest_seconds: n(e, "rest_seconds"),
                }),
                notes: optional_str(&e["notes"]).as_str().map(str::to_owned),
            });
        }
        days.push(TrainingDay {
            day_of_week: n(d, "day_of_week") as u8,
            name: trim(s(d, "name")).into(),
            is_rest_day: d["is_rest_day"].as_bool().unwrap(),
            exercises,
        });
    }
    let count = days
        .iter()
        .filter(|d| !d.is_rest_day && !d.exercises.is_empty())
        .count();
    if count < 2 {
        return Err(ServiceError::code("too_few_training_days"));
    }
    if days
        .iter()
        .map(|d| d.day_of_week)
        .collect::<HashSet<_>>()
        .len()
        != 7
        || days.iter().any(|d| {
            d.is_rest_day != d.exercises.is_empty()
                || d.exercises
                    .iter()
                    .map(|e| &e.exercise_id)
                    .collect::<HashSet<_>>()
                    .len()
                    != d.exercises.len()
        })
    {
        return Err(ServiceError::code("duplicate_training_day_or_exercise"));
    }
    if let Some(explanation) = ctx
        .preferences
        .as_ref()
        .and_then(|p| workout_draft_issue(p, &days))
    {
        return Err(ServiceError {
            status: 0,
            code: "training_draft_issue".into(),
            field: explanation,
        });
    }
    Ok(
        json!({"name":trim(s(raw,"name")),"description":trim(s(raw,"description")),"frequency":count,
        "rationale":trim(s(raw,"rationale")),"days":days}),
    )
}
