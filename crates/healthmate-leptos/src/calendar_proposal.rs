use js_sys::{Array, Error, JsString, Map, Object, Reflect};
use wasm_bindgen::prelude::*;

const NUTRIENTS: [(&str, &str); 5] = [
    ("calories", "Calories"),
    ("protein", "Protein"),
    ("carbs", "Carbs"),
    ("fat", "Fat"),
    ("fiber", "Fiber"),
];
const NO_ENERGY: &str = "Thiếu số liệu năng lượng của bữa đã ăn. Lịch ăn vẫn giữ nguyên.";
const OVER_BUDGET: &str = "Các món gợi ý vượt mục tiêu năng lượng còn lại. Lịch ăn vẫn giữ nguyên.";

fn get(value: &JsValue, key: &str) -> Result<JsValue, JsValue> {
    Reflect::get(value, &key.into())
}
fn set(value: &JsValue, key: &str, field: &JsValue) -> Result<(), JsValue> {
    Reflect::set(value, &key.into(), field).map(|_| ())
}
fn concat(parts: &[JsValue]) -> JsString {
    parts.iter().cloned().collect::<Array>().join("")
}
fn budget(message: &str) -> JsValue {
    let error = Error::new(message);
    let _ = set(&error, "code", &"meal_plan_budget".into());
    error.into()
}
fn number(v: &JsValue) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

#[wasm_bindgen(js_name=calendarLoggedMealContext)]
pub fn calendar_logged_meal_context(day: JsValue) -> Result<JsValue, JsValue> {
    let sums = Object::new();
    let mut values = [Some(0.); 5];
    let meals = Array::new();
    let rows = Array::new();
    if !day.is_null() && !day.is_undefined() {
        let slots = get(&day, "meal_slots")?;
        if Array::is_array(&slots) {
            for slot in Array::from(&slots).iter() {
                let meal = get(&slot, "meal_type")?;
                for dish in Array::from(&get(&slot, "planned_dishes")?).iter() {
                    if get(&dish, "is_completed")?.as_f64() != Some(1.) {
                        continue;
                    }
                    let row = Object::new();
                    set(&row, "id", &get(&dish, "id")?)?;
                    set(&row, "mealType", &meal)?;
                    set(&row, "completedAt", &get(&dish, "completed_at")?)?;
                    for (i, (key, _)) in NUTRIENTS.iter().enumerate() {
                        let n = get(&dish, key)?;
                        set(&row, key, &n)?;
                        values[i] = if n.is_null() {
                            None
                        } else {
                            values[i].map(|v| v + number(&n))
                        };
                    }
                    rows.push(&row);
                    if !meals.includes(&meal, 0) {
                        meals.push(&meal);
                    }
                }
            }
        }
    }
    for ((key, _), sum) in NUTRIENTS.into_iter().zip(values) {
        set(
            &sums,
            key,
            &sum.map(JsValue::from_f64).unwrap_or(JsValue::NULL),
        )?;
    }
    let result = Object::new();
    set(&result, "logged", &sums)?;
    set(&result, "loggedMeals", &meals)?;
    set(&result, "key", &js_sys::JSON::stringify(&rows)?.into())?;
    Ok(result.into())
}

#[wasm_bindgen]
pub struct CalendarDayProposal {
    prompt: JsString,
    energies: Map,
    remaining: Option<f64>,
}

fn dish_line(dish: &JsValue) -> Result<JsString, JsValue> {
    let tag = get(dish, "meal_tag")?;
    let tag = if tag.is_null() || tag.is_undefined() {
        "any".into()
    } else {
        tag
    };
    let mut parts = vec![
        "- id=".into(),
        get(dish, "id")?,
        "; name=\"".into(),
        get(dish, "name")?,
        "\"; meal_tag=".into(),
        tag,
    ];
    for (i, (key, label)) in NUTRIENTS.iter().enumerate() {
        parts.push(if i == 0 {
            "; kcal=".into()
        } else {
            format!("; {label}=").into()
        });
        parts.push(js_sys::Math::round(number(&get(dish, &format!("total_{key}"))?)).into());
        if i > 0 {
            parts.push("g".into());
        }
    }
    Ok(concat(&parts))
}

fn budget_line(key: &str, label: &str, target: f64, logged: &JsValue) -> Result<JsValue, JsValue> {
    if target.is_nan() || target <= 0. {
        return Ok(format!("- {label}: chưa đặt").into());
    }
    if logged.is_null() {
        return Ok(format!("- {label}: thiếu số liệu đã ăn, không ước đoán phần còn lại").into());
    }
    let remaining = js_sys::Math::max(0., target - number(logged));
    let text = js_sys::Number::from(remaining).to_fixed(2)?;
    let rounded = js_sys::Number::parse_float(&String::from(text));
    let unit = if key == "calories" { " kcal" } else { " g" };
    Ok(concat(&[
        format!("- {label}: ").into(),
        rounded.into(),
        unit.into(),
        (if remaining == 0. {
            " (đã đạt)"
        } else {
            ""
        })
        .into(),
    ])
    .into())
}

