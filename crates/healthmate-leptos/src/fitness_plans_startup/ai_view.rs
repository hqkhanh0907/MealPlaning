use crate::region::{RegionHandle, mount};
use healthmate_domain::fitness::{exercise_name, is_timed_exercise};
use leptos::prelude::*;
use serde_json::Value;
use wasm_bindgen::JsValue;
use web_sys::HtmlElement;

pub(super) fn mount_ai(
    host: HtmlElement,
    initial: &str,
    callback: js_sys::Function,
) -> Result<RegionHandle, JsValue> {
    mount::<Value, _>(host, initial, callback, |data, send| {
        let busy = move || data.with(|v| v["busy"] == true);
        let active = move || data.with(|v| v["active"] == true);
        view! {
            <Show when=move||data.with(|v|v["visible"]==true)>
                <div class="ai-plan-callout">
                    <div class="ai-plan-callout__text">
                        <strong>"Soạn bản nháp bằng AI"</strong>
                        {move||data.with(|v|v["issue"].as_str().or(v["rationale"].as_str()).map(|s|s.to_owned())).map(|s|view!{<small>{s}</small>})}
                    </div>
                    <ion-button fill="outline" size="small"
                        prop:disabled=move|| busy()||active()||data.with(|v|!v["issue"].is_null())
                        aria-label=move||if active(){"Đang có buổi tập, hoàn thành trước khi tạo giáo án AI"}else{"Tạo giáo án AI riêng"}
                        on:click=move |_|send.run(("aiGenerate",String::new()))>
                        <ion-icon slot="start" name="sparkles-outline"></ion-icon>
                        {move||if busy(){"Đang soạn…"}else{"Soạn bản nháp"}}
                    </ion-button>
                </div>
                {move||data.with(|v|v["draft"].as_object().cloned()).map(|draft| {
                    let text=|s:&str|draft[s].as_str().unwrap_or_default().to_owned();
                    let days=draft["days"].as_array().cloned().unwrap_or_default().into_iter()
                        .filter(|day|day["isRestDay"]==false).map(|d|{
                            let weekday=d["dayOfWeek"].as_u64().unwrap_or(0);
                            let label=if weekday==0{"Chủ nhật".into()}else{format!("Thứ {}",weekday+1)};
                            let name=d["name"].as_str().unwrap_or_default().to_owned();
                            let rows=d["exercises"].as_array().into_iter().flatten().map(|e|{
                                let id=e["exerciseId"].as_str().unwrap_or_default();
                                let unit=if is_timed_exercise(id){"giây"}else{"lần"};
                                let number=|key:&str|ryu_number(&e[key]);
                                let label=format!("{} · {} × {}–{} {} · nghỉ {} giây",exercise_name(id),number("sets"),number("repsMin"),number("repsMax"),unit,number("restSeconds"));
                                view!{<li>{label}</li>}
                            }).collect_view();
                            view!{<h3>{label}" · "{name}</h3><ul>{rows}</ul>}
                        }).collect_view();
                    view!{
                    <section aria-label="Xem trước giáo án AI" class="fitness-card">
                        <h2>{text("name")}</h2><p>{text("description")}</p><p>{text("rationale")}</p>
                        {days}<p>"Kiểm tra ngày tập, thời lượng và dụng cụ của từng bài trước khi chọn."</p>
                        <ion-button prop:disabled=move||busy()||active() on:click=move |_|send.run(("aiAccept",String::new()))>"Dùng giáo án này"</ion-button>
                        <ion-button fill="clear" on:click=move |_|send.run(("aiDismiss",String::new()))>"Bỏ bản nháp"</ion-button>
                    </section>}
                })}
            </Show>
        }
    })
}
fn ryu_number(value: &Value) -> String {
    value.as_f64().map(|n| n.to_string()).unwrap_or_default()
}
