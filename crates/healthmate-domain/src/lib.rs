pub mod daily_insight;
pub mod dashboard_presentation;
pub mod dates;
pub mod fitness;
pub mod menu_suggestion;
pub mod nutrition;
pub mod profile;
pub mod progress;
pub mod recommendation;
pub mod reminders;
pub mod training_plan_ai;
pub mod workout_session;

fn js_round(value: f64) -> f64 {
    let floor = value.floor();
    if value - floor >= 0.5 {
        floor + 1.0
    } else {
        floor
    }
}

fn js_trim(text: &str) -> &str {
    text.trim_matches(|ch: char| ch == '\u{feff}' || (ch != '\u{0085}' && ch.is_whitespace()))
}
