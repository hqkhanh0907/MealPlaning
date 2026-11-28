use super::*;
use healthmate_domain::dates::{add_calendar_days, monday_of_week, parse_local_date};
use std::collections::BTreeMap;
fn date_label(date: &str, weekday: bool) -> Result<String, JsValue> {
    let mut options = json!({"timeZone":"UTC","day":"numeric","month":"short"});
    if weekday {
        options["weekday"] = json!("short");
    }
    Ok(js_sys::Date::new(&date.into())
        .to_locale_date_string("vi-VN", &js(&options)?)
        .into())
}
impl Inner {
    pub(super) fn projection(&self) -> Result<Value, JsValue> {
        let s = self.state.borrow();
        let mut groups: BTreeMap<String, Vec<Value>> = BTreeMap::new();
        for row in &s.rows {
            let date = text(row, "date");
            let Some(monday) = parse_local_date(&date).and_then(monday_of_week) else {
                continue;
            };
            let mut exercises = Vec::new();
            for ex in row["exercises"].as_array().into_iter().flatten() {
                let id = text(ex, "exercise_id");
                let unit = self.sync("unit", &json!(id))?.as_string();
                let name = ex["exercise_name_vi"]
                    .as_str()
                    .filter(|value| !value.is_empty())
                    .or_else(|| ex["exercise_name"].as_str())
                    .unwrap_or_default();
                exercises.push(json!({
                    "id": id, "name": name, "unit": unit,
                    "note": ex["completion_note"], "sets": ex["sets"]
                }));
            }
            let preview = if s.preview_id.as_deref() == row["id"].as_str() {
                json!({"place":s.preview["placeName"].as_str().unwrap_or("Chưa chọn nơi mặc định"),"exercises":s.preview_labels})
            } else {
                Value::Null
            };
            let view = json!({
                "id": row["id"],
                "date": date,
                "dateLabel": date_label(&date, true)?,
                "title": row["training_day_name"],
                "mode": row["mode"],
                "volume": row["total_volume"],
                "minutes": row["duration_minutes"],
                "exercises": exercises,
                "saving": s.saving,
                "busy": s.replay_busy,
                "active": s.active,
                "preview": preview
            });
            groups
                .entry(monday.to_string())
                .or_default()
                .push(json!({"raw": row, "view": view}));
        }
        let mut weeks_with_sessions = Vec::with_capacity(groups.len());
        for (monday, sessions) in groups.into_iter().rev() {
            let sunday = parse_local_date(&monday)
                .and_then(|date| add_calendar_days(date, 6))
                .ok_or_else(|| fail("Invalid workout week."))?
                .to_string();
            let label = format!(
                "Tuần {} – {}",
                date_label(&monday, false)?,
                date_label(&sunday, false)?
            );
            weeks_with_sessions.push(json!({
                "weekStartIso": monday, "weekLabel": label, "sessions": sessions
            }));
        }
        let mut weeks = s.trend["weeks"].as_array().cloned().unwrap_or_default();
        for week in &mut weeks {
            let date = text(week, "date");
            week["label"] = json!(date_label(&date, true)?);
        }
        Ok(json!({
            "loading": s.loading,
            "error": s.error,
            "groups": weeks_with_sessions,
            "trend": {
                "error": s.trend_error, "open": s.trend_open,
                "stats": s.trend["stats"], "weeks": weeks
            },
            "editor": s.editor,
            "deleting": s.deleting,
            "saving": s.saving,
            "actionError": s.action_error,
            "replayError": s.replay_error
        }))
    }
}
