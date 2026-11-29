use crate::ui::{Page, Ui, action, field, format_number, primary, stack, text, title};
use day::prelude::*;
use healthmate_domain::profile::ActivityLevel;
use healthmate_store::profile;
use serde_json::{Value, json};

fn entry(v: &Value, k: &str) -> String {
    v[k].as_f64().map(format_number).unwrap_or_default()
}
fn optional_num(text: String) -> Result<Value, String> {
    let v = text.trim();
    if v.is_empty() {
        return Ok(Value::Null);
    }
    let n = v
        .replace(',', ".")
        .parse::<f64>()
        .ok()
        .filter(|n| n.is_finite())
        .ok_or("Nhập một số hợp lệ.")?;
    Ok(json!(n))
}

pub fn body(ui: Ui) -> impl Piece {
    let profile = ui.read(|db| profile::get(db));
    stack((
        action("Quay lại", ui, move || ui.go(Page::Settings)),
        title("Cơ thể"),
        switch(
            move || profile.get().flatten(),
            move |p| match p {
                None => label("Đang tải hồ sơ…").any(),
                Some(p) => {
                    let h = Signal::new(entry(p, "height_cm"));
                    let w = Signal::new(entry(p, "weight_kg"));
                    let b = Signal::new(text(p, "birth_date"));
                    let sex = Signal::new(text(p, "gender"));
                    let old = p.clone();
                    column((
                        field("Chiều cao (cm)", h),
                        field("Cân nặng (kg)", w),
                        field("Ngày sinh (YYYY-MM-DD)", b),
                        label("Giới tính"),
                        row([("Nam", "male"), ("Nữ", "female")]
                            .into_iter()
                            .map(|(n, key)| {
                                button(move || {
                                    if sex.get() == key {
                                        format!("✓ {n}")
                                    } else {
                                        n.into()
                                    }
                                })
                                .action(move || sex.set(key.into()))
                            })
                            .collect::<Vec<_>>()),
                        primary("Lưu", ui, move || {
                            let mut changes = json!({});
                            for (key, s) in [("weight_kg", w), ("height_cm", h)] {
                                match optional_num(s.get()) {
                                    Ok(v) if !v.is_null() => {
                                        if v.as_f64() != old[key].as_f64() {
                                            changes[key] = v
                                        }
                                    }
                                    _ => {
                                        ui.message.set("Số đo cơ thể không hợp lệ.".into());
                                        return;
                                    }
                                }
                            }
                            if b.get() != text(&old, "birth_date") {
                                changes["birth_date"] = json!(b.get());
                            }
                            if sex.get() != text(&old, "gender") {
                                changes["gender"] = json!(sex.get());
                            }
                            ui.mutate(
                                move |db| profile::update(db, &changes),
                                move |_| ui.go(Page::Settings),
                            );
                        }),
                    ))
                    .spacing(9.)
                    .any()
                }
            },
        ),
    ))
}
pub fn goals(ui: Ui) -> impl Piece {
    let data = ui.read(|db| profile::get(db));
    stack((
        action("Quay lại", ui, move || ui.go(Page::Settings)),
        title("Mục tiêu và vận động"),
        switch(
            move || data.get().flatten(),
            move |p| match p {
                None => label("Đang tải hồ sơ…").any(),
                Some(p) => {
                    let goal = Signal::new(text(p, "goal"));
                    let level = Signal::new(p["activity_factor"].as_f64().unwrap_or(1.55));
                    let fitness = Signal::new(text(p, "fitness_level"));
                    column((title("Mục tiêu"),column([("Giảm cân","lose_weight"),("Duy trì","maintain"),("Tăng cơ","gain_muscle"),("Tăng sức mạnh","performance")].into_iter().map(|(n,k)|
                button(move||if goal.get()==k{format!("✓ {n}")}else{n.into()}).action(move||goal.set(k.into()))
            ).collect::<Vec<_>>()),title("Vận động và trình độ tập"),column([ActivityLevel::Sedentary,ActivityLevel::Light,ActivityLevel::Moderate,ActivityLevel::Heavy].into_iter().map(|l|button(move||if level.get()==l.factor(){format!("✓ {}",l.labels().1)}else{l.labels().1.into()}).action(move||level.set(l.factor()))).collect::<Vec<_>>()),
            column([("Mới tập","beginner"),("Trung cấp","intermediate"),("Nâng cao","advanced")].into_iter().map(|(n,k)|button(move||if fitness.get()==k{format!("✓ {n}")}else{n.into()}).action(move||fitness.set(k.into()))).collect::<Vec<_>>()),
            primary("Lưu",ui,move||{let patch=json!({"goal":goal.get(),"activity_factor":level.get(),"fitness_level":fitness.get()});ui.mutate(move|db|profile::update(db,&patch),move|_|ui.go(Page::Settings))}))).spacing(10.).any()
                }
            },
        ),
    ))
}

pub fn targets(ui: Ui) -> impl Piece {
    let data = ui.read(|db| profile::get(db));
    stack((
        action("Quay lại", ui, move || ui.go(Page::Settings)),
        title("Mục tiêu hằng ngày"),
        switch(
            move || data.get().flatten(),
            move |p| match p {
                None => label("Đang tải hồ sơ…").any(),
                Some(p) => {
                    let cal_auto = Signal::new(p["calorie_target_mode"] == "auto");
                    let pro_auto = Signal::new(p["protein_target_mode"] == "auto");
                    let values = [
                        "target_calories",
                        "target_protein",
                        "target_carbs",
                        "target_fat",
                    ]
                    .map(|k| Signal::new(entry(p, k)));
                    column((button(move||if cal_auto.get(){"Năng lượng · Tự động"}else{"Năng lượng · Nhập tay"}).action(move||cal_auto.set(!cal_auto.get())),
            when(move||!cal_auto.get(),move||field("Năng lượng (kcal)",values[0])),
            button(move||if pro_auto.get(){"Protein · Tự động"}else{"Protein · Nhập tay"}).action(move||pro_auto.set(!pro_auto.get())),
            when(move||!pro_auto.get(),move||field("Protein (g)",values[1])),field("Carbs (g)",values[2]),field("Fat (g)",values[3]),
            primary("Lưu",ui,move||{
                let mut patch=json!({"calorie_target_mode":if cal_auto.get(){"auto"}else{"manual"},"protein_target_mode":if pro_auto.get(){"auto"}else{"manual"}});
                for (i,k) in ["target_calories","target_protein","target_carbs","target_fat"].into_iter().enumerate(){if (i==0&&cal_auto.get())||(i==1&&pro_auto.get()){continue}
                    let Ok(v)=optional_num(values[i].get()) else{ui.message.set("Mục tiêu dinh dưỡng không hợp lệ.".into());return};patch[k]=if v.is_null()&&i<2{json!(0)}else{v};
                }
                ui.mutate(move|db|profile::update(db,&patch),move|_|ui.go(Page::Settings));
            }))).spacing(10.).any()
                }
            },
        ),
    ))
}
