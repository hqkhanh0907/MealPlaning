use super::{
    invalid, one,
    places::list_places_with_trim,
    rows,
    sessions::{begin_session, move_detail_with, required_session, session_with},
};
use crate::Result;
use healthmate_domain::{
    fitness::{self, MovementSource, RecordedSet, VenuePreview},
    recommendation::expand_equipment,
};
use rusqlite::{Connection, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use uuid::Uuid;

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkoutVenuePreview {
    #[serde(flatten)]
    pub preview: VenuePreview,
    pub place_name: Option<String>,
}

pub(super) fn movement(v: &Value) -> Result<MovementSource> {
    let id = v
        .as_str()
        .or_else(|| v["exerciseId"].as_str())
        .ok_or_else(|| invalid("Thiếu mã bài tập."))?;
    Ok(MovementSource {
        exercise_id: id.to_owned(),
        original_exercise_id: v["originalExerciseId"].as_str().map(str::to_owned),
    })
}
pub fn preview_movements(
    db: &Connection,
    sources: &[Value],
    place_id: Option<&str>,
) -> Result<WorkoutVenuePreview> {
    preview_with(db, sources, place_id, PreviewFormat::Store)
}

#[derive(Clone, Copy)]
pub(super) enum PreviewFormat {
    Store,
    Repository(fn(&Value) -> String),
}

pub fn repository_preview_movements(
    db: &Connection,
    sources: &[Value],
    place_id: Option<&str>,
    stringify: fn(&Value) -> String,
) -> Result<WorkoutVenuePreview> {
    preview_with(db, sources, place_id, PreviewFormat::Repository(stringify))
}

fn preview_with(
    db: &Connection,
    sources: &[Value],
    place_id: Option<&str>,
    format: PreviewFormat,
) -> Result<WorkoutVenuePreview> {
    let (lookup, trim): (Option<&str>, fn(&str) -> &str) = match format {
        PreviewFormat::Store => (place_id, str::trim),
        PreviewFormat::Repository(_) => (place_id.filter(|s| !s.is_empty()), js_trim),
    };
    let place = if let Some(id) = lookup {
        list_places_with_trim(db, trim)?
            .into_iter()
            .find(|p| p.id == id)
    } else {
        None
    };
    let equipment = place
        .as_ref()
        .and_then(|p| p.equipment.clone())
        .map(|mut v| {
            match format {
                PreviewFormat::Store => v.sort(),
                PreviewFormat::Repository(_) => {
                    v.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()))
                }
            }
            v.dedup();
            v
        });
    let available = equipment.as_ref().map(|v| expand_equipment(v));
    let moves = sources.iter().map(movement).collect::<Result<Vec<_>>>()?;
    let mut rules = BTreeMap::new();
    if lookup.is_some() && !moves.is_empty() {
        let mut stmt=db.prepare("WITH rules AS (SELECT prior.original_exercise_id AS original,prior.exercise_id AS replacement,
            ROW_NUMBER() OVER (PARTITION BY prior.original_exercise_id ORDER BY s.started_at DESC,s.id DESC,prior.sort_order DESC,prior.id DESC) AS position
            FROM workout_exercise prior JOIN workout_session s ON s.id=prior.workout_session_id WHERE prior.use_at_place=1 AND s.place_id=?1
            AND s.status='completed' AND prior.original_exercise_id IS NOT NULL) SELECT original,replacement FROM rules WHERE position=1")?;
        let mut rs = stmt.query([place_id])?;
        while let Some(r) = rs.next()? {
            let (original, replacement): (String, String) = (r.get(0)?, r.get(1)?);
            if available.as_ref().is_none_or(|a| {
                fitness::exercise_facts(&replacement)
                    .and_then(|f| f.required.as_ref())
                    .is_some_and(|req| req.iter().all(|k| a.contains(k.as_str())))
            }) {
                rules.insert(original, replacement);
            }
        }
    }
    let snapshot = if sources.iter().any(|s| s.get("sets").is_some()) {
        let vals: Vec<_> = sources
            .iter()
            .map(|s| {
                ["sets", "repsMin", "repsMax", "restSeconds", "notes"].map(|k| {
                    let v = &s[k];
                    if let Some(n) = v.as_f64()
                        && v.is_f64()
                        && n.fract() == 0.0
                        && n.abs() < 9_007_199_254_740_992.0
                    {
                        return Value::from(n as i64);
                    }
                    v.clone()
                })
            })
            .collect();
        Some(match format {
            PreviewFormat::Store => serde_json::to_string(&vals)?,
            PreviewFormat::Repository(stringify) => stringify(&serde_json::to_value(vals)?),
        })
    } else {
        None
    };
    Ok(WorkoutVenuePreview {
        place_name: place.map(|p| p.name),
        preview: VenuePreview {
            place_id: place_id.map(str::to_owned),
            equipment,
            prescription_snapshot: snapshot,
            movements: fitness::venue_movements(&moves, &rules),
        },
    })
}
pub(super) fn set_venue(
    db: &Connection,
    session: &str,
    place: Option<&str>,
    expected: Option<&WorkoutVenuePreview>,
    format: PreviewFormat,
) -> Result<()> {
    let entries=rows(db,"SELECT id,exercise_id AS exerciseId,original_exercise_id AS originalExerciseId,planned_sets AS sets,planned_min AS repsMin,
        planned_max AS repsMax,planned_rest AS restSeconds,planned_notes AS notes FROM workout_exercise WHERE workout_session_id=?1 ORDER BY sort_order,id",[session])?;
    let plan = preview_with(db, &entries, place, format)?;
    if expected.is_some_and(|e| !fitness::same_venue_preview(&e.preview, &plan.preview)) {
        return Err(invalid(
            "Nơi tập hoặc bài thay thế đã đổi. Hãy xem lại buổi tập.",
        ));
    }
    for (item, new) in entries.iter().zip(plan.preview.movements) {
        if item["exerciseId"].as_str() != Some(&new.exercise_id)
            || item["originalExerciseId"].as_str() != new.original_exercise_id.as_deref()
        {
            db.execute(
                "UPDATE workout_exercise SET exercise_id=?1,original_exercise_id=?2 WHERE id=?3",
                params![
                    new.exercise_id,
                    new.original_exercise_id,
                    item["id"].as_str()
                ],
            )?;
        }
    }
    Ok(())
}
pub fn start_guided_session(
    db: &mut Connection,
    day: &str,
    date: &str,
    now_iso: &str,
    place: Option<&str>,
) -> Result<Value> {
    begin_session(db, false, |tx, id| {
        super::start::create_rows(
            tx,
            id,
            super::start::Kind::Guided(day),
            super::start::Clock {
                date,
                iso: Some(now_iso),
            },
            place,
            || Ok(()),
        )?;
        if place.is_some() {
            set_venue(tx, id, place, None, PreviewFormat::Store)?;
        }
        Ok(())
    })
}
pub fn start_composed_session(
    db: &mut Connection,
    exercises: &[Value],
    date: &str,
    now_iso: &str,
    place: Option<&str>,
    expected: Option<&WorkoutVenuePreview>,
) -> Result<Value> {
    if exercises.is_empty() {
        return Err(invalid("Buổi gợi ý cần có ít nhất một bài."));
    }
    begin_session(db, expected.is_some(), |tx, id| {
        super::start::create_rows(
            tx,
            id,
            super::start::Kind::Composed(exercises),
            super::start::Clock {
                date,
                iso: Some(now_iso),
            },
            place,
            || Ok(()),
        )?;
        if place.is_some() || expected.is_some() {
            set_venue(tx, id, place, expected, PreviewFormat::Store)?;
        }
        Ok(())
    })
}
pub fn replay_session(
    db: &mut Connection,
    source: &str,
    date: &str,
    now_iso: &str,
    place: Option<&str>,
    expected: Option<&WorkoutVenuePreview>,
) -> Result<Value> {
    begin_session(db, expected.is_some(), |tx, id| {
        super::start::create_rows(
            tx,
            id,
            super::start::Kind::Replay(source),
            super::start::Clock {
                date,
                iso: Some(now_iso),
            },
            place,
            || Ok(()),
        )?;
        if place.is_some() || expected.is_some() {
            set_venue(tx, id, place, expected, PreviewFormat::Store)?;
        }
        Ok(())
    })
}
pub fn replace_movement(
    db: &mut Connection,
    id: &str,
    replacement: &str,
    at_place: bool,
) -> Result<Value> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let session = replace_movement_in(&tx, id, replacement, at_place, || Ok(()))?;
    let result = required_session(&tx, &session)?;
    tx.commit()?;
    Ok(result)
}

