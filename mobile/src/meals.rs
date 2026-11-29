use crate::ui::{INK, MUTED, PRIMARY, card, icon_button, search_key, section_title};
use crate::ui::{Page, Ui, action, field, format_number, number, primary, stack, text, title};
use chrono::{Datelike, Local};
use day::prelude::*;
use healthmate_domain::{dates::add_calendar_days, nutrition::valid_planned_servings};
use healthmate_store::meals;
use serde_json::{Value, json};
pub const SLOTS: [(&str, &str); 4] = [
    ("breakfast", "Bữa sáng"),
    ("lunch", "Bữa trưa"),
    ("dinner", "Bữa tối"),
    ("snack", "Bữa phụ"),
];

pub fn macros(v: &Value, prefix: &str) -> String {
    let unit = |k: &str| format_number(number(v, &format!("{prefix}{k}")));
    format!(
        "{} kcal · Protein {} g · Carbs {} g · Fat {} g · Fiber {} g",
        unit("calories"),
        unit("protein"),
        unit("carbs"),
        unit("fat"),
        unit("fiber")
    )
}

pub fn dashboard(ui: Ui) -> impl Piece {
    let now = Local::now().date_naive();
    let date = now.to_string();
    let data = ui.read(move |db| healthmate_store::dashboard::summary(db, &date));
    stack((
        row((
            column((
                label(format!(
                    "{:02}/{:02}/{}",
                    now.day(),
                    now.month(),
                    now.year()
                ))
                .font(Font::System(13.))
                .color(MUTED),
                title("Hôm nay"),
            ))
            .align(HAlign::Leading)
            .spacing(4.)
            .grow(Dimension::Width),
            icon_button("Cài đặt", "settings", ui, move || ui.go(Page::Settings)),
        ))
        .grow(Dimension::Width)
        .spacing(12.),
        switch(
            move || data.get(),
            move |v| match v {
                None => label("Đang cập nhật số liệu…").any(),
                Some(v) => {
                    let profile = &v["profile"];
                    let totals = &v["totals"];
                    let logged = &v["loggedTotals"];
                    let target = number(profile, "target_calories");
                    let pending = v["pendingMeal"]["mealType"]
                        .as_str()
                        .and_then(|k| SLOTS.iter().find(|(kind, _)| k == *kind))
                        .map(|(_, label)| format!("{label} chưa ghi"));
                    let weight = v["weight"]["currentKg"]
                        .as_f64()
                        .map(|kg| format!("{} kg", format_number(kg)))
                        .unwrap_or_else(|| "Chưa có số đo".into());
                    let rows = [
                        ("Protein", "protein"),
                        ("Carbs", "carbs"),
                        ("Fat", "fat"),
                        ("Fiber", "fiber"),
                    ]
                    .map(|(name, key)| {
                        let amount = number(totals, key);
                        let goal = number(profile, &format!("target_{key}"));
                        let detail = if goal > 0. {
                            format!("{} / {} g", format_number(amount), format_number(goal))
                        } else {
                            format!("{} g", format_number(amount))
                        };
                        row((
                            label(name)
                                .font(Font::System(14.))
                                .color(INK)
                                .grow(Dimension::Width),
                            label(detail).font(Font::System(14.)).color(MUTED),
                        ))
                        .grow(Dimension::Width)
                    });
                    column((
                        card((
                            label("Theo lịch cả ngày")
                                .font(Font::System(14.))
                                .color(MUTED),
                            label(format!(
                                "{} kcal",
                                format_number(number(totals, "calories"))
                            ))
                            .font(Font::System(30.))
                            .weight(FontWeight::Bold)
                            .color(INK),
                            label(format!(
                                "Đã ghi {} kcal",
                                format_number(number(logged, "calories"))
                            ))
                            .font(Font::System(14.))
                            .color(MUTED),
                            action(
                                pending.unwrap_or_else(|| "Mở lịch ăn".into()),
                                ui,
                                move || {
                                    ui.date.set(now);
                                    ui.go(Page::Calendar)
                                },
                            ),
                        )),
                        card((
                            section_title("Dinh dưỡng theo lịch"),
                            label(if target > 0. {
                                format!("Mục tiêu {} kcal", format_number(target))
                            } else {
                                "Chưa đặt mục tiêu năng lượng".into()
                            })
                            .font(Font::System(14.))
                            .color(MUTED),
                            column(rows)
                                .align(HAlign::Leading)
                                .spacing(10.)
                                .grow(Dimension::Width),
                        )),
                        card((
                            section_title("Chuỗi theo dõi và cân nặng"),
                            label(format!(
                                "Ngày liên tiếp ăn gần mục tiêu: {}",
                                v["streakDays"]
                                    .as_i64()
                                    .map(|n| n.to_string())
                                    .unwrap_or_else(|| "—".into())
                            )),
                            label(format!(
                                "Tuần tập liên tiếp: {}",
                                v["workout"]["workoutStreakWeeks"].as_i64().unwrap_or(0)
                            )),
                            label(format!("Cân nặng gần nhất: {weight}")),
                        )),
                        card((
                            section_title("Gợi ý dinh dưỡng"),
                            action("Nhận gợi ý từ AI", ui, move || {
                                ui.go(Page::Ai(crate::ai_features::AiRoute::Insight))
                            }),
                        )),
                        primary("Ghi bữa ăn từ ảnh", ui, move || {
                            ui.go(Page::MealPhoto)
                        }),
                    ))
                    .align(HAlign::Leading)
                    .spacing(12.)
                    .grow(Dimension::Width)
                    .any()
                }
            },
        ),
    ))
}

