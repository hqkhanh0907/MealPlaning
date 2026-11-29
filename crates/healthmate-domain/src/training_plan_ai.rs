use crate::{
    dashboard_presentation::vi_decimal,
    fitness::{TrainingPrescription, is_timed_exercise, normalize_training_prescription},
    js_trim,
    recommendation::{
        Avoid, PlannedExercise, TrainingDay, WorkoutPreferences, expand_equipment,
        workout_draft_issue, workout_exercise_usable,
    },
};
use serde_json::{Value, json};
use std::{collections::HashSet, fmt::Write};

const CONDITIONS: &str = "Chọn điều kiện tập và ít nhất hai ngày để soạn giáo án tuần.";
const EMPTY: &str = "Chưa tìm thấy bài phù hợp để gửi yêu cầu soạn giáo án.";
const UNKNOWN: &str =
    "Bản nháp có bài nằm ngoài danh sách phù hợp. Hãy soạn lại hoặc chọn giáo án mẫu.";
const INVALID: &str = "Groq trả về kết quả không hợp lệ. Hãy thử lại.";
const INSTRUCTION: &str =
    "Bạn là strength coach evidence-based. Chỉ trả JSON đúng schema, tiếng Việt, không markdown.";
const RULES: &str = concat!(
    "\nHướng dẫn lập giáo án:\n",
    "- 2-6 buổi/tuần, còn lại rest day.\n",
    "- Điều chỉnh số hiệp theo lịch và mức kinh nghiệm. Tổng khối lượng tuần không xác định mức tạ cho từng bài.\n",
    "- reps_min và reps_max dùng đơn vị unit của từng bài: seconds là giây, repetitions là số lần.\n",
    "- Mức kinh nghiệm chỉ là bối cảnh. Đặt ngày và lượng tập trong giới hạn người dùng cung cấp.\n",
    "- Để người tập chọn mức tạ. Ghi hướng dẫn kỹ thuật ngắn, tránh tự áp dụng tăng tạ hoặc tuần giảm tải.\n",
    "- Không dùng exercise_id ngoài danh sách.\n",
    "- Ghi lý do dựa trên lịch, dụng cụ và các bài có trong danh sách."
);

pub struct Request {
    prompt: String,
    allowed: HashSet<String>,
    preferences: Option<WorkoutPreferences>,
}

fn numeric(n: f64) -> String {
    ryu_js::Buffer::new().format(n).into()
}
fn word<'a>(obj: &'a Value, key: &str) -> Result<&'a str, String> {
    obj[key].as_str().ok_or_else(|| INVALID.to_owned())
}

pub fn prepare(input: &Value) -> Result<Request, String> {
    let preferences: Option<WorkoutPreferences> =
        serde_json::from_value(input["preferences"].clone()).map_err(|_| CONDITIONS.to_owned())?;
    let mut prompt = format!(
        "Tạo AI custom training plan 7 ngày cho người dùng.\n\nLevel: {}\n",
        input["profile"]["fitness_level"]
            .as_str()
            .unwrap_or("beginner")
    );
    let mut filter = None;
    if let Some(p) = &preferences {
        let Some(Avoid::Movements(avoid)) = &p.avoid else {
            return Err(CONDITIONS.into());
        };
        let Some(equipment) = p.equipment.as_ref() else {
            return Err(CONDITIONS.into());
        };
        if p.age.is_none_or(|age| age < 18.) || p.weekdays.len() < 2 {
            return Err(CONDITIONS.into());
        }
        let weekdays = p
            .weekdays
            .iter()
            .copied()
            .map(numeric)
            .collect::<Vec<_>>()
            .join(", ");
        writeln!(prompt, "Ngày rảnh (0 là Chủ nhật): {weekdays}").unwrap();
        writeln!(
            prompt,
            "Thời gian tối đa mỗi buổi: {} phút.",
            numeric(p.minutes)
        )
        .unwrap();
        if let Some(frequency) = p.frequency.filter(|f| *f != 0.) {
            writeln!(prompt, "Số buổi mong muốn: {}", numeric(frequency)).unwrap();
        }
        filter = Some((
            expand_equipment(equipment),
            avoid.iter().map(String::as_str).collect::<HashSet<_>>(),
        ));
    }
    let volume = input["progress"]["currentWeekVolume"]
        .as_f64()
        .unwrap_or(0.);
    let streak = input["progress"]["workoutStreakWeeks"]
        .as_f64()
        .unwrap_or(0.);
    writeln!(prompt,"Tổng tạ × số lần đã ghi trong các buổi hoàn thành tuần này: {} kg. Bài tính theo giây không góp vào tổng này.",vi_decimal(volume,2)).unwrap();
    writeln!(
        prompt,
        "Workout streak: {} tuần\n\nExercise database được phép dùng:",
        numeric(streak)
    )
    .unwrap();
    let mut allowed = HashSet::new();
    let exercises = input["exercises"]
        .as_array()
        .ok_or_else(|| EMPTY.to_owned())?;
    for row in exercises
        .iter()
        .filter(|row| {
            filter.as_ref().is_none_or(|(gear, avoid)| {
                row["id"]
                    .as_str()
                    .is_some_and(|id| workout_exercise_usable(id, gear, avoid))
            })
        })
        .take(80)
    {
        let id = word(row, "id")?;
        let name = row["name_vi"]
            .as_str()
            .filter(|n| !n.is_empty())
            .or_else(|| row["name"].as_str())
            .ok_or_else(|| INVALID.to_owned())?;
        let equipment = row["equipment"].as_str().unwrap_or("unknown");
        let unit = if is_timed_exercise(id) {
            "seconds"
        } else {
            "repetitions"
        };
        writeln!(prompt,"- id={id}; name=\"{name}\"; muscle={}; category={}; equipment={equipment}; unit={unit}",
            word(row,"muscle_group")?,word(row,"category")?).unwrap();
        allowed.insert(id.to_owned());
    }
    if allowed.is_empty() {
        return Err(EMPTY.into());
    }
    prompt.push_str(RULES);
    Ok(Request {
        prompt,
        preferences,
        allowed,
    })
}

