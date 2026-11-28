use crate::{SCHEMA_VERSION, canonical_number, same_value};
use indexmap::{IndexMap, IndexSet};
use serde_json::{Map, Value, json};
use std::{collections::HashMap, fmt, sync::OnceLock};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AckError {
    Conflict,
    Invalid(String),
}
impl fmt::Display for AckError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Conflict => f.write_str("Concurrent workspace row changes"),
            Self::Invalid(msg) => f.write_str(msg),
        }
    }
}
impl std::error::Error for AckError {}
type Result<T> = std::result::Result<T, AckError>;
fn invalid(field: &str) -> AckError {
    AckError::Invalid(format!("Invalid acknowledgement field: {field}"))
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Table {
    name: String,
    key: String,
    columns: Vec<String>,
}
impl Table {
    fn workout_total(&self) -> bool {
        matches!(self.name.as_str(), "workout_session" | "workout_exercise")
    }

    fn same(&self, a: Option<&Value>, b: Option<&Value>) -> bool {
        let (Some(a), Some(b)) = (a, b) else {
            return a.is_none() && b.is_none();
        };
        self.columns.iter().all(|c| {
            if c == "total_volume" && self.workout_total() {
                return true;
            }
            let (a, b) = (&a[c], &b[c]);
            if a.is_array() || a.is_object() {
                std::ptr::eq(a, b)
            } else {
                same_value(a, b)
            }
        })
    }

    fn index<'a>(&self, snapshot: &'a Value) -> Result<IndexMap<String, &'a Value>> {
        let tables = snapshot["tables"]
            .as_object()
            .ok_or_else(|| invalid("tables"))?;
        let version =
            integer(&snapshot["schemaVersion"]).ok_or_else(|| invalid("schemaVersion"))?;
        if version == 12 && self.name == "workout_preference" && !tables.contains_key(&self.name) {
            return Ok(IndexMap::new());
        }
        let rows = tables
            .get(&self.name)
            .and_then(Value::as_array)
            .ok_or_else(|| invalid(&self.name))?;
        let mut result = IndexMap::with_capacity(rows.len());
        for row in rows {
            result.insert(string_field(row, &self.key)?, row);
        }
        Ok(result)
    }

    fn select(&self, base: &Value, local: &Value, server: &Value) -> Result<Value> {
        let before = self.index(base)?;
        let here = self.index(local)?;
        let there = self.index(server)?;
        let keys: IndexSet<_> = there
            .keys()
            .chain(here.keys())
            .chain(before.keys())
            .collect();
        let mut merged = Vec::new();
        for key in keys {
            let b = before.get(key).copied();
            let l = here.get(key).copied();
            let r = there.get(key).copied();
            let chosen = if self.same(b, l) {
                r
            } else if self.same(b, r) || self.same(l, r) {
                l
            } else {
                return Err(AckError::Conflict);
            };
            if let Some(row) = chosen {
                if self.workout_total() {
                    let projected = self
                        .columns
                        .iter()
                        .filter_map(|c| row.get(c).map(|v| (c.clone(), v.clone())))
                        .collect::<Map<_, _>>();
                    merged.push(Value::Object(projected));
                } else {
                    merged.push(row.clone());
                }
            }
        }
        Ok(Value::Array(merged))
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AckSchema {
    version: i64,
    tables: Vec<Table>,
}
impl AckSchema {
    pub fn bundled() -> &'static Self {
        static SCHEMA: OnceLock<AckSchema> = OnceLock::new();
        SCHEMA.get_or_init(|| Self {
            version: SCHEMA_VERSION,
            tables: crate::schema()
                .iter()
                .map(|t| Table {
                    name: t.name.clone(),
                    key: t.key.clone(),
                    columns: t.columns.iter().map(|c| c.name.clone()).collect(),
                })
                .collect(),
        })
    }

    pub fn from_descriptor(value: &Value) -> Result<Self> {
        let read = |v: &Value| {
            v.as_str()
                .map(str::to_owned)
                .ok_or_else(|| invalid("schema text"))
        };
        let tables = value["tables"]
            .as_array()
            .ok_or_else(|| invalid("schema tables"))?
            .iter()
            .map(|t| {
                Ok(Table {
                    name: read(&t["name"])?,
                    key: read(&t["key"])?,
                    columns: t["columns"]
                        .as_array()
                        .ok_or_else(|| invalid("schema columns"))?
                        .iter()
                        .map(read)
                        .collect::<Result<_>>()?,
                })
            })
            .collect::<Result<_>>()?;
        Ok(Self {
            version: value["version"]
                .as_i64()
                .ok_or_else(|| invalid("schema version"))?,
            tables,
        })
    }

    pub fn select_rows(&self, base: &Value, local: &Value, server: &Value) -> Result<Value> {
        let mut tables = Map::new();
        for table in &self.tables {
            tables.insert(table.name.clone(), table.select(base, local, server)?);
        }
        Ok(json!({"schemaVersion":self.version,"tables":tables}))
    }

    pub fn merge(&self, base: &Value, local: &Value, server: &Value) -> Result<Value> {
        let mut result = self.select_rows(base, local, server)?;
        totals(&mut result["tables"])?;
        Ok(result)
    }
}

fn string_field(row: &Value, key: &str) -> Result<String> {
    match row.get(key).ok_or_else(|| invalid(key))? {
        Value::String(s) => Ok(s.clone()),
        value => Ok(value.to_string()),
    }
}

fn double(v: &Value) -> Option<f64> {
    v.as_f64().or_else(|| v.as_str()?.trim().parse().ok())
}
fn integer(v: &Value) -> Option<i32> {
    if let Some(n) = v.as_i64() {
        Some(n as i32)
    } else {
        double(v).map(|n| n as i32)
    }
}
fn add(map: &mut HashMap<String, f64>, key: String, n: f64) {
    map.entry(key).and_modify(|v| *v += n).or_insert(n);
}
fn volume(row: &mut Value, n: f64) -> Result<()> {
    if !n.is_finite() {
        return Err(invalid("total_volume"));
    }
    row["total_volume"] = canonical_number(n);
    Ok(())
}
fn totals(tables: &mut Value) -> Result<()> {
    let mut moves = HashMap::new();
    for row in tables["workout_set"]
        .as_array()
        .ok_or_else(|| invalid("workout_set"))?
    {
        if string_field(row, "status")? == "logged"
            && row["duration_seconds"].is_null()
            && integer(&row["legacy_unit_unknown"]).ok_or_else(|| invalid("legacy_unit_unknown"))?
                == 0
        {
            let kg = double(&row["weight_kg"]).ok_or_else(|| invalid("weight_kg"))?;
            let reps = double(&row["reps"]).ok_or_else(|| invalid("reps"))?;
            add(
                &mut moves,
                string_field(row, "workout_exercise_id")?,
                kg * reps,
            );
        }
    }
    let mut sessions = HashMap::new();
    for row in tables["workout_exercise"]
        .as_array_mut()
        .ok_or_else(|| invalid("workout_exercise"))?
    {
        let n = moves
            .get(&string_field(row, "id")?)
            .copied()
            .unwrap_or_default();
        volume(row, n)?;
        add(&mut sessions, string_field(row, "workout_session_id")?, n);
    }
    for row in tables["workout_session"]
        .as_array_mut()
        .ok_or_else(|| invalid("workout_session"))?
    {
        let n = sessions
            .get(&string_field(row, "id")?)
            .copied()
            .unwrap_or_default();
        volume(row, n)?;
    }
    Ok(())
}
