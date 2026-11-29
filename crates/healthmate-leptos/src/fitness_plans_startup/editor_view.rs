use crate::region::{RegionHandle, mount};
use leptos::prelude::*;
use serde_json::Value;
use wasm_bindgen::prelude::*;
use web_sys::HtmlElement;

type Snapshot = ReadSignal<Value>;
type Dispatch = UnsyncCallback<(&'static str, String)>;

fn text(value: &Value, field: &str) -> String {
    value[field].as_str().unwrap_or_default().to_owned()
}

fn weekday(value: &Value) -> u64 {
    value["dayOfWeek"].as_u64().unwrap_or_default()
}

fn weekday_label(day: u64) -> String {
    if day == 0 {
        "CN".into()
    } else {
        format!("T{}", day + 1)
    }
}

fn week_buttons(data: Snapshot, dispatch: Dispatch) -> impl IntoView {
    view! {
        <div class="editor-week" role="group" aria-label="Ngày trong tuần">
            <For
                each=move || data.with(|value| value["days"].as_array().cloned().unwrap_or_default())
                key=weekday
                children=move |day| {
                    let number = weekday(&day);
                    let label = weekday_label(number);
                    let detail = Memo::new(move |_| data.with(|value| {
                        value["days"].as_array().and_then(|days| {
                            days.iter().find(|day| weekday(day) == number)
                        }).cloned().unwrap_or_default()
                    }));
                    view! {
                        <button
                            type="button"
                            aria-pressed=move || data.with(|value| (value["day"] == number).to_string())
                            aria-label=move || format!("{}: {}", weekday_label(number), text(&detail.get(), "name"))
                            on:click=move |_| dispatch.run(("editorDay", number.to_string()))
                        >
                            <strong>{label}</strong>
                            <small>{move || detail.with(|day| {
                                if day["isRestDay"] == true {
                                    "Nghỉ".into()
                                } else {
                                    format!("{} bài", day["exercises"].as_array().map_or(0, Vec::len))
                                }
                            })}</small>
                        </button>
                    }
                }
            />
        </div>
    }
}

fn move_day(data: Snapshot, dispatch: Dispatch) -> impl IntoView {
    view! {
        <Show when=move || data.with(|value| value["selected"]["isRestDay"] == false)>
            <div class="input-wrapper">
                <label class="input-label" for="personal-plan-move">"Chuyển buổi sang"</label>
                <select
                    id="personal-plan-move"
                    class="input-native"
                    on:change=move |event| dispatch.run(("editorMove", event_target_value(&event)))
                >
                    <For
                        each=move || data.with(|value| value["days"].as_array().cloned().unwrap_or_default())
                        key=weekday
                        children=move |day| {
                            let number = weekday(&day);
                            view! {
                                <option value=number.to_string() prop:selected=move || data.with(|value| value["day"] == number)>
                                    {move || data.with(|value| {
                                        let name = value["days"].as_array().and_then(|days| {
                                            days.iter().find(|day| weekday(day) == number)
                                        }).map(|day| text(day, "name")).unwrap_or_default();
                                        format!("{} · {}", weekday_label(number), name)
                                    })}
                                </option>
                            }
                        }
                    />
                </select>
            </div>
        </Show>
    }
}

fn picker_disabled(data: Snapshot) -> bool {
    data.with(|value| value["saving"] == true || value["available"] != true)
}

fn exercises(data: Snapshot, dispatch: Dispatch) -> impl IntoView {
    view! {
        <For
            each=move || data.with(|value| value["exercises"].as_array().cloned().unwrap_or_default())
            key=|row| text(row, "exerciseId")
            children=move |row| {
                let id = text(&row, "exerciseId");
                let row_id = id.clone();
                let replace_id = id.clone();
                let expanded_id = id.clone();
                let exercise = Memo::new(move |_| data.with(|value| {
                    value["exercises"].as_array().and_then(|rows| {
                        rows.iter().find(|row| row["exerciseId"] == row_id)
                    }).cloned().unwrap_or_default()
                }));
                let title = move || exercise.with(|row| text(row, "title"));
                view! {
                    <div class="editor-exercise">
                        <div>
                            <strong>{title}</strong>
                            <p>{move || exercise.with(|row| {
                                format!("{} × {}–{} {} · nghỉ {} giây",
                                    row["sets"], row["repsMin"], row["repsMax"],
                                    text(row, "unit"), row["restSeconds"])
                            })}</p>
                        </div>
                        <div class="editor-actions">
                            <ion-button
                                size="small"
                                fill="clear"
                                aria-label=move || format!("Thay {}", title())
                                aria-expanded=move || data.with(|value| {
                                    (value["picker"] == true && value["replacing"] == expanded_id).to_string()
                                })
                                aria-haspopup="dialog"
                                data-plan-replace=replace_id.clone()
                                prop:disabled=move || picker_disabled(data)
                                on:click=move |_| dispatch.run(("editorPick", replace_id.clone()))
                            >"Thay bài"</ion-button>
                            <ion-button
                                size="small"
                                fill="clear"
                                aria-label=move || format!("Bỏ {}", title())
                                on:click=move |_| dispatch.run(("editorRemove", id.clone()))
                            >"Bỏ"</ion-button>
                        </div>
                    </div>
                }
            }
        />
    }
}

#[wasm_bindgen(js_name = mountTrainingPlanEditor)]
pub fn mount_editor(
    root: HtmlElement,
    json: &str,
    callback: js_sys::Function,
) -> Result<RegionHandle, JsValue> {
    mount::<Value, _>(root, json, callback, |data, dispatch| {
        let name = Memo::new(move |_| data.with(|value| text(value, "name")));
        let saving = move || data.with(|value| value["saving"] == true);
        let error = Memo::new(move |_| data.with(|value| text(value, "error")));
        view! {
            <ion-header>
                <ion-toolbar>
                    <ion-title>"Chỉnh giáo án"</ion-title>
                    <ion-buttons slot="end">
                        <ion-button prop:disabled=saving on:click=move |_| dispatch.run(("editorCancel", String::new()))>
                            "Hủy"
                        </ion-button>
                    </ion-buttons>
                </ion-toolbar>
            </ion-header>
            <ion-content class="editor-content">
                <div class="editor-form">
                    <Show when=move || !error.with(String::is_empty)>
                        <p class="plan-error" role="alert">{move || error.get()}</p>
                    </Show>
                    <div class="input-wrapper">
                        <label class="input-label" for="personal-plan-name">"Tên giáo án"</label>
                        <input
                            id="personal-plan-name"
                            class="input-native"
                            prop:value=move || name.get()
                            maxlength="80"
                            on:input=move |event| dispatch.run(("editorName", event_target_value(&event)))
                        />
                    </div>
                    {week_buttons(data, dispatch)}
                    <h2 tabindex="-1">{move || data.with(|value| {
                        let day = &value["selected"];
                        format!("{} · {}", weekday_label(weekday(day)), text(day, "name"))
                    })}</h2>
                    {move_day(data, dispatch)}
                    {exercises(data, dispatch)}
                    <Show when=move || data.with(|value| value["available"] == true)>
                        <div class="input-wrapper">
                            <label class="input-label" for="personal-plan-exercise">"Thêm bài tập"</label>
                            <button
                                id="personal-plan-exercise"
                                type="button"
                                class="picker-trigger--floating"
                                aria-haspopup="dialog"
                                disabled=saving
                                aria-expanded=move || data.with(|value| {
                                    (value["picker"] == true && value["replacing"].is_null()).to_string()
                                })
                                on:click=move |_| dispatch.run(("editorPick", String::new()))
                            >"Chọn bài tập"</button>
                        </div>
                    </Show>
                </div>
            </ion-content>
            <ion-footer>
                <ion-toolbar>
                    <ion-button
                        expand="block"
                        prop:disabled=move || saving() || name.with(|value| crate::model::trimmed(value).is_empty())
                        on:click=move |_| dispatch.run(("editorSave", String::new()))
                    >
                        {move || if saving() { "Đang lưu…" } else { "Lưu giáo án" }}
                    </ion-button>
                </ion-toolbar>
            </ion-footer>
        }
    })
}
