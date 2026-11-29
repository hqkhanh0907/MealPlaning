use super::{
    Review,
    data::{invalid, replace_day, value},
};
use healthmate_domain::recommendation::TrainingDay;
use healthmate_store::{Result, fitness, management, meals, photo};
use rusqlite::{Connection, TransactionBehavior, params};
use serde_json::{Value, json};
use std::collections::HashSet;

pub(super) enum Apply {
    Ingredient {
        existing: Option<String>,
        form: Value,
    },
    Dish {
        name: String,
        parts: Vec<DishChoice>,
    },
    Plan,
    Suggestion(usize),
    Training,
    Photo(Vec<photo::PhotoPortion>),
}
pub(super) struct DishChoice {
    pub index: usize,
    pub grams: f64,
    pub how: Choice,
}
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Choice {
    Original,
    New,
    Matched,
}

pub(super) fn save(db: &mut Connection, review: &Review, action: Apply) -> Result<()> {
    let v = &review.proposal.value;
    match action {
        Apply::Ingredient { existing, mut form } => {
            form["source"] = "ai".into();
            management::save_ingredient(db, existing.as_deref(), &form)?;
        }
        Apply::Dish { name, parts } => {
            save_recipe(db, v, &name, &parts)?;
        }
        Apply::Plan => replace_day(db, &review.date, &review.basis, v)?,
        Apply::Suggestion(i) => {
            let entry = v
                .as_array()
                .and_then(|rows| rows.get(i))
                .ok_or_else(|| invalid("Chọn món cần thêm."))?;
            meals::plan(
                db,
                &review.date,
                &review.meal,
                value(entry, "dishId"),
                entry["servings"].as_f64().unwrap_or(0.),
            )?;
        }
        Apply::Training => {
            let days: Vec<TrainingDay> = serde_json::from_value(v["days"].clone())?;
            fitness::create_ai_plan(
                db,
                value(v, "name"),
                value(v, "description"),
                &days,
                fitness::ExpectedActive::Exact(review.basis.as_str()),
            )?;
        }
        Apply::Photo(parts) => {
            let id = review
                .photo_id
                .as_deref()
                .ok_or_else(|| invalid("Thiếu ảnh đã chọn."))?;
            photo::log(db, id, &review.date, &review.meal, &parts)?;
        }
    }
    Ok(())
}

pub(super) fn save_recipe(
    db: &mut Connection,
    review: &Value,
    name: &str,
    choices: &[DishChoice],
) -> Result<String> {
    let rows = review["rows"]
        .as_array()
        .ok_or_else(|| invalid("Không có nguyên liệu."))?;
    if choices.is_empty() {
        return Err(invalid("Giữ lại ít nhất một nguyên liệu."));
    }
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let mut used = HashSet::new();
    let mut parts = Vec::new();
    for choice in choices {
        if !used.insert(choice.index)
            || !choice.grams.is_finite()
            || choice.grams <= 0.
            || choice.grams > 10_000.
        {
            return Err(invalid(
                "Lượng nguyên liệu phải lớn hơn 0 và tối đa 10.000 g.",
            ));
        }
        let row = rows
            .get(choice.index)
            .ok_or_else(|| invalid("Nguyên liệu đã thay đổi."))?;
        let id = match (value(row, "kind"), choice.how) {
            ("existing", _) => value(row, "matchedIngredientId").to_owned(),
            ("fuzzyConfirm", Choice::Matched) => value(row, "suggestedMatchId").to_owned(),
            ("new", _) | ("fuzzyConfirm", Choice::New) => {
                let new = if row["kind"] == "new" {
                    row
                } else {
                    &row["pendingNew"]
                };
                let mut item = json!({"name":new["name"],"category":new["category"],"source":"ai"});
                for (k, n) in [
                    ("calories", "caloriesPer100g"),
                    ("protein", "proteinPer100g"),
                    ("carbs", "carbsPer100g"),
                    ("fat", "fatPer100g"),
                    ("fiber", "fiberPer100g"),
                ] {
                    item[k] = new[n].clone();
                }
                let normalized =
                    healthmate_services::ai::ingredient_match_name(value(&item, "name"));
                let existing = meals::ingredients(&tx, "")?.into_iter().find(|x| {
                    healthmate_services::ai::ingredient_match_name(value(x, "name")) == normalized
                });
                match existing {
                    Some(row) => value(&row, "id").to_owned(),
                    None => management::save_ingredient(&tx, None, &item)?,
                }
            }
            _ => {
                return Err(invalid(
                    "Chọn dùng nguyên liệu có sẵn hoặc tạo nguyên liệu mới.",
                ));
            }
        };
        if !tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM ingredient WHERE id=?1)",
            params![id],
            |r| r.get::<_, bool>(0),
        )? {
            return Err(invalid("Một nguyên liệu đã bị xóa. Hãy tạo lại gợi ý."));
        }
        if let Some(part) = parts
            .iter_mut()
            .find(|p: &&mut management::Portion| p.ingredient_id == id)
        {
            part.gram_weight += choice.grams;
        } else {
            parts.push(management::Portion {
                ingredient_id: id,
                gram_weight: choice.grams,
            });
        }
    }
    let id = management::save_dish_in(
        &tx,
        None,
        &json!({"name":name.trim(),"servings":1,"type":"ai_autofill","source":"ai"}),
        &parts,
    )?;
    tx.commit()?;
    Ok(id)
}