fn week_selector(ui: Ui, d: chrono::NaiveDate) -> impl Piece {
    let start = healthmate_domain::dates::monday_of_week(d).unwrap_or(d);
    let days = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
    let change = move |n| {
        if let Some(t) = add_calendar_days(d, n) {
            ui.date.set(t);
            ui.reload();
        }
    };
    column((
        row((
            action("Tuần trước", ui, move || change(-7)),
            label(format!("Tháng {} / {}", d.month(), d.year()))
                .font(Font::System(15.))
                .weight(FontWeight::Semibold)
                .grow(Dimension::Width),
            action("Tuần sau", ui, move || change(7)),
        ))
        .spacing(4.)
        .grow(Dimension::Width),
        row(days
            .into_iter()
            .enumerate()
            .filter_map(|(i, name)| {
                add_calendar_days(start, i as i64).map(|date| {
                    let selected = date == d;
                    let tint = if selected { Color::hex(0xffffff) } else { INK };
                    column((
                        label(name).font(Font::System(11.)).color(tint),
                        label(date.day().to_string())
                            .font(Font::System(15.))
                            .weight(FontWeight::Semibold)
                            .color(tint),
                    ))
                    .spacing(2.)
                    .frame(36., 48.)
                    .grow(Dimension::Width)
                    .background(if selected {
                        PRIMARY
                    } else {
                        Color::hex(0xfbfcff)
                    })
                    .corner_radius(10.)
                    .on_tap(move || {
                        ui.date.set(date);
                        ui.reload()
                    })
                    .a11y(move |a| {
                        a.role(Role::Button)
                            .label(format!("Chọn ngày {}", date.format("%d/%m/%Y")))
                            .selected(selected)
                    })
                })
            })
            .collect::<Vec<_>>())
        .grow(Dimension::Width),
        action("Hôm nay", ui, move || {
            ui.date.set(Local::now().date_naive());
            ui.reload()
        }),
    ))
    .align(HAlign::Leading)
    .spacing(5.)
    .grow(Dimension::Width)
}

