use crate::{js_round, js_trim, nutrition::round_suggested_servings};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::HashMap;

#[derive(Deserialize)]
struct Totals {
    calories: f64,
    protein: f64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Input {
    date: String,
    meal_type: String,
    targets: Totals,
    current_totals: Totals,
    dishes: Vec<Value>,
}

#[derive(Deserialize)]
struct Dish {
    id: String,
    name: String,
    meal_tag: Option<String>,
    total_calories: f64,
    total_protein: f64,
    total_carbs: f64,
    total_fat: f64,
    total_fiber: f64,
}

#[derive(Deserialize)]
struct Suggestion {
    dish_id: String,
    servings: f64,
    reason: String,
}

#[derive(Deserialize)]
struct Response {
    suggestions: Vec<Suggestion>,
}

fn rounded(value: f64) -> String {
    ryu_js::Buffer::new().format(js_round(value)).to_owned()
}

pub struct MenuRequest {
    prompt: String,
    names: HashMap<String, String>,
}

impl MenuRequest {
    pub fn prepare(input: &str) -> Result<Self, String> {
        let input: Input = serde_json::from_str(input).map_err(|error| error.to_string())?;
        if input.dishes.is_empty() {
            return Err("MenuSuggestionAi: cannot suggest without dishes.".into());
        }
        let meal = match input.meal_type.as_str() {
            "breakfast" => "bữa sáng",
            "lunch" => "bữa trưa",
            "dinner" => "bữa tối",
            "snack" => "bữa phụ",
            _ => return Err("Unknown meal type".into()),
        };
        let energy = if input.targets.calories > 0.0 {
            format!(
                "- Calories còn lại: {} kcal",
                rounded((input.targets.calories - input.current_totals.calories).max(0.0))
            )
        } else {
            "- Chưa đặt mục tiêu năng lượng.".into()
        };
        let protein = if input.targets.protein > 0.0 {
            format!(
                "- Protein còn lại: {}g",
                rounded((input.targets.protein - input.current_totals.protein).max(0.0))
            )
        } else {
            "- Chưa đặt mục tiêu protein.".into()
        };
        let mut rows = Vec::new();
        let mut names = HashMap::new();
        for value in input.dishes.into_iter().take(80) {
            let dish: Dish = serde_json::from_value(value).map_err(|e| e.to_string())?;
            rows.push(format!("- id={}; name=\"{}\"; meal_tag={}; kcal={}; Protein={}g; Carbs={}g; Fat={}g; Fiber={}g",
                dish.id,dish.name,dish.meal_tag.as_deref().unwrap_or("any"),rounded(dish.total_calories),
                rounded(dish.total_protein),rounded(dish.total_carbs),rounded(dish.total_fat),rounded(dish.total_fiber)));
            names.insert(dish.id, dish.name);
        }
        let prompt = [
            format!("Gợi ý món cho {meal} ngày {}.",input.date),
            String::new(), "Mục tiêu còn lại trong ngày:".into(), energy, protein,
            String::new(), "Danh sách món được phép chọn. Mỗi dòng ghi dinh dưỡng cho một khẩu phần:".into(),
            rows.join("\n"), String::new(), "Rules:".into(), "- Chỉ chọn dish_id trong danh sách.".into(),
            "- Ưu tiên meal_tag đúng bữa nếu hợp lý.".into(), "- Chọn 1-5 gợi ý, servings 0.5-3, bước 0.5.".into(),
            "- Chỉ so với mục tiêu đã đặt. Khi chưa có mục tiêu, gợi ý theo bữa và món trong thư viện.".into(),
        ].join("\n");
        Ok(Self { prompt, names })
    }

    pub fn prompt_text(&self) -> &str {
        &self.prompt
    }

    pub fn project(&self, response: &str) -> Result<String, String> {
        let response: Response = serde_json::from_str(response).map_err(|e| e.to_string())?;
        let values: Vec<_> = response
            .suggestions
            .into_iter()
            .filter_map(|item| {
                let name = self.names.get(&item.dish_id)?;
                Some(json!({
                    "dishId": item.dish_id,
                    "dishName": name,
                    "servings": round_suggested_servings(item.servings),
                    "reason": js_trim(&item.reason),
                }))
            })
            .collect();
        if values.is_empty() {
            return Err("MenuSuggestionAi: AI returned no usable dish IDs.".into());
        }
        serde_json::to_string(&values).map_err(|error| error.to_string())
    }
}
