use crate::settings::editor::{self, SettingsEditorHandle};
use js_sys::{Function, Object, Promise, Reflect};
use leptos::{mount::mount_to, prelude::*};
use std::{cell::Cell, rc::Rc};
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::{JsFuture, future_to_promise};
use web_sys::HtmlElement;

#[derive(Clone, Copy)]
enum Page {
    Name,
    Body,
    Goals,
    Activity,
}
impl Page {
    fn parse(input: &str) -> Result<Self, JsValue> {
        match input {
            "name" => Ok(Self::Name),
            "body" => Ok(Self::Body),
            "goals" => Ok(Self::Goals),
            "activity" => Ok(Self::Activity),
            _ => Err(js_sys::Error::new("Unknown settings editor").into()),
        }
    }
    fn title(self) -> &'static str {
        match self {
            Self::Name => "Họ và tên",
            Self::Body => "Cơ thể",
            Self::Goals => "Mục tiêu",
            Self::Activity => "Vận động và trình độ tập",
        }
    }
    fn failure(self) -> &'static str {
        match self {
            Self::Name => "Chưa lưu được họ và tên. Hãy kiểm tra kết nối rồi thử lại.",
            Self::Body => "Chưa lưu được thông tin cơ thể. Hãy thử lại.",
            Self::Goals => "Chưa lưu được mục tiêu. Hãy thử lại.",
            Self::Activity => "Chưa lưu được mức vận động và trình độ tập. Hãy thử lại.",
        }
    }
}
struct Port {
    bridge: Function,
    owner: String,
    generation: String,
    live: Cell<bool>,
    page: Page,
}
impl Port {
    fn call(&self, op: &str, input: &JsValue) -> Result<JsValue, JsValue> {
        self.bridge.call2(&JsValue::UNDEFINED, &op.into(), input)
    }
    async fn request(&self, op: &str, input: &JsValue) -> Result<JsValue, JsValue> {
        JsFuture::from(Promise::resolve(&self.call(op, input)?)).await
    }
    async fn current(&self) -> Result<bool, JsValue> {
        if !self.live.get() {
            return Ok(false);
        }
        let actor = self.request("identity", &JsValue::UNDEFINED).await?;
        let identity = Reflect::get(&actor, &"identity".into())?;
        Ok(self.live.get()
            && identity.is_object()
            && Reflect::get(&identity, &"id".into())?
                .as_string()
                .as_deref()
                == Some(self.owner.as_str())
            && Reflect::get(&actor, &"generation".into())?
                .as_string()
                .as_deref()
                == Some(self.generation.as_str()))
    }
    async fn save(&self, input: JsValue) -> Result<JsValue, JsValue> {
        let name = matches!(self.page, Page::Name);
        let name_auth = "Xác thực lại tài khoản để đổi họ và tên.";
        if !self.current().await.unwrap_or(false) {
            return Err(
                js_sys::Error::new(if name { name_auth } else { self.page.failure() }).into(),
            );
        }
        if name {
            let value = Reflect::get(&input, &"name".into())?;
            self.request("rename", &value).await.map_err(|e| {
                let status = Reflect::get(&e, &"status".into())
                    .ok()
                    .and_then(|s| s.as_f64());
                js_sys::Error::new(if matches!(status, Some(401.0 | 403.0)) {
                    name_auth
                } else {
                    self.page.failure()
                })
            })?;
            if self.current().await.unwrap_or(false) {
                self.request("navigate", &"/settings".into()).await?;
            }
        } else {
            let patch = Reflect::get(&input, &"patch".into())?;
            if Object::keys(patch.unchecked_ref::<Object>()).length() > 0 {
                self.request("profile", &patch)
                    .await
                    .map_err(|_| js_sys::Error::new(self.page.failure()))?;
            }
            if self.current().await.unwrap_or(false) {
                self.request("back", &JsValue::UNDEFINED).await?;
            }
        }
        Ok(JsValue::UNDEFINED)
    }
}

#[wasm_bindgen]
pub struct StandaloneSettingsEditor {
    editor: Option<SettingsEditorHandle>,
    port: Rc<Port>,
    _save: Closure<dyn Fn(JsValue) -> Promise>,
    unmount: Option<Box<dyn FnOnce()>>,
    owner: Owner,
}

#[wasm_bindgen(js_name=openStandaloneSettingsEditor)]
pub fn open(
    root: HtmlElement,
    kind: &str,
    initial: &str,
    owner_id: String,
    generation: String,
    bridge: Function,
) -> Result<StandaloneSettingsEditor, JsValue> {
    let page = Page::parse(kind)?;
    root.set_attribute("data-settings-editor", kind)?;
    let body = matches!(page, Page::Body);
    let name = matches!(page, Page::Name);
    let port = Rc::new(Port {
        bridge,
        owner: owner_id,
        generation,
        live: Cell::new(true),
        page,
    });
    let back = Rc::clone(&port);
    let owner = Owner::new();
    let frame=owner.with(||mount_to(root.clone(),move||view!{
        <ion-header>
            <ion-toolbar>
                <ion-buttons slot="start" class:body-back-slot=body>
                    <ion-back-button prop:defaultHref="/settings" text="" aria-label="Quay lại"
                        prop:icon=if body {JsValue::from_str("arrow-back-outline")}else{JsValue::UNDEFINED}
                        on:click=move|e|{e.prevent_default();if back.live.get(){let _=back.call("back",&JsValue::UNDEFINED);}}></ion-back-button>
                </ion-buttons>
                <ion-title>{page.title()}</ion-title>
            </ion-toolbar>
        </ion-header>
        <ion-content class:ion-padding=!name><div data-editor-body=""></div></ion-content>
        <ion-footer class:name-footer=name class:ion-no-border=!name><div data-editor-footer=""></div></ion-footer>
    }));
    let find = |selector: &str| -> Result<HtmlElement, JsValue> {
        root.query_selector(selector)?
            .ok_or_else(|| JsValue::from(js_sys::Error::new("Missing editor host")))?
            .dyn_into::<HtmlElement>()
            .map_err(Into::into)
    };
    let actions = Rc::clone(&port);
    let save = Closure::new(move |payload: JsValue| {
        let actions = Rc::clone(&actions);
        future_to_promise(async move { actions.save(payload).await })
    });
    let editor = editor::mount(
        find("[data-editor-body]")?,
        find("[data-editor-footer]")?,
        kind,
        initial,
        save.as_ref().unchecked_ref::<Function>().clone(),
    )?;
    Ok(StandaloneSettingsEditor {
        editor: Some(editor),
        _save: save,
        port,
        unmount: Some(Box::new(move || drop(frame))),
        owner,
    })
}
#[wasm_bindgen]
impl StandaloneSettingsEditor {
    pub fn update(&self, input: &str) -> Result<(), JsValue> {
        self.editor.as_ref().map_or(Ok(()), |e| e.update(input))
    }
}
impl Drop for StandaloneSettingsEditor {
    fn drop(&mut self) {
        self.port.live.set(false);
        self.editor.take();
        if let Some(unmount) = self.unmount.take() {
            unmount();
        }
        self.owner.cleanup();
    }
}
