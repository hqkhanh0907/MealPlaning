use healthmate_domain::workout_session::{RestClock, initial_weight, log_input};

#[test]
fn set_validation_preserves_load_units_limits_and_error_priority() {
    assert_eq!(
        initial_weight("dumbbell-floor-press", Some(21.0), false),
        "10.5"
    );
    assert_eq!(initial_weight("unknown", None, true), "0");
    assert_eq!(initial_weight("unknown", None, false), "");
    let max = log_input("dumbbell-floor-press", 250., false, 100., 600.).unwrap();
    assert_eq!(max.weight_kg, 500.);
    assert_eq!(max.reps, 100.);
    assert_eq!(
        log_input("air-bike", 0., false, 86_400., 0.)
            .unwrap()
            .duration_seconds,
        Some(86_400.)
    );
    assert_eq!(
        log_input("air-bike", 0., true, 0., 601.).unwrap_err(),
        "Nhập thời gian tập từ 1 đến 86.400 giây."
    );
    assert_eq!(
        log_input("dumbbell-floor-press", 0., true, 1., 601.).unwrap_err(),
        "Nhập mức tạ thực tế. Nhập 0 nếu tập không thêm tạ."
    );
    assert_eq!(
        log_input("dumbbell-floor-press", 251., false, 0., 0.).unwrap_err(),
        "Mức tạ phải từ 0 đến 500 kg."
    );
}

#[test]
fn wall_clock_changes_cannot_extend_an_active_rest_and_a_new_clock_starts_empty() {
    let mut clock = RestClock::default();
    assert!(!clock.start(1000.));
    clock.reset(4.5);
    assert_eq!(clock.remaining(), 5.);
    assert!(clock.start(1000.));
    assert!(!clock.start(2000.));
    clock.tick(3500.);
    assert_eq!(clock.remaining(), 3.);
    clock.tick(1200.);
    assert_eq!(clock.remaining(), 3.);
    clock.tick(6000.);
    assert_eq!(clock.remaining(), 0.);
    assert!(!clock.running());
    clock.reset(60.);
    assert!(clock.start(10000.));
    assert_eq!(RestClock::default().remaining(), 0.);
}
