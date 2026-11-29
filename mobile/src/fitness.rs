use crate::ui::{Page, Ui, action, field, format_number, number, primary, stack, text, title};
use chrono::{Local, SecondsFormat, Utc};
use day::prelude::*;
use healthmate_domain::fitness::{Effort, is_timed_exercise, load_factor, load_label};
use healthmate_store::fitness as repository;
use serde_json::{Value, json};

fn now() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}
fn vi(v: &Value, vi: &str, plain: &str) -> String {
    v[vi]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| v[plain].as_str())
        .unwrap_or("")
        .into()
}
fn session_name(v: &Value) -> String {
    v["training_day_name"]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or("Tập tự do")
        .into()
}
pub fn screen(ui: Ui) -> impl Piece {
    let date = Local::now().date_naive().to_string();
    let at = date.clone();
    let data=ui.read(move|db|{
        Ok(json!({"active":repository::active_session(db)?,"day":repository::today_training_day(db,&at)?,"history":repository::recent_sessions(db,30)?}))
    });
    stack((
        title("Tập luyện"),
        switch(
            move || data.get(),
            move |v| match v {
                None => label("Đang tải buổi tập…").any(),
                Some(v) => {
                    let active = v["active"]["id"].as_str().map(str::to_owned);
                    let guided = v["day"]["id"]
                        .as_str()
                        .filter(|_| v["day"]["is_rest_day"] != 1)
                        .map(str::to_owned);
                    let d = date.clone();
                    let history: Vec<_> = v["history"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .map(|item| {
                            let id = text(item, "id");
                            action(
                                format!(
                                    "{} · {} · {} kg",
                                    text(item, "date"),
                                    session_name(item),
                                    format_number(number(item, "total_volume"))
                                ),
                                ui,
                                move || ui.go(Page::Workout(id.clone())),
                            )
                        })
                        .collect();
                    column((
                        switch(
                            move || active.clone(),
                            move |a| {
                                if let Some(id) = a {
                                    let id = id.clone();
                                    primary("Tiếp tục buổi tập", ui, move || {
                                        ui.go(Page::Workout(id.clone()))
                                    })
                                    .any()
                                } else {
                                    let d = d.clone();
                                    let available = guided.clone();
                                    let gd = d.clone();
                                    column((
                                        primary(
                                            "Bắt đầu buổi tập tự do",
                                            ui,
                                            move || {
                                                let d = d.clone();
                                                ui.mutate(
                                                    move |db| {
                                                        repository::start_free_session(
                                                            db,
                                                            &d,
                                                            &now(),
                                                            None,
                                                        )
                                                    },
                                                    move |v| ui.go(Page::Workout(text(&v, "id"))),
                                                )
                                            },
                                        ),
                                        when(move || available.is_some(), {
                                            let id = guided.clone();
                                            move || {
                                                let id = id.clone().unwrap_or_default();
                                                let d = gd.clone();
                                                primary("Tập theo giáo án", ui, move || {
                                                    let id = id.clone();
                                                    let d = d.clone();
                                                    ui.mutate(
                                                        move |db| {
                                                            repository::start_guided_session(
                                                                db,
                                                                &id,
                                                                &d,
                                                                &now(),
                                                                None,
                                                            )
                                                        },
                                                        move |v| {
                                                            ui.go(Page::Workout(text(&v, "id")))
                                                        },
                                                    )
                                                })
                                            }
                                        }),
                                    ))
                                    .spacing(8.)
                                    .any()
                                }
                            },
                        ),
                        action("Giáo án tập", ui, move || ui.go(Page::Plans)),
                        action("Tiến trình", ui, move || ui.go(Page::Progress)),
                        title("Lịch sử tập luyện"),
                        column(history).spacing(5.),
                    ))
                    .spacing(12.)
                    .any()
                }
            },
        ),
    ))
}

pub fn session(ui: Ui, id: String) -> impl Piece {
    let read = id.clone();
    let data = ui.read(move |db| repository::get_session(db, &read));
    stack((
        action("Quay lại", ui, move || ui.go(Page::Fitness)),
        switch(
            move || data.get(),
            move |v| match v {
                None => label("Đang tải buổi tập…").any(),
                Some(None) => label("Không tìm thấy buổi tập.").any(),
                Some(Some(v)) => {
                    let live = v["completed_at"].is_null();
                    let add = id.clone();
                    let finish = id.clone();
                    let confirm = Signal::new(false);
                    column((
                        title(session_name(v)),
                        label(format!(
                            "{} · Tổng khối lượng {} kg",
                            text(v, "date"),
                            format_number(number(v, "total_volume"))
                        )),
                        column(
                            v["exercises"]
                                .as_array()
                                .into_iter()
                                .flatten()
                                .map(|ex| movement(ui, ex, live))
                                .collect::<Vec<_>>(),
                        )
                        .spacing(12.),
                        when(
                            move || live,
                            move || {
                                let add = add.clone();
                                column((
                                    action("Thêm bài tập", ui, move || {
                                        ui.go(Page::ChooseExercise(add.clone()))
                                    }),
                                    primary("Kết thúc buổi tập", ui, move || {
                                        confirm.set(true)
                                    }),
                                ))
                                .spacing(6.)
                            },
                        ),
                        when(
                            move || confirm.get(),
                            move || {
                                let id = finish.clone();
                                row((
                                    action("Tiếp tục tập", ui, move || confirm.set(false)),
                                    action("Xác nhận kết thúc", ui, move || {
                                        let id = id.clone();
                                        ui.mutate(
                                            move |db| repository::complete_session(db, &id, &now()),
                                            move |_| ui.reload(),
                                        );
                                    }),
                                ))
                            },
                        ),
                    ))
                    .spacing(10.)
                    .any()
                }
            },
        ),
    ))
}

fn movement(ui: Ui, ex: &Value, live: bool) -> impl Piece + use<> {
    let reference = text(ex, "exercise_id");
    let eid = text(ex, "id");
    let timed = is_timed_exercise(&reference);
    let per = f64::from(load_factor(&reference));
    let load_title = load_label(&reference);
    let values: Vec<_> = ex["sets"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|set| {
            let reps = if set["status"] == "skipped" {
                "Bỏ qua".into()
            } else if set["legacy_unit_unknown"] == 1 {
                format!("{} (bản cũ chưa ghi đơn vị)", set["reps"])
            } else if let Some(d) = set["duration_seconds"].as_i64() {
                format!("{d} giây")
            } else {
                format!("{} lần", set["reps"])
            };
            label(format!(
                "Hiệp {} · {} kg · {reps}",
                set["set_number"],
                format_number(number(set, "weight_kg"))
            ))
        })
        .collect();
    let weight = Signal::new(String::new());
    let reps = Signal::new(String::new());
    let rest = Signal::new(ex["planned_rest"].as_i64().unwrap_or(90).to_string());
    let effort = Signal::new(None::<Effort>);
    let note = Signal::new(String::new());
    column((
        title(vi(ex, "exercise_name_vi", "exercise_name")),
        column(values),
        when(
            move || live,
            move || {
                let eid = eid.clone();
                column((
                    field(load_title, weight),
                    field(
                        if timed {
                            "Thời gian (giây)"
                        } else {
                            "Số lần"
                        },
                        reps,
                    ),
                    field("Nghỉ (giây)", rest),
                    field("Ghi chú", note),
                    row([
                        ("Dễ", Effort::Easy),
                        ("Vừa sức", Effort::JustRight),
                        ("Khó", Effort::Hard),
                        ("Hết sức", Effort::Maxed),
                    ]
                    .into_iter()
                    .map(|(s, e)| {
                        button(move || {
                            if effort.get() == Some(e) {
                                format!("✓ {s}")
                            } else {
                                s.into()
                            }
                        })
                        .action(move || effort.set(Some(e)))
                    })
                    .collect::<Vec<_>>()),
                    action("Ghi hiệp", ui, move || {
                        let kg = weight.get().trim().replace(',', ".").parse::<f64>();
                        let n = reps.get().trim().parse::<u32>();
                        let sec = rest.get().trim().parse::<u32>();
                        let (Ok(kg), Ok(n), Ok(sec)) = (kg, n, sec) else {
                            ui.message
                                .set("Kiểm tra mức tạ, số lần và thời gian nghỉ.".into());
                            return;
                        };
                        let notes = note.get().trim().to_owned();
                        let set = repository::SetInput {
                            weight_kg: kg * per,
                            reps: if timed { 0 } else { n },
                            duration_seconds: timed.then_some(n),
                            rest_seconds: sec,
                            effort: effort.get(),
                            notes: (!notes.is_empty()).then_some(notes),
                        };
                        let id = eid.clone();
                        ui.mutate(
                            move |db| repository::append_set(db, &id, &set, None, &now()),
                            move |_| ui.reload(),
                        )
                    }),
                ))
                .spacing(5.)
            },
        ),
    ))
    .spacing(7.)
}
pub fn picker(ui: Ui, session: String) -> impl Piece {
    let data = ui.read(|db| repository::list_exercises(db, None, None, 10000));
    let query = Signal::new(String::new());
    let limit = Signal::new(30usize);
    let back = session.clone();
    stack((
        action("Quay lại", ui, move || ui.go(Page::Workout(back.clone()))),
        title("Thêm bài tập"),
        field("Tìm bài tập", query),
        switch(
            move || (data.get(), query.get(), limit.get()),
            move |(d, q, n)| {
                let Some(list) = d else {
                    return label("Đang tải bài tập…").any();
                };
                let q = q.to_lowercase();
                let hits: Vec<_> = list
                    .iter()
                    .filter(|v| {
                        vi(v, "name_vi", "name").to_lowercase().contains(q.trim())
                            || text(v, "name").to_lowercase().contains(q.trim())
                    })
                    .collect();
                let more = hits.len() > *n;
                column((
                    column(
                        hits.into_iter()
                            .take(*n)
                            .map(|v| {
                                let sid = session.clone();
                                let id = text(v, "id");
                                action(vi(v, "name_vi", "name"), ui, move || {
                                    let s = sid.clone();
                                    let back = sid.clone();
                                    let i = id.clone();
                                    ui.mutate(
                                        move |db| repository::add_exercise(db, &s, &i, None),
                                        move |_| ui.go(Page::Workout(back)),
                                    )
                                })
                            })
                            .collect::<Vec<_>>(),
                    ),
                    when(
                        move || more,
                        move || {
                            action("Xem thêm bài tập", ui, move || {
                                limit.update(|v| *v += 30)
                            })
                        },
                    ),
                ))
                .spacing(8.)
                .any()
            },
        ),
    ))
}
pub fn progress(ui: Ui) -> impl Piece {
    let today = Local::now().date_naive();
    let data = ui.read(move |db| {
        repository::progress_summary(db, &today.to_string())
            .and_then(|v| Ok(serde_json::to_value(v)?))
    });
    stack((
        action("Quay lại", ui, move || ui.go(Page::Fitness)),
        title("Tiến trình tập luyện"),
        switch(
            move || data.get(),
            move |v| match v {
                None => label("Đang tải tiến trình…").any(),
                Some(v) => column((
                    label(format!(
                        "Khối lượng tuần này: {} kg",
                        format_number(number(v, "currentWeekVolume"))
                    )),
                    label(format!(
                        "Tuần trước: {} kg",
                        format_number(number(v, "previousWeekVolume"))
                    )),
                    label(format!("Chuỗi tập: {} tuần", v["workoutStreakWeeks"])),
                    column(
                        v["volumeByMuscle"]
                            .as_array()
                            .into_iter()
                            .flatten()
                            .map(|m| {
                                label(format!(
                                    "{} · {} kg",
                                    text(m, "label"),
                                    format_number(number(m, "volume"))
                                ))
                            })
                            .collect::<Vec<_>>(),
                    ),
                ))
                .spacing(8.)
                .any(),
            },
        ),
    ))
}
pub fn plans(ui: Ui) -> impl Piece {
    let data = ui.read(|db| repository::list_plans(db));
    stack((
        action("Quay lại", ui, move || ui.go(Page::Fitness)),
        title("Giáo án tập"),
        switch(
            move || data.get(),
            move |v| match v {
                None => label("Đang tải giáo án…").any(),
                Some(v) => column(
                    v.iter()
                        .map(|p| {
                            let id = text(p, "id");
                            action(text(p, "name"), ui, move || ui.go(Page::Plan(id.clone())))
                        })
                        .collect::<Vec<_>>(),
                )
                .any(),
            },
        ),
    ))
}
pub fn plan(ui: Ui, id: String) -> impl Piece {
    let key = id.clone();
    let data = ui.read(move |db| {
        Ok((
            repository::plan_days(db, &key)?,
            repository::active_plan(db)?,
        ))
    });
    stack((
        action("Quay lại", ui, move || ui.go(Page::Plans)),
        title("Chi tiết giáo án"),
        switch(
            move || data.get(),
            move |v| match v {
                None => label("Đang tải giáo án…").any(),
                Some((days, active)) => {
                    let current = active.as_ref().map(|p| text(p, "id"));
                    let next = id.clone();
                    column((
                        column(
                            days.iter()
                                .map(|d| {
                                    label(format!(
                                        "{} · {}",
                                        text(d, "name"),
                                        if d["is_rest_day"] == 1 {
                                            "Nghỉ".into()
                                        } else {
                                            format!(
                                                "{} bài tập",
                                                d["exercises"].as_array().map_or(0, Vec::len)
                                            )
                                        }
                                    ))
                                })
                                .collect::<Vec<_>>(),
                        ),
                        primary("Dùng giáo án này", ui, move || {
                            let id = next.clone();
                            let expect = current.clone();
                            ui.mutate(
                                move |db| {
                                    repository::activate_plan(
                                        db,
                                        &id,
                                        repository::ExpectedActive::Exact(expect.as_deref()),
                                    )
                                },
                                move |_| ui.go(Page::Fitness),
                            )
                        }),
                    ))
                    .spacing(8.)
                    .any()
                }
            },
        ),
    ))
}
