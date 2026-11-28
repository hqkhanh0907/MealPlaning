use crate::region::{RegionHandle, mount};
use leptos::prelude::*;
use serde_json::Value;
use wasm_bindgen::prelude::*;
use web_sys::HtmlElement;

type Action = UnsyncCallback<(&'static str, String)>;
fn text(v: &Value) -> String {
    v.as_str().unwrap_or("").to_owned()
}
pub(super) fn confirm(data: ReadSignal<Value>, send: Action) -> impl IntoView {
    let status = move || {
        data.with(|v| {
            if v["overlay"]["kind"] == "discard" {
                return (
                    String::from("Bỏ thay đổi?"),
                    "Bạn có thay đổi chưa lưu. Nếu rời khỏi màn hình này, các thay đổi sẽ bị mất."
                        .into(),
                    "Ở lại",
                    "Bỏ thay đổi",
                    false,
                    "discard",
                );
            }
            let dish = v["entity"] == "dish";
            match v["overlay"]["count"].as_u64() {
                None => (
                    "Đang kiểm tra...".into(),
                    (if dish {
                        "Đang kiểm tra kế hoạch ăn đang dùng món này."
                    } else {
                        "Đang kiểm tra món ăn đang dùng nguyên liệu này."
                    })
                    .into(),
                    "Giữ lại",
                    "Đang kiểm tra...",
                    true,
                    "confirmDelete",
                ),
                Some(0) => (
                    (if dish {
                        "Xóa món ăn?"
                    } else {
                        "Xóa nguyên liệu?"
                    })
                    .into(),
                    (if dish {
                        "Bạn có chắc muốn xóa món ăn này? Thao tác này không thể hoàn tác."
                    } else {
                        "Bạn có chắc muốn xóa nguyên liệu này? Thao tác này không thể hoàn tác."
                    })
                    .into(),
                    "Giữ lại",
                    "Xóa",
                    false,
                    "confirmDelete",
                ),
                Some(n) => (
                    "Không thể xóa".into(),
                    if dish {
                        "Món ăn này đang được dùng trong kế hoạch ăn nên chưa thể xóa.".into()
                    } else {
                        format!("Nguyên liệu này đang được dùng trong {n} món ăn.")
                    },
                    "Đóng",
                    "Đóng",
                    false,
                    "confirmDelete",
                ),
            }
        })
    };
    view! {
        <app-confirm-dialog>
            <div class="dialog-backdrop">
                <section
                    class="dialog"
                    role="alertdialog"
                    aria-modal="true"
                    aria-labelledby="dialog-title"
                    aria-describedby="dialog-message"
                >
                    <h2 id="dialog-title" class="dialog-title">
                        {move || status().0}
                    </h2>
                    <p id="dialog-message" class="dialog-message">
                        {move || status().1}
                    </p>
                    <div class="dialog-actions">
                        <button
                            class="dialog-btn-cancel"
                            type="button"
                            on:click=move |_| send.run(("dismiss", String::new()))
                        >
                            {move || status().2}
                        </button>
                        " "
                        <button
                            type="button"
                            class=move || {
                                if status().3 == "Xóa" || status().3 == "Bỏ thay đổi" {
                                    "dialog-btn-danger"
                                } else {
                                    "dialog-btn-primary"
                                }
                            }
                            disabled=move || status().4
                            on:click=move |_| send.run((status().5, String::new()))
                        >
                            {move || status().3}
                        </button>
                    </div>
                </section>
            </div>
        </app-confirm-dialog>
    }
}
fn categories(data: ReadSignal<Value>, send: Action) -> impl IntoView {
    let options = data.with_untracked(|v| v["categories"].as_array().cloned().unwrap_or_default());
    let selected = data.with_untracked(|v| {
        text(if v["overlay"]["ai"] == true {
            &v["preview"]["category"]
        } else {
            &v["form"]["category"]
        })
    });
    view! {
        <ion-header class="sheet-header">
            <ion-toolbar>
                <div class="sheet-title-row">
                    <h2 class="sheet-title" id="ingredient-category-title">
                        "Chọn nhóm nguyên liệu"
                    </h2>
                    <button
                        type="button"
                        class="sheet-close"
                        aria-label="Đóng"
                        on:click=move |_| send.run(("dismiss", String::new()))
                    >
                        <ion-icon name="close-outline"></ion-icon>
                    </button>
                </div>
            </ion-toolbar>
        </ion-header>
        <ion-content class="sheet-content">
            <ul class="sheet-list" role="listbox" aria-labelledby="ingredient-category-title">
                {options
                    .into_iter()
                    .map(|v| {
                        let name = text(&v);
                        let active = name == selected;
                        let key = name.clone();
                        let click = name.clone();
                        view! {
                            <li
                                class="sheet-option"
                                class:selected=active
                                role="option"
                                tabindex="0"
                                aria-selected=active.to_string()
                                on:click=move |_| send.run(("selectCategory", click.clone()))
                                on:keydown=move |e| {
                                    if matches!(e.key().as_str(), "Enter" | " ") {
                                        e.prevent_default();
                                        send.run(("selectCategory", key.clone()))
                                    }
                                }
                            >
                                <div class="sheet-option-text">
                                    <span class="sheet-option-label">{name}</span>
                                </div>
                                {active
                                    .then(|| {
                                        view! {
                                            <ion-icon
                                                class="sheet-option-check"
                                                name="checkmark-outline"
                                            ></ion-icon>
                                        }
                                    })}
                            </li>
                        }
                    })
                    .collect_view()}
            </ul>
        </ion-content>
    }
}
fn used_by(data: ReadSignal<Value>, send: Action) -> impl IntoView {
    let rows = move || data.with(|v| v["overlay"]["rows"].as_array().cloned());
    view! {
        <ion-header class="dus-header">
            <ion-toolbar class="dus-toolbar">
                <ion-title class="dus-title">
                    {move || match rows() {
                        None => "Đang tải…".into(),
                        Some(rows) if rows.is_empty() => {
                            "Không có món nào dùng nguyên liệu này".into()
                        }
                        Some(rows) => format!("Đang dùng trong {} món", rows.len()),
                    }}
                </ion-title>
                <button
                    type="button"
                    slot="end"
                    class="dus-close"
                    aria-label="Đóng"
                    on:click=move |_| send.run(("dismiss", String::new()))
                >
                    <ion-icon name="close-outline"></ion-icon>
                </button>
            </ion-toolbar>
        </ion-header>
        <ion-content class="dus-content">
            {move || {
                data
                    .with(|v| {
                        v["overlay"]["error"]
                            .as_str()
                            .map(|s| view! { <div class="dus-error">{s.to_owned()}</div> })
                    })
            }}
            {move || {
                rows()
                    .map(|list| {
                        if list.is_empty() && data.with(|v| v["overlay"]["error"].is_string()) {
                            ().into_any()
                        } else if list.is_empty() {
                            view! {
                                <div class="dus-empty">
                                    <ion-icon
                                        class="dus-empty__icon"
                                        name="restaurant-outline"
                                    ></ion-icon>
                                    <p class="dus-empty__text">
                                        "Nguyên liệu này chưa được dùng trong món ăn nào. Bạn có thể yên tâm sửa hoặc xoá."
                                    </p>
                                </div>
                            }
                                .into_any()
                        } else {
                            view! {
                                <ul class="dus-list" role="list">
                                    {list
                                        .into_iter()
                                        .map(|row| {
                                            let id = text(&row["id"]);
                                            let key = id.clone();
                                            let desc = text(&row["description"]);
                                            view! {
                                                <li
                                                    class="dus-row"
                                                    role="button"
                                                    tabindex="0"
                                                    on:click=move |_| send.run(("openDish", id.clone()))
                                                    on:keydown=move |e| {
                                                        if matches!(e.key().as_str(), "Enter" | " ") {
                                                            e.prevent_default();
                                                            send.run(("openDish", key.clone()))
                                                        }
                                                    }
                                                >
                                                    <div class="dus-row__main">
                                                        <div class="dus-row__name">{text(&row["name"])}</div>
                                                        {(!desc.is_empty())
                                                            .then(|| view! { <div class="dus-row__desc">{desc}</div> })}
                                                    </div>
                                                    <div class="dus-row__chevron" aria-hidden="true">
                                                        "›"
                                                    </div>
                                                </li>
                                            }
                                        })
                                        .collect_view()}
                                </ul>
                            }
                                .into_any()
                        }
                    })
            }}
        </ion-content>
    }
}
fn ai_preview(data: ReadSignal<Value>, send: Action) -> impl IntoView {
    let name = Memo::new(move |_| data.with(|v| text(&v["preview"]["name"])));
    let num = |id, action, label, index: usize| {
        let value = Memo::new(move |_| {
            data.with(|v| {
                v["preview"]["values"][index]
                    .as_f64()
                    .map(|n| n.to_string())
                    .unwrap_or_default()
            })
        });
        view! {
            <app-form-field>
                <div class="form-field">
                    <div class="input-wrapper">
                        <label class="input-label" for=id>
                            {label}
                        </label>
                        <input
                            id=id
                            class="input-native"
                            type="number"
                            inputmode="decimal"
                            min="0"
                            prop:value=move || value.get()
                            on:input=move |e| send.run((action, event_target_value(&e)))
                        />
                    </div>
                </div>
            </app-form-field>
        }
    };
    view! {
        <ion-header class="als-header">
            <ion-toolbar class="als-toolbar">
                <ion-title class="als-title">"Kết quả AI"</ion-title>
                <button
                    slot="end"
                    type="button"
                    class="als-close"
                    aria-label="Đóng"
                    on:click=move |_| send.run(("dismiss", String::new()))
                >
                    <ion-icon name="close-outline"></ion-icon>
                </button>
            </ion-toolbar>
        </ion-header>
        <ion-content class="als-content">
            <div class="als-form">
                {data
                    .with_untracked(|v| {
                        (v["preview"]["update"] == true)
                            .then(|| {
                                view! {
                                    <output class="als-update-banner">
                                        "Đang cập nhật "
                                        <strong>
                                            {format!("\"{}\"", text(&v["preview"]["name"]))}
                                        </strong>" đã có trong DB"
                                    </output>
                                }
                            })
                    })}
                <div class=move || {
                    data.with(|v| {
                        format!(
                            "als-confidence als-confidence--{}",
                            text(&v["preview"]["confidence"]),
                        )
                    })
                }>
                    {move || {
                        data.with(|v| match v["preview"]["confidence"].as_str() {
                            Some("high") => "Độ tin cậy cao",
                            Some("medium") => "Trung bình",
                            _ => "Thấp",
                        })
                    }}
                </div> <app-form-field>
                    <div class="form-field">
                        <div class="input-wrapper">
                            <label for="als-name" class="input-label">
                                "Tên nguyên liệu"
                            </label>
                            <input
                                class="input-native"
                                id="als-name"
                                type="text"
                                prop:value=move || name.get()
                                on:input=move |e| send.run(("ai:name", event_target_value(&e)))
                            />
                        </div>
                    </div>
                </app-form-field> <app-form-field>
                    <div class="form-field">
                        <div class="input-wrapper">
                            <label for="als-category" class="input-label">
                                "Nhóm"
                            </label>
                            <button
                                type="button"
                                id="als-category"
                                class="picker-trigger--floating"
                                on:click=move |_| send.run(("ai:category", String::new()))
                            >
                                <span>
                                    {move || data.with(|v| text(&v["preview"]["category"]))}
                                </span>
                                <ion-icon name="chevron-down-outline"></ion-icon>
                            </button>
                        </div>
                    </div>
                </app-form-field>
                <div class="als-grid">
                    {num("als-cal", "ai:calories", "Calories (kcal/100g)", 0)}
                    {num("als-pro", "ai:protein", "Protein (g/100g)", 1)}
                    {num("als-car", "ai:carbs", "Carbs (g/100g)", 2)}
                    {num("als-fat", "ai:fat", "Fat (g/100g)", 3)}
                    {num("als-fib", "ai:fiber", "Fiber (g/100g)", 4)}
                </div> <div class="als-actions">
                    <button
                        class="als-btn als-btn--ghost"
                        type="button"
                        on:click=move |_| send.run(("dismiss", String::new()))
                    >
                        "Hủy"
                    </button>
                    <button
                        class="als-btn als-btn--primary"
                        type="button"
                        disabled=move || {
                            crate::model::trimmed(&name.get()).is_empty()
                                || data.with(|v| v["saving"] == true)
                        }
                        on:click=move |_| send.run(("saveAi", String::new()))
                    >
                        "Lưu"
                    </button>
                </div>
            </div>
        </ion-content>
    }
}
#[wasm_bindgen(js_name=mountIngredientSheet)]
pub fn mount_sheet(
    root: HtmlElement,
    kind: &str,
    json: &str,
    send: js_sys::Function,
) -> Result<RegionHandle, JsValue> {
    match kind {
        "discard" | "delete" => mount::<Value, _>(root, json, send, confirm),
        "category" => mount::<Value, _>(root, json, send, categories),
        "usedBy" => mount::<Value, _>(root, json, send, used_by),
        "preview" => mount::<Value, _>(root, json, send, ai_preview),
        _ => Err(js_sys::Error::new("Invalid ingredient sheet").into()),
    }
}
