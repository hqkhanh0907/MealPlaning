use crate::fitness::{
    SetIssue, WorkoutSetInput, is_timed_exercise, load_factor, workout_set_issue,
};
use crate::js_round;

pub fn initial_weight(id: &str, kg: Option<f64>, bodyweight_or_cardio: bool) -> String {
    match kg {
        Some(value) => ryu_js::Buffer::new()
            .format(value / f64::from(load_factor(id)))
            .to_owned(),
        None if bodyweight_or_cardio => "0".into(),
        None => String::new(),
    }
}

pub fn log_input(
    id: &str,
    weight: f64,
    blank: bool,
    amount: f64,
    rest: f64,
) -> Result<WorkoutSetInput, &'static str> {
    let timed = is_timed_exercise(id);
    let input = WorkoutSetInput {
        weight_kg: weight * f64::from(load_factor(id)),
        reps: if timed { 0. } else { amount },
        duration_seconds: timed.then_some(amount),
        rest_seconds: rest,
    };
    let issue = workout_set_issue(id, &input);
    if blank && matches!(issue, None | Some(SetIssue::Rest)) {
        return Err("Nhập mức tạ thực tế. Nhập 0 nếu tập không thêm tạ.");
    }
    match issue {
        None => Ok(input),
        Some(SetIssue::Weight) => Err("Mức tạ phải từ 0 đến 500 kg."),
        Some(SetIssue::Duration) => Err("Nhập thời gian tập từ 1 đến 86.400 giây."),
        Some(SetIssue::Reps) => Err("Số lần phải là số nguyên từ 1 đến 100."),
        Some(SetIssue::Rest) => Err("Thời gian nghỉ phải từ 0 đến 600 giây."),
    }
}

#[derive(Default)]
pub struct RestClock {
    remaining: f64,
    ends_at: f64,
    running: bool,
}
impl RestClock {
    pub fn remaining(&self) -> f64 {
        self.remaining
    }
    pub fn running(&self) -> bool {
        self.running
    }
    pub fn reset(&mut self, seconds: f64) {
        self.running = false;
        self.remaining = if seconds.is_nan() {
            f64::NAN
        } else {
            js_round(seconds).max(0.)
        };
    }
    pub fn start(&mut self, now: f64) -> bool {
        if self.running || self.remaining <= 0. {
            return false;
        }
        self.running = true;
        self.ends_at = now + self.remaining * 1000.;
        true
    }
    pub fn tick(&mut self, now: f64) {
        if !self.running {
            return;
        }
        let elapsed = (self.ends_at - now) / 1000.;
        let left = if elapsed.is_nan() {
            f64::NAN
        } else {
            elapsed.ceil().max(0.)
        };
        self.remaining = if left.is_nan() || self.remaining.is_nan() {
            f64::NAN
        } else {
            self.remaining.min(left)
        };
        if left == 0. {
            self.running = false;
        }
    }
}
