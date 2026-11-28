use crate::{
    management::model::number,
    region::{RegionHandle, mount},
};
use leptos::prelude::*;
use serde_json::Value;
use wasm_bindgen::prelude::*;
use web_sys::HtmlElement;
type Act = UnsyncCallback<(&'static str, String)>;
fn text(v: &Value) -> String {
    v.as_str().unwrap_or_default().to_owned()
}
fn picker_row(
    id: String,
    label: String,
    desc: String,
    selected: bool,
    compact: bool,
    kind: &'static str,
    send: Act,
) -> impl IntoView {
    let key = id.clone();
    view! {
        <li
            class="sheet-option"
            class:sheet-option--compact=compact
            class:selected=selected
            role="option"
            tabindex="0"
            aria-selected=selected.to_string()
            on:click=move |_| send.run((kind, id.clone()))
            on:keydown=move |e| {
                if matches!(e.key().as_str(), "Enter" | " ") {
                    e.prevent_default();
                    send.run((kind, key.clone()))
                }
            }
        >
            <div class="sheet-option-text">
                <span class="sheet-option-label">{label}</span>
                {(!desc.is_empty())
                    .then(|| view! { <span class="sheet-option-desc">{desc}</span> })}
            </div>
            {selected
                .then(|| {
                    view! {
                        <ion-icon class="sheet-option-check" name="checkmark-outline"></ion-icon>
                    }
                })}
        </li>
    }
}
fn picker(data: ReadSignal<Value>, send: Act) -> impl IntoView {
    let is_tag = data.with_untracked(|v| v["overlay"]["kind"] == "tag");
    let (query, set_query) = signal(String::new());
    let list = move |recent: bool| {
        data.with(|v| {
            let q = query.get().trim().to_lowercase();
            if recent && !q.is_empty() {
                return Vec::new();
            }
            v["overlay"][if recent { "recent" } else { "all" }]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|r| text(&r["name"]).to_lowercase().contains(&q))
                .cloned()
                .collect::<Vec<_>>()
        })
    };
    let items = move |rows: Vec<Value>, compact: bool| {
        rows.into_iter()
            .map(move |r| {
                let desc = if compact {
                    text(&r["category"])
                } else {
                    format!(
                        "{} · {} kcal/100g",
                        text(&r["category"]),
                        number(r["calories"].as_f64().unwrap_or_default())
                    )
                };
                picker_row(
                    text(&r["id"]),
                    text(&r["name"]),
                    desc,
                    false,
                    compact,
                    "selectIngredient",
                    send,
                )
            })
            .collect_view()
    };
    view! {
        <ion-header class="sheet-header">
            <ion-toolbar>
                <div class="sheet-title-row">
                    <h2 class="sheet-title" id="recipe-picker-title">
                        {if is_tag { "Chọn loại bữa" } else { "Chọn nguyên liệu" }}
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
                {(!is_tag)
                    .then(|| {
                        view! {
                            <ion-searchbar
                                class="sheet-search"
                                placeholder="Tìm kiếm"
                                prop:debounce=150
                                on:ionInput=move |event: web_sys::CustomEvent| {
                                    if let Ok(v) = js_sys::Reflect::get(
                                        &event.detail(),
                                        &"value".into(),
                                    ) {
                                        set_query.set(v.as_string().unwrap_or_default())
                                    }
                                }
                            ></ion-searchbar>
                        }
                    })}
            </ion-toolbar>
        </ion-header>
        <ion-content class="sheet-content">
            {if is_tag {
                let selection = data.with_untracked(|v| text(&v["form"]["meal_tag"]));
                view! {
                    <ul class="sheet-list" role="listbox" aria-labelledby="recipe-picker-title">
                        {[
                            ("breakfast", "Bữa sáng"),
                            ("lunch", "Bữa trưa"),
                            ("dinner", "Bữa tối"),
                        ]
                            .into_iter()
                            .map(|(id, name)| picker_row(
                                id.into(),
                                name.into(),
                                String::new(),
                                selection == id,
                                false,
                                "selectTag",
                                send,
                            ))
                            .collect_view()}
                    </ul>
                }
                    .into_any()
            } else {
                view! {
                    {move || {
                        let recent = list(true);
                        (!recent.is_empty())
                            .then(|| {
                                view! {
                                    <div class="sheet-section-header">"Gần đây"</div>
                                    <ul
                                        class="sheet-list sheet-list--compact"
                                        role="listbox"
                                        aria-label="Gần đây"
                                    >
                                        {items(recent, true)}
                                    </ul>
                                    <div class="sheet-section-divider" aria-hidden="true"></div>
                                    <div class="sheet-section-header">
                                        "Tất cả nguyên liệu"
                                    </div>
                                }
                            })
                    }}
                    {move || {
                        let rows = list(false);
                        if rows.is_empty() && list(true).is_empty() {
                            view! {
                                <div class="sheet-empty">"Không có lựa chọn phù hợp"</div>
                            }
                                .into_any()
                        } else {
                            view! {
                                <ul
                                    class="sheet-list"
                                    role="listbox"
                                    aria-labelledby="recipe-picker-title"
                                >
                                    {items(rows, false)}
                                </ul>
                            }
                                .into_any()
                        }
                    }}
                }
                    .into_any()
            }}
        </ion-content>
    }
}
fn grams(data: ReadSignal<Value>, send: Act) -> impl IntoView {
    let value = Memo::new(move |_| {
        data.with(|v| {
            v["overlay"]["grams"]
                .as_f64()
                .unwrap_or_default()
                .to_string()
        })
    });
    view! {
        <ion-header class="sheet-header">
            <ion-toolbar>
                <div class="sheet-title-row">
                    <h2 class="sheet-title">"Nhập trọng lượng (g)"</h2>
                    <button
                        class="sheet-close"
                        type="button"
                        aria-label="Đóng"
                        on:click=move |_| send.run(("dismiss", String::new()))
                    >
                        <ion-icon name="chevron-down-outline"></ion-icon>
                    </button>
                </div>
            </ion-toolbar>
        </ion-header>
        <ion-content class="sheet-content amount-sheet">
            <div class="sheet-card">
                <div class="amount-sheet__header">
                    <div>
                        <div class="ingredient-item__name">
                            {move || data.with(|v| text(&v["overlay"]["name"]))}
                        </div>
                        <div class="ingredient-item__detail">
                            {move || {
                                data.with(|v| {
                                    format!(
                                        "{} kcal",
                                        number(v["overlay"]["kcal"].as_f64().unwrap_or_default()),
                                    )
                                })
                            }}
                        </div>
                    </div>
                </div>
                <app-form-field>
                    <div class="form-field">
                        <div class="input-wrapper">
                            <label class="input-label" for="gram-draft-value">
                                "Trọng lượng (g)"
                            </label>
                            <input
                                id="gram-draft-value"
                                class="input-native"
                                type="number"
                                inputmode="decimal"
                                step="1"
                                min="0"
                                prop:value=move || value.get()
                                on:input=move |e| send.run(("grams", event_target_value(&e)))
                            />
                        </div>
                    </div>
                </app-form-field>
            </div>
            <div class="sheet-actions">
                <button
                    type="button"
                    class="btn-outline"
                    on:click=move |_| send.run(("dismiss", String::new()))
                >
                    "Hủy"
                </button>
                <button
                    type="button"
                    class="btn-cta"
                    on:click=move |_| send.run(("applyGrams", String::new()))
                >
                    {move || {
                        data.with(|v| {
                            if v["overlay"]["new"] == true { "Thêm" } else { "Cập nhật" }
                        })
                    }}
                </button>
            </div>
        </ion-content>
    }
}
fn proposal(data: ReadSignal<Value>, send: Act) -> impl IntoView {
    let rows =
        data.with_untracked(|v| v["overlay"]["rows"].as_array().cloned().unwrap_or_default());
    let n = |k: &str| rows.iter().filter(|r| r["kind"] == k).count();
    let counts = (n("existing"), n("new"), n("fuzzyConfirm"));
    let missing = move || {
        data.with(|v| {
            counts
                .2
                .saturating_sub(v["overlay"]["decisions"].as_object().map_or(0, |m| m.len()))
        })
    };
    view! {
        <ion-header class="dasf-header">
            <ion-toolbar class="dasf-toolbar">
                <ion-title class="dasf-title">"Gợi ý nguyên liệu từ AI"</ion-title>
                <button
                    class="dasf-close"
                    slot="end"
                    type="button"
                    aria-label="Đóng"
                    on:click=move |_| send.run(("dismiss", String::new()))
                >
                    <ion-icon name="close-outline"></ion-icon>
                </button>
            </ion-toolbar>
        </ion-header>
        <ion-content class="dasf-content">
            <p class="dasf-dish">
                "Món: "<strong>{move || data.with(|v| text(&v["overlay"]["dishName"]))}</strong>
            </p>
            <output class="dasf-summary">
                <span class="dasf-chip dasf-chip--existing">
                    {format!("{} đã có", counts.0)}
                </span>
                <span class="dasf-chip dasf-chip--new">{format!("{} mới", counts.1)}</span>
                {(counts.2 > 0)
                    .then(|| {
                        view! {
                            <span class="dasf-chip dasf-chip--fuzzy">
                                {format!("{} cần xác nhận", counts.2)}
                            </span>
                        }
                    })}
            </output>
            <ul class="dasf-list">
                {rows
                    .into_iter()
                    .enumerate()
                    .map(|(i, row)| {
                        let kind = text(&row["kind"]);
                        let name = text(&row["suggestedMatchName"]);
                        let label = match kind.as_str() {
                            "existing" => "Đã có",
                            "new" => "Mới",
                            _ => "Cần xác nhận",
                        };
                        let key = i.to_string();
                        let decision = move || {
                            data.with(|v| v["overlay"]["decisions"][i.to_string()].as_bool())
                        };
                        view! {
                            <li class=format!("dasf-row dasf-row--{kind}")>
                                <div class="dasf-row__head">
                                    <span class=format!(
                                        "dasf-badge dasf-badge--{kind}",
                                    )>{label}</span>
                                    <span class="dasf-row__name">{text(&row["name"])}</span>
                                    <span class="dasf-row__gram">
                                        {format!(
                                            "{}g",
                                            row["gramWeight"].as_f64().unwrap_or_default(),
                                        )}
                                    </span>
                                </div>
                                {(kind == "fuzzyConfirm")
                                    .then(|| {
                                        view! {
                                            <div class="dasf-fuzzy">
                                                <p class="dasf-fuzzy__hint">
                                                    "Có phải "<strong>{name.clone()}</strong>" không?"
                                                </p>
                                                <div class="dasf-fuzzy__actions">
                                                    <button
                                                        type="button"
                                                        class="dasf-pill"
                                                        class:dasf-pill--active=move || decision() == Some(true)
                                                        on:click=move |_| send.run(("accept", key.clone()))
                                                    >
                                                        {format!("Dùng \"{name}\"")}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        class="dasf-pill"
                                                        class:dasf-pill--active=move || decision() == Some(false)
                                                        on:click=move |_| send.run(("reject", i.to_string()))
                                                    >
                                                        "Tạo mới"
                                                    </button>
                                                </div>
                                            </div>
                                        }
                                    })}
                            </li>
                        }
                    })
                    .collect_view()}
            </ul>
        </ion-content>
        <div class="dasf-footer">
            {move || {
                (missing() > 0)
                    .then(|| {
                        view! {
                            <p class="dasf-footer__hint">
                                {move || {
                                    format!(
                                        "Còn {} mục chưa xác nhận. Nếu bỏ qua, sẽ tạo mới.",
                                        missing(),
                                    )
                                }}
                            </p>
                        }
                    })
            }} <div class="dasf-actions">
                <button
                    type="button"
                    class="dasf-btn dasf-btn--ghost"
                    on:click=move |_| send.run(("dismiss", String::new()))
                >
                    "Hủy"
                </button>
                <button
                    type="button"
                    class="dasf-btn dasf-btn--primary"
                    disabled=move || data.with(|v| v["applying"] == true)
                    on:click=move |_| send.run(("applyAi", String::new()))
                >
                    "Áp dụng"
                </button>
            </div>
        </div>
    }
}
#[wasm_bindgen(js_name=mountRecipeSheet)]
pub fn mount_sheet(
    root: HtmlElement,
    kind: &str,
    json: &str,
    act: js_sys::Function,
) -> Result<RegionHandle, JsValue> {
    match kind {
        "tag" | "ingredients" => mount::<Value, _>(root, json, act, picker),
        "grams" => mount::<Value, _>(root, json, act, grams),
        "recipeAi" => mount::<Value, _>(root, json, act, proposal),
        "delete" | "discard" => mount::<Value, _>(root, json, act, super::sheets::confirm),
        _ => Err(js_sys::Error::new("Unknown recipe sheet").into()),
    }
}
