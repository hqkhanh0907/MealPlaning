use crate::ui::{Page, Ui, action, stack, title};
use day::prelude::*;
use healthmate_client_sync::SessionKey;

#[cfg(target_os = "android")]
pub fn reconcile(key: &SessionKey) -> Result<(), String> {
    use healthmate_android::{
        platform,
        reminders::{ReminderFlags, plan},
    };
    use healthmate_store::{fitness, profile};
    let (p, active) =
        crate::workspace::with_db(key, |db| Ok((profile::get(db)?, fitness::active_plan(db)?)))?;
    let p = p.unwrap_or_default();
    let workout = day::prefs::get(&format!("mealplan.workout-reminder.v1:{}", key.owner))
        .as_deref()
        == Some("1");
    let flags = ReminderFlags {
        morning: p["notif_morning"] == 1,
        lunch: p["notif_lunch"] == 1,
        evening: p["notif_evening"] == 1,
        weekly: p["notif_weekly"] == 1,
        workout,
    };
    let days: Vec<_> = active
        .as_ref()
        .and_then(|p| p["days"].as_array())
        .into_iter()
        .flatten()
        .filter(|d| {
            d["is_rest_day"] != 1 && d["exercises"].as_array().is_some_and(|e| !e.is_empty())
        })
        .filter_map(|d| d["day_of_week"].as_u64().and_then(|n| u8::try_from(n).ok()))
        .collect();
    healthmate_services::production_sessions()
        .with_current(key, |_| {
            Ok(if platform::notification_allowed().unwrap_or(false) {
                platform::sync_reminders(&plan(flags, &days))
            } else {
                platform::clear_reminders()
            })
        })
        .map_err(|_| "Phiên đăng nhập đã thay đổi.")?
        .map_err(|e| e.to_string())
}
#[cfg(not(target_os = "android"))]
pub fn reconcile(_: &SessionKey) -> Result<(), String> {
    Ok(())
}
pub fn clear() -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        healthmate_android::platform::clear_reminders().map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "android"))]
    {
        Ok(())
    }
}
#[cfg(target_os = "android")]
async fn permission() -> Result<bool, String> {
    use healthmate_android::platform;
    if platform::notification_allowed().map_err(|e| e.to_string())? {
        return Ok(true);
    }
    let (tx, rx) = futures_channel::oneshot::channel();
    let channel = std::sync::Mutex::new(Some(tx));
    platform::request_notification_permission(move |granted| {
        if let Ok(mut sender) = channel.lock() {
            if let Some(sender) = sender.take() {
                let _ = sender.send(granted);
            }
        }
    })
    .map_err(|e| e.to_string())?;
    rx.await
        .map_err(|_| "Không nhận được kết quả cấp quyền.".into())
}
#[cfg(not(target_os = "android"))]
async fn permission() -> Result<bool, String> {
    Ok(false)
}
pub fn screen(ui: Ui) -> impl Piece {
    let user = ui.account.get().expect("account route");
    let data = ui.read(|db| healthmate_store::profile::get(db));
    let owner = user.key.clone();
    stack((
        action("Quay lại", ui, move || ui.go(Page::Settings)),
        title("Nhắc nhở"),
        switch(
            move || data.get().flatten(),
            move |p| {
                let Some(profile) = p else {
                    return label("Đang tải…").any();
                };
                column(
                    [
                        ("notif_morning", "Bữa sáng · 07:30"),
                        ("notif_lunch", "Bữa trưa · 12:00"),
                        ("notif_evening", "Bữa tối · 18:30"),
                        ("notif_weekly", "Tổng kết tuần · Chủ nhật 20:00"),
                        ("workout", "Nhắc buổi tập theo giáo án"),
                    ]
                    .into_iter()
                    .map(|(field, name)| {
                        let owner = owner.clone();
                        let local_key = format!("mealplan.workout-reminder.v1:{}", owner.owner);
                        let on = if field == "workout" {
                            day::prefs::get(&local_key).as_deref() == Some("1")
                        } else {
                            profile[field] == 1
                        };
                        action(
                            format!("{name} · {}", if on { "Bật" } else { "Tắt" }),
                            ui,
                            move || {
                                let key = owner.clone();
                                let local = local_key.clone();
                                day::task(async move {
                                    if !on {
                                        match permission().await {
                                            Ok(true) => {}
                                            Ok(false) => {
                                                ui.message.set(
                                                    "Cần quyền thông báo để bật nhắc nhở.".into(),
                                                );
                                                return;
                                            }
                                            Err(msg) => {
                                                ui.message.set(msg);
                                                return;
                                            }
                                        }
                                    }
                                    if ui.account.get().as_ref().map(|a| &a.key) != Some(&key) {
                                        return;
                                    }
                                    if field == "workout" {
                                        let ok = if on {
                                            day::prefs::remove(&local)
                                        } else {
                                            day::prefs::set(&local, "1")
                                        };
                                        if !ok {
                                            ui.message.set("Không lưu được nhắc buổi tập.".into());
                                            return;
                                        }
                                        ui.run(move || reconcile(&key), move |_| ui.reload());
                                    } else {
                                        ui.mutate(
                                            move |db| {
                                                healthmate_store::profile::update(
                                                    db,
                                                    &serde_json::json!({(field):i64::from(!on)}),
                                                )
                                            },
                                            move |_| {
                                                ui.run(
                                                    move || reconcile(&key),
                                                    move |_| ui.reload(),
                                                );
                                            },
                                        );
                                    }
                                });
                            },
                        )
                    })
                    .collect::<Vec<_>>(),
                )
                .align(HAlign::Leading)
                .spacing(8.)
                .any()
            },
        ),
    ))
}
