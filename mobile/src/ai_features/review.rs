use super::{
    AiRoute, Review,
    apply::{Apply, Choice, DishChoice},
    commit,
    data::{NUTRIENTS, meal_label, value},
};
use crate::ui::{Ui, action, field, format_number, primary};
use day::prelude::*;
use healthmate_domain::nutrition::{portion_nutrition, valid_photo_grams};
use healthmate_store::{
    meals,
    photo::{FoodItem, PhotoPortion},
};
use serde_json::{Value, json};
use std::sync::Arc;

fn number(s: &str) -> Option<f64> {
    s.trim()
        .replace(',', ".")
        .parse::<f64>()
        .ok()
        .filter(|x| x.is_finite())
}
fn confidence(value: &str) -> &str {
    match value {
        "high" => "cao",
        "medium" => "trung bình",
        "low" => "thấp",
        _ => "chưa rõ",
    }
}
fn nutrition(v: &Value) -> String {
    format!(
        "{} kcal · Protein {} g · Carbs {} g · Fat {} g · Fiber {} g",
        format_number(v["calories"].as_f64().unwrap_or(0.)),
        format_number(v["protein"].as_f64().unwrap_or(0.)),
        format_number(v["carbs"].as_f64().unwrap_or(0.)),
        format_number(v["fat"].as_f64().unwrap_or(0.)),
        format_number(v["fiber"].as_f64().unwrap_or(0.))
    )
}

pub(super) fn panel(ui: Ui, review: Arc<Review>) -> impl Piece {
    match review.route {
        AiRoute::IngredientLookup => ingredient(ui, review).any(),
        AiRoute::DishAutofill => dish(ui, review).any(),
        AiRoute::DayPlan | AiRoute::MealSuggestions => suggestions(ui, review).any(),
        AiRoute::Insight => {
            let v = &review.proposal.value;
            column((
                label(value(v, "title").to_owned()).font(Font::Headline),
                label(value(v, "body").to_owned()),
                label(value(v, "action").to_owned()),
            ))
            .spacing(6.)
            .any()
        }
        AiRoute::Training => training(ui, review).any(),
        AiRoute::Photo => photo(ui, review).any(),
    }
}

fn ingredient(ui: Ui, review: Arc<Review>) -> impl Piece {
    let v = &review.proposal.value;
    let name = Signal::new(value(v, "name").to_owned());
    let category = Signal::new(value(v, "category").to_owned());
    let fields = NUTRIENTS.map(|k| Signal::new(format_number(v[k].as_f64().unwrap_or(0.))));
    let query = healthmate_services::ai::ingredient_match_name(&review.query);
    let candidates = ui.read(move |db| {
        Ok(meals::ingredients(db, "")?
            .into_iter()
            .filter(|row| {
                let n = healthmate_services::ai::ingredient_match_name(value(row, "name"));
                n.contains(&query) || query.contains(&n)
            })
            .take(20)
            .collect::<Vec<_>>())
    });
    let target = Signal::new(None::<String>);
    let choices = Signal::new(false);
    let apply_review = review.clone();
    column((
        label(format!(
            "Dinh dưỡng cho 100 g · Độ tin cậy {}",
            confidence(value(v, "confidence"))
        ))
        .font(Font::Headline),
        field("Tên nguyên liệu", name),
        button(move || format!("Nhóm: {}", category.get()))
            .action(move || choices.set(!choices.get())),
        when(
            move || choices.get(),
            move || {
                column(
                    crate::management::CATEGORIES
                        .into_iter()
                        .map(|c| {
                            action(c, ui, move || {
                                category.set(c.into());
                                choices.set(false);
                            })
                        })
                        .collect::<Vec<_>>(),
                )
            },
        ),
        column(
            [
                "Calories (kcal)",
                "Protein (g)",
                "Carbs (g)",
                "Fat (g)",
                "Fiber (g)",
            ]
            .into_iter()
            .zip(fields)
            .map(|(s, f)| field(s, f))
            .collect::<Vec<_>>(),
        ),
        label("Lưu kết quả vào"),
        button(move || {
            if target.get().is_none() {
                "✓ Tạo nguyên liệu mới"
            } else {
                "Tạo nguyên liệu mới"
            }
        })
        .action(move || target.set(None)),
        switch(
            move || candidates.get().unwrap_or_default(),
            move |items| {
                column(
                    items
                        .iter()
                        .map(|item| {
                            let id = value(item, "id").to_owned();
                            let text = format!("Cập nhật {}", value(item, "name"));
                            let chk = id.clone();
                            button(move || {
                                format!(
                                    "{} {text}",
                                    if target.get().as_ref() == Some(&chk) {
                                        "✓"
                                    } else {
                                        "○"
                                    }
                                )
                            })
                            .action(move || target.set(Some(id.clone())))
                        })
                        .collect::<Vec<_>>(),
                )
            },
        ),
        primary("Lưu nguyên liệu", ui, move || {
            let n = name.get();
            if n.trim().is_empty() {
                ui.message.set("Nhập tên nguyên liệu.".into());
                return;
            }
            let mut form = json!({"name":n.trim(),"category":category.get()});
            for (key, field) in NUTRIENTS.into_iter().zip(fields) {
                let Some(v) = number(&field.get()).filter(|n| *n >= 0.) else {
                    ui.message.set("Nhập số dinh dưỡng hợp lệ.".into());
                    return;
                };
                form[key] = json!(v);
            }
            commit(
                ui,
                apply_review.clone(),
                Apply::Ingredient {
                    existing: target.get(),
                    form,
                },
            );
        }),
    ))
    .spacing(8.)
}

