use super::finder::{AVOID_CHOICES, QUICK_GEAR};
use crate::region::{RegionHandle, mount};
use healthmate_domain::{
    fitness::{exercise_name, is_timed_exercise},
    recommendation::{PlannedExercise, WorkoutPlanOption, workout_day_name},
};
use js_sys::Function;
use leptos::prelude::*;
use serde_json::Value;
use wasm_bindgen::prelude::*;
use web_sys::HtmlElement;

type Data = ReadSignal<Value>;
type Action = UnsyncCallback<(&'static str, String)>;

fn str_value(value: &Value) -> &str {
    value.as_str().unwrap_or_default()
}

fn text(data: Data, key: &'static str) -> String {
    data.with(|v| str_value(&v[key]).to_owned())
}

fn list(value: &Value) -> impl Iterator<Item = &Value> {
    value.as_array().into_iter().flatten()
}

fn rows(data: Data, key: &'static str) -> Vec<Value> {
    data.with(|d| list(&d[key]).cloned().collect())
}

fn includes(data: Data, field: &'static str, key: &str) -> bool {
    data.with(|d| list(&d[field]).any(|v| v == key))
}

fn yes(value: bool) -> &'static str {
    if value { "true" } else { "false" }
}

fn send(action: Action, kind: &'static str, key: &str) {
    action.run((kind, key.to_owned()));
}

fn chip(
    action: Action,
    kind: &'static str,
    key: &'static str,
    label: &'static str,
    pressed: impl Fn() -> bool + Send + Sync + Clone + 'static,
) -> impl IntoView {
    view! {
        <button type="button" aria-pressed=move || yes(pressed()) on:click=move |_| send(action, kind, key)>
            {label}
        </button>
    }
}

fn gear_chip(data: Data, action: Action, key: String, label: String) -> impl IntoView {
    let key = StoredValue::new(key);
    view! {
        <button type="button" data-finder-gear=key.get_value()
            aria-pressed=move || yes(key.with_value(|key| includes(data, "equipment", key)))
            on:click=move |_| key.with_value(|key| send(action, "finderGear", key))>
            {label}
        </button>
    }
}

fn gear_pair(data: Data, key: &str) -> Option<(String, String)> {
    data.with(|d| {
        let pair = list(&d["gear"]).find(|pair| pair[0] == key)?;
        Some((key.to_owned(), str_value(&pair[1]).to_owned()))
    })
}

fn equipment(data: Data, action: Action) -> impl IntoView {
    view! {
        <Show when=move || data.with(|d| d["placeName"].is_string())>
            <fieldset>
                <legend>{move || format!("Dụng cụ tại {}", text(data, "placeName"))}</legend>
                <div class="chips">
                    <button type="button" data-finder-gear="none"
                        aria-pressed=move || yes(data.with(|d| d["equipment"].as_array().is_some_and(Vec::is_empty)))
                        on:click=move |_| send(action, "finderGear", "none")>
                        "Không có dụng cụ"
                    </button>
                    <For
                        each=move || {
                            QUICK_GEAR.into_iter().filter_map(|key| gear_pair(data, key)).collect::<Vec<_>>()
                        }
                        key=|(key,label)| (key.clone(),label.clone())
                        children=move |(key,label)| gear_chip(data, action, key, label)
                    />
                </div>
                <details open=move || data.with(|d| d["moreGear"] == true)>
                    <summary on:click=move |event| {
                        event.prevent_default();
                        send(action, "finderMoreGear", "");
                    }>"Dụng cụ khác"</summary>
                    <Show when=move || data.with(|d| d["moreGear"] == true)>
                        <div class="chips">
                            <For
                            each=move || data.with(|d| {
                                list(&d["gear"])
                                    .filter(|pair| !QUICK_GEAR.contains(&str_value(&pair[0])))
                                    .map(|pair| (str_value(&pair[0]).to_owned(),str_value(&pair[1]).to_owned()))
                                    .collect::<Vec<_>>()
                            })
                            key=|(key,label)| (key.clone(),label.clone())
                            children=move |(key,label)| gear_chip(data, action, key, label)
                            />
                        </div>
                    </Show>
                </details>
            </fieldset>
        </Show>
    }
}

