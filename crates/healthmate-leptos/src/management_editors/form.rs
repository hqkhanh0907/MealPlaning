use crate::region::{RegionHandle, mount};
use leptos::prelude::*;
use serde::Deserialize;
use wasm_bindgen::prelude::*;
use web_sys::HtmlElement;

type Action = UnsyncCallback<(&'static str, String)>;
#[derive(Clone, PartialEq, Deserialize)]
struct Form {
    name: String,
}
#[derive(Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Screen {
    form: Form,
    editing: bool,
    name_error: String,
    saving: bool,
    ai_loading: bool,
    issue: String,
    offline: bool,
}
fn render(data: ReadSignal<Screen>, send: Action) -> impl IntoView {
    let edit = data.with_untracked(|d| d.editing);
    let invalid = move || data.with(|d| !d.name_error.is_empty());
    let name = Memo::new(move |_| data.with(|d| d.form.name.clone()));
    view! {
        <ion-header>
            <ion-toolbar>
                <ion-buttons slot="start">
                    <ion-back-button
                        text=""
                        aria-label="Quay lại"
                        class="show-back-button"
                        on:click=move |e| {
                            e.prevent_default();
                            e.stop_propagation();
                            send.run(("back", String::new()))
                        }
                    ></ion-back-button>
                </ion-buttons>
                <ion-title>
                    {if edit { "Sửa nguyên liệu" } else { "Thêm nguyên liệu" }}
                </ion-title>
                {edit
                    .then(|| {
                        view! {
                            <ion-buttons slot="end">
                                <button
                                    type="button"
                                    class="icon-button icon-button--danger"
                                    aria-label="Xóa nguyên liệu"
                                    on:click=move |_| send.run(("askDelete", String::new()))
                                >
                                    <ion-icon name="trash-outline" aria-hidden="true"></ion-icon>
                                </button>
                            </ion-buttons>
                        }
                    })}
            </ion-toolbar>
        </ion-header>
        <ion-content>
            <div class="form-content">
                {(!edit)
                    .then(|| {
                        view! {
                            <app-ai-offline-banner>
                                {move || {
                                    data.with(|d| d.offline)
                                        .then(|| {
                                            view! {
                                                <output class="ai-offline-banner" aria-live="polite">
                                                    <ion-icon
                                                        class="ai-offline-icon"
                                                        name="cloud-offline-outline"
                                                        aria-hidden="true"
                                                    ></ion-icon>
                                                    <span class="ai-offline-text">
                                                        "Cần kết nối mạng để dùng AI"
                                                    </span>
                                                </output>
                                            }
                                        })
                                }}
                            </app-ai-offline-banner>
                            <button
                                type="button"
                                class="btn-ai-lookup"
                                data-testid="btn-ask-ai"
                                disabled=move || {
                                    data.with(|d| d.ai_loading || d.offline || !d.issue.is_empty())
                                }
                                on:click=move |_| send.run(("askAi", String::new()))
                            >
                                {move || {
                                    if data.with(|d| d.ai_loading) {
                                        view! { <ion-spinner name="crescent"></ion-spinner> }
                                            .into_any()
                                    } else {
                                        view! {
                                            <ion-icon
                                                name="sparkles-outline"
                                                aria-hidden="true"
                                            ></ion-icon>
                                        }
                                            .into_any()
                                    }
                                }}
                                <span>
                                    {move || {
                                        data.with(|d| {
                                            if d.ai_loading {
                                                "Đang hỏi AI...".into()
                                            } else if d.offline {
                                                "Cần kết nối mạng để dùng AI".into()
                                            } else if !d.issue.is_empty() {
                                                d.issue.clone()
                                            } else {
                                                "Điền bằng AI".into()
                                            }
                                        })
                                    }}
                                </span>
                            </button>
                        }
                    })} <app-form-field>
                    <div class="form-field">
                        <div class="input-wrapper" class:invalid=invalid>
                            <label for="ingr-field-name" class="input-label" class:invalid=invalid>
                                "Tên nguyên liệu"
                            </label>
                            <input
                                class="input-native"
                                id="ingr-field-name"
                                prop:value=move || name.get()
                                aria-invalid=move || invalid().then_some("true")
                                aria-describedby=move || invalid().then_some("err-ingr-name")
                                on:input=move |e| send.run(("name", event_target_value(&e)))
                            />
                        </div>
                        {move || {
                            invalid()
                                .then(|| {
                                    view! {
                                        <div class="field-error" id="err-ingr-name" role="alert">
                                            {move || data.with(|d| d.name_error.clone())}
                                        </div>
                                    }
                                })
                        }}
                    </div>
                </app-form-field>
                <div data-editor-nutrients="" attr:appManagementView="ingredient"></div>
                {edit
                    .then(|| {
                        view! {
                            <button
                                type="button"
                                class="btn-outline btn-outline--full"
                                data-testid="open-dishes-using-sheet"
                                on:click=move |_| send.run(("openUsed", String::new()))
                            >
                                "Xem các món đang dùng nguyên liệu này"
                            </button>
                        }
                    })}
            </div>
        </ion-content>
        <ion-footer class="ion-no-border">
            <div class="sticky-save-bar">
                <ion-button
                    expand="block"
                    class="save-button"
                    prop:disabled=move || data.with(|d| d.saving)
                    on:click=move |_| send.run(("save", String::new()))
                >
                    {move || {
                        if data.with(|d| d.saving) {
                            "Đang lưu..."
                        } else if edit {
                            "Lưu thay đổi"
                        } else {
                            "Lưu nguyên liệu"
                        }
                    }}
                </ion-button>
            </div>
        </ion-footer>
    }
}
#[wasm_bindgen(js_name=mountIngredientEditor)]
pub fn mount_editor(
    root: HtmlElement,
    json: &str,
    action: js_sys::Function,
) -> Result<RegionHandle, JsValue> {
    mount::<Screen, _>(root, json, action, render)
}