#[derive(Clone, Copy)]
struct DishRow {
    included: Signal<bool>,
    grams: Signal<String>,
    choice: Signal<Choice>,
}
fn dish(ui: Ui, review: Arc<Review>) -> impl Piece {
    let proposed = review.proposal.value["rows"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    let rows: Vec<_> = proposed
        .iter()
        .map(|r| DishRow {
            included: Signal::new(true),
            grams: Signal::new(format_number(r["gramWeight"].as_f64().unwrap_or(0.))),
            choice: Signal::new(Choice::Original),
        })
        .collect();
    let name = Signal::new(value(&review.proposal.value, "dishName").to_owned());
    let controls = proposed
        .iter()
        .zip(rows.iter().copied())
        .map(|(r, e)| {
            let title = value(r, "name").to_owned();
            let fuzzy = r["kind"] == "fuzzyConfirm";
            let existing = r["kind"] == "existing";
            let similar = value(r, "suggestedMatchName").to_owned();
            let details = if fuzzy { &r["pendingNew"] } else { r };
            let nutrition_note = if existing {
                "Dùng dinh dưỡng của nguyên liệu trong thư viện.".into()
            } else {
                format!(
                    "{} · {} kcal / 100 g",
                    value(details, "category"),
                    format_number(details["caloriesPer100g"].as_f64().unwrap_or(0.))
                )
            };
            column((
                button(move || format!("{} {title}", if e.included.get() { "✓" } else { "○" }))
                    .action(move || e.included.set(!e.included.get())),
                label(nutrition_note),
                field("Khối lượng (g)", e.grams),
                when(
                    move || fuzzy,
                    move || {
                        let label = similar.clone();
                        column((
                            button(move || {
                                format!(
                                    "{} Dùng {label}",
                                    if e.choice.get() == Choice::Matched {
                                        "✓"
                                    } else {
                                        "○"
                                    }
                                )
                            })
                            .action(move || e.choice.set(Choice::Matched)),
                            button(move || {
                                if e.choice.get() == Choice::New {
                                    "✓ Tạo nguyên liệu mới"
                                } else {
                                    "Tạo nguyên liệu mới"
                                }
                            })
                            .action(move || e.choice.set(Choice::New)),
                        ))
                    },
                ),
            ))
            .spacing(5.)
        })
        .collect::<Vec<_>>();
    column((
        field("Tên món ăn", name),
        label("Nguyên liệu cho một khẩu phần"),
        column(controls).spacing(10.),
        primary("Lưu món và nguyên liệu", ui, move || {
            let mut parts = Vec::new();
            for (index, row) in rows.iter().enumerate().filter(|(_, r)| r.included.get()) {
                let Some(grams) = number(&row.grams.get()).filter(|n| *n > 0. && *n <= 10_000.)
                else {
                    ui.message
                        .set("Nhập khối lượng hợp lệ cho từng nguyên liệu.".into());
                    return;
                };
                parts.push(DishChoice {
                    index,
                    grams,
                    how: row.choice.get(),
                });
            }
            commit(
                ui,
                review.clone(),
                Apply::Dish {
                    name: name.get(),
                    parts,
                },
            );
        }),
    ))
    .spacing(8.)
}

fn suggestions(ui: Ui, review: Arc<Review>) -> impl Piece {
    let plan = review.route == AiRoute::DayPlan;
    let items = review
        .proposal
        .value
        .as_array()
        .cloned()
        .unwrap_or_default();
    let catalog = ui.read(|db| meals::dishes(db, ""));
    let list = items
        .into_iter()
        .enumerate()
        .map(|(i, v)| {
            let id = value(&v, "dishId").to_owned();
            let name = value(&v, "dishName").to_owned();
            let meal = if plan {
                value(&v, "mealType").to_owned()
            } else {
                review.meal.clone()
            };
            let quantity = v["servings"].as_f64().unwrap_or(0.);
            let reason = value(&v, "reason").to_owned();
            let review = review.clone();
            column((
                label(move || {
                    let n = if name.is_empty() {
                        catalog
                            .get()
                            .unwrap_or_default()
                            .iter()
                            .find(|d| d["id"] == id)
                            .map(|d| value(d, "name").to_owned())
                            .unwrap_or_else(|| id.clone())
                    } else {
                        name.clone()
                    };
                    format!(
                        "{} · {n} · {} phần",
                        meal_label(&meal),
                        format_number(quantity)
                    )
                })
                .font(Font::Headline),
                label(reason),
                when(
                    move || !plan,
                    move || {
                        let r = review.clone();
                        action("Thêm món này vào bữa", ui, move || {
                            commit(ui, r.clone(), Apply::Suggestion(i))
                        })
                    },
                ),
            ))
            .spacing(4.)
        })
        .collect::<Vec<_>>();
    column((
        column(list).spacing(10.),
        when(
            move || plan,
            move || {
                let r = review.clone();
                primary("Thay các món chưa ghi trong ngày", ui, move || {
                    commit(ui, r.clone(), Apply::Plan)
                })
            },
        ),
    ))
    .spacing(8.)
}

fn training(ui: Ui, review: Arc<Review>) -> impl Piece {
    let v = &review.proposal.value;
    let days = v["days"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|day| {
            let label_day = healthmate_domain::recommendation::workout_day_name(
                day["dayOfWeek"].as_u64().unwrap_or(0) as u8,
            );
            let rest = day["isRestDay"].as_bool() == Some(true);
            let lines = day["exercises"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|e| {
                    let id = value(e, "exerciseId");
                    let unit = if healthmate_domain::fitness::is_timed_exercise(id) {
                        "giây"
                    } else {
                        "lần"
                    };
                    let text = format!(
                        "{} · {} hiệp × {}–{} {unit} · nghỉ {} giây",
                        healthmate_domain::fitness::exercise_name(id),
                        format_number(e["sets"].as_f64().unwrap_or(0.)),
                        format_number(e["repsMin"].as_f64().unwrap_or(0.)),
                        format_number(e["repsMax"].as_f64().unwrap_or(0.)),
                        format_number(e["restSeconds"].as_f64().unwrap_or(0.))
                    );
                    let note = value(e, "notes");
                    label(if note.is_empty() {
                        text
                    } else {
                        format!("{text}\n{note}")
                    })
                })
                .collect::<Vec<_>>();
            column((
                label(format!(
                    "{label_day} · {}",
                    if rest { "Nghỉ" } else { value(day, "name") }
                ))
                .font(Font::Headline),
                column(lines).spacing(4.),
            ))
        })
        .collect::<Vec<_>>();
    column((
        label(value(v, "name").to_owned()).font(Font::Title),
        label(value(v, "description").to_owned()),
        label(value(v, "rationale").to_owned()),
        column(days).spacing(8.),
        primary("Xác nhận dùng giáo án này", ui, move || {
            commit(ui, review.clone(), Apply::Training)
        }),
    ))
    .spacing(8.)
}

#[derive(Clone, Copy)]
struct PhotoEntry {
    keep: Signal<bool>,
    name: Signal<String>,
    grams: Signal<String>,
}
fn photo(ui: Ui, review: Arc<Review>) -> impl Piece {
    let v = &review.proposal.value;
    let items = v["items"].as_array().cloned().unwrap_or_default();
    let rows: Vec<_> = items
        .iter()
        .map(|item| PhotoEntry {
            keep: Signal::new(true),
            name: Signal::new(value(item, "name").into()),
            grams: Signal::new(format_number(item["estimatedGrams"].as_f64().unwrap_or(0.))),
        })
        .collect();
    let cards = items
        .iter()
        .zip(rows.iter().copied())
        .map(|(item, fieldrow)| {
            let base = item.clone();
            let warning = value(item, "warning").to_owned();
            let level = confidence(value(item, "confidence")).to_owned();
            column((
                button(move || {
                    format!(
                        "{} {}",
                        if fieldrow.keep.get() { "✓" } else { "○" },
                        fieldrow.name.get()
                    )
                })
                .action(move || fieldrow.keep.set(!fieldrow.keep.get())),
                field("Tên món trong ảnh", fieldrow.name),
                field("Đã ăn (g)", fieldrow.grams),
                label(move || {
                    let Ok(food) = serde_json::from_value::<FoodItem>(base.clone()) else {
                        return String::new();
                    };
                    let Some(grams) =
                        number(&fieldrow.grams.get()).filter(|v| valid_photo_grams(*v))
                    else {
                        return "Kiểm tra khối lượng đã ăn.".into();
                    };
                    nutrition(&json!(portion_nutrition(
                        food.nutrition,
                        food.estimated_grams,
                        grams
                    )))
                }),
                label(format!("Độ tin cậy {level}")),
                when(move || !warning.is_empty(), {
                    let w = value(item, "warning").to_owned();
                    move || label(w.clone())
                }),
            ))
            .spacing(5.)
        })
        .collect::<Vec<_>>();
    let warning = value(v, "imageQualityWarning").to_owned();
    let warning_text = warning.clone();
    column((
        label(format!("{} · {}", meal_label(&review.meal), review.date)).font(Font::Headline),
        when(
            move || !warning.is_empty(),
            move || label(warning_text.clone()),
        ),
        column(cards).spacing(12.),
        primary("Ghi các món đã chọn", ui, move || {
            let mut portions = Vec::new();
            for (v, c) in items.iter().zip(&rows).filter(|(_, r)| r.keep.get()) {
                let Ok(mut item) = serde_json::from_value::<FoodItem>(v.clone()) else {
                    ui.message.set("Dữ liệu món không hợp lệ.".into());
                    return;
                };
                item.name = c.name.get().trim().to_owned();
                if item.name.is_empty() || item.name.encode_utf16().count() > 80 {
                    ui.message.set("Tên món phải từ 1 đến 80 ký tự.".into());
                    return;
                }
                let Some(grams) = number(&c.grams.get()).filter(|v| valid_photo_grams(*v)) else {
                    ui.message
                        .set("Khối lượng phải lớn hơn 0 và tối đa 2.000 g.".into());
                    return;
                };
                portions.push(PhotoPortion { item, grams });
            }
            if portions.is_empty() {
                ui.message.set("Chọn ít nhất một món để ghi.".into());
                return;
            }
            commit(ui, review.clone(), Apply::Photo(portions));
        }),
    ))
    .spacing(8.)
}