fn calendar_copy(ui: Ui, d: chrono::NaiveDate) -> impl Piece {
    let expanded = Signal::new(false);
    let destination = Signal::new(add_calendar_days(d, 1).unwrap_or(d).to_string());
    column((
        action("Sao chép lịch ăn", ui, move || {
            expanded.set(!expanded.get())
        }),
        when(
            move || expanded.get(),
            move || {
                let submit = move |week: bool| {
                    let Some(date) = healthmate_domain::dates::parse_local_date(&destination.get())
                    else {
                        ui.message.set("Ngày không hợp lệ.".into());
                        return;
                    };
                    let (from, to) = if week {
                        (
                            healthmate_domain::dates::monday_of_week(d).unwrap_or(d),
                            healthmate_domain::dates::monday_of_week(date).unwrap_or(date),
                        )
                    } else {
                        (d, date)
                    };
                    if from == to {
                        ui.message.set("Chọn một ngày hoặc tuần khác.".into());
                        return;
                    }
                    ui.mutate(
                        move |db| {
                            let a = from.to_string();
                            let b = to.to_string();
                            if week {
                                healthmate_store::calendar::copy_week(db, &a, &b).map(|r| r.0)
                            } else {
                                healthmate_store::calendar::copy_to_empty_day(db, &a, &b)
                            }
                        },
                        move |n| {
                            ui.date.set(date);
                            ui.reload();
                            ui.message.set(if n == 0 {
                                "Không có món để sao chép hoặc lịch đích đã có món.".into()
                            } else {
                                "Đã sao chép lịch ăn.".into()
                            });
                        },
                    )
                };
                column((
                    field("Ngày đích (YYYY-MM-DD)", destination),
                    action("Sao chép ngày", ui, move || submit(false)),
                    action("Sao chép tuần", ui, move || submit(true)),
                ))
                .align(HAlign::Leading)
            },
        ),
    ))
    .align(HAlign::Leading)
}

pub fn calendar(ui: Ui) -> impl Piece {
    use healthmate_store::calendar;
    let d = ui.date.get();
    let iso = d.to_string();
    let day = ui.read(move |db| meals::day(db, &iso).map(|v| v.unwrap_or(Value::Null)));
    stack((
        title("Lịch ăn"),
        week_selector(ui, d),
        switch(
            move || ui.undo.get(),
            move |entry| match entry {
                Some((key, record)) if ui.account.get().as_ref().map(|a| &a.key) == Some(key) => {
                    let record = record.clone();
                    action("Hoàn tác xóa món", ui, move || {
                        let record = record.clone();
                        ui.mutate(
                            move |db| calendar::restore_deleted(db, &record),
                            move |_| {
                                ui.undo.set(None);
                                ui.reload();
                            },
                        )
                    })
                    .any()
                }
                _ => column(()).any(),
            },
        ),
        switch(
            move || day.get(),
            move |v| match v {
                None => label("Đang tải lịch ăn…").any(),
                Some(value) => {
                    let slots = value["meal_slots"].as_array().cloned().unwrap_or_default();
                    column(
                        SLOTS
                            .into_iter()
                            .map(|(kind, name)| {
                                let list = slots
                                    .iter()
                                    .find(|s| s["meal_type"] == kind)
                                    .and_then(|s| s["planned_dishes"].as_array())
                                    .cloned()
                                    .unwrap_or_default();
                                let empty = list.is_empty();
                                let destinations: Vec<_> = slots
                                    .iter()
                                    .filter(|s| s["meal_type"] != kind)
                                    .map(|s| (text(s, "id"), text(s, "meal_type")))
                                    .collect();
                                card((
                                    section_title(name),
                                    when(
                                        move || empty,
                                        || {
                                            label("Chưa có món.")
                                                .font(Font::System(14.))
                                                .color(MUTED)
                                        },
                                    ),
                                    column(
                                        list.iter()
                                            .map(|p| planned(ui, p, kind, &destinations))
                                            .collect::<Vec<_>>(),
                                    )
                                    .align(HAlign::Leading)
                                    .spacing(8.),
                                    action("Thêm món", ui, move || {
                                        ui.go(Page::PlanDish(kind.into()))
                                    }),
                                ))
                            })
                            .collect::<Vec<_>>(),
                    )
                    .align(HAlign::Leading)
                    .grow(Dimension::Width)
                    .spacing(12.)
                    .any()
                }
            },
        ),
        calendar_copy(ui, d),
        action("AI chọn món hôm nay", ui, move || {
            ui.go(Page::Ai(crate::ai_features::AiRoute::DayPlan))
        }),
        action("Gợi ý thực đơn", ui, move || {
            ui.go(Page::Ai(crate::ai_features::AiRoute::MealSuggestions))
        }),
    ))
}

