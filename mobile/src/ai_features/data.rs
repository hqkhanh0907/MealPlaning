use super::AiRoute;
use healthmate_domain::dates::{age_on_date, parse_local_date};
use healthmate_store::{Error, Result, calendar, fitness, meals, profile};
use rusqlite::Connection;
use serde_json::{Value, json};
use std::collections::HashSet;

pub(super) const NUTRIENTS: [&str; 5] = ["calories", "protein", "carbs", "fat", "fiber"];
pub(super) fn invalid(msg: &str) -> Error {
    Error::InvalidInput(msg.into())
}
pub(super) fn value<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or_default()
}
pub(super) fn meal_label(id: &str) -> &str {
    match id {
        "breakfast" => "Bữa sáng",
        "lunch" => "Bữa trưa",
        "dinner" => "Bữa tối",
        "snack" => "Bữa phụ",
        _ => "Bữa ăn",
    }
}
pub(super) fn targets(profile: &Value) -> Value {
    json!({"calories":profile["target_calories"].as_f64().unwrap_or(0.),"protein":profile["target_protein"].as_f64().unwrap_or(0.),
        "carbs":profile["target_carbs"].as_f64().unwrap_or(0.),"fat":profile["target_fat"].as_f64().unwrap_or(0.),"fiber":25})
}

fn summary(day: Option<&Value>) -> (Value, Value, Vec<String>, Vec<Value>) {
    let zero = json!({"calories":0.,"protein":0.,"carbs":0.,"fat":0.,"fiber":0.});
    let mut all = zero.clone();
    let mut logged = zero;
    let mut meals = vec![];
    let mut snapshots = vec![];
    for slot in day
        .and_then(|d| d["meal_slots"].as_array())
        .into_iter()
        .flatten()
    {
        for row in slot["planned_dishes"].as_array().into_iter().flatten() {
            let done = row["is_completed"].as_i64() == Some(1);
            if done {
                let meal = value(slot, "meal_type").to_owned();
                if !meals.contains(&meal) {
                    meals.push(meal.clone());
                }
                let mut frozen =
                    json!({"id":row["id"],"mealType":meal,"completedAt":row["completed_at"]});
                for key in NUTRIENTS {
                    frozen[key] = row[key].clone();
                }
                snapshots.push(frozen);
            }
            for key in NUTRIENTS {
                all[key] = (all[key].as_f64().unwrap_or(0.)
                    + row[format!("effective_{key}")].as_f64().unwrap_or(0.))
                .into();
                if done {
                    logged[key] = match (logged[key].as_f64(), row[key].as_f64()) {
                        (Some(a), Some(b)) => (a + b).into(),
                        _ => Value::Null,
                    };
                }
            }
        }
    }
    (all, logged, meals, snapshots)
}

#[derive(Clone, Default)]
pub(super) struct Inputs {
    pub name: String,
    pub date: String,
    pub meal: String,
    pub training: Option<Value>,
}

pub(super) struct Prepared {
    pub input: Value,
    pub basis: Value,
}

pub(super) fn meal_basis(db: &Connection, date: &str) -> Result<Value> {
    let who = profile::get(db)?.unwrap_or(Value::Null);
    let day = meals::day(db, date)?;
    let (_, _, _, rows) = summary(day.as_ref());
    Ok(json!({"loggedRows":rows,"targets":targets(&who)}))
}