#[wasm_bindgen(js_name=prepareCalendarDayProposal)]
pub fn prepare_calendar_day_proposal(
    input: &JsValue,
) -> Result<Option<CalendarDayProposal>, JsValue> {
    let items = get(input, "dishes")?.dyn_into::<Array>()?.slice(0, 80);
    if items.length() == 0 {
        return Err(Error::new("MealPlanAi: cannot plan day without dishes").into());
    }
    let targets = get(input, "targets")?;
    let logged = get(input, "logged")?;
    let kcal = number(&get(&targets, "calories")?);
    let used = get(&logged, "calories")?;
    if kcal > 0. && used.is_null() {
        return Err(budget(NO_ENERGY));
    }
    let remaining = (kcal > 0.).then(|| kcal - number(&used));
    if remaining.is_some_and(|n| n <= 0.) {
        return Ok(None);
    }
    let mut positive = 0;
    let mut reached = 0;
    let lines = Array::new();
    for (key, label) in NUTRIENTS {
        let target = number(&get(&targets, key)?);
        let value = get(&logged, key)?;
        if target > 0. {
            positive += 1;
            if !value.is_null() && number(&value) >= target {
                reached += 1;
            }
        }
        lines.push(&budget_line(key, label, target, &value)?);
    }
    if positive > 0 && positive == reached {
        return Ok(None);
    }
    let energies = Map::new();
    let dishes = Array::new();
    for dish in items.iter() {
        energies.set(&get(&dish, "id")?, &get(&dish, "total_calories")?);
        dishes.push(&dish_line(&dish)?.into());
    }
    let meals = Array::from(&get(input, "loggedMeals")?).join(", ");
    let prompt=concat(&[
        "Lập phần lịch ăn còn lại cho ngày ".into(),get(input,"date")?,".\nBữa đã ghi: ".into(),
        if meals.length()==0{"chưa có".into()}else{meals.into()},
        ". Các món đã ăn sẽ được giữ nguyên.\n\nNgân sách còn lại sau khi trừ các món đã ăn:\n".into(),lines.join("\n").into(),
        "\n\nDanh sách món được phép chọn. Mỗi dòng ghi dinh dưỡng cho một khẩu phần:\n".into(),dishes.join("\n").into(),
        concat!("\n\nRules:\n","- Chỉ đề xuất phần cần bổ sung. Ưu tiên bữa chưa ghi, không lên lại các món đã ăn.\n",
         "- Ưu tiên meal_tag đúng bữa nếu có, nhưng có thể dùng meal_type khác nếu hợp lý.\n",
         "- Chỉ dùng các mục tiêu đã đặt. Nếu chưa đặt, chọn món theo bữa và không áp giới hạn năng lượng.\n",
         "- servings nằm trong khoảng 0.5-3, dùng bước 0.5 khi hợp lý.\n","- Không chọn dish_id ngoài danh sách.\n\nTrả JSON:\n{\n",
         "  \"items\": [\n","    { \"dish_id\": string, \"meal_type\": \"breakfast\" | \"lunch\" | \"dinner\" | \"snack\", \"servings\": number, \"reason\": string }\n","  ]\n}").into(),
    ]);
    Ok(Some(CalendarDayProposal {
        prompt,
        energies,
        remaining,
    }))
}

#[wasm_bindgen]
impl CalendarDayProposal {
    #[wasm_bindgen(getter)]
    pub fn prompt(&self) -> JsString {
        self.prompt.clone()
    }
    pub fn finish(&self, response: &JsValue) -> Result<Array, JsValue> {
        let suggestions = Array::new();
        let mut energy = 0.;
        for row in Array::from(&get(response, "items")?).iter() {
            let id = get(&row, "dish_id")?;
            if !self.energies.has(&id) {
                continue;
            }
            let servings = healthmate_domain::nutrition::round_suggested_servings(number(&get(
                &row, "servings",
            )?));
            let next = Object::new();
            set(&next, "dishId", &id)?;
            set(&next, "mealType", &get(&row, "meal_type")?)?;
            set(&next, "servings", &servings.into())?;
            set(
                &next,
                "reason",
                &get(&row, "reason")?.unchecked_into::<JsString>().trim(),
            )?;
            suggestions.push(&next);
            energy += number(&self.energies.get(&id)) * servings;
        }
        if suggestions.length() == 0 {
            return Err(Error::new("MealPlanAi: AI returned no usable dish IDs").into());
        }
        if self
            .remaining
            .is_some_and(|remaining| !energy.is_finite() || energy > remaining + 1e-8)
        {
            return Err(budget(OVER_BUDGET));
        }
        Ok(suggestions)
    }
}
