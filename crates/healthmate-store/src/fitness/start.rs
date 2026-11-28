use super::{WorkoutVenuePreview, coaching, invalid, rows};
use crate::Result;
use rusqlite::{Connection, OptionalExtension, Transaction, params};
use serde_json::Value;
use uuid::Uuid;

pub fn reusable(db: &Connection, require_new: bool) -> Result<Option<String>> {
    let active = db
        .query_row(
            "SELECT id FROM workout_session WHERE status='active' ORDER BY started_at DESC LIMIT 1",
            [],
            |r| r.get(0),
        )
        .optional()?;
    if require_new && active.is_some() {
        return Err(invalid(
            "Bạn đang có buổi tập khác. Hãy tiếp tục buổi đang tập.",
        ));
    }
    Ok(active)
}

pub fn require_new(command: &Value) -> Result<bool> {
    if command["op"] == "startComposedSession"
        && command["exercises"].as_array().is_some_and(Vec::is_empty)
    {
        return Err(invalid("Buổi gợi ý cần có ít nhất một bài."));
    }
    Ok(command.get("preview").is_some_and(|v| !v.is_null()))
}

pub(super) enum Kind<'a> {
    Free,
    Guided(&'a str),
    Composed(&'a [Value]),
    Replay(&'a str),
}
pub(super) struct Clock<'a> {
    pub date: &'a str,
    pub iso: Option<&'a str>,
}

pub(super) fn create_rows(
    db: &Connection,
    id: &str,
    kind: Kind<'_>,
    clock: Clock<'_>,
    place: Option<&str>,
    before_write: impl FnOnce() -> Result<()>,
) -> Result<()> {
    let now = || clock.iso.ok_or_else(|| invalid("Invalid time value"));
    let (origin, name, source) = match kind {
        Kind::Free => ("free".into(), "Tập tự do".into(), None),
        Kind::Composed(_) => ("composed".into(), "Buổi gợi ý".into(), None),
        Kind::Replay(source) => {
            let (origin,name):(String,String)=db.query_row("SELECT COALESCE(origin,'free'),COALESCE(training_day_name,'Tập tự do') FROM workout_session
              WHERE id=?1 AND mode='free' AND status='completed'",[source],|r|Ok((r.get(0)?,r.get(1)?))).optional()?
                .ok_or_else(||invalid("Chọn buổi tự do hoặc buổi gợi ý đã hoàn thành để tập lại."))?;
            (origin, name, Some(source))
        }
        Kind::Guided(day) => {
            let name: String = db
                .query_row(
                    "SELECT name FROM training_plan_day WHERE id=?1 AND is_rest_day=0",
                    [day],
                    |r| r.get(0),
                )
                .optional()?
                .ok_or_else(|| invalid("Chọn một ngày có bài tập trong giáo án."))?;
            let timestamp = now()?;
            before_write()?;
            db.execute("INSERT INTO workout_session(id,date,training_plan_day_id,training_day_name,mode,origin,place_id,started_at)
          VALUES(?1,?2,?3,?4,'guided','plan_day',?5,?6)",params![id,clock.date,day,name,place,timestamp])?;
            db.execute("INSERT INTO workout_exercise(id,workout_session_id,exercise_id,sort_order,planned_sets,planned_min,planned_max,planned_rest,planned_notes)
          SELECT ?1||':'||id,?1,exercise_id,sort_order,sets,reps_min,reps_max,rest_seconds,notes FROM planned_exercise WHERE training_plan_day_id=?2",params![id,day])?;
            return Ok(());
        }
    };
    let timestamp = now()?;
    before_write()?;
    db.execute("INSERT INTO workout_session(id,date,training_day_name,mode,origin,place_id,source_session_id,started_at)
        VALUES(?1,?2,?3,'free',?4,?5,?6,?7)",params![id,clock.date,name,origin,place,source,timestamp])?;
    if let Kind::Composed(exercises) = kind {
        for (i, exercise) in exercises.iter().enumerate() {
            let movement = coaching::movement(exercise)?;
            db.execute("INSERT INTO workout_exercise(id,workout_session_id,exercise_id,sort_order,planned_sets,planned_min,planned_max,planned_rest,planned_notes)
              VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)",params![Uuid::new_v4().to_string(),id,movement.exercise_id,i as i64,exercise["sets"].as_f64(),exercise["repsMin"].as_f64(),exercise["repsMax"].as_f64(),exercise["restSeconds"].as_f64(),exercise["notes"].as_str()])?;
        }
    } else if let Some(source) = source {
        let originals = rows(
            db,
            "SELECT id FROM workout_exercise WHERE workout_session_id=?1 ORDER BY sort_order,id",
            [source],
        )?;
        for (i, original) in originals.iter().enumerate() {
            db.execute("INSERT INTO workout_exercise(id,workout_session_id,exercise_id,sort_order,planned_sets,planned_min,planned_max,planned_rest,planned_notes,original_exercise_id)
              SELECT ?1,?2,exercise_id,?3,planned_sets,planned_min,planned_max,planned_rest,planned_notes,original_exercise_id
              FROM workout_exercise WHERE id=?4",params![Uuid::new_v4().to_string(),id,i as i64,original["id"].as_str()])?;
        }
    }
    Ok(())
}

pub fn repository_start_in(
    tx: &Transaction<'_>,
    command: &Value,
    stringify: fn(&Value) -> String,
    before_write: impl FnOnce() -> Result<()>,
) -> Result<(String, bool)> {
    let expected = command.get("preview").filter(|v| !v.is_null());
    if let Some(active) = reusable(tx, require_new(command)?)? {
        return Ok((active, false));
    }
    let field = |key: &str| {
        command[key]
            .as_str()
            .ok_or_else(|| invalid(&format!("Expected {key}")))
    };
    let kind = match field("op")? {
        "startFreeSession" => Kind::Free,
        "startGuidedSession" => Kind::Guided(field("dayId")?),
        "startComposedSession" => Kind::Composed(
            command["exercises"]
                .as_array()
                .ok_or_else(|| invalid("Expected exercises"))?,
        ),
        "replaySession" => Kind::Replay(field("sourceId")?),
        _ => return Err(invalid("Unknown workout start")),
    };
    let place = command["placeId"].as_str();
    let id = Uuid::new_v4().to_string();
    create_rows(
        tx,
        &id,
        kind,
        Clock {
            date: field("date")?,
            iso: command["now"].as_str(),
        },
        place,
        before_write,
    )?;
    if place.is_some_and(|p| !p.is_empty()) || expected.is_some() {
        let preview = expected
            .map(|v| serde_json::from_value::<WorkoutVenuePreview>(v.clone()))
            .transpose()?;
        coaching::set_venue(
            tx,
            &id,
            place,
            preview.as_ref(),
            coaching::PreviewFormat::Repository(stringify),
        )?;
    }
    Ok((id, true))
}
