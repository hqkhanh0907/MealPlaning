#[cfg(target_arch = "wasm32")]
mod account;
#[cfg(target_arch = "wasm32")]
mod account_sync;
#[cfg(target_arch = "wasm32")]
mod browser;
#[cfg(target_arch = "wasm32")]
mod calendar;
#[cfg(target_arch = "wasm32")]
mod calendar_hydration;
pub mod calendar_navigation;
#[cfg(target_arch = "wasm32")]
mod calendar_proposal;
#[cfg(target_arch = "wasm32")]
mod calendar_startup;
#[cfg(target_arch = "wasm32")]
mod daily_insight;
#[cfg(target_arch = "wasm32")]
mod dashboard_photo_draft;
#[cfg(target_arch = "wasm32")]
mod dashboard_refresh;
#[cfg(target_arch = "wasm32")]
mod dashboard_startup;
mod fitness;
#[cfg(target_arch = "wasm32")]
mod fitness_history_startup;
#[cfg(target_arch = "wasm32")]
mod fitness_library_startup;
#[cfg(target_arch = "wasm32")]
mod fitness_plans_startup;
#[cfg(target_arch = "wasm32")]
mod fitness_startup;
#[cfg(target_arch = "wasm32")]
mod groq_request;
mod management;
pub mod management_editors;
pub mod management_startup;
#[cfg(target_arch = "wasm32")]
mod menu_suggestion;
mod model;
#[cfg(target_arch = "wasm32")]
mod onboarding;
mod photo;
#[cfg(target_arch = "wasm32")]
mod region;
#[cfg(target_arch = "wasm32")]
mod reminder_rules;
#[cfg(target_arch = "wasm32")]
mod settings;
#[cfg(target_arch = "wasm32")]
mod settings_startup;
pub mod signed_in_runtime;
mod view;
#[cfg(target_arch = "wasm32")]
mod workout_session;
#[cfg(target_arch = "wasm32")]
pub use browser::{DashboardHandle, mount_dashboard};

#[cfg(not(target_arch = "wasm32"))]
pub fn render_snapshot(json: &str) -> Result<(String, String), serde_json::Error> {
    use leptos::prelude::*;
    let d = serde_json::from_str(json)?;
    Ok(Owner::new().with(|| {
        let screen = view::Screen {
            data: RwSignal::new(d),
            send: UnsyncCallback::new(|_| {}),
        };
        (
            view::body(screen).to_html(),
            photo::footer(screen).to_html(),
        )
    }))
}
#[cfg(test)]
mod characterization;
