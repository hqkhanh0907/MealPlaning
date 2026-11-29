mod apply;
mod data;
mod review;
#[cfg(test)]
mod tests;
mod training;

use crate::{
    ui::{Page, Ui, action, field, primary, stack, title},
    workspace,
};
use apply::Apply;
use data::{Inputs, Prepared, meal_label};
use day::prelude::*;
use healthmate_client_sync::SessionKey;
use healthmate_services::{
    ai::{Feature, Proposal},
    production_ai,
};
use serde_json::Value;
use std::sync::Arc;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AiRoute {
    IngredientLookup,
    DishAutofill,
    DayPlan,
    MealSuggestions,
    Insight,
    Training,
    Photo,
}
impl AiRoute {
    fn title(self) -> &'static str {
        match self {
            Self::IngredientLookup => "Tra cứu nguyên liệu",
            Self::DishAutofill => "Điền món bằng AI",
            Self::DayPlan => "Lập lịch ăn bằng AI",
            Self::MealSuggestions => "Gợi ý món",
            Self::Insight => "Nhận xét hôm nay",
            Self::Training => "Soạn giáo án bằng AI",
            Self::Photo => "Phân tích ảnh bữa ăn",
        }
    }
    fn feature(self) -> Feature {
        match self {
            Self::IngredientLookup => Feature::IngredientLookup,
            Self::DishAutofill => Feature::DishAutofill,
            Self::DayPlan => Feature::MealPlanDay,
            Self::MealSuggestions => Feature::MenuSuggestion,
            Self::Insight => Feature::DailyInsight,
            Self::Training => Feature::TrainingPlan,
            Self::Photo => Feature::FoodPhotoAnalysis,
        }
    }
    fn destination(self) -> Page {
        match self {
            Self::IngredientLookup | Self::DishAutofill => Page::Management,
            Self::Training => Page::Plans,
            Self::DayPlan | Self::MealSuggestions => Page::Calendar,
            _ => Page::Dashboard,
        }
    }
}

struct Review {
    proposal: Proposal,
    basis: Value,
    query: String,
    date: String,
    meal: String,
    route: AiRoute,
    photo_id: Option<String>,
    #[cfg(target_os="android")]
    photo_recovery: bool,
}

#[cfg(target_os = "android")]
fn photo_input(
    key: &SessionKey,
    id: &str,
    recovery: bool,
) -> Result<(Prepared, String, String), String> {
    use base64::{Engine, engine::general_purpose::STANDARD};
    let store = healthmate_android::platform::photo_store()
        .map_err(|_| "Không mở được kho ảnh.".to_string())?;
    let (r, bytes) = store
        .image(id, &key.owner, &key.generation, recovery)
        .map_err(|_| "Ảnh không còn thuộc phiên hiện tại. Hãy chọn lại.".to_string())?;
    Ok((
        Prepared {
            input: serde_json::json!({"mealContext":meal_label(&r.meal),"image":{"mimeType":"image/jpeg","data":STANDARD.encode(bytes)}}),
            basis: Value::Null,
        },
        r.date,
        r.meal,
    ))
}
#[cfg(not(target_os = "android"))]
fn photo_input(_: &SessionKey, _: &str, _: bool) -> Result<(Prepared, String, String), String> {
    Err("Cần thiết bị Android để chọn ảnh.".into())
}