pub fn replace_movement_in(
    tx: &rusqlite::Transaction<'_>,
    id: &str,
    replacement: &str,
    at_place: bool,
    before_write: impl FnOnce() -> Result<()>,
) -> Result<String> {
    let row=one(tx,"SELECT we.workout_session_id,we.exercise_id,we.original_exercise_id,s.place_id FROM workout_exercise we JOIN workout_session s ON s.id=we.workout_session_id
        WHERE we.id=?1 AND s.status='active'",[id])?.filter(|v|v["exercise_id"]!=replacement && (!at_place||v["place_id"].as_str().is_some_and(|p|!p.is_empty())))
        .ok_or_else(||invalid("Kiểm tra bài và nơi tập trước khi đổi."))?;
    let session = row["workout_session_id"]
        .as_str()
        .ok_or_else(|| invalid("Thiếu buổi tập."))?;
    let duplicate:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM workout_exercise WHERE workout_session_id=?1 AND exercise_id=?2)",params![session,replacement],|r|r.get(0))?;
    if duplicate {
        return Err(invalid("Buổi này đã có bài thay thế."));
    }
    let count: i64 = tx.query_row(
        "SELECT COUNT(*) FROM workout_set WHERE workout_exercise_id=?1",
        [id],
        |r| r.get(0),
    )?;
    let original = row["original_exercise_id"]
        .as_str()
        .or_else(|| row["exercise_id"].as_str());
    let rule = at_place.then_some(1);
    before_write()?;
    if count > 0 {
        tx.execute("INSERT INTO workout_exercise(id,workout_session_id,exercise_id,sort_order,original_exercise_id,use_at_place,planned_sets,planned_min,planned_max,planned_rest)
        SELECT ?1,workout_session_id,?2,(SELECT MAX(sort_order)+1 FROM workout_exercise WHERE workout_session_id=?3),?4,?5,MAX(0,planned_sets-?6),planned_min,planned_max,planned_rest FROM workout_exercise WHERE id=?7",
        params![Uuid::new_v4().to_string(),replacement,session,original,rule,count,id])?;
    } else {
        tx.execute("UPDATE workout_exercise SET exercise_id=?1,original_exercise_id=?2,use_at_place=?3 WHERE id=?4",params![replacement,original,rule,id])?;
    }
    Ok(session.to_owned())
}
pub fn last_sets(db: &Connection, place: Option<&str>) -> Result<Vec<Value>> {
    rows(db,"WITH entries AS (SELECT we.exercise_id,s.place_id,s.date,ws.weight_kg,ws.reps,ws.duration_seconds,we.next_weight_kg,
        ROW_NUMBER() OVER (PARTITION BY we.exercise_id ORDER BY s.completed_at DESC,ws.set_number DESC,ws.id DESC) AS position FROM workout_set ws
        JOIN workout_exercise we ON we.id=ws.workout_exercise_id JOIN workout_session s ON s.id=we.workout_session_id JOIN exercise e ON e.id=we.exercise_id
        WHERE s.status='completed' AND ws.status='logged' AND ws.legacy_unit_unknown=0 AND
        (lower(coalesce(e.equipment,'')) NOT LIKE '%machine%' AND lower(coalesce(e.equipment,'')) NOT LIKE '%cable%' OR s.place_id=?1))
        SELECT exercise_id,place_id,date,weight_kg,reps,duration_seconds,next_weight_kg FROM entries WHERE position=1",[place])
}
pub fn record_completion_note(db: &Connection, id: &str, note: &str) -> Result<()> {
    write_completion_note(db, id, note.trim(), || Ok(()))
}
pub(super) fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c == '\u{feff}' || (c != '\u{85}' && c.is_whitespace()))
}
pub fn record_repository_note(
    db: &rusqlite::Transaction<'_>,
    id: &str,
    note: &str,
    before_write: impl FnOnce() -> Result<()>,
) -> Result<()> {
    write_completion_note(db, id, js_trim(note), before_write)
}
fn write_completion_note(
    db: &Connection,
    id: &str,
    note: &str,
    before_write: impl FnOnce() -> Result<()>,
) -> Result<()> {
    if note.is_empty() || note.encode_utf16().count() > 300 {
        return Err(invalid("Ghi lý do trong 300 ký tự."));
    }
    before_write()?;
    db.execute("UPDATE workout_exercise SET completion_note=?1 WHERE id=?2 AND workout_session_id IN(SELECT id FROM workout_session WHERE status='completed')",params![note,id])?;
    Ok(())
}
pub(super) fn recorded(mut set: Value) -> Result<RecordedSet> {
    set["legacy_unit_unknown"] = Value::Bool(set["legacy_unit_unknown"] == 1);
    Ok(serde_json::from_value(set)?)
}
fn progression(ex: &Value) -> Result<Option<f64>> {
    let sets = ex["sets"]
        .as_array()
        .ok_or_else(|| invalid("Thiếu dữ liệu hiệp."))?
        .iter()
        .cloned()
        .map(recorded)
        .collect::<Result<Vec<_>>>()?;
    Ok(fitness::progression_load(
        ex["exercise_id"].as_str().unwrap_or(""),
        ex["planned_max"].as_u64().and_then(|v| v.try_into().ok()),
        ex["planned_sets"].as_u64().and_then(|v| v.try_into().ok()),
        &sets,
    ))
}
pub fn confirm_next_load(db: &mut Connection, id: &str, kg: Option<f64>) -> Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    confirm_load_in(&tx, id, kg, ReviewFormat::Store, || Ok(()))?;
    tx.commit()?;
    Ok(())
}

