use healthmate_leptos::calendar_navigation::{CalendarEntry, CalendarNavigation};
use serde_json::json;

#[test]
fn consumes_only_the_matching_entry_in_the_original_session() {
    let mut pending = CalendarNavigation::default();
    let add = CalendarEntry::Add {
        date: "2026-11-28".into(),
    };
    let focus: CalendarEntry = serde_json::from_value(json!({"kind":"focus","target":{
        "date":"2026-11-29","mealType":"lunch","plannedDishId":"planned-lunch"
    }}))
    .unwrap();
    pending.put("first", "an-1", add.clone());
    pending.put("second", "an-1", focus.clone());
    pending.cancel("first");
    assert_eq!(pending.take("first", "an-1"), None);
    assert_eq!(pending.take("second", "an-1"), Some(focus));
    assert_eq!(pending.take("second", "an-1"), None);
    for other in ["binh-1", "an-2", ""] {
        pending.put("third", "an-1", add.clone());
        assert_eq!(pending.take("third", other), None);
        assert_eq!(pending.take("third", "an-1"), None);
    }
    pending.put("last", "an-1", add);
    pending.cancel("last");
    assert_eq!(pending.take("last", "an-1"), None);
}
