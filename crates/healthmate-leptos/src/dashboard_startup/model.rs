use healthmate_domain::nutrition::{NutritionTotals, portion_nutrition, valid_photo_grams};
use serde_json::{Value, json};

pub(super) fn zeros() -> Value {
    json!({"calories":0,"protein":0,"carbs":0,"fat":0,"fiber":0})
}
pub(super) fn initial() -> Value {
    json!({"loading":true,"refreshFailed":false,"todayLabel":"","metrics":{"totals":zeros(),"loggedTotals":zeros(),"targets":zeros(),"weightSummary":{"currentKg":null,"source":null,"date":null,"deltaKg":null},"nutritionStreakDays":null,"workoutStreakWeeks":0},
    "pendingMeal":null,"dailyAiInsight":null,"online":true,"dailyAiLoading":false,"textIssue":"Thêm khóa Groq trong Cài đặt, mục AI.","insightProvider":null,"insightError":"","foodImageLoading":false,"photoIssue":"Thêm khóa Groq trong Cài đặt, mục AI.","photoSaving":false,"canSavePhoto":false,"photoError":"","recoveryError":"","photoRecovery":[],"photoDraft":null})
}
pub(super) fn targets(p: &Value) -> Value {
    let target = |k: &str| p[k].as_f64().unwrap_or(0.);
    json!({"calories":target("target_calories"),"protein":target("target_protein"),"carbs":target("target_carbs"),"fat":target("target_fat"),"fiber":25})
}
pub(super) fn insight_input(date: &str, p: &Value, snapshot: &Value) -> Value {
    json!({"date":date,"level":p["fitness_level"].as_str().unwrap_or("beginner"),"totals":snapshot.get("totals").cloned().unwrap_or_else(zeros),"logged":snapshot.get("loggedTotals").cloned().unwrap_or_else(zeros),"targets":targets(p),"workoutVolumeKg":snapshot["workout"]["currentWeekVolume"].as_f64().unwrap_or(0.),"workoutStreakWeeks":snapshot["workout"]["workoutStreakWeeks"].as_u64().unwrap_or(0)})
}
pub(super) fn display_date(s: &str) -> String {
    let mut fields = s.split('-');
    match (fields.next(), fields.next(), fields.next(), fields.next()) {
        (Some(y), Some(m), Some(d), None) => format!("{d}/{m}/{y}"),
        _ => String::new(),
    }
}
pub(super) fn portion(row: &Value, number: impl Fn(f64, u8) -> String) -> Value {
    let item = &row["item"];
    let selected = row["included"].as_bool() == Some(true);
    let label = row["grams"]
        .as_f64()
        .filter(|g| selected && valid_photo_grams(*g))
        .and_then(|g| {
            let estimate = item["estimatedGrams"].as_f64()?;
            let n = serde_json::from_value::<NutritionTotals>(item.clone()).ok()?;
            let n = portion_nutrition(n, estimate, g);
            Some(format!(
                "{} kcal · Protein {} g · Carbs {} g · Fat {} g",
                number(n.calories, 0),
                number(n.protein, 1),
                number(n.carbs, 1),
                number(n.fat, 1)
            ))
        })
        .unwrap_or_default();
    json!({"name":item["name"],"grams":row["grams"],"included":selected,"warning":item["warning"],"confidence":item["confidence"],"nutritionLabel":label})
}
