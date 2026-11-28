use js_sys::{Array, Function, Object, Promise, Reflect};
use std::collections::HashMap;
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::JsFuture;

fn property(o: &JsValue, key: &str) -> Result<JsValue, JsValue> {
    Reflect::get(o, &key.into())
}

fn week_totals(dates: &Array, plans: &Array, profile_target: f64) -> Result<Array, JsValue> {
    let mut by_date = HashMap::new();
    for plan in plans.iter() {
        if let Some(date) = property(&plan, "date")?.as_string() {
            by_date.insert(date, plan);
        }
    }
    let totals = Array::new();
    for (date, label) in dates.iter().zip(["T2", "T3", "T4", "T5", "T6", "T7", "CN"]) {
        let mut count = 0_u32;
        let mut logged = 0.;
        let mut planned = 0.;
        let mut target = if profile_target <= 0. {
            0.
        } else {
            profile_target
        };
        if let Some(plan) = date.as_string().and_then(|d| by_date.get(&d)) {
            if let Some(daily) = property(plan, "target_calories")?
                .as_f64()
                .filter(|n| *n > 0.)
            {
                target = daily;
            }
            for slot in Array::from(&property(plan, "meal_slots")?).iter() {
                for dish in Array::from(&property(&slot, "planned_dishes")?).iter() {
                    count += 1;
                    let kcal = property(&dish, "effective_calories")?
                        .as_f64()
                        .unwrap_or(0.);
                    if property(&dish, "is_completed")?.as_f64() == Some(1.) {
                        logged += kcal;
                    } else {
                        planned += kcal;
                    }
                }
            }
        }
        let row = Object::new();
        for (key, value) in [
            ("date", date),
            ("label", label.into()),
            ("dotCount", count.into()),
            ("loggedCal", logged.into()),
            ("plannedCal", planned.into()),
            ("targetCal", target.into()),
            ("hasPlan", (count > 0).into()),
        ] {
            Reflect::set(&row, &key.into(), &value)?;
        }
        totals.push(&row);
    }
    Ok(totals)
}

#[wasm_bindgen(js_name=hydrateAndroidCalendar)]
pub async fn hydrate_android_calendar(
    mode: &str,
    dates: Array,
    profile_target: f64,
    bridge: Function,
) -> Result<(), JsValue> {
    let call = |op: &str, arg: &JsValue| bridge.call2(&JsValue::UNDEFINED, &op.into(), arg);
    let current = || call("current", &JsValue::UNDEFINED).map(|v| v.as_bool() == Some(true));
    if !current()? {
        return Ok(());
    }
    let date = dates.get(0);
    let result = match mode {
        "day" => {
            let mut day = JsFuture::from(Promise::resolve(&call("read", &date)?)).await?;
            if !current()? {
                return Ok(());
            }
            if day.is_falsy() {
                JsFuture::from(Promise::resolve(&call("create", &date)?)).await?;
                if !current()? {
                    return Ok(());
                }
                day = JsFuture::from(Promise::resolve(&call("read", &date)?)).await?;
                if !current()? {
                    return Ok(());
                }
                if day.is_falsy() {
                    return Err(js_sys::Error::new(&format!(
                        "CalendarStore: failed to hydrate day plan for '{}'",
                        date.as_string().unwrap_or_default()
                    ))
                    .into());
                }
            }
            day
        }
        "week" => {
            let plans = JsFuture::from(Promise::resolve(&call("range", &dates)?)).await?;
            if !current()? {
                return Ok(());
            }
            week_totals(&dates, &Array::from(&plans), profile_target)?.into()
        }
        _ => return Err(js_sys::Error::new("Unknown calendar view").into()),
    };
    call("publish", &result)?;
    Ok(())
}