fn item_actions(
    ui: Ui,
    id: String,
    meal: &'static str,
    targets: Vec<(String, String)>,
) -> impl Piece {
    let open = Signal::new(false);
    let dst = Signal::new(ui.date.get().to_string());
    let copy = id.clone();
    column((
        action("Di chuyển hoặc sao chép", ui, move || {
            open.set(!open.get())
        }),
        when(
            move || open.get(),
            move || {
                let copy = copy.clone();
                let origin = id.clone();
                column((
                    field("Sao chép tới ngày (YYYY-MM-DD)", dst),
                    action("Sao chép món", ui, move || {
                        let date = dst.get();
                        if healthmate_domain::dates::parse_local_date(&date).is_none() {
                            ui.message.set("Ngày không hợp lệ.".into());
                            return;
                        }
                        let id = copy.clone();
                        ui.mutate(
                            move |db| {
                                healthmate_store::calendar::copy_to_date(db, &id, &date, meal)
                            },
                            move |_| {
                                ui.reload();
                                ui.message.set("Đã sao chép món.".into())
                            },
                        )
                    }),
                    column(
                        targets
                            .iter()
                            .map(|(slot, kind)| {
                                let id = origin.clone();
                                let slot = slot.clone();
                                let label = SLOTS
                                    .iter()
                                    .find(|(key, _)| key == kind)
                                    .map_or("", |(_, name)| *name);
                                action(format!("Chuyển sang {label}"), ui, move || {
                                    let id = id.clone();
                                    let slot = slot.clone();
                                    ui.mutate(
                                        move |db| {
                                            healthmate_store::calendar::move_to_slot(db, &id, &slot)
                                        },
                                        move |_| ui.reload(),
                                    )
                                })
                            })
                            .collect::<Vec<_>>(),
                    ),
                ))
                .align(HAlign::Leading)
                .any()
            },
        ),
    ))
    .align(HAlign::Leading)
}
fn planned(
    ui: Ui,
    p: &Value,
    meal: &'static str,
    targets: &[(String, String)],
) -> impl Piece + use<> {
    let id = text(p, "id");
    let done = p["is_completed"] == 1;
    let amount = Signal::new(format_number(number(p, "servings")));
    let edit = Signal::new(false);
    let confirm = Signal::new(false);
    let toggle = id.clone();
    let mover = id.clone();
    let targets = targets.to_vec();
    let remove = id.clone();
    column((
        label(text(p, "dish_name")).font(Font::Headline),
        label(format!(
            "{} khẩu phần · {}",
            amount.get(),
            macros(p, "effective_")
        )),
        action(
            if done {
                "Bỏ đánh dấu đã ăn"
            } else {
                "Đánh dấu đã ăn"
            },
            ui,
            move || {
                let id = toggle.clone();
                ui.mutate(
                    move |db| meals::set_completed(db, &id, !done),
                    move |_| ui.reload(),
                )
            },
        ),
        when(
            move || !done,
            move || action("Sửa khẩu phần", ui, move || edit.set(!edit.get())),
        ),
        when(
            move || edit.get(),
            move || {
                let id = id.clone();
                column((
                    field("Số khẩu phần", amount),
                    action("Lưu khẩu phần", ui, move || {
                        let value = amount
                            .get()
                            .replace(',', ".")
                            .parse::<f64>()
                            .unwrap_or(f64::NAN);
                        if !valid_planned_servings(value) {
                            ui.message.set("Số khẩu phần phải từ 0,1 đến 20.".into());
                            return;
                        }
                        let id = id.clone();
                        ui.mutate(
                            move |db| meals::set_servings(db, &id, value),
                            move |_| ui.reload(),
                        );
                    }),
                ))
            },
        ),
        item_actions(ui, mover, meal, targets),
        action("Xóa khỏi bữa", ui, move || confirm.set(true)),
        when(
            move || confirm.get(),
            move || {
                let id = remove.clone();
                row((
                    action("Giữ lại", ui, move || confirm.set(false)),
                    action("Xác nhận xóa", ui, move || {
                        let id = id.clone();
                        let key = ui.account.get().expect("account route").key;
                        ui.mutate(
                            move |db| healthmate_store::calendar::delete(db, &id),
                            move |record| {
                                ui.undo.set(record.map(|r| (key, r)));
                                ui.reload()
                            },
                        )
                    }),
                ))
            },
        ),
    ))
    .spacing(4.)
}

