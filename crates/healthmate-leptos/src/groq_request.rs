use js_sys::{Function, JsString, Object, Reflect};
use wasm_bindgen::{JsCast, prelude::*};

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(catch,js_namespace=JSON,js_name=parse)]
    fn parse_json(text: &JsString) -> Result<JsValue, JsValue>;
}

fn get(raw: &JsValue, key: &str) -> Result<JsValue, JsValue> {
    Reflect::get(raw, &key.into())
}
fn put(raw: &Object, key: &str, value: &JsValue) -> Result<(), JsValue> {
    Reflect::set(raw, &key.into(), value).map(|_| ())
}

#[wasm_bindgen]
pub struct AndroidGroqRequest {
    options: Object,
}

#[wasm_bindgen(js_name=prepareAndroidGroq)]
pub fn prepare_android_groq(input: &JsValue) -> Result<AndroidGroqRequest, JsValue> {
    let contract = Object::new();
    put(&contract, "name", &get(input, "name")?)?;
    put(&contract, "strict", &JsValue::TRUE)?;
    put(&contract, "schema", &get(input, "schema")?)?;
    let format = Object::new();
    put(&format, "type", &"json_schema".into())?;
    put(&format, "json_schema", contract.as_ref())?;
    let payload = Object::new();
    put(&payload, "model", &"qwen/qwen3.8-27b".into())?;
    put(&payload, "response_format", format.as_ref())?;
    let maximum = get(input, "maxOutputTokens")?;
    if maximum.is_truthy() {
        put(&payload, "max_completion_tokens", &maximum)?;
    }
    put(&payload, "messages", &get(input, "messages")?)?;
    let options = Object::new();
    put(&options, "ownerId", &get(input, "ownerId")?)?;
    let generation = get(input, "generation")?;
    if !generation.is_undefined() {
        put(&options, "generation", &generation)?;
    }
    put(&options, "payload", payload.as_ref())?;
    put(&options, "timeoutMs", &get(input, "timeoutMs")?)?;
    Ok(AndroidGroqRequest { options })
}

#[wasm_bindgen]
impl AndroidGroqRequest {
    pub fn send(&self, transport: &Function) -> Result<JsValue, JsValue> {
        transport.call1(&JsValue::UNDEFINED, self.options.as_ref())
    }
    pub fn read(&self, response: &JsValue) -> Result<JsValue, JsValue> {
        let status = get(response, "status")?;
        if let Some(n) = status.as_f64()
            && !n.is_nan()
            && !(200.0..300.0).contains(&n)
        {
            return Err(status);
        }
        let content = get(response, "content")?;
        if content.is_string() {
            parse_json(content.unchecked_ref())
        } else {
            Ok(JsValue::NULL)
        }
    }
}