fn request(
    ui: Ui,
    route: AiRoute,
    fields: Inputs,
    review: Signal<Option<Arc<Review>>>,
    seq: Signal<u64>,
) {
    let Some(who) = ui.account.get() else {
        return;
    };
    let key = who.key;
    let expected = key.clone();
    let photo_id = ui.photo_id.get();
    let recovery = ui.photo_recovery.get();
    let is_date = matches!(route, AiRoute::DayPlan | AiRoute::MealSuggestions);
    if matches!(route, AiRoute::IngredientLookup | AiRoute::DishAutofill)
        && fields.name.trim().is_empty()
    {
        ui.message.set("Nhập tên trước khi gửi yêu cầu.".into());
        return;
    }
    review.set(None);
    seq.update(|v| *v += 1);
    ui.run(
        move || {
            let (prepared, date, meal) = if route == AiRoute::Photo {
                photo_input(
                    &key,
                    photo_id
                        .as_deref()
                        .ok_or("Chọn ảnh bữa ăn trước khi phân tích.")?,
                    recovery,
                )?
            } else {
                let prepared = workspace::with_db(&key, |db| data::prepare(db, route, &fields))?;
                (prepared, fields.date.clone(), fields.meal.clone())
            };
            let online = day_part_connectivity::status().is_none_or(|v| v.online);
            let ai = production_ai();
            let proposal = ai
                .generate(&key, route.feature(), &prepared.input, online, || false)
                .map_err(|e| e.ai_message().to_owned())?;
            if matches!(route, AiRoute::DayPlan | AiRoute::Insight) {
                let current = workspace::with_db(&key, |db| data::prepare(db, route, &fields))?;
                if current.basis != prepared.basis {
                    return Err(
                        "Ngày, mục tiêu hoặc dữ liệu đã thay đổi. Hãy tạo lại gợi ý.".into(),
                    );
                }
            }
            Ok(Arc::new(Review {
                proposal,
                basis: prepared.basis,
                query: fields.name,
                date,
                meal,
                route,
                photo_id,
                #[cfg(target_os="android")]
                photo_recovery: recovery,
            }))
        },
        move |result| {
            if ui.account.get().map(|a| a.key) != Some(expected.clone())
                || ui.page.get() != Page::Ai(route)
            {
                return;
            }
            if is_date && ui.date.get().to_string() != result.date {
                ui.message
                    .set("Ngày đã thay đổi. Hãy tạo lại gợi ý.".into());
                return;
            }
            if route == AiRoute::DayPlan
                && result.proposal.value.as_array().is_some_and(Vec::is_empty)
            {
                ui.message
                    .set("Đã đạt mục tiêu đang áp dụng. Lịch ăn hiện tại được giữ nguyên.".into());
                return;
            }
            review.set(Some(result));
            seq.update(|v| *v += 1);
        },
    );
}

fn commit(ui: Ui, review: Arc<Review>, change: Apply) {
    let key = review.proposal.owner.clone();
    if ui.account.get().map(|u| u.key) != Some(key.clone()) {
        ui.message.set("Tài khoản đã thay đổi.".into());
        return;
    }
    if matches!(review.route, AiRoute::DayPlan | AiRoute::MealSuggestions)
        && ui.date.get().to_string() != review.date
    {
        ui.message
            .set("Ngày đã thay đổi. Hãy tạo lại gợi ý.".into());
        return;
    }
    let route = review.route;
    let expected = key.clone();
    ui.run(
        move || {
            let directory = workspace::db_directory()?;
            let result = production_ai()
                .while_current(&review.proposal, |_| {
                    let mut db = healthmate_store::open_account(
                        &directory,
                        &key.owner,
                        healthmate_store::DatabaseFlavor::Production,
                    )
                    .map_err(|_| "Không mở được dữ liệu tài khoản.".to_string())?;
                    apply::save(&mut db, &review, change).map_err(|e| match e {
                        healthmate_store::Error::InvalidInput(text) => text,
                        _ => "Không lưu được thay đổi. Hãy thử lại.".into(),
                    })?;
                    #[cfg(target_os = "android")]
                    if let Some(id) = &review.photo_id
                        && route == AiRoute::Photo
                    {
                        let finished = healthmate_android::platform::photo_store().is_ok_and(|s| {
                            s.finish(id, &key.owner, &key.generation, review.photo_recovery)
                                .is_ok()
                        });
                        if !finished {
                            return Ok(Some(
                                "Đã ghi bữa ăn. Hãy xác nhận lại để đóng yêu cầu ảnh.".to_string(),
                            ));
                        }
                    }
                    Ok::<_, String>(None)
                })
                .map_err(|e| e.ai_message().to_string())??;
            Ok(result)
        },
        move |warning| {
            if ui.account.get().map(|a| a.key) != Some(expected.clone()) {
                return;
            }
            let key = expected.clone();
            let destination=route.destination();
            if let Some(message)=&warning {
                ui.message.set(message.clone());
            }else{
                if route==AiRoute::Photo {ui.photo_id.set(None);ui.photo_recovery.set(false);}
                ui.go(destination.clone());ui.message.set("Đã lưu.".into());
            }
            day::task(async move {
                let scheduled = workspace::enqueue(key.clone()).await;
                if scheduled.is_err() && warning.is_none() && ui.account.get().map(|a|a.key)==Some(key) && ui.page.get()==destination {
                    ui.message.set("Đã lưu trên máy. Chưa lên lịch đồng bộ.".into());
                }
            });
        },
    );
}

