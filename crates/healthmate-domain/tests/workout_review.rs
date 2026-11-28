use healthmate_domain::fitness::{
    Effort, ProgressionSet, RecordedSet, SetStatus, numeric_progression_load, progression_load,
};

#[test]
fn numeric_sqlite_prescriptions_and_typed_day_prescriptions_keep_their_contracts() {
    let sets = [
        ProgressionSet {
            weight_kg: 20.0,
            reps: 8.0,
            logged_repetition: true,
            easy: false,
        },
        ProgressionSet {
            weight_kg: 20.0,
            reps: 7.5,
            logged_repetition: true,
            easy: true,
        },
    ];
    let load = |max, count| {
        numeric_progression_load("push-up", Some(max), Some(count), sets.iter().copied())
    };
    assert_eq!(load(7.5, 1.5), Some(20.0));
    assert_eq!(load(-2.0, -1.0), Some(20.0));
    assert_eq!(load(8.0, 1.0), None);
    assert_eq!(load(7.5, 2.1), None);
    assert_eq!(load(0.0, 1.0), None);
    let old = RecordedSet {
        weight_kg: 20.0,
        reps: 8,
        duration_seconds: None,
        legacy_unit_unknown: false,
        effort: Some(Effort::Easy),
        status: SetStatus::Logged,
    };
    assert_eq!(
        progression_load("push-up", Some(8), Some(1), std::slice::from_ref(&old)),
        Some(20.0)
    );
    assert_eq!(
        progression_load("push-up", Some(0), Some(1), std::slice::from_ref(&old)),
        None
    );
    assert_eq!(
        progression_load("side-plank", Some(8), Some(1), std::slice::from_ref(&old)),
        None
    );
}
