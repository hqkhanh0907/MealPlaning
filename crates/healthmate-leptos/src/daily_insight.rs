use healthmate_domain::daily_insight::{DATE_PREFIX, LEVEL_PREFIX, prompt_body};
use js_sys::{JsString, Object, Reflect};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct DailyInsightRequest {
    prompt: JsString,
}

#[wasm_bindgen(js_name=prepareDailyInsight)]
pub fn prepare_daily_insight(
    date: JsString,
    level: JsString,
    planned: &[f64],
    logged: &[f64],
    targets: &[f64],
    workout_volume_kg: f64,
    workout_streak_weeks: f64,
) -> Result<DailyInsightRequest, JsError> {
    let body = prompt_body(
        planned,
        logged,
        targets,
        workout_volume_kg,
        workout_streak_weeks,
    )
    .map_err(JsError::new)?;
    let prompt = JsString::from(DATE_PREFIX)
        .concat(date.as_ref())
        .concat(&JsValue::from_str(LEVEL_PREFIX))
        .concat(level.as_ref())
        .concat(&JsValue::from_str(&body));
    Ok(DailyInsightRequest { prompt })
}

#[wasm_bindgen]
impl DailyInsightRequest {
    #[wasm_bindgen(getter)]
    pub fn prompt(&self) -> JsString {
        self.prompt.clone()
    }

    pub fn finish(
        &self,
        tone: JsString,
        title: JsString,
        body: JsString,
        action: JsString,
    ) -> Result<Object, JsValue> {
        let result = Object::new();
        for (key, value) in [
            ("tone", tone),
            ("title", title.trim()),
            ("body", body.trim()),
            ("action", action.trim()),
        ] {
            Reflect::set(&result, &key.into(), value.as_ref())?;
        }
        Ok(result)
    }
}
