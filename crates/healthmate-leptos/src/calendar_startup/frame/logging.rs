use super::*;
use crate::calendar::picker::{LoggingPickerHandle, mount_logging_picker};
use std::cell::RefCell;

pub(super) struct Logging {
    picker: Rc<RefCell<Option<LoggingPickerHandle>>>,
    _cb: Closure<dyn Fn(JsValue)>,
    meal: RwSignal<String>,
    unmount: Option<Box<dyn FnOnce()>>,
    owner: Owner,
}
impl Logging {
    pub(super) fn mount(
        root: HtmlElement,
        state: &Value,
        send: Rc<dyn Fn(Value)>,
    ) -> Result<Self, JsValue> {
        let owner = Owner::new();
        let picker: Rc<RefCell<Option<LoggingPickerHandle>>> = Rc::new(RefCell::new(None));
        let (query, meal) = owner.with(|| {
            (
                RwSignal::new(String::new()),
                RwSignal::new(state["mealLabel"].as_str().unwrap_or("").to_owned()),
            )
        });
        let close = Rc::clone(&send);
        let target = Rc::clone(&picker);
        let search = owner.with(|| {
            UnsyncCallback::new(move |value: String| {
                query.set(value.clone());
                if let Some(handle) = target.borrow().as_ref() {
                    handle.search(value);
                }
            })
        });
        let mounted=owner.with(||mount_to(root.clone(),move||view!{
            <ion-header class="logging-modal__header">
                <ion-toolbar>
                    <div class="logging-modal__title-row">
                        <div>
                            <p class="logging-modal__eyebrow">"Thêm vào "{move||meal.get()}</p>
                            <h2 class="logging-modal__title">"Chọn món đã chuẩn bị"</h2>
                        </div>
                        <button type="button" class="logging-modal__close" aria-label="Đóng chọn món"
                            on:click=move |_|close(json!({"type":"close"}))>
                            <ion-icon name="close-outline" aria-hidden="true"></ion-icon>
                        </button>
                    </div>
                    <app-search-toolbar>
                        <label class="search-toolbar" aria-label="Tìm món ăn để thêm vào lịch" role="search">
                            <ion-icon class="search-icon" name="search-outline" aria-hidden="true"></ion-icon>
                            <input class="search-input" type="text" aria-label="Tìm món ăn để thêm vào lịch"
                                placeholder="Tìm món ăn" prop:value=move||query.get()
                                on:input=move|event|search.run(event_target_value(&event)) />
                            <Show when=move||!query.get().is_empty()>
                                <button class="search-clear" type="button" aria-label="Xóa tìm kiếm"
                                    on:click=move |_|search.run(String::new())>
                                    <span class="search-clear-dot">
                                        <ion-icon name="close-circle-outline" aria-hidden="true"></ion-icon>
                                    </span>
                                </button>
                            </Show>
                        </label>
                    </app-search-toolbar>
                </ion-toolbar>
            </ion-header>
            <ion-content class="logging-modal__content"><div class="logging-picker-body"></div></ion-content>
        }));
        let cb = Closure::new(move |event: JsValue| {
            if let Ok(mut a) = decode(&event) {
                if a["type"] == "ai" {
                    a["type"] = json!("pickerAi");
                }
                send(a);
            }
        });
        let handle = mount_logging_picker(
            find(&root, ".logging-picker-body")?,
            &state.to_string(),
            state["initialServings"].as_f64().unwrap_or(1.),
            cb.as_ref().unchecked_ref::<Function>().clone(),
        )?;
        *picker.borrow_mut() = Some(handle);
        Ok(Self {
            picker,
            _cb: cb,
            meal,
            unmount: Some(Box::new(move || drop(mounted))),
            owner,
        })
    }
    pub(super) fn update(&self, data: &Value) -> Result<(), JsValue> {
        let meal = data["mealLabel"].as_str().unwrap_or_default();
        if self.meal.with_untracked(|s| s != meal) {
            self.meal.set(meal.to_owned());
        }
        if let Some(h) = self.picker.borrow().as_ref() {
            h.update(&data.to_string())?;
        }
        Ok(())
    }
}
impl Drop for Logging {
    fn drop(&mut self) {
        self.picker.borrow_mut().take();
        if let Some(f) = self.unmount.take() {
            f();
        }
        self.owner.cleanup();
    }
}