pub fn picker(ui: Ui, meal: String) -> impl Piece {
    let data = ui.read(|db| meals::dishes(db, ""));
    let query = Signal::new(String::new());
    let selected = Signal::new(None::<(String, String)>);
    let servings = Signal::new("1".to_owned());
    let limit = Signal::new(30usize);
    let d = ui.date.get().to_string();
    let name = SLOTS
        .iter()
        .find(|s| s.0 == meal)
        .map(|s| s.1)
        .unwrap_or("Bữa ăn");
    stack((
        title(format!("Thêm món · {name}")),
        field("Tìm món ăn", query),
        switch(
            move || (data.get(), query.get(), limit.get()),
            move |(rows, q, limit)| {
                let Some(rows) = rows else {
                    return label("Đang tải món ăn…").any();
                };
                let found: Vec<_> = rows
                    .iter()
                    .filter(|item| {
                        text(item, "name")
                            .to_lowercase()
                            .contains(&q.trim().to_lowercase())
                    })
                    .collect();
                let total = found.len();
                let count = *limit;
                column((
                    column(
                        found
                            .into_iter()
                            .take(count)
                            .map(|item| {
                                let id = text(item, "id");
                                let name = text(item, "name");
                                action(name.clone(), ui, move || {
                                    selected.set(Some((id.clone(), name.clone())))
                                })
                            })
                            .collect::<Vec<_>>(),
                    ),
                    when(move || total == 0, || label("Không tìm thấy món ăn nào.")),
                ))
                .any()
            },
        ),
        action("Xem thêm món", ui, move || limit.update(|n| *n += 30)),
        switch(
            move || selected.get(),
            move |choice| match choice {
                None => label("").any(),
                Some((id, name)) => {
                    let id = id.clone();
                    let meal = meal.clone();
                    let d = d.clone();
                    column((
                        label(name.clone()).font(Font::Headline),
                        field("Số khẩu phần", servings),
                        primary("Thêm vào bữa", ui, move || {
                            let n = servings
                                .get()
                                .replace(',', ".")
                                .parse::<f64>()
                                .unwrap_or(f64::NAN);
                            if !valid_planned_servings(n) {
                                ui.message.set("Số khẩu phần phải từ 0,1 đến 20.".into());
                                return;
                            }
                            let (m, d, id) = (meal.clone(), d.clone(), id.clone());
                            ui.mutate(
                                move |db| meals::plan(db, &d, &m, &id, n),
                                move |_| ui.go(Page::Calendar),
                            )
                        }),
                    ))
                    .spacing(6.)
                    .any()
                }
            },
        ),
        action("Quay lại", ui, move || ui.go(Page::Calendar)),
    ))
}
