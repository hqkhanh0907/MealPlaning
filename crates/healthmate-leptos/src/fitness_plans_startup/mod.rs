mod ai_view;
mod controller;
mod editor;
mod editor_view;
mod finder;
mod finder_view;
mod frame;
mod mutations;
use healthmate_domain::training_plan_ai::{self, Request};
use serde_json::Value;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct TrainingPlanRequest(Request);

fn read(json: &str) -> Result<Value, JsError> {
    serde_json::from_str(json).map_err(|e| JsError::new(&e.to_string()))
}

#[wasm_bindgen(js_name = prepareTrainingPlan)]
pub fn prepare_training_plan(input: &str) -> Result<TrainingPlanRequest, JsError> {
    training_plan_ai::prepare(&read(input)?)
        .map(TrainingPlanRequest)
        .map_err(|message| JsError::new(&message))
}

#[wasm_bindgen]
impl TrainingPlanRequest {
    pub fn wire(&self) -> String {
        self.0.wire().to_string()
    }
    pub fn finish(&self, validated: &str) -> Result<String, JsError> {
        self.0
            .finish(&read(validated)?)
            .map(|v| v.to_string())
            .map_err(|message| JsError::new(&message))
    }
}