fn avoid(data: Data, action: Action) -> impl IntoView {
    view! {
        <fieldset>
            <legend>"Bạn cần tránh động tác nào?"</legend>
            <div class="chips">
                {
                    [
                        ("none", "Không có"),
                        ("select", "Chọn động tác"),
                        ("unclear", "Chưa xác định"),
                    ]
                    .into_iter()
                    .map(|(key,label)| {
                        view! {
                            <button type="button" data-finder-avoid=key
                                aria-pressed=move || yes(data.with(|d| match key {
                                    "none" => d["avoid"].as_array().is_some_and(Vec::is_empty),
                                    "select" => d["editingAvoid"] == true,
                                    _ => d["avoid"] == "unclear",
                                }))
                                on:click=move |_| send(action, "finderAvoid", key)>
                                {label}
                            </button>
                        }
                    })
                    .collect_view()
                }
            </div>
            <Show when=move || data.with(|d| d["editingAvoid"] == true)>
                <div class="chips secondary">
                    {AVOID_CHOICES.into_iter().map(move |(key,label)| {
                        chip(action, "finderMovement", key, label, move || includes(data, "avoid", key))
                    }).collect_view()}
                    <button type="button" on:click=move |_| send(action, "finderAvoid", "unclear")>
                        "Động tác khác hoặc cần hướng dẫn riêng"
                    </button>
                </div>
            </Show>
        </fieldset>
    }
}

fn form(data: Data, action: Action) -> impl IntoView {
    view! {
        <fieldset>
            <legend>"Bạn rảnh ngày nào?"</legend>
            <div class="chips weekdays">
                {[(1,"T2"),(2,"T3"),(3,"T4"),(4,"T5"),(5,"T6"),(6,"T7"),(0,"CN")]
                    .into_iter().map(move |(day, short)| {
                        view! {
                            <button type="button" aria-label=workout_day_name(day) data-finder-day=day
                                aria-pressed=move || yes(data.with(|d| list(&d["weekdays"]).any(|v| v.as_f64() == Some(f64::from(day)))))
                                on:click=move |_| send(action, "finderDay", &day.to_string())>
                                {short}
                            </button>
                        }
                    }).collect_view()}
            </div>
        </fieldset>
        <div class="input-wrapper">
            <label class="input-label" for="finder-minutes">"Số phút mỗi buổi"</label>
            <input class="input-native" id="finder-minutes" type="number" inputmode="numeric" min="1" step="1"
                placeholder="Ví dụ 30" prop:value=move || text(data,"minutes")
                on:input=move |e| send(action,"finderMinutes",&event_target_value(&e)) />
        </div>
        <fieldset>
            <legend>"Nơi tập mặc định"</legend>
            <div class="chips">
                <For
                    each=move || rows(data, "places")
                    key=|p| (str_value(&p["id"]).to_owned(),str_value(&p["name"]).to_owned())
                    children=move |place| {
                        let key = StoredValue::new(str_value(&place["id"]).to_owned());
                        let name = str_value(&place["name"]).to_owned();
                        let label = name.clone();
                        view! {
                            <button type="button" data-finder-place=name
                                aria-pressed=move || yes(key.with_value(|key| data.with(|d| d["placeId"] == key.as_str())))
                                on:click=move |_| key.with_value(|key| send(action,"finderPlace",key))>
                                {label}
                            </button>
                        }
                    }
                />
            </div>
        </fieldset>
        {equipment(data, action)}
        {avoid(data, action)}
        <Show when=move || data.with(|d| list(&d["weekdays"]).count() >= 4)>
            <fieldset>
                <legend>"Lượng tập gần đây"</legend>
                <div class="chips">
                    {chip(action,"finderFamiliar","false","Mới tập hoặc vừa quay lại",move || data.with(|d| d["familiar"] != true))}
                    {chip(action,"finderFamiliar","true","Đã quen tập 4–6 buổi mỗi tuần",move || data.with(|d| d["familiar"] == true))}
                </div>
            </fieldset>
        </Show>
        <ion-button expand="block" data-finder-submit=""
            disabled=move || data.with(|d| d["busy"] == true)
            prop:disabled=move || data.with(|d| d["busy"] == true)
            on:click=move |_| send(action,"finderSubmit","")>
            "Xem đề xuất"
        </ion-button>
    }
}

fn exercise_list(draft: Vec<PlannedExercise>, allow_timed: bool) -> impl IntoView {
    view! {
        <ul>
            {draft.into_iter().map(|item| {
                let p = item.prescription;
                let unit = if allow_timed && is_timed_exercise(&item.exercise_id) { "giây" } else { "lần" };
                let name = exercise_name(&item.exercise_id).to_owned();
                let prescription = format!("{} hiệp × {}–{} {} · nghỉ {} giây",p.sets,p.reps_min,p.reps_max,unit,p.rest_seconds);
                view!{<li><strong>{name}</strong><small>{prescription}</small></li>}
            }).collect_view()}
        </ul>
    }
}

