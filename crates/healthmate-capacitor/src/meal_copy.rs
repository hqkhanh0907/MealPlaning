use healthmate_store::{
    Error, Result,
    meal_copy::{self, PlannedMeal},
};
use serde_json::{Value, json};
use std::{collections::HashSet, path::Path};

enum Change<'a> {
    Replace {
        date: &'a str,
        items: Vec<PlannedMeal>,
    },
    Copy {
        dates: Vec<(&'a str, &'a str)>,
        week: bool,
    },
}

fn week_dates(value: &Value) -> Result<Vec<&str>> {
    let invalid = || Error::InvalidInput("Invalid week start date".into());
    value
        .as_array()
        .filter(|days| days.len() == 7)
        .ok_or_else(invalid)?
        .iter()
        .map(|date| date.as_str().ok_or_else(invalid))
        .collect()
}

pub fn execute(
    directory: &Path,
    owner: &str,
    database: &str,
    command: &Value,
    before_write: impl FnOnce() -> Result<()>,
) -> Result<Value> {
    let text = |key: &str| {
        command[key]
            .as_str()
            .ok_or_else(|| Error::InvalidInput(format!("Expected text for {key}")))
    };
    let change = match text("op")? {
        "getCopySource" => {
            let id = text("id")?;
            let value = crate::read_account(directory, owner, database, |db| {
                meal_copy::source(db, id).map_err(|_| crate::ReadError::Query)
            })
            .map_err(|e| Error::InvalidInput(e.to_string()))?;
            return Ok(json!({"value":value,"changed":false}));
        }
        "replaceDatePlan" => Change::Replace {
            date: text("date")?,
            items: serde_json::from_value(command["items"].clone())?,
        },
        "copyDayIntoEmpty" => Change::Copy {
            dates: vec![(text("from")?, text("to")?)],
            week: false,
        },
        "copyPreviousWeek" => Change::Copy {
            dates: week_dates(&command["from"])?
                .into_iter()
                .zip(week_dates(&command["to"])?)
                .collect(),
            week: true,
        },
        _ => {
            return Err(Error::InvalidInput(
                "Unknown calendar copy operation".into(),
            ));
        }
    };
    let needs_write = crate::read_account(directory, owner, database, |db| match &change {
        Change::Replace { items, .. } => Ok(!items.is_empty()),
        Change::Copy { dates, week } => {
            for (from, to) in dates {
                if meal_copy::can_copy(db, from, to, !week).map_err(|_| crate::ReadError::Query)? {
                    return Ok(true);
                }
            }
            Ok(false)
        }
    })
    .map_err(|e| Error::InvalidInput(e.to_string()))?;
    let value = |count: usize, affected: usize| {
        if matches!(change, Change::Copy { week: true, .. }) {
            json!({"copiedCount":count,"daysAffected":affected})
        } else {
            json!(count)
        }
    };
    if !needs_write {
        return Ok(json!({"value":value(0,0),"changed":false}));
    }
    crate::write_account(directory, owner, database, |tx| {
        let mut first = Some(before_write);
        let mut guard = || first.take().map_or(Ok(()), |check| check());
        let result = match &change {
            Change::Replace { date, items } => {
                value(meal_copy::replace_in(tx, date, items, &mut guard)?, 0)
            }
            Change::Copy { dates, week } => {
                let mut total = 0;
                let mut affected = HashSet::new();
                for (from, to) in dates {
                    let count = meal_copy::copy_in(tx, from, to, !week, &mut guard)?;
                    if count > 0 {
                        affected.insert(to);
                    }
                    total += count;
                }
                value(total, affected.len())
            }
        };
        Ok(json!({"value":result,"changed":first.is_none()}))
    })
}
