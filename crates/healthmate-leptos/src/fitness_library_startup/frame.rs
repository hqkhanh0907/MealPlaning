use crate::region::{RegionHandle, mount};
use leptos::prelude::*;
use serde_json::Value;
use wasm_bindgen::prelude::*;
use web_sys::HtmlElement;
type Action = UnsyncCallback<(&'static str, String)>;
type Data = ReadSignal<Value>;
fn field(d: Data, key: &str) -> String {
    d.with(|v| v[key].as_str().unwrap_or_default().to_owned())
}
fn choices<'a>(v: &'a Value, k: &str) -> impl Iterator<Item = (&'a str, &'a str)> {
    v[k].as_array()
        .into_iter()
        .flatten()
        .filter_map(|r| Some((r[0].as_str()?, r[1].as_str()?)))
}
fn name_for(d: Data, table: &str, key: &str) -> String {
    d.with(|v| {
        let id = v[key].as_str().unwrap_or_default();
        choices(&v["config"], table)
            .find_map(|(k, n)| (k == id).then(|| n.to_owned()))
            .unwrap_or_else(|| id.to_owned())
    })
}
fn chip(
    d: Data,
    send: Action,
    k: &'static str,
    selector: &'static str,
    prefix: &'static str,
    label: impl Fn() -> String + Copy + Send + Sync + 'static,
) -> impl IntoView {
    view! {
        <Show when=move || !field(d, k).is_empty()>
            <button
                class="eps-chip"
                type="button"
                data-filter-chip=selector
                aria-label=move || format!("{}{}", prefix, label())
                on:click=move |_| {
                    send
                        .run((
                            match k {
                                "muscle" => "clearMuscle",
                                "gear" => "clearGear",
                                _ => "clearPlace",
                            },
                            String::new(),
                        ))
                }
            >
                {label}
                <ion-icon name="close-outline" aria-hidden="true"></ion-icon>
            </button>
        </Show>
    }
}
fn results(d: Data, send: Action) -> impl IntoView {
    let query = Memo::new(move |_| field(d, "query"));
    view! {
        <div class="eps-search">
            <div class="input-wrapper">
                <label class="input-label" for="eps-search-input">
                    "Tìm bài tập"
                </label>
                <input
                    id="eps-search-input"
                    class="input-native"
                    type="search"
                    prop:value=move || query.get()
                    on:input=move |e| send.run(("query", event_target_value(&e)))
                    autocomplete="off"
                    inputmode="search"
                />
            </div>
            <button
                type="button"
                class="eps-button"
                data-picker-open-filters=""
                on:click=move |_| send.run(("openFilters", String::new()))
            >
                <ion-icon name="options-outline" aria-hidden="true"></ion-icon>
                " Bộ lọc"
            </button>
        </div>
        <Show when=move || d.with(|v| v["results"]["filtered"] == true)>
            <div class="eps-chips" role="group" aria-label="Bộ lọc đang bật">
                {chip(
                    d,
                    send,
                    "muscle",
                    "muscle",
                    "Bỏ lọc nhóm cơ ",
                    move || name_for(d, "muscles", "muscle"),
                )}
                {chip(
                    d,
                    send,
                    "gear",
                    "equipment",
                    "Bỏ lọc dụng cụ ",
                    move || name_for(d, "gear", "gear"),
                )}
                {chip(
                    d,
                    send,
                    "placeId",
                    "place",
                    "Bỏ lọc nơi tập ",
                    move || d.with(|v| super::text(&v["place"], "name")),
                )}
            </div>
        </Show>
        <div data-library-results=""></div>
    }
}
fn filters(d: Data, send: Action) -> impl IntoView {
    let places = Memo::new(move |_| {
        d.with(|v| {
            v["places"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|p| super::text(p, "id"))
                .collect::<Vec<_>>()
        })
    });
    let muscles = Memo::new(move |_| {
        d.with(|v| {
            choices(&v["config"], "muscles")
                .map(|(k, l)| (k.to_owned(), l.to_owned()))
                .collect::<Vec<_>>()
        })
    });
    let gears = Memo::new(move |_| {
        d.with(|v| {
            choices(&v["config"], "gear")
                .map(|(k, l)| (k.to_owned(), l.to_owned()))
                .collect::<Vec<_>>()
        })
    });
    view! {
        <div class="eps-filters">
            <fieldset>
                <legend>"Nơi tập"</legend>
                <div class="eps-chips">
                    <button
                        type="button"
                        class="eps-chip"
                        aria-pressed=move || field(d, "placeId").is_empty().to_string()
                        on:click=move |_| send.run(("place", String::new()))
                    >
                        "Tất cả"
                    </button>
                    <For
                        each=move || places.get()
                        key=|id| id.clone()
                        children=move |id| {
                            let id = StoredValue::new(id);
                            view! {
                                <button
                                    type="button"
                                    class="eps-chip"
                                    data-place-id=id.get_value()
                                    aria-pressed=move || {
                                        (field(d, "placeId") == id.get_value()).to_string()
                                    }
                                    on:click=move |_| send.run(("place", id.get_value()))
                                >
                                    {move || {
                                        d
                                            .with(|v| {
                                                v["places"]
                                                    .as_array()
                                                    .into_iter()
                                                    .flatten()
                                                    .find(|p| p["id"] == id.get_value())
                                                    .map(|p| super::text(p, "name"))
                                                    .unwrap_or_default()
                                            })
                                    }}
                                </button>
                            }
                        }
                    />
                </div>
                <Show when=move || d.with(|v| v["placeError"] == true)>
                    <p class="eps-note" role="alert">
                        "Không mở được hồ sơ nơi tập."
                    </p>
                    <button
                        type="button"
                        class="eps-button"
                        on:click=move |_| send.run(("reloadPlaces", String::new()))
                    >
                        "Thử lại"
                    </button>
                </Show>
                <Show when=move || d.with(|v| v["place"].is_object())>
                    <p class="eps-note">
                        {move || {
                            d
                                .with(|v| match v["place"]["equipment"].as_array() {
                                    None => "Chưa khai báo dụng cụ.".into(),
                                    Some(r) if r.is_empty() => "Không có dụng cụ.".into(),
                                    Some(r) => format!("{} loại dụng cụ.", r.len()),
                                })
                        }}
                    </p>
                    <button
                        type="button"
                        class="eps-button"
                        data-place-edit=""
                        on:click=move |_| send.run(("editPlace", String::new()))
                    >
                        "Sửa tên và dụng cụ"
                    </button>
                </Show>
            </fieldset>
            <fieldset>
                <legend>"Nhóm cơ"</legend>
                <div class="eps-chips">
                    <button
                        type="button"
                        class="eps-chip"
                        aria-pressed=move || field(d, "muscle").is_empty().to_string()
                        on:click=move |_| send.run(("muscle", String::new()))
                    >
                        "Tất cả"
                    </button>
                    <For
                        each=move || muscles.get()
                        key=|(k, _)| k.clone()
                        children=move |(k, l)| {
                            let key = StoredValue::new(k);
                            view! {
                                <button
                                    type="button"
                                    class="eps-chip"
                                    data-muscle=key.get_value()
                                    aria-pressed=move || {
                                        (field(d, "muscle") == key.get_value()).to_string()
                                    }
                                    on:click=move |_| send.run(("muscle", key.get_value()))
                                >
                                    {l}
                                </button>
                            }
                        }
                    />
                </div>
            </fieldset>
            <div class="input-wrapper">
                <label class="input-label" for="eps-filter-equipment">
                    "Dụng cụ muốn tìm"
                </label>
                <select
                    id="eps-filter-equipment"
                    class="input-native"
                    prop:value=move || field(d, "gear")
                    on:change=move |e| send.run(("gear", event_target_value(&e)))
                >
                    <option value="">"Tất cả"</option>
                    <For
                        each=move || gears.get()
                        key=|(k, _)| k.clone()
                        children=move |(k, l)| {
                            view! {
                                <option value=k.clone() data-equipment-filter=k>
                                    {l}
                                </option>
                            }
                        }
                    />
                </select>
            </div>
        </div>
    }
}
fn place(d: Data, send: Action) -> impl IntoView {
    let inventory = Memo::new(move |_| {
        d.with(|v| {
            choices(v, "inventory")
                .map(|(k, l)| (k.to_owned(), l.to_owned()))
                .collect::<Vec<_>>()
        })
    });
    let name = Memo::new(move |_| field(d, "placeName"));
    let search = Memo::new(move |_| field(d, "inventoryQuery"));
    view! {
        <fieldset
            class="eps-filters eps-place-fields"
            disabled=move || d.with(|v| v["saving"] == true)
            aria-label="Hồ sơ nơi tập"
        >
            <app-form-field>
                <div class="form-field">
                    <div class="input-wrapper">
                        <label class="input-label" for="eps-place-name">
                            "Tên nơi tập"
                        </label>
                        <input
                            id="eps-place-name"
                            class="input-native"
                            maxlength="48"
                            prop:value=move || name.get()
                            on:input=move |e| send.run(("placeName", event_target_value(&e)))
                        />
                    </div>
                </div>
            </app-form-field>
            <div class="input-wrapper">
                <label class="input-label" for="eps-inventory-search">
                    "Tìm dụng cụ"
                </label>
                <input
                    id="eps-inventory-search"
                    class="input-native"
                    type="search"
                    prop:value=move || search.get()
                    on:input=move |e| send.run(("inventory", event_target_value(&e)))
                    autocomplete="off"
                    inputmode="search"
                />
            </div>
            <fieldset>
                <legend>
                    {move || {
                        d
                            .with(|v| {
                                format!(
                                    "Dụng cụ hiện có · {}",
                                    v["placeGear"].as_array().map_or(0, Vec::len),
                                )
                            })
                    }}
                </legend>
                <div class="eps-inventory">
                    <For
                        each=move || inventory.get()
                        key=|(k, _)| k.clone()
                        children=move |(k, l)| {
                            let key = StoredValue::new(k);
                            view! {
                                <label class="eps-inventory__item">
                                    <input
                                        type="checkbox"
                                        data-inventory-key=key.get_value()
                                        prop:checked=move || {
                                            d
                                                .with(|v| {
                                                    v["placeGear"]
                                                        .as_array()
                                                        .is_some_and(|r| r.iter().any(|e| e == &key.get_value()))
                                                })
                                        }
                                        on:change=move |_| send.run(("toggleGear", key.get_value()))
                                    />
                                    <span>{l}</span>
                                </label>
                            }
                        }
                    />
                    <Show when=move || inventory.with(Vec::is_empty)>
                        <p class="eps-note">
                            "Không tìm thấy dụng cụ. Hãy đổi từ khóa."
                        </p>
                    </Show>
                </div>
            </fieldset>
            <Show when=move || d.with(|v| v["saveError"] == true)>
                <p class="eps-note" role="alert">
                    "Không lưu được nơi tập. Hãy thử lại."
                </p>
            </Show>
        </fieldset>
    }
}
fn tabs(send: Action) -> impl IntoView {
    view! {
        <div class="apple-tab-bar" data-library-navigation="">
            <ion-tab-bar
                slot="bottom"
                prop:selectedTab="exercises"
                selected-tab="exercises"
                aria-label="Tập luyện"
            >
                {[
                    ("today", "Hôm nay", "barbell-outline"),
                    ("plans", "Giáo án", "calendar-outline"),
                    ("exercises", "Bài tập", "library-outline"),
                    ("history", "Lịch sử", "time-outline"),
                ]
                    .into_iter()
                    .map(|(tab, name, icon)| {
                        let url = format!("/training/{tab}");
                        let selected = tab == "exercises";
                        view! {
                            <ion-tab-button
                                tab=tab
                                href=url.clone()
                                data-testid=format!("workout-tab-{tab}")
                                prop:selected=selected
                                on:click=move |e| {
                                    e.prevent_default();
                                    if tab != "exercises" {
                                        send.run(("navigate", url.clone()))
                                    }
                                }
                            >
                                <ion-icon name=icon aria-hidden="true"></ion-icon>
                                <ion-label>{name}</ion-label>
                            </ion-tab-button>
                        }
                    })
                    .collect_view()}
            </ion-tab-bar>
        </div>
    }
}
fn screen(d: Data, send: Action, selection: bool) -> impl IntoView {
    let mode = Memo::new(move |_| field(d, "view"));
    view! {
        <ion-header class="eps-header">
            <ion-toolbar class="eps-toolbar">
                <Show when=move || !selection || mode.get() != "results"><button
                    type="button"
                    slot="start"
                    class="eps-icon-button"
                    data-picker-back=""
                    aria-label="Quay lại"
                    disabled=move || d.with(|v| v["saving"] == true)
                    on:click=move |_| send.run(("back", String::new()))
                >
                    <ion-icon name="arrow-back-outline" aria-hidden="true"></ion-icon>
                </button></Show>
                <ion-title class="eps-title" tabindex="-1">
                    {move || match mode.get().as_str() {
                        "place" => "Dụng cụ nơi tập",
                        "filters" => "Lọc bài tập",
                        "results" if selection => "Chọn bài tập",
                        _ => "Bài tập",
                    }}
                </ion-title>
                <Show when=move || selection && mode.get() == "results">
                    <button slot="end" class="eps-icon-button eps-close" type="button"
                        aria-label="Đóng bộ chọn bài tập" on:click=move |_| send.run(("close", String::new()))>
                        <ion-icon name="close-outline" aria-hidden="true"></ion-icon>
                    </button>
                </Show>
            </ion-toolbar>
        </ion-header>
        <ion-content class="eps-content">
            <div class="library-region" hidden=move || mode.get() != "results">
                {results(d, send)}
            </div>
            <div class="library-region" hidden=move || mode.get() != "filters">
                {filters(d, send)}
            </div>
            <div class="library-region" hidden=move || mode.get() != "place">
                {place(d, send)}
            </div>
        </ion-content>
        <Show when=move || mode.get() == "filters">
            <ion-footer class="eps-footer">
                <Show when=move || d.with(|v| v["results"]["filtered"] == true)>
                    <button
                        type="button"
                        class="eps-button"
                        data-picker-clear=""
                        on:click=move |_| send.run(("reset", String::new()))
                    >
                        "Bỏ bộ lọc"
                    </button>
                </Show>
                <button
                    class="eps-button eps-button--primary"
                    type="button"
                    data-picker-show-results=""
                    on:click=move |_| send.run(("showResults", String::new()))
                >
                    {move || {
                        d
                            .with(|v| {
                                format!(
                                    "Xem {} bài tập",
                                    v["results"]["total"].as_u64().unwrap_or_default(),
                                )
                            })
                    }}
                </button>
            </ion-footer>
        </Show>
        <Show when=move || mode.get() == "place">
            <ion-footer class="eps-footer">
                <button
                    type="button"
                    class="eps-button eps-button--primary"
                    data-place-save=""
                    disabled=move || {
                        d
                            .with(|v| {
                                let n = v["placeName"].as_str().unwrap_or_default();
                                v["saving"] == true || crate::model::trimmed(n).is_empty()
                                    || n.encode_utf16().count() > 48
                            })
                    }
                    on:click=move |_| send.run(("savePlace", String::new()))
                >
                    {move || {
                        if d.with(|v| v["saving"] == true) {
                            "Đang lưu…"
                        } else {
                            "Lưu nơi tập"
                        }
                    }}
                </button>
            </ion-footer>
        </Show>
        <Show when=move || !field(d, "error").is_empty()>
            <div class="library-error" role="alert">
                {move || field(d, "error")}
                " "
                <button type="button" on:click=move |_| send.run(("retry", String::new()))>
                    "Thử lại"
                </button>
            </div>
        </Show>
        {(!selection).then(|| tabs(send))}
    }
}
#[wasm_bindgen(js_name=mountFitnessLibraryFrame)]
pub fn frame(
    root: HtmlElement,
    json: &str,
    callback: js_sys::Function,
    selection: Option<bool>,
) -> Result<RegionHandle, JsValue> {
    mount::<Value, _>(root, json, callback, move |d, send| {
        screen(d, send, selection.unwrap_or(false))
    })
}
#[wasm_bindgen(js_name=mountFitnessLibraryGuide)]
pub fn guide(
    root: HtmlElement,
    json: &str,
    callback: js_sys::Function,
) -> Result<RegionHandle, JsValue> {
    mount::<Value, _>(root, json, callback, |d, send| {
        view! {
            <ion-header>
                <ion-toolbar>
                    <ion-title>"Cách thực hiện"</ion-title>
                    <ion-buttons slot="end">
                        <ion-button on:click=move |_| {
                            send.run(("dismissGuide", String::new()))
                        }>"Đóng"</ion-button>
                    </ion-buttons>
                </ion-toolbar>
            </ion-header>
            <ion-content>{crate::fitness_startup::guide::view(d, send)}</ion-content>
        }
    })
}