fn option_card(
    data: Data,
    action: Action,
    option: WorkoutPlanOption,
    group: &'static str,
) -> impl IntoView {
    let option_id = format!("{}:{}", group, option.source_id);
    let source = StoredValue::new(option.source_id);
    let confirmed = move || source.with_value(|source| includes(data, "confirmations", source));
    let busy = move || data.with(|d| d["busy"] == true) || !confirmed();
    view! {
        <article class="preview">
            <h4>{option.name}</h4>
            <p>{format!("{} buổi/tuần · {} hiệp/tuần · buổi dài nhất khoảng {} phút.",
                option.frequency, option.sets_per_week, option.max_minutes)}</p>
            <p>{move || format!("Dụng cụ tại {} đủ cho các bài trong mẫu.",text(data,"placeName"))}</p>
            {option.shifted.then(|| view! {<p>"Đã dời lịch theo ngày rảnh. Danh sách bài và khoảng cách giữa các buổi giữ nguyên."</p>})}
            {option.shortened.then(|| view! {<p>{move || format!("Giảm số hiệp để vừa {} phút. Giữ nguyên các bài và thời gian nghỉ.",text(data,"minutes"))}</p>})}
            {option.days.into_iter().filter(|day| !day.is_rest_day).map(|day| view! {
                <details>
                    <summary>{format!("{} · {}",workout_day_name(day.day_of_week),day.name)}</summary>
                    {exercise_list(day.exercises, true)}
                </details>
            }).collect_view()}
            {move || data.with(|d| d["activePlan"]["name"].as_str().map(|name| view! {
                <small>{format!("Giáo án hiện tại: {name}")}</small>
            }))}
            <label class="confirm-option">
                <input type="checkbox" prop:checked=confirmed
                    on:change=move |_| source.with_value(|source| send(action,"finderConfirm",source)) />
                "Tôi có thể thực hiện các bài và chọn mức tạ phù hợp cho mẫu này."
            </label>
            {(option.frequency >= 4).then(|| view! {
                 <small>{format!("So sánh {} hiệp với lượng tập gần đây của bạn trước khi chọn.",option.sets_per_week)}</small>
            })}
            <ion-button size="small" disabled=busy prop:disabled=busy
                on:click=move |_| send(action,"finderApply",&option_id)>
                {if option.adjusted { "Áp dụng bản điều chỉnh" } else { "Dùng giáo án này" }}
            </ion-button>
        </article>
    }
}

