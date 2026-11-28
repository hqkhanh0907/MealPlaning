use crate::model::PendingMeal;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum CalendarEntry {
    Add { date: String },
    Focus { target: PendingMeal },
}

struct Request {
    token: String,
    binding: String,
    entry: CalendarEntry,
}

#[derive(Default)]
pub struct CalendarNavigation {
    pending: Option<Request>,
}

impl CalendarNavigation {
    pub fn put(&mut self, token: &str, binding: &str, entry: CalendarEntry) {
        self.pending = Some(Request {
            token: token.into(),
            binding: binding.into(),
            entry,
        });
    }

    pub fn cancel(&mut self, token: &str) {
        if self
            .pending
            .as_ref()
            .is_some_and(|request| request.token == token)
        {
            self.pending = None;
        }
    }

    pub fn take(&mut self, token: &str, binding: &str) -> Option<CalendarEntry> {
        if self.pending.as_ref()?.token != token {
            return None;
        }
        self.pending
            .take()
            .filter(|request| request.binding == binding)
            .map(|request| request.entry)
    }
}

#[cfg(target_arch = "wasm32")]
mod browser {
    use super::*;
    use std::cell::RefCell;
    use wasm_bindgen::prelude::*;

    thread_local! {
        static NAVIGATION: RefCell<CalendarNavigation> = RefCell::default();
    }

    #[wasm_bindgen(js_name = putCalendarEntry)]
    pub fn put_calendar_entry(token: &str, binding: &str, json: &str) -> Result<(), JsError> {
        if binding.is_empty() || token.is_empty() {
            return Err(JsError::new(
                "Calendar navigation requires an active session",
            ));
        }
        let entry = serde_json::from_str(json)?;
        NAVIGATION.with_borrow_mut(|navigation| navigation.put(token, binding, entry));
        Ok(())
    }

    #[wasm_bindgen(js_name = cancelCalendarEntry)]
    pub fn cancel_calendar_entry(token: &str) {
        NAVIGATION.with_borrow_mut(|navigation| navigation.cancel(token));
    }

    #[wasm_bindgen(js_name = takeCalendarEntry)]
    pub fn take_calendar_entry(token: &str, binding: &str) -> Result<Option<String>, JsError> {
        let entry = NAVIGATION.with_borrow_mut(|navigation| navigation.take(token, binding));
        Ok(entry
            .map(|value| serde_json::to_string(&value))
            .transpose()?)
    }
}