impl Request {
    pub fn wire(&self) -> Value {
        json!({"prompt":self.prompt,"system":INSTRUCTION,"feature":"training_plan","timeoutMs":60_000,"maxOutputTokens":8192})
    }
    pub fn finish(&self, validated: &Value) -> Result<Value, String> {
        let source = validated["days"]
            .as_array()
            .ok_or_else(|| INVALID.to_owned())?;
        let mut days = Vec::with_capacity(source.len());
        let mut weekday_ids = HashSet::new();
        let mut invalid_day = false;
        for day in source {
            let mut exercises = Vec::new();
            let mut seen = HashSet::new();
            for item in day["exercises"]
                .as_array()
                .ok_or_else(|| INVALID.to_owned())?
            {
                let id = word(item, "exercise_id")?;
                if !self.allowed.contains(id) {
                    if self.preferences.is_some() {
                        return Err(UNKNOWN.into());
                    }
                    continue;
                }
                if exercises.len() == 8 {
                    continue;
                }
                let number = |k: &str| item[k].as_f64().ok_or_else(|| INVALID.to_owned());
                let prescription = normalize_training_prescription(TrainingPrescription {
                    sets: number("sets")?,
                    reps_min: number("reps_min")?,
                    reps_max: number("reps_max")?,
                    rest_seconds: number("rest_seconds")?,
                });
                let notes = item["notes"]
                    .as_str()
                    .map(js_trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_owned);
                invalid_day |= !seen.insert(id);
                exercises.push(PlannedExercise {
                    exercise_id: id.into(),
                    prescription,
                    notes,
                });
            }
            let is_rest_day = day["is_rest_day"]
                .as_bool()
                .ok_or_else(|| INVALID.to_owned())?;
            let day_of_week = day["day_of_week"]
                .as_u64()
                .and_then(|n| u8::try_from(n).ok())
                .ok_or_else(|| INVALID.to_owned())?;
            invalid_day |= is_rest_day != exercises.is_empty();
            weekday_ids.insert(day_of_week);
            days.push(TrainingDay {
                day_of_week,
                name: js_trim(word(day, "name")?).into(),
                is_rest_day,
                exercises,
            });
        }
        let frequency = days
            .iter()
            .filter(|d| !d.is_rest_day && !d.exercises.is_empty())
            .count();
        if frequency < 2 {
            return Err("AI chưa tạo đủ hai ngày tập có bài hợp lệ.".into());
        }
        if invalid_day || weekday_ids.len() != 7 {
            return Err(
                "Bản nháp có ngày hoặc bài trùng. Hãy soạn lại hoặc chọn giáo án mẫu.".into(),
            );
        }
        if let Some(issue) = self
            .preferences
            .as_ref()
            .and_then(|p| workout_draft_issue(p, &days))
        {
            return Err(issue);
        }
        Ok(
            json!({"name":js_trim(word(validated,"name")?), "description":js_trim(word(validated,"description")?),
                  "rationale":js_trim(word(validated,"rationale")?), "frequency":frequency, "days":days}),
        )
    }
}
