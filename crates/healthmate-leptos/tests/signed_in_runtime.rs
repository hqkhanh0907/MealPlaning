use healthmate_leptos::signed_in_runtime::{Action, Event, SignedInRuntime};

#[test]
fn startup_visibility_clock_and_status_follow_the_existing_foreground_order() {
    use Action::*;
    let mut runtime = SignedInRuntime::default();
    let tick = |r: &mut SignedInRuntime, event, visible, day: &str, midnight| {
        r.step(event, visible, day, midnight)
    };
    assert_eq!(
        tick(&mut runtime, Event::DatabaseReady, false, "before", 90_000),
        [ScheduleSeed(3000)]
    );
    assert!(tick(&mut runtime, Event::DatabaseReady, true, "before", 90_000).is_empty());
    assert_eq!(
        tick(&mut runtime, Event::Start, true, "before", 90_000),
        [
            ClearDayTimer,
            Reminders,
            LocalDay,
            ScheduleDay(1000),
            Status,
            Splash,
            StatusBar,
            StartNetwork,
            ScheduleStatus(5000),
            CleanAi
        ]
    );
    for _ in 0..4 {
        assert_eq!(
            tick(&mut runtime, Event::Clock, true, "before", 90_000),
            [ScheduleDay(1000)]
        );
    }
    assert_eq!(
        tick(&mut runtime, Event::Clock, true, "before", 38),
        [ScheduleDay(38)]
    );
    assert_eq!(
        tick(&mut runtime, Event::Clock, true, "birthday", 90_000),
        [LocalDay, ScheduleDay(60000)]
    );
    assert_eq!(
        tick(&mut runtime, Event::Visibility, false, "birthday", 90_000),
        [ClearDayTimer]
    );
    assert!(tick(&mut runtime, Event::Status, false, "birthday", 90_000).is_empty());
    assert_eq!(
        tick(&mut runtime, Event::Visibility, true, "birthday", 90_000),
        [
            ClearDayTimer,
            Reminders,
            LocalDay,
            ScheduleDay(1000),
            Status
        ]
    );
    assert_eq!(
        tick(&mut runtime, Event::Status, true, "birthday", 90_000),
        [Status]
    );
    assert_eq!(
        tick(&mut runtime, Event::Seed, false, "birthday", 90_000),
        [Seed]
    );
    assert!(tick(&mut runtime, Event::Seed, true, "birthday", 90_000).is_empty());
    assert!(tick(&mut runtime, Event::Start, true, "birthday", 80_000).is_empty());
    assert!(tick(&mut runtime, Event::Stop, true, "birthday", 80_000).is_empty());
    for event in [
        Event::Start,
        Event::Clock,
        Event::Visibility,
        Event::Status,
        Event::Seed,
        Event::DatabaseReady,
    ] {
        assert!(tick(&mut runtime, event, true, "later", 10).is_empty());
    }
}
#[test]
fn hidden_boot_does_not_refresh_or_schedule_a_clock_until_returning() {
    use Action::*;
    let mut runtime = SignedInRuntime::default();
    assert_eq!(
        runtime.step(Event::Start, false, "before", 1000),
        [
            ClearDayTimer,
            Splash,
            StatusBar,
            StartNetwork,
            ScheduleStatus(5000),
            CleanAi
        ]
    );
    assert!(runtime.step(Event::Clock, false, "before", 1000).is_empty());
    assert!(runtime.step(Event::Seed, true, "before", 1000).is_empty());
}
