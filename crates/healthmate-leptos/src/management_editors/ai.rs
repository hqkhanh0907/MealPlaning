use crate::model::trimmed;
use js_sys::JsString;
use serde_json::{Value, json};
use std::sync::LazyLock;
use wasm_bindgen::prelude::*;

static CONTRACTS: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!("food-prompts.json")).expect("bundled food prompts")
});
#[wasm_bindgen(js_name=managementFoodPrompt)]
pub fn food_prompt(feature: &str, name: &str) -> Result<String, JsError> {
    if !matches!(feature, "ingredient_lookup" | "dish_autofill") {
        return Err(JsError::new("Unknown food feature"));
    }
    let data = &CONTRACTS[feature];
    Ok(json!({"systemInstruction":data["system"],"prompt":data["template"].as_str().unwrap().replace("{{name}}",trimmed(name))}).to_string())
}
fn fold(name: &str) -> String {
    String::from(JsString::from(name.to_lowercase()).normalize("NFD"))
        .chars()
        .filter(|c| !('\u{300}'..='\u{36f}').contains(c))
        .map(|c| if c == 'đ' { 'd' } else { c })
        .collect()
}
pub(super) fn category(name: &str, categories: &[String]) -> String {
    let query = fold(trimmed(name));
    if query.is_empty() {
        return "Khác".into();
    }
    categories
        .iter()
        .find(|s| fold(s) == query)
        .or_else(|| {
            categories.iter().find(|s| {
                let key = fold(s);
                key.contains(&query) || query.contains(&key)
            })
        })
        .cloned()
        .unwrap_or_else(|| "Khác".into())
}
pub(super) fn distance(a: &str, b: &str) -> Option<usize> {
    let a: Vec<u16> = super::ingredient::collapse(&fold(a))
        .encode_utf16()
        .collect();
    let b: Vec<u16> = super::ingredient::collapse(&fold(b))
        .encode_utf16()
        .collect();
    if a == b {
        return Some(0);
    }
    let threshold = match a.len().min(b.len()) {
        0..=3 => 0,
        4..=9 => 1,
        _ => 2,
    };
    if threshold == 0 || a.len().max(b.len()) > 255 || a.len().abs_diff(b.len()) > threshold {
        return None;
    }
    let mut row: Vec<usize> = (0..=b.len()).collect();
    for (i, x) in a.iter().enumerate() {
        let mut diagonal = row[0];
        row[0] = i + 1;
        for (j, y) in b.iter().enumerate() {
            let old = row[j + 1];
            row[j + 1] = (old + 1)
                .min(row[j] + 1)
                .min(diagonal + usize::from(x != y));
            diagonal = old;
        }
        if *row.iter().min().unwrap() > threshold {
            return None;
        }
    }
    row.last().copied().filter(|v| *v <= threshold)
}