pub fn screen(ui: Ui, route: AiRoute) -> impl Piece {
    let name = Signal::new(String::new());
    let meal = Signal::new(String::from("lunch"));
    let output = Signal::new(None::<Arc<Review>>);
    let seq = Signal::new(0u64);
    let training = training::Form::new(ui, route);
    stack((
        title(route.title()),
        when(
            move || matches!(route, AiRoute::IngredientLookup | AiRoute::DishAutofill),
            move || {
                field(
                    if route == AiRoute::IngredientLookup {
                        "Tên nguyên liệu"
                    } else {
                        "Tên món ăn"
                    },
                    name,
                )
            },
        ),
        when(
            move || matches!(route, AiRoute::DayPlan | AiRoute::MealSuggestions),
            move || label(move || format!("Ngày {}", ui.date.get().format("%d/%m/%Y"))),
        ),
        when(
            move || route == AiRoute::MealSuggestions,
            move || {
                column((
                    label(move || format!("Gợi ý cho {}", meal_label(&meal.get()).to_lowercase())),
                    row(["breakfast", "lunch", "dinner", "snack"]
                        .into_iter()
                        .map(|kind| action(meal_label(kind), ui, move || meal.set(kind.into())))
                        .collect::<Vec<_>>())
                    .spacing(4.),
                ))
            },
        ),
        when(
            move || route == AiRoute::Training,
            move || training.view(ui),
        ),
        when(
            move || route == AiRoute::Photo && ui.photo_id.get().is_none(),
            move || action("Chọn ảnh bữa ăn", ui, move || ui.go(Page::MealPhoto)),
        ),
        primary(
            match route {
                AiRoute::Photo => "Phân tích ảnh",
                AiRoute::IngredientLookup => "Tra cứu dinh dưỡng",
                AiRoute::Training => "Soạn bản nháp",
                _ => "Tạo gợi ý",
            },
            ui,
            move || {
                let date = if matches!(route, AiRoute::Insight | AiRoute::Training) {
                    chrono::Local::now().date_naive()
                } else {
                    ui.date.get()
                }
                .to_string();
                let pref = if route == AiRoute::Training {
                    match training.preferences() {
                        Ok(p) => Some(p),
                        Err(e) => {
                            ui.message.set(e.to_string());
                            return;
                        }
                    }
                } else {
                    None
                };
                request(
                    ui,
                    route,
                    Inputs {
                        name: name.get(),
                        date,
                        meal: meal.get(),
                        training: pref,
                    },
                    output,
                    seq,
                )
            },
        ),
        switch(
            move || seq.get(),
            move |_| match output.get() {
                Some(result) => review::panel(ui, result).any(),
                None => spacer().any(),
            },
        ),
        action("Quay lại", ui, move || ui.back()),
    ))
}
