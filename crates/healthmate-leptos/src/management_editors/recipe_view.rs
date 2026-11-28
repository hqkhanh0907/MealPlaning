use crate::region::{RegionHandle, mount};
use leptos::prelude::*;
use serde_json::Value;
use wasm_bindgen::prelude::*;
use web_sys::HtmlElement;

type Action = UnsyncCallback<(&'static str, String)>;
fn s(v: &Value) -> String {
    v.as_str().unwrap_or_default().into()
}
fn view(data: ReadSignal<Value>, send: Action) -> impl IntoView {
    let edit = data.with_untracked(|v| v["editing"] == true);
    let name = Memo::new(move |_| data.with(|v| s(&v["form"]["name"])));
    let desc = Memo::new(move |_| data.with(|v| s(&v["form"]["description"])));
    let portions = Memo::new(move |_| {
        data.with(|v| {
            v["servings"]
                .as_f64()
                .map(|n| n.to_string())
                .unwrap_or_default()
        })
    });
    let name_invalid = move || data.with(|v| !s(&v["nameError"]).is_empty());
    let serving_invalid = move || data.with(|v| !s(&v["servingError"]).is_empty());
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
                <ion-title>{if edit { "Sửa món" } else { "Thêm món" }}</ion-title>
                {edit
                    .then(|| {
                        view! {
                            <ion-buttons slot="end">
                                <button
                                    type="button"
                                    class="icon-button icon-button--danger"
                                    aria-label="Xóa món ăn"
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
                                    data.with(|v| {
                                        (v["offline"] == true)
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
                                    })
                                }}
                            </app-ai-offline-banner>
                        }
                    })} <div class="section-label">"Thông tin cơ bản"</div> <app-form-field>
                    <div class="form-field">
                        <div class="input-wrapper" class:invalid=name_invalid>
                            <label
                                class="input-label"
                                class:invalid=name_invalid
                                for="dish-field-name"
                            >
                                "Tên món ăn"
                            </label>
                            <div class="dish-name-editor" data-name=move || name.get()>
                                <textarea
                                    id="dish-field-name"
                                    class="input-native dish-name-input"
                                    rows="1"
                                    wrap="soft"
                                    enterkeyhint="done"
                                    prop:value=move || name.get()
                                    aria-invalid=move || name_invalid().then_some("true")
                                    aria-describedby=move || {
                                        name_invalid().then_some("err-dish-name")
                                    }
                                    on:input=move |e| send.run(("name", event_target_value(&e)))
                                ></textarea>
                            </div>
                        </div>
                        {move || {
                            name_invalid()
                                .then(|| {
                                    view! {
                                        <div class="field-error" id="err-dish-name" role="alert">
                                            {move || data.with(|v| s(&v["nameError"]))}
                                        </div>
                                    }
                                })
                        }}
                    </div>
                </app-form-field>
                {(!edit)
                    .then(|| {
                        view! {
                            {move || {
                                data.with(|v| {
                                    (v["aiEntry"] == true && v["offline"] != true
                                        && s(&v["issue"]).is_empty())
                                        .then(|| {
                                            view! {
                                                <p class="section-hint">
                                                    "Nhập tên món rồi chọn Điền bằng AI."
                                                </p>
                                            }
                                        })
                                })
                            }}
                            <button
                                type="button"
                                class="btn-ai-lookup"
                                data-testid="btn-ask-ai"
                                disabled=move || {
                                    data.with(|v| {
                                        v["aiLoading"] == true || v["offline"] == true
                                            || !s(&v["issue"]).is_empty()
                                    })
                                }
                                on:click=move |_| send.run(("askAi", String::new()))
                            >
                                {move || {
                                    if data.with(|v| v["aiLoading"] == true) {
                                        view! {
                                            <ion-spinner
                                                name="crescent"
                                                aria-hidden="true"
                                            ></ion-spinner>
                                        }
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
                                        data.with(|v| {
                                            if v["aiLoading"] == true {
                                                "Đang hỏi AI…".into()
                                            } else if v["offline"] == true {
                                                "Cần kết nối mạng để dùng AI".into()
                                            } else if !s(&v["issue"]).is_empty() {
                                                s(&v["issue"])
                                            } else {
                                                "Điền bằng AI".into()
                                            }
                                        })
                                    }}
                                </span>
                            </button>
                        }
                    })} <div attr:appManagementView="dishNutrition" data-editor-nutrition=""></div>
                <app-form-field>
                    <div class="form-field">
                        <div class="input-wrapper">
                            <label class="input-label" for="dish-field-description">
                                "Mô tả"
                            </label>
                            <textarea
                                id="dish-field-description"
                                class="input-native input-native--textarea"
                                rows="2"
                                prop:value=move || desc.get()
                                on:input=move |e| send.run(("description", event_target_value(&e)))
                            ></textarea>
                        </div>
                    </div>
                </app-form-field> <div class="form-row-2col">
                    <app-form-field>
                        <div class="form-field">
                            <div class="input-wrapper">
                                <label class="input-label" for="dish-field-meal-tag">
                                    "Loại bữa"
                                </label>
                                <button
                                    type="button"
                                    id="dish-field-meal-tag"
                                    class="picker-trigger--floating"
                                    on:click=move |_| send.run(("tag", String::new()))
                                >
                                    <span>
                                        {move || {
                                            data.with(|v| match v["form"]["meal_tag"].as_str() {
                                                Some("breakfast") => "Bữa sáng",
                                                Some("lunch") => "Bữa trưa",
                                                Some("dinner") => "Bữa tối",
                                                _ => "Chọn loại bữa (tuỳ chọn)",
                                            })
                                        }}
                                    </span>
                                    <ion-icon
                                        name="chevron-down-outline"
                                        aria-hidden="true"
                                    ></ion-icon>
                                </button>
                            </div>
                        </div>
                    </app-form-field>
                    <app-form-field>
                        <div class="form-field">
                            <div class="input-wrapper" class:invalid=serving_invalid>
                                <label
                                    class="input-label"
                                    class:invalid=serving_invalid
                                    for="dish-field-servings"
                                >
                                    "Số phần ăn"
                                </label>
                                <input
                                    id="dish-field-servings"
                                    class="input-native"
                                    type="number"
                                    inputmode="decimal"
                                    step="0.5"
                                    prop:value=move || portions.get()
                                    aria-invalid=move || serving_invalid().then_some("true")
                                    aria-describedby=move || {
                                        serving_invalid().then_some("err-dish-servings")
                                    }
                                    on:input=move |e| send.run(("servings", event_target_value(&e)))
                                />
                            </div>
                            {move || {
                                serving_invalid()
                                    .then(|| {
                                        view! {
                                            <div
                                                id="err-dish-servings"
                                                class="field-error"
                                                role="alert"
                                            >
                                                {move || data.with(|v| s(&v["servingError"]))}
                                            </div>
                                        }
                                    })
                            }}
                        </div>
                    </app-form-field>
                </div><div attr:appManagementView="dishItems" data-editor-items=""></div>
            </div>
        </ion-content>
        <ion-footer class="ion-no-border">
            <div class="sticky-save-bar">
                <ion-button
                    expand="block"
                    class="save-button"
                    prop:disabled=move || data.with(|v| v["saving"] == true)
                    on:click=move |_| send.run(("save", String::new()))
                >
                    {move || {
                        if data.with(|v| v["saving"] == true) {
                            "Đang lưu..."
                        } else if edit {
                            "Lưu thay đổi"
                        } else {
                            "Lưu món ăn"
                        }
                    }}
                </ion-button>
            </div>
        </ion-footer>
    }
}
#[wasm_bindgen(js_name=mountRecipeEditor)]
pub fn mount_recipe(
    root: HtmlElement,
    json: &str,
    send: js_sys::Function,
) -> Result<RegionHandle, JsValue> {
    mount::<Value, _>(root, json, send, view)
}
