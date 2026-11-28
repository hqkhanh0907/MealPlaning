use js_sys::{Function, Promise, Reflect};
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::JsFuture;

fn property(object: &JsValue, key: &str) -> JsValue {
    Reflect::get(object, &key.into()).unwrap_or(JsValue::UNDEFINED)
}

struct Request {
    initial: JsValue,
    bridge: Function,
}

impl Request {
    fn call(&self, name: &str, value: &JsValue) -> Result<JsValue, JsValue> {
        self.bridge.call2(&JsValue::UNDEFINED, &name.into(), value)
    }

    async fn read(&self, kind: &str) -> Result<JsValue, JsValue> {
        JsFuture::from(Promise::resolve(&self.call(kind, &JsValue::UNDEFINED)?)).await
    }

    fn current(&self) -> Result<bool, JsValue> {
        let active = self.call("current", &JsValue::UNDEFINED)?;
        Ok(["request", "owner", "generation", "date"]
            .into_iter()
            .all(|key| property(&self.initial, key) == property(&active, key)))
    }

    async fn publish(&self) -> Result<(), JsValue> {
        let owner = property(&self.initial, "owner");
        let day = property(&self.initial, "date");
        if !owner.is_string() || !property(&self.initial, "generation").is_string() {
            return Err(JsValue::FALSE);
        }
        let (destination, data) = match self.read("native").await {
            Ok(snapshot) => {
                if property(&snapshot, "ownerId") != owner || property(&snapshot, "date") != day {
                    return Err(JsValue::FALSE);
                }
                ("publishNative", snapshot)
            }
            Err(error) => {
                let code = property(&error, "code").as_string();
                if !matches!(
                    code.as_deref(),
                    Some("UNIMPLEMENTED" | "dashboard_native_unavailable")
                ) {
                    return Err(error);
                }
                if !self.current()? {
                    return Ok(());
                }
                ("publishLocal", self.read("local").await?)
            }
        };
        if self.current()? {
            self.call(destination, &data)?;
        }
        Ok(())
    }
}

#[wasm_bindgen(js_name=refreshAndroidDashboard)]
pub async fn refresh_android_dashboard(initial: JsValue, bridge: Function) -> Result<(), JsValue> {
    let request = Request { initial, bridge };
    if request.current()? {
        let result = request.publish().await;
        if request.current()? {
            request.call("finish", &JsValue::from_bool(result.is_err()))?;
        }
    }
    Ok(())
}
