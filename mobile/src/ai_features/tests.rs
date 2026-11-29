use super::{
    apply::{Choice, DishChoice, save_recipe},
    data::{meal_basis, replace_day, training_input},
};
use rusqlite::Connection;
use serde_json::{Value, json};

fn db() -> Connection {
    let mut db = Connection::open_in_memory().unwrap();
    healthmate_store::initialize(&mut db).unwrap();
    db
}

#[test]
fn autofill_reuses_a_diacritic_equivalent_ingredient_even_within_the_same_transaction() {
    assert_eq!(
        healthmate_services::ai::ingredient_match_name("  THỊT  bò"),
        healthmate_services::ai::ingredient_match_name("Thit bo")
    );
    let mut db = db();
    let entry = json!({"kind":"new","name":"Thịt bò","category":"Thịt","caloriesPer100g":200,
        "proteinPer100g":30,"carbsPer100g":0,"fatPer100g":5,"fiberPer100g":0});
    let mut second = entry.clone();
    second["name"] = json!("THIT BO");
    let draft = json!({"rows":[entry,second]});
    let choices = [
        DishChoice {
            index: 0,
            grams: 20.,
            how: Choice::New,
        },
        DishChoice {
            index: 1,
            grams: 30.,
            how: Choice::New,
        },
    ];
    let id = save_recipe(&mut db, &draft, "Bò xào", &choices).unwrap();
    let matches: i64 = db
        .query_row(
            "SELECT count(DISTINCT ingredient_id) FROM dish_ingredient WHERE dish_id=?1",
            [id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(matches, 1);
}

#[test]
fn declining_fuzzy_choice_rolls_back_prior_new_ingredients_and_dish() {
    let mut db = db();
    let a = json!({"kind":"new","name":"Rau thử nghiệm","category":"Rau củ","caloriesPer100g":20,
        "proteinPer100g":3,"carbsPer100g":0,"fatPer100g":0,"fiberPer100g":1});
    let draft = json!({"rows":[a,{"kind":"fuzzyConfirm","suggestedMatchId":"x","pendingNew":{}}]});
    let choices = [
        DishChoice {
            index: 0,
            grams: 20.,
            how: Choice::New,
        },
        DishChoice {
            index: 1,
            grams: 30.,
            how: Choice::Original,
        },
    ];
    assert!(save_recipe(&mut db, &draft, "Không lưu", &choices).is_err());
    let count: i64 = db
        .query_row(
            "SELECT count(*) FROM ingredient WHERE name='Rau thử nghiệm'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(count, 0);
}

#[test]
fn days_reject_stale_context_and_empty_proposals_without_replacing_existing_rows() {
    let mut db = db();
    let original = meal_basis(&db, "2026-11-28").unwrap();
    assert!(replace_day(&mut db, "2026-11-28", &original, &json!([])).is_err());
    let stale = json!({"loggedRows":[],"targets":{"calories":2200}});
    assert!(
        replace_day(
            &mut db,
            "2026-11-28",
            &stale,
            &json!([{"dishId":"x","mealType":"lunch","servings":1}])
        )
        .unwrap_err()
        .to_string()
        .contains("thay đổi")
    );
}
#[test]
fn a_training_request_needs_known_restrictions_and_at_least_two_real_weekdays() {
    assert!(training_input(&[1, 3], "45", "2", &[], None, false).is_err());
    assert!(training_input(&[1, 1], "45", "2", &[], Some(&[]), false).is_err());
    let v = training_input(&[6, 0], "30", "", &[], Some(&[]), false).unwrap();
    assert_eq!(v["frequency"], Value::Null);
}