fn review(data: Data, action: Action) -> impl IntoView {
    let recommended = move || {
        data.with(|d| {
            d["result"]["status"] == "ready"
                && (list(&d["frequencies"]).count() <= 1 || d["answeredFrequency"] == true)
        })
    };
    let result_options = move |key: &'static str| {
        data.with(|d| {
            serde_json::from_value::<Vec<WorkoutPlanOption>>(d["result"][key].clone())
                .unwrap_or_default()
        })
    };
    let regular = Memo::new(move |_| result_options("plans"));
    let shortened = Memo::new(move |_| result_options("shortPlans"));
    let composed = Memo::new(move |_| {
        data.with(|d| {
            let exercises = serde_json::from_value::<Vec<PlannedExercise>>(d["session"].clone())
                .unwrap_or_default();
            (
                exercises,
                str_value(&d["sessionPlace"]).to_owned(),
                d["sessionMinutes"].as_i64().unwrap_or_default(),
            )
        })
    });
    view! {
        <p role="status">{move || data.with(|d| str_value(&d["result"]["explanation"]).to_owned())}</p>
        <Show when=move || data.with(|d| list(&d["frequencies"]).count() > 1)>
            <fieldset>
                <legend>"Bạn muốn tập mấy buổi mỗi tuần?"</legend>
                <div class="chips">
                    <For
                        each=move || data.with(|d| list(&d["frequencies"]).filter_map(Value::as_u64).collect::<Vec<_>>())
                        key=|value| *value
                        children=move |value| view! {
                            <button type="button" aria-pressed=move || yes(data.with(|d| d["frequency"].as_f64() == Some(value as f64)))
                                on:click=move |_| send(action,"finderFrequency",&value.to_string())>
                                {format!("{value} buổi")}
                            </button>
                        }
                    />
                    {chip(action,"finderFrequency","","Xem tất cả",
                        move || data.with(|d| d["answeredFrequency"] == true && d["frequency"].is_null()))}
                </div>
            </fieldset>
        </Show>
        <Show when=recommended>
            {move || regular.with(|options| options.first().cloned().map(|option| view! {
                <h3>"Giáo án gợi ý"</h3>
                {option_card(data, action, option, "regular")}
            }))}
            <Show when=move || regular.with(Vec::is_empty)>
                {move || {
                    let (draft, name, minutes) = composed.get();
                    if draft.is_empty() {
                        view! {
                            <p>"Chưa có buổi phù hợp với thời gian, dụng cụ và động tác đã chọn. Bạn có thể chỉnh điều kiện hoặc tập tự do."</p>
                        }.into_any()
                    } else {
                        view! {
                            <section class="preview">
                                <h3>"Buổi gợi ý hôm nay"</h3>
                                <p>{format!("Một buổi riêng cho {name} · khoảng {minutes} phút.")}</p>
                                {exercise_list(draft, false)}
                                <ion-button data-finder-start-composed=""
                                    disabled=move || data.with(|d| d["busy"] == true)
                                    prop:disabled=move || data.with(|d| d["busy"] == true)
                                    on:click=move |_| send(action,"finderComposed","")>
                                    "Bắt đầu buổi này"
                                </ion-button>
                            </section>
                        }.into_any()
                    }
                }}
            </Show>
            <Show when=move || regular.with(|options| options.len() > 1)>
                <h3>"Mẫu khác để so sánh"</h3>
                {move || regular.get().into_iter().skip(1).map(|option| option_card(data, action, option, "regular")).collect_view()}
            </Show>
            <Show when=move || shortened.with(|options| !options.is_empty())>
                <h3>"Lựa chọn giảm số hiệp"</h3>
                {move || shortened.get().into_iter().map(|option| option_card(data, action, option, "short")).collect_view()}
            </Show>
        </Show>
        <ion-button fill="outline" disabled=move || data.with(|d| d["busy"] == true)
            prop:disabled=move || data.with(|d| d["busy"] == true)
            on:click=move |_| send(action,"finderEdit","")>
            "Chỉnh điều kiện tập"
        </ion-button>
    }
}

fn saved_days(days: Vec<Value>, action: Action, dumbbell_template: bool) -> impl IntoView {
    view! {
        {days.into_iter().filter(|day| day["is_rest_day"] == 0).enumerate().map(|(index, day)| {
            let weekday = day["day_of_week"].as_u64().unwrap_or_default();
            let label = if weekday == 0 { "Chủ nhật".to_owned() } else { format!("Thứ {}",weekday + 1) };
            let title = format!("{} · {}",label,str_value(&day["name"]));
            view! {
                <details class="preview-day" open=index == 0>
                    <summary>{title}</summary>
                    <ul>
                        {list(&day["exercises"]).map(|exercise| {
                            let name = exercise["exercise_name_vi"].as_str().filter(|s| !s.is_empty())
                                .unwrap_or_else(|| str_value(&exercise["exercise_name"])).to_owned();
                            let purpose = str_value(&exercise["purpose"]).to_owned();
                            let exercise_id = str_value(&exercise["exercise_id"]).to_owned();
                            view! {
                                <li>
                                    <strong>{name}</strong><br />{purpose}<br />
                                    <button type="button" class="guide-link"
                                        on:click=move |_| send(action,"guide",&exercise_id)>
                                        "Cách thực hiện"
                                    </button>
                                </li>
                            }
                        }).collect_view()}
                    </ul>
                </details>
            }
        }).collect_view()}
        {dumbbell_template.then(|| view! {
            <p>"Mỗi tuần có 4 hiệp trực tiếp cho từng nhóm trong mẫu: đùi trước, ngực, lưng và đùi sau. Đây là mẫu khởi đầu cho người lớn khỏe mạnh."</p>
            <p>"Mẫu chọn 2 hiệp × 8–12 lần trong khoảng tham khảo cho người mới. Mốc nghỉ 90 giây dùng để ước tính thời lượng. Bạn có thể nghỉ thêm và tự chọn mức tạ."</p>
            <p>
                <a href="https://pubmed.ncbi.nlm.nih.gov/19204579/" target="_blank" rel="noopener noreferrer">"ACSM 2009 · số hiệp và số lần"</a>
                <br />
                <a href="https://pmc.ncbi.nlm.nih.gov/articles/PMC12965823/" target="_blank" rel="noopener noreferrer">"ACSM 2026 · tần suất và cá nhân hóa"</a>
            </p>
        })}
    }
}

