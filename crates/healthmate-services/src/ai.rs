#[path = "prompt.rs"]
mod prompt;
#[path = "response.rs"]
mod response;

use crate::{GroqCredentials, SecretStorage, ServiceError, SessionKey};
use serde_json::{Value, json};
use std::time::Duration;
use ureq::Agent;

pub const MODEL: &str = "qwen/qwen3.8-27b";
pub fn ingredient_match_name(name: &str) -> String {
    response::match_name(name)
}
const ENDPOINT: &str = "https://api.groq.com/openai/v1/chat/completions";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Feature {
    IngredientLookup,
    DishAutofill,
    MealPlanDay,
    MenuSuggestion,
    DailyInsight,
    TrainingPlan,
    FoodPhotoAnalysis,
}
impl Feature {
    pub fn name(self) -> &'static str {
        match self {
            Self::IngredientLookup => "ingredient_lookup",
            Self::DishAutofill => "dish_autofill",
            Self::MealPlanDay => "meal_plan_day",
            Self::MenuSuggestion => "menu_suggestion",
            Self::DailyInsight => "daily_insight",
            Self::TrainingPlan => "training_plan",
            Self::FoodPhotoAnalysis => "food_photo_analysis",
        }
    }
    fn limits(self) -> (u64, Option<u32>) {
        match self {
            Self::IngredientLookup => (15_000, None),
            Self::DishAutofill | Self::TrainingPlan => (60_000, Some(8192)),
            Self::MealPlanDay => (45_000, Some(2048)),
            Self::MenuSuggestion => (30_000, Some(2048)),
            Self::DailyInsight => (30_000, Some(1024)),
            Self::FoodPhotoAnalysis => (60_000, None),
        }
    }
}
pub trait Inference: Send + Sync {
    fn complete(&self, key: &str, body: &[u8], timeout_ms: u64) -> Result<String, ServiceError>;
}
pub struct GroqHttp {
    agent: Agent,
}
impl Default for GroqHttp {
    fn default() -> Self {
        let config = Agent::config_builder()
            .https_only(true)
            .max_redirects(0)
            .http_status_as_error(false)
            .build();
        Self {
            agent: Agent::new_with_config(config),
        }
    }
}
impl Inference for GroqHttp {
    fn complete(&self, key: &str, body: &[u8], timeout_ms: u64) -> Result<String, ServiceError> {
        if body.len() > 8 * 1024 * 1024 || !(1..=60_000).contains(&timeout_ms) {
            return Err(ServiceError::code("groq_invalid_request"));
        }
        let transport_error = |err| match err {
            ureq::Error::Timeout(_) => ServiceError::code("groq_timeout"),
            _ => ServiceError::code("groq_unavailable"),
        };
        let mut reply = self
            .agent
            .post(ENDPOINT)
            .config()
            .timeout_global(Some(Duration::from_millis(timeout_ms)))
            .build()
            .header("Content-Type", "application/json")
            .header("Accept", "application/json")
            .header("Authorization", format!("Bearer {key}"))
            .send(body)
            .map_err(transport_error)?;
        if reply.status().as_u16() != 200 {
            return Err(ServiceError {
                status: reply.status().as_u16(),
                code: "groq_http".into(),
                field: String::new(),
            });
        }
        let data = reply
            .body_mut()
            .with_config()
            .limit(2 * 1024 * 1024)
            .read_to_vec()
            .map_err(|e| match e {
                ureq::Error::BodyExceedsLimit(_) => ServiceError::code("groq_invalid_response"),
                other => transport_error(other),
            })?;
        let v: Value = serde_json::from_slice(&data)
            .map_err(|_| ServiceError::code("groq_invalid_response"))?;
        v["choices"][0]["message"]["content"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .map(str::to_owned)
            .ok_or_else(|| ServiceError::code("groq_invalid_response"))
    }
}

pub struct Proposal {
    pub owner: SessionKey,
    pub key_revision: String,
    pub value: Value,
}
pub struct AiService<S, T> {
    keys: GroqCredentials<S>,
    provider: T,
}
impl<S: SecretStorage, T: Inference> AiService<S, T> {
    pub fn new(keys: GroqCredentials<S>, provider: T) -> Self {
        Self { keys, provider }
    }
    pub fn generate(
        &self,
        key: &SessionKey,
        feature: Feature,
        input: &Value,
        online: bool,
        cancelled: impl Fn() -> bool,
    ) -> Result<Proposal, ServiceError> {
        if cancelled() {
            return Err(ServiceError::code("cancelled"));
        }
        let context = prompt::prepare(feature, input)?;
        if context.shortcut {
            let status = self.keys.status(key)?;
            return Ok(Proposal {
                owner: key.clone(),
                key_revision: status.revision,
                value: json!([]),
            });
        }
        if !online {
            return Err(ServiceError::code("offline"));
        }
        let (secret, revision) = self.keys.key_for_request(key)?;
        let (timeout, tokens) = feature.limits();
        let mut request = json!({"model":MODEL,"response_format":{"type":"json_schema","json_schema":{"name":feature.name(),
            "strict":true,"schema":prompt::CONTRACTS[feature.name()]["schema"]}},"messages":prompt::messages(feature,&context,input)?});
        if let Some(tokens) = tokens {
            request["max_completion_tokens"] = tokens.into();
        }
        let payload =
            serde_json::to_vec(&request).map_err(|_| ServiceError::code("groq_invalid_request"))?;
        if payload.len() > 8 * 1024 * 1024 {
            return Err(ServiceError::code("groq_invalid_request"));
        }
        self.keys.while_current(key, &revision, || ())?;
        if cancelled() {
            return Err(ServiceError::code("cancelled"));
        }
        let response = self.provider.complete(&secret, &payload, timeout);
        self.keys.while_current(key, &revision, || ())?;
        if cancelled() {
            return Err(ServiceError::code("cancelled"));
        }
        let response = response?;
        let output = response::project(
            feature,
            response::parsed(feature, &response)?,
            input,
            &context,
        )?;
        self.keys.while_current(key, &revision, || ())?;
        Ok(Proposal {
            owner: key.clone(),
            key_revision: revision,
            value: output,
        })
    }
    pub fn while_current<R>(
        &self,
        proposal: &Proposal,
        apply: impl FnOnce(&Value) -> R,
    ) -> Result<R, ServiceError> {
        self.keys
            .while_current(&proposal.owner, &proposal.key_revision, || {
                apply(&proposal.value)
            })
    }
}
