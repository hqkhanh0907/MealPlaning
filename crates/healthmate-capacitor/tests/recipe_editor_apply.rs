use healthmate_capacitor::catalog_write::execute;
use healthmate_store::{DatabaseFlavor, Error, account_path, open_account};
use serde_json::{Value, json};
use std::cell::Cell;
const OWNER: &str = "aaaaaaaaaaaaaaa";
const DATABASE: &str = "healthmate_aaaaaaaaaaaaaaa";
fn proposed(id: &str, name: &str) -> Value {
    json!({"newId":id,"grams":50,"new":{"name":name,"category":"Khác","caloriesPer100g":100,"proteinPer100g":10,"carbsPer100g":12,"fatPer100g":2,"fiberPer100g":4}})
}
#[test]
fn apply_finds_existing_names_including_earlier_rows_preserves_order_and_creates_no_dish() {
    let dir = tempfile::tempdir().unwrap();
    let db = open_account(dir.path(), OWNER, DatabaseFlavor::Production).unwrap();
    db.execute(
        "INSERT INTO ingredient(id,name,category,calories,protein,carbs,fat,fiber) VALUES('old','Đậu phụ','Khác',80,4,7,2,1)",
        [],
    )
    .unwrap();
    let op = json!({"op":"applyRecipeIngredients","items":[{"id":"old","grams":20},proposed("i1","Cà rốt"),proposed("i2","  CA   ROT ")]});
    let guards = Cell::new(0);
    let run = || {
        execute(dir.path(), OWNER, DATABASE, &op, || {
            guards.set(guards.get() + 1);
            Ok(())
        })
        .unwrap()
    };
    let first = run();
    assert_eq!(first["changed"], true);
    assert_eq!(first["value"]["createdIngredientIds"], json!(["i1"]));
    assert_eq!(
        first["value"]["dishIngredients"],
        json!([{"ingredient_id":"old","gram_weight":20,"sort_order":0},{"ingredient_id":"i1","gram_weight":50,"sort_order":1},{"ingredient_id":"i1","gram_weight":50,"sort_order":2}])
    );
    let replay = run();
    assert_eq!(replay["changed"], false);
    assert_eq!(replay["value"]["createdIngredientIds"], json!([]));
    assert_eq!(
        replay["value"]["dishIngredients"],
        first["value"]["dishIngredients"]
    );
    assert_eq!(guards.get(), 1);
    assert_eq!(
        db.query_row("SELECT source FROM ingredient WHERE id='i1'", [], |r| {
            r.get::<_, String>(0)
        })
        .unwrap(),
        "ai"
    );
    assert_eq!(
        db.query_row("SELECT count(*) FROM dish", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        0
    );
}
#[test]
fn permission_denial_and_second_insert_failure_roll_back_without_writing_another_owner() {
    let d = tempfile::tempdir().unwrap();
    let db = open_account(d.path(), OWNER, DatabaseFlavor::Production).unwrap();
    let op = json!({"op":"applyRecipeIngredients","items":[proposed("one","Một"),proposed("two","Hai")]});
    let n = || {
        db.query_row("SELECT count(*) FROM ingredient", [], |r| {
            r.get::<_, i64>(0)
        })
        .unwrap()
    };
    let version = || {
        db.query_row(
            "SELECT change_version FROM sync_workspace WHERE id=1",
            [],
            |r| r.get::<_, i64>(0),
        )
        .unwrap()
    };
    let initial = version();
    let early = execute(d.path(), OWNER, DATABASE, &op, || {
        Err(Error::InvalidInput("changed".into()))
    });
    assert_eq!(early.unwrap_err().to_string(), "changed");
    assert_eq!(n(), 0);
    assert_eq!(version(), initial);
    db.execute_batch("CREATE TRIGGER fail_second BEFORE INSERT ON ingredient WHEN NEW.id='two' BEGIN SELECT RAISE(ABORT,'fixture second insert'); END").unwrap();
    let late = execute(d.path(), OWNER, DATABASE, &op, || Ok(()));
    assert!(
        late.unwrap_err()
            .to_string()
            .contains("fixture second insert")
    );
    assert_eq!(n(), 0);
    assert_eq!(version(), initial);
    let foreign = "bbbbbbbbbbbbbbb";
    assert!(execute(d.path(), foreign, DATABASE, &op, || Ok(())).is_err());
    assert!(
        !account_path(d.path(), foreign, DatabaseFlavor::Production)
            .unwrap()
            .exists()
    );
}
