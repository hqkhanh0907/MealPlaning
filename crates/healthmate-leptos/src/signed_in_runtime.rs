use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Event {
    DatabaseReady,
    Start,
    Visibility,
    Clock,
    Status,
    Seed,
    Stop,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "type", content = "ms", rename_all = "camelCase")]
pub enum Action {
    ScheduleSeed(u32),
    ClearDayTimer,
    Reminders,
    LocalDay,
    ScheduleDay(u32),
    Status,
    Splash,
    StatusBar,
    StartNetwork,
    ScheduleStatus(u32),
    CleanAi,
    Seed,
}

#[derive(Default)]
pub struct SignedInRuntime {
    started: bool,
    stopped: bool,
    seed_armed: bool,
    seed_sent: bool,
    previous_day: Option<String>,
    quick_checks: u8,
}

impl SignedInRuntime {
    pub fn step(
        &mut self,
        event: Event,
        visible: bool,
        day: &str,
        until_midnight: u32,
    ) -> Vec<Action> {
        use Action::*;
        if self.stopped {
            return vec![];
        }
        match event {
            Event::DatabaseReady if !self.seed_armed => {
                self.seed_armed = true;
                vec![ScheduleSeed(3000)]
            }
            Event::Start if !self.started => {
                self.started = true;
                let mut actions = self.resume(visible, day, until_midnight);
                actions.extend([
                    Splash,
                    StatusBar,
                    StartNetwork,
                    ScheduleStatus(5000),
                    CleanAi,
                ]);
                actions
            }
            Event::Visibility if self.started => self.resume(visible, day, until_midnight),
            Event::Clock if self.started && visible => self.clock(day, until_midnight),
            Event::Status if self.started && visible => vec![Status],
            Event::Seed if self.seed_armed && !self.seed_sent => {
                self.seed_sent = true;
                vec![Seed]
            }
            Event::Stop => {
                self.stopped = true;
                vec![]
            }
            _ => vec![],
        }
    }

    fn resume(&mut self, visible: bool, day: &str, remaining: u32) -> Vec<Action> {
        let mut result = vec![Action::ClearDayTimer];
        self.previous_day = None;
        if visible {
            self.quick_checks = 5;
            result.push(Action::Reminders);
            result.extend(self.clock(day, remaining));
            result.push(Action::Status);
        }
        result
    }

    fn clock(&mut self, day: &str, remaining: u32) -> Vec<Action> {
        let mut result = Vec::new();
        if self.previous_day.as_deref() != Some(day) {
            self.previous_day = Some(day.to_owned());
            result.push(Action::LocalDay);
        }
        let interval = if self.quick_checks == 0 { 60_000 } else { 1000 };
        self.quick_checks = self.quick_checks.saturating_sub(1);
        result.push(Action::ScheduleDay(remaining.min(interval)));
        result
    }
}

#[cfg(target_arch = "wasm32")]
mod browser {
    use super::*;
    use wasm_bindgen::prelude::*;

    #[wasm_bindgen]
    pub struct SignedInRuntimeHandle(SignedInRuntime);

    #[wasm_bindgen(js_name = createSignedInRuntime)]
    pub fn create_signed_in_runtime() -> SignedInRuntimeHandle {
        SignedInRuntimeHandle(SignedInRuntime::default())
    }

    #[wasm_bindgen]
    impl SignedInRuntimeHandle {
        pub fn step(
            &mut self,
            event: &str,
            visible: bool,
            day: &str,
            until_midnight: u32,
        ) -> Result<String, JsError> {
            let event = Event::deserialize(serde::de::value::BorrowedStrDeserializer::<
                serde_json::Error,
            >::new(event))?;
            Ok(serde_json::to_string(&self.0.step(
                event,
                visible,
                day,
                until_midnight,
            ))?)
        }
    }
}
