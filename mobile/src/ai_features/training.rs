use super::{
    AiRoute,
    data::{invalid, training_input},
};
use crate::ui::{Ui, action, field};
use day::prelude::*;
use healthmate_store::fitness::{self, ExercisePlace, FinderSchedule};
use serde_json::Value;
use std::sync::LazyLock;

static GEAR: LazyLock<Vec<(String, String)>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("equipment.json")).expect("equipment labels")
});
const AVOID: &[(&str, &str)] = &[
    ("squat", "Ngồi xổm"),
    ("hinge", "Gập hông"),
    ("lunge", "Chùng chân"),
    ("push-h", "Đẩy ngang"),
    ("push-v", "Đẩy qua đầu"),
    ("pull-h", "Kéo ngang"),
    ("pull-v", "Kéo dọc"),
    ("renegade-row", "Kéo tạ ở tư thế chống đẩy"),
];
fn toggle<T: PartialEq>(items: &mut Vec<T>, item: T) {
    if let Some(i) = items.iter().position(|v| v == &item) {
        items.remove(i);
    } else {
        items.push(item);
    }
}

#[derive(Clone, Copy)]
pub(super) struct Form {
    days: Signal<Vec<u8>>,
    minutes: Signal<String>,
    frequency: Signal<String>,
    gear: Signal<Option<Vec<String>>>,
    avoid: Signal<Option<Vec<String>>>,
    familiar: Signal<bool>,
    expand: Signal<bool>,
    defaults: Signal<Option<(Option<FinderSchedule>, Vec<ExercisePlace>)>>,
}
impl Form {
    pub fn new(ui: Ui, route: AiRoute) -> Self {
        let defaults = if route == AiRoute::Training {
            ui.read(|db| Ok((fitness::finder_schedule(db)?, fitness::list_places(db)?)))
        } else {
            Signal::new(None)
        };
        Self {
            days: Signal::new(vec![]),
            minutes: Signal::new(String::new()),
            frequency: Signal::new(String::new()),
            gear: Signal::new(None),
            avoid: Signal::new(None),
            familiar: Signal::new(false),
            expand: Signal::new(false),
            defaults,
        }
    }
    pub fn preferences(self) -> healthmate_store::Result<Value> {
        let gear = self
            .gear
            .get()
            .ok_or_else(|| invalid("Chọn dụng cụ hoặc xác nhận tập không dụng cụ."))?;
        training_input(
            &self.days.get(),
            &self.minutes.get(),
            &self.frequency.get(),
            &gear,
            self.avoid.get().as_deref(),
            self.familiar.get(),
        )
    }
    pub fn view(self, ui: Ui) -> impl Piece {
        column((
            label("Chọn ngày có thể tập"),
            column(
                (0u8..7)
                    .map(|index| {
                        let name = healthmate_domain::recommendation::workout_day_name(index);
                        button(move || {
                            format!(
                                "{} {name}",
                                if self.days.get().contains(&index) {
                                    "✓"
                                } else {
                                    "○"
                                }
                            )
                        })
                        .action(move || {
                            self.days.update(|days| {
                                toggle(days, index);
                                days.sort_unstable();
                            })
                        })
                    })
                    .collect::<Vec<_>>(),
            ),
            when(
                move || self.defaults.get().and_then(|v| v.0).is_some(),
                move || {
                    action("Dùng lịch đã lưu", ui, move || {
                        if let Some(schedule) = self.defaults.get().and_then(|v| v.0) {
                            self.days.set(schedule.weekdays);
                            self.minutes.set(schedule.minutes.to_string());
                        }
                    })
                },
            ),
            field("Số phút tối đa cho mỗi buổi", self.minutes),
            field("Số buổi mong muốn (có thể để trống)", self.frequency),
            button(move || {
                format!(
                    "{} Đã quen với khối lượng tập này",
                    if self.familiar.get() { "✓" } else { "○" }
                )
            })
            .action(move || self.familiar.set(!self.familiar.get())),
            label("Dụng cụ tập"),
            switch(
                move || self.defaults.get().map(|(_, v)| v).unwrap_or_default(),
                move |places| {
                    column(
                        places
                            .iter()
                            .filter_map(|place| {
                                let gear = place.equipment.clone()?;
                                Some(action(
                                    format!("Dùng dụng cụ ở {}", place.name),
                                    ui,
                                    move || self.gear.set(Some(gear.clone())),
                                ))
                            })
                            .collect::<Vec<_>>(),
                    )
                },
            ),
            row((
                action("Không dùng dụng cụ", ui, move || {
                    self.gear.set(Some(vec![]))
                }),
                action("Chọn dụng cụ", ui, move || {
                    self.expand.set(!self.expand.get())
                }),
            )),
            label(move || match self.gear.get() {
                None => "Chưa chọn dụng cụ".into(),
                Some(v) if v.is_empty() => "Tập không dùng dụng cụ".into(),
                Some(v) => GEAR
                    .iter()
                    .filter(|(k, _)| v.contains(k))
                    .map(|(_, n)| n.as_str())
                    .collect::<Vec<_>>()
                    .join(", "),
            }),
            when(
                move || self.expand.get(),
                move || {
                    column(
                        GEAR.iter()
                            .map(|(id, name)| {
                                button(move || {
                                    format!(
                                        "{} {name}",
                                        if self.gear.get().unwrap_or_default().contains(id) {
                                            "✓"
                                        } else {
                                            "○"
                                        }
                                    )
                                })
                                .action(move || {
                                    let mut current = self.gear.get().unwrap_or_default();
                                    toggle(&mut current, id.clone());
                                    self.gear.set(Some(current));
                                })
                            })
                            .collect::<Vec<_>>(),
                    )
                },
            ),
            label("Động tác cần tránh"),
            button(move || {
                format!(
                    "{} Không có",
                    if self.avoid.get().is_some_and(|v| v.is_empty()) {
                        "✓"
                    } else {
                        "○"
                    }
                )
            })
            .action(move || self.avoid.set(Some(vec![]))),
            column(
                AVOID
                    .iter()
                    .map(|&(id, name)| {
                        button(move || {
                            format!(
                                "{} {name}",
                                if self.avoid.get().unwrap_or_default().iter().any(|i| i == id) {
                                    "✓"
                                } else {
                                    "○"
                                }
                            )
                        })
                        .action(move || {
                            let mut v = self.avoid.get().unwrap_or_default();
                            toggle(&mut v, id.to_owned());
                            self.avoid.set(Some(v));
                        })
                    })
                    .collect::<Vec<_>>(),
            ),
        ))
        .spacing(8.)
    }
}