fn saved(data: Data, action: Action) -> impl IntoView {
    view! {
        <Show when=move || data.with(|d| list(&d["saved"]).next().is_some())>
            <section class="saved">
                <h3>"Giáo án đã lưu"</h3>
                <For
                    each=move || rows(data,"saved")
                    key=|plan| plan.to_string()
                    children=move |plan| {
                        let id = StoredValue::new(str_value(&plan["id"]).to_owned());
                        let name = str_value(&plan["name"]).to_owned();
                        let active = plan["is_active"] == 1;
                        let frequency = plan["frequency"].as_u64().unwrap_or_default();
                        let summary = format!("{frequency} buổi/tuần{}", if active { " · Đang dùng" } else { "" });
                        let detail = Memo::new(move |_| id.with_value(|id| data.with(|d| d["details"][id.as_str()].clone())));
                        let busy = move || data.with(|d| d["busy"] == true);
                        view! {
                            <article>
                                <strong>{name}</strong>
                                <small>{summary}</small>
                                <app-plan-preview>
                                    <details open=move || detail.with(|value| !value.is_null())>
                                        <summary on:click=move |event| {
                                            event.prevent_default();
                                            let kind = if detail.with(Value::is_null) { "finderDetails" } else { "finderDetailsClose" };
                                            id.with_value(|id| send(action,kind,id));
                                        }>"Xem trước giáo án"</summary>
                                        {move || match detail.get() {
                                            Value::Null => ().into_any(),
                                            Value::Bool(true) => view! {<p role="status">"Đang đọc giáo án…"</p>}.into_any(),
                                            Value::Bool(false) => view! {
                                                <p role="alert">
                                                    "Chưa đọc được giáo án. "
                                                    <button type="button" on:click=move |_| {
                                                        id.with_value(|id| send(action,"finderDetailsRetry",id));
                                                    }>"Thử lại"</button>
                                                </p>
                                            }.into_any(),
                                            Value::Array(days) => saved_days(
                                                days,
                                                action,
                                                id.with_value(|id| id == "plan_two_dumbbells_floor"),
                                            ).into_any(),
                                            _ => ().into_any(),
                                        }}
                                    </details>
                                </app-plan-preview>
                                {(!active).then(|| view! {
                                    <ion-button size="small" fill="outline" disabled=busy prop:disabled=busy
                                        on:click=move |_| id.with_value(|id| send(action,"finderApplySaved",id))>
                                        "Dùng giáo án đã lưu"
                                    </ion-button>
                                })}
                            </article>
                        }
                    }
                />
            </section>
        </Show>
    }
}

pub(super) fn mount_finder(
    host: HtmlElement,
    json: &str,
    action: Function,
) -> Result<RegionHandle, JsValue> {
    mount(host, json, action, |data: Data, action| {
        let busy = move || data.with(|d| d["busy"] == true);
        view! {
            <app-workout-plan-finder>
                <section aria-labelledby="finder-heading" class="finder">
                    <h2 id="finder-heading">"Tìm giáo án phù hợp"</h2>
                    <Show when=move || data.with(|d| d["error"].as_str().is_some_and(|message| !message.is_empty()))>
                        <p role="alert" class="error">{move || text(data,"error")}</p>
                    </Show>
                    <Show when=move || data.with(|d| d["loading"] == true)>
                        <p role="status">"Đang tải lịch và nơi tập…"</p>
                    </Show>
                    <Show when=move || data.with(|d| d["loading"] != true && list(&d["places"]).next().is_none())>
                        <ion-button fill="outline" on:click=move |_| send(action,"finderLoad","")>
                            "Thử lại"
                        </ion-button>
                    </Show>
                    <Show when=move || data.with(|d| d["loading"] != true && list(&d["places"]).next().is_some())>
                        {saved(data, action)}
                        <Show when=move || data.with(|d| d["adult"] != true)>
                            <p>{move || data.with(|d| str_value(&d["result"]["explanation"]).to_owned())}</p>
                        </Show>
                        <Show when=move || data.with(|d| d["adult"] == true && d["reviewing"] != true)>
                            {form(data, action)}
                        </Show>
                        <Show when=move || data.with(|d| d["adult"] == true && d["reviewing"] == true)>
                            {review(data, action)}
                        </Show>
                        <ion-button expand="block" fill="clear" data-finder-free="" disabled=busy prop:disabled=busy
                            on:click=move |_| send(action,"finderFree","")>
                            "Bắt đầu tập tự do"
                        </ion-button>
                    </Show>
                </section>
            </app-workout-plan-finder>
        }
    })
}