pub(super) fn prepare(db: &mut Connection, route: AiRoute, p: &Inputs) -> Result<Prepared> {
    let mut basis = Value::Null;
    let input = match route {
        AiRoute::IngredientLookup => json!({"name":p.name}),
        AiRoute::DishAutofill => {
            let items = meals::ingredients(db, "")?
                .into_iter()
                .map(|v| json!({"id":v["id"],"name":v["name"]}))
                .collect::<Vec<_>>();
            json!({"dishName":p.name,"dbIngredients":items})
        }
        AiRoute::DayPlan | AiRoute::MealSuggestions | AiRoute::Insight => {
            let who = profile::get(db)?.unwrap_or(Value::Null);
            let day = meals::day(db, &p.date)?;
            let (all, logged, logged_meals, frozen) = summary(day.as_ref());
            let target = targets(&who);
            match route {
                AiRoute::DayPlan => {
                    basis = json!({"loggedRows":frozen,"targets":target});
                    json!({"date":p.date,"targets":target,"logged":logged,"loggedMeals":logged_meals,"dishes":meals::dishes(db,"")?})
                }
                AiRoute::MealSuggestions => {
                    json!({"date":p.date,"mealType":p.meal,"targets":target,"currentTotals":all,"dishes":meals::dishes(db,"")?})
                }
                _ => {
                    let progress = fitness::progress_summary(db, &p.date)?;
                    let logged = Value::Object(
                        NUTRIENTS
                            .into_iter()
                            .map(|key| (key.into(), json!(logged[key].as_f64().unwrap_or(0.))))
                            .collect(),
                    );
                    let input = json!({"date":p.date,"level":who["fitness_level"].as_str().unwrap_or("beginner"),"targets":target,"totals":all,"logged":logged,
                        "workoutVolumeKg":progress.current_week_volume,"workoutStreakWeeks":progress.workout_streak_weeks});
                    basis = input.clone();
                    input
                }
            }
        }
        AiRoute::Training => {
            let profile = profile::get(db)?.ok_or_else(|| invalid("Cần hồ sơ để soạn giáo án."))?;
            let mut pref = p
                .training
                .clone()
                .ok_or_else(|| invalid("Chọn lịch, dụng cụ và động tác cần tránh."))?;
            let date = parse_local_date(&p.date).ok_or_else(|| invalid("Ngày không hợp lệ."))?;
            pref["age"] = json!(age_on_date(profile["birth_date"].as_str(), date));
            let active = fitness::active_plan(db)?.unwrap_or(Value::Null);
            basis = active["id"].clone();
            let progress = fitness::progress_summary(db, &p.date)?;
            fitness::ensure_seed_exercises(db)?;
            json!({"profile":profile,"progress":progress,"preferences":pref,"exercises":fitness::list_exercises(db,None,None,1000)?})
        }
        AiRoute::Photo => return Err(invalid("Chọn ảnh bữa ăn trước khi phân tích.")),
    };
    Ok(Prepared { input, basis })
}

pub(super) fn replace_day(
    db: &mut Connection,
    date: &str,
    basis: &Value,
    proposed: &Value,
) -> Result<()> {
    let items = proposed
        .as_array()
        .ok_or_else(|| invalid("Danh sách món chưa hợp lệ."))?
        .iter()
        .map(|r| {
            Ok(calendar::Item {
                meal_type: value(r, "mealType").into(),
                dish_id: value(r, "dishId").into(),
                servings: r["servings"]
                    .as_f64()
                    .ok_or_else(|| invalid("Khẩu phần không hợp lệ."))?,
            })
        })
        .collect::<Result<Vec<_>>>()?;
    if items.is_empty() {
        return Err(invalid(
            "Đã đạt mục tiêu đang áp dụng. Lịch ăn hiện tại được giữ nguyên.",
        ));
    }
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    if &meal_basis(&tx, date)? != basis {
        return Err(invalid(
            "Ngày, mục tiêu hoặc bữa đã ghi đã thay đổi. Hãy tạo lại gợi ý.",
        ));
    }
    calendar::replace_plan_in(&tx, date, &items)?;
    tx.commit()?;
    Ok(())
}

pub(super) fn training_input(
    days: &[u8],
    minutes: &str,
    frequency: &str,
    gear: &[String],
    avoid: Option<&[String]>,
    familiar: bool,
) -> Result<Value> {
    let count = days.iter().collect::<HashSet<_>>().len();
    if count < 2 || count != days.len() || days.iter().any(|&d| d > 6) {
        return Err(invalid("Chọn ít nhất hai ngày tập khác nhau."));
    }
    let mins = minutes
        .trim()
        .parse::<i32>()
        .ok()
        .filter(|n| *n > 0)
        .ok_or_else(|| invalid("Nhập thời gian tập hợp lệ."))?;
    let freq = if frequency.trim().is_empty() {
        None
    } else {
        Some(
            frequency
                .trim()
                .parse::<i32>()
                .ok()
                .filter(|v| (2..=6).contains(v) && *v <= count as i32)
                .ok_or_else(|| invalid("Số buổi phải phù hợp với lịch đã chọn."))?,
        )
    };
    let avoid = avoid.ok_or_else(|| invalid("Xác nhận động tác cần tránh trước khi soạn."))?;
    Ok(
        json!({"weekdays":days,"minutes":mins,"frequency":freq,"avoid":avoid,"equipment":gear,"familiarVolume":familiar}),
    )
}