enum ReviewFormat {
    Store,
    Repository(BTreeMap<String, BTreeMap<&'static str, f64>>),
}
impl ReviewFormat {
    fn read(&mut self, db: &Connection, sql: &str, id: &str) -> Result<Vec<Value>> {
        let Self::Repository(infinities) = self else {
            return rows(db, sql, [id]);
        };
        let mut stmt = db.prepare(sql)?;
        Ok(stmt
            .query_map([id], |row| {
                let value = super::object(row)?;
                // SQLite preserves infinity, while the public JSON projection represents it as null.
                for key in [
                    "planned_max",
                    "planned_sets",
                    "weight_kg",
                    "reps",
                    "duration_seconds",
                ] {
                    if value.get(key).is_some_and(Value::is_null)
                        && let rusqlite::types::ValueRef::Real(number) = row.get_ref(key)?
                        && number.is_infinite()
                    {
                        infinities
                            .entry(row.get::<_, String>("id")?)
                            .or_default()
                            .insert(key, number);
                    }
                }
                Ok(value)
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?)
    }
    fn progression(&self, ex: &Value) -> Result<Option<f64>> {
        let Self::Repository(infinities) = self else {
            return progression(ex);
        };
        let number = |row: &Value, key: &str| {
            row[key]
                .as_f64()
                .or_else(|| infinities.get(row["id"].as_str()?)?.get(key).copied())
        };
        let sets = ex["sets"]
            .as_array()
            .ok_or_else(|| invalid("Thiếu dữ liệu hiệp."))?;
        Ok(fitness::numeric_progression_load(
            ex["exercise_id"].as_str().unwrap_or_default(),
            number(ex, "planned_max"),
            number(ex, "planned_sets"),
            sets.iter().map(|s| fitness::ProgressionSet {
                weight_kg: number(s, "weight_kg").unwrap_or(f64::NAN),
                reps: number(s, "reps").unwrap_or(f64::NAN),
                logged_repetition: s["status"] == "logged"
                    && s["legacy_unit_unknown"] == 0
                    && s["duration_seconds"].is_null()
                    && number(s, "duration_seconds").is_none(),
                easy: s["effort"] == "easy",
            }),
        ))
    }
}
pub fn confirm_repository_load(
    db: &rusqlite::Transaction<'_>,
    id: &str,
    kg: Option<f64>,
    before_write: impl FnOnce() -> Result<()>,
) -> Result<()> {
    confirm_load_in(
        db,
        id,
        kg,
        ReviewFormat::Repository(BTreeMap::new()),
        before_write,
    )
}
fn confirm_load_in(
    tx: &rusqlite::Transaction<'_>,
    id: &str,
    kg: Option<f64>,
    mut format: ReviewFormat,
    before_write: impl FnOnce() -> Result<()>,
) -> Result<()> {
    let ex = move_detail_with(id, |sql, id| format.read(tx, sql, id))?.ok_or_else(|| {
        invalid(match format {
            ReviewFormat::Store => "Không tìm thấy bài tập.",
            ReviewFormat::Repository(_) => "Kiểm tra mức tăng và các hiệp đã ghi.",
        })
    })?;
    let completed: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM workout_session WHERE id=?1 AND status='completed')",
        [ex["workout_session_id"].as_str()],
        |r| r.get(0),
    )?;
    if !fitness::valid_next_load(completed, format.progression(&ex)?, kg) {
        return Err(invalid("Kiểm tra mức tăng và các hiệp đã ghi."));
    }
    before_write()?;
    tx.execute(
        "UPDATE workout_exercise SET next_weight_kg=?1 WHERE id=?2",
        params![kg, id],
    )?;
    Ok(())
}
pub fn completion_summary(db: &Connection, id: &str) -> Result<Option<Value>> {
    super::read_consistently(db, |db| completed_detail(db, id, ReviewFormat::Store))
}
pub fn repository_completion_summary(db: &Connection, id: &str) -> Result<Option<Value>> {
    super::read_consistently(db, |db| {
        completed_detail(db, id, ReviewFormat::Repository(BTreeMap::new()))
    })
}
fn completed_detail(db: &Connection, id: &str, mut format: ReviewFormat) -> Result<Option<Value>> {
    let Some(mut session) = session_with(db, id, |sql, id| format.read(db, sql, id))? else {
        return Ok(None);
    };
    if let Some(place) = session["place_id"]
        .as_str()
        .filter(|p| matches!(format, ReviewFormat::Store) || !p.is_empty())
        .map(str::to_owned)
        && let Some(exercises) = session["exercises"].as_array_mut()
    {
        for ex in exercises {
            if let Some(last) = format.progression(ex)? {
                let kg:Option<f64>=db.query_row("SELECT MIN(ws.weight_kg) FROM workout_set ws JOIN workout_exercise we ON we.id=ws.workout_exercise_id
                    JOIN workout_session s ON s.id=we.workout_session_id WHERE s.id<>?1 AND s.status='completed' AND s.place_id=?2 AND we.exercise_id=?3
                    AND ws.status='logged' AND ws.legacy_unit_unknown=0 AND ws.duration_seconds IS NULL AND ws.weight_kg>?4",
                    params![id,place,ex["exercise_id"].as_str(),last],|r|r.get(0))?;
                ex["known_heavier_kg"] = json!(kg);
            }
        }
    }
    Ok(Some(session))
}
