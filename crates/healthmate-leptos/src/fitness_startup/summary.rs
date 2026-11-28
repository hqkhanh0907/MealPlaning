use super::*;
use healthmate_domain::fitness::{
    ProgressionSet, is_timed_exercise, load_factor, load_label, numeric_progression_load,
};
use leptos::prelude::*;
type Send = UnsyncCallback<(&'static str, String)>;
fn logged(ex: &Value) -> Vec<&Value> {
    ex["sets"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|s| s["status"] == "logged")
        .collect()
}
fn current(ex: &Value) -> Option<f64> {
    let sets = ex["sets"].as_array()?;
    numeric_progression_load(
        ex["exercise_id"].as_str()?,
        ex["planned_max"].as_f64(),
        ex["planned_sets"].as_f64(),
        sets.iter().map(|s| ProgressionSet {
            weight_kg: s["weight_kg"].as_f64().unwrap_or(f64::NAN),
            reps: s["reps"].as_f64().unwrap_or(f64::NAN),
            logged_repetition: s["status"] == "logged"
                && s["legacy_unit_unknown"] != 1
                && s["duration_seconds"].is_null(),
            easy: s["effort"] == "easy",
        }),
    )
}
fn top(ex: &Value, sets: &[&Value]) -> String {
    let factor = load_factor(&text(ex, "exercise_id"));
    let best = sets
        .iter()
        .filter(|s| s["legacy_unit_unknown"] != 1 && s["duration_seconds"].is_null())
        .max_by(|a, b| {
            a["weight_kg"]
                .as_f64()
                .partial_cmp(&b["weight_kg"].as_f64())
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| a["reps"].as_i64().cmp(&b["reps"].as_i64()))
        });
    let Some(s) = best else {
        return String::new();
    };
    format!(
        "{} kg{} × {} lần",
        super::frame::number(s["weight_kg"].as_f64().unwrap_or(0.) / f64::from(factor)),
        if factor == 2 { " mỗi tay" } else { "" },
        s["reps"]
    )
}
fn row(ex: &Value) -> AnyView {
    let sets = logged(ex);
    if sets.is_empty() {
        return ().into_any();
    }
    let id = text(ex, "exercise_id");
    let sec = sets
        .iter()
        .filter_map(|s| s["duration_seconds"].as_f64())
        .sum::<f64>();
    let measure = if is_timed_exercise(&id) {
        if sec > 0. {
            format!("{} giây", super::frame::number(sec))
        } else {
            "Chưa rõ thời gian".into()
        }
    } else {
        format!(
            "{} kg",
            super::frame::number(ex["total_volume"].as_f64().unwrap_or(0.))
        )
    };
    let best = top(ex, &sets);
    let name = super::frame::title(ex).to_owned();
    view!{<li class="wsm-row"><div class="wsm-row__main"><strong>{name}</strong><span>{sets.len()}" hiệp · "{measure}</span></div>{(!best.is_empty()).then(||view!{<span class="wsm-row__top">{best}</span>})}</li>}.into_any()
}
fn note(ex: &Value, key: &str, send: Send) -> AnyView {
    let num = logged(ex).len();
    let target = ex["planned_sets"].as_f64().unwrap_or(0.);
    if num == 0 || num as f64 >= target {
        return ().into_any();
    }
    let name = super::frame::title(ex).to_owned();
    let id = key.to_owned();
    let saved = text(ex, "completion_note");
    let input = format!("reason-{key}");
    let note = RwSignal::new(String::new());
    let hidden = RwSignal::new(false);
    let choice = if saved.is_empty() {
        view!{<p>"Bạn muốn ghi lại lý do?"</p><div class="wsm-actions">{["Hết giờ","Tạ quá nặng","Đau khi tập"].into_iter().map(move|n|view!{<button type="button" on:click=move |_|note.set(n.into())>{n}</button>}).collect_view()}</div>
 <div class="input-wrapper"><label class="input-label" for=input.clone()>"Lý do"</label><input class="input-native" id=input type="text" maxlength="300" prop:value=move||note.get() on:input=move|e|note.set(event_target_value(&e))/></div>
 <div class="wsm-actions"><button type="button" disabled=move||note.get().trim().is_empty() on:click=move |_|send.run(("saveNote",json!([id,note.get_untracked()]).to_string()))>"Lưu lý do"</button><button type="button" on:click=move |_|hidden.set(true)>"Bỏ qua"</button></div>}.into_any()
    } else {
        view! {<p>"Lý do đã ghi · "{saved}</p>}.into_any()
    };
    view!{<section class="wsm-choice" hidden=move||hidden.get()><h3>{name}</h3><p>"Bạn ghi "{num}" trong "{super::frame::number(target)}" hiệp dự kiến."</p>{choice}</section>}.into_any()
}
fn next(ex: &Value, key: &str, send: Send) -> AnyView {
    let Some(current) = current(ex) else {
        return ().into_any();
    };
    let exercise = text(ex, "exercise_id");
    let factor = f64::from(load_factor(&exercise));
    let label = load_label(&exercise);
    let kept = RwSignal::new(false);
    let initial = ex["next_weight_kg"]
        .as_f64()
        .or_else(|| ex["known_heavier_kg"].as_f64());
    let field = RwSignal::new(
        initial
            .map(|n| (n / factor).to_string())
            .unwrap_or_default(),
    );
    let id = key.to_owned();
    let keep_id = id.clone();
    let name = super::frame::title(ex).to_owned();
    let amount = text(ex, "planned_max");
    let amount = if amount.is_empty() {
        ex["planned_max"].to_string()
    } else {
        amount
    };
    let n = ex["sets"].as_array().map_or(0, Vec::len);
    let html_id = format!("next-{key}");
    let unit = if factor == 2. { "kg mỗi tay" } else { "kg" };
    let valid = move || {
        field
            .get()
            .trim()
            .parse::<f64>()
            .ok()
            .map(|v| v * factor)
            .filter(|v| v.is_finite() && *v > current && *v <= 500.)
    };
    let body = if let Some(n) = ex["next_weight_kg"].as_f64() {
        view! {<p>"Đã lưu "{(n/factor).to_string()}" "{unit}" cho lần tới."</p>}.into_any()
    } else {
        let hint = if ex["known_heavier_kg"].is_number() {
            "Mức điền sẵn là mức cao hơn gần nhất bạn từng dùng tại đây."
        } else {
            "Nếu muốn tăng, nhập mức tạ có sẵn tại nơi tập."
        };
        view!{<div hidden=move||kept.get()><p>{hint}</p><div class="input-wrapper"><label class="input-label" for=html_id.clone()>{label}</label><input class="input-native" id=html_id type="number" inputmode="decimal" min="0" step="any" prop:value=move||field.get() on:input=move|e|field.set(event_target_value(&e))/></div><div class="wsm-actions"><button type="button" disabled=move||valid().is_none() on:click=move |_|{if let Some(value)=valid(){send.run(("nextLoad",json!([id,value]).to_string()));}}>"Xác nhận tăng"</button><button type="button" on:click=move |_|{kept.set(true);send.run(("nextLoad",json!([keep_id,null]).to_string()));}>"Giữ mức hiện tại"</button></div></div><p hidden=move||!kept.get()>"Đã chọn giữ mức tạ."</p>}.into_any()
    };
    view!{<section class="wsm-choice"><h3>{name}</h3><p>"Bạn đạt ít nhất "{amount}" lần trong "{n}" hiệp cùng mức tạ và đánh dấu Dễ ở hiệp cuối."</p>{body}</section>}.into_any()
}
pub(super) fn view(data: ReadSignal<Value>, send: Send) -> impl IntoView {
    move || {
        let s = data.get();
        let items = s["exercises"].as_array().cloned().unwrap_or_default();
        let rows = items
            .iter()
            .filter(|ex| !logged(ex).is_empty())
            .map(row)
            .collect::<Vec<_>>();
        view! {
        {(!rows.is_empty()).then(||view!{<section class="wsm-list" aria-label="Bài đã tập"><h3 class="wsm-list__title">"Bài đã tập"</h3><ul role="list">{rows}</ul></section>})}
        {items.iter().map(|ex|note(ex,&text(ex,"id"),send)).collect_view()}
        {items.iter().map(|ex|next(ex,&text(ex,"id"),send)).collect_view()}
        }
    }
}
