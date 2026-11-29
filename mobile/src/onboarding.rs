use crate::ui::{Page, Ui, action, field, format_number, primary, stack, title};
use chrono::Local;
use day::prelude::*;
use healthmate_domain::profile::*;
use serde_json::json;

#[derive(Clone, Copy)]
struct Form {
    step: Signal<u8>,
    goal: Signal<Option<Goal>>,
    height: Signal<String>,
    weight: Signal<String>,
    birth: Signal<String>,
    gender: Signal<Option<Gender>>,
    level: Signal<Option<ActivityLevel>>,
    experience: Signal<Option<GymExperience>>,
}
impl Form {
    fn measurements(self) -> Result<(f64, f64, String, Gender), String> {
        let num = |s: String| s.trim().replace(',', ".").parse::<f64>().ok();
        let height = num(self.height.get());
        let weight = num(self.weight.get());
        let birth = self.birth.get();
        for (field, n) in [
            (Measurement::HeightCm, height),
            (Measurement::WeightKg, weight),
        ] {
            if let Some(error) = body_measurement_error(field, n) {
                return Err(error.into());
            }
        }
        if let Some(e) = birth_date_error(&birth, Local::now().date_naive()) {
            return Err(e.into());
        }
        Ok((
            height.unwrap(),
            weight.unwrap(),
            birth,
            self.gender.get().ok_or("Vui lòng chọn giới tính.")?,
        ))
    }
    fn profile(self) -> Result<serde_json::Value, String> {
        let (height, weight, birth, gender) = self.measurements()?;
        let level = self.level.get().ok_or("Vui lòng chọn mức vận động")?;
        let experience = self
            .experience
            .get()
            .ok_or("Vui lòng chọn kinh nghiệm gym")?;
        let goal = self.goal.get().ok_or("Vui lòng chọn mục tiêu.")?;
        let age = age_on_date(Some(&birth), Local::now().date_naive())
            .ok_or("Ngày sinh không hợp lệ.")?;
        let targets = recalc_targets(&RecalcInput {
            weight_kg: weight,
            height_cm: height,
            age: age.into(),
            gender,
            goal,
            activity_factor: level.factor(),
        });
        Ok(
            json!({"height_cm":height,"weight_kg":weight,"birth_date":birth,"gender":gender,"goal":goal,"fitness_level":derive_fitness_level(experience),
            "activity_factor":level.factor(),"bmr":targets.bmr,"tdee":targets.tdee,"target_calories":targets.target_calories,
            "calorie_target_mode":"auto","target_protein":targets.target_protein,"protein_target_mode":"auto","target_carbs":null,"target_fat":null,
            "theme":"light","notif_morning":0,"notif_lunch":0,"notif_evening":0,"notif_weekly":0,"onboarding_completed":1}),
        )
    }
}
fn choices<T: Copy + PartialEq + 'static>(
    signal: Signal<Option<T>>,
    options: &[(&'static str, T)],
) -> impl Piece {
    column(
        options
            .iter()
            .copied()
            .map(|(name, item)| {
                button(move || {
                    if signal.get() == Some(item) {
                        format!("✓ {name}")
                    } else {
                        name.to_owned()
                    }
                })
                .bordered()
                .action(move || signal.set(Some(item)))
            })
            .collect::<Vec<_>>(),
    )
    .spacing(6.)
}
pub fn screen(ui: Ui) -> impl Piece {
    let f = Form {
        step: Signal::new(1),
        goal: Signal::new(None),
        height: Signal::new(String::new()),
        weight: Signal::new(String::new()),
        birth: Signal::new(String::new()),
        gender: Signal::new(None),
        level: Signal::new(None),
        experience: Signal::new(None),
    };
    let back = move || {
        if f.step.get() > 1 {
            ui.message.set(String::new());
            f.step.update(|s| *s -= 1);
        }
    };
    stack((
        title("Thiết lập hồ sơ"),
        switch(
            move || f.step.get(),
            move |step| match *step {
                1 => column((
                    title("Chọn mục tiêu"),
                    label("Chọn mục tiêu chính để tính chỉ tiêu dinh dưỡng."),
                    choices(
                        f.goal,
                        &[
                            ("Giảm cân", Goal::LoseWeight),
                            ("Duy trì", Goal::Maintain),
                            ("Tăng cơ", Goal::GainMuscle),
                            ("Tăng sức mạnh", Goal::Performance),
                        ],
                    ),
                    primary("Tiếp tục", ui, move || {
                        if f.goal.get().is_some() {
                            f.step.set(2);
                        } else {
                            ui.message.set("Vui lòng chọn mục tiêu.".into())
                        }
                    }),
                ))
                .spacing(12.)
                .any(),
                2 => column((
                    title("Số đo và thông tin cá nhân"),
                    field("Chiều cao (cm)", f.height),
                    field("Cân nặng (kg)", f.weight),
                    field("Ngày sinh (YYYY-MM-DD)", f.birth),
                    label("Giới tính"),
                    choices(f.gender, &[("Nam", Gender::Male), ("Nữ", Gender::Female)]),
                    primary("Tiếp tục", ui, move || match f.measurements() {
                        Ok(_) => {
                            ui.message.set(String::new());
                            f.step.set(3);
                        }
                        Err(e) => ui.message.set(e),
                    }),
                ))
                .spacing(12.)
                .any(),
                _ => column((
                    title("Mức hoạt động"),
                    label("Chọn mức vận động thường ngày và kinh nghiệm tập."),
                    choices(
                        f.level,
                        &[
                            ("Ít vận động (ngồi nhiều)", ActivityLevel::Sedentary),
                            ("Nhẹ (1-3 ngày/tuần)", ActivityLevel::Light),
                            ("Trung bình (3-5 ngày/tuần)", ActivityLevel::Moderate),
                            ("Nặng (6-7 ngày/tuần)", ActivityLevel::Heavy),
                        ],
                    ),
                    label("Kinh nghiệm tập gym"),
                    choices(
                        f.experience,
                        &[
                            ("Chưa từng tập", GymExperience::Never),
                            ("Dưới 6 tháng", GymExperience::UnderSixMonths),
                            ("Từ 6 tháng đến 2 năm", GymExperience::SixMonthsToTwoYears),
                            ("Trên 2 năm", GymExperience::OverTwoYears),
                        ],
                    ),
                    label(move || {
                        f.profile()
                            .map(|p| {
                                if p["target_calories"].as_f64().unwrap_or(0.) <= 0. {
                                    "Bạn vẫn có thể lên lịch và ghi bữa ăn.".into()
                                } else {
                                    format!(
                                        "{} kcal · Protein {} g",
                                        format_number(p["target_calories"].as_f64().unwrap_or(0.)),
                                        format_number(p["target_protein"].as_f64().unwrap_or(0.))
                                    )
                                }
                            })
                            .unwrap_or_default()
                    }),
                    primary("Hoàn tất", ui, move || match f.profile() {
                        Err(e) => ui.message.set(e),
                        Ok(p) => ui.mutate(
                            move |db| healthmate_store::profile::save(db, &p),
                            move |_| ui.go(Page::Dashboard),
                        ),
                    }),
                ))
                .spacing(12.)
                .any(),
            },
        ),
        when(
            move || f.step.get() > 1,
            move || action("Quay lại", ui, back),
        ),
    ))
    .on_system_back(move || !ui.busy.get() && f.step.get() > 1, back)
}
