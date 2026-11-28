use crate::{dashboard_presentation::vi_decimal, js_round};
use std::fmt::Write;

pub const DATE_PREFIX: &str = "Viết insight ngày ";
pub const LEVEL_PREFIX: &str = " cho user level=";

const NUTRIENTS: [(&str, &str); 5] = [
    ("calories", "kcal"),
    ("protein", "g"),
    ("carbs", "g"),
    ("fat", "g"),
    ("fiber", "g"),
];

fn rounded(value: f64) -> String {
    let n = if value.is_finite() {
        js_round(value)
    } else {
        0.
    };
    ryu_js::Buffer::new().format(n).to_owned()
}

pub fn prompt_body(
    planned: &[f64],
    logged: &[f64],
    targets: &[f64],
    workout_volume_kg: f64,
    workout_streak_weeks: f64,
) -> Result<String, &'static str> {
    if [planned.len(), logged.len(), targets.len()] != [NUTRIENTS.len(); 3] {
        return Err("Expected five daily nutrition values.");
    }
    let mut prompt = String::from(
        ".\n\nDinh dưỡng hôm nay. Theo lịch là tổng dự kiến cả ngày, đã bao gồm các món đã ăn.\n",
    );
    for (i, (key, unit)) in NUTRIENTS.iter().enumerate() {
        let target = if targets[i] > 0. {
            format!("{} {unit}", rounded(targets[i]))
        } else {
            "chưa đặt".into()
        };
        writeln!(
            prompt,
            "{key}: đã ăn {} {unit}, theo lịch {} {unit}, mục tiêu {target}.",
            rounded(logged[i]),
            rounded(planned[i])
        )
        .unwrap();
    }
    write!(
        prompt,
        concat!(
            "Chỉ so sánh với mục tiêu đã đặt. Không tự đề xuất mức năng lượng hoặc chế độ giảm cân.\n\n",
            "Tập luyện:\n",
            "- Tổng tạ × số lần trong các hiệp đã ghi của buổi đã hoàn thành tuần này: {} kg. ",
            "Bài tính theo giây không góp vào tổng này.\n",
            "- Workout streak: {} tuần\n\n",
            "Rules:\n",
            "- Không phán xét, không gây guilt.\n",
            "- Beginner: thân thiện, ít thuật ngữ.\n",
            "- Intermediate: coach rõ ràng, actionable.\n",
            "- Advanced: có số liệu/macro cụ thể.\n",
            "- action phải là một việc nhỏ người dùng làm ngay hôm nay."
        ),
        vi_decimal(workout_volume_kg, 2),
        ryu_js::Buffer::new().format(workout_streak_weeks)
    ).unwrap();
    Ok(prompt)
}
